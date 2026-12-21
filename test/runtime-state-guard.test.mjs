import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { link as fsLink, open as fsOpen } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import * as guard from '../src/scripts/runtime-state-guard.mjs';
import * as diffBaseline from '../src/scripts/diff-baseline-core.mjs';
import { createProcessRunner as createSharedRunner } from '../src/scripts/process-runner.mjs';

const {
  NO_CLOBBER_TEMP_MAX_AGE_MS,
  RuntimeStateError,
  createNoClobber,
  ensureGuardedDirectory,
  git,
  gitBaseEnv,
  gitText,
  guardTarget,
  resolveRuntimeRoot,
} = guard;

const GIT_ENV = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_OPTIONAL_LOCKS: '0' };

function repository(t, { ignore = '.effective-flow/\n' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-runtime-guard-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const result = spawnSync('git', ['-C', root, 'init', '-q'], { env: GIT_ENV });
  assert.equal(result.status, 0, String(result.stderr));
  writeFileSync(join(root, '.gitignore'), ignore);
  return root;
}

// Sets inherited variables that would redirect git elsewhere for the duration of one test.
function withInheritedGitEnv(t, values) {
  const saved = {};
  for (const [key, value] of Object.entries(values)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  t.after(() => {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
}

// Invariant: the shared module is the one home of the guard, root check, write primitives and git
// wrapper; a removed or renamed export would silently break a helper importing it.
test('the shared module exports exactly the runtime-state surface', () => {
  assert.deepEqual(Object.keys(guard).sort(), [
    'HARNESS_SETTINGS_DIR',
    'HARNESS_SETTINGS_FILE',
    'INPUT_FILE',
    'LEGACY_CONFIG_DECISIONS',
    'LEGACY_CONFIG_ENTRY',
    'LEGACY_MEMORY_ENTRY',
    'LEGACY_MEMORY_FILE',
    'LEGACY_RUNTIME_DIRS',
    'LEGACY_WORKTREES_ENTRY',
    'MAX_INPUT_BYTES',
    'NON_LIVE_LOCATOR_STEPS',
    'NO_CLOBBER_TEMP_MAX_AGE_MS',
    'O_NOFOLLOW',
    'RUNTIME_INPUT_FORMATS',
    'RUNTIME_STATE_DIR',
    'RuntimeStateError',
    'TRANSITIONAL_CONFIG_FILE',
    'asBuffer',
    'assertDirectoryChain',
    'atomicWrite',
    'atomicWriteHarnessSettings',
    'checkLegacyConfigFile',
    'checkLegacyRuntimeDirectory',
    'commonDir',
    'createNoClobber',
    'ensureGuardedDirectory',
    'errorDetail',
    'git',
    'gitBaseEnv',
    'gitCommitEnv',
    'gitText',
    'guardHarnessSettings',
    'guardLegacyMemory',
    'guardTarget',
    'guardTargets',
    'guardedMkdir',
    'guardedMkdirHarnessDirectory',
    'guardedRmdir',
    'guardedUnlink',
    'guardedUnlinkLegacyMemory',
    'hashRegularFile',
    'isLegacyMigrationMarker',
    'listLegacyTree',
    'readRuntimeInputFile',
    'relativeToRoot',
    'removeLegacyListing',
    'requireToplevel',
    'resolveDirectory',
    'resolveRuntimeRoot',
    'runGit',
    'selectLegacySource',
    'splitRevParseOutput',
    'unignoredProbes',
    'walkLegacySource',
  ]);
  assert.equal(guard.RUNTIME_STATE_DIR, '.effective-flow');
});

test('the shared input reader reports fault kinds and guards both consumption modes', async (context) => {
  const segments = ['.effective-flow', 'reader', 'inputs'];
  const root = repository(context);
  const directory = join(root, ...segments);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'one.json');
  writeFileSync(file, '{"value":42}');
  const errorFactory = (kind, message, cause) =>
    Object.assign(new Error(message, { cause }), { kind });
  const read = (input, remove, strict = false) =>
    guard.readRuntimeInputFile(input, segments, remove, legacyContext(null), errorFactory, {
      strict,
    });

  await assert.rejects(read('one.json', true), { kind: 'path' });
  const source = join(root, 'outside');
  const symlinkRoot = repository(context);
  mkdirSync(join(symlinkRoot, '.effective-flow'));
  mkdirSync(source);
  symlinkSync(source, join(symlinkRoot, '.effective-flow/reader'), 'dir');
  await assert.rejects(read(join(symlinkRoot, ...segments, 'one.json'), true), {
    kind: 'directory',
  });

  writeFileSync(join(root, '.gitignore'), '');
  await assert.rejects(read(file, false, true), (error) => {
    assert.equal(error.kind, 'guard');
    assert.equal(error.cause.code, 'RUNTIME_STATE_UNSAFE');
    return true;
  });
  assert.equal(existsSync(file), true);
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  assert.deepEqual(await read(file, false, true), { value: 42 });
  assert.equal(existsSync(file), true);
  assert.deepEqual(await read(file, true), { value: 42 });
  assert.equal(existsSync(file), false);
});

// Invariant: the text format returns the guarded file's decoded bytes unparsed for a Markdown
// reader (system-state-core.mjs), every guard predicate still applies to it, and a caller that
// names no format keeps today's JSON parse.
test('the shared input reader returns text only on request and keeps JSON as the default', async (context) => {
  const segments = ['.effective-flow', 'system'];
  const root = repository(context);
  const directory = join(root, ...segments);
  mkdirSync(directory, { recursive: true });
  const file = join(directory, 'index.md');
  writeFileSync(file, '# Project\n\n{"not":"parsed"}\n');
  const errorFactory = (kind, message, cause) =>
    Object.assign(new Error(message, { cause }), { kind });
  const options = { namePattern: /^index\.md$/ };
  const read = (extra) =>
    guard.readRuntimeInputFile(file, segments, false, legacyContext(null), errorFactory, {
      ...options,
      ...extra,
    });

  assert.deepEqual([...guard.RUNTIME_INPUT_FORMATS], ['json', 'text']);
  assert.equal(await read({ format: 'text' }), '# Project\n\n{"not":"parsed"}\n');
  assert.equal(await read({ format: 'text', strict: true }), '# Project\n\n{"not":"parsed"}\n');
  // A refused name is described in the requested format: no `.json` suffix for a text read.
  await assert.rejects(
    guard.readRuntimeInputFile(
      join(directory, 'other.md'),
      segments,
      false,
      legacyContext(null),
      errorFactory,
      { ...options, format: 'text' },
    ),
    { kind: 'path', message: 'inputFile must name <runtime root>/.effective-flow/system/<name>' },
  );
  await assert.rejects(read({}), { kind: 'path', message: /one JSON object/ });
  await assert.rejects(read({ format: 'yaml' }), TypeError);
  assert.equal(existsSync(file), true, 'a non-removing read never unlinks the file');

  writeFileSync(join(root, '.gitignore'), '');
  await assert.rejects(read({ format: 'text' }), (error) => {
    assert.equal(error.kind, 'guard');
    assert.equal(error.cause.code, 'RUNTIME_STATE_UNSAFE');
    return true;
  });
});

// Invariant: `maxBytes` bounds the opened file itself (system-state-core passes its layer cap), so a
// file larger than the caller's cap is refused before it is read; callers naming no cap keep
// MAX_INPUT_BYTES, and a cap outside 0..MAX_INPUT_BYTES is a programming error.
test('the shared input reader refuses an opened file larger than the caller cap', async (context) => {
  const segments = ['.effective-flow', 'system'];
  const root = repository(context);
  const directory = join(root, ...segments);
  mkdirSync(directory, { recursive: true });
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n');
  const file = join(directory, 'index.md');
  writeFileSync(file, 'x'.repeat(64));
  const errorFactory = (kind, message, cause) =>
    Object.assign(new Error(message, { cause }), { kind });
  const read = (extra) =>
    guard.readRuntimeInputFile(file, segments, false, legacyContext(null), errorFactory, {
      namePattern: /^index\.md$/,
      format: 'text',
      ...extra,
    });

  for (const strict of [true, false]) {
    assert.equal(await read({ strict, maxBytes: 64 }), 'x'.repeat(64));
    await assert.rejects(read({ strict, maxBytes: 63 }), {
      kind: 'path',
      message: 'inputFile exceeds the input bound',
    });
  }
  assert.equal(await read({ strict: true }), 'x'.repeat(64));
  for (const maxBytes of [-1, 1.5, guard.MAX_INPUT_BYTES + 1, '64']) {
    await assert.rejects(read({ maxBytes }), TypeError);
  }
});

// Invariant: diff-baseline keeps one guard instead of a copy, and every symbol it exported before
// the extraction is still exported from it, so its importers stay unchanged.
test('diff-baseline re-exports the moved symbols instead of defining copies', () => {
  assert.equal(diffBaseline.gitBaseEnv, guard.gitBaseEnv);
  assert.equal(diffBaseline.errorDetail, guard.errorDetail);
});

// Invariant: a refusal raised by the shared guard keeps its code in a helper's envelope instead of
// collapsing to INTERNAL_ERROR, and DiffBaselineError keeps its own exit code mapping.
test('RuntimeStateError carries its code, and DiffBaselineError is its subclass', () => {
  const cause = new Error('root cause');
  const error = new RuntimeStateError('UNSAFE_TARGET', 'refused', { cause });
  assert.ok(error instanceof Error);
  assert.equal(error.name, 'RuntimeStateError');
  assert.equal(error.code, 'UNSAFE_TARGET');
  assert.equal(error.cause, cause);
  assert.equal(error.exitCode, undefined);

  const subclass = new diffBaseline.DiffBaselineError('WRITE_FAILED', 'x');
  assert.ok(subclass instanceof RuntimeStateError);
  assert.equal(subclass.name, 'DiffBaselineError');
  assert.equal(subclass.exitCode, 3);

  assert.deepEqual(diffBaseline.errorEnvelope('capture', error), {
    ok: false,
    operation: 'capture',
    error: { code: 'UNSAFE_TARGET', message: 'refused' },
  });
  assert.equal(
    diffBaseline.exitCodeFor(diffBaseline.errorEnvelope('capture', error)),
    3,
    'the exit code derives from error.code through the helper map',
  );
});

// Invariant: an inherited GIT_DIR or GIT_WORK_TREE never redirects a guard predicate to another
// repository.
test('gitBaseEnv strips redirecting variables and pins the safe ones', () => {
  const env = gitBaseEnv({
    PATH: '/bin',
    GIT_DIR: '/elsewhere/.git',
    GIT_WORK_TREE: '/elsewhere',
    GIT_INDEX_FILE: '/elsewhere/index',
    GIT_CONFIG_COUNT: '1',
    GIT_CONFIG_KEY_0: 'core.hooksPath',
    GIT_CONFIG_VALUE_0: '/evil',
    GIT_OPTIONAL_LOCKS: '1',
    UNSET: undefined,
  });
  assert.deepEqual(env, {
    PATH: '/bin',
    GIT_OPTIONAL_LOCKS: '0',
    GIT_TERMINAL_PROMPT: '0',
    LC_ALL: 'C',
  });
});

// Invariant: the shared process runner merges a call's env over process.env, so the wrapper must
// mask every inherited stripped key itself; it also requests a Buffer stdout for either runner.
test('the git wrapper masks inherited GIT_DIR and normalises string output', async (t) => {
  withInheritedGitEnv(t, { GIT_DIR: '/nowhere/.git', GIT_WORK_TREE: '/nowhere' });
  const calls = [];
  const context = {
    env: gitBaseEnv(process.env),
    runner: async (call) => {
      calls.push(call);
      return { status: 0, stdout: ' value \n', stderr: '' };
    },
  };
  assert.equal(await gitText(context, '/repo', ['rev-parse', '--show-toplevel']), 'value');
  const [call] = calls;
  assert.equal(call.executable, 'git');
  assert.deepEqual(call.args, ['-C', '/repo', 'rev-parse', '--show-toplevel']);
  assert.equal(call.stdoutBuffer, true);
  assert.ok(Object.hasOwn(call.env, 'GIT_DIR') && call.env.GIT_DIR === undefined);
  assert.ok(Object.hasOwn(call.env, 'GIT_WORK_TREE') && call.env.GIT_WORK_TREE === undefined);
  assert.equal(call.env.GIT_OPTIONAL_LOCKS, '0');

  const result = await git(context, '/repo', ['status']);
  assert.ok(Buffer.isBuffer(result.stdout) && Buffer.isBuffer(result.stderr));
});

// Invariant: a git failure is a RuntimeStateError with GIT_FAILED and one stderr line.
test('the git wrapper reports a failing call as GIT_FAILED', async () => {
  const context = {
    env: {},
    runner: async () => ({ status: 128, stdout: '', stderr: 'warning: x\nfatal: not a repo\n' }),
  };
  await assert.rejects(git(context, '/repo', ['ls-files']), (error) => {
    assert.ok(error instanceof RuntimeStateError);
    assert.equal(error.code, 'GIT_FAILED');
    assert.equal(error.message, 'git ls-files failed: fatal: not a repo');
    return true;
  });
});

// Invariant: the one root check and the guard give the same verdict whichever runner a helper
// injects, and an inherited GIT_DIR pointing at another repository changes neither.
for (const [name, createRunner] of [
  ['diff-baseline runner', diffBaseline.createProcessRunner],
  ['shared process-runner', createSharedRunner],
]) {
  test(`root check and guard work through the ${name} despite an inherited GIT_DIR`, async (t) => {
    const root = repository(t);
    const foreign = repository(t, { ignore: '' });
    withInheritedGitEnv(t, { GIT_DIR: join(foreign, '.git'), GIT_WORK_TREE: foreign });
    const context = { runner: createRunner(), env: gitBaseEnv(process.env), cwd: null };
    const { cwd, common } = await resolveRuntimeRoot(context, root);
    assert.equal(cwd, root);
    assert.equal(common, realpathSync(join(root, '.git')));
    const stateDir = join(root, '.effective-flow');
    await ensureGuardedDirectory(context, stateDir);
    assert.ok(existsSync(stateDir));
    await guardTarget(context, join(stateDir, 'memory.lock'));
  });
}

// Invariant: the guard judges `.effective-flow/` itself before it exists through its trailing-slash
// form, so a helper can create the state directory only where it is ignored.
test('guardTarget probes a missing state directory as a directory', async (t) => {
  const ignored = repository(t);
  const context = { runner: createSharedRunner(), env: gitBaseEnv(process.env), cwd: null };
  await resolveRuntimeRoot(context, ignored);
  await guardTarget(context, join(ignored, '.effective-flow'));

  const unignored = repository(t, { ignore: '' });
  const other = { runner: createSharedRunner(), env: gitBaseEnv(process.env), cwd: null };
  await resolveRuntimeRoot(other, unignored);
  await assert.rejects(ensureGuardedDirectory(other, join(unignored, '.effective-flow')), {
    code: 'RUNTIME_STATE_UNSAFE',
  });
  assert.equal(existsSync(join(unignored, '.effective-flow')), false);
});

// Invariant: a linked worktree is never accepted as the runtime-state root.
test('resolveRuntimeRoot refuses a linked worktree', async (t) => {
  const root = repository(t);
  const run = (...args) => {
    const result = spawnSync('git', ['-C', root, ...args], {
      env: {
        ...GIT_ENV,
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@example.invalid',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@example.invalid',
      },
    });
    assert.equal(result.status, 0, String(result.stderr));
  };
  run('add', '.gitignore');
  run('commit', '-q', '-m', 'fixture');
  const linked = join(root, '.effective-flow', 'linked');
  mkdirSync(join(root, '.effective-flow'));
  run('worktree', 'add', '-q', linked);
  const context = { runner: createSharedRunner(), env: gitBaseEnv(process.env), cwd: null };
  await assert.rejects(resolveRuntimeRoot(context, realpathSync(linked)), {
    code: 'UNSAFE_TARGET',
    message: 'cwd must be the main checkout, not a linked worktree',
  });
});

// ---------------------------------------------------------------------------------------------
// createNoClobber

async function reviewDirectory(t, options) {
  const root = repository(t, options);
  const context = { runner: createSharedRunner(), env: gitBaseEnv(process.env), cwd: null };
  await resolveRuntimeRoot(context, root);
  const directory = join(root, '.effective-flow', 'review');
  mkdirSync(directory, { recursive: true });
  return { root, context, directory };
}

const PREFIX = '.write-report-';
const TEMP_NAME = /^\.write-report-[0-9a-f]{16}\.tmp$/;

// Invariant: the create writes the exact content to a new file of mode 0600 and leaves no
// temporary file behind, whose name matches no `review-report-*` family and no `*.md` glob.
test('createNoClobber creates the target exactly and leaves no temporary file', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const target = join(directory, 'review-report-2026-11-01.md');
  const temporaries = [];
  const open = (file, ...rest) => {
    temporaries.push(file);
    return fsOpen(file, ...rest);
  };
  const result = await createNoClobber(context, target, '# report\n', {
    tempPrefix: PREFIX,
    fs: { open },
  });
  assert.deepEqual(result, { created: true, bytes: 9 });
  assert.equal(readFileSync(target, 'utf8'), '# report\n');
  assert.equal(lstatSync(target).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(directory), ['review-report-2026-11-01.md']);
  const name = temporaries[0].slice(directory.length + 1);
  assert.match(name, TEMP_NAME);
  assert.doesNotMatch(name, /^review-report-/);
  assert.doesNotMatch(name, /\.md$/);
});

// Invariant: an existing target is never replaced; the taken name is reported as EEXIST, distinct
// from a failure, and nothing is left behind.
test('createNoClobber reports a taken name as EEXIST and keeps the existing file', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const target = join(directory, 'review-report-2026-11-01.md');
  writeFileSync(target, 'foreign\n');
  const result = await createNoClobber(context, target, 'mine\n', { tempPrefix: PREFIX });
  assert.deepEqual(result, { created: false, code: 'EEXIST' });
  assert.equal(readFileSync(target, 'utf8'), 'foreign\n');
  assert.deepEqual(readdirSync(directory), ['review-report-2026-11-01.md']);
});

// Invariant: a post-link verification failure removes the target only while it is still the
// inode this call created; a foreign file that took the name in between stays and is named as
// `foreignPath`.
test('createNoClobber removes only its own inode on a failed verification', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const own = join(directory, 'own.md');
  const altered = async (from, to) => {
    await fsLink(from, to);
    appendFileSync(to, 'tampered');
  };
  await assert.rejects(
    createNoClobber(context, own, 'content\n', { tempPrefix: PREFIX, fs: { link: altered } }),
    { code: 'WRITE_FAILED', message: /failed verification.*content differs/ },
  );
  assert.equal(existsSync(own), false, 'the own, altered file is removed');
  assert.deepEqual(readdirSync(directory), []);

  const foreign = join(directory, 'foreign.md');
  const replaced = async (from, to) => {
    await fsLink(from, to);
    unlinkSync(to);
    writeFileSync(to, 'foreign\n');
  };
  await assert.rejects(
    createNoClobber(context, foreign, 'content\n', { tempPrefix: PREFIX, fs: { link: replaced } }),
    (error) =>
      error.code === 'WRITE_FAILED' &&
      /not the file just written/.test(error.message) &&
      error.foreignPath === foreign,
  );
  assert.equal(readFileSync(foreign, 'utf8'), 'foreign\n', 'a foreign file is never removed');
  assert.deepEqual(readdirSync(directory), ['foreign.md']);
});

// Invariant: a filesystem without hard links (link() failing with ENOTSUP, EOPNOTSUPP, EPERM,
// EXDEV or ENOSYS) still gets the report through an exclusive create of the target, with the exact
// content, mode 0600 and no temporary file left.
test('createNoClobber falls back to an exclusive create when link is unsupported', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  for (const code of ['ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EXDEV', 'ENOSYS']) {
    const target = join(directory, `${code}.md`);
    const unsupported = async () => {
      throw Object.assign(new Error(code), { code });
    };
    const result = await createNoClobber(context, target, '# report\n', {
      tempPrefix: PREFIX,
      fs: { link: unsupported },
    });
    assert.deepEqual(result, { created: true, bytes: 9 }, code);
    assert.equal(readFileSync(target, 'utf8'), '# report\n', code);
    assert.equal(lstatSync(target).mode & 0o777, 0o600, code);
    unlinkSync(target);
    assert.deepEqual(readdirSync(directory), [], code);
  }
});

// Invariant: the fallback keeps no-clobber: a name taken before the exclusive create is EEXIST and
// the existing file stays; a failed fallback write removes only its own file; a link() failure
// outside the unsupported set stays a WRITE_FAILED that creates nothing.
test('createNoClobber can reject the partial-file fallback for locks', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const target = join(directory, 'lock.md');
  await assert.rejects(
    createNoClobber(context, target, 'owner\n', {
      tempPrefix: PREFIX,
      requireHardLink: true,
      fs: {
        async link() {
          throw Object.assign(new Error('unsupported link'), { code: 'ENOTSUP' });
        },
      },
    }),
    { code: 'WRITE_FAILED' },
  );
  assert.deepEqual(readdirSync(directory), []);
});

test('createNoClobber fallback never replaces a taken name and cleans up a failed write', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const taken = join(directory, 'taken.md');
  const raced = async (_from, to) => {
    writeFileSync(to, 'foreign\n');
    throw Object.assign(new Error('EXDEV'), { code: 'EXDEV' });
  };
  const result = await createNoClobber(context, taken, 'mine\n', {
    tempPrefix: PREFIX,
    fs: { link: raced },
  });
  assert.deepEqual(result, { created: false, code: 'EEXIST' });
  assert.equal(readFileSync(taken, 'utf8'), 'foreign\n');
  assert.deepEqual(readdirSync(directory), ['taken.md']);
  unlinkSync(taken);

  const failing = join(directory, 'failing.md');
  const unsupported = async () => {
    throw Object.assign(new Error('ENOTSUP'), { code: 'ENOTSUP' });
  };
  const open = async (file, ...rest) => {
    const handle = await fsOpen(file, ...rest);
    if (file !== failing) return handle;
    return {
      stat: (...args) => handle.stat(...args),
      sync: () => handle.sync(),
      close: () => handle.close(),
      writeFile: async () => {
        await handle.writeFile('par');
        throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
      },
    };
  };
  await assert.rejects(
    createNoClobber(context, failing, 'content\n', {
      tempPrefix: PREFIX,
      fs: { link: unsupported, open },
    }),
    { code: 'WRITE_FAILED', message: /cannot write .*failing\.md: ENOSPC/ },
  );
  assert.deepEqual(readdirSync(directory), [], 'the partial fallback file is removed');

  const broken = async () => {
    throw Object.assign(new Error('EIO'), { code: 'EIO' });
  };
  await assert.rejects(
    createNoClobber(context, join(directory, 'eio.md'), 'x\n', {
      tempPrefix: PREFIX,
      fs: { link: broken },
    }),
    { code: 'WRITE_FAILED', message: /cannot create .*eio\.md: EIO/ },
  );
  assert.deepEqual(readdirSync(directory), []);
});

// Invariant: a temporary file of the same family older than one hour is pruned; a fresh one and
// any other name stay.
test('createNoClobber prunes stale temporary files of its own family only', async (t) => {
  const { context, directory } = await reviewDirectory(t);
  const stale = join(directory, `${PREFIX}${'a'.repeat(16)}.tmp`);
  const fresh = join(directory, `${PREFIX}${'b'.repeat(16)}.tmp`);
  const other = join(directory, `.other-${'c'.repeat(16)}.tmp`);
  for (const file of [stale, fresh, other]) writeFileSync(file, 'x');
  const old = (Date.now() - NO_CLOBBER_TEMP_MAX_AGE_MS - 60_000) / 1000;
  utimesSync(stale, old, old);
  utimesSync(other, old, old);
  const result = await createNoClobber(context, join(directory, 'r.md'), 'r\n', {
    tempPrefix: PREFIX,
  });
  assert.equal(result.created, true);
  assert.equal(existsSync(stale), false);
  assert.equal(existsSync(fresh), true);
  assert.equal(existsSync(other), true);
  assert.equal(NO_CLOBBER_TEMP_MAX_AGE_MS, 60 * 60 * 1000);
});

// Invariant: the create passes the runtime-state guard first; a refusal creates nothing, and the
// temporary family is a closed name shape.
test('createNoClobber refuses an unguarded target and a malformed prefix', async (t) => {
  const { context, directory } = await reviewDirectory(t, {
    ignore: '.effective-flow/*\n!.effective-flow/review/\n',
  });
  await assert.rejects(
    createNoClobber(context, join(directory, 'r.md'), 'r\n', { tempPrefix: PREFIX }),
    { code: 'RUNTIME_STATE_UNSAFE' },
  );
  assert.deepEqual(readdirSync(directory), []);
  for (const tempPrefix of [undefined, 'write-report-', '.write-report', '../x-', '.A-']) {
    await assert.rejects(
      createNoClobber(context, join(directory, 'r.md'), 'r\n', { tempPrefix }),
      { code: 'INVALID_INPUT' },
      String(tempPrefix),
    );
  }
  assert.deepEqual(readdirSync(directory), []);
});

// ---------------------------------------------------------------------------------------------
// Legacy removal classes and the listing-bound remover

function legacyContext(root) {
  return { runner: createSharedRunner(), env: gitBaseEnv(GIT_ENV), cwd: root };
}

function legacyDirectory(root) {
  const target = join(root, '.firmo');
  mkdirSync(join(target, 'review'), { recursive: true });
  writeFileSync(join(target, 'cache.json'), '{}\n');
  writeFileSync(join(target, 'review', 'a.md'), 'report\n');
  writeFileSync(join(root, 'outside.txt'), 'outside\n');
  symlinkSync(join(root, 'outside.txt'), join(target, 'link.txt'));
  return target;
}

// Invariant: the listing names every entry with type, size, device and inode and a SHA-256 for
// each regular file, without following a symlink; the remover deletes exactly that listing
// bottom-up and unlinks a symlink without touching its target.
test('removeLegacyListing deletes exactly the listing and never follows a symlink', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const listing = await guard.listLegacyTree(target);
  assert.deepEqual(
    listing.entries.map((entry) => [entry.path, entry.type, Boolean(entry.sha256)]),
    [
      ['cache.json', 'file', true],
      ['link.txt', 'symlink', false],
      ['review', 'directory', false],
      ['review/a.md', 'file', true],
    ],
  );
  const order = [];
  const { removed } = await guard.removeLegacyListing(legacyContext(root), target, listing, {
    beforeEntry: (relative) => order.push(relative),
  });
  assert.equal(removed, 5);
  assert.deepEqual(order, ['review/a.md', 'review', 'link.txt', 'cache.json', '']);
  assert.equal(existsSync(target), false);
  assert.equal(readFileSync(join(root, 'outside.txt'), 'utf8'), 'outside\n');
});

// Invariant (remover race): an entry added below a listed directory during the removal stops the
// item with LEGACY_CHANGED and reports how far it got; the unlisted entry survives.
test('removeLegacyListing: an entry added mid-walk is LEGACY_CHANGED with the partial state', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const listing = await guard.listLegacyTree(target);
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), target, listing, {
      beforeEntry: (relative) => {
        if (relative === 'review') writeFileSync(join(target, 'review', 'new.txt'), 'new\n');
      },
    }),
    (error) =>
      error.code === 'LEGACY_CHANGED' && error.removed === 1 && error.remaining === 'review',
  );
  assert.ok(existsSync(join(target, 'review', 'new.txt')));
  assert.ok(existsSync(join(target, 'cache.json')));
});

test('removeLegacyListing: a same-length in-place legacy edit is preserved with partial progress', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const listing = await guard.listLegacyTree(target);
  const edited = join(target, 'cache.json');
  const entry = listing.entries.find((candidate) => candidate.path === 'cache.json');
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), target, listing, {
      beforeEntry: (relative) => {
        if (relative !== 'cache.json') return;
        writeFileSync(edited, '[]\n');
        const info = lstatSync(edited, { bigint: true });
        for (const field of ['dev', 'ino', 'size']) {
          assert.equal(String(info[field]), entry[field]);
        }
      },
    }),
    { code: 'LEGACY_CHANGED', removed: 3, remaining: 'cache.json' },
  );
  assert.equal(readFileSync(edited, 'utf8'), '[]\n');
  assert.equal(existsSync(join(target, 'review')), false);
  assert.equal(existsSync(join(target, 'link.txt')), false);
  assert.equal(readFileSync(join(root, 'outside.txt'), 'utf8'), 'outside\n');
});

test('removeLegacyListing: a same-length in-place transitional config edit is preserved', async (t) => {
  const root = repository(t);
  const target = join(root, guard.TRANSITIONAL_CONFIG_FILE);
  mkdirSync(join(root, '.effective-flow'));
  writeFileSync(target, '{"value":1}\n');
  const listing = await guard.listLegacyTree(target);
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), target, listing, {
      beforeEntry: (relative) => {
        assert.equal(relative, '');
        writeFileSync(target, '{"value":2}\n');
        const info = lstatSync(target, { bigint: true });
        for (const field of ['dev', 'ino', 'size']) {
          assert.equal(String(info[field]), listing.root[field]);
        }
      },
    }),
    { code: 'LEGACY_CHANGED', removed: 0, remaining: '' },
  );
  assert.equal(readFileSync(target, 'utf8'), '{"value":2}\n');
});

// Invariant (remover race): a directory of the chain swapped for a symlink mid-walk is
// UNSAFE_TARGET before any entry below it is touched, so nothing outside the listing is reached.
test('removeLegacyListing: a chain swapped mid-walk is UNSAFE_TARGET', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const listing = await guard.listLegacyTree(target);
  mkdirSync(join(root, 'decoy'));
  writeFileSync(join(root, 'decoy', 'a.md'), 'decoy\n');
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), target, listing, {
      beforeEntry: (relative) => {
        if (relative !== 'review/a.md') return;
        renameSync(join(target, 'review'), join(root, 'moved'));
        symlinkSync(join(root, 'decoy'), join(target, 'review'));
      },
    }),
    (error) => error.code === 'UNSAFE_TARGET' && error.remaining === 'review/a.md',
  );
  assert.equal(readFileSync(join(root, 'decoy', 'a.md'), 'utf8'), 'decoy\n');
});

// Invariant: a listed file whose size or inode changed is LEGACY_CHANGED; a target outside the
// closed name list is UNSAFE_TARGET.
test('removeLegacyListing: a changed entry and a foreign name are refused', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const listing = await guard.listLegacyTree(target);
  appendFileSync(join(target, 'cache.json'), 'grown\n');
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), target, listing),
    (error) => error.code === 'LEGACY_CHANGED' && error.remaining === 'cache.json',
  );
  mkdirSync(join(root, 'elsewhere'));
  await assert.rejects(
    guard.removeLegacyListing(legacyContext(root), join(root, 'elsewhere'), {
      root: { type: 'directory' },
      entries: [],
    }),
    { code: 'UNSAFE_TARGET' },
  );
});

// Invariant: the legacyRuntimeDirectory class reports every failed condition: tracked content,
// a missing marker, a marker for the other source or with a non-string `source`, a nested `.git`,
// and open carry-over. A legacy marker (no `source` key) certifies only a zero-open proof.
test('checkLegacyRuntimeDirectory reports every failed condition', async (t) => {
  const root = repository(t);
  const target = legacyDirectory(root);
  const context = legacyContext(root);
  const listing = await guard.listLegacyTree(target);
  assert.deepEqual(
    await guard.checkLegacyRuntimeDirectory(context, target, {
      marker: { version: 1, source: '.firmo' },
      listing,
      open: [],
    }),
    [],
  );
  for (const marker of [
    null,
    { version: 1, source: null },
    { version: 2 },
    { version: 1, source: '.sf-plugin' },
  ]) {
    assert.deepEqual(
      (await guard.checkLegacyRuntimeDirectory(context, target, { marker, listing, open: [] })).map(
        (failure) => failure.code,
      ),
      ['LEGACY_UNMIGRATED'],
      JSON.stringify(marker),
    );
  }
  assert.equal(guard.isLegacyMigrationMarker({ version: 1 }), true);
  assert.equal(guard.isLegacyMigrationMarker({ version: 1, source: null }), false);
  assert.deepEqual(
    await guard.checkLegacyRuntimeDirectory(context, target, {
      marker: { version: 1 },
      listing,
      open: [],
    }),
    [],
  );
  assert.deepEqual(
    (
      await guard.checkLegacyRuntimeDirectory(context, target, {
        marker: { version: 1 },
        listing,
        open: [{ path: '.firmo/x' }],
      })
    ).map((failure) => failure.code),
    ['CARRY_OVER_OPEN'],
  );
  mkdirSync(join(target, '.worktrees', 'wt'), { recursive: true });
  writeFileSync(join(target, '.worktrees', 'wt', '.git'), 'gitdir: x\n');
  spawnSync('git', ['-C', root, 'add', '-f', '.firmo/cache.json'], { env: GIT_ENV });
  const failures = await guard.checkLegacyRuntimeDirectory(context, target, {
    marker: { version: 1, source: '.firmo' },
    listing: await guard.listLegacyTree(target),
    open: [{ path: '.firmo/x' }],
  });
  assert.deepEqual(
    failures.map((failure) => [failure.code, failure.reason]),
    [
      ['LEGACY_TRACKED', undefined],
      ['NOT_ELIGIBLE', 'nested-git'],
      ['CARRY_OVER_OPEN', undefined],
    ],
  );
  await assert.rejects(
    guard.checkLegacyRuntimeDirectory(context, join(root, '.effective-flow'), {
      marker: null,
      listing,
      open: [],
    }),
    { code: 'UNSAFE_TARGET' },
  );
});

// Invariant: the legacyConfigFile class refuses a live configuration (locator step 3 or 4) and a
// missing decision, and admits only its closed list of names.
test('checkLegacyConfigFile refuses a live configuration and a missing decision', async (t) => {
  const root = repository(t);
  const context = legacyContext(root);
  mkdirSync(join(root, '.effective-flow'));
  const target = join(root, '.effective-flow', 'config.json');
  writeFileSync(target, '{}\n');
  const codes = async (options) =>
    (await guard.checkLegacyConfigFile(context, target, options)).map((failure) => [
      failure.code,
      failure.reason,
    ]);
  assert.deepEqual(await codes({ locatorStep: 1, decision: 'complete' }), []);
  assert.deepEqual(await codes({ locatorStep: 0, decision: 'discarded' }), []);
  assert.deepEqual(await codes({ locatorStep: 3, decision: 'complete' }), [
    ['NOT_ELIGIBLE', 'live-configuration'],
  ]);
  assert.deepEqual(await codes({ locatorStep: 2, decision: undefined }), [
    ['CARRY_OVER_OPEN', 'decision-required'],
  ]);
  await assert.rejects(
    guard.checkLegacyConfigFile(context, join(root, 'config.json'), { locatorStep: 1 }),
    { code: 'UNSAFE_TARGET' },
  );
});

// ---------------------------------------------------------------------------------------------
// Combined Git questions of one guard pass

// Runs real Git through `createRunner`, records the Git arguments, and lets `override` answer a
// call; an override returning undefined leaves the call to Git.
function recordingContext(cwd, { createRunner = createSharedRunner, override = () => {} } = {}) {
  const calls = [];
  const real = createRunner();
  const context = {
    cwd,
    env: gitBaseEnv({ ...process.env, ...GIT_ENV }),
    runner: async (call) => {
      const args = call.args.slice(2);
      calls.push(args);
      return override(args) ?? real(call);
    },
  };
  return { context, calls };
}

const CONFIG = '.effective-flow/config.json';
const isCombinedIgnore = (args) => args[0] === 'check-ignore' && !args.includes('-q');
const isCombinedRoot = (args) => args.includes('--show-toplevel') && args.includes('--git-dir');
const refusal = (code, message) => (error) => {
  assert.ok(error instanceof RuntimeStateError, String(error));
  assert.equal(error.code, code);
  if (typeof message === 'string') assert.equal(error.message, message);
  else assert.match(error.message, message);
  return true;
};

function stateRepository(t, options) {
  const root = repository(t, options);
  mkdirSync(join(root, '.effective-flow'));
  return root;
}

// Invariant: the output of a successful `check-ignore` is a verdict only when every line is a
// probe; anything else is null, never "ignored".
test('unignoredProbes attributes every line or gives no verdict', () => {
  const probes = ['.effective-flow/config.json', '.effective-flow/a b', '.effective-flow/'];
  const all = `${probes.join('\n')}\n`;
  assert.deepEqual(guard.unignoredProbes(all, probes), []);
  assert.deepEqual(guard.unignoredProbes(Buffer.from(all), probes), []);
  assert.deepEqual(guard.unignoredProbes(`${probes[1]}\n`, probes), [probes[0], probes[2]]);
  assert.deepEqual(guard.unignoredProbes(`${probes[0]}\n`, [probes[0], probes[0]]), []);
  for (const output of [
    '',
    '\n',
    undefined,
    `${all}\n`,
    `${all}other\n`,
    '"\\303\\244"\n',
    '.effective-flow\n',
    `${probes[0]} \n`,
  ]) {
    assert.equal(guard.unignoredProbes(output, probes), null, JSON.stringify(output));
  }
});

// Invariant: a `rev-parse` answer is split only when it has exactly one line per question.
test('splitRevParseOutput trims one line per question or gives no answer', () => {
  assert.deepEqual(guard.splitRevParseOutput(Buffer.from('/a\n/a/.git \n'), 2), ['/a', '/a/.git']);
  assert.deepEqual(guard.splitRevParseOutput('/a\n/b', 2), ['/a', '/b']);
  for (const output of ['', '/a\n', '/a\n/b\n/c\n', '/a\n/b\n\n']) {
    assert.equal(guard.splitRevParseOutput(output, 2), null, JSON.stringify(output));
  }
});

// Invariant: one successful pass costs the fixed number of Git processes, through either runner.
for (const [name, createRunner] of [
  ['diff-baseline runner', diffBaseline.createProcessRunner],
  ['shared process-runner', createSharedRunner],
]) {
  test(`guard passes start the fixed number of Git processes through the ${name}`, async (t) => {
    const root = stateRepository(t);
    const { context, calls } = recordingContext(null, { createRunner });
    const counted = async (action) => {
      calls.length = 0;
      await action();
      return calls.map((args) => args[0]);
    };
    assert.deepEqual(await counted(() => resolveRuntimeRoot(context, root)), ['rev-parse']);
    const target = join(root, '.effective-flow', 'record.json');
    const pass = ['ls-files', 'check-ignore'];
    assert.deepEqual(await counted(() => guardTarget(context, target)), pass);
    assert.deepEqual(calls[1], [
      'check-ignore',
      '--no-index',
      '--',
      CONFIG,
      '.effective-flow/record.json',
    ]);
    assert.deepEqual(
      await counted(() => guardTarget(context, join(root, '.effective-flow'))),
      pass,
    );
    assert.equal(calls[1].at(-1), '.effective-flow/');
    assert.deepEqual(await counted(() => guard.atomicWrite(context, target, 'one\n')), pass);
    assert.match(calls[1][4], /^\.effective-flow\/\.record\.json\.[0-9a-f]{16}\.tmp$/);
    assert.deepEqual([calls[1][3], calls[1][5]], [CONFIG, '.effective-flow/record.json']);
    assert.equal(readFileSync(target, 'utf8'), 'one\n');
  });
}

// Invariant: every refusal of the guard keeps its code, message and precedence, for a single
// target and for an atomic write, and a refused write leaves nothing behind.
test('guard refusals keep their code, message and precedence', async (t) => {
  const both = async (root, name, code, message) => {
    const target = join(root, name);
    const { context } = recordingContext(root);
    await assert.rejects(guardTarget(context, target), refusal(code, message));
    await assert.rejects(guard.atomicWrite(context, target, 'x'), refusal(code, message));
  };
  const root = stateRepository(t);
  await both(root, 'outside.json', 'UNSAFE_TARGET', /is not below .*\.effective-flow$/);
  await both(root, '../foreign.json', 'UNSAFE_TARGET', /is not below /);
  await both(root, '.effective-flow/missing/x.json', 'UNSAFE_TARGET', /missing does not exist$/);
  writeFileSync(join(root, '.effective-flow', 'file'), '');
  await both(root, '.effective-flow/file/x.json', 'UNSAFE_TARGET', /file is not a directory$/);

  const linked = repository(t);
  symlinkSync(join(root, '.effective-flow'), join(linked, '.effective-flow'));
  await both(linked, '.effective-flow/x.json', 'UNSAFE_TARGET', /\.effective-flow is a symlink$/);
  // The state directory itself has no checked parent, so Git refuses the probe beyond the symlink.
  await assert.rejects(
    guardTarget(recordingContext(linked).context, join(linked, '.effective-flow')),
    refusal('GIT_FAILED', /^git check-ignore failed: fatal: .*beyond a symbolic link$/),
  );

  // A tracked file wins over a missing ignore rule.
  const tracked = stateRepository(t, { ignore: '' });
  writeFileSync(join(tracked, '.effective-flow', 'seen'), '');
  assert.equal(
    spawnSync('git', ['-C', tracked, 'add', '-f', '.effective-flow/seen'], { env: GIT_ENV }).status,
    0,
  );
  const trackedMessage = '.effective-flow/ contains tracked files';
  await both(tracked, '.effective-flow/x.json', 'RUNTIME_STATE_UNSAFE', trackedMessage);

  const configMessage = `${CONFIG} is not ignored`;
  const none = stateRepository(t, { ignore: '' });
  await both(none, '.effective-flow/x.json', 'RUNTIME_STATE_UNSAFE', configMessage);
  const onlyTarget = stateRepository(t, { ignore: '.effective-flow/*x.json*\n' });
  await both(onlyTarget, '.effective-flow/x.json', 'RUNTIME_STATE_UNSAFE', configMessage);

  const onlyConfig = stateRepository(t, { ignore: `${CONFIG}\n` });
  const x = join(onlyConfig, '.effective-flow', 'x.json');
  const { context } = recordingContext(onlyConfig);
  await assert.rejects(
    guardTarget(context, x),
    refusal('RUNTIME_STATE_UNSAFE', '.effective-flow/x.json is not ignored'),
  );
  // The temporary file comes first, as in two separate passes.
  await assert.rejects(
    guard.atomicWrite(context, x, 'x'),
    refusal(
      'RUNTIME_STATE_UNSAFE',
      /^\.effective-flow\/\.x\.json\.[0-9a-f]{16}\.tmp is not ignored$/,
    ),
  );
  writeFileSync(join(onlyConfig, '.gitignore'), `${CONFIG}\n.effective-flow/.x.json.*\n`);
  await assert.rejects(
    guard.atomicWrite(context, x, 'x'),
    refusal('RUNTIME_STATE_UNSAFE', '.effective-flow/x.json is not ignored'),
  );
  for (const directory of [root, tracked, none, onlyTarget, onlyConfig]) {
    const names = readdirSync(join(directory, '.effective-flow'));
    assert.deepEqual(
      names.filter((name) => !['file', 'seen'].includes(name)),
      [],
      directory,
    );
  }
});

// Invariant: every refusal of the root check keeps its code and message.
test('root check refusals keep their code and message', async (t) => {
  const refused = async (root, message) =>
    assert.rejects(
      resolveRuntimeRoot(recordingContext(null).context, root),
      refusal('UNSAFE_TARGET', message),
    );
  const outside = 'cwd is not inside a git working tree';
  const plain = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-runtime-plain-')));
  t.after(() => rmSync(plain, { recursive: true, force: true }));
  await refused(plain, outside);
  const bare = join(plain, 'bare.git');
  assert.equal(spawnSync('git', ['init', '-q', '--bare', bare], { env: GIT_ENV }).status, 0);
  await refused(bare, outside);
  const root = repository(t);
  await refused(join(root, '.git'), outside);
  mkdirSync(join(root, 'nested'));
  await refused(join(root, 'nested'), 'cwd is not the toplevel of its working tree');
});

// Invariant: each value of the combined root answer is judged with its own refusal.
test('a combined root answer is judged value by value', async (t) => {
  const root = repository(t);
  const refused = async (message, override) => {
    const { context, calls } = recordingContext(null, { override });
    await assert.rejects(resolveRuntimeRoot(context, root), refusal('UNSAFE_TARGET', message));
    assert.equal(calls.length, 1);
  };
  const answer =
    (...lines) =>
    (args) =>
      isCombinedRoot(args) ? { status: 0, stdout: `${lines.join('\n')}\n`, stderr: '' } : undefined;
  const gitDir = join(root, '.git');
  const missing = join(root, 'missing');
  await refused('cannot resolve the toplevel of cwd', answer(missing, gitDir, gitDir));
  await refused(
    `cannot resolve the git common directory of ${root}`,
    answer(root, missing, gitDir),
  );
  await refused('cannot resolve the git directory of cwd', answer(root, gitDir, missing));
  await refused('cwd must be the main checkout, not a linked worktree', answer(root, gitDir, root));
});

// Invariant: a combined call that fails refuses at once, although the separate calls would pass; it
// is never retried.
test('a failed combined call refuses without asking again', async (t) => {
  const root = stateRepository(t);
  const target = join(root, '.effective-flow', 'record.json');
  const failures = [
    ['spawn error', { error: new Error('spawn failed'), status: 0, stdout: '' }, /spawn failed$/],
    ['no exit status', { status: null, stdout: '', timedOut: true }, / failed$/],
    ['missing result', { stdout: '' }, / failed$/],
    ['fatal exit', { status: 128, stdout: '', stderr: 'fatal: injected\n' }, /fatal: injected$/],
  ];
  for (const [label, result, message] of failures) {
    for (const operation of ['guardTarget', 'atomicWrite']) {
      let fired = 0;
      const { context, calls } = recordingContext(root, {
        override: (args) => (isCombinedIgnore(args) && ++fired === 1 ? result : undefined),
      });
      await assert.rejects(guard[operation](context, target, 'x'), refusal('GIT_FAILED', message));
      assert.equal(fired, 1, label);
      assert.deepEqual(
        calls.map((args) => args[0]),
        ['ls-files', 'check-ignore'],
        label,
      );
      assert.equal(existsSync(target), false, label);
    }
    let fired = 0;
    const { context, calls } = recordingContext(null, {
      override: (args) => (isCombinedRoot(args) && ++fired === 1 ? result : undefined),
    });
    await assert.rejects(
      resolveRuntimeRoot(context, root),
      refusal('UNSAFE_TARGET', 'cwd is not inside a git working tree'),
    );
    assert.equal(fired, 1, label);
    assert.equal(calls.length, 1, label);
  }

  const thrown = new Error('runner rejected');
  const rejecting = (matches) =>
    recordingContext(root, {
      override: (args) => {
        if (matches(args)) throw thrown;
      },
    });
  const ignore = rejecting(isCombinedIgnore);
  await assert.rejects(guardTarget(ignore.context, target), (error) => error === thrown);
  assert.equal(ignore.calls.length, 2);
  const toplevel = rejecting(isCombinedRoot);
  await assert.rejects(
    resolveRuntimeRoot(toplevel.context, root),
    refusal('UNSAFE_TARGET', 'cannot resolve the toplevel of cwd'),
  );
  assert.equal(toplevel.calls.length, 1);
});

// Invariant: exit 1 refuses at the first probe, and unattributable output of a successful call is
// decided by the separate calls alone, in both directions.
test('exit 1 refuses and unattributable output asks each question separately', async (t) => {
  const root = stateRepository(t);
  const target = join(root, '.effective-flow', 'record.json');
  let fired = 0;
  const answering = (matches, result) => ({
    override: (args) => {
      if (!matches(args)) return undefined;
      fired += 1;
      return result;
    },
  });
  const none = recordingContext(
    root,
    answering(isCombinedIgnore, { status: 1, stdout: '', stderr: '' }),
  );
  await assert.rejects(
    guardTarget(none.context, target),
    refusal('RUNTIME_STATE_UNSAFE', `${CONFIG} is not ignored`),
  );
  assert.equal(fired, 1);
  assert.equal(none.calls.length, 2);

  const unignored = stateRepository(t, { ignore: `${CONFIG}\n` });
  for (const stdout of ['', 'other\n', `${CONFIG}\nother\n`]) {
    fired = 0;
    const result = { status: 0, stdout, stderr: '' };
    const passes = recordingContext(root, answering(isCombinedIgnore, result));
    await guardTarget(passes.context, target);
    assert.deepEqual(passes.calls.slice(2), [
      ['check-ignore', '--no-index', '-q', '--', CONFIG],
      ['check-ignore', '--no-index', '-q', '--', '.effective-flow/record.json'],
    ]);
    const refuses = recordingContext(unignored, answering(isCombinedIgnore, result));
    await assert.rejects(
      guardTarget(refuses.context, join(unignored, '.effective-flow', 'record.json')),
      refusal('RUNTIME_STATE_UNSAFE', '.effective-flow/record.json is not ignored'),
    );
    assert.equal(fired, 2);
  }

  // Git quotes this name, so its line equals no probe.
  const quoted = recordingContext(root);
  const written = join(root, '.effective-flow', 'ä "x".json');
  await guard.atomicWrite(quoted.context, written, 'x');
  assert.equal(readFileSync(written, 'utf8'), 'x');
  assert.equal(quoted.calls.length, 5);

  for (const stdout of ['', `${root}\n`, `${root}\nx\ny\nz\n`]) {
    fired = 0;
    const result = { status: 0, stdout, stderr: '' };
    const passes = recordingContext(null, answering(isCombinedRoot, result));
    assert.equal((await resolveRuntimeRoot(passes.context, root)).common, join(root, '.git'));
    assert.equal(fired, 1);
    assert.equal(passes.calls.length, 4);
  }
});

// Invariant: a root whose path contains a line break is judged by the separate calls.
test('resolveRuntimeRoot accepts a root path with a line break', async (t) => {
  const parent = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-runtime-line-')));
  t.after(() => rmSync(parent, { recursive: true, force: true }));
  const root = join(parent, 'a\nb');
  mkdirSync(root);
  assert.equal(spawnSync('git', ['-C', root, 'init', '-q'], { env: GIT_ENV }).status, 0);
  const { context, calls } = recordingContext(null);
  assert.deepEqual(await resolveRuntimeRoot(context, root), {
    cwd: root,
    common: join(root, '.git'),
  });
  assert.equal(calls.length, 4);
});

// Invariant: no verdict is reused: each mutation asks Git again, so ignore rules removed after the
// first write refuse the second one on the same context.
test('changed ignore rules refuse the next mutation', async (t) => {
  const root = stateRepository(t);
  const { context } = recordingContext(null);
  await resolveRuntimeRoot(context, root);
  const target = join(root, '.effective-flow', 'record.json');
  await guard.atomicWrite(context, target, 'one\n');
  writeFileSync(join(root, '.gitignore'), '');
  await assert.rejects(
    guard.atomicWrite(context, target, 'two\n'),
    refusal('RUNTIME_STATE_UNSAFE', `${CONFIG} is not ignored`),
  );
  await assert.rejects(guard.guardedUnlink(context, target), { code: 'RUNTIME_STATE_UNSAFE' });
  assert.equal(readFileSync(target, 'utf8'), 'one\n');
  assert.deepEqual(readdirSync(join(root, '.effective-flow')), ['record.json']);
});
