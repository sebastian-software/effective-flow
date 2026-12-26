// Diff baseline for `build`, `fix` and `refactor`: records what the working tree looked like
// before a run's first implementation write, and later renders only the delta the run produced.
//
// `capture` allocates `<cwd>/.effective-flow/runs/<sessionId>[-N]/diff-baseline/` exclusively and
// snapshots the execution root into a tree object. `render` snapshots the execution root again
// with the identical procedure and writes the tree-to-tree delta as `diff.patch` plus
// `paths.json`. Every render records its current tree in `rendered-trees.json`; a render with
// `sinceTree` (one of those recorded trees) instead writes only the delta since that tree as
// `delta.patch` plus `delta-paths.json` and leaves `diff.patch` and `paths.json` untouched.
// `compare` allocates such a directory of its own for one finished comparison instead of a baseline:
// HEAD against the working tree, a commit against its first parent, or a head against its merge base
// with a base. It writes `diff.patch`, `paths.json`, `compare.json` and, for commits, `commits.json`.
// `render` refuses that directory.
// `discard` removes the `diff-baseline/` directory and its now empty run parent.
//
// A snapshot never touches the real index, stash, refs or HEAD, and writes no new object into the
// real object store: every snapshot git call runs against a private temporary index
// (`GIT_INDEX_FILE`) and a private object directory (`GIT_OBJECT_DIRECTORY`) inside the run's
// `diff-baseline/` directory, with the real object store attached as an alternate. Snapshot calls
// also disable the split index and point `core.hooksPath` at the run's empty `hooks/` directory,
// so neither a shared index file lands in the real git directory nor a repository hook runs. Every
// git call carries `GIT_OPTIONAL_LOCKS=0`, so none takes the real `index.lock` while a sibling run
// commits. Two effects stay outside that isolation: git may freshen (touch the mtime of) an object
// it finds in the real store through the alternate instead of writing a copy, and a
// repository-configured clean or process filter (for example Git LFS) runs during `git add` and
// writes to its own store.
//
// `render` refuses a handle whose recorded `baseline.json` names another baseline tree or execution
// root than the caller passes, and a `sinceTree` that no earlier render of the same handle recorded.
//
// Every mkdir, write, rename and delete below `.effective-flow/` is preceded by the runtime-state
// guard, run from `cwd`: `.effective-flow/` must be ignored and untracked, and no component of the
// target's path below `cwd` may be a symlink. Any other result fails closed before the mutation.

import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { constants as fsConstants } from 'node:fs';
import {
  copyFile,
  lstat,
  open,
  readdir,
  realpath,
  rm,
  rmdir,
  stat,
  utimes,
} from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import {
  O_NOFOLLOW,
  RuntimeStateError,
  asBuffer,
  assertDirectoryChain,
  atomicWrite,
  commonDir,
  ensureGuardedDirectory,
  errorDetail,
  git,
  gitBaseEnv,
  gitText,
  guardTarget,
  guardedMkdir,
  guardedUnlink,
  requireToplevel,
  resolveDirectory,
  resolveRuntimeRoot,
} from './runtime-state-guard.mjs';

// The guard, root check, write primitives and git wrapper live in the shared runtime-state
// module; these names stay exported here so existing importers keep working.
export { errorDetail, gitBaseEnv } from './runtime-state-guard.mjs';

export const DIFF_BASELINE_VERSION = 1;

export const DIFF_BASELINE_OPERATIONS = Object.freeze(['capture', 'render', 'compare', 'discard']);

export const DIFF_BASELINE_ERROR_CODES = Object.freeze([
  'INVALID_INPUT',
  'UNSAFE_TARGET',
  'RUNTIME_STATE_UNSAFE',
  'GIT_FAILED',
  'MISSING_OBJECT',
  'MISSING_PARENT',
  'NO_MERGE_BASE',
  'WRITE_FAILED',
  'INTERNAL_ERROR',
]);

const EXIT_CODES = Object.freeze({
  INVALID_INPUT: 2,
  UNSAFE_TARGET: 3,
  RUNTIME_STATE_UNSAFE: 3,
  // An I/O fault aborts the run exactly as an unsafe target does, so it keeps that exit code and
  // only the error code tells the operator which of the two happened.
  WRITE_FAILED: 3,
});

export const SESSION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
// A run id is a session id, optionally followed by the `-N` collision suffix.
const RUN_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,131}$/;
const OBJECT_ID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/;
export const MAX_RUN_ID_ATTEMPTS = 99;
export const MAX_SCOPE_ENTRIES = 10000;
export const MAX_STDIN_BYTES = 4 * 1024 * 1024;

const STATE_DIR = '.effective-flow';
const RUNS_DIR = 'runs';
const BASELINE_DIR = 'diff-baseline';
const OBJECTS_DIR = 'objects';
const HOOKS_DIR = 'hooks';
const BASELINE_FILE = 'baseline.json';
const PATCH_FILE = 'diff.patch';
const PATHS_FILE = 'paths.json';
const DELTA_PATCH_FILE = 'delta.patch';
const DELTA_PATHS_FILE = 'delta-paths.json';
const RENDERED_TREES_FILE = 'rendered-trees.json';
// The distinct current trees a handle's renders recorded, oldest first. A run renders a few dozen
// times at most; past the bound the oldest tree is dropped, so a `sinceTree` naming it is refused
// rather than the record growing without limit.
export const MAX_RENDERED_TREES = 256;
// The record that marks a directory as a comparison, never a baseline a render may anchor on.
const COMPARE_FILE = 'compare.json';
const COMMITS_FILE = 'commits.json';
// A comparison's temporary list of paths for one git call.
const PATH_LIST_FILE = 'path-list';
// The bounds of `commits.json`: the newest commits it lists and its size in bytes.
export const MAX_COMPARE_COMMITS = 200;
export const MAX_COMMITS_FILE_BYTES = 256 * 1024;
// How many items of each path list the `compare` envelope repeats; `paths.json` holds them all.
export const MAX_COMPARE_PREVIEW = 20;

// Snapshot calls pin the settings that would otherwise let git start a daemon, write an extension
// or a split-index shared file into the real git directory, abort on a line-ending round trip, or
// create group- or world-readable snapshot objects. `core.hooksPath` is appended per call and
// names the run's own empty `hooks/` directory, so no repository hook (such as
// `post-index-change`) runs for the private index. The same flags run for baseline and current
// snapshots, so they cannot introduce a delta.
const SNAPSHOT_CONFIG = Object.freeze([
  '-c',
  'core.fsmonitor=false',
  '-c',
  'core.untrackedCache=false',
  '-c',
  'core.splitIndex=false',
  '-c',
  'core.safecrlf=false',
  '-c',
  'core.sharedRepository=0600',
]);

function snapshotConfig(hooksDir) {
  return [...SNAPSHOT_CONFIG, '-c', `core.hooksPath=${hooksDir}`];
}

// A subclass of the shared `RuntimeStateError`, so a refusal raised by the shared guard keeps its
// code here; the exit code always derives from `error.code` through this helper's own map.
export class DiffBaselineError extends RuntimeStateError {
  constructor(code, message, options) {
    super(code, message, options);
    this.name = 'DiffBaselineError';
    this.exitCode = EXIT_CODES[code] ?? 1;
  }
}

function fail(code, message, cause) {
  throw new DiffBaselineError(code, message, cause === undefined ? undefined : { cause });
}

// ---------------------------------------------------------------------------------------------
// Process runner

// Runs one executable without a shell and resolves with Buffers, never rejecting: a spawn failure
// is reported through `error`, and the caller decides what a status means. `stdin`, when given, is a
// string or Buffer the child reads; otherwise it has no input.
export function createProcessRunner() {
  return ({ executable, args = [], cwd, env, stdin }) =>
    new Promise((resolve) => {
      let child;
      try {
        child = spawn(executable, args, {
          cwd,
          env,
          shell: false,
          stdio: [stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        });
      } catch (error) {
        resolve({ status: null, stdout: Buffer.alloc(0), stderr: Buffer.alloc(0), error });
        return;
      }
      if (stdin !== undefined) {
        // A child that exits without reading closes the pipe; its status tells what happened.
        child.stdin.on('error', () => {});
        child.stdin.end(stdin);
      }
      const stdout = [];
      const stderr = [];
      child.stdout.on('data', (chunk) => stdout.push(chunk));
      child.stderr.on('data', (chunk) => stderr.push(chunk));
      child.on('error', (error) =>
        resolve({
          status: null,
          stdout: Buffer.concat(stdout),
          stderr: Buffer.concat(stderr),
          error,
        }),
      );
      child.on('close', (status) =>
        resolve({ status, stdout: Buffer.concat(stdout), stderr: Buffer.concat(stderr) }),
      );
    });
}

// ---------------------------------------------------------------------------------------------
// Input validation

const OPERATION_KEYS = Object.freeze({
  capture: Object.freeze(['cwd', 'executionRoot', 'sessionId', 'repositoryIdentity']),
  render: Object.freeze(['cwd', 'executionRoot', 'dir', 'baselineTree', 'scope', 'sinceTree']),
  compare: Object.freeze(['cwd', 'executionRoot', 'sessionId', 'repositoryIdentity', 'source']),
  discard: Object.freeze(['cwd', 'dir']),
});

// The object ids each `compare` source names besides its `kind`.
const COMPARE_SOURCES = Object.freeze({
  'working-tree': Object.freeze([]),
  commit: Object.freeze(['commit']),
  range: Object.freeze(['base', 'head']),
});

function requireInputObject(input, operation) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    fail('INVALID_INPUT', 'input must be a JSON object');
  }
  const allowed = OPERATION_KEYS[operation];
  for (const key of Object.keys(input)) {
    if (!allowed.includes(key)) fail('INVALID_INPUT', `unknown input field: ${key}`);
  }
}

function isWellFormed(value) {
  return typeof value.isWellFormed === 'function' ? value.isWellFormed() : true;
}

function requireAbsolutePath(value, label) {
  if (typeof value !== 'string' || value === '') fail('INVALID_INPUT', `${label} must be a string`);
  if (!isWellFormed(value) || value.includes('\0')) {
    fail('INVALID_INPUT', `${label} must be a well-formed path`);
  }
  if (!path.isAbsolute(value)) fail('INVALID_INPUT', `${label} must be an absolute path`);
  return value;
}

function requireSessionId(value) {
  if (typeof value !== 'string' || !SESSION_ID_PATTERN.test(value)) {
    fail('INVALID_INPUT', `sessionId must match ${SESSION_ID_PATTERN.source}`);
  }
  return value;
}

function requireObjectId(value, label) {
  if (typeof value !== 'string' || !OBJECT_ID_PATTERN.test(value)) {
    fail('INVALID_INPUT', `${label} must be a lowercase hexadecimal object id`);
  }
  return value;
}

function requireCompareSource(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_INPUT', 'source must be a JSON object');
  }
  if (typeof value.kind !== 'string' || !Object.hasOwn(COMPARE_SOURCES, value.kind)) {
    fail('INVALID_INPUT', `source.kind must be one of ${Object.keys(COMPARE_SOURCES).join(', ')}`);
  }
  const fields = COMPARE_SOURCES[value.kind];
  for (const key of Object.keys(value)) {
    if (key !== 'kind' && !fields.includes(key)) {
      fail('INVALID_INPUT', `unknown source field for ${value.kind}: ${key}`);
    }
  }
  const source = { kind: value.kind };
  for (const field of fields) source[field] = requireObjectId(value[field], `source.${field}`);
  return source;
}

// Validates an optional path scope and returns it normalized, deduplicated and in input order, or
// null for the whole tree. Every entry is repository-relative and may not leave the repository.
// An explicitly empty scope stays an empty array: it selects no path and never widens to the whole
// tree, so a fileless item cannot claim a concurrent sibling's edits.
export function normalizeScope(scope) {
  if (scope === undefined || scope === null) return null;
  if (!Array.isArray(scope)) fail('INVALID_INPUT', 'scope must be an array of paths');
  if (scope.length > MAX_SCOPE_ENTRIES) {
    fail('INVALID_INPUT', `scope may list at most ${MAX_SCOPE_ENTRIES} paths`);
  }
  const normalized = [];
  for (const [index, entry] of scope.entries()) {
    const label = `scope[${index}]`;
    if (typeof entry !== 'string' || entry === '') fail('INVALID_INPUT', `${label} must be a path`);
    if (!isWellFormed(entry) || entry.includes('\0')) {
      fail('INVALID_INPUT', `${label} must be a well-formed path`);
    }
    if (path.posix.isAbsolute(entry) || path.win32.isAbsolute(entry)) {
      fail('INVALID_INPUT', `${label} must be repository-relative`);
    }
    const clean = path.posix.normalize(entry).replace(/\/+$/, '');
    if (clean === '..' || clean.startsWith('../')) {
      fail('INVALID_INPUT', `${label} escapes the repository`);
    }
    const value = clean === '' ? '.' : clean;
    if (!normalized.includes(value)) normalized.push(value);
  }
  return normalized;
}

// ---------------------------------------------------------------------------------------------
// Filesystem containment

function requireBaselineHandle(value) {
  const dir = requireAbsolutePath(value, 'dir');
  if (path.resolve(dir) !== dir) fail('INVALID_INPUT', 'dir must be a normalized absolute path');
  return dir;
}

// Canonicalizes a `diff-baseline` handle: it must name exactly
// `<cwd>/.effective-flow/runs/<runId>/diff-baseline`, with only the part above `cwd` allowed to be
// spelled through an alias of the same physical directory.
async function resolveBaselineDir(cwd, dir) {
  const runPath = path.dirname(dir);
  const runsPath = path.dirname(runPath);
  const statePath = path.dirname(runsPath);
  const runId = path.basename(runPath);
  if (
    path.basename(dir) !== BASELINE_DIR ||
    path.basename(runsPath) !== RUNS_DIR ||
    path.basename(statePath) !== STATE_DIR ||
    !RUN_ID_PATTERN.test(runId)
  ) {
    fail('UNSAFE_TARGET', `dir must be <cwd>/${STATE_DIR}/${RUNS_DIR}/<runId>/${BASELINE_DIR}`);
  }
  let root;
  try {
    root = await realpath(path.dirname(statePath));
  } catch {
    fail('UNSAFE_TARGET', 'dir is not below cwd');
  }
  if (root !== cwd) fail('UNSAFE_TARGET', 'dir is not below cwd');
  const runCanonical = path.join(cwd, STATE_DIR, RUNS_DIR, runId);
  return { dir: path.join(runCanonical, BASELINE_DIR), runPath: runCanonical, runId };
}

// ---------------------------------------------------------------------------------------------
// Repository identity

async function resolveExecutionRoot(context, value, common) {
  const root = await resolveDirectory(value, 'executionRoot');
  await requireToplevel(context, root, 'executionRoot');
  if ((await commonDir(context, root)) !== common) {
    fail('UNSAFE_TARGET', 'executionRoot belongs to a different repository than cwd');
  }
  return root;
}

async function requireStateDirectory(context) {
  const stateDir = path.join(context.cwd, STATE_DIR);
  let info;
  try {
    info = await lstat(stateDir);
  } catch (error) {
    if (error?.code === 'ENOENT') fail('RUNTIME_STATE_UNSAFE', `${stateDir} does not exist`);
    fail('UNSAFE_TARGET', `cannot inspect ${stateDir}: ${error?.code ?? error?.message}`);
  }
  if (info.isSymbolicLink()) fail('UNSAFE_TARGET', `${stateDir} is a symlink`);
  if (!info.isDirectory()) fail('UNSAFE_TARGET', `${stateDir} is not a directory`);
  return stateDir;
}

// ---------------------------------------------------------------------------------------------
// Snapshot

async function realObjectDirectory(context, executionRoot) {
  const value = await gitText(context, executionRoot, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'objects',
  ]);
  try {
    return await realpath(value);
  } catch {
    fail('GIT_FAILED', 'cannot resolve the repository object directory');
  }
}

async function snapshotEnv(context, executionRoot, dir, indexFile) {
  const env = {
    ...context.env,
    GIT_OBJECT_DIRECTORY: path.join(dir, OBJECTS_DIR),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: await realObjectDirectory(context, executionRoot),
  };
  if (indexFile) env.GIT_INDEX_FILE = indexFile;
  return env;
}

async function currentHead(context, executionRoot) {
  const result = await git(
    context,
    executionRoot,
    ['rev-parse', '--verify', '-q', 'HEAD^{commit}'],
    {
      allowed: [0, 1],
    },
  );
  if (result.status !== 0) return null;
  const head = result.stdout.toString('utf8').trim();
  if (!OBJECT_ID_PATTERN.test(head)) fail('GIT_FAILED', 'git rev-parse returned no object id');
  return head;
}

// The private, empty hooks directory `core.hooksPath` points at. A file inside it would run as a
// hook, so a non-empty directory fails closed instead of being used.
async function requireEmptyHooksDirectory(context, dir) {
  const hooksDir = path.join(dir, HOOKS_DIR);
  await ensureGuardedDirectory(context, hooksDir);
  let entries;
  try {
    entries = await readdir(hooksDir);
  } catch (error) {
    fail('UNSAFE_TARGET', `cannot inspect ${hooksDir}: ${error?.code ?? error?.message}`);
  }
  if (entries.length !== 0) fail('UNSAFE_TARGET', `${hooksDir} must be empty`);
  return hooksDir;
}

// Turns a `git add` failure on a working-tree file git cannot read into an actionable message.
// The snapshot never skips such a file: a silently missing path would hide the run's change.
export function explainUnreadable(stderr) {
  const text = String(stderr ?? '');
  const indexed = /^error: unable to index file '(.+)'$/m.exec(text);
  const opened = /^error: open\("(.+)"\): (.+)$/m.exec(text);
  const file = indexed?.[1] ?? opened?.[1];
  if (!file) return undefined;
  const reason = opened?.[2] ? ` (${opened[2]})` : '';
  return (
    `git add failed: cannot read ${file}${reason} while snapshotting the working tree; ` +
    'ignore the file (.gitignore or .git/info/exclude) or fix its permissions, then retry'
  );
}

// `git add -A` exits 0 when it cannot open a working-tree directory: it only warns
// (`warning: could not open directory 'dir/': Permission denied`) or prints an unprefixed perror
// line (`dir/file: Permission denied`) for a tracked path it cannot stat, and leaves that path out
// of the snapshot. The snapshot never skips a path silently, so either line fails the snapshot
// closed. Every other warning (line-ending notices, embedded-repository advice) and every `hint:`
// line stays benign. Returns the actionable message, or undefined when nothing was skipped.
export function explainSkipped(stderr) {
  for (const line of String(stderr ?? '').split('\n')) {
    const text = line.replace(/\r$/, '');
    // These macOS Git shim diagnostics report host cache setup, not a skipped repository path.
    if (
      text ===
        "git: warning: confstr() failed with code 5: couldn't get path of DARWIN_USER_TEMP_DIR; using /tmp instead" ||
      /^git: error: couldn't create cache file '\/tmp\/xcrun_db-[A-Za-z0-9]{8}' \(errno=Operation not permitted\)$/.test(
        text,
      )
    ) {
      continue;
    }
    const directory = /^warning: could not open directory '(.+)': (.+)$/.exec(text);
    const perror = /^(?:warning|hint|error|fatal):/.test(text) ? null : /^(.+): (.+)$/.exec(text);
    const found = directory ?? perror;
    if (!found) continue;
    return (
      `git add could not read ${found[1]} (${found[2]}) while snapshotting the working tree, ` +
      'and the snapshot never skips a path; ignore the path (.gitignore or .git/info/exclude) or ' +
      'fix its permissions, then retry'
    );
  }
  return undefined;
}

async function isSparseCheckout(context, executionRoot) {
  const sparse = await git(
    context,
    executionRoot,
    ['config', '--type=bool', '--get', 'core.sparseCheckout'],
    { allowed: [0, 1] },
  );
  return sparse.stdout.toString('utf8').trim() === 'true';
}

// Whether the working tree holds the index entry `name` (raw bytes) as itself: a file or symlink, or
// for a gitlink a repository, below real directories only. Forcing anything else into an index would
// add the content of a directory that took the entry's place, or fail behind a symlinked parent.
async function holdsEntry(executionRoot, name, gitlink) {
  const typeOf = async (relative) => {
    try {
      return await lstat(Buffer.concat([Buffer.from(`${executionRoot}${path.sep}`), relative]));
    } catch (error) {
      if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') return null;
      fail('GIT_FAILED', `cannot inspect ${relative.toString('utf8')}: ${error?.code}`);
    }
  };
  for (let slash = name.indexOf(0x2f); slash !== -1; slash = name.indexOf(0x2f, slash + 1)) {
    if (!(await typeOf(name.subarray(0, slash)))?.isDirectory()) return false;
  }
  const info = await typeOf(name);
  if (info === null) return false;
  if (!gitlink) return info.isFile() || info.isSymbolicLink();
  return info.isDirectory() && (await typeOf(Buffer.concat([name, Buffer.from('/.git')]))) !== null;
}

// One `update-index` call takes at most this many paths, far below any argument-size limit.
const UPDATE_INDEX_BATCH = 200;

// How `git add` opens the list of paths it passed over outside the sparse-checkout definition. It
// then exits 1 but has staged everything else; every other failure exits 128.
const SPARSE_PASSED_OVER = 'The following paths and/or pathspecs matched paths that exist';

// Splits NUL-terminated git output into its raw records.
function nulRecords(buffer) {
  const records = [];
  let start = 0;
  for (let end = buffer.indexOf(0); end !== -1; end = buffer.indexOf(0, start)) {
    records.push(buffer.subarray(start, end));
    start = end + 1;
  }
  return records;
}

// The entries one `ls-files --cached --stage` call lists, each path once although a conflict stores
// it in several stages. `key` spells the raw path bytes, so names that are not valid UTF-8 compare
// exactly.
async function stagedEntries(context, executionRoot, config, flags = [], env = context.env) {
  const listed = await git(
    context,
    executionRoot,
    [...config, 'ls-files', '--cached', '--stage', '-z', ...flags],
    { env },
  );
  const entries = new Map();
  for (const record of nulRecords(listed.stdout)) {
    // `<mode> <oid> <stage>\t<path>`
    const tab = record.indexOf(0x09);
    if (tab === -1) fail('GIT_FAILED', 'unexpected git ls-files record');
    const name = record.subarray(tab + 1);
    const gitlink = record.subarray(0, 6).toString('latin1') === '160000';
    entries.set(name.toString('latin1'), { name, gitlink });
  }
  return entries;
}

const IGNORED = Object.freeze(['--ignored', '--exclude-standard']);
const IGNORE_FILES = Object.freeze(['--', ':(glob)**/.gitignore']);

// Feeds NUL-terminated records to `git update-index` on the private index. As input rather than
// arguments, their number and a name that is not valid UTF-8 do not matter, and each is literal.
async function updateIndex(context, executionRoot, config, env, flags, records) {
  if (records.length === 0) return;
  await git(context, executionRoot, [...config, 'update-index', '-z', ...flags], {
    env,
    stdin: Buffer.concat(records.flatMap((record) => [record, Buffer.from('\0')])),
  });
}

// Git reads an absent `.gitignore` from the index only when its entry carries the skip-worktree bit,
// as in the user's index of a sparse checkout. The HEAD seed carries neither the bit nor a version
// the user's index is ahead with, so those entries are put in as the user's index holds them;
// `restore` puts the seed's own back once every file was added, because the rule file itself is
// absent and must not show as changed. `complete` is false when the index holds an absent rule file
// in conflict stages: git then reads none of them, and what they ignore cannot be known.
async function adoptSparseIgnoreRules(context, executionRoot, config, env) {
  const listed = await git(context, executionRoot, [
    ...config,
    'ls-files',
    '-v',
    '--stage',
    '-z',
    ...IGNORE_FILES,
  ]);
  const adopted = [];
  let complete = true;
  for (const record of nulRecords(listed.stdout)) {
    // `<tag> <mode> <oid> <stage>\t<path>`
    const tab = record.indexOf(0x09);
    if (tab === -1) fail('GIT_FAILED', 'unexpected git ls-files record');
    const [tag, , , stage] = record.subarray(0, tab).toString('latin1').split(' ');
    const skipped = tag === 'S' || tag === 's';
    if (!skipped && stage === '0') continue;
    const name = record.subarray(tab + 1);
    if (await holdsEntry(executionRoot, name, false)) continue;
    if (stage === '0') adopted.push({ name, info: record.subarray(2) });
    else complete = false;
  }
  if (adopted.length === 0) return { complete, restore: async () => {} };

  const seed = await git(
    context,
    executionRoot,
    [...config, 'ls-files', '--stage', '-z', ...IGNORE_FILES],
    { env },
  );
  const seeded = new Map(
    nulRecords(seed.stdout).map((record) => [
      record.subarray(record.indexOf(0x09) + 1).toString('latin1'),
      record,
    ]),
  );
  const put = (records) =>
    updateIndex(context, executionRoot, config, env, ['--index-info'], records);
  await put(adopted.map(({ info }) => info));
  await updateIndex(
    context,
    executionRoot,
    config,
    env,
    ['--skip-worktree', '--stdin'],
    adopted.map(({ name }) => name),
  );
  // Mode 0 removes an entry the seed does not have.
  const restore = () =>
    put(
      adopted.map(({ name, info }) => {
        const own = seeded.get(name.toString('latin1'));
        const oidLength = info.toString('latin1').split(' ')[1].length;
        return own ?? Buffer.concat([Buffer.from(`0 ${'0'.repeat(oidLength)}\t`), name]);
      }),
    );
  return { complete, restore };
}

function isBelowGitlink(name, entries) {
  for (let slash = name.indexOf(0x2f); slash !== -1; slash = name.indexOf(0x2f, slash + 1)) {
    if (entries.get(name.subarray(0, slash).toString('latin1'))?.gitlink) return true;
  }
  return false;
}

// The one snapshot procedure shared by capture, render and compare: seed a private index from HEAD
// (or an empty index for an unborn branch), stage every non-ignored path, write the tree. Snapshot
// objects land only in `<dir>/objects`; the temporary index is removed afterwards.
//
// `wholeScope`, which only compare sets, adds what `git add -A` leaves out against a HEAD seed. In a
// sparse checkout that is every file outside the definition: a first pass stages those present,
// wherever they lie, and ignores removals, so a file the sparse checkout merely left out never shows
// as deleted. In any checkout it is a file the user staged although an ignore rule matches it. The
// reverse holds as well: an ignored file HEAD tracks but the user's index no longer holds leaves the
// seed before anything is read, so it shows as deleted and its present content, often a secret, is
// never stored.
async function snapshot(context, executionRoot, dir, { wholeScope = false } = {}) {
  const head = await currentHead(context, executionRoot);
  const config = snapshotConfig(await requireEmptyHooksDirectory(context, dir));
  const indexFile = path.join(dir, `index-${randomBytes(8).toString('hex')}`);
  await guardTarget(context, indexFile);
  await guardTarget(context, `${indexFile}.lock`);
  const env = await snapshotEnv(context, executionRoot, dir, indexFile);
  let primary;
  try {
    await git(context, executionRoot, [...config, 'read-tree', ...(head ? [head] : ['--empty'])], {
      env,
    });
    const add = async (args, { addEnv = env, passOver = false } = {}) => {
      const added = await git(context, executionRoot, [...config, 'add', ...args], {
        env: addEnv,
        allowed: passOver ? [0, 1] : [0],
        explain: explainUnreadable,
      });
      let stderr = added.stderr.toString('utf8');
      if (added.status === 1) {
        const list = stderr.indexOf(SPARSE_PASSED_OVER);
        if (list === -1) fail('GIT_FAILED', `git add failed: ${errorDetail(added.stderr)}`);
        stderr = stderr.slice(0, list);
      }
      const skipped = explainSkipped(stderr);
      if (skipped) fail('GIT_FAILED', skipped);
    };
    // Runs `use` with the pathspec arguments of a list of raw names. The list travels as a file, so
    // its size and a name that is not valid UTF-8 do not matter, and every name is taken literally.
    const withNames = async (names, use) => {
      if (names.length === 0) return;
      const listFile = path.join(dir, PATH_LIST_FILE);
      await atomicWrite(
        context,
        listFile,
        Buffer.concat(names.flatMap((name) => [name, Buffer.from('\0')])),
      );
      await use([`--pathspec-from-file=${listFile}`, '--pathspec-file-nul'], {
        ...env,
        GIT_LITERAL_PATHSPECS: '1',
      });
      await guardedUnlink(context, listFile);
    };
    if (!wholeScope) {
      await add(['-A', '--', '.']);
    } else {
      const sparse = await isSparseCheckout(context, executionRoot);
      const sparseFlag = sparse ? ['--sparse'] : [];
      const rules = await adoptSparseIgnoreRules(context, executionRoot, config, env);
      const held = await stagedEntries(context, executionRoot, config, IGNORED);
      const seeded = await stagedEntries(context, executionRoot, config, IGNORED, env);
      // Not `git rm --cached`, which refuses a submodule while `.gitmodules` has unstaged changes.
      await updateIndex(
        context,
        executionRoot,
        config,
        env,
        ['--force-remove', '--stdin'],
        [...seeded].filter(([key]) => !held.has(key)).map(([, { name }]) => name),
      );
      // While ignore rules outside the definition are unknown, nothing there is read: `git add -A`
      // passes over it, and the paths it leaves out are named as changes the comparison cannot show.
      if (sparse && rules.complete) await add(['--sparse', '--ignore-removal', '--', '.']);
      await add(['-A', '--', '.'], { passOver: sparse });

      const present = [];
      for (const { name, gitlink } of held.values()) {
        if (await holdsEntry(executionRoot, name, gitlink)) present.push(name);
      }
      if (present.length > 0) {
        // Git refuses a path inside a submodule, and with it the whole call.
        const staged = await stagedEntries(context, executionRoot, config, [], env);
        await withNames(
          present.filter((name) => !isBelowGitlink(name, staged)),
          (pathspec, addEnv) => add(['-f', ...sparseFlag, ...pathspec], { addEnv }),
        );
      }
      await rules.restore();
    }
    // A submodule marked `ignore` must not keep its moved commit out of the snapshot. Git 2.56
    // leaves it out of `git add -A` and, without `--force`, out of an add that names it as well.
    // Naming the repository with `-f` records its checked-out commit whatever the mark says; for an
    // entry already in the index it forces nothing else.
    const staged = await stagedEntries(context, executionRoot, config, [], env);
    const links = [];
    for (const { name, gitlink } of staged.values()) {
      if (
        gitlink &&
        !isBelowGitlink(name, staged) &&
        (await holdsEntry(executionRoot, name, true))
      ) {
        links.push(name);
      }
    }
    await withNames(links, (pathspec, addEnv) => add(['-f', '--sparse', ...pathspec], { addEnv }));
    const tree = (await git(context, executionRoot, [...config, 'write-tree'], { env })).stdout
      .toString('utf8')
      .trim();
    if (!OBJECT_ID_PATTERN.test(tree)) fail('GIT_FAILED', 'git write-tree returned no object id');
    return { head, tree };
  } catch (error) {
    primary = error;
    throw error;
  } finally {
    // A cleanup failure surfaces only when the snapshot itself succeeded; it never replaces the
    // snapshot's own error, mirroring `captureBaseline`.
    try {
      for (const leftover of [indexFile, `${indexFile}.lock`]) {
        try {
          await lstat(leftover);
        } catch {
          continue;
        }
        await guardedUnlink(context, leftover);
      }
    } catch (cleanupError) {
      if (primary === undefined) throw cleanupError;
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Name-status parsing

const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });
const LOSSY_UTF8 = new TextDecoder('utf-8');

function decodePath(bytes) {
  try {
    return { text: STRICT_UTF8.decode(bytes) };
  } catch {
    return { text: LOSSY_UTF8.decode(bytes), base64: Buffer.from(bytes).toString('base64') };
  }
}

// Parses `git diff-tree -r -z --name-status -M` output. Each record is a status token followed by
// one path, or two (source, destination) for a rename or copy. The score is dropped. A path that
// is not valid UTF-8 keeps its exact bytes in `pathBase64` / `oldPathBase64`.
export function parseNameStatus(buffer) {
  const bytes = asBuffer(buffer);
  const fields = [];
  let start = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] === 0) {
      fields.push(bytes.subarray(start, index));
      start = index + 1;
    }
  }
  if (start !== bytes.length) fail('GIT_FAILED', 'git diff-tree output is not NUL-terminated');
  const entries = [];
  let index = 0;
  while (index < fields.length) {
    const token = fields[index].toString('utf8');
    const status = token.charAt(0);
    if (!/^[A-Z]$/.test(status)) fail('GIT_FAILED', `unexpected git diff-tree status: ${token}`);
    const paired = status === 'R' || status === 'C';
    const needed = paired ? 3 : 2;
    if (index + needed > fields.length) fail('GIT_FAILED', 'truncated git diff-tree output');
    const entry = { status };
    const destination = decodePath(fields[index + needed - 1]);
    entry.path = destination.text;
    if (destination.base64) entry.pathBase64 = destination.base64;
    if (paired) {
      const source = decodePath(fields[index + 1]);
      entry.oldPath = source.text;
      if (source.base64) entry.oldPathBase64 = source.base64;
    }
    entries.push(entry);
    index += needed;
  }
  return entries;
}

function pathspecArgs(scope) {
  return scope ? ['--', ...scope.map((entry) => `:(literal)${entry}`)] : [];
}

// ---------------------------------------------------------------------------------------------
// Operations

function makeContext(deps) {
  return {
    runner: deps.runner ?? createProcessRunner(),
    env: gitBaseEnv(deps.env ?? process.env),
    cwd: null,
  };
}

// Removes a diff-baseline directory and then its run parent when that is left empty.
async function removeBaseline(context, dir, runPath) {
  await guardTarget(context, dir);
  try {
    await rm(dir, { recursive: true, force: false, maxRetries: 0 });
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      fail('WRITE_FAILED', `cannot remove ${dir}: ${error?.code ?? error?.message}`);
    }
  }
  await guardTarget(context, runPath);
  try {
    await rmdir(runPath);
    return true;
  } catch (error) {
    if (error?.code === 'ENOTEMPTY' || error?.code === 'EEXIST' || error?.code === 'ENOENT') {
      return false;
    }
    fail('WRITE_FAILED', `cannot remove ${runPath}: ${error?.code ?? error?.message}`);
  }
}

// The input checks and the repository resolution every allocating operation starts with.
async function resolveAllocation(context, input) {
  const cwdInput = requireAbsolutePath(input.cwd, 'cwd');
  const executionInput = requireAbsolutePath(input.executionRoot, 'executionRoot');
  const sessionId = requireSessionId(input.sessionId);
  const identityPath = requireAbsolutePath(input.repositoryIdentity, 'repositoryIdentity');
  const { common } = await resolveRuntimeRoot(context, cwdInput);
  let identity;
  try {
    identity = await realpath(identityPath);
  } catch {
    fail('UNSAFE_TARGET', 'repositoryIdentity does not exist');
  }
  if (identity !== common) fail('UNSAFE_TARGET', 'repositoryIdentity does not match cwd');
  const executionRoot = await resolveExecutionRoot(context, executionInput, common);
  const stateDir = await requireStateDirectory(context);
  return { sessionId, executionRoot, stateDir };
}

// Allocates `runs/<sessionId>[-N]/diff-baseline/` exclusively, with its object store and its empty
// hooks directory, and returns what `build` makes of it.
async function withRunDirectory(context, { sessionId, stateDir }, build) {
  const runsDir = path.join(stateDir, RUNS_DIR);
  await ensureGuardedDirectory(context, runsDir);
  let runId = null;
  for (let attempt = 1; attempt <= MAX_RUN_ID_ATTEMPTS; attempt += 1) {
    const candidate = attempt === 1 ? sessionId : `${sessionId}-${attempt}`;
    if (await guardedMkdir(context, path.join(runsDir, candidate))) {
      runId = candidate;
      break;
    }
  }
  if (!runId) {
    fail(
      'UNSAFE_TARGET',
      `no free run directory for ${sessionId} after ${MAX_RUN_ID_ATTEMPTS} attempts`,
    );
  }
  const runPath = path.join(runsDir, runId);
  const dir = path.join(runPath, BASELINE_DIR);
  try {
    if (!(await guardedMkdir(context, dir))) fail('UNSAFE_TARGET', `${dir} already exists`);
    for (const child of [OBJECTS_DIR, HOOKS_DIR]) {
      if (!(await guardedMkdir(context, path.join(dir, child)))) {
        fail('UNSAFE_TARGET', `${path.join(dir, child)} already exists`);
      }
    }
    return await build({ runId, dir });
  } catch (error) {
    // A failed capture or compare leaves no half-built directory behind; the cleanup is itself
    // guarded and never masks the original failure.
    try {
      await removeBaseline(context, dir, runPath);
    } catch {
      // Keep the original error.
    }
    throw error;
  }
}

export async function captureBaseline(input, deps = {}) {
  requireInputObject(input, 'capture');
  const context = makeContext(deps);
  const allocation = await resolveAllocation(context, input);
  const { executionRoot } = allocation;
  return withRunDirectory(context, allocation, async ({ runId, dir }) => {
    const { head, tree } = await snapshot(context, executionRoot, dir);
    const record = {
      version: DIFF_BASELINE_VERSION,
      runId,
      baselineHead: head,
      baselineTree: tree,
      executionRoot,
    };
    await atomicWrite(
      context,
      path.join(dir, BASELINE_FILE),
      `${JSON.stringify(record, null, 2)}\n`,
    );
    return { runId, dir, baselineHead: head, baselineTree: tree };
  });
}

const MAX_RECORD_BYTES = 64 * 1024;
// O_NONBLOCK keeps open() from waiting for a writer when the record path names a FIFO; the fstat
// type check on the handle then rejects it. On a regular file the flag has no effect.
const READ_FLAGS = fsConstants.O_RDONLY | O_NOFOLLOW | (fsConstants.O_NONBLOCK ?? 0);

// Reads and parses one JSON record in `dir` without following a symlink, or returns undefined
// for a missing record when `allowMissing` is set. The caller has already proven the directory
// chain from `cwd` down to `dir`.
async function readJsonRecord(dir, file, { allowMissing = false } = {}) {
  const recordPath = path.join(dir, file);
  let handle;
  try {
    handle = await open(recordPath, READ_FLAGS);
  } catch (error) {
    if (error?.code === 'ENOENT') {
      if (allowMissing) return undefined;
      fail('MISSING_OBJECT', `the baseline record ${recordPath} does not exist`);
    }
    fail('UNSAFE_TARGET', `cannot open ${recordPath}: ${error?.code ?? error?.message}`);
  }
  let text;
  try {
    const info = await handle.stat();
    if (!info.isFile()) fail('UNSAFE_TARGET', `${recordPath} is not a regular file`);
    if (info.size > MAX_RECORD_BYTES) fail('INVALID_INPUT', `${recordPath} is too large`);
    text = await handle.readFile('utf8');
  } catch (error) {
    if (error instanceof RuntimeStateError) throw error;
    fail('UNSAFE_TARGET', `cannot read ${recordPath}: ${error?.code ?? error?.message}`);
  } finally {
    await handle.close().catch(() => {});
  }
  try {
    return JSON.parse(text);
  } catch {
    fail('INVALID_INPUT', `${recordPath} is not valid JSON`);
  }
}

// Reads `<dir>/baseline.json`.
async function readBaselineRecord(dir) {
  const record = await readJsonRecord(dir, BASELINE_FILE);
  if (
    !record ||
    typeof record !== 'object' ||
    record.version !== DIFF_BASELINE_VERSION ||
    typeof record.baselineTree !== 'string' ||
    typeof record.executionRoot !== 'string'
  ) {
    fail(
      'INVALID_INPUT',
      `${path.join(dir, BASELINE_FILE)} is not a version ${DIFF_BASELINE_VERSION} baseline record`,
    );
  }
  return record;
}

// Reads `<dir>/rendered-trees.json`: the distinct current trees earlier renders of this handle
// recorded, oldest first. A handle no render has completed for yet has none.
async function readRenderedTrees(dir) {
  const record = await readJsonRecord(dir, RENDERED_TREES_FILE, { allowMissing: true });
  if (record === undefined) return [];
  if (
    !record ||
    typeof record !== 'object' ||
    record.version !== DIFF_BASELINE_VERSION ||
    !Array.isArray(record.trees) ||
    record.trees.length > MAX_RENDERED_TREES ||
    !record.trees.every((tree) => typeof tree === 'string' && OBJECT_ID_PATTERN.test(tree))
  ) {
    fail(
      'INVALID_INPUT',
      `${path.join(dir, RENDERED_TREES_FILE)} is not a version ${DIFF_BASELINE_VERSION} rendered-trees record`,
    );
  }
  return record.trees;
}

// Appends a render's current tree to the handle's record once, dropping the oldest tree past
// MAX_RENDERED_TREES.
async function recordRenderedTree(context, dir, trees, currentTree) {
  if (trees.includes(currentTree)) return;
  const next = [...trees, currentTree].slice(-MAX_RENDERED_TREES);
  await atomicWrite(
    context,
    path.join(dir, RENDERED_TREES_FILE),
    `${JSON.stringify({ version: DIFF_BASELINE_VERSION, trees: next }, null, 2)}\n`,
  );
}

async function requireBaselineDirectory(cwd, value) {
  const resolved = await resolveBaselineDir(cwd, value);
  const present = await assertDirectoryChain(cwd, resolved.dir, { allowMissing: true });
  return { ...resolved, present };
}

// The name-status entries and the patch of one tree-to-tree delta, limited to `scope`. `config` and
// `flags` pin what a caller must not inherit from the user's Git configuration.
async function diffTrees(
  context,
  executionRoot,
  env,
  range,
  scope,
  { config = [], flags = [] } = {},
) {
  // An empty scope selects nothing; git would read a bare `--` as the whole tree.
  if (scope !== null && scope.length === 0) return { entries: [], patch: Buffer.alloc(0) };
  const spec = pathspecArgs(scope);
  const nameStatus = await git(
    context,
    executionRoot,
    [
      ...config,
      'diff-tree',
      '-r',
      '-z',
      '--name-status',
      '-M',
      '--no-ext-diff',
      ...flags,
      ...range,
      ...spec,
    ],
    { env },
  );
  const patch = await git(
    context,
    executionRoot,
    [
      ...config,
      'diff-tree',
      '-r',
      '-p',
      '-M',
      '--no-color',
      '--no-ext-diff',
      '--no-textconv',
      '--src-prefix=a/',
      '--dst-prefix=b/',
      ...flags,
      ...range,
      ...spec,
    ],
    { env },
  );
  return { entries: parseNameStatus(nameStatus.stdout), patch: patch.stdout };
}

async function requireStoredTree(context, executionRoot, env, tree, message) {
  const kind = await git(context, executionRoot, ['cat-file', '-t', tree], {
    env,
    allowed: [0, 1, 128],
  });
  if (kind.status !== 0 || kind.stdout.toString('utf8').trim() !== 'tree') {
    fail('MISSING_OBJECT', message);
  }
}

// Without `sinceTree`, render writes the cumulative delta since the baseline as `diff.patch` and
// `paths.json`. With `sinceTree`, it writes only the delta since that earlier recorded render as
// `delta.patch` and `delta-paths.json`, and leaves the cumulative files untouched. Either way it
// records its current tree, so a later render of the same handle may name it as `sinceTree`.
export async function renderDiff(input, deps = {}) {
  requireInputObject(input, 'render');
  const context = makeContext(deps);
  const cwdInput = requireAbsolutePath(input.cwd, 'cwd');
  const executionInput = requireAbsolutePath(input.executionRoot, 'executionRoot');
  const handle = requireBaselineHandle(input.dir);
  const baselineTree = requireObjectId(input.baselineTree, 'baselineTree');
  const sinceTree =
    input.sinceTree === undefined ? null : requireObjectId(input.sinceTree, 'sinceTree');
  const scope = normalizeScope(input.scope);
  const { cwd, common } = await resolveRuntimeRoot(context, cwdInput);
  const executionRoot = await resolveExecutionRoot(context, executionInput, common);
  await requireStateDirectory(context);
  const { dir, present } = await requireBaselineDirectory(cwd, handle);
  if (!present) {
    fail('MISSING_OBJECT', `baseline tree ${baselineTree} is unavailable: ${dir} does not exist`);
  }
  if ((await readJsonRecord(dir, COMPARE_FILE, { allowMissing: true })) !== undefined) {
    fail('INVALID_INPUT', `${dir} holds a comparison, not a baseline to render against`);
  }
  // The handle's own record decides what it may render: the recorded tree and execution root
  // must be the ones the caller names, so a mixed-up handle never renders a foreign delta.
  const record = await readBaselineRecord(dir);
  if (record.baselineTree !== baselineTree) {
    fail(
      'INVALID_INPUT',
      `baselineTree ${baselineTree} does not match the recorded ${record.baselineTree} of ${dir}`,
    );
  }
  if (record.executionRoot !== executionRoot) {
    fail(
      'UNSAFE_TARGET',
      `executionRoot ${executionRoot} does not match the recorded ${record.executionRoot} of ${dir}`,
    );
  }
  // Only a tree this handle's own renders recorded may anchor a delta, so a foreign tree or one
  // from another handle never selects what the caller reviews as "changed since".
  const renderedTrees = await readRenderedTrees(dir);
  if (sinceTree !== null && !renderedTrees.includes(sinceTree)) {
    fail(
      'INVALID_INPUT',
      `sinceTree ${sinceTree} is not a currentTree an earlier render of ${dir} recorded`,
    );
  }
  if (!(await assertDirectoryChain(cwd, path.join(dir, OBJECTS_DIR), { allowMissing: true }))) {
    fail(
      'MISSING_OBJECT',
      `baseline tree ${baselineTree} is unavailable: its object store is missing`,
    );
  }

  const lookupEnv = await snapshotEnv(context, executionRoot, dir);
  await requireStoredTree(
    context,
    executionRoot,
    lookupEnv,
    baselineTree,
    `baseline tree ${baselineTree} is missing from the snapshot store`,
  );
  if (sinceTree !== null) {
    await requireStoredTree(
      context,
      executionRoot,
      lookupEnv,
      sinceTree,
      `sinceTree ${sinceTree} is missing from the snapshot store`,
    );
  }

  const { tree: currentTree } = await snapshot(context, executionRoot, dir);
  if (sinceTree !== null) {
    const { entries, patch } = await diffTrees(
      context,
      executionRoot,
      lookupEnv,
      [sinceTree, currentTree],
      scope,
    );
    const deltaDiffPath = path.join(dir, DELTA_PATCH_FILE);
    const deltaPathsPath = path.join(dir, DELTA_PATHS_FILE);
    await atomicWrite(context, deltaDiffPath, patch);
    await atomicWrite(
      context,
      deltaPathsPath,
      `${JSON.stringify({ version: DIFF_BASELINE_VERSION, baselineTree, sinceTree, currentTree, scope, entries }, null, 2)}\n`,
    );
    await recordRenderedTree(context, dir, renderedTrees, currentTree);
    return { deltaDiffPath, deltaPathsPath, currentTree, deltaEntries: entries };
  }

  const { entries, patch } = await diffTrees(
    context,
    executionRoot,
    lookupEnv,
    [baselineTree, currentTree],
    scope,
  );
  const diffPath = path.join(dir, PATCH_FILE);
  const pathsPath = path.join(dir, PATHS_FILE);
  await atomicWrite(context, diffPath, patch);
  await atomicWrite(
    context,
    pathsPath,
    `${JSON.stringify({ version: DIFF_BASELINE_VERSION, baselineTree, currentTree, scope, entries }, null, 2)}\n`,
  );
  await recordRenderedTree(context, dir, renderedTrees, currentTree);
  return { diffPath, pathsPath, currentTree, entries };
}

// ---------------------------------------------------------------------------------------------
// Comparison

// A review scope must not shrink with the user's configuration: a submodule marked `ignore` would
// drop out of the delta, and a lowered rename limit would split renames.
const COMPARE_DIFF = Object.freeze({
  config: Object.freeze(['-c', 'core.quotePath=false']),
  flags: Object.freeze([
    '--ignore-submodules=none',
    '--submodule=short',
    '-l1000',
    '--diff-algorithm=myers',
  ]),
});

// A lazy fetch would turn the edge of a shallow or partial history into a network read.
function localOnly(env) {
  return { ...env, GIT_NO_LAZY_FETCH: '1' };
}

async function requireLocalCommit(context, executionRoot, oid, label) {
  const kind = await git(context, executionRoot, ['cat-file', '-t', oid], {
    env: localOnly(context.env),
    allowed: [0, 1, 128],
  });
  const type = kind.status === 0 ? kind.stdout.toString('utf8').trim() : null;
  if (type === null) fail('MISSING_OBJECT', `${label} ${oid} is not in the local repository`);
  if (type !== 'commit') fail('INVALID_INPUT', `${label} ${oid} is a ${type}, not a commit`);
}

// The first parent the commit object itself records, or null for a true root commit. `rev-parse`
// would hide the parents of a commit at a shallow boundary, so the raw object is read instead.
async function recordedFirstParent(context, executionRoot, oid) {
  const env = localOnly(context.env);
  const raw = await git(context, executionRoot, ['cat-file', 'commit', oid], { env });
  const text = raw.stdout.toString('latin1');
  const end = text.indexOf('\n\n');
  const header = end === -1 ? text : text.slice(0, end);
  const parent = /^parent ([0-9a-f]+)$/m.exec(header)?.[1] ?? null;
  if (parent === null) return null;
  const found = await git(context, executionRoot, ['cat-file', '-e', `${parent}^{commit}`], {
    env,
    allowed: [0, 1, 128],
  });
  if (found.status !== 0) {
    fail(
      'MISSING_PARENT',
      `the parent ${parent} of commit ${oid} is missing (shallow history); fetch more history, then retry`,
    );
  }
  return parent;
}

// The empty tree in the repository's own hash algorithm; git knows it without a stored object.
async function emptyTree(context, executionRoot) {
  const oid = await gitText(context, executionRoot, ['hash-object', '-t', 'tree', '--stdin'], {
    stdin: '',
  });
  if (!OBJECT_ID_PATTERN.test(oid)) fail('GIT_FAILED', 'git hash-object returned no object id');
  return oid;
}

// The two commits of a commit or range source and the revision arguments that select what it covers.
async function resolveCommitSource(context, executionRoot, source) {
  if (source.kind === 'commit') {
    await requireLocalCommit(context, executionRoot, source.commit, 'commit');
    return {
      baseOid: await recordedFirstParent(context, executionRoot, source.commit),
      headOid: source.commit,
      revisions: ['--no-walk', source.commit],
    };
  }
  await requireLocalCommit(context, executionRoot, source.base, 'base');
  await requireLocalCommit(context, executionRoot, source.head, 'head');
  const result = await git(context, executionRoot, ['merge-base', source.base, source.head], {
    env: localOnly(context.env),
    allowed: [0, 1],
  });
  if (result.status !== 0) {
    fail(
      'NO_MERGE_BASE',
      `${source.base} and ${source.head} have no merge base in the local history`,
    );
  }
  const baseOid = result.stdout.toString('utf8').trim();
  if (!OBJECT_ID_PATTERN.test(baseOid)) fail('GIT_FAILED', 'git merge-base returned no object id');
  return { baseOid, headOid: source.head, revisions: [`${source.base}..${source.head}`] };
}

// The longest prefix of `text`, cut between code points, whose JSON form fits into `budget` bytes.
function jsonPrefix(text, budget) {
  let bytes = 0;
  let end = 0;
  for (const character of text) {
    bytes += Buffer.byteLength(JSON.stringify(character)) - 2;
    if (bytes > budget) break;
    end += character.length;
  }
  return text.slice(0, end);
}

// Serializes the newest commits within `maxBytes`, one per line. The commit that crosses the bound
// keeps what fits of its message and is marked `messageTruncated`; later ones are left out.
export function serializeCommits(commits, total, maxBytes = MAX_COMMITS_FILE_BYTES) {
  const frame = (truncated, lines) =>
    `{\n"version": ${DIFF_BASELINE_VERSION},\n"total": ${total},\n"truncated": ${truncated},\n` +
    `"commits": [\n${lines.join(',\n')}\n]\n}\n`;
  let budget = maxBytes - Buffer.byteLength(frame(false, []));
  const lines = [];
  let truncated = commits.length < total;
  for (const { hash, subject, body } of commits) {
    // Two bytes separate an entry from the one before it.
    const line = JSON.stringify({ hash, subject, body });
    const size = Buffer.byteLength(line) + 2;
    if (size <= budget) {
      lines.push(line);
      budget -= size;
      continue;
    }
    truncated = true;
    const cut = { hash, subject: '', body: '', messageTruncated: true };
    const room = budget - 2 - Buffer.byteLength(JSON.stringify(cut));
    if (room > 0) {
      cut.subject = jsonPrefix(subject, room);
      cut.body = jsonPrefix(body, room - Buffer.byteLength(JSON.stringify(cut.subject)) + 2);
      lines.push(JSON.stringify(cut));
    }
    break;
  }
  return { text: frame(truncated, lines), truncated };
}

async function readCommits(context, executionRoot, revisions) {
  const count = Number(
    await gitText(context, executionRoot, ['rev-list', '--count', ...revisions]),
  );
  if (!Number.isSafeInteger(count)) fail('GIT_FAILED', 'git rev-list returned no commit count');
  const log = await git(context, executionRoot, [
    'rev-list',
    `--max-count=${MAX_COMPARE_COMMITS}`,
    '--encoding=UTF-8',
    '--format=%H%x00%s%x00%b%x00',
    ...revisions,
  ]);
  // Every record follows a `commit <hash>` line; a commit message cannot hold a NUL byte.
  const fields = log.stdout.toString('utf8').split('\0');
  const commits = [];
  for (let index = 0; index + 2 < fields.length; index += 3) {
    commits.push({
      hash: fields[index].slice(fields[index].lastIndexOf('\n') + 1),
      subject: fields[index + 1],
      body: fields[index + 2].replace(/\n+$/, ''),
    });
  }
  return { count, commits };
}

// Parses `git status --porcelain=v2 -z --no-renames`. `staged` marks a path whose index entry differs
// from HEAD or is unmerged. `dirty` marks a submodule with modified or untracked content.
export function parseStatus(buffer) {
  const bytes = asBuffer(buffer);
  const records = [];
  let start = 0;
  for (let end = bytes.indexOf(0); end !== -1; end = bytes.indexOf(0, start)) {
    const record = bytes.subarray(start, end);
    start = end + 1;
    const type = String.fromCharCode(record[0]);
    if (type === '#' || type === '!') continue;
    // The number of space-separated fields in front of the path.
    const skip = { '?': 1, 1: 8, u: 10 }[type];
    if (!skip) fail('GIT_FAILED', 'unexpected git status record');
    let offset = 0;
    for (let field = 0; field < skip; field += 1) {
      const space = record.indexOf(0x20, offset);
      if (space === -1) fail('GIT_FAILED', 'truncated git status record');
      offset = space + 1;
    }
    const fields = record.subarray(0, offset).toString('latin1').split(' ');
    // An untracked nested repository is reported as a directory; the snapshot lists it as an entry.
    const directory = type === '?' && record[record.length - 1] === 0x2f;
    const { text, base64 } = decodePath(
      record.subarray(offset, directory ? record.length - 1 : record.length),
    );
    const submodule = type === '?' ? 'N...' : fields[2];
    records.push({
      path: text,
      key: base64 ?? text,
      untracked: type === '?',
      staged: type === 'u' || (type === '1' && fields[1][0] !== '.'),
      submodule: submodule[0] === 'S',
      dirty: submodule[0] === 'S' && (submodule[2] === 'M' || submodule[3] === 'U'),
    });
  }
  if (start !== bytes.length) fail('GIT_FAILED', 'git status output is not NUL-terminated');
  return records;
}

// The index entries whose `assume-unchanged` or `skip-worktree` bit keeps `git status` from looking
// at their working-tree content. A skip-worktree file that is absent is what a sparse checkout asks
// for and hides nothing, so it is left out.
async function hiddenEntries(context, executionRoot, config) {
  const listed = await git(context, executionRoot, [...config, 'ls-files', '-v', '-z']);
  const hidden = [];
  for (const record of nulRecords(listed.stdout)) {
    // `S` is skip-worktree; a lowercase tag is assume-unchanged.
    const tag = String.fromCharCode(record[0]);
    const skipped = tag === 'S' || tag === 's';
    if (!skipped && !/[a-z]/.test(tag)) continue;
    const name = record.subarray(2);
    if (skipped) {
      const target = Buffer.concat([Buffer.from(`${executionRoot}${path.sep}`), name]);
      try {
        await lstat(target);
      } catch (error) {
        if (error?.code === 'ENOENT' || error?.code === 'ENOTDIR') continue;
        fail('GIT_FAILED', `cannot inspect ${name.toString('utf8')}: ${error?.code}`);
      }
    }
    hidden.push(decodePath(name));
  }
  return hidden;
}

// Copies the user's index to `indexFile` with the hiding bits of `names` cleared. The copy keeps the
// original's time, rounded down, because git compares it with file times to find entries whose
// cached state cannot be trusted; an older time only makes it read more files.
async function revealedIndex(context, executionRoot, config, env, indexFile, names) {
  const real = await gitText(context, executionRoot, [
    'rev-parse',
    '--path-format=absolute',
    '--git-path',
    'index',
  ]);
  await guardTarget(context, indexFile);
  try {
    const info = await stat(real);
    await copyFile(real, indexFile, fsConstants.COPYFILE_EXCL);
    const seconds = Math.floor(info.mtimeMs / 1000);
    await utimes(indexFile, seconds, seconds);
  } catch (error) {
    fail('WRITE_FAILED', `cannot copy the index to ${indexFile}: ${error?.code ?? error?.message}`);
  }
  for (const flag of ['--no-assume-unchanged', '--no-skip-worktree']) {
    for (let index = 0; index < names.length; index += UPDATE_INDEX_BATCH) {
      const batch = names.slice(index, index + UPDATE_INDEX_BATCH);
      await git(context, executionRoot, [...config, 'update-index', flag, '--', ...batch], { env });
    }
  }
}

// What the checkout holds beyond HEAD, from the user's real index, which the call only reads. Every
// setting that hides something is overridden; the `-c` values also reach the status git runs inside
// each submodule. Entries the index hides from git are examined through a private copy of it.
async function checkoutStatus(context, executionRoot, dir) {
  const config = [
    ...snapshotConfig(path.join(dir, HOOKS_DIR)),
    '-c',
    'status.showUntrackedFiles=normal',
  ];
  const args = [
    ...config,
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=all',
    '--ignore-submodules=none',
    '--no-renames',
  ];
  const hidden = await hiddenEntries(context, executionRoot, config);
  if (hidden.length === 0) return parseStatus((await git(context, executionRoot, args)).stdout);

  // A name that is not valid UTF-8 cannot be passed as an argument, so its entry stays unexamined
  // and counts as a difference instead of passing for clean.
  const named = hidden.filter((entry) => entry.base64 === undefined).map((entry) => entry.text);
  const unexamined = hidden
    .filter((entry) => entry.base64 !== undefined)
    .map((entry) => ({ path: entry.text, key: entry.base64, unexamined: true }));
  const indexFile = path.join(dir, `index-${randomBytes(8).toString('hex')}`);
  const env = await snapshotEnv(context, executionRoot, dir, indexFile);
  await revealedIndex(context, executionRoot, config, env, indexFile, named);
  const status = parseStatus((await git(context, executionRoot, args, { env })).stdout);
  await guardedUnlink(context, indexFile);
  return [...status, ...unexamined];
}

// Produces one finished comparison with everything a review scope needs in one result. It reads the
// repository only; the snapshot of a working-tree source stays in the run's private store. The
// result repeats the first items of each path list, because a host may cut long tool output;
// `paths.json` holds the full lists.
export async function compareDiff(input, deps = {}) {
  requireInputObject(input, 'compare');
  const source = requireCompareSource(input.source);
  const context = makeContext(deps);
  // A `git replace` ref would put other content under the object id the review names.
  context.env.GIT_NO_REPLACE_OBJECTS = '1';
  const allocation = await resolveAllocation(context, input);
  const { executionRoot } = allocation;
  const workingTree = source.kind === 'working-tree';
  // Resolved before the allocation, so a named refusal creates nothing.
  const resolved = workingTree ? null : await resolveCommitSource(context, executionRoot, source);
  return withRunDirectory(context, allocation, async ({ runId, dir }) => {
    let checkoutHead;
    let baseOid;
    let target;
    if (workingTree) {
      const { head, tree } = await snapshot(context, executionRoot, dir, { wholeScope: true });
      checkoutHead = head;
      baseOid = head;
      target = tree;
    } else {
      checkoutHead = await currentHead(context, executionRoot);
      baseOid = resolved.baseOid;
      target = resolved.headOid;
    }
    const headOid = workingTree ? null : resolved.headOid;
    const env = await snapshotEnv(context, executionRoot, dir);
    const start = baseOid ?? (await emptyTree(context, executionRoot));
    const { entries, patch } = await diffTrees(
      context,
      executionRoot,
      env,
      [start, target],
      null,
      COMPARE_DIFF,
    );

    const status = await checkoutStatus(context, executionRoot, dir);
    const covered = new Set(
      entries.flatMap((entry) => [
        entry.pathBase64 ?? entry.path,
        ...(entry.oldPath === undefined ? [] : [entry.oldPathBase64 ?? entry.oldPath]),
      ]),
    );
    const pathsOf = (records) => [...new Set(records.map((record) => record.path))];
    const lists = {
      entries,
      untrackedPaths: workingTree
        ? pathsOf(status.filter((record) => record.untracked && covered.has(record.key)))
        : [],
      // Every uncommitted change the comparison cannot show, so none passes unnamed. Submodule
      // content has its own list, and the snapshot did read an entry status left unexamined.
      indexOnlyPaths: workingTree
        ? pathsOf(
            status.filter(
              (record) =>
                !covered.has(record.key) && !record.unexamined && (record.staged || !record.dirty),
            ),
          )
        : [],
      dirtySubmodules: pathsOf(status.filter((record) => record.dirty)),
      // The working tree is the scope itself there, so nothing is left out of it.
      uncommittedPaths: workingTree ? [] : pathsOf(status),
    };

    const diffPath = path.join(dir, PATCH_FILE);
    const pathsPath = path.join(dir, PATHS_FILE);
    let commitsPath = null;
    let commitsCovered = 0;
    let commitsTruncated = false;
    await atomicWrite(context, diffPath, patch);
    await atomicWrite(
      context,
      pathsPath,
      `${JSON.stringify({ version: DIFF_BASELINE_VERSION, source, baseOid, headOid, ...lists }, null, 2)}\n`,
    );
    if (!workingTree) {
      const { count, commits } = await readCommits(context, executionRoot, resolved.revisions);
      const { text, truncated } = serializeCommits(commits, count);
      commitsPath = path.join(dir, COMMITS_FILE);
      commitsCovered = count;
      commitsTruncated = truncated;
      await atomicWrite(context, commitsPath, text);
    }
    await atomicWrite(
      context,
      path.join(dir, COMPARE_FILE),
      `${JSON.stringify({ version: DIFF_BASELINE_VERSION, runId, source, baseOid, headOid, executionRoot }, null, 2)}\n`,
    );
    return {
      runId,
      dir,
      source,
      diffPath,
      pathsPath,
      commitsPath,
      baseOid,
      headOid,
      currentHead: checkoutHead,
      commitsCovered,
      commitsTruncated,
      counts: Object.fromEntries(Object.entries(lists).map(([name, list]) => [name, list.length])),
      ...Object.fromEntries(
        Object.entries(lists).map(([name, list]) => [name, list.slice(0, MAX_COMPARE_PREVIEW)]),
      ),
      cleanAtReviewedHead: workingTree
        ? null
        : checkoutHead === headOid && lists.uncommittedPaths.length === 0,
    };
  });
}

export async function discardBaseline(input, deps = {}) {
  requireInputObject(input, 'discard');
  const context = makeContext(deps);
  const cwdInput = requireAbsolutePath(input.cwd, 'cwd');
  const handle = requireBaselineHandle(input.dir);
  const { cwd } = await resolveRuntimeRoot(context, cwdInput);
  await requireStateDirectory(context);
  const { dir, runPath, present } = await requireBaselineDirectory(cwd, handle);
  if (!present) return { removed: false, parentRemoved: false };
  const parentRemoved = await removeBaseline(context, dir, runPath);
  return { removed: true, parentRemoved };
}

const HANDLERS = Object.freeze({
  capture: captureBaseline,
  render: renderDiff,
  compare: compareDiff,
  discard: discardBaseline,
});

export async function executeOperation(operation, input = {}, deps = {}) {
  try {
    if (!DIFF_BASELINE_OPERATIONS.includes(operation)) {
      fail('INVALID_INPUT', `unknown operation: ${operation}`);
    }
    const result = await HANDLERS[operation](input, deps);
    return { ok: true, operation, result };
  } catch (error) {
    return errorEnvelope(operation, error);
  }
}

export function errorEnvelope(operation, error) {
  const normalized =
    error instanceof RuntimeStateError
      ? error
      : new DiffBaselineError(
          'INTERNAL_ERROR',
          error?.message ?? 'unexpected diff-baseline failure',
        );
  return {
    ok: false,
    operation: operation ?? null,
    error: { code: normalized.code, message: normalized.message },
  };
}

export function exitCodeFor(envelope) {
  if (envelope.ok) return 0;
  return EXIT_CODES[envelope.error.code] ?? 1;
}
