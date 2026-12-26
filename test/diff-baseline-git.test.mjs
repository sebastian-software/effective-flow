import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  createProcessRunner,
  executeOperation,
  MAX_RENDERED_TREES,
} from '../src/scripts/diff-baseline-core.mjs';

const CLI = fileURLToPath(new URL('../src/scripts/diff-baseline.mjs', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SESSION = '20260929-005956';

// ---------------------------------------------------------------------------------------------
// Fixtures

function gitRaw(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV });
  assert.equal(result.status, 0, result.stderr.toString());
  return result.stdout;
}

function git(root, ...args) {
  return gitRaw(root, ...args)
    .toString('utf8')
    .trim();
}

// `restore` collects mode resets a test registers through `makeUnreadable`; they run in the
// fixture's own `t.after` before the removal, because a mode-000 directory cannot be deleted.
function repository(t, { commit = true, ignore = '.effective-flow/\n*.log\n' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-')));
  const restore = [];
  t.after(() => {
    for (const reset of restore.splice(0).reverse()) reset();
    rmSync(root, { recursive: true, force: true });
  });
  git(root, 'init', '--initial-branch=main');
  writeFileSync(join(root, '.gitignore'), ignore);
  if (commit) {
    writeFileSync(join(root, 'tracked.txt'), 'tracked\n');
    git(root, 'add', '.gitignore', 'tracked.txt');
    git(root, 'commit', '-m', 'fixture');
  }
  mkdirSync(join(root, '.effective-flow'), { mode: 0o700 });
  return { root, repositoryIdentity: realpathSync(join(root, '.git')), restore };
}

// Sets a directory to mode 000 and reports whether this process is actually denied its listing;
// root, or a filesystem that ignores modes, still reads it. The fixture restores the mode before it
// removes the repository, and `readable` restores it early.
function makeUnreadable(fixture, directory) {
  const reset = () => chmodSync(directory, 0o755);
  fixture.restore.push(reset);
  chmodSync(directory, 0o000);
  try {
    readdirSync(directory);
    return false;
  } catch {
    return true;
  }
}

function commitFiles(root, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  git(root, 'add', '--', ...Object.keys(files));
  git(root, 'commit', '-m', 'more fixture');
}

function listFiles(directory) {
  if (!existsSync(directory)) return [];
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) walk(full);
      else found.push(relative(directory, full));
    }
  };
  walk(directory);
  return found.sort();
}

// Every file and directory below `directory`, directories marked with a trailing slash, so a new
// empty directory counts as a change too.
function listTree(directory) {
  const found = [];
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const full = join(current, entry.name);
      if (entry.isDirectory()) {
        found.push(`${relative(directory, full)}/`);
        walk(full);
      } else found.push(relative(directory, full));
    }
  };
  walk(directory);
  return found.sort();
}

function readIfPresent(file) {
  return existsSync(file) ? readFileSync(file).toString('hex') : null;
}

// Everything capture, render and discard must leave untouched in the real repository. The whole
// git directory is listed, which covers the object store, a split index's `sharedindex.*` file
// and every linked worktree's private `.git/worktrees/<name>/` directory. The listing compares
// names only, and two effects stay outside the snapshot isolation it proves: git may freshen (touch
// the mtime of) an object it finds in the real store through the alternate, and a
// repository-configured clean or process filter (for example Git LFS) writes to its own store.
function repositoryState(root, extraIndexes = []) {
  const head = spawnSync('git', ['-C', root, 'rev-parse', '--verify', '-q', 'HEAD'], {
    env: GIT_ENV,
  });
  return {
    status: gitRaw(
      root,
      '--no-optional-locks',
      'status',
      '--porcelain=v2',
      '-z',
      '--untracked-files=all',
    ).toString('hex'),
    index: readIfPresent(join(root, '.git/index')),
    extraIndexes: extraIndexes.map(readIfPresent),
    stash: git(root, 'stash', 'list'),
    refs: git(root, 'for-each-ref'),
    head: head.stdout.toString('utf8').trim(),
    symbolicHead: readFileSync(join(root, '.git/HEAD'), 'utf8'),
    gitDir: listTree(join(root, '.git')),
  };
}

function recordingRunner() {
  const inner = createProcessRunner();
  const calls = [];
  const runner = (call) => {
    calls.push(call);
    return inner(call);
  };
  return { runner, calls };
}

// Runs one operation and asserts that the real repository state is byte-identical afterwards
// and that every git call ran without optional locks.
async function operate(root, operation, input, { extraIndexes = [] } = {}) {
  const before = repositoryState(root, extraIndexes);
  const { runner, calls } = recordingRunner();
  const envelope = await executeOperation(operation, input, { runner, env: GIT_ENV });
  assert.deepEqual(repositoryState(root, extraIndexes), before, `${operation} changed the repo`);
  assert.ok(calls.length > 0);
  for (const call of calls) {
    assert.equal(call.executable, 'git');
    assert.equal(call.env.GIT_OPTIONAL_LOCKS, '0', call.args.join(' '));
    if (call.env.GIT_INDEX_FILE) {
      assert.match(
        call.env.GIT_OBJECT_DIRECTORY,
        /\/\.effective-flow\/runs\/[^/]+\/diff-baseline\/objects$/,
      );
      assert.ok(call.env.GIT_INDEX_FILE.startsWith(call.env.GIT_OBJECT_DIRECTORY.slice(0, -8)));
      assert.equal(
        call.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
        realpathSync(join(root, '.git/objects')),
      );
      const baselineDir = call.env.GIT_OBJECT_DIRECTORY.slice(0, -'/objects'.length);
      for (const setting of [
        'core.splitIndex=false',
        'core.safecrlf=false',
        'core.sharedRepository=0600',
        `core.hooksPath=${baselineDir}/hooks`,
      ]) {
        assert.ok(call.args.includes(setting), `${setting} missing from ${call.args.join(' ')}`);
      }
    }
  }
  return envelope;
}

async function ok(root, operation, input, options) {
  const envelope = await operate(root, operation, input, options);
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.result;
}

async function refused(root, operation, input, code) {
  const envelope = await operate(root, operation, input);
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.equal(envelope.error.code, code, envelope.error.message);
  return envelope.error;
}

function captureInput(fixture, overrides = {}) {
  return {
    cwd: fixture.root,
    executionRoot: fixture.root,
    sessionId: SESSION,
    repositoryIdentity: fixture.repositoryIdentity,
    ...overrides,
  };
}

function renderInput(fixture, baseline, overrides = {}) {
  return {
    cwd: fixture.root,
    executionRoot: fixture.root,
    dir: baseline.dir,
    baselineTree: baseline.baselineTree,
    ...overrides,
  };
}

function mode(file) {
  return statSync(file).mode & 0o777;
}

function byPath(entries) {
  return Object.fromEntries(entries.map((entry) => [entry.path, entry]));
}

// ---------------------------------------------------------------------------------------------
// Render semantics

test('render reports only what changed since capture', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, {
    'edited.txt': 'edited\n',
    'further.txt': 'line one\n',
    'moved.txt': 'moved content that stays identical\n',
    'deleted.txt': 'deleted\n',
  });
  // Pre-existing state the run did not produce.
  writeFileSync(join(root, 'edited.txt'), 'edited before capture\n');
  writeFileSync(join(root, 'further.txt'), 'line one\npre-existing line\n');
  writeFileSync(join(root, 'untracked-before.txt'), 'untracked before capture\n');

  const baseline = await ok(root, 'capture', captureInput(fixture));
  assert.equal(baseline.runId, SESSION);
  assert.equal(baseline.dir, join(root, '.effective-flow/runs', SESSION, 'diff-baseline'));
  assert.equal(baseline.baselineHead, git(root, 'rev-parse', 'HEAD'));
  assert.match(baseline.baselineTree, /^[0-9a-f]{40}$/);

  // The untracked file's blob lives only in the private object store.
  const untrackedBlob = git(root, 'hash-object', 'untracked-before.txt');
  const probe = spawnSync('git', ['-C', root, 'cat-file', '-e', untrackedBlob], { env: GIT_ENV });
  assert.notEqual(probe.status, 0, 'snapshot blob leaked into the real object store');
  assert.ok(listFiles(join(baseline.dir, 'objects')).length > 0);

  const record = JSON.parse(readFileSync(join(baseline.dir, 'baseline.json'), 'utf8'));
  assert.deepEqual(record, {
    version: 1,
    runId: SESSION,
    baselineHead: baseline.baselineHead,
    baselineTree: baseline.baselineTree,
    executionRoot: root,
  });

  // The run's own changes.
  writeFileSync(join(root, 'further.txt'), 'line one\npre-existing line\nrun line\n');
  writeFileSync(join(root, 'created.txt'), 'created by the run\n');
  writeFileSync(join(root, 'ignored.log'), 'ignored\n');
  writeFileSync(join(root, '.effective-flow/scratch.txt'), 'runtime state\n');
  renameSync(join(root, 'moved.txt'), join(root, 'renamed.txt'));
  unlinkSync(join(root, 'deleted.txt'));
  writeFileSync(join(root, 'image.bin'), Buffer.from([0, 1, 2, 0, 255, 254, 0, 3]));

  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(Object.keys(rendered), ['diffPath', 'pathsPath', 'currentTree', 'entries']);
  assert.equal(rendered.diffPath, join(baseline.dir, 'diff.patch'));
  assert.equal(rendered.pathsPath, join(baseline.dir, 'paths.json'));
  assert.deepEqual(byPath(rendered.entries), {
    'created.txt': { status: 'A', path: 'created.txt' },
    'deleted.txt': { status: 'D', path: 'deleted.txt' },
    'further.txt': { status: 'M', path: 'further.txt' },
    'image.bin': { status: 'A', path: 'image.bin' },
    'renamed.txt': { status: 'R', path: 'renamed.txt', oldPath: 'moved.txt' },
  });

  const patch = readFileSync(rendered.diffPath, 'utf8');
  assert.match(patch, /^\+run line$/m);
  assert.doesNotMatch(patch, /^\+pre-existing line$/m, 'pre-existing edit leaked into the delta');
  assert.match(patch, /^rename from moved\.txt$/m);
  assert.match(patch, /^rename to renamed\.txt$/m);
  assert.match(patch, /^Binary files \/dev\/null and b\/image\.bin differ$/m);
  for (const absent of ['edited.txt', 'untracked-before.txt', 'ignored.log', '.effective-flow']) {
    assert.ok(!patch.includes(absent), `${absent} must not appear in the delta`);
  }

  const paths = JSON.parse(readFileSync(rendered.pathsPath, 'utf8'));
  assert.deepEqual(paths, {
    version: 1,
    baselineTree: baseline.baselineTree,
    currentTree: rendered.currentTree,
    scope: null,
    entries: rendered.entries,
  });

  for (const directory of [
    join(root, '.effective-flow/runs'),
    join(root, '.effective-flow/runs', SESSION),
    baseline.dir,
    join(baseline.dir, 'objects'),
    join(baseline.dir, 'hooks'),
  ]) {
    assert.equal(mode(directory), 0o700, directory);
  }
  for (const file of ['baseline.json', 'diff.patch', 'paths.json', 'rendered-trees.json']) {
    assert.equal(mode(join(baseline.dir, file)), 0o600, file);
  }
  // No temporary index or write temp file survives; the render's recorded tree is the only
  // addition to the cumulative files.
  assert.deepEqual(readdirSync(baseline.dir).sort(), [
    'baseline.json',
    'diff.patch',
    'hooks',
    'objects',
    'paths.json',
    'rendered-trees.json',
  ]);
  assert.deepEqual(readdirSync(join(baseline.dir, 'hooks')), []);

  // A second render replaces both files atomically with the new delta.
  writeFileSync(join(root, 'created.txt'), 'created by the run, then edited\n');
  unlinkSync(join(root, 'image.bin'));
  const second = await ok(root, 'render', renderInput(fixture, baseline));
  assert.equal(byPath(second.entries)['image.bin'], undefined);
  assert.match(readFileSync(second.diffPath, 'utf8'), /^\+created by the run, then edited$/m);

  const discarded = await ok(root, 'discard', { cwd: root, dir: baseline.dir });
  assert.deepEqual(discarded, { removed: true, parentRemoved: true });
  assert.ok(!existsSync(join(root, '.effective-flow/runs', SESSION)));
  assert.ok(existsSync(join(root, '.effective-flow/runs')));
});

test('a pre-existing untracked file changed by the run shows only its delta', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'notes.txt'), 'untracked before capture\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'notes.txt'), 'untracked before capture\nadded by the run\n');
  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  // Modified against the snapshot, never "added": the file existed when the baseline was taken.
  assert.deepEqual(rendered.entries, [{ status: 'M', path: 'notes.txt' }]);
  const patch = readFileSync(rendered.diffPath, 'utf8');
  assert.match(patch, /^\+added by the run$/m);
  assert.doesNotMatch(patch, /^\+untracked before capture$/m);
});

test('a submodule change appears as a gitlink change only', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = join(root, 'vendor/inner');
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '--initial-branch=main');
  writeFileSync(join(inner, 'inside.txt'), 'inside\n');
  git(inner, 'add', 'inside.txt');
  git(inner, 'commit', '-m', 'inner');
  git(root, 'add', 'vendor/inner');
  git(root, 'commit', '-m', 'gitlink');

  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(inner, 'inside.txt'), 'inside, changed and committed\n');
  writeFileSync(join(inner, 'secret.txt'), 'never diffed\n');
  git(inner, 'add', 'inside.txt', 'secret.txt');
  git(inner, 'commit', '-m', 'inner moves');

  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(rendered.entries, [{ status: 'M', path: 'vendor/inner' }]);
  const patch = readFileSync(rendered.diffPath, 'utf8');
  assert.match(patch, /^\+Subproject commit [0-9a-f]{40}$/m);
  for (const absent of ['inside.txt', 'secret.txt', 'never diffed']) {
    assert.ok(!patch.includes(absent), `submodule content ${absent} must not be diffed`);
  }
});

test('an unchanged tree renders an empty patch and no entries', async (t) => {
  const fixture = repository(t);
  writeFileSync(join(fixture.root, 'dirty.txt'), 'untracked\n');
  const baseline = await ok(fixture.root, 'capture', captureInput(fixture));
  const rendered = await ok(fixture.root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(rendered.entries, []);
  assert.equal(rendered.currentTree, baseline.baselineTree);
  assert.equal(readFileSync(rendered.diffPath).length, 0);
});

test('an unborn HEAD captures a null baselineHead', async (t) => {
  const fixture = repository(t, { commit: false });
  const { root } = fixture;
  writeFileSync(join(root, 'before.txt'), 'before\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  assert.equal(baseline.baselineHead, null);
  writeFileSync(join(root, 'after.txt'), 'after\n');
  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(rendered.entries, [{ status: 'A', path: 'after.txt' }]);
});

test('special-character paths survive byte-exactly', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const names = ['with space.txt', 'quote"d.txt', 'new\nline.txt', 'tab\there.txt', 'ümlaut.txt'];
  for (const name of names) writeFileSync(join(root, name), `${name}\n`);
  const invalid = Buffer.from([0x62, 0x61, 0x64, 0xff, 0x2e, 0x74, 0x78, 0x74]);
  let invalidWritten = true;
  try {
    writeFileSync(Buffer.concat([Buffer.from(`${root}/`), invalid]), 'bytes\n');
  } catch (error) {
    invalidWritten = false;
    t.diagnostic(`filesystem rejects non-UTF-8 names (${error.code}); that case is skipped`);
  }
  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  const paths = rendered.entries.map((entry) => entry.path);
  for (const name of names) assert.ok(paths.includes(name), `missing ${JSON.stringify(name)}`);
  if (invalidWritten) {
    const entry = rendered.entries.find((candidate) => candidate.pathBase64);
    assert.ok(entry, 'non-UTF-8 path must carry pathBase64');
    assert.equal(Buffer.from(entry.pathBase64, 'base64').compare(invalid), 0);
    assert.equal(rendered.entries.length, names.length + 1);
  } else {
    assert.equal(rendered.entries.length, names.length);
  }
});

test('scope restricts the delta to literal repository paths', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, { 'src/a.txt': 'a\n', 'docs/b.txt': 'b\n', 'g1.txt': '1\n' });
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'src/a.txt'), 'a changed\n');
  writeFileSync(join(root, 'src/new.txt'), 'new\n');
  writeFileSync(join(root, 'docs/b.txt'), 'b changed\n');
  writeFileSync(join(root, 'g1.txt'), '1 changed\n');

  const scoped = await ok(root, 'render', renderInput(fixture, baseline, { scope: ['src/'] }));
  assert.deepEqual(scoped.entries, [
    { status: 'M', path: 'src/a.txt' },
    { status: 'A', path: 'src/new.txt' },
  ]);
  assert.ok(!readFileSync(scoped.diffPath, 'utf8').includes('docs/b.txt'));
  assert.deepEqual(JSON.parse(readFileSync(scoped.pathsPath, 'utf8')).scope, ['src']);

  const literal = await ok(root, 'render', renderInput(fixture, baseline, { scope: ['g*.txt'] }));
  assert.deepEqual(literal.entries, [], 'a scope entry is a literal path, never a glob');

  const exact = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { scope: ['docs/b.txt', 'g1.txt'] }),
  );
  assert.deepEqual(
    exact.entries.map((entry) => entry.path),
    ['docs/b.txt', 'g1.txt'],
  );
});

test('an explicitly empty scope renders no change instead of the whole tree', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, { 'src/a.txt': 'a\n' });
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'src/a.txt'), 'a changed\n');
  writeFileSync(join(root, 'sibling.txt'), 'sibling\n');

  const empty = await ok(root, 'render', renderInput(fixture, baseline, { scope: [] }));
  assert.deepEqual(empty.entries, [], 'an empty scope never attributes sibling edits');
  assert.equal(readFileSync(empty.diffPath, 'utf8'), '');
  const paths = JSON.parse(readFileSync(empty.pathsPath, 'utf8'));
  assert.deepEqual(paths.scope, []);
  assert.deepEqual(paths.entries, []);
  assert.equal(paths.currentTree, empty.currentTree);

  const whole = await ok(root, 'render', renderInput(fixture, baseline));
  assert.equal(whole.currentTree, empty.currentTree);
  assert.deepEqual(whole.entries, [
    { status: 'A', path: 'sibling.txt' },
    { status: 'M', path: 'src/a.txt' },
  ]);
  assert.ok(readFileSync(whole.diffPath, 'utf8').includes('sibling.txt'));
});

test('a linked worktree is snapshotted against the main checkout runtime root', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const worktree = join(root, '.effective-flow/.worktrees/run');
  git(root, 'worktree', 'add', '--detach', worktree);
  writeFileSync(join(worktree, 'pre.txt'), 'pre-existing\n');
  const worktreeIndex = join(root, '.git/worktrees/run/index');
  const options = { extraIndexes: [worktreeIndex] };

  const baseline = await ok(
    root,
    'capture',
    captureInput(fixture, { executionRoot: worktree }),
    options,
  );
  assert.equal(baseline.baselineHead, git(worktree, 'rev-parse', 'HEAD'));
  writeFileSync(join(worktree, 'tracked.txt'), 'changed in the worktree\n');
  writeFileSync(join(root, 'main-only.txt'), 'main checkout edit\n');
  const rendered = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { executionRoot: worktree }),
    options,
  );
  assert.deepEqual(rendered.entries, [{ status: 'M', path: 'tracked.txt' }]);

  await refused(root, 'capture', captureInput(fixture, { cwd: worktree }), 'UNSAFE_TARGET');
});

// ---------------------------------------------------------------------------------------------
// Run directory allocation and refusals

test('run ids are allocated exclusively with a -N suffix', async (t) => {
  const fixture = repository(t);
  const first = await ok(fixture.root, 'capture', captureInput(fixture));
  const second = await ok(fixture.root, 'capture', captureInput(fixture));
  mkdirSync(join(fixture.root, '.effective-flow/runs', `${SESSION}-3`));
  const fourth = await ok(fixture.root, 'capture', captureInput(fixture));
  assert.equal(first.runId, SESSION);
  assert.equal(second.runId, `${SESSION}-2`);
  assert.equal(fourth.runId, `${SESSION}-4`);
  assert.equal(
    second.dir,
    join(fixture.root, '.effective-flow/runs', `${SESSION}-2/diff-baseline`),
  );
});

test('capture refuses a symlinked .effective-flow before writing', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const elsewhere = mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-target-'));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  rmSync(join(root, '.effective-flow'), { recursive: true });
  symlinkSync(elsewhere, join(root, '.effective-flow'));
  await refused(root, 'capture', captureInput(fixture), 'UNSAFE_TARGET');
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('capture refuses a symlinked runs directory before writing', async (t) => {
  const fixture = repository(t);
  const elsewhere = mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-target-'));
  t.after(() => rmSync(elsewhere, { recursive: true, force: true }));
  symlinkSync(elsewhere, join(fixture.root, '.effective-flow/runs'));
  await refused(fixture.root, 'capture', captureInput(fixture), 'UNSAFE_TARGET');
  assert.deepEqual(readdirSync(elsewhere), []);
});

test('capture refuses a .effective-flow that is not ignored', async (t) => {
  const fixture = repository(t, { ignore: '*.log\n' });
  await refused(fixture.root, 'capture', captureInput(fixture), 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(readdirSync(join(fixture.root, '.effective-flow')), []);
});

test('capture refuses a .effective-flow with tracked content', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, '.effective-flow/tracked.json'), '{}\n');
  git(root, 'add', '-f', '.effective-flow/tracked.json');
  git(root, 'commit', '-m', 'track runtime state');
  await refused(root, 'capture', captureInput(fixture), 'RUNTIME_STATE_UNSAFE');
  assert.deepEqual(readdirSync(join(root, '.effective-flow')), ['tracked.json']);
});

test('capture refuses a missing .effective-flow and a foreign repository identity', async (t) => {
  const fixture = repository(t);
  const other = repository(t);
  await refused(
    fixture.root,
    'capture',
    captureInput(fixture, { repositoryIdentity: other.repositoryIdentity }),
    'UNSAFE_TARGET',
  );
  await refused(
    fixture.root,
    'capture',
    captureInput(fixture, { executionRoot: other.root }),
    'UNSAFE_TARGET',
  );
  mkdirSync(join(fixture.root, 'sub'));
  await refused(
    fixture.root,
    'capture',
    captureInput(fixture, { executionRoot: join(fixture.root, 'sub') }),
    'UNSAFE_TARGET',
  );
  rmSync(join(fixture.root, '.effective-flow'), { recursive: true });
  await refused(fixture.root, 'capture', captureInput(fixture), 'RUNTIME_STATE_UNSAFE');
  assert.ok(!existsSync(join(fixture.root, '.effective-flow')));
});

test('render and discard refuse handles outside the run layout or through symlinks', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const wrongLayout = join(root, '.effective-flow/other', SESSION, 'diff-baseline');
  await refused(
    root,
    'render',
    renderInput(fixture, baseline, { dir: wrongLayout }),
    'UNSAFE_TARGET',
  );
  await refused(root, 'discard', { cwd: root, dir: wrongLayout }, 'UNSAFE_TARGET');
  const foreign = repository(t);
  await refused(
    root,
    'discard',
    { cwd: root, dir: join(foreign.root, '.effective-flow/runs', SESSION, 'diff-baseline') },
    'UNSAFE_TARGET',
  );

  const aliasRun = join(root, '.effective-flow/runs/alias');
  symlinkSync(join(root, '.effective-flow/runs', SESSION), aliasRun);
  const aliased = join(aliasRun, 'diff-baseline');
  await refused(root, 'render', renderInput(fixture, baseline, { dir: aliased }), 'UNSAFE_TARGET');
  await refused(root, 'discard', { cwd: root, dir: aliased }, 'UNSAFE_TARGET');
  assert.ok(existsSync(join(baseline.dir, 'baseline.json')));
  assert.ok(!existsSync(join(baseline.dir, 'diff.patch')));
});

// ---------------------------------------------------------------------------------------------
// Lifecycle and fail-closed render

test('discard keeps a non-empty run parent and treats an absent handle as done', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const sibling = join(root, '.effective-flow/runs', SESSION, 'results.json');
  writeFileSync(sibling, '{}\n', { mode: 0o600 });
  assert.deepEqual(await ok(root, 'discard', { cwd: root, dir: baseline.dir }), {
    removed: true,
    parentRemoved: false,
  });
  assert.ok(!existsSync(baseline.dir));
  assert.ok(existsSync(sibling));
  assert.deepEqual(await ok(root, 'discard', { cwd: root, dir: baseline.dir }), {
    removed: false,
    parentRemoved: false,
  });
});

test('render fails closed on a missing baseline object and never re-captures', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'private.txt'), 'only in the snapshot store\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));

  rmSync(join(baseline.dir, 'objects'), { recursive: true });
  mkdirSync(join(baseline.dir, 'objects'), { mode: 0o700 });
  const emptied = await refused(root, 'render', renderInput(fixture, baseline), 'MISSING_OBJECT');
  assert.ok(emptied.message.includes(baseline.baselineTree));
  assert.ok(!existsSync(join(baseline.dir, 'diff.patch')));
  assert.ok(!existsSync(join(baseline.dir, 'paths.json')));

  rmSync(join(root, '.effective-flow/runs', SESSION), { recursive: true });
  const removed = await refused(root, 'render', renderInput(fixture, baseline), 'MISSING_OBJECT');
  assert.ok(removed.message.includes(baseline.baselineTree));
  assert.ok(!existsSync(join(root, '.effective-flow/runs', SESSION)), 'render must not re-capture');
});

test('render refuses a handle whose record names another tree or execution root', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const worktree = join(root, '.effective-flow/.worktrees/run');
  git(root, 'worktree', 'add', '--detach', worktree);
  const baseline = await ok(root, 'capture', captureInput(fixture, { executionRoot: worktree }));
  writeFileSync(join(worktree, 'other.txt'), 'makes a second, different tree\n');
  const other = await ok(root, 'capture', captureInput(fixture, { executionRoot: worktree }));
  assert.notEqual(other.baselineTree, baseline.baselineTree);

  const scoped = { executionRoot: worktree };
  const foreignTree = await refused(
    root,
    'render',
    renderInput(fixture, baseline, { ...scoped, baselineTree: other.baselineTree }),
    'INVALID_INPUT',
  );
  assert.ok(foreignTree.message.includes(baseline.baselineTree), foreignTree.message);
  await refused(
    root,
    'render',
    renderInput(fixture, baseline, { ...scoped, baselineTree: 'b'.repeat(40) }),
    'INVALID_INPUT',
  );
  const foreignRoot = await refused(
    root,
    'render',
    renderInput(fixture, baseline),
    'UNSAFE_TARGET',
  );
  assert.match(foreignRoot.message, /executionRoot/);

  const record = join(baseline.dir, 'baseline.json');
  const saved = readFileSync(record);
  writeFileSync(record, '{ not json');
  await refused(root, 'render', renderInput(fixture, baseline, scoped), 'INVALID_INPUT');
  const decoy = join(root, '.effective-flow/decoy.json');
  writeFileSync(decoy, saved);
  rmSync(record);
  symlinkSync(decoy, record);
  await refused(root, 'render', renderInput(fixture, baseline, scoped), 'UNSAFE_TARGET');
  rmSync(record);
  await refused(root, 'render', renderInput(fixture, baseline, scoped), 'MISSING_OBJECT');
  assert.ok(!existsSync(join(baseline.dir, 'diff.patch')));
  assert.ok(!existsSync(join(baseline.dir, 'paths.json')));

  writeFileSync(record, saved, { mode: 0o600 });
  await ok(root, 'render', renderInput(fixture, baseline, scoped));
});

test(
  'render refuses a FIFO in place of baseline.json instead of blocking',
  { timeout: 10_000 },
  async (t) => {
    if (process.platform === 'win32') return t.skip('no mkfifo on Windows');
    const fixture = repository(t);
    const { root } = fixture;
    const baseline = await ok(root, 'capture', captureInput(fixture));
    const record = join(baseline.dir, 'baseline.json');
    rmSync(record);
    try {
      execFileSync('mkfifo', [record], { stdio: 'ignore' });
    } catch {
      return t.skip('mkfifo unavailable');
    }
    const error = await refused(root, 'render', renderInput(fixture, baseline), 'UNSAFE_TARGET');
    assert.match(error.message, /not a regular file/);
    assert.ok(!existsSync(join(baseline.dir, 'diff.patch')));
    await ok(root, 'discard', { cwd: root, dir: baseline.dir });
  },
);

// ---------------------------------------------------------------------------------------------
// Repository configurations that must neither leak into .git nor break a snapshot

test('a split index and an installed hook leave .git untouched and the hook never runs', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-hook-')));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  const marker = join(outside, 'hook-ran');
  mkdirSync(join(root, '.git/hooks'), { recursive: true });
  const hook = join(root, '.git/hooks/post-index-change');
  writeFileSync(hook, `#!/bin/sh\necho ran >> '${marker}'\n`, { mode: 0o755 });
  git(root, 'config', 'core.splitIndex', 'true');
  // Splitting the real index is an ordinary index write, which proves the hook is live.
  git(root, 'update-index', '--split-index');
  assert.ok(existsSync(marker), 'the fixture hook must run for a real index write');
  rmSync(marker);

  writeFileSync(join(root, 'untracked.txt'), 'untracked\n');
  // `operate` compares the full .git listing, so a sharedindex.* file written there fails here.
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'tracked.txt'), 'changed\n');
  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(rendered.entries, [{ status: 'M', path: 'tracked.txt' }]);
  assert.ok(!existsSync(marker), 'a repository hook ran during a snapshot');
  assert.deepEqual(readdirSync(join(baseline.dir, 'hooks')), []);
});

test('core.autocrlf with core.safecrlf=true does not abort a snapshot', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  git(root, 'config', 'core.autocrlf', 'true');
  git(root, 'config', 'core.safecrlf', 'true');
  // The LF working-tree file would not survive a CRLF round trip, which safecrlf=true makes fatal.
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'created.txt'), 'created\n');
  const rendered = await ok(root, 'render', renderInput(fixture, baseline));
  assert.deepEqual(rendered.entries, [{ status: 'A', path: 'created.txt' }]);
});

test('an unreadable untracked file fails capture closed with an actionable message', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const secret = join(root, 'secret.txt');
  writeFileSync(secret, 'secret\n');
  // Removing the fixture needs only the parent directory to be writable, so no mode is restored.
  chmodSync(secret, 0o000);
  let readable = true;
  try {
    readFileSync(secret);
  } catch {
    readable = false;
  }
  if (readable) {
    t.skip('this process can read a mode-000 file (for example as root)');
    return;
  }
  const error = await refused(root, 'capture', captureInput(fixture), 'GIT_FAILED');
  assert.match(error.message, /secret\.txt/);
  assert.match(error.message, /ignore the file/);
  assert.match(error.message, /fix its permissions/);
  assert.ok(!existsSync(join(root, '.effective-flow/runs', SESSION)), 'no half-built baseline');

  // Ignoring the file is the documented way out; the snapshot never skips it on its own.
  writeFileSync(join(root, '.git/info/exclude'), 'secret.txt\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  assert.equal(baseline.runId, SESSION);
});

test('an unreadable untracked directory fails capture and render closed', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const locked = join(root, 'locked');
  mkdirSync(locked);
  writeFileSync(join(locked, 'inside.txt'), 'inside\n');
  if (!makeUnreadable(fixture, locked)) {
    t.skip('this process can list a mode-000 directory (for example as root)');
    return;
  }
  const error = await refused(root, 'capture', captureInput(fixture), 'GIT_FAILED');
  assert.match(error.message, /could not read locked\/ \(Permission denied\)/);
  assert.match(error.message, /never skips a path/);
  assert.match(error.message, /ignore the path/);
  assert.match(error.message, /fix its permissions/);
  assert.ok(!existsSync(join(root, '.effective-flow/runs', SESSION)), 'no half-built baseline');

  chmodSync(locked, 0o755);
  const baseline = await ok(root, 'capture', captureInput(fixture));
  chmodSync(locked, 0o000);
  const rendered = await refused(root, 'render', renderInput(fixture, baseline), 'GIT_FAILED');
  assert.match(rendered.message, /could not read locked\//);
  assert.ok(!existsSync(join(baseline.dir, 'diff.patch')), 'no patch');
  assert.ok(!existsSync(join(baseline.dir, 'paths.json')), 'no paths');
});

test('a modified tracked file inside an unreadable directory fails closed', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, { 'guarded/tracked.txt': 'committed\n' });
  const guarded = join(root, 'guarded');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(guarded, 'tracked.txt'), 'changed by the run\n');
  if (!makeUnreadable(fixture, guarded)) {
    t.skip('this process can list a mode-000 directory (for example as root)');
    return;
  }
  // Without the guard, git add exits 0 here and render reports no entries at all.
  const rendered = await refused(root, 'render', renderInput(fixture, baseline), 'GIT_FAILED');
  assert.match(rendered.message, /could not read guarded\/(?:tracked\.txt)? \(Permission denied\)/);
  assert.match(rendered.message, /ignore the path/);
  assert.ok(!existsSync(join(baseline.dir, 'diff.patch')), 'no patch');
  assert.ok(!existsSync(join(baseline.dir, 'paths.json')), 'no paths');

  const error = await refused(
    root,
    'capture',
    captureInput(fixture, { sessionId: `${SESSION}-other` }),
    'GIT_FAILED',
  );
  assert.match(error.message, /guarded\//);
  assert.ok(!existsSync(join(root, '.effective-flow/runs', `${SESSION}-other`)));
});

test('a benign git add warning such as an embedded repository does not fail a snapshot', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const embedded = join(root, 'embedded');
  mkdirSync(embedded);
  git(embedded, 'init', '--initial-branch=main');
  git(embedded, 'commit', '--allow-empty', '-m', 'embedded');

  const inner = createProcessRunner();
  const addStderr = [];
  const runner = async (call) => {
    const result = await inner(call);
    if (call.args.includes('add') && call.env.GIT_INDEX_FILE) addStderr.push(result.stderr);
    return result;
  };
  const envelope = await executeOperation('render', renderInput(fixture, baseline), {
    runner,
    env: GIT_ENV,
  });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  assert.match(
    Buffer.concat(addStderr).toString('utf8'),
    /^warning: adding embedded git repository: embedded$/m,
  );
  assert.deepEqual(envelope.result.entries, [{ status: 'A', path: 'embedded' }]);
});

test('snapshot ignores the identified host diagnostics but still fails a real skipped path', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = createProcessRunner();
  const hostDiagnostics =
    "git: warning: confstr() failed with code 5: couldn't get path of DARWIN_USER_TEMP_DIR; using /tmp instead\n" +
    "git: error: couldn't create cache file '/tmp/xcrun_db-0HSPI2SX' (errno=Operation not permitted)\n";
  const runner = async (call) => {
    const result = await inner(call);
    if (call.args.includes('add') && call.env.GIT_INDEX_FILE) {
      return {
        ...result,
        stderr: Buffer.concat([result.stderr, Buffer.from(hostDiagnostics)]),
      };
    }
    return result;
  };
  const baseline = await executeOperation('capture', captureInput(fixture), {
    runner,
    env: GIT_ENV,
  });
  assert.equal(baseline.ok, true, JSON.stringify(baseline));
  writeFileSync(join(root, 'host-diagnostic.txt'), 'changed\n');
  const rendered = await executeOperation('render', renderInput(fixture, baseline.result), {
    runner,
    env: GIT_ENV,
  });
  assert.equal(rendered.ok, true, JSON.stringify(rendered));
  assert.deepEqual(rendered.result.entries, [{ status: 'A', path: 'host-diagnostic.txt' }]);

  const skippedRunner = async (call) => {
    const result = await inner(call);
    if (call.args.includes('add') && call.env.GIT_INDEX_FILE) {
      return {
        ...result,
        stderr: Buffer.from(`${hostDiagnostics}locked/: Permission denied\n`),
      };
    }
    return result;
  };
  const skipped = await executeOperation(
    'capture',
    captureInput(fixture, { sessionId: `${SESSION}-skipped` }),
    { runner: skippedRunner, env: GIT_ENV },
  );
  assert.equal(skipped.ok, false, JSON.stringify(skipped));
  assert.equal(skipped.error.code, 'GIT_FAILED');
  assert.match(skipped.error.message, /could not read locked\//);
  assert.doesNotMatch(skipped.error.message, /DARWIN_USER_TEMP_DIR|xcrun_db/);

  const failedRunner = async (call) => {
    if (call.args.includes('add') && call.env.GIT_INDEX_FILE) {
      return { status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from(hostDiagnostics) };
    }
    return inner(call);
  };
  const failed = await executeOperation(
    'capture',
    captureInput(fixture, { sessionId: `${SESSION}-failed` }),
    { runner: failedRunner, env: GIT_ENV },
  );
  assert.equal(failed.ok, false, JSON.stringify(failed));
  assert.equal(failed.error.code, 'GIT_FAILED');
});

test('a failing snapshot cleanup never replaces the snapshot error', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = createProcessRunner();
  let addFailed = false;
  // `add` fails after `read-tree` has created the private index; from then on every runtime-state
  // guard fails too, so removing that index fails while the add error is still in flight.
  const runner = (call) => {
    if (call.args.includes('add') && call.env.GIT_INDEX_FILE) {
      addFailed = true;
      return { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal: injected add\n') };
    }
    if (addFailed && call.args.includes('ls-files')) {
      return {
        status: 128,
        stdout: Buffer.alloc(0),
        stderr: Buffer.from('fatal: injected guard\n'),
      };
    }
    return inner(call);
  };
  const envelope = await executeOperation('capture', captureInput(fixture), {
    runner,
    env: GIT_ENV,
  });
  assert.ok(addFailed);
  assert.equal(envelope.ok, false);
  assert.deepEqual(envelope.error, {
    code: 'GIT_FAILED',
    message: 'git add failed: fatal: injected add',
  });
});

test('snapshot objects and directories are private to the owner', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  // A permissive umask would otherwise leave git's loose objects group- and world-readable.
  const previous = process.umask(0o022);
  t.after(() => process.umask(previous));
  writeFileSync(join(root, 'secret.txt'), 'working-tree secret\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'secret.txt'), 'working-tree secret, changed\n');
  await ok(root, 'render', renderInput(fixture, baseline));
  const objects = join(baseline.dir, 'objects');
  const entries = listTree(objects);
  assert.ok(
    entries.some((entry) => !entry.endsWith('/')),
    'the snapshot wrote loose objects',
  );
  for (const entry of ['', ...entries]) {
    const full = join(objects, entry);
    assert.equal(mode(full) & 0o077, 0, `${entry || 'objects/'} is ${mode(full).toString(8)}`);
  }
});

test('discard removes a symlink inside the baseline without touching its target', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-link-')));
  t.after(() => rmSync(outside, { recursive: true, force: true }));
  mkdirSync(join(outside, 'nested'));
  writeFileSync(join(outside, 'nested/kept.txt'), 'kept\n');
  writeFileSync(join(outside, 'file.txt'), 'kept too\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const directoryLink = join(baseline.dir, 'objects/escape');
  const fileLink = join(baseline.dir, 'objects/escape-file');
  symlinkSync(outside, directoryLink);
  symlinkSync(join(outside, 'file.txt'), fileLink);
  assert.ok(lstatSync(directoryLink).isSymbolicLink());

  assert.deepEqual(await ok(root, 'discard', { cwd: root, dir: baseline.dir }), {
    removed: true,
    parentRemoved: true,
  });
  assert.ok(!existsSync(baseline.dir));
  assert.deepEqual(listTree(outside), ['file.txt', 'nested/', 'nested/kept.txt']);
  assert.equal(readFileSync(join(outside, 'nested/kept.txt'), 'utf8'), 'kept\n');
  assert.equal(readFileSync(join(outside, 'file.txt'), 'utf8'), 'kept too\n');
});

// ---------------------------------------------------------------------------------------------
// CLI end to end

function runCli(operation, input) {
  return spawnSync(process.execPath, [CLI, operation], {
    encoding: 'utf8',
    env: GIT_ENV,
    input: JSON.stringify(input),
  });
}

function cliEnvelope(result) {
  const lines = result.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 1, result.stdout);
  return JSON.parse(lines[0]);
}

test('CLI: capture, render and discard each print one envelope line', (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const before = repositoryState(root);
  const captured = runCli('capture', captureInput(fixture));
  assert.equal(captured.status, 0, captured.stderr);
  const capture = cliEnvelope(captured);
  assert.equal(capture.ok, true);
  assert.equal(capture.operation, 'capture');
  assert.deepEqual(Object.keys(capture.result), ['runId', 'dir', 'baselineHead', 'baselineTree']);
  assert.deepEqual(repositoryState(root), before);

  writeFileSync(join(root, 'cli.txt'), 'cli\n');
  const afterEdit = repositoryState(root);
  const rendered = runCli('render', renderInput(fixture, capture.result));
  assert.equal(rendered.status, 0, rendered.stderr);
  assert.deepEqual(cliEnvelope(rendered).result.entries, [{ status: 'A', path: 'cli.txt' }]);
  assert.deepEqual(repositoryState(root), afterEdit);

  const discarded = runCli('discard', { cwd: root, dir: capture.result.dir });
  assert.equal(discarded.status, 0, discarded.stderr);
  assert.deepEqual(cliEnvelope(discarded).result, { removed: true, parentRemoved: true });
  assert.deepEqual(repositoryState(root), afterEdit);
});

test('CLI: a refused capture exits 3 with CODE: message on stderr', (t) => {
  const fixture = repository(t, { ignore: '' });
  const result = runCli('capture', captureInput(fixture));
  assert.equal(result.status, 3);
  assert.equal(cliEnvelope(result).error.code, 'RUNTIME_STATE_UNSAFE');
  assert.match(result.stderr, /^RUNTIME_STATE_UNSAFE: /);
});

// ---------------------------------------------------------------------------------------------
// Delta render (`sinceTree`)

// A repository with a captured baseline, one edit rendered cumulatively (the "review input"),
// and a second edit made afterwards, so the delta since that render differs from the cumulative one.
async function deltaFixture(t) {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, { 'src/a.txt': 'a\n', 'docs/b.txt': 'b\n' });
  const baseline = await ok(root, 'capture', captureInput(fixture));
  writeFileSync(join(root, 'src/a.txt'), 'a, reviewed edit\n');
  writeFileSync(join(root, 'early.txt'), 'created before the first render\n');
  const first = await ok(root, 'render', renderInput(fixture, baseline));
  return { fixture, root, baseline, first };
}

// Invariant: the delta holds exactly the change since the recorded tree, so a file changed only
// before the reviewed render never reaches the scoped re-check, and the helper returns its paths.
test('sinceTree render writes delta files with only the change since the recorded tree', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  writeFileSync(join(root, 'docs/b.txt'), 'b, corrected after review\n');
  writeFileSync(join(root, 'late.txt'), 'created after the review\n');

  const delta = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
  );
  assert.deepEqual(Object.keys(delta), [
    'deltaDiffPath',
    'deltaPathsPath',
    'currentTree',
    'deltaEntries',
  ]);
  assert.equal(delta.deltaDiffPath, join(baseline.dir, 'delta.patch'));
  assert.equal(delta.deltaPathsPath, join(baseline.dir, 'delta-paths.json'));
  assert.notEqual(delta.currentTree, first.currentTree);
  assert.deepEqual(delta.deltaEntries, [
    { status: 'M', path: 'docs/b.txt' },
    { status: 'A', path: 'late.txt' },
  ]);

  const patch = readFileSync(delta.deltaDiffPath, 'utf8');
  assert.match(patch, /^\+b, corrected after review$/m);
  assert.match(patch, /^\+created after the review$/m);
  for (const absent of ['src/a.txt', 'early.txt', 'reviewed edit', 'created before the first']) {
    assert.ok(!patch.includes(absent), `${absent} changed before the recorded tree`);
  }
  const paths = JSON.parse(readFileSync(delta.deltaPathsPath, 'utf8'));
  assert.deepEqual(paths, {
    version: 1,
    baselineTree: baseline.baselineTree,
    sinceTree: first.currentTree,
    currentTree: delta.currentTree,
    scope: null,
    entries: delta.deltaEntries,
  });
  assert.equal(mode(delta.deltaDiffPath), 0o600);
  assert.equal(mode(delta.deltaPathsPath), 0o600);
});

// Invariant: a delta render never replaces the cumulative render the reviewers were handed.
test('sinceTree render leaves diff.patch and paths.json byte-identical', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  writeFileSync(join(root, 'docs/b.txt'), 'b, corrected after review\n');
  const cumulative = await ok(root, 'render', renderInput(fixture, baseline));
  const patchBefore = readFileSync(cumulative.diffPath);
  const pathsBefore = readFileSync(cumulative.pathsPath);

  const delta = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
  );
  assert.deepEqual(delta.deltaEntries, [{ status: 'M', path: 'docs/b.txt' }]);
  assert.ok(readFileSync(cumulative.diffPath).equals(patchBefore));
  assert.ok(readFileSync(cumulative.pathsPath).equals(pathsBefore));
  assert.ok(patchBefore.includes('early.txt'), 'the cumulative patch still carries every change');
});

// Invariant: only a currentTree that an earlier render of this very handle recorded anchors a
// delta, so a foreign or other-handle tree never defines what counts as "changed since review".
test('sinceTree refuses a tree no render of this handle recorded', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);

  // The baseline tree exists in the store but no render recorded it.
  const baselineError = await refused(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: baseline.baselineTree }),
    'INVALID_INPUT',
  );
  assert.ok(baselineError.message.includes('sinceTree'), baselineError.message);
  await refused(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: 'c'.repeat(40) }),
    'INVALID_INPUT',
  );

  // A tree recorded by a second handle of the same repository is foreign to the first.
  const secondBaseline = await ok(
    root,
    'capture',
    captureInput(fixture, { sessionId: '20260929-005957' }),
  );
  writeFileSync(join(root, 'second-handle.txt'), 'only the second handle saw this\n');
  const second = await ok(root, 'render', renderInput(fixture, secondBaseline));
  assert.notEqual(second.currentTree, first.currentTree);
  await refused(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: second.currentTree }),
    'INVALID_INPUT',
  );
  // The same tree is accepted on the handle that recorded it.
  const own = await ok(
    root,
    'render',
    renderInput(fixture, secondBaseline, { sinceTree: second.currentTree }),
  );
  assert.deepEqual(own.deltaEntries, []);

  // A refusal writes no delta files.
  assert.ok(!existsSync(join(baseline.dir, 'delta.patch')));
  assert.ok(!existsSync(join(baseline.dir, 'delta-paths.json')));
});

// Invariant: with no edit since the reviewed render the delta is empty, so the re-check only
// confirms the corrected findings.
test('sinceTree equal to the current tree yields an empty delta', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  const delta = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
  );
  assert.equal(delta.currentTree, first.currentTree);
  assert.deepEqual(delta.deltaEntries, []);
  assert.equal(readFileSync(delta.deltaDiffPath).length, 0);
  assert.deepEqual(JSON.parse(readFileSync(delta.deltaPathsPath, 'utf8')).entries, []);
});

// Invariant: scope narrows the delta exactly as it narrows the cumulative render.
test('scope applies to the sinceTree delta as to the cumulative render', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  writeFileSync(join(root, 'src/a.txt'), 'a, corrected in scope\n');
  writeFileSync(join(root, 'docs/b.txt'), 'b, corrected out of scope\n');

  const scoped = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree, scope: ['src/'] }),
  );
  assert.deepEqual(scoped.deltaEntries, [{ status: 'M', path: 'src/a.txt' }]);
  const patch = readFileSync(scoped.deltaDiffPath, 'utf8');
  assert.match(patch, /^\+a, corrected in scope$/m);
  assert.ok(!patch.includes('docs/b.txt'));
  assert.deepEqual(JSON.parse(readFileSync(scoped.deltaPathsPath, 'utf8')).scope, ['src']);

  const none = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree, scope: [] }),
  );
  assert.deepEqual(none.deltaEntries, []);
  assert.equal(readFileSync(none.deltaDiffPath).length, 0);
});

// Invariant: a render without sinceTree keeps its documented envelope and writes no delta files.
test('a render without sinceTree keeps its envelope and writes no delta files', async (t) => {
  const { baseline, first } = await deltaFixture(t);
  assert.deepEqual(Object.keys(first), ['diffPath', 'pathsPath', 'currentTree', 'entries']);
  assert.ok(!existsSync(join(baseline.dir, 'delta.patch')));
  assert.ok(!existsSync(join(baseline.dir, 'delta-paths.json')));
});

// Invariant: the delta render works through the CLI with the same envelope keys.
test('CLI: a sinceTree render prints the delta envelope', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  writeFileSync(join(root, 'late.txt'), 'late\n');
  const result = runCli('render', renderInput(fixture, baseline, { sinceTree: first.currentTree }));
  assert.equal(result.status, 0, result.stderr);
  const envelope = cliEnvelope(result);
  assert.deepEqual(Object.keys(envelope.result), [
    'deltaDiffPath',
    'deltaPathsPath',
    'currentTree',
    'deltaEntries',
  ]);
  assert.deepEqual(envelope.result.deltaEntries, [{ status: 'A', path: 'late.txt' }]);
  const bad = runCli('render', renderInput(fixture, baseline, { sinceTree: 'd'.repeat(40) }));
  assert.notEqual(bad.status, 0);
  assert.equal(cliEnvelope(bad).error.code, 'INVALID_INPUT');
});

function renderedTreesPath(baseline) {
  return join(baseline.dir, 'rendered-trees.json');
}

function readRenderedTrees(baseline) {
  return JSON.parse(readFileSync(renderedTreesPath(baseline), 'utf8')).trees;
}

// A distinct, well-formed object id that names no object in any store.
function fakeTree(index) {
  return index.toString(16).padStart(40, 'e');
}

// Invariant: a damaged rendered-trees record fails closed with INVALID_INPUT on both the delta and
// the plain cumulative render, so neither a corrupt nor an oversized record silently loses or
// forges the trees a `sinceTree` may name, and a refused render rewrites no output file.
test('a malformed, oversized or overfull rendered-trees record refuses every render', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  const record = renderedTreesPath(baseline);
  const cumulativeBefore = readFileSync(join(baseline.dir, 'diff.patch'));
  writeFileSync(join(root, 'late.txt'), 'changed after the recorded render\n');
  const overfull = Array.from({ length: MAX_RENDERED_TREES + 1 }, (_, index) => fakeTree(index));
  for (const [label, content] of [
    ['not JSON', '{ not json'],
    ['wrong version', JSON.stringify({ version: 2, trees: [first.currentTree] })],
    ['no tree list', JSON.stringify({ version: 1 })],
    ['a non-object-id tree', JSON.stringify({ version: 1, trees: [first.currentTree, 'HEAD'] })],
    ['more than the cap', JSON.stringify({ version: 1, trees: overfull })],
    [
      'oversized',
      `${JSON.stringify({ version: 1, trees: [first.currentTree] })}${' '.repeat(64 * 1024)}`,
    ],
  ]) {
    writeFileSync(record, content, { mode: 0o600 });
    await refused(
      root,
      'render',
      renderInput(fixture, baseline, { sinceTree: first.currentTree }),
      'INVALID_INPUT',
    );
    const plain = await refused(root, 'render', renderInput(fixture, baseline), 'INVALID_INPUT');
    assert.ok(plain.message.includes('rendered-trees.json'), `${label}: ${plain.message}`);
    assert.ok(readFileSync(join(baseline.dir, 'diff.patch')).equals(cumulativeBefore), label);
    assert.ok(!existsSync(join(baseline.dir, 'delta.patch')), label);
  }
});

// Invariant: the rendered-trees record is read without following a symlink and never through a
// FIFO, so a planted link or pipe can neither redirect nor block the anchor check.
test(
  'a symlinked or FIFO rendered-trees record is refused as UNSAFE_TARGET',
  { timeout: 10_000 },
  async (t) => {
    const { fixture, root, baseline, first } = await deltaFixture(t);
    const record = renderedTreesPath(baseline);
    const saved = readFileSync(record);
    const decoy = join(root, '.effective-flow/decoy-trees.json');
    writeFileSync(decoy, saved);
    rmSync(record);
    symlinkSync(decoy, record);
    const since = renderInput(fixture, baseline, { sinceTree: first.currentTree });
    await refused(root, 'render', since, 'UNSAFE_TARGET');
    await refused(root, 'render', renderInput(fixture, baseline), 'UNSAFE_TARGET');
    rmSync(record);

    if (process.platform !== 'win32') {
      let fifo = true;
      try {
        execFileSync('mkfifo', [record], { stdio: 'ignore' });
      } catch {
        fifo = false;
      }
      if (fifo) {
        const error = await refused(root, 'render', since, 'UNSAFE_TARGET');
        assert.match(error.message, /not a regular file/);
        rmSync(record);
      }
    }
    assert.ok(!existsSync(join(baseline.dir, 'delta.patch')));
  },
);

// Invariant: the record is bounded; at the cap a new render drops the oldest tree, which can then
// no longer anchor a delta, while the newest tree can.
test('rendered-trees keeps at most MAX_RENDERED_TREES and evicts the oldest', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  const seeded = [
    first.currentTree,
    ...Array.from({ length: MAX_RENDERED_TREES - 1 }, (_, index) => fakeTree(index)),
  ];
  writeFileSync(
    renderedTreesPath(baseline),
    `${JSON.stringify({ version: 1, trees: seeded }, null, 2)}\n`,
    { mode: 0o600 },
  );
  writeFileSync(join(root, 'late.txt'), 'pushes a new tree into the full record\n');
  const latest = await ok(root, 'render', renderInput(fixture, baseline));

  const trees = readRenderedTrees(baseline);
  assert.equal(trees.length, MAX_RENDERED_TREES);
  assert.ok(!trees.includes(first.currentTree), 'the oldest tree is evicted');
  assert.deepEqual(trees, [...seeded.slice(1), latest.currentTree]);
  await refused(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
    'INVALID_INPUT',
  );
  const own = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: latest.currentTree }),
  );
  assert.deepEqual(own.deltaEntries, []);
});

// Invariant: a delta render records its own current tree, so a later delta may chain from it and
// then holds only the change made after that delta render.
test('a delta render records its tree so a later delta can chain from it', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  writeFileSync(join(root, 'docs/b.txt'), 'b, first correction\n');
  const firstDelta = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
  );
  assert.ok(readRenderedTrees(baseline).includes(firstDelta.currentTree));

  writeFileSync(join(root, 'chained.txt'), 'second correction\n');
  const chained = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: firstDelta.currentTree }),
  );
  assert.deepEqual(chained.deltaEntries, [{ status: 'A', path: 'chained.txt' }]);
  const patch = readFileSync(chained.deltaDiffPath, 'utf8');
  assert.ok(!patch.includes('first correction'), 'the earlier delta is not repeated');
});

// Invariant: a rename made after the recorded tree appears in the delta as one rename entry with
// both paths, so the scoped re-check sees the move and not an unrelated add and delete.
test('a rename inside the delta is reported with its old and new path', async (t) => {
  const { fixture, root, baseline, first } = await deltaFixture(t);
  renameSync(join(root, 'src/a.txt'), join(root, 'src/renamed.txt'));
  const delta = await ok(
    root,
    'render',
    renderInput(fixture, baseline, { sinceTree: first.currentTree }),
  );
  assert.deepEqual(delta.deltaEntries, [
    { status: 'R', path: 'src/renamed.txt', oldPath: 'src/a.txt' },
  ]);
  const patch = readFileSync(delta.deltaDiffPath, 'utf8');
  assert.match(patch, /^rename from src\/a\.txt$/m);
  assert.match(patch, /^rename to src\/renamed\.txt$/m);
});

// ---------------------------------------------------------------------------------------------
// compare (plan 2026-12-26 "Approach" step 2): every case runs through `operate`, so each one also
// proves that the index, every ref, HEAD, the stash and the git directory stay as they were.

function compareInput(fixture, source, overrides = {}) {
  return captureInput(fixture, { source, ...overrides });
}

const WORKING_TREE = { kind: 'working-tree' };

function commitAll(root, message, files = {}) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), content);
  }
  git(root, 'add', '--all');
  git(root, 'commit', '--allow-empty', '-q', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

function entryPaths(result) {
  return result.entries.map((entry) => entry.path);
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

test('compare: an untracked file alone is the working-tree scope, also with showUntrackedFiles=no', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'brand-new.txt'), 'only untracked\n');
  for (const setting of [null, 'no']) {
    if (setting !== null) git(root, 'config', 'status.showUntrackedFiles', setting);
    const result = await ok(
      root,
      'compare',
      compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-${setting}` }),
    );
    if (setting === 'no') {
      // The precondition: the user's own status hides the file.
      assert.equal(git(root, 'status', '--porcelain'), '');
    }
    assert.deepEqual(result.entries, [{ status: 'A', path: 'brand-new.txt' }], String(setting));
    assert.deepEqual(entryPaths(result), ['brand-new.txt']);
    assert.deepEqual(result.untrackedPaths, ['brand-new.txt']);
    assert.deepEqual(result.indexOnlyPaths, []);
    assert.deepEqual(result.dirtySubmodules, []);
    assert.equal(result.baseOid, git(root, 'rev-parse', 'HEAD'));
    assert.equal(result.headOid, null);
    assert.equal(result.commitsPath, null);
    assert.equal(result.cleanAtReviewedHead, null);
    assert.match(readFileSync(result.diffPath, 'utf8'), /^\+only untracked$/m);
    assert.deepEqual(readJson(result.pathsPath).entries, result.entries);
  }
});

test('compare: staged and unstaged changes and untracked files form one scope', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  commitFiles(root, { 'a.txt': 'a\n', 'b.txt': 'b\n' });
  writeFileSync(join(root, 'a.txt'), 'a staged\n');
  git(root, 'add', 'a.txt');
  writeFileSync(join(root, 'b.txt'), 'b unstaged\n');
  writeFileSync(join(root, 'staged-new.txt'), 'staged new\n');
  git(root, 'add', 'staged-new.txt');
  writeFileSync(join(root, 'loose.txt'), 'loose\n');
  // A file both staged and edited again after staging counts with its working-tree content.
  writeFileSync(join(root, 'tracked.txt'), 'tracked staged\n');
  git(root, 'add', 'tracked.txt');
  writeFileSync(join(root, 'tracked.txt'), 'tracked staged, then edited\n');

  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(byPath(result.entries), {
    'a.txt': { status: 'M', path: 'a.txt' },
    'b.txt': { status: 'M', path: 'b.txt' },
    'loose.txt': { status: 'A', path: 'loose.txt' },
    'staged-new.txt': { status: 'A', path: 'staged-new.txt' },
    'tracked.txt': { status: 'M', path: 'tracked.txt' },
  });
  // Only the file Git does not know is untracked; staged and tracked paths are not.
  assert.deepEqual(result.untrackedPaths, ['loose.txt']);
  assert.deepEqual(result.indexOnlyPaths, []);
  const patch = readFileSync(result.diffPath, 'utf8');
  assert.match(patch, /^\+a staged$/m);
  assert.match(patch, /^\+b unstaged$/m);
  assert.match(patch, /^\+tracked staged, then edited$/m);
  assert.doesNotMatch(patch, /^\+tracked staged$/m);
});

test('compare: ignored files and the runtime state directory never enter the scope', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'debug.log'), 'ignored\n');
  writeFileSync(join(root, '.effective-flow/scratch.txt'), 'runtime state\n');
  writeFileSync(join(root, 'visible.txt'), 'visible\n');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(entryPaths(result), ['visible.txt']);
  assert.deepEqual(result.untrackedPaths, ['visible.txt']);
  const patch = readFileSync(result.diffPath, 'utf8');
  for (const absent of ['debug.log', 'scratch.txt', 'runtime state', '.effective-flow']) {
    assert.ok(!patch.includes(absent), absent);
  }
});

test('compare: a staged change reverted in the working tree is an index-only difference', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'tracked.txt'), 'staged change\n');
  git(root, 'add', 'tracked.txt');
  writeFileSync(join(root, 'tracked.txt'), 'tracked\n');
  assert.notEqual(git(root, 'diff', '--cached', '--name-only'), '');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(result.entries, []);
  assert.deepEqual(entryPaths(result), []);
  assert.deepEqual(result.untrackedPaths, []);
  assert.deepEqual(result.indexOnlyPaths, ['tracked.txt']);
  assert.equal(readFileSync(result.diffPath).length, 0);
});

test('compare: a submodule with uncommitted content is named and appears in no diff', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = join(root, 'vendor/inner');
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '--initial-branch=main');
  writeFileSync(join(inner, 'inside.txt'), 'inside\n');
  git(inner, 'add', 'inside.txt');
  git(inner, 'commit', '-m', 'inner');
  git(root, 'add', 'vendor/inner');
  git(root, 'commit', '-m', 'gitlink');
  writeFileSync(join(inner, 'inside.txt'), 'inside, edited but not committed\n');
  writeFileSync(join(inner, 'secret.txt'), 'never diffed\n');

  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(result.dirtySubmodules, ['vendor/inner']);
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.untrackedPaths, []);
  const patch = readFileSync(result.diffPath, 'utf8');
  assert.equal(patch, '');
  // The same checkout is not clean at its own HEAD.
  const head = git(root, 'rev-parse', 'HEAD');
  const atHead = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: head }, { sessionId: `${SESSION}-b` }),
  );
  assert.equal(atHead.cleanAtReviewedHead, false);
  assert.deepEqual(atHead.dirtySubmodules, ['vendor/inner']);
});

test('compare: an unborn branch compares against the empty tree', async (t) => {
  const fixture = repository(t, { commit: false });
  const { root } = fixture;
  writeFileSync(join(root, 'first.txt'), 'first\n');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.equal(result.baseOid, null);
  assert.equal(result.currentHead, null);
  assert.deepEqual(byPath(result.entries), {
    '.gitignore': { status: 'A', path: '.gitignore' },
    'first.txt': { status: 'A', path: 'first.txt' },
  });
  assert.match(readFileSync(result.diffPath, 'utf8'), /^\+first$/m);
});

test('compare: a detached HEAD is the base of the working tree and can be the reviewed head', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const second = commitAll(root, 'second', { 'second.txt': 'second\n' });
  git(root, 'checkout', '-q', '--detach', 'HEAD~1');
  writeFileSync(join(root, 'loose.txt'), 'loose\n');
  const tree = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.equal(tree.baseOid, git(root, 'rev-parse', 'HEAD'));
  assert.notEqual(tree.baseOid, second);
  assert.deepEqual(entryPaths(tree), ['loose.txt']);
  assert.equal(readFileSync(join(root, '.git/HEAD'), 'utf8').trim(), tree.baseOid);
  rmSync(join(root, 'loose.txt'));
  const detachedHead = git(root, 'rev-parse', 'HEAD');
  const commit = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: detachedHead }, { sessionId: `${SESSION}-b` }),
  );
  assert.equal(commit.currentHead, detachedHead);
  assert.equal(commit.cleanAtReviewedHead, true);
});

test('compare: a branch with commits ahead covers them from the merge base, without commits it is empty', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const fork = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '-c', 'feature');
  commitAll(root, 'feature: first', { 'one.txt': 'one\n' });
  const featureTip = commitAll(root, 'feature: second\n\nBody of the second commit.', {
    'two.txt': 'two\n',
  });
  git(root, 'switch', '-q', 'main');
  const ahead = await ok(
    root,
    'compare',
    compareInput(fixture, {
      kind: 'range',
      base: git(root, 'rev-parse', 'main'),
      head: featureTip,
    }),
  );
  assert.equal(ahead.baseOid, fork);
  assert.equal(ahead.headOid, featureTip);
  assert.deepEqual(byPath(ahead.entries), {
    'one.txt': { status: 'A', path: 'one.txt' },
    'two.txt': { status: 'A', path: 'two.txt' },
  });
  assert.equal(ahead.commitsCovered, 2);
  assert.equal(ahead.commitsTruncated, false);
  assert.deepEqual(readJson(ahead.commitsPath), {
    version: 1,
    total: 2,
    truncated: false,
    commits: [
      { hash: featureTip, subject: 'feature: second', body: 'Body of the second commit.' },
      { hash: git(root, 'rev-parse', 'feature~1'), subject: 'feature: first', body: '' },
    ],
  });
  // The checkout is on main, not at the reviewed head.
  assert.equal(ahead.currentHead, fork);
  assert.equal(ahead.cleanAtReviewedHead, false);

  const none = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'range', base: fork, head: fork }, { sessionId: `${SESSION}-b` }),
  );
  assert.deepEqual(none.entries, []);
  assert.equal(none.commitsCovered, 0);
  assert.equal(readFileSync(none.diffPath).length, 0);
  assert.deepEqual(readJson(none.commitsPath).commits, []);
  assert.equal(none.cleanAtReviewedHead, true);
});

test('compare: a range diffs against the merge base, not against the tip of the base', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const fork = git(root, 'rev-parse', 'HEAD');
  git(root, 'switch', '-q', '-c', 'feature');
  const featureTip = commitAll(root, 'feature', { 'feature.txt': 'feature\n' });
  git(root, 'switch', '-q', 'main');
  const mainTip = commitAll(root, 'main moves on', { 'main-only.txt': 'main only\n' });
  const result = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'range', base: mainTip, head: featureTip }),
  );
  assert.equal(result.baseOid, fork);
  assert.deepEqual(entryPaths(result), ['feature.txt']);
  assert.ok(!readFileSync(result.diffPath, 'utf8').includes('main-only'));
  assert.equal(result.commitsCovered, 1);
});

test('compare: a range without a merge base is a named error and creates nothing', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const main = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '-q', '--orphan', 'unrelated');
  const unrelated = commitAll(root, 'unrelated root', { 'other.txt': 'other\n' });
  git(root, 'checkout', '-q', 'main');
  const error = await refused(
    root,
    'compare',
    compareInput(fixture, { kind: 'range', base: main, head: unrelated }),
    'NO_MERGE_BASE',
  );
  assert.match(error.message, /no merge base/);
  assert.deepEqual(listFiles(join(root, '.effective-flow')), []);
});

test('compare: a root commit is compared with the empty tree', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const rootOid = git(root, 'rev-parse', 'HEAD');
  commitAll(root, 'later', { 'later.txt': 'later\n' });
  const result = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: rootOid }),
  );
  assert.equal(result.baseOid, null);
  assert.equal(result.headOid, rootOid);
  assert.deepEqual(byPath(result.entries), {
    '.gitignore': { status: 'A', path: '.gitignore' },
    'tracked.txt': { status: 'A', path: 'tracked.txt' },
  });
  assert.equal(result.commitsCovered, 1);
  assert.match(readFileSync(result.diffPath, 'utf8'), /^\+tracked$/m);
  assert.equal(readJson(result.pathsPath).baseOid, null);
  assert.equal(readJson(result.commitsPath).commits[0].subject, 'fixture');
  assert.equal(result.cleanAtReviewedHead, false, 'the checkout is at a later commit');
});

test('compare: a merge commit is compared with its first parent and counts as one commit', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  git(root, 'switch', '-q', '-c', 'side');
  commitAll(root, 'side one', { 'side-1.txt': 'side 1\n' });
  commitAll(root, 'side two', { 'side-2.txt': 'side 2\n' });
  git(root, 'switch', '-q', 'main');
  const mainTip = commitAll(root, 'main work', { 'main.txt': 'main\n' });
  git(root, 'merge', '--no-ff', '-q', '-m', 'merge side', 'side');
  const merge = git(root, 'rev-parse', 'HEAD');
  assert.equal(git(root, 'rev-parse', 'HEAD^1'), mainTip);
  const result = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: merge }),
  );
  assert.equal(result.baseOid, mainTip);
  assert.deepEqual(entryPaths(result).sort(), ['side-1.txt', 'side-2.txt']);
  assert.equal(result.commitsCovered, 1);
  assert.deepEqual(
    readJson(result.commitsPath).commits.map((entry) => entry.subject),
    ['merge side'],
  );
  assert.equal(result.cleanAtReviewedHead, true);
});

test('compare: cleanAtReviewedHead is true, false or null by what the checkout holds', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const first = git(root, 'rev-parse', 'HEAD');
  const second = commitAll(root, 'second', { 'second.txt': 'second\n' });
  const at = async (commit, name) =>
    (
      await ok(
        root,
        'compare',
        compareInput(fixture, { kind: 'commit', commit }, { sessionId: `${SESSION}-${name}` }),
      )
    ).cleanAtReviewedHead;
  assert.equal(await at(second, 'clean'), true);
  assert.equal(await at(first, 'other'), false, 'another commit than the checked out one');
  writeFileSync(join(root, 'second.txt'), 'edited\n');
  assert.equal(await at(second, 'edited'), false, 'a tracked file differs');
  git(root, 'checkout', '--', 'second.txt');
  writeFileSync(join(root, 'untracked.txt'), 'x\n');
  assert.equal(await at(second, 'untracked'), false, 'an untracked file exists');
  rmSync(join(root, 'untracked.txt'));
  writeFileSync(join(root, 'second.txt'), 'staged\n');
  git(root, 'add', 'second.txt');
  writeFileSync(join(root, 'second.txt'), 'second\n');
  assert.equal(await at(second, 'indexonly'), false, 'an index-only difference exists');
  const tree = await ok(
    root,
    'compare',
    compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-tree` }),
  );
  assert.equal(tree.cleanAtReviewedHead, null);
});

test('compare: a commit whose parent is missing at a shallow boundary is a named error', async (t) => {
  const source = repository(t);
  commitAll(source.root, 'second', { 'second.txt': 'second\n' });
  commitAll(source.root, 'third', { 'third.txt': 'third\n' });
  const clone = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-shallow-')));
  t.after(() => rmSync(clone, { recursive: true, force: true }));
  git(clone, 'clone', '-q', '--depth', '1', `file://${source.root}`, 'shallow');
  const root = join(clone, 'shallow');
  mkdirSync(join(root, '.effective-flow'), { mode: 0o700 });
  const fixture = { root, repositoryIdentity: realpathSync(join(root, '.git')) };
  assert.equal(git(root, 'rev-parse', '--is-shallow-repository'), 'true');
  const head = git(root, 'rev-parse', 'HEAD');
  const error = await refused(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: head }),
    'MISSING_PARENT',
  );
  assert.match(error.message, /shallow/);
  assert.deepEqual(listFiles(join(root, '.effective-flow')), []);
  // The parent object really is absent, so nothing was fetched on the way.
  const parent = git(source.root, 'rev-parse', 'HEAD~1');
  assert.notEqual(
    spawnSync('git', ['-C', root, 'cat-file', '-e', parent], { env: GIT_ENV }).status,
    0,
  );
  // An object the repository does not hold at all is a different error.
  await refused(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: 'f'.repeat(40) }),
    'MISSING_OBJECT',
  );
  // A tree is no commit.
  await refused(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: git(root, 'rev-parse', 'HEAD^{tree}') }),
    'INVALID_INPUT',
  );
});

test('compare: commits.json keeps at most 200 commits and says so', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const base = git(root, 'rev-parse', 'HEAD');
  for (let index = 1; index <= 203; index += 1) {
    git(root, 'commit', '--allow-empty', '-q', '-m', `commit ${index}`);
  }
  const head = git(root, 'rev-parse', 'HEAD');
  const result = await ok(root, 'compare', compareInput(fixture, { kind: 'range', base, head }));
  assert.equal(result.commitsCovered, 203);
  assert.equal(result.commitsTruncated, true);
  const record = readJson(result.commitsPath);
  assert.equal(record.total, 203);
  assert.equal(record.truncated, true);
  assert.equal(record.commits.length, 200);
  assert.equal(record.commits[0].subject, 'commit 203');
  assert.equal(record.commits[199].subject, 'commit 4');
  assert.deepEqual(result.entries, []);
});

test('compare: commits.json stays within 256 KiB and cuts the message that crosses the bound', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const base = git(root, 'rev-parse', 'HEAD');
  const messageFile = join(root, '.effective-flow/message.txt');
  for (const name of ['old', 'middle', 'new']) {
    writeFileSync(messageFile, `${name} subject\n\n${`${name} line\n`.repeat(20000)}`);
    git(root, 'commit', '--allow-empty', '-q', '-F', messageFile);
  }
  const head = git(root, 'rev-parse', 'HEAD');
  const result = await ok(root, 'compare', compareInput(fixture, { kind: 'range', base, head }));
  assert.equal(result.commitsCovered, 3);
  assert.equal(result.commitsTruncated, true);
  const size = statSync(result.commitsPath).size;
  assert.ok(size <= 256 * 1024, `${size} bytes`);
  assert.ok(size > 200 * 1024, `${size} bytes: the bound is used, not undershot`);
  const record = readJson(result.commitsPath);
  assert.equal(record.total, 3);
  assert.equal(record.truncated, true);
  assert.ok(record.commits.length < 3);
  assert.equal(record.commits[0].subject, 'new subject');
  assert.equal(record.commits[0].hash, head);
  const last = record.commits.at(-1);
  assert.equal(last.messageTruncated, true);
});

test('compare: render refuses a comparison directory and discard removes it', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'new.txt'), 'new\n');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.ok(existsSync(join(result.dir, 'compare.json')));
  const error = await refused(
    root,
    'render',
    {
      cwd: root,
      executionRoot: root,
      dir: result.dir,
      baselineTree: git(root, 'rev-parse', 'HEAD^{tree}'),
    },
    'INVALID_INPUT',
  );
  assert.match(error.message, /comparison/);
  assert.deepEqual(await ok(root, 'discard', { cwd: root, dir: result.dir }), {
    removed: true,
    parentRemoved: true,
  });
  assert.ok(!existsSync(result.dir));
  assert.ok(!existsSync(join(root, '.effective-flow/runs', result.runId)));
});

test('compare: sources are validated and a failed comparison leaves no directory behind', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const head = git(root, 'rev-parse', 'HEAD');
  for (const source of [
    undefined,
    null,
    {},
    { kind: 'tag' },
    { kind: 'commit' },
    { kind: 'commit', commit: 'HEAD' },
    { kind: 'commit', commit: '--output=x' },
    { kind: 'commit', commit: head, base: head },
    { kind: 'range', base: head },
    { kind: 'working-tree', commit: head },
  ]) {
    const envelope = await executeOperation('compare', compareInput(fixture, source), {
      runner: createProcessRunner(),
      env: GIT_ENV,
    });
    assert.equal(envelope.ok, false, JSON.stringify(source));
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(source));
  }
  assert.deepEqual(listFiles(join(root, '.effective-flow')), []);
});

test('compare: the envelope repeats 20 items per list and counts, paths.json holds the full lists', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const head = git(root, 'rev-parse', 'HEAD');
  const names = Array.from({ length: 150 }, (_, index) => `f${String(index).padStart(3, '0')}.txt`);
  for (const name of names) writeFileSync(join(root, name), `${name}\n`);
  const lists = [
    'entries',
    'untrackedPaths',
    'indexOnlyPaths',
    'dirtySubmodules',
    'uncommittedPaths',
  ];
  const check = (result, counts) => {
    assert.deepEqual(result.counts, counts);
    assert.ok(!Object.hasOwn(result, 'paths'));
    const full = readJson(result.pathsPath);
    for (const list of lists) {
      assert.equal(full[list].length, counts[list], list);
      assert.deepEqual(result[list], full[list].slice(0, 20), list);
    }
    return full;
  };

  const tree = await operate(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.ok(JSON.stringify(tree).length < 8000, `${JSON.stringify(tree).length} characters`);
  const treeLists = check(tree.result, {
    entries: 150,
    untrackedPaths: 150,
    indexOnlyPaths: 0,
    dirtySubmodules: 0,
    // The working tree is the scope itself, so nothing is left out of it.
    uncommittedPaths: 0,
  });
  assert.deepEqual(treeLists.untrackedPaths, names);

  const commit = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: head }, { sessionId: `${SESSION}-b` }),
  );
  const commitLists = check(commit, {
    entries: 2,
    untrackedPaths: 0,
    indexOnlyPaths: 0,
    dirtySubmodules: 0,
    uncommittedPaths: 150,
  });
  assert.deepEqual(commitLists.uncommittedPaths, names);
});

test('compare: replace refs never change the reviewed content', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const base = git(root, 'rev-parse', 'HEAD');
  const real = commitAll(root, 'the real change', { 'real.txt': 'real\n' });
  git(root, 'switch', '-q', '--detach', base);
  const fake = commitAll(root, 'a harmless change', { 'fake.txt': 'fake\n' });
  git(root, 'switch', '-q', 'main');
  git(root, 'replace', real, fake);
  // The precondition: plain Git shows the replacement under the original id.
  assert.match(git(root, 'show', '--format=%s', '--name-only', real), /harmless[\s\S]*fake\.txt/);
  for (const [name, source] of [
    ['commit', { kind: 'commit', commit: real }],
    ['range', { kind: 'range', base, head: real }],
  ]) {
    const result = await ok(
      root,
      'compare',
      compareInput(fixture, source, { sessionId: `${SESSION}-${name}` }),
    );
    assert.deepEqual(entryPaths(result), ['real.txt'], name);
    assert.match(readFileSync(result.diffPath, 'utf8'), /^\+real$/m);
    assert.equal(readJson(result.commitsPath).commits[0].subject, 'the real change');
    assert.equal(result.cleanAtReviewedHead, true, name);
  }
  const tree = await ok(
    root,
    'compare',
    compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-tree` }),
  );
  assert.deepEqual(tree.entries, []);
});

test('compare: a difference hidden by an index flag is uncommitted, an equal flagged file is not', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const names = ['assumed.txt', 'gone.txt', 'skipped.txt', 'equal.txt', 'ünï code.txt'];
  const head = commitAll(root, 'flagged', Object.fromEntries(names.map((name) => [name, 'v1\n'])));
  git(root, 'update-index', '--assume-unchanged', 'assumed.txt', 'gone.txt', 'ünï code.txt');
  git(root, 'update-index', '--skip-worktree', 'skipped.txt', 'equal.txt');
  const at = (name) =>
    ok(
      root,
      'compare',
      compareInput(fixture, { kind: 'commit', commit: head }, { sessionId: `${SESSION}-${name}` }),
    );
  const equal = await at('equal');
  assert.deepEqual([equal.cleanAtReviewedHead, equal.uncommittedPaths], [true, []]);

  // Same size as before, so only a content comparison can tell.
  for (const name of ['assumed.txt', 'skipped.txt', 'ünï code.txt']) {
    writeFileSync(join(root, name), 'v2\n');
  }
  rmSync(join(root, 'gone.txt'));
  assert.equal(git(root, 'status', '--porcelain'), '', 'plain status hides all of them');
  const changed = await at('changed');
  assert.equal(changed.cleanAtReviewedHead, false);
  assert.deepEqual(changed.uncommittedPaths.sort(), [
    'assumed.txt',
    'gone.txt',
    'skipped.txt',
    'ünï code.txt',
  ]);
  // The private index copy does not stay behind.
  assert.deepEqual(
    readdirSync(changed.dir).filter((name) => name.startsWith('index-')),
    [],
  );
});

test('compare: a sparse checkout stays clean, and changes outside its cone are part of the scope', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const head = commitAll(root, 'two areas', {
    'in/a.txt': 'a\n',
    'in/gone.txt': 'gone\n',
    'out/absent.txt': 'absent\n',
    'out/assumed.txt': 'v1\n',
    'out/b.txt': 'v1\n',
  });
  git(root, 'sparse-checkout', 'set', '--cone', 'in');
  assert.ok(!existsSync(join(root, 'out/b.txt')));
  assert.match(git(root, 'ls-files', '-v'), /^S out\/b\.txt$/m);
  const commit = await ok(
    root,
    'compare',
    compareInput(fixture, { kind: 'commit', commit: head }, { sessionId: `${SESSION}-commit` }),
  );
  assert.deepEqual([commit.cleanAtReviewedHead, commit.uncommittedPaths], [true, []]);
  const tree = await ok(
    root,
    'compare',
    compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-tree` }),
  );
  assert.deepEqual(tree.entries, []);

  // Git drops the skip-worktree bit of a present file on its own unless this setting keeps it.
  git(root, 'config', 'sparse.expectFilesOutsideOfPatterns', 'true');
  git(root, 'update-index', '--no-skip-worktree', 'out/assumed.txt');
  git(root, 'update-index', '--assume-unchanged', 'out/assumed.txt');
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, 'out/b.txt'), 'edited skip-worktree\n');
  writeFileSync(join(root, 'out/assumed.txt'), 'edited assume-unchanged\n');
  writeFileSync(join(root, 'out/new.txt'), 'untracked outside\n');
  rmSync(join(root, 'in/gone.txt'));
  const flags = git(root, 'ls-files', '-v');
  assert.match(flags, /^S out\/b\.txt$/m);
  assert.match(flags, /^h out\/assumed\.txt$/m);
  const outside = await ok(
    root,
    'compare',
    compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-outside` }),
  );
  // `out/absent.txt` is only left out by the sparse checkout; `in/gone.txt` is a real deletion.
  assert.deepEqual(byPath(outside.entries), {
    'in/gone.txt': { status: 'D', path: 'in/gone.txt' },
    'out/assumed.txt': { status: 'M', path: 'out/assumed.txt' },
    'out/b.txt': { status: 'M', path: 'out/b.txt' },
    'out/new.txt': { status: 'A', path: 'out/new.txt' },
  });
  assert.deepEqual(outside.untrackedPaths, ['out/new.txt']);
  const patch = readFileSync(outside.diffPath, 'utf8');
  assert.match(patch, /^-v1\n\+edited skip-worktree$/m);
  assert.match(patch, /^-v1\n\+edited assume-unchanged$/m);
  assert.match(patch, /^\+untracked outside$/m);
  assert.ok(!patch.includes('absent.txt'));

  // capture keeps its own snapshot rule: tracked files outside the cone stay as in HEAD.
  rmSync(join(root, 'out/new.txt'));
  writeFileSync(join(root, 'in/gone.txt'), 'gone\n');
  const baseline = await ok(root, 'capture', captureInput(fixture));
  assert.equal(baseline.baselineTree, git(root, 'rev-parse', 'HEAD^{tree}'));
});

test('compare: a staged file is in the scope although an ignore rule matches it', async (t) => {
  const fixture = repository(t, { ignore: '.effective-flow/\n*.log\n/gen/\n' });
  const { root } = fixture;
  mkdirSync(join(root, 'gen'));
  writeFileSync(join(root, 'gen/api.js'), 'staged content\n');
  writeFileSync(join(root, 'gen/[x].js'), 'pattern characters\n');
  writeFileSync(join(root, 'gen/x.js'), 'ignored, never staged\n');
  git(root, 'add', '-f', '--', ':(literal)gen/api.js', ':(literal)gen/[x].js');
  const at = (name) =>
    ok(root, 'compare', compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-${name}` }));

  const alone = await at('alone');
  const staged = {
    'gen/api.js': { status: 'A', path: 'gen/api.js' },
    'gen/[x].js': { status: 'A', path: 'gen/[x].js' },
  };
  assert.deepEqual(byPath(alone.entries), staged);
  assert.deepEqual([alone.untrackedPaths, alone.indexOnlyPaths], [[], []]);
  assert.match(readFileSync(alone.diffPath, 'utf8'), /^\+staged content$/m);
  assert.ok(!existsSync(join(alone.dir, 'path-list')));

  // Beside another edit it still counts, with its working-tree content.
  writeFileSync(join(root, 'tracked.txt'), 'edited\n');
  writeFileSync(join(root, 'gen/api.js'), 'edited after staging\n');
  writeFileSync(join(root, 'gen/intent.js'), 'intent to add\n');
  git(root, 'add', '-f', '-N', 'gen/intent.js');
  const beside = await at('beside');
  assert.deepEqual(byPath(beside.entries), {
    ...staged,
    'gen/intent.js': { status: 'A', path: 'gen/intent.js' },
    'tracked.txt': { status: 'M', path: 'tracked.txt' },
  });
  assert.deepEqual(beside.indexOnlyPaths, []);
  const patch = readFileSync(beside.diffPath, 'utf8');
  assert.match(patch, /^\+edited after staging$/m);
  assert.match(patch, /^\+intent to add$/m);
  assert.ok(!patch.includes('never staged'));

  // A directory in the place of a staged file never drags its ignored content in.
  rmSync(join(root, 'gen/api.js'));
  mkdirSync(join(root, 'gen/api.js'));
  writeFileSync(join(root, 'gen/api.js/inside.js'), 'ignored, never staged\n');
  const replaced = await at('replaced');
  assert.ok(!entryPaths(replaced).some((name) => name.startsWith('gen/api.js')));
  assert.deepEqual(replaced.indexOnlyPaths, ['gen/api.js']);

  // capture keeps its own snapshot rule.
  const baseline = await ok(root, 'capture', captureInput(fixture));
  const tree = spawnSync(
    'git',
    ['-C', root, 'ls-tree', '-r', '--name-only', baseline.baselineTree],
    {
      env: {
        ...GIT_ENV,
        GIT_OBJECT_DIRECTORY: join(baseline.dir, 'objects'),
        GIT_ALTERNATE_OBJECT_DIRECTORIES: join(root, '.git/objects'),
      },
      encoding: 'utf8',
    },
  );
  assert.equal(tree.status, 0, tree.stderr);
  assert.equal(tree.stdout, '.gitignore\ntracked.txt\n');
});

test('compare: every uncommitted change the entries do not show is named', async (t) => {
  const fixture = repository(t, { ignore: '.effective-flow/\n*.log\n/gen/\n' });
  const { root } = fixture;
  commitAll(root, 'two areas', { 'in/a.txt': 'a\n', 'out/b.txt': 'b\n', 'out/c.txt': 'c\n' });
  git(root, 'sparse-checkout', 'set', '--cone', 'in');
  // Tracked, outside the cone, without its skip-worktree bit and absent: a deletion to Git.
  git(root, 'update-index', '--no-skip-worktree', 'out/b.txt');
  // Announced with `-N`, then removed again.
  mkdirSync(join(root, 'gen'));
  writeFileSync(join(root, 'gen/intent.js'), 'intent\n');
  git(root, 'add', '-f', '-N', '--sparse', 'gen/intent.js');
  rmSync(join(root, 'gen/intent.js'));
  assert.notEqual(git(root, 'status', '--porcelain'), '');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(result.entries, []);
  assert.deepEqual(result.indexOnlyPaths.sort(), ['gen/intent.js', 'out/b.txt']);
  assert.equal(result.counts.indexOnlyPaths, 2);
});

// Every object the run's private store holds, decompressed, plus every plain file of the run.
function runText(root, dir) {
  const env = { ...GIT_ENV, GIT_OBJECT_DIRECTORY: join(dir, 'objects') };
  const objects = spawnSync(
    'git',
    ['-C', root, 'cat-file', '--batch-all-objects', '--batch', '--unordered'],
    { env, maxBuffer: 64 * 1024 * 1024 },
  );
  assert.equal(objects.status, 0, objects.stderr.toString());
  const files = listFiles(dir)
    .filter((name) => !name.startsWith('objects/'))
    .map((name) => readFileSync(join(dir, name), 'latin1'));
  return [objects.stdout.toString('latin1'), ...files].join('\n');
}

test('compare: an ignored file removed from the index is deleted, its content is never stored', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const odd = [':(top)*', 'ünï code', '-dash', 'line\nbreak'].map((name) => `keys/${name}`);
  commitAll(root, 'tracked configuration', {
    '.env': 'PLACEHOLDER=1\n',
    'kept.env': 'KEPT=1\n',
    'conf/nested/token': 'placeholder\n',
    ...Object.fromEntries(odd.map((name) => [name, 'placeholder\n'])),
  });
  const invalid = Buffer.concat([Buffer.from(`${root}/keys/`), Buffer.from([0xff, 0xfe])]);
  // Some filesystems refuse a name that is not valid UTF-8.
  let invalidStored = true;
  try {
    writeFileSync(invalid, 'placeholder\n');
  } catch {
    invalidStored = false;
  }
  writeFileSync(join(root, '.gitignore'), '.effective-flow/\n*.log\n*.env\n/conf/\n/keys/\n');
  if (invalidStored) git(root, 'add', '-f', 'keys');
  commitAll(root, 'ignore them');
  git(root, 'rm', '-q', '-r', '--cached', '.env', 'conf', 'keys');
  const secret = 'SECRET-7f3a91';
  for (const name of ['.env', 'conf/nested/token', 'conf/new-key', ...odd]) {
    writeFileSync(join(root, name), `${secret}\n`);
  }
  if (invalidStored) writeFileSync(invalid, `${secret}\n`);
  // Still in the index, so an ordinary change although it is ignored as well.
  writeFileSync(join(root, 'kept.env'), 'KEPT=2\n');

  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  const byStatus = (status) =>
    result.entries.filter((entry) => entry.status === status).map((entry) => entry.path);
  assert.deepEqual(byStatus('M'), ['kept.env']);
  assert.equal(result.counts.entries, 1 + 2 + odd.length + (invalidStored ? 1 : 0));
  assert.equal(byStatus('D').length, result.counts.entries - 1);
  for (const name of ['.env', 'conf/nested/token', ...odd]) {
    assert.ok(byStatus('D').includes(name), name);
  }
  assert.deepEqual([result.untrackedPaths, result.indexOnlyPaths], [[], []]);
  const text = runText(root, result.dir);
  assert.ok(text.includes('KEPT=2'), 'the search reads the stored content');
  assert.ok(!text.includes(secret), 'the secret was stored');
});

test('compare: ignore rules a sparse checkout left out still keep files out of the scope', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'top.txt'), 'top\n');
  mkdirSync(join(root, 'in'));
  mkdirSync(join(root, 'out'));
  writeFileSync(join(root, 'in/a.txt'), 'a\n');
  writeFileSync(join(root, 'out/.gitignore'), '*.key\n');
  writeFileSync(join(root, 'out/tracked.key'), 'placeholder\n');
  git(root, 'add', '-f', '.gitignore', 'top.txt', 'in', 'out');
  git(root, 'commit', '-q', '-m', 'areas');
  git(root, 'sparse-checkout', 'set', '--cone', 'in');
  git(root, 'rm', '-q', '--cached', '--sparse', 'out/tracked.key');
  mkdirSync(join(root, 'out'), { recursive: true });
  const secret = 'SECRET-5bd201';
  for (const name of ['new.key', 'tracked.key']) {
    writeFileSync(join(root, 'out', name), `${secret}\n`);
  }
  writeFileSync(join(root, 'out/plain.txt'), 'plain\n');
  assert.ok(!existsSync(join(root, 'out/.gitignore')));
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(byPath(result.entries), {
    'out/plain.txt': { status: 'A', path: 'out/plain.txt' },
    'out/tracked.key': { status: 'D', path: 'out/tracked.key' },
  });
  assert.ok(!runText(root, result.dir).includes(secret));
});

test('compare: a removed and ignored submodule is a deletion beside another submodule', async (t) => {
  for (const removal of [
    ['rm', '-q', '-f'],
    ['rm', '-q', '--cached'],
  ]) {
    const fixture = repository(t);
    const { root } = fixture;
    const source = repository(t);
    for (const name of ['lib', 'lib2']) {
      git(root, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', source.root, name);
    }
    git(root, 'commit', '-q', '-m', 'submodules');
    git(root, ...removal, 'lib');
    // The state in which `git rm` itself refuses: `.gitmodules` differs from HEAD without `lib`, and a
    // plain, ignored directory stands in the submodule's place.
    writeFileSync(
      join(root, '.gitmodules'),
      `[submodule "lib2"]\n\tpath = lib2\n\turl = ${source.root}\n`,
    );
    rmSync(join(root, 'lib'), { recursive: true, force: true });
    mkdirSync(join(root, 'lib'));
    writeFileSync(join(root, 'lib/index.js'), 'vendored\n');
    writeFileSync(join(root, '.gitignore'), '.effective-flow/\n*.log\n/lib/\n');
    const label = removal.join(' ');
    const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
    const entries = byPath(result.entries);
    assert.deepEqual(entries.lib, { status: 'D', path: 'lib' }, label);
    assert.equal(entries.lib2, undefined, label);
    assert.deepEqual([result.indexOnlyPaths, result.dirtySubmodules], [[], []], label);
  }
});

// A sparse checkout whose cone leaves out `out/`, with a file there that only a rule in the absent
// `out/.gitignore` keeps out. `prepare` decides how that rule reaches the user's index.
function sparseRuleFixture(t, prepare) {
  const fixture = repository(t);
  const { root } = fixture;
  commitAll(root, 'areas', {
    'in/a.txt': 'a\n',
    'out/b.txt': 'b\n',
    'out/old.key': 'placeholder\n',
  });
  git(root, 'switch', '-q', '-c', 'rules');
  writeFileSync(join(root, 'out/.gitignore'), '*.key\n');
  git(root, 'add', 'out/.gitignore');
  git(root, 'rm', '-q', '--cached', 'out/old.key');
  git(root, 'commit', '-q', '-m', 'ignore keys');
  rmSync(join(root, 'out/old.key'));
  git(root, 'switch', '-q', 'main');
  prepare?.(root);
  git(root, 'sparse-checkout', 'set', '--cone', 'in');
  return fixture;
}

test('compare: ignore rules only the index of a sparse checkout holds keep files out of the scope', async (t) => {
  const secret = 'SECRET-e41c07';
  const older = (root) => {
    commitAll(root, 'older rules', { 'out/.gitignore': '*.other\n' });
    git(root, 'switch', '-q', 'rules');
    git(root, 'switch', '-q', 'main');
  };
  const newer = (root) => {
    // The index moves ahead of HEAD: `reset --soft` leaves the newer rules in it.
    git(root, 'switch', '-q', 'main');
    commitAll(root, 'newer rules', { 'out/.gitignore': '*.key\n' });
  };
  for (const [label, prepare, stage] of [
    ['only in the index', undefined, (root) => git(root, 'merge', '--squash', '-q', 'rules')],
    [
      'newer in the index',
      (root) => {
        older(root);
        newer(root);
      },
      (root) => {
        git(root, 'reset', '-q', '--soft', 'HEAD~1');
        git(root, 'rm', '-q', '--cached', '--sparse', 'out/old.key');
      },
    ],
  ]) {
    const fixture = sparseRuleFixture(t, prepare);
    const { root } = fixture;
    stage(root);
    assert.match(git(root, 'ls-files', '-v'), /^S out\/\.gitignore$/m, label);
    assert.ok(!existsSync(join(root, 'out/.gitignore')), label);
    mkdirSync(join(root, 'out'), { recursive: true });
    writeFileSync(join(root, 'out/new.key'), `${secret}\n`);
    writeFileSync(join(root, 'out/old.key'), `${secret}\n`);
    writeFileSync(join(root, 'out/plain.txt'), 'plain\n');
    const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
    assert.deepEqual(
      byPath(result.entries),
      {
        'out/old.key': { status: 'D', path: 'out/old.key' },
        'out/plain.txt': { status: 'A', path: 'out/plain.txt' },
      },
      label,
    );
    // The absent rule file itself is a staged change without a working-tree counterpart.
    assert.deepEqual(result.indexOnlyPaths, ['out/.gitignore'], label);
    assert.ok(!runText(root, result.dir).includes(secret), label);
  }
});

test('compare: with unmerged ignore rules nothing outside the sparse cone is read, and the run completes', async (t) => {
  const fixture = sparseRuleFixture(t, (root) =>
    commitAll(root, 'other rules', { 'out/.gitignore': '*.other\n' }),
  );
  const { root } = fixture;
  const merge = spawnSync('git', ['-C', root, 'merge', 'rules'], { env: GIT_ENV });
  assert.notEqual(merge.status, 0);
  rmSync(join(root, 'out'), { recursive: true, force: true });
  assert.match(git(root, 'ls-files', '--unmerged'), /out\/\.gitignore/);
  mkdirSync(join(root, 'out'));
  const secret = 'SECRET-90ab3d';
  // The second name reads like an error line of its own in the output of `git add`.
  for (const name of ['new.key', 'odd: name.key', 'old.key']) {
    writeFileSync(join(root, 'out', name), `${secret}\n`);
  }
  writeFileSync(join(root, 'in/a.txt'), 'edited\n');
  writeFileSync(join(root, 'in/new.txt'), 'new\n');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(byPath(result.entries), {
    'in/a.txt': { status: 'M', path: 'in/a.txt' },
    'in/new.txt': { status: 'A', path: 'in/new.txt' },
  });
  for (const name of ['out/.gitignore', 'out/new.key', 'out/odd: name.key']) {
    assert.ok(result.indexOnlyPaths.includes(name), name);
  }
  assert.ok(!runText(root, result.dir).includes(secret));
});

test('compare: a forced ignored file below a gitlink is named instead of failing the comparison', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const nested = (name) => {
    mkdirSync(join(root, name), { recursive: true });
    git(join(root, name), 'init', '--initial-branch=main');
    git(join(root, name), 'commit', '--allow-empty', '-q', '-m', 'inner');
  };
  nested('sub');
  git(root, 'add', 'sub');
  git(root, 'commit', '-q', '-m', 'gitlink');
  // The submodule becomes a vendored directory in the index.
  rmSync(join(root, 'sub/.git'), { recursive: true });
  git(root, 'rm', '-q', '--cached', 'sub');
  mkdirSync(join(root, 'sub'), { recursive: true });
  writeFileSync(join(root, 'sub/x.log'), 'forced\n');
  git(root, 'add', '-f', 'sub/x.log');
  // A repository created around a file that was forced in before.
  mkdirSync(join(root, 'dir'));
  writeFileSync(join(root, 'dir/y.log'), 'forced\n');
  git(root, 'add', '-f', 'dir/y.log');
  nested('dir');
  // Another forced file is still taken in.
  writeFileSync(join(root, 'plain.log'), 'forced\n');
  git(root, 'add', '-f', 'plain.log');
  writeFileSync(join(root, 'tracked.txt'), 'edited\n');
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.ok(entryPaths(result).includes('tracked.txt'));
  assert.ok(entryPaths(result).includes('plain.log'));
  for (const name of ['sub/x.log', 'dir/y.log']) {
    assert.ok(!entryPaths(result).includes(name), name);
    assert.ok(result.indexOnlyPaths.includes(name), name);
  }
});

test('compare: an untracked nested repository with a name that is not UTF-8 is an entry only', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const name = Buffer.from([0x6e, 0xff, 0x74]);
  const target = Buffer.concat([Buffer.from(`${root}/`), name]);
  const plain = join(root, 'plain');
  mkdirSync(plain);
  git(plain, 'init', '--initial-branch=main');
  git(plain, 'commit', '--allow-empty', '-q', '-m', 'inner');
  try {
    renameSync(plain, target);
  } catch {
    t.skip('the filesystem refuses a name that is not valid UTF-8');
    return;
  }
  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.equal(result.counts.entries, 1);
  assert.equal(result.entries[0].pathBase64, name.toString('base64'));
  assert.equal(result.counts.untrackedPaths, 1);
  assert.deepEqual(result.indexOnlyPaths, []);
});

test('compare: unborn branch, conflict and case variants with ignored files', async (t) => {
  const ignore = '.effective-flow/\n*.log\n*.env\n';
  const unborn = repository(t, { commit: false, ignore });
  writeFileSync(join(unborn.root, 'forced.env'), 'forced\n');
  writeFileSync(join(unborn.root, 'loose.env'), 'loose\n');
  git(unborn.root, 'add', '-f', 'forced.env');
  const first = await ok(unborn.root, 'compare', compareInput(unborn, WORKING_TREE));
  assert.deepEqual(entryPaths(first), ['.gitignore', 'forced.env']);

  // Both sides changed an ignored tracked file: the index holds it in three stages.
  const fixture = repository(t, { ignore });
  const { root } = fixture;
  const change = (content) => {
    writeFileSync(join(root, 'both.env'), content);
    git(root, 'add', '-f', 'both.env');
    git(root, 'commit', '-q', '-m', content.trim());
  };
  change('base\n');
  git(root, 'switch', '-q', '-c', 'side');
  change('side\n');
  git(root, 'switch', '-q', 'main');
  change('main\n');
  const merge = spawnSync('git', ['-C', root, 'merge', 'side'], { env: GIT_ENV });
  assert.notEqual(merge.status, 0);
  const conflict = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(conflict.entries, [{ status: 'M', path: 'both.env' }]);
  assert.match(readFileSync(conflict.diffPath, 'utf8'), /^\+<<<<<<< HEAD$/m);
  assert.deepEqual(conflict.indexOnlyPaths, []);
  git(root, 'merge', '--abort');

  // With core.ignoreCase the rule also matches `.ENV`; an entry is still matched by its exact name.
  git(root, 'config', 'core.ignoreCase', 'true');
  git(root, 'rm', '-q', '--cached', 'both.env');
  rmSync(join(root, 'both.env'));
  writeFileSync(join(root, 'BOTH.ENV'), 'SECRET-c19e\n');
  const variant = await ok(
    root,
    'compare',
    compareInput(fixture, WORKING_TREE, { sessionId: `${SESSION}-case` }),
  );
  assert.deepEqual(variant.entries, [{ status: 'D', path: 'both.env' }]);
  assert.ok(!runText(root, variant.dir).includes('SECRET-c19e'));
});

test('compare: hostile Git configuration neither runs a command nor shrinks the scope', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = join(root, 'vendor/inner');
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '--initial-branch=main');
  git(inner, 'commit', '--allow-empty', '-q', '-m', 'inner one');
  const long = (name) =>
    Array.from({ length: 30 }, (_, index) => `${name} line ${index}`).join('\n');
  commitAll(root, 'before', {
    '.gitattributes': '*.txt diff=evil\n',
    '.gitmodules': '[submodule "inner"]\n\tpath = vendor/inner\n\turl = ./inner\n\tignore = all\n',
    'plain.txt': 'before\n',
    'old-one.txt': `${long('one')}\n`,
    'old-two.txt': `${long('two')}\n`,
  });
  const sentinel = join(root, '.effective-flow/sentinel');
  const command = join(root, '.effective-flow/evil.sh');
  writeFileSync(command, `#!/bin/sh\ntouch '${sentinel}'\necho replaced\n`, { mode: 0o755 });
  for (const [key, value] of [
    ['diff.external', command],
    ['diff.evil.command', command],
    ['diff.evil.textconv', command],
    ['diff.noprefix', 'true'],
    ['diff.mnemonicPrefix', 'true'],
    ['diff.renames', 'false'],
    ['diff.renameLimit', '1'],
    ['diff.ignoreSubmodules', 'all'],
    ['submodule.inner.ignore', 'all'],
    ['color.ui', 'always'],
  ]) {
    git(root, 'config', key, value);
  }
  // The precondition: the user's own diff does run the command.
  writeFileSync(join(root, 'plain.txt'), 'after\n');
  git(root, 'diff');
  assert.ok(existsSync(sentinel));
  rmSync(sentinel);

  for (const [name, content] of [
    ['one', `${long('one')}\nedited\n`],
    ['two', `${long('two')}\nedited\n`],
  ]) {
    rmSync(join(root, `old-${name}.txt`));
    writeFileSync(join(root, `new-${name}.txt`), content);
  }
  git(inner, 'commit', '--allow-empty', '-q', '-m', 'inner two');
  const expected = {
    'new-one.txt': { status: 'R', path: 'new-one.txt', oldPath: 'old-one.txt' },
    'new-two.txt': { status: 'R', path: 'new-two.txt', oldPath: 'old-two.txt' },
    'plain.txt': { status: 'M', path: 'plain.txt' },
    'vendor/inner': { status: 'M', path: 'vendor/inner' },
  };
  const check = (result, label) => {
    assert.deepEqual(byPath(result.entries), expected, label);
    const patch = readFileSync(result.diffPath, 'utf8');
    assert.match(patch, /^diff --git a\/plain\.txt b\/plain\.txt$/m, label);
    assert.match(patch, /^-before\n\+after$/m, label);
    assert.match(patch, /^\+Subproject commit [0-9a-f]+$/m, label);
    assert.ok(!existsSync(sentinel), `${label}: no configured command ran`);
  };
  check(await ok(root, 'compare', compareInput(fixture, WORKING_TREE)), 'working tree');
  git(root, 'add', '--all', '--force', '--', '.', ':(exclude).effective-flow');
  git(
    root,
    'update-index',
    '--cacheinfo',
    `160000,${git(inner, 'rev-parse', 'HEAD')},vendor/inner`,
  );
  git(root, 'commit', '-q', '-m', 'after');
  const head = git(root, 'rev-parse', 'HEAD');
  check(
    await ok(
      root,
      'compare',
      compareInput(fixture, { kind: 'commit', commit: head }, { sessionId: `${SESSION}-b` }),
    ),
    'commit',
  );
});

test('compare: a submodule without a commit checked out leaves the snapshot as it was', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const inner = join(root, 'vendor/inner');
  mkdirSync(inner, { recursive: true });
  git(inner, 'init', '--initial-branch=main');
  git(inner, 'commit', '--allow-empty', '-q', '-m', 'inner');
  git(root, 'add', 'vendor/inner');
  git(root, 'commit', '-q', '-m', 'gitlink');
  git(inner, 'update-ref', '-d', 'refs/heads/main');
  writeFileSync(join(root, 'tracked.txt'), 'changed\n');

  const result = await ok(root, 'compare', compareInput(fixture, WORKING_TREE));
  assert.deepEqual(result.entries, [{ status: 'M', path: 'tracked.txt' }]);
});

test('compare: a failure after the run directory was allocated leaves none behind', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  writeFileSync(join(root, 'new.txt'), 'new\n');
  const runs = join(root, '.effective-flow/runs');
  for (const [name, source] of [
    ['tree', WORKING_TREE],
    ['commit', { kind: 'commit', commit: git(root, 'rev-parse', 'HEAD') }],
  ]) {
    // `status` runs after the diff, `rev-list` after the first files were written.
    for (const failing of name === 'tree' ? ['status'] : ['status', 'rev-list']) {
      const inner = createProcessRunner();
      let allocated = 0;
      const runner = (call) => {
        if (!call.args.includes(failing)) return inner(call);
        allocated += readdirSync(runs).length;
        return Promise.resolve({ status: 1, stdout: Buffer.alloc(0), stderr: Buffer.from('boom') });
      };
      const envelope = await executeOperation('compare', compareInput(fixture, source), {
        runner,
        env: GIT_ENV,
      });
      assert.equal(envelope.ok, false);
      assert.equal(envelope.error.code, 'GIT_FAILED');
      assert.match(envelope.error.message, /boom/);
      assert.equal(allocated, 1, 'the directory existed when the call failed');
      assert.deepEqual(readdirSync(runs), [], `${name}: ${failing}`);
    }
  }
});

test('compare: a linked executionRoot supplies the content, cwd only the runtime state', async (t) => {
  const fixture = repository(t);
  const { root } = fixture;
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-diff-baseline-link-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const linked = join(container, 'linked');
  git(root, 'worktree', 'add', '-q', '-b', 'side', linked);
  const linkedHead = commitAll(linked, 'side work', { 'side.txt': 'side\n' });
  const mainHead = git(root, 'rev-parse', 'HEAD');
  const linkedIndex = git(linked, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  const options = { extraIndexes: [linkedIndex] };
  writeFileSync(join(root, 'main-only.txt'), 'main\n');
  const at = (source, name) =>
    ok(
      root,
      'compare',
      compareInput(fixture, source, {
        executionRoot: linked,
        sessionId: `${SESSION}-${name}`,
      }),
      options,
    );
  const range = await at({ kind: 'range', base: mainHead, head: linkedHead }, 'range');
  assert.deepEqual(entryPaths(range), ['side.txt']);
  assert.equal(range.currentHead, linkedHead);
  assert.equal(range.cleanAtReviewedHead, true, 'the dirty main checkout does not count');
  assert.ok(range.dir.startsWith(join(root, '.effective-flow/runs')));

  // A flag in the linked worktree's own index is read from there.
  git(linked, 'update-index', '--assume-unchanged', 'side.txt');
  writeFileSync(join(linked, 'side.txt'), 'edit\n');
  const flagged = await at({ kind: 'commit', commit: linkedHead }, 'flagged');
  assert.deepEqual([flagged.cleanAtReviewedHead, flagged.uncommittedPaths], [false, ['side.txt']]);

  writeFileSync(join(linked, 'linked-only.txt'), 'linked\n');
  const tree = await at(WORKING_TREE, 'tree');
  assert.equal(tree.baseOid, linkedHead);
  assert.deepEqual(entryPaths(tree), ['linked-only.txt', 'side.txt']);
  assert.deepEqual(tree.untrackedPaths, ['linked-only.txt']);
  assert.ok(!existsSync(join(linked, '.effective-flow')));
});
