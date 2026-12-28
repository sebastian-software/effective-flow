// Delivery of a concept run whose plans change recorded requirements: the delivery order, the fold
// of its plans, and the evidence for a push and for the merge. The rules that call it are
// `shared/concept-delivery.md`; the CLI is `concept-delivery.mjs`.
//
// The merge core imports this module, so it imports no other requirement-delta core than the pure
// parse. The check of the prospective squash result reaches it by injection.
//
// Module half, for `requirement-deltas-merge-core.mjs`:
// - `orderFilesOf`, `readDeliveryOrder`: the order files that differ between two commits, and the one
//   valid order with its new entries.
// - `combineDeliveryOrder`: folds the new plans over the target and compares the candidate.
// - `publicationEvidence`: whether the candidate may be pushed to the run's pull request. Only here
//   do observer approvals count.
// - `finalConfirmation`: the stored confirmation of a person against one exact pull request state.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `order-append` (writes the checkout): adds an integrated plan to the concept's order file.
// - `confirmation-view` (reads only): what a person confirms, and whether it may be offered. Beside
//   the digest it names each plan's `withdrawals`, their own `withdrawalsDigest` and the state of an
//   earlier record.
// - `confirmation-write` (local write): records the confirmation of the exact view, unless the
//   withdrawals changed since it was shown.

import { createHash, randomBytes } from 'node:crypto';
import nodeFs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import { canonicalJson } from './canonical-json-core.mjs';
import { requirementHash } from './capability-specs-core.mjs';
import {
  CONCEPT_RUN_ID,
  ConceptRunApprovalError,
  executeOperation as observerOperation,
  readConceptRun,
} from './concept-run-approval-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import {
  PlanApprovalError,
  digestPrefix,
  gitContext,
  normativePayloadFromText,
  readArtifactAtCommit,
  readGuardedState,
  repositoryIdentity,
} from './plan-approval-core.mjs';
import { conceptNameValid, readConceptPackageHeader } from './plan-lint-core.mjs';
import { originalObjectRunner } from './pr-delivery-git-core.mjs';
import { executeOperation as trackerOperation } from './remote-tracker-core.mjs';
import {
  DELTA_DATA_PREAMBLE,
  deltaPreconditions,
  deltaSummary,
  failure,
} from './requirement-deltas-parse-core.mjs';
import { isObject, readBoundedFile, sameFileRead } from './runtime-file-primitives.mjs';
import {
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  ensureGuardedDirectory,
} from './runtime-state-guard.mjs';
import { readCommitText } from './system-state-core.mjs';

export const CONCEPT_DELIVERY_OPERATIONS = Object.freeze([
  'order-append',
  'confirmation-view',
  'confirmation-write',
]);
export const ORDER_FILE_SUFFIX = '.delivery-order.json';
export const ORDER_SCHEMA_VERSION = 1;
export const CONFIRMATION_SCHEMA_VERSION = 1;
export const CONFIRMATION_SERIALIZATION_VERSION = 'delivery-confirmation/v1';

const ARCHIVE_DIR = 'archive';
const CONFIRMATIONS_DIR = 'confirmations';
const MAX_ORDER_BYTES = 256 * 1024;
const MAX_CONFIRMATION_BYTES = 256 * 1024;
const MAX_TITLE_LENGTH = 200;
const GIT_TIMEOUT_MS = 30_000;
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const PLAN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,159}\.md$/;
const ENTRY_KEYS = Object.freeze(['conceptRunId', 'package', 'plan']);
const CONFIRMATION_KEYS = Object.freeze([
  'schemaVersion',
  'approver',
  'repository',
  'pullRequest',
  'target',
  'head',
  'orderSha256',
  'time',
  'source',
  'plans',
]);
const EXIT_CODES = Object.freeze({
  INVALID_INPUT: 2,
  ORDER_APPEND_FORBIDDEN: 3,
  CONFIRMATION_WRITE_FORBIDDEN: 3,
  NOT_OBSERVER: 3,
});

export class ConceptDeliveryError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConceptDeliveryError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new ConceptDeliveryError(code, message, details);
}

const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const positive = (value) => Number.isSafeInteger(value) && value > 0;
const hasExactKeys = (value, keys) =>
  isObject(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));

// ---------------------------------------------------------------------------------------------
// Order file

export function orderFilePath(directory, concept) {
  return path.posix.join(directory, ARCHIVE_DIR, `${concept}${ORDER_FILE_SUFFIX}`);
}

// The changed order files of a plan-directory diff (`{ path }` entries), directly in the archive.
export function orderFilesOf(entries, directory) {
  const archive = path.posix.join(directory, ARCHIVE_DIR);
  return entries
    .map((entry) => entry.path)
    .filter((file) => file.endsWith(ORDER_FILE_SUFFIX) && path.posix.dirname(file) === archive)
    .sort();
}

// The entries of one order file text, or null when it is not exactly the contract: closed keys, the
// concept its name states, at least one entry, and every plan once.
export function parseOrder(text, file) {
  let order;
  try {
    order = JSON.parse(text);
  } catch {
    return null;
  }
  const concept = path.posix.basename(file, ORDER_FILE_SUFFIX);
  if (
    !hasExactKeys(order, ['schemaVersion', 'concept', 'entries']) ||
    order.schemaVersion !== ORDER_SCHEMA_VERSION ||
    order.concept !== concept ||
    !conceptNameValid(concept) ||
    !Array.isArray(order.entries) ||
    order.entries.length === 0 ||
    !order.entries.every(
      (entry) =>
        hasExactKeys(entry, ENTRY_KEYS) &&
        typeof entry.conceptRunId === 'string' &&
        CONCEPT_RUN_ID.test(entry.conceptRunId) &&
        Number.isSafeInteger(entry.package) &&
        entry.package >= 0 &&
        typeof entry.plan === 'string' &&
        PLAN_NAME.test(entry.plan),
    ) ||
    new Set(order.entries.map(({ plan }) => plan)).size !== order.entries.length
  ) {
    return null;
  }
  return order.entries;
}

export const sameEntry = (left, right) => ENTRY_KEYS.every((key) => left[key] === right[key]);

function titleOf(text) {
  const heading = text.split('\n').find((line) => /^# +\S/.test(line));
  return heading === undefined ? null : heading.slice(1).trim().slice(0, MAX_TITLE_LENGTH);
}

// The plan file names the target's own order file lists. Their archives count as delivered while they
// stay unchanged, whatever history the candidate reached them by; a malformed file settles nothing.
export async function settledPlans(target, file) {
  const read = await readCommitText(target, file, MAX_ORDER_BYTES);
  const entries = read.status === 'ok' ? parseOrder(read.text, file) : null;
  return new Set((entries ?? []).map(({ plan }) => plan));
}

// The order of a pair of commits whose order file changed: `{ failures, order }`. `order` names the
// file, its hash at the candidate, the concept and the new entries, each with its plan as read at
// the candidate; it is null with a failure. `plans` null validates the file alone.
export async function readDeliveryOrder({ target, candidate, files, plans, contents }) {
  const invalid = (subject, file = files[0]) => ({
    order: null,
    failures: [{ ...failure('delta-order-invalid', null, subject), path: file }],
  });
  if (files.length !== 1) return invalid('more than one changed delivery order file');
  const [file] = files;
  const next = await readCommitText(candidate, file, MAX_ORDER_BYTES);
  if (next.status !== 'ok') return invalid(`the delivery order file is ${next.status}`);
  const previous = await readCommitText(target, file, MAX_ORDER_BYTES);
  const entries = parseOrder(next.text, file);
  if (entries === null) return invalid('the delivery order file is malformed');
  const before =
    previous.status === 'absent'
      ? []
      : previous.status === 'ok'
        ? parseOrder(previous.text, file)
        : null;
  if (before === null) return invalid('the delivery order file at the target is malformed');
  if (before.length > entries.length || !before.every((entry, i) => sameEntry(entry, entries[i]))) {
    return invalid('the entries at the target are no unchanged beginning of the list');
  }
  const added = entries.slice(before.length);
  if (added.length === 0) return invalid('the changed delivery order file adds no entry');
  if (plans === null) return { order: null, failures: [] };

  const concept = path.posix.basename(file, ORDER_FILE_SUFFIX);
  const planFile = ({ plan }) => path.posix.join(path.posix.dirname(file), plan);
  const listed = new Set(added.map(planFile));
  const known = new Map(plans.map((plan) => [plan.file, plan]));
  const incomplete = (subject, planPath) => ({
    ...failure('delta-order-incomplete', null, `${subject}: ${planPath}`),
    path: planPath,
  });
  const failures = [
    ...plans
      .filter((plan) => !listed.has(plan.file))
      .map((plan) => incomplete('plan not listed', plan.file)),
    ...[...listed]
      .filter((planPath) => !known.has(planPath))
      .map((planPath) => incomplete('listed plan not found with its deltas', planPath)),
  ];
  if (failures.length > 0) return { order: null, failures };
  const ordered = [];
  for (const [index, entry] of added.entries()) {
    const plan = known.get(planFile(entry));
    const { text, deltas } = contents.get(plan.file);
    const { conceptPackage, error } = readConceptPackageHeader(text);
    if (
      error !== null ||
      conceptPackage?.concept !== concept ||
      conceptPackage.number !== entry.package
    ) {
      failures.push({
        ...failure('delta-order-invalid', null, `Concept package header differs: ${plan.file}`),
        path: plan.file,
      });
    }
    ordered.push({
      ...entry,
      position: index + 1,
      file: plan.file,
      title: titleOf(text),
      digest: plan.digest,
      deltas,
    });
  }
  if (failures.length > 0) return { order: null, failures };
  return { failures: [], order: { concept, file, sha256: sha256(next.text), entries: ordered } };
}

// ---------------------------------------------------------------------------------------------
// Fold

const stateOf = (entry) =>
  entry === undefined ? null : { name: entry.name, file: entry.path, hash: entry.hash };
const liveKey = (entry) =>
  entry === undefined
    ? 'absent'
    : entry.withheld
      ? `withheld:${entry.path}`
      : `${entry.hash}:${entry.path}`;
const retiredKey = (index, id) => JSON.stringify([...(index.retired.get(id) ?? [])].sort());

function applyDelta(state, delta, specDir) {
  const { id, operation, record } = delta;
  const entry = state.live.get(id);
  if (operation === 'remove') {
    state.live.delete(id);
    state.retired.set(id, [...(state.retired.get(id) ?? []), entry.path]);
    return;
  }
  const capability = operation === 'add' ? delta.capability : entry.capability;
  state.live.set(id, {
    path: operation === 'add' ? path.posix.join(specDir, `${capability}.md`) : entry.path,
    capability,
    hash: requirementHash(record),
    name: record.name,
    withheld: false,
  });
}

function netEffect(id, target, final) {
  const before = target.live.get(id);
  const after = final.live.get(id);
  if (liveKey(before) === liveKey(after) && retiredKey(target, id) === retiredKey(final, id)) {
    return 'unchanged';
  }
  if (after === undefined) return 'retired';
  return before === undefined ? 'added' : 'changed';
}

// Judges each new plan of the order against the state its predecessors produced, applies it, and
// compares the final state with the candidate. A plan that does not fit stops the fold: the later
// ones have no state to be judged against. Returns the failures, the `deliveryOrder` of the result,
// all deltas in order and the requirement changes between target and candidate.
export function combineDeliveryOrder(order, { target, candidate, specDir }) {
  const state = {
    live: new Map(target.live),
    retired: new Map([...target.retired].map(([id, files]) => [id, [...files]])),
  };
  const operations = new Map();
  const deltas = order.entries.flatMap((entry) => entry.deltas);
  const deliveryOrder = {
    concept: order.concept,
    file: order.file,
    sha256: order.sha256,
    plans: order.entries.map((entry) => ({
      position: entry.position,
      file: entry.file,
      package: entry.package,
      conceptRunId: entry.conceptRunId,
      title: entry.title,
      digest: entry.digest,
      deltas: entry.deltas.map(deltaSummary),
    })),
    requirements: [],
  };
  for (const entry of order.entries) {
    const { failures } = deltaPreconditions(entry.deltas, state);
    if (failures.length > 0) {
      return {
        failures: failures.map((item) => ({
          ...item,
          plan: entry.file,
          position: entry.position,
          repair: `check the order of the plans in the delivery order file first; then ${item.repair}`,
        })),
        deliveryOrder,
        deltas,
        changes: [],
      };
    }
    for (const delta of entry.deltas) {
      applyDelta(state, delta, specDir);
      if (!operations.has(delta.id)) operations.set(delta.id, []);
      operations.get(delta.id).push({
        operation: delta.operation,
        name: delta.record?.name ?? null,
        plan: entry.file,
        package: entry.package,
      });
    }
  }
  deliveryOrder.requirements = [...operations].map(([id, applied]) => {
    const before = stateOf(target.live.get(id));
    const after = stateOf(state.live.get(id));
    return {
      id,
      name: after?.name ?? applied.findLast(({ name }) => name !== null)?.name ?? before?.name,
      before,
      after,
      operations: applied,
      effect: netEffect(id, target, state),
    };
  });
  return { ...compareFold(target, state, candidate, operations), deliveryOrder, deltas };
}

function compareFold(target, final, candidate, operations) {
  const failures = [];
  const changes = [];
  const ids = new Set(
    [target, final, candidate].flatMap(({ live, retired }) => [...live.keys(), ...retired.keys()]),
  );
  for (const id of [...ids].sort()) {
    const touched = operations.has(id);
    const was = target.live.get(id);
    const now = candidate.live.get(id);
    const live = liveKey(final.live.get(id)) === liveKey(now);
    const retired = retiredKey(final, id) === retiredKey(candidate, id);
    if (liveKey(was) !== liveKey(now)) {
      const hash = (entry) => (entry?.withheld ? 'withheld' : (entry?.hash ?? null));
      changes.push({
        id,
        path: now?.path ?? was?.path ?? null,
        before: hash(was),
        after: hash(now),
        covered: touched && live,
        ...(touched ? { operations: operations.get(id).map(({ operation }) => operation) } : {}),
      });
    }
    if (touched && !(live && retired)) {
      failures.push(
        failure('delta-verify-diverged', id, `${id}: differs from the combined approved deltas`),
      );
    } else if (!live) {
      failures.push(failure('delta-uncovered-change', id, `${id}: changed without a delta`));
    } else if (!retired) {
      failures.push(
        failure(
          'delta-retirement-change',
          id,
          `${id}: retirement records differ from the approved changes`,
        ),
      );
    }
  }
  return { failures, changes };
}

// ---------------------------------------------------------------------------------------------
// Runs of the order

// The run record of each distinct new entry in order, closed runs included. A run counts only when
// its record on this machine is well-formed, of this repository and of this concept; otherwise its
// `blocker` says why. The last element belongs to the last new entry.
async function orderRuns(input, order, deps) {
  const ids = [...new Set(order.entries.map(({ conceptRunId }) => conceptRunId).reverse())];
  const runs = [];
  for (const conceptRunId of ids.reverse()) {
    let run;
    try {
      run = await readConceptRun(
        { cwd: input.cwd, runtimeRoot: input.runtimeRoot ?? input.cwd, conceptRunId },
        deps,
      );
    } catch {
      runs.push({ conceptRunId, record: null, blocker: 'run-unreadable' });
      continue;
    }
    const foreign = run.blocker === null && run.record.concept.artifactId !== order.concept;
    runs.push({ ...run, conceptRunId, blocker: foreign ? 'run-concept-mismatch' : run.blocker });
  }
  return runs;
}

const runsProven = (runs) => runs.every(({ blocker }) => blocker === null);

function observerApproval(input, order, entry, commit, deps) {
  return observerOperation(
    'verify',
    {
      runtimeRoot: input.runtimeRoot ?? input.cwd,
      cwd: input.cwd,
      conceptRunId: entry.conceptRunId,
      package: entry.package,
      artifactDir: path.posix.dirname(path.posix.dirname(order.file)),
      file: entry.file,
      gate: 'publication',
      commit,
    },
    deps,
  );
}

// ---------------------------------------------------------------------------------------------
// Publication evidence

// Why the candidate may not be pushed to the stated pull request, or null. The pull request is read
// here, with the provider-neutral read of GitHub and Gitea: open, of this repository, on the checked
// target tip, with its current head inside the candidate.
async function pullRequestBlocker(input, number, { runner, resolveRemoteUrl }) {
  let remote;
  try {
    remote = await resolveRemoteUrl();
  } catch {
    return 'forge-read-failed';
  }
  let identity;
  try {
    identity = await repositoryIdentity(gitContext(runner), input.cwd, {
      kind: 'plan',
      remoteUrl: remote,
    });
  } catch {
    return 'pull-request-identity-unproven';
  }
  const reply = await trackerOperation(
    'pr-read',
    { cwd: input.cwd, number, remote, deliveryIdentity: true },
    { runner },
  );
  if (reply?.ok !== true) return 'forge-read-failed';
  const pr = reply.data.result;
  const head = pr?.deliveryIdentity?.headSha;
  if (
    pr?.number !== number ||
    pr.sameRepository !== true ||
    pr.deliveryIdentity?.baseRepository?.toLowerCase() !==
      identity.slice(identity.indexOf('/') + 1) ||
    !isSafeBaseRef(pr.base) ||
    typeof head !== 'string' ||
    !COMMIT.test(head)
  ) {
    return 'pull-request-identity-unproven';
  }
  if (pr.state !== 'open' || pr.deliveryIdentity.merged === true) return 'pull-request-not-open';
  const git = (args) =>
    originalObjectRunner(runner)({
      executable: 'git',
      cwd: input.cwd,
      args,
      timeoutMs: GIT_TIMEOUT_MS,
    });
  const ref = `refs/heads/${pr.base}`;
  const listed = await git(['ls-remote', '--exit-code', '--refs', remote, ref]);
  if (listed?.status !== 0 || listed.error) return 'target-unreadable';
  if (String(listed.stdout).trim() !== `${input.base}\t${ref}`) return 'target-moved';
  // A head whose object is missing is not contained either: the candidate's history is complete.
  const contained = await git(['merge-base', '--is-ancestor', head, input.candidate]);
  return contained?.status === 0 && !contained.error ? null : 'pull-request-head-not-contained';
}

// Whether the candidate may be pushed to the run's pull request (`input.publication`): the run
// records decide which pull request that is, and every plan needs its observer approval. Returns the
// failures and marks each approved plan. This evidence never permits a merge.
export async function publicationEvidence(input, order, plans, deps) {
  const refuse = (blocker) => [
    { ...failure('delta-publication-refused', null, order.file), blocker },
  ];
  const runs = await orderRuns(input, order, deps);
  if (!runsProven(runs)) return refuse('concept-run-unproven');
  const number = input.publication.pullRequest;
  const recorded = runs.map(({ record }) => record.pullRequest);
  if (number === undefined) {
    if (recorded.some((value) => value !== undefined)) return refuse('pull-request-recorded');
    if (runs.at(-1).record.status !== 'open') return refuse('run-not-open');
  } else {
    if (recorded.at(-1) === undefined) return refuse('pull-request-not-recorded');
    if (recorded.some((value) => value !== undefined && value !== number)) {
      return refuse('pull-request-mismatch');
    }
    const blocker = await pullRequestBlocker(input, number, deps);
    if (blocker !== null) return refuse(blocker);
  }
  const failures = [];
  for (const entry of order.entries) {
    const plan = plans.find(({ file }) => file === entry.file);
    const reply = await observerApproval(input, order, entry, input.candidate, {
      runner: deps.runner,
    });
    if (reply.ok && reply.data.state === 'approved' && reply.data.digest === plan.digest) {
      plan.approval = {
        approved: true,
        approver: reply.data.approver,
        conceptRunId: entry.conceptRunId,
        package: entry.package,
        // The pull request the evidence was given for; null before the run has one.
        pullRequest: number ?? null,
      };
    } else {
      failures.push({
        ...failure('delta-approval-mismatch', null, plan.file),
        ids: plan.ids,
        blocker: reply.ok
          ? (reply.data.blocker ?? `observer-approval-${reply.data.state}`)
          : 'observer-approval-unreadable',
      });
    }
  }
  return failures;
}

// ---------------------------------------------------------------------------------------------
// Final confirmation

function confirmationPath(run, number) {
  return path.join(run.directory, CONFIRMATIONS_DIR, `${number}.json`);
}

// What a confirmation states, without its time: the content of its digest and of the record.
function confirmationContent({ repository, pullRequest, target, head }, order) {
  return {
    schemaVersion: CONFIRMATION_SCHEMA_VERSION,
    approver: 'person',
    repository,
    pullRequest,
    target,
    head,
    orderSha256: order.sha256,
    source: 'interactive',
    plans: order.entries.map((entry) => ({
      file: path.posix.basename(entry.file),
      package: entry.package,
      digest: entry.digest,
    })),
  };
}

export function confirmationDigest(content) {
  return sha256(
    canonicalJson({ serialization: CONFIRMATION_SERIALIZATION_VERSION, confirmation: content }),
  );
}

// The state of a stored confirmation against the expected content. `stored` is null for a missing
// file and undefined for an unreadable one; only the exact content is `approved`. A well-formed
// record states its time either way.
export function decideConfirmation(stored, expected) {
  if (stored === null) return { state: 'absent', blocker: 'confirmation-absent' };
  const { time, ...content } = isObject(stored) ? stored : {};
  if (
    !hasExactKeys(stored, CONFIRMATION_KEYS) ||
    typeof time !== 'string' ||
    !Number.isFinite(Date.parse(time)) ||
    new Date(time).toISOString() !== time
  ) {
    return { state: 'absent', blocker: 'confirmation-malformed' };
  }
  if (canonicalJson(content) !== canonicalJson(expected)) {
    return { state: 'stale', time, blocker: 'confirmation-outdated' };
  }
  return { state: 'approved', time };
}

// The record of the run's confirmation of one pull request, judged against the expected content.
async function readConfirmation(run, number, expected, deps) {
  const file = await readGuardedState(
    run.context,
    confirmationPath(run, number),
    MAX_CONFIRMATION_BYTES,
    deps.fsPromises ?? fsPromises,
  );
  let stored = file.state === 'missing' ? null : undefined;
  if (file.state === 'ok') {
    try {
      stored = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(file.content));
      // The JSON value `null` is a malformed file, not a missing one.
      stored ??= undefined;
    } catch {
      stored = undefined;
    }
  }
  return decideConfirmation(stored, expected);
}

// The stored final confirmation of one exact pull request state: `{ state, time?, blocker? }`. It
// counts only beside the record of every run the new entries name. `evidence: false` reads none, for
// the view that offers a new one.
export async function finalConfirmation(input, order, deps) {
  if (input.evidence === false) return { state: 'absent', blocker: 'confirmation-not-evaluated' };
  const runs = await orderRuns(input, order, deps);
  if (!runsProven(runs)) return { state: 'absent', blocker: 'concept-run-unproven' };
  const run = runs.at(-1);
  let repository;
  try {
    repository = await repositoryIdentity(gitContext(deps.runner), input.cwd, {
      kind: 'plan',
      remoteUrl: input.remoteUrl,
    });
  } catch {
    return { state: 'absent', blocker: 'repository-unresolved' };
  }
  return readConfirmation(
    run,
    input.pullRequest,
    confirmationContent({ ...input, repository }, order),
    deps,
  );
}

// ---------------------------------------------------------------------------------------------
// Input validation

const VIEW_KEYS = ['cwd', 'runtimeRoot', 'artifactDir', 'number', 'expectedHead', 'expectedTarget'];
const SCHEMAS = Object.freeze({
  'order-append': {
    required: [
      'role',
      'runtimeRoot',
      'cwd',
      'artifactDir',
      'conceptRunId',
      'threadId',
      'package',
      'file',
      'commit',
    ],
    optional: [],
  },
  'confirmation-view': { required: VIEW_KEYS, optional: ['mode'] },
  'confirmation-write': {
    required: [...VIEW_KEYS, 'runState', 'invocation', 'confirmedDigest', 'confirmedWithdrawals'],
    optional: ['mode'],
  },
});

function requireInput(operation, input) {
  const { required, optional } = SCHEMAS[operation];
  const unknown = Object.keys(input).filter((key) => ![...required, ...optional].includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { fields: unknown });
  }
  const missing = required.filter((key) => input[key] === undefined);
  if (missing.length > 0) {
    fail('INVALID_INPUT', `missing input keys: ${missing.join(', ')}`, { fields: missing });
  }
  const invalid = (field, message) => fail('INVALID_INPUT', `${field} ${message}`, { field });
  for (const field of ['runtimeRoot', 'cwd']) {
    const value = input[field];
    if (typeof value !== 'string' || value.includes('\0') || !path.isAbsolute(value)) {
      invalid(field, 'must be an absolute path');
    }
  }
  const directory = input.artifactDir;
  if (
    typeof directory !== 'string' ||
    /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\\]/u.test(directory) ||
    /^(?:[A-Za-z]:|:)/.test(directory) ||
    (directory !== '.' && directory.split('/').some((part) => ['', '.', '..'].includes(part)))
  ) {
    invalid('artifactDir', 'must be a canonical repository-relative directory');
  }
  if (operation === 'order-append') {
    if (typeof input.threadId !== 'string' || input.threadId.trim() === '') {
      invalid('threadId', 'must be a thread ID');
    }
    if (typeof input.commit !== 'string' || !COMMIT.test(input.commit)) {
      invalid('commit', 'must be a full lower-case object ID');
    }
    const archive = path.posix.join(directory, ARCHIVE_DIR);
    if (
      typeof input.file !== 'string' ||
      path.posix.dirname(input.file) !== archive ||
      !PLAN_NAME.test(path.posix.basename(input.file)) ||
      input.file !== path.posix.join(archive, path.posix.basename(input.file))
    ) {
      invalid('file', 'must be an archived plan directly in the plan archive');
    }
    return;
  }
  if (!positive(input.number)) invalid('number', 'must be a pull request number');
  if (typeof input.expectedHead !== 'string' || !COMMIT.test(input.expectedHead)) {
    invalid('expectedHead', 'must be a full lower-case object ID');
  }
  if (!isSafeBaseRef(input.expectedTarget)) invalid('expectedTarget', 'must be a branch name');
  if (operation === 'confirmation-write') {
    for (const field of ['confirmedDigest', 'confirmedWithdrawals']) {
      if (!DIGEST.test(String(input[field]))) {
        invalid(field, 'must be a full lower-case SHA-256 digest');
      }
    }
  }
}

// ---------------------------------------------------------------------------------------------
// `order-append`

// The checkout as its own symlink-free top level, so the order file lands where Git tracks it.
async function checkoutRoot(cwd, deps) {
  let real;
  try {
    real = deps.fs.realpathSync(cwd);
  } catch {
    fail('INVALID_INPUT', 'cwd must be an existing directory', { field: 'cwd' });
  }
  const context = gitContext(deps.runner);
  const top = await deps.runner({
    executable: 'git',
    args: ['-C', real, 'rev-parse', '--show-toplevel'],
    cwd: real,
    env: context.env,
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (top?.error || top?.status !== 0 || String(top.stdout).replace(/\n$/, '') !== real) {
    fail('INVALID_INPUT', 'cwd must be the top level of a checkout', { field: 'cwd' });
  }
  return real;
}

// The order states what this checkout has integrated: the commit is its HEAD or an ancestor of it.
async function assertCommitInCheckout(root, commit, deps) {
  const result = await originalObjectRunner(deps.runner)({
    executable: 'git',
    cwd: root,
    args: ['merge-base', '--is-ancestor', commit, 'HEAD'],
    timeoutMs: GIT_TIMEOUT_MS,
  });
  if (result?.error || result?.status !== 0) {
    fail('COMMIT_NOT_IN_CHECKOUT', 'the commit is not HEAD of the checkout or an ancestor of it', {
      commit,
    });
  }
}

// Replaces the order file as read (`before`, null when it did not exist) in one step. A file that
// changed since, or a symlink that took its place, is kept and refused.
async function writeOrderFile(fs, target, content, before) {
  const changed = () =>
    fail('ORDER_FILE_CHANGED', 'the delivery order file changed since the read');
  const temporary = path.join(
    path.dirname(target),
    `.${path.basename(target)}.${randomBytes(8).toString('hex')}.tmp`,
  );
  try {
    await fs.writeFile(temporary, content, { flag: 'wx', mode: 0o644 });
    if (before === null) {
      await fs.link(temporary, target);
    } else {
      const current = await readBoundedFile(fs, target, MAX_ORDER_BYTES);
      if (current.state !== 'ok' || !sameFileRead(current, before)) changed();
      await fs.rename(temporary, target);
    }
  } catch (error) {
    if (error?.code === 'EEXIST') changed();
    if (error instanceof ConceptDeliveryError) throw error;
    fail('ORDER_WRITE_FAILED', `cannot write the delivery order file: ${error?.code ?? 'error'}`);
  } finally {
    await fs.unlink(temporary).catch(() => {});
  }
}

async function orderAppendOperation(input, deps) {
  // Checked before anything is read: only the observer states what was integrated in which order.
  if (input.role !== 'observer') {
    fail('ORDER_APPEND_FORBIDDEN', 'only the observer of the concept run writes the order', {
      role: typeof input.role === 'string' ? input.role : null,
    });
  }
  requireInput('order-append', input);
  const run = await readConceptRun(input, deps);
  if (run.blocker !== null || run.record.status !== 'open') {
    const blocker = run.blocker ?? 'run-not-open';
    fail(
      blocker === 'run-not-open' ? 'RUN_NOT_OPEN' : 'RUN_RECORD_INVALID',
      'the order needs the open concept run of this repository',
      { blocker },
    );
  }
  // A thread whose run was taken over states nothing any more.
  if (run.record.observer?.threadId !== input.threadId) {
    fail('NOT_OBSERVER', 'another thread observes this concept run', {
      observer: run.record.observer?.threadId ?? null,
    });
  }
  const reply = await observerOperation(
    'verify',
    {
      runtimeRoot: input.runtimeRoot,
      cwd: input.cwd,
      conceptRunId: input.conceptRunId,
      package: input.package,
      artifactDir: input.artifactDir,
      file: input.file,
      gate: 'pre-delivery',
      commit: input.commit,
    },
    deps,
  );
  if (!reply.ok) fail(reply.error.code, reply.error.message, reply.error.details);
  if (reply.data.state !== 'approved') {
    fail('OBSERVER_APPROVAL_REQUIRED', 'the plan has no valid observer approval at this commit', {
      state: reply.data.state,
      ...(reply.data.blocker === undefined ? {} : { blocker: reply.data.blocker }),
    });
  }
  const concept = run.record.concept.artifactId;
  const { text } = await readArtifactAtCommit(input, input.commit, deps);
  const { conceptPackage, error } = readConceptPackageHeader(text);
  const refuse = (blocker) =>
    fail('PLAN_NOT_ELIGIBLE', 'the plan does not belong into the delivery order', { blocker });
  if (
    error !== null ||
    conceptPackage?.concept !== concept ||
    conceptPackage.number !== input.package
  ) {
    refuse('concept-package-mismatch');
  }
  if (normativePayloadFromText(text).deltas === null) refuse('plan-without-deltas');

  const root = await checkoutRoot(input.cwd, deps);
  await assertCommitInCheckout(root, input.commit, deps);
  const file = orderFilePath(input.artifactDir, concept);
  const target = path.join(root, ...file.split('/'));
  await assertDirectoryChain(root, path.dirname(target));
  const read = await readBoundedFile(deps.fsPromises, target, MAX_ORDER_BYTES);
  if (!['ok', 'missing'].includes(read.state)) {
    fail('ORDER_FILE_INVALID', 'the delivery order file is unsafe', { reason: read.state });
  }
  const before = read.state === 'ok' ? read : null;
  let entries = [];
  if (before !== null) {
    let current = null;
    try {
      current = parseOrder(new TextDecoder('utf-8', { fatal: true }).decode(before.content), file);
    } catch {
      // Judged as malformed below.
    }
    if (current === null) fail('ORDER_FILE_INVALID', 'the delivery order file is malformed');
    entries = current;
  }
  const entry = {
    conceptRunId: input.conceptRunId,
    package: input.package,
    plan: path.posix.basename(input.file),
  };
  const result = (status, list, content) => ({
    status,
    concept,
    file,
    position: list.length,
    entry,
    orderSha256: sha256(content),
  });
  // An interrupted run may repeat its last step; any other repetition would change the order.
  if (entries.length > 0 && sameEntry(entries.at(-1), entry)) {
    return result('unchanged', entries, before.content);
  }
  if (entries.some(({ plan }) => plan === entry.plan)) {
    fail('ORDER_PLAN_REPEATED', 'the plan is already in the delivery order', { plan: entry.plan });
  }
  const next = [...entries, entry];
  const content = `${JSON.stringify(
    { schemaVersion: ORDER_SCHEMA_VERSION, concept, entries: next },
    null,
    2,
  )}\n`;
  if (Buffer.byteLength(content) > MAX_ORDER_BYTES) {
    fail('ORDER_FILE_INVALID', 'the delivery order file would exceed its size limit');
  }
  await writeOrderFile(deps.fsPromises, target, content, before);
  return result('appended', next, content);
}

// ---------------------------------------------------------------------------------------------
// `confirmation-view` and `confirmation-write`

// The digest over the withdrawals a view shows, per plan and independent of the order the forge lists
// them in. It belongs neither to the confirmation digest nor to the record.
function shownWithdrawalsDigest(plans) {
  const shown = plans.map(({ file, withdrawals }) => ({
    file,
    withdrawals: withdrawals.map((entry) => canonicalJson(entry)).sort(),
  }));
  return sha256(canonicalJson(shown));
}

// The view and, when it may be offered, the content and run a write needs.
async function buildConfirmation(input, deps) {
  if (typeof deps.prospectiveCheck !== 'function') {
    fail('INVALID_INPUT', 'concept-delivery requires the prospective squash check');
  }
  const prospective = await deps.prospectiveCheck(
    {
      cwd: input.cwd,
      runtimeRoot: input.runtimeRoot,
      tool: 'merge-gate',
      artifactDir: input.artifactDir,
      number: input.number,
      expectedHead: input.expectedHead,
      expectedTarget: input.expectedTarget,
      ...(input.mode === undefined ? {} : { mode: input.mode }),
    },
    { runner: deps.runner, ...deps.prospectiveDeps },
  );
  const view = {
    preamble: [...DELTA_DATA_PREAMBLE],
    offer: 'blocked',
    reason: null,
    pullRequest: input.number,
    head: input.expectedHead,
    target: input.expectedTarget,
  };
  const blocked = (reason, fields = {}) => ({ view: { ...view, reason, ...fields } });
  if (prospective.status === 'unsupported') {
    return blocked('no-verified-merge-route', { detail: prospective.reason });
  }
  if (prospective.status !== 'checked') return blocked(prospective.reason);
  const { base, check } = prospective;
  if (check.deliveryOrder === undefined) return blocked('no-delivery-order', { base });
  const { deliveryOrder } = check;
  const evidence = { base, failures: check.failures, deliveryOrder };
  const open = check.failures.filter(({ code }) => code !== 'delivery-confirmation-missing');
  if (open.length > 0 || deliveryOrder === null || check.failures.length !== 1) {
    // An approval failure's own blocker names the cause: identity, trust or incomplete evidence.
    const [first] = open;
    return blocked(
      first?.code === 'delta-approval-mismatch'
        ? (first.blocker ?? first.code)
        : (first?.code ?? 'confirmation-not-required'),
      evidence,
    );
  }
  const order = { ...deliveryOrder, entries: deliveryOrder.plans };
  const runs = await orderRuns(input, order, deps);
  if (!runsProven(runs)) {
    return blocked('concept-run-unproven', {
      ...evidence,
      runs: runs.map(({ conceptRunId, blocker }) => ({ conceptRunId, blocker })),
    });
  }
  const plans = [];
  for (const entry of order.entries) {
    const reply = await observerApproval(input, order, entry, input.expectedHead, deps);
    plans.push({
      ...entry,
      // Information beside the digest: who objected to exactly this plan, whenever that was.
      withdrawals: check.plans.find(({ file }) => file === entry.file).withdrawals,
      observer: reply.ok
        ? {
            state: reply.data.state,
            ...(reply.data.blocker === undefined ? {} : { blocker: reply.data.blocker }),
            ...(reply.data.verdict === undefined ? {} : { verdict: reply.data.verdict }),
          }
        : { state: 'unreadable', blocker: reply.error.code },
    });
  }
  const repository = await repositoryIdentity(gitContext(deps.runner), input.cwd, {
    kind: 'plan',
    remote: 'origin',
  });
  const content = confirmationContent({ ...view, repository }, order);
  const digest = confirmationDigest(content);
  const run = runs.at(-1);
  return {
    content,
    run,
    view: {
      ...view,
      offer: 'ready',
      repository,
      base,
      concept: order.concept,
      runOpen: runs.some(({ record }) => record.status === 'open'),
      runs: runs.map(({ conceptRunId, record }) => ({ conceptRunId, status: record.status })),
      plans,
      withdrawalsDigest: shownWithdrawalsDigest(plans),
      // What the record of an earlier confirmation is worth now; withdrawals are judged apart.
      storedConfirmation: await readConfirmation(run, input.number, content, deps),
      deliveryOrder,
      serializationVersion: CONFIRMATION_SERIALIZATION_VERSION,
      digest,
      digestPrefix: digestPrefix(digest),
    },
  };
}

async function confirmationViewOperation(input, deps) {
  requireInput('confirmation-view', input);
  return (await buildConfirmation(input, deps)).view;
}

async function confirmationWriteOperation(input, deps) {
  // Checked before anything is read, as for a receipt.
  if (input.runState !== 'interactive' || input.invocation !== 'top-level') {
    fail(
      'CONFIRMATION_WRITE_FORBIDDEN',
      'only a top-level interactive confirmation writes a final confirmation',
      {
        runState: typeof input.runState === 'string' ? input.runState : null,
        invocation: typeof input.invocation === 'string' ? input.invocation : null,
      },
    );
  }
  requireInput('confirmation-write', input);
  // Taken before the forge is read and cut to the forge's whole seconds, so a withdrawal that arrives
  // while this check runs is never older than the record.
  const time = new Date(Math.floor(deps.now() / 1000) * 1000).toISOString();
  const { view, content, run } = await buildConfirmation(input, deps);
  if (view.offer !== 'ready') {
    fail('CONFIRMATION_NOT_OFFERABLE', 'this pull request cannot be confirmed', {
      reason: view.reason,
      ...(view.detail === undefined ? {} : { detail: view.detail }),
    });
  }
  if (view.digest !== input.confirmedDigest) {
    fail('DIGEST_MISMATCH', 'the confirmed digest is not the current view digest', {
      digestPrefix: view.digestPrefix,
    });
  }
  if (view.withdrawalsDigest !== input.confirmedWithdrawals) {
    fail('WITHDRAWALS_CHANGED', 'the withdrawals differ from those shown with the confirmed view');
  }
  const { plans, ...head } = content;
  const record = { ...head, time, plans };
  const target = confirmationPath(run, input.number);
  await ensureGuardedDirectory(run.context, path.dirname(target));
  await atomicWrite(run.context, target, `${JSON.stringify(record, null, 2)}\n`);
  return {
    written: true,
    confirmation: path.relative(run.context.cwd, target).split(path.sep).join('/'),
    ...record,
    digest: view.digest,
    digestPrefix: view.digestPrefix,
  };
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  'order-append': orderAppendOperation,
  'confirmation-view': confirmationViewOperation,
  'confirmation-write': confirmationWriteOperation,
});

// Runs one operation and returns its envelope, never throwing. `deps.runner` is required;
// `deps.prospectiveCheck` is the injected check of the prospective squash result, called with
// `deps.prospectiveDeps` beside the runner.
export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CONCEPT_DELIVERY_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (!isObject(input)) fail('INVALID_INPUT', 'input must be a JSON object');
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'concept-delivery requires a process runner');
    }
    const data = await HANDLERS[operation](input, {
      ...deps,
      fs: deps.fs ?? nodeFs,
      fsPromises: deps.fsPromises ?? fsPromises,
      now: deps.now ?? (() => Date.now()),
    });
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  // The injected check belongs to a module this core must not import, so its error is known by name.
  const known =
    error instanceof ConceptDeliveryError ||
    error instanceof ConceptRunApprovalError ||
    error instanceof PlanApprovalError ||
    error instanceof RuntimeStateError ||
    error?.name === 'RequirementDeltasError';
  const details = known ? (error.details ?? {}) : {};
  return {
    ok: false,
    operation: CONCEPT_DELIVERY_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected concept-delivery failure',
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
