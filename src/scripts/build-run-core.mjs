// Build-owned artifact transport. The caller remains the authority for gate judgments and user
// channel provenance; byte digests establish identity, never consent or substantive correctness.
import { createHash, randomBytes } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, readdir, readlink, realpath, unlink } from 'node:fs/promises';
import path from 'node:path';
import { constants as osConstants } from 'node:os';
import { resolveConfiguration } from './config-resolve-core.mjs';
import {
  PROTECTED_VALIDATION_PROTOCOL,
  ProtectedValidationError,
  equalValidation,
  validateBootstrap,
  validateExportManifest,
  validateRemoteRequirement,
} from './protected-validation-protocol.mjs';
import {
  verifyProtectedBootstrap,
  verifyProtectedResult,
  projectSource,
  protectedValidationRoot,
  parseValidationJSON,
  safeValidationRead,
} from './protected-validation-core.mjs';
import { splitRevParseOutput, unignoredProbes } from './runtime-state-guard.mjs';
import {
  REUSE_BRANCH_SOURCES,
  ReuseFactsError,
  creatableBranch,
  deriveReuseFacts,
} from './worktree-reuse-facts-core.mjs';

export const BUILD_RUN_VERSION = 1;
export const MAX_DISPATCH_BYTES = 8 * 1024;
export const MAX_CONTROL_BYTES = 16 * 1024;
// Shared budget: retain-evidence input, retained-directory inventory and obstruction bytes, and committed Git evidence.
export const MAX_RETAINED_EVIDENCE_BYTES = 1024 * 1024;
export const BUILD_RUN_OPERATIONS = Object.freeze([
  'create',
  'validate',
  'bind-agent',
  'authorize-execution',
  'transition-execution',
  'record-branch',
  'prepare-completion',
  'seal-delivery',
  'handoff',
  'record-return',
  'record-lane',
  'retain-evidence',
  'validation-await-admission',
  'validation-request',
  'validation-result',
  'checkpoint',
  'question',
  'reply',
  'resume',
  'receipt',
  'terminal',
  'verify-terminal',
  'continuation',
  'verify-continuation',
]);
export const REQUIRED_GATES = Object.freeze([
  'implementation',
  'documentation',
  'tests',
  'validation',
  'independent-review',
  'final-validation',
  'delivery',
  'plan-archival',
  'pilot-finalization',
  'cleanup',
  'completion',
]);
export const QUESTION_ORIGINS = Object.freeze([
  'delivery-choice',
  'residual-findings',
  'completion-recovery',
  'design-scope',
  'pr-review-publication',
]);
const COMMON = ['runtimeStateRoot', 'repositoryIdentity', 'runId', 'requestDigest'];
const COMPLETION_FIELDS = ['completionBasis', 'currentPlan'];
const COMPLETION_PROOF_FIELDS = [...COMPLETION_FIELDS, 'retainedFiles'];
const COMPLETION_OPERATIONS = [
  'checkpoint',
  'question',
  'reply',
  'resume',
  'validation-await-admission',
  'validation-request',
  'validation-result',
  'receipt',
];
const LANGUAGES = [
  'source',
  'documentation.user',
  'documentation.technical',
  'workflow',
  'forge',
  'git',
];
const DIGEST = /^sha256:[a-f0-9]{64}$/;
const OID = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/;
const ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/;
const READ = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0);
const WRITE =
  constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | (constants.O_NOFOLLOW ?? 0);

export class BuildRunError extends Error {
  constructor(code, message, options) {
    super(message, options);
    this.name = 'BuildRunError';
    this.code = code;
  }
}
function fail(code, message) {
  throw new BuildRunError(code, message);
}
function exact(value, required, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    fail('INVALID_PAYLOAD', 'expected object');
  if (
    required.some((key) => !Object.hasOwn(value, key)) ||
    Object.keys(value).some((key) => ![...required, ...optional].includes(key))
  ) {
    fail('INVALID_PAYLOAD', 'missing or unknown control field');
  }
}
function text(value, label = 'value') {
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    !value.isWellFormed() ||
    value.includes('\0')
  )
    fail('INVALID_PAYLOAD', `${label} must be nonempty well-formed text`);
  return value;
}
function one(value, values) {
  if (!values.includes(value)) fail('INVALID_PAYLOAD', 'unsupported control value');
  return value;
}
function identifier(value) {
  if (typeof value !== 'string' || !ID.test(value)) fail('INVALID_PAYLOAD', 'invalid identifier');
  return value;
}
function digest(value) {
  if (typeof value !== 'string' || !DIGEST.test(value)) fail('INVALID_PAYLOAD', 'invalid digest');
  return value;
}
function oid(value) {
  if (typeof value !== 'string' || !OID.test(value))
    fail('INVALID_PAYLOAD', 'invalid Git object identity');
  return value;
}
function strings(value) {
  if (!Array.isArray(value)) fail('INVALID_PAYLOAD', 'expected string array');
  value.forEach((item) => text(item));
  return value;
}
function absolute(value) {
  text(value);
  if (!path.isAbsolute(value) || path.normalize(value) !== value)
    fail('UNSAFE_PATH', 'expected canonical absolute path');
  return value;
}
function relative(value) {
  text(value);
  if (
    path.isAbsolute(value) ||
    value.split(/[\\/]/).some((part) => ['', '.', '..'].includes(part)) ||
    value.includes('\\')
  )
    fail('UNSAFE_PATH', 'unsafe relative path');
  return value;
}
export function contentDigest(value) {
  return `sha256:${createHash('sha256').update(value).digest('hex')}`;
}
export function encodeControl(value, maximum = MAX_CONTROL_BYTES) {
  const json = JSON.stringify(value);
  if (typeof json !== 'string' || !json.isWellFormed())
    fail('INVALID_PAYLOAD', 'invalid JSON record');
  const bytes = Buffer.from(`${json}\n`);
  if (bytes.length > maximum) fail('TOO_LARGE', `record exceeds ${maximum} UTF-8 bytes`);
  return bytes;
}
function inside(root, target) {
  return target === root || target.startsWith(`${root}${path.sep}`);
}
async function safeDirectory(target, allowMissing = false, missingFileAncestor = false) {
  absolute(target);
  let current = path.parse(target).root;
  for (const part of target.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (allowMissing && error.code === 'ENOENT') return null;
      throw error;
    }
    if (info.isSymbolicLink()) fail('UNSAFE_PATH', 'directory contains a symlink or non-directory');
    if (allowMissing && missingFileAncestor && info.isFile()) return null;
    if (!info.isDirectory()) fail('UNSAFE_PATH', 'directory contains a symlink or non-directory');
  }
  if ((await realpath(target)) !== target)
    fail('UNSAFE_PATH', 'directory is not physically canonical');
  return target;
}
async function safeRead(target, maximum = Infinity) {
  await safeDirectory(path.dirname(target));
  const before = await lstat(target);
  if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1)
    fail('UNSAFE_PATH', 'artifact must be a singly linked regular file');
  const handle = await open(target, READ);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.nlink !== 1)
      fail('UNSAFE_PATH', 'artifact identity changed');
    if (info.size > maximum) fail('TOO_LARGE', 'artifact exceeds byte limit');
    const bytes = await handle.readFile();
    const after = await handle.stat();
    const named = await lstat(target);
    if (bytes.length > maximum) fail('TOO_LARGE', 'artifact exceeds byte limit');
    if (
      info.size !== after.size ||
      info.mtimeMs !== after.mtimeMs ||
      info.ctimeMs !== after.ctimeMs ||
      named.ino !== info.ino ||
      named.dev !== info.dev
    )
      fail('CONTENT_DRIFT', 'artifact changed while reading');
    return bytes;
  } finally {
    await handle.close();
  }
}
async function jsonRead(target, maximum = MAX_CONTROL_BYTES) {
  const bytes = await safeRead(target, maximum);
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed retained JSON');
  }
}
async function exclusive(target, bytes) {
  await safeDirectory(path.dirname(target));
  let handle;
  try {
    handle = await open(target, WRITE, 0o600);
    await handle.writeFile(bytes);
    await handle.sync();
  } catch (cause) {
    if (cause.code === 'EEXIST') fail('COLLISION', 'immutable record already exists');
    throw cause;
  } finally {
    if (handle) await handle.close();
  }
}
async function ensureDirectory(target) {
  await safeDirectory(path.dirname(target));
  try {
    await mkdir(target, { mode: 0o700 });
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
  }
  await safeDirectory(target);
}
async function git(deps, cwd, args, allowed = [0], binary = false) {
  if (typeof deps.runner !== 'function') fail('INVALID_PAYLOAD', 'process runner is required');
  const result = await deps.runner({
    executable: 'git',
    args: ['-C', cwd, ...args],
    cwd,
    stdoutBuffer: binary,
  });
  if (result.error || !allowed.includes(result.status))
    fail('REPOSITORY_MISMATCH', 'Git identity or evidence check failed');
  if (!binary) return String(result.stdout).trim();
  // Return the runner's buffer as is; copy only other byte shapes, such as a Uint8Array.
  return Buffer.isBuffer(result.stdout) ? result.stdout : Buffer.from(result.stdout);
}
// `--path-format` applies to the questions after it, so a question that carries it comes after the
// path questions that do not.
const TOPLEVEL = ['--show-toplevel'];
const IS_BARE = ['--is-bare-repository'];
const COMMON_DIRECTORY = ['--path-format=absolute', '--git-common-dir'];
const HEAD_COMMIT = ['HEAD'];
// Asks all questions in one `rev-parse` and returns a reader for one answer. A failed call refuses
// here; only output that does not match the questions makes the reader ask the one it needs alone.
async function revisions(deps, root, questions) {
  const output = await git(deps, root, ['rev-parse', ...questions.flat()]);
  const values = splitRevParseOutput(output, questions.length);
  return async (question) =>
    values ? values[questions.indexOf(question)] : git(deps, root, ['rev-parse', ...question]);
}
// Proves the fixed runtime paths and the mutation target ignored with one `check-ignore`. A target
// outside the state directory is never passed to Git, which would fail the whole call; its refusal
// follows the verdict on the fixed paths. A failed call refuses; only unattributable output of a
// successful call asks for each path separately.
async function requireIgnored(deps, root, target) {
  const runtime = path.join(root, '.effective-flow');
  const fixed = ['.effective-flow/config.json', '.effective-flow/build-runs'];
  let contained;
  try {
    contained = inside(runtime, absolute(target));
  } catch {
    contained = false;
  }
  const probes = contained ? [...fixed, path.relative(root, target)] : fixed;
  const output = await git(deps, root, ['check-ignore', '--no-index', '--', ...probes]);
  const unignored = unignoredProbes(output, probes);
  const separately = (probe) => git(deps, root, ['check-ignore', '--no-index', '-q', '--', probe]);
  if (unignored === null) for (const probe of fixed) await separately(probe);
  else if (unignored.length !== 0)
    fail('REPOSITORY_MISMATCH', 'Git identity or evidence check failed');
  if (target === undefined) return;
  absolute(target);
  if (!inside(runtime, target))
    fail('UNSAFE_PATH', 'runtime mutation escapes verified state directory');
  if (unignored === null) await separately(path.relative(root, target));
}
async function runtimeGuard(input, deps, mutation, target) {
  const root = await safeDirectory(absolute(input.runtimeStateRoot));
  const identity = await safeDirectory(absolute(input.repositoryIdentity));
  const answer = await revisions(deps, root, [TOPLEVEL, IS_BARE, COMMON_DIRECTORY]);
  if (
    (await realpath(await answer(TOPLEVEL))) !== root ||
    (await realpath(await answer(COMMON_DIRECTORY))) !== identity
  )
    fail('REPOSITORY_MISMATCH', 'runtime root does not match repository');
  const records = await worktrees(deps, root);
  if (
    !records[0] ||
    (await realpath(records[0].root)) !== root ||
    records[0].bare ||
    (await answer(IS_BARE)) !== 'false'
  )
    fail('UNSAFE_RUNTIME_ROOT', 'runtime state must belong to the usable main worktree');
  if ((await git(deps, root, ['ls-files', '--', '.effective-flow/'])) !== '')
    fail('UNSAFE_RUNTIME_ROOT', 'runtime state is tracked');
  await requireIgnored(deps, root, target);
  const runtime = path.join(root, '.effective-flow');
  await safeDirectory(runtime);
  if (mutation) {
    const memory = await jsonRead(path.join(runtime, 'memory.json'), 1024 * 1024);
    if (memory?.runtimeMigration?.directory?.version !== 1)
      fail('MIGRATION_REQUIRED', 'runtime migration must complete before writes');
  }
  return { root, identity, runtime, namespace: path.join(runtime, 'build-runs') };
}
async function worktrees(deps, root) {
  const raw = await git(deps, root, ['worktree', 'list', '--porcelain', '-z'], [0], true);
  return raw
    .toString('utf8')
    .split('\0\0')
    .filter(Boolean)
    .map((block) => {
      const fields = block.split('\0').filter(Boolean);
      const roots = fields.filter((line) => line.startsWith('worktree '));
      if (roots.length !== 1 || !fields[0].startsWith('worktree '))
        fail('REPOSITORY_MISMATCH', 'invalid worktree registration');
      const branch = fields.find((line) => line.startsWith('branch '));
      return {
        root: roots[0].slice(9),
        branch: branch?.slice(18) ?? null,
        head: fields.find((line) => line.startsWith('HEAD '))?.slice(5),
        bare: fields.includes('bare'),
        detached: fields.includes('detached'),
        unusable: fields.some((line) => /^(locked|prunable)( |$)/.test(line)),
      };
    });
}
function executionShape(execution) {
  exact(execution, ['executionRoot', 'branch', 'head', 'origin', 'owner']);
  absolute(execution.executionRoot);
  oid(execution.head);
  if (execution.branch !== null) text(execution.branch);
  one(execution.origin, [
    'effective-flow-created',
    'current-checkout',
    'in-place',
    'harness-managed',
  ]);
  one(execution.owner, ['build']);
}
async function executionGuard(request, deps, expectedHead) {
  const execution = request.execution;
  executionShape(execution);
  const root = await safeDirectory(execution.executionRoot);
  const branch = await git(deps, root, ['branch', '--show-current']);
  const answer = await revisions(deps, root, [TOPLEVEL, COMMON_DIRECTORY, HEAD_COMMIT]);
  if (
    (await realpath(await answer(TOPLEVEL))) !== root ||
    (await realpath(await answer(COMMON_DIRECTORY))) !== request.repositoryIdentity ||
    branch !== (execution.branch ?? '')
  )
    fail('REPOSITORY_MISMATCH', 'execution checkout identity changed');
  const head = await answer(HEAD_COMMIT);
  const registration = (await worktrees(deps, root)).find((item) => item.root === root);
  if (
    !registration ||
    registration.bare ||
    registration.unusable ||
    registration.head !== head ||
    registration.branch !== execution.branch ||
    (execution.branch === null && (!registration.detached || head !== execution.head))
  )
    fail('REPOSITORY_MISMATCH', 'checkout registration does not match receipt');
  if (expectedHead !== undefined && head !== expectedHead)
    fail('CONTENT_DRIFT', 'checkout HEAD changed');
  return { root, head };
}
function artifactShape(ref) {
  exact(ref, ['root', 'path', 'digest']);
  absolute(ref.root);
  relative(ref.path);
  digest(ref.digest);
}
async function artifact(ref, allowedRoots, maximum = Infinity) {
  artifactShape(ref);
  if (!allowedRoots.includes(ref.root)) fail('UNSAFE_PATH', 'artifact owning root is not allowed');
  await safeDirectory(ref.root);
  let bytes;
  try {
    bytes = await safeRead(path.join(ref.root, ref.path), maximum);
  } catch (error) {
    if (error.code === 'ENOENT') fail('MISSING_EVIDENCE', 'referenced artifact is missing');
    throw error;
  }
  if (contentDigest(bytes) !== ref.digest) fail('DIGEST_MISMATCH', 'artifact digest changed');
  return bytes;
}
function gitRefShape(ref) {
  exact(ref, ['repositoryIdentity', 'commit', 'blob', 'path', 'digest']);
  absolute(ref.repositoryIdentity);
  oid(ref.commit);
  oid(ref.blob);
  relative(ref.path);
  digest(ref.digest);
}
async function gitArtifact(ref, context, deps) {
  gitRefShape(ref);
  if (ref.repositoryIdentity !== context.identity)
    fail('REPOSITORY_MISMATCH', 'foreign Git evidence');
  // Commit and blob IDs, not branch names or rev expressions, are accepted as authority.
  if (
    (await git(deps, context.root, ['cat-file', '-t', ref.commit])) !== 'commit' ||
    (await git(deps, context.root, ['rev-parse', `${ref.commit}:${ref.path}`])) !== ref.blob ||
    (await git(deps, context.root, ['cat-file', '-t', ref.blob])) !== 'blob'
  )
    fail('MISSING_EVIDENCE', 'Git evidence identity does not match');
  // Check the blob size before reading it, so an oversized blob is never loaded into memory.
  const size = await git(deps, context.root, ['cat-file', '-s', ref.blob]);
  if (!/^\d+$/.test(size)) fail('MISSING_EVIDENCE', 'Git evidence size is unreadable');
  if (Number(size) > MAX_RETAINED_EVIDENCE_BYTES)
    fail('TOO_LARGE', 'Git evidence exceeds byte limit');
  const bytes = await git(deps, context.root, ['cat-file', 'blob', ref.blob], [0], true);
  // A replace ref can change the object between both reads; enforce the limit on actual bytes.
  if (bytes.length > MAX_RETAINED_EVIDENCE_BYTES)
    fail('TOO_LARGE', 'Git evidence exceeds byte limit');
  if (contentDigest(bytes) !== ref.digest) fail('DIGEST_MISMATCH', 'Git evidence digest changed');
}
async function evidence(ref, request, context, deps, durable = false) {
  if (Object.hasOwn(ref, 'commit')) return gitArtifact(ref, context, deps);
  if (
    durable &&
    (ref.root !== context.root ||
      !ref.path.startsWith(`.effective-flow/build-runs/${request.runId}/`))
  )
    fail('MISSING_EVIDENCE', 'terminal non-Git evidence must be retained in this runtime run');
  await artifact(ref, request.allowedRoots);
}
function reference(context, file, bytes) {
  return {
    root: context.root,
    path: path.relative(context.root, file),
    digest: contentDigest(bytes),
  };
}
async function retainEvidence(context, input) {
  identifier(input.evidenceId);
  if (Object.hasOwn(input, 'content') === Object.hasOwn(input, 'source'))
    fail('INVALID_PAYLOAD', 'retention requires exactly one content or source');
  const bytes = Object.hasOwn(input, 'source')
    ? await artifact(input.source, context.request.allowedRoots, MAX_RETAINED_EVIDENCE_BYTES)
    : Buffer.from(text(input.content, 'evidence content'), 'utf8');
  if (bytes.length > MAX_RETAINED_EVIDENCE_BYTES)
    fail('TOO_LARGE', 'retained evidence exceeds byte limit');
  const file = path.join(context.run, `evidence-${input.evidenceId}.txt`);
  await runtimeGuard(context.request, context.deps, true, file);
  await exclusive(file, bytes);
  return reference(context, file, bytes);
}
async function record(context, name, value) {
  const bytes = encodeControl(value);
  await runtimeGuard(context.request, context.deps, true, path.join(context.run, name));
  if (!['terminal.json', 'continuation.json'].includes(name) && !context.transportOnly)
    await executionGuard(context.request, context.deps);
  const file = path.join(context.run, name);
  await exclusive(file, bytes);
  return reference(context, file, bytes);
}
async function readRecord(context, ref) {
  artifactShape(ref);
  if (ref.root !== context.root || path.dirname(path.join(ref.root, ref.path)) !== context.run)
    fail('FOREIGN_RECORD', 'record belongs to another run');
  const bytes = await artifact(ref, [context.root]);
  if (bytes.length > MAX_CONTROL_BYTES) fail('TOO_LARGE', 'control record too large');
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed control record');
  }
  if (
    value.protocol !== BUILD_RUN_VERSION ||
    value.runId !== context.request.runId ||
    value.requestDigest !== context.requestDigest
  )
    fail('FOREIGN_RECORD', 'record request association does not match');
  return value;
}
function base(context) {
  return {
    protocol: BUILD_RUN_VERSION,
    runId: context.request.runId,
    requestDigest: context.requestDigest,
  };
}
const RECEIPT_FIELDS = [
  'protocol',
  'runId',
  'requestDigest',
  'gate',
  'outcome',
  'reason',
  'snapshot',
  'evidence',
  'manifest',
];
const ACCEPTANCE_GATES = ['independent-review', 'final-validation'];
// An environment-limited validation is provisional evidence: only a recorded PR lane accepts it.
const LIMITABLE_GATES = ['validation', 'final-validation'];
const LANES = ['pr', 'merge', 'branch', 'in-place-no-delivery'];
// The fixed completion options of `worktree-integration` (label or encoded value) a lane reply maps from.
const LANE_ANSWERS = Object.freeze({
  'Pull request': 'pr',
  pr: 'pr',
  Merge: 'merge',
  merge: 'merge',
  'Branch only': 'branch',
  branch: 'branch',
});
// Closed lane keywords a source quote must name; `pr` only detects a quote naming another lane.
const LANE_KEYWORDS = Object.freeze({
  pr: /\bpull[- ]requests?\b|\bPRs?\b/,
  merge: /\bmerg(?:e|es|ed|ing)\b/i,
  branch: /\bbranch(?:es)?\b/i,
  'in-place-no-delivery': /\bin[- ]place\b|\bwithout (?:a )?worktree\b/i,
});
const PREREQUISITE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
export function limitationText(prerequisite) {
  return `no local full-suite evidence (environment: ${prerequisite})`;
}
const POST_HANDOFF_GATES = [
  'delivery',
  'plan-archival',
  'cleanup',
  'pilot-finalization',
  'completion',
];
const MODES = ['owned-worktree', 'reuse-worktree', 'in-place-delivery', 'in-place-no-delivery'];

async function localRecord(context, name) {
  const file = path.join(context.run, name);
  const bytes = await safeRead(file, MAX_CONTROL_BYTES);
  return readRecord(context, reference(context, file, bytes));
}
async function present(context, name) {
  return (await readdir(context.run)).includes(name);
}
async function load(input, deps, mutation = false) {
  identifier(input.runId);
  digest(input.requestDigest);
  const context = {
    ...(await runtimeGuard(input, deps, mutation)),
    deps,
    requestDigest: input.requestDigest,
  };
  context.run = await safeDirectory(path.join(context.namespace, input.runId));
  const bytes = await safeRead(path.join(context.run, 'request.json'), MAX_CONTROL_BYTES);
  if (contentDigest(bytes) !== input.requestDigest)
    fail('DIGEST_MISMATCH', 'request identity changed');
  try {
    context.request = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed request');
  }
  validateRequest(context.request);
  if (
    context.request.runId !== input.runId ||
    context.request.runtimeStateRoot !== context.root ||
    context.request.repositoryIdentity !== context.identity
  )
    fail('FOREIGN_RECORD', 'foreign run request');
  context.originalRequest = context.request;
  const sourceBytes = await artifact(context.request.source, [context.root]);
  try {
    context.source = JSON.parse(sourceBytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed original instruction source');
  }
  exact(context.source, ['instruction', 'restrictions']);
  text(context.source.instruction);
  strings(context.source.restrictions);
  if (await present(context, 'execution.json')) {
    const transition = await localRecord(context, 'execution.json');
    exact(
      transition,
      [
        'protocol',
        'runId',
        'requestDigest',
        'authorization',
        'execution',
        'ownership',
        'ownershipProof',
      ],
      ['branchSource'],
    );
    executionShape(transition.execution);
    if (transition.branchSource !== undefined && transition.branchSource !== null)
      one(transition.branchSource, REUSE_BRANCH_SOURCES);
    context.transition = transition;
    context.request = {
      ...context.request,
      execution: transition.execution,
      allowedRoots: [
        ...new Set([...context.request.allowedRoots, transition.execution.executionRoot]),
      ],
    };
  }
  if (await present(context, 'authorization.json'))
    context.authorization = await localRecord(context, 'authorization.json');
  if (context.transition) {
    const bound = await readRecord(context, context.transition.authorization);
    if (!same(bound, context.authorization))
      fail('DIGEST_MISMATCH', 'execution authorization changed after transition');
    if (context.transition.ownershipProof !== null)
      await dataRead(context, context.transition.ownershipProof);
  }
  // The branch receipt of a `created` harness checkout replaces the transitioned one.
  if (await present(context, 'execution-branch.json')) {
    const created = await localRecord(context, 'execution-branch.json');
    exact(created, [
      'protocol',
      'runId',
      'requestDigest',
      'authorization',
      'transition',
      'execution',
      'creationOid',
    ]);
    executionShape(created.execution);
    if (
      !context.transition ||
      context.transition.branchSource !== 'created' ||
      !same(await readRecord(context, created.authorization), context.authorization) ||
      !same(await readRecord(context, created.transition), context.transition) ||
      created.creationOid !== context.authorization.creationOid ||
      created.execution.executionRoot !== context.transition.execution.executionRoot ||
      created.execution.branch !== context.authorization.branch
    )
      fail('DIGEST_MISMATCH', 'created delivery branch record changed');
    context.branchRecord = created;
    context.request = { ...context.request, execution: created.execution };
  }
  if (await present(context, 'checkout-return.json'))
    context.checkoutReturn = await localRecord(context, 'checkout-return.json');
  if (await present(context, 'handoff.json')) {
    context.handoff = await localRecord(context, 'handoff.json');
    context.transportOnly = true;
  }
  return context;
}
// Read-only: the `execution.branch` of every non-terminal run below
// `<runtimeStateRoot>/.effective-flow/build-runs/` (a run directory without `terminal.json`;
// `execution-branch.json`'s execution once a created delivery branch was recorded, else
// `execution.json`'s, once a transition wrote one, else the request's). Returns
// `{state: 'ok', branches}` (sorted, distinct, no detached `null`) or `{state: 'unreadable',
// reason}` for anything it cannot read safely: a foreign entry, a run without a readable request,
// or a malformed execution. A missing namespace is `ok` with no branch. `cleanup` reads it to keep
// a branch a run still binds; it writes nothing and verifies no digest.
export async function nonTerminalBuildRunBranches(runtimeStateRoot) {
  try {
    const namespace = path.join(absolute(runtimeStateRoot), '.effective-flow', 'build-runs');
    if ((await safeDirectory(namespace, true)) === null) return { state: 'ok', branches: [] };
    const branches = new Set();
    for (const runId of (await readdir(namespace)).sort()) {
      if (!ID.test(runId)) return { state: 'unreadable', reason: 'foreign-entry' };
      const run = await safeDirectory(path.join(namespace, runId));
      const entries = await readdir(run);
      if (entries.includes('terminal.json')) continue;
      const file = entries.includes('execution-branch.json')
        ? 'execution-branch.json'
        : entries.includes('execution.json')
          ? 'execution.json'
          : 'request.json';
      const value = await jsonRead(path.join(run, file));
      executionShape(value?.execution);
      if (value.execution.branch !== null) branches.add(value.execution.branch);
    }
    return { state: 'ok', branches: [...branches].sort() };
  } catch (error) {
    return { state: 'unreadable', reason: error?.code ?? 'unreadable' };
  }
}
function validateRequest(value) {
  exact(
    value,
    [
      'protocol',
      'runId',
      'runtimeStateRoot',
      'repositoryIdentity',
      'execution',
      'plan',
      'source',
      'runMode',
      'languages',
      'completionCondition',
      'deliveryRestrictions',
      'sourceAssociation',
      'allowedRoots',
      'policy',
    ],
    ['remoteValidation'],
  );
  if (value.remoteValidation !== undefined) validateRemoteRequirement(value.remoteValidation);
  if (value.protocol !== BUILD_RUN_VERSION) fail('INVALID_STATE', 'unsupported build protocol');
  identifier(value.runId);
  absolute(value.runtimeStateRoot);
  absolute(value.repositoryIdentity);
  executionShape(value.execution);
  exact(value.languages, LANGUAGES);
  Object.values(value.languages).forEach((language) => one(language, ['en', 'de']));
  one(value.runMode, ['interactive', 'non-interactive']);
  text(value.completionCondition);
  strings(value.deliveryRestrictions);
  text(value.sourceAssociation);
  if (
    !Array.isArray(value.allowedRoots) ||
    !value.allowedRoots.includes(value.execution.executionRoot) ||
    !value.allowedRoots.includes(value.runtimeStateRoot)
  )
    fail('INVALID_PAYLOAD', 'missing allowed execution/runtime roots');
  value.allowedRoots.forEach(absolute);
  artifactShape(value.plan);
  artifactShape(value.source);
  exact(value.policy, [
    'visibility',
    'worktreeEnabled',
    'planDirectory',
    'configuration',
    'configurationOrigin',
    'returnBranch',
    'basis',
  ]);
  one(value.policy.visibility, ['standard', 'hidden']);
  if (typeof value.policy.worktreeEnabled !== 'boolean')
    fail('INVALID_STATE', 'invalid worktree policy');
  relative(value.policy.planDirectory);
  if (value.policy.configuration !== null) {
    artifactShape(value.policy.configuration);
    artifactShape(value.policy.configurationOrigin);
  } else if (value.policy.configurationOrigin !== null)
    fail('INVALID_STATE', 'configuration source pairing changed');
  text(value.policy.returnBranch);
  artifactShape(value.policy.basis);
}
// Re-resolve through the owner: a retained file cannot prove that another source has not won.
function configurationBasis(config) {
  const { rows, ...source } = config.source;
  const values = Object.fromEntries(
    Object.entries(config.values).map(([key, entry]) => [
      key,
      Object.fromEntries(
        ['state', 'value', 'items', 'source', 'profile']
          .filter((field) => Object.hasOwn(entry, field))
          .map((field) => [field, entry[field]]),
      ),
    ]),
  );
  const worktree = config.values['worktree.enabled'];
  if (
    worktree &&
    (worktree.state !== 'set' ||
      (worktree.source === 'transitional-json'
        ? typeof worktree.value !== 'boolean'
        : !['true', 'false'].includes(worktree.raw)))
  )
    fail('CONTENT_DRIFT', 'worktree policy cannot be revalidated');
  return {
    diagnostics: config.diagnostics.map((entry) =>
      Object.fromEntries(Object.entries(entry).filter(([key]) => !['line', 'raw'].includes(key))),
    ),
    checkoutRoot: config.checkoutRoot,
    runtimeStateRoot: config.runtimeStateRoot,
    visibility: config.visibility,
    source,
    values,
    retired: config.retired,
  };
}
// Only the resolver-owned global hidden selection is relevant outside the invocation checkout.
// A different main-branch ADR is never adopted as this run's product policy.
function runtimePolicyBasis(config) {
  if (config.visibility !== 'hidden') return { visibility: config.visibility, hidden: null };
  const { checkoutRoot, ...hidden } = configurationBasis(config);
  return { visibility: config.visibility, hidden };
}
async function currentConfiguration(root, runtimeRoot, deps) {
  const config = await resolveConfiguration({ cwd: root, tool: 'build' }, { runner: deps.runner });
  if (config.checkoutRoot !== root || config.runtimeStateRoot !== runtimeRoot)
    fail('REPOSITORY_MISMATCH', 'configuration roots differ from bound scope');
  return config;
}
async function resolvePolicy(input, deps) {
  const config = await resolveConfiguration(
    { cwd: input.execution.executionRoot, tool: 'build' },
    { runner: deps.runner },
  );
  if (
    config.runtimeStateRoot !== input.runtimeStateRoot ||
    config.checkoutRoot !== input.execution.executionRoot
  )
    fail('REPOSITORY_MISMATCH', 'configuration roots differ from request');
  const worktree = config.values['worktree.enabled'];
  if (
    worktree &&
    (worktree.state !== 'set' ||
      (worktree.source === 'transitional-json'
        ? typeof worktree.value !== 'boolean'
        : !['true', 'false'].includes(worktree.raw)))
  )
    fail('INVALID_PAYLOAD', 'invalid worktree.enabled');
  const basis = {
    schema: 1,
    execution: configurationBasis(config),
    runtime: runtimePolicyBasis(config),
  };
  const basisBytes = Buffer.from(`${JSON.stringify(basis)}\n`);
  const policy = {
    basis: {
      root: input.runtimeStateRoot,
      path: `.effective-flow/build-runs/${input.runId}/configuration-basis.txt`,
      digest: contentDigest(basisBytes),
    },
    visibility: config.visibility,
    worktreeEnabled: worktree ? [true, 'true'].includes(worktree.value) : true,
    planDirectory: config.values['plan.dir']?.value ?? 'docs/plan',
    configuration: null,
    configurationOrigin: null,
    returnBranch: config.values['delivery.returnBranch']?.value ?? 'auto',
  };
  relative(policy.planDirectory);
  text(policy.returnBranch);
  if (config.source.path !== null) {
    const root = inside(input.runtimeStateRoot, config.source.path)
      ? input.runtimeStateRoot
      : input.execution.executionRoot;
    const bytes = await safeRead(config.source.path);
    policy.configurationOrigin = {
      root,
      path: path.relative(root, config.source.path),
      digest: contentDigest(bytes),
    };
    policy.configuration = {
      root: input.runtimeStateRoot,
      path: `.effective-flow/build-runs/${input.runId}/configuration-source.txt`,
      digest: contentDigest(bytes),
    };
  }
  if (
    policy.visibility === 'hidden' &&
    (!inside(
      path.join(input.runtimeStateRoot, policy.planDirectory),
      path.join(input.plan.root, input.plan.path),
    ) ||
      input.plan.root !== input.runtimeStateRoot)
  )
    fail('UNSAFE_PATH', 'hidden plan must use the resolver-owned private plan root');
  return { policy, basisBytes };
}
async function policyUnchanged(context) {
  const policy = context.request.policy;
  const bytes = await artifact(policy.basis, [context.root]);
  let basis;
  try {
    basis = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed configuration basis');
  }
  exact(basis, ['schema', 'execution', 'runtime']);
  if (basis.schema !== 1) fail('INVALID_STATE', 'unsupported configuration basis');
  if (policy.configuration !== null) await artifact(policy.configuration, [context.root]);
  const originalRoot = context.originalRequest.execution.executionRoot;
  let exists = true;
  try {
    await lstat(originalRoot);
  } catch (error) {
    if (error.code === 'ENOENT') exists = false;
    else throw error;
  }
  try {
    if (exists) {
      const execution = await currentConfiguration(originalRoot, context.root, context.deps);
      if (!same(configurationBasis(execution), basis.execution))
        fail(
          'CONTENT_DRIFT',
          'execution configuration selection or effective policy changed; reconcile the decision basis',
        );
    } else {
      // No product authority survives loss of the original resolver scope. Normal proved owned
      // cleanup permits only the sealed runtime channel and the owner's fresh global hidden view.
      if (!context.handoff || !context.transportOnly)
        fail('CONTENT_DRIFT', 'original configuration scope is unavailable');
      await removedExecution(context);
      const runtime = await currentConfiguration(context.root, context.root, context.deps);
      if (!same(runtimePolicyBasis(runtime), basis.runtime))
        fail(
          'CONTENT_DRIFT',
          'runtime hidden selection or effective policy changed; reconcile the decision basis',
        );
      const origin = policy.configurationOrigin;
      if (origin !== null && !inside(originalRoot, path.join(origin.root, origin.path)))
        await artifact(origin, context.request.allowedRoots);
    }
  } catch (error) {
    if (error instanceof BuildRunError) throw error;
    throw new BuildRunError(
      'CONTENT_DRIFT',
      'owning configuration resolution could not be revalidated',
      { cause: error },
    );
  }
}
async function planUnchanged(context) {
  await artifact(context.request.plan, context.request.allowedRoots);
}
async function completionProof(context, value) {
  const supplied = COMPLETION_FIELDS.filter((key) => value[key] !== undefined);
  if (!supplied.length) {
    if (value.retainedFiles !== undefined)
      fail('INVALID_PAYLOAD', 'retained files require an exact completion basis');
    return null;
  }
  if (supplied.length !== COMPLETION_FIELDS.length)
    fail('INVALID_PAYLOAD', 'completion requires both preparation and exact current plan');
  const prepared = await preparation(context, value.completionBasis);
  await planCompletion(context, prepared, value.currentPlan, true);
  if (value.retainedFiles !== undefined)
    await retainedFiles(
      context,
      value.retainedFiles,
      value.completionBasis,
      prepared,
      value.currentPlan,
      undefined,
      true,
      true,
    );
  return Object.fromEntries(
    COMPLETION_PROOF_FIELDS.filter((key) => value[key] !== undefined).map((key) => [
      key,
      value[key],
    ]),
  );
}
async function currentPlan(context, value) {
  const proof = await completionProof(context, value);
  if (!proof) await planUnchanged(context);
  return proof;
}
async function recoveredCompletion(context, input) {
  let bound;
  if (input.checkpoint) bound = await readRecord(context, input.checkpoint);
  else if (input.question) {
    const question = await readRecord(context, input.question);
    bound = await readRecord(context, question.checkpoint);
  } else if (input.requestRef) bound = await readRecord(context, input.requestRef);
  const supplied = await completionProof(context, input);
  const retained = bound ? await completionProof(context, bound) : null;
  if (supplied && retained) {
    const merged = { ...retained, ...supplied };
    if (!same(merged, retained))
      fail('FOREIGN_RECORD', 'completion proof differs from retained checkpoint/request');
    return merged;
  }
  return supplied ?? retained;
}
async function active(context) {
  const entries = await readdir(context.run);
  if (entries.includes('terminal.json'))
    fail('TERMINAL_RUN', 'completed run cannot accept more work');
  return entries;
}
async function agent(context, handle) {
  text(handle, 'agent handle');
  const value = await localRecord(context, 'agent.json');
  exact(value, ['protocol', 'runId', 'requestDigest', 'agentHandle']);
  if (value.agentHandle !== handle)
    fail('AGENT_MISMATCH', 'resume must use the original retained agent');
}
async function agentHandle(context) {
  return (await localRecord(context, 'agent.json')).agentHandle;
}

async function inspect(context, execution = context.request.execution) {
  const { root, head } = await executionGuard({ ...context.request, execution }, context.deps);
  const index = await git(context.deps, root, ['ls-files', '--stage', '-z'], [0], true);
  const indexedModes = new Map();
  for (const entry of index.toString('utf8').split('\0').filter(Boolean)) {
    const match = /^([0-7]{6}) [a-f0-9]{40}(?:[a-f0-9]{24})? ([0-3])\t([\s\S]+)$/.exec(entry);
    if (!match) fail('RECONCILIATION_REQUIRED', 'invalid staged snapshot entry');
    relative(match[3]);
    indexedModes.set(match[3], indexedModes.has(match[3]) || match[2] !== '0' ? null : match[1]);
  }
  const tracked = await git(context.deps, root, ['ls-files', '-z'], [0], true);
  const untracked = await git(
    context.deps,
    root,
    ['ls-files', '--others', '--exclude-standard', '-z'],
    [0],
    true,
  );
  const files = new Map();
  async function contents(list) {
    const entries = [];
    for (const name of [...new Set(list.toString('utf8').split('\0').filter(Boolean))].sort()) {
      relative(name);
      const file = path.join(root, name);
      let info;
      try {
        if ((await safeDirectory(path.dirname(file), true, true)) === null) {
          entries.push([name, 'missing']);
          continue;
        }
        info = await lstat(file);
      } catch (error) {
        if (error.code === 'ENOENT') {
          entries.push([name, 'missing']);
          continue;
        }
        throw error;
      }
      if (indexedModes.get(name) === '160000')
        fail('RECONCILIATION_REQUIRED', 'tracked submodule snapshot requires reconciliation');
      if (info.isDirectory() && ['100644', '100755', '120000'].includes(indexedModes.get(name))) {
        entries.push([name, 'missing']);
        continue;
      }
      let entry;
      if (info.isSymbolicLink()) entry = [name, 'symlink', contentDigest(await readlink(file))];
      else if (info.isFile())
        entry = [
          name,
          info.mode & 0o111 ? '100755' : '100644',
          contentDigest(await safeRead(file)),
        ];
      else
        fail(
          'RECONCILIATION_REQUIRED',
          'tracked directory/submodule snapshot requires reconciliation',
        );
      entries.push(entry);
      files.set(name, entry);
    }
    return contentDigest(JSON.stringify(entries));
  }
  const snapshot = {
    head,
    index: contentDigest(index),
    workingTree: await contents(tracked),
    untracked: await contents(untracked),
  };
  if (
    head !== (await git(context.deps, root, ['rev-parse', 'HEAD'])) ||
    !index.equals(await git(context.deps, root, ['ls-files', '--stage', '-z'], [0], true))
  )
    fail('CONTENT_DRIFT', 'checkout changed during snapshot');
  return { snapshot, manifest: [...files.values()].sort((a, b) => a[0].localeCompare(b[0], 'en')) };
}
async function snapshot(context, execution) {
  return (await inspect(context, execution)).snapshot;
}
function same(a, b) {
  const canonical = (value) =>
    JSON.stringify(value, (_key, item) =>
      item !== null && typeof item === 'object' && !Array.isArray(item)
        ? Object.fromEntries(
            Object.keys(item)
              .sort()
              .map((key) => [key, item[key]]),
          )
        : item,
    );
  return canonical(a) === canonical(b);
}
function snapshotShape(value) {
  exact(value, ['head', 'index', 'workingTree', 'untracked']);
  oid(value.head);
  digest(value.index);
  digest(value.workingTree);
  digest(value.untracked);
}
async function data(context, name, value) {
  // Content manifests are referenced evidence, not control messages or retained diffs.
  const bytes = Buffer.from(`${JSON.stringify(value)}\n`);
  await runtimeGuard(context.request, context.deps, true, path.join(context.run, name));
  await exclusive(path.join(context.run, name), bytes);
  return reference(context, path.join(context.run, name), bytes);
}
async function dataRead(context, ref) {
  const bytes = await artifact(ref, [context.root]);
  if (!ref.path.startsWith(`.effective-flow/build-runs/${context.request.runId}/`))
    fail('FOREIGN_RECORD', 'foreign content evidence');
  try {
    return JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed content manifest');
  }
}
async function gateReceipt(context, ref) {
  const value = await readRecord(context, ref);
  exact(value, RECEIPT_FIELDS, ['remoteValidation', 'retainedOwnership', 'prerequisite']);
  one(value.gate, REQUIRED_GATES);
  gateOutcome(context, value.gate, value.outcome, value.prerequisite);
  text(value.reason);
  snapshotShape(value.snapshot);
  if (!Array.isArray(value.evidence) || value.evidence.length === 0)
    fail('MISSING_EVIDENCE', 'gate evidence is missing');
  for (const item of value.evidence)
    await evidence(item, context.request, context, context.deps, true);
  await dataRead(context, value.manifest);
  if (
    context.request.remoteValidation?.requiredGates.includes(value.gate) &&
    value.remoteValidation === undefined
  )
    fail('REMOTE_VALIDATION_REQUIRED', 'required remote receipt is missing');
  if (value.remoteValidation !== undefined) {
    const remote = value.remoteValidation;
    exact(remote, ['requestRef', 'resultRef', 'validatorHandle', 'consumed']);
    const request = await remoteRequest(context, remote.requestRef, remote.validatorHandle);
    if (request.gate !== value.gate || !same(request.snapshot, value.snapshot))
      fail('FOREIGN_RECORD', 'remote receipt judges another gate/content');
    const used = await readRecord(context, remote.consumed);
    exact(used, [
      'protocol',
      'runId',
      'requestDigest',
      'requestRef',
      'resultRef',
      'validatorHandle',
      'gate',
      'snapshot',
    ]);
    if (
      !same(used.requestRef, remote.requestRef) ||
      !same(used.resultRef, remote.resultRef) ||
      used.validatorHandle !== remote.validatorHandle ||
      used.gate !== value.gate ||
      !same(used.snapshot, value.snapshot) ||
      path.basename(remote.consumed.path) !== `validation-consumed-${request.validationId}.json`
    )
      fail('FOREIGN_RECORD', 'remote result was not consumed by this gate');
    const bootstrap = await remoteAdmission(context, request);
    const verified = await verifyProtectedResult({
      request,
      requestRef: remote.requestRef,
      bootstrap,
      bootstrapRef: request.bootstrapRef,
    });
    if (verified.state !== 'verified' || !same(verified.resultRef, remote.resultRef))
      fail('INCOMPLETE_GATES', 'retained remote backend evidence no longer verifies');
  }
  if (value.retainedOwnership !== undefined) {
    if (value.gate !== 'cleanup' || !context.handoff)
      fail('FOREIGN_RECORD', 'retained ownership belongs only to post-handoff cleanup');
    const retained = await retainedExecution(context, value.retainedOwnership);
    if (!value.reason.includes(retained.reason))
      fail('MISSING_EVIDENCE', 'cleanup must disclose its verified retention reason');
  }
  return value;
}
function gateOutcome(context, gate, outcome, prerequisite) {
  one(outcome, ['passed', 'not-applicable', 'limited']);
  if (outcome === 'not-applicable' && !['delivery', 'pilot-finalization'].includes(gate))
    fail('INCOMPLETE_GATES', 'required gate cannot be waived');
  if (outcome !== 'limited') {
    if (prerequisite !== undefined)
      fail('INVALID_PAYLOAD', 'only a limited validation names a prerequisite');
    return;
  }
  if (!LIMITABLE_GATES.includes(gate))
    fail('INCOMPLETE_GATES', 'only a validation gate can record limited evidence');
  if (typeof prerequisite !== 'string' || !PREREQUISITE.test(prerequisite))
    fail('INVALID_PAYLOAD', 'limited validation needs its failed prerequisite id');
  if (context.request.remoteValidation?.requiredGates.includes(gate))
    fail('REMOTE_VALIDATION_REQUIRED', 'a protected remote gate cannot record limited evidence');
}
async function laneRecord(context) {
  if (!(await present(context, 'lane.json'))) return null;
  const value = await localRecord(context, 'lane.json');
  exact(value, ['protocol', 'runId', 'requestDigest', 'agentHandle', 'lane', 'authority']);
  one(value.lane, LANES);
  return value;
}
// `passed` always counts; `limited` counts only once Phase 7 recorded the PR lane.
async function acceptedOutcome(context, receipt) {
  if (receipt.outcome === 'passed') return true;
  return receipt.outcome === 'limited' && (await laneRecord(context))?.lane === 'pr';
}
async function assertCompleted(context, completed, refs, current, proof = context.completionProof) {
  const proven = new Set();
  for (const ref of refs) {
    await evidence(ref, context.request, context, context.deps);
    if (
      ref.root === context.root &&
      path.dirname(path.join(ref.root, ref.path)) === context.run &&
      path.basename(ref.path).startsWith('gate-')
    ) {
      const receipt = await gateReceipt(context, ref);
      if (
        [...ACCEPTANCE_GATES, 'delivery', 'completion'].includes(receipt.gate) &&
        !same(receipt.snapshot, current)
      ) {
        if (
          !(context.handoff && (await carriedGate(context, ref, context.handoff))) &&
          !(proof && (await carriedCompletionGate(context, proof, ref, current)))
        )
          fail('CONTENT_DRIFT', 'completed acceptance gate needs renewed evidence');
      }
      proven.add(receipt.gate);
    }
  }
  if (completed.some((gate) => !proven.has(gate)))
    fail(
      'INCOMPLETE_GATES',
      'checkpoint cannot promote pending work without a completed gate receipt',
    );
}
function partition(completed, pending) {
  if (!Array.isArray(completed) || !Array.isArray(pending))
    fail('INVALID_PAYLOAD', 'checkpoint phases must be arrays');
  const all = [...completed, ...pending];
  if (
    all.length !== REQUIRED_GATES.length ||
    new Set(all).size !== REQUIRED_GATES.length ||
    all.some((gate) => !REQUIRED_GATES.includes(gate))
  )
    fail('INVALID_PAYLOAD', 'checkpoint must partition required gates');
}
async function checkpoint(context, ref, current = true) {
  const value = await readRecord(context, ref);
  exact(
    value,
    [
      'protocol',
      'runId',
      'requestDigest',
      'checkpointId',
      'agentHandle',
      'snapshot',
      'completed',
      'pending',
      'evidence',
      'authority',
      'handoff',
      'execution',
    ],
    COMPLETION_PROOF_FIELDS,
  );
  identifier(value.checkpointId);
  if (!same(value.execution, context.request.execution))
    fail('FOREIGN_RECORD', 'checkpoint execution identity changed');
  snapshotShape(value.snapshot);
  partition(value.completed, value.pending);
  await agent(context, value.agentHandle);
  if (!Array.isArray(value.evidence)) fail('INVALID_STATE', 'invalid checkpoint evidence');
  if (value.authority === 'runtime-only') {
    if (!context.handoff || !same(value.handoff, await handoffReference(context)))
      fail('FOREIGN_RECORD', 'post-handoff checkpoint association changed');
    await verifyHandoff(context, context.handoff);
    if (!same(value.snapshot, context.handoff.snapshot))
      fail('CONTENT_DRIFT', 'post-handoff checkpoint basis changed');
  } else {
    one(value.authority, ['product']);
    if (context.handoff || value.handoff !== null)
      fail('INVALID_STATE', 'product authority ended at handoff');
    if (current) {
      await currentPlan(context, value);
      await policyUnchanged(context);
      if (!same(value.snapshot, await snapshot(context)))
        fail(
          'CONTENT_DRIFT',
          'checkpoint basis changed; reconcile and renew affected gates/approvals',
        );
    }
  }
  await assertCompleted(context, value.completed, value.evidence, value.snapshot, value);
  return value;
}
async function noLifecycleLock(context) {
  if (!context.transition?.ownership) return;
  const owner = context.transition.ownership;
  const lock = path.join(owner.root, owner.path.replace(/\.json$/, '.lock'));
  try {
    await lstat(lock);
    fail('LOCKED', 'release the owning lifecycle lock before a user boundary');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
async function outstanding(context) {
  const entries = await readdir(context.run);
  const pending = entries.filter(
    (name) =>
      /^question-[a-zA-Z0-9_-]+\.json$/.test(name) &&
      !entries.includes(name.replace('question-', 'resumed-')),
  );
  if (pending.length > 1) fail('INVALID_STATE', 'multiple outstanding questions');
  return pending[0];
}
async function questionRecord(context, ref) {
  const value = await readRecord(context, ref);
  exact(value, [
    'protocol',
    'runId',
    'requestDigest',
    'questionId',
    'revision',
    'origin',
    'agentHandle',
    'checkpoint',
    'snapshot',
    'question',
    'options',
    'responseType',
  ]);
  identifier(value.questionId);
  one(value.origin, QUESTION_ORIGINS);
  text(value.question);
  strings(value.options);
  one(value.responseType, ['option', 'free-text']);
  if (
    !Number.isSafeInteger(value.revision) ||
    value.revision < 1 ||
    new Set(value.options).size !== value.options.length ||
    (value.responseType === 'option' && value.options.length < 2) ||
    (value.responseType === 'free-text' && value.options.length !== 0)
  )
    fail('INVALID_STATE', 'invalid question response contract');
  const cp = await checkpoint(context, value.checkpoint);
  if (!same(cp.snapshot, value.snapshot) || cp.agentHandle !== value.agentHandle)
    fail('INVALID_STATE', 'question checkpoint association changed');
  const name = `question-${value.questionId}.json`;
  if (path.basename(ref.path) !== name || (await outstanding(context)) !== name)
    fail('STALE_REPLY', 'question is no longer outstanding');
  return value;
}
async function create(input, deps) {
  exact(
    input,
    [
      'runtimeStateRoot',
      'repositoryIdentity',
      'runId',
      'execution',
      'plan',
      'source',
      'runMode',
      'languages',
      'completionCondition',
      'deliveryRestrictions',
      'sourceAssociation',
      'allowedRoots',
    ],
    ['remoteValidation'],
  );
  if (input.remoteValidation !== undefined) validateRemoteRequirement(input.remoteValidation);
  identifier(input.runId);
  exact(input.source, ['instruction', 'restrictions']);
  text(input.source.instruction);
  strings(input.source.restrictions);
  const context = { ...(await runtimeGuard(input, deps, true)), deps };
  const sourceFile = path.join(context.namespace, input.runId, 'source.json');
  const sourceBytes = Buffer.from(`${JSON.stringify(input.source)}\n`);
  const resolved = await resolvePolicy(input, deps);
  const request = {
    ...input,
    protocol: BUILD_RUN_VERSION,
    source: reference(context, sourceFile, sourceBytes),
    policy: resolved.policy,
  };
  validateRequest(request);
  for (const root of request.allowedRoots) await safeDirectory(root);
  await executionGuard(request, deps, request.execution.head);
  await artifact(request.plan, request.allowedRoots);
  const requestBytes = encodeControl(request);
  const requestDigest = contentDigest(requestBytes);
  const requestRef = reference(
    context,
    path.join(context.namespace, input.runId, 'request.json'),
    requestBytes,
  );
  const dispatch = {
    protocol: BUILD_RUN_VERSION,
    runId: input.runId,
    request: requestRef,
    executionRoot: request.execution.executionRoot,
    runMode: request.runMode,
    completionCondition: request.completionCondition,
    ...(request.remoteValidation === undefined
      ? {}
      : { remoteValidation: request.remoteValidation }),
  };
  encodeControl(dispatch, MAX_DISPATCH_BYTES);
  await runtimeGuard(input, deps, true, context.namespace);
  await ensureDirectory(context.namespace);
  const run = path.join(context.namespace, input.runId);
  await runtimeGuard(input, deps, true, run);
  try {
    await mkdir(run, { mode: 0o700 });
  } catch (error) {
    if (error.code === 'EEXIST') fail('COLLISION', 'run identity already exists');
    throw error;
  }
  await runtimeGuard(input, deps, true, sourceFile);
  await exclusive(sourceFile, sourceBytes);
  if (request.policy.configuration !== null) {
    const target = path.join(run, 'configuration-source.txt');
    await runtimeGuard(input, deps, true, target);
    await exclusive(
      target,
      await safeRead(
        path.join(request.policy.configurationOrigin.root, request.policy.configurationOrigin.path),
      ),
    );
  }
  await runtimeGuard(input, deps, true, path.join(run, 'configuration-basis.txt'));
  await exclusive(path.join(run, 'configuration-basis.txt'), resolved.basisBytes);
  await runtimeGuard(input, deps, true, path.join(run, 'request.json'));
  await exclusive(path.join(run, 'request.json'), requestBytes);
  return { request: requestRef, requestDigest, dispatch };
}

async function authority(context, value, mode) {
  one(mode, MODES);
  if (value.kind === 'configuration') {
    exact(value, ['kind']);
    if (
      (context.request.execution.executionRoot !== context.root && mode !== 'reuse-worktree') ||
      (context.request.execution.executionRoot === context.root &&
        mode !==
          (context.request.policy.worktreeEnabled ? 'owned-worktree' : 'in-place-no-delivery'))
    )
      fail('AUTHORITY_MISMATCH', 'selected mode is not established by configuration');
    return;
  }
  if (value.kind === 'source') return sourceAuthority(context, value);
  return replyAuthority(context, value);
}
function sourceAuthority(context, value) {
  exact(value, ['kind', 'source', 'index', 'quote']);
  text(value.quote);
  one(value.source, ['instruction', 'restriction']);
  const source =
    value.source === 'instruction'
      ? context.source.instruction
      : context.source.restrictions[value.index];
  if (
    (value.source === 'instruction' && value.index !== null) ||
    (value.source === 'restriction' && (!Number.isSafeInteger(value.index) || value.index < 0)) ||
    typeof source !== 'string' ||
    !source.includes(value.quote)
  )
    fail('AUTHORITY_MISMATCH', 'mode provenance is not in the immutable original user source');
}
async function replyAuthority(context, value) {
  exact(value, ['kind', 'reply', 'resume']);
  one(value.kind, ['reply']);
  const reply = await readRecord(context, value.reply);
  const resumed = await readRecord(context, value.resume);
  const q = await readRecord(context, reply.question);
  if (
    q.origin !== 'delivery-choice' ||
    reply.trustedUser.channel !== 'current-user' ||
    !same(resumed.reply, value.reply) ||
    resumed.agentHandle !== (await agentHandle(context))
  )
    fail('AUTHORITY_MISMATCH', 'mode decision lacks a consumed trusted delivery-choice reply');
}
// A lane reply answers the Phase 7 question: its checkpoint already held the limited
// final-validation receipt for the same content, and its answer is the fixed option of this lane.
async function laneReplyAuthority(context, value, lane) {
  await replyAuthority(context, value);
  const reply = await readRecord(context, value.reply);
  const answer = reply.trustedUser.answer;
  if (!Object.hasOwn(LANE_ANSWERS, answer) || LANE_ANSWERS[answer] !== lane)
    fail('AUTHORITY_MISMATCH', 'the delivery-choice answer does not select this lane');
  const q = await readRecord(context, reply.question);
  const cp = await readRecord(context, q.checkpoint);
  for (const ref of Array.isArray(cp.evidence) ? cp.evidence : []) {
    if (
      ref?.root !== context.root ||
      typeof ref.path !== 'string' ||
      path.dirname(path.join(ref.root, ref.path)) !== context.run ||
      !path.basename(ref.path).startsWith('gate-final-validation-')
    )
      continue;
    const receipt = await gateReceipt(context, ref);
    if (receipt.outcome === 'limited' && same(receipt.snapshot, q.snapshot)) return;
  }
  fail('AUTHORITY_MISMATCH', 'the lane reply predates the limited final-validation receipt');
}
// The bound `delivery.completion` row; a missing row is the documented default `merge`.
async function configuredCompletion(context) {
  let basis;
  try {
    basis = JSON.parse((await artifact(context.request.policy.basis, [context.root])).toString());
  } catch (error) {
    if (error instanceof BuildRunError) throw error;
    fail('INVALID_STATE', 'malformed configuration basis');
  }
  const entry = basis.execution?.values?.['delivery.completion'];
  if (entry === undefined || entry.state === 'unset') return 'merge';
  return entry.state === 'set' && ['pr', 'merge', 'branch'].includes(entry.value)
    ? entry.value
    : null;
}
// Phase 7 binds the completion lane once, from closed provenance only; a bare lane claim is refused.
async function recordLane(context, input) {
  if (!context.authorization || !context.transition)
    fail('INVALID_STATE', 'the completion lane follows the verified execution transition');
  if (await present(context, 'lane.json'))
    fail('COLLISION', 'the completion lane is already recorded');
  await agent(context, input.agentHandle);
  await policyUnchanged(context);
  if (await outstanding(context))
    fail('OUTSTANDING_QUESTION', 'consume the lane decision before recording it');
  one(input.lane, LANES);
  const value = input.authority;
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    fail('AUTHORITY_MISMATCH', 'the completion lane needs closed provenance');
  const inPlace = context.authorization.mode === 'in-place-no-delivery';
  if (inPlace !== (input.lane === 'in-place-no-delivery'))
    fail('AUTHORITY_MISMATCH', 'the completion lane contradicts the verified execution mode');
  if (value.kind === 'configuration') {
    exact(value, ['kind']);
    if (!inPlace && input.lane !== (await configuredCompletion(context)))
      fail('AUTHORITY_MISMATCH', 'the completion lane is not the bound delivery.completion row');
  } else if (value.kind === 'plan-continuation') {
    exact(value, ['kind']);
    if (!context.authorization.planContinuation || input.lane !== 'pr')
      fail('AUTHORITY_MISMATCH', 'only a verified plan continuation proves this pr lane');
  } else if (value.kind === 'source') {
    sourceAuthority(context, value);
    // A quote is any substring, so it cannot prove affirmative intent: it binds only a stopping
    // lane, and only the one lane it names.
    const named = LANES.filter((lane) => LANE_KEYWORDS[lane].test(value.quote));
    if (input.lane === 'pr' || named.length !== 1 || named[0] !== input.lane)
      fail('AUTHORITY_MISMATCH', 'the source quote does not name exactly this stopping lane');
  } else if (value.kind === 'reply') await laneReplyAuthority(context, value, input.lane);
  else fail('AUTHORITY_MISMATCH', 'the completion lane provenance is not closed');
  return record(context, 'lane.json', {
    ...base(context),
    agentHandle: input.agentHandle,
    lane: input.lane,
    authority: value,
  });
}
// This consumes the existing owner's body-free normalized discovery, not a new approval flag.
// Checks 1–4 remain facts of that owner read; check 5 and local branch/source proofs are Git checks.
async function planContinuation(context, input) {
  const proof = input.planContinuation;
  exact(proof, [
    'discovery',
    'number',
    'resolvedBaseRef',
    'resolvedLocalBaseBranch',
    'fetchedHead',
    'provisioning',
    'ownership',
  ]);
  if (
    context.request.policy.visibility !== 'standard' ||
    context.request.plan.path.split('/').includes('archive')
  )
    fail('AUTHORITY_MISMATCH', 'plan continuation is not available for this source');
  one(proof.provisioning, ['dedicated', 'in-place', 'adopt']);
  oid(proof.fetchedHead);
  if (!Number.isSafeInteger(proof.number) || proof.number < 1)
    fail('INVALID_PAYLOAD', 'invalid plan pull request number');
  text(proof.resolvedLocalBaseBranch);
  text(proof.resolvedBaseRef);
  if (!/^refs\/(heads|remotes)\//.test(proof.resolvedBaseRef))
    fail('INVALID_PAYLOAD', 'plan continuation requires the canonical resolved base ref');
  await evidence(proof.discovery, context.request, context, context.deps, true);
  let discovery;
  try {
    discovery = JSON.parse((await artifact(proof.discovery, [context.root])).toString('utf8'));
  } catch (error) {
    if (error instanceof BuildRunError) throw error;
    fail('INVALID_STATE', 'malformed normalized plan discovery');
  }
  exact(discovery, ['ok', 'operation', 'provider', 'data', 'dryRun']);
  if (
    discovery.ok !== true ||
    discovery.operation !== 'pr-list' ||
    discovery.dryRun !== false ||
    !['github', 'forgejo'].includes(discovery.provider)
  )
    fail(
      'AUTHORITY_MISMATCH',
      'plan continuation needs the existing successful remote-tracker pr-list read',
    );
  exact(
    discovery.data,
    ['result'],
    ['command', 'commands', 'pagesFetched', 'conditionalWriteAvailable'],
  );
  if (!Array.isArray(discovery.data.result))
    fail('INVALID_STATE', 'normalized plan discovery result is not a list');
  const own = discovery.data.result.filter((item) => item?.sameRepository === true);
  if (own.length !== 1)
    fail('AUTHORITY_MISMATCH', 'plan continuation requires exactly one same-repository candidate');
  const candidate = own[0];
  exact(
    candidate,
    ['number', 'url', 'state', 'head', 'base', 'draft', 'sameRepository', 'planPrMarker'],
    [
      'repository',
      'headRepository',
      'title',
      'labels',
      'author',
      'planPrMarkerError',
      'createdAt',
      'updatedAt',
      'mergedAt',
      'closedAt',
      'stateReason',
      'version',
    ],
  );
  for (const field of ['createdAt', 'updatedAt', 'mergedAt', 'closedAt', 'stateReason', 'version'])
    if (Object.hasOwn(candidate, field)) text(candidate[field], field);
  // Exactly the existing owner's verification checks 1–4; no body or comment is admitted.
  if (
    candidate.planPrMarker !== context.request.plan.path ||
    Object.hasOwn(candidate, 'planPrMarkerError') ||
    candidate.state !== 'open' ||
    candidate.draft !== true ||
    candidate.sameRepository !== true ||
    candidate.base !== proof.resolvedLocalBaseBranch ||
    candidate.number !== proof.number ||
    candidate.head !== input.branch
  )
    fail('AUTHORITY_MISMATCH', 'normalized plan candidate fails the existing owner checks');
  text(candidate.url);
  if (
    (await git(context.deps, context.root, ['check-ref-format', '--branch', candidate.head])) !==
    candidate.head
  )
    fail('AUTHORITY_MISMATCH', 'unsafe published plan branch');
  if (
    (await git(context.deps, context.root, [
      'rev-parse',
      '--verify',
      `refs/remotes/origin/${candidate.head}^{commit}`,
    ])) !== proof.fetchedHead
  )
    fail('CONTENT_DRIFT', 'published plan fetched head changed');
  const mergeBase = await git(context.deps, context.root, [
    'merge-base',
    proof.resolvedBaseRef,
    proof.fetchedHead,
  ]);
  const paths = (
    await git(
      context.deps,
      context.root,
      ['diff', '--name-status', '-z', '--no-renames', mergeBase, proof.fetchedHead],
      [0],
      true,
    )
  )
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const planPath = context.request.plan.path;
  const archivePath = path.posix.join(
    path.posix.dirname(planPath),
    'archive',
    path.posix.basename(planPath),
  );
  if (paths.length === 0 || paths.length % 2 !== 0)
    fail('AUTHORITY_MISMATCH', 'published plan head has no proven plan-only changes');
  for (let i = 0; i < paths.length; i += 2)
    if (paths[i + 1] !== planPath && !(paths[i] === 'D' && paths[i + 1] === archivePath))
      fail('AUTHORITY_MISMATCH', 'published plan head changes product or unrelated paths');
  const blob = await git(context.deps, context.root, [
    'rev-parse',
    `${proof.fetchedHead}:${planPath}`,
  ]);
  await gitArtifact(
    {
      repositoryIdentity: context.identity,
      commit: proof.fetchedHead,
      blob,
      path: planPath,
      digest: context.request.plan.digest,
    },
    context,
    context.deps,
  );
  await artifact(context.request.plan, context.request.allowedRoots);
  if (proof.provisioning !== 'adopt' && input.baseHead !== proof.fetchedHead)
    fail('CONTENT_DRIFT', 'plan setup must use the fetched plan head');
  if (proof.provisioning === 'dedicated' && input.mode !== 'owned-worktree')
    fail('AUTHORITY_MISMATCH', 'dedicated plan provisioning requires owned execution');
  if (
    proof.provisioning === 'in-place' &&
    (input.executionRoot !== context.request.execution.executionRoot ||
      !['in-place-delivery', 'reuse-worktree'].includes(input.mode) ||
      context.request.execution.branch !== candidate.head ||
      (await git(context.deps, input.executionRoot, [
        'status',
        '--porcelain',
        '--untracked-files=all',
        '--ignore-submodules=none',
      ])) !== '')
  )
    fail('AUTHORITY_MISMATCH', 'existing plan branch must be clean in the invocation checkout');
  if (proof.provisioning === 'adopt') {
    if (
      input.mode !== 'owned-worktree' ||
      input.executionRoot === context.request.execution.executionRoot ||
      proof.ownership === null
    )
      fail('AUTHORITY_MISMATCH', 'adoption needs the existing owner lifecycle path');
    const execution = {
      executionRoot: input.executionRoot,
      branch: input.branch,
      head: input.baseHead,
      origin: 'effective-flow-created',
      owner: 'build',
    };
    await executionGuard({ ...context.request, execution }, context.deps, input.baseHead);
    await git(context.deps, context.root, [
      'merge-base',
      '--is-ancestor',
      proof.fetchedHead,
      input.baseHead,
    ]);
    if (
      (await git(context.deps, input.executionRoot, [
        'status',
        '--porcelain',
        '--untracked-files=all',
        '--ignore-submodules=none',
      ])) !== ''
    )
      fail('CONTENT_DRIFT', 'adopted plan worktree must be clean');
    const previous = await lifecycleProof(
      context,
      proof.ownership,
      { ...input, planContinuation: proof },
      execution,
      true,
    );
    const directory = path.join(context.root, '.effective-flow', 'worktree-runs');
    let matching = 0;
    for (const name of await readdir(directory))
      if (name.endsWith('.json')) {
        const entry = await jsonRead(path.join(directory, name));
        if (entry.worktreePath === input.executionRoot) matching += 1;
      }
    if (matching !== 1)
      fail('AUTHORITY_MISMATCH', 'adoption requires exactly one matching lifecycle record');
    return { ...proof, beforeOwnership: await data(context, 'adoption-before.txt', previous) };
  }
  if (proof.ownership !== null)
    fail('INVALID_PAYLOAD', 'only existing owner adoption consumes a previous lifecycle record');
  return { ...proof, beforeOwnership: null };
}

// `git -C <root>` through the injected runner, in the result shape the reuse-facts module reads.
function gitAt(deps, root) {
  if (typeof deps.runner !== 'function') fail('INVALID_PAYLOAD', 'process runner is required');
  return (args) => deps.runner({ executable: 'git', args: ['-C', root, ...args], cwd: root });
}
// The branch source of a reused harness checkout: the one `worktree reuse-facts` reported
// (`reuseBase.branchSource`), checked against a re-derivation from Git. That call fetched the refs
// the re-derivation reads; this one fetches nothing, so it cannot see a failed fetch and never
// upgrades: a reported `existing` stays `existing`, and `adopted` or `created` holds only where
// the re-derivation agrees. `adopted` keeps the host branch and starts at the fresh base, a
// strictly behind HEAD naming its pre-fast-forward OID in `fastForwardFrom`; `created` names a new
// delivery branch, created at the fresh base (`creationOid`) through `record-branch` immediately
// before the first commit, a HEAD behind it detached there at setup; `existing` keeps the checks
// that applied before. The plan-PR continuation keeps its own branch rule.
async function reuseDecision(context, input, original, continuation) {
  const none = { creationOid: null, fastForwardFrom: null };
  if (continuation !== null) {
    if (input.reuseBase !== undefined)
      fail('INVALID_PAYLOAD', 'plan continuation keeps its own branch rule');
    return { branchSource: 'existing', ...none };
  }
  exact(input.reuseBase, ['baseRef', 'localBaseBranch', 'branchSource']);
  text(input.reuseBase.baseRef);
  text(input.reuseBase.localBaseBranch);
  one(input.reuseBase.branchSource, REUSE_BRANCH_SOURCES);
  const reported = input.reuseBase.branchSource;
  const git = gitAt(context.deps, original.root);
  const visibility = context.request.policy.visibility;
  let facts;
  try {
    facts = await deriveReuseFacts(
      {
        baseRef: input.reuseBase.baseRef,
        localBaseBranch: input.reuseBase.localBaseBranch,
        visibility,
        fetch: false,
      },
      { git },
    );
  } catch (error) {
    if (!(error instanceof ReuseFactsError)) throw error;
    fail(error.code === 'INVALID_INPUT' ? 'INVALID_PAYLOAD' : 'REPOSITORY_MISMATCH', error.message);
  }
  if (facts.head !== original.head)
    fail('CONTENT_DRIFT', 'reused checkout HEAD changed before authorization');
  if (reported === 'existing') return { branchSource: 'existing', ...none };
  if (facts.branchSource !== reported)
    fail('AUTHORITY_MISMATCH', `the reused checkout no longer qualifies as ${reported}`);
  if (reported === 'adopted') {
    if (input.branch !== facts.branch || input.baseHead !== facts.baseOid)
      fail('AUTHORITY_MISMATCH', 'adoption keeps the host branch and starts at the fresh base');
    return {
      branchSource: 'adopted',
      creationOid: null,
      fastForwardFrom: facts.fastForward ? facts.head : null,
    };
  }
  if (
    input.branch === null ||
    input.branch === facts.branch ||
    input.baseHead !== facts.creationOid ||
    !(await creatableBranch(git, input.branch, visibility))
  )
    fail('AUTHORITY_MISMATCH', 'a created delivery branch is new and starts at the fresh base');
  return { branchSource: 'created', creationOid: facts.creationOid, fastForwardFrom: null };
}

async function authorizeExecution(context, input) {
  if (context.authorization || context.transition || context.handoff)
    fail('INVALID_STATE', 'execution setup is already bound');
  await agent(context, input.agentHandle);
  await planUnchanged(context);
  await policyUnchanged(context);
  const original = await executionGuard(
    context.request,
    context.deps,
    context.request.execution.head,
  );
  one(input.mode, MODES);
  absolute(input.executionRoot);
  oid(input.baseHead);
  if (input.branch !== null) text(input.branch);
  const continuation =
    input.planContinuation === undefined ? null : await planContinuation(context, input);
  if (continuation === null || input.authority.kind !== 'configuration')
    await authority(context, input.authority, input.mode);
  else exact(input.authority, ['kind']);
  if (await outstanding(context))
    fail('OUTSTANDING_QUESTION', 'consume the mode decision before authorizing setup');
  const inventory = await worktrees(context.deps, context.root);
  if (input.mode === 'owned-worktree') {
    if (
      (original.root !== context.root && continuation === null) ||
      input.executionRoot === context.root ||
      (inventory.some((item) => item.root === input.executionRoot) &&
        continuation?.provisioning !== 'adopt') ||
      input.branch === null
    )
      fail('AUTHORITY_MISMATCH', 'owned worktree setup must start from main into a new location');
    if (continuation?.provisioning !== 'adopt') {
      try {
        await lstat(input.executionRoot);
        fail('COLLISION', 'delivery worktree location already exists');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
    }
    const refs = await git(context.deps, context.root, [
      'for-each-ref',
      '--format=%(refname)',
      `refs/heads/${input.branch}`,
    ]);
    if (refs !== '') {
      if (continuation === null) fail('COLLISION', 'owned delivery branch already exists');
      const local = await git(context.deps, context.root, [
        'rev-parse',
        `refs/heads/${input.branch}`,
      ]);
      if (continuation.provisioning !== 'adopt')
        await git(context.deps, context.root, [
          'merge-base',
          '--is-ancestor',
          local,
          continuation.fetchedHead,
        ]);
    }
  } else if (input.executionRoot !== original.root)
    fail('AUTHORITY_MISMATCH', 'reused/in-place execution cannot adopt another root');
  if (input.mode === 'reuse-worktree' && original.root === context.root)
    fail('AUTHORITY_MISMATCH', 'reuse-worktree requires an existing external linked checkout');
  const reuse =
    input.mode === 'reuse-worktree'
      ? await reuseDecision(context, input, original, continuation)
      : { branchSource: null, creationOid: null, fastForwardFrom: null };
  if (input.mode !== 'reuse-worktree' && input.reuseBase !== undefined)
    fail('INVALID_PAYLOAD', 'only reuse-worktree derives reuse facts');
  if (
    input.mode === 'in-place-no-delivery' &&
    (input.branch !== context.request.execution.branch || input.baseHead !== original.head)
  )
    fail('AUTHORITY_MISMATCH', 'in-place execution cannot create delivery artifacts');
  if ((await git(context.deps, context.root, ['cat-file', '-t', input.baseHead])) !== 'commit')
    fail('INVALID_PAYLOAD', 'setup base must be an existing commit');
  const returnBranch =
    input.returnBranch ??
    (context.request.policy.returnBranch === 'auto'
      ? context.request.execution.branch
      : context.request.policy.returnBranch);
  let returnCheckout = null;
  if (input.mode === 'in-place-delivery' && returnBranch !== null) {
    text(returnBranch);
    if (
      context.request.policy.returnBranch !== 'auto' &&
      returnBranch !== context.request.policy.returnBranch
    )
      fail('AUTHORITY_MISMATCH', 'return target differs from configured return branch');
    const returnHead = await git(context.deps, context.root, [
      'rev-parse',
      `refs/heads/${returnBranch}`,
    ]);
    if (
      context.request.policy.returnBranch === 'auto' &&
      returnBranch !== context.request.execution.branch &&
      returnHead !== input.baseHead
    )
      fail(
        'AUTHORITY_MISMATCH',
        'automatic return must name original checkout or verified local base',
      );
    returnCheckout = { branch: returnBranch, head: returnHead };
  }
  return record(context, 'authorization.json', {
    ...base(context),
    agentHandle: input.agentHandle,
    mode: input.mode,
    executionRoot: input.executionRoot,
    branch: input.branch,
    baseHead: input.baseHead,
    authority: input.authority,
    returnCheckout,
    planContinuation: continuation,
    branchSource: reuse.branchSource,
    creationOid: reuse.creationOid,
    fastForwardFrom: reuse.fastForwardFrom,
    originalSnapshot: await snapshot(context),
  });
}
async function lifecycleProof(context, ref, auth, execution, adopting = false, retained = false) {
  artifactShape(ref);
  if (
    ref.root !== context.root ||
    !ref.path.startsWith('.effective-flow/worktree-runs/') ||
    path.basename(ref.path) === '.operation.lock'
  )
    fail('AUTHORITY_MISMATCH', 'owned transition needs its runtime lifecycle record');
  const bytes = await artifact(ref, [context.root]);
  let value;
  try {
    value = JSON.parse(bytes.toString('utf8'));
  } catch {
    fail('INVALID_STATE', 'malformed lifecycle ownership record');
  }
  exact(value, [
    'schemaVersion',
    'recordId',
    'sessionId',
    'componentId',
    'workflow',
    'purpose',
    'repositoryIdentity',
    'runtimeStateRoot',
    'worktreePath',
    'branch',
    'creationOid',
    'ownership',
    'receipt',
    'branchPolicy',
    'createdAt',
    'updatedAt',
    'status',
    'reason',
  ]);
  if (
    value.schemaVersion !== 1 ||
    (!adopting && value.sessionId !== context.request.runId) ||
    value.componentId !== null ||
    value.workflow !== 'build' ||
    value.purpose !== 'delivery' ||
    value.repositoryIdentity !== context.identity ||
    value.runtimeStateRoot !== context.root ||
    value.worktreePath !== execution.executionRoot ||
    value.branch !== execution.branch ||
    value.creationOid !== (auth.planContinuation?.fetchedHead ?? auth.baseHead) ||
    value.ownership !== 'effective-flow-created' ||
    value.branchPolicy !== 'retain' ||
    (adopting
      ? !['aborted', 'failed'].includes(value.status) || typeof value.reason !== 'string'
      : retained
        ? !['cleanup-ready', 'cleanup-failed'].includes(value.status) ||
          (value.status === 'cleanup-ready'
            ? value.reason !== null
            : typeof value.reason !== 'string')
        : value.status !== 'active' || value.reason !== null) ||
    path.basename(ref.path) !== `${value.recordId}.json`
  )
    fail('AUTHORITY_MISMATCH', 'lifecycle record is not owned by this logical build');
  identifier(value.recordId);
  text(value.sessionId);
  for (const timestamp of [value.createdAt, value.updatedAt])
    if (
      typeof timestamp !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp) ||
      !Number.isFinite(Date.parse(timestamp))
    )
      fail('INVALID_STATE', 'lifecycle timestamps are not valid RFC-3339 identities');
  if (adopting || value.status === 'cleanup-failed') text(value.reason);
  exact(value.receipt, [
    'repositoryIdentity',
    'executionRoot',
    'runtimeStateRoot',
    'checkout',
    'origin',
    'setupOwner',
    'setupStatus',
    'workflow',
    'purpose',
  ]);
  text(value.receipt.setupOwner);
  one(value.receipt.setupStatus, ['pending', 'complete', 'skipped', 'externally managed']);
  exact(value.receipt.checkout, ['kind', 'branch']);
  if (
    value.receipt.repositoryIdentity !== context.identity ||
    value.receipt.executionRoot !== execution.executionRoot ||
    value.receipt.runtimeStateRoot !== context.root ||
    value.receipt.checkout.kind !== 'branch' ||
    value.receipt.checkout.branch !== execution.branch ||
    value.receipt.origin !== 'effective-flow-created' ||
    value.receipt.workflow !== 'build' ||
    value.receipt.purpose !== 'delivery'
  )
    fail('AUTHORITY_MISMATCH', 'lifecycle creation receipt does not match transition');
  try {
    await lstat(
      path.join(context.root, '.effective-flow', 'worktree-runs', `${value.recordId}.lock`),
    );
    fail('LOCKED', 'lifecycle lock must be released before build continuation');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  return value;
}
async function transitionExecution(context, input) {
  if (!context.authorization || context.transition || context.handoff)
    fail('INVALID_STATE', 'exactly one authorized setup transition is allowed');
  await agent(context, input.agentHandle);
  const auth = context.authorization;
  const authRef = reference(
    context,
    path.join(context.run, 'authorization.json'),
    await safeRead(path.join(context.run, 'authorization.json')),
  );
  if (!same(input.authorization, authRef))
    fail('FOREIGN_RECORD', 'execution transition has a foreign setup authorization');
  executionShape(input.execution);
  // A `created` branch does not exist yet: setup keeps the original checkout identity at the
  // creation OID, a HEAD behind it detached there (branch null), and `record-branch` issues the
  // branch receipt right before the first commit. An adoption whose fast-forward failed keeps the
  // HEAD it had and is no adoption.
  const created = auth.branchSource === 'created';
  const fastForwardFailed =
    typeof auth.fastForwardFrom === 'string' && input.execution.head === auth.fastForwardFrom;
  const setupBranch = !created
    ? auth.branch
    : context.originalRequest.execution.head === auth.creationOid
      ? context.originalRequest.execution.branch
      : null;
  if (
    input.execution.executionRoot !== auth.executionRoot ||
    input.execution.branch !== setupBranch ||
    (input.execution.head !== auth.baseHead && !fastForwardFailed)
  )
    fail('AUTHORITY_MISMATCH', 'execution transition exceeds authorized setup');
  const candidate = { ...context.request, execution: input.execution };
  await executionGuard(candidate, context.deps, input.execution.head);
  if (auth.mode === 'owned-worktree') {
    if (input.execution.origin !== 'effective-flow-created')
      fail('AUTHORITY_MISMATCH', 'owned transition requires owned receipt');
    await executionGuard(
      context.originalRequest,
      context.deps,
      context.originalRequest.execution.head,
    );
    if (!same(auth.originalSnapshot, await snapshot(context)))
      fail('CONTENT_DRIFT', 'original invocation checkout changed during setup');
    const currentOwner = await lifecycleProof(context, input.ownership, auth, input.execution);
    if (auth.planContinuation?.provisioning === 'adopt') {
      const previous = await dataRead(context, auth.planContinuation.beforeOwnership);
      const expected = {
        ...previous,
        status: 'active',
        reason: null,
        sessionId: context.request.runId,
        updatedAt: currentOwner.updatedAt,
      };
      if (!same(currentOwner, expected))
        fail('AUTHORITY_MISMATCH', 'adoption changed immutable lifecycle creation evidence');
    }
  } else {
    if (input.ownership !== null || input.execution.origin === 'effective-flow-created')
      fail('AUTHORITY_MISMATCH', 'external/in-place checkout cannot claim new worktree ownership');
    if (auth.mode === 'reuse-worktree' && input.execution.origin !== 'harness-managed')
      fail('AUTHORITY_MISMATCH', 'existing linked checkout remains external');
  }
  let ownershipProof = null;
  if (input.ownership !== null)
    ownershipProof = await data(
      context,
      'creation-ownership.txt',
      JSON.parse((await artifact(input.ownership, [context.root])).toString('utf8')),
    );
  context.transportOnly = true;
  return record(context, 'execution.json', {
    ...base(context),
    authorization: input.authorization,
    execution: input.execution,
    ownership: input.ownership,
    ownershipProof,
    branchSource: fastForwardFailed ? 'existing' : (auth.branchSource ?? null),
  });
}
// `record-branch`: the branch receipt of a `created` harness checkout, issued once, after the
// caller created the authorized delivery branch at the creation OID (`git switch -c`) and before
// its first commit. The transitioned receipt's checkout identity ends with that switch. After the
// plan's archival it takes the same `completionBasis` and `currentPlan` as a checkpoint.
async function recordBranch(context, input) {
  if (!context.authorization || !context.transition || context.handoff || context.branchRecord)
    fail(
      'INVALID_STATE',
      'a created delivery branch is recorded once, after setup, before handoff',
    );
  await agent(context, input.agentHandle);
  // As for the other non-transition operations: the plan is unchanged, or its archival is proven
  // by an exact completion basis (the usual case, since the first commit follows the seal).
  await currentPlan(context, input);
  await policyUnchanged(context);
  const auth = context.authorization;
  if (auth.mode !== 'reuse-worktree' || context.transition.branchSource !== 'created')
    fail('AUTHORITY_MISMATCH', 'only a created-branch harness checkout records its branch');
  if (await outstanding(context))
    fail('OUTSTANDING_QUESTION', 'resume the trusted reply before creating the delivery branch');
  executionShape(input.execution);
  const current = context.request.execution;
  if (
    input.execution.executionRoot !== current.executionRoot ||
    input.execution.branch !== auth.branch ||
    input.execution.head !== auth.creationOid ||
    current.head !== auth.creationOid ||
    input.execution.origin !== 'harness-managed'
  )
    fail('AUTHORITY_MISMATCH', 'branch receipt exceeds the authorized creation');
  const candidate = { ...context.request, execution: input.execution };
  await executionGuard(candidate, context.deps, auth.creationOid);
  if (
    (await git(context.deps, context.root, ['rev-parse', `refs/heads/${auth.branch}`])) !==
    auth.creationOid
  )
    fail('CONTENT_DRIFT', 'created delivery branch is not at its creation OID');
  const transitionFile = path.join(context.run, 'execution.json');
  const transition = reference(context, transitionFile, await safeRead(transitionFile));
  const authorizationFile = path.join(context.run, 'authorization.json');
  const authorization = reference(context, authorizationFile, await safeRead(authorizationFile));
  context.request = candidate;
  return record(context, 'execution-branch.json', {
    ...base(context),
    authorization,
    transition,
    execution: input.execution,
    creationOid: auth.creationOid,
  });
}

async function acceptanceAt(context, refs, basis, manifest) {
  if (!Array.isArray(refs) || refs.length !== 2)
    fail('INCOMPLETE_GATES', 'both review and final validation are required');
  const seen = new Set();
  for (const ref of refs) {
    const receipt = await gateReceipt(context, ref);
    if (
      !ACCEPTANCE_GATES.includes(receipt.gate) ||
      !(await acceptedOutcome(context, receipt)) ||
      seen.has(receipt.gate) ||
      !(
        same(receipt.snapshot, basis) ||
        (manifest !== undefined &&
          receipt.snapshot.head === basis.head &&
          same(await dataRead(context, receipt.manifest), manifest))
      )
    )
      fail('CONTENT_DRIFT', 'acceptance receipt does not judge the exact content basis');
    seen.add(receipt.gate);
  }
  return refs;
}
async function prepareCompletion(context, input) {
  await agent(context, input.agentHandle);
  await planUnchanged(context);
  await policyUnchanged(context);
  identifier(input.preparationId);
  if (!Array.isArray(input.gates)) fail('INVALID_PAYLOAD', 'acceptance gate references required');
  const current = await inspect(context);
  const seen = new Set();
  for (const ref of input.gates) {
    const gate = await gateReceipt(context, ref);
    if (gate.outcome === 'limited' && !(await acceptedOutcome(context, gate)))
      fail('INCOMPLETE_GATES', 'limited final validation needs a recorded pr lane');
    if (
      !ACCEPTANCE_GATES.includes(gate.gate) ||
      seen.has(gate.gate) ||
      !(await acceptedOutcome(context, gate)) ||
      !same(gate.snapshot, current.snapshot)
    )
      fail('CONTENT_DRIFT', 'pre-completion review/validation must judge current content');
    seen.add(gate.gate);
  }
  if (seen.size !== ACCEPTANCE_GATES.length)
    fail('INCOMPLETE_GATES', 'both existing review and final-validation gates are required');
  const index = (
    await git(
      context.deps,
      context.request.execution.executionRoot,
      ['ls-files', '--stage', '-z'],
      [0],
      true,
    )
  ).toString('utf8');
  if (
    contentDigest(index) !== current.snapshot.index ||
    !same(current.snapshot, await snapshot(context))
  )
    fail('CONTENT_DRIFT', 'completion preparation basis changed');
  const manifest = await data(context, `manifest-${input.preparationId}.txt`, current.manifest);
  const planBytes = await artifact(context.request.plan, context.request.allowedRoots);
  const beforePath = path.join(context.run, `plan-before-${input.preparationId}.md`);
  await runtimeGuard(context.request, context.deps, true, beforePath);
  await exclusive(beforePath, planBytes);
  return record(context, `prepared-${input.preparationId}.json`, {
    ...base(context),
    preparationId: input.preparationId,
    agentHandle: input.agentHandle,
    snapshot: current.snapshot,
    manifest,
    plan: reference(context, beforePath, planBytes),
    gates: input.gates,
    index: await data(context, `index-${input.preparationId}.txt`, index),
  });
}
async function preparation(context, ref) {
  const value = await readRecord(context, ref);
  exact(
    value,
    [
      'protocol',
      'runId',
      'requestDigest',
      'preparationId',
      'agentHandle',
      'snapshot',
      'manifest',
      'plan',
      'gates',
    ],
    ['index'],
  );
  await agent(context, value.agentHandle);
  snapshotShape(value.snapshot);
  const gates = new Map();
  for (const item of value.gates) {
    const receipt = await gateReceipt(context, item);
    if (
      !ACCEPTANCE_GATES.includes(receipt.gate) ||
      !(await acceptedOutcome(context, receipt)) ||
      !same(receipt.snapshot, value.snapshot) ||
      gates.has(receipt.gate)
    )
      fail('INCOMPLETE_GATES', 'prepared acceptance evidence changed');
    gates.set(receipt.gate, item);
  }
  if (gates.size !== 2) fail('INCOMPLETE_GATES', 'prepared acceptance evidence incomplete');
  if (value.index && contentDigest(await dataRead(context, value.index)) !== value.snapshot.index)
    fail('CONTENT_DRIFT', 'prepared index evidence changed');
  return value;
}
function executionPlanPaths(context, currentPlan) {
  return new Set(
    [context.request.plan, currentPlan]
      .filter((ref) => ref.root === context.request.execution.executionRoot)
      .map((ref) => ref.path),
  );
}
async function executionPlanCopyRemoval(context, prepared, currentPlan, observed) {
  const source = context.request.plan,
    root = context.request.execution.executionRoot;
  if (
    source.root === root ||
    currentPlan.root !== root ||
    currentPlan.path !== archivePlanPath(context) ||
    source.path === currentPlan.path ||
    observed.manifest.some((entry) => entry[0] === source.path) ||
    !prepared.index
  )
    return null;
  const original = await artifact(prepared.plan, [context.root]);
  const before = (await dataRead(context, prepared.manifest)).filter(
    (entry) => entry[0] === source.path,
  );
  if (
    before.length !== 1 ||
    !['100644', '100755'].includes(before[0][1]) ||
    before[0][2] !== contentDigest(original)
  )
    return null;
  const entries = (index) =>
    index.split('\0').filter((entry) => entry.slice(entry.indexOf('\t') + 1) === source.path);
  const baseline = entries(await dataRead(context, prepared.index));
  const entry =
    baseline.length === 1 &&
    /^(100644|100755) ([a-f0-9]{40}(?:[a-f0-9]{24})?) 0\t/.exec(baseline[0]);
  if (!entry || entry[1] !== before[0][1]) return null;
  const currentIndex = await git(context.deps, root, ['ls-files', '--stage', '-z'], [0], true);
  if (contentDigest(currentIndex) !== observed.snapshot.index)
    fail('CONTENT_DRIFT', 'execution plan-copy index changed during verification');
  if (entries(currentIndex.toString('utf8')).length !== 0) return null;
  const target = path.join(root, source.path);
  if ((await safeDirectory(path.dirname(target), true)) !== null) {
    try {
      await lstat(target);
      return null;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }
  // This exception identifies only a removed copy in the physically verified execution checkout.
  const execution = await executionGuard(context.request, context.deps);
  if (execution.head !== observed.snapshot.head)
    fail('CONTENT_DRIFT', 'execution plan-copy HEAD changed during verification');
  if (
    (await git(context.deps, root, ['cat-file', '-t', entry[2]])) !== 'blob' ||
    !(await git(context.deps, root, ['cat-file', 'blob', entry[2]], [0], true)).equals(original)
  )
    return null;
  return source.path;
}
async function carriedCompletionGate(context, proof, ref, current) {
  if (!(await completionProof(context, proof))) return false;
  const prepared = await preparation(context, proof.completionBasis);
  if (!prepared.gates.some((item) => same(item, ref)) || current.head !== prepared.snapshot.head)
    return false;
  const observed = await inspect(context);
  if (!same(observed.snapshot, current)) return false;
  const retained = await retainedFiles(
    context,
    proof.retainedFiles,
    proof.completionBasis,
    prepared,
    proof.currentPlan,
    undefined,
    true,
    true,
  );
  const allowed = executionPlanPaths(context, proof.currentPlan);
  const removedCopy = await executionPlanCopyRemoval(
    context,
    prepared,
    proof.currentPlan,
    observed,
  );
  const product = (manifest, before = false) =>
    productManifest(context, manifest, retained).filter(
      (entry) => !allowed.has(entry[0]) && !(before && entry[0] === removedCopy),
    );
  if (!same(product(await dataRead(context, prepared.manifest), true), product(observed.manifest)))
    return false;
  if (current.index === prepared.snapshot.index) return true;
  if (!prepared.index) return false;
  const withoutPlan = (index, before = false) =>
    index
      .split('\0')
      .filter(
        (entry) =>
          entry &&
          !allowed.has(entry.slice(entry.indexOf('\t') + 1)) &&
          !(before && entry.slice(entry.indexOf('\t') + 1) === removedCopy),
      )
      .sort();
  return same(
    withoutPlan(await dataRead(context, prepared.index), true),
    withoutPlan(
      (
        await git(
          context.deps,
          context.request.execution.executionRoot,
          ['ls-files', '--stage', '-z'],
          [0],
          true,
        )
      ).toString('utf8'),
    ),
  );
}
function normalizedPlan(text) {
  return text.replace(
    /^\*\*(Plan status|Planungsstatus):\*\* (Not implemented|Implemented|Nicht umgesetzt|Umgesetzt)$/gm,
    (_, key) => `**${key}:** <status>`,
  );
}
// The canonical plan status lines of `text`, in order.
export function canonicalPlanStatusLines(text) {
  return (
    text.match(
      /^(?:\*\*(?:Plan status|Planungsstatus):\*\* (?:Not implemented|Implemented|Nicht umgesetzt|Umgesetzt))$/gm,
    ) ?? []
  );
}
// The plan-completion convention, stated once: the `later` plan text completes the `earlier` one
// when each has exactly one canonical status line and, with both status values masked, `later`
// equals `earlier` or continues it with a remainder that starts with a `## Build completion` or
// `## Workflow-Abschluss` heading. Returns null when it does, else `status-count` or
// `not-preserved`. Both are Buffers or strings. With `fatalUtf8`, a text that is not valid UTF-8
// returns `invalid-utf8`, so replacement characters never make two different byte sequences
// compare equal; without it the bytes decode leniently, as the build-run recheck always did.
export function planCompletionMismatch(earlier, later, { fatalUtf8 = false } = {}) {
  const decode = (value) => {
    if (typeof value === 'string') return value;
    if (!fatalUtf8) return value.toString('utf8');
    try {
      return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(value);
    } catch {
      return null;
    }
  };
  const before = decode(earlier);
  const after = decode(later);
  if (before === null || after === null) return 'invalid-utf8';
  if (canonicalPlanStatusLines(before).length !== 1 || canonicalPlanStatusLines(after).length !== 1)
    return 'status-count';
  const normalizedBefore = normalizedPlan(before);
  const normalizedAfter = normalizedPlan(after);
  if (
    !normalizedAfter.startsWith(normalizedBefore) ||
    (normalizedAfter.length !== normalizedBefore.length &&
      !/^\s*## (Build completion|Workflow-Abschluss)\s*\n/.test(
        normalizedAfter.slice(normalizedBefore.length),
      ))
  )
    return 'not-preserved';
  return null;
}
function archivePlanPath(context) {
  const source = context.request.plan.path;
  return source.split('/').includes('archive')
    ? source
    : path.posix.join(path.posix.dirname(source), 'archive', path.posix.basename(source));
}
async function retainedFiles(
  context,
  ref,
  basis,
  prepared,
  finalPlan,
  refusal,
  live = false,
  pending = false,
) {
  if (ref === undefined) return [];
  const value = await readRecord(context, ref);
  exact(value, [
    'protocol',
    'runId',
    'requestDigest',
    'provenance',
    'agentHandle',
    'completionBasis',
    'execution',
    'sourcePlan',
    'currentPlan',
    'retained',
  ]);
  await agent(context, value.agentHandle);
  if (
    value.provenance !== 'caller-observed' ||
    value.agentHandle !== prepared.agentHandle ||
    !same(value.completionBasis, basis) ||
    !same(value.execution, context.request.execution) ||
    !same(value.sourcePlan, context.request.plan) ||
    !same(value.currentPlan, finalPlan)
  )
    fail('FOREIGN_RECORD', 'retained files are not bound to this completion');
  if (!Array.isArray(value.retained) || !value.retained.length || value.retained.length > 3)
    fail('INVALID_PAYLOAD', 'retained files require a bounded nonempty role list');
  const source = context.request.plan,
    execution = context.request.execution.executionRoot;
  const archive = archivePlanPath(context),
    seen = new Set();
  for (const item of value.retained) {
    exact(item, ['role', 'fileRef', 'mode', 'visibleReport'], ['type', 'entries']);
    if (item.type !== undefined) one(item.type, ['file', 'symlink', 'directory']);
    if ((item.type === 'directory') !== (item.entries !== undefined))
      fail('INVALID_PAYLOAD', 'only a retained directory has an inventory');
    if (item.type && item.type !== 'file' && item.role !== 'archive-collision')
      fail('AUTHORITY_MISMATCH', 'typed obstructions belong only to the exact archive target');
    if (item.entries !== undefined) retainedInventoryShape(item.entries);
    one(item.role, ['archive-collision', 'unarchived-original', 'cleanup-refused']);
    artifactShape(item.fileRef);
    if (!Number.isInteger(item.mode) || item.mode < 0 || item.mode > 0o7777)
      fail('INVALID_PAYLOAD', 'retained file mode is invalid');
    text(item.visibleReport, 'visible retained-file report');
    const file = item.fileRef,
      key = `${file.root}\0${file.path}`;
    if (seen.has(key)) fail('INVALID_PAYLOAD', 'duplicate retained file');
    seen.add(key);
    const original = finalPlan.path === source.path && archive !== source.path;
    let exactObstruction = file.path === archive;
    if (
      item.role === 'archive-collision' &&
      file.root === execution &&
      !exactObstruction &&
      (!item.type || item.type === 'file') &&
      original &&
      (pending || refusal?.reason === 'write-failure')
    ) {
      const measured = await archivalRefusal(
        context,
        { reason: 'write-failure' },
        archive,
        basis,
        prepared,
        finalPlan,
      );
      exactObstruction =
        measured.evidence.kind === 'non-directory-parent' &&
        measured.evidence.obstacle.path === file.path;
    }
    const allowed =
      item.role === 'archive-collision'
        ? file.root === execution &&
          exactObstruction &&
          original &&
          (pending || refusal !== undefined)
        : item.role === 'unarchived-original'
          ? same(file, finalPlan) &&
            file.path === source.path &&
            [source.root, execution].includes(file.root) &&
            original &&
            (pending || refusal !== undefined)
          : file.root === source.root &&
            file.path === source.path &&
            finalPlan.root ===
              (context.request.policy.visibility === 'hidden' ? context.root : execution) &&
            finalPlan.path === archive &&
            archive !== source.path &&
            refusal === undefined;
    if (!allowed) fail('AUTHORITY_MISMATCH', 'retained role is outside its exact plan path');
    if (live) await retainedFileLive(context, item);
  }
  return value.retained;
}
function retainedInventoryShape(entries) {
  if (
    !Array.isArray(entries) ||
    entries.length > 1024 ||
    Buffer.byteLength(JSON.stringify(entries)) > MAX_RETAINED_EVIDENCE_BYTES
  )
    fail('TOO_LARGE', 'retained directory inventory exceeds its bound');
  let previous = null;
  for (const entry of entries) {
    exact(entry, ['path', 'type', 'mode', 'digest']);
    relative(entry.path);
    one(entry.type, ['file', 'symlink', 'directory']);
    if (
      !Number.isInteger(entry.mode) ||
      entry.mode < 0 ||
      entry.mode > 0o7777 ||
      (previous !== null && previous >= entry.path)
    )
      fail('INVALID_PAYLOAD', 'retained inventory is not canonical');
    if (entry.type === 'directory') {
      if (entry.digest !== null) fail('INVALID_PAYLOAD', 'directory inventory node has no bytes');
    } else digest(entry.digest);
    previous = entry.path;
  }
}
async function retainedObservation(item) {
  const target = path.join(item.fileRef.root, item.fileRef.path);
  await safeDirectory(path.dirname(target));
  let total = 0;
  const entries = [];
  async function observe(file, name) {
    const before = await lstat(file);
    let type, hash;
    if (before.isSymbolicLink()) {
      type = 'symlink';
      const link = await readlink(file);
      total += Buffer.byteLength(link);
      hash = contentDigest(link);
    } else if (before.isFile()) {
      type = 'file';
      total += before.size;
      if (total > MAX_RETAINED_EVIDENCE_BYTES)
        fail('TOO_LARGE', 'retained obstruction exceeds byte bound');
      hash = contentDigest(await safeRead(file, MAX_RETAINED_EVIDENCE_BYTES));
    } else if (before.isDirectory()) {
      type = 'directory';
      hash = null;
      const children = await readdir(file);
      for (const child of children.sort()) {
        if (entries.length >= 1024) fail('TOO_LARGE', 'retained obstruction exceeds entry bound');
        const childName = name ? `${name}/${child}` : child;
        relative(childName);
        const slot = entries.length;
        entries.push(null);
        entries[slot] = { path: childName, ...(await observe(path.join(file, child), childName)) };
      }
    } else fail('UNSAFE_PATH', 'retained obstruction contains a special file');
    if (total > MAX_RETAINED_EVIDENCE_BYTES)
      fail('TOO_LARGE', 'retained obstruction exceeds byte bound');
    const after = await lstat(file);
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.mode !== after.mode ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs
    )
      fail('CONTENT_DRIFT', 'retained obstruction changed during observation');
    return { type, mode: before.mode & 0o7777, digest: hash };
  }
  const root = await observe(target, '');
  entries.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  retainedInventoryShape(entries);
  return {
    ...root,
    digest: root.type === 'directory' ? contentDigest(JSON.stringify(entries)) : root.digest,
    entries,
  };
}
async function retainedFileLive(context, item, recheck = false) {
  try {
    await unpublishedSourceGuard(context, item.fileRef);
    if (!item.type || item.type === 'file') {
      await artifact(item.fileRef, context.request.allowedRoots);
      const info = await lstat(path.join(item.fileRef.root, item.fileRef.path));
      if ((info.mode & 0o7777) !== item.mode) fail('CONTENT_DRIFT', 'retained file mode changed');
    } else {
      const observed = await retainedObservation(item);
      if (
        observed.type !== item.type ||
        observed.mode !== item.mode ||
        observed.digest !== item.fileRef.digest ||
        (item.type === 'directory' && !same(observed.entries, item.entries))
      )
        fail('CONTENT_DRIFT', 'retained obstruction inventory changed');
    }
  } catch (error) {
    if (recheck && ['AUTHORITY_MISMATCH', 'DIGEST_MISMATCH'].includes(error.code))
      fail('CONTENT_DRIFT', 'retained file bytes or untracked state changed');
    throw error;
  }
}
function retainedNames(context, retained) {
  return new Set(
    retained
      .filter((item) => item.fileRef.root === context.request.execution.executionRoot)
      .flatMap((item) =>
        item.type === 'directory'
          ? item.entries
              .filter((entry) => entry.type !== 'directory')
              .map((entry) => `${item.fileRef.path}/${entry.path}`)
          : [item.fileRef.path],
      ),
  );
}
function productManifest(context, manifest, retained) {
  const excluded = retainedNames(context, retained);
  return manifest.filter((item) => !excluded.has(item[0]));
}
async function retainedCheckout(context, retained) {
  const names = retainedNames(context, retained);
  const status = await git(
    context.deps,
    context.request.execution.executionRoot,
    ['status', '--porcelain', '-z', '--untracked-files=all', '--ignore-submodules=none'],
    [0],
    true,
  );
  for (const entry of status.toString('utf8').split('\0').filter(Boolean))
    if (!entry.startsWith('?? ') || !names.has(entry.slice(3)))
      fail('CONTENT_DRIFT', 'checkout has output outside the exact retained files');
  return status.length !== 0;
}
function retainedOriginal(finalPlan, retained) {
  return retained.some(
    (item) => item.role === 'unarchived-original' && same(item.fileRef, finalPlan),
  );
}
async function retainedArchivalRefusal(
  context,
  ref,
  reason,
  basis,
  prepared,
  finalPlan,
  archivedPath,
) {
  const value = await readRecord(context, ref);
  exact(value, [
    'protocol',
    'runId',
    'requestDigest',
    'provenance',
    'agentHandle',
    'completionBasis',
    'execution',
    'sourcePlan',
    'currentPlan',
    'paths',
    'failedOperation',
    'observedError',
    'visibleReport',
  ]);
  const root =
    context.request.policy.visibility === 'hidden'
      ? context.root
      : context.request.execution.executionRoot;
  exact(value.paths, ['root', 'original', 'archive']);
  await agent(context, value.agentHandle);
  if (
    value.provenance !== 'caller-observed' ||
    value.agentHandle !== prepared.agentHandle ||
    !same(value.completionBasis, basis) ||
    !same(value.execution, context.request.execution) ||
    !same(value.sourcePlan, context.request.plan) ||
    !same(value.currentPlan, finalPlan) ||
    !same(value.paths, { root, original: context.request.plan.path, archive: archivedPath })
  )
    fail('FOREIGN_RECORD', 'caller-observed archival refusal is not bound to this completion');
  one(
    value.failedOperation,
    reason === 'probe-failure'
      ? ['tracking-probe']
      : reason === 'write-failure'
        ? ['mkdir', 'rename', 'write', 'stage']
        : [],
  );
  exact(value.observedError, ['code', 'exitCode', 'message']);
  const { code, exitCode, message } = value.observedError;
  if (
    (code !== null && (typeof code !== 'string' || !Object.hasOwn(osConstants.errno, code))) ||
    (exitCode !== null && (!Number.isInteger(exitCode) || exitCode === 0)) ||
    (code === null && exitCode === null)
  )
    fail('INVALID_PAYLOAD', 'archival refusal requires a concrete native error or failed process');
  text(message, 'observed archival error');
  text(value.visibleReport, 'visible archival refusal report');
  return value;
}
async function archivalRefusal(context, requested, archivedPath, basis, prepared, finalPlan) {
  exact(requested, ['reason'], ['evidence']);
  one(requested.reason, ['collision', 'probe-failure', 'write-failure']);
  const root =
    context.request.policy.visibility === 'hidden'
      ? context.root
      : context.request.execution.executionRoot;
  const source = context.request.plan.path;
  if (source === archivedPath)
    fail('INVALID_PAYLOAD', 'an archived basis cannot claim archival refusal');
  if (requested.evidence !== undefined) {
    await retainedArchivalRefusal(
      context,
      requested.evidence,
      requested.reason,
      basis,
      prepared,
      finalPlan,
      archivedPath,
    );
    // This is the caller's explicitly attributed observation, not a measured historical error.
    return {
      reason: requested.reason,
      evidence: { kind: 'caller-observed', record: requested.evidence },
    };
  }
  const probe = await context.deps.runner({
    executable: 'git',
    cwd: root,
    stdoutBuffer: true,
    args: ['-C', root, 'ls-files', '-z', '--', `:(literal)${source}`, `:(literal)${archivedPath}`],
  });
  if (probe.error || probe.status !== 0) {
    if (requested.reason !== 'probe-failure')
      fail('RECHECK_REQUIRED', 'failed tracking probe establishes no collision/write decision');
    return {
      reason: requested.reason,
      evidence: {
        kind: 'tracking-probe',
        status: Number.isInteger(probe.status) ? probe.status : null,
        errorCode: typeof probe.error?.code === 'string' ? probe.error.code : null,
        stderrDigest: contentDigest(String(probe.stderr ?? '')),
      },
    };
  }
  const tracked = Buffer.from(probe.stdout).toString('utf8').split('\0').filter(Boolean);
  if (tracked.some((name) => ![source, archivedPath].includes(name)))
    fail('RECHECK_REQUIRED', 'tracking probe returned an unexpected path');
  let current = path.parse(root).root;
  const target = path.join(root, archivedPath);
  let obstacle = null;
  for (const part of target.slice(current.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch (error) {
      if (error.code === 'ENOENT') break;
      throw error;
    }
    if (current !== target && info.isSymbolicLink())
      fail('UNSAFE_PATH', 'archive ancestor is a symlink');
    if (current === target || !info.isDirectory()) {
      obstacle = {
        path: path.relative(root, current),
        type: info.isSymbolicLink()
          ? 'symlink'
          : info.isDirectory()
            ? 'directory'
            : info.isFile()
              ? 'file'
              : 'special',
      };
      break;
    }
  }
  if (
    requested.reason === 'collision' &&
    ((tracked.includes(source) && tracked.includes(archivedPath)) ||
      (!tracked.includes(archivedPath) && obstacle?.path === archivedPath))
  )
    return { reason: requested.reason, evidence: { kind: 'collision', tracked, obstacle } };
  if (
    requested.reason === 'write-failure' &&
    obstacle &&
    obstacle.path !== archivedPath &&
    obstacle.type === 'file'
  )
    return {
      reason: requested.reason,
      evidence: { kind: 'non-directory-parent', tracked, obstacle },
    };
  fail('MISSING_EVIDENCE', 'requested archival refusal has no verified matching cause');
}
function refusalShape(value) {
  exact(value, ['reason', 'evidence']);
  one(value.reason, ['collision', 'probe-failure', 'write-failure']);
  const proof = value.evidence;
  if (proof.kind === 'caller-observed') {
    exact(proof, ['kind', 'record']);
    artifactShape(proof.record);
    one(value.reason, ['probe-failure', 'write-failure']);
  } else if (value.reason === 'probe-failure') {
    exact(proof, ['kind', 'status', 'errorCode', 'stderrDigest']);
    if (
      proof.kind !== 'tracking-probe' ||
      !(proof.status === null || Number.isInteger(proof.status)) ||
      !(proof.errorCode === null || typeof proof.errorCode === 'string') ||
      (proof.status === 0 && proof.errorCode === null)
    )
      fail('INVALID_STATE', 'invalid failed archival probe');
    digest(proof.stderrDigest);
  } else {
    exact(proof, ['kind', 'tracked', 'obstacle']);
    strings(proof.tracked);
    one(proof.kind, [value.reason === 'collision' ? 'collision' : 'non-directory-parent']);
    if (proof.obstacle !== null) {
      exact(proof.obstacle, ['path', 'type']);
      relative(proof.obstacle.path);
      one(proof.obstacle.type, ['symlink', 'directory', 'file', 'special']);
    }
  }
}
function unpublishedSourceRefusal(context, finalPlan, refusal) {
  const source = context.request.plan;
  return (
    context.request.policy.visibility === 'standard' &&
    refusal !== undefined &&
    finalPlan.root !== context.request.execution.executionRoot &&
    finalPlan.root === source.root &&
    finalPlan.path === source.path
  );
}
async function unpublishedSourceGuard(context, finalPlan) {
  const root = await safeDirectory(finalPlan.root);
  if (
    (await realpath(await git(context.deps, root, ['rev-parse', '--show-toplevel']))) !== root ||
    (await realpath(
      await git(context.deps, root, ['rev-parse', '--path-format=absolute', '--git-common-dir']),
    )) !== context.identity
  )
    fail('REPOSITORY_MISMATCH', 'unpublished plan source checkout identity changed');
  if (
    (
      await git(
        context.deps,
        root,
        ['ls-files', '-z', '--', `:(literal)${finalPlan.path}`],
        [0],
        true,
      )
    ).length !== 0
  )
    fail('AUTHORITY_MISMATCH', 'source-only refusal requires an unpublished original plan');
}
async function planCompletion(context, prepared, finalPlan, allowOpen = false, refusal, basis) {
  artifactShape(finalPlan);
  const source = context.request.plan;
  const archivedPath = source.path.split('/').includes('archive')
    ? source.path
    : path.posix.join(path.posix.dirname(source.path), 'archive', path.posix.basename(source.path));
  const owningRoot =
    context.request.policy.visibility === 'hidden'
      ? context.root
      : context.request.execution.executionRoot;
  if (
    !(finalPlan.root === owningRoot && finalPlan.path === archivedPath) &&
    !(
      (allowOpen || refusal !== undefined) &&
      finalPlan.path === source.path &&
      (finalPlan.root === owningRoot ||
        (allowOpen && finalPlan.root === source.root) ||
        unpublishedSourceRefusal(context, finalPlan, refusal))
    )
  )
    fail('AUTHORITY_MISMATCH', 'completion plan is not the owning plan/archive path');
  const before = await artifact(prepared.plan, [context.root]);
  const after = await artifact(finalPlan, context.request.allowedRoots);
  const mismatch = planCompletionMismatch(before, after);
  if (mismatch === 'status-count')
    fail('RECHECK_REQUIRED', 'plan completion requires exactly one canonical status');
  if (mismatch !== null)
    fail(
      'RECHECK_REQUIRED',
      'completion must preserve approved plan text and append only its completion report',
    );
  if (
    !allowOpen &&
    refusal === undefined &&
    !/^(?:\*\*Plan status:\*\* Implemented|\*\*Planungsstatus:\*\* Umgesetzt)$/m.test(
      after.toString('utf8'),
    )
  )
    fail('RECHECK_REQUIRED', 'archived plan is not canonically implemented');
  if (refusal !== undefined) {
    if (
      (finalPlan.root !== owningRoot || finalPlan.path !== source.path) &&
      !unpublishedSourceRefusal(context, finalPlan, refusal)
    )
      fail('AUTHORITY_MISMATCH', 'refused archival must retain the owning original plan');
    if (unpublishedSourceRefusal(context, finalPlan, refusal))
      await unpublishedSourceGuard(context, finalPlan);
    return {
      beforeDigest: contentDigest(before),
      afterDigest: finalPlan.digest,
      archivedPath,
      refusal: await archivalRefusal(context, refusal, archivedPath, basis, prepared, finalPlan),
    };
  }
  return { beforeDigest: contentDigest(before), afterDigest: finalPlan.digest, archivedPath };
}
async function formattingChecks(context, refs, changes) {
  const approved = new Map();
  for (const ref of refs) {
    await evidence(ref, context.request, context, context.deps, true);
    const bytes = await artifact(ref, [context.root]);
    if (bytes.length > MAX_CONTROL_BYTES)
      fail('TOO_LARGE', 'formatting judgment exceeds control bound');
    let judgment;
    try {
      judgment = JSON.parse(bytes.toString('utf8'));
    } catch {
      fail('INVALID_STATE', 'malformed formatting judgment');
    }
    exact(judgment, [
      'protocol',
      'runId',
      'requestDigest',
      'role',
      'agentHandle',
      'outcome',
      'changes',
    ]);
    if (
      judgment.protocol !== BUILD_RUN_VERSION ||
      judgment.runId !== context.request.runId ||
      judgment.requestDigest !== context.requestDigest ||
      judgment.role !== 'code-validator' ||
      judgment.agentHandle === (await agentHandle(context)) ||
      judgment.outcome !== 'formatting-only' ||
      !Array.isArray(judgment.changes)
    )
      fail(
        'RECHECK_REQUIRED',
        'only an independent targeted formatting judgment can preserve acceptance',
      );
    text(judgment.agentHandle);
    for (const item of judgment.changes) {
      exact(item, ['path', 'before', 'after']);
      relative(item.path);
      digest(item.before);
      digest(item.after);
      if (approved.has(item.path)) fail('INVALID_STATE', 'duplicate formatting judgment path');
      approved.set(item.path, item);
    }
  }
  if (approved.size !== changes.length)
    fail(
      'RECHECK_REQUIRED',
      'changed product paths require exact targeted checks or renewed review/validation',
    );
  for (const change of changes) {
    const proof = approved.get(change[0]);
    if (
      !proof ||
      proof.before !== change[1]?.[2] ||
      proof.after !== change[2]?.[2] ||
      change[1]?.[1] !== change[2]?.[1]
    )
      fail('RECHECK_REQUIRED', 'formatting judgment does not cover exact changed bytes/modes');
  }
}
async function stagedTree(context, expectedTree, manifest) {
  oid(expectedTree);
  if ((await git(context.deps, context.root, ['cat-file', '-t', expectedTree])) !== 'tree')
    fail('MISSING_EVIDENCE', 'expected staged tree is missing');
  const stage = await git(
    context.deps,
    context.request.execution.executionRoot,
    ['ls-files', '--stage', '-z'],
    [0],
    true,
  );
  const expectedEntries = [];
  const raw = await git(
    context.deps,
    context.root,
    ['ls-tree', '-r', '-z', expectedTree],
    [0],
    true,
  );
  for (const line of raw.toString('utf8').split('\0').filter(Boolean)) {
    const match = /^(\d+) blob ([a-f0-9]+)\t(.*)$/s.exec(line);
    if (!match) fail('RECHECK_REQUIRED', 'staged submodules/trees require explicit reconciliation');
    expectedEntries.push(`${match[1]} ${match[2]} 0\t${match[3]}`);
  }
  if (!same(stage.toString('utf8').split('\0').filter(Boolean).sort(), expectedEntries.sort()))
    fail('CONTENT_DRIFT', 'declared tree does not match exact staged index');
  const treeManifest = await treeContents(context, expectedTree);
  if (!same(manifest, treeManifest))
    fail('CONTENT_DRIFT', 'staged tree does not contain exactly the sealed output');
}
async function treeContents(context, tree) {
  const raw = await git(context.deps, context.root, ['ls-tree', '-r', '-z', tree], [0], true);
  const entries = [];
  for (const line of raw.toString('utf8').split('\0').filter(Boolean)) {
    const match = /^(\d+) blob ([a-f0-9]+)\t(.*)$/s.exec(line);
    if (!match) fail('RECHECK_REQUIRED', 'unsupported tree entry');
    const bytes = await git(context.deps, context.root, ['cat-file', 'blob', match[2]], [0], true);
    entries.push([match[3], match[1] === '120000' ? 'symlink' : match[1], contentDigest(bytes)]);
  }
  return entries.sort((a, b) => a[0].localeCompare(b[0], 'en'));
}
async function sealDelivery(context, input) {
  await agent(context, input.agentHandle);
  await policyUnchanged(context);
  identifier(input.sealId);
  if (!context.authorization || !context.transition)
    fail('INVALID_STATE', 'delivery mode/execution must be verified before sealing');
  const prepared = await preparation(context, input.basis);
  const current = await inspect(context);
  const oldManifest = await dataRead(context, prepared.manifest);
  if (current.snapshot.head !== prepared.snapshot.head)
    fail('CONTENT_DRIFT', 'unexpected commit before completion seal');
  const completion = await planCompletion(
    context,
    prepared,
    input.finalPlan,
    false,
    input.archivalRefusal,
    input.basis,
  );
  const retained = await retainedFiles(
    context,
    input.retainedFiles,
    input.basis,
    prepared,
    input.finalPlan,
    completion.refusal,
    true,
  );
  if (
    completion.refusal &&
    input.finalPlan.root === context.request.execution.executionRoot &&
    input.finalPlan.path === context.request.plan.path &&
    prepared.index &&
    !(await dataRead(context, prepared.index))
      .split('\0')
      .some((entry) => entry.slice(entry.indexOf('\t') + 1) === context.request.plan.path)
  ) {
    await unpublishedSourceGuard(context, input.finalPlan);
    if (!retainedOriginal(input.finalPlan, retained))
      fail('MISSING_EVIDENCE', 'unpublished original plan requires its exact retention proof');
  }
  if (!same(current.snapshot, await snapshot(context)))
    fail('CONTENT_DRIFT', 'retained-file observations changed during sealing');
  const oldProduct = productManifest(context, oldManifest, retained);
  const currentProduct = productManifest(context, current.manifest, retained);
  const before = new Map(oldProduct.map((entry) => [entry[0], entry]));
  const after = new Map(currentProduct.map((entry) => [entry[0], entry]));
  if (
    unpublishedSourceRefusal(context, input.finalPlan, completion.refusal) &&
    (before.has(context.request.plan.path) || after.has(context.request.plan.path))
  )
    fail('AUTHORITY_MISMATCH', 'source-only refusal cannot adopt or publish an execution plan');
  if (context.request.plan.path !== input.finalPlan.path && after.has(context.request.plan.path))
    fail('RECHECK_REQUIRED', 'old execution plan remains after archival');
  const allowedPlan = executionPlanPaths(context, input.finalPlan);
  const removedCopy = await executionPlanCopyRemoval(context, prepared, input.finalPlan, current);
  const changes = [...new Set([...before.keys(), ...after.keys()])]
    .filter(
      (name) =>
        !allowedPlan.has(name) &&
        !(name === removedCopy && before.has(name) && !after.has(name)) &&
        !same(before.get(name), after.get(name)),
    )
    .map((name) => [name, before.get(name), after.get(name)]);
  if (!Array.isArray(input.judgments))
    fail('INVALID_PAYLOAD', 'formatting judgments must be an array');
  let acceptedGates = prepared.gates;
  if (input.renewedGates !== undefined) {
    acceptedGates = await acceptanceAt(
      context,
      input.renewedGates,
      current.snapshot,
      current.manifest,
    );
    if (input.judgments.length !== 0)
      fail(
        'INVALID_PAYLOAD',
        'renewed acceptance and preserved formatting checks are separate routes',
      );
  } else await formattingChecks(context, input.judgments, changes);
  if (context.authorization.mode === 'in-place-no-delivery') {
    if (input.expectedTree !== null || current.snapshot.head !== context.authorization.baseHead)
      fail('AUTHORITY_MISMATCH', 'in-place without delivery cannot stage a forced commit');
  } else await stagedTree(context, input.expectedTree, currentProduct);
  const manifest = await data(context, `sealed-manifest-${input.sealId}.txt`, current.manifest);
  const deliverables =
    input.retainedFiles === undefined
      ? {}
      : {
          retainedFiles: input.retainedFiles,
          deliverablesManifest: await data(
            context,
            `sealed-deliverables-${input.sealId}.txt`,
            currentProduct,
          ),
        };
  return record(context, `sealed-${input.sealId}.json`, {
    ...base(context),
    sealId: input.sealId,
    agentHandle: input.agentHandle,
    basis: input.basis,
    snapshot: current.snapshot,
    manifest,
    finalPlan: input.finalPlan,
    expectedTree: input.expectedTree,
    judgments: input.judgments,
    ...(completion.refusal ? { archivalRefusal: completion } : {}),
    ...deliverables,
    acceptedGates,
  });
}
async function sealed(context, ref) {
  const value = await readRecord(context, ref);
  exact(
    value,
    [
      'protocol',
      'runId',
      'requestDigest',
      'sealId',
      'agentHandle',
      'basis',
      'snapshot',
      'manifest',
      'finalPlan',
      'expectedTree',
      'judgments',
      'acceptedGates',
    ],
    ['archivalRefusal', 'retainedFiles', 'deliverablesManifest'],
  );
  await agent(context, value.agentHandle);
  snapshotShape(value.snapshot);
  const prepared = await preparation(context, value.basis);
  if (value.archivalRefusal) {
    const proof = value.archivalRefusal;
    exact(proof, ['beforeDigest', 'afterDigest', 'archivedPath', 'refusal']);
    refusalShape(proof.refusal);
    const source = context.request.plan;
    const expectedArchive = path.posix.join(
      path.posix.dirname(source.path),
      'archive',
      path.posix.basename(source.path),
    );
    const root =
      context.request.policy.visibility === 'hidden'
        ? context.root
        : context.request.execution.executionRoot;
    if (
      source.path.split('/').includes('archive') ||
      proof.archivedPath !== expectedArchive ||
      proof.beforeDigest !== prepared.plan.digest ||
      proof.afterDigest !== value.finalPlan.digest ||
      (value.finalPlan.root !== root &&
        !unpublishedSourceRefusal(context, value.finalPlan, proof.refusal)) ||
      value.finalPlan.path !== source.path
    )
      fail('FOREIGN_RECORD', 'refused archival provenance changed');
    if (proof.refusal.evidence.kind === 'caller-observed')
      await retainedArchivalRefusal(
        context,
        proof.refusal.evidence.record,
        proof.refusal.reason,
        value.basis,
        prepared,
        value.finalPlan,
        proof.archivedPath,
      );
  }
  await artifact(prepared.manifest, [context.root]);
  await artifact(value.manifest, [context.root]);
  const retained = await retainedFiles(
    context,
    value.retainedFiles,
    value.basis,
    prepared,
    value.finalPlan,
    value.archivalRefusal?.refusal,
  );
  if (
    (value.retainedFiles === undefined) !== (value.deliverablesManifest === undefined) ||
    (value.deliverablesManifest !== undefined &&
      !same(
        await dataRead(context, value.deliverablesManifest),
        productManifest(context, await dataRead(context, value.manifest), retained),
      ))
  )
    fail('FOREIGN_RECORD', 'sealed deliverables projection changed');
  if (
    unpublishedSourceRefusal(context, value.finalPlan, value.archivalRefusal?.refusal) &&
    [
      ...(await dataRead(context, prepared.manifest)),
      ...(await dataRead(context, value.manifest)),
    ].some((entry) => entry[0] === context.request.plan.path)
  )
    fail('FOREIGN_RECORD', 'source-only refusal includes an execution plan');
  for (const item of value.judgments)
    await evidence(item, context.request, context, context.deps, true);
  await acceptanceAt(
    context,
    value.acceptedGates,
    same(value.acceptedGates, prepared.gates) ? prepared.snapshot : value.snapshot,
    await dataRead(
      context,
      same(value.acceptedGates, prepared.gates) ? prepared.manifest : value.manifest,
    ),
  );
  return value;
}
async function sealRetentions(context, seal) {
  if (seal.retainedFiles === undefined) return [];
  return retainedFiles(
    context,
    seal.retainedFiles,
    seal.basis,
    await preparation(context, seal.basis),
    seal.finalPlan,
    seal.archivalRefusal?.refusal,
  );
}
async function handoffReference(context) {
  const file = path.join(context.run, 'handoff.json');
  return reference(context, file, await safeRead(file, MAX_CONTROL_BYTES));
}
async function makeHandoff(context, input) {
  await agent(context, input.agentHandle);
  if (context.handoff) fail('INVALID_STATE', 'product authority already ended');
  const seal = await sealed(context, input.seal);
  const current = await inspect(context);
  const manifest = await dataRead(context, seal.manifest);
  const retained = await sealRetentions(context, seal);
  for (const item of retained) await retainedFileLive(context, item, true);
  if (!same(manifest, current.manifest))
    fail('CONTENT_DRIFT', 'output changed after the completion seal');
  const mode = context.authorization?.mode;
  if (!mode) fail('INVALID_STATE', 'handoff needs verified delivery mode');
  const head = current.snapshot.head;
  // A `created` checkout commits only on its recorded delivery branch; without a commit it has none.
  if (
    context.transition?.branchSource === 'created' &&
    !context.branchRecord &&
    head !== context.authorization.creationOid
  )
    fail('INVALID_STATE', 'record the created delivery branch before its first commit');
  let finalPlan = input.finalPlan;
  let dirty = false;
  const retainedPlan = retainedOriginal(seal.finalPlan, retained);
  const sourceOnly = unpublishedSourceRefusal(
    context,
    seal.finalPlan,
    seal.archivalRefusal?.refusal,
  );
  if (sourceOnly) await unpublishedSourceGuard(context, seal.finalPlan);
  if (mode === 'in-place-no-delivery') {
    if (
      !same(current.snapshot, seal.snapshot) ||
      input.head !== context.authorization.baseHead ||
      input.head !== head ||
      Object.hasOwn(finalPlan, 'commit')
    )
      fail('AUTHORITY_MISMATCH', 'in-place output cannot be silently committed');
    dirty =
      (await git(context.deps, context.request.execution.executionRoot, [
        'status',
        '--porcelain',
        '--untracked-files=all',
      ])) !== '';
  } else {
    oid(input.head);
    if (
      input.head !== head ||
      (await git(context.deps, context.root, ['rev-parse', `${head}^{tree}`])) !== seal.expectedTree
    )
      fail('CONTENT_DRIFT', 'committed tree differs from sealed staged output');
    if (
      head !== seal.snapshot.head &&
      (await git(context.deps, context.root, ['rev-parse', `${head}^`])) !== seal.snapshot.head
    )
      fail('CONTENT_DRIFT', 'handoff commit is not the sealed parent child');
    dirty = await retainedCheckout(context, retained);
    if (
      context.request.policy.visibility === 'standard' &&
      !sourceOnly &&
      !retainedPlan &&
      (!Object.hasOwn(finalPlan, 'commit') ||
        finalPlan.commit !== head ||
        finalPlan.path !== seal.finalPlan.path ||
        finalPlan.digest !== seal.finalPlan.digest)
    )
      fail('MISSING_EVIDENCE', 'standard delivery requires exact committed archive identity');
  }
  if (
    sourceOnly ||
    retainedPlan ||
    context.request.policy.visibility === 'hidden' ||
    mode === 'in-place-no-delivery'
  ) {
    if (!same(finalPlan, seal.finalPlan))
      fail('FOREIGN_RECORD', 'private/uncommitted archive changed');
    const bytes = await artifact(finalPlan, context.request.allowedRoots);
    const retained = path.join(context.run, 'final-plan.md');
    await runtimeGuard(context.request, context.deps, true, retained);
    await exclusive(retained, bytes);
    finalPlan = reference(context, retained, bytes);
  } else await gitArtifact(finalPlan, context, context.deps);
  return record(context, 'handoff.json', {
    ...base(context),
    agentHandle: input.agentHandle,
    seal: input.seal,
    mode,
    execution: context.request.execution,
    snapshot: current.snapshot,
    finalPlan,
    planOrigin: seal.finalPlan,
    head,
    dirty,
  });
}
async function removedExecution(context) {
  const root = context.request.execution.executionRoot;
  let exists = true;
  try {
    await lstat(root);
  } catch (error) {
    if (error.code === 'ENOENT') exists = false;
    else throw error;
  }
  if (exists || (await worktrees(context.deps, context.root)).some((item) => item.root === root))
    fail('CONTENT_DRIFT', 'claimed cleanup did not remove the execution worktree');
}
// Completion may retain an owned checkout only through its sealed obstruction and actual owner record.
async function retainedExecution(context, bound) {
  const transition = context.transition;
  if (
    !context.handoff ||
    context.handoff.mode !== 'owned-worktree' ||
    context.request.execution.origin !== 'effective-flow-created' ||
    !transition?.ownership ||
    !transition.ownershipProof
  )
    fail('AUTHORITY_MISMATCH', 'retained cleanup needs captured worktree ownership');
  async function liveCheckout() {
    try {
      await executionGuard(context.request, context.deps, context.handoff.head);
    } catch (error) {
      if (['ENOENT', 'REPOSITORY_MISMATCH'].includes(error.code))
        fail('CONTENT_DRIFT', 'retained cleanup checkout no longer matches its handoff');
      throw error;
    }
  }
  await liveCheckout();
  await verifyHandoff(context, context.handoff);
  const seal = await sealed(context, context.handoff.seal);
  const retained = await sealRetentions(context, seal);
  const executionItems = retained.filter(
    (item) => item.fileRef.root === context.request.execution.executionRoot,
  );
  if (!executionItems.length)
    fail('MISSING_EVIDENCE', 'retained cleanup needs a sealed execution obstruction');
  const original = await dataRead(context, transition.ownershipProof);
  const origin = transition.ownership;
  if (
    origin.root !== context.root ||
    origin.path !== `.effective-flow/worktree-runs/${original.recordId}.json`
  )
    fail('AUTHORITY_MISMATCH', 'retained cleanup needs the canonical captured lifecycle record');
  const bytes = await safeRead(path.join(origin.root, origin.path), MAX_CONTROL_BYTES);
  const ownership = { ...origin, digest: contentDigest(bytes) };
  const current = await lifecycleProof(
    context,
    ownership,
    context.authorization,
    context.request.execution,
    false,
    true,
  );
  const immutable = ({ status, reason, updatedAt, ...identity }) => identity;
  if (
    !same(immutable(original), immutable(current)) ||
    Date.parse(current.updatedAt) < Date.parse(original.updatedAt) ||
    Date.parse(current.updatedAt) < Date.parse(current.createdAt)
  )
    fail('AUTHORITY_MISMATCH', 'retained lifecycle changed its immutable creation identity');
  const reason = [
    ...executionItems.map((item) => item.visibleReport),
    ...(current.reason === null ? [] : [current.reason]),
  ].join(' ');
  const proof = { ownership, record: current, reason };
  if (bound !== undefined && !same(await dataRead(context, bound), proof))
    fail('CONTENT_DRIFT', 'retained cleanup lifecycle proof changed');
  // Repeat owner observation after checkout and inventory checks; the receipt binds these exact bytes.
  await noLifecycleLock(context);
  if (!(await safeRead(path.join(origin.root, origin.path), MAX_CONTROL_BYTES)).equals(bytes))
    fail('CONTENT_DRIFT', 'retained lifecycle changed during cleanup verification');
  await liveCheckout();
  return proof;
}
async function verifyHandoff(context, value, ignoreLive = false) {
  exact(value, [
    'protocol',
    'runId',
    'requestDigest',
    'agentHandle',
    'seal',
    'mode',
    'execution',
    'snapshot',
    'finalPlan',
    'planOrigin',
    'head',
    'dirty',
  ]);
  await agent(context, value.agentHandle);
  one(value.mode, MODES);
  snapshotShape(value.snapshot);
  if (
    !context.authorization ||
    value.mode !== context.authorization.mode ||
    !same(value.execution, context.request.execution) ||
    value.head !== value.snapshot.head ||
    typeof value.dirty !== 'boolean'
  )
    fail('FOREIGN_RECORD', 'handoff identity changed');
  const seal = await sealed(context, value.seal);
  if (
    !same(value.planOrigin, seal.finalPlan) ||
    value.finalPlan.digest !== seal.finalPlan.digest ||
    (Object.hasOwn(value.finalPlan, 'commit') && value.finalPlan.path !== seal.finalPlan.path)
  )
    fail('FOREIGN_RECORD', 'handoff plan differs from sealed archival outcome');
  const manifest = await dataRead(context, seal.deliverablesManifest ?? seal.manifest);
  const retained = await sealRetentions(context, seal);
  await evidence(value.finalPlan, context.request, context, context.deps, true);
  if (
    value.mode !== 'in-place-no-delivery' &&
    !same(
      await treeContents(
        context,
        await git(context.deps, context.root, ['rev-parse', `${value.head}^{tree}`]),
      ),
      manifest,
    )
  )
    fail('CONTENT_DRIFT', 'committed handoff content changed');
  if (Object.hasOwn(value.finalPlan, 'commit')) {
    if (value.finalPlan.commit !== value.head) fail('CONTENT_DRIFT', 'committed plan head changed');
  } else {
    const sourceOnly = unpublishedSourceRefusal(
      context,
      seal.finalPlan,
      seal.archivalRefusal?.refusal,
    );
    if (sourceOnly || retainedOriginal(seal.finalPlan, retained)) {
      if (
        value.finalPlan.root !== context.root ||
        path.join(value.finalPlan.root, value.finalPlan.path) !==
          path.join(context.run, 'final-plan.md')
      )
        fail('FOREIGN_RECORD', 'unpublished source plan was not retained in this run');
    } else await artifact(value.planOrigin, context.request.allowedRoots);
    if (value.finalPlan.digest !== value.planOrigin.digest)
      fail('CONTENT_DRIFT', 'retained private plan changed');
  }
  // A live checkout remains content-bound. A removed owned checkout grants only runtime transport.
  let exists = true;
  try {
    await lstat(value.execution.executionRoot);
  } catch (error) {
    if (error.code === 'ENOENT') exists = false;
    else throw error;
  }
  if (exists) {
    for (const item of retained)
      if (item.fileRef.root === value.execution.executionRoot)
        await retainedFileLive(context, item, true);
    if (
      value.mode !== 'in-place-no-delivery' &&
      value.dirty !== (await retainedCheckout(context, retained))
    )
      fail('CONTENT_DRIFT', 'retained checkout dirt changed');
  }
  if (exists && !ignoreLive) {
    if (context.checkoutReturn) {
      const returned = context.checkoutReturn;
      exact(returned, [
        'protocol',
        'runId',
        'requestDigest',
        'handoff',
        'execution',
        'snapshot',
        'delivery',
      ]);
      if (!same(returned.handoff, await handoffReference(context)))
        fail('FOREIGN_RECORD', 'checkout return belongs to another handoff');
      const actual = await snapshot(context, returned.execution);
      if (!same(actual, returned.snapshot)) fail('CONTENT_DRIFT', 'restored checkout changed');
    } else if (!same(value.snapshot, await snapshot(context)))
      fail('CONTENT_DRIFT', 'handoff checkout changed');
  } else if (!exists) {
    if (value.execution.origin !== 'effective-flow-created' || value.mode !== 'owned-worktree')
      fail('AUTHORITY_MISMATCH', 'external or in-place checkout cannot disappear');
    await removedExecution(context);
  }
  if (
    value.execution.branch !== null &&
    (await git(context.deps, context.root, [
      'rev-parse',
      `refs/heads/${value.execution.branch}`,
    ])) !== value.head
  )
    fail('CONTENT_DRIFT', 'delivery branch advanced after handoff');
  await policyUnchanged(context);
  return value;
}
async function recordReturn(context, input) {
  await agent(context, input.agentHandle);
  if (
    !context.handoff ||
    context.handoff.mode !== 'in-place-delivery' ||
    !context.authorization.returnCheckout ||
    context.checkoutReturn
  )
    fail('INVALID_STATE', 'only the configured in-place handback can record one checkout restore');
  await verifyHandoff(context, context.handoff, true);
  const expected = context.authorization.returnCheckout;
  const head = await git(context.deps, context.root, ['rev-parse', 'HEAD']);
  const execution = {
    ...context.request.execution,
    branch: expected.branch,
    head,
    origin: 'in-place',
  };
  await executionGuard({ ...context.request, execution }, context.deps, head);
  const seal = await sealed(context, context.handoff.seal);
  await retainedCheckout(context, await sealRetentions(context, seal));
  const delivery = await gateReceipt(context, input.delivery);
  if (
    delivery.gate !== 'delivery' ||
    delivery.outcome !== 'passed' ||
    !same(delivery.snapshot, context.handoff.snapshot)
  )
    fail('MISSING_EVIDENCE', 'checkout restoration needs the actual completed delivery gate');
  if (head !== expected.head) {
    await git(context.deps, context.root, ['merge-base', '--is-ancestor', expected.head, head]);
    await git(context.deps, context.root, [
      'merge-base',
      '--is-ancestor',
      context.handoff.head,
      head,
    ]);
  }
  return record(context, 'checkout-return.json', {
    ...base(context),
    handoff: await handoffReference(context),
    execution,
    snapshot: await snapshot(context, execution),
    delivery: input.delivery,
  });
}
async function carriedGate(context, ref, handoff) {
  const seal = await sealed(context, handoff.seal);
  return seal.acceptedGates.some((item) => same(item, ref));
}

async function terminalRecord(context, ref) {
  return validateTerminalValue(context, await readRecord(context, ref));
}
async function validateTerminalValue(context, value) {
  exact(value, [
    'protocol',
    'runId',
    'requestDigest',
    'status',
    'sourcePlan',
    'finalPlan',
    'finalCheckout',
    'gates',
    'retainedWorktree',
    'pilotStatus',
    'conclusion',
    'nextWorkflow',
    'handoff',
    'checkoutReturn',
  ]);
  one(value.status, ['DONE', 'ABORT']);
  text(value.conclusion);
  text(value.nextWorkflow);
  one(value.pilotStatus, ['not-applicable', 'finalized', 'pending-unproven']);
  if (!same(value.sourcePlan, context.request.plan))
    fail('FOREIGN_RECORD', 'terminal source plan association changed');
  exact(value.finalCheckout, [
    'repositoryIdentity',
    'executionRoot',
    'branch',
    'head',
    'snapshot',
    'worktreeRemoved',
  ]);
  const checkout = value.finalCheckout;
  oid(checkout.head);
  snapshotShape(checkout.snapshot);
  if (checkout.head !== checkout.snapshot.head)
    fail('FOREIGN_RECORD', 'terminal head differs from its snapshot');
  if (
    checkout.repositoryIdentity !== context.identity ||
    checkout.executionRoot !== context.request.execution.executionRoot ||
    checkout.branch !== context.request.execution.branch ||
    typeof checkout.worktreeRemoved !== 'boolean'
  )
    fail('FOREIGN_RECORD', 'terminal checkout is foreign');
  if (!Array.isArray(value.gates)) fail('INVALID_STATE', 'gates must be an array');
  if (value.retainedWorktree !== null) {
    exact(value.retainedWorktree, ['root', 'dirty', 'reason']);
    if (
      value.retainedWorktree.root !== checkout.executionRoot ||
      typeof value.retainedWorktree.dirty !== 'boolean'
    )
      fail('INVALID_STATE', 'invalid retained checkout');
    text(value.retainedWorktree.reason);
  }
  await evidence(value.finalPlan, context.request, context, context.deps, true);
  if (value.status === 'DONE') {
    const returnRef = context.checkoutReturn
      ? reference(
          context,
          path.join(context.run, 'checkout-return.json'),
          await safeRead(path.join(context.run, 'checkout-return.json')),
        )
      : null;
    if (!same(value.checkoutReturn, returnRef))
      fail('FOREIGN_RECORD', 'terminal checkout return association changed');
    if (!context.handoff || !same(value.handoff, await handoffReference(context)))
      fail('MISSING_EVIDENCE', 'success requires a sealed product handoff');
    const handoff = await verifyHandoff(context, context.handoff);
    const seal = await sealed(context, handoff.seal);
    const refusal = seal.archivalRefusal?.refusal;
    if (refusal?.evidence.kind === 'caller-observed') {
      const observation = await readRecord(context, refusal.evidence.record);
      if (!value.conclusion.includes(observation.visibleReport))
        fail('MISSING_EVIDENCE', 'completion must disclose the caller-observed archival refusal');
    }
    for (const item of await sealRetentions(context, seal))
      if (!value.conclusion.includes(item.visibleReport))
        fail('MISSING_EVIDENCE', 'completion must disclose every retained file');
    if (
      !same(value.finalPlan, handoff.finalPlan) ||
      !same(checkout.snapshot, handoff.snapshot) ||
      checkout.head !== handoff.head
    )
      fail('CONTENT_DRIFT', 'terminal does not match verified handoff');
    if (await outstanding(context))
      fail('OUTSTANDING_QUESTION', 'success cannot bypass an unanswered user gate');
    if (value.pilotStatus === 'pending-unproven')
      fail('INCOMPLETE_GATES', 'success cannot hide unproven pilot finalization');
    if (value.gates.length !== REQUIRED_GATES.length)
      fail('INCOMPLETE_GATES', 'success requires every build gate');
    if (
      handoff.dirty &&
      ((handoff.mode !== 'in-place-no-delivery' && seal.retainedFiles === undefined) ||
        !value.retainedWorktree?.dirty ||
        checkout.worktreeRemoved)
    )
      fail('INCOMPLETE_GATES', 'authorized uncommitted output must be reported visibly');
    if (!handoff.dirty && value.retainedWorktree?.dirty)
      fail('INCOMPLETE_GATES', 'success cannot hide unexpected dirty retained work');
    if (checkout.worktreeRemoved) await removedExecution(context);
    else if (
      context.request.execution.origin === 'effective-flow-created' &&
      value.retainedWorktree === null
    )
      fail('INCOMPLETE_GATES', 'retained owned checkout must be reported');
  } else {
    if (value.handoff !== null && !same(value.handoff, await handoffReference(context)))
      fail('FOREIGN_RECORD', 'abort handoff association changed');
    await evidence(value.finalPlan, context.request, context, context.deps, true);
  }
  const seen = new Set();
  const receipts = [];
  for (const ref of value.gates) receipts.push(await gateReceipt(context, ref));
  // A fully passing final validation supersedes a provisional Phase 5 limited validation.
  const finalPassed = receipts.some(
    (receipt) => receipt.gate === 'final-validation' && receipt.outcome === 'passed',
  );
  for (const [position, ref] of value.gates.entries()) {
    const receipt = receipts[position];
    if (seen.has(receipt.gate)) fail('INCOMPLETE_GATES', 'duplicate gate receipt');
    seen.add(receipt.gate);
    if (
      value.status === 'DONE' &&
      receipt.gate === 'cleanup' &&
      context.request.execution.origin === 'effective-flow-created' &&
      !checkout.worktreeRemoved
    ) {
      if (receipt.retainedOwnership === undefined)
        fail(
          'MISSING_EVIDENCE',
          'retained owned checkout requires its actual cleanup lifecycle proof',
        );
      const proof = await dataRead(context, receipt.retainedOwnership);
      if (!value.retainedWorktree?.reason.includes(proof.reason))
        fail('MISSING_EVIDENCE', 'terminal must disclose its verified cleanup retention reason');
    }

    if (
      [...ACCEPTANCE_GATES, ...POST_HANDOFF_GATES].includes(receipt.gate) &&
      !same(receipt.snapshot, checkout.snapshot) &&
      !(
        context.handoff &&
        ACCEPTANCE_GATES.includes(receipt.gate) &&
        (await carriedGate(context, ref, context.handoff))
      )
    )
      fail('CONTENT_DRIFT', 'final acceptance gate has a stale content basis');
    if (
      receipt.gate === 'pilot-finalization' &&
      (value.pilotStatus === 'not-applicable') !== (receipt.outcome === 'not-applicable')
    )
      fail('INCOMPLETE_GATES', 'pilot outcome contradicts finalization receipt');
    if (receipt.outcome === 'limited' && !(receipt.gate === 'validation' && finalPassed)) {
      if (value.status === 'DONE' && !(await acceptedOutcome(context, receipt)))
        fail('INCOMPLETE_GATES', 'limited validation completes only on a recorded pr lane');
      if (!value.conclusion.includes(limitationText(receipt.prerequisite)))
        fail('MISSING_EVIDENCE', 'the conclusion must disclose the limited validation');
    }
  }
  if (value.status === 'DONE' && REQUIRED_GATES.some((gate) => !seen.has(gate)))
    fail('INCOMPLETE_GATES', 'missing required gate');
  return value;
}

// Remote validation remains execution evidence. The admitted original validator judges the gate.
async function remoteAdmission(context, input) {
  if (input.validatorHandle === (await agentHandle(context)))
    fail('AGENT_MISMATCH', 'the build runner cannot admit itself as its independent validator');
  return verifyProtectedBootstrap({
    runtimeStateRoot: context.root,
    repositoryIdentity: context.identity,
    runId: context.request.runId,
    requestDigest: context.requestDigest,
    validatorHandle: input.validatorHandle,
    gate: input.gate,
    bootstrapRef: input.bootstrapRef,
  });
}

async function validationAwaitAdmission(context, input) {
  text(input.validatorHandle);
  one(input.gate, ['validation', 'final-validation']);
  await noLifecycleLock(context);
  if (!context.request.remoteValidation?.requiredGates.includes(input.gate))
    fail('REMOTE_VALIDATION_REQUIRED', 'the original request must require this remote gate');
  if (input.validatorHandle === (await agentHandle(context)))
    fail('AGENT_MISMATCH', 'the build runner cannot be its independent validator');
  const root = protectedValidationRoot(context.root),
    matches = [];
  let entries;
  try {
    entries = await readdir(path.join(root, 'bootstraps'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return {
      state: 'pending',
      bootstrapRef: null,
      diagnostic: 'Waiting for the trusted host to admit this actual validator',
    };
  }
  for (const name of entries) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.json$/.test(name))
      fail('INVALID_STATE', 'unexpected protected bootstrap entry');
    const bytes = await safeValidationRead(path.join(root, 'bootstraps', name), MAX_CONTROL_BYTES);
    const bootstrap = validateBootstrap(parseValidationJSON(bytes)),
      admission = bootstrap.admission;
    if (
      admission.runtimeStateRoot !== context.root ||
      admission.repositoryIdentity !== context.identity ||
      admission.runId !== context.request.runId ||
      admission.requestDigest !== context.requestDigest ||
      admission.validatorHandle !== input.validatorHandle ||
      admission.gate !== input.gate
    )
      continue;
    if (bootstrap.policyDigest !== context.request.remoteValidation.policyDigest)
      fail('DIGEST_MISMATCH', 'host admission policy differs from original remote requirement');
    const bootstrapRef = { root, path: 'bootstraps/' + name, digest: contentDigest(bytes) };
    await remoteAdmission(context, { ...input, bootstrapRef });
    matches.push(bootstrapRef);
  }
  if (matches.length > 1)
    fail('INVALID_STATE', 'multiple host admissions for one validator and gate');
  return matches.length
    ? {
        state: 'admitted',
        bootstrapRef: matches[0],
        diagnostic: 'Protected host admission is available',
      }
    : {
        state: 'pending',
        bootstrapRef: null,
        diagnostic: 'Waiting for the trusted host to admit this actual validator',
      };
}

async function validationRequest(context, input) {
  if (!context.transition || context.handoff)
    fail('INVALID_STATE', 'remote validation requires active verified execution');
  identifier(input.validationId);
  text(input.validatorHandle);
  one(input.gate, ['validation', 'final-validation']);
  await noLifecycleLock(context);
  if (!context.request.remoteValidation?.requiredGates.includes(input.gate))
    fail(
      'REMOTE_VALIDATION_REQUIRED',
      'remote gate must be required by the original immutable request',
    );
  const bootstrap = await remoteAdmission(context, input);
  if (context.request.remoteValidation.policyDigest !== bootstrap.policyDigest)
    fail('DIGEST_MISMATCH', 'host policy differs from original remote requirement');
  const current = await inspect(context);
  for (const name of await readdir(context.run)) {
    if (!/^validation-request-[A-Za-z0-9_-]+\.json$/.test(name)) continue;
    const previous = await localRecord(context, name);
    if (previous.gate === input.gate && same(previous.snapshot, current.snapshot))
      fail('COLLISION', 'this validator gate/content already has an immutable remote request');
  }
  const trackedPaths = (
    await git(context.deps, context.request.execution.executionRoot, ['ls-files', '-z'], [0], true)
  )
    .toString('utf8')
    .split('\0')
    .filter(Boolean);
  const exported = await projectSource({
    executionRoot: context.request.execution.executionRoot,
    manifest: [
      ...current.manifest,
      ...trackedPaths
        .filter((name) => !current.manifest.some((entry) => entry[0] === name))
        .map((name) => [name, 'missing']),
    ],
    trackedPaths,
    snapshot: current.snapshot,
  });
  if (!same((await inspect(context)).snapshot, current.snapshot))
    fail('CONTENT_DRIFT', 'source changed while preparing validation request');
  const exportManifestRef = await data(
    context,
    `validation-export-${input.validationId}.txt`,
    exported,
  );
  return record(context, `validation-request-${input.validationId}.json`, {
    ...base(context),
    ...(context.completionProof ?? {}),
    validationProtocol: PROTECTED_VALIDATION_PROTOCOL,
    validationId: input.validationId,
    execution: context.request.execution,
    validatorHandle: input.validatorHandle,
    gate: input.gate,
    bootstrapRef: input.bootstrapRef,
    snapshot: current.snapshot,
    exportManifestRef,
    policyDigest: bootstrap.policyDigest,
    commands: bootstrap.policy.commands,
    nativeCases: bootstrap.policy.nativeCases,
    environment: bootstrap.policy.environment,
    nonce: randomBytes(24).toString('hex'),
    requestedAt: new Date().toISOString(),
  });
}
async function remoteRequest(context, ref, handle) {
  const request = await readRecord(context, ref);
  exact(
    request,
    [
      'protocol',
      'runId',
      'requestDigest',
      'validationProtocol',
      'validationId',
      'execution',
      'validatorHandle',
      'gate',
      'bootstrapRef',
      'snapshot',
      'exportManifestRef',
      'policyDigest',
      'commands',
      'nativeCases',
      'environment',
      'nonce',
      'requestedAt',
    ],
    COMPLETION_PROOF_FIELDS,
  );
  if (
    request.validationProtocol !== PROTECTED_VALIDATION_PROTOCOL ||
    path.basename(ref.path) !== `validation-request-${identifier(request.validationId)}.json`
  )
    fail('FOREIGN_RECORD', 'invalid validation request reference');
  if (request.validatorHandle !== handle)
    fail('AGENT_MISMATCH', 'only the original admitted validator may poll');
  executionShape(request.execution);
  if (!same(request.execution, context.request.execution))
    fail('REPOSITORY_MISMATCH', 'validation request execution changed');
  one(request.gate, ['validation', 'final-validation']);
  snapshotShape(request.snapshot);
  digest(request.policyDigest);
  if (!/^[a-f0-9]{48}$/.test(request.nonce) || !Number.isFinite(Date.parse(request.requestedAt)))
    fail('INVALID_STATE', 'invalid remote request identity');
  validateExportManifest(await dataRead(context, request.exportManifestRef));
  return request;
}
async function validationResult(context, input) {
  await noLifecycleLock(context);
  const request = await remoteRequest(context, input.requestRef, input.validatorHandle);
  const bootstrap = await remoteAdmission(context, request);
  if (!same(request.snapshot, (await inspect(context)).snapshot))
    fail(
      'CONTENT_DRIFT',
      'remote result no longer judges current HEAD/index/tracked/untracked content',
    );
  if (
    request.policyDigest !== bootstrap.policyDigest ||
    !equalValidation(request.commands, bootstrap.policy.commands) ||
    !equalValidation(request.nativeCases, bootstrap.policy.nativeCases) ||
    !equalValidation(request.environment, bootstrap.policy.environment)
  )
    fail('DIGEST_MISMATCH', 'request policy differs from host admission');
  const result = await verifyProtectedResult({
    request,
    requestRef: input.requestRef,
    bootstrap,
    bootstrapRef: request.bootstrapRef,
  });
  if (!same(request.snapshot, (await inspect(context)).snapshot))
    fail('CONTENT_DRIFT', 'source changed while reading remote result');
  return result;
}

async function admittedRemoteGate(context, gate) {
  const root = protectedValidationRoot(context.root);
  let names;
  try {
    names = await readdir(path.join(root, 'bootstraps'));
  } catch (error) {
    if (error.code === 'ENOENT') return false;
    throw error;
  }
  for (const name of names) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,79}\.json$/.test(name))
      fail('INVALID_STATE', 'unexpected protected bootstrap entry');
    const bytes = await safeValidationRead(path.join(root, 'bootstraps', name), MAX_CONTROL_BYTES);
    const bootstrap = validateBootstrap(parseValidationJSON(bytes)),
      admission = bootstrap.admission;
    if (
      admission.runtimeStateRoot === context.root &&
      admission.repositoryIdentity === context.identity &&
      admission.runId === context.request.runId &&
      admission.requestDigest === context.requestDigest &&
      admission.gate === gate
    ) {
      await remoteAdmission(context, {
        ...admission,
        bootstrapRef: { root, path: 'bootstraps/' + name, digest: contentDigest(bytes) },
      });
      return true;
    }
  }
  return false;
}

async function remoteGate(context, input, current) {
  if (!['validation', 'final-validation'].includes(input.gate)) {
    if (
      input.validationRequest !== undefined ||
      input.validationResult !== undefined ||
      input.validatorHandle !== undefined
    )
      fail('INVALID_PAYLOAD', 'remote validation fields require a validation gate');
    return null;
  }
  const requests = [];
  for (const name of await readdir(context.run))
    if (/^validation-request-[A-Za-z0-9_-]+\.json$/.test(name)) {
      const request = await localRecord(context, name);
      if (request.gate === input.gate) requests.push({ request, name });
    }
  const admitted =
    context.request.remoteValidation?.requiredGates.includes(input.gate) ||
    (await admittedRemoteGate(context, input.gate));
  if (!requests.length && admitted)
    fail(
      'REMOTE_VALIDATION_REQUIRED',
      'a protected host admission requires its original matching remote request',
    );
  if (!requests.length) {
    if (
      input.validationRequest !== undefined ||
      input.validationResult !== undefined ||
      input.validatorHandle !== undefined
    )
      fail('FOREIGN_RECORD', 'remote request does not exist');
    return null;
  }
  const matching = requests.filter(({ request }) => same(request.snapshot, current));
  if (matching.length !== 1)
    fail('CONTENT_DRIFT', 'remote validation gate needs exactly one request for current content');
  if (
    input.validationRequest === undefined ||
    input.validationResult === undefined ||
    input.validatorHandle === undefined
  )
    fail(
      'REMOTE_VALIDATION_REQUIRED',
      'retained text or a user reply cannot discharge a required remote gate',
    );
  const selected = matching[0];
  if (path.basename(input.validationRequest.path) !== selected.name)
    fail('FOREIGN_RECORD', 'wrong remote request for gate');
  const result = await validationResult(context, {
    requestRef: input.validationRequest,
    validatorHandle: input.validatorHandle,
  });
  if (result.state !== 'verified')
    fail('REMOTE_VALIDATION_PENDING', 'remote backend evidence is not verified');
  if (!same(result.resultRef, input.validationResult))
    fail('FOREIGN_RECORD', 'wrong remote result for gate');
  const consumed = await record(
    context,
    `validation-consumed-${selected.request.validationId}.json`,
    {
      ...base(context),
      requestRef: input.validationRequest,
      resultRef: result.resultRef,
      validatorHandle: input.validatorHandle,
      gate: input.gate,
      snapshot: current,
    },
  );
  return {
    requestRef: input.validationRequest,
    resultRef: result.resultRef,
    validatorHandle: input.validatorHandle,
    consumed,
  };
}

const SCHEMAS = {
  validate: [],
  'bind-agent': ['agentHandle'],
  'authorize-execution': [
    'agentHandle',
    'mode',
    'executionRoot',
    'branch',
    'baseHead',
    'authority',
  ],
  'transition-execution': ['agentHandle', 'authorization', 'execution', 'ownership'],
  'record-branch': ['agentHandle', 'execution'],
  'prepare-completion': ['agentHandle', 'preparationId', 'gates'],
  'seal-delivery': ['agentHandle', 'sealId', 'basis', 'finalPlan', 'expectedTree', 'judgments'],
  handoff: ['agentHandle', 'seal', 'head', 'finalPlan'],
  'record-return': ['agentHandle', 'delivery'],
  'record-lane': ['agentHandle', 'lane', 'authority'],
  'retain-evidence': ['evidenceId'],
  'validation-await-admission': ['validatorHandle', 'gate'],
  'validation-request': ['validationId', 'validatorHandle', 'gate', 'bootstrapRef'],
  'validation-result': ['requestRef', 'validatorHandle'],
  checkpoint: ['checkpointId', 'agentHandle', 'completed', 'pending', 'evidence'],
  question: [
    'questionId',
    'revision',
    'origin',
    'agentHandle',
    'checkpoint',
    'question',
    'options',
    'responseType',
  ],
  reply: ['question', 'trustedUser'],
  resume: ['question', 'reply', 'agentHandle'],
  receipt: ['gate', 'outcome', 'reason', 'evidence'],
  terminal: [
    'status',
    'finalPlan',
    'finalCheckout',
    'gates',
    'retainedWorktree',
    'pilotStatus',
    'conclusion',
    'nextWorkflow',
  ],
  'verify-terminal': ['terminal'],
  continuation: ['terminal'],
  'verify-continuation': ['continuation'],
};
async function operate(operation, input, context) {
  if (operation === 'validate') {
    if (context.handoff)
      fail('INVALID_STATE', 'dispatch validation cannot restart a handed-back product');
    await planUnchanged(context);
    await policyUnchanged(context);
    await executionGuard(context.request, context.deps, context.request.execution.head);
    const result = {
      request: reference(
        context,
        path.join(context.run, 'request.json'),
        await safeRead(path.join(context.run, 'request.json')),
      ),
      dispatch: {
        protocol: BUILD_RUN_VERSION,
        runId: input.runId,
        requestDigest: input.requestDigest,
        executionRoot: context.request.execution.executionRoot,
      },
    };
    encodeControl(result.dispatch, MAX_DISPATCH_BYTES);
    return result;
  }
  if (operation === 'verify-terminal') {
    const { protocol, runId, requestDigest, ...projection } = await terminalRecord(
      context,
      input.terminal,
    );
    return projection;
  }
  if (operation === 'verify-continuation') {
    const value = await readRecord(context, input.continuation);
    exact(value, [
      'protocol',
      'runId',
      'requestDigest',
      'terminal',
      'source',
      'finalPlan',
      'head',
      'nextWorkflow',
      'restrictions',
    ]);
    const terminal = await terminalRecord(context, value.terminal);
    if (
      !same(value.source, context.request.source) ||
      !same(value.finalPlan, terminal.finalPlan) ||
      value.head !== terminal.finalCheckout.head ||
      value.nextWorkflow !== terminal.nextWorkflow ||
      !same(value.restrictions, context.request.deliveryRestrictions)
    )
      fail('FOREIGN_RECORD', 'continuation does not match terminal');
    const { protocol, runId, requestDigest, ...projection } = value;
    return projection;
  }
  if (operation === 'continuation') {
    const terminal = await terminalRecord(context, input.terminal);
    return record(context, 'continuation.json', {
      ...base(context),
      terminal: input.terminal,
      source: context.request.source,
      finalPlan: terminal.finalPlan,
      head: terminal.finalCheckout.head,
      nextWorkflow: terminal.nextWorkflow,
      restrictions: context.request.deliveryRestrictions,
    });
  }
  await active(context);
  if (operation === 'terminal') {
    const value = {
      ...base(context),
      ...Object.fromEntries(SCHEMAS.terminal.map((key) => [key, input[key]])),
      sourcePlan: context.request.plan,
      handoff: context.handoff ? await handoffReference(context) : null,
      checkoutReturn: context.checkoutReturn
        ? reference(
            context,
            path.join(context.run, 'checkout-return.json'),
            await safeRead(path.join(context.run, 'checkout-return.json')),
          )
        : null,
    };
    encodeControl(value);
    await validateTerminalValue(context, value);
    return record(context, 'terminal.json', value);
  }
  if (context.handoff) {
    if (
      ![
        'checkpoint',
        'question',
        'reply',
        'resume',
        'receipt',
        'record-return',
        'retain-evidence',
      ].includes(operation)
    )
      fail(
        'PRODUCT_AUTHORITY_ENDED',
        'handoff permits only runtime control and remaining gate outcomes',
      );
    if (operation !== 'record-return') await verifyHandoff(context, context.handoff);
  } else if (!['transition-execution', 'record-branch'].includes(operation)) {
    await executionGuard(context.request, context.deps);
    if (context.transition?.ownership !== null && context.transition?.ownership !== undefined) {
      const origin = context.transition.ownership;
      const bytes = await safeRead(path.join(origin.root, origin.path));
      await lifecycleProof(
        context,
        { ...origin, digest: contentDigest(bytes) },
        context.authorization,
        context.request.execution,
      );
    }
    if (COMPLETION_OPERATIONS.includes(operation)) {
      context.completionProof = await recoveredCompletion(context, input);
      if (
        operation === 'receipt' &&
        context.completionProof &&
        !ACCEPTANCE_GATES.includes(input.gate)
      )
        fail('INVALID_PAYLOAD', 'completion recheck requires an acceptance gate');
      if (!context.completionProof) await planUnchanged(context);
    } else if (!['seal-delivery', 'handoff', 'retain-evidence'].includes(operation))
      await planUnchanged(context);
  }
  if (operation === 'validation-await-admission') return validationAwaitAdmission(context, input);
  if (operation === 'validation-request') return validationRequest(context, input);
  if (operation === 'validation-result') return validationResult(context, input);
  if (operation === 'retain-evidence') {
    if (!context.handoff) await policyUnchanged(context);
    return retainEvidence(context, input);
  }
  if (operation === 'authorize-execution') return authorizeExecution(context, input);
  if (operation === 'transition-execution') return transitionExecution(context, input);
  if (operation === 'record-branch') return recordBranch(context, input);
  if (operation === 'prepare-completion') return prepareCompletion(context, input);
  if (operation === 'seal-delivery') return sealDelivery(context, input);
  if (operation === 'handoff') return makeHandoff(context, input);
  if (operation === 'record-return') return recordReturn(context, input);
  if (operation === 'record-lane') return recordLane(context, input);
  if (operation === 'bind-agent')
    return record(context, 'agent.json', {
      ...base(context),
      agentHandle: text(input.agentHandle),
    });
  if (operation === 'checkpoint') {
    await noLifecycleLock(context);
    identifier(input.checkpointId);
    await agent(context, input.agentHandle);
    partition(input.completed, input.pending);
    if (!Array.isArray(input.evidence))
      fail('INVALID_PAYLOAD', 'checkpoint evidence must be an array');
    const current = context.handoff ? context.handoff.snapshot : await snapshot(context);
    await assertCompleted(context, input.completed, input.evidence, current);
    return record(context, `checkpoint-${input.checkpointId}.json`, {
      ...base(context),
      ...Object.fromEntries(SCHEMAS.checkpoint.map((key) => [key, input[key]])),
      ...(context.completionProof ?? {}),
      snapshot: current,
      authority: context.handoff ? 'runtime-only' : 'product',
      execution: context.request.execution,
      handoff: context.handoff ? await handoffReference(context) : null,
    });
  }
  if (operation === 'question') {
    await noLifecycleLock(context);
    if (context.request.runMode !== 'interactive')
      fail('NON_INTERACTIVE', 'originating run cannot relay user questions');
    if (await outstanding(context))
      fail('OUTSTANDING_QUESTION', 'only one outstanding question is allowed');
    identifier(input.questionId);
    one(input.origin, QUESTION_ORIGINS);
    text(input.question);
    strings(input.options);
    one(input.responseType, ['option', 'free-text']);
    if (
      !Number.isSafeInteger(input.revision) ||
      input.revision < 1 ||
      new Set(input.options).size !== input.options.length ||
      (input.responseType === 'option' && input.options.length < 2) ||
      (input.responseType === 'free-text' && input.options.length !== 0)
    )
      fail('INVALID_PAYLOAD', 'invalid question');
    const cp = await checkpoint(context, input.checkpoint);
    await agent(context, input.agentHandle);
    if (cp.agentHandle !== input.agentHandle)
      fail('AGENT_MISMATCH', 'checkpoint belongs to another agent');
    return record(context, `question-${input.questionId}.json`, {
      ...base(context),
      ...Object.fromEntries(SCHEMAS.question.map((key) => [key, input[key]])),
      snapshot: cp.snapshot,
    });
  }
  if (operation === 'reply') {
    const q = await questionRecord(context, input.question);
    exact(input.trustedUser, ['channel', 'messageId', 'questionDigest', 'answer']);
    if (
      input.trustedUser.channel !== 'current-user' ||
      input.trustedUser.questionDigest !== input.question.digest
    )
      fail(
        'UNTRUSTED_REPLY',
        'reply requires current trusted user channel and exact question identity',
      );
    text(input.trustedUser.messageId);
    text(input.trustedUser.answer);
    if (q.responseType === 'option' && !q.options.includes(input.trustedUser.answer))
      fail('INVALID_PAYLOAD', 'answer must exactly match a finite option');
    for (const name of (await readdir(context.run)).filter((entry) => entry.startsWith('reply-')))
      if ((await localRecord(context, name)).trustedUser.messageId === input.trustedUser.messageId)
        fail('STALE_REPLY', 'trusted message already consumed');
    return record(context, `reply-${q.questionId}.json`, {
      ...base(context),
      question: input.question,
      checkpoint: q.checkpoint,
      agentHandle: q.agentHandle,
      snapshot: q.snapshot,
      trustedUser: input.trustedUser,
    });
  }
  if (operation === 'resume') {
    const q = await questionRecord(context, input.question);
    await agent(context, input.agentHandle);
    const reply = await readRecord(context, input.reply);
    exact(reply, [
      'protocol',
      'runId',
      'requestDigest',
      'question',
      'checkpoint',
      'agentHandle',
      'snapshot',
      'trustedUser',
    ]);
    if (
      !same(reply.question, input.question) ||
      reply.agentHandle !== input.agentHandle ||
      q.agentHandle !== input.agentHandle ||
      !same(reply.snapshot, q.snapshot) ||
      !same(reply.checkpoint, q.checkpoint) ||
      path.basename(input.reply.path) !== `reply-${q.questionId}.json`
    )
      fail('STALE_REPLY', 'reply does not match outstanding question/checkpoint/agent');
    exact(reply.trustedUser, ['channel', 'messageId', 'questionDigest', 'answer']);
    if (
      reply.trustedUser.channel !== 'current-user' ||
      reply.trustedUser.questionDigest !== input.question.digest
    )
      fail('UNTRUSTED_REPLY', 'invalid user channel association');
    text(reply.trustedUser.messageId);
    text(reply.trustedUser.answer);
    if (q.responseType === 'option' && !q.options.includes(reply.trustedUser.answer))
      fail('UNTRUSTED_REPLY', 'reply broadens the question options');
    const ref = await record(context, `resumed-${q.questionId}.json`, {
      ...base(context),
      question: input.question,
      reply: input.reply,
      agentHandle: input.agentHandle,
      checkpoint: q.checkpoint,
    });
    const cp = await checkpoint(context, q.checkpoint);
    return {
      resume: ref,
      checkpoint: q.checkpoint,
      completed: cp.completed,
      pending: cp.pending,
      answer: reply.trustedUser.answer,
      agentHandle: input.agentHandle,
      authority: cp.authority,
    };
  }
  if (operation === 'receipt') {
    if (!context.transition)
      fail('INVALID_STATE', 'phase completion requires the verified Phase 2 execution transition');
    if (await outstanding(context))
      fail('OUTSTANDING_QUESTION', 'resume the trusted reply before completing gates');
    one(input.gate, REQUIRED_GATES);
    gateOutcome(context, input.gate, input.outcome, input.prerequisite);
    text(input.reason);
    if (context.handoff && input.gate === 'pilot-finalization')
      await agent(context, input.agentHandle);
    if (
      input.gate === 'delivery' &&
      context.handoff &&
      (input.outcome === 'not-applicable') !== (context.handoff.mode === 'in-place-no-delivery')
    )
      fail('INCOMPLETE_GATES', 'delivery outcome contradicts verified execution mode');
    if (context.handoff && !POST_HANDOFF_GATES.includes(input.gate))
      fail(
        'PRODUCT_AUTHORITY_ENDED',
        'post-handoff receipt cannot invent earlier product gate completion',
      );
    if (!Array.isArray(input.evidence) || input.evidence.length === 0)
      fail('MISSING_EVIDENCE', 'gate needs evidence');
    for (const ref of input.evidence)
      await evidence(ref, context.request, context, context.deps, true);
    let retainedOwnership;
    let retainedReason;
    if (
      context.handoff &&
      input.gate === 'cleanup' &&
      context.request.execution.origin === 'effective-flow-created'
    ) {
      let exists = true;
      try {
        await lstat(context.request.execution.executionRoot);
      } catch (error) {
        if (error.code === 'ENOENT') exists = false;
        else throw error;
      }
      if (exists) {
        const proof = await retainedExecution(context);
        retainedOwnership = await data(context, 'cleanup-retained-ownership.txt', proof);
        retainedReason = proof.reason;
      } else await removedExecution(context);
    }
    const observed = context.handoff ? null : await inspect(context);
    const basis = context.handoff ? context.handoff.snapshot : observed.snapshot;
    const remoteValidation = await remoteGate(context, input, basis);
    const name = context.handoff
      ? `gate-${input.gate}-handoff.json`
      : `gate-${input.gate}-${contentDigest(JSON.stringify(basis)).slice(7)}.json`;
    if (await present(context, name)) fail('COLLISION', 'immutable gate outcome already exists');
    const manifest = context.handoff
      ? (await sealed(context, context.handoff.seal)).manifest
      : await data(context, name.replace('.json', '-manifest.txt'), observed.manifest);
    return record(context, name, {
      ...base(context),
      gate: input.gate,
      outcome: input.outcome,
      ...(input.prerequisite === undefined ? {} : { prerequisite: input.prerequisite }),
      reason: retainedReason === undefined ? input.reason : `${input.reason} ${retainedReason}`,
      ...(retainedOwnership === undefined ? {} : { retainedOwnership }),
      snapshot: basis,
      evidence: input.evidence,
      manifest,
      ...(remoteValidation === null ? {} : { remoteValidation }),
    });
  }
  fail('INVALID_OPERATION', 'unsupported build-run operation');
}
export async function executeOperation(operation, input, deps = {}) {
  if (['validation-await-admission', 'validation-request', 'validation-result'].includes(operation))
    encodeControl(input);
  if (!BUILD_RUN_OPERATIONS.includes(operation))
    fail('INVALID_OPERATION', 'unsupported build-run operation');
  if (operation === 'create') {
    const envelope = { ok: true, operation, result: await create(input, deps) };
    encodeControl(envelope);
    return envelope;
  }
  exact(
    input,
    [...COMMON, ...SCHEMAS[operation]],
    operation === 'receipt'
      ? [
          'agentHandle',
          ...COMPLETION_PROOF_FIELDS,
          'validationRequest',
          'validationResult',
          'validatorHandle',
          'prerequisite',
        ]
      : operation === 'seal-delivery'
        ? ['renewedGates', 'archivalRefusal', 'retainedFiles']
        : operation === 'authorize-execution'
          ? ['returnBranch', 'planContinuation', 'reuseBase']
          : operation === 'retain-evidence'
            ? ['content', 'source']
            : COMPLETION_OPERATIONS.includes(operation) || operation === 'record-branch'
              ? COMPLETION_PROOF_FIELDS
              : [],
  );
  const mutation = ![
    'validate',
    'verify-terminal',
    'verify-continuation',
    'validation-result',
    'validation-await-admission',
  ].includes(operation);
  const context = await load(input, deps, mutation);
  let lock;
  const lockPath = path.join(context.run, '.operation.lock');
  if (mutation) {
    await runtimeGuard(context.request, deps, true, lockPath);
    try {
      lock = await open(lockPath, WRITE, 0o600);
    } catch (error) {
      if (error.code === 'EEXIST')
        fail('LOCKED', 'run has an active or interrupted operation; reconcile without replay');
      throw error;
    }
  }
  try {
    // Reload mutable associations under the operation lock; request and source stay immutable.
    const current = mutation ? await load(input, deps, true) : context;
    const envelope = { ok: true, operation, result: await operate(operation, input, current) };
    encodeControl(envelope);
    return envelope;
  } finally {
    if (lock) {
      const held = await lock.stat();
      const named = await lstat(lockPath);
      await lock.close();
      if (!named.isFile() || held.dev !== named.dev || held.ino !== named.ino)
        fail('UNSAFE_PATH', 'operation lock identity changed; retain state for reconciliation');
      await runtimeGuard(context.request, deps, true, lockPath);
      await unlink(lockPath);
    }
  }
}
export function errorEnvelope(operation, error) {
  const supportedValidationError =
    error instanceof ProtectedValidationError &&
    [
      'AMBIGUOUS_PROJECTION',
      'CONTENT_DRIFT',
      'DIGEST_MISMATCH',
      'FOREIGN_VALIDATION',
      'INCOMPLETE_VALIDATION',
      'INVALID_VALIDATION',
      'UNPROTECTED_VALIDATION',
      'UNSAFE_PATH',
      'UNSUPPORTED_VALIDATION',
      'VALIDATION_POLICY_MISMATCH',
    ].includes(error.code);
  const knownError = error instanceof BuildRunError || supportedValidationError;
  return {
    ok: false,
    operation: BUILD_RUN_OPERATIONS.includes(operation) ? operation : null,
    error: {
      code: knownError ? error.code : 'IO_ERROR',
      message: knownError
        ? error.message
        : 'build-run I/O failed; retain artifacts for reconciliation',
    },
  };
}
export function exitCodeFor(envelope) {
  return envelope.ok
    ? 0
    : ['INVALID_OPERATION', 'INVALID_PAYLOAD', 'INVALID_VALIDATION', 'TOO_LARGE'].includes(
          envelope.error.code,
        )
      ? 2
      : 1;
}
