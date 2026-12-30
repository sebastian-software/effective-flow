// Portable Issue Buddy's private flat checkpoint. This is a scheduler, not a transport:
// next reserves one assignment; bind records its task; accept consumes exactly that wake.
// The parent sees only project(). Findings, classifier results and lineage stay in this file
// and guarded runtime artifacts. No result or error copies worker text to the parent.
//
// A weakness in existing code that a leaf reports ends the planning of the issue. `write-findings`
// records it through `planning-check-record` before anything of the result is stored, and the
// findings file then holds only the fixed payload `stopped`. The pass record is the one source of
// that stop: `accept` and `next` read it before every check of the leaf, its return or its files.
// The phase `weakness-check` asks for such a weakness once more on the finished plan; only its
// recorded result leads to `complete`.
//
// Lock order: `write-findings` holds the checkpoint lock while `planning-check-record` takes the
// Issue Buddy mutex. No holder of that mutex ever takes a checkpoint lock.
import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { classifyDecision, DECISION_CAP } from './autopilot-core.mjs';
import { executeOperation as issueBuddy } from './issue-buddy-core.mjs';
import {
  issueQuoteValid,
  PlanningCheckError,
  planningChecksValid,
  planningCheckState,
  planningStopOf,
  quoteTextValid,
  validateFinding,
} from './planning-check-core.mjs';
import { INVOCATION_PREFIXES, REPORT_LANGUAGES } from './review-report-render.mjs';
import {
  assertDirectoryChain,
  atomicWrite,
  commonDir,
  createNoClobber,
  ensureGuardedDirectory,
  gitBaseEnv,
  gitText,
  guardTarget,
  guardTargets,
  guardedRmdir,
  guardedUnlink,
  MAX_INPUT_BYTES,
  O_NOFOLLOW,
  relativeToRoot,
  requireToplevel,
  resolveRuntimeRoot,
  runGit,
} from './runtime-state-guard.mjs';
import {
  claimLiveness,
  localHost,
  processStartTime,
  STALE_AFTER_MS,
} from './effective-flow-state-planning-claim-core.mjs';

export const FLAT_OPERATIONS = Object.freeze([
  'open',
  'next',
  'bind',
  'accept',
  'read-assignment',
  'write-findings',
  'close',
  'prune',
]);
export const FLAT_PHASES = Object.freeze([
  'context',
  'clarification',
  'continuation',
  'draft',
  'gap',
  'gap-integration',
  'internal',
  'internal-integration',
  'batch-first',
  'batch-first-integration',
  'ladder-first',
  'batch-second',
  'batch-second-integration',
  'ladder-second',
  'residual',
  'deep-normalize',
  'deep',
  'deep-queue',
  'finish',
  'weakness-check',
  'complete',
  'stopped',
]);
const ROLES = Object.freeze({
  context: 'flat-context',
  clarification: 'flat-clarify',
  continuation: 'flat-continuation',
  draft: 'flat-draft',
  gap: 'flat-gap',
  'gap-integration': 'flat-integrate',
  internal: 'flat-internal-review',
  'internal-integration': 'flat-integrate',
  'batch-first': 'flat-seal-queue',
  'batch-first-integration': 'flat-integrate',
  'ladder-first': 'flat-internal-review',
  'batch-second': 'flat-seal-queue',
  'batch-second-integration': 'flat-integrate',
  'ladder-second': 'flat-internal-review',
  residual: 'flat-integrate',
  'deep-normalize': 'flat-integrate',
  deep: 'flat-deep-review',
  'deep-queue': 'flat-seal-queue',
  finish: 'flat-integrate',
  'weakness-check': 'flat-weakness-check',
});
const SPECIALISTS = Object.freeze(['effective-product', 'effective-web', 'effective-engineering']);
const SPECIALIST_SITES = Object.freeze({
  'effective-product': 'flat-specialist-product',
  'effective-web': 'flat-specialist-web',
  'effective-engineering': 'flat-specialist-engineering',
});
export const FLAT_SITES = Object.freeze([
  ...new Set(Object.values(ROLES)),
  ...Object.values(SPECIALIST_SITES),
  'flat-score',
  'flat-tie-rescore',
  'ready',
  'await-wake',
  'dispatch-uncertain',
  'complete',
  'pass-stop',
  'security-stop',
]);
const JUDGMENTS = ['continuation', 'gap', 'internal', 'ladder-first', 'ladder-second', 'deep'];
const WRITERS = ['flat-draft', 'flat-integrate'];
const SCORERS = ['flat-score', 'flat-tie-rescore'];
const WEAKNESS_CHECK = 'flat-weakness-check';
const SECURITY_STOP = 'SECURITY_STOP';
// The fixed payloads the helper stores in place of what a leaf reported on a weakness.
const STOPPED = 'stopped';
const QUOTE_REFUSED = 'quote-refused';
const CHECKED = 'checked';
const PASS_ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}$/;
const ISSUE_FINGERPRINT = /^ibfp1:sha256:[a-f0-9]{64}$/;
const OID = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
const HASH = /^[0-9a-f]{64}$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;
const TASK_ID = /^[A-Za-z0-9][A-Za-z0-9._:%-]{0,511}$/;
// T3's MCP task ID includes both its command invocation and the delegate dispatch.
const T3_TASK_PREFIX = 'node:delegated-task:';
const T3_MCP_TASK_ID =
  /^node:delegated-task:command%3Amcp%3A[A-Za-z0-9._-]+%3Adelegate-task%3A[A-Za-z0-9._-]+$/;
const TERMINAL = /^ABORT: [A-Z][A-Z0-9_]{0,63}$/;
const BASE_KEYS = ['runtimeRoot', 'passId', 'issue'];
const INPUT_KEYS = Object.freeze({
  open: [
    'executionRoot',
    'planningRoot',
    'scored',
    'budget',
    'continuationAuthority',
    'language',
    'invocationPrefix',
  ],
  next: [],
  bind: ['taskId'],
  accept: ['taskId', 'transport', 'terminal'],
  'read-assignment': ['assignment'],
  'write-findings': ['assignment', 'payload'],
  close: [],
  prune: ['acquiredAt', 'proof', 'confirmStale'],
});
const AFTER = Object.freeze({
  context: 'clarification',
  continuation: 'draft',
  draft: 'gap',
  gap: 'gap-integration',
  'gap-integration': 'internal',
  internal: 'internal-integration',
  'internal-integration': 'batch-first',
  'batch-first-integration': 'ladder-first',
  'ladder-first': 'batch-second',
  'batch-second-integration': 'ladder-second',
  'ladder-second': 'residual',
  residual: 'deep-normalize',
  'deep-normalize': 'deep',
  deep: 'deep-queue',
  finish: 'weakness-check',
});

export class FlatPlanningError extends Error {
  constructor(code) {
    super(code);
    this.name = 'FlatPlanningError';
    this.code = code;
  }
}
function fail(code = 'INVALID_INPUT') {
  throw new FlatPlanningError(code);
}
function object(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}
function closed(v, keys, optional = []) {
  if (
    !object(v) ||
    keys.some((k) => !Object.hasOwn(v, k)) ||
    Object.keys(v).some((k) => !keys.includes(k) && !optional.includes(k))
  )
    fail('SCHEMA_INVALID');
}
function string(v, max = 4000) {
  if (typeof v !== 'string' || !v.trim() || v.length > max || /\u0000/.test(v))
    fail('SCHEMA_INVALID');
  return v;
}
function match(v, re) {
  if (typeof v !== 'string' || !re.test(v)) fail('SCHEMA_INVALID');
  return v;
}
function integer(v, min = 0, max = Number.MAX_SAFE_INTEGER) {
  if (!Number.isSafeInteger(v) || v < min || v > max) fail('SCHEMA_INVALID');
  return v;
}
function choice(v, values) {
  if (!values.includes(v)) fail('SCHEMA_INVALID');
  return v;
}
function bool(v) {
  if (typeof v !== 'boolean') fail('SCHEMA_INVALID');
  return v;
}
function array(v) {
  if (!Array.isArray(v)) fail('SCHEMA_INVALID');
  return v;
}
function unique(v) {
  if (new Set(v).size !== v.length) fail('SCHEMA_INVALID');
  return v;
}
function digest(v) {
  return createHash('sha256').update(v).digest('hex');
}
function json(v) {
  return `${JSON.stringify(v)}\n`;
}
function equal(a, b) {
  return JSON.stringify(a) === JSON.stringify(b);
}
function absolute(v) {
  string(v, 4096);
  if (!path.isAbsolute(v) || path.normalize(v) !== v || /[\x00-\x1f\x7f`]/.test(v))
    fail('UNSAFE_IDENTITY');
  return v;
}
function block(s, code) {
  s.blockers.push({ phase: s.phase, code });
}
function stop(s, code, { retainPending = false } = {}) {
  s.stopCode = code;
  s.phase = 'stopped';
  if (!retainPending) s.pending = null;
  s.queue = null;
  s.group = null;
}
function remaining(s) {
  const accepted = s.entries.filter((e) => e.result?.outcome === 'decided');
  if (new Set(accepted.map((e) => e.key)).size !== accepted.length) fail('CHECKPOINT_INVALID');
  return s.budget - accepted.length;
}
function assignmentName(a) {
  return `${a.phase}-${a.site}-${a.itemIndex === null ? 'none' : a.itemIndex}-${a.attempt}.json`;
}
function assignment(s, site = ROLES[s.phase], itemIndex = null, attempt = 1) {
  choice(site, FLAT_SITES);
  return { phase: s.phase, site, itemIndex, attempt };
}
// This is the entire scheduling projection. In particular: no paths from a worker, reason,
// recipient, score, question, plan contents, finding, queue entry or arbitrary site crosses it.
function project(s, action) {
  return {
    phase: s.phase,
    site:
      action?.site ??
      (s.phase === 'stopped'
        ? s.stopCode === SECURITY_STOP
          ? 'security-stop'
          : 'pass-stop'
        : s.phase === 'complete'
          ? 'complete'
          : s.pending
            ? s.pending.taskId
              ? 'await-wake'
              : 'dispatch-uncertain'
            : 'ready'),
    itemIndex: action?.itemIndex ?? null,
    attempt: action?.attempt ?? 0,
    remainingBudget: remaining(s),
    progress: s.phase === 'stopped' ? 'abort' : s.blockers.length ? 'blocked' : 'complete',
  };
}

// A pinned regular file, never a symlink/hardlink/FIFO, read through its verified descriptor.
// Runtime artifacts have a byte bound, not a limit on the number of questions in a queue.
async function file(target, root, runtime = null) {
  await assertDirectoryChain(root, path.dirname(target));
  if (runtime) await guardTarget(runtime, target);
  const before = await lstat(target, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n) fail('UNSAFE_ARTIFACT');
  const handle = await open(target, constants.O_RDONLY | O_NOFOLLOW | (constants.O_NONBLOCK ?? 0));
  try {
    const info = await handle.stat({ bigint: true });
    if (
      !info.isFile() ||
      info.nlink !== 1n ||
      info.dev !== before.dev ||
      info.ino !== before.ino ||
      info.size > BigInt(MAX_INPUT_BYTES)
    )
      fail('UNSAFE_ARTIFACT');
    const buffer = Buffer.alloc(Number(info.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null);
      if (bytesRead === 0) break;
      length += bytesRead;
    }
    const bytes = buffer.subarray(0, length);
    const after = await lstat(target, { bigint: true });
    if (
      BigInt(bytes.length) !== info.size ||
      after.dev !== info.dev ||
      after.ino !== info.ino ||
      after.size !== info.size ||
      after.mtimeNs !== info.mtimeNs ||
      after.nlink !== 1n
    )
      fail('ARTIFACT_CHANGED');
    return { bytes, ref: { dev: String(info.dev), ino: String(info.ino), sha256: digest(bytes) } };
  } finally {
    await handle.close();
  }
}
async function readJson(c, target, { alreadyGuarded = false } = {}) {
  const result = await file(target, c.cwd, alreadyGuarded ? null : c);
  try {
    return { ...result, value: JSON.parse(result.bytes.toString('utf8')) };
  } catch {
    fail('SCHEMA_INVALID');
  }
}
async function ensure(c, target) {
  const parts = relativeToRoot(c.cwd, target).split('/');
  let current = c.cwd;
  for (const part of parts) {
    current = path.join(current, part);
    await ensureGuardedDirectory(c, current);
  }
}
async function create(c, target, bytes, code = 'ARTIFACT_EXISTS') {
  const result = await createNoClobber(c, target, bytes, {
    tempPrefix: `.flat-${digest(target).slice(0, 16)}-`,
  });
  if (!result.created) fail(code);
}
async function contextFor(input, options) {
  const c = { runner: options.runner, env: gitBaseEnv(options.env), options };
  if (typeof c.runner !== 'function') fail('INVALID_INPUT');
  const { cwd, common } = await resolveRuntimeRoot(c, absolute(input.runtimeRoot));
  if (cwd !== input.runtimeRoot) fail('UNSAFE_IDENTITY');
  c.common = common;
  c.passPath = path.join(cwd, '.effective-flow', 'issue-buddy', 'passes', `${input.passId}.json`);
  c.directory = path.join(
    cwd,
    '.effective-flow',
    'issue-buddy',
    'flat-planning',
    input.passId,
    String(input.issue),
  );
  c.checkpoint = path.join(c.directory, 'checkpoint.json');
  c.lock = path.join(c.directory, 'checkpoint.lock');
  return c;
}
function trustedPathOf(runtimeRoot, issue) {
  return path.join(runtimeRoot, '.effective-flow', 'issue-buddy', 'trusted', `issue-${issue}.json`);
}
// Whether the pass record holds a security stop of the issue. An unreadable record proves none;
// the identity check of the operation then refuses it.
async function securityStopped(c, input) {
  try {
    const { value: p } = await readJson(c, c.passPath);
    return (
      p.passId === input.passId &&
      planningChecksValid(p.planningChecks) &&
      planningStopOf(p, input.issue) !== null
    );
  } catch {
    return false;
  }
}
async function verifiedPass(c, input) {
  const { value: p, ref } = await readJson(c, c.passPath);
  if (
    p.passId !== input.passId ||
    !planningChecksValid(p.planningChecks) ||
    p.delegationRoute !== 't3-delegate' ||
    !Number.isFinite(Date.parse(p.acquiredAt)) ||
    p.collection?.status !== 'collected'
  )
    fail('PASS_IDENTITY');
  const selected = p.collection.result?.eligible?.filter((e) => e.issue === input.issue);
  if (selected?.length !== 1 || !p.claims?.some((e) => e.issue === input.issue))
    fail('PASS_IDENTITY');
  const candidate = selected[0];
  const trustedPath = trustedPathOf(c.cwd, input.issue);
  if (candidate.trustedTextPath !== trustedPath) fail('PASS_IDENTITY');
  match(candidate.fingerprint, ISSUE_FINGERPRINT);
  match(p.collection.result.baseOid, OID);
  return { p, ref, candidate, trustedPath };
}
async function snapshot(c, s, excluded = null) {
  const root = s.binding.executionRoot;
  const head = await gitText(c, root, ['rev-parse', 'HEAD']);
  const index = digest(
    await gitText(c, root, ['diff', '--cached', '--binary', '--no-ext-diff', 'HEAD', '--']),
  );
  const tracked = digest(
    await gitText(c, root, ['diff', '--binary', '--no-ext-diff', 'HEAD', '--']),
  );
  const names = (await gitText(c, root, ['ls-files', '-z', '--others', '--exclude-standard']))
    .split('\0')
    .filter(Boolean)
    .sort();
  const untracked = [];
  for (const name of names) {
    const target = path.join(root, name);
    relativeToRoot(root, target);
    if (target === excluded) continue;
    const { ref } = await file(target, root);
    untracked.push({ path: target, ...ref });
  }
  const ignored = [];
  const ignoredNames = (
    await gitText(c, root, ['ls-files', '-z', '--others', '--ignored', '--exclude-standard'])
  )
    .split('\0')
    .filter(Boolean)
    .sort();
  for (const name of ignoredNames) {
    const target = path.join(root, name);
    relativeToRoot(root, target);
    if (root === c.cwd && target.startsWith(path.join(root, '.effective-flow') + path.sep))
      continue;
    const { dev, ino, mode, size, mtimeMs } = await lstat(target);
    ignored.push({ path: target, dev, ino, mode, size, mtimeMs });
  }
  const planning = [];
  async function walk(directory) {
    await assertDirectoryChain(s.binding.executionRoot, directory);
    for (const name of (await readdir(directory)).sort()) {
      const target = path.join(directory, name);
      if (target === excluded) continue;
      const info = await lstat(target);
      if (info.isSymbolicLink()) fail('PLAN_IDENTITY');
      if (info.isDirectory()) {
        planning.push({ path: target, directory: true });
        await walk(target);
      } else planning.push({ path: target, ...(await file(target, s.binding.executionRoot)).ref });
    }
  }
  const planDirectory = await assertDirectoryChain(root, s.binding.planningRoot, {
    allowMissing: true,
  });
  if (planDirectory) await walk(s.binding.planningRoot);
  return { head, index, tracked, untracked, ignored, planning, planDirectory };
}
async function planRef(c, s, target) {
  absolute(target);
  relativeToRoot(s.binding.planningRoot, target);
  if (path.dirname(target) !== s.binding.planningRoot || !target.endsWith('.md'))
    fail('PLAN_IDENTITY');
  const { ref } = await file(target, s.binding.executionRoot);
  const relative = relativeToRoot(s.binding.executionRoot, target);
  if (await gitText(c, s.binding.executionRoot, ['ls-files', '--', relative]))
    fail('PLAN_IDENTITY');
  const ignored = await runGit(c, s.binding.executionRoot, [
    'check-ignore',
    '--no-index',
    '-q',
    '--',
    relative,
  ]);
  if (ignored.status !== 1) fail('PLAN_IDENTITY');
  const blobOid = await gitText(c, s.binding.executionRoot, ['hash-object', '--', target]);
  match(blobOid, OID);
  return { path: target, blobOid, ...ref };
}
async function verifyIdentity(c, s, { writer = false } = {}) {
  const { p, candidate, trustedPath } = await verifiedPass(c, s.binding);
  if (
    p.acquiredAt !== s.acquiredAt ||
    p.collection.result.baseOid !== s.binding.baseOid ||
    candidate.fingerprint !== s.binding.issueFingerprint ||
    !equal((await file(trustedPath, c.cwd, c)).ref, s.trustedRef)
  )
    fail('PASS_IDENTITY');
  if ((await realpath(s.binding.executionRoot)) !== s.binding.executionRoot)
    fail('UNSAFE_IDENTITY');
  await requireToplevel(c, s.binding.executionRoot, 'executionRoot');
  if ((await commonDir(c, s.binding.executionRoot)) !== c.common) fail('UNSAFE_IDENTITY');
  if (!writer && s.plan && !equal(await planRef(c, s, s.plan.path), s.plan)) fail('PLAN_IDENTITY');
  const current = await snapshot(c, s, s.plan?.path);
  if (writer && !s.plan) {
    const beforeNames = new Set(s.baseline.untracked.map((e) => e.path));
    const created = current.untracked.filter((e) => !beforeNames.has(e.path));
    if (created.length !== 1) fail('PLAN_IDENTITY');
    const plan = await planRef(c, s, created[0].path);
    const rest = {
      ...current,
      untracked: current.untracked.filter((e) => e.path !== plan.path),
      planning: current.planning.filter((e) => e.path !== plan.path),
      planDirectory: s.baseline.planDirectory,
    };
    if (!equal(rest, s.baseline)) fail('WORKTREE_CHANGED');
    s.baseline.planDirectory = true;
    s.plan = plan;
  } else {
    if (!equal(current, s.baseline)) fail('WORKTREE_CHANGED');
    if (writer) s.plan = await planRef(c, s, s.plan.path);
  }
}
function validateAssignment(a) {
  closed(a, ['phase', 'site', 'itemIndex', 'attempt']);
  choice(a.phase, FLAT_PHASES);
  choice(a.site, FLAT_SITES);
  if (a.itemIndex !== null) integer(a.itemIndex);
  integer(a.attempt, 1);
}
// `cleanup` also accepts the state of a build without the weakness check, which close and prune
// remove; its three fields are absent together.
function validateState(s, input, { cleanup = false } = {}) {
  const earlier = cleanup && object(s) && !Object.hasOwn(s, 'weaknessAttempt');
  closed(s, [
    'schemaVersion',
    'binding',
    'acquiredAt',
    'owner',
    'trustedRef',
    'baseline',
    'plan',
    'scored',
    'budget',
    'continuationAuthority',
    'phase',
    'clarificationRound',
    'continuation',
    'pending',
    'entries',
    'queue',
    'queueCount',
    'queueItems',
    'group',
    'ladder',
    'blockers',
    'artifacts',
    'dispatches',
    'specialistDispatches',
    ...(earlier ? [] : ['weaknessAttempt']),
    'stopCode',
    'taskIds',
  ]);
  if (
    s.schemaVersion !== 1 ||
    s.binding.passId !== input.passId ||
    s.binding.issue !== input.issue ||
    s.binding.runtimeRoot !== input.runtimeRoot ||
    s.binding.delegationRoute !== 't3-delegate'
  )
    fail('CHECKPOINT_INVALID');
  closed(s.binding, [
    'runtimeRoot',
    'executionRoot',
    'planningRoot',
    'commonDirectory',
    'passId',
    'issue',
    'delegationRoute',
    'baseOid',
    'issueFingerprint',
    ...(earlier ? [] : ['language', 'invocationPrefix']),
  ]);
  for (const k of ['runtimeRoot', 'executionRoot', 'planningRoot', 'commonDirectory'])
    absolute(s.binding[k]);
  match(s.binding.baseOid, OID);
  match(s.binding.issueFingerprint, ISSUE_FINGERPRINT);
  if (!earlier) {
    choice(s.binding.language, REPORT_LANGUAGES);
    choice(s.binding.invocationPrefix, INVOCATION_PREFIXES);
    integer(s.weaknessAttempt, 1, 2);
  }
  choice(s.phase, FLAT_PHASES);
  integer(s.budget, 0, DECISION_CAP);
  bool(s.scored);
  integer(s.clarificationRound, 0, s.budget + 1);
  array(s.entries);
  array(s.artifacts);
  array(s.blockers);
  unique(array(s.taskIds));
  const keys = [],
    artifactNames = [];
  for (const entry of s.entries) {
    closed(entry, [
      'key',
      'family',
      'origin',
      'fingerprint',
      'item',
      'scoreAttempts',
      'tieAttempts',
      'scores',
      'tied',
      'result',
    ]);
    keys.push(match(entry.key, HASH));
    match(entry.origin, ID);
    match(entry.fingerprint, HASH);
    choice(entry.family, ['clarification', 'batch', 'deep-review', 'unknown']);
    integer(entry.scoreAttempts, 0, 2);
    integer(entry.tieAttempts, 0, 2);
    queueSchema([entry.item]);
    if (entry.item.origin !== entry.origin || canonicalInputs(entry.item) !== entry.fingerprint)
      fail('CHECKPOINT_INVALID');
    if (entry.result !== null) choice(entry.result.outcome, ['fixed', 'decided', 'blocker']);
  }
  unique(keys);
  for (const artifact of s.artifacts) {
    closed(artifact, ['name', 'ref']);
    if (
      !/^[a-z0-9-]+-flat-[a-z0-9-]+-(?:none|[0-9]+)-[1-9][0-9]*(?:-input)?\.json$/.test(
        artifact.name,
      )
    )
      fail('CHECKPOINT_INVALID');
    artifactNames.push(artifact.name);
    closed(artifact.ref, ['dev', 'ino', 'sha256']);
    match(artifact.ref.dev, /^\d+$/);
    match(artifact.ref.ino, /^\d+$/);
    match(artifact.ref.sha256, HASH);
  }
  unique(artifactNames);
  integer(s.queueCount, 0, s.budget + 4);
  integer(s.queueItems);
  integer(s.specialistDispatches, 0, 18);
  integer(s.dispatches);
  if (remaining(s) < 0 || s.dispatches > 21 + s.budget + s.specialistDispatches + 4 * s.queueItems)
    fail('CHECKPOINT_INVALID');
  if (s.pending) {
    closed(s.pending, [
      'assignment',
      'taskId',
      'input',
      'artifact',
      ...(earlier ? [] : ['unrecordedWeakness']),
    ]);
    if (!earlier) bool(s.pending.unrecordedWeakness);
    validateAssignment(s.pending.assignment);
    const a = s.pending.assignment;
    if (a.phase !== s.phase && s.phase !== 'stopped') fail('CHECKPOINT_INVALID');
    const expectedAttempt =
      a.site === 'flat-clarify'
        ? s.clarificationRound + 1
        : a.site === WEAKNESS_CHECK
          ? s.weaknessAttempt
          : 1;
    if (s.phase !== 'stopped' && SCORERS.includes(a.site)) {
      if (
        !s.queue ||
        s.queue.indices[s.queue.cursor] !== a.itemIndex ||
        !s.entries[a.itemIndex] ||
        a.attempt !==
          s.entries[a.itemIndex][a.site === 'flat-score' ? 'scoreAttempts' : 'tieAttempts']
      )
        fail('CHECKPOINT_INVALID');
    } else if (s.phase !== 'stopped' && (a.itemIndex !== null || a.attempt !== expectedAttempt))
      fail('CHECKPOINT_INVALID');
    if (s.pending.taskId !== null && !s.taskIds.includes(s.pending.taskId))
      fail('CHECKPOINT_INVALID');
  }
  if (s.queue) {
    closed(s.queue, ['indices', 'cursor', 'phase', 'acceptedBefore']);
    unique(array(s.queue.indices));
    integer(s.queue.cursor, 0, s.queue.indices.length);
    integer(s.queue.acceptedBefore, 0, s.budget);
    if (s.queue.phase !== s.phase) fail('CHECKPOINT_INVALID');
    for (const index of s.queue.indices) integer(index, 0, s.entries.length - 1);
  }
  if (s.group) {
    closed(s.group, ['roster', 'cursor']);
    roster(s.group.roster);
    integer(s.group.cursor, 0, s.group.roster.length);
    if (!JUDGMENTS.includes(s.phase)) fail('CHECKPOINT_INVALID');
  }
}
async function load(c, input, { verifyArtifacts = true, cleanup = false } = {}) {
  const read = await readJson(c, c.checkpoint);
  validateState(read.value, input, { cleanup });
  const s = read.value;
  if (s.binding.commonDirectory !== c.common) fail('CHECKPOINT_INVALID');
  if (verifyArtifacts) {
    const expected = new Set([
      'checkpoint.json',
      'checkpoint.lock',
      ...s.artifacts.map((a) => a.name),
    ]);
    if ((await readdir(c.directory)).some((name) => !expected.has(name)))
      fail('UNRELATED_ARTIFACT');
    await guardTargets(
      c,
      s.artifacts.map((a) => path.join(c.directory, a.name)),
    );
  }
  for (const artifact of verifyArtifacts ? s.artifacts : []) {
    if (!ID.test(artifact.name.replace(/\.json$/, ''))) {
      // Generated assignment names are longer than general lineage IDs, but never paths.
      if (!/^[a-z0-9-]+\.json$/.test(artifact.name)) fail('CHECKPOINT_INVALID');
    }
    const readArtifact = await readJson(c, path.join(c.directory, artifact.name), {
      alreadyGuarded: true,
    });
    if (!equal(readArtifact.ref, artifact.ref) || !equal(readArtifact.value.binding, s.binding))
      fail('ARTIFACT_CHANGED');
  }
  return { s, read };
}
async function save(c, s, previous) {
  validateState(s, s.binding);
  const result = await atomicWrite(c, c.checkpoint, json(s), {
    beforeRename: async () => {
      const current = await readJson(c, c.checkpoint);
      if (!current.bytes.equals(previous.bytes) || !equal(current.ref, previous.ref))
        fail('CHECKPOINT_CHANGED');
    },
  });
  if (!result.written) fail('CHECKPOINT_CHANGED');
}

// The finding of a weakness in existing code, or null when `value` is none that can be recorded.
function weaknessFinding(value) {
  try {
    return validateFinding(value);
  } catch (error) {
    if (error instanceof PlanningCheckError) return null;
    throw error;
  }
}
// Whether `payload` is a complete outcome of the weakness check, as `planning-check-record` takes it.
function weaknessOutcomeValid(p) {
  if (!object(p)) return false;
  const keys = {
    none: ['outcome'],
    named: ['outcome', 'issueQuote', 'planQuote', 'finding'],
    found: ['outcome', 'finding'],
  };
  if (typeof p.outcome !== 'string' || !Object.hasOwn(keys, p.outcome)) return false;
  const expected = keys[p.outcome];
  return (
    Object.keys(p).length === expected.length &&
    expected.every((key) => Object.hasOwn(p, key)) &&
    (p.outcome === 'none' || weaknessFinding(p.finding) !== null) &&
    (p.outcome !== 'named' || (issueQuoteValid(p.issueQuote) && quoteTextValid(p.planQuote)))
  );
}
// The finding that ends planning at once, or null. It counts whatever else the payload holds, so a
// malformed result never loses it. In the check's last attempt an exception that cannot be
// recorded is one too.
function stoppingFinding(a, p) {
  if (!object(a) || !object(p) || WRITERS.includes(a.site) || SCORERS.includes(a.site)) return null;
  if (a.site !== WEAKNESS_CHECK) return weaknessFinding(p.existingWeakness);
  const stops =
    p.outcome === 'found' || (p.outcome === 'named' && a.attempt === 2 && !weaknessOutcomeValid(p));
  return stops ? weaknessFinding(p.finding) : null;
}
// Whether an `existingWeakness` carries no finding: null, or a plain mistake for it.
function carriesNoFinding(value) {
  if (typeof value === 'string') return ['', 'none', 'null'].includes(value.trim().toLowerCase());
  return (
    value === null ||
    value === false ||
    (typeof value === 'object' && Object.keys(value).length === 0)
  );
}
// Whether `payload` reports a weakness whose finding cannot be recorded.
function invalidFinding(a, p) {
  if (!object(p) || SCORERS.includes(a.site)) return false;
  if (a.site === WEAKNESS_CHECK)
    return ['named', 'found'].includes(p.outcome) && weaknessFinding(p.finding) === null;
  return (
    Object.hasOwn(p, 'existingWeakness') &&
    !carriesNoFinding(p.existingWeakness) &&
    weaknessFinding(p.existingWeakness) === null
  );
}

// Version 1 payload schemas. Every object is closed. A writer has NO payload or output file.
// Every payload besides scores has `existingWeakness`, which is null in every stored one.
// Findings: {id,area,severity,location,evidence,problem,adjustment,decisionNeeded}.
function findings(value) {
  const ids = [];
  for (const f of array(value)) {
    closed(f, [
      'id',
      'area',
      'severity',
      'location',
      'evidence',
      'problem',
      'adjustment',
      'decisionNeeded',
    ]);
    ids.push(match(f.id, ID));
    choice(f.area, [
      'architecture',
      'security',
      'privacy',
      'errors',
      'testing',
      'scope',
      'maintainability',
      'context',
    ]);
    choice(f.severity, ['critical', 'important', 'note']);
    for (const k of ['location', 'evidence', 'problem', 'adjustment']) string(f[k]);
    bool(f.decisionNeeded);
  }
  unique(ids);
}
const NEW_DEPENDENCY_MARK = 'new required dependency (only dependency-free options)';
// A marked finding keeps its default severity; the mark alone admits it to the second batch.
function marksNewDependency(f) {
  return [f.location, f.evidence, f.problem, f.adjustment].some((t) =>
    t.includes(NEW_DEPENDENCY_MARK),
  );
}
function roster(v) {
  unique(array(v));
  for (const role of v) choice(role, SPECIALISTS);
}
function strings(v) {
  for (const text of array(v)) string(text);
}
function options(v) {
  const ids = [],
    labels = [];
  for (const o of array(v)) {
    closed(o, ['id', 'label']);
    ids.push(match(o.id, ID));
    labels.push(string(o.label, 120));
  }
  unique(ids);
  unique(labels);
}
function queueSchema(v) {
  const origins = [];
  for (const e of array(v)) {
    closed(e, [
      'origin',
      'site',
      'question',
      'options',
      'escape',
      'stop',
      'constraints',
      'lineage',
    ]);
    origins.push(match(e.origin, ID));
    match(e.site, /^S-[A-Z]{2,5}$/);
    string(e.question, 300);
    options(e.options);
    unique(array(e.escape));
    unique(array(e.stop));
    for (const id of [...e.escape, ...e.stop])
      if (!e.options.some((o) => o.id === id)) fail('SCHEMA_INVALID');
    if (e.stop.some((id) => e.escape.includes(id))) fail('SCHEMA_INVALID');
    const ids = [];
    for (const constraint of array(e.constraints)) {
      closed(constraint, ['id', 'value', 'evidence']);
      ids.push(match(constraint.id, ID));
      string(constraint.value);
      string(constraint.evidence);
    }
    unique(ids);
    if (e.lineage !== null) {
      closed(e.lineage, ['previousDigest', 'evidence']);
      match(e.lineage.previousDigest, HASH);
      string(e.lineage.evidence);
    }
  }
  unique(origins);
}
function payloadSchema(a, p) {
  if (WRITERS.includes(a.site)) fail('WRITER_OUTPUT_FORBIDDEN');
  if (SCORERS.includes(a.site)) {
    closed(p, ['scores']);
    // Semantic score validation belongs to the existing classifier on accept. Bad payloads
    // must reach its bounded retry rather than become an integrity/transport failure.
    array(p.scores);
    return;
  }
  // A reported weakness never gets here: `write-findings` stores the stop instead.
  if (!object(p) || p.existingWeakness !== null) fail('SCHEMA_INVALID');
  if (a.site === 'flat-context') {
    closed(p, ['context', 'unresolved', 'existingWeakness']);
    strings(p.context);
    strings(p.unresolved);
    return;
  }
  if (a.site === 'flat-clarify') {
    closed(p, ['findings', 'queue', 'continuation', 'outcome', 'existingWeakness']);
    findings(p.findings);
    queueSchema(p.queue);
    closed(p.continuation, ['applies', 'draftable', 'triggerInputs']);
    bool(p.continuation.applies);
    bool(p.continuation.draftable);
    const triggers = [];
    for (const trigger of array(p.continuation.triggerInputs)) {
      closed(trigger, ['kind', 'evidence']);
      triggers.push(
        choice(trigger.kind, [
          'material-expansion',
          'exhausted-allowance',
          'no-progress-review',
          'unknown-history',
          'missing-association',
        ]),
      );
      string(trigger.evidence);
    }
    unique(triggers);
    if (
      p.continuation.applies !== triggers.length > 0 ||
      (triggers.includes('missing-association') && p.continuation.draftable)
    )
      fail('SCHEMA_INVALID');
    choice(p.outcome, ['complete', 'blocked']);
    return;
  }
  if (a.site === 'flat-seal-queue') {
    closed(p, ['findings', 'queue', 'ladder', 'existingWeakness']);
    findings(p.findings);
    queueSchema(p.queue);
    choice(p.ladder, ['none', 'scoped', 'full']);
    if (a.phase === 'deep-queue' && p.ladder !== 'none') fail('SCHEMA_INVALID');
    return;
  }
  const specialist = Object.values(SPECIALIST_SITES).includes(a.site);
  closed(
    p,
    [
      'findings',
      'outcome',
      'existingWeakness',
      ...(specialist ? [] : ['specialists']),
      ...(a.phase === 'continuation' && !specialist ? ['recommendation'] : []),
    ],
    ['checkedScope'],
  );
  findings(p.findings);
  if (p.checkedScope !== undefined || !p.findings.length) string(p.checkedScope);
  choice(p.outcome, ['complete', 'blocked']);
  if (!specialist) roster(p.specialists);
  if (a.phase === 'continuation' && !specialist)
    choice(p.recommendation, ['continue', 'owner-decision', 'stop']);
}
function inputIdentity(s) {
  return s.plan
    ? { plan: s.plan }
    : { baseOid: s.binding.baseOid, issueFingerprint: s.binding.issueFingerprint };
}
function envelope(s, a, payload) {
  return { schemaVersion: 1, binding: s.binding, assignment: a, input: s.pending.input, payload };
}
function verifyEnvelope(s, a, e) {
  closed(e, ['schemaVersion', 'binding', 'assignment', 'input', 'payload']);
  if (
    e.schemaVersion !== 1 ||
    !equal(e.binding, s.binding) ||
    !equal(e.assignment, a) ||
    !equal(e.input, s.pending.input)
  )
    fail('ARTIFACT_IDENTITY');
  if (SCORERS.includes(a.site)) return;
  // `stopped` without the stop in the pass record is no result.
  if (e.payload === STOPPED) fail('ARTIFACT_IDENTITY');
  if (a.site === WEAKNESS_CHECK) {
    if (![CHECKED, QUOTE_REFUSED].includes(e.payload)) fail('ARTIFACT_IDENTITY');
  } else payloadSchema(a, e.payload);
}

const FAMILIES = {
  'S-CLR': 'clarification',
  'S-RUL': 'clarification',
  'S-BAT': 'batch',
  'S-DEC': 'deep-review',
  'S-RRL': 'deep-review',
};
// Only sites reachable from unattended plan/review are applicable here. Unknown sites remain
// blockers; the native/autopilot table's other workflow approvals cannot authorize this route.
const FIXED_SITES = ['S-DPR', 'S-PUB', 'S-DASM'];
const BLOCKER_SITES = ['S-REV', 'S-RTR', 'S-JDG', 'S-GATE', 'S-NUM', 'S-IMPL', 'S-SPLT'];
function canonicalInputs(e) {
  // Labels, question wording, order, caller site and the current blob are presentation.
  // Stable option/constraint IDs carry semantic inputs; a renamed family keeps its first origin.
  return digest(
    JSON.stringify({
      options: e.options.map((o) => o.id).sort(),
      escape: [...e.escape].sort(),
      stop: [...e.stop].sort(),
      constraints: e.constraints
        .map(({ id, value }) => ({ id, value }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    }),
  );
}
function seal(s, payload) {
  if (s.queue) fail('QUEUE_ALREADY_SEALED');
  s.queueCount += 1;
  if (s.queueCount > s.budget + 4) fail('SCHEDULE_BOUND');
  const indices = [];
  for (const item of payload.queue) {
    const family = FAMILIES[item.site];
    const fingerprint = canonicalInputs(item);
    const history = s.entries.filter((e) => e.origin === item.origin);
    const same = history.find((e) => e.fingerprint === fingerprint);
    if (same) {
      indices.push(s.entries.indexOf(same));
      continue;
    }
    const previous = history.at(-1);
    const lineageValid =
      !previous ||
      (item.lineage?.previousDigest === previous.fingerprint &&
        payload.findings.some((f) => f.evidence === item.lineage.evidence));
    const originalFamily = previous?.family ?? family ?? 'unknown';
    const entry = {
      key: digest(JSON.stringify([originalFamily, item.origin, fingerprint])),
      family: originalFamily,
      origin: item.origin,
      fingerprint,
      item,
      scoreAttempts: 0,
      tieAttempts: 0,
      scores: null,
      tied: null,
      result: null,
    };
    if (!lineageValid) entry.result = { outcome: 'blocker', blocker: 'ambiguous-lineage' };
    else if (FIXED_SITES.includes(item.site)) entry.result = { outcome: 'fixed', site: item.site };
    else if (BLOCKER_SITES.includes(item.site))
      entry.result = { outcome: 'blocker', blocker: 'site-blocker' };
    else if (!family) entry.result = { outcome: 'blocker', blocker: 'unknown-question' };
    else if (!item.options.some((o) => !item.escape.includes(o.id)))
      entry.result = { outcome: 'blocker', blocker: 'optionless' };
    else if (!s.scored) entry.result = { outcome: 'blocker', blocker: 'owner-decision' };
    const index = s.entries.push(entry) - 1;
    indices.push(index);
  }
  s.queueItems += payload.queue.length;
  s.queue = {
    indices,
    cursor: 0,
    phase: s.phase,
    acceptedBefore: s.entries.filter((e) => e.result?.outcome === 'decided').length,
  };
  s.ladder = payload.ladder ?? 'none';
}
function finishQueue(s) {
  const q = s.queue;
  if (q.phase === 'clarification') {
    const decided =
      s.entries.filter((e) => e.result?.outcome === 'decided').length - q.acceptedBefore;
    s.queue = null;
    if (s.scored && decided > 0) {
      s.phase = 'clarification';
      return;
    }
    s.phase = s.continuation?.applies ? 'continuation' : 'draft';
    if (!s.continuation?.applies && s.continuation && !s.continuation.draftable)
      stop(s, 'UNDRAFTABLE');
  } else {
    s.phase =
      q.phase === 'batch-first'
        ? 'batch-first-integration'
        : q.phase === 'batch-second'
          ? 'batch-second-integration'
          : 'finish';
    s.queue = null;
  }
}
function consume(s, entry, result) {
  if (entry.result) fail('DECISION_ALREADY_CONSUMED');
  entry.result = result;
  if (result.outcome === 'blocker') block(s, result.blocker);
  s.queue.cursor += 1;
}
function nextAction(s) {
  if (['complete', 'stopped'].includes(s.phase) || s.pending) return null;
  for (;;) {
    if (s.phase === 'draft' && s.continuation && !s.continuation.draftable) {
      stop(s, 'UNDRAFTABLE');
      return null;
    }
    if (s.group) {
      if (s.group.cursor < s.group.roster.length)
        return assignment(s, SPECIALIST_SITES[s.group.roster[s.group.cursor]]);
      s.group = null;
      s.phase = AFTER[s.phase];
      if (s.phase === 'draft' && s.continuation && !s.continuation.draftable) {
        stop(s, 'UNDRAFTABLE');
        return null;
      }
      continue;
    }
    if (s.queue) {
      if (s.queue.cursor === s.queue.indices.length) {
        finishQueue(s);
        if (s.phase === 'stopped') return null;
        continue;
      }
      const index = s.queue.indices[s.queue.cursor],
        entry = s.entries[index];
      if (entry.result) {
        if (entry.result.outcome === 'blocker') block(s, entry.result.blocker);
        s.queue.cursor += 1;
        continue;
      }
      if (remaining(s) === 0) {
        consume(s, entry, { outcome: 'blocker', blocker: 'decision-cap' });
        continue;
      }
      if (entry.tied) return assignment(s, 'flat-tie-rescore', index, entry.tieAttempts + 1);
      return assignment(s, 'flat-score', index, entry.scoreAttempts + 1);
    }
    if (!s.scored && s.phase === 'batch-first') {
      s.phase = 'deep-normalize';
      continue;
    }
    if (['ladder-first', 'ladder-second'].includes(s.phase) && s.ladder === 'none') {
      s.phase = s.phase === 'ladder-first' ? 'batch-second' : 'residual';
      continue;
    }
    if (s.phase === 'complete') return null;
    if (s.phase === 'clarification') {
      if (s.clarificationRound >= s.budget + 1) fail('SCHEDULE_BOUND');
      return assignment(s, ROLES[s.phase], null, s.clarificationRound + 1);
    }
    if (s.phase === 'weakness-check') return assignment(s, WEAKNESS_CHECK, null, s.weaknessAttempt);
    return assignment(s);
  }
}
function advance(s, a, payload, aborted) {
  if (SCORERS.includes(a.site)) {
    const e = s.entries[a.itemIndex];
    const tie = a.site === 'flat-tie-rescore';
    if (aborted) {
      consume(s, e, { outcome: 'blocker', blocker: 'scoring-failure' });
      return;
    }
    const label = (id) => e.item.options.find((o) => o.id === id).label;
    try {
      payloadSchema(a, payload);
      const decision = {
        site: e.item.site,
        question: e.item.question,
        options: e.item.options.map((o) => o.label),
        escape: e.item.escape.map(label),
        stop: e.item.stop.map(label),
        scores: tie ? e.scores : payload.scores,
        ...(tie ? { tieScores: payload.scores } : {}),
      };
      const result = classifyDecision(decision, remaining(s));
      if (result.outcome === 'tie') {
        e.scores = payload.scores;
        e.tied = result.tied;
        return;
      }
      consume(s, e, result.outcome === 'decided' ? { ...result, record: decision } : result);
    } catch (error) {
      const retryable = tie
        ? error.code === 'DUPLICATE_RESCORE'
        : ['INVALID_SCORE', 'ESCAPE_SCORED', 'INVALID_INPUT', 'SCHEMA_INVALID'].includes(
            error.code,
          );
      if (retryable && (tie ? e.tieAttempts : e.scoreAttempts) < 2) return;
      consume(s, e, {
        outcome: 'blocker',
        blocker:
          tie && error.code === 'DUPLICATE_RESCORE' ? 'duplicate-rescore' : 'scoring-failure',
      });
    }
    return;
  }
  if (a.site === WEAKNESS_CHECK) {
    if (!aborted && payload === CHECKED) s.phase = 'complete';
    else if (s.weaknessAttempt === 1) s.weaknessAttempt = 2;
    else stop(s, 'WEAKNESS_CHECK_UNAVAILABLE');
    return;
  }
  if (aborted) {
    block(s, s.scored ? 'scored-judgment-unavailable' : 'judgment-unavailable');
    if (!JUDGMENTS.includes(s.phase) || WRITERS.includes(a.site)) {
      stop(s, 'LEAF_ABORT');
      return;
    }
    if (Object.values(SPECIALIST_SITES).includes(a.site)) {
      s.group.cursor += 1;
      return;
    }
    s.phase = AFTER[s.phase];
    return;
  }
  if (Object.values(SPECIALIST_SITES).includes(a.site)) {
    if (payload.outcome === 'blocked') block(s, 'specialist-blocked');
    s.group.cursor += 1;
    return;
  }
  if (a.site === 'flat-clarify') {
    s.clarificationRound += 1;
    s.continuation = payload.continuation;
    if (payload.outcome === 'blocked') block(s, 'clarification-blocked');
    seal(s, payload);
    return;
  }
  if (a.site === 'flat-seal-queue') {
    if (
      s.phase === 'batch-second' &&
      payload.queue.some(
        (e) =>
          s.entries.some((old) => old.origin === e.origin) ||
          !payload.findings.some(
            (f) => f.id === e.origin && (f.severity === 'critical' || marksNewDependency(f)),
          ),
      )
    )
      fail('SECOND_BATCH_SCOPE');
    seal(s, payload);
    return;
  }
  if (JUDGMENTS.includes(s.phase)) {
    if (payload.outcome === 'blocked') block(s, 'judgment-blocked');
    if (s.phase === 'continuation') {
      if (payload.recommendation === 'stop') {
        stop(s, 'APPROACH_STOP');
        return;
      }
      if (payload.recommendation === 'owner-decision' || s.continuationAuthority !== 'continue') {
        if (s.continuationAuthority === 'stop') {
          stop(s, 'APPROACH_STOP');
          return;
        }
        block(s, 'continuation-owner-decision');
      }
    }
    s.group = {
      roster: SPECIALISTS.filter((role) => payload.specialists.includes(role)),
      cursor: 0,
    };
    return;
  }
  s.phase = AFTER[s.phase];
}

async function openCheckpoint(c, input) {
  const { p, candidate, trustedPath } = await verifiedPass(c, input);
  const executionRoot = absolute(input.executionRoot),
    planningRoot = absolute(input.planningRoot);
  if ((await realpath(executionRoot)) !== executionRoot) fail('UNSAFE_IDENTITY');
  await requireToplevel(c, executionRoot, 'executionRoot');
  if ((await commonDir(c, executionRoot)) !== c.common) fail('UNSAFE_IDENTITY');
  relativeToRoot(executionRoot, planningRoot);
  await assertDirectoryChain(executionRoot, planningRoot, { allowMissing: true });
  const configured = path.resolve(executionRoot, p.collection.planDir);
  if (configured !== planningRoot) fail('PASS_IDENTITY');
  bool(input.scored);
  integer(input.budget, 0, DECISION_CAP);
  if (!input.scored && input.budget !== 0) fail('INVALID_INPUT');
  choice(input.continuationAuthority, ['continue', 'record-blocker', 'stop']);
  choice(input.language, REPORT_LANGUAGES);
  choice(input.invocationPrefix, INVOCATION_PREFIXES);
  const s = {
    schemaVersion: 1,
    binding: {
      runtimeRoot: c.cwd,
      executionRoot,
      planningRoot,
      commonDirectory: c.common,
      passId: input.passId,
      issue: input.issue,
      delegationRoute: 't3-delegate',
      baseOid: p.collection.result.baseOid,
      issueFingerprint: candidate.fingerprint,
      language: input.language,
      invocationPrefix: input.invocationPrefix,
    },
    acquiredAt: p.acquiredAt,
    owner: { pid: p.pid, pidStartTime: p.pidStartTime, hostname: p.hostname },
    trustedRef: (await file(trustedPath, c.cwd, c)).ref,
    baseline: null,
    plan: null,
    scored: input.scored,
    budget: input.budget,
    continuationAuthority: input.continuationAuthority,
    phase: 'context',
    clarificationRound: 0,
    continuation: null,
    pending: null,
    entries: [],
    queue: null,
    queueCount: 0,
    queueItems: 0,
    group: null,
    ladder: 'none',
    blockers: [],
    artifacts: [],
    dispatches: 0,
    specialistDispatches: 0,
    weaknessAttempt: 1,
    stopCode: null,
    taskIds: [],
  };
  s.baseline = await snapshot(c, s);
  if (s.baseline.head !== s.binding.baseOid) fail('PASS_IDENTITY');
  await ensure(c, c.directory);
  if ((await readdir(c.directory)).length !== 0) fail('CHECKPOINT_EXISTS');
  await create(c, c.checkpoint, json(s), 'CHECKPOINT_EXISTS');
  return project(s);
}
async function reserve(c, s) {
  if (s.phase === 'stopped') return project(s);
  await verifyIdentity(c, s);
  const a = nextAction(s);
  if (!a) return project(s);
  s.dispatches += 1;
  if (Object.values(SPECIALIST_SITES).includes(a.site)) s.specialistDispatches += 1;
  if (a.site === 'flat-score') s.entries[a.itemIndex].scoreAttempts += 1;
  if (a.site === 'flat-tie-rescore') s.entries[a.itemIndex].tieAttempts += 1;
  s.pending = {
    assignment: a,
    taskId: null,
    input: inputIdentity(s),
    artifact: null,
    unrecordedWeakness: false,
  };
  if (a.site === 'flat-tie-rescore') {
    const entry = s.entries[a.itemIndex];
    const name = assignmentName(a).replace('.json', '-input.json');
    const payload = {
      options: entry.tied.map((label) => entry.item.options.find((o) => o.label === label)),
    };
    const target = path.join(c.directory, name);
    await create(c, target, json(envelope(s, a, payload)));
    s.artifacts.push({ name, ref: (await file(target, c.cwd, c)).ref });
  }
  return project(s, a);
}
// Records one outcome of the planning check and returns the fixed payload that stands for it.
async function recordCheck(c, s, check) {
  const { runtimeRoot, passId, issue, language, invocationPrefix } = s.binding;
  const record = () =>
    issueBuddy(
      'planning-check-record',
      { cwd: runtimeRoot, passId, issue, language, invocationPrefix, ...check },
      c.options,
    );
  const recorded = await record();
  // The stop stands without its report; one repeated call may complete it.
  if (check.outcome === 'found' && recorded.ok && recorded.data.reportPath === null) await record();
  if (recorded.ok) return recorded.data.state === 'stopped' ? STOPPED : CHECKED;
  // A stop that is not stored must not let the schedule go on; a check result may be written again.
  if (check.outcome === 'found') fail('SECURITY_STOP_NOT_STORED');
  if (recorded.error.code !== 'PLANNING_QUOTE_REFUSED') fail('CHECK_NOT_RECORDED');
  return QUOTE_REFUSED;
}
async function recordWeaknessOutcome(c, s, a, outcome) {
  const { executionRoot } = s.binding;
  const result = await recordCheck(c, s, {
    ...outcome,
    executionRoot,
    planFile: relativeToRoot(executionRoot, s.plan.path),
    blobOid: s.plan.blobOid,
  });
  return result === QUOTE_REFUSED && a.attempt === 2
    ? recordCheck(c, s, { outcome: 'found', finding: outcome.finding })
    : result;
}
// Whether the pass record holds the passed check of exactly the bound plan.
async function checkPassed(c, s) {
  const { p } = await verifiedPass(c, s.binding);
  const { state } = planningCheckState(p, s.binding.issue, {
    planFile: relativeToRoot(s.binding.executionRoot, s.plan.path),
    blobOid: s.plan.blobOid,
  });
  return state === 'clear';
}
async function writeFindings(c, s, input, read) {
  const finding = stoppingFinding(input.assignment, input.payload);
  if (s.phase === 'stopped' && !finding) fail('PASS_STOPPED');
  const p = s.pending;
  validateAssignment(input.assignment);
  if (!p || !equal(input.assignment, p.assignment)) fail('ASSIGNMENT_IDENTITY');
  if (WRITERS.includes(p.assignment.site)) fail('WRITER_OUTPUT_FORBIDDEN');
  if (finding) {
    // The stop comes before every check of the leaf's environment and also from a late leaf.
    const payload = await recordCheck(c, s, { outcome: 'found', finding });
    return p.artifact ? project(s) : storeResult(c, s, payload);
  }
  const check = p.assignment.site === WEAKNESS_CHECK;
  // A reported weakness without a valid finding is marked, never dropped, also after a stored
  // result: only a valid finding resolves the mark, and `accept` ends the pass on one that is left.
  const resolves = check && input.payload?.outcome === 'named';
  if (invalidFinding(p.assignment, input.payload) || (p.unrecordedWeakness && !resolves)) {
    p.unrecordedWeakness = true;
    await save(c, s, read);
    fail('INVALID_FINDING');
  }
  if (p.artifact) fail('ARTIFACT_EXISTS');
  await verifyIdentity(c, s);
  if (check) {
    if (!weaknessOutcomeValid(input.payload)) fail('SCHEMA_INVALID');
    const result = await recordWeaknessOutcome(c, s, p.assignment, input.payload);
    p.unrecordedWeakness = false;
    return storeResult(c, s, result);
  }
  if (!SCORERS.includes(p.assignment.site)) payloadSchema(p.assignment, input.payload);
  return storeResult(c, s, input.payload);
}
async function storeResult(c, s, payload) {
  const p = s.pending;
  const name = assignmentName(p.assignment),
    target = path.join(c.directory, name);
  const bytes = json(envelope(s, p.assignment, payload));
  if (Buffer.byteLength(bytes) > MAX_INPUT_BYTES) fail('SCHEMA_INVALID');
  await create(c, target, bytes);
  const ref = (await file(target, c.cwd, c)).ref;
  p.artifact = { name, ref };
  s.artifacts.push(p.artifact);
  return project(s);
}
async function readAssignment(c, s, input) {
  validateAssignment(input.assignment);
  const a = s.pending?.assignment;
  if (!a || !equal(input.assignment, a) || s.phase === 'stopped') fail('ASSIGNMENT_IDENTITY');
  await verifyIdentity(c, s);
  if (a.site === 'flat-tie-rescore') {
    const name = assignmentName(a).replace('.json', '-input.json');
    const bound = s.artifacts.find((artifact) => artifact.name === name);
    const { value, ref } = await readJson(c, path.join(c.directory, name));
    if (
      !bound ||
      !equal(ref, bound.ref) ||
      !equal(value.binding, s.binding) ||
      !equal(value.assignment, a) ||
      !equal(value.input, s.pending.input)
    )
      fail('ARTIFACT_IDENTITY');
    return value.payload;
  }
  if (a.site === 'flat-score') {
    const { question, options: choices, escape, constraints } = s.entries[a.itemIndex].item;
    return { question, options: choices, escape, constraints };
  }
  const writer = WRITERS.includes(a.site);
  const integrates = writer || ['flat-clarify', 'flat-seal-queue'].includes(a.site);
  const artifacts = s.artifacts
    .filter(
      ({ name }) =>
        (integrates ||
          (a.phase === 'continuation' && name.startsWith('clarification-flat-clarify-'))) &&
        !name.includes('-flat-score-') &&
        !name.includes('-flat-tie-rescore-') &&
        name !== assignmentName(a),
    )
    .map(({ name, ref }) => ({ path: path.join(c.directory, name), ...ref }));
  return {
    plan: s.plan,
    artifacts,
    // A leaf that can report a weakness judges against the issue text whether it is described.
    ...(writer
      ? {}
      : {
          trustedText: {
            path: trustedPathOf(s.binding.runtimeRoot, s.binding.issue),
            ...s.trustedRef,
          },
        }),
    ...(integrates
      ? {
          decisions: s.entries.map(({ origin, fingerprint, item, result }) => ({
            origin,
            fingerprint,
            site: item.site,
            question: item.question,
            options: item.options,
            result:
              result?.outcome === 'decided' && !writer
                ? { outcome: 'decided', winner: result.winner.label }
                : result,
          })),
          blockers: s.blockers,
        }
      : {}),
    ...(a.phase.startsWith('ladder-') ? { ladder: s.ladder } : {}),
  };
}
// The last line of a leaf that saw a weakness and could not record it.
const WEAKNESS_NOT_RECORDED = 'ABORT: WEAKNESS_NOT_RECORDED';
function terminalLine(value) {
  return value === 'DONE' || (typeof value === 'string' && TERMINAL.test(value));
}
// Ends the schedule for a security stop in the pass record. Only the proven end of the bound task
// releases the pending dispatch; `close` needs the join of every other one.
function endForSecurityStop(s, { taskId, transport, terminal }) {
  const joined =
    taskId !== undefined &&
    s.pending?.taskId === taskId &&
    transport === 'completed' &&
    terminalLine(terminal);
  stop(s, SECURITY_STOP, { retainPending: !joined });
  return project(s);
}
async function storedPayload(c, s) {
  const { assignment: a, artifact: bound } = s.pending;
  const artifact = await readJson(c, path.join(c.directory, bound.name));
  if (!equal(artifact.ref, bound.ref)) fail('ARTIFACT_CHANGED');
  verifyEnvelope(s, a, artifact.value);
  return artifact.value.payload;
}
async function accept(c, s, input) {
  const p = s.pending;
  if (!p || p.taskId === null || p.taskId !== input.taskId) fail('WAKE_IDENTITY');
  choice(input.transport, ['completed', 'declined', 'unavailable', 'ambiguous']);
  const joined = input.transport === 'completed' && terminalLine(input.terminal);
  // A weakness that its leaf could not record outranks every result, a passed check included.
  const unrecorded =
    p.unrecordedWeakness ||
    (input.transport === 'completed' && input.terminal === WEAKNESS_NOT_RECORDED);
  if (unrecorded && s.phase !== 'stopped') {
    stop(s, 'SECURITY_STOP_NOT_STORED', { retainPending: !joined });
    return project(s);
  }
  if (s.phase === 'stopped') {
    if (joined) s.pending = null;
    return project(s);
  }
  if (input.transport !== 'completed') {
    stop(s, input.transport === 'ambiguous' ? 'AMBIGUOUS_COMPLETION' : 'TRANSPORT_UNAVAILABLE', {
      retainPending: true,
    });
    return project(s);
  }
  if (!terminalLine(input.terminal)) {
    stop(s, 'AMBIGUOUS_COMPLETION', { retainPending: true });
    return project(s);
  }
  // A passed check in the pass record counts also when its joined leaf returns `ABORT`. Without a
  // proven end the leaf could still report a weakness, so the stops above come first.
  if (
    p.assignment.site === WEAKNESS_CHECK &&
    p.artifact &&
    (await storedPayload(c, s)) === CHECKED
  ) {
    await verifyIdentity(c, s);
    if (!(await checkPassed(c, s))) fail('PASS_IDENTITY');
    advance(s, p.assignment, CHECKED, false);
    s.pending = null;
    return project(s);
  }
  const a = p.assignment,
    writer = WRITERS.includes(a.site),
    // A check without a stored outcome is a failed attempt, whatever its last line says.
    aborted = input.terminal !== 'DONE' || (a.site === WEAKNESS_CHECK && !p.artifact);
  if (writer && aborted) {
    stop(s, 'WRITER_ABORT');
    return project(s);
  }
  const planBefore = s.plan?.sha256;
  await verifyIdentity(c, s, { writer: writer && !aborted });
  // Queue readers cannot classify changes that have not happened. Without a verified
  // section-level delta classification, a changed plan is an uncertain floor hit.
  if (
    ['batch-first-integration', 'batch-second-integration'].includes(a.phase) &&
    s.plan.sha256 !== planBefore
  )
    s.ladder = 'full';
  let payload = null;
  if (writer && p.artifact) fail('WRITER_OUTPUT_FORBIDDEN');
  if (!writer && !aborted) {
    if (!p.artifact) fail('ARTIFACT_MISSING');
    payload = await storedPayload(c, s);
  }
  // Consumption, classifier result, queue cursor and derived budget share this one checkpoint CAS.
  advance(s, a, payload, aborted);
  s.pending = null;
  return project(s);
}

async function cleanup(c, s) {
  const survivors = [];
  const expected = new Map(s.artifacts.map((e) => [e.name, e.ref]));
  for (const name of (await readdir(c.directory)).sort()) {
    if (['checkpoint.json', 'checkpoint.lock'].includes(name)) continue;
    const target = path.join(c.directory, name);
    if (!expected.has(name)) {
      survivors.push(c.directory);
      continue;
    }
    try {
      const read = await readJson(c, target);
      if (
        !expected.has(name) ||
        !equal(read.ref, expected.get(name)) ||
        !equal(read.value.binding, s.binding)
      ) {
        survivors.push(target);
        continue;
      }
      await guardedUnlink(c, target);
    } catch {
      survivors.push(target);
    }
  }
  // The bounded report names the issue directory if many artifacts survive; never truncate
  // a list and thereby imply cleanup of the unreported tail.
  return survivors.length > 16 ? [c.directory] : survivors;
}
async function closeCheckpoint(c, input, pruning) {
  const { s, read } = await load(c, input, { verifyArtifacts: false, cleanup: true });
  if (pruning) {
    if (input.acquiredAt !== s.acquiredAt) fail('CHECKPOINT_CHANGED');
    if (input.confirmStale === true) {
      const now = (c.options.clock ?? (() => Date.now()))();
      if (Number(now) - Date.parse(s.acquiredAt) <= STALE_AFTER_MS) fail('PRUNE_PROOF_REFUSED');
    } else if (
      input.proof !== 'process-dead' ||
      claimLiveness(s.owner, localHost(c.options.claimDeps), c.options.claimDeps) !== 'dead'
    )
      fail('PRUNE_PROOF_REFUSED');
  }
  if (s.pending) {
    // Process death alone does not establish that a remote worker has stopped. Without a
    // transport join/cancellation, keep the checkpoint and all inputs it could still consume.
    if (!input.join) return { closed: false, survivors: [c.directory] };
    closed(input.join, ['taskId', 'transport', 'terminal']);
    if (input.join.taskId !== s.pending.taskId) fail('WAKE_IDENTITY');
    choice(input.join.transport, ['completed', 'cancelled', 'declined', 'unavailable']);
    if (input.join.transport === 'unavailable') {
      if (input.join.terminal !== null) fail('WAKE_IDENTITY');
      return { closed: false, survivors: [c.directory] };
    }
    if (input.join.transport === 'completed') {
      if (s.pending.taskId === null || !terminalLine(input.join.terminal)) fail('WAKE_IDENTITY');
    } else if (
      input.join.terminal !== null ||
      (input.join.transport === 'declined') !== (s.pending.taskId === null)
    )
      fail('WAKE_IDENTITY');
    // An unrecorded weakness that no `accept` has seen stops the schedule instead of closing it
    // cleanly; the stopped one can be closed. `prune` cleans up after a session that is over.
    if (
      !pruning &&
      s.phase !== 'stopped' &&
      (s.pending.unrecordedWeakness || input.join.terminal === WEAKNESS_NOT_RECORDED)
    ) {
      stop(s, 'SECURITY_STOP_NOT_STORED', { retainPending: true });
      await save(c, s, read);
      fail('SECURITY_STOP_NOT_STORED');
    }
  }
  const survivors = await cleanup(c, s);
  if (survivors.length) return { closed: false, survivors };
  const current = await readJson(c, c.checkpoint);
  if (!current.bytes.equals(read.bytes) || !equal(current.ref, read.ref))
    fail('CHECKPOINT_CHANGED');
  await guardedUnlink(c, c.checkpoint);
  return { closed: true, survivors: [] };
}

export function errorEnvelope(operation, error) {
  // Never echo thrown filesystem paths, parser text, classifier reasons or worker values.
  const code =
    error instanceof FlatPlanningError
      ? error.code
      : error?.name === 'RuntimeStateError'
        ? 'RUNTIME_GUARD_REFUSED'
        : 'INTEGRITY_FAILURE';
  return {
    ok: false,
    operation: FLAT_OPERATIONS.includes(operation) ? operation : null,
    error: { code, message: code },
  };
}
export async function executeOperation(operation, input, options = {}) {
  let c,
    locked = false,
    lockRef,
    loaded;
  try {
    choice(operation, FLAT_OPERATIONS);
    const required = operation === 'prune' ? ['acquiredAt'] : INPUT_KEYS[operation];
    closed(
      input,
      [...BASE_KEYS, ...required],
      operation === 'prune'
        ? ['proof', 'confirmStale', 'join']
        : operation === 'close'
          ? ['join']
          : [],
    );
    match(input.passId, PASS_ID);
    integer(input.issue, 1);
    absolute(input.runtimeRoot);
    c = await contextFor(input, options);
    if (operation === 'open')
      return { ok: true, operation, result: await openCheckpoint(c, input) };
    await ensure(c, c.directory);
    // No stale-lock replay. A crash between reservation and binding remains uncertain.
    // Prune alone may remove that lock after re-proving the owning session dead/stale.
    if (operation === 'prune') {
      const { s } = await load(c, input, { verifyArtifacts: false, cleanup: true });
      if (input.acquiredAt !== s.acquiredAt) fail('PRUNE_PROOF_REFUSED');
      const stale =
        input.confirmStale === true &&
        Number((options.clock ?? Date.now)()) - Date.parse(s.acquiredAt) > STALE_AFTER_MS;
      const dead =
        input.proof === 'process-dead' &&
        claimLiveness(s.owner, localHost(options.claimDeps), options.claimDeps) === 'dead';
      if (!stale && !dead) fail('PRUNE_PROOF_REFUSED');
      try {
        const held = await readJson(c, c.lock);
        closed(held.value, ['passId', 'issue', 'pid', 'pidStartTime', 'hostname']);
        if (held.value.passId !== input.passId || held.value.issue !== input.issue)
          fail('LOCK_IDENTITY');
        if (claimLiveness(held.value, localHost(options.claimDeps), options.claimDeps) !== 'dead')
          fail('LOCKED');
        await guardedUnlink(c, c.lock);
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    await create(
      c,
      c.lock,
      json({
        passId: input.passId,
        issue: input.issue,
        pid: process.pid,
        pidStartTime: processStartTime(process.pid, options.claimDeps),
        hostname: localHost(options.claimDeps),
      }),
      'LOCKED',
    );
    locked = true;
    lockRef = (await file(c.lock, c.cwd, c)).ref;
    if (operation === 'close' || operation === 'prune') {
      const result = await closeCheckpoint(c, input, operation === 'prune');
      await guardedUnlink(c, c.lock);
      locked = false;
      if (result.closed) await guardedRmdir(c, c.directory);
      return { ok: true, operation, result };
    }
    // A recorded stop, and a finding that is about to become one, precede the check of the artifacts.
    const stopped = ['accept', 'next'].includes(operation) && (await securityStopped(c, input));
    const reported =
      operation === 'write-findings' && stoppingFinding(input.assignment, input.payload) !== null;
    loaded = await load(c, input, { verifyArtifacts: !stopped && !reported });
    const { s, read } = loaded;
    if (operation === 'read-assignment')
      return { ok: true, operation, result: await readAssignment(c, s, input) };
    let result;
    if (stopped) result = endForSecurityStop(s, input);
    else if (operation === 'next') result = await reserve(c, s);
    else if (operation === 'bind') {
      match(input.taskId, TASK_ID);
      if (!s.pending || s.pending.taskId !== null) fail('DISPATCH_ALREADY_BOUND');
      if (input.taskId.startsWith(T3_TASK_PREFIX)) match(input.taskId, T3_MCP_TASK_ID);
      if (s.taskIds.includes(input.taskId)) fail('TASK_REUSED');
      s.pending.taskId = input.taskId;
      s.taskIds.push(input.taskId);
      result = project(s);
    } else if (operation === 'write-findings') result = await writeFindings(c, s, input, read);
    else result = await accept(c, s, input);
    await save(c, s, read);
    return { ok: true, operation, result };
  } catch (error) {
    if (
      loaded &&
      ![
        'WAKE_IDENTITY',
        'DISPATCH_ALREADY_BOUND',
        'TASK_REUSED',
        'ASSIGNMENT_IDENTITY',
        'ARTIFACT_EXISTS',
        'WRITER_OUTPUT_FORBIDDEN',
        'SCHEMA_INVALID',
        'INVALID_FINDING',
        'CHECK_NOT_RECORDED',
      ].includes(error.code)
    ) {
      stop(loaded.s, 'INTEGRITY_FAILURE', { retainPending: true });
      try {
        await save(c, loaded.s, loaded.read);
      } catch {
        /* Never replace an unverified checkpoint. */
      }
    }
    return errorEnvelope(operation, error);
  } finally {
    if (locked) {
      try {
        if (!equal((await file(c.lock, c.cwd, c)).ref, lockRef)) fail('LOCK_IDENTITY');
        await guardedUnlink(c, c.lock);
      } catch {
        return errorEnvelope(operation, new FlatPlanningError('LOCK_CLEANUP_FAILED'));
      }
    }
  }
}
