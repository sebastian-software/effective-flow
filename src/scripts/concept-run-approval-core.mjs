// Observer approval of a plan inside an unattended concept run: the core behind
// `concept-run-approval.mjs`. The rules that call it are `shared/concept-run-rules.md`.
//
// An observer approval is the observer's own statement about one plan of one work package of one
// open concept run. It is never a person's approval: it lives in the run's own directory, not among
// the receipts of `plan-approval-core.mjs`, names `approver: 'observer'`, and its result has no
// `source`, so no consumer of an intent approval can read it as one. Like the receipt guard, the
// role guard is cooperative: the caller states its role.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `approve` (local write): records the approval of a finished, reviewed plan of the run's concept.
//   With `threadId`, and in a local run always, it is refused with NOT_OBSERVER for any thread but the
//   recorded observer.
// - `verify` (reads only): the decision `{ state, approver, conceptRunId, package, digest, ... }` at
//   the `entry` gate (whole file and view), the `pre-delivery` gate (view, read from `commit`) or
//   the `publication` gate (as `pre-delivery`, but a closed run and a changed concept still count).
// - `concept-read` (reads only): the path of the run's fixed concept copy after checking its hash.
//
// The run record `<RUNTIME_STATE_ROOT>/.effective-flow/concept-runs/<conceptRunId>/run.json` is only
// read here. `readRun` checks the fields this module relies on and ignores every other one.

import nodeFs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import { MAX_CONCEPT_BYTES, conceptFacts } from './concept-facts-core.mjs';
// Used only inside functions: that module imports this one.
import { ConceptRunError, verifyObserver, isLocalRun } from './concept-run-core.mjs';
import {
  PRE_OFFER_CHECKS,
  PlanApprovalError,
  SERIALIZATION_VERSION,
  approvalDigest,
  approvalViewFromText,
  digestPrefix,
  gitContext,
  normativePayloadFromText,
  readArtifact,
  readArtifactAtCommit,
  readGuardedState,
  repositoryIdentity,
  runtimeContext,
} from './plan-approval-core.mjs';
import { classifyPlanText, conceptNameValid } from './plan-lint-core.mjs';
import { DELTA_DATA_PREAMBLE } from './requirement-deltas-parse-core.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  ensureGuardedDirectory,
} from './runtime-state-guard.mjs';
import { isObject } from './runtime-file-primitives.mjs';

export const CONCEPT_RUN_APPROVAL_OPERATIONS = Object.freeze(['approve', 'verify', 'concept-read']);
export const CONCEPT_RUNS_DIR = `${RUNTIME_STATE_DIR}/concept-runs`;
export const CONCEPT_RUN_FILE = 'run.json';
export const CONCEPT_RUN_SCHEMA_VERSION = 1;
export const CONCEPT_RUN_ID = /^cr-\d{8}T\d{6}Z-[0-9a-f]{8}$/;
export const OBSERVER_VERDICTS = Object.freeze(['within-concept', 'extension-unavoidable']);
export const OBSERVER_GATES = Object.freeze(['entry', 'pre-delivery', 'publication']);
export const MAX_REASON_LENGTH = 300;

const APPROVER = 'observer';
const APPROVALS_DIR = 'approvals';
const APPROVAL_SCHEMA_VERSION = 1;
export const MAX_RUN_RECORD_BYTES = 1024 * 1024;
const MAX_APPROVAL_BYTES = 8192;
const MAX_STATE_READS = 5;
const MAX_CONTENT_PATH_LENGTH = 512;
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const UNSAFE_PATH_CHARACTER = /[\\\u0000-\u001f\u007f-\u009f]/;

const APPROVAL_KEYS = Object.freeze([
  'schemaVersion',
  'approver',
  'conceptRunId',
  'package',
  'repository',
  'conceptDigest',
  'planId',
  'viewDigest',
  'serializationVersion',
  'fileSha256',
  'verdict',
  'reason',
  'time',
]);

const EXIT_CODES = Object.freeze({
  INVALID_INPUT: 2,
  OBSERVER_APPROVAL_FORBIDDEN: 3,
  NOT_OBSERVER: 3,
});

export class ConceptRunApprovalError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConceptRunApprovalError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new ConceptRunApprovalError(code, message, details);
}

// ---------------------------------------------------------------------------------------------
// Input validation

const SCHEMAS = Object.freeze({
  approve: {
    required: [
      'role',
      'runtimeRoot',
      'cwd',
      'conceptRunId',
      'package',
      'artifactDir',
      'file',
      'verdict',
      'reason',
    ],
    optional: ['threadId'],
  },
  verify: {
    required: ['runtimeRoot', 'cwd', 'conceptRunId', 'package', 'artifactDir', 'file', 'gate'],
    optional: ['commit'],
  },
  'concept-read': { required: ['runtimeRoot', 'cwd', 'conceptRunId'], optional: [] },
});

function validConceptRunId(value) {
  return typeof value === 'string' && CONCEPT_RUN_ID.test(value);
}

function validPackage(value) {
  return Number.isSafeInteger(value) && value >= 0;
}

// Whether a value is the `{ conceptRunId, package }` an autopilot ledger names its concept run by:
// exactly these two keys, both in the form every path below is built from.
export function conceptRunReferenceValid(value) {
  return (
    isObject(value) &&
    Object.keys(value).length === 2 &&
    validConceptRunId(value.conceptRunId) &&
    validPackage(value.package)
  );
}

function requireString(input, field) {
  if (typeof input[field] !== 'string' || input[field].trim() === '') {
    fail('INVALID_INPUT', `${field} must be a non-empty string`, { field });
  }
}

function requireOneOf(input, field, values) {
  if (!values.includes(input[field])) {
    fail('INVALID_INPUT', `${field} must be one of ${values.join(', ')}`, { field });
  }
}

// The closed input of one operation. Run ID and package number are checked here, before any path is
// built from them and before anything is read.
function requireInput(operation, input) {
  if (!isObject(input)) fail('INVALID_INPUT', 'input must be a JSON object');
  const { required, optional } = SCHEMAS[operation];
  const unknown = Object.keys(input).filter((key) => ![...required, ...optional].includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { fields: unknown });
  }
  const missing = required.filter((key) => input[key] === undefined);
  if (missing.length > 0) {
    fail('INVALID_INPUT', `missing input keys: ${missing.join(', ')}`, { fields: missing });
  }
  for (const field of ['runtimeRoot', 'cwd']) {
    requireString(input, field);
    if (!path.isAbsolute(input[field])) {
      fail('INVALID_INPUT', `${field} must be an absolute path`, { field });
    }
  }
  if (!validConceptRunId(input.conceptRunId)) {
    fail('INVALID_INPUT', 'conceptRunId is not a concept run ID', { field: 'conceptRunId' });
  }
  if (operation === 'concept-read') return;
  if (!validPackage(input.package)) {
    fail('INVALID_INPUT', 'package must be a work package number', { field: 'package' });
  }
  requireString(input, 'artifactDir');
  requireString(input, 'file');
}

// ---------------------------------------------------------------------------------------------
// Run record
//
// `canonicalTime`, `containedPath`, `runRecordValid` and `readConceptRun` are exported for
// `concept-run-core.mjs`, which writes the record; `planBlocker` for `autopilot-core.mjs`.

export function canonicalTime(value) {
  return (
    typeof value === 'string' &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString() === value
  );
}

// A relative POSIX path without `.`, `..` or empty segments, so it stays below the run directory.
export function containedPath(value) {
  return (
    typeof value === 'string' &&
    value.length <= MAX_CONTENT_PATH_LENGTH &&
    !UNSAFE_PATH_CHARACTER.test(value) &&
    !path.win32.isAbsolute(value) &&
    !/^[A-Za-z]:/.test(value) &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

export function runRecordValid(record, conceptRunId) {
  const concept = record?.concept;
  return (
    isObject(record) &&
    record.schemaVersion === CONCEPT_RUN_SCHEMA_VERSION &&
    record.conceptRunId === conceptRunId &&
    ['open', 'closed'].includes(record.status) &&
    typeof record.repository === 'string' &&
    (record.pullRequest === undefined ||
      (Number.isSafeInteger(record.pullRequest) && record.pullRequest > 0)) &&
    isObject(concept) &&
    conceptNameValid(concept.artifactId) &&
    canonicalTime(concept.approvedAt) &&
    typeof concept.contentSha256 === 'string' &&
    DIGEST.test(concept.contentSha256) &&
    concept.approvalDigest ===
      approvalDigest({ kind: 'run-concept', contentSha256: concept.contentSha256 }) &&
    containedPath(concept.contentPath)
  );
}

function parseJson(content) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
  } catch {
    return undefined;
  }
}

// `readGuardedState` for a file the observer replaces or removes while other threads read it without
// its guard: a read that met such a change is repeated, up to `MAX_STATE_READS` in all. Every other
// result is final, and the last one stands.
export async function readChangingState(context, target, maxBytes, fs) {
  let stored;
  for (let attempt = 0; attempt < MAX_STATE_READS; attempt += 1) {
    stored = await readGuardedState(context, target, maxBytes, fs);
    if (stored.changed !== true) break;
  }
  return stored;
}

function localIdentity(context, cwd) {
  return repositoryIdentity(context, cwd, { kind: 'run-concept' });
}

// The run a call names, open or closed: `{ context, directory, repository, record, blocker }`.
// `blocker` is null only for a well-formed run of this repository, and `record` is null with every
// other blocker. The checkout and the runtime root must be the same repository.
async function readRecordedRun(input, deps) {
  const context = await runtimeContext(input, deps.runner);
  let cwdReal;
  try {
    cwdReal = deps.fs.realpathSync(input.cwd);
  } catch {
    fail('INVALID_INPUT', 'cwd must be an existing directory', { field: 'cwd' });
  }
  const repository = await localIdentity(gitContext(deps.runner), cwdReal);
  const directory = path.join(context.cwd, CONCEPT_RUNS_DIR, input.conceptRunId);
  const run = { context, directory, repository, record: null };
  if ((await localIdentity(context, context.cwd)) !== repository) {
    return { ...run, blocker: 'repository-mismatch' };
  }
  const target = path.join(directory, CONCEPT_RUN_FILE);
  const stored = await readChangingState(context, target, MAX_RUN_RECORD_BYTES, deps.fsPromises);
  if (stored.state === 'missing') return { ...run, blocker: 'run-not-open' };
  const record = stored.state === 'ok' ? parseJson(stored.content) : undefined;
  if (!runRecordValid(record, input.conceptRunId)) {
    return { ...run, blocker: 'run-record-invalid' };
  }
  if (record.repository !== repository) return { ...run, blocker: 'repository-mismatch' };
  return { ...run, record, blocker: null };
}

// `readRecordedRun` for the callers that need an open run: a closed one is `run-not-open`.
async function readRun(input, deps) {
  const run = await readRecordedRun(input, deps);
  if (run.blocker !== null || run.record.status === 'open') return run;
  return { ...run, record: null, blocker: 'run-not-open' };
}

// The reader of a run for `concept-delivery-core.mjs`, closed runs included. The run ID is checked
// before any path is built from it; a runtime root or checkout that cannot be resolved throws.
export async function readConceptRun(input, deps = {}) {
  if (!validConceptRunId(input.conceptRunId)) {
    fail('INVALID_INPUT', 'conceptRunId is not a concept run ID', { field: 'conceptRunId' });
  }
  return readRecordedRun(input, {
    runner: deps.runner,
    fs: deps.fs ?? nodeFs,
    fsPromises: deps.fsPromises ?? fsPromises,
  });
}

// Every run directory of this runtime root in the order the runs started, each as `readConceptRun`
// reads it with its `conceptRunId`.
export async function readConceptRuns(input, deps = {}) {
  const fs = deps.fsPromises ?? fsPromises;
  const context = await runtimeContext(input, deps.runner);
  const directory = path.join(context.cwd, CONCEPT_RUNS_DIR);
  if (!(await assertDirectoryChain(context.cwd, directory, { allowMissing: true }))) return [];
  const runs = [];
  // A run ID begins with the time of its start.
  for (const conceptRunId of (await fs.readdir(directory)).filter(validConceptRunId).sort()) {
    const { runtimeRoot, cwd } = input;
    const run = await readConceptRun({ runtimeRoot, cwd, conceptRunId }, deps);
    runs.push({ ...run, conceptRunId });
  }
  return runs;
}

const RUN_REFUSALS = Object.freeze({
  'run-not-open': ['RUN_NOT_OPEN', 'the concept run is missing or closed'],
  'run-record-invalid': ['RUN_RECORD_INVALID', 'the concept run record is unsafe or malformed'],
  'repository-mismatch': ['RUN_RECORD_INVALID', 'the concept run belongs to another repository'],
});

async function requireOpenRun(input, deps) {
  const run = await readRun(input, deps);
  if (run.blocker !== null) {
    const [code, message] = RUN_REFUSALS[run.blocker];
    fail(code, message, { blocker: run.blocker });
  }
  return run;
}

// The run's fixed concept copy, proven against `concept.contentSha256`: `{ path, text }`. A missing,
// changed, oversized or redirected copy is CONCEPT_COPY_INVALID.
async function readConceptCopy({ context, directory, record }, deps) {
  const target = path.join(directory, ...record.concept.contentPath.split('/'));
  const copy = await readGuardedState(context, target, MAX_CONCEPT_BYTES, deps.fsPromises);
  if (copy.state !== 'ok') {
    fail('CONCEPT_COPY_INVALID', 'the fixed concept copy of the run is missing or unsafe', {
      reason: copy.state,
    });
  }
  if (copy.sha256 !== record.concept.contentSha256) {
    fail('CONCEPT_COPY_INVALID', 'the fixed concept copy of the run changed', {
      reason: 'changed',
    });
  }
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(copy.content);
  } catch {
    fail('CONCEPT_COPY_INVALID', 'the fixed concept copy is not valid UTF-8', {
      reason: 'not-utf-8',
    });
  }
  return { path: target, text };
}

// ---------------------------------------------------------------------------------------------
// Approval

function approvalPath(directory, packageNumber) {
  return path.join(directory, APPROVALS_DIR, `${packageNumber}.json`);
}

// The one informational line; it never reads as an intent approval.
export function observerApprovalLine({ state, conceptRunId, package: packageNumber, digest }) {
  return `Observer approval: ${state} (${conceptRunId}#${packageNumber}, ${digestPrefix(digest)})`;
}

// Why the plan cannot be approved for this package, or null: it is an open, reviewed plan of
// exactly this concept and package without open points, and its approval view is valid.
export function planBlocker(text, view, { concept, packageNumber }) {
  const plan = classifyPlanText(text);
  if (
    plan.conceptPackageError !== null ||
    plan.conceptPackage?.concept !== concept ||
    plan.conceptPackage.number !== packageNumber
  ) {
    return 'concept-package-mismatch';
  }
  if (plan.status !== 'open') return 'plan-not-open';
  if (plan.openPoints !== 0) return 'plan-open-points';
  if (plan.reviewResult !== 'approved') return 'plan-review-not-approved';
  return view.offer === 'ready' ? null : view.blocker;
}

// The refusal details of a plan whose requirement deltas do not parse or fail the injected precheck
// against the plan's Base branch, or null: the blocker is the precheck's own code, and a missing
// precheck fails closed. A plan without deltas passes.
async function deltaRefusal(text, view, cwd, deps) {
  if (view.deltaFailures !== undefined) {
    const { deltaFailures: failures, blocker } = view;
    return { blocker, repair: failures[0].repair, failures };
  }
  const { payload } = normativePayloadFromText(text);
  for (const check of PRE_OFFER_CHECKS) {
    const result = await check({
      kind: 'plan',
      payload,
      text,
      cwd,
      runner: deps.runner,
      precheck: deps.precheckDeltas,
    });
    if (result !== null && result.passed !== true) {
      return { blocker: result.blocker, repair: result.repair, failures: result.failures };
    }
  }
  return null;
}

async function approveOperation(input, deps) {
  requireInput('approve', input);
  // Checked before anything is read: a planning or implementation thread never approves its plan.
  if (input.role !== APPROVER) {
    fail('OBSERVER_APPROVAL_FORBIDDEN', 'only the observer of the concept run approves a plan', {
      role: typeof input.role === 'string' ? input.role : null,
    });
  }
  requireOneOf(input, 'verdict', OBSERVER_VERDICTS);
  requireString(input, 'reason');
  if (input.reason.length > MAX_REASON_LENGTH) {
    fail('INVALID_INPUT', `reason exceeds ${MAX_REASON_LENGTH} characters`, { field: 'reason' });
  }
  const run = await requireOpenRun(input, deps);
  // A caller that states its thread is refused once another thread took the run over.
  if (isLocalRun(run.record)) await verifyObserver(run, input, deps);
  else if (input.threadId !== undefined && run.record.observer?.threadId !== input.threadId) {
    fail('NOT_OBSERVER', 'another thread observes this concept run', {
      observer: run.record.observer?.threadId ?? null,
    });
  }
  const { concept } = run.record;
  const copy = await readConceptCopy(run, deps);
  const refuse = (blocker) =>
    fail('APPROVAL_REFUSED', 'the observer cannot approve this plan', { blocker });
  const named = conceptFacts(copy.text).packages.filter(({ number }) => number === input.package);
  if (named.length !== 1) refuse('package-not-in-concept');
  const artifact = readArtifact(input, deps.fs);
  const view = approvalViewFromText(artifact.text, { kind: 'plan' });
  const blocker = planBlocker(artifact.text, view, {
    concept: concept.artifactId,
    packageNumber: input.package,
  });
  if (blocker !== null && blocker !== 'requirement-deltas-invalid') refuse(blocker);
  const deltas = await deltaRefusal(artifact.text, view, artifact.cwdReal, deps);
  if (deltas !== null) {
    fail('APPROVAL_REFUSED', 'the observer cannot approve the requirement deltas of this plan', {
      ...deltas,
      preamble: [...DELTA_DATA_PREAMBLE],
    });
  }
  const approval = {
    schemaVersion: APPROVAL_SCHEMA_VERSION,
    approver: APPROVER,
    conceptRunId: input.conceptRunId,
    package: input.package,
    repository: run.repository,
    conceptDigest: concept.approvalDigest,
    planId: artifact.artifactId,
    viewDigest: view.digest,
    serializationVersion: SERIALIZATION_VERSION,
    fileSha256: artifact.bytesHash,
    verdict: input.verdict,
    reason: input.reason,
    time: new Date(deps.now()).toISOString(),
  };
  const target = approvalPath(run.directory, input.package);
  await ensureGuardedDirectory(run.context, path.dirname(target));
  await atomicWrite(run.context, target, `${JSON.stringify(approval, null, 2)}\n`);
  return {
    written: true,
    approval: path.relative(run.context.cwd, target).split(path.sep).join('/'),
    ...approval,
    digestPrefix: digestPrefix(view.digest),
  };
}

function approvalWellFormed(approval) {
  return (
    isObject(approval) &&
    Object.keys(approval).length === APPROVAL_KEYS.length &&
    APPROVAL_KEYS.every((key) => Object.hasOwn(approval, key)) &&
    approval.schemaVersion === APPROVAL_SCHEMA_VERSION &&
    approval.approver === APPROVER &&
    validConceptRunId(approval.conceptRunId) &&
    validPackage(approval.package) &&
    ['repository', 'planId', 'serializationVersion'].every(
      (key) => typeof approval[key] === 'string',
    ) &&
    ['conceptDigest', 'viewDigest', 'fileSha256'].every(
      (key) => typeof approval[key] === 'string' && DIGEST.test(approval[key]),
    ) &&
    OBSERVER_VERDICTS.includes(approval.verdict) &&
    typeof approval.reason === 'string' &&
    approval.reason.trim() !== '' &&
    approval.reason.length <= MAX_REASON_LENGTH &&
    canonicalTime(approval.time)
  );
}

// The state of a stored approval against the run and the plan as read. `stored` is null for a
// missing file and undefined for an unreadable one. `fileSha256` is null where only the view counts,
// `viewDigest` where the file hash stands for it, and `conceptDigest` where a changed concept no longer
// matters. `plannedAt` is the start of the package's last planning, or null; an approval before it judged
// an earlier plan, also when the new one has the same bytes.
export function decideObserverApproval(stored, expected) {
  if (stored === null) return { state: 'absent' };
  if (!approvalWellFormed(stored)) return { state: 'invalid', blocker: 'approval-malformed' };
  if (
    stored.conceptRunId !== expected.conceptRunId ||
    stored.package !== expected.package ||
    stored.repository !== expected.repository ||
    stored.planId !== expected.planId
  ) {
    return { state: 'invalid', blocker: 'approval-identity-mismatch' };
  }
  if (stored.serializationVersion !== SERIALIZATION_VERSION) {
    return { state: 'invalid', blocker: 'approval-serialization-unsupported' };
  }
  if (
    (expected.conceptDigest !== null && stored.conceptDigest !== expected.conceptDigest) ||
    (expected.viewDigest !== null && stored.viewDigest !== expected.viewDigest) ||
    (expected.fileSha256 !== null && stored.fileSha256 !== expected.fileSha256) ||
    (expected.plannedAt !== null &&
      (!canonicalTime(expected.plannedAt) || stored.time < expected.plannedAt))
  ) {
    return { state: 'stale' };
  }
  return { state: 'approved', verdict: stored.verdict };
}

// The time of a package's last planning dispatch, or null for a run without one. A dispatch without a
// usable time gives none that `decideObserverApproval` accepts.
function lastPlannedAt({ record }, packageNumber) {
  const entries = Array.isArray(record.packages) ? record.packages : [];
  const dispatches = entries.find((item) => item?.number === packageNumber)?.dispatches;
  if (!Array.isArray(dispatches)) return null;
  const last = dispatches.findLast((item) => item?.stage === 'plan');
  return last === undefined ? null : (last.time ?? '');
}

// The approval stored for one package: null for a missing file and undefined for an unreadable one.
export async function readApproval({ context, directory }, packageNumber, deps) {
  const target = approvalPath(directory, packageNumber);
  const file = await readChangingState(context, target, MAX_APPROVAL_BYTES, deps.fsPromises);
  if (file.state === 'missing') return null;
  // Only a missing file is absent: a file holding the JSON value `null` is malformed.
  return file.state === 'ok' ? (parseJson(file.content) ?? undefined) : undefined;
}

// The state of the observer approval for the plan `{ path, sha256 }` a package collected, for
// `concept-run-core.mjs`. The recorded hash stands for the plan, so no checkout is read.
export async function collectedPlanApproval(run, packageNumber, plan, deps) {
  return decideObserverApproval(await readApproval(run, packageNumber, deps), {
    conceptRunId: run.record.conceptRunId,
    package: packageNumber,
    repository: run.repository,
    conceptDigest: run.record.concept.approvalDigest,
    planId: path.posix.basename(plan.path, '.md'),
    viewDigest: null,
    fileSha256: plan.sha256,
    plannedAt: lastPlannedAt(run, packageNumber),
  });
}

async function verifyOperation(input, deps) {
  requireInput('verify', input);
  requireOneOf(input, 'gate', OBSERVER_GATES);
  const publication = input.gate === 'publication';
  const atCommit = input.gate !== 'entry';
  if (atCommit !== (input.commit !== undefined)) {
    fail('INVALID_INPUT', 'commit is required at pre-delivery and publication and only there', {
      field: 'commit',
    });
  }
  if (atCommit && (typeof input.commit !== 'string' || !COMMIT.test(input.commit))) {
    fail('INVALID_INPUT', 'commit must be a full lower-case object ID', { field: 'commit' });
  }
  // A publication after the run closed still pushes to the pull request of that run.
  const run = await (publication ? readRecordedRun : readRun)(input, deps);
  const result = (decision, digest, artifactId) => {
    const data = {
      state: decision.state,
      approver: APPROVER,
      conceptRunId: input.conceptRunId,
      package: input.package,
      repository: run.repository,
      ...(artifactId === undefined ? {} : { artifactId }),
      gate: input.gate,
      ...(atCommit ? { commit: input.commit } : {}),
      digest,
      ...(decision.blocker === undefined ? {} : { blocker: decision.blocker }),
      ...(decision.verdict === undefined ? {} : { verdict: decision.verdict }),
    };
    return { ...data, line: observerApprovalLine(data) };
  };
  // No plan is read for a run that is not open, so a withdrawn plan never hides the reason.
  if (run.blocker !== null) {
    const state = run.blocker === 'run-not-open' ? 'blocked' : 'invalid';
    return result({ state, blocker: run.blocker }, null);
  }
  const artifact = atCommit
    ? await readArtifactAtCommit(input, input.commit, deps)
    : readArtifact(input, deps.fs);
  const { digest } = approvalViewFromText(artifact.text, { kind: 'plan' });
  const decision = decideObserverApproval(await readApproval(run, input.package, deps), {
    conceptRunId: input.conceptRunId,
    package: input.package,
    repository: run.repository,
    // A restart with a new concept leaves the finished packages as they are.
    conceptDigest: publication ? null : run.record.concept.approvalDigest,
    planId: artifact.artifactId,
    viewDigest: digest,
    fileSha256: atCommit ? null : artifact.bytesHash,
    plannedAt: lastPlannedAt(run, input.package),
  });
  return result(decision, digest, artifact.artifactId);
}

async function conceptReadOperation(input, deps) {
  requireInput('concept-read', input);
  const run = await requireOpenRun(input, deps);
  const copy = await readConceptCopy(run, deps);
  const { artifactId, approvalDigest: conceptDigest, contentSha256 } = run.record.concept;
  return {
    conceptRunId: input.conceptRunId,
    concept: artifactId,
    conceptDigest,
    contentSha256,
    path: copy.path,
  };
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  approve: approveOperation,
  verify: verifyOperation,
  'concept-read': conceptReadOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CONCEPT_RUN_APPROVAL_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'concept-run-approval requires a process runner');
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
  const known =
    error instanceof ConceptRunApprovalError ||
    error instanceof ConceptRunError ||
    error instanceof PlanApprovalError ||
    error instanceof RuntimeStateError;
  const details = known ? (error.details ?? {}) : {};
  return {
    ok: false,
    operation: CONCEPT_RUN_APPROVAL_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected concept-run-approval failure',
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
