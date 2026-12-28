// The run record of an unattended concept run: the core behind `concept-run.mjs`. Start check,
// opening, claim, package dispatches, collected plans and knowledge notes. The decision record is
// `docs/adr/concept-run-record.md`.
//
// The observer, the thread that opened a run, alone writes its record
// `<RUNTIME_STATE_ROOT>/.effective-flow/concept-runs/<conceptRunId>/run.json`. A package thread only
// consumes its dispatch. Both guards are cooperative: the caller states its thread.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `start-check` (reads only): whether a run may start, with every blocker at once.
// - `open`: fixes the concept, takes the claim and writes the record; the holder gets its open run
//   back.
// - `package-dispatch`, `dispatch-launched`, `package-collect`, `package-reject`, `note-add`, `close`:
//   the observer's writes. Any other thread is NOT_OBSERVER.
// - `dispatch-check`, `package-context`, `run-read` (read only).
// - `thread-wait` (read only): the observer's background waiter for one launched thread. The end marker
//   is the thread's closed ledger, found through the dispatch receipt; see `threadWaitOperation`.
// Module half for `autopilot-core.mjs`: `checkDispatchFor`, `consumeDispatch`, `acceptingConceptRun`
// and `conceptRunRetainsLedger`.
//
// Claim: `concept-run-claims/<SHA-256 of repository identity and concept name>.json`, one create-only
// file per concept. It is written before the run directory, and the record last and create-only, so a
// claim without a record is an opening that broke off. Every write runs under the claim's guard, and
// `close` writes the record before it removes the claim. Liveness is reported, never a reason to hand
// over a run.
//
// Receipt: `concept-runs/<conceptRunId>/dispatches/<dispatchId>.json`, create-only. It is the only
// arbiter between a thread's `run-init` (`used`) and the observer giving the dispatch up (`revoked`).
//
// The record's required fields and `schemaVersion` belong to `concept-run-approval-core.mjs`; its
// optional `pullRequest` is never set here and survives every write. `autopilot-core.mjs` imports this
// module, so its ledger reader reaches `package-collect` and `thread-wait` as
// `deps.readPackageLedger`.

import { createHash, randomBytes } from 'node:crypto';
import nodeFs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { conceptFacts } from './concept-facts-core.mjs';
import {
  CONCEPT_RUNS_DIR,
  CONCEPT_RUN_FILE,
  CONCEPT_RUN_ID,
  CONCEPT_RUN_SCHEMA_VERSION,
  ConceptRunApprovalError,
  MAX_REASON_LENGTH,
  MAX_RUN_RECORD_BYTES,
  OBSERVER_VERDICTS,
  canonicalTime,
  containedPath,
  executeOperation as approvalOperation,
  readChangingState,
  readConceptRun,
  runRecordValid,
} from './concept-run-approval-core.mjs';
import {
  claimLiveness,
  localHost,
  sessionOwner,
  withClaimGuard,
} from './effective-flow-state-planning-claim-core.mjs';
import {
  PlanApprovalError,
  approvalDigest,
  decideReceipt,
  executeOperation as planApproval,
  readArtifact,
  readGuardedState,
  readReceipt as readApprovalReceipt,
  repositoryIdentity,
  runtimeContext,
} from './plan-approval-core.mjs';
import {
  MAX_PLAN_BYTES,
  PLAN_CONTRACT_MAPPING,
  baseBranchValueValid,
  conceptNameValid,
  formatConceptPackageHeader,
} from './plan-lint-core.mjs';
import { isObject, readBoundedFile } from './runtime-file-primitives.mjs';
import {
  RUNTIME_STATE_DIR,
  RuntimeStateError,
  assertDirectoryChain,
  atomicWrite,
  createNoClobber,
  ensureGuardedDirectory,
  git,
  gitText,
  guardedUnlink,
  runGit,
  splitRevParseOutput,
} from './runtime-state-guard.mjs';

export const CONCEPT_RUN_OPERATIONS = Object.freeze([
  'start-check',
  'open',
  'package-dispatch',
  'dispatch-launched',
  'dispatch-check',
  'package-context',
  'package-reject',
  'package-collect',
  'thread-wait',
  'run-read',
  'note-add',
  'close',
]);
export const CONCEPT_RUN_CLAIMS_DIR = `${RUNTIME_STATE_DIR}/concept-run-claims`;
export const CONCEPT_RUN_CLAIM_SCHEMA_VERSION = 1;
export const DISPATCH_RECEIPT_SCHEMA_VERSION = 1;
export const DISPATCH_ID = /^pd-[0-9a-f]{16}$/;
export const DISPATCH_STAGES = Object.freeze(['plan', 'implement']);
export const DISPATCH_RESULTS = Object.freeze(['planned', 'blocked', 'lost']);
export const PACKAGE_STATES = Object.freeze([
  'open',
  'planning',
  'planned',
  'implementing',
  'done',
  'blocked',
]);
// `forgejo` is the identifier of the Gitea adapter.
export const CONCEPT_RUN_PROVIDERS = Object.freeze(['github', 'forgejo']);
export const CONCEPT_RUN_HOST = 't3-code';
export const CONCEPT_RUN_RUNTIME_MODE = 'full-access';
// The one notice of a start: a pull request with requirement changes needs a manual merge there.
export const NO_VERIFIED_MERGE_ROUTE = 'no-verified-merge-route';
export const MAX_NOTES = 20;
export const MAX_NOTE_LENGTH = 500;
// `thread-wait`: its interval, its longest limit, which stays below the two hours Claude Code allows a
// background command, the time a thread has to use its dispatch, and the bad readings that end it.
export const WAIT_POLL_MS = 30 * 1000;
export const MAX_WAIT_LIMIT_MINUTES = 110;
export const NOT_STARTED_MS = 15 * 60 * 1000;
export const MAX_BAD_READINGS = 3;

const CONCEPT_COPY = 'concept.md';
const DISPATCHES_DIR = 'dispatches';
const MAX_CLAIM_BYTES = 4096;
const MAX_RECEIPT_BYTES = 4096;
const FORGE_REPOSITORY = /^[a-z0-9.-]+\/[a-z0-9_.-]+\/[a-z0-9_.-]+$/;
const AUTOPILOT_RUN_ID = /^ap-\d{8}T\d{6}Z-[0-9a-f]{8}$/;
const THREAD_ID = /^[^\s\p{Cc}]{1,200}$/u;
const CLAIM_FILE = /^[0-9a-f]{64}\.json$/;
const DIGEST = /^[0-9a-f]{64}$/;
const COMMIT = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const CLAIM_KEYS = Object.freeze([
  'schemaVersion',
  'repository',
  'concept',
  'conceptRunId',
  'observer',
  'acquiredAt',
  'pid',
  'pidStartTime',
  'hostname',
]);
const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, NOT_OBSERVER: 3 });

export class ConceptRunError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConceptRunError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new ConceptRunError(code, message, details);
}

const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const hasExactKeys = (value, keys) =>
  isObject(value) &&
  Object.keys(value).length === keys.length &&
  keys.every((key) => Object.hasOwn(value, key));
const packageNumber = (value) => Number.isSafeInteger(value) && value >= 0;
const matches = (pattern) => (value) => typeof value === 'string' && pattern.test(value);
const boundedText = (max) => (value) =>
  typeof value === 'string' && value.trim() !== '' && value.length <= max;
const threadId = matches(THREAD_ID);
const dispatchId = matches(DISPATCH_ID);
const commitId = matches(COMMIT);

function withDefaults(deps) {
  return {
    ...deps,
    fs: deps.fs ?? nodeFs,
    fsPromises: deps.fsPromises ?? fsPromises,
    now: deps.now ?? (() => Date.now()),
    sleep: deps.sleep ?? ((ms) => delay(ms)),
    randomHex: deps.randomHex ?? ((bytes) => randomBytes(bytes).toString('hex')),
  };
}

const timestamp = (deps) => new Date(deps.now()).toISOString();

// ---------------------------------------------------------------------------------------------
// Input validation

const ROOTS = Object.freeze(['runtimeRoot', 'cwd']);
const START_INPUT = Object.freeze([
  ...ROOTS,
  'artifactDir',
  'file',
  'visibility',
  'repository',
  'provider',
  'integrationBranch',
  'host',
]);
const RUN_INPUT = Object.freeze([...ROOTS, 'conceptRunId']);
const SCHEMAS = Object.freeze({
  'start-check': { required: START_INPUT },
  open: { required: START_INPUT },
  'package-dispatch': {
    required: [...RUN_INPUT, 'threadId', 'package', 'stage', 'baseCommit'],
  },
  'dispatch-launched': {
    required: [...RUN_INPUT, 'threadId', 'dispatchId', 'launchedThreadId'],
  },
  'dispatch-check': { required: [...RUN_INPUT, 'package', 'dispatchId'] },
  'package-context': { required: [...RUN_INPUT, 'package', 'language'] },
  'package-reject': { required: [...RUN_INPUT, 'threadId', 'package', 'reason'] },
  'package-collect': {
    required: [...RUN_INPUT, 'threadId', 'package', 'dispatchId'],
    optional: ['threadEnded'],
  },
  'thread-wait': { required: [...RUN_INPUT, 'dispatchId', 'limitMinutes'] },
  'run-read': { required: RUN_INPUT },
  'note-add': { required: [...RUN_INPUT, 'threadId', 'package', 'note'] },
  close: { required: [...RUN_INPUT, 'threadId'] },
});

const absolutePath = (value) => typeof value === 'string' && path.isAbsolute(value);
const filled = (value) => typeof value === 'string' && value.trim() !== '';
// The settings of a start are judged as blockers, so only the shape of `host` is an input error.
const hostInput = (value) =>
  isObject(value) &&
  typeof value.kind === 'string' &&
  Object.keys(value).every((key) => ['kind', 'threadId', 'runtimeMode'].includes(key));
// A function because `concept-run-approval-core.mjs` reaches this module through
// `remote-tracker-core.mjs` and `autopilot-core.mjs`: its constants may be unset at load time.
const inputFields = () => ({
  runtimeRoot: [absolutePath, 'an absolute path'],
  cwd: [absolutePath, 'an absolute path'],
  artifactDir: [filled, 'a non-empty string'],
  file: [filled, 'a non-empty string'],
  host: [hostInput, 'an object with kind, threadId and runtimeMode only'],
  conceptRunId: [matches(CONCEPT_RUN_ID), 'a concept run ID'],
  threadId: [threadId, 'a thread ID'],
  launchedThreadId: [threadId, 'a thread ID'],
  package: [packageNumber, 'a work package number'],
  stage: [(value) => DISPATCH_STAGES.includes(value), `one of ${DISPATCH_STAGES.join(', ')}`],
  baseCommit: [commitId, 'a full lower-case object ID'],
  dispatchId: [dispatchId, 'a dispatch ID'],
  language: [(value) => ['en', 'de'].includes(value), 'one of en, de'],
  reason: [boundedText(MAX_REASON_LENGTH), `a text of at most ${MAX_REASON_LENGTH} characters`],
  note: [filled, 'a non-empty string'],
  threadEnded: [(value) => typeof value === 'boolean', 'a boolean'],
  limitMinutes: [
    (value) => Number.isSafeInteger(value) && value >= 1 && value <= MAX_WAIT_LIMIT_MINUTES,
    `a whole number from 1 to ${MAX_WAIT_LIMIT_MINUTES}`,
  ],
});

// The closed input of one operation. IDs are checked here, before any path is built from them.
function requireInput(operation, input) {
  if (!isObject(input)) fail('INVALID_INPUT', 'input must be a JSON object');
  const { required, optional = [] } = SCHEMAS[operation];
  const unknown = Object.keys(input).filter((key) => ![...required, ...optional].includes(key));
  if (unknown.length > 0) {
    fail('INVALID_INPUT', `unknown input keys: ${unknown.join(', ')}`, { fields: unknown });
  }
  const missing = required.filter((key) => input[key] === undefined);
  if (missing.length > 0) {
    fail('INVALID_INPUT', `missing input keys: ${missing.join(', ')}`, { fields: missing });
  }
  const fields = inputFields();
  for (const [field, value] of Object.entries(input)) {
    if (value === undefined || !Object.hasOwn(fields, field)) continue;
    const [valid, expected] = fields[field];
    if (!valid(value)) fail('INVALID_INPUT', `${field} must be ${expected}`, { field });
  }
}

// ---------------------------------------------------------------------------------------------
// Run record

const observerValid = (value) =>
  hasExactKeys(value, ['host', 'threadId']) &&
  value.host === CONCEPT_RUN_HOST &&
  threadId(value.threadId);

function dispatchValid(value) {
  return (
    isObject(value) &&
    dispatchId(value.dispatchId) &&
    DISPATCH_STAGES.includes(value.stage) &&
    commitId(value.baseCommit) &&
    canonicalTime(value.time) &&
    (value.threadId === null || threadId(value.threadId)) &&
    (value.result === null || DISPATCH_RESULTS.includes(value.result))
  );
}

function packagePlanValid(value) {
  return (
    isObject(value) &&
    absolutePath(value.checkout) &&
    containedPath(value.path) &&
    typeof value.sha256 === 'string' &&
    DIGEST.test(value.sha256) &&
    OBSERVER_VERDICTS.includes(value.verdict) &&
    boundedText(MAX_REASON_LENGTH)(value.reason)
  );
}

function packageValid(value) {
  return (
    isObject(value) &&
    packageNumber(value.number) &&
    Array.isArray(value.dependencies) &&
    value.dependencies.every(packageNumber) &&
    PACKAGE_STATES.includes(value.state) &&
    Array.isArray(value.dispatches) &&
    value.dispatches.every(dispatchValid) &&
    (value.plan === null || packagePlanValid(value.plan)) &&
    (value.blocker === null ||
      (isObject(value.blocker) && filled(value.blocker.kind) && filled(value.blocker.summary))) &&
    Array.isArray(value.notes) &&
    value.notes.every(filled)
  );
}

// The fields this module adds to a record `runRecordValid` accepts; further fields are ignored.
function runStateValid(record) {
  return (
    observerValid(record.observer) &&
    baseBranchValueValid(record.integrationBranch) &&
    typeof record.forgeRepository === 'string' &&
    FORGE_REPOSITORY.test(record.forgeRepository) &&
    canonicalTime(record.startedAt) &&
    Array.isArray(record.packages) &&
    record.packages.length > 0 &&
    record.packages.every(packageValid) &&
    new Set(record.packages.map(({ number }) => number)).size === record.packages.length
  );
}

// `readConceptRun` in this module's errors, open and closed runs alike.
async function readRecord(input, deps) {
  try {
    const run = await readConceptRun(input, deps);
    return { ...run, context: { ...run.context, fs: deps.fsPromises } };
  } catch (error) {
    if (error instanceof ConceptRunApprovalError || error instanceof PlanApprovalError) {
      fail(error.code, error.message, error.details);
    }
    throw error;
  }
}

async function readRun(input, deps) {
  const run = await readRecord(input, deps);
  if (run.blocker !== null || runStateValid(run.record)) return run;
  return { ...run, record: null, blocker: 'run-record-invalid' };
}

function requireRun(run, { open = true } = {}) {
  if (run.blocker !== null && run.blocker !== 'run-not-open') {
    fail('RUN_RECORD_INVALID', 'the concept run record is damaged or of another repository', {
      reason: run.blocker,
    });
  }
  if (run.record === null || (open && run.record.status !== 'open')) {
    fail('RUN_NOT_OPEN', 'the concept run is missing or closed');
  }
  return run;
}

function requireObserver(observer, input) {
  if (observer.threadId !== input.threadId) {
    fail('NOT_OBSERVER', 'only the observer of the concept run writes its record', {
      observer: observer.threadId,
    });
  }
}

function serializeRecord(record) {
  const content = `${JSON.stringify(record, null, 2)}\n`;
  if (Buffer.byteLength(content, 'utf8') > MAX_RUN_RECORD_BYTES) {
    fail('RUN_RECORD_TOO_LARGE', `the run record would exceed ${MAX_RUN_RECORD_BYTES} bytes`);
  }
  // A record its readers would refuse is never written.
  if (!runRecordValid(record, record.conceptRunId) || !runStateValid(record)) {
    fail('RUN_RECORD_INVALID', 'the changed run record would be invalid');
  }
  return content;
}

async function writeRecord({ context, directory, record }) {
  await atomicWrite(context, path.join(directory, CONCEPT_RUN_FILE), serializeRecord(record));
}

function packageOf({ record }, number) {
  const entry = record.packages.find((candidate) => candidate.number === number);
  if (entry === undefined) {
    fail('INVALID_INPUT', 'package is not a work package of this concept', { field: 'package' });
  }
  return entry;
}

// ---------------------------------------------------------------------------------------------
// Claim

const claimKey = (repository, concept) => sha256(`${repository}\n${concept}`);
const claimPath = (context, key) => path.join(context.cwd, CONCEPT_RUN_CLAIMS_DIR, `${key}.json`);

function parseJson(content) {
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(content));
  } catch {
    return undefined;
  }
}

function claimValid(claim, key) {
  return (
    hasExactKeys(claim, CLAIM_KEYS) &&
    claim.schemaVersion === CONCEPT_RUN_CLAIM_SCHEMA_VERSION &&
    typeof claim.repository === 'string' &&
    conceptNameValid(claim.concept) &&
    claimKey(claim.repository, claim.concept) === key &&
    matches(CONCEPT_RUN_ID)(claim.conceptRunId) &&
    observerValid(claim.observer) &&
    canonicalTime(claim.acquiredAt) &&
    (claim.pid === null || (Number.isSafeInteger(claim.pid) && claim.pid > 1)) &&
    (claim.pidStartTime === null || packageNumber(claim.pidStartTime)) &&
    typeof claim.hostname === 'string'
  );
}

// `{ state: 'missing' }`, `{ state: 'ok', claim }` or `{ state: 'invalid', reason }`.
async function readClaim(context, key, deps) {
  const stored = await readChangingState(
    context,
    claimPath(context, key),
    MAX_CLAIM_BYTES,
    deps.fsPromises,
  );
  if (stored.state === 'missing') return { state: 'missing' };
  if (stored.state !== 'ok') return { state: 'invalid', reason: stored.state };
  const claim = parseJson(stored.content);
  return claimValid(claim, key)
    ? { state: 'ok', claim }
    : { state: 'invalid', reason: 'malformed' };
}

// Runs `change` under the guard of one concept's claim, which every write of its run takes.
async function guarded(context, key, deps, change) {
  const claims = path.join(context.cwd, CONCEPT_RUN_CLAIMS_DIR);
  await ensureGuardedDirectory(context, path.join(context.cwd, RUNTIME_STATE_DIR));
  await ensureGuardedDirectory(context, claims);
  return withClaimGuard(context, claims, key, deps, change, 'concept-run');
}

// One write of the observer: the record is read again under the guard, `change` edits it, and only
// an edited record is written. `change` returns `{ data, write = true }`.
async function changeRun(input, deps, change) {
  const seen = requireRun(await readRun(input, deps));
  requireObserver(seen.record.observer, input);
  const key = claimKey(seen.repository, seen.record.concept.artifactId);
  return guarded(seen.context, key, deps, async () => {
    const run = requireRun(await readRun(input, deps));
    requireObserver(run.record.observer, input);
    const { data, write = true } = await change(run);
    if (write) await writeRecord(run);
    return data;
  });
}

// ---------------------------------------------------------------------------------------------
// Start check and opening

const conceptNameOf = (input) => path.posix.basename(input.file, '.md');
const observerOf = ({ host }) =>
  host.kind === CONCEPT_RUN_HOST && threadId(host.threadId)
    ? { host: host.kind, threadId: host.threadId }
    : null;
const noticesOf = ({ provider }) => (provider === 'forgejo' ? [NO_VERIFIED_MERGE_ROUTE] : []);

async function startContext(input, deps) {
  const context = { ...(await runtimeContext(input, deps.runner)), fs: deps.fsPromises };
  let cwd;
  try {
    cwd = deps.fs.realpathSync(input.cwd);
  } catch {
    fail('INVALID_INPUT', 'cwd must be an existing directory', { field: 'cwd' });
  }
  const identity = (where) => repositoryIdentity(context, where, { kind: 'run-concept' });
  const repository = await identity(context.cwd);
  if ((await identity(cwd)) !== repository) {
    fail('INVALID_INPUT', 'cwd and runtimeRoot must belong to one repository', { field: 'cwd' });
  }
  return { context, repository };
}

function settingBlockers(input) {
  const { visibility, repository, provider, integrationBranch, host } = input;
  const blockers = [];
  const add = (code) => blockers.push({ code });
  // `config-resolve`'s `data.visibility`.
  if (visibility === 'hidden') add('hidden-mode');
  else if (visibility !== 'standard') add('visibility-invalid');
  if (typeof repository !== 'string' || !FORGE_REPOSITORY.test(repository)) {
    add('forge-repository-missing');
  }
  if (!CONCEPT_RUN_PROVIDERS.includes(provider)) add('forge-provider-unsupported');
  if (!baseBranchValueValid(integrationBranch)) add('integration-branch-invalid');
  if (host.kind !== CONCEPT_RUN_HOST) add('host-unsupported');
  else {
    if (!threadId(host.threadId)) add('host-thread-missing');
    if (host.runtimeMode !== CONCEPT_RUN_RUNTIME_MODE) add('runtime-mode-unsupported');
  }
  return blockers;
}

// The exact file bytes behind a decoded artifact: decoding drops nothing but a leading BOM.
function artifactBytes({ text, bytesHash }) {
  return [text, `\uFEFF${text}`]
    .map((candidate) => Buffer.from(candidate, 'utf8'))
    .find((candidate) => sha256(candidate) === bytesHash);
}

// When the approved receipt was written, or null. `plan-approval verify` returns no receipt for this
// kind, so the receipt it judged is read here and judged again by its own rule.
async function approvalTime(context, identity, deps) {
  const { kind, artifactId } = identity;
  const receipt = await readApprovalReceipt(context, kind, artifactId, deps.fsPromises);
  return decideReceipt(receipt, identity).state === 'approved' ? receipt.time : null;
}

// The rules for concept and run approval are `plan-approval`'s own (`view`, `verify`); this adds the
// settings. `concept` is what `open` fixes: the bytes of one read, which both answers must be about.
async function startCheck(input, { context, repository }, deps) {
  const blockers = [];
  const concept = {};
  const approvalInput = {
    cwd: input.cwd,
    kind: 'run-concept',
    artifactDir: input.artifactDir,
    file: input.file,
  };
  let artifact = null;
  try {
    artifact = readArtifact(input, deps.fs);
  } catch (error) {
    if (!(error instanceof PlanApprovalError)) throw error;
    blockers.push({ code: 'concept-unreadable', reason: error.code });
  }
  if (artifact !== null) {
    const { artifactId, bytesHash } = artifact;
    const digest = approvalDigest({ kind: 'run-concept', contentSha256: bytesHash });
    Object.assign(concept, { artifactId, contentSha256: bytesHash, approvalDigest: digest });
    concept.bytes = artifactBytes(artifact);
    concept.packages = conceptFacts(artifact.text).packages;
    if (!conceptNameValid(artifactId)) blockers.push({ code: 'concept-name-invalid' });
    const view = await planApproval('view', approvalInput, deps);
    if (!view.ok) blockers.push({ code: 'concept-unreadable', reason: view.error.code });
    else if (view.data.offer !== 'ready') {
      const { blocker, packageProblems } = view.data;
      blockers.push({ code: blocker, ...(packageProblems ? { packageProblems } : {}) });
    }
    const verified = await planApproval(
      'verify',
      { ...approvalInput, runtimeRoot: input.runtimeRoot },
      deps,
    );
    const state = verified.ok ? verified.data.state : 'blocked';
    if (state === 'approved') {
      const identity = { kind: 'run-concept', repository, artifactId, digest };
      concept.approvedAt = await approvalTime(context, identity, deps);
    }
    if (state !== 'approved') {
      const reason = verified.ok ? verified.data.blocker : verified.error.code;
      blockers.push({
        code: 'run-approval-missing',
        state,
        ...(reason === undefined ? {} : { reason }),
      });
    }
    const answers = [view, verified].filter(({ ok }) => ok);
    if (
      concept.approvedAt === null ||
      concept.bytes === undefined ||
      answers.some(({ data }) => data.digest !== digest)
    ) {
      blockers.push({ code: 'concept-changed' });
    }
  }
  return { blockers: [...blockers, ...settingBlockers(input)], concept };
}

// What the claim of a concept means for a caller, `state` one of `free`, `open` (the caller's own
// run), `unfinished` (its own claim without a record), `held` (another thread's), `closed`,
// `claim-invalid` or `record-invalid`.
async function claimSituation(input, { context, repository }, deps) {
  const concept = conceptNameOf(input);
  if (!conceptNameValid(concept)) return { state: 'free' };
  const stored = await readClaim(context, claimKey(repository, concept), deps);
  if (stored.state === 'missing') return { state: 'free' };
  if (stored.state === 'invalid') return { state: 'claim-invalid', reason: stored.reason };
  const { claim } = stored;
  const own = claim.observer.threadId === observerOf(input)?.threadId;
  const { runtimeRoot, cwd } = input;
  const run = await readRun({ runtimeRoot, cwd, conceptRunId: claim.conceptRunId }, deps);
  if (run.blocker === 'run-not-open') return { state: own ? 'unfinished' : 'held', claim };
  if (
    run.blocker !== null ||
    run.record.concept.artifactId !== concept ||
    run.record.observer.threadId !== claim.observer.threadId
  ) {
    return { state: 'record-invalid', claim, reason: run.blocker ?? 'claim-mismatch' };
  }
  if (run.record.status === 'closed') return { state: 'closed', claim };
  return own ? { state: 'open', claim, record: run.record } : { state: 'held', claim };
}

function holderOf(claim, deps) {
  return {
    conceptRunId: claim.conceptRunId,
    threadId: claim.observer.threadId,
    acquiredAt: claim.acquiredAt,
    ageMs: Math.max(0, deps.now() - Date.parse(claim.acquiredAt)),
    liveness: claimLiveness(claim, localHost(deps), deps),
    claim: `${CONCEPT_RUN_CLAIMS_DIR}/${claimKey(claim.repository, claim.concept)}.json`,
  };
}

const ownClaim = ({ state, claim }) =>
  ['open', 'unfinished'].includes(state) ? { conceptRunId: claim.conceptRunId } : {};

async function startCheckOperation(input, deps) {
  const start = await startContext(input, deps);
  const situation = await claimSituation(input, start, deps);
  const { blockers } = await startCheck(input, start, deps);
  if (situation.state === 'held') {
    blockers.push({ code: 'concept-claimed', ...holderOf(situation.claim, deps) });
  } else if (['claim-invalid', 'record-invalid'].includes(situation.state)) {
    blockers.push({ code: situation.state, reason: situation.reason });
  }
  return {
    result: blockers.length === 0 ? 'ready' : 'blocked',
    blockers,
    notices: noticesOf(input),
    ...ownClaim(situation),
  };
}

// The caller's open run, or null when the start check decides. Every other situation is refused.
function openRunOf(input, { state, claim, record, reason }, deps) {
  if (state === 'held') {
    fail('CONCEPT_CLAIMED', 'another thread holds this concept', holderOf(claim, deps));
  }
  if (state === 'claim-invalid') {
    fail('CLAIM_INVALID', 'the claim of this concept is unsafe or malformed', { reason });
  }
  if (state === 'record-invalid') {
    fail('RUN_RECORD_INVALID', 'the run record behind the claim is unsafe or malformed', {
      reason,
      conceptRunId: claim.conceptRunId,
    });
  }
  if (state !== 'open') return null;
  return {
    opened: false,
    conceptRunId: record.conceptRunId,
    notices: noticesOf(input),
    run: record,
  };
}

function requireReady({ blockers }, situation) {
  if (blockers.length === 0) return;
  fail('START_BLOCKED', 'the concept run cannot start', { blockers, ...ownClaim(situation) });
}

async function openOperation(input, deps) {
  const start = await startContext(input, deps);
  const before = await claimSituation(input, start, deps);
  const existing = openRunOf(input, before, deps);
  if (existing !== null) return existing;
  const first = await startCheck(input, start, deps);
  requireReady(first, before);
  const key = claimKey(start.repository, first.concept.artifactId);
  return guarded(start.context, key, deps, async () => {
    const situation = await claimSituation(input, start, deps);
    const opened = openRunOf(input, situation, deps);
    if (opened !== null) return opened;
    const { blockers, concept } = await startCheck(input, start, deps);
    if (concept.contentSha256 !== first.concept.contentSha256) {
      fail('CONCEPT_CHANGED', 'the concept changed while its run was opened');
    }
    requireReady({ blockers }, situation);
    return writeNewRun(input, start, { key, situation, concept }, deps);
  });
}

async function writeNewRun(input, { context, repository }, { key, situation, concept }, deps) {
  const startedAt = timestamp(deps);
  const observer = observerOf(input);
  const resumed = situation.state === 'unfinished';
  const compact = startedAt.replace(/[-:]|\.\d+/g, '');
  const conceptRunId = resumed
    ? situation.claim.conceptRunId
    : `cr-${compact}-${deps.randomHex(4)}`;
  const record = {
    schemaVersion: CONCEPT_RUN_SCHEMA_VERSION,
    conceptRunId,
    status: 'open',
    repository,
    concept: {
      artifactId: concept.artifactId,
      approvalDigest: concept.approvalDigest,
      approvedAt: concept.approvedAt,
      contentSha256: concept.contentSha256,
      contentPath: CONCEPT_COPY,
    },
    observer,
    integrationBranch: input.integrationBranch,
    forgeRepository: input.repository,
    startedAt,
    packages: concept.packages.map(({ number, dependencies }) => ({
      number,
      dependencies,
      state: 'open',
      dispatches: [],
      plan: null,
      blocker: null,
      notes: [],
    })),
  };
  const content = serializeRecord(record);
  if (!resumed) {
    const claim = {
      schemaVersion: CONCEPT_RUN_CLAIM_SCHEMA_VERSION,
      repository,
      concept: concept.artifactId,
      conceptRunId,
      observer,
      acquiredAt: startedAt,
      ...(await sessionOwner(context, deps)),
      hostname: localHost(deps),
    };
    const target = claimPath(context, key);
    const line = `${JSON.stringify(claim)}\n`;
    if (situation.state === 'closed') await atomicWrite(context, target, line);
    else await createOnly(context, target, line);
  }
  const directory = path.join(context.cwd, CONCEPT_RUNS_DIR, conceptRunId);
  await ensureGuardedDirectory(context, path.dirname(directory));
  await ensureGuardedDirectory(context, directory);
  await atomicWrite(context, path.join(directory, CONCEPT_COPY), concept.bytes);
  await createOnly(context, path.join(directory, CONCEPT_RUN_FILE), content);
  return { opened: true, conceptRunId, notices: noticesOf(input), run: record };
}

// Only a writer that ignores the guard can take the name first; its file is never replaced.
async function createOnly(context, target, content) {
  const { created } = await createNoClobber(context, target, content, {
    tempPrefix: '.concept-run-',
  });
  if (!created) fail('WRITE_FAILED', `${target} already exists`);
}

// ---------------------------------------------------------------------------------------------
// Dispatch

const receiptPath = (directory, id) => path.join(directory, DISPATCHES_DIR, `${id}.json`);

function receiptValid(receipt, id) {
  const used = receipt?.state === 'used';
  return (
    hasExactKeys(receipt, [
      'schemaVersion',
      'dispatchId',
      'state',
      ...(used ? ['autopilotRunId'] : []),
      'time',
    ]) &&
    receipt.schemaVersion === DISPATCH_RECEIPT_SCHEMA_VERSION &&
    receipt.dispatchId === id &&
    (used ? matches(AUTOPILOT_RUN_ID)(receipt.autopilotRunId) : receipt.state === 'revoked') &&
    canonicalTime(receipt.time)
  );
}

// The state of a dispatch's receipt: `missing`, `used` (with `autopilotRunId`), `revoked`, `invalid`
// (a damaged file) or `unsafe` (a path the runtime guard refuses). Only `missing` leaves the dispatch
// usable.
async function readReceipt({ context, directory }, id, deps) {
  const target = receiptPath(directory, id);
  const stored = await readGuardedState(context, target, MAX_RECEIPT_BYTES, deps.fsPromises);
  if (['missing', 'unsafe'].includes(stored.state)) return { state: stored.state };
  const receipt = stored.state === 'ok' ? parseJson(stored.content) : undefined;
  return receiptValid(receipt, id) ? receipt : { state: 'invalid' };
}

// Creates the receipt; false when the other side created one first.
async function createReceipt({ context, directory }, id, fields, deps) {
  const target = receiptPath(directory, id);
  await ensureGuardedDirectory(context, path.dirname(target));
  const receipt = {
    schemaVersion: DISPATCH_RECEIPT_SCHEMA_VERSION,
    dispatchId: id,
    ...fields,
    time: timestamp(deps),
  };
  const { created } = await createNoClobber(context, target, `${JSON.stringify(receipt)}\n`, {
    tempPrefix: '.concept-run-',
  });
  return created;
}

async function requireBase({ context, record }, baseCommit) {
  const ref = `refs/remotes/${record.integrationBranch}`;
  const read = await runGit(context, context.cwd, [
    'rev-parse',
    '--verify',
    '-q',
    `${ref}^{commit}`,
  ]);
  const current = read?.status === 0 ? String(read.stdout).trim() : null;
  if (current === null) fail('BASE_NOT_FOUND', `${ref} does not exist; fetch it first`, { ref });
  if (current !== baseCommit) {
    fail('BASE_NOT_CURRENT', `baseCommit is not the current commit of ${ref}`, { ref, current });
  }
}

const unresolvedDispatch = ({ dispatches }) => dispatches.find(({ result }) => result === null);

function requireDispatchable({ record }, entry, stage) {
  const pending = unresolvedDispatch(entry);
  if (pending !== undefined) {
    fail('DISPATCH_UNRESOLVED', 'the package has a dispatch without a result', {
      dispatchId: pending.dispatchId,
    });
  }
  const expected = stage === 'plan' ? ['open', 'blocked'] : ['planned'];
  const unfinished = record.packages
    .filter(({ number, state }) => entry.dependencies.includes(number) && state !== 'done')
    .map(({ number }) => number);
  if (!expected.includes(entry.state) || (stage === 'plan' && unfinished.length > 0)) {
    fail('PACKAGE_NOT_READY', `the package is not ready for the stage ${stage}`, {
      state: entry.state,
      unfinishedDependencies: unfinished,
    });
  }
}

function packageDispatchOperation(input, deps) {
  return changeRun(input, deps, async (run) => {
    const { conceptRunId, package: number, stage, baseCommit } = input;
    const entry = packageOf(run, number);
    requireDispatchable(run, entry, stage);
    await requireBase(run, baseCommit);
    const id = `pd-${deps.randomHex(8)}`;
    entry.dispatches.push({
      dispatchId: id,
      stage,
      baseCommit,
      time: timestamp(deps),
      threadId: null,
      result: null,
    });
    entry.state = stage === 'plan' ? 'planning' : 'implementing';
    return {
      data: {
        conceptRunId,
        package: number,
        stage,
        baseCommit,
        dispatchId: id,
        controlLine: `Concept run package: ${conceptRunId}#${number} ${id}`,
      },
    };
  });
}

function dispatchInvalid(reason) {
  fail('DISPATCH_INVALID', 'the dispatch does not match the run record', { reason });
}

// The dispatch with this ID and its package, or null.
function findDispatch(record, id) {
  for (const entry of record.packages) {
    const dispatch = entry.dispatches.find((item) => item.dispatchId === id);
    if (dispatch !== undefined) return { entry, dispatch };
  }
  return null;
}

function dispatchLaunchedOperation(input, deps) {
  return changeRun(input, deps, async ({ record }) => {
    const found = findDispatch(record, input.dispatchId);
    if (found === null) dispatchInvalid('unknown');
    const { entry, dispatch } = found;
    if (dispatch.result !== null) dispatchInvalid('resolved');
    if (dispatch.threadId !== null && dispatch.threadId !== input.launchedThreadId) {
      dispatchInvalid('other-thread');
    }
    dispatch.threadId = input.launchedThreadId;
    const { conceptRunId, dispatchId: id, launchedThreadId } = input;
    return {
      data: {
        conceptRunId,
        package: entry.number,
        dispatchId: id,
        threadId: launchedThreadId,
      },
    };
  });
}

// The canonical path of a checkout that is a clean linked worktree at `baseCommit`.
async function requireCheckout(context, cwd, baseCommit, deps) {
  const refuse = (reason) =>
    fail('CHECKOUT_INVALID', 'the checkout does not fit this dispatch', { reason });
  const checkout = deps.fs.realpathSync(cwd);
  let facts;
  let status;
  try {
    const { stdout } = await git(context, checkout, [
      'rev-parse',
      '--show-toplevel',
      '--path-format=absolute',
      '--git-dir',
      '--git-common-dir',
    ]);
    facts = splitRevParseOutput(stdout, 3)?.map((value) => deps.fs.realpathSync(value));
    // Without optional locks the read never refreshes the index.
    status = await git(context, checkout, [
      '--no-optional-locks',
      'status',
      '--porcelain',
      '--untracked-files=all',
    ]);
  } catch {
    refuse('unreadable');
  }
  if (facts === undefined || facts[0] !== checkout) refuse('not-a-toplevel');
  if (facts[1] === facts[2]) refuse('main-checkout');
  if (status.stdout.length !== 0) refuse('not-clean');
  const head = await gitText(context, checkout, ['rev-parse', '--verify', '-q', 'HEAD'], {
    allowed: [0, 1],
  });
  if (head !== baseCommit) refuse('other-commit');
  return checkout;
}

// Reads only: an open run, its latest dispatch of the package, unused, and `cwd` as its checkout.
// Returns `{ run, entry, dispatch, checkout }`; `consumeDispatch` then uses the dispatch up.
async function checkDispatch(input, deps) {
  const run = requireRun(await readRun(input, deps));
  const entry = run.record.packages.find(({ number }) => number === input.package);
  const dispatch = entry?.dispatches.find((item) => item.dispatchId === input.dispatchId);
  if (dispatch === undefined) dispatchInvalid('unknown');
  const receipt = await readReceipt(run, dispatch.dispatchId, deps);
  if (receipt.state !== 'missing') {
    fail('DISPATCH_USED', 'the dispatch was used or given up', { receipt: receipt.state });
  }
  if (dispatch !== entry.dispatches.at(-1)) dispatchInvalid('replaced');
  if (dispatch.result !== null) dispatchInvalid('resolved');
  const checkout = await requireCheckout(run.context, input.cwd, dispatch.baseCommit, deps);
  return { run, entry, dispatch, checkout };
}

// The start of a package thread by `run-init`: `checkDispatch` plus the stage, the repository and,
// for the stage `implement`, the collected plan. Nothing is written yet.
export async function checkDispatchFor({ stage, repository, plan, ...input }, deps) {
  const checked = await checkDispatch(input, withDefaults(deps));
  if (checked.dispatch.stage !== stage) dispatchInvalid('stage-mismatch');
  if (checked.run.record.forgeRepository !== repository) dispatchInvalid('repository-mismatch');
  const collected = checked.entry.plan;
  if (
    plan !== undefined &&
    (collected?.path !== plan.planPath || collected.sha256 !== plan.planSha256)
  ) {
    dispatchInvalid('plan-mismatch');
  }
  return checked;
}

export async function consumeDispatch({ run, dispatch }, autopilotRunId, rawDeps) {
  const deps = withDefaults(rawDeps);
  const fields = { state: 'used', autopilotRunId };
  if (!(await createReceipt(run, dispatch.dispatchId, fields, deps))) {
    const receipt = await readReceipt(run, dispatch.dispatchId, deps);
    fail('DISPATCH_USED', 'the dispatch was used or given up', { receipt: receipt.state });
  }
}

async function dispatchCheckOperation(input, deps) {
  const { run, dispatch, checkout } = await checkDispatch(input, deps);
  return {
    conceptRunId: input.conceptRunId,
    package: input.package,
    dispatchId: dispatch.dispatchId,
    stage: dispatch.stage,
    baseCommit: dispatch.baseCommit,
    checkout,
    concept: run.record.concept.artifactId,
    integrationBranch: run.record.integrationBranch,
    repository: run.record.forgeRepository,
  };
}

// ---------------------------------------------------------------------------------------------
// Ledgers of a concept run, for `autopilot-core.mjs`

// The record of the concept run a ledger names while that run still accepts the ledger, else null: it
// is open and the ledger's dispatch is not closed as lost. A ledger without `conceptDispatch` skips
// only the dispatch.
export async function acceptingConceptRun({ runtimeRoot, conceptRun, conceptDispatch }, rawDeps) {
  const deps = withDefaults(rawDeps);
  const input = { runtimeRoot, cwd: runtimeRoot, conceptRunId: conceptRun.conceptRunId };
  const run = await (conceptDispatch === undefined ? readRecord : readRun)(input, deps);
  if (run.record?.status !== 'open') return null;
  if (conceptDispatch === undefined) return run.record;
  const entry = run.record.packages.find(({ number }) => number === conceptRun.package);
  const dispatch = entry?.dispatches.find((item) => item.dispatchId === conceptDispatch.dispatchId);
  return dispatch === undefined || dispatch.result === 'lost' ? null : run.record;
}

// Whether `cleanup` keeps a ledger for its concept run: the record is open or cannot be read.
export async function conceptRunRetainsLedger({ runtimeRoot, conceptRun }, rawDeps) {
  const deps = withDefaults(rawDeps);
  try {
    const input = { runtimeRoot, cwd: runtimeRoot, conceptRunId: conceptRun.conceptRunId };
    const run = await readRecord(input, deps);
    return run.blocker === null ? run.record.status === 'open' : run.blocker !== 'run-not-open';
  } catch (error) {
    if (error instanceof ConceptRunError || error instanceof RuntimeStateError) return true;
    throw error;
  }
}

// ---------------------------------------------------------------------------------------------
// Collection

async function planSha256({ checkout, path: relative }, deps) {
  const target = path.join(checkout, ...relative.split('/'));
  try {
    if (!(await assertDirectoryChain(checkout, path.dirname(target), { allowMissing: true }))) {
      return null;
    }
  } catch (error) {
    if (error instanceof RuntimeStateError) return null;
    throw error;
  }
  const read = await readBoundedFile(deps.fsPromises, target, MAX_PLAN_BYTES);
  return read.state === 'ok' ? read.sha256 : null;
}

// What a closed planning ledger means for its package: `{ plan }` or `{ blocker }`.
async function planResult({ record }, entry, ledger, deps) {
  if (ledger.outcome !== 'package-planned' || !packagePlanValid(ledger.plan)) {
    return {
      blocker: ledger.blocker ?? {
        kind: 'no-plan-recorded',
        summary: 'The planning run closed without a recorded plan.',
      },
    };
  }
  const { plan } = ledger;
  if ((await planSha256(plan, deps)) !== plan.sha256) {
    return {
      blocker: { kind: 'plan-changed', summary: 'The plan changed after it was recorded.' },
    };
  }
  const name = path.posix.basename(plan.path);
  const other = record.packages.find(
    (item) => item !== entry && item.plan !== null && path.posix.basename(item.plan.path) === name,
  );
  if (other !== undefined) {
    return {
      blocker: {
        kind: 'plan-name-used',
        summary: `The plan name is already used by package ${other.number}.`,
      },
    };
  }
  return { plan };
}

// The ledger of a used dispatch, `state` one of `missing`, `open`, `closed` or `invalid`. A ledger
// that names another run, dispatch or package is `invalid`; a `package` of null, not known to a waiter
// that never read its record, is not compared.
async function dispatchLedger(run, named, runId, deps) {
  const ledger = await deps.readPackageLedger({ cwd: run.context.cwd, runId }, deps);
  if (!['open', 'closed'].includes(ledger.state)) return ledger;
  const own =
    ledger.conceptRun?.conceptRunId === named.conceptRunId &&
    (named.package === null || ledger.conceptRun.package === named.package) &&
    ledger.conceptDispatch?.dispatchId === named.dispatchId;
  return own ? ledger : { state: 'invalid' };
}

function packageCollectOperation(input, deps) {
  return changeRun(input, deps, async (run) => {
    const entry = packageOf(run, input.package);
    const dispatch = entry.dispatches.at(-1);
    if (dispatch?.dispatchId !== input.dispatchId) dispatchInvalid('unknown');
    if (dispatch.result !== null) dispatchInvalid('resolved');
    const ended = input.threadEnded === true;
    const answer = (result, extra = {}) => ({
      conceptRunId: input.conceptRunId,
      package: entry.number,
      dispatchId: dispatch.dispatchId,
      result,
      state: entry.state,
      ...extra,
    });
    const pending = (reason) => ({ data: answer('pending', { reason }), write: false });
    const lost = () => {
      dispatch.result = 'lost';
      entry.state = dispatch.stage === 'plan' ? 'open' : 'planned';
      return { data: answer('lost') };
    };
    let receipt = await readReceipt(run, dispatch.dispatchId, deps);
    if (receipt.state === 'missing') {
      if (!ended) return pending('not-started');
      if (await createReceipt(run, dispatch.dispatchId, { state: 'revoked' }, deps)) return lost();
      // The thread won the race: its ledger decides.
      receipt = await readReceipt(run, dispatch.dispatchId, deps);
    }
    // A damaged receipt names no ledger. It stays in place, so the lost dispatch is never usable.
    if (receipt.state === 'revoked' || (ended && receipt.state === 'invalid')) return lost();
    if (receipt.state !== 'used') dispatchInvalid(`receipt-${receipt.state}`);
    const ledger = await dispatchLedger(run, input, receipt.autopilotRunId, deps);
    if (ledger.state !== 'closed') return ended ? lost() : pending(`ledger-${ledger.state}`);
    if (dispatch.stage !== 'plan') {
      fail('STAGE_UNSUPPORTED', 'a finished implementation ledger cannot be collected yet');
    }
    const { plan, blocker } = await planResult(run, entry, ledger, deps);
    if (plan === undefined) entry.blocker = blocker;
    else entry.plan = plan;
    dispatch.result = plan === undefined ? 'blocked' : 'planned';
    entry.state = dispatch.result;
    return { data: answer(dispatch.result, plan === undefined ? { blocker } : { plan }) };
  });
}

function packageRejectOperation(input, deps) {
  return changeRun(input, deps, async (run) => {
    const entry = packageOf(run, input.package);
    if (entry.state !== 'planned') {
      fail('PACKAGE_NOT_READY', 'the package has no collected plan to reject', {
        state: entry.state,
      });
    }
    entry.state = 'blocked';
    entry.plan = null;
    entry.blocker = { kind: 'plan-rejected', summary: input.reason };
    const { conceptRunId } = input;
    const { number, state, blocker } = entry;
    return { data: { conceptRunId, package: number, state, blocker } };
  });
}

// ---------------------------------------------------------------------------------------------
// Waiter

// `read()`, or null for state that cannot be read now. A programming error carries no code and passes.
async function readable(read) {
  try {
    return await read();
  } catch (error) {
    if (typeof error?.code === 'string') return null;
    throw error;
  }
}

// One reading of a waiter. `known` keeps what earlier readings proved, so a damaged record does not
// hide the thread's own files. Before a run was read once, a missing run, a foreign repository, an
// unknown dispatch and unusable roots are errors of the call. Returns `{ end }` with the result and its
// data, `{ unreadable }` naming the damaged part, or `{ started, wait }`.
async function threadReading(input, known, deps) {
  const run =
    known.run === null ? await readRun(input, deps) : await readable(() => readRun(input, deps));
  if (!known.read && run !== null && run.blocker !== 'run-record-invalid') {
    requireRun(run, { open: false });
  }
  known.run ??= run;
  const found = run?.record ? findDispatch(run.record, input.dispatchId) : null;
  if (run?.record && !known.read) {
    if (found === null) dispatchInvalid('unknown');
    known.read = true;
    known.package = found.entry.number;
  }
  if (run?.record?.status === 'closed') return { end: { result: 'run-closed' } };
  const resolved = (dispatchResult) => ({ end: { result: 'resolved', dispatchResult } });
  if (found !== null && found.dispatch.result !== null) return resolved(found.dispatch.result);
  const receipt = await readable(() => readReceipt(known.run, input.dispatchId, deps));
  if (receipt?.state === 'revoked') return resolved('lost');
  let ledger = null;
  if (receipt?.state === 'used') {
    const named = { ...input, package: known.package };
    ledger = await readable(() => dispatchLedger(known.run, named, receipt.autopilotRunId, deps));
    if (ledger?.state === 'closed') {
      const { outcome, blocker, waitingFor } = ledger;
      return { end: { result: 'closed', outcome, blocker, waitingFor } };
    }
  }
  if (found === null) return { unreadable: 'record' };
  if (!['missing', 'used'].includes(receipt?.state)) return { unreadable: 'receipt' };
  if (receipt.state === 'missing') return { started: false, wait: null };
  return ledger?.state === 'open' ? { started: true, wait: ledger.wait } : { unreadable: 'ledger' };
}

// Waits for the end of one launched thread and writes nothing. The first result that holds wins, in the
// order of the checks. The time is taken before each reading, so the one that decides at the limit is
// not older than the limit.
async function threadWaitOperation(input, deps) {
  const started = deps.now();
  const limit = input.limitMinutes * 60 * 1000;
  const known = { read: false, run: null, package: null };
  let bad = 0;
  let wait = null;
  for (;;) {
    const now = deps.now();
    const reading = await threadReading(input, known, deps);
    const answer = (data) => ({
      conceptRunId: input.conceptRunId,
      package: known.package,
      dispatchId: input.dispatchId,
      ...data,
    });
    if (reading.end !== undefined) return answer(reading.end);
    if (reading.unreadable !== undefined) {
      bad += 1;
      if (bad >= MAX_BAD_READINGS) {
        return answer({ result: 'invalid', unreadable: reading.unreadable });
      }
    } else {
      bad = 0;
      wait = reading.wait;
      if (!reading.started && now - started >= NOT_STARTED_MS) {
        return answer({ result: 'not-started' });
      }
    }
    if (now - started >= limit) {
      const overdue = wait !== null && now > Date.parse(wait.until);
      return answer({ result: 'limit', wait: wait === null ? null : { ...wait, overdue } });
    }
    await deps.sleep(Math.min(WAIT_POLL_MS, Math.max(0, started + limit - deps.now())));
  }
}

// ---------------------------------------------------------------------------------------------
// Context, notes and close

function dependenciesOf({ record }, entry) {
  const found = new Set();
  const visit = (numbers) => {
    for (const number of numbers) {
      if (found.has(number)) continue;
      found.add(number);
      visit(record.packages.find((item) => item.number === number)?.dependencies ?? []);
    }
  };
  visit(entry.dependencies);
  return record.packages
    .filter(({ number }) => found.has(number))
    .map(({ number, plan, notes }) => ({
      package: number,
      direct: entry.dependencies.includes(number),
      planPath: plan?.path ?? null,
      notes,
    }));
}

async function packageContextOperation(input, deps) {
  const run = requireRun(await readRun(input, deps));
  const entry = packageOf(run, input.package);
  const { runtimeRoot, cwd, conceptRunId } = input;
  const copy = await approvalOperation('concept-read', { runtimeRoot, cwd, conceptRunId }, deps);
  if (!copy.ok) fail(copy.error.code, copy.error.message, copy.error.details);
  const concept = run.record.concept.artifactId;
  const baseLabel = PLAN_CONTRACT_MAPPING.find(({ meaning }) => meaning === 'Base branch');
  return {
    conceptRunId,
    package: entry.number,
    concept,
    conceptPath: copy.data.path,
    integrationBranch: run.record.integrationBranch,
    headerLines: [
      formatConceptPackageHeader({ concept, number: entry.number }),
      `${baseLabel[input.language][0]} ${run.record.integrationBranch}`,
    ],
    dependencies: dependenciesOf(run, entry),
  };
}

async function runReadOperation(input, deps) {
  return { run: requireRun(await readRun(input, deps), { open: false }).record };
}

function noteAddOperation(input, deps) {
  return changeRun(input, deps, async (run) => {
    const entry = packageOf(run, input.package);
    if (input.note.length > MAX_NOTE_LENGTH || entry.notes.length >= MAX_NOTES) {
      fail('NOTE_LIMIT', `a package takes ${MAX_NOTES} notes of ${MAX_NOTE_LENGTH} characters`, {
        notes: entry.notes.length,
      });
    }
    entry.notes.push(input.note);
    const { conceptRunId } = input;
    return { data: { conceptRunId, package: entry.number, notes: entry.notes.length } };
  });
}

// The concept of a claim that names a run without a record, or null.
async function claimedConcept({ context, repository }, conceptRunId, deps) {
  const claims = path.join(context.cwd, CONCEPT_RUN_CLAIMS_DIR);
  if (!(await assertDirectoryChain(context.cwd, claims, { allowMissing: true }))) return null;
  for (const name of (await deps.fsPromises.readdir(claims)).filter((item) =>
    CLAIM_FILE.test(item),
  )) {
    const { claim } = await readClaim(context, path.basename(name, '.json'), deps);
    if (claim?.repository === repository && claim.conceptRunId === conceptRunId) {
      return claim.concept;
    }
  }
  return null;
}

// The record first, then the claim: a call repeated after a crash finishes the removal. A claim that
// is damaged or names another run stays.
async function closeOperation(input, deps) {
  const seen = await readRun(input, deps);
  const concept =
    seen.blocker === 'run-not-open'
      ? await claimedConcept(seen, input.conceptRunId, deps)
      : requireRun(seen, { open: false }).record.concept.artifactId;
  if (concept === null) fail('RUN_NOT_OPEN', 'no run and no claim has this concept run ID');
  const key = claimKey(seen.repository, concept);
  return guarded(seen.context, key, deps, async () => {
    const run = await readRun(input, deps);
    if (run.blocker !== 'run-not-open') requireRun(run, { open: false });
    const stored = await readClaim(run.context, key, deps);
    const claimed = stored.claim?.conceptRunId === input.conceptRunId;
    const observer = run.record?.observer ?? (claimed ? stored.claim.observer : null);
    if (observer === null) fail('RUN_NOT_OPEN', 'no run and no claim has this concept run ID');
    requireObserver(observer, input);
    if (run.record?.status === 'open') {
      run.record.status = 'closed';
      await writeRecord(run);
    }
    if (claimed) await guardedUnlink(run.context, claimPath(run.context, key));
    return {
      conceptRunId: input.conceptRunId,
      status: 'closed',
      recorded: run.record !== null,
      claim: claimed ? 'removed' : stored.state === 'ok' ? 'other-run' : stored.state,
    };
  });
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  'start-check': startCheckOperation,
  open: openOperation,
  'package-dispatch': packageDispatchOperation,
  'dispatch-launched': dispatchLaunchedOperation,
  'dispatch-check': dispatchCheckOperation,
  'package-context': packageContextOperation,
  'package-reject': packageRejectOperation,
  'package-collect': packageCollectOperation,
  'thread-wait': threadWaitOperation,
  'run-read': runReadOperation,
  'note-add': noteAddOperation,
  close: closeOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CONCEPT_RUN_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'concept-run requires a process runner');
    }
    requireInput(operation, input);
    const data = await HANDLERS[operation](input, withDefaults(deps));
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const known =
    error instanceof ConceptRunError ||
    error instanceof PlanApprovalError ||
    error instanceof RuntimeStateError;
  const details = known ? (error.details ?? {}) : {};
  return {
    ok: false,
    operation: CONCEPT_RUN_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected concept-run failure',
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
