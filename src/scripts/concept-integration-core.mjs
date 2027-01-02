// Git work on the integration branch of an unattended concept run, and the run's report: the core
// behind `concept-integration.mjs`. The record stays in `concept-run-core.mjs`; this core reads it and
// changes it only through the state changes exported there.
//
// Every operation but `branch-check` takes `{ runtimeRoot, cwd, conceptRunId, threadId }` and is
// NOT_OBSERVER for any thread but the recorded observer. It works in one worktree, which the run owns:
// lifecycle purpose `delivery`, the concept run ID as session and path leaf. A local run also owns one per
// dispatch, with the dispatch ID behind the run ID. No operation calls a forge.
//
// Operations (one JSON object in, one `{ ok, operation, data | error }` envelope out):
// - `branch-check` (reads only, before a run exists): the name of the integration branch and whether it
//   is free, of an earlier run of this concept, or foreign.
// - `open`: creates branch and worktree, or attaches to them at the last pushed head. It first releases
//   the worktrees of the concept's earlier runs.
// - `setup-record`, `validation-record`: `worktree.setup` ran; this exact head passed the validation.
// - `sync`: takes over the commits of the remote branch, by fast-forward or merge.
// - `commit-concept`, `commit-order`, `commit-plans`, `remove-plans`: one commit each of exactly those
//   files on the integration branch.
// - `plan-start-branch`: the local branch a planning thread starts from, at the commit of its dispatch.
//   The remote branch can move between dispatch and start. Every later `plan-start-branch`,
//   `commit-plan`, `open` and `release` deletes the start branches without an open plan dispatch.
// - `commit-plan`: the approved plan alone on the remote head, on a local package branch.
// - `integrate`, `push`, `mark-done`, `rollback`: one package, from its branch to the proven remote.
// - `base-check`, `base-merge`, `base-record`: the comparison with the delivery base, its merge, and the
//   one conflict attempt of the run.
// - `release`: removes the worktree and keeps the branch, unless nothing was ever committed on it.
// - `stage-checkout`, `release-stage-checkouts` (a local run only): the worktree of one package stage, and
//   the removal of those that hold nothing of their own; see "Checkouts of a local run".
// - `report-render`, `report-apply` (read only): the report as a text between two markers, and a pull
//   request body in which it replaces the last one written. The report shows every scored decision under
//   its ID; `concept-decisions-core.mjs` numbers them and reads their record in the archived plan.
//
// Rules of every write:
// - A push never forces: it only moves the remote branch forward, from exactly the head it was compared
//   with (see `pushOperation` for the lease this needs). The local branch moves back only to a head the
//   remote has, or to the delivery base while nothing was pushed, so only commits that were never pushed
//   are dropped.
// - Each step reads before it acts and is a success when its result already stands, so a caller repeats
//   it after a crash. `open` writes its intent before the worktree, `push` before the push.
// - A recorded security stop refuses everything but `mark-done`, `rollback` and `release`.
// - Commits run with the repository's own identity, signing and hooks. A hook that changes what is
//   committed makes the commit fail.

import { createHash, randomBytes } from 'node:crypto';
import nodeFs from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  AutopilotError,
  CONCEPT_RUN_SITES,
  SILENT_MIN_LEAD,
  extractDecisions,
} from './autopilot-core.mjs';
import { collapseWhitespace } from './capability-specs-core.mjs';
import {
  CHANGES_BEGIN,
  CHANGES_END,
  ConceptDecisionsError,
  escapeTags,
  numberLedgerDecisions,
  numberPlanDecisions,
  parseDecisionRecord,
  planTextOf,
  publishedText,
} from './concept-decisions-core.mjs';
import { MAX_CONCEPT_BYTES } from './concept-facts-core.mjs';
import {
  ORDER_FILE_SUFFIX,
  orderFilePath,
  parseOrder,
  sameEntry,
} from './concept-delivery-core.mjs';
import {
  ConceptRunApprovalError,
  canonicalTime,
  collectedPlanApproval,
  containedPath,
  executeOperation as approvalOperation,
  readApproval,
} from './concept-run-approval-core.mjs';
import {
  CONCEPT_RUN_PROVIDERS,
  ConceptRunError,
  DISPATCH_ID,
  blockPackage,
  changeConceptRun,
  conceptRunRecords,
  executeOperation as runOperation,
  isLocalRun,
  markPackageDone,
  readCollectedPlan,
  readObservedRun,
  recordBaseAttempt,
  recordBaseMerge,
  recordBaseCheck,
  recordIntegrationStart,
  recordPushedHead,
  recordValidatedHead,
  refuseUncollectedFinding,
  returnRefusedPlan,
  unusedStage,
} from './concept-run-core.mjs';
import { isSafeBaseRef } from './config-resolve-core.mjs';
import { diagnosticText, nonInteractiveFetchEnv } from './delivery-selection-core.mjs';
import { StateError, StateOutcome } from './effective-flow-state-core.mjs';
import {
  parseWorktreeList,
  pathPrepare,
  pathResolve,
  recordInit,
  removeRecords,
  transition,
} from './effective-flow-state-worktree-core.mjs';
import { PlanApprovalError, normativePayloadFromText } from './plan-approval-core.mjs';
import {
  MAX_PLAN_BYTES,
  conceptNameValid,
  planForgeFields,
  planSectionsByMeaning,
} from './plan-lint-core.mjs';
import { MAX_BODY_CHARS, scanText, truncateSummary } from './plan-publication-core.mjs';
import { isObject, readBoundedFile } from './runtime-file-primitives.mjs';
import {
  RuntimeStateError,
  asBuffer,
  assertDirectoryChain,
  commonDir,
  errorDetail,
  gitBaseEnv,
  gitCommitEnv,
  runGit,
} from './runtime-state-guard.mjs';

export const CONCEPT_INTEGRATION_OPERATIONS = Object.freeze([
  'branch-check',
  'open',
  'setup-record',
  'validation-record',
  'sync',
  'commit-concept',
  'plan-start-branch',
  'commit-plan',
  'commit-order',
  'integrate',
  'push',
  'mark-done',
  'rollback',
  'commit-plans',
  'remove-plans',
  'base-check',
  'base-merge',
  'base-record',
  'release',
  'stage-checkout',
  'release-stage-checkouts',
  'report-render',
  'report-apply',
]);
export const REPORT_BEGIN = '<!-- effective-flow-concept-report:begin -->';
export const REPORT_END = '<!-- effective-flow-concept-report:end -->';
// What a report over the forge limit leaves out, in this order. The two decision stages keep ID, choice
// and score. `details` leaves only fixed texts, package numbers, states, blocker kinds, plan names and
// the ID of every decision, so content never stops it.
export const REPORT_DROPS = Object.freeze([
  'clear-decisions',
  'plan-summaries',
  'commits',
  'notes',
  'close-decisions',
  'details',
]);
// The room every report leaves in the body for the block of changed decisions.
export const CHANGES_RESERVE_CHARS = 4_000;

const WORKFLOW = 'autopilot';
const PURPOSE = 'delivery';
const SETUP_OWNER = 'Effective Flow autopilot';
const PRIVATE_REFS = 'refs/effective-flow/concept-integration';
const AFTER_STOP = Object.freeze(['mark-done', 'rollback', 'release']);
const GIT_TIMEOUT_MS = 60_000;
const NETWORK_TIMEOUT_MS = 120_000;
// Commits, merges and pushes run the repository's hooks.
const HOOK_TIMEOUT_MS = 300_000;
const MAX_REPORTED_PATHS = 50;
const MAX_LISTED_COMMITS = 20;
const MAX_FIELD_LENGTH = 600;
const MARKER_TOKEN = 'effective-flow-concept-report:';
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const THREAD_ID = /^[^\s\p{Cc}]{1,200}$/u;
const FETCH_FLAGS = Object.freeze([
  '--no-tags',
  '--no-recurse-submodules',
  '--no-auto-maintenance',
  '--no-write-fetch-head',
  '--refmap=',
]);
const EXIT_CODES = Object.freeze({ INVALID_INPUT: 2, NOT_OBSERVER: 3 });

const MESSAGES = Object.freeze({
  en: {
    conceptAdd: 'docs: add the approved concept',
    conceptUpdate: 'docs: update the approved concept',
    plan: (number) => `docs: add the approved plan of work package ${number}`,
    plansAdd: 'docs: add the approved open plans',
    plansRemove: 'docs: remove the unfinished open plans',
    order: (number) => `docs: record the delivery order of work package ${number}`,
    package: (number) => `chore: merge work package ${number}`,
    remote: 'chore: merge remote commits of the integration branch',
    base: 'chore: merge the delivery base',
  },
  de: {
    conceptAdd: 'docs: freigegebenes Konzept hinzufügen',
    conceptUpdate: 'docs: freigegebenes Konzept aktualisieren',
    plan: (number) => `docs: freigegebenen Plan von Arbeitspaket ${number} hinzufügen`,
    plansAdd: 'docs: freigegebene offene Pläne hinzufügen',
    plansRemove: 'docs: unfertige offene Pläne entfernen',
    order: (number) => `docs: Lieferreihenfolge von Arbeitspaket ${number} festhalten`,
    package: (number) => `chore: Arbeitspaket ${number} zusammenführen`,
    remote: 'chore: entfernte Commits des Integrationsbranches zusammenführen',
    base: 'chore: Lieferbasis zusammenführen',
  },
});

export class ConceptIntegrationError extends Error {
  constructor(code, message, details = {}) {
    super(message);
    this.name = 'ConceptIntegrationError';
    this.code = code;
    this.details = details;
  }
}

function fail(code, message, details = {}) {
  throw new ConceptIntegrationError(code, message, details);
}

const sha256 = (content) => createHash('sha256').update(content).digest('hex');
const oid = (value) => typeof value === 'string' && OID.test(value);
const packageNumber = (value) => Number.isSafeInteger(value) && value >= 0;

function withDefaults(deps) {
  return {
    ...deps,
    fs: deps.fs ?? nodeFs,
    fsPromises: deps.fsPromises ?? fsPromises,
    env: deps.env ?? process.env,
    now: deps.now ?? (() => Date.now()),
    randomHex: deps.randomHex ?? ((bytes) => randomBytes(bytes).toString('hex')),
  };
}

// ---------------------------------------------------------------------------------------------
// Input validation

const RUN_INPUT = Object.freeze(['runtimeRoot', 'cwd', 'conceptRunId', 'threadId']);
const SCHEMAS = Object.freeze({
  'branch-check': { required: ['runtimeRoot', 'cwd', 'concept', 'branchPrefix'] },
  open: { required: RUN_INPUT },
  'setup-record': { required: [...RUN_INPUT, 'result'] },
  'validation-record': { required: [...RUN_INPUT, 'headOid'] },
  sync: { required: RUN_INPUT, optional: ['language'] },
  'commit-concept': { required: [...RUN_INPUT, 'file'], optional: ['language'] },
  'plan-start-branch': { required: [...RUN_INPUT, 'package', 'baseCommit'] },
  'commit-plan': { required: [...RUN_INPUT, 'package'], optional: ['language'] },
  'commit-order': { required: [...RUN_INPUT, 'artifactDir'], optional: ['language'] },
  integrate: { required: [...RUN_INPUT, 'package'], optional: ['language'] },
  push: { required: RUN_INPUT, optional: ['evidence'] },
  'mark-done': { required: [...RUN_INPUT, 'package'] },
  rollback: { required: RUN_INPUT },
  'commit-plans': { required: RUN_INPUT, optional: ['language'] },
  'remove-plans': { required: RUN_INPUT, optional: ['language'] },
  'base-check': { required: RUN_INPUT },
  'base-merge': { required: RUN_INPUT, optional: ['language'] },
  'base-record': { required: [...RUN_INPUT, 'result'] },
  release: { required: RUN_INPUT },
  'stage-checkout': { required: [...RUN_INPUT, 'dispatchId'] },
  'release-stage-checkouts': { required: RUN_INPUT },
  'report-render': {
    required: [...RUN_INPUT, 'provider'],
    optional: ['language', 'outsideLength'],
  },
  'report-apply': { required: [...RUN_INPUT, 'body', 'report'] },
});
const RESULTS = Object.freeze({
  'setup-record': ['complete', 'skipped'],
  'base-record': ['resolved', 'unresolved', 'capacity'],
});
const oneOf = (values) => [(value) => values.includes(value), `one of ${values.join(', ')}`];
const text = [(value) => typeof value === 'string', 'a text'];
// A function, because the constants of the modules around the import cycle of `concept-run-core.mjs`
// may be unset at load time.
const inputFields = (operation) => ({
  runtimeRoot: [(value) => typeof value === 'string' && path.isAbsolute(value), 'an absolute path'],
  cwd: [(value) => typeof value === 'string' && path.isAbsolute(value), 'an absolute path'],
  threadId: [(value) => typeof value === 'string' && THREAD_ID.test(value), 'a thread ID'],
  concept: [conceptNameValid, 'a concept name'],
  branchPrefix: [isSafeBaseRef, 'a branch name prefix'],
  package: [packageNumber, 'a work package number'],
  dispatchId: [(value) => typeof value === 'string' && DISPATCH_ID.test(value), 'a dispatch ID'],
  file: [containedPath, 'a repository-relative path'],
  artifactDir: [(value) => value === '.' || containedPath(value), 'a repository-relative path'],
  headOid: [oid, 'a full lower-case object ID'],
  baseCommit: [oid, 'a full lower-case object ID'],
  evidence: [isObject, 'the result of `requirement-deltas merge-check`'],
  result: oneOf(RESULTS[operation] ?? []),
  language: oneOf(Object.keys(MESSAGES)),
  provider: oneOf(CONCEPT_RUN_PROVIDERS),
  outsideLength: [packageNumber, 'a number of characters'],
  body: text,
  report: text,
});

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
  const fields = inputFields(operation);
  for (const [field, value] of Object.entries(input)) {
    // The run ID is judged where a path is built from it.
    if (value === undefined || !Object.hasOwn(fields, field)) continue;
    const [valid, expected] = fields[field];
    if (!valid(value)) fail('INVALID_INPUT', `${field} must be ${expected}`, { field });
  }
}

// ---------------------------------------------------------------------------------------------
// Session: the run, its branch and the Git calls

function refuseAfterStop({ record, afterStop }) {
  if (record.securityStop === undefined || afterStop) return;
  // Names nothing of the finding, not even its package: every other text of this helper may be shown.
  fail('SECURITY_STOP', 'the run is stopped; finish the stop before anything else');
}

const observerInput = ({ runtimeRoot, cwd, conceptRunId, threadId }) => ({
  runtimeRoot,
  cwd,
  conceptRunId,
  threadId,
});

const gitSession = (root, deps) => ({
  deps,
  root,
  context: { runner: deps.runner, env: gitBaseEnv(deps.env), cwd: root },
});

async function openSession(operation, input, deps) {
  const run = await readObservedRun(observerInput(input), deps);
  const { record } = run;
  const branch = record.integrationBranch.slice('origin/'.length);
  const session = {
    ...gitSession(run.context.cwd, deps),
    input,
    run,
    record,
    afterStop: AFTER_STOP.includes(operation),
    branch,
    localRef: `refs/heads/${branch}`,
    remoteRef: `refs/remotes/origin/${branch}`,
    message: MESSAGES[input.language ?? 'en'],
  };
  refuseAfterStop(session);
  return session;
}

// One write of the record under the run's guard. The stop is read there again, so nothing that follows
// a stop is recorded or started.
function change(session, edit) {
  return changeConceptRun(
    observerInput(session.input),
    async (run, time) => {
      session.record = run.record;
      refuseAfterStop(session);
      return (await edit(run, time)) ?? { data: undefined };
    },
    session.deps,
  );
}

const succeeded = (result) => result?.status === 0 && !result.error && !result.timedOut;
const outputOf = (result) => asBuffer(result?.stdout).toString('utf8');
const detailOf = (result) =>
  result?.timedOut
    ? 'timed out'
    : diagnosticText(result?.error?.message ?? errorDetail(result?.stderr));

const raw = (session, cwd, args, options = {}) =>
  runGit(session.context, cwd, args, { timeoutMs: GIT_TIMEOUT_MS, ...options });

async function git(session, cwd, args, { allowed = [0], ...options } = {}) {
  const result = await raw(session, cwd, args, options);
  if (result?.error || result?.timedOut || !allowed.includes(result?.status)) {
    const command = args.find((arg, index) => !arg.startsWith('-') && args[index - 1] !== '-c');
    fail('GIT_FAILED', `git ${command} failed: ${detailOf(result)}`);
  }
  return result;
}

const gitText = async (session, cwd, args, options) =>
  outputOf(await git(session, cwd, args, options)).trim();
const gitPaths = async (session, cwd, args) =>
  outputOf(await git(session, cwd, args))
    .split('\0')
    .filter((entry) => entry !== '');

// The commit `name` stands for, or null.
async function commitOf(session, name) {
  const read = await git(
    session,
    session.root,
    ['rev-parse', '--verify', '-q', `${name}^{commit}`],
    { allowed: [0, 1, 128] },
  );
  const found = outputOf(read).trim();
  return read.status === 0 && oid(found) ? found : null;
}

async function contains(session, commit, ancestor) {
  const { status } = await git(
    session,
    session.root,
    ['merge-base', '--is-ancestor', ancestor, commit],
    { allowed: [0, 1] },
  );
  return status === 0;
}

// The same for an ancestor that may not exist here.
const holds = async (session, commit, ancestor) =>
  ancestor !== undefined &&
  (await commitOf(session, ancestor)) !== null &&
  contains(session, commit, ancestor);

const countBetween = async (session, from, to) =>
  Number(await gitText(session, session.root, ['rev-list', '--count', `${from}..${to}`]));
const parentsOf = async (session, commit) =>
  (await gitText(session, session.root, ['rev-list', '--parents', '-n', '1', commit]))
    .split(' ')
    .slice(1);

// What differs between two commits, as `{ path, mode, status }`.
async function changesBetween(session, from, to) {
  const fields = await gitPaths(session, session.root, [
    'diff-tree',
    '-r',
    '-z',
    '--no-renames',
    from,
    to,
  ]);
  const changes = [];
  for (let index = 0; index < fields.length; index += 2) {
    const [, mode, , , status] = fields[index].split(' ');
    changes.push({ path: fields[index + 1], mode, status });
  }
  return changes;
}

// The bytes of a regular file at a commit, or null.
async function fileAt(session, commit, file) {
  const [listed] = await gitPaths(session, session.root, [
    '--literal-pathspecs',
    'ls-tree',
    '-z',
    '--full-tree',
    commit,
    file,
  ]);
  const [, mode, blob] = /^(\d+) blob ([0-9a-f]+)\t/.exec(listed ?? '') ?? [];
  if (mode !== '100644') return null;
  return asBuffer((await git(session, session.root, ['cat-file', 'blob', blob])).stdout);
}

const reportedPaths = (paths) =>
  [...new Set(paths)]
    .filter((entry) => !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(entry))
    .sort()
    .slice(0, MAX_REPORTED_PATHS);

// How two commits combine: `{ conflict: false, tree }` or `{ conflict: true, paths }`. No ref, index or
// checkout changes.
async function combination(session, base, head) {
  const result = await raw(session, session.root, [
    '--no-replace-objects',
    'merge-tree',
    '--write-tree',
    '-z',
    '--name-only',
    '--no-messages',
    base,
    head,
  ]);
  const [tree, ...paths] = outputOf(result)
    .split('\0')
    .filter((entry) => entry !== '');
  if (result?.error || result?.timedOut || ![0, 1].includes(result?.status) || !oid(tree)) {
    fail('MERGE_PROOF_UNAVAILABLE', 'git merge-tree cannot combine the two commits', {
      detail: detailOf(result),
    });
  }
  return result.status === 0
    ? { conflict: false, tree }
    : { conflict: true, paths: reportedPaths(paths) };
}

// ---------------------------------------------------------------------------------------------
// Remote

async function networkOptions(session) {
  if (session.network !== undefined) return session.network;
  const config = async (key) =>
    outputOf(
      await git(session, session.root, ['config', '--get', key], { allowed: [0, 1] }),
    ).trim() || null;
  const { env } = session.deps;
  session.network = {
    env: {
      ...session.context.env,
      ...nonInteractiveFetchEnv({
        environment: env,
        inheritedEnvironment: process.env,
        configuredSshCommand: await config('core.sshCommand'),
        configuredSshVariant: await config('ssh.variant'),
      }),
      LC_ALL: 'C',
    },
    timeoutMs: NETWORK_TIMEOUT_MS,
    processGroup: true,
  };
  return session.network;
}

const unreachable = (result, step) =>
  fail('REMOTE_UNREACHABLE', `the remote cannot be read (${step})`, { detail: detailOf(result) });

// The commit a branch has on the remote now, or null without that branch.
async function listRemote(session, branch) {
  const ref = `refs/heads/${branch}`;
  const network = await networkOptions(session);
  const result = await raw(session, session.root, ['ls-remote', '--refs', 'origin', ref], network);
  if (!succeeded(result)) unreachable(result, 'ls-remote');
  const line = outputOf(result)
    .split('\n')
    .find((entry) => entry.endsWith(`\t${ref}`));
  const found = line?.split('\t')[0];
  if (line !== undefined && !oid(found)) unreachable(result, 'ls-remote');
  return found ?? null;
}

// Fetches one branch into a ref of its own and returns its commit, so that the tracking ref changes only
// after the caller accepted it.
async function fetchHead(session, branch) {
  const ref = `${PRIVATE_REFS}/${session.record.conceptRunId}`;
  const network = await networkOptions(session);
  const result = await raw(
    session,
    session.root,
    ['fetch', ...FETCH_FLAGS, 'origin', `+refs/heads/${branch}:${ref}`],
    network,
  );
  if (!succeeded(result)) unreachable(result, 'fetch');
  const head = await commitOf(session, ref);
  await git(session, session.root, ['update-ref', '-d', ref]);
  if (head === null) unreachable(result, 'fetch');
  return head;
}

const track = (session, ref, head) => git(session, session.root, ['update-ref', ref, head]);

// The finished packages whose head `head` does not contain; all of them without a head.
async function lostPackages(session, head) {
  const lost = [];
  for (const { number, state, implementation } of session.record.packages) {
    if (state !== 'done' || implementation === undefined) continue;
    const known = head !== null && (await commitOf(session, implementation.headOid)) !== null;
    if (!known || !(await contains(session, head, implementation.headOid))) lost.push(number);
  }
  return lost;
}

// Reads the remote integration branch into the tracking ref and returns its head, or null while it was
// never pushed. A branch that was deleted, or that lost the last pushed head, stops the run's work; the
// tracking ref then keeps the last accepted head.
async function readRemote(session) {
  const { pushedHead } = session.record;
  if ((await listRemote(session, session.branch)) === null) {
    if (pushedHead === undefined) return null;
    fail('REMOTE_BRANCH_DELETED', 'the remote integration branch was deleted', {
      pushedHead,
      lostPackages: await lostPackages(session, null),
    });
  }
  const head = await fetchHead(session, session.branch);
  if (
    pushedHead !== undefined &&
    ((await commitOf(session, pushedHead)) === null || !(await contains(session, head, pushedHead)))
  ) {
    fail('REMOTE_REWRITTEN', 'the remote integration branch lost the last pushed head', {
      pushedHead,
      remoteOid: head,
      lostPackages: await lostPackages(session, head),
    });
  }
  await track(session, session.remoteRef, head);
  return head;
}

async function readBase(session) {
  const { deliveryBase } = session.record;
  if (deliveryBase === undefined) {
    fail('DELIVERY_BASE_MISSING', 'the run records no delivery base');
  }
  const branch = deliveryBase.slice('origin/'.length);
  if ((await listRemote(session, branch)) === null) {
    fail('DELIVERY_BASE_MISSING', 'the delivery base does not exist on the remote', {
      deliveryBase,
    });
  }
  const head = await fetchHead(session, branch);
  await track(session, `refs/remotes/${deliveryBase}`, head);
  return head;
}

// Records a remote head that was read and accepted, and ends the intent of a push.
async function recordRemote(session, head) {
  const { pushedHead, pushing } = session.record;
  if (pushedHead === head && pushing === undefined) return;
  await change(session, (run) => {
    recordPushedHead(run, head);
    delete run.record.pushing;
  });
}

// ---------------------------------------------------------------------------------------------
// Worktree

async function worktrees(session) {
  const { stdout } = await git(session, session.root, ['worktree', 'list', '--porcelain', '-z']);
  const listed = parseWorktreeList(stdout);
  const real = async (target) => {
    try {
      return await session.deps.fsPromises.realpath(target);
    } catch {
      return target;
    }
  };
  // `git worktree add` holds this lock until the checkout is complete, so it marks one that broke off.
  const blocks = asBuffer(stdout).toString('utf8').split('\0\0');
  for (const [index, entry] of listed.entries()) {
    entry.path = await real(entry.path);
    entry.unfinished = blocks[index].split('\0').includes('locked initializing');
  }
  return listed;
}

const stateDeps = ({ deps }) => ({ runner: deps.runner, env: deps.env, now: deps.now });
const lifecycleId = (conceptRunId) => `${conceptRunId}-integration`;

// The value of a lifecycle operation, whose expected refusals are returned instead of thrown.
function lifecycleValue(value, step) {
  if (value instanceof StateOutcome) {
    fail('WORKTREE_STATE', `the worktree cannot be ${step}`, {
      reason: value.code,
      ...value.details,
    });
  }
  return value;
}

const worktreePathOf = async (session, conceptRunId) =>
  (
    await pathResolve(
      { cwd: session.root, purpose: PURPOSE, sessionId: conceptRunId },
      stateDeps(session),
    )
  ).worktreePath;

// The checkout of the run on its branch and without changes. What a broken-off step of this helper left
// is undone: the detached state of `commit-plan`, and an unfinished merge of `merging`. `except` names
// the one file that may have changed.
async function checkout(session, { merging = null, except = null } = {}) {
  const { integration } = session.record;
  const missing = () =>
    fail('WORKTREE_MISSING', 'the run has no integration worktree; call open first');
  if (integration === undefined) missing();
  const { checkout: directory } = integration;
  const entry = (await worktrees(session)).find((item) => item.path === directory);
  if (entry === undefined || entry.prunable) missing();
  if (entry.detached) await leaveDetached(session, directory);
  else if (entry.branch !== session.localRef) {
    fail('WORKTREE_MOVED', 'the integration worktree is on another branch', {
      branch: entry.branch,
    });
  }
  const open = await gitText(session, directory, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], {
    allowed: [0, 1, 128],
  });
  if (open !== '') {
    if (open !== merging) {
      fail('MERGE_IN_PROGRESS', 'the integration worktree holds an unfinished merge', {
        mergeHead: open,
      });
    }
    await git(session, directory, ['merge', '--abort']);
  }
  const changed = await changedPaths(session, directory);
  const dirty = changed.filter((file) => file !== except);
  if (dirty.length > 0) {
    fail('WORKTREE_DIRTY', 'the integration worktree has changes; rollback discards them', {
      paths: reportedPaths(dirty),
    });
  }
  return directory;
}

// `--no-renames` keeps one path per entry, after its two-letter state and a space. `ignored` adds the
// ignored entries, a directory as one.
const statusOf = (session, directory, { ignored = false } = {}) =>
  gitPaths(session, directory, [
    'status',
    '--porcelain=v1',
    '-z',
    '--no-renames',
    '--untracked-files=all',
    ...(ignored ? ['--ignored=matching'] : []),
  ]);
const changedPaths = async (session, directory) =>
  (await statusOf(session, directory)).map((entry) => entry.slice(3));

const discardChanges = async (session, directory, target = 'HEAD') => {
  await git(session, directory, ['reset', '-q', '--hard', target]);
  await git(session, directory, ['clean', '-fdq']);
};

async function leaveDetached(session, directory) {
  await discardChanges(session, directory);
  await git(session, directory, ['switch', '-q', session.branch], { timeoutMs: HOOK_TIMEOUT_MS });
}

// Whose lifecycle record the integration worktree of a run has.
const integrationOwner = ({ branch }, conceptRunId) => ({
  recordId: lifecycleId(conceptRunId),
  sessionId: conceptRunId,
  branch,
});

async function initRecord(session, directory, { recordId, sessionId, branch }) {
  const { root, deps } = session;
  const head = await commitOf(session, `refs/heads/${branch}`);
  const time = `${new Date(deps.now()).toISOString().slice(0, 19)}Z`;
  const identity = {
    repositoryIdentity: await commonDir(session.context, root),
    runtimeStateRoot: root,
    workflow: WORKFLOW,
    purpose: PURPOSE,
  };
  const written = await recordInit(
    {
      cwd: root,
      executionRoot: root,
      record: {
        schemaVersion: 1,
        recordId,
        sessionId,
        componentId: null,
        ...identity,
        worktreePath: directory,
        branch,
        creationOid: head,
        ownership: 'effective-flow-created',
        receipt: {
          ...identity,
          executionRoot: directory,
          checkout: { kind: 'branch', branch },
          origin: 'effective-flow-created',
          setupOwner: SETUP_OWNER,
          setupStatus: 'pending',
        },
        branchPolicy: 'retain',
        createdAt: time,
        updatedAt: time,
        status: 'active',
        reason: null,
      },
    },
    stateDeps(session),
  );
  if (written instanceof StateOutcome && written.code === 'RECORD_EXISTS') return;
  lifecycleValue(written, 'recorded');
}

// The lifecycle's removal of one worktree with its record, as its result item. It refuses a worktree with
// changes, and removes without `--force`.
async function removeOwned(session, { recordId, sessionId }) {
  const { root } = session;
  const { items } = lifecycleValue(
    await removeRecords(
      { cwd: root, executionRoot: root, sessionId, recordIds: [recordId] },
      stateDeps(session),
    ),
    'removed',
  );
  return items[0];
}

// Removes the worktree of one run and its lifecycle record; the branch stays. Returns
// `{ result: 'absent' | 'released' }`, or `kept` with checkout and reason when the lifecycle refuses, for
// example after a crash inside an earlier removal, whose claim nobody may take over. The kept worktree
// is detached then, so that the branch is free all the same. `discard` first drops what is not
// committed, which only a run that ended may lose.
async function removeWorktree(session, conceptRunId, { discard = false } = {}) {
  const directory = await worktreePathOf(session, conceptRunId);
  const entries = await worktrees(session);
  const entry = entries.find((item) => item.path === directory);
  if (entry === undefined || entry.prunable) return { result: 'absent' };
  const kept = (reason) => ({ result: 'kept', checkout: directory, reason });
  if (discard) {
    if (!entry.detached) await discardChanges(session, directory);
    // Kept by an earlier call, and the branch is at work elsewhere by now.
    else if (entries.some(({ branch }) => branch === session.localRef)) return kept('DETACHED');
    else await leaveDetached(session, directory);
  }
  // A crash between `worktree add` and its record leaves a worktree that nothing could remove.
  const owner = integrationOwner(session, conceptRunId);
  await initRecord(session, directory, owner);
  const item = await removeOwned(session, owner);
  if (item?.ok !== true) {
    // Keeps the commit and every change the worktree holds.
    await git(session, directory, ['switch', '-q', '--detach'], { timeoutMs: HOOK_TIMEOUT_MS });
    return kept(item?.code ?? null);
  }
  return { result: 'released' };
}

// ---------------------------------------------------------------------------------------------
// `branch-check` and `open`

async function branchCheckOperation(input, deps) {
  const { runtimeRoot, cwd, concept } = input;
  const branch = `${input.branchPrefix}/concept/${concept}`;
  if (!isSafeBaseRef(branch) || branch.split('/').includes('HEAD')) {
    fail('INVALID_INPUT', 'branchPrefix gives no valid branch name', { field: 'branchPrefix' });
  }
  const records = await conceptRunRecords({ runtimeRoot, cwd, concept }, deps);
  const session = gitSession(runtimeRoot, deps);
  const remoteOid = await listRemote(session, branch);
  const localOid = await commitOf(session, `refs/heads/${branch}`);
  const integrationBranch = `origin/${branch}`;
  const own = records.some((record) => record.integrationBranch === integrationBranch);
  return {
    branch,
    integrationBranch,
    state: remoteOid === null && localOid === null ? 'free' : own ? 'own' : 'foreign',
    localOid,
    remoteOid,
  };
}

// The head the branch starts from or returns to, and the local commits that go with it. A branch counts
// as the run's only through its own record, which includes a push that landed before its record and has
// commits of a person on top by now, or through that of another run of the concept.
async function openingHead(session, others) {
  const { record, branch } = session;
  const { pushedHead, pushing, integration } = record;
  const ours = others.some((other) => other.integrationBranch === record.integrationBranch);
  const localOid = await commitOf(session, session.localRef);
  if (pushedHead === undefined && !ours) {
    const remoteOid = await listRemote(session, branch);
    const pushed =
      pushing !== undefined &&
      remoteOid !== null &&
      (await holds(session, await fetchHead(session, branch), pushing));
    const foreign =
      (remoteOid !== null && !pushed) ||
      (localOid !== null && integration === undefined && pushing === undefined);
    if (foreign) {
      fail('BRANCH_FOREIGN', 'a branch of this name belongs to no run of this concept', {
        branch,
        localOid,
        remoteOid,
      });
    }
  }
  const remoteOid = await readRemote(session);
  const baseOid =
    remoteOid === null || record.deliveryBase !== undefined ? await readBase(session) : null;
  return { localOid, remoteOid, baseOid, target: remoteOid ?? baseOid };
}

async function openOperation(input, deps) {
  const session = await openSession('open', input, deps);
  const { root, record, branch, localRef } = session;
  const { conceptRunId } = record;
  const others = (
    await conceptRunRecords(
      { runtimeRoot: root, cwd: root, concept: record.concept.artifactId },
      deps,
    )
  ).filter((other) => other.conceptRunId !== conceptRunId);
  const { localOid, remoteOid, baseOid, target } = await openingHead(session, others);
  const released = [];
  for (const other of others.filter(({ status }) => status === 'closed')) {
    const { conceptRunId: otherId } = other;
    const removal = await removeWorktree(session, otherId, { discard: true });
    if (removal.result !== 'absent') released.push({ conceptRunId: otherId, ...removal });
  }
  const directory = await worktreePathOf(session, conceptRunId);
  const entries = await worktrees(session);
  const elsewhere = entries.find(
    (item) => item.branch === localRef && item.path !== directory && !item.prunable,
  );
  if (elsewhere !== undefined) {
    fail('BRANCH_IN_USE', 'the integration branch is checked out in another worktree', {
      checkout: elsewhere.path,
    });
  }
  const dropped = localOid === null ? 0 : await countBetween(session, target, localOid);
  const entry = entries.find((item) => item.path === directory && !item.prunable);
  const created = entry === undefined;
  if (session.record.integration?.checkout !== directory || created) {
    await change(session, (run) => {
      run.record.integration = { checkout: directory, setup: 'pending' };
    });
  }
  if (created) {
    // A registration whose directory is gone is taken over by `--force`; any other directory at this
    // path refuses.
    await pathPrepare({ cwd: root, purpose: PURPOSE, sessionId: conceptRunId }, stateDeps(session));
    await git(session, root, ['update-ref', localRef, target, localOid ?? '']);
    await git(session, root, ['worktree', 'add', '-q', '--force', directory, branch], {
      timeoutMs: HOOK_TIMEOUT_MS,
    });
  } else if (entry.detached || entry.branch === localRef) {
    if (entry.detached) await leaveDetached(session, directory);
    await discardChanges(session, directory, target);
  } else {
    fail('WORKTREE_MOVED', 'the integration worktree is on another branch', {
      branch: entry.branch,
    });
  }
  await initRecord(session, directory, integrationOwner(session, conceptRunId));
  if (remoteOid !== null) await recordRemote(session, remoteOid);
  const startBranches = await dropStartBranches(session);
  return {
    conceptRunId,
    checkout: directory,
    branch,
    headOid: target,
    pushedHead: remoteOid,
    baseOid,
    created,
    dropped,
    setup: session.record.integration.setup,
    released,
    startBranches,
    publishedPlans: await publishedPlansAt(session, target),
  };
}

async function setupRecordOperation(input, deps) {
  const session = await openSession('setup-record', input, deps);
  await checkout(session);
  await change(session, (run) => {
    run.record.integration.setup = input.result;
  });
  return { conceptRunId: input.conceptRunId, setup: input.result };
}

async function validationRecordOperation(input, deps) {
  const session = await openSession('validation-record', input, deps);
  await checkout(session);
  const headOid = await commitOf(session, session.localRef);
  if (headOid !== input.headOid) {
    fail('HEAD_MISMATCH', 'the validated head is not the head of the integration branch', {
      headOid,
    });
  }
  if (session.record.integration.setup === 'pending') {
    fail('SETUP_PENDING', 'worktree.setup has not run in the integration worktree');
  }
  await change(session, (run) => recordValidatedHead(run, headOid));
  return { conceptRunId: input.conceptRunId, validatedHead: headOid };
}

// ---------------------------------------------------------------------------------------------
// Commits

const commitOptions = ({ deps }) => ({
  env: { ...gitCommitEnv(deps.env), LC_ALL: 'C' },
  timeoutMs: HOOK_TIMEOUT_MS,
  processGroup: true,
});

async function writeCheckoutFile(session, directory, file, content) {
  const target = path.join(directory, ...file.split('/'));
  const parent = path.dirname(target);
  const { fsPromises: fs } = session.deps;
  await assertDirectoryChain(directory, parent, { allowMissing: true });
  await fs.mkdir(parent, { recursive: true });
  await assertDirectoryChain(directory, parent);
  const temporary = path.join(parent, `.${path.basename(target)}.${session.deps.randomHex(8)}.tmp`);
  try {
    await fs.writeFile(temporary, content, { flag: 'wx', mode: 0o644 });
    // Replaces a symlink itself and never what it points to.
    await fs.rename(temporary, target);
  } catch (error) {
    await fs.rm(temporary, { force: true });
    fail('WRITE_FAILED', `the file cannot be written: ${error?.code ?? 'unknown'}`, { path: file });
  }
}

// Commits exactly `files` (path to bytes, null to remove) and returns the new commit, or the current one
// when nothing differs. A commit that was refused or holds anything else is undone.
async function commitFiles(session, directory, files, message) {
  const before = await gitText(session, directory, ['rev-parse', 'HEAD']);
  for (const [file, content] of files) {
    if (content !== null) await writeCheckoutFile(session, directory, file, content);
    else {
      const target = path.join(directory, ...file.split('/'));
      await assertDirectoryChain(directory, path.dirname(target));
      await session.deps.fsPromises.rm(target, { force: true });
    }
  }
  const undo = async (code, reason, details) => {
    await discardChanges(session, directory, before);
    fail(code, reason, details);
  };
  const added = await raw(session, directory, [
    '--literal-pathspecs',
    'add',
    '--all',
    '--',
    ...files.keys(),
  ]);
  if (!succeeded(added)) {
    await undo('COMMIT_REFUSED', 'the files cannot be added', { detail: detailOf(added) });
  }
  const staged = await raw(session, directory, ['diff', '--cached', '--quiet']);
  if (staged?.status === 0) return before;
  const result = await raw(
    session,
    directory,
    ['commit', '-q', '-m', message],
    commitOptions(session),
  );
  if (!succeeded(result)) {
    await undo('COMMIT_REFUSED', 'the commit was refused', { detail: detailOf(result) });
  }
  const commit = await gitText(session, directory, ['rev-parse', 'HEAD']);
  const changes = await changesBetween(session, before, commit);
  let exact =
    (await parentsOf(session, commit)).join(' ') === before &&
    changes.every(({ path: file }) => files.has(file)) &&
    (await changedPaths(session, directory)).length === 0;
  for (const [file, content] of exact ? files : []) {
    const stored = await fileAt(session, commit, file);
    exact &&= content === null ? stored === null : (stored?.equals(asBuffer(content)) ?? false);
  }
  if (!exact) {
    await undo('COMMIT_CHANGED', 'a hook or filter changed what was committed', {
      paths: reportedPaths(files.keys()),
    });
  }
  return commit;
}

// Merges `commit` into the checked-out branch: `{ result: 'fast-forward' | 'merged', headOid }` or
// `{ result: 'conflict', paths }` with the checkout as it was.
async function merge(session, directory, commit, message) {
  const before = await gitText(session, directory, ['rev-parse', 'HEAD']);
  const forward = await contains(session, commit, before);
  const result = await raw(
    session,
    directory,
    [
      ...['-c', 'rerere.enabled=false', 'merge', '-q'],
      ...(forward ? ['--ff-only', commit] : ['--no-ff', '--no-edit', '-m', message, commit]),
    ],
    commitOptions(session),
  );
  if (!succeeded(result)) {
    const paths = await gitPaths(session, directory, [
      'diff',
      '--name-only',
      '--diff-filter=U',
      '-z',
    ]);
    await discardChanges(session, directory, before);
    if (paths.length > 0)
      return { result: 'conflict', headOid: before, paths: reportedPaths(paths) };
    fail('MERGE_REFUSED', 'the merge was refused', { detail: detailOf(result) });
  }
  const headOid = await gitText(session, directory, ['rev-parse', 'HEAD']);
  const parents = await parentsOf(session, headOid);
  if (forward ? headOid !== commit : parents.join(' ') !== `${before} ${commit}`) {
    await discardChanges(session, directory, before);
    fail('MERGE_REFUSED', 'the merge did not produce the expected commit');
  }
  return { result: forward ? 'fast-forward' : 'merged', headOid };
}

// Whether unpushed commits up to `head` contain a merge that the recorded validation does not cover.
// It covers its exact head, and that head plus the one commit of the delivery order file.
async function validationRequired(session, head, remote) {
  const since = remote ?? (await deliveryMergeBase(session, head));
  const merges = await gitText(session, session.root, [
    'rev-list',
    '--count',
    '--merges',
    `${since}..${head}`,
  ]);
  const { validatedHead } = session.record;
  if (merges === '0' || validatedHead === head) return false;
  if (validatedHead === undefined || (await commitOf(session, validatedHead)) === null) return true;
  if ((await parentsOf(session, head)).join(' ') !== validatedHead) return true;
  const changes = await changesBetween(session, validatedHead, head);
  return changes.length !== 1 || !isOrderFile(session, changes[0].path);
}

const isOrderFile = ({ record }, file) =>
  path.posix.basename(file) === `${record.concept.artifactId}${ORDER_FILE_SUFFIX}`;

async function deliveryMergeBase(session, head) {
  const { deliveryBase } = session.record;
  const base =
    deliveryBase === undefined ? null : await commitOf(session, `refs/remotes/${deliveryBase}`);
  if (base === null) fail('DELIVERY_BASE_MISSING', 'the delivery base was never fetched');
  const found = await gitText(session, session.root, ['merge-base', base, head], {
    allowed: [0, 1],
  });
  if (!oid(found)) fail('GIT_FAILED', 'the branch shares no history with the delivery base');
  return found;
}

// ---------------------------------------------------------------------------------------------
// `sync` and the commits on the integration branch

async function syncOperation(input, deps) {
  const session = await openSession('sync', input, deps);
  const remoteOid = await readRemote(session);
  const directory = await checkout(session, { merging: remoteOid });
  if (remoteOid !== null) await recordRemote(session, remoteOid);
  const localOid = await commitOf(session, session.localRef);
  const answer = async ({ result, headOid = localOid, paths }) => ({
    conceptRunId: input.conceptRunId,
    result,
    headOid,
    remoteOid,
    ...(paths === undefined ? {} : { paths }),
    validationRequired: await validationRequired(session, headOid, remoteOid),
  });
  if (remoteOid === null) return answer({ result: 'unpublished' });
  if (localOid === remoteOid) return answer({ result: 'current' });
  if (await contains(session, localOid, remoteOid)) return answer({ result: 'ahead' });
  return answer(await merge(session, directory, remoteOid, session.message.remote));
}

async function commitConceptOperation(input, deps) {
  const session = await openSession('commit-concept', input, deps);
  const { artifactId, contentSha256 } = session.record.concept;
  if (path.posix.basename(input.file) !== `${artifactId}.md`) {
    fail('INVALID_INPUT', 'file is not the concept of this run', { field: 'file' });
  }
  const { runtimeRoot, cwd, conceptRunId } = input;
  const copy = await approvalOperation('concept-read', { runtimeRoot, cwd, conceptRunId }, deps);
  if (!copy.ok) fail(copy.error.code, copy.error.message, copy.error.details);
  const read = await readBoundedFile(deps.fsPromises, copy.data.path, MAX_CONCEPT_BYTES);
  if (read.state !== 'ok' || read.sha256 !== contentSha256) {
    fail('CONCEPT_COPY_INVALID', 'the fixed concept copy of the run is missing or changed');
  }
  const directory = await checkout(session, { except: input.file });
  const before = await commitOf(session, session.localRef);
  const stored = await fileAt(session, before, input.file);
  const { conceptAdd, conceptUpdate } = session.message;
  const headOid = await commitFiles(
    session,
    directory,
    new Map([[input.file, read.content]]),
    stored === null ? conceptAdd : conceptUpdate,
  );
  return {
    conceptRunId,
    result: headOid === before ? 'unchanged' : 'committed',
    headOid,
    file: input.file,
  };
}

const packageOf = ({ record }, number) => {
  const entry = record.packages.find((candidate) => candidate.number === number);
  if (entry === undefined) {
    fail('INVALID_INPUT', 'package is not a work package of this concept', { field: 'package' });
  }
  return entry;
};

const PLAN_CHANGED = Object.freeze({
  kind: 'plan-changed',
  summary: 'The plan changed after it was recorded.',
});

// The approval once more, against the current integration branch. Returns the refusal's code, or null.
// A target that could not be read is no refusal of the plan.
async function approveAgain(session, entry) {
  const { input, run, deps } = session;
  const { number, plan } = entry;
  const { verdict, reason } = await readApproval(run, number, deps);
  const reply = await approvalOperation(
    'approve',
    {
      role: 'observer',
      runtimeRoot: input.runtimeRoot,
      cwd: plan.checkout,
      conceptRunId: input.conceptRunId,
      threadId: input.threadId,
      package: number,
      artifactDir: path.posix.dirname(plan.path),
      file: plan.path,
      verdict,
      reason,
    },
    deps,
  );
  if (reply.ok) return null;
  const { code, message, details = {} } = reply.error;
  if (code !== 'APPROVAL_REFUSED' || details.blocker === 'delta-target-unreadable') {
    fail(details.blocker === 'delta-target-unreadable' ? 'TARGET_UNREADABLE' : code, message, {
      ...(details.blocker === undefined ? {} : { blocker: details.blocker }),
    });
  }
  return details.blocker ?? 'approval-refused';
}

// The local branches whose name is `prefix` and a rest of this form, as `[commit, name]`.
const localBranches = async (session, prefix, rest) =>
  (
    await gitText(session, session.root, [
      'for-each-ref',
      '--format=%(objectname) %(refname:lstrip=2)',
      'refs/heads/',
    ])
  )
    .split('\n')
    .map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)])
    .filter(([, name]) => name.startsWith(prefix) && rest.test(name.slice(prefix.length)));

const START_COMMIT_LENGTH = 12;
const startBranchPrefix = ({ branch }) => `${branch}-plan-`;
// Never the form of a package branch, which `commit-plan` finds by its package number.
const startBranchOf = (session, number, commit) =>
  `${startBranchPrefix(session)}${number}-${commit.slice(0, START_COMMIT_LENGTH)}`;

// Deletes the start branches no open plan dispatch needs, except `keep`, and returns the names as
// `{ deleted, kept }`. One that is checked out or holds another commit than its name says is somebody's
// work: it stays, and the next call tries again. No failed deletion stops the caller.
async function dropStartBranches(session, keep = null) {
  const needed = new Set([keep]);
  for (const { number, dispatches } of session.record.packages) {
    for (const { stage, result, baseCommit } of dispatches) {
      if (stage === 'plan' && result === null) {
        needed.add(startBranchOf(session, number, baseCommit));
      }
    }
  }
  const answer = { deleted: [], kept: [] };
  const unneeded = (
    await localBranches(session, startBranchPrefix(session), /^\d+-[0-9a-f]{12}$/)
  ).filter(([, name]) => !needed.has(name));
  if (unneeded.length === 0) return answer;
  const inUse = (await worktrees(session)).filter(({ prunable }) => !prunable);
  for (const [commit, name] of unneeded) {
    const ref = `refs/heads/${name}`;
    const free =
      name.endsWith(`-${commit.slice(0, START_COMMIT_LENGTH)}`) &&
      !inUse.some(({ branch }) => branch === ref);
    const deleted =
      free && succeeded(await raw(session, session.root, ['update-ref', '-d', ref, commit]));
    answer[deleted ? 'deleted' : 'kept'].push(name);
  }
  return answer;
}

// Works without the remote and answers the same for the same package and commit, so that a launch whose
// answer was lost starts from the commit its dispatch records, wherever the remote branch is by now.
async function planStartBranchOperation(input, deps) {
  const session = await openSession('plan-start-branch', input, deps);
  const { conceptRunId, package: number, baseCommit } = input;
  const { state, dispatches } = packageOf(session, number);
  const open = dispatches.find(({ result }) => result === null);
  if (open === undefined ? state !== 'open' : open.stage !== 'plan') {
    fail('PACKAGE_NOT_READY', 'the package starts no planning thread now', { state });
  }
  if (open !== undefined && open.baseCommit !== baseCommit) {
    fail('DISPATCH_UNRESOLVED', 'the open dispatch of the package has another base commit', {
      dispatchId: open.dispatchId,
      baseCommit: open.baseCommit,
    });
  }
  const published = await commitOf(session, session.remoteRef);
  if (
    (await commitOf(session, baseCommit)) !== baseCommit ||
    (open === undefined &&
      (published === null || !(await contains(session, published, baseCommit))))
  ) {
    fail('COMMIT_NOT_PUBLISHED', 'baseCommit is no commit of the integration branch');
  }
  const branch = startBranchOf(session, number, baseCommit);
  const ref = `refs/heads/${branch}`;
  const existing = await commitOf(session, ref);
  if (existing !== null && existing !== baseCommit) {
    fail('START_BRANCH_CONFLICT', 'the start branch exists at another commit', {
      branch,
      commit: existing,
    });
  }
  // The empty old value creates only.
  if (existing === null) await git(session, session.root, ['update-ref', ref, baseCommit, '']);
  await dropStartBranches(session, branch);
  return { conceptRunId, package: number, branch, baseCommit, created: existing === null };
}

const packageBranchPrefix = ({ branch }, number) => `${branch}-package-${number}-`;

// The commit of the plan alone on `parent` that an earlier call made and no dispatch used yet, or null.
async function plannedCommit(session, prefix, { dispatches, plan }, parent) {
  const refs = await localBranches(session, prefix, /^\d+$/);
  for (const [commit, branch] of refs) {
    if (dispatches.some(({ baseCommit }) => baseCommit === commit)) continue;
    if ((await parentsOf(session, commit)).join(' ') !== parent) continue;
    const changes = await changesBetween(session, parent, commit);
    if (changes.length !== 1 || changes[0].path !== plan.path) continue;
    const content = await fileAt(session, commit, plan.path);
    if (content !== null && sha256(content) === plan.sha256) return { commit, branch, refs };
  }
  return { commit: null, refs };
}

async function commitPlanOperation(input, deps) {
  const session = await openSession('commit-plan', input, deps);
  const { conceptRunId, package: number } = input;
  const entry = packageOf(session, number);
  if (entry.state !== 'planned' || entry.plan === null) {
    fail('PACKAGE_NOT_READY', 'the package has no collected plan', { state: entry.state });
  }
  const { plan } = entry;
  const answer = (data) => ({ conceptRunId, package: number, ...data });
  const planChanged = async () => {
    await change(session, (run) => {
      // The recorded text no longer exists, so nothing may go on with it.
      blockPackage(run, number, PLAN_CHANGED).plan = null;
    });
    return answer({ result: 'blocked', blocker: { ...PLAN_CHANGED } });
  };
  const content = await readCollectedPlan(plan, deps);
  if (content === null) return planChanged();
  const approval = await collectedPlanApproval(session.run, number, plan, deps);
  if (approval.state !== 'approved') {
    fail('APPROVAL_REQUIRED', 'the observer has not approved this plan', { state: approval.state });
  }
  await dropStartBranches(session);
  const parent = await readRemote(session);
  if (parent === null) fail('NOT_PUBLISHED', 'the integration branch was never pushed');
  const directory = await checkout(session);
  const prefix = packageBranchPrefix(session, number);
  const earlier = await plannedCommit(session, prefix, entry, parent);
  if (earlier.commit !== null) {
    const { commit, branch } = earlier;
    return answer({ result: 'existing', commit, branch, baseCommit: parent });
  }
  const refusal = await approveAgain(session, entry);
  if (refusal !== null) {
    const reason = `The plan no longer passes the approval on the integration branch: ${refusal}`;
    // A requirement change that a package delivered meanwhile outdated uses up no repetition.
    const { state, blocker } = await change(session, async (run) => ({
      data: { ...(await returnRefusedPlan(run, number, { code: refusal, reason })) },
    }));
    return state === 'blocked'
      ? answer({ result: 'blocked', blocker, refusal })
      : answer({ result: 'rework', refusal });
  }
  // The approval read the file once more, so only the same bytes are committed under it.
  const fresh = await collectedPlanApproval(session.run, number, plan, deps);
  if (fresh.state !== 'approved') return planChanged();
  const used = earlier.refs.map(([, name]) => Number(name.slice(prefix.length)));
  const branch = `${prefix}${Math.max(0, ...used) + 1}`;
  let commit;
  await git(session, directory, ['switch', '-q', '--detach', parent], {
    timeoutMs: HOOK_TIMEOUT_MS,
  });
  try {
    commit = await commitFiles(
      session,
      directory,
      new Map([[plan.path, content]]),
      session.message.plan(number),
    );
    if (commit === parent) {
      fail('PLAN_ALREADY_PRESENT', 'the integration branch already holds this open plan', {
        path: plan.path,
      });
    }
    await git(session, session.root, ['update-ref', `refs/heads/${branch}`, commit, '']);
  } finally {
    await leaveDetached(session, directory);
  }
  return answer({ result: 'committed', commit, branch, baseCommit: parent });
}

// The entries of a delivery order file, none for an absent one and null for a malformed one.
const orderEntries = (content, file) =>
  content === null ? [] : parseOrder(asBuffer(content).toString('utf8'), file);

async function commitOrderOperation(input, deps) {
  const session = await openSession('commit-order', input, deps);
  const file = orderFilePath(input.artifactDir, session.record.concept.artifactId);
  const directory = await checkout(session, { except: file });
  const before = await commitOf(session, session.localRef);
  const { conceptRunId } = input;
  if (!(await changedPaths(session, directory)).includes(file)) {
    return { conceptRunId, result: 'unchanged', headOid: before, file };
  }
  const target = path.join(directory, ...file.split('/'));
  await assertDirectoryChain(directory, path.dirname(target));
  const read = await readBoundedFile(deps.fsPromises, target, MAX_CONCEPT_BYTES);
  const previous = orderEntries(await fileAt(session, before, file), file);
  const next = read.state === 'ok' ? orderEntries(read.content, file) : null;
  const added = next?.at(-1);
  if (
    previous === null ||
    next?.length !== previous.length + 1 ||
    !previous.every((entry, index) => sameEntry(entry, next[index])) ||
    added.conceptRunId !== conceptRunId ||
    // Only `order-append-follow-up` adds the plan of a changed decision, never the observer.
    added.revises !== undefined
  ) {
    fail('ORDER_FILE_INVALID', 'the delivery order file does not add exactly one entry', { file });
  }
  const headOid = await commitFiles(
    session,
    directory,
    new Map([[file, read.content]]),
    session.message.order(added.package),
  );
  return { conceptRunId, result: 'committed', headOid, file, package: added.package };
}

// ---------------------------------------------------------------------------------------------
// Integration and push

async function integrateOperation(input, deps) {
  const session = await openSession('integrate', input, deps);
  const { conceptRunId, package: number } = input;
  const { state, implementation } = packageOf(session, number);
  if (state !== 'implemented') {
    fail('PACKAGE_NOT_READY', 'the package has no implementation to integrate', { state });
  }
  const { headOid: packageOid } = implementation;
  if ((await commitOf(session, packageOid)) === null) {
    fail('PACKAGE_HEAD_MISSING', 'the head of the package does not exist', { headOid: packageOid });
  }
  const remoteOid = await readRemote(session);
  if (remoteOid === null) fail('NOT_PUBLISHED', 'the integration branch was never pushed');
  await recordRemote(session, remoteOid);
  const localOid = await commitOf(session, session.localRef);
  const answer = async ({ result, headOid = localOid, paths }) => ({
    conceptRunId,
    package: number,
    result,
    headOid,
    packageOid,
    ...(paths === undefined ? {} : { paths }),
    validationRequired: await validationRequired(session, headOid, remoteOid),
  });
  // A push that landed before its record: `mark-done` follows, without a check or a push.
  if (await contains(session, remoteOid, packageOid)) return answer({ result: 'delivered' });
  const directory = await checkout(session, { merging: packageOid });
  if (!(await contains(session, localOid, remoteOid))) {
    fail('NOT_SYNCED', 'the local branch lacks commits of the remote branch; call sync first', {
      remoteOid,
    });
  }
  await change(session, (run) => {
    recordIntegrationStart(run, number);
  });
  if (await contains(session, localOid, packageOid)) return answer({ result: 'contained' });
  return answer(await merge(session, directory, packageOid, session.message.package(number)));
}

// Whether a push without publication evidence is admitted: no package is finished, and the branch adds
// nothing to the delivery base but the approved concept and approved open plans. Returns the refused
// paths, or null.
async function plansOnlyRefusal(session, head) {
  const { record, run, deps } = session;
  if (record.packages.some(({ state }) => state === 'done')) return [];
  const approved = new Map();
  for (const { number, plan } of record.packages) {
    if (plan === null) continue;
    const { state } = await collectedPlanApproval(run, number, plan, deps);
    if (state === 'approved') approved.set(plan.path, plan.sha256);
  }
  const { artifactId, contentSha256 } = record.concept;
  const refused = [];
  const base = await deliveryMergeBase(session, head);
  for (const { path: file, mode, status } of await changesBetween(session, base, head)) {
    const concept = path.posix.basename(file) === `${artifactId}.md`;
    const expected = approved.get(file) ?? (concept ? contentSha256 : undefined);
    const content =
      mode === '100644' && ['A', 'M'].includes(status) ? await fileAt(session, head, file) : null;
    if (expected === undefined || content === null || sha256(content) !== expected) {
      refused.push(file);
    }
  }
  return refused.length === 0 ? null : refused;
}

// Why the publication check a caller hands over does not permit this push, or null. Its verdict is
// taken over; what it was given for is checked here: the current base commit, and the local head or the
// clean merge of exactly that head into the base.
async function evidenceRefusal(session, evidence, base, head) {
  const { passed, route, failures = [], candidate } = evidence;
  if (passed !== true || route !== 'forge' || !Array.isArray(failures) || failures.length > 0) {
    return 'not-passed';
  }
  if (evidence.base !== base) return 'other-base';
  if (!oid(candidate)) return 'other-head';
  const included = await contains(session, head, base);
  if (candidate !== head) {
    if ((await commitOf(session, candidate)) !== candidate) return 'other-head';
    if ((await parentsOf(session, candidate)).join(' ') !== `${base} ${head}`) return 'other-head';
    const expected = await combination(session, base, head);
    const tree = await gitText(session, session.root, ['rev-parse', `${candidate}^{tree}`]);
    if (expected.conflict || expected.tree !== tree) return 'other-content';
  } else if (!included) return 'base-not-combined';
  const files = (await changesBetween(session, base, candidate))
    .map(({ path: file }) => file)
    .filter((file) => isOrderFile(session, file));
  if (files.length === 0) return null;
  // Approvals permit a push only through the evidence for the run's own pull request.
  if (evidence.authority !== 'publication') return 'no-publication-authority';
  if (files.length > 1) return 'other-order';
  return approvalRefusal(session, evidence.plans, { base, candidate, file: files[0] });
}

// Why the approvals in the evidence do not cover the plans the push adds to the delivery order, or null.
// Each of them has exactly one: the observer's for the plan of a package, the person's for the plan that
// changes the decision its entry names, and all for the run's own pull request.
async function approvalRefusal(session, plans, { base, candidate, file }) {
  const before = orderEntries(await fileAt(session, base, file), file);
  const after = orderEntries(await fileAt(session, candidate, file), file);
  if (
    before === null ||
    after === null ||
    after.length <= before.length ||
    !before.every((entry, index) => sameEntry(entry, after[index]))
  ) {
    return 'other-order';
  }
  const added = after.slice(before.length);
  if (!Array.isArray(plans) || plans.length !== added.length) return 'approval-missing';
  const pullRequest = session.record.pullRequest ?? null;
  for (const { plan, revises } of added) {
    const named = path.posix.join(path.posix.dirname(file), plan);
    const approval = plans.find((entry) => entry?.file === named)?.approval;
    if (
      approval?.approved !== true ||
      approval.approver !== (revises === undefined ? 'observer' : 'person') ||
      approval.revises !== revises
    ) {
      return 'approval-missing';
    }
    // A follow-up plan changes a delivered package, so its pull request exists.
    if (approval.pullRequest !== pullRequest || (revises !== undefined && pullRequest === null)) {
      return 'other-pull-request';
    }
  }
  return null;
}

async function requirePushUrl(session) {
  const read = async (args) =>
    (await gitText(session, session.root, ['remote', 'get-url', ...args]))
      .split('\n')
      .filter((line) => line !== '');
  const [url] = await read(['origin']);
  const pushed = await read(['--push', '--all', 'origin']);
  if (url === undefined || pushed.length !== 1 || pushed[0] !== url) {
    fail('REMOTE_URL_MISMATCH', 'origin pushes somewhere other than it fetches from');
  }
}

async function pushOperation(input, deps) {
  const session = await openSession('push', input, deps);
  const { conceptRunId } = input;
  const remoteOid = await readRemote(session);
  await checkout(session);
  const head = await commitOf(session, session.localRef);
  const requireForward = async () => {
    if (remoteOid !== null && !(await contains(session, head, remoteOid))) {
      fail('REMOTE_MOVED', 'the remote branch has commits the local one lacks; call sync first', {
        remoteOid,
      });
    }
  };
  await requireForward();
  // This only records a push that already landed, so a finding nobody collected does not refuse it.
  if (head === remoteOid) {
    await recordRemote(session, head);
    return { conceptRunId, result: 'current', pushedHead: head };
  }
  const base = await readBase(session);
  if (input.evidence === undefined) {
    const refused = await plansOnlyRefusal(session, head);
    if (refused !== null) {
      fail('EVIDENCE_MISSING', 'this push needs the passed publication check', {
        paths: reportedPaths(refused),
      });
    }
  } else {
    const reason = await evidenceRefusal(session, input.evidence, base, head);
    if (reason !== null) {
      fail('EVIDENCE_STALE', 'the publication check does not permit this push', {
        reason,
        baseOid: base,
        headOid: head,
      });
    }
  }
  if (await validationRequired(session, head, remoteOid)) {
    fail('UNVALIDATED_MERGE', 'the unpushed commits contain a merge without a passed validation', {
      headOid: head,
      validatedHead: session.record.validatedHead ?? null,
    });
  }
  await requirePushUrl(session);
  // The last read of the stop, of the observer, of every open thread's ledger and of the run's state; the
  // intent is written with it.
  await change(session, async (run) => {
    await refuseUncollectedFinding(run, deps);
    if (run.record.integration === undefined) {
      fail('WORKTREE_MISSING', 'the run has no integration worktree; call open first');
    }
    run.record.pushing = head;
  });
  const network = await networkOptions(session);
  // The lease is a comparison, never a forced update: the remote takes the push only while its branch is
  // still at `remoteOid`, or still absent, and `head` is proven to go on from there. Without it a push
  // would bring back what a person deleted or rewound since the read above.
  await requireForward();
  const result = await raw(
    session,
    session.record.integration.checkout,
    [
      ...['push', '--porcelain', '--no-follow-tags', '--recurse-submodules=no'],
      `--force-with-lease=${session.localRef}:${remoteOid ?? ''}`,
      ...['origin', `${head}:${session.localRef}`],
    ],
    { ...network, timeoutMs: HOOK_TIMEOUT_MS },
  );
  await confirmPush(session, result, head, remoteOid);
  return { conceptRunId, result: 'pushed', pushedHead: head, previousHead: remoteOid };
}

// The remote decides whether a push landed, whatever its own answer was.
async function confirmPush(session, result, head, before) {
  let current;
  try {
    current = await listRemote(session, session.branch);
  } catch (error) {
    if (!(error instanceof ConceptIntegrationError)) throw error;
    fail('PUSH_UNCONFIRMED', 'the remote cannot be read after the push; push again', {
      headOid: head,
      detail: detailOf(result),
    });
  }
  if (current === head) {
    await track(session, session.remoteRef, head);
    // A stop that arrived during the push no longer undoes it, so its head is recorded all the same.
    await recordRemote({ ...session, afterStop: true }, head);
    return;
  }
  if (succeeded(result)) {
    fail('PUSH_UNCONFIRMED', 'the remote branch does not have the pushed head; call sync', {
      headOid: head,
      remoteOid: current,
    });
  }
  if (current !== before) {
    fail('REMOTE_MOVED', 'the remote branch moved during the push; call sync first', {
      remoteOid: current,
    });
  }
  const refused = /^!\t[^\t]*\t(.*)$/m.exec(outputOf(result))?.[1];
  fail('PUSH_REJECTED', 'the push was refused', {
    // Without an answer of the remote a local hook or the connection ended it.
    by: refused === undefined ? 'local' : 'remote',
    detail: diagnosticText(refused ?? detailOf(result)),
  });
}

async function markDoneOperation(input, deps) {
  const session = await openSession('mark-done', input, deps);
  const { conceptRunId, package: number } = input;
  const { implementation } = packageOf(session, number);
  const headOid = implementation?.headOid ?? null;
  const remoteOid = await readRemote(session);
  const delivered =
    headOid !== null &&
    remoteOid !== null &&
    (await commitOf(session, headOid)) !== null &&
    (await contains(session, remoteOid, headOid));
  if (!delivered) {
    fail('NOT_DELIVERED', 'the remote branch does not contain the head of the package', {
      headOid,
      remoteOid,
    });
  }
  const { state } = await change(session, (run) => {
    const entry = markPackageDone(run, number, headOid);
    recordPushedHead(run, remoteOid);
    delete run.record.pushing;
    return { data: { state: entry.state } };
  });
  return { conceptRunId, package: number, state, headOid, pushedHead: remoteOid };
}

// The head the remote has as far as this machine knows: the tracking ref while it goes on from the last
// pushed head, else that head; the delivery base while nothing was pushed.
async function knownRemote(session, head) {
  const { pushedHead, pushing } = session.record;
  const tracked = await commitOf(session, session.remoteRef);
  if (pushedHead === undefined) {
    return tracked !== null && (await holds(session, tracked, pushing))
      ? tracked
      : deliveryMergeBase(session, head);
  }
  return tracked !== null && (await contains(session, tracked, pushedHead)) ? tracked : pushedHead;
}

// Works without the remote, so that a stop and an unreachable forge can still drop what was not pushed.
async function rollbackOperation(input, deps) {
  const session = await openSession('rollback', input, deps);
  const { conceptRunId } = input;
  const localOid = await commitOf(session, session.localRef);
  if (localOid === null) return { conceptRunId, result: 'absent', headOid: null, dropped: 0 };
  const target = await knownRemote(session, localOid);
  const dropped = await countBetween(session, target, localOid);
  const directory = session.record.integration?.checkout;
  const entries = await worktrees(session);
  const entry = entries.find((item) => item.path === directory && !item.prunable);
  const elsewhere = entries.find(
    (item) => item.branch === session.localRef && item.path !== directory && !item.prunable,
  );
  if (elsewhere !== undefined) {
    fail('BRANCH_IN_USE', 'the integration branch is checked out in another worktree', {
      checkout: elsewhere.path,
    });
  }
  if (entry === undefined) {
    await git(session, session.root, ['update-ref', session.localRef, target, localOid]);
  } else {
    if (entry.detached) await leaveDetached(session, directory);
    else if (entry.branch !== session.localRef) {
      fail('WORKTREE_MOVED', 'the integration worktree is on another branch', {
        branch: entry.branch,
      });
    }
    await discardChanges(session, directory, target);
  }
  return {
    conceptRunId,
    result: localOid === target ? 'current' : 'rolled-back',
    headOid: target,
    dropped,
  };
}

// ---------------------------------------------------------------------------------------------
// Open plans on the integration branch

// The published open plans that `commit` still holds, each with whether somebody changed it.
async function publishedPlansAt(session, commit) {
  const found = [];
  for (const plan of session.record.publishedPlans ?? []) {
    const content = await fileAt(session, commit, plan.path);
    if (content !== null) found.push({ path: plan.path, changed: sha256(content) !== plan.sha256 });
  }
  return found;
}

async function commitPlansOperation(input, deps) {
  const session = await openSession('commit-plans', input, deps);
  const { conceptRunId } = input;
  const { packages } = session.record;
  if (packages.some(({ state }) => state === 'done')) {
    fail('PACKAGE_DONE', 'a draft with a finished package publishes no open plans');
  }
  const files = new Map();
  const plans = [];
  const skipped = [];
  for (const { number, plan } of packages) {
    if (plan === null) continue;
    const { state } = await collectedPlanApproval(session.run, number, plan, deps);
    if (state !== 'approved') continue;
    const content = await readCollectedPlan(plan, deps);
    if (content === null) skipped.push({ package: number, reason: 'plan-changed' });
    else {
      files.set(plan.path, content);
      plans.push({ package: number, path: plan.path, sha256: plan.sha256 });
    }
  }
  const before = await commitOf(session, session.localRef);
  if (files.size === 0) return { conceptRunId, result: 'none', headOid: before, plans, skipped };
  const directory = await checkout(session);
  // Before the commit: a later run removes exactly what is recorded here.
  await change(session, (run) => {
    const known = new Map((run.record.publishedPlans ?? []).map((plan) => [plan.path, plan]));
    for (const { path: file, sha256: digest } of plans) {
      known.set(file, { path: file, sha256: digest });
    }
    run.record.publishedPlans = [...known.values()];
  });
  const headOid = await commitFiles(session, directory, files, session.message.plansAdd);
  return {
    conceptRunId,
    result: headOid === before ? 'unchanged' : 'committed',
    headOid,
    plans: plans.map(({ package: number, path: file }) => ({ package: number, path: file })),
    skipped,
  };
}

async function removePlansOperation(input, deps) {
  const session = await openSession('remove-plans', input, deps);
  const directory = await checkout(session);
  const before = await commitOf(session, session.localRef);
  const present = await publishedPlansAt(session, before);
  const removed = present.filter(({ changed }) => !changed).map(({ path: file }) => file);
  // A plan somebody changed on the branch is that person's work and stays.
  const kept = present.filter(({ changed }) => changed).map(({ path: file }) => file);
  const headOid =
    removed.length === 0
      ? before
      : await commitFiles(
          session,
          directory,
          new Map(removed.map((file) => [file, null])),
          session.message.plansRemove,
        );
  return {
    conceptRunId: input.conceptRunId,
    result: headOid === before ? 'none' : 'committed',
    headOid,
    removed,
    kept,
  };
}

// ---------------------------------------------------------------------------------------------
// Delivery base

// Compares the local head with the fresh delivery base and records the result. For a base that moved
// without a conflict, `candidate` is the merge the publication check judges: the base as first parent,
// the head as second, on no branch.
async function baseCheckOperation(input, deps) {
  const session = await openSession('base-check', input, deps);
  const remoteOid = await readRemote(session);
  const baseOid = await readBase(session);
  await checkout(session);
  const headOid = await commitOf(session, session.localRef);
  let result = 'current';
  let candidate = headOid;
  let paths = [];
  let blocksRun = false;
  if (!(await contains(session, headOid, baseOid))) {
    const combined = await combination(session, baseOid, headOid);
    if (combined.conflict) {
      result = 'conflict';
      candidate = null;
      ({ paths } = combined);
      blocksRun =
        remoteOid !== null &&
        (remoteOid === headOid || (await combination(session, baseOid, remoteOid)).conflict);
    } else {
      result = 'clean';
      candidate = await gitText(
        session,
        session.root,
        [
          ...['commit-tree', combined.tree, '-p', baseOid, '-p', headOid],
          ...['-m', session.message.base],
        ],
        commitOptions(session),
      );
    }
  }
  await change(session, (run, time) =>
    recordBaseCheck(run, { baseOid, headOid, result, blocksRun }, time),
  );
  return {
    conceptRunId: input.conceptRunId,
    result,
    baseOid,
    headOid,
    candidate,
    blocksRun,
    ...(paths.length === 0 ? {} : { paths }),
  };
}

async function baseMergeOperation(input, deps) {
  const session = await openSession('base-merge', input, deps);
  const remoteOid = await readRemote(session);
  const baseOid = await readBase(session);
  const directory = await checkout(session, { merging: baseOid });
  const before = await commitOf(session, session.localRef);
  const merged = (await contains(session, before, baseOid))
    ? { result: 'current', headOid: before }
    : await merge(session, directory, baseOid, session.message.base);
  // After the merge: a crash in between repeats this call, which then finds it done.
  if (merged.result !== 'conflict') {
    await change(session, (run) => recordBaseMerge(run, baseOid));
  }
  return {
    conceptRunId: input.conceptRunId,
    ...merged,
    baseOid,
    previousHead: before,
    validationRequired: await validationRequired(session, merged.headOid, remoteOid),
  };
}

// How the one conflict attempt ended. `resolved` needs the clean checkout whose head contains both the
// base commit the attempt is about and the last pushed head, and that commit on the remote branch: before
// the push nothing is resolved yet. A newer base the push already saw is not part of the attempt.
async function baseRecordOperation(input, deps) {
  const session = await openSession('base-record', input, deps);
  const { conceptRunId, result } = input;
  const { base, pushedHead } = session.record;
  if (base?.check === undefined) {
    fail('BASE_NOT_CHECKED', 'the run records no comparison with the delivery base');
  }
  if (result === 'resolved') {
    const remoteOid = await readRemote(session);
    await checkout(session);
    const headOid = await commitOf(session, session.localRef);
    const { baseOid } = base.target ?? base.check;
    const complete =
      remoteOid !== null &&
      (await contains(session, remoteOid, baseOid)) &&
      (await contains(session, headOid, baseOid)) &&
      (pushedHead === undefined || (await contains(session, headOid, pushedHead)));
    if (!complete) {
      fail('BASE_NOT_MERGED', 'the pushed branch does not contain the base commit of the attempt', {
        baseOid,
        headOid,
        remoteOid,
      });
    }
  }
  await change(session, (run, time) => recordBaseAttempt(run, result, time));
  return { conceptRunId, result, base: session.record.base };
}

// ---------------------------------------------------------------------------------------------
// `release`

async function releaseOperation(input, deps) {
  const session = await openSession('release', input, deps);
  const { conceptRunId } = input;
  const localOid = await commitOf(session, session.localRef);
  const directory = await worktreePathOf(session, conceptRunId);
  const present = (await worktrees(session)).some(
    (item) => item.path === directory && !item.prunable,
  );
  if (present && session.record.integration !== undefined) {
    await checkout(session);
    const target = await knownRemote(session, localOid);
    if ((await countBetween(session, target, localOid)) > 0) {
      fail('UNPUSHED_COMMITS', 'the integration branch has unpushed commits; push or roll back', {
        headOid: localOid,
        pushedHead: session.record.pushedHead ?? null,
      });
    }
  }
  const removal = await removeWorktree(session, conceptRunId);
  const startBranches = await dropStartBranches(session);
  // A branch that never left the delivery base holds nothing, and without a push nothing would prove it
  // to be the run's own any more.
  const { pushedHead, pushing, integration } = session.record;
  const unpublished = pushedHead === undefined && pushing === undefined;
  if (localOid !== null && integration !== undefined && unpublished) {
    if ((await deliveryMergeBase(session, localOid)) === localOid) {
      await git(session, session.root, ['update-ref', '-d', session.localRef, localOid]);
    }
  }
  if (integration !== undefined) {
    await change(session, (run) => {
      delete run.record.integration;
    });
  }
  return { conceptRunId, ...removal, branch: session.branch, startBranches };
}

// ---------------------------------------------------------------------------------------------
// Checkouts of a local run
//
// No host gives the stages of a local run a checkout, so `stage-checkout` creates one per dispatch, at a
// path that follows from the dispatch and with a lifecycle record of its own. An implementation works on
// the package branch of `commit-plan`; a plan gets a branch per dispatch, because a repeated stage on the
// same base would meet the one its old worktree still holds. `release-stage-checkouts` removes, at the
// end of the run, only what is proven to be on the pushed branch.

function requireLocalRun({ record }) {
  if (!isLocalRun(record)) {
    fail('NOT_LOCAL_RUN', 'only a run led by a native session has checkouts of its own stages');
  }
}

// Never the form of a start branch, whose deletion rule would then take it.
const planningBranchOf = ({ branch }, { number }, { dispatchId }) =>
  `${branch}-planning-${number}-${dispatchId}`;

function stageOwner({ record }, { dispatchId }, branch) {
  const recordId = `${record.conceptRunId}-${dispatchId}`;
  return { recordId, sessionId: recordId, branch };
}

// The local branch the dispatch works on, at its base commit.
async function stageBranch(session, entry, dispatch) {
  const { stage, baseCommit } = dispatch;
  if (stage === 'implement') {
    const prefix = packageBranchPrefix(session, entry.number);
    // A plan committed again within one second has the same commit; only the newest branch is free.
    const numbers = (await localBranches(session, prefix, /^\d+$/))
      .filter(([commit]) => commit === baseCommit)
      .map(([, name]) => Number(name.slice(prefix.length)));
    if (numbers.length === 0) {
      fail('PACKAGE_BRANCH_MISSING', 'no package branch is at the base commit of the dispatch', {
        baseCommit,
      });
    }
    return `${prefix}${Math.max(...numbers)}`;
  }
  const branch = planningBranchOf(session, entry, dispatch);
  const ref = `refs/heads/${branch}`;
  const existing = await commitOf(session, ref);
  if (existing !== null && existing !== baseCommit) {
    fail('START_BRANCH_CONFLICT', 'the start branch exists at another commit', {
      branch,
      commit: existing,
    });
  }
  // The empty old value creates only.
  if (existing === null) await git(session, session.root, ['update-ref', ref, baseCommit, '']);
  return branch;
}

const exists = async ({ deps }, target) => {
  try {
    await deps.fsPromises.lstat(target);
    return true;
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
    return false;
  }
};

// Finishes a `git worktree add` that broke off, or returns false when it has to run again. Nobody was
// told of this worktree yet, so its files can only come from that command.
async function finishWorktree(session, directory, branch) {
  if (!(await exists(session, directory))) return false;
  // Without its link to the repository Git would answer for the one around the directory.
  const top = await gitText(session, directory, ['rev-parse', '--show-toplevel'], {
    allowed: [0, 128],
  });
  if (top !== directory) {
    try {
      await session.deps.fsPromises.rmdir(directory);
    } catch (error) {
      if (!['ENOTEMPTY', 'EEXIST', 'ENOTDIR'].includes(error?.code)) throw error;
      fail('WORKTREE_PATH_EXISTS', 'the path of the worktree holds files of someone else', {
        checkout: directory,
      });
    }
    return false;
  }
  await git(session, directory, ['symbolic-ref', 'HEAD', `refs/heads/${branch}`]);
  await git(session, directory, ['reset', '-q', '--hard'], { timeoutMs: HOOK_TIMEOUT_MS });
  await git(session, session.root, ['worktree', 'unlock', directory]);
  return true;
}

// The worktree of a stage at `directory`, on `branch` at `commit` and clean. Returns whether this call
// created it.
async function stageWorktree(session, owner, directory, commit) {
  const { root } = session;
  const { branch, sessionId } = owner;
  const ref = `refs/heads/${branch}`;
  const entries = await worktrees(session);
  const elsewhere = entries.find(
    (item) => item.branch === ref && item.path !== directory && !item.prunable,
  );
  if (elsewhere !== undefined) {
    fail('BRANCH_IN_USE', 'the branch of the stage is checked out in another worktree', {
      branch,
      checkout: elsewhere.path,
    });
  }
  const entry = entries.find((item) => item.path === directory && !item.prunable);
  const unfinished = entry?.unfinished === true;
  const present =
    entry !== undefined && (!unfinished || (await finishWorktree(session, directory, branch)));
  if (!present) {
    // Refuses any directory that is no worktree of this repository.
    await pathPrepare({ cwd: root, purpose: PURPOSE, sessionId }, stateDeps(session));
    // The second `--force` takes over the lock of a registration that broke off.
    const force = unfinished ? ['--force', '--force'] : ['--force'];
    await git(session, root, ['worktree', 'add', '-q', ...force, directory, branch], {
      // Keeps the reason of Git's own lock readable for `worktrees`.
      env: { ...session.context.env, LC_ALL: 'C' },
      timeoutMs: HOOK_TIMEOUT_MS,
    });
  } else if (!unfinished && (entry.branch !== ref || entry.head !== commit)) {
    fail('WORKTREE_MOVED', 'the worktree of the stage is on another branch or commit', {
      checkout: directory,
      branch: entry.branch,
    });
  }
  const changed = await changedPaths(session, directory);
  if (changed.length > 0) {
    fail('WORKTREE_DIRTY', 'the worktree of the stage has changes although nobody used it', {
      checkout: directory,
      paths: reportedPaths(changed),
    });
  }
  return entry === undefined;
}

// Creates or finds the checkout of an unused dispatch. Repeated after a crash at any step, or before the
// stage used its dispatch, it returns the same one.
async function stageCheckoutOperation(input, deps) {
  const session = await openSession('stage-checkout', input, deps);
  requireLocalRun(session);
  const { entry, dispatch } = await unusedStage(session.run, input.dispatchId, deps);
  const { dispatchId, stage, baseCommit } = dispatch;
  const branch = await stageBranch(session, entry, dispatch);
  const owner = stageOwner(session, dispatch, branch);
  const directory = await worktreePathOf(session, owner.sessionId);
  const created = await stageWorktree(session, owner, directory, baseCommit);
  await initRecord(session, directory, owner);
  return {
    conceptRunId: input.conceptRunId,
    package: entry.number,
    stage,
    dispatchId,
    baseCommit,
    checkout: directory,
    branch,
    recordId: owner.recordId,
    created,
  };
}

// Whether the pushed branch holds the commit of this exact plan.
async function planPublished(session, { plan, dispatches }, pushed) {
  for (const { stage, baseCommit } of dispatches) {
    if (stage !== 'implement' || !(await holds(session, pushed, baseCommit))) continue;
    const content = await fileAt(session, baseCommit, plan.path);
    if (content !== null && sha256(content) === plan.sha256) return true;
  }
  return false;
}

// The one untracked file a planning worktree may hold: the collected plan, when the pushed branch has it.
// Returns its path, null for a clean worktree, or false when anything else is there. Ignored files count in
// a planning worktree, which needs no installed dependencies; an implementation leaves them regularly.
async function disposablePlan(session, entry, { stage }, directory, pushed) {
  const status = await statusOf(session, directory, { ignored: stage === 'plan' });
  if (status.length === 0) return null;
  const { plan } = entry;
  if (stage !== 'plan' || plan === null || status.join('\0') !== `?? ${plan.path}`) return false;
  const target = path.join(directory, ...plan.path.split('/'));
  await assertDirectoryChain(directory, path.dirname(target));
  const read = await readBoundedFile(session.deps.fsPromises, target, MAX_PLAN_BYTES);
  const same = read.state === 'ok' && sha256(read.content) === plan.sha256;
  return same && (await planPublished(session, entry, pushed)) ? target : false;
}

// Writes the lifecycle record of a worktree that lost it in a crash. False when the lifecycle refuses.
async function recordStage(session, directory, owner) {
  try {
    await initRecord(session, directory, owner);
    return true;
  } catch (error) {
    if (error instanceof ConceptIntegrationError && error.code === 'WORKTREE_STATE') return false;
    throw error;
  }
}

// One status change of a stage's record. A refusal is no error here: the record then keeps what an
// earlier call, or a removal that broke off, wrote.
const moveRecord = (session, { recordId, sessionId }, input) =>
  transition(
    { cwd: session.root, executionRoot: session.root, recordId, sessionId, ...input },
    stateDeps(session),
  );

// Removes a stage's worktree. A record that an earlier `release-stage-checkouts` left `aborted`, because
// the package was not finished then, is taken up again first. Returns the refusal's code, or null.
async function removeStage(session, owner, { baseCommit }) {
  let item = await removeOwned(session, owner);
  if (item.code === 'NOT_ELIGIBLE' && item.status === 'aborted') {
    await moveRecord(session, owner, {
      ...{ from: 'aborted', to: 'active', reason: null, fetchedHeadOid: baseCommit },
      ...{ branch: owner.branch, workflow: WORKFLOW },
    });
    item = await removeOwned(session, owner);
  }
  return item.ok === true ? null : (item.code ?? 'REMOVE_FAILED');
}

// Deletes the branch of a resolved planning dispatch that holds nothing of its own and is free.
async function dropPlanningBranch(session, entry, dispatch, pushed) {
  if (dispatch.stage !== 'plan') return false;
  const ref = `refs/heads/${planningBranchOf(session, entry, dispatch)}`;
  const commit = await commitOf(session, ref);
  if (commit === null || pushed === null || !(await contains(session, pushed, commit)))
    return false;
  const inUse = (await worktrees(session)).some(
    ({ branch, prunable }) => branch === ref && !prunable,
  );
  if (inUse) return false;
  return succeeded(await raw(session, session.root, ['update-ref', '-d', ref, commit]));
}

// Why the worktree `tree` of a dispatch stays, or null after its removal.
async function releaseStage(session, entry, dispatch, tree, pushed) {
  const owner = stageOwner(session, dispatch, tree.branch?.slice('refs/heads/'.length));
  const own =
    dispatch.stage === 'plan'
      ? owner.branch === planningBranchOf(session, entry, dispatch)
      : owner.branch?.startsWith(packageBranchPrefix(session, entry.number));
  const recorded = own === true && (await recordStage(session, tree.path, owner));
  const keep = async (reason) => {
    const outcome = moveRecord(session, owner, { from: 'active', to: 'aborted', reason });
    await outcome.catch((error) => {
      // A damaged record is reported by `cleanup`; the worktree stays all the same.
      if (!(error instanceof StateError || error instanceof RuntimeStateError)) throw error;
    });
    return reason;
  };
  if (entry.state !== 'done') return keep(`package-${entry.state}`);
  if (own !== true) return keep('worktree-moved');
  if (pushed === null || !(await contains(session, pushed, tree.head))) {
    return keep('unpushed-commits');
  }
  const plan = await disposablePlan(session, entry, dispatch, tree.path, pushed);
  if (plan === false) return keep('changes');
  if (!recorded) return keep('lifecycle-refused');
  if (plan !== null) await session.deps.fsPromises.rm(plan);
  return (await removeStage(session, owner, dispatch)) === null ? null : keep('lifecycle-refused');
}

// Works without the remote, from the head the run pushed last. A worktree that is already gone is named
// nowhere, so a repeated call finishes the first one.
async function releaseStageCheckoutsOperation(input, deps) {
  const session = await openSession('release-stage-checkouts', input, deps);
  requireLocalRun(session);
  const { packages, pushedHead } = session.record;
  const stages = packages.flatMap((entry) =>
    entry.dispatches.map((dispatch) => ({ entry, dispatch })),
  );
  const open = stages.find(({ dispatch }) => dispatch.result === null);
  if (open !== undefined) {
    fail('DISPATCH_UNRESOLVED', 'a stage is still open; collect it first', {
      package: open.entry.number,
      dispatchId: open.dispatch.dispatchId,
    });
  }
  const pushed =
    pushedHead !== undefined && (await commitOf(session, pushedHead)) ? pushedHead : null;
  const listed = await worktrees(session);
  const answer = { conceptRunId: input.conceptRunId, removed: [], kept: [] };
  for (const { entry, dispatch } of stages) {
    const directory = await worktreePathOf(session, stageOwner(session, dispatch).sessionId);
    const tree = listed.find(({ path: target, prunable }) => target === directory && !prunable);
    const reason =
      tree === undefined ? null : await releaseStage(session, entry, dispatch, tree, pushed);
    if (reason === null) await dropPlanningBranch(session, entry, dispatch, pushed);
    if (tree === undefined) continue;
    const { dispatchId, stage } = dispatch;
    const branch = tree.branch?.slice('refs/heads/'.length) ?? null;
    const item = { package: entry.number, stage, dispatchId, path: directory, branch };
    if (reason === null) answer.removed.push(item);
    else answer.kept.push({ ...item, reason });
  }
  return answer;
}

// ---------------------------------------------------------------------------------------------
// Report
//
// Both report operations live here and not in `concept-run-core.mjs`: the content scan reaches that
// module again through the tracker and autopilot cores, and what the report shows of the branch comes
// from this module.

const WORDS = Object.freeze({
  en: {
    title: '## Report of the unattended concept run',
    decisions: '### Needs your decision',
    noDecisions: 'No point is marked for your decision.',
    gapsOpen: 'The final check below names open gaps. Decide whether they need a change.',
    scored: 'Decisions',
    question: 'Question',
    choice: 'Choice',
    alternative: 'Strongest alternative',
    noAlternative: 'none recorded',
    mark: 'Reason of the mark',
    tieBreak: 'tie-break',
    unscored: 'not scored',
    usedBy: 'Used by',
    usedByNote:
      '"Used by" lists only packages whose plan or notes name the ID. Other packages may build on a decision as well.',
    change: 'Changed by a person',
    changed: (date) => `changed by a person on ${date}`,
    before: 'Before',
    followUp: 'Follow-up plan',
    bookkeeping: "Decisions about the run's own bookkeeping",
    withheld: 'Text left out because of a content finding',
    recordUnreadable: (line) =>
      `The decision record in the archived plan cannot be read${line === null ? '' : ` (line ${line})`}. The decisions come from the private record of the run, and later changes may be missing.`,
    decisionsMissing:
      'The scored decisions of this package could not be read completely. Decisions and later changes may be missing.',
    markedIds: 'marked decisions',
    otherIds: 'Further decisions',
    planName: 'Plan',
    package: (number) => `Work package ${number}`,
    states: {
      open: 'not started',
      planning: 'being planned',
      planned: 'planned, not implemented',
      implementing: 'being implemented',
      implemented: 'implemented, not integrated',
      done: 'finished',
      paused: 'paused, waiting for test capacity',
      blocked: 'blocked',
    },
    state: 'State',
    summary: 'Plan summary',
    plan: 'Plan with its scored decisions',
    openPlan: 'Open plan',
    commits: 'Commits',
    more: (count) => `and ${count} more`,
    parallel: 'Implemented at the same time as',
    independent: (reason) => `independent: ${reason}`,
    noLongerIndependent: 'no longer independent after a later check',
    foundBy: {
      files: {
        affected: 'both packages change the same files',
        unclear: 'their affected files cannot be compared',
      },
      requirements: {
        affected: 'both packages change the same requirements or capabilities',
        unclear: 'their requirement changes cannot be compared',
      },
      integration: { affected: 'their joined state failed' },
    },
    parallelReason: (number) => `Reason for the work beside package ${number}`,
    parallelReasons: 'Reasons for work at the same time',
    missedOverlap: (others) =>
      `One implementation did not pass together with the delivered work of ${others} (missed overlap).`,
    approval: 'Observer approval',
    originalApproval: 'Observer approval of the original plan',
    notApproved: (ids) => `The observer did not approve the later change of ${ids}.`,
    verdicts: {
      'within-concept': 'within the concept',
      'extension-unavoidable': 'unavoidable extension of the concept',
    },
    extension: 'Extension of the concept',
    deviations: 'Deviations from the plan',
    notes: 'Notes for later packages',
    blocker: 'Blocker',
    changedText:
      'The concept changed the text of this package after it was finished. It was not repeated.',
    newRunOnly:
      'This plan holds a decision that only a concept run can carry. It goes on in a new start of the run, not through `autopilot <plan>`.',
    remaining: '### Packages that did not run',
    skipped: (number, by) => `Work package ${number}: skipped, because package ${by} is blocked`,
    waiting: (number, on) => `Work package ${number}: waits for package ${on}`,
    notStarted: (number) =>
      `Work package ${number}: not started, because the delivery base conflicted with the branch`,
    check: '### Final check',
    checkMissing: 'The final check has not run yet.',
    checkPassed: 'Every "Done when" statement of the concept is met.',
    gap: 'Gap',
    gaps: (count) => `The final check found ${count} gaps.`,
    baseConflict:
      'The delivery base conflicts with this branch and is not merged into it. The conflict needs a person.',
    baseRefused:
      'The delivery base combines with this branch without a conflict, but the merged state did not pass its checks. It is not merged into it and needs a person.',
    deltaPlans:
      'This draft holds only open plans, some with requirement changes. The merge check refuses it as intended, because nothing is implemented.',
    omitted: '### Left out',
    omission: (where, what) => `${where}: ${what} was left out because of a content finding`,
    drops: {
      'clear-decisions':
        'Clear decisions show only ID, choice and score, because the report exceeds the limit.',
      'plan-summaries': 'The plan summaries were left out, because the report exceeds the limit.',
      commits: 'The commit lists were left out, because the report exceeds the limit.',
      notes:
        'Notes, deviations and the reasons for work at the same time were left out, because the report exceeds the limit.',
      'close-decisions':
        'Close decisions show only ID, choice and score, because the report exceeds the limit.',
      details:
        'This is only the state of each package and the ID of every decision. The details, the text of the points that need your decision included, were left out, because the full report exceeds the limit or its content is blocked. The named plan holds the text of a decision under its ID; an open plan holds only the decisions of the planning, without IDs.',
    },
    run: 'The run',
  },
  de: {
    title: '## Bericht des unbeaufsichtigten Konzeptlaufs',
    decisions: '### Braucht deine Entscheidung',
    noDecisions: 'Kein Punkt ist für deine Entscheidung markiert.',
    gapsOpen:
      'Die Abschlussprüfung unten nennt offene Lücken. Entscheide, ob sie eine Änderung brauchen.',
    scored: 'Entscheidungen',
    question: 'Frage',
    choice: 'Gewählt',
    alternative: 'Stärkste Alternative',
    noAlternative: 'keine erfasst',
    mark: 'Grund der Markierung',
    tieBreak: 'Stichwertung',
    unscored: 'nicht bewertet',
    usedBy: 'Verwendet von',
    usedByNote:
      '„Verwendet von“ nennt nur Pakete, deren Plan oder Hinweise die ID nennen. Auch andere Pakete können auf einer Entscheidung aufbauen.',
    change: 'Von einem Menschen geändert',
    changed: (date) => `von einem Menschen am ${date} geändert`,
    before: 'Vorher',
    followUp: 'Folgeplan',
    bookkeeping: 'Entscheidungen zur eigenen Buchführung des Laufs',
    withheld: 'Text wegen eines Inhaltsbefunds weggelassen',
    recordUnreadable: (line) =>
      `Der Entscheidungsnachweis im archivierten Plan ist nicht lesbar${line === null ? '' : ` (Zeile ${line})`}. Die Entscheidungen stammen aus den privaten Aufzeichnungen des Laufs, und spätere Änderungen fehlen vielleicht.`,
    decisionsMissing:
      'Die bewerteten Entscheidungen dieses Pakets waren nicht vollständig lesbar. Entscheidungen und spätere Änderungen fehlen vielleicht.',
    markedIds: 'markierte Entscheidungen',
    otherIds: 'Weitere Entscheidungen',
    planName: 'Plan',
    package: (number) => `Arbeitspaket ${number}`,
    states: {
      open: 'nicht begonnen',
      planning: 'in Planung',
      planned: 'geplant, nicht umgesetzt',
      implementing: 'in Umsetzung',
      implemented: 'umgesetzt, nicht integriert',
      done: 'fertig',
      paused: 'pausiert, wartet auf Testkapazität',
      blocked: 'blockiert',
    },
    state: 'Zustand',
    summary: 'Kurzfassung des Plans',
    plan: 'Plan mit seinen bewerteten Entscheidungen',
    openPlan: 'Offener Plan',
    commits: 'Commits',
    more: (count) => `und ${count} weitere`,
    parallel: 'Gleichzeitig umgesetzt mit',
    independent: (reason) => `unabhängig: ${reason}`,
    noLongerIndependent: 'nach einer späteren Prüfung nicht mehr unabhängig',
    foundBy: {
      files: {
        affected: 'beide Pakete ändern dieselben Dateien',
        unclear: 'ihre betroffenen Dateien lassen sich nicht vergleichen',
      },
      requirements: {
        affected: 'beide Pakete ändern dieselben Anforderungen oder Fähigkeiten',
        unclear: 'ihre Anforderungsänderungen lassen sich nicht vergleichen',
      },
      integration: { affected: 'ihr gemeinsamer Stand ist gescheitert' },
    },
    parallelReason: (number) => `Grund für die Arbeit neben Paket ${number}`,
    parallelReasons: 'Gründe für gleichzeitige Arbeit',
    missedOverlap: (others) =>
      `Eine Umsetzung bestand nicht zusammen mit der gelieferten Arbeit von ${others} (übersehene Überschneidung).`,
    approval: 'Freigabe des Beobachters',
    originalApproval: 'Freigabe des Beobachters für den ursprünglichen Plan',
    notApproved: (ids) => `Die spätere Änderung von ${ids} hat der Beobachter nicht freigegeben.`,
    verdicts: {
      'within-concept': 'innerhalb des Konzepts',
      'extension-unavoidable': 'unvermeidbare Erweiterung des Konzepts',
    },
    extension: 'Erweiterung des Konzepts',
    deviations: 'Abweichungen vom Plan',
    notes: 'Hinweise für spätere Pakete',
    blocker: 'Blocker',
    changedText:
      'Das Konzept hat den Text dieses Pakets geändert, nachdem es fertig war. Es wurde nicht wiederholt.',
    newRunOnly:
      'Dieser Plan enthält eine Entscheidung, die nur ein Konzeptlauf tragen kann. Er geht mit einem neuen Start des Laufs weiter, nicht über `autopilot <plan>`.',
    remaining: '### Pakete, die nicht liefen',
    skipped: (number, by) => `Arbeitspaket ${number}: übersprungen, weil Paket ${by} blockiert ist`,
    waiting: (number, on) => `Arbeitspaket ${number}: wartet auf Paket ${on}`,
    notStarted: (number) =>
      `Arbeitspaket ${number}: nicht begonnen, weil die Lieferbasis mit dem Branch in Konflikt stand`,
    check: '### Abschlussprüfung',
    checkMissing: 'Die Abschlussprüfung ist noch nicht gelaufen.',
    checkPassed: 'Jede Aussage unter „Fertig, wenn“ des Konzepts ist erfüllt.',
    gap: 'Lücke',
    gaps: (count) => `Lücken aus der Abschlussprüfung: ${count}.`,
    baseConflict:
      'Die Lieferbasis steht mit diesem Branch in Konflikt und ist nicht eingearbeitet. Den Konflikt muss ein Mensch lösen.',
    baseRefused:
      'Die Lieferbasis lässt sich ohne Konflikt mit diesem Branch zusammenführen, aber der gemeinsame Stand hat seine Prüfungen nicht bestanden. Sie ist nicht eingearbeitet; das muss ein Mensch klären.',
    deltaPlans:
      'Dieser Entwurf enthält nur offene Pläne, darunter solche mit Anforderungsänderungen. Die Merge-Prüfung weist ihn wie vorgesehen zurück, weil nichts umgesetzt ist.',
    omitted: '### Weggelassen',
    omission: (where, what) => `${where}: „${what}“ wurde wegen eines Inhaltsbefunds weggelassen`,
    drops: {
      'clear-decisions':
        'Klare Entscheidungen stehen nur mit ID, Wahl und Bewertung da, weil der Bericht die Längengrenze überschreitet.',
      'plan-summaries':
        'Die Kurzfassungen der Pläne fehlen, weil der Bericht die Längengrenze überschreitet.',
      commits: 'Die Commitlisten fehlen, weil der Bericht die Längengrenze überschreitet.',
      notes:
        'Hinweise, Abweichungen und die Gründe für gleichzeitige Arbeit fehlen, weil der Bericht die Längengrenze überschreitet.',
      'close-decisions':
        'Knappe Entscheidungen stehen nur mit ID, Wahl und Bewertung da, weil der Bericht die Längengrenze überschreitet.',
      details:
        'Hier stehen nur der Zustand jedes Pakets und die ID jeder Entscheidung. Die Einzelheiten fehlen, auch der Text der Punkte, die deine Entscheidung brauchen, weil der volle Bericht die Längengrenze überschreitet oder sein Inhalt gesperrt ist. Den Text einer Entscheidung enthält der genannte Plan unter ihrer ID; ein offener Plan enthält nur die Entscheidungen der Planung, ohne IDs.',
    },
    run: 'Der Lauf',
  },
});

// The paragraph or list a completion report gives under its "Deviations" label, or null.
function deviationsOf(planText) {
  const [section] = planSectionsByMeaning(planText, 'Build completion');
  const label = /^\W*(?:deviations|abweichungen)\b[^:]*:?\W*/i;
  const start = section?.body.findIndex((line) => label.test(line)) ?? -1;
  if (start === -1) return null;
  const found = [section.body[start].replace(label, '')];
  for (const line of section.body.slice(start + 1)) {
    const item = /^\s*[-*] /.test(line);
    if (line.trim() === '' && found.every((entry) => entry.trim() === '')) continue;
    // The decision record stands in the same section and begins with a comment.
    if (line.trim() === '' || /^(?:#|<!--)/.test(line) || (/^\*\*/.test(line) && !item)) break;
    found.push(line);
  }
  const joined = found
    .map((line) => line.trim().replace(/^[-*] /, ''))
    .filter((line) => line !== '')
    .join(' ');
  return joined === '' ? null : joined;
}

// The packages of the run with everything the report shows of them. A package an earlier run finished
// is read from that run: its dispatches, ledgers and approval. A ledger with a private finding, or a
// blocker of that kind, ends the report instead of appearing in it.
async function reportPackages(session, records) {
  const { root, deps, run, record } = session;
  const found = [];
  for (const entry of record.packages) {
    const source = records.find((item) => item.conceptRunId === entry.finishedIn) ?? record;
    const origin = source.packages.find(({ number }) => number === entry.number) ?? entry;
    if (entry.blocker?.kind === 'security') refuseStopped();
    const ledgers = [];
    for (const { autopilotRunId } of origin.dispatches) {
      const ledger =
        autopilotRunId === undefined
          ? null
          : await deps.readPackageLedger({ cwd: root, runId: autopilotRunId }, deps);
      if (ledger?.securityStop || ledger?.blocker?.kind === 'security') refuseStopped();
      ledgers.push(ledger);
    }
    const planText = await reportedPlan(session, entry);
    const approvalRun = {
      ...run,
      directory: path.join(path.dirname(run.directory), source.conceptRunId),
    };
    const approval =
      entry.plan === null ? null : ((await readApproval(approvalRun, entry.number, deps)) ?? null);
    // A finished package shows the approval it was delivered under; before that only one the gates accept,
    // which excludes an approval from before the last planning of the same bytes.
    const valid =
      entry.state === 'done' ||
      (entry.plan !== null &&
        (await collectedPlanApproval(run, entry.number, entry.plan, deps)).state === 'approved');
    const approved =
      valid && approval?.fileSha256 === entry.plan?.sha256 && canonicalTime(approval?.time);
    found.push({
      ...entry,
      ...(await reportedDecisions(session, entry, {
        dispatches: origin.dispatches,
        ledgers,
        planText,
      })),
      approval: approved ? approval : null,
      planText,
      commits: await packageCommits(session, origin, entry),
      ...parallelWork(source, record, entry.number),
    });
  }
  return found;
}

// What the answers of a run say about one package, as `{ parallel, missedOverlap }`: every package it was
// implemented beside, as `{ package, result, source, reason, parallelReason }` from the last answer about
// both, and the packages whose delivered work its own did not pass with. `parallelReason` is why the work
// counted as safe, or null in an answer without it. Only packages the concept still has count.
function parallelWork({ independence = [] }, { packages }, number) {
  const about = (answers) =>
    new Map(
      answers.flatMap(({ packages: pair, result, source, reason, parallelReason = null }) => {
        const other = pair.find((item) => item !== number);
        return pair.includes(number) && packages.some((item) => item.number === other)
          ? [[other, { package: other, result, source, reason, parallelReason }]]
          : [];
      }),
    );
  const beside = about(independence.filter(({ parallel }) => parallel));
  const missed = about(independence.filter((item) => item.missed === number));
  return {
    parallel: [...beside.values()].sort((left, right) => left.package - right.package),
    missedOverlap: [...missed.keys()].sort((left, right) => left - right),
  };
}

// The numbered decisions of a package ledger as `numberLedgerDecisions` returns them, or null when the
// ledger cannot be read.
function ledgerDecisions(ledger, options) {
  if (!Array.isArray(ledger?.decisions)) return null;
  try {
    return numberLedgerDecisions(ledger.decisions, options);
  } catch (error) {
    if (!(error instanceof ConceptDecisionsError)) throw error;
    return null;
  }
}

// The records of the machine block of a plan, or null when there is no readable one.
function plannedRecords(planText) {
  if (planText === null) return null;
  try {
    return extractDecisions(planText, { keepOptions: true }).records;
  } catch (error) {
    if (!(error instanceof AutopilotError)) throw error;
    return null;
  }
}

// The decision record of a finished package in its archived plan at the pushed head, with the changes a
// person made since. `recorded` says that the package was delivered with a record, and `expected` how
// many decisions its ledger holds, so a record somebody removed or shortened is `unreadable`.
async function deliveredRecord(session, { number, implementation }, { recorded, expected }) {
  const { archivePath, headOid } = implementation;
  const unreadable = { state: 'unreadable', line: null };
  const head = session.record.pushedHead ?? headOid;
  if ((await commitOf(session, head)) === null) return unreadable;
  const bytes = await fileAt(session, head, archivePath);
  const text = bytes === null ? null : planTextOf(bytes);
  if (text === null) return unreadable;
  const record = parseDecisionRecord(text);
  if (record.state === 'absent') return recorded ? unreadable : record;
  if (record.state !== 'ok') return record;
  const { decisions } = record;
  if (decisions.length < expected || decisions.some((item) => item.package !== number)) {
    return unreadable;
  }
  for (const change of decisions.flatMap(({ changes }) => changes)) {
    if (change.followUpPlan !== null) {
      change.followUpPlan = path.posix.join(path.posix.dirname(archivePath), change.followUpPlan);
    }
  }
  return record;
}

// The scored decisions of a package from the one place that holds them in its state, as
// `{ decisions, bookkeeping, decisionNotice, newRunOnly }`: the record in the archived plan once it is
// finished, else the ledger of its implementation, else its open plan. `decisionNotice` is null,
// `{ kind: 'record-unreadable', line }` for decisions of the ledger in place of a record, or
// `{ kind: 'incomplete' }` when a source is missing. Before a package is finished, decisions of the plan
// its ledger does not hold yet come first, in the order the ledger is to get them.
async function reportedDecisions(session, entry, { dispatches, ledgers, planText }) {
  const { number, state, plan } = entry;
  const own = { package: number };
  const last = (wanted) => dispatches.findLastIndex(({ stage }) => stage === wanted);
  const planning = last('plan');
  const building = last('implement');
  // A lost or repeated dispatch decided for a plan or a change that did not stay.
  const built = building > planning && state !== 'planned' && ledgers[building] !== null;
  const ledger =
    state === 'open' ? null : ((built ? ledgers[building] : ledgers[planning]) ?? null);
  const inPlan = plannedRecords(planText);
  const sites = [...(ledger?.decisions ?? []), ...(inPlan ?? []).map(({ record }) => record)];
  const answer = ({ decisions, bookkeeping }, decisionNotice = null) => ({
    decisions,
    bookkeeping,
    decisionNotice,
    newRunOnly: state !== 'done' && sites.some(({ site }) => CONCEPT_RUN_SITES.includes(site)),
  });
  const incomplete = { kind: 'incomplete' };
  const planned =
    inPlan === null ? { decisions: [], bookkeeping: 0 } : numberPlanDecisions(planText, own);

  if (state === 'done') {
    const counted = ledgerDecisions(ledger, own);
    const record = await deliveredRecord(session, entry, {
      recorded: planText !== null && parseDecisionRecord(planText).state === 'ok',
      expected: counted?.decisions.length ?? 0,
    });
    if (record.state === 'ok') {
      return answer({ decisions: record.decisions, bookkeeping: counted?.bookkeeping ?? 0 });
    }
    if (counted === null) return answer(planned, incomplete);
    const { line } = record;
    return answer(counted, record.state === 'absent' ? null : { kind: 'record-unreadable', line });
  }

  // A plan nobody can read any more may hold decisions its ledger does not have yet.
  const planLost = plan !== null && inPlan === null;
  const counted = ledgerDecisions(ledger, { ...own, planned: inPlan });
  if (counted === null) {
    const ledgerLost = ledger !== null && (built || plan === null);
    return answer(planned, planLost || ledgerLost ? incomplete : null);
  }
  if (counted.missingPlanned === 0) return answer(counted, planLost ? incomplete : null);
  const later = counted.decisions.filter(({ stage }) => stage === 'implementation');
  const decisions = [...planned.decisions, ...later].map((decision, index) => ({
    ...decision,
    id: `${number}-D${index + 1}`,
    number: index + 1,
  }));
  return answer({ decisions, bookkeeping: Math.max(planned.bookkeeping, counted.bookkeeping) });
}

const refuseStopped = () =>
  fail('SECURITY_STOP', 'the run is stopped; finish the stop before anything else');

// The archived plan of an implementation, else the collected open plan.
async function reportedPlan(session, { plan, implementation }) {
  const known =
    implementation !== undefined && (await commitOf(session, implementation.headOid)) !== null;
  const bytes = known
    ? await fileAt(session, implementation.headOid, implementation.archivePath)
    : plan === null
      ? null
      : await readCollectedPlan(plan, session.deps);
  return bytes === null || bytes.length > MAX_PLAN_BYTES ? null : bytes.toString('utf8');
}

// `{ total, listed: [{ oid, subject }] }` of what the implementation added to its plan commit.
async function packageCommits(session, { dispatches }, { state, implementation }) {
  const base = dispatches.findLast(({ result }) => result === 'implemented')?.baseCommit;
  if (state !== 'done' || implementation === undefined || base === undefined) return null;
  const { headOid } = implementation;
  if ((await commitOf(session, headOid)) === null || (await commitOf(session, base)) === null) {
    return null;
  }
  const lines = await gitPaths(session, session.root, [
    'log',
    '-z',
    `--max-count=${MAX_LISTED_COMMITS}`,
    '--format=%H %s',
    `${base}..${headOid}`,
  ]);
  return {
    total: await countBetween(session, base, headOid),
    listed: lines.map((line) => ({
      oid: line.slice(0, line.indexOf(' ')),
      subject: line.slice(line.indexOf(' ') + 1),
    })),
  };
}

const bounded = (value) => truncateSummary(value, MAX_FIELD_LENGTH);

// A plan links relative to its own file; in a pull request body such a link leads nowhere.
// Only its label stays; code spans are matched first and kept as written.
const CODE_OR_RELATIVE_LINK =
  /(`+)(?!`).*?(?<!`)\1(?!`)|!?\[([^\][]{1,300})\]\((?![a-z][a-z0-9+.-]*:)[^()\s]{1,500}(?:\s+"[^"]{0,300}")?\)/gis;
const withoutRelativeLinks = (text) =>
  text.replace(CODE_OR_RELATIVE_LINK, (match, ticks, label) => (ticks ? match : label));

// Several spaces in a code span are part of what a plan says, so only the text around it is reduced.
const collapseOutsideCode = (line) => collapseWhitespace(line.replace(/\s/g, ' '));

// Every decision ID a text names as a whole token: `13-D1` and `3-D12` never count as `3-D1`.
const namedDecisions = (text) =>
  text.match(/(?<![\w-])(?:0|[1-9]\d{0,8})-D[1-9]\d{0,3}(?!\w)/g) ?? [];

// Whether the choice had the lead of a clear decision, by the rule that classified it. Without another
// option on record it counts as clear.
const isClear = ({ choice, strongestAlternative }) =>
  choice.rescore === undefined &&
  (strongestAlternative === null || choice.score - strongestAlternative.score >= SILENT_MIN_LEAD);

const scoreOf = ({ score, rescore }, words) =>
  score === null
    ? `(${words.unscored})`
    : `(${score}/10${rescore === undefined ? '' : `, ${words.tieBreak} ${rescore}/10`})`;
const lastChange = ({ changes = [] }) => changes.at(-1);
const noticeOf = ({ decisionNotice }, words) =>
  decisionNotice === null
    ? null
    : decisionNotice.kind === 'record-unreadable'
      ? words.recordUnreadable(decisionNotice.line)
      : words.decisionsMissing;

// How the report shows single decisions: `marked` in full with the reason of the mark, `listed` as one
// line, which `drops` shortens to ID, choice and score. A text with a content finding leaves its place
// to a fixed note, and so does a line that has one only as a whole, so the ID always stays.
function decisionViews({ packages, planUrl }, { words, drops, safe, withhold }) {
  const named = new Map(
    packages.map(({ number, planText, notes }) => [
      number,
      new Set([planText ?? '', ...notes].flatMap(namedDecisions)),
    ]),
  );
  const usedBy = ({ id, package: own }) =>
    packages
      .filter(({ number, dependencies = [] }) => number > own || dependencies.includes(own))
      .filter(({ number }) => number !== own && named.get(number).has(id))
      .map(({ number }) => words.package(number))
      .join(', ');
  const show = (decision, value, label) =>
    safe(withoutRelativeLinks(value), decision.package, `${decision.id} (${label})`) ??
    words.withheld;
  const scored = (decision, option, label) =>
    `${show(decision, option.label, label)} ${scoreOf(option, words)}`;
  const chosen = (decision) =>
    scored(
      decision,
      lastChange(decision) === undefined ? decision.choice : decision.current,
      words.choice,
    );
  const alternative = (decision) =>
    decision.strongestAlternative === null
      ? words.noAlternative
      : scored(decision, decision.strongestAlternative, words.alternative);
  const changed = (decision) => {
    const { date, before, followUpPlan } = lastChange(decision);
    // A decision that was changed back shows its last step, never the same choice twice.
    const from = decision.current.label === decision.choice.label ? before : decision.choice.label;
    const parts = [`${words.before}: ${show(decision, from, words.before)}`];
    if (followUpPlan !== null) {
      const url = planUrl(followUpPlan);
      const name = path.posix.basename(followUpPlan);
      parts.push(`${words.followUp}: ${url === null ? `\`${name}\`` : `[${name}](${url})`}`);
    }
    return { date, text: parts.join('. ') };
  };
  const whole = (decision, line, start) => {
    const shown = escapeTags(line);
    const classes = scanText(shown, 'report').map((finding) => finding.class);
    if (classes.length === 0) return shown;
    withhold(decision.package, decision.id, classes);
    return `${start} ${words.withheld}`;
  };

  const marked = (decision) => {
    const { id, package: number, question, needsUserDecision } = decision;
    const uses = usedBy(decision);
    const change = lastChange(decision) === undefined ? null : changed(decision);
    const item = (label, text) => whole(decision, `  - **${label}:** ${text}`, `  - **${label}:**`);
    const head = `- **${id}** (${words.package(number)}):`;
    return [
      whole(decision, `${head} ${show(decision, question, words.question)}`, head),
      item(words.choice, chosen(decision)),
      item(words.alternative, alternative(decision)),
      ...(change === null ? [] : [item(words.change, `${change.date}. ${change.text}`)]),
      ...(uses === '' ? [] : [item(words.usedBy, uses)]),
      item(words.mark, show(decision, needsUserDecision, words.mark)),
    ];
  };
  const listed = (decision) => {
    const start = `  - **${decision.id}:**`;
    const change = lastChange(decision);
    const flag = change === undefined ? '' : `, ${words.changed(change.date)}`;
    if (drops.includes(isClear(decision) ? 'clear-decisions' : 'close-decisions')) {
      return whole(decision, `${start} ${chosen(decision)}${flag}`, start);
    }
    const uses = usedBy(decision);
    const parts = [
      `${show(decision, decision.question, words.question)} → ${chosen(decision)}${flag}`,
      `${words.alternative}: ${alternative(decision)}`,
      ...(change === undefined ? [] : [changed(decision).text]),
      ...(uses === '' ? [] : [`${words.usedBy}: ${uses}`]),
    ];
    return whole(decision, `${start} ${parts.join('. ')}`, start);
  };
  return { marked, listed };
}

const isMarked = ({ needsUserDecision }) => needsUserDecision !== null;

// The lines about work at the same time and about a missed overlap. `reasonOf` returns the text beside
// one package number, or null without it. A finding that only the whole line gives costs the reasons,
// never the numbers; `withhold` gets its classes.
function parallelLines({ parallel = [], missedOverlap = [] }, words, reasonOf, withhold) {
  const line = (textOf) =>
    `- **${words.parallel}:** ${parallel
      .map((item) => {
        const text = textOf(item);
        return `${words.package(item.package)}${text === null ? '' : ` (${text})`}`;
      })
      .join(', ')}`;
  const lines = [];
  if (parallel.length > 0) {
    const full = line(reasonOf);
    const classes = scanText(full, 'report').map((finding) => finding.class);
    if (classes.length > 0) withhold(classes);
    lines.push(classes.length > 0 ? line(() => null) : full);
  }
  const others = missedOverlap.map((number) => words.package(number)).join(', ');
  if (others !== '') lines.push(`- ${words.missedOverlap(others)}`);
  return lines;
}

// Renders the report as a text between its two markers. Pure: `facts` holds everything it shows, its
// packages with what `reportedDecisions` returns. `drops` names what is left out for length. Every text
// of another thread, of a plan or of a commit is one line without closing keywords, mentions and
// comments; one with a content finding is left out and named in `omitted`.
export function renderReport(facts, { language = 'en', drops = [] } = {}) {
  const words = WORDS[language];
  const { packages, standing, finalCheck, baseConflict, baseRefused, planUrl } = facts;
  if (drops.includes('details')) return minimalReport(facts, words);
  const omitted = [];
  const withhold = (number, label, classes) =>
    omitted.push({ package: number, text: label, classes: [...new Set(classes)] });
  const safe = (value, number, label) => {
    const line = publishedText(value, collapseOutsideCode);
    if (line === null) {
      withhold(number, label, ['unstable-markup']);
      return null;
    }
    const classes = [...scanText(value, 'report'), ...scanText(line, 'report')].map(
      (finding) => finding.class,
    );
    if (classes.length === 0) return bounded(line);
    withhold(number, label, classes);
    return null;
  };
  const bullet = (label, value) => (value === null ? [] : [`- **${label}:** ${value}`]);

  const views = decisionViews(facts, { words, drops, safe, withhold });
  const marked = packages.flatMap(({ decisions }) =>
    decisions.filter(isMarked).flatMap(views.marked),
  );

  const sections = packages.flatMap((entry) => {
    const { number, state, planText, approval, plan, implementation, notes, blocker } = entry;
    const { commits } = entry;
    const fields = planText === null ? {} : planForgeFields(planText);
    const title = fields.title ? safe(fields.title, number, 'title') : null;
    const lines = [...bullet(words.state, words.states[state])];
    const changes = entry.decisions.filter((decision) => lastChange(decision) !== undefined);
    const notice = noticeOf(entry, words);
    if (fields.summary && !drops.includes('plan-summaries')) {
      const summary = safe(withoutRelativeLinks(fields.summary), number, words.summary);
      lines.push(...bullet(words.summary, summary));
    }
    if (implementation !== undefined) {
      const { archivePath } = implementation;
      const url = state === 'done' ? planUrl(archivePath) : null;
      const name = path.posix.basename(archivePath);
      lines.push(...bullet(words.plan, url === null ? `\`${name}\`` : `[${name}](${url})`));
    } else if (plan !== null) {
      lines.push(...bullet(words.openPlan, `\`${path.posix.basename(plan.path)}\``));
    }
    if (commits !== null && commits.total > 0 && !drops.includes('commits')) {
      const listed = commits.listed.map(({ oid: commit, subject }) => {
        const shown = safe(subject, number, words.commits);
        return `  - ${commit.slice(0, 12)}${shown === null ? '' : ` ${shown}`}`;
      });
      const rest = commits.total - commits.listed.length;
      lines.push(`- **${words.commits}:**`, ...listed);
      if (rest > 0) lines.push(`  - ${words.more(rest)}`);
    }
    const reasonBeside = ({ package: other, result, source, reason, parallelReason = null }) => {
      if (drops.includes('notes')) return null;
      const show = (value) =>
        safe(withoutRelativeLinks(value), number, words.parallelReason(other));
      const relied = parallelReason === null ? null : show(parallelReason);
      if (result === 'independent') {
        const shown = parallelReason === null ? show(reason) : relied;
        return shown === null ? null : words.independent(shown);
      }
      // What the helper found itself is a fixed English sentence; only a reviewer's words are shown.
      const later = words.foundBy[source]?.[result] ?? show(reason);
      const overruled =
        later === null ? words.noLongerIndependent : `${words.noLongerIndependent}: ${later}`;
      if (parallelReason === null) return later === null ? null : overruled;
      return relied === null ? overruled : `${words.independent(relied)}; ${overruled}`;
    };
    const withholdReasons = (classes) => withhold(number, words.parallelReasons, classes);
    lines.push(...parallelLines(entry, words, reasonBeside, withholdReasons));
    if (approval !== null) {
      const reason = safe(approval.reason, number, words.approval);
      const verdict = words.verdicts[approval.verdict];
      const ids = changes.map(({ id }) => id).join(', ');
      // It covers the plan as it was approved, never what a person changed later.
      const label = ids === '' && notice === null ? words.approval : words.originalApproval;
      const parts = [verdict, ...(reason === null ? [] : [reason])];
      lines.push(...bullet(label, parts.join('. ')));
      if (ids !== '') lines.push(`  - ${words.notApproved(ids)}`);
    }
    const further = entry.decisions.filter((decision) => !isMarked(decision));
    if (notice !== null || further.length > 0) {
      lines.push(`- **${words.scored}:**`);
      if (notice !== null) lines.push(`  - ${notice}`);
      lines.push(...further.map(views.listed));
    }
    if (entry.bookkeeping > 0) lines.push(...bullet(words.bookkeeping, entry.bookkeeping));
    if (plan?.verdict === 'extension-unavoidable') {
      lines.push(...bullet(words.extension, safe(plan.reason, number, words.extension)));
    }
    if (!drops.includes('notes')) {
      const deviations = planText === null ? null : deviationsOf(planText);
      if (deviations !== null) {
        const shown = safe(withoutRelativeLinks(deviations), number, words.deviations);
        lines.push(...bullet(words.deviations, shown));
      }
      const shown = notes.map((note) => safe(note, number, words.notes)).filter(Boolean);
      if (shown.length > 0) {
        lines.push(`- **${words.notes}:**`, ...shown.map((note) => `  - ${note}`));
      }
    }
    if (blocker !== null) {
      const summary = safe(blocker.summary, number, words.blocker);
      lines.push(
        ...bullet(words.blocker, `\`${blocker.kind}\`${summary === null ? '' : `. ${summary}`}`),
      );
    }
    if (entry.conceptTextChanged === true) lines.push(`- ${words.changedText}`);
    if (entry.newRunOnly) lines.push(`- ${words.newRunOnly}`);
    return [`### ${words.package(number)}${title === null ? '' : `: ${title}`}`, '', ...lines, ''];
  });

  const remaining = [
    ...standing.skipped.map((item) => words.skipped(item.package, item.blockedBy)),
    ...standing.waiting.map((item) => words.waiting(item.package, item.waitsFor)),
    ...(standing.queued ?? []).map((item) => words.waiting(item.package, item.waitsFor.join(', '))),
    ...standing.notStarted.map((number) => words.notStarted(number)),
  ];
  const gaps = (finalCheck?.gaps ?? [])
    .map((gap) => safe(gap, null, words.check.slice(4)))
    .filter(Boolean);
  const checked =
    finalCheck === undefined
      ? [words.checkMissing]
      : finalCheck.gaps.length === 0
        ? [words.checkPassed]
        : gaps.map((gap) => `- **${words.gap}:** ${gap}`);
  const gapsOpen = (finalCheck?.gaps.length ?? 0) > 0;
  const openDeltas =
    packages.every(({ state }) => state !== 'done') &&
    packages.some(
      ({ approval, planText }) =>
        approval !== null &&
        planText !== null &&
        normativePayloadFromText(planText).deltas !== null,
    );
  const seen = new Set();
  const left = omitted
    .map(({ package: number, text: what }) =>
      words.omission(number === null ? words.run : words.package(number), what),
    )
    .filter((line) => !seen.has(line) && seen.add(line));
  const lines = [
    REPORT_BEGIN,
    words.title,
    '',
    ...drops.map((drop) => `> ${words.drops[drop]}`),
    ...(drops.length > 0 ? [''] : []),
    words.decisions,
    '',
    ...marked,
    ...(gapsOpen ? [...(marked.length > 0 ? [''] : []), words.gapsOpen] : []),
    ...(marked.length === 0 && !gapsOpen ? [words.noDecisions] : []),
    '',
    ...(packages.some(({ decisions }) => decisions.length > 0) ? [words.usedByNote, ''] : []),
    ...sections,
    ...(remaining.length > 0
      ? [words.remaining, '', ...remaining.map((line) => `- ${line}`), '']
      : []),
    words.check,
    '',
    ...checked,
    '',
    ...(baseConflict ? [words.baseConflict, ''] : []),
    ...(baseRefused ? [words.baseRefused, ''] : []),
    ...(openDeltas ? [words.deltaPlans, ''] : []),
    ...(left.length > 0 ? [words.omitted, '', ...left.map((line) => `- ${line}`), ''] : []),
    REPORT_END,
  ];
  return { report: lines.join('\n'), omitted };
}

// The last resort: no word of a thread, a plan or a commit but the plain name of a plan file, so content
// never stops it. Its length grows only with the packages and their decisions; no ID is ever left out,
// so a run too large even for this form gets REPORT_TOO_LARGE.
function minimalReport({ packages, finalCheck, baseConflict, baseRefused }, words) {
  const gaps = finalCheck?.gaps.length ?? 0;
  const checked =
    finalCheck === undefined
      ? words.checkMissing
      : gaps === 0
        ? words.checkPassed
        : words.gaps(gaps);
  const planName = ({ plan, implementation }) => {
    const file = implementation?.archivePath ?? plan?.path;
    const name = file === undefined ? '' : path.posix.basename(file);
    return /^[\p{L}\p{N}._-]+$/u.test(name) ? `. ${words.planName}: \`${name}\`` : '';
  };
  // A finding can only come from the name of the plan.
  const withPlan = (text, entry) => {
    const line = `${text}${planName(entry)}`;
    return scanText(line, 'report').length === 0 ? line : text;
  };
  const idsOf = (decisions) => decisions.map(({ id }) => id).join(', ');
  const marked = packages.flatMap((entry) => {
    const ids = idsOf(entry.decisions.filter(isMarked));
    return ids === ''
      ? []
      : [withPlan(`- ${words.package(entry.number)}, ${words.markedIds}: ${ids}`, entry)];
  });
  const lines = [
    REPORT_BEGIN,
    words.title,
    '',
    `> ${words.drops.details}`,
    '',
    words.decisions,
    '',
    ...marked,
    ...(gaps > 0 ? [...(marked.length > 0 ? [''] : []), words.gapsOpen] : []),
    ...(marked.length === 0 && gaps === 0 ? [words.noDecisions] : []),
    '',
    ...packages.flatMap((entry) => {
      const { number, state, blocker } = entry;
      const kind = /^[a-z0-9-]{1,60}$/.test(blocker?.kind ?? '') ? ` (\`${blocker.kind}\`)` : '';
      const status = `- ${words.package(number)}: ${words.states[state]}${kind}`;
      const further = idsOf(entry.decisions.filter((decision) => !isMarked(decision)));
      const notice = noticeOf(entry, words);
      return [
        further === '' ? status : withPlan(`${status}. ${words.otherIds}: ${further}`, entry),
        ...(notice === null ? [] : [`  - ${notice}`]),
        ...parallelLines(entry, words, () => null).map((line) => `  ${line}`),
      ];
    }),
    '',
    words.check,
    '',
    checked,
    '',
    ...(baseConflict ? [words.baseConflict, ''] : []),
    ...(baseRefused ? [words.baseRefused, ''] : []),
    REPORT_END,
  ];
  return { report: lines.join('\n'), omitted: [] };
}

// The plan at the last pushed head: a commit stays readable after the branch is gone.
function planLink({ record }, provider) {
  const { forgeRepository, pushedHead } = record;
  const view = provider === 'forgejo' ? 'src/commit' : 'blob';
  return (file) =>
    pushedHead === undefined
      ? null
      : `https://${forgeRepository}/${view}/${pushedHead}/${file
          .split('/')
          .map((part) =>
            encodeURIComponent(part).replace(
              /[()]/g,
              (sign) => `%${sign.charCodeAt(0).toString(16)}`,
            ),
          )
          .join('/')}`;
}

async function reportRenderOperation(input, deps) {
  const session = await openSession('report-render', input, deps);
  const { runtimeRoot, cwd, conceptRunId, language, provider, outsideLength = 0 } = input;
  if (typeof deps.readPackageLedger !== 'function') {
    fail('INVALID_INPUT', 'the report needs the package ledgers');
  }
  const { record } = session;
  const records = await conceptRunRecords(
    { runtimeRoot, cwd, concept: record.concept.artifactId },
    deps,
  );
  const next = await runOperation('run-next', { runtimeRoot, cwd, conceptRunId }, deps);
  if (!next.ok) fail(next.error.code, next.error.message, next.error.details);
  const packages = await reportPackages(session, records);
  const { conflict, attempt } = record.base ?? {};
  const unresolved = attempt?.result === 'unresolved';
  const baseConflict = unresolved
    ? attempt.cause !== 'validation'
    : ['open', 'unresolved'].includes(conflict);
  const facts = {
    packages: packages.sort((left, right) => left.number - right.number),
    // Only a conflict of the delivery base keeps a planned package that waits for another from running.
    standing: { ...next.data, queued: conflict === undefined ? [] : next.data.queued },
    finalCheck: record.finalCheck,
    baseConflict,
    baseRefused: unresolved && !baseConflict,
    planUrl: planLink(session, provider),
  };
  const limit = MAX_BODY_CHARS - CHANGES_RESERVE_CHARS - outsideLength;
  let rendered;
  let drops;
  const render = (count) => {
    drops = REPORT_DROPS.slice(0, count);
    rendered = renderReport(facts, { language, drops });
    return rendered.report.length <= limit;
  };
  for (let count = 0; !render(count) && count < REPORT_DROPS.length; count += 1);
  // Every text passed on its own, so no single part explains a finding in the whole.
  if (scanText(rendered.report, 'report').length > 0) render(REPORT_DROPS.length);
  const { report, omitted } = rendered;
  // What `pull-request-record` names, also when this report finds no room.
  const recorded = {
    packages: facts.packages.filter(({ state }) => state === 'done').map(({ number }) => number),
    plans: facts.packages
      .filter(({ state, approval }) => state !== 'done' && approval !== null)
      .map(({ number }) => number),
  };
  if (report.length > limit) {
    fail(
      'REPORT_TOO_LARGE',
      'the body has no room for a report beside the text outside the markers',
      {
        length: report.length,
        limit,
        ...recorded,
      },
    );
  }
  return {
    conceptRunId,
    report,
    sha256: sha256(report),
    ...recorded,
    omitted,
    dropped: drops,
  };
}

// The report in a body, as line numbers of its markers: `null` without any marker, `undefined` for
// every other state than one begin line before one end line.
function reportBlock(lines) {
  const named = lines.flatMap((line, index) => (line.includes(MARKER_TOKEN) ? [index] : []));
  if (named.length === 0) return null;
  const [begin, end] = named;
  return named.length === 2 &&
    lines[begin].trim() === REPORT_BEGIN &&
    lines[end].trim() === REPORT_END
    ? { begin, end }
    : undefined;
}

// How much of a body is the block of changed decisions, up to the room every report leaves for it.
function reservedLength(body) {
  const lines = body.split('\n').map((line) => line.trim());
  const begin = lines.indexOf(CHANGES_BEGIN);
  const end = lines.indexOf(CHANGES_END, begin);
  if (begin === -1 || end === -1) return 0;
  const block = body.split('\n').slice(begin, end + 1);
  return Math.min(block.join('\n').length, CHANGES_RESERVE_CHARS);
}

// The body with the new report in place of the last one written. Text outside the markers stays, the
// block of changed decisions included. A report somebody changed or removed is left alone: `edited`,
// without a body. The `outsideLength` of a refusal is the length for the next `report-render`: without
// what the block takes of the room that call reserves for it.
async function reportApplyOperation(input, deps) {
  const session = await openSession('report-apply', input, deps);
  const { conceptRunId, body, report } = input;
  const block = report.split('\n');
  const own = reportBlock(block);
  if (!own || own.begin !== 0 || own.end !== block.length - 1) {
    fail('INVALID_INPUT', 'report must be the text report-render returned', { field: 'report' });
  }
  if (scanText(report, 'report').length > 0) {
    fail('REPORT_BLOCKED', 'the content scan blocks the report');
  }
  const { pullRequestReport, reportIntents = [] } = session.record;
  const written = pullRequestReport?.sha256 ?? null;
  const digest = sha256(report);
  // A forge may return a body with other line ends than it was sent.
  const lines = body.replace(/\r\n?/g, '\n').split('\n');
  const present = reportBlock(lines);
  const answer = (result, merged) => {
    if (merged !== undefined && merged.length > MAX_BODY_CHARS) {
      fail('REPORT_TOO_LARGE', 'the body would exceed the limit of the forge; render again', {
        outsideLength: merged.length - report.length - reservedLength(merged),
      });
    }
    return {
      conceptRunId,
      result,
      ...(merged === undefined ? {} : { body: merged, sha256: digest }),
    };
  };
  if (present === null && written === null) {
    const kept = lines.join('\n').replace(/\s+$/, '');
    return answer('added', `${kept === '' ? '' : `${kept}\n\n`}${report}\n`);
  }
  if (!present) return answer('edited');
  const found = sha256(
    lines
      .slice(present.begin, present.end + 1)
      .map((line) => line.trimEnd())
      .join('\n'),
  );
  if (found === digest) return answer('unchanged', lines.join('\n'));
  // A report whose write was announced and whose record is missing is the run's own as well.
  if (found !== written && !reportIntents.includes(found)) return answer('edited');
  return answer(
    'replaced',
    [...lines.slice(0, present.begin), ...block, ...lines.slice(present.end + 1)].join('\n'),
  );
}

// ---------------------------------------------------------------------------------------------
// Envelope

const HANDLERS = Object.freeze({
  'branch-check': branchCheckOperation,
  open: openOperation,
  'setup-record': setupRecordOperation,
  'validation-record': validationRecordOperation,
  sync: syncOperation,
  'commit-concept': commitConceptOperation,
  'plan-start-branch': planStartBranchOperation,
  'commit-plan': commitPlanOperation,
  'commit-order': commitOrderOperation,
  integrate: integrateOperation,
  push: pushOperation,
  'mark-done': markDoneOperation,
  rollback: rollbackOperation,
  'commit-plans': commitPlansOperation,
  'remove-plans': removePlansOperation,
  'base-check': baseCheckOperation,
  'base-merge': baseMergeOperation,
  'base-record': baseRecordOperation,
  release: releaseOperation,
  'stage-checkout': stageCheckoutOperation,
  'release-stage-checkouts': releaseStageCheckoutsOperation,
  'report-render': reportRenderOperation,
  'report-apply': reportApplyOperation,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!CONCEPT_INTEGRATION_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    if (typeof deps.runner !== 'function') {
      fail('INVALID_INPUT', 'concept-integration requires a process runner');
    }
    requireInput(operation, input);
    const data = await HANDLERS[operation](input, withDefaults(deps));
    return { ok: true, operation, data };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const known = [
    ConceptIntegrationError,
    ConceptRunError,
    ConceptRunApprovalError,
    PlanApprovalError,
    StateError,
    RuntimeStateError,
  ].some((type) => error instanceof type);
  const details = known ? (error.details ?? {}) : {};
  return {
    ok: false,
    operation: CONCEPT_INTEGRATION_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: known ? error.code : 'INTERNAL',
      message: error?.message ?? 'unexpected concept-integration failure',
      ...(Object.keys(details).length > 0 ? { details } : {}),
    },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
