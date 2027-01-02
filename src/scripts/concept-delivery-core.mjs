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
//   do observer approvals and the receipts of follow-up plans count.
// - `finalConfirmation`: the stored confirmation of a person against one exact pull request state.
//
// A follow-up plan carries the changed requirement of one decision a person changed after its package was
// delivered. Its entry names that decision in `revises`. The field only selects the rule: such a plan
// needs a person's receipt, every other one the observer's approval, and neither replaces the other.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `order-append` (writes the checkout): adds an integrated plan to the concept's order file.
// - `order-append-follow-up` (writes the checkout): adds an archived, not yet committed follow-up plan
//   with the decision it changes. The run is the newest one here that recorded the pull request, open
//   or closed.
// - `requirement-check` (reads only; it may leave an unreferenced Git object): whether the planned commit
//   changes a requirement, or the deltas of a plan, that no approved follow-up plan covers.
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
import { canonicalCapabilitySpecs, requirementHash } from './capability-specs-core.mjs';
// Used only inside functions: that module reaches others that are still loading here.
import { DECISION_ID, parseDecisionRecord } from './concept-decisions-core.mjs';
import {
  CONCEPT_RUN_ID,
  ConceptRunApprovalError,
  executeOperation as observerOperation,
  readConceptRun,
  readConceptRuns,
} from './concept-run-approval-core.mjs';
// Used only inside functions: that module imports this one.
import { ConceptRunError, verifyObserver, isLocalRun } from './concept-run-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import {
  PlanApprovalError,
  approvalViewFromText,
  digestPrefix,
  gitContext,
  normativePayloadFromText,
  readArtifact,
  readArtifactAtCommit,
  readGuardedState,
  readPersonReceipt,
  readPlanWithdrawals,
  receiptRevokedBy,
  repositoryIdentity,
} from './plan-approval-core.mjs';
import {
  MAX_PLAN_BYTES,
  PLAN_CONTRACT_MAPPING,
  conceptNameValid,
  inventoryLines,
  planSectionsByMeaning,
  readConceptPackageHeader,
} from './plan-lint-core.mjs';
import { originalObjectRunner } from './pr-delivery-git-core.mjs';
import { executeOperation as trackerOperation } from './remote-tracker-core.mjs';
import {
  DELTA_DATA_PREAMBLE,
  DELTA_SECTION_MEANING,
  deltaPreconditions,
  deltaSummary,
  failure,
  specIndex,
} from './requirement-deltas-parse-core.mjs';
import { isObject, readBoundedFile, sameFileRead } from './runtime-file-primitives.mjs';
import {
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  ensureGuardedDirectory,
} from './runtime-state-guard.mjs';
import { commitReader, makeContext, readCommitText } from './system-state-core.mjs';

export const CONCEPT_DELIVERY_OPERATIONS = Object.freeze([
  'order-append',
  'order-append-follow-up',
  'requirement-check',
  'confirmation-view',
  'confirmation-write',
]);
export const ORDER_FILE_SUFFIX = '.delivery-order.json';
export const ORDER_SCHEMA_VERSION = 1;
export const CONFIRMATION_SCHEMA_VERSION = 1;
export const CONFIRMATION_SERIALIZATION_VERSION = 'delivery-confirmation/v1';
// The `Source` line that marks a follow-up plan, whatever its language.
export const FOLLOW_UP_SOURCE = 'effective-flow iterate';
// Publication blockers of a follow-up plan. They say nothing about a package integrated beside it.
export const FOLLOW_UP_WITHDRAWN = 'follow-up-approval-withdrawn';
export const FOLLOW_UP_UNAPPROVED = 'follow-up-approval-required';
export const FOLLOW_UP_REPAIRS = Object.freeze({
  [FOLLOW_UP_WITHDRAWN]:
    'settle the objection, then approve the archived follow-up plan again with `effective-flow review <archived plan path>` in a checkout that holds it, in an interactive session on the machine of the run; while it is not pushed, `effective-flow iterate` can take its change back instead',
  [FOLLOW_UP_UNAPPROVED]:
    'approve exactly this archived follow-up plan with `effective-flow review <archived plan path>` in a checkout that holds it, in an interactive session on the machine of the run',
});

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
// concept its name states, at least one entry, and every plan once. `revises` is the only optional key:
// the decision a follow-up plan changes, one of the entry's own package.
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
        (hasExactKeys(entry, ENTRY_KEYS) ||
          (hasExactKeys(entry, [...ENTRY_KEYS, 'revises']) &&
            packageOfDecision(entry.revises) === entry.package)) &&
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

// The package a decision ID names, or null for any other value.
function packageOfDecision(id) {
  const match = typeof id === 'string' ? DECISION_ID.exec(id) : null;
  return match === null ? null : Number(match[1]);
}

const NOT_A_FOLLOW_UP = Object.freeze({
  blocker: 'not-a-follow-up-plan',
  repair:
    'take back the edit of the delivery order file and of the plan; only `order-append-follow-up` writes `revises`, for a plan that `effective-flow iterate` wrote',
});

// Why an entry and the text of its plan contradict each other, or null: `revises` belongs to a follow-up
// plan and to no other one. The field selects which approval counts, so the plan itself has to confirm it.
function revisesProblem(entry, text) {
  if (entry.revises === undefined) {
    return planSources(text).includes(FOLLOW_UP_SOURCE)
      ? {
          subject: 'the entry of a follow-up plan names no decision',
          blocker: 'follow-up-plan-without-decision',
          repair:
            'restore the entry as `order-append-follow-up` wrote it, with the decision in `revises`; a plan of a package never has the Source `effective-flow iterate`',
        }
      : null;
  }
  return isFollowUpPlan(text)
    ? null
    : {
        subject: 'an entry with a changed decision names no follow-up plan',
        ...NOT_A_FOLLOW_UP,
        revises: entry.revises,
      };
}

const DECISION_CHANGE_MISSING = 'decision-change-missing';

// Whether a decision record holds the change of `entry.revises` that names the entry's own plan. Later
// changes are added below it, so the entry stays true after them.
const recordsChange = ({ decisions }, { revises, plan }) =>
  decisions.some(
    ({ id, changes }) =>
      id === revises && changes.some(({ followUpPlan }) => followUpPlan === plan),
  );

// Returns `(entry) => problem | null`: whether the decision an entry names really was changed with the
// entry's plan. The record lies in the archived plan of the package, which such a change always alters, so
// only plans that differ from the target are read. This binds the entry to a second file of the same
// commit and needs no run record, so every caller of the order can ask it, the merge included.
function decisionChanges(target, candidate, archive, concept) {
  let read;
  const load = async () => {
    const [old, next] = [await plansOf(target, archive), await plansOf(candidate, archive)];
    const plans = [];
    for (const [name, { oid, kind }] of next ?? []) {
      const was = old?.get(name);
      if (was?.oid === oid && was.kind === kind) continue;
      const file = path.posix.join(archive, name);
      const { status, text } = await readCommitText(candidate, file, MAX_PLAN_BYTES);
      if (status !== 'ok') {
        plans.push({ file, number: null, record: { state: 'unreadable' } });
        continue;
      }
      const { conceptPackage, error } = readConceptPackageHeader(text);
      const record = parseDecisionRecord(text);
      if (record.state === 'absent') continue;
      if (error !== null) plans.push({ file, number: null, record: { state: 'unreadable' } });
      else if (conceptPackage?.concept === concept) {
        plans.push({ file, number: conceptPackage.number, record });
      }
    }
    return plans;
  };
  return async (entry) => {
    read ??= await load();
    const own = read.filter(({ number }) => number === entry.package);
    const broken =
      own.find(({ record }) => record.state !== 'ok') ??
      (own.length === 0 ? read.find(({ number }) => number === null) : undefined);
    if (broken !== undefined) {
      const { line } = broken.record;
      return {
        subject: 'the decision record of the changed decision cannot be read',
        blocker: 'decision-record-unreadable',
        revises: entry.revises,
        repair: `repair the decision record in ${broken.file}${Number.isInteger(line) ? `, line ${line}` : ''}: it has to show the change of ${entry.revises} with this follow-up plan`,
      };
    }
    return own.length === 1 && recordsChange(own[0].record, entry)
      ? null
      : {
          subject: 'no recorded change of the decision names this follow-up plan',
          blocker: DECISION_CHANGE_MISSING,
          revises: entry.revises,
          repair: `restore the change of ${entry.revises} with this follow-up plan in the decision record of ${own.length === 1 ? own[0].file : `the one archived plan of package ${entry.package}`}, as \`effective-flow iterate\` wrote it`,
        };
  };
}

// The Markdown files directly in a plan directory of a commit by name, or null when it is no directory.
async function plansOf(reader, directory) {
  // The root of a commit is the empty path, also for a plan directory `.`.
  const entry = await reader.entry(directory === '.' ? '' : directory);
  if (entry === null) return new Map();
  if (entry.kind !== 'tree') return null;
  return new Map(
    (await reader.children(entry.oid))
      .filter(({ name }) => name.endsWith('.md'))
      .map((item) => [item.name, item]),
  );
}

// `revises` counts too: it decides which approval the plan needs.
export const sameEntry = (left, right) =>
  [...ENTRY_KEYS, 'revises'].every((key) => left[key] === right[key]);
const revisesOf = ({ revises }) => (revises === undefined ? {} : { revises });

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
  const changeProblem = decisionChanges(target, candidate, path.posix.dirname(file), concept);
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
    const problem =
      revisesProblem(entry, text) ??
      (entry.revises === undefined ? null : await changeProblem(entry));
    if (problem !== null) {
      const { subject, ...named } = problem;
      failures.push({
        ...failure('delta-order-invalid', null, `${subject}: ${plan.file}`),
        path: plan.file,
        plan: plan.file,
        ...named,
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
      ...revisesOf(entry),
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

// The names of the plans that the run records of this machine keep for the packages of a concept. Their
// plans were approved as package plans, and no edit of a plan, its record or the order file changes that.
function packagePlanNames(runs, concept) {
  return new Set(
    runs
      .filter(({ record }) => record?.concept?.artifactId === concept)
      .flatMap(({ record }) => (Array.isArray(record.packages) ? record.packages : []))
      .flatMap((entry) => [entry?.plan?.path, entry?.implementation?.archivePath])
      .filter((file) => typeof file === 'string')
      .map((file) => path.posix.basename(file)),
  );
}

// The failures of entries that call the plan of a package a follow-up plan, or whose run cannot tell.
async function packagePlanFailures({ cwd, runtimeRoot }, order, deps) {
  const claimed = order.entries.filter(({ revises }) => revises !== undefined);
  if (claimed.length === 0) return [];
  const runs = await readConceptRuns({ cwd, runtimeRoot }, deps);
  const known = new Set(
    runs.filter(({ blocker }) => blocker === null).map(({ conceptRunId }) => conceptRunId),
  );
  const unproven = claimed.find(({ conceptRunId }) => !known.has(conceptRunId));
  if (unproven !== undefined) {
    return [
      {
        ...failure('delta-approval-mismatch', null, unproven.file),
        path: unproven.file,
        plan: unproven.file,
        revises: unproven.revises,
        blocker: 'concept-run-unproven',
        repair: `restore the record of the concept run ${unproven.conceptRunId}, or work on the machine that holds it`,
      },
    ];
  }
  const names = packagePlanNames(runs, order.concept);
  return claimed
    .filter(({ plan }) => names.has(plan))
    .map((entry) => ({
      ...failure(
        'delta-order-invalid',
        null,
        `the run records it as a package plan: ${entry.file}`,
      ),
      path: entry.file,
      plan: entry.file,
      ...NOT_A_FOLLOW_UP,
      revises: entry.revises,
    }));
}

// ---------------------------------------------------------------------------------------------
// Publication evidence

// Whether the candidate may be pushed to the stated pull request: `{ blocker }`, or `{ blocker: null,
// remote, identity, head }`. The pull request is read here, with the provider-neutral read of GitHub and
// Gitea: open, of this repository, on the checked target tip, with its current head inside the candidate.
async function readPushTarget(input, number, { runner, resolveRemoteUrl }) {
  let remote;
  try {
    remote = await resolveRemoteUrl();
  } catch {
    return { blocker: 'forge-read-failed' };
  }
  let identity;
  try {
    identity = await repositoryIdentity(gitContext(runner), input.cwd, {
      kind: 'plan',
      remoteUrl: remote,
    });
  } catch {
    return { blocker: 'pull-request-identity-unproven' };
  }
  const reply = await trackerOperation(
    'pr-read',
    { cwd: input.cwd, number, remote, deliveryIdentity: true },
    { runner },
  );
  if (reply?.ok !== true) return { blocker: 'forge-read-failed' };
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
    return { blocker: 'pull-request-identity-unproven' };
  }
  if (pr.state !== 'open' || pr.deliveryIdentity.merged === true) {
    return { blocker: 'pull-request-not-open' };
  }
  const git = (args) =>
    originalObjectRunner(runner)({
      executable: 'git',
      cwd: input.cwd,
      args,
      timeoutMs: GIT_TIMEOUT_MS,
    });
  const ref = `refs/heads/${pr.base}`;
  const listed = await git(['ls-remote', '--exit-code', '--refs', remote, ref]);
  if (listed?.status !== 0 || listed.error) return { blocker: 'target-unreadable' };
  if (String(listed.stdout).trim() !== `${input.base}\t${ref}`) return { blocker: 'target-moved' };
  // A head whose object is missing is not contained either: the candidate's history is complete.
  const contained = await git(['merge-base', '--is-ancestor', head, input.candidate]);
  return contained?.status === 0 && !contained.error
    ? { blocker: null, remote, identity, head }
    : { blocker: 'pull-request-head-not-contained' };
}

// The failure of a pushed entry the candidate changes, or null. An entry of a follow-up plan stays as it
// was pushed, and no pushed entry gains, loses or changes its `revises`: that would swap the approval its
// plan needs. The target alone cannot show this, because it lacks the entries of an open pull request.
async function pushedEntryFailure(input, order, head, { runner }) {
  const reader = (commit) =>
    commitReader(makeContext({ runner, strictCommitReads: true }), input.cwd, commit);
  const changed = (subject) => ({
    ...failure('delta-order-invalid', null, subject),
    path: order.file,
    blocker: 'pushed-entry-changed',
  });
  const pushed = await readCommitText(reader(head), order.file, MAX_ORDER_BYTES);
  if (pushed.status === 'absent') return null;
  const now = await readCommitText(reader(input.candidate), order.file, MAX_ORDER_BYTES);
  const before = pushed.status === 'ok' ? parseOrder(pushed.text, order.file) : null;
  const after = now.status === 'ok' ? (parseOrder(now.text, order.file) ?? []) : [];
  if (before === null) {
    // What a damaged file said about follow-up plans is unknown; without one there is nothing to keep.
    return after.some(({ revises }) => revises !== undefined) ||
      pushed.status !== 'ok' ||
      pushed.text.includes('"revises"')
      ? changed('the pushed delivery order file cannot be read')
      : null;
  }
  const wrong = before.find((entry) => {
    const next = after.find(({ plan }) => plan === entry.plan);
    return next === undefined
      ? entry.revises !== undefined
      : entry.revises !== next.revises || (entry.revises !== undefined && !sameEntry(entry, next));
  });
  return wrong === undefined ? null : changed(`a pushed entry changed: ${wrong.plan}`);
}

// Judges the follow-up plans of the order by the person's receipt for their exact view at the candidate
// and by the withdrawals on the recorded pull request, which are read once and only when a receipt is
// valid. `target` is what `readPushTarget` proved. Marks each approved plan and returns the failures, each
// naming its `plan` and `revises`. A withdrawn or missing approval has its own blocker, so a later run
// never counts it against the package it integrates.
async function followUpFailures(input, order, { plans, runs, target }, deps) {
  const failures = [];
  const { remote: remoteUrl, identity } = target;
  let read;
  for (const entry of order.entries.filter(({ revises }) => revises !== undefined)) {
    const plan = plans.find(({ file }) => file === entry.file);
    const refuse = (blocker, detail) =>
      failures.push({
        ...failure('delta-publication-refused', null, entry.file),
        ids: plan.ids,
        plan: entry.file,
        revises: entry.revises,
        blocker,
        detail,
        ...(FOLLOW_UP_REPAIRS[blocker] === undefined ? {} : { repair: FOLLOW_UP_REPAIRS[blocker] }),
      });
    const { record } = runs.find(({ conceptRunId }) => conceptRunId === entry.conceptRunId);
    if (record.pullRequest === undefined) {
      refuse('pull-request-not-recorded', 'follow-up-run');
      continue;
    }
    if (record.forgeRepository !== undefined && record.forgeRepository !== identity) {
      refuse('pull-request-identity-unproven', 'other-repository');
      continue;
    }
    const receipt = await readPersonReceipt(
      {
        cwd: input.cwd,
        runtimeRoot: input.runtimeRoot ?? input.cwd,
        artifactDir: path.posix.dirname(path.posix.dirname(order.file)),
        file: entry.file,
        commit: input.candidate,
      },
      { digest: plan.digest, remoteUrl },
      { runner: deps.runner },
    );
    if (receipt.state !== 'approved') {
      refuse(FOLLOW_UP_UNAPPROVED, receipt.blocker);
      continue;
    }
    read ??= await readPlanWithdrawals(
      {
        cwd: input.cwd,
        pullRequest: record.pullRequest,
        repository: identity,
        remoteUrl,
      },
      { runner: deps.runner },
    );
    if (read.blocker !== null) {
      refuse(read.blocker, read.detail);
      continue;
    }
    const revoked = read.revocation(receipt);
    if (revoked === 'withdrawn') refuse(FOLLOW_UP_WITHDRAWN, 'approval-withdrawn');
    else if (revoked === 'forge-read-failed') refuse(revoked, 'withdrawal-author-unknown');
    else if (revoked !== null) refuse(FOLLOW_UP_UNAPPROVED, revoked);
    else {
      plan.approval = {
        approved: true,
        approver: 'person',
        revises: entry.revises,
        conceptRunId: entry.conceptRunId,
        package: entry.package,
        pullRequest: record.pullRequest,
      };
    }
  }
  return failures;
}

// Whether the candidate may be pushed to the run's pull request (`input.publication`): the run
// records decide which pull request that is, every package plan needs its observer approval and every
// follow-up plan the person's. Returns the failures, those of follow-up plans first, and marks each
// approved plan. This evidence never permits a merge.
export async function publicationEvidence(input, order, plans, deps) {
  const refuse = (blocker) => [
    { ...failure('delta-publication-refused', null, order.file), blocker },
  ];
  const runs = await orderRuns(input, order, deps);
  if (!runsProven(runs)) return refuse('concept-run-unproven');
  const claimed = await packagePlanFailures(
    { cwd: input.cwd, runtimeRoot: input.runtimeRoot ?? input.cwd },
    order,
    deps,
  );
  if (claimed.length > 0) return claimed;
  const number = input.publication.pullRequest;
  const recorded = runs.map(({ record }) => record.pullRequest);
  const failures = [];
  if (number === undefined) {
    if (recorded.some((value) => value !== undefined)) return refuse('pull-request-recorded');
    // A follow-up plan changes a delivered package, so its pull request exists.
    if (order.entries.some(({ revises }) => revises !== undefined)) {
      return refuse('pull-request-not-recorded');
    }
    if (runs.at(-1).record.status !== 'open') return refuse('run-not-open');
  } else {
    if (recorded.at(-1) === undefined) return refuse('pull-request-not-recorded');
    if (recorded.some((value) => value !== undefined && value !== number)) {
      return refuse('pull-request-mismatch');
    }
    const target = await readPushTarget(input, number, deps);
    if (target.blocker !== null) return refuse(target.blocker);
    const changed = await pushedEntryFailure(input, order, target.head, deps);
    if (changed !== null) return [changed];
    failures.push(...(await followUpFailures(input, order, { plans, runs, target }, deps)));
  }
  for (const entry of order.entries.filter(({ revises }) => revises === undefined)) {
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
  'order-append-follow-up': {
    required: [
      'runtimeRoot',
      'cwd',
      'artifactDir',
      'pullRequest',
      'file',
      'revises',
      'decisionPlan',
    ],
    optional: [],
  },
  'requirement-check': {
    required: ['runtimeRoot', 'cwd', 'artifactDir', 'prHead'],
    optional: ['tree', 'mode'],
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
  const requireArchived = (field) => {
    const file = input[field];
    const archive = path.posix.join(directory, ARCHIVE_DIR);
    if (
      typeof file !== 'string' ||
      path.posix.dirname(file) !== archive ||
      !PLAN_NAME.test(path.posix.basename(file)) ||
      file !== path.posix.join(archive, path.posix.basename(file))
    ) {
      invalid(field, 'must be an archived plan directly in the plan archive');
    }
  };
  const requireOid = (field) => {
    if (typeof input[field] !== 'string' || !COMMIT.test(input[field])) {
      invalid(field, 'must be a full lower-case object ID');
    }
  };
  if (operation === 'order-append') {
    if (typeof input.threadId !== 'string' || input.threadId.trim() === '') {
      invalid('threadId', 'must be a thread ID');
    }
    requireOid('commit');
    requireArchived('file');
    return;
  }
  if (operation === 'order-append-follow-up') {
    if (!positive(input.pullRequest)) invalid('pullRequest', 'must be a pull request number');
    if (packageOfDecision(input.revises) === null) {
      invalid('revises', 'must be a decision ID such as 3-D5');
    }
    requireArchived('file');
    requireArchived('decisionPlan');
    return;
  }
  if (operation === 'requirement-check') {
    requireOid('prHead');
    if (input.tree !== undefined) requireOid('tree');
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
  if (isLocalRun(run.record)) await verifyObserver(run, input, deps);
  else if (run.record.observer?.threadId !== input.threadId) {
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
  return appendEntry(
    root,
    { artifactDir: input.artifactDir, concept },
    {
      conceptRunId: input.conceptRunId,
      package: input.package,
      plan: path.posix.basename(input.file),
    },
    deps,
  );
}

// Adds one entry at the end of the concept's order file in the checkout `root`.
async function appendEntry(root, { artifactDir, concept }, entry, deps) {
  const file = orderFilePath(artifactDir, concept);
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
// `order-append-follow-up`

const SOURCE_LABELS = PLAN_CONTRACT_MAPPING.filter(({ meaning }) => meaning === 'Source').flatMap(
  ({ de, en }) => [...de, ...en],
);

function planSources(text) {
  const lines = inventoryLines(text).filter(({ inFence }) => !inFence);
  return lines.flatMap(({ text: line }) =>
    SOURCE_LABELS.filter((label) => line.startsWith(`${label} `)).map((label) =>
      line.slice(label.length).trim(),
    ),
  );
}

// Whether a plan says that `iterate` wrote it for a changed decision. Such a plan holds no scored
// decisions of its own, so a decision record marks the plan of a package.
function isFollowUpPlan(text) {
  const sources = planSources(text);
  return (
    sources.length === 1 &&
    sources[0] === FOLLOW_UP_SOURCE &&
    parseDecisionRecord(text).state === 'absent'
  );
}

// The decision a follow-up plan changes when the commit `oid`, the fetched tip of the plan's base branch,
// already delivers exactly this file: `{ revises }`, else null. It holds the same bytes in the archive,
// they are a follow-up plan, and the order file of its concept there names it with `revises` for its own
// package. All proof comes from that commit, so nothing in a checkout can claim it.
export async function deliveredFollowUp({ cwd, artifactDir, file, bytesHash, oid }, { runner }) {
  if (path.posix.dirname(file) !== path.posix.join(artifactDir, ARCHIVE_DIR)) return null;
  const context = makeContext({ runner: originalObjectRunner(runner), strictCommitReads: true });
  try {
    const reader = commitReader(context, cwd, oid);
    const plan = await readCommitText(reader, file, MAX_PLAN_BYTES);
    if (plan.status !== 'ok') return null;
    // The strict decoding drops a byte order mark; such a plan does not match and stays refused.
    if (createHash('sha256').update(plan.text).digest('hex') !== bytesHash) return null;
    const { conceptPackage, error } = readConceptPackageHeader(plan.text);
    if (error !== null || conceptPackage === null || !isFollowUpPlan(plan.text)) return null;
    const orderFile = orderFilePath(artifactDir, conceptPackage.concept);
    const order = await readCommitText(reader, orderFile, MAX_ORDER_BYTES);
    if (order.status !== 'ok') return null;
    const entry = (parseOrder(order.text, orderFile) ?? []).find(
      ({ plan: name }) => name === path.posix.basename(file),
    );
    return entry?.revises !== undefined && entry.package === conceptPackage.number
      ? { revises: entry.revises }
      : null;
  } catch {
    // An unreadable commit proves nothing, and the refusal of the comparison stands.
    return null;
  }
}

// The newest run on this machine that recorded the pull request, open or closed, and all runs. A
// newer record that cannot be read may be the right one, so it refuses.
async function runOfPullRequest(input, deps) {
  const runs = await readConceptRuns(input, deps);
  const run = runs.findLast(({ record }) => record?.pullRequest === input.pullRequest);
  const damaged = runs
    .slice(run === undefined ? 0 : runs.indexOf(run) + 1)
    .find(({ blocker }) => blocker === 'run-record-invalid');
  if (damaged !== undefined) {
    fail('RUN_RECORD_INVALID', 'a newer concept run record cannot be read', {
      conceptRunId: damaged.conceptRunId,
    });
  }
  if (run === undefined) {
    fail('RUN_NOT_FOUND', 'no concept run on this machine recorded the pull request', {
      pullRequest: input.pullRequest,
    });
  }
  return { run, runs };
}

// The plan is not committed yet, so everything is read from the checkout: one commit then holds the
// code, the specs, the archived plan, the changed decision and this entry.
async function orderAppendFollowUpOperation(input, deps) {
  requireInput('order-append-follow-up', input);
  const root = await checkoutRoot(input.cwd, deps);
  const number = packageOfDecision(input.revises);
  const { run, runs } = await runOfPullRequest(input, deps);
  const concept = run.record.concept.artifactId;
  const refuse = (blocker, plan) =>
    fail('PLAN_NOT_ELIGIBLE', 'the plan does not belong into the delivery order', {
      blocker,
      plan,
    });
  const read = (file) =>
    readArtifact({ cwd: root, artifactDir: input.artifactDir, file }, deps.fs).text;
  const ownPackage = (text) => {
    const { conceptPackage, error } = readConceptPackageHeader(text);
    return (
      error === null && conceptPackage?.concept === concept && conceptPackage.number === number
    );
  };

  const text = read(input.file);
  if (!ownPackage(text)) refuse('concept-package-mismatch', input.file);
  const planName = path.posix.basename(input.file);
  if (packagePlanNames(runs, concept).has(planName) || !isFollowUpPlan(text))
    refuse('not-a-follow-up-plan', input.file);
  const { deltas, failures } = normativePayloadFromText(text);
  if (deltas === null) refuse('plan-without-deltas', input.file);
  if (failures.length > 0) refuse('requirement-deltas-invalid', input.file);

  const decided = read(input.decisionPlan);
  if (!ownPackage(decided)) refuse('concept-package-mismatch', input.decisionPlan);
  const record = parseDecisionRecord(decided);
  if (record.state !== 'ok') refuse(`decision-record-${record.state}`, input.decisionPlan);
  if (!record.decisions.some(({ id }) => id === input.revises)) {
    refuse('unknown-decision', input.decisionPlan);
  }
  if (!recordsChange(record, { revises: input.revises, plan: planName })) {
    refuse(DECISION_CHANGE_MISSING, input.decisionPlan);
  }

  const receipt = await readPersonReceipt(
    {
      cwd: root,
      runtimeRoot: input.runtimeRoot,
      artifactDir: input.artifactDir,
      file: input.file,
    },
    {},
    { runner: deps.runner, fs: deps.fs, fsPromises: deps.fsPromises },
  );
  if (receipt.state !== 'approved') {
    fail('PERSON_APPROVAL_REQUIRED', 'a person has not approved exactly this archived plan', {
      state: receipt.state,
      blocker: receipt.blocker,
    });
  }
  const { forgeRepository } = run.record;
  if (forgeRepository !== undefined && forgeRepository !== receipt.repository) {
    fail('RUN_RECORD_INVALID', 'the concept run belongs to another forge repository', {
      blocker: 'repository-mismatch',
    });
  }
  const entry = {
    conceptRunId: run.conceptRunId,
    package: number,
    plan: planName,
    revises: input.revises,
  };
  return appendEntry(root, { artifactDir: input.artifactDir, concept }, entry, deps);
}

// ---------------------------------------------------------------------------------------------
// `requirement-check`

// The planned commit as an unreferenced commit object, because specs and plans are read at commits: its
// tree is the given one or the index, its parent the pull request's head. Fixed names and dates make a
// repeated check reuse the object.
async function plannedCommit(root, { prHead, tree }, deps) {
  const context = gitContext(deps.runner);
  const git = async (args, env = {}) => {
    const result = await deps.runner({
      executable: 'git',
      args: ['-C', root, ...args],
      cwd: root,
      env: { ...context.env, ...env },
      timeoutMs: GIT_TIMEOUT_MS,
    });
    const stdout = String(result?.stdout ?? '').trim();
    return result?.status === 0 && !result.error && COMMIT.test(stdout) ? stdout : null;
  };
  const resolve = (name) => git(['rev-parse', '--verify', '-q', '--end-of-options', name]);
  if ((await resolve(`${prHead}^{commit}`)) !== prHead) {
    fail('COMMIT_NOT_FOUND', 'the head of the pull request is not here; fetch it first', {
      field: 'prHead',
    });
  }
  const planned = tree === undefined ? await git(['write-tree']) : await resolve(`${tree}^{tree}`);
  if (planned === null || (tree !== undefined && planned !== tree)) {
    fail('TREE_UNREADABLE', 'the planned tree cannot be read; resolve and stage every change', {
      field: tree === undefined ? 'index' : 'tree',
    });
  }
  const identity = { NAME: 'Effective Flow', EMAIL: 'effective-flow@localhost', DATE: '@0 +0000' };
  const commit = await git(
    ['commit-tree', planned, '-p', prHead, '-m', 'requirement check'],
    Object.fromEntries(
      ['AUTHOR', 'COMMITTER'].flatMap((role) =>
        Object.entries(identity).map(([key, value]) => [`GIT_${role}_${key}`, value]),
      ),
    ),
  );
  if (commit === null) fail('TREE_UNREADABLE', 'the planned commit cannot be prepared');
  return { commit, tree: planned };
}

// The archived plans whose requirement deltas differ between two commits: `{ plans, contents, failures }`
// in the form `readDeliveryOrder` takes. A plan that changed elsewhere only, such as in its decision
// record, is not among them. A changed plan that cannot be read, a deleted one and a dropped section fail,
// and so does a new or changed delta section of a plan beside the archive, which no push would accept, and
// the loss of one that did not move to the archive.
async function changedDeltaPlans(before, after, archive) {
  const active = path.posix.dirname(archive);
  const versions = [await plansOf(before, archive), await plansOf(after, archive)];
  const open = [await plansOf(before, active), await plansOf(after, active)];
  if ([...versions, ...open].includes(null)) {
    return { failures: [{ ...failure('delta-target-unreadable', null, archive), path: archive }] };
  }
  const [old, next] = versions;
  const sectionOf = async (reader, file, entry) => {
    if (entry === undefined) return { key: null };
    const read = await readCommitText(reader, file, MAX_PLAN_BYTES);
    if (read.status !== 'ok') return { unreadable: read.status };
    const { payload, deltas, failures } = normativePayloadFromText(read.text);
    if (deltas === null) return { key: null };
    // A section that does not parse counts as written.
    const raw = planSectionsByMeaning(read.text, DELTA_SECTION_MEANING).map(({ body }) => body);
    return { key: canonicalJson(payload ?? raw), text: read.text, deltas, failures };
  };
  const plans = [];
  const contents = new Map();
  const failures = [];
  for (const name of [...new Set([...old.keys(), ...next.keys()])].sort()) {
    const [was, now] = versions.map((entries) => entries.get(name));
    if (was?.oid === now?.oid && was?.kind === now?.kind) continue;
    const file = path.posix.join(archive, name);
    const add = (code) => failures.push({ ...failure(code, null, file), path: file });
    const from = await sectionOf(before, file, was);
    const to = await sectionOf(after, file, now);
    if (from.unreadable ?? to.unreadable) add('delta-target-unreadable');
    else if (from.key === to.key) continue;
    else if (now === undefined) add('delta-plan-deleted');
    else if (to.key === null) add('delta-section-dropped');
    else if (to.failures.length > 0) {
      failures.push(...to.failures.map((entry) => ({ ...entry, path: file })));
    } else {
      const { digest } = approvalViewFromText(to.text, { kind: 'plan' });
      plans.push({ file, digest });
      contents.set(file, { text: to.text, deltas: to.deltas });
    }
  }
  for (const name of [...new Set([...open[0].keys(), ...open[1].keys()])].sort()) {
    const [was, now] = open.map((entries) => entries.get(name));
    if (was?.oid === now?.oid && was?.kind === now?.kind) continue;
    const file = path.posix.join(active, name);
    const add = (code, fields) =>
      failures.push({ ...failure(code, null, file), path: file, ...fields });
    const from = await sectionOf(before, file, was);
    const to = await sectionOf(after, file, now);
    const moved = await sectionOf(after, path.posix.join(archive, name), next.get(name));
    if (from.unreadable ?? to.unreadable ?? moved.unreadable) add('delta-target-unreadable');
    else if (to.key !== null && to.key !== from.key) {
      add('delta-plan-unarchived', {
        repair:
          'leave the open plan out of this commit; its archived version belongs into one commit with its order entry and its change',
      });
    } else if (from.key !== null && to.key === null && moved.key === null) {
      const gone = now === undefined && !next.has(name);
      add(gone ? 'delta-plan-deleted' : 'delta-section-dropped', {
        repair:
          'leave the open plan and its Requirement deltas section as the pushed branch holds it',
      });
    }
  }
  return { plans, contents, failures };
}

// The spec set of one commit as the fold compares it, or the reason it cannot be judged.
async function specsAt(input, root, oid, deps) {
  // `iterate` resolves its configuration with a mode; this check belongs to its pull request runs.
  const { mode = 'pr' } = input;
  let data;
  try {
    data = await canonicalCapabilitySpecs(
      { cwd: root, tool: 'iterate', mode, oid },
      { runner: originalObjectRunner(deps.runner), strictCommitReads: true },
    );
  } catch (error) {
    return { reason: error?.code ?? 'specs-unreadable' };
  }
  if (data.status !== 'ok') return { reason: data.reason ?? data.status };
  if (data.visibility === 'hidden') return { reason: 'hidden-mode' };
  const unread =
    data.commit !== oid ||
    data.files.some(({ status }) => ['unsafe-path', 'unreadable'].includes(status)) ||
    data.diagnostics.some(
      ({ code, unread: count }) =>
        ['spec-unsafe-path', 'spec-unreadable'].includes(code) || (count ?? 0) > 0,
    );
  return unread
    ? { reason: 'specs-incomplete' }
    : { reason: null, index: specIndex(data), specDir: data.specDir.path };
}

// The IDs whose planned state is exactly what the approved plans of this pull request prescribe, although
// the pushed branch holds another one: the repair of a spec that somebody edited after its plan was applied.
// The proof is the fold of the merge check, from the point where the branch left the run's delivery base
// to the planned commit, over every plan since then, each with its valid approval: the observer's for a
// package, the person's for a follow-up plan. An ID counts only when such a plan touches it and the
// planned state equals the fold. Without the run record, its delivery base here or one of the approvals
// nothing is proven.
async function restoredRequirements(input, root, { commit, after, archive, candidate }, deps) {
  const none = new Set();
  const git = async (args) => {
    const result = await originalObjectRunner(deps.runner)({
      executable: 'git',
      cwd: root,
      args: ['-C', root, ...args],
      timeoutMs: GIT_TIMEOUT_MS,
    });
    const stdout = String(result?.stdout ?? '').trim();
    return result?.status === 0 && !result.error && COMMIT.test(stdout) ? stdout : null;
  };
  // Any order file of the planned commit names its runs; a pull request has exactly one that changed.
  const context = makeContext({
    runner: originalObjectRunner(deps.runner),
    strictCommitReads: true,
  });
  const entry = await after.entry(archive);
  const names = entry?.kind === 'tree' ? await after.children(entry.oid) : [];
  for (const { name } of names.filter((item) => item.name.endsWith(ORDER_FILE_SUFFIX))) {
    const file = path.posix.join(archive, name);
    const listed = await readCommitText(after, file, MAX_ORDER_BYTES);
    const last = (listed.status === 'ok' ? parseOrder(listed.text, file) : null)?.at(-1);
    if (last === undefined) continue;
    const [run] = await orderRuns(
      { cwd: root, runtimeRoot: input.runtimeRoot },
      { concept: path.posix.basename(name, ORDER_FILE_SUFFIX), entries: [last] },
      deps,
    );
    const deliveryBase = run.blocker === null ? run.record.deliveryBase : undefined;
    if (typeof deliveryBase !== 'string' || !isSafeBaseRef(deliveryBase)) continue;
    const base = await git(['merge-base', '--all', `refs/remotes/${deliveryBase}`, input.prHead]);
    if (base === null) continue;
    const before = commitReader(context, root, base);
    const files = await changedOrderFiles(before, after, archive);
    if (files.length !== 1 || files[0] !== file) continue;
    const { plans, contents, failures } = await changedDeltaPlans(before, after, archive);
    const specs = await specsAt(input, root, base, deps);
    if (failures.length > 0 || specs.reason !== null) continue;
    const { order } = await readDeliveryOrder({
      target: before,
      candidate: after,
      files,
      plans,
      contents,
    });
    if (order === null || !(await everyPlanApproved(input, root, order, commit, deps))) continue;
    const fold = combineDeliveryOrder(order, {
      target: specs.index,
      candidate,
      specDir: specs.specDir,
    });
    const failed = new Set(fold.failures.map(({ id }) => id));
    return new Set(
      fold.deliveryOrder.requirements.map(({ id }) => id).filter((id) => !failed.has(id)),
    );
  }
  return none;
}

async function everyPlanApproved(input, root, order, commit, deps) {
  const checkout = { cwd: root, runtimeRoot: input.runtimeRoot };
  if (!runsProven(await orderRuns(checkout, order, deps))) return false;
  if ((await packagePlanFailures(checkout, order, deps)).length > 0) return false;
  for (const entry of order.entries) {
    if (entry.revises !== undefined) {
      const receipt = await followUpReceipt(input, root, entry, commit, deps);
      if (receipt.state !== 'approved') return false;
      continue;
    }
    const reply = await observerApproval(checkout, order, entry, commit, deps);
    if (!reply.ok || reply.data.state !== 'approved' || reply.data.digest !== entry.digest) {
      return false;
    }
  }
  return true;
}

function followUpReceipt(input, root, entry, commit, deps) {
  const { runtimeRoot, artifactDir } = input;
  return readPersonReceipt(
    { cwd: root, runtimeRoot, artifactDir, file: entry.file, commit },
    { digest: entry.digest },
    { runner: deps.runner, fs: deps.fs, fsPromises: deps.fsPromises },
  );
}

const UNCOVERED = ['delta-uncovered-change', 'delta-retirement-change'];
const UNCOVERED_REPAIR =
  'leave the recorded requirement as the pushed branch holds it. To change it, run `effective-flow iterate` with the decision ID on the machine of the concept run. To repair a spec that differs from its approved plan, restore exactly the text of that plan; this check can confirm it only with the run record, the delivery base and the approvals on this machine, so elsewhere commit and push that repair yourself. For a requirement no decision covers, write a plan of its own after this pull request is merged';

// What the planned commit adds to the pushed state of the pull request:
// - Requirements, the deltas of archived plans and the delivery order are as pushed: it passes. That holds
//   for an ordinary change, for a changed decision record, and for a commit that takes a follow-up change
//   back completely, because the pushed state never held any of it.
// - Otherwise the order file must add an entry for every plan whose deltas changed, each with `revises`
//   and a person's receipt for its exact view, and those deltas applied to the pushed requirements must
//   give exactly the planned ones. Local commits that are not pushed yet are part of the comparison.
// - A requirement no new plan touches may also return to exactly what the approved plans of the branch
//   prescribe (`restoredRequirements`), which `restored` names.
// - An entry that was pushed cannot be taken back: the order then no longer starts with the pushed one.
// Withdrawals are read at the push, which this check does not replace.
async function requirementCheckOperation(input, deps) {
  requireInput('requirement-check', input);
  const root = await checkoutRoot(input.cwd, deps);
  const { commit, tree } = await plannedCommit(root, input, deps);
  const context = makeContext({
    runner: originalObjectRunner(deps.runner),
    strictCommitReads: true,
  });
  const before = commitReader(context, root, input.prHead);
  const after = commitReader(context, root, commit);
  const archive = path.posix.join(input.artifactDir, ARCHIVE_DIR);
  const result = (failures, { changes = [], followUpPlans = [], restored = [] } = {}) => ({
    preamble: [...DELTA_DATA_PREAMBLE],
    passed: failures.length === 0,
    prHead: input.prHead,
    tree,
    changes,
    followUpPlans,
    restored,
    failures,
    ...(failures.length === 0 ? {} : { code: failures[0].code, repair: failures[0].repair }),
  });
  const states = [];
  for (const [name, oid] of [
    ['pushed', input.prHead],
    ['planned', commit],
  ]) {
    const state = await specsAt(input, root, oid, deps);
    if (state.reason !== null) {
      return result([failure('delta-target-unreadable', null, `${name}: ${state.reason}`)]);
    }
    states.push(state);
  }
  const [{ index: target, specDir }, { index: candidate }] = states;
  const changed = await changedDeltaPlans(before, after, archive);
  if (changed.failures.length > 0) return result(changed.failures);

  // The result of a fold from the pushed state, less the requirements that are proven to be restored.
  const judged = async (others, fold, followUpPlans) => {
    const uncovered = fold.failures.filter(({ code }) => UNCOVERED.includes(code));
    const proven =
      uncovered.length > 0 && others.length === 0
        ? await restoredRequirements(input, root, { commit, after, archive, candidate }, deps)
        : new Set();
    const restored = [...new Set(uncovered.map(({ id }) => id))].filter((id) => proven.has(id));
    const failures = [...others, ...fold.failures]
      .filter(({ code, id }) => !(UNCOVERED.includes(code) && restored.includes(id)))
      .map((entry) =>
        UNCOVERED.includes(entry.code) ? { ...entry, repair: UNCOVERED_REPAIR } : entry,
      );
    return result(failures, { changes: fold.changes, followUpPlans, restored });
  };

  const files = await changedOrderFiles(before, after, archive);
  if (files.length === 0) {
    const fold = compareFold(target, target, candidate, new Map());
    const uncovered = changed.plans.map(({ file }) => ({
      ...failure('delta-uncovered-change', null, `requirement deltas without an entry: ${file}`),
      path: file,
    }));
    return judged(uncovered, fold, []);
  }
  const { order, failures } = await readDeliveryOrder({
    target: before,
    candidate: after,
    files,
    plans: changed.plans,
    contents: changed.contents,
  });
  if (order === null) return result(failures);
  const checkout = { cwd: root, runtimeRoot: input.runtimeRoot };
  const claimed = await packagePlanFailures(checkout, order, deps);
  if (claimed.length > 0) return result(claimed);
  const followUpPlans = [];
  for (const entry of order.entries) {
    const refuse = (blocker, fields) =>
      failures.push({
        ...failure('delta-approval-mismatch', null, entry.file),
        path: entry.file,
        blocker,
        ...fields,
      });
    if (entry.revises === undefined) {
      refuse('not-a-follow-up-plan', {
        repair: 'leave the plan of a package to the concept run; only the observer adds it',
      });
      continue;
    }
    const receipt = await followUpReceipt(input, root, entry, commit, deps);
    if (receipt.state !== 'approved') {
      refuse(FOLLOW_UP_UNAPPROVED, {
        detail: receipt.blocker,
        repair: FOLLOW_UP_REPAIRS[FOLLOW_UP_UNAPPROVED],
      });
    } else followUpPlans.push({ file: entry.file, revises: entry.revises, digest: entry.digest });
  }
  const fold = combineDeliveryOrder(order, { target, candidate, specDir });
  return judged(failures, fold, followUpPlans);
}

// The order files that differ between two commits.
async function changedOrderFiles(before, after, archive) {
  const listing = async (reader) => {
    const entry = await reader.entry(archive);
    const children = entry?.kind === 'tree' ? await reader.children(entry.oid) : [];
    return new Map(
      children
        .filter(({ name }) => name.endsWith(ORDER_FILE_SUFFIX))
        .map(({ name, kind, oid }) => [name, `${kind}:${oid}`]),
    );
  };
  const old = await listing(before);
  const next = await listing(after);
  return [...new Set([...old.keys(), ...next.keys()])]
    .filter((name) => old.get(name) !== next.get(name))
    .map((name) => path.posix.join(archive, name))
    .sort();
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

// The person's approval of a follow-up plan as the view shows it in place of an observer approval:
// `{ state, time }`, or `{ state, blocker }`. It decides nothing: the confirmation is still required.
async function personApproval(input, entry, withdrawals, deps) {
  const receipt = await readPersonReceipt(
    {
      cwd: input.cwd,
      runtimeRoot: input.runtimeRoot,
      artifactDir: input.artifactDir,
      file: entry.file,
      commit: input.expectedHead,
    },
    { digest: entry.digest },
    { runner: deps.runner, fs: deps.fs, fsPromises: deps.fsPromises },
  );
  const { state, blocker, time } = receipt;
  if (state !== 'approved') return { state, blocker };
  return receiptRevokedBy(withdrawals, time)
    ? { state: 'absent', blocker: 'approval-withdrawn' }
    : { state, time };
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
    // Information beside the digest: who objected to exactly this plan, whenever that was.
    const { withdrawals } = check.plans.find(({ file }) => file === entry.file);
    if (entry.revises !== undefined) {
      plans.push({
        ...entry,
        withdrawals,
        person: await personApproval(input, entry, withdrawals, deps),
      });
      continue;
    }
    const reply = await observerApproval(input, order, entry, input.expectedHead, deps);
    plans.push({
      ...entry,
      withdrawals,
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
  'order-append-follow-up': orderAppendFollowUpOperation,
  'requirement-check': requirementCheckOperation,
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
    error instanceof ConceptRunError ||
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
