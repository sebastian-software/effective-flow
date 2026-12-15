import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { lstat, rename as renameAsync } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'node:test';

import {
  bindSelectionManifest,
  committedRange,
  describeWorkingEndpoint,
  fastForwardUpstream,
  hiddenWorktreeChanges,
  ignoredPathsAt,
  inspectResidual,
  inventoryRepository,
  localMerge,
  localMergeCommit,
  localMergeDirect,
  nonInteractiveFetchEnv,
  parsePorcelainV2Z,
  reconcileDelivery,
  transferSelection,
  UPSTREAM_FETCH_TIMEOUT_MS,
  upstreamStatus,
  verifySourceAdvance,
  verifySourceManifest,
} from '../src/scripts/delivery-selection-core.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};

// Model a forge executor that can bind both refs atomically. The current forge adapters do not
// offer this transaction. Use Git's actual ref transaction as the qualified executor double.
test('a qualified merge executor refuses a moved head or an up-to-date but changed target', (t) => {
  const { sourceRoot: root } = createRepository(t);
  const base = git(root, 'rev-parse', 'HEAD');
  write(root, 'docs/system/specs/billing.md', 'changed spec\n');
  git(root, 'add', 'docs/system/specs/billing.md');
  git(root, 'commit', '-m', 'change spec');
  const movedBase = git(root, 'rev-parse', 'HEAD');
  git(root, 'revert', '--no-edit', movedBase);
  const candidate = git(root, 'rev-parse', 'HEAD');
  git(root, 'commit', '--allow-empty', '-m', 'new PR head');
  const movedHead = git(root, 'rev-parse', 'HEAD');
  const headRef = 'refs/heads/fixture-pr-head';
  const targetRef = 'refs/heads/fixture-target';

  assert.equal(
    git(root, 'rev-parse', `${base}^{tree}`),
    git(root, 'rev-parse', `${candidate}^{tree}`),
  );
  assert.notEqual(
    git(root, 'rev-parse', `${movedBase}^{tree}`),
    git(root, 'rev-parse', `${candidate}^{tree}`),
  );
  git(root, 'merge-base', '--is-ancestor', movedBase, candidate);

  const merge = () =>
    runGit(root, ['update-ref', '--stdin'], {
      input: `start\nverify ${headRef} ${candidate}\nupdate ${targetRef} ${candidate} ${base}\nprepare\ncommit\n`,
    });

  for (const [head, target] of [
    [movedHead, base],
    [candidate, movedBase],
  ]) {
    git(root, 'update-ref', headRef, head);
    git(root, 'update-ref', targetRef, target);
    assert.notEqual(merge().status, 0);
    assert.equal(git(root, 'rev-parse', targetRef), target);
  }
  git(root, 'update-ref', targetRef, base);
  assert.equal(merge().status, 0);
  assert.equal(git(root, 'rev-parse', targetRef), candidate);
});

function runGit(root, args, { input } = {}) {
  return spawnSync('git', ['-C', root, ...args], {
    env: GIT_ENV,
    input,
    encoding: null,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function git(root, ...args) {
  const result = runGit(root, args);
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr?.toString('utf8'));
  return result.stdout.toString('utf8').trim();
}

function processRunner({ executable, args = [], stdin, cwd }) {
  const result = spawnSync(executable, args, {
    cwd,
    env: GIT_ENV,
    input: stdin,
    encoding: null,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return {
    status: result.status,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: result.stderr ?? Buffer.alloc(0),
    error: result.error,
  };
}

function write(root, path, content) {
  const target = join(root, path);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function createRepository(t) {
  const container = mkdtempSync(join(tmpdir(), 'effective-flow-delivery-selection-'));
  const sourceRoot = join(container, 'source');
  const deliveryRoot = join(container, 'delivery');
  mkdirSync(sourceRoot);
  git(sourceRoot, 'init', '--initial-branch=main');
  write(sourceRoot, '.gitignore', 'ignored.txt\n');
  write(sourceRoot, 'partial.txt', 'base\n');
  write(sourceRoot, 'working.txt', 'base first\nmiddle\nbase last\n');
  write(sourceRoot, 'delete.txt', 'delete me\n');
  write(sourceRoot, 'gone.txt', 'delete on source\n');
  write(sourceRoot, 'rename.txt', 'rename me\n');
  write(sourceRoot, 'mode.txt', '#!/bin/sh\nexit 0\n');
  write(sourceRoot, 'file-shape', 'becomes a directory\n');
  write(sourceRoot, 'dir-shape/child.txt', 'becomes a file\n');
  symlinkSync('partial.txt', join(sourceRoot, 'link.txt'));
  git(sourceRoot, 'add', '.');
  git(sourceRoot, 'commit', '-m', 'fixture');
  git(sourceRoot, 'worktree', 'add', '-b', 'delivery', deliveryRoot, 'HEAD');
  t.after(() => rmSync(container, { recursive: true, force: true }));
  return { container, sourceRoot, deliveryRoot };
}

function repositoryIdentity(root) {
  return realpathSync(resolve(root, git(root, 'rev-parse', '--git-common-dir')));
}

function deliveryReceipt(root) {
  return {
    repositoryIdentity: repositoryIdentity(root),
    executionRoot: realpathSync(root),
    headOid: git(root, 'rev-parse', 'HEAD'),
  };
}

function sourceSnapshot(root) {
  const index = runGit(root, ['ls-files', '--stage', '-z']);
  const status = runGit(root, [
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=all',
    '--ignored=matching',
  ]);
  assert.equal(index.status, 0, index.stderr?.toString('utf8'));
  assert.equal(status.status, 0, status.stderr?.toString('utf8'));
  return {
    head: git(root, 'rev-parse', 'HEAD'),
    index: index.stdout,
    status: status.stdout,
    workingDiff: runGit(root, ['diff', '--binary']).stdout,
    stagedDiff: runGit(root, ['diff', '--cached', '--binary']).stdout,
    partial: readFileSync(join(root, 'partial.txt')),
    working: readFileSync(join(root, 'working.txt')),
  };
}

async function bind(sourceRoot, selection) {
  return await bindSelectionManifest({ sourceRoot, selection }, { runner: processRunner });
}

async function transferPayload(sourceRoot, deliveryRoot, manifest) {
  return {
    manifest,
    sourceRoot,
    deliveryRoot,
    deliveryReceipt: deliveryReceipt(deliveryRoot),
  };
}

test('selection transfers staged, working, untracked, and partial states without touching source', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, 'partial.txt', 'staged\n');
  git(sourceRoot, 'add', '--', 'partial.txt');
  write(sourceRoot, 'partial.txt', 'working after staged\n');
  write(sourceRoot, 'working.txt', 'working selected\n');
  write(sourceRoot, 'untracked.txt', 'new selected\n');
  write(sourceRoot, 'ignored.txt', 'must stay ignored\n');

  const inventory = await inventoryRepository({ root: sourceRoot }, { runner: processRunner });
  const partial = inventory.entries.find((entry) => entry.path === 'partial.txt');
  assert.equal(partial.staged, true);
  assert.equal(partial.unstaged, true);
  assert.equal(partial.partiallyStaged, true);
  assert.ok(inventory.entries.some((entry) => entry.path === 'untracked.txt' && entry.untracked));
  assert.deepEqual(inventory.ignored, ['ignored.txt']);

  const stagedPartial = await bind(sourceRoot, [{ path: 'partial.txt', state: 'staged' }]);
  const workingPartial = await bind(sourceRoot, [{ path: 'partial.txt', state: 'working' }]);
  assert.equal(stagedPartial.entries[0].selectionOrigin, 'staged');
  assert.equal(workingPartial.entries[0].selectionOrigin, 'working');
  assert.notEqual(
    stagedPartial.entries[0].selected.digest,
    workingPartial.entries[0].selected.digest,
  );

  const manifest = await bind(sourceRoot, [
    { path: 'partial.txt', state: 'staged' },
    { path: 'working.txt', state: 'working' },
    { path: 'untracked.txt', state: 'working' },
  ]);
  const before = sourceSnapshot(sourceRoot);
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);

  const preview = await transferSelection(payload, { runner: processRunner });
  assert.equal(preview.applied, false);
  assert.deepEqual(
    preview.actions.map(({ path, action, strategy }) => ({ path, action, strategy })),
    [
      { path: 'partial.txt', action: 'write', strategy: 'direct' },
      { path: 'working.txt', action: 'write', strategy: 'direct' },
      { path: 'untracked.txt', action: 'write', strategy: 'direct' },
    ],
  );
  assert.doesNotMatch(
    JSON.stringify(preview),
    /working selected|new selected|working after staged/,
  );

  const applied = await transferSelection(payload, { runner: processRunner, apply: true });
  assert.equal(applied.applied, true);
  assert.equal(applied.reconciliation.exact, true);
  assert.equal(readFileSync(join(deliveryRoot, 'partial.txt'), 'utf8'), 'staged\n');
  assert.equal(readFileSync(join(deliveryRoot, 'working.txt'), 'utf8'), 'working selected\n');
  assert.equal(readFileSync(join(deliveryRoot, 'untracked.txt'), 'utf8'), 'new selected\n');
  assert.deepEqual(sourceSnapshot(sourceRoot), before);

  write(deliveryRoot, 'extra.txt', 'validation side effect\n');
  const mismatch = await reconcileDelivery(
    { manifest, sourceRoot, deliveryRoot },
    { runner: processRunner },
  );
  assert.equal(mismatch.exact, false);
  assert.deepEqual(mismatch.mismatches.extra, ['extra.txt']);
});

test('selection preserves renames, deletions, executable modes, and tracked symlink blobs', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  renameSync(join(sourceRoot, 'rename.txt'), join(sourceRoot, 'renamed.txt'));
  unlinkSync(join(sourceRoot, 'delete.txt'));
  chmodSync(join(sourceRoot, 'mode.txt'), 0o755);
  unlinkSync(join(sourceRoot, 'link.txt'));
  symlinkSync('working.txt', join(sourceRoot, 'link.txt'));
  git(
    sourceRoot,
    'add',
    '-A',
    '--',
    'rename.txt',
    'renamed.txt',
    'delete.txt',
    'mode.txt',
    'link.txt',
  );

  const manifest = await bind(sourceRoot, [
    { path: 'renamed.txt', state: 'staged' },
    { path: 'delete.txt', state: 'staged' },
    { path: 'mode.txt', state: 'staged' },
    { path: 'link.txt', state: 'staged' },
  ]);
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);
  const result = await transferSelection(payload, { runner: processRunner, apply: true });

  assert.equal(result.reconciliation.exact, true);
  assert.equal(readFileSync(join(deliveryRoot, 'renamed.txt'), 'utf8'), 'rename me\n');
  assert.equal(
    runGit(deliveryRoot, ['status', '--short']).stdout.toString('utf8').includes('rename.txt'),
    true,
  );
  assert.equal(runGit(deliveryRoot, ['ls-files', '--error-unmatch', 'delete.txt']).status, 0);
  assert.equal(existsSync(join(deliveryRoot, 'delete.txt')), false);
  assert.equal(
    runGit(deliveryRoot, ['diff', '--name-status'])
      .stdout.toString('utf8')
      .includes('D\tdelete.txt'),
    true,
  );
  assert.equal(
    git(deliveryRoot, 'diff', '--summary').includes('mode change 100644 => 100755 mode.txt'),
    true,
  );
  assert.equal(readlinkSync(join(deliveryRoot, 'link.txt')), 'working.txt');
});

test('mixed staged modification and working rename bind to their actual endpoints', async (t) => {
  const { sourceRoot } = createRepository(t);
  git(sourceRoot, 'config', 'status.renames', 'true');
  write(sourceRoot, 'rename.txt', 'staged before working rename\n');
  git(sourceRoot, 'add', '--', 'rename.txt');
  const stagedOid = git(sourceRoot, 'rev-parse', ':rename.txt');
  renameSync(join(sourceRoot, 'rename.txt'), join(sourceRoot, 'renamed.txt'));
  // Intent-to-add exposes the destination to Git's worktree rename detection without staging it.
  git(sourceRoot, 'add', '--intent-to-add', '--', 'renamed.txt');

  const inventory = await inventoryRepository({ root: sourceRoot }, { runner: processRunner });
  const stagedModification = inventory.entries.find((entry) => entry.path === 'rename.txt');
  assert.equal(stagedModification.kind, 'ordinary');
  assert.equal(stagedModification.indexStatus, 'M');
  assert.equal(stagedModification.worktreeStatus, '.');
  const workingRename = inventory.entries.find((entry) => entry.path === 'renamed.txt');
  assert.equal(workingRename.kind, 'rename');
  assert.equal(workingRename.indexStatus, '.');
  assert.equal(workingRename.worktreeStatus, 'R');
  assert.equal(workingRename.renameFrom, 'rename.txt');

  const staged = await bind(sourceRoot, [{ path: 'rename.txt', state: 'staged' }]);
  assert.equal(staged.entries[0].path, 'rename.txt');
  assert.equal(staged.entries[0].renameFrom, null);
  assert.equal(staged.entries[0].selected.kind, 'blob');
  assert.equal(staged.entries[0].selected.oid, stagedOid);

  const working = await bind(sourceRoot, [{ path: 'renamed.txt', state: 'working' }]);
  assert.equal(working.entries[0].path, 'renamed.txt');
  assert.equal(working.entries[0].renameFrom, 'rename.txt');

  await assert.rejects(
    bind(sourceRoot, [{ path: 'renamed.txt', state: 'staged' }]),
    (error) => error.code === 'INVALID_PATH',
  );

  const [headMode, , headOid] = git(sourceRoot, 'ls-tree', 'HEAD', '--', 'rename.txt').split(/\s+/);
  const [indexMode, stagedIndexOid] = git(
    sourceRoot,
    'ls-files',
    '--stage',
    '--',
    'rename.txt',
  ).split(/\s+/);
  const aggregateStatus = Buffer.from(
    `2 MR N... ${headMode} ${indexMode} ${indexMode} ${headOid} ${stagedIndexOid} R100 renamed.txt\0rename.txt\0`,
  );
  const porcelainArgs = [
    '-C',
    sourceRoot,
    'status',
    '--porcelain=v2',
    '-z',
    '--untracked-files=all',
    '--ignored=matching',
  ];
  const aggregateRunner = (call) => {
    if (
      call.executable === 'git' &&
      call.args.length === porcelainArgs.length &&
      call.args.every((arg, index) => arg === porcelainArgs[index])
    ) {
      return {
        status: 0,
        stdout: aggregateStatus,
        stderr: Buffer.alloc(0),
        error: undefined,
      };
    }
    return processRunner(call);
  };
  const aggregateBind = async (selection) =>
    await bindSelectionManifest({ sourceRoot, selection }, { runner: aggregateRunner });

  const aggregateStaged = await aggregateBind([{ path: 'rename.txt', state: 'staged' }]);
  assert.equal(aggregateStaged.entries[0].inventory.kind, 'ordinary');
  assert.equal(aggregateStaged.entries[0].path, 'rename.txt');
  assert.equal(aggregateStaged.entries[0].renameFrom, null);
  assert.equal(aggregateStaged.entries[0].selected.oid, stagedIndexOid);

  const aggregateWorking = await aggregateBind([{ path: 'renamed.txt', state: 'working' }]);
  assert.equal(aggregateWorking.entries[0].inventory.kind, 'rename');
  assert.equal(aggregateWorking.entries[0].path, 'renamed.txt');
  assert.equal(aggregateWorking.entries[0].renameFrom, 'rename.txt');

  await assert.rejects(
    aggregateBind([{ path: 'renamed.txt', state: 'staged' }]),
    (error) => error.code === 'INVALID_PATH',
  );
});

test('ignored paths and untracked symlinks fail closed', async (t) => {
  const { sourceRoot } = createRepository(t);
  write(sourceRoot, 'ignored.txt', 'ignored\n');
  symlinkSync('working.txt', join(sourceRoot, 'untracked-link'));

  await assert.rejects(
    bind(sourceRoot, [{ path: 'ignored.txt', state: 'working' }]),
    (error) => error.code === 'IGNORED_PATH',
  );
  await assert.rejects(
    bind(sourceRoot, [{ path: 'untracked-link', state: 'working' }]),
    (error) => error.code === 'UNSUPPORTED_PATH',
  );
});

test('source drift is observable and blocks transfer after confirmation', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, 'working.txt', 'confirmed\n');
  const manifest = await bind(sourceRoot, [{ path: 'working.txt', state: 'working' }]);
  write(sourceRoot, 'working.txt', 'drifted\n');

  const verification = await verifySourceManifest(
    { manifest, sourceRoot },
    { runner: processRunner },
  );
  assert.equal(verification.exact, false);
  assert.deepEqual(
    verification.drift.map(({ kind }) => kind),
    ['selected-state'],
  );

  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);
  await assert.rejects(
    transferSelection(payload, { runner: processRunner, apply: true }),
    (error) => error.code === 'SOURCE_DRIFT',
  );
  assert.equal(git(deliveryRoot, 'status', '--porcelain'), '');
});

test('refreshed base drift uses a deterministic three-way merge when edits do not overlap', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, 'working.txt', 'selected first\nmiddle\nbase last\n');
  git(sourceRoot, 'show', 'HEAD:working.txt');
  const manifest = await bind(sourceRoot, [{ path: 'working.txt', state: 'working' }]);

  write(deliveryRoot, 'working.txt', 'base first\nmiddle\nrefreshed last\n');
  git(deliveryRoot, 'add', '--', 'working.txt');
  git(deliveryRoot, 'commit', '-m', 'refresh base');
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);
  const preview = await transferSelection(payload, { runner: processRunner });
  assert.equal(preview.actions[0].strategy, 'three-way');

  const applied = await transferSelection(payload, { runner: processRunner, apply: true });
  assert.equal(applied.reconciliation.exact, true);
  assert.equal(
    readFileSync(join(deliveryRoot, 'working.txt'), 'utf8'),
    'selected first\nmiddle\nrefreshed last\n',
  );
});

test('overlapping refreshed-base edits report a transfer conflict without mutation', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, 'working.txt', 'selected\n');
  const manifest = await bind(sourceRoot, [{ path: 'working.txt', state: 'working' }]);

  write(deliveryRoot, 'working.txt', 'refreshed\n');
  git(deliveryRoot, 'add', '--', 'working.txt');
  git(deliveryRoot, 'commit', '-m', 'refresh base');
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);

  await assert.rejects(
    transferSelection(payload, { runner: processRunner, apply: true }),
    (error) => error.code === 'TRANSFER_CONFLICT',
  );
  assert.equal(readFileSync(join(deliveryRoot, 'working.txt'), 'utf8'), 'refreshed\n');
  assert.equal(git(deliveryRoot, 'status', '--porcelain'), '');
});

test('delivery receipt and clean-checkout guards reject stale or dirty targets', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, 'working.txt', 'selected\n');
  const manifest = await bind(sourceRoot, [{ path: 'working.txt', state: 'working' }]);
  const receipt = deliveryReceipt(deliveryRoot);
  const payload = { manifest, sourceRoot, deliveryRoot, deliveryReceipt: receipt };

  write(deliveryRoot, 'dirty.txt', 'dirty\n');
  await assert.rejects(
    transferSelection(payload, { runner: processRunner }),
    (error) => error.code === 'UNSAFE_DELIVERY_CHECKOUT',
  );
  unlinkSync(join(deliveryRoot, 'dirty.txt'));

  write(deliveryRoot, 'base-only.txt', 'new head\n');
  git(deliveryRoot, 'add', '--', 'base-only.txt');
  git(deliveryRoot, 'commit', '-m', 'move head');
  await assert.rejects(
    transferSelection(payload, { runner: processRunner }),
    (error) => error.code === 'UNSAFE_DELIVERY_CHECKOUT',
  );
});

test('selection replaces a tracked file with selected child paths without touching source', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  unlinkSync(join(sourceRoot, 'file-shape'));
  write(sourceRoot, 'file-shape/child.txt', 'selected child\n');
  const manifest = await bind(sourceRoot, [
    { path: 'file-shape/child.txt', state: 'working' },
    { path: 'file-shape', state: 'working' },
  ]);
  assert.equal(manifest.entries[1].selected.kind, 'tombstone');
  const before = sourceSnapshot(sourceRoot);
  const selectedChild = readFileSync(join(sourceRoot, 'file-shape/child.txt'));

  const result = await transferSelection(
    await transferPayload(sourceRoot, deliveryRoot, manifest),
    { runner: processRunner, apply: true },
  );

  assert.equal(result.reconciliation.exact, true);
  assert.equal(
    readFileSync(join(deliveryRoot, 'file-shape/child.txt'), 'utf8'),
    'selected child\n',
  );
  assert.deepEqual(sourceSnapshot(sourceRoot), before);
  assert.deepEqual(readFileSync(join(sourceRoot, 'file-shape/child.txt')), selectedChild);
});

test('selection replaces a tracked directory shape with a file without touching source', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  rmSync(join(sourceRoot, 'dir-shape'), { recursive: true });
  write(sourceRoot, 'dir-shape', 'selected replacement\n');
  const manifest = await bind(sourceRoot, [
    { path: 'dir-shape', state: 'working' },
    { path: 'dir-shape/child.txt', state: 'working' },
  ]);
  assert.equal(manifest.entries[0].sourceHead.to.oid, null);
  assert.equal(manifest.entries[1].selected.kind, 'tombstone');
  const before = sourceSnapshot(sourceRoot);
  const selectedFile = readFileSync(join(sourceRoot, 'dir-shape'));

  const result = await transferSelection(
    await transferPayload(sourceRoot, deliveryRoot, manifest),
    { runner: processRunner, apply: true },
  );

  assert.equal(result.reconciliation.exact, true);
  assert.equal(readFileSync(join(deliveryRoot, 'dir-shape'), 'utf8'), 'selected replacement\n');
  assert.equal(existsSync(join(deliveryRoot, 'dir-shape/child.txt')), false);
  assert.deepEqual(sourceSnapshot(sourceRoot), before);
  assert.deepEqual(readFileSync(join(sourceRoot, 'dir-shape')), selectedFile);
});

test('directory-to-file selection conflicts with an added refreshed-base descendant before mutation', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  rmSync(join(sourceRoot, 'dir-shape'), { recursive: true });
  write(sourceRoot, 'dir-shape', 'selected replacement\n');
  const manifest = await bind(sourceRoot, [
    { path: 'dir-shape', state: 'working' },
    { path: 'dir-shape/child.txt', state: 'working' },
  ]);

  write(deliveryRoot, 'dir-shape/refreshed.txt', 'refreshed base\n');
  git(deliveryRoot, 'add', '--', 'dir-shape/refreshed.txt');
  git(deliveryRoot, 'commit', '-m', 'add refreshed descendant');
  const before = sourceSnapshot(sourceRoot);
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);

  await assert.rejects(
    transferSelection(payload, { runner: processRunner, apply: true }),
    (error) => error.code === 'TRANSFER_CONFLICT',
  );
  assert.equal(readFileSync(join(deliveryRoot, 'dir-shape/child.txt'), 'utf8'), 'becomes a file\n');
  assert.equal(
    readFileSync(join(deliveryRoot, 'dir-shape/refreshed.txt'), 'utf8'),
    'refreshed base\n',
  );
  assert.equal(git(deliveryRoot, 'status', '--porcelain'), '');
  assert.deepEqual(sourceSnapshot(sourceRoot), before);
});

test('already-applied tombstone never owns an ignored delivery artifact', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  unlinkSync(join(sourceRoot, 'gone.txt'));
  write(sourceRoot, 'working.txt', 'active selected write\n');
  const manifest = await bind(sourceRoot, [
    { path: 'gone.txt', state: 'working' },
    { path: 'working.txt', state: 'working' },
  ]);
  const sourceBefore = sourceSnapshot(sourceRoot);

  unlinkSync(join(deliveryRoot, 'gone.txt'));
  write(deliveryRoot, '.gitignore', 'ignored.txt\ngone.txt\n');
  git(deliveryRoot, 'add', '-A', '--', '.gitignore', 'gone.txt');
  git(deliveryRoot, 'commit', '-m', 'delete and ignore selected path');
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);
  const preview = await transferSelection(payload, { runner: processRunner });
  assert.deepEqual(
    preview.actions.map(({ path, action, strategy }) => ({ path, action, strategy })),
    [
      { path: 'gone.txt', action: 'unchanged', strategy: 'already-applied' },
      { path: 'working.txt', action: 'write', strategy: 'direct' },
    ],
  );

  write(deliveryRoot, 'gone.txt', 'ignored setup artifact\n');
  for (const apply of [false, true]) {
    await assert.rejects(
      transferSelection(payload, { runner: processRunner, ...(apply ? { apply: true } : {}) }),
      (error) => error.code === 'TRANSFER_CONFLICT',
    );
    assert.equal(readFileSync(join(deliveryRoot, 'gone.txt'), 'utf8'), 'ignored setup artifact\n');
    assert.equal(
      readFileSync(join(deliveryRoot, 'working.txt'), 'utf8'),
      'base first\nmiddle\nbase last\n',
    );
  }
  assert.equal(git(deliveryRoot, 'status', '--porcelain'), '');
  assert.deepEqual(sourceSnapshot(sourceRoot), sourceBefore);
});

test('fully already-applied file-to-directory selection reconciles as exact file endpoints', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  unlinkSync(join(sourceRoot, 'file-shape'));
  write(sourceRoot, 'file-shape/child.txt', 'already applied child\n');
  const manifest = await bind(sourceRoot, [
    { path: 'file-shape/child.txt', state: 'working' },
    { path: 'file-shape', state: 'working' },
  ]);
  const sourceBefore = sourceSnapshot(sourceRoot);

  unlinkSync(join(deliveryRoot, 'file-shape'));
  write(deliveryRoot, 'file-shape/child.txt', 'already applied child\n');
  git(deliveryRoot, 'add', '-A', '--', 'file-shape', 'file-shape/child.txt');
  git(deliveryRoot, 'commit', '-m', 'apply file to directory shape');
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);

  const preview = await transferSelection(payload, { runner: processRunner });
  assert.deepEqual(
    preview.actions.map(({ path, action, strategy }) => ({ path, action, strategy })),
    [
      { path: 'file-shape/child.txt', action: 'unchanged', strategy: 'already-applied' },
      { path: 'file-shape', action: 'unchanged', strategy: 'already-applied' },
    ],
  );
  const applied = await transferSelection(payload, { runner: processRunner, apply: true });
  assert.equal(applied.reconciliation.exact, true);
  const reconciled = await reconcileDelivery(
    { manifest, sourceRoot, deliveryRoot },
    { runner: processRunner },
  );
  assert.equal(reconciled.exact, true);
  assert.equal(git(deliveryRoot, 'status', '--porcelain'), '');
  assert.deepEqual(sourceSnapshot(sourceRoot), sourceBefore);
});

test('mixed already-applied file-to-directory selection reconciles after an active write', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  unlinkSync(join(sourceRoot, 'file-shape'));
  write(sourceRoot, 'file-shape/child.txt', 'already applied child\n');
  write(sourceRoot, 'working.txt', 'mixed active write\n');
  const manifest = await bind(sourceRoot, [
    { path: 'file-shape/child.txt', state: 'working' },
    { path: 'file-shape', state: 'working' },
    { path: 'working.txt', state: 'working' },
  ]);
  const sourceBefore = sourceSnapshot(sourceRoot);

  unlinkSync(join(deliveryRoot, 'file-shape'));
  write(deliveryRoot, 'file-shape/child.txt', 'already applied child\n');
  git(deliveryRoot, 'add', '-A', '--', 'file-shape', 'file-shape/child.txt');
  git(deliveryRoot, 'commit', '-m', 'apply file to directory shape');
  const payload = await transferPayload(sourceRoot, deliveryRoot, manifest);

  const preview = await transferSelection(payload, { runner: processRunner });
  assert.deepEqual(
    preview.actions.map(({ path, action, strategy }) => ({ path, action, strategy })),
    [
      { path: 'file-shape/child.txt', action: 'unchanged', strategy: 'already-applied' },
      { path: 'file-shape', action: 'unchanged', strategy: 'already-applied' },
      { path: 'working.txt', action: 'write', strategy: 'direct' },
    ],
  );
  const applied = await transferSelection(payload, { runner: processRunner, apply: true });
  assert.equal(applied.reconciliation.exact, true);
  assert.equal(readFileSync(join(deliveryRoot, 'working.txt'), 'utf8'), 'mixed active write\n');
  const reconciled = await reconcileDelivery(
    { manifest, sourceRoot, deliveryRoot },
    { runner: processRunner },
  );
  assert.equal(reconciled.exact, true);
  assert.deepEqual(sourceSnapshot(sourceRoot), sourceBefore);
});

// Invariant (`inspectResidual` atHead is byte-exact): an endpoint counts as at HEAD only when its
// working bytes are exactly what a checkout of HEAD's blob writes there, eol attributes included,
// and never while its index entry carries the skip-worktree or assume-unchanged bit. Such a hidden
// endpoint is in `content` even when it holds its descriptor, since `git status` never compares it.
test('inspectResidual counts only byte-exact HEAD endpoints as atHead and hides none', async (t) => {
  const { deliveryRoot } = createRepository(t);
  write(deliveryRoot, '.gitattributes', 'crlf.txt text eol=crlf\n');
  write(deliveryRoot, 'crlf.txt', 'one\r\ntwo\r\n');
  git(deliveryRoot, 'add', '--', '.gitattributes', 'crlf.txt');
  git(deliveryRoot, 'commit', '-m', 'eol fixture');
  const changed = {
    path: 'partial.txt',
    kind: 'blob',
    mode: '100644',
    digest: '0'.repeat(64),
    oid: '0'.repeat(40),
  };
  const filtered = { ...changed, path: 'crlf.txt' };
  const inspect = async (endpoints) =>
    await inspectResidual({ deliveryRoot, endpoints }, { runner: processRunner });

  // At HEAD: a plain file and a filtered one whose CRLF bytes differ from the LF blob.
  const clean = await inspect([changed, filtered]);
  assert.deepEqual(clean.dirty, []);
  assert.deepEqual(clean.content, ['crlf.txt', 'partial.txt']);
  assert.deepEqual(clean.atHead, ['crlf.txt', 'partial.txt']);

  // Newer bytes hidden from `git status` by either bit: not at HEAD, still in `content`.
  for (const flag of ['--skip-worktree', '--assume-unchanged']) {
    git(deliveryRoot, 'update-index', flag, '--', 'partial.txt');
    write(deliveryRoot, 'partial.txt', 'newer\n');
    const hidden = await inspect([changed, filtered]);
    assert.deepEqual(hidden.dirty, [], flag);
    assert.deepEqual(hidden.content, ['crlf.txt', 'partial.txt'], flag);
    assert.deepEqual(hidden.atHead, ['crlf.txt'], flag);
    // Holding its descriptor does not take a hidden endpoint out of `content`.
    const held = await describeWorkingEndpoint(deliveryRoot, 'partial.txt', {
      runner: processRunner,
    });
    assert.deepEqual((await inspect([held])).content, ['partial.txt'], flag);
    git(deliveryRoot, 'update-index', flag.replace('--', '--no-'), '--', 'partial.txt');
    git(deliveryRoot, 'checkout', '--', 'partial.txt');
  }
});

// Invariant (`hiddenWorktreeChanges` compares content, worktree-wide): every index entry carrying
// the skip-worktree or assume-unchanged bit is checked, selected or not, and only one whose working
// tree holds bytes neither its index blob nor HEAD's blob checks out there is listed. An absent
// entry (sparse checkout), a directory in its place, the index or HEAD bytes (eol attributes
// applied), a changed mode alone, and a symbolic link's own target pass; an unflagged edit is left
// to `git status`.
test('hiddenWorktreeChanges lists only hidden entries whose bytes neither index nor HEAD hold', async (t) => {
  const { deliveryRoot } = createRepository(t);
  write(deliveryRoot, '.gitattributes', 'crlf.txt text eol=crlf\n');
  write(deliveryRoot, 'crlf.txt', 'one\r\ntwo\r\n');
  git(deliveryRoot, 'add', '--', '.gitattributes', 'crlf.txt');
  git(deliveryRoot, 'commit', '-m', 'eol fixture');
  const hidden = async () =>
    await hiddenWorktreeChanges({ root: deliveryRoot }, { runner: processRunner });
  assert.deepEqual(await hidden(), []);

  git(deliveryRoot, 'update-index', '--skip-worktree', '--', 'delete.txt', 'dir-shape/child.txt');
  git(deliveryRoot, 'update-index', '--assume-unchanged', '--', 'crlf.txt', 'link.txt', 'gone.txt');
  git(deliveryRoot, 'update-index', '--skip-worktree', '--', 'mode.txt', 'rename.txt');
  rmSync(join(deliveryRoot, 'delete.txt'));
  rmSync(join(deliveryRoot, 'dir-shape'), { recursive: true });
  mkdirSync(join(deliveryRoot, 'dir-shape', 'child.txt'), { recursive: true });
  chmodSync(join(deliveryRoot, 'mode.txt'), 0o755);
  // `rename.txt` stages newer bytes and keeps them in the working tree; `gone.txt` stages them and
  // keeps HEAD's bytes in the working tree: each holds its index or HEAD bytes.
  write(deliveryRoot, 'rename.txt', 'staged\n');
  git(deliveryRoot, 'update-index', '--no-skip-worktree', '--', 'rename.txt');
  git(deliveryRoot, 'add', '--', 'rename.txt');
  git(deliveryRoot, 'update-index', '--skip-worktree', '--', 'rename.txt');
  const goneBlob = runGit(deliveryRoot, ['hash-object', '-w', '--stdin', '--path=gone.txt'], {
    input: 'staged gone\n',
  })
    .stdout.toString('utf8')
    .trim();
  git(deliveryRoot, 'update-index', '--cacheinfo', `100644,${goneBlob},gone.txt`);
  git(deliveryRoot, 'update-index', '--assume-unchanged', '--', 'gone.txt');
  write(deliveryRoot, 'working.txt', 'unflagged edit\n');
  assert.deepEqual(await hidden(), [], 'held bytes, absent paths and unflagged edits pass');

  write(deliveryRoot, 'crlf.txt', 'one\ntwo\n');
  write(deliveryRoot, 'rename.txt', 'newer than index and HEAD\n');
  write(deliveryRoot, 'gone.txt', 'newer than index and HEAD\n');
  rmSync(join(deliveryRoot, 'link.txt'));
  symlinkSync('working.txt', join(deliveryRoot, 'link.txt'));
  assert.deepEqual(await hidden(), ['crlf.txt', 'gone.txt', 'link.txt', 'rename.txt']);
});

// Invariant (ignored bytes in place of a path): a directory standing at a path, or a file standing
// in place of one of its parent directories, reads as the path's absence, and `git status` lists
// neither when it is ignored. `ignoredPathsAt` lists a path whose place holds an ignored file (the
// path itself, below a directory there, or a file in place of a parent), and
// `hiddenWorktreeChanges` lists a skip-worktree or assume-unchanged entry replaced that way. An
// empty directory, a visible untracked file below one (left to `git status`) and a path with
// nothing in its place pass.
test('ignoredPathsAt and hiddenWorktreeChanges see ignored bytes below or above a path', async (t) => {
  const { sourceRoot, deliveryRoot } = createRepository(t);
  write(sourceRoot, '.git/info/exclude', '*.scratch\n/dir-shape\n');
  const ignored = async (paths) =>
    await ignoredPathsAt({ root: deliveryRoot, paths }, { runner: processRunner });
  const hidden = async () =>
    await hiddenWorktreeChanges({ root: deliveryRoot }, { runner: processRunner });
  const paths = ['partial.txt', 'dir-shape/child.txt', 'loose.scratch', 'missing/deep.txt'];
  git(deliveryRoot, 'update-index', '--skip-worktree', '--', 'partial.txt');
  git(deliveryRoot, 'update-index', '--assume-unchanged', '--', 'dir-shape/child.txt');
  rmSync(join(deliveryRoot, 'partial.txt'));
  mkdirSync(join(deliveryRoot, 'partial.txt'));
  rmSync(join(deliveryRoot, 'dir-shape'), { recursive: true });
  assert.deepEqual(await ignored(paths), [], 'an empty directory and nothing in place pass');
  assert.deepEqual(await hidden(), []);
  write(deliveryRoot, 'partial.txt/visible.txt', 'listed by git status\n');
  assert.deepEqual(await ignored(paths), []);
  assert.deepEqual(await hidden(), []);
  rmSync(join(deliveryRoot, 'partial.txt', 'visible.txt'));

  write(deliveryRoot, 'partial.txt/nested/only.scratch', 'moved bytes\n');
  write(deliveryRoot, 'dir-shape', 'a file in place of the parent\n');
  write(deliveryRoot, 'loose.scratch', 'ignored at the path itself\n');
  assert.equal(git(deliveryRoot, 'status', '--porcelain', '--untracked-files=all'), '');
  assert.deepEqual(await ignored(paths), ['dir-shape/child.txt', 'loose.scratch', 'partial.txt']);
  assert.deepEqual(await hidden(), ['dir-shape/child.txt', 'partial.txt']);
});

// Invariant (source re-check, selected bytes last): for a working rename, `verifySourceManifest`
// runs every source Git read of the entry (the rename source's index entry and HEAD, the ignore
// check of the destination, the destination's index entry and HEAD) before it reads the
// destination's bytes, so the destination deleted or replaced during any of those reads is
// `selected-state` drift, never passed on an earlier read of it; an unchanged rename stays exact.
test('verifySourceManifest reads a working rename destination after every source Git read', async (t) => {
  const { sourceRoot } = createRepository(t);
  git(sourceRoot, 'config', 'status.renames', 'true');
  renameSync(join(sourceRoot, 'rename.txt'), join(sourceRoot, 'renamed.txt'));
  git(sourceRoot, 'add', '--intent-to-add', '--', 'renamed.txt');
  const manifest = await bind(sourceRoot, [{ path: 'renamed.txt', state: 'working' }]);
  assert.equal(manifest.entries[0].renameFrom, 'rename.txt');
  const bytes = readFileSync(join(sourceRoot, 'renamed.txt'));
  let gitReads = 0;
  let renameSourceReads = 0;
  const counting = (call) => {
    gitReads += 1;
    if (call.args.includes(':(literal)rename.txt')) renameSourceReads += 1;
    return processRunner(call);
  };
  assert.deepEqual(await verifySourceManifest({ manifest, sourceRoot }, { runner: counting }), {
    exact: true,
    drift: [],
  });
  assert.ok(
    renameSourceReads >= 2,
    `index and HEAD reads of the rename source: ${renameSourceReads}`,
  );
  const mutations = {
    deleted: () => rmSync(join(sourceRoot, 'renamed.txt')),
    replaced: () => write(sourceRoot, 'renamed.txt', 'replaced during a Git read\n'),
  };
  for (const [label, mutate] of Object.entries(mutations)) {
    for (let read = 1; read <= gitReads; read += 1) {
      write(sourceRoot, 'renamed.txt', bytes);
      let seen = 0;
      const racing = (call) => {
        seen += 1;
        if (seen === read) mutate();
        return processRunner(call);
      };
      const verification = await verifySourceManifest({ manifest, sourceRoot }, { runner: racing });
      assert.equal(verification.exact, false, `${label} during Git read ${read} of ${gitReads}`);
      assert.deepEqual(
        verification.drift.map(({ kind, path }) => [kind, path]),
        [['selected-state', 'renamed.txt']],
        `${label} during Git read ${read} of ${gitReads}`,
      );
    }
  }
});

// Invariant (staged source stable across its blob read): a staged entry is read again after
// `cat-file` returns, so a path restaged while its blob is read is never accepted on the blob the
// index no longer names: verification reports `selected-state` drift without an actual state and
// a selection being bound fails closed with SOURCE_DRIFT.
test('a staged source restaged during its blob read is drift, never an exact source', async (t) => {
  const { sourceRoot } = createRepository(t);
  write(sourceRoot, 'partial.txt', 'staged\n');
  git(sourceRoot, 'add', '--', 'partial.txt');
  const selection = [{ path: 'partial.txt', state: 'staged' }];
  const manifest = await bind(sourceRoot, selection);
  assert.deepEqual(
    await verifySourceManifest({ manifest, sourceRoot }, { runner: processRunner }),
    { exact: true, drift: [] },
  );
  const restaging = () => {
    let restaged = false;
    return (call) => {
      const result = processRunner(call);
      if (!restaged && call.args.includes('cat-file')) {
        restaged = true;
        write(sourceRoot, 'partial.txt', 'restaged during cat-file\n');
        git(sourceRoot, 'add', '--', 'partial.txt');
      }
      return result;
    };
  };
  const verification = await verifySourceManifest(
    { manifest, sourceRoot },
    { runner: restaging() },
  );
  assert.equal(verification.exact, false);
  assert.deepEqual(verification.drift, [
    {
      kind: 'selected-state',
      path: 'partial.txt',
      expected: manifest.entries[0].selected,
      actual: null,
    },
  ]);

  write(sourceRoot, 'partial.txt', 'staged\n');
  git(sourceRoot, 'add', '--', 'partial.txt');
  await assert.rejects(
    bindSelectionManifest({ sourceRoot, selection }, { runner: restaging() }),
    (error) => error.code === 'SOURCE_DRIFT',
  );
});

// --- Pre-selection upstream status and fast-forward ---
//
// These fixtures run with no global or XDG Git configuration, so a developer's global
// `core.hooksPath`, excludes file, or `pull.rebase` cannot leak into the source checkout under test.

const UPSTREAM_GIT_ENV = {
  ...GIT_ENV,
  GIT_CONFIG_GLOBAL: '/dev/null',
  XDG_CONFIG_HOME: join(tmpdir(), 'effective-flow-upstream-no-xdg-config'),
};

// Asynchronous like the shipped CLI runner: the fast-forward merge call chains on the promise.
async function upstreamRunner({ executable, args = [], stdin, cwd, env, timeout }) {
  const result = spawnSync(executable, args, {
    cwd,
    env: env === undefined ? UPSTREAM_GIT_ENV : { ...UPSTREAM_GIT_ENV, ...env },
    input: stdin,
    timeout,
    encoding: null,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  return {
    status: result.status,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: result.stderr ?? Buffer.alloc(0),
    error: result.error,
  };
}

function ugit(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], {
    env: UPSTREAM_GIT_ENV,
    encoding: null,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  assert.equal(result.error, undefined, result.error?.message);
  assert.equal(result.status, 0, result.stderr?.toString('utf8'));
  return result.stdout.toString('utf8').trim();
}

function configureClone(root) {
  ugit(root, 'config', 'user.name', 'Effective Flow Test');
  ugit(root, 'config', 'user.email', 'effective-flow@example.invalid');
  ugit(root, 'config', 'core.hooksPath', join(root, '.git', 'hooks'));
}

// A bare remote plus two clones: `seed` publishes upstream commits, `local` is the source checkout.
function createUpstreamFixture(t) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-upstream-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const remote = join(container, 'remote.git');
  const seed = join(container, 'seed');
  const local = join(container, 'local');
  mkdirSync(remote);
  ugit(remote, 'init', '--bare', '--initial-branch=main');
  mkdirSync(seed);
  ugit(seed, 'init', '--initial-branch=main');
  configureClone(seed);
  ugit(seed, 'remote', 'add', 'origin', remote);
  write(seed, '.gitignore', '*.log\nignored-dir/\n');
  write(seed, 'shared.txt', 'shared base\n');
  write(seed, 'staged.txt', 'staged base\n');
  write(seed, 'working.txt', 'working base\n');
  write(seed, 'old.txt', 'rename source\n');
  ugit(seed, 'add', '.');
  ugit(seed, 'commit', '-m', 'seed');
  ugit(seed, 'push', '-u', 'origin', 'main');
  ugit(container, 'clone', '--quiet', remote, local);
  configureClone(local);
  return { container, remote, seed, local };
}

// Publishes one upstream commit from `seed` and returns its object id. A change that stages its
// own index entries returns `'staged'`, so `add -A` cannot undo an entry with no worktree file.
function publish(seed, message, change) {
  if (change(seed) !== 'staged') ugit(seed, 'add', '-A');
  ugit(seed, 'commit', '-m', message);
  ugit(seed, 'push', '--quiet', 'origin', 'HEAD');
  return ugit(seed, 'rev-parse', 'HEAD');
}

function localCommit(root, relativePath, content) {
  write(root, relativePath, content);
  ugit(root, 'add', '--', relativePath);
  ugit(root, 'commit', '-m', `local ${relativePath}`);
  return ugit(root, 'rev-parse', 'HEAD');
}

// The status helper pins an empty inherited environment so a developer's own GIT_SSH_COMMAND,
// GIT_SSH, or GIT_SSH_VARIANT cannot change the fetch environment under test.
async function status(root, fetch = true, runner = upstreamRunner, env = {}) {
  return await upstreamStatus({ root, fetch }, { runner, env });
}

const IDLE_FETCH = { attempted: false, ok: null, stale: null, error: null, skipped: null };
const FETCHED = { attempted: true, ok: true, stale: false, error: null, skipped: null };

function fastForwardPayload(root, result) {
  return {
    root,
    expectedBranch: result.branch,
    expectedHeadOid: result.headOid,
    expectedUpstreamOid: result.upstreamOid,
  };
}

async function rejection(promise) {
  try {
    await promise;
  } catch (error) {
    return error;
  }
  assert.fail('expected the operation to be rejected');
}

function checkoutSnapshot(root, paths) {
  const run = (...args) =>
    spawnSync('git', ['-C', root, ...args], { env: UPSTREAM_GIT_ENV, encoding: null }).stdout;
  return {
    head: ugit(root, 'rev-parse', 'HEAD'),
    branch: ugit(root, 'symbolic-ref', '-q', 'HEAD'),
    index: run('ls-files', '--stage', '-z'),
    stagedDiff: run('diff', '--cached', '--binary'),
    workingDiff: run('diff', '--binary'),
    files: Object.fromEntries(
      paths.map((relativePath) => {
        const target = join(root, relativePath);
        if (!existsSync(target)) return [relativePath, null];
        return [
          relativePath,
          { bytes: readFileSync(target).toString('base64'), mode: statSync(target).mode },
        ];
      }),
    ),
  };
}

test('upstream status reports detached, no-upstream, upstream-gone, and up-to-date states', async (t) => {
  const { local } = createUpstreamFixture(t);
  const head = ugit(local, 'rev-parse', 'HEAD');

  const upToDate = await status(local);
  assert.equal(upToDate.state, 'up-to-date');
  assert.equal(upToDate.branch, 'main');
  assert.equal(upToDate.upstream, 'origin/main');
  assert.equal(upToDate.headOid, head);
  assert.equal(upToDate.upstreamOid, head);
  assert.equal(upToDate.mergeBaseOid, head);
  assert.deepEqual([upToDate.ahead, upToDate.behind], [0, 0]);
  assert.deepEqual(upToDate.fetch, FETCHED);

  ugit(local, 'checkout', '--quiet', '-b', 'feature');
  const noUpstream = await status(local);
  assert.equal(noUpstream.state, 'no-upstream');
  assert.equal(noUpstream.branch, 'feature');
  assert.equal(noUpstream.fetch.attempted, false);

  ugit(local, 'config', 'branch.feature.remote', 'origin');
  ugit(local, 'config', 'branch.feature.merge', 'refs/heads/missing');
  const gone = await status(local, false);
  assert.equal(gone.state, 'upstream-gone');
  assert.equal(gone.upstreamOid, null);
  assert.equal(gone.fetch.attempted, false);

  ugit(local, 'checkout', '--quiet', '--detach');
  const detached = await status(local);
  assert.equal(detached.state, 'detached');
  assert.equal(detached.branch, null);
  assert.equal(detached.headOid, head);
  assert.equal(detached.fetch.attempted, false);
});

test('upstream status reports ahead, behind, behind-overlap, and diverged states', async (t) => {
  const { seed, local } = createUpstreamFixture(t);

  localCommit(local, 'local-only.txt', 'ahead\n');
  const ahead = await status(local);
  assert.equal(ahead.state, 'ahead');
  assert.deepEqual([ahead.ahead, ahead.behind], [1, 0]);
  ugit(local, 'reset', '--quiet', '--hard', 'origin/main');

  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const behind = await status(local);
  assert.equal(behind.state, 'behind');
  assert.deepEqual([behind.ahead, behind.behind], [0, 1]);
  assert.equal(behind.upstreamOid, upstreamOid);
  assert.deepEqual(behind.incomingPaths, ['incoming.txt']);
  assert.deepEqual(behind.overlappingPaths, []);

  write(local, 'incoming.txt', 'local untracked copy\n');
  const overlap = await status(local);
  assert.equal(overlap.state, 'behind-overlap');
  assert.deepEqual(overlap.overlappingPaths, ['incoming.txt']);
  rmSync(join(local, 'incoming.txt'));

  localCommit(local, 'local-only.txt', 'diverged\n');
  const diverged = await status(local);
  assert.equal(diverged.state, 'diverged');
  assert.deepEqual([diverged.ahead, diverged.behind], [1, 1]);
});

test('upstream status fetches only on request, with hooks disabled and a non-interactive environment', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const calls = [];
  const recording = (call) => {
    calls.push(call);
    return upstreamRunner(call);
  };

  const unfetched = await status(local, false, recording);
  assert.equal(unfetched.state, 'up-to-date');
  assert.deepEqual(unfetched.fetch, IDLE_FETCH);
  assert.equal(
    calls.some((call) => call.args.includes('fetch')),
    false,
  );

  const fetched = await status(local, true, recording);
  assert.equal(fetched.state, 'behind');
  assert.equal(fetched.upstreamOid, upstreamOid);
  assert.deepEqual(fetched.fetch, FETCHED);
  const fetchCall = calls.find((call) => call.args.includes('fetch'));
  assert.ok(fetchCall.args.includes('core.hooksPath=/dev/null'));
  assert.deepEqual(fetchCall.args.slice(-3), ['--', 'origin', 'refs/heads/main']);
  assert.deepEqual(fetchCall.env, nonInteractiveFetchEnv({ inheritedEnvironment: process.env }));
  assert.equal(fetchCall.env.GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');
  assert.equal(fetchCall.timeout, 60000);
});

test('the upstream fetch leaves a user-configured SSH setup untouched', async (t) => {
  const { local } = createUpstreamFixture(t);
  const calls = [];
  const recording = (call) => {
    calls.push(call);
    return upstreamRunner(call);
  };
  const fetchEnv = async (env) => {
    calls.length = 0;
    await status(local, true, recording, env);
    return calls.find((call) => call.args.includes('fetch')).env;
  };
  const assertUntouched = (env, label) => {
    assert.equal('GIT_SSH_COMMAND' in env, false, label);
    assert.equal(env.GIT_TERMINAL_PROMPT, '0', label);
    assert.equal(env.GCM_INTERACTIVE, 'never', label);
  };

  ugit(local, 'config', 'core.sshCommand', 'ssh -i /nonexistent/deploy-key -F /dev/null');
  assertUntouched(await fetchEnv(), 'core.sshCommand');
  ugit(local, 'config', '--unset', 'core.sshCommand');

  ugit(local, 'config', 'ssh.variant', 'ssh');
  assertUntouched(await fetchEnv(), 'ssh.variant');
  ugit(local, 'config', '--unset', 'ssh.variant');

  assertUntouched(await fetchEnv({ GIT_SSH_COMMAND: 'ssh -p 2222' }), 'GIT_SSH_COMMAND');
  assertUntouched(await fetchEnv({ GIT_SSH: '/usr/bin/plink' }), 'GIT_SSH');
  assertUntouched(await fetchEnv({ GIT_SSH_VARIANT: 'ssh' }), 'GIT_SSH_VARIANT');

  // With every setting gone again, the default ssh is back in batch mode.
  assert.equal((await fetchEnv()).GIT_SSH_COMMAND, 'ssh -o BatchMode=yes');

  // An inherited Git trace is removed for the fetch, so it cannot echo the SSH command.
  const traced = await fetchEnv({ GIT_TRACE: '1', GIT_TRACE_PACKFILE: '2', GIT_CURL_VERBOSE: '1' });
  for (const key of ['GIT_TRACE', 'GIT_TRACE_PACKFILE', 'GIT_CURL_VERBOSE']) {
    assert.ok(Object.hasOwn(traced, key), key);
    assert.equal(traced[key], undefined, key);
  }
});

test('an inherited GIT_TRACE_PACKFILE never writes the fetched pack to the fetch stderr', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const inherited = { GIT_TRACE_PACKFILE: '2', GIT_TRACE: '2' };
  // The runner inherits the trace the way the shipped one inherits `process.env`.
  const fetchStderr = [];
  const runner = async ({ executable, args = [], stdin, cwd, env, timeout }) => {
    const result = spawnSync(executable, args, {
      cwd,
      env: { ...UPSTREAM_GIT_ENV, ...inherited, ...env },
      input: stdin,
      timeout,
      encoding: null,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    if (args.includes('fetch')) fetchStderr.push(result.stderr);
    return {
      status: result.status,
      stdout: result.stdout,
      stderr: result.stderr,
      error: result.error,
    };
  };

  // Control: the same inherited trace makes a plain fetch write the pack to stderr.
  publish(seed, 'control', (root) => write(root, 'control.txt', 'control\n'));
  const control = spawnSync('git', ['-C', local, 'fetch', '--quiet', 'origin'], {
    env: { ...UPSTREAM_GIT_ENV, ...inherited },
    encoding: null,
  });
  assert.equal(control.status, 0, control.stderr?.toString('utf8'));
  assert.ok(control.stderr.includes('PACK'));

  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const result = await status(local, true, runner, inherited);
  assert.deepEqual(result.fetch, FETCHED);
  assert.equal(result.upstreamOid, upstreamOid);
  assert.equal(fetchStderr.length, 1);
  assert.equal(fetchStderr[0].length, 0, fetchStderr[0].toString('latin1').slice(0, 200));
});

test('the ssh program Git runs receives the configured command unchanged', async (t) => {
  const { container, local } = createUpstreamFixture(t);
  // A stub named ssh, under a directory with a space, records its argv and refuses the connection.
  const binDir = join(container, 'stub bin');
  mkdirSync(binDir);
  const argvLog = join(container, 'ssh-argv.log');
  const stub = join(binDir, 'ssh');
  writeFileSync(
    stub,
    `#!/bin/sh\nfor arg in "$@"; do printf '%s\\n' "$arg"; done > '${argvLog}'\nexit 1\n`,
  );
  chmodSync(stub, 0o755);
  ugit(local, 'remote', 'set-url', 'origin', 'ssh://git@example.invalid/repo.git');
  ugit(local, 'config', 'core.sshCommand', `'${stub}' -o BatchMode=no -p 2222`);

  const result = await status(local);
  assert.equal(result.fetch.attempted, true);
  assert.equal(result.fetch.ok, false);
  const argv = readFileSync(argvLog, 'utf8').split('\n');
  assert.deepEqual(argv.slice(0, 4), ['-o', 'BatchMode=no', '-p', '2222'], argv.join(' '));
  assert.equal(argv.includes('BatchMode=yes'), false, argv.join(' '));
});

test('a fetch that times out is reported as fetch.error timeout without failing the status', async (t) => {
  const { local } = createUpstreamFixture(t);
  const runner = (call) =>
    call.args.includes('fetch')
      ? {
          status: null,
          signal: 'SIGKILL',
          stdout: Buffer.alloc(0),
          stderr: Buffer.alloc(0),
          error: { code: 'ETIMEDOUT' },
        }
      : upstreamRunner(call);

  const result = await status(local, true, runner);
  assert.equal(result.state, 'up-to-date');
  assert.deepEqual(result.fetch, {
    attempted: true,
    ok: false,
    stale: null,
    error: 'timeout',
    skipped: null,
  });
});

test('unrelated histories are reported as diverged with no merge base', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  ugit(seed, 'checkout', '--quiet', '--orphan', 'replacement');
  ugit(seed, 'rm', '-r', '-q', '--cached', '.');
  write(seed, 'unrelated.txt', 'unrelated history\n');
  ugit(seed, 'add', '--', 'unrelated.txt');
  ugit(seed, 'commit', '-q', '-m', 'unrelated root');
  ugit(seed, 'push', '--quiet', '--force', 'origin', 'replacement:main');

  const result = await status(local);
  assert.equal(result.state, 'diverged');
  assert.equal(result.mergeBaseOid, null);
  assert.ok(result.ahead > 0);
  assert.ok(result.behind > 0);
  assert.deepEqual(result.incomingPaths, []);
  assert.deepEqual(result.fetch, FETCHED);
});

test('upstream status reports a failed fetch without failing the operation', async (t) => {
  const { local } = createUpstreamFixture(t);
  ugit(local, 'remote', 'set-url', 'origin', join(local, 'no-such-remote.git'));

  const result = await status(local);
  assert.equal(result.state, 'up-to-date');
  assert.equal(result.fetch.attempted, true);
  assert.equal(result.fetch.ok, false);
  assert.equal(result.fetch.stale, null);
  assert.equal(result.fetch.skipped, null);
  assert.equal(typeof result.fetch.error, 'string');
  assert.ok(result.fetch.error.length > 0);
  assert.ok(result.fetch.error.length <= 2000);
});

test('a failed fetch reports no credential from the remote URL', async (t) => {
  const { local } = createUpstreamFixture(t);
  const missing = join(local, 'no-such-remote.git');
  const runner = async (call) =>
    call.args.includes('fetch')
      ? {
          status: 128,
          stdout: Buffer.alloc(0),
          stderr: Buffer.from(
            `fatal: unable to access 'https://user:pa55@example.invalid/r.git/?private_token=q5ecret#t0ken': 401\n`,
          ),
          error: undefined,
        }
      : upstreamRunner(call);
  ugit(local, 'remote', 'set-url', 'origin', missing);

  const result = await status(local, true, runner);
  assert.equal(result.fetch.ok, false);
  assert.equal(
    result.fetch.error,
    "fatal: unable to access 'https://***@example.invalid/r.git/?***': 401",
  );
  for (const secret of ['pa55', 'q5ecret', 't0ken']) {
    assert.equal(result.fetch.error.includes(secret), false);
  }
});

test('a local-dot upstream is compared without any fetch', async (t) => {
  const { local } = createUpstreamFixture(t);
  ugit(local, 'checkout', '--quiet', '-b', 'topic');
  ugit(local, 'branch', '--quiet', '--set-upstream-to=main');
  assert.equal(ugit(local, 'config', 'branch.topic.remote'), '.');
  ugit(local, 'checkout', '--quiet', 'main');
  const mainOid = localCommit(local, 'main-only.txt', 'moved main\n');
  ugit(local, 'checkout', '--quiet', 'topic');
  const calls = [];

  const result = await status(local, true, (call) => {
    calls.push(call);
    return upstreamRunner(call);
  });
  assert.equal(result.state, 'behind');
  assert.equal(result.upstreamOid, mainOid);
  assert.equal(result.upstream, 'main');
  assert.deepEqual(result.fetch, IDLE_FETCH);
  assert.equal(
    calls.some((call) => call.args.includes('fetch')),
    false,
  );
});

test('a merge ref that differs from the branch name is fetched and compared', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  ugit(local, 'checkout', '--quiet', '-b', 'work', '--track', 'origin/main');
  assert.equal(ugit(local, 'config', 'branch.work.merge'), 'refs/heads/main');
  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));

  const result = await status(local);
  assert.equal(result.state, 'behind');
  assert.equal(result.branch, 'work');
  assert.equal(result.upstream, 'origin/main');
  assert.equal(result.upstreamOid, upstreamOid);
  assert.deepEqual(result.fetch, FETCHED);
});

test('a narrowed fetch refspec leaves the upstream untracked rather than gone', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  ugit(local, 'config', 'remote.origin.fetch', '+refs/heads/other:refs/remotes/origin/other');
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));

  const result = await status(local);
  assert.equal(result.fetch.attempted, true);
  assert.equal(result.fetch.ok, true);
  // Staleness compares the fetched commit against the tracking ref. There is none, so the fetch is
  // not reported as stale: it succeeded and brought the upstream commit in.
  assert.equal(result.fetch.stale, null);
  // The narrowed refspec maps no tracking ref for `main`, so the fetched commit never becomes
  // `@{u}` and the status cannot claim `behind` from it. The upstream is untracked, not gone.
  assert.equal(result.state, 'untracked-upstream');
  assert.equal(result.upstream, null);
  assert.equal(result.upstreamOid, null);
});

test('a branch whose remote is a URL reports untracked-upstream, not upstream-gone', async (t) => {
  const { remote, seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  // A URL in place of a remote name fetches fine but resolves no tracking ref at all.
  ugit(local, 'config', '--replace-all', 'branch.main.remote', `file://${remote}`);

  const result = await status(local);
  assert.equal(result.fetch.attempted, true);
  assert.equal(result.fetch.ok, true);
  assert.equal(result.fetch.stale, null);
  assert.equal(result.fetch.error, null);
  assert.equal(result.state, 'untracked-upstream');
  assert.equal(result.upstream, null);
  assert.equal(result.upstreamOid, null);
});

test('a tracking ref that is known but no longer resolves stays upstream-gone', async (t) => {
  const { local } = createUpstreamFixture(t);
  // `origin/missing` is the tracking ref Git resolves; it simply names no commit.
  ugit(local, 'config', 'branch.main.merge', 'refs/heads/missing');

  const result = await status(local, false);
  assert.equal(result.state, 'upstream-gone');
  assert.equal(result.upstream, 'origin/missing');
  assert.equal(result.upstreamOid, null);
});

test('core.ignorecase makes the overlap check case-insensitive', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'Notes.txt', 'upstream\n'));
  write(local, 'NOTES.txt', 'local untracked\n');

  ugit(local, 'config', 'core.ignorecase', 'true');
  const folded = await status(local);
  assert.equal(folded.state, 'behind-overlap');
  assert.deepEqual(folded.overlappingPaths, ['NOTES.txt']);
});

test('core.precomposeunicode alone leaves the overlap check case-sensitive', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'Notes.txt', 'upstream\n'));
  write(local, 'NOTES.txt', 'local untracked\n');

  // `core.precomposeunicode` states that the filesystem decomposes path names, not that it folds
  // case — a case-sensitive macOS volume sets it alone. Folding case there would make two distinct
  // files compare equal and report a valid fast-forward as `behind-overlap`.
  ugit(local, 'config', 'core.ignorecase', 'false');
  ugit(local, 'config', 'core.precomposeunicode', 'true');
  const unfolded = await status(local);
  assert.equal(unfolded.state, 'behind');
  assert.deepEqual(unfolded.overlappingPaths, []);
});

test('an option-like or malformed remote or merge ref skips the fetch and still classifies', async (t) => {
  const { local } = createUpstreamFixture(t);
  const head = ugit(local, 'rev-parse', 'HEAD');
  for (const [key, value] of [
    ['branch.main.remote', '--upload-pack=touch pwned'],
    ['branch.main.merge', '--upload-pack=touch pwned'],
    ['branch.main.merge', 'main'],
    ['branch.main.merge', 'refs/heads/main:refs/heads/other'],
    ['branch.main.merge', '+refs/heads/main'],
    ['branch.main.merge', 'refs/heads/*'],
    ['branch.main.merge', 'refs/heads/ma^in'],
    ['branch.main.merge', 'refs/heads/ma in'],
    ['branch.main.merge', 'refs/heads/main..x'],
  ]) {
    const label = `${key}=${value}`;
    const original = ugit(local, 'config', key);
    ugit(local, 'config', key, value);
    const calls = [];
    const result = await status(local, true, (call) => {
      calls.push(call);
      return upstreamRunner(call);
    });
    assert.deepEqual(
      result.fetch,
      { attempted: false, ok: null, stale: null, error: null, skipped: 'invalid-config' },
      label,
    );
    assert.equal(result.headOid, head, label);
    assert.ok(
      ['untracked-upstream', 'upstream-gone', 'up-to-date'].includes(result.state),
      `${label}: ${result.state}`,
    );
    assert.equal(
      calls.some((call) => call.args.includes('fetch')),
      false,
      label,
    );
    ugit(local, 'config', key, original);
  }
  assert.equal(existsSync(join(local, 'pwned')), false);
});

test('a fast-forward dry run previews the update without changing the checkout', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  write(local, 'working.txt', 'unstaged edit\n');
  const result = await status(local);
  assert.equal(result.state, 'behind');
  const before = checkoutSnapshot(local, ['working.txt', 'incoming.txt']);

  const preview = await fastForwardUpstream(fastForwardPayload(local, result), {
    runner: upstreamRunner,
  });
  assert.deepEqual(preview, {
    branch: 'main',
    fromOid: result.headOid,
    toOid: result.upstreamOid,
    incomingPaths: ['incoming.txt'],
    hooksSkipped: true,
    applied: false,
  });
  assert.deepEqual(checkoutSnapshot(local, ['working.txt', 'incoming.txt']), before);
});

test('an applied fast-forward preserves unrelated staged, unstaged, untracked, and ignored state', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const upstreamOid = publish(seed, 'incoming', (root) => {
    write(root, 'incoming.txt', 'new\n');
    write(root, 'shared.txt', 'shared upstream\n');
  });
  write(local, 'staged.txt', 'staged local edit\n');
  ugit(local, 'add', '--', 'staged.txt');
  write(local, 'working.txt', 'unstaged local edit\n');
  write(local, 'untracked.sh', '#!/bin/sh\nexit 0\n');
  chmodSync(join(local, 'untracked.sh'), 0o755);
  write(local, 'build.log', 'ignored local bytes\n');
  write(local, 'ignored-dir/nested.bin', Buffer.from([0, 1, 2, 3]));
  const localPaths = [
    'staged.txt',
    'working.txt',
    'untracked.sh',
    'build.log',
    'ignored-dir/nested.bin',
  ];
  const result = await status(local);
  assert.equal(result.state, 'behind');
  const before = checkoutSnapshot(local, localPaths);

  const applied = await fastForwardUpstream(fastForwardPayload(local, result), {
    runner: upstreamRunner,
    apply: true,
  });
  assert.equal(applied.applied, true);
  assert.equal(applied.newHeadOid, upstreamOid);
  assert.equal(applied.fromOid, result.headOid);
  assert.equal(applied.hooksSkipped, true);
  assert.ok(applied.verifiedPathCount >= localPaths.length);

  const after = checkoutSnapshot(local, localPaths);
  assert.equal(after.head, upstreamOid);
  assert.equal(after.branch, 'refs/heads/main');
  assert.deepEqual(after.files, before.files);
  assert.deepEqual(after.stagedDiff, before.stagedDiff);
  assert.deepEqual(after.workingDiff, before.workingDiff);
  assert.equal(readFileSync(join(local, 'incoming.txt'), 'utf8'), 'new\n');
  assert.equal(readFileSync(join(local, 'shared.txt'), 'utf8'), 'shared upstream\n');
  assert.equal(statSync(join(local, 'untracked.sh')).mode & 0o777, 0o755);
});

const OVERLAP_CASES = [
  {
    name: 'a modified tracked file the upstream also changes',
    upstream: (root) => write(root, 'shared.txt', 'shared upstream\n'),
    local: (root) => write(root, 'shared.txt', 'shared local edit\n'),
    overlapping: ['shared.txt'],
    preserved: ['shared.txt'],
  },
  {
    name: 'an untracked file the upstream adds',
    upstream: (root) => write(root, 'added.txt', 'upstream added\n'),
    local: (root) => write(root, 'added.txt', 'local untracked\n'),
    overlapping: ['added.txt'],
    preserved: ['added.txt'],
  },
  {
    name: 'an ignored local file the upstream adds',
    upstream: (root) => {
      write(root, 'release.log', 'upstream tracked log\n');
      ugit(root, 'add', '-f', '--', 'release.log');
    },
    local: (root) => write(root, 'release.log', 'local ignored log\n'),
    overlapping: ['release.log'],
    preserved: ['release.log'],
  },
  {
    name: "a local change to an upstream rename's source path",
    upstream: (root) => renameSync(join(root, 'old.txt'), join(root, 'renamed.txt')),
    local: (root) => write(root, 'old.txt', 'rename source local edit\n'),
    overlapping: ['old.txt'],
    preserved: ['old.txt', 'renamed.txt'],
  },
  {
    name: 'a local rename whose source the upstream modifies',
    upstream: (root) => write(root, 'old.txt', 'rename source upstream edit\n'),
    local: (root) => ugit(root, 'mv', 'old.txt', 'local-renamed.txt'),
    overlapping: ['old.txt'],
    preserved: ['old.txt', 'local-renamed.txt'],
  },
  {
    name: 'a local untracked file where the upstream adds a directory',
    upstream: (root) => write(root, 'clash/child.txt', 'upstream child\n'),
    local: (root) => write(root, 'clash', 'local file\n'),
    overlapping: ['clash'],
    preserved: ['clash'],
  },
  {
    name: 'an incoming gitlink',
    upstream: (root) => {
      const oid = ugit(root, 'rev-parse', 'HEAD');
      ugit(root, 'update-index', '--add', '--cacheinfo', `160000,${oid},vendor/sub`);
      return 'staged';
    },
    local: () => {},
    overlapping: ['vendor/sub'],
    preserved: ['vendor/sub'],
  },
];

for (const overlapCase of OVERLAP_CASES) {
  test(`fast-forward is refused without mutation for ${overlapCase.name}`, async (t) => {
    const { seed, local } = createUpstreamFixture(t);
    publish(seed, overlapCase.name, overlapCase.upstream);
    overlapCase.local(local);
    const result = await status(local);
    assert.equal(result.state, 'behind-overlap');
    assert.deepEqual(result.overlappingPaths, overlapCase.overlapping);
    const before = checkoutSnapshot(local, overlapCase.preserved);

    const error = await rejection(
      fastForwardUpstream(fastForwardPayload(local, result), {
        runner: upstreamRunner,
        apply: true,
      }),
    );
    assert.equal(error.code, 'SOURCE_DRIFT');
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.deepEqual(error.details.overlappingPaths, overlapCase.overlapping);
    assert.deepEqual(checkoutSnapshot(local, overlapCase.preserved), before);
  });
}

test('an applied fast-forward does not run the post-merge hook', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const hook = join(local, '.git', 'hooks', 'post-merge');
  write(local, '.git/hooks/post-merge', '#!/bin/sh\necho ran > hook-ran.txt\n');
  chmodSync(hook, 0o755);
  publish(seed, 'first', (root) => write(root, 'first.txt', 'first\n'));
  const result = await status(local);

  await fastForwardUpstream(fastForwardPayload(local, result), {
    runner: upstreamRunner,
    apply: true,
  });
  assert.equal(ugit(local, 'rev-parse', 'HEAD'), result.upstreamOid);
  assert.equal(existsSync(join(local, 'hook-ran.txt')), false);

  // Control: the same hook does run on an ordinary fast-forward merge, so its absence above is the
  // helper's doing and not a hook that could never fire.
  publish(seed, 'second', (root) => write(root, 'second.txt', 'second\n'));
  ugit(local, 'fetch', '--quiet', 'origin');
  ugit(local, 'merge', '--ff-only', '--quiet', 'origin/main');
  assert.equal(existsSync(join(local, 'hook-ran.txt')), true);
});

test('HEAD drift between status and apply fails as SOURCE_DRIFT without mutation', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const result = await status(local);
  assert.equal(result.state, 'behind');
  const driftedHead = localCommit(local, 'drift.txt', 'drift\n');

  const error = await rejection(
    fastForwardUpstream(fastForwardPayload(local, result), {
      runner: upstreamRunner,
      apply: true,
    }),
  );
  assert.equal(error.code, 'SOURCE_DRIFT');
  assert.equal(error.details.mutationMayHaveSucceeded, false);
  assert.equal(ugit(local, 'rev-parse', 'HEAD'), driftedHead);
});

test('fast-forward targets the pinned upstream commit even after the tracking ref moves', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const pinned = publish(seed, 'first', (root) => write(root, 'first.txt', 'first\n'));
  const result = await status(local);
  assert.equal(result.upstreamOid, pinned);
  const moved = publish(seed, 'second', (root) => write(root, 'second.txt', 'second\n'));
  ugit(local, 'fetch', '--quiet', 'origin');
  assert.equal(ugit(local, 'rev-parse', 'origin/main'), moved);

  const applied = await fastForwardUpstream(fastForwardPayload(local, result), {
    runner: upstreamRunner,
    apply: true,
  });
  assert.equal(applied.newHeadOid, pinned);
  assert.equal(ugit(local, 'rev-parse', 'HEAD'), pinned);
  assert.equal(existsSync(join(local, 'second.txt')), false);
});

function isMergeCall(call) {
  return call.args.includes('merge') && call.args.includes('--ff-only');
}

test('a local change after the merge fails verification with mutationMayHaveSucceeded true', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  write(local, 'working.txt', 'unstaged local edit\n');
  const result = await status(local);
  const runner = async (call) => {
    const outcome = await upstreamRunner(call);
    if (isMergeCall(call)) write(local, 'working.txt', 'changed during the merge\n');
    return outcome;
  };

  const error = await rejection(
    fastForwardUpstream(fastForwardPayload(local, result), { runner, apply: true }),
  );
  assert.equal(error.code, 'COMMAND_FAILED');
  assert.equal(error.details.mutationMayHaveSucceeded, true);
  assert.equal(error.details.oldHeadOid, result.headOid);
  assert.equal(error.details.newHeadOid, upstreamOid);
  assert.deepEqual(error.details.differingPaths, ['working.txt']);
});

test('a merge Git refuses without writing reports mutationMayHaveSucceeded false', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  write(local, 'working.txt', 'unstaged local edit\n');
  const result = await status(local);
  const before = checkoutSnapshot(local, ['working.txt', 'incoming.txt']);
  const runner = async (call) =>
    isMergeCall(call)
      ? {
          status: 128,
          stdout: Buffer.alloc(0),
          stderr: Buffer.from('refused https://u:tok@example.invalid/r.git?token=x'),
          error: undefined,
        }
      : upstreamRunner(call);

  const error = await rejection(
    fastForwardUpstream(fastForwardPayload(local, result), { runner, apply: true }),
  );
  assert.equal(error.code, 'COMMAND_FAILED');
  assert.equal(error.details.mutationMayHaveSucceeded, false);
  assert.equal(error.details.status, 128);
  assert.equal(error.details.stderr, 'refused https://***@example.invalid/r.git?***');
  assert.deepEqual(checkoutSnapshot(local, ['working.txt', 'incoming.txt']), before);
});

test('a real Git refusal on a held index lock reports no mutation and its stderr', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  write(local, 'working.txt', 'unstaged local edit\n');
  const result = await status(local);
  assert.equal(result.state, 'behind');
  const lock = join(local, '.git', 'index.lock');
  writeFileSync(lock, '');
  t.after(() => rmSync(lock, { force: true }));
  const before = checkoutSnapshot(local, ['working.txt', 'incoming.txt']);

  const error = await rejection(
    fastForwardUpstream(fastForwardPayload(local, result), {
      runner: upstreamRunner,
      apply: true,
    }),
  );
  assert.equal(error.code, 'COMMAND_FAILED');
  assert.equal(error.message, 'git refused the fast-forward');
  assert.equal(error.details.mutationMayHaveSucceeded, false);
  assert.notEqual(error.details.status, 0);
  assert.match(error.details.stderr, /index\.lock/);
  assert.ok(error.details.stderr.length <= 2000);
  assert.deepEqual(checkoutSnapshot(local, ['working.txt', 'incoming.txt']), before);
});

test('a runner exception on the post-merge HEAD read reports mutationMayHaveSucceeded true', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const result = await status(local);
  let merged = false;
  const runner = async (call) => {
    if (isMergeCall(call)) {
      merged = true;
      return upstreamRunner(call);
    }
    if (merged && call.args.at(-2) === 'rev-parse' && call.args.at(-1) === 'HEAD') {
      throw Object.assign(new Error('runner lost'), { code: 'EPIPE' });
    }
    return upstreamRunner(call);
  };

  const error = await rejection(
    fastForwardUpstream(fastForwardPayload(local, result), { runner, apply: true }),
  );
  assert.equal(error.code, 'COMMAND_FAILED');
  assert.equal(error.message, 'fast-forward outcome could not be verified');
  assert.equal(error.details.mutationMayHaveSucceeded, true);
  assert.equal(error.details.cause, 'EPIPE');
  assert.equal(error.details.oldHeadOid, result.headOid);
});

for (const [name, drift] of [
  ['a different branch at the same commit', (root) => ugit(root, 'checkout', '-q', '-b', 'other')],
  ['a detached HEAD at the same commit', (root) => ugit(root, 'checkout', '-q', '--detach')],
]) {
  test(`branch drift to ${name} fails as SOURCE_DRIFT without mutation`, async (t) => {
    const { seed, local } = createUpstreamFixture(t);
    publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
    const result = await status(local);
    assert.equal(result.state, 'behind');
    drift(local);
    const headBefore = ugit(local, 'rev-parse', 'HEAD');
    const merges = [];

    const error = await rejection(
      fastForwardUpstream(fastForwardPayload(local, result), {
        runner: (call) => {
          if (isMergeCall(call)) merges.push(call);
          return upstreamRunner(call);
        },
        apply: true,
      }),
    );
    assert.equal(error.code, 'SOURCE_DRIFT');
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(error.details.expected, 'main');
    assert.deepEqual(merges, []);
    assert.equal(ugit(local, 'rev-parse', 'HEAD'), headBefore);
    assert.equal(existsSync(join(local, 'incoming.txt')), false);
  });
}

test('an ignored tree outside the directories the merge writes is neither read nor verified', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const upstreamOid = publish(seed, 'incoming', (root) =>
    write(root, 'src/app/incoming.txt', 'new\n'),
  );
  write(local, '.git/info/exclude', 'node_modules/\n');
  for (const name of ['a.js', 'b.js', 'nested/c.js']) {
    write(local, `packages/tool/node_modules/${name}`, `${name}\n`);
  }
  write(local, 'src/app/draft.txt', 'untracked sibling\n');
  write(local, 'working.txt', 'unstaged local edit\n');
  const result = await status(local);
  assert.equal(result.state, 'behind');
  assert.deepEqual(result.incomingPaths, ['src/app/incoming.txt']);
  const runner = async (call) => {
    const outcome = await upstreamRunner(call);
    if (isMergeCall(call)) {
      write(local, 'packages/tool/node_modules/written-during-merge.js', 'late\n');
      writeFileSync(join(local, 'packages/tool/node_modules/a.js'), 'rewritten\n');
    }
    return outcome;
  };

  const applied = await fastForwardUpstream(fastForwardPayload(local, result), {
    runner,
    apply: true,
  });
  assert.equal(applied.applied, true);
  assert.equal(applied.newHeadOid, upstreamOid);
  // Only `working.txt` (in the root, an ancestor) and `src/app/draft.txt` (in the incoming parent)
  // are verified. The ignored `packages/tool/node_modules/` lives in `packages/tool/`, which is
  // neither an incoming parent nor an ancestor of one, so the write into it during the merge is
  // outside the verified scope and does not turn the success into a possible mutation.
  assert.equal(applied.verifiedPathCount, 2);
  assert.equal(readFileSync(join(local, 'src/app/draft.txt'), 'utf8'), 'untracked sibling\n');
});

test('the CLI previews fast-forward by default and applies it only with --apply', async (t) => {
  const { seed, local } = createUpstreamFixture(t);
  const upstreamOid = publish(seed, 'incoming', (root) => write(root, 'incoming.txt', 'new\n'));
  const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
  const cli = (args, input) => {
    const outcome = spawnSync(process.execPath, [script, ...args], {
      input: JSON.stringify(input),
      env: UPSTREAM_GIT_ENV,
      encoding: 'utf8',
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    assert.equal(outcome.status, 0, outcome.stderr);
    return JSON.parse(outcome.stdout);
  };

  const statusEnvelope = cli(['upstream-status'], { root: local, fetch: true });
  assert.equal(statusEnvelope.ok, true);
  assert.equal(statusEnvelope.dryRun, false);
  assert.equal(statusEnvelope.data.state, 'behind');
  const payload = fastForwardPayload(local, statusEnvelope.data);

  const preview = cli(['fast-forward'], payload);
  assert.equal(preview.dryRun, true);
  assert.equal(preview.data.applied, false);
  assert.equal(ugit(local, 'rev-parse', 'HEAD'), statusEnvelope.data.headOid);

  const applied = cli(['fast-forward', '--apply'], payload);
  assert.equal(applied.dryRun, false);
  assert.equal(applied.data.applied, true);
  assert.equal(ugit(local, 'rev-parse', 'HEAD'), upstreamOid);
});

// The mechanics helper composes its base-branch fetch from the exported guard, environment and
// hook constants instead of reusing `fetchUpstream`, whose `timeout` key the shipped runner does
// not read. For the same repository, remote and branch both cores must produce the same argv and
// environment; the mechanics call carries the bound as `timeoutMs` inside its own process group.
test('the mechanics base-branch fetch matches the upstream-status fetch argv and environment', async (t) => {
  const { executeOperation } = await import('../src/scripts/effective-flow-mechanics-core.mjs');
  const { local } = createUpstreamFixture(t);
  const calls = [];
  const capturing = (call) => {
    calls.push(call);
    return upstreamRunner({ ...call, timeout: call.timeout ?? call.timeoutMs });
  };
  const fetchCall = () => calls.filter((call) => call.args.includes('fetch')).at(-1);
  const status = await upstreamStatus({ root: local, fetch: true }, { runner: capturing, env: {} });
  assert.deepEqual(status.fetch, FETCHED);
  const selection = fetchCall();
  const envelope = await executeOperation(
    'base-branch-fetch',
    { cwd: local, remote: 'origin', branch: 'main', deliberateDivergence: false },
    { runner: capturing, env: {} },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  assert.equal(envelope.data.outcome, 'resolved');
  const mechanics = fetchCall();
  assert.notEqual(mechanics, selection);
  assert.deepEqual(mechanics.args, selection.args);
  assert.deepEqual(mechanics.env, selection.env);
  assert.equal(selection.timeout, UPSTREAM_FETCH_TIMEOUT_MS);
  assert.equal(mechanics.timeoutMs, UPSTREAM_FETCH_TIMEOUT_MS);
  assert.equal(mechanics.processGroup, true);
  assert.equal(mechanics.timeout, undefined);
});

describe('committed-range', () => {
  const range = (root, fields = {}) =>
    committedRange(
      { root, baseRef: 'origin/main', baseBranch: 'main', knownOids: [], ...fields },
      { runner: upstreamRunner },
    );
  const refsAndConfig = (root) => ({
    refs: ugit(root, 'for-each-ref', '--format=%(refname) %(objectname) %(symref)'),
    config: readFileSync(join(root, '.git', 'config')),
  });

  test('lists the session range oldest first and marks unknown commits and merges foreign', async (t) => {
    const { local } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const first = localCommit(local, 'one.txt', 'one\n');
    ugit(local, 'checkout', '--quiet', '-b', 'side', baseOid);
    const side = localCommit(local, 'side.txt', 'side\n');
    ugit(local, 'checkout', '--quiet', 'feature');
    ugit(local, 'merge', '--quiet', '--no-ff', '-m', 'merge side\n\nbody line', 'side');
    const merge = ugit(local, 'rev-parse', 'HEAD');
    ugit(local, 'mv', 'one.txt', 'renamed.txt');
    ugit(local, 'commit', '--quiet', '-m', 'rename one');
    const rename = ugit(local, 'rev-parse', 'HEAD');
    write(local, 'untracked.txt', 'never read\n');
    const before = { ...checkoutSnapshot(local, ['untracked.txt']), ...refsAndConfig(local) };

    const data = await range(local, { knownOids: [first, merge, rename, rename] });

    assert.deepEqual(Object.keys(data), [
      'branch',
      'headOid',
      'baseRef',
      'baseOid',
      'commits',
      'paths',
      'foreignOids',
    ]);
    assert.equal(data.branch, 'feature');
    assert.equal(data.headOid, rename);
    assert.equal(data.baseRef, 'refs/remotes/origin/main');
    assert.equal(data.baseOid, baseOid);
    const order = data.commits.map((commit) => commit.oid);
    assert.deepEqual(
      order,
      ugit(local, 'rev-list', '--reverse', '--topo-order', `${baseOid}..HEAD`).split('\n'),
    );
    assert.deepEqual([...order].sort(), [first, side, merge, rename].sort());
    assert.ok(order.indexOf(first) < order.indexOf(merge));
    assert.ok(order.indexOf(side) < order.indexOf(merge));
    assert.equal(order.at(-1), rename);
    const byOid = Object.fromEntries(data.commits.map((commit) => [commit.oid, commit]));
    assert.deepEqual(byOid[first], {
      oid: first,
      parents: [baseOid],
      subject: 'local one.txt',
      paths: ['one.txt'],
    });
    assert.deepEqual(byOid[merge].parents, [first, side]);
    assert.equal(byOid[merge].subject, 'merge side');
    assert.deepEqual(byOid[merge].paths, ['side.txt']);
    assert.deepEqual(byOid[rename].paths, ['one.txt', 'renamed.txt']);
    assert.deepEqual(data.paths, ['renamed.txt', 'side.txt']);
    assert.deepEqual(
      data.foreignOids,
      data.commits.map((commit) => commit.oid).filter((oid) => oid === side || oid === merge),
    );
    assert.deepEqual(
      { ...checkoutSnapshot(local, ['untracked.txt']), ...refsAndConfig(local) },
      before,
    );
  });

  test('an empty range succeeds and origin/HEAD resolves to the branch it points to', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const data = await range(local, { baseRef: 'origin/HEAD', baseBranch: 'trunk' });
    assert.equal(data.baseRef, 'refs/remotes/origin/main');
    assert.deepEqual([data.commits, data.paths, data.foreignOids], [[], [], []]);
    const full = await range(local, { baseRef: 'refs/remotes/origin/main' });
    assert.equal(full.baseRef, 'refs/remotes/origin/main');
  });

  test('a root commit without a merge base lists every path of the head tree', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '--orphan', 'island');
    ugit(local, 'rm', '-r', '--quiet', '--cached', '.');
    write(local, 'island.txt', 'alone\n');
    ugit(local, 'add', 'island.txt');
    ugit(local, 'commit', '--quiet', '-m', 'island');
    const data = await range(local);
    assert.equal(data.commits.length, 1);
    assert.deepEqual(data.commits[0].parents, []);
    assert.deepEqual(data.commits[0].paths, ['island.txt']);
    assert.deepEqual(data.paths, ['island.txt']);
    assert.deepEqual(data.foreignOids, [data.commits[0].oid]);
  });

  // The base-ref grammar: a missing, shadowed, option-like, revision, glob, or padded base ref is
  // BASE_UNRESOLVED. Another remote's tracking ref has its own criterion test below. The base
  // branch differs from every value, so the local form (`baseRef === baseBranch`, tested in its
  // own case below) never applies here.
  test('a base ref that is no single origin tracking ref is BASE_UNRESOLVED and never shadowed', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    // A local branch named like the tracking ref never stands in for a missing one.
    ugit(local, 'branch', 'origin/release');
    for (const baseRef of [
      'origin/release',
      'refs/heads/origin/release',
      'main',
      '-c',
      'origin/main~1',
      'origin/main^{commit}',
      'origin/ma*',
      'origin/main ',
    ]) {
      const error = await rejection(range(local, { baseRef, baseBranch: 'trunk' }));
      assert.equal(error.code, 'BASE_UNRESOLVED', baseRef);
      assert.equal(error.exitCode, 8);
    }
  });

  // Invariant (#914, local committed-range notice): on the local completion path deliver passes
  // the resolved local base as both `baseRef` and `baseBranch`; a real `refs/heads/<name>` is
  // then the range base, while a value that names an origin tracking ref keeps the origin
  // resolution (a local branch named like one never stands in), and a tag, revision expression or
  // a name shadowed by a tag stays BASE_UNRESOLVED.
  test('a real local branch passed as both baseRef and baseBranch is the range base', async (t) => {
    const { local } = createUpstreamFixture(t);
    const mainOid = ugit(local, 'rev-parse', 'refs/heads/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const one = localCommit(local, 'one.txt', 'one\n');
    // The tracking ref moves on, so a range against it would differ from the local one.
    ugit(local, 'update-ref', 'refs/remotes/origin/main', one);

    const data = await range(local, { baseRef: 'main', baseBranch: 'main', knownOids: [one] });
    assert.deepEqual(
      [data.branch, data.baseRef, data.baseOid, data.paths, data.foreignOids],
      ['feature', 'refs/heads/main', mainOid, ['one.txt'], []],
    );
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [one],
    );

    ugit(local, 'checkout', '--quiet', 'main');
    const onBase = await rejection(range(local, { baseRef: 'main', baseBranch: 'main' }));
    assert.deepEqual([onBase.code, onBase.details.baseRef], ['HEAD_IS_BASE', 'refs/heads/main']);
    ugit(local, 'checkout', '--quiet', 'feature');

    ugit(local, 'branch', 'origin/release', mainOid);
    ugit(local, 'tag', 'tagged', mainOid);
    ugit(local, 'branch', 'shadowed', mainOid);
    ugit(local, 'tag', 'shadowed', mainOid);
    for (const value of ['origin/release', 'tagged', 'shadowed', 'main~1', 'missing']) {
      const error = await rejection(range(local, { baseRef: value, baseBranch: value }));
      assert.equal(error.code, 'BASE_UNRESOLVED', value);
    }
    const origin = await range(local, { baseRef: 'origin/main', baseBranch: 'origin/main' });
    assert.equal(origin.baseRef, 'refs/remotes/origin/main');
  });

  // `%(symref)` names the end of a symbolic-ref chain, so the chain's final ref decides.
  test('an origin/HEAD pointing outside origin or dangling is BASE_UNRESOLVED', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    localCommit(local, 'one.txt', 'one\n');
    ugit(local, 'symbolic-ref', 'refs/remotes/origin/alias', 'refs/remotes/origin/HEAD');
    // A chain that ends at an origin tracking ref resolves to that final ref.
    assert.equal(
      (await range(local, { baseRef: 'origin/alias' })).baseRef,
      'refs/remotes/origin/main',
    );

    ugit(local, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/heads/main');
    for (const baseRef of ['origin/HEAD', 'origin/alias']) {
      const error = await rejection(range(local, { baseRef }));
      assert.equal(error.code, 'BASE_UNRESOLVED', baseRef);
      assert.equal(error.details.reason, 'not-origin', baseRef);
    }

    ugit(local, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/gone');
    for (const baseRef of ['origin/HEAD', 'refs/remotes/origin/HEAD', 'origin/alias']) {
      const error = await rejection(range(local, { baseRef }));
      assert.equal(error.code, 'BASE_UNRESOLVED', baseRef);
    }
  });

  test('rejects a malformed payload, including abbreviated or uppercase known object ids', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const head = ugit(local, 'rev-parse', 'HEAD');
    for (const fields of [
      { knownOids: [head.slice(0, 12)] },
      { knownOids: [head.toUpperCase()] },
      { knownOids: head },
      { knownOids: [null] },
      { baseRef: '' },
      { baseBranch: 7 },
      { extra: true },
    ]) {
      const error = await rejection(range(local, fields));
      assert.equal(error.code, 'INVALID_PAYLOAD', JSON.stringify(fields));
    }
    const missingKey = await rejection(
      committedRange(
        { root: local, baseRef: 'origin/main', baseBranch: 'main' },
        { runner: upstreamRunner },
      ),
    );
    assert.equal(missingKey.code, 'INVALID_PAYLOAD');
  });

  // Helper criterion: exactly one commit yields a range of one with its subject and paths.
  test('exactly one commit yields a one-commit range with its subject and paths', async (t) => {
    const { local } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const only = localCommit(local, 'dir/only.txt', 'only\n');
    const data = await range(local, { knownOids: [only] });
    assert.deepEqual(data.commits, [
      { oid: only, parents: [baseOid], subject: 'local dir/only.txt', paths: ['dir/only.txt'] },
    ]);
    assert.deepEqual(data.paths, ['dir/only.txt']);
    assert.deepEqual(data.foreignOids, []);
  });

  // Helper criterion: several linear commits come back oldest first with per-commit and range paths.
  test('several commits are listed oldest first with subjects and per-commit and range paths', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const a = localCommit(local, 'a.txt', 'a\n');
    const b = localCommit(local, 'b.txt', 'b\n');
    write(local, 'a.txt', 'a2\n');
    write(local, 'c.txt', 'c\n');
    ugit(local, 'add', 'a.txt', 'c.txt');
    ugit(local, 'commit', '--quiet', '-m', 'touch a and add c');
    const c = ugit(local, 'rev-parse', 'HEAD');
    const data = await range(local, { knownOids: [a, b, c] });
    assert.deepEqual(
      data.commits.map(({ oid, subject, paths }) => ({ oid, subject, paths })),
      [
        { oid: a, subject: 'local a.txt', paths: ['a.txt'] },
        { oid: b, subject: 'local b.txt', paths: ['b.txt'] },
        { oid: c, subject: 'touch a and add c', paths: ['a.txt', 'c.txt'] },
      ],
    );
    assert.deepEqual(data.commits[1].parents, [a]);
    assert.deepEqual(data.paths, ['a.txt', 'b.txt', 'c.txt']);
    assert.deepEqual(data.foreignOids, []);
  });

  // Helper criterion: a merge commit is foreign even when its object id is a known session OID.
  test('a merge commit is foreign even when its object id is known', async (t) => {
    const { local } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const first = localCommit(local, 'one.txt', 'one\n');
    ugit(local, 'checkout', '--quiet', '-b', 'side', baseOid);
    const side = localCommit(local, 'side.txt', 'side\n');
    ugit(local, 'checkout', '--quiet', 'feature');
    ugit(local, 'merge', '--quiet', '--no-ff', '-m', 'merge side', 'side');
    const merge = ugit(local, 'rev-parse', 'HEAD');
    const data = await range(local, { knownOids: [first, side, merge] });
    assert.deepEqual(data.foreignOids, [merge]);
  });

  // Helper criterion: a commit absent from knownOids is foreign; known ones are not.
  test('a range containing a foreign commit lists exactly that commit as foreign', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const mine = localCommit(local, 'mine.txt', 'mine\n');
    const theirs = localCommit(local, 'theirs.txt', 'theirs\n');
    const later = localCommit(local, 'later.txt', 'later\n');
    const data = await range(local, { knownOids: [mine, later] });
    assert.equal(data.commits.length, 3);
    assert.deepEqual(data.foreignOids, [theirs]);
  });

  // `git push` sends the real objects, so a replace graft must not hide a commit from the range.
  test('a replace graft cannot hide a foreign commit that a push publishes', async (t) => {
    const { local, remote } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const foreign = localCommit(local, 'foreign.txt', 'foreign\n');
    const session = localCommit(local, 'session.txt', 'session\n');
    ugit(local, 'replace', '--graft', session, baseOid);
    assert.equal(ugit(local, 'rev-list', `${baseOid}..HEAD`), session);

    const data = await range(local, { knownOids: [session] });
    assert.deepEqual(
      data.commits.map(({ oid, parents, paths }) => ({ oid, parents, paths })),
      [
        { oid: foreign, parents: [baseOid], paths: ['foreign.txt'] },
        { oid: session, parents: [foreign], paths: ['session.txt'] },
      ],
    );
    assert.deepEqual(data.paths, ['foreign.txt', 'session.txt']);
    assert.deepEqual(data.foreignOids, [foreign]);

    ugit(local, 'push', '--quiet', 'origin', 'feature');
    assert.equal(ugit(remote, 'cat-file', '-t', foreign), 'commit');
  });

  // For these UTF-8 and printable Latin-1 messages, the subject read from the raw commit object
  // equals what `git log --format=%s` prints; exotic encodings are not held to that equality.
  test('subjects equal git %s for wrapped, Latin-1, blank-led, and signed messages', async (t) => {
    const { container, local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const commitFile = (name, bytes, ...config) => {
      const file = join(container, `${name}.msg`);
      writeFileSync(file, bytes);
      write(local, `${name}.txt`, `${name}\n`);
      ugit(local, 'add', `${name}.txt`);
      ugit(local, ...config, 'commit', '--quiet', '--cleanup=verbatim', '-F', file);
      return ugit(local, 'rev-parse', 'HEAD');
    };
    const wrapped = commitFile('wrapped', 'first line  \nsecond line\r\n\nbody\n');
    const latin1 = commitFile(
      'latin1',
      Buffer.from('café naïve\n\nbody\n', 'latin1'),
      '-c',
      'i18n.commitEncoding=ISO-8859-1',
    );
    assert.match(ugit(local, 'cat-file', 'commit', latin1), /^encoding ISO-8859-1$/m);
    const blankLed = commitFile('blank', '\n \n\t\nreal subject\n\nbody\n');
    // A multi-line `gpgsig` header with a blank continuation line ` ` before the message.
    const raw = [
      `tree ${ugit(local, 'rev-parse', 'HEAD^{tree}')}`,
      `parent ${blankLed}`,
      'author A U Thor <author@example.invalid> 1700000000 +0000',
      'committer A U Thor <author@example.invalid> 1700000000 +0000',
      'gpgsig -----BEGIN PGP SIGNATURE-----',
      ' ',
      ' c2lnbmF0dXJl',
      ' -----END PGP SIGNATURE-----',
      '',
      'signed subject',
      '',
      'body',
      '',
    ].join('\n');
    const hashed = spawnSync('git', ['-C', local, 'hash-object', '-t', 'commit', '-w', '--stdin'], {
      env: UPSTREAM_GIT_ENV,
      input: raw,
      encoding: 'utf8',
    });
    assert.equal(hashed.status, 0, hashed.stderr);
    const signed = hashed.stdout.trim();
    ugit(local, 'update-ref', 'refs/heads/feature', signed);

    const data = await range(local, { knownOids: [wrapped, latin1, blankLed, signed] });
    const subjects = data.commits.map(({ oid, subject }) => [oid, subject]);
    assert.deepEqual(subjects, [
      [wrapped, 'first line second line'],
      [latin1, 'café naïve'],
      [blankLed, 'real subject'],
      [signed, 'signed subject'],
    ]);
    for (const [oid, subject] of subjects) {
      assert.equal(subject, ugit(local, 'log', '-1', '--format=%s', oid), oid);
    }
  });

  // Per-commit paths come from one `diff-tree --stdin` parse. An empty commit and an `-s ours`
  // merge change nothing against their first parent, so neither prints a commit id; a path holding
  // a newline or starting with `:` must stay one path and never pass for a raw metadata record.
  test('per-commit paths equal git diff-tree for empty, ours-merge, newline, and colon cases', async (t) => {
    const { local } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    write(local, 'a\nb.txt', 'newline\n');
    write(local, ':colon', 'colon\n');
    ugit(local, '--literal-pathspecs', 'add', '--', 'a\nb.txt', ':colon');
    ugit(local, 'commit', '--quiet', '-m', 'odd paths');
    const odd = ugit(local, 'rev-parse', 'HEAD');
    ugit(local, 'commit', '--quiet', '--allow-empty', '-m', 'empty');
    const empty = ugit(local, 'rev-parse', 'HEAD');
    ugit(local, 'checkout', '--quiet', '-b', 'side', baseOid);
    const side = localCommit(local, 'side.txt', 'side\n');
    ugit(local, 'checkout', '--quiet', 'feature');
    ugit(local, 'merge', '--quiet', '--no-ff', '-s', 'ours', '-m', 'ours merge', 'side');
    const ours = ugit(local, 'rev-parse', 'HEAD');

    const data = await range(local, { knownOids: [odd, empty, side, ours] });
    const byOid = Object.fromEntries(data.commits.map((commit) => [commit.oid, commit.paths]));
    assert.deepEqual(byOid, {
      [odd]: [':colon', 'a\nb.txt'],
      [empty]: [],
      [side]: ['side.txt'],
      [ours]: [],
    });
    for (const commit of data.commits) {
      const from = commit.parents.length === 0 ? '--root' : commit.parents[0];
      const listed = spawnSync(
        'git',
        [
          '-C',
          local,
          'diff-tree',
          '-r',
          '-z',
          '--no-renames',
          '--name-only',
          '--no-commit-id',
        ].concat([from, commit.oid]),
        { env: UPSTREAM_GIT_ENV, encoding: 'utf8' },
      );
      assert.equal(listed.status, 0, listed.stderr);
      const expected = listed.stdout.split('\0').filter((path) => path !== '');
      assert.deepEqual(commit.paths, expected.sort(), commit.oid);
    }
  });

  // The helper only reads: every Git call is a read-only subcommand, none brings an environment
  // (as the upstream fetch does), and every history read ignores replace objects.
  test('every Git call is a read-only subcommand and no call fetches', async (t) => {
    const { local } = createUpstreamFixture(t);
    const baseOid = ugit(local, 'rev-parse', 'origin/main');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    localCommit(local, 'one.txt', 'one\n');
    ugit(local, 'checkout', '--quiet', '-b', 'side', baseOid);
    localCommit(local, 'side.txt', 'side\n');
    ugit(local, 'checkout', '--quiet', 'feature');
    ugit(local, 'merge', '--quiet', '--no-ff', '-m', 'merge side', 'side');
    const calls = [];
    const capturing = async (call) => {
      calls.push(call);
      return await upstreamRunner(call);
    };
    const read = (fields = {}) =>
      committedRange(
        { root: local, baseRef: 'origin/main', baseBranch: 'main', knownOids: [], ...fields },
        { runner: capturing },
      );

    assert.equal((await read()).commits.length, 3);
    assert.equal((await rejection(read({ baseRef: 'origin/nope' }))).code, 'BASE_UNRESOLVED');
    assert.equal((await read({ baseRef: 'origin/HEAD' })).baseRef, 'refs/remotes/origin/main');
    ugit(local, 'checkout', '--quiet', '--orphan', 'island');
    ugit(local, 'rm', '-r', '--quiet', '--cached', '.');
    ugit(local, 'commit', '--quiet', '--allow-empty', '-m', 'island');
    assert.equal((await read()).commits.length, 1);

    const readOnly = new Set([
      'rev-parse',
      'symbolic-ref',
      'check-ref-format',
      'for-each-ref',
      'rev-list',
      'cat-file',
      'diff-tree',
      'merge-base',
      'ls-tree',
    ]);
    const history = new Set(['rev-list', 'cat-file', 'diff-tree', 'merge-base', 'ls-tree']);
    // The base peel `rev-parse --verify -q <ref>^{commit}` is a history read as well; the other
    // `rev-parse` calls only read the repository layout and HEAD.
    const isPeel = (subcommand, args) =>
      subcommand === 'rev-parse' && args.at(-1).endsWith('^{commit}');
    const seen = new Set();
    let peels = 0;
    for (const call of calls) {
      assert.equal(call.executable, 'git');
      assert.equal(call.env, undefined, call.args.join(' '));
      assert.deepEqual(call.args.slice(0, 2), ['-C', local]);
      const globals = [];
      let index = 2;
      while (call.args[index].startsWith('-')) globals.push(call.args[index++]);
      const subcommand = call.args[index];
      assert.ok(readOnly.has(subcommand), call.args.join(' '));
      if (history.has(subcommand) || isPeel(subcommand, call.args)) {
        assert.deepEqual(globals, ['--no-replace-objects'], call.args.join(' '));
      }
      if (isPeel(subcommand, call.args)) peels += 1;
      seen.add(subcommand);
    }
    assert.deepEqual([...seen].sort(), [...readOnly].sort());
    assert.ok(peels > 0, 'no base peel was captured');
  });

  // Helper criterion: a branch without upstream config still yields its range against origin/<base>.
  // The range never depends on upstream configuration: setting one later changes nothing.
  test('a no-upstream branch still yields its range against the origin base', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const one = localCommit(local, 'one.txt', 'one\n');
    assert.equal((await status(local, false)).state, 'no-upstream');
    const data = await range(local, { knownOids: [one] });
    assert.equal(data.baseRef, 'refs/remotes/origin/main');
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [one],
    );
    ugit(local, 'branch', '--quiet', '--set-upstream-to', 'origin/main');
    assert.equal((await status(local, false)).state, 'ahead');
    assert.deepEqual(await range(local, { knownOids: [one] }), data);
  });

  // Helper criterion: only origin tracking refs are valid bases; another remote never stands in.
  test('a non-origin base ref is BASE_UNRESOLVED even when it exists', async (t) => {
    const { local, remote } = createUpstreamFixture(t);
    ugit(local, 'remote', 'add', 'upstream', remote);
    ugit(local, 'fetch', '--quiet', 'upstream');
    assert.ok(ugit(local, 'rev-parse', 'refs/remotes/upstream/main'));
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    localCommit(local, 'one.txt', 'one\n');
    for (const baseRef of ['upstream/main', 'refs/remotes/upstream/main']) {
      const error = await rejection(range(local, { baseRef }));
      assert.equal(error.code, 'BASE_UNRESOLVED', baseRef);
    }
  });

  // Helper criterion: each fail-closed error code surfaces through its own trigger.
  test('each error code is reported for its own trigger', async (t) => {
    const { local } = createUpstreamFixture(t);
    const failure = async (fields) => {
      const error = await rejection(range(local, fields));
      return [error.code, error.exitCode];
    };
    // The current branch is the base ref's branch, then the caller's base branch.
    assert.deepEqual(await failure({}), ['HEAD_IS_BASE', 8]);
    ugit(local, 'checkout', '--quiet', '-b', 'trunk');
    assert.deepEqual(await failure({ baseBranch: 'trunk' }), ['HEAD_IS_BASE', 8]);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    assert.deepEqual(await failure({ baseRef: 'origin/nope' }), ['BASE_UNRESOLVED', 8]);
    assert.deepEqual(await failure({ knownOids: ['abc'] }), ['INVALID_PAYLOAD', 2]);
    ugit(local, 'checkout', '--quiet', '--detach');
    assert.deepEqual(await failure({}), ['DETACHED_HEAD', 8]);
  });

  // Scenario: clean checkout, one session commit ahead of its pushed origin/<branch>.
  test('scenario: clean, one session commit ahead', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    ugit(local, 'push', '--quiet', '-u', 'origin', 'feature');
    const session = localCommit(local, 'session.txt', 'session\n');
    const state = await status(local, false);
    assert.equal(state.state, 'ahead');
    assert.equal(state.upstream, 'origin/feature');
    const data = await range(local, { knownOids: [session] });
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [session],
    );
    assert.deepEqual(data.foreignOids, []);
  });

  // Scenario: clean session branch that never got an upstream.
  test('scenario: clean no-upstream session branch', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'session');
    const a = localCommit(local, 'a.txt', 'a\n');
    const b = localCommit(local, 'b.txt', 'b\n');
    assert.equal((await status(local, false)).state, 'no-upstream');
    const data = await range(local, { knownOids: [a, b] });
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [a, b],
    );
    assert.deepEqual(data.foreignOids, []);
  });

  // Scenario: branch already pushed (up-to-date) still has a non-empty range against origin/main.
  test('scenario: clean up-to-date after an earlier push', async (t) => {
    const { local } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const pushed = localCommit(local, 'pushed.txt', 'pushed\n');
    ugit(local, 'push', '--quiet', '-u', 'origin', 'feature');
    const state = await status(local, false);
    assert.equal(state.state, 'up-to-date');
    assert.equal(state.upstream, 'origin/feature');
    const data = await range(local, { knownOids: [pushed] });
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [pushed],
    );
    assert.deepEqual(data.foreignOids, []);
  });

  // Scenario: agent worktree branch tracks origin/main; the base moved, so upstream-status says
  // diverged while the range against origin/main still lists only the session commits.
  test('scenario: agent worktree tracking origin/main diverged after the base moved', async (t) => {
    const { local, seed } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'agent', '--track', 'origin/main');
    const session = localCommit(local, 'session.txt', 'session\n');
    publish(seed, 'base moved', () => write(seed, 'moved.txt', 'moved\n'));
    ugit(local, 'fetch', '--quiet', 'origin');
    const state = await status(local, false);
    assert.equal(state.state, 'diverged');
    assert.equal(state.upstream, 'origin/main');
    const data = await range(local, { knownOids: [session] });
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [session],
    );
    assert.deepEqual(data.paths, ['session.txt']);
    assert.deepEqual(data.foreignOids, []);
  });

  // Scenario: session branch forked from a local base with unpushed commits; those base commits
  // are part of the range and foreign.
  test('scenario: branch forked from a local base with unpushed commits', async (t) => {
    const { local } = createUpstreamFixture(t);
    const unpushed = localCommit(local, 'unpushed.txt', 'unpushed\n');
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const session = localCommit(local, 'session.txt', 'session\n');
    const data = await range(local, { knownOids: [session] });
    assert.deepEqual(
      data.commits.map((commit) => commit.oid),
      [unpushed, session],
    );
    assert.deepEqual(data.foreignOids, [unpushed]);
  });

  // Scenario: checkout on the base branch with local commits is refused, not delivered.
  test('scenario: checkout on the base branch with local commits is HEAD_IS_BASE', async (t) => {
    const { local } = createUpstreamFixture(t);
    const commit = localCommit(local, 'local.txt', 'local\n');
    const error = await rejection(range(local, { knownOids: [commit] }));
    assert.equal(error.code, 'HEAD_IS_BASE');
  });

  // Scenario: the remote branch was deleted and pruned; upstream-status reports upstream-gone.
  test('scenario: upstream-gone after the remote branch was deleted and pruned', async (t) => {
    const { local, seed } = createUpstreamFixture(t);
    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const session = localCommit(local, 'session.txt', 'session\n');
    ugit(local, 'push', '--quiet', '-u', 'origin', 'feature');
    ugit(seed, 'push', '--quiet', 'origin', '--delete', 'feature');
    ugit(local, 'fetch', '--quiet', '--prune', 'origin');
    const state = await status(local, false);
    assert.equal(state.state, 'upstream-gone');
    const data = await range(local, { knownOids: [session] });
    assert.equal(data.commits.length, 1);
  });

  test('the CLI names the operation and reports failures with exit status 8', async (t) => {
    const { local } = createUpstreamFixture(t);
    const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
    const cli = (input) =>
      spawnSync(process.execPath, [script, 'committed-range'], {
        input: JSON.stringify(input),
        env: UPSTREAM_GIT_ENV,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const payload = { root: local, baseRef: 'origin/main', baseBranch: 'main', knownOids: [] };

    const onBase = cli(payload);
    assert.equal(onBase.status, 8);
    assert.equal(JSON.parse(onBase.stdout).error.code, 'HEAD_IS_BASE');

    ugit(local, 'checkout', '--quiet', '-b', 'feature');
    const commit = localCommit(local, 'one.txt', 'one\n');
    const ok = cli({ ...payload, knownOids: [commit] });
    assert.equal(ok.status, 0, ok.stderr);
    const envelope = JSON.parse(ok.stdout);
    assert.equal(envelope.ok, true);
    assert.equal(envelope.operation, 'committed-range');
    assert.equal(envelope.dryRun, false);
    assert.deepEqual(envelope.data.foreignOids, []);
    assert.deepEqual(envelope.data.paths, ['one.txt']);
  });
});

describe('local-merge', () => {
  // A repository without any remote. `sourceRoot` is the main checkout and the runtime-state root;
  // `deliveryRoot` is a linked worktree on branch `delivery`, created from `main` at
  // `creationOid`. With `onBase: false` the source sits on `work`, at the same commit, so no
  // worktree has `main` checked out.
  function createLocalFixture(t, { onBase = true } = {}) {
    const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-local-merge-')));
    t.after(() => rmSync(container, { recursive: true, force: true }));
    const sourceRoot = join(container, 'source');
    const deliveryRoot = join(container, 'delivery');
    mkdirSync(sourceRoot);
    ugit(sourceRoot, 'init', '--quiet', '--initial-branch=main');
    configureClone(sourceRoot);
    write(sourceRoot, '.gitignore', 'ignored.txt\n');
    ugit(sourceRoot, 'add', '.');
    ugit(sourceRoot, 'commit', '--quiet', '-m', 'initial');
    for (const name of [
      'working.txt',
      'partial.txt',
      'delete.txt',
      'rename.txt',
      'shared.txt',
      'other-staged.txt',
      'other-unstaged.txt',
      'skip.txt',
      'assume.txt',
    ]) {
      write(sourceRoot, name, `${name} first\nmiddle\n${name} last\n`);
    }
    ugit(sourceRoot, 'add', '.');
    ugit(sourceRoot, 'commit', '--quiet', '-m', 'fixture');
    if (!onBase) ugit(sourceRoot, 'checkout', '--quiet', '-b', 'work');
    ugit(sourceRoot, 'worktree', 'add', '--quiet', '-b', 'delivery', deliveryRoot, 'main');
    return {
      container,
      sourceRoot,
      deliveryRoot,
      creationOid: ugit(sourceRoot, 'rev-parse', 'main'),
      hookLog: join(container, 'hook.log'),
    };
  }

  // Installs every hook the local path could trigger; each appends its name to `hookLog`.
  function installHooks(fixture) {
    for (const name of [
      'reference-transaction',
      'post-checkout',
      'post-merge',
      'pre-merge-commit',
      'prepare-commit-msg',
      'commit-msg',
    ]) {
      const hook = join(fixture.sourceRoot, '.git', 'hooks', name);
      write(
        fixture.sourceRoot,
        `.git/hooks/${name}`,
        `#!/bin/sh\necho ${name} >> '${fixture.hookLog}'\n`,
      );
      chmodSync(hook, 0o755);
    }
  }

  function gitWith(root, env, args, input) {
    const result = spawnSync('git', ['-C', root, ...args], {
      env: { ...UPSTREAM_GIT_ENV, ...env },
      input,
      encoding: null,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    assert.equal(result.status, 0, result.stderr?.toString('utf8'));
    return result.stdout.toString('utf8').trim();
  }

  // Commits `files` (path -> content) on `branch` through plumbing, without any checkout.
  function commitOnBranch(fixture, branch, files, message = 'base change') {
    const parent = ugit(fixture.sourceRoot, 'rev-parse', `refs/heads/${branch}`);
    const env = { GIT_INDEX_FILE: join(fixture.container, 'plumbing-index') };
    gitWith(fixture.sourceRoot, env, ['read-tree', parent]);
    for (const [repoPath, content] of Object.entries(files)) {
      const oid = gitWith(fixture.sourceRoot, env, ['hash-object', '-w', '--stdin'], content);
      gitWith(fixture.sourceRoot, env, [
        'update-index',
        '--add',
        '--cacheinfo',
        `100644,${oid},${repoPath}`,
      ]);
    }
    const tree = gitWith(fixture.sourceRoot, env, ['write-tree']);
    const commit = gitWith(fixture.sourceRoot, env, [
      'commit-tree',
      tree,
      '-p',
      parent,
      '-m',
      message,
    ]);
    ugit(fixture.sourceRoot, 'update-ref', `refs/heads/${branch}`, commit, parent);
    rmSync(env.GIT_INDEX_FILE, { force: true });
    return commit;
  }

  // Binds `selection` in the source, transfers it into the delivery worktree and commits it there.
  async function deliver(fixture, selection) {
    const { sourceRoot, deliveryRoot } = fixture;
    const manifest = await bindSelectionManifest(
      { sourceRoot, selection },
      { runner: upstreamRunner },
    );
    await transferSelection(
      { manifest, sourceRoot, deliveryRoot, deliveryReceipt: deliveryReceipt(deliveryRoot) },
      { runner: upstreamRunner, apply: true },
    );
    const endpoints = manifest.entries.flatMap((entry) =>
      entry.renameFrom === null ? [entry.path] : [entry.renameFrom, entry.path],
    );
    ugit(deliveryRoot, 'add', '-A', '--', ...endpoints);
    ugit(deliveryRoot, 'commit', '--quiet', '-m', 'delivered');
    return { manifest, tipOid: ugit(deliveryRoot, 'rev-parse', 'HEAD') };
  }

  function preflightPayload(fixture, localBranch = 'main') {
    return { sourceRoot: fixture.sourceRoot, runtimeStateRoot: fixture.sourceRoot, localBranch };
  }

  function updatePayload(fixture, delivered, overrides = {}) {
    return {
      ...preflightPayload(fixture),
      manifest: delivered.manifest,
      deliveryBranch: 'delivery',
      creationOid: fixture.creationOid,
      expectedOid: fixture.creationOid,
      targetOid: delivered.tipOid,
      ...overrides,
    };
  }

  function mergeCommitPayload(fixture, delivered, expectedOid, overrides = {}) {
    return {
      manifest: delivered.manifest,
      runtimeStateRoot: fixture.sourceRoot,
      deliveryRoot: fixture.deliveryRoot,
      deliveryBranch: 'delivery',
      deliveryTipOid: delivered.tipOid,
      localBranch: 'main',
      expectedOid,
      message: 'Merge the delivered change',
      ...overrides,
    };
  }

  function restorePayload(fixture, tipOid, mergeOid) {
    return {
      runtimeStateRoot: fixture.sourceRoot,
      deliveryRoot: fixture.deliveryRoot,
      deliveryBranch: 'delivery',
      deliveryTipOid: tipOid,
      mergeOid,
    };
  }

  // The actual return branch is the CAS target, including when it diverges from delivery.
  for (const divergent of [false, true]) {
    test(`direct local merge prepares and applies the exact ${divergent ? 'merge commit' : 'fast-forward'} on the return branch`, async (t) => {
      const fixture = createLocalFixture(t, { onBase: false });
      ugit(fixture.sourceRoot, 'branch', 'return-branch', fixture.creationOid);
      write(fixture.deliveryRoot, 'delivered.txt', 'delivery\n');
      ugit(fixture.deliveryRoot, 'add', 'delivered.txt');
      ugit(fixture.deliveryRoot, 'commit', '--quiet', '-m', 'delivery');
      const tip = ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD');
      const base = divergent
        ? commitOnBranch(fixture, 'return-branch', { 'base.txt': 'base\n' })
        : fixture.creationOid;
      const input = {
        runtimeStateRoot: fixture.sourceRoot,
        localBranch: 'return-branch',
        deliveryBranch: 'delivery',
        deliveryTipOid: tip,
        expectedOid: base,
        message: 'Merge delivery',
      };
      const script = fileURLToPath(
        new URL('../src/scripts/delivery-selection.mjs', import.meta.url),
      );
      const cli = (payload) =>
        spawnSync(process.execPath, [script, 'local-merge-direct', '--apply'], {
          input: JSON.stringify(payload),
          env: UPSTREAM_GIT_ENV,
          encoding: 'utf8',
        });
      const prepared = cli(input);
      assert.equal(prepared.status, 0, prepared.stderr || prepared.stdout);
      const candidate = JSON.parse(prepared.stdout).data;
      assert.equal(candidate.kind, divergent ? 'merge' : 'fast-forward');
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'return-branch'), base);
      if (divergent)
        assert.equal(
          ugit(fixture.sourceRoot, 'show', '-s', '--format=%P', candidate.targetOid),
          `${base} ${tip}`,
        );
      else assert.equal(candidate.targetOid, tip);
      const { message, ...binding } = input;
      const applied = cli({ ...binding, targetOid: candidate.targetOid });
      assert.equal(applied.status, 0, applied.stderr || applied.stdout);
      assert.equal(JSON.parse(applied.stdout).data.status, 'applied');
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'return-branch'), candidate.targetOid);
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    });
  }

  test('direct local merge loses the return-branch CAS without overwriting the concurrent tip', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    ugit(fixture.sourceRoot, 'branch', 'return-branch', fixture.creationOid);
    write(fixture.deliveryRoot, 'delivered.txt', 'delivery\n');
    ugit(fixture.deliveryRoot, 'add', 'delivered.txt');
    ugit(fixture.deliveryRoot, 'commit', '--quiet', '-m', 'delivery');
    const tip = ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD');
    const concurrent = ugit(
      fixture.sourceRoot,
      'commit-tree',
      `${fixture.creationOid}^{tree}`,
      '-p',
      fixture.creationOid,
      '-m',
      'concurrent',
    );
    const error = await rejection(
      run(
        localMergeDirect,
        {
          runtimeStateRoot: fixture.sourceRoot,
          localBranch: 'return-branch',
          deliveryBranch: 'delivery',
          deliveryTipOid: tip,
          expectedOid: fixture.creationOid,
          targetOid: tip,
        },
        {
          apply: true,
          onPhase: (name) => {
            if (name === 'beforeRefUpdate')
              ugit(
                fixture.sourceRoot,
                'update-ref',
                'refs/heads/return-branch',
                concurrent,
                fixture.creationOid,
              );
          },
        },
      ),
    );
    assert.equal(error.code, 'BASE_CAS_LOST');
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'return-branch'), concurrent);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'delivery'), tip);
  });

  function directFastForward(fixture) {
    write(fixture.deliveryRoot, 'direct.txt', 'delivery\n');
    ugit(fixture.deliveryRoot, 'add', 'direct.txt');
    ugit(fixture.deliveryRoot, 'commit', '--quiet', '-m', 'delivery');
    const tip = ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD');
    return {
      runtimeStateRoot: fixture.sourceRoot,
      localBranch: 'main',
      deliveryBranch: 'delivery',
      deliveryTipOid: tip,
      expectedOid: fixture.creationOid,
      targetOid: tip,
    };
  }

  for (const failure of [
    'checkout response',
    'checkout response with a dirtied worktree',
    'first HEAD read',
    'every HEAD read',
  ]) {
    test(`direct local merge preserves an attached candidate after losing the ${failure}`, async (t) => {
      const fixture = createLocalFixture(t);
      const input = directFastForward(fixture);
      const dirtied = failure === 'checkout response with a dirtied worktree';
      let attached = false;
      let lost = false;
      const runner = async (call) => {
        const result = await upstreamRunner(call);
        if (call.args.includes('checkout') && call.args.at(-1) === 'main') {
          assert.equal(result.status, 0);
          attached = true;
          if (dirtied) write(fixture.sourceRoot, 'direct.txt', 'concurrent edit\n');
          if (failure.startsWith('checkout response')) throw new Error('lost checkout response');
        }
        if (
          attached &&
          call.args.includes('rev-parse') &&
          call.args.at(-1) === 'HEAD' &&
          (failure === 'every HEAD read' || (failure === 'first HEAD read' && !lost))
        ) {
          lost = true;
          return { status: 128, stdout: '', stderr: 'unreadable HEAD' };
        }
        return result;
      };
      const applying = localMergeDirect(input, { runner, apply: true });
      if (dirtied || failure === 'every HEAD read') {
        const error = await rejection(applying);
        assert.equal(error.details.mutationMayHaveSucceeded, true);
        assert.equal(error.details.worktreeRestored, false);
        assert.equal(error.details.refRestored, null);
      } else {
        assert.equal((await applying).status, 'applied');
      }
      assert.equal(ugit(fixture.sourceRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'HEAD'), input.targetOid);
      assert.equal(
        ugit(fixture.sourceRoot, 'status', '--porcelain'),
        dirtied ? 'M direct.txt' : '',
      );
      if (dirtied) {
        assert.equal(
          readFileSync(join(fixture.sourceRoot, 'direct.txt'), 'utf8'),
          'concurrent edit\n',
        );
      }
    });
  }

  // The equivalent ref value belongs to another writer when our update never reaches Git.
  function lostEquivalentUpdate(fixture, tip) {
    return async (call) => {
      if (call.args.includes('update-ref') && call.args.at(-2) === tip) {
        ugit(fixture.sourceRoot, 'update-ref', 'refs/heads/main', tip, fixture.creationOid);
        throw new Error('lost own update response');
      }
      return await upstreamRunner(call);
    };
  }

  test('direct local merge preserves an equivalent concurrent write after losing its CAS result', async (t) => {
    const fixture = createLocalFixture(t);
    const input = directFastForward(fixture);
    const error = await rejection(
      localMergeDirect(input, {
        runner: lostEquivalentUpdate(fixture, input.targetOid),
        apply: true,
      }),
    );
    assert.equal(error.code, 'BASE_CAS_LOST');
    assert.equal(error.details.mutationMayHaveSucceeded, true);
    assert.equal(error.details.refRestored, null);
    assert.equal(error.details.baseRef, 'refs/heads/main');
    assert.equal(error.details.expectedOid, input.expectedOid);
    assert.equal(error.details.actualOid, input.targetOid);
    assert.equal(error.details.targetOid, input.targetOid);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), input.targetOid);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'delivery'), input.targetOid);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
    assert.equal(ugit(fixture.sourceRoot, 'status', '--porcelain'), '');
  });

  test('local merge preserves an equivalent concurrent write after losing its CAS result', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const indexPath = join(fixture.sourceRoot, '.git', 'index');
    const index = readFileSync(indexPath);
    const error = await rejection(
      localMerge(updatePayload(fixture, delivered), {
        runner: lostEquivalentUpdate(fixture, delivered.tipOid),
        apply: true,
      }),
    );
    assert.equal(error.code, 'BASE_CAS_LOST');
    assert.equal(error.details.mutationMayHaveSucceeded, true);
    assert.equal(error.details.refRestored, null);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), delivered.tipOid);
    assert.deepEqual(readFileSync(indexPath), index);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('direct local merge binds the CLI to the requested checkout under inherited Git overrides', (t) => {
    const fixture = createLocalFixture(t);
    const decoy = createLocalFixture(t);
    const input = directFastForward(fixture);
    const decoyGit = join(decoy.sourceRoot, '.git');
    const decoyIndex = join(decoyGit, 'index');
    const indexBefore = readFileSync(decoyIndex);
    const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
    const applied = spawnSync(process.execPath, [script, 'local-merge-direct', '--apply'], {
      input: JSON.stringify(input),
      env: {
        ...UPSTREAM_GIT_ENV,
        GIT_DIR: decoyGit,
        GIT_COMMON_DIR: decoyGit,
        GIT_WORK_TREE: decoy.sourceRoot,
        GIT_OBJECT_DIRECTORY: join(decoyGit, 'objects'),
        GIT_INDEX_FILE: decoyIndex,
      },
      encoding: 'utf8',
    });
    assert.equal(applied.status, 0, applied.stderr || applied.stdout);
    assert.equal(JSON.parse(applied.stdout).data.status, 'applied');
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), input.targetOid);
    assert.equal(ugit(fixture.sourceRoot, 'status', '--porcelain'), '');
    assert.equal(ugit(decoy.sourceRoot, 'rev-parse', 'main'), decoy.creationOid);
    assert.deepEqual(readFileSync(decoyIndex), indexBefore);
  });

  test('both local merge routes reject repository grafts before evaluating the candidate', async (t) => {
    const fixture = createLocalFixture(t);
    const input = directFastForward(fixture);
    write(fixture.sourceRoot, '.git/info/grafts', `${input.targetOid}\n`);
    const direct = await rejection(run(localMergeDirect, input, { apply: true }));
    const selected = await rejection(run(localMerge, preflightPayload(fixture)));
    for (const error of [direct, selected]) {
      assert.equal(error.code, 'COMMAND_FAILED');
      assert.match(error.message, /Git grafts/);
    }
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), input.expectedOid);
    assert.equal(ugit(fixture.sourceRoot, 'status', '--porcelain'), '');
  });

  const run = (operation, input, options = {}) =>
    operation(input, { runner: upstreamRunner, ...options });

  function statusMap(root) {
    const result = spawnSync(
      'git',
      ['-C', root, 'status', '--porcelain=v2', '-z', '--untracked-files=all', '--ignored=matching'],
      { env: UPSTREAM_GIT_ENV, encoding: null },
    );
    const parsed = parsePorcelainV2Z(result.stdout);
    const map = Object.fromEntries(
      parsed.entries.map((entry) => [
        entry.path,
        entry.untracked ? '??' : `${entry.indexStatus}${entry.worktreeStatus}`,
      ]),
    );
    for (const ignored of parsed.ignored) map[ignored] = '!!';
    return map;
  }

  function indexEntries(root, paths) {
    return ugit(root, 'ls-files', '--stage', '-v', '--', ...paths);
  }

  function headEntry(root, repoPath) {
    const line = ugit(root, 'ls-tree', 'HEAD', '--', repoPath);
    if (line === '') return null;
    const [mode, , oid] = line.split('\t')[0].split(' ');
    return { mode, oid };
  }

  function stageZeroEntry(root, repoPath) {
    const line = ugit(root, 'ls-files', '--stage', '--', repoPath);
    if (line === '') return null;
    const [mode, oid, stage] = line.split('\t')[0].split(' ');
    assert.equal(stage, '0', repoPath);
    return { mode, oid };
  }

  function leftoverLocks(root) {
    return readdirSync(join(root, '.git')).filter(
      (name) => name === 'index.lock' || name.startsWith('index.local-merge-'),
    );
  }

  test('preflight classifies the source checkout of a repository without any remote', async (t) => {
    const fixture = createLocalFixture(t);
    assert.equal(ugit(fixture.sourceRoot, 'remote'), '');
    const onBase = await run(localMerge, preflightPayload(fixture));
    assert.deepEqual(onBase, {
      mode: 'preflight',
      status: 'ready',
      localBranch: 'main',
      baseRef: 'refs/heads/main',
      baseOid: fixture.creationOid,
      sourceRoot: fixture.sourceRoot,
      sourceBranch: 'main',
      checkout: 'source-on-base',
      hooksSkipped: true,
      applied: false,
    });

    ugit(fixture.sourceRoot, 'checkout', '--quiet', '-b', 'work');
    const offBase = await run(localMerge, preflightPayload(fixture));
    assert.equal(offBase.checkout, 'source-off-base');
    assert.equal(offBase.sourceBranch, 'work');

    ugit(fixture.sourceRoot, 'checkout', '--quiet', '--detach');
    const detached = await run(localMerge, preflightPayload(fixture));
    assert.equal(detached.checkout, 'source-detached');
    assert.equal(detached.sourceBranch, null);

    const applied = await rejection(run(localMerge, preflightPayload(fixture), { apply: true }));
    assert.equal(applied.code, 'INVALID_PAYLOAD');
  });

  test('a tag, raw object id, revision expression or shadowing tag is BASE_NOT_LOCAL_BRANCH', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    ugit(fixture.sourceRoot, 'tag', 'v1', 'main');
    const cases = [
      ['v1', 'missing'],
      [fixture.creationOid, 'missing'],
      ['main~1', 'malformed'],
      ['@{-1}', 'malformed'],
      ['-main', 'malformed'],
      ['refs/heads/main', 'missing'],
    ];
    for (const [localBranch, reason] of cases) {
      const error = await rejection(run(localMerge, preflightPayload(fixture, localBranch)));
      assert.equal(error.code, 'BASE_NOT_LOCAL_BRANCH', localBranch);
      assert.equal(error.details.reason, reason, localBranch);
    }
    ugit(fixture.sourceRoot, 'tag', 'main', 'main');
    const shadowed = await rejection(run(localMerge, preflightPayload(fixture)));
    assert.equal(shadowed.code, 'BASE_NOT_LOCAL_BRANCH');
    assert.equal(shadowed.details.reason, 'shadowed-by-tag');
  });

  test('an off-base fast-forward moves only the base ref, runs no hook and leaves the source untouched', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    write(sourceRoot, 'new.txt', 'selected untracked\n');
    write(sourceRoot, 'other-staged.txt', 'unselected staged\n');
    ugit(sourceRoot, 'add', '--', 'other-staged.txt');
    write(sourceRoot, 'other-unstaged.txt', 'unselected unstaged\n');
    write(sourceRoot, 'ignored.txt', 'ignored\n');
    const delivered = await deliver(fixture, [
      { path: 'working.txt', state: 'working' },
      { path: 'new.txt', state: 'working' },
    ]);
    installHooks(fixture);
    const paths = [
      'working.txt',
      'new.txt',
      'other-staged.txt',
      'other-unstaged.txt',
      'ignored.txt',
    ];
    const before = { snapshot: checkoutSnapshot(sourceRoot, paths), status: statusMap(sourceRoot) };

    const preview = await run(localMerge, updatePayload(fixture, delivered));
    assert.equal(preview.status, 'ready');
    assert.equal(preview.applied, false);
    assert.equal(preview.kind, 'fast-forward');
    assert.equal(preview.checkout, 'source-off-base');
    assert.equal(preview.hooksSkipped, true);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), fixture.creationOid);

    const applied = await run(localMerge, updatePayload(fixture, delivered), { apply: true });
    assert.equal(applied.status, 'applied');
    assert.equal(applied.newBaseOid, delivered.tipOid);
    assert.equal(applied.hooksSkipped, true);
    assert.equal(Object.hasOwn(applied, 'alignedPaths'), false);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), delivered.tipOid);
    assert.deepEqual(
      { snapshot: checkoutSnapshot(sourceRoot, paths), status: statusMap(sourceRoot) },
      before,
    );
    const reflog = ugit(sourceRoot, 'reflog', '-1', '--format=%gs', 'refs/heads/main');
    assert.equal(reflog, 'local merge: fast-forward');
    assert.doesNotMatch(reflog, /effective/i);
    assert.equal(existsSync(fixture.hookLog), false);

    const again = await run(localMerge, updatePayload(fixture, delivered), { apply: true });
    assert.equal(again.status, 'already-integrated');
    assert.equal(again.applied, false);

    // Control: the installed reference-transaction hook does fire on an ordinary ref update.
    ugit(sourceRoot, 'update-ref', 'refs/heads/control', 'HEAD');
    assert.match(readFileSync(fixture.hookLog, 'utf8'), /reference-transaction/);
  });

  test('an on-base update aligns only the selected index entries and preserves all other state', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'partial.txt', 'partial staged\n');
    ugit(sourceRoot, 'add', '--', 'partial.txt');
    write(sourceRoot, 'partial.txt', 'partial working remainder\n');
    write(sourceRoot, 'working.txt', 'selected working\n');
    write(sourceRoot, 'new.txt', 'selected untracked\n');
    unlinkSync(join(sourceRoot, 'delete.txt'));
    ugit(sourceRoot, 'mv', 'rename.txt', 'renamed.txt');
    write(sourceRoot, 'other-staged.txt', 'unselected staged\n');
    ugit(sourceRoot, 'add', '--', 'other-staged.txt');
    write(sourceRoot, 'other-unstaged.txt', 'unselected unstaged\n');
    write(sourceRoot, 'scratch.txt', 'unselected untracked\n');
    write(sourceRoot, 'ignored.txt', 'ignored bytes\n');
    ugit(sourceRoot, 'update-index', '--skip-worktree', 'skip.txt');
    write(sourceRoot, 'skip.txt', 'hidden by skip-worktree\n');
    ugit(sourceRoot, 'update-index', '--assume-unchanged', 'assume.txt');
    write(sourceRoot, 'assume.txt', 'hidden by assume-unchanged\n');
    const delivered = await deliver(fixture, [
      { path: 'partial.txt', state: 'staged' },
      { path: 'working.txt', state: 'working' },
      { path: 'new.txt', state: 'working' },
      { path: 'delete.txt', state: 'working' },
      { path: 'renamed.txt', state: 'staged' },
    ]);
    installHooks(fixture);
    const unselected = [
      '.gitignore',
      'shared.txt',
      'other-staged.txt',
      'other-unstaged.txt',
      'skip.txt',
      'assume.txt',
    ];
    const files = [...unselected, 'scratch.txt', 'ignored.txt'];
    const before = {
      index: indexEntries(sourceRoot, unselected),
      bytes: files.map((name) => readFileSync(join(sourceRoot, name), 'utf8')),
    };
    assert.match(before.index, /^S .*\tskip\.txt$/m);
    assert.match(before.index, /^h .*\tassume\.txt$/m);

    const preview = await run(localMerge, updatePayload(fixture, delivered));
    assert.equal(preview.status, 'ready');
    assert.equal(preview.checkout, 'source-on-base');
    const applied = await run(localMerge, updatePayload(fixture, delivered), { apply: true });
    assert.equal(applied.status, 'applied');
    assert.deepEqual(applied.alignedPaths, [
      'delete.txt',
      'new.txt',
      'partial.txt',
      'rename.txt',
      'renamed.txt',
      'working.txt',
    ]);

    assert.equal(ugit(sourceRoot, 'rev-parse', 'HEAD'), delivered.tipOid);
    assert.equal(ugit(sourceRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/main');
    for (const repoPath of applied.alignedPaths) {
      assert.deepEqual(
        stageZeroEntry(sourceRoot, repoPath),
        headEntry(sourceRoot, repoPath),
        repoPath,
      );
    }
    assert.equal(indexEntries(sourceRoot, unselected), before.index);
    assert.deepEqual(
      files.map((name) => readFileSync(join(sourceRoot, name), 'utf8')),
      before.bytes,
    );
    assert.equal(
      readFileSync(join(sourceRoot, 'partial.txt'), 'utf8'),
      'partial working remainder\n',
    );
    assert.deepEqual(statusMap(sourceRoot), {
      'partial.txt': '.M',
      'other-staged.txt': 'M.',
      'other-unstaged.txt': '.M',
      'scratch.txt': '??',
      'ignored.txt': '!!',
    });
    assert.deepEqual(leftoverLocks(sourceRoot), []);
    assert.equal(existsSync(fixture.hookLog), false);
  });

  test('a held index.lock stops the on-base update and stays in place', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const lock = join(fixture.sourceRoot, '.git', 'index.lock');
    writeFileSync(lock, 'held by another process');
    const index = readFileSync(join(fixture.sourceRoot, '.git', 'index'));

    const error = await rejection(
      run(localMerge, updatePayload(fixture, delivered), { apply: true }),
    );
    assert.equal(error.code, 'INDEX_LOCKED');
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    assert.equal(readFileSync(lock, 'utf8'), 'held by another process');
    assert.deepEqual(readFileSync(join(fixture.sourceRoot, '.git', 'index')), index);
  });

  test('a lost compare-and-swap keeps the other writer value and releases the index lock', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const index = readFileSync(join(fixture.sourceRoot, '.git', 'index'));
    const other = ugit(
      fixture.sourceRoot,
      'commit-tree',
      `${fixture.creationOid}^{tree}`,
      '-p',
      fixture.creationOid,
      '-m',
      'other writer',
    );

    const error = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'beforeRefUpdate') {
            ugit(fixture.sourceRoot, 'update-ref', 'refs/heads/main', other);
          }
        },
      }),
    );
    assert.equal(error.code, 'BASE_CAS_LOST');
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), other);
    assert.deepEqual(readFileSync(join(fixture.sourceRoot, '.git', 'index')), index);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('a selected working path staged after it was selected stops the update and keeps the staged entry', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);

    const error = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'beforeIndexLock') {
            write(fixture.sourceRoot, 'working.txt', 'concurrently staged\n');
            ugit(fixture.sourceRoot, 'add', 'working.txt');
            write(fixture.sourceRoot, 'working.txt', 'selected working\n');
          }
        },
      }),
    );
    assert.equal(error.code, 'SELECTED_PATH_DRIFT');
    assert.deepEqual(error.details.drift, [{ kind: 'staged', path: 'working.txt' }]);
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    const staged = ugit(fixture.sourceRoot, 'cat-file', 'blob', ':working.txt');
    assert.equal(staged, 'concurrently staged');
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('a partially staged working selection restaged with other content after it was selected stops the update and keeps the staged entry', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'partial.txt', 'staged when selected\n');
    ugit(fixture.sourceRoot, 'add', 'partial.txt');
    write(fixture.sourceRoot, 'partial.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'partial.txt', state: 'working' }]);

    const error = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'beforeIndexLock') {
            write(fixture.sourceRoot, 'partial.txt', 'concurrently staged\n');
            ugit(fixture.sourceRoot, 'add', 'partial.txt');
            write(fixture.sourceRoot, 'partial.txt', 'selected working\n');
          }
        },
      }),
    );
    assert.equal(error.code, 'SELECTED_PATH_DRIFT');
    assert.deepEqual(error.details.drift, [{ kind: 'staged', path: 'partial.txt' }]);
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    assert.equal(
      ugit(fixture.sourceRoot, 'cat-file', 'blob', ':partial.txt'),
      'concurrently staged',
    );
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('a manifest bound without source index entries still catches a path staged after it was selected', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    for (const entry of delivered.manifest.entries) delete entry.sourceIndex;

    const error = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'beforeIndexLock') {
            write(fixture.sourceRoot, 'working.txt', 'concurrently staged\n');
            ugit(fixture.sourceRoot, 'add', 'working.txt');
            write(fixture.sourceRoot, 'working.txt', 'selected working\n');
          }
        },
      }),
    );
    assert.equal(error.code, 'SELECTED_PATH_DRIFT');
    assert.deepEqual(error.details.drift, [{ kind: 'staged', path: 'working.txt' }]);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
  });

  test('a partially staged working selection whose staged entry is unchanged is delivered and aligned', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'partial.txt', 'staged when selected\n');
    ugit(fixture.sourceRoot, 'add', 'partial.txt');
    write(fixture.sourceRoot, 'partial.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'partial.txt', state: 'working' }]);

    const result = await run(localMerge, updatePayload(fixture, delivered), { apply: true });
    assert.equal(result.applied, true);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), delivered.tipOid);
    assert.equal(ugit(fixture.sourceRoot, 'cat-file', 'blob', ':partial.txt'), 'selected working');
  });

  test('a base ref that cannot be read back after the update is restored or reported as possibly moved', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const indexPath = join(fixture.sourceRoot, '.git', 'index');
    const index = readFileSync(indexPath);
    const flaky = (unreadableReads) => {
      let updated = false;
      let remaining = unreadableReads;
      return async (call) => {
        const result = await upstreamRunner(call);
        if (call.args.includes('update-ref') && call.args.includes(delivered.tipOid)) {
          updated = true;
        }
        if (updated && call.args.includes('rev-parse') && call.args.at(-1) === 'refs/heads/main') {
          if (remaining > 0) {
            remaining -= 1;
            return { status: 128, stdout: Buffer.alloc(0), stderr: Buffer.from('fatal\n') };
          }
        }
        return result;
      };
    };

    const restored = await rejection(
      localMerge(updatePayload(fixture, delivered), { runner: flaky(1), apply: true }),
    );
    assert.equal(restored.code, 'COMMAND_FAILED');
    assert.equal(restored.details.refRestored, true);
    assert.equal(restored.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    assert.deepEqual(readFileSync(indexPath), index);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);

    const unknown = await rejection(
      localMerge(updatePayload(fixture, delivered), { runner: flaky(99), apply: true }),
    );
    assert.equal(unknown.code, 'COMMAND_FAILED');
    assert.equal(unknown.details.refRestored, false);
    assert.equal(unknown.details.mutationMayHaveSucceeded, true);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('an index replacement that fails after the ref moved restores the base or reports a possible mutation', async (t) => {
    const fixture = createLocalFixture(t);
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const indexPath = join(fixture.sourceRoot, '.git', 'index');
    const index = readFileSync(indexPath);
    const failingRename = {
      rename: async () => {
        throw Object.assign(new Error('injected rename failure'), { code: 'EIO' });
      },
    };

    const restored = await rejection(
      run(localMerge, updatePayload(fixture, delivered), { apply: true, fs: failingRename }),
    );
    assert.equal(restored.code, 'INDEX_ALIGNMENT_FAILED');
    assert.equal(restored.details.refRestored, true);
    assert.equal(restored.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    assert.deepEqual(readFileSync(indexPath), index);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);

    const other = ugit(
      fixture.sourceRoot,
      'commit-tree',
      `${delivered.tipOid}^{tree}`,
      '-p',
      delivered.tipOid,
      '-m',
      'moved after the update',
    );
    const unrestorable = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        fs: failingRename,
        onPhase: (name) => {
          if (name === 'afterRefUpdate') {
            ugit(fixture.sourceRoot, 'update-ref', 'refs/heads/main', other);
          }
        },
      }),
    );
    assert.equal(unrestorable.code, 'INDEX_ALIGNMENT_FAILED');
    assert.equal(unrestorable.details.refRestored, false);
    assert.equal(unrestorable.details.mutationMayHaveSucceeded, true);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), other);
    assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
  });

  test('a split or sparse index stops only the on-base path', async (t) => {
    const fixture = createLocalFixture(t);
    for (const [key, reason] of [
      ['core.splitIndex', 'core.splitIndex'],
      ['index.sparse', 'index.sparse'],
    ]) {
      ugit(fixture.sourceRoot, 'config', key, 'true');
      const error = await rejection(run(localMerge, preflightPayload(fixture)));
      assert.equal(error.code, 'SOURCE_INDEX_UNSUPPORTED', key);
      assert.ok(error.details.reasons.includes(reason), error.details.reasons.join());
      ugit(fixture.sourceRoot, 'checkout', '--quiet', '-b', `off-${reason.replace('.', '-')}`);
      assert.equal((await run(localMerge, preflightPayload(fixture))).checkout, 'source-off-base');
      ugit(fixture.sourceRoot, 'checkout', '--quiet', 'main');
      ugit(fixture.sourceRoot, 'config', '--unset', key);
      if (key === 'core.splitIndex') {
        // A split index already in use stops the path without the setting too.
        ugit(fixture.sourceRoot, 'update-index', '--split-index');
        const inUse = await rejection(run(localMerge, preflightPayload(fixture)));
        assert.deepEqual(inUse.details.reasons, ['split-index-in-use']);
        ugit(fixture.sourceRoot, 'update-index', '--no-split-index');
      }
      assert.equal((await run(localMerge, preflightPayload(fixture))).status, 'ready');
    }
  });

  test('a merge, cherry-pick, revert, sequencer or am session in the source stops the local path', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const gitDir = join(fixture.sourceRoot, '.git');
    for (const marker of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
      writeFileSync(join(gitDir, marker), `${fixture.creationOid}\n`);
      const error = await rejection(run(localMerge, preflightPayload(fixture)));
      assert.equal(error.code, 'SOURCE_OPERATION_IN_PROGRESS', marker);
      assert.deepEqual(error.details.operations, [{ marker, state: 'present' }]);
      unlinkSync(join(gitDir, marker));
    }
    for (const marker of ['sequencer', 'rebase-apply']) {
      mkdirSync(join(gitDir, marker));
      const error = await rejection(run(localMerge, preflightPayload(fixture)));
      assert.equal(error.code, 'SOURCE_OPERATION_IN_PROGRESS', marker);
      rmSync(join(gitDir, marker), { recursive: true });
    }

    // A real merge in progress, and a marker whose state cannot be read.
    const side = commitOnBranch(fixture, 'main', { 'shared.txt': 'side change\n' });
    ugit(fixture.sourceRoot, 'merge', '--quiet', '--no-ff', '--no-commit', side);
    const merging = await rejection(run(localMerge, preflightPayload(fixture)));
    assert.equal(merging.code, 'SOURCE_OPERATION_IN_PROGRESS');
    ugit(fixture.sourceRoot, 'merge', '--abort');
    assert.equal((await run(localMerge, preflightPayload(fixture))).status, 'ready');

    const unreadable = await rejection(
      run(localMerge, preflightPayload(fixture), {
        fs: {
          lstat: async (target, ...rest) => {
            if (target.endsWith('CHERRY_PICK_HEAD')) {
              throw Object.assign(new Error('denied'), { code: 'EACCES' });
            }
            return await lstat(target, ...rest);
          },
        },
      }),
    );
    assert.equal(unreadable.code, 'SOURCE_OPERATION_IN_PROGRESS');
    assert.deepEqual(unreadable.details.operations, [
      { marker: 'CHERRY_PICK_HEAD', state: 'unreadable', code: 'EACCES' },
    ]);
  });

  test('a rewound or rewritten base is BASE_REWRITTEN and keeps every ref', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const parent = ugit(fixture.sourceRoot, 'rev-parse', `${fixture.creationOid}~1`);
    const rewritten = ugit(
      fixture.sourceRoot,
      'commit-tree',
      `${fixture.creationOid}^{tree}`,
      '-m',
      'rewritten history',
    );
    for (const value of [parent, rewritten]) {
      ugit(fixture.sourceRoot, 'update-ref', 'refs/heads/main', value);
      const error = await rejection(
        run(localMerge, updatePayload(fixture, delivered), { apply: true }),
      );
      assert.equal(error.code, 'BASE_REWRITTEN');
      assert.equal(error.details.mutationMayHaveSucceeded, false);
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), value);
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'delivery'), delivered.tipOid);
    }
  });

  test('a base that moved forward reports its incoming paths and their overlap without writing', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    ugit(fixture.sourceRoot, 'mv', 'rename.txt', 'renamed.txt');
    const delivered = await deliver(fixture, [
      { path: 'working.txt', state: 'working' },
      { path: 'renamed.txt', state: 'staged' },
    ]);
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });

    for (const apply of [false, true]) {
      const result = await run(localMerge, updatePayload(fixture, delivered), { apply });
      assert.equal(result.status, 'base-moved');
      assert.equal(result.applied, false);
      assert.deepEqual(result.baseMoved, {
        creationOid: fixture.creationOid,
        currentBaseOid: moved,
        incomingPaths: ['shared.txt'],
        overlappingPaths: [],
      });
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), moved);
    }

    const overlapping = commitOnBranch(fixture, 'main', {
      'rename.txt': 'base edits the source\n',
    });
    const result = await run(localMerge, updatePayload(fixture, delivered));
    assert.equal(result.status, 'base-moved');
    assert.equal(result.baseMoved.currentBaseOid, overlapping);
    assert.deepEqual(result.baseMoved.incomingPaths, ['rename.txt', 'shared.txt']);
    assert.deepEqual(result.baseMoved.overlappingPaths, ['rename.txt']);
  });

  test('selected-path drift on the base stops before the ref moves, also right before the update', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const index = readFileSync(join(sourceRoot, '.git', 'index'));

    write(sourceRoot, 'working.txt', 'edited after delivery\n');
    const drifted = await rejection(run(localMerge, updatePayload(fixture, delivered)));
    assert.equal(drifted.code, 'SELECTED_PATH_DRIFT');
    assert.deepEqual(drifted.details.drift, [{ kind: 'selected-state', path: 'working.txt' }]);
    assert.equal(drifted.details.mutationMayHaveSucceeded, false);

    write(sourceRoot, 'working.txt', 'selected working\n');
    const late = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'afterIndexPrepared') write(sourceRoot, 'working.txt', 'late edit\n');
        },
      }),
    );
    assert.equal(late.code, 'SELECTED_PATH_DRIFT');
    assert.equal(late.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
    assert.deepEqual(readFileSync(join(sourceRoot, '.git', 'index')), index);
    assert.deepEqual(leftoverLocks(sourceRoot), []);
    assert.equal(readFileSync(join(sourceRoot, 'working.txt'), 'utf8'), 'late edit\n');
  });

  test('a base checked out in another worktree is BASE_CHECKED_OUT_ELSEWHERE with its path', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const other = join(fixture.container, 'other');
    ugit(fixture.sourceRoot, 'worktree', 'add', '--quiet', other, 'main');
    const error = await rejection(run(localMerge, preflightPayload(fixture)));
    assert.equal(error.code, 'BASE_CHECKED_OUT_ELSEWHERE');
    assert.equal(error.details.worktreePath, other);
    ugit(fixture.sourceRoot, 'worktree', 'remove', other);
    assert.equal((await run(localMerge, preflightPayload(fixture))).status, 'ready');
  });

  test('a rebase or bisect that uses the base is BASE_IN_USE in any worktree', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const adminDir = ugit(fixture.deliveryRoot, 'rev-parse', '--absolute-git-dir');
    const commonDir = join(fixture.sourceRoot, '.git');
    const cases = [
      [adminDir, 'rebase-merge/head-name', 'refs/heads/main\n', fixture.deliveryRoot],
      [
        adminDir,
        'rebase-merge/update-refs',
        'refs/heads/other\nrefs/heads/main\n',
        fixture.deliveryRoot,
      ],
      [adminDir, 'rebase-apply/head-name', 'refs/heads/main\n', fixture.deliveryRoot],
      [commonDir, 'BISECT_START', 'main\n', fixture.sourceRoot],
    ];
    for (const [directory, file, content, worktreePath] of cases) {
      write(directory, file, content);
      const error = await rejection(run(localMerge, preflightPayload(fixture)));
      assert.equal(error.code, 'BASE_IN_USE', file);
      assert.equal(error.details.worktreePath, worktreePath, file);
      assert.equal(error.details.file, file);
      rmSync(join(directory, file.split('/')[0]), { recursive: true, force: true });
    }
    write(adminDir, 'rebase-merge/head-name', 'refs/heads/work\n');
    assert.equal((await run(localMerge, preflightPayload(fixture))).status, 'ready');
    rmSync(join(adminDir, 'rebase-merge'), { recursive: true, force: true });

    const unreadable = await rejection(
      run(localMerge, preflightPayload(fixture), {
        fs: {
          readdir: async () => {
            throw Object.assign(new Error('denied'), { code: 'EACCES' });
          },
        },
      }),
    );
    assert.equal(unreadable.code, 'BASE_IN_USE');
    assert.equal(unreadable.details.unreadable, true);
  });

  test('local-merge-commit builds a detached merge without hooks, restores the branch, and local-merge applies it', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const { sourceRoot, deliveryRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });
    installHooks(fixture);
    assert.deepEqual(
      (await run(localMerge, updatePayload(fixture, delivered))).baseMoved.overlappingPaths,
      [],
    );

    const preview = await run(localMergeCommit, mergeCommitPayload(fixture, delivered, moved));
    assert.equal(preview.status, 'ready');
    assert.equal(preview.applied, false);
    assert.equal(ugit(deliveryRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/delivery');

    const merged = await run(localMergeCommit, mergeCommitPayload(fixture, delivered, moved), {
      apply: true,
    });
    assert.equal(merged.status, 'merged');
    assert.equal(merged.firstParent, moved);
    assert.equal(merged.secondParent, delivered.tipOid);
    assert.deepEqual(merged.changedPaths, ['working.txt']);
    assert.equal(merged.detached, true);
    assert.equal(merged.hooksSkipped, true);
    assert.equal(ugit(deliveryRoot, 'rev-parse', 'HEAD'), merged.mergeOid);
    assert.equal(runGit(deliveryRoot, ['symbolic-ref', '-q', 'HEAD']).status, 1);
    assert.equal(
      ugit(deliveryRoot, 'rev-list', '--parents', '-n', '1', merged.mergeOid),
      `${merged.mergeOid} ${moved} ${delivered.tipOid}`,
    );
    assert.equal(ugit(deliveryRoot, 'log', '-1', '--format=%B'), 'Merge the delivered change');
    assert.equal(existsSync(fixture.hookLog), false);

    const restore = restorePayload(fixture, delivered.tipOid, merged.mergeOid);
    const restorePreview = await run(localMergeCommit, restore, { restore: true });
    assert.equal(restorePreview.status, 'ready');
    assert.equal(ugit(deliveryRoot, 'rev-parse', 'HEAD'), merged.mergeOid);
    const restored = await run(localMergeCommit, restore, { restore: true, apply: true });
    assert.equal(restored.status, 'restored');
    assert.equal(ugit(deliveryRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/delivery');
    assert.equal(ugit(deliveryRoot, 'rev-parse', 'HEAD'), delivered.tipOid);
    assert.equal(ugit(deliveryRoot, 'status', '--porcelain'), '');
    assert.equal(
      (await run(localMergeCommit, restore, { restore: true, apply: true })).status,
      'already-restored',
    );

    const mergePayload = updatePayload(fixture, delivered, {
      expectedOid: moved,
      targetOid: merged.mergeOid,
      expectedParents: [moved, delivered.tipOid],
    });
    const applied = await run(localMerge, mergePayload, { apply: true });
    assert.equal(applied.status, 'applied');
    assert.equal(applied.kind, 'merge');
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), merged.mergeOid);
    assert.equal(
      ugit(sourceRoot, 'reflog', '-1', '--format=%gs', 'refs/heads/main'),
      'local merge: merge commit',
    );
    assert.equal(existsSync(fixture.hookLog), false);
    assert.equal((await run(localMerge, mergePayload)).status, 'already-integrated');
  });

  test('a conflicting merge commit aborts and switches the delivery worktree back to its branch', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected first\nmiddle\nworking.txt last\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const moved = commitOnBranch(fixture, 'main', {
      'working.txt': 'base first\nmiddle\nworking.txt last\n',
    });

    const error = await rejection(
      run(localMergeCommit, mergeCommitPayload(fixture, delivered, moved), { apply: true }),
    );
    assert.equal(error.code, 'MERGE_CONFLICT');
    assert.deepEqual(error.details.conflictPaths, ['working.txt']);
    assert.equal(error.details.worktreeRestored, true);
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.deliveryRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/delivery');
    assert.equal(ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD'), delivered.tipOid);
    assert.equal(ugit(fixture.deliveryRoot, 'status', '--porcelain'), '');
    assert.equal(
      runGit(fixture.deliveryRoot, ['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status,
      1,
    );
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), moved);
  });

  test('a merge that changes other paths than the manifest is MERGE_PATHS_MISMATCH and restores the branch', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    write(fixture.deliveryRoot, 'extra.txt', 'not selected\n');
    ugit(fixture.deliveryRoot, 'add', '--', 'extra.txt');
    ugit(fixture.deliveryRoot, 'commit', '--quiet', '-m', 'extra');
    const tipOid = ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD');
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });

    const error = await rejection(
      run(localMergeCommit, mergeCommitPayload(fixture, { ...delivered, tipOid }, moved), {
        apply: true,
      }),
    );
    assert.equal(error.code, 'MERGE_PATHS_MISMATCH');
    assert.deepEqual(error.details.expected, ['working.txt']);
    assert.deepEqual(error.details.actual, ['extra.txt', 'working.txt']);
    assert.equal(error.details.worktreeRestored, true);
    assert.equal(ugit(fixture.deliveryRoot, 'symbolic-ref', 'HEAD'), 'refs/heads/delivery');
    assert.equal(ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD'), tipOid);
  });

  test('restore refuses a dirtied merge worktree, and a base that moves before --apply loses the compare-and-swap', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });
    const merged = await run(localMergeCommit, mergeCommitPayload(fixture, delivered, moved), {
      apply: true,
    });
    const restore = restorePayload(fixture, delivered.tipOid, merged.mergeOid);

    write(fixture.deliveryRoot, 'validation-output.txt', 'left by validation\n');
    const dirty = await rejection(run(localMergeCommit, restore, { restore: true, apply: true }));
    assert.equal(dirty.code, 'DELIVERY_WORKTREE_DIRTY');
    assert.deepEqual(dirty.details.dirtyPaths, ['validation-output.txt']);
    assert.equal(ugit(fixture.deliveryRoot, 'rev-parse', 'HEAD'), merged.mergeOid);
    unlinkSync(join(fixture.deliveryRoot, 'validation-output.txt'));
    await run(localMergeCommit, restore, { restore: true, apply: true });

    const movedAgain = commitOnBranch(fixture, 'main', { 'other-staged.txt': 'moved again\n' });
    const error = await rejection(
      run(
        localMerge,
        updatePayload(fixture, delivered, {
          expectedOid: moved,
          targetOid: merged.mergeOid,
          expectedParents: [moved, delivered.tipOid],
        }),
        { apply: true },
      ),
    );
    assert.equal(error.code, 'BASE_CAS_LOST');
    assert.equal(error.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), movedAgain);
  });

  test('an on-base resume after a base commit merges and aligns the source index', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    write(sourceRoot, 'other-unstaged.txt', 'unselected unstaged\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    write(sourceRoot, 'shared.txt', 'committed on the base between runs\n');
    ugit(sourceRoot, 'commit', '--quiet', '-m', 'user commit', '--', 'shared.txt');
    const resumed = ugit(sourceRoot, 'rev-parse', 'HEAD');

    const moved = await run(localMerge, updatePayload(fixture, delivered));
    assert.equal(moved.status, 'base-moved');
    assert.deepEqual(moved.baseMoved.overlappingPaths, []);
    const merged = await run(localMergeCommit, mergeCommitPayload(fixture, delivered, resumed), {
      apply: true,
    });
    await run(localMergeCommit, restorePayload(fixture, delivered.tipOid, merged.mergeOid), {
      restore: true,
      apply: true,
    });
    const applied = await run(
      localMerge,
      updatePayload(fixture, delivered, {
        expectedOid: resumed,
        targetOid: merged.mergeOid,
        expectedParents: [resumed, delivered.tipOid],
      }),
      { apply: true },
    );
    assert.equal(applied.status, 'applied');
    assert.equal(applied.checkout, 'source-on-base');
    assert.deepEqual(applied.alignedPaths, ['working.txt']);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'HEAD'), merged.mergeOid);
    assert.deepEqual(statusMap(sourceRoot), { 'other-unstaged.txt': '.M' });
    assert.equal(
      readFileSync(join(sourceRoot, 'shared.txt'), 'utf8'),
      'committed on the base between runs\n',
    );
  });

  // Invariant (#914, on-base resume): the source proof of a resumed local merge accepts a source
  // HEAD that moved forward on the base only while it is the base ref's commit, every selected
  // entry still verifies, and no commit in between touches a selected path; `verifySourceManifest`
  // itself stays exact, and every other shape keeps the head drift with the refused reason.
  test('verifySourceAdvance accepts only a base advance that touches no selected path', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const { manifest } = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const advance = (advanceBranch = 'main') =>
      verifySourceAdvance({ manifest, sourceRoot, advanceBranch }, { runner: upstreamRunner });
    assert.deepEqual(await advance(), {
      exact: true,
      drift: [],
      headOid: fixture.creationOid,
      advanced: false,
    });

    write(sourceRoot, 'shared.txt', 'committed on the base between runs\n');
    ugit(sourceRoot, 'commit', '--quiet', '-m', 'user commit', '--', 'shared.txt');
    const moved = ugit(sourceRoot, 'rev-parse', 'HEAD');
    assert.deepEqual(await advance(), { exact: true, drift: [], headOid: moved, advanced: true });
    const strict = await verifySourceManifest({ manifest, sourceRoot }, { runner: upstreamRunner });
    assert.equal(strict.exact, false, 'verifySourceManifest keeps an exact source HEAD');
    const elsewhere = await advance('other');
    assert.deepEqual(
      [elsewhere.exact, elsewhere.advanced, elsewhere.advance, elsewhere.drift.map((d) => d.kind)],
      [false, false, { reason: 'not-on-branch', overlappingPaths: [] }, ['head']],
    );

    ugit(sourceRoot, 'commit', '--quiet', '-m', 'selected path committed', '--', 'working.txt');
    const overlap = await advance();
    assert.deepEqual(
      [overlap.exact, overlap.advance],
      [false, { reason: 'overlap', overlappingPaths: ['working.txt'] }],
      'a base commit touching a selected path refuses even though the selected bytes still verify',
    );
  });

  // Invariant (#914, resume in a new session): `ledger: {recordId, sessionId}` replaces the
  // caller's manifest with the one the injected loader reads from the record's ledger, never beside
  // it; without a loader it is LEDGER_UNAVAILABLE, and a base branch, creation OID, delivery branch
  // (of either operation) or delivery root other than the ledger's is INVALID_PAYLOAD before
  // anything runs.
  test('a ledger reference replaces the manifest of local-merge and local-merge-commit', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const reference = { recordId: 'record-1', sessionId: 'deliver-0123456789abcdef' };
    const bound = (overrides = {}) => ({
      recordId: 'record-1',
      manifest: delivered.manifest,
      creationOid: fixture.creationOid,
      branch: 'delivery',
      worktreePath: fixture.deliveryRoot,
      base: { branch: 'main', oid: fixture.creationOid },
      ...overrides,
    });
    const loads = [];
    const loader = (overrides) => async (input) => {
      loads.push(input);
      return bound(overrides);
    };
    const { manifest: _update, ...update } = updatePayload(fixture, delivered);
    const { manifest: _merge, ...merge } = mergeCommitPayload(
      fixture,
      delivered,
      fixture.creationOid,
    );

    const missing = await rejection(run(localMerge, { ...update, ledger: reference }));
    assert.deepEqual([missing.code, missing.details.reason], ['LEDGER_UNAVAILABLE', 'no-loader']);
    const both = await rejection(
      run(
        localMerge,
        { ...update, manifest: delivered.manifest, ledger: reference },
        { ledgerManifest: loader() },
      ),
    );
    assert.equal(both.code, 'INVALID_PAYLOAD');

    const ready = await run(
      localMerge,
      { ...update, ledger: reference },
      { ledgerManifest: loader() },
    );
    assert.equal(ready.status, 'ready');
    assert.deepEqual(loads.at(-1), { runtimeStateRoot: fixture.sourceRoot, ...reference });
    const creation = await rejection(
      run(
        localMerge,
        { ...update, ledger: reference },
        { ledgerManifest: loader({ creationOid: delivered.tipOid }) },
      ),
    );
    assert.deepEqual([creation.code, creation.details.field], ['INVALID_PAYLOAD', 'creationOid']);
    const base = await rejection(
      run(
        localMerge,
        { ...update, ledger: reference },
        { ledgerManifest: loader({ base: { branch: 'work', oid: fixture.creationOid } }) },
      ),
    );
    assert.deepEqual([base.code, base.details.field], ['INVALID_PAYLOAD', 'localBranch']);
    const branch = await rejection(
      run(
        localMerge,
        { ...update, ledger: reference },
        { ledgerManifest: loader({ branch: 'other' }) },
      ),
    );
    assert.deepEqual([branch.code, branch.details.field], ['INVALID_PAYLOAD', 'deliveryBranch']);

    const mergeReady = await run(
      localMergeCommit,
      { ...merge, ledger: reference },
      { ledgerManifest: loader() },
    );
    assert.equal(mergeReady.status, 'ready');
    for (const [overrides, field] of [
      [{ branch: 'other' }, 'deliveryBranch'],
      [{ worktreePath: fixture.sourceRoot }, 'deliveryRoot'],
    ]) {
      const refused = await rejection(
        run(
          localMergeCommit,
          { ...merge, ledger: reference },
          { ledgerManifest: loader(overrides) },
        ),
      );
      assert.deepEqual([refused.code, refused.details.field], ['INVALID_PAYLOAD', field]);
    }
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
  });

  // Invariant (#914, the base only receives the delivery branch head): the update call names the
  // delivery branch, and `refs/heads/<deliveryBranch>` must hold the delivery tip (the
  // fast-forward target, or the merge's second parent); any other commit, a branch that moved on,
  // another or a missing branch is NOT_DELIVERY_TIP before anything is written, and a malformed
  // name or the base itself is INVALID_PAYLOAD.
  test('a delivery tip that is not the head of the delivery branch is NOT_DELIVERY_TIP', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const { sourceRoot, deliveryRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const refused = async (overrides, actualOid) => {
      const error = await rejection(
        run(localMerge, updatePayload(fixture, delivered, overrides), { apply: true }),
      );
      assert.equal(error.code, 'NOT_DELIVERY_TIP', JSON.stringify(overrides));
      assert.equal(error.exitCode, 9);
      assert.equal(error.details.actualOid, actualOid, JSON.stringify(overrides));
      assert.equal(error.details.mutationMayHaveSucceeded, false);
      return error;
    };
    // The delivered tree as a fast-forward of the creation OID, but on no delivery branch.
    const stray = ugit(
      sourceRoot,
      'commit-tree',
      `${delivered.tipOid}^{tree}`,
      '-p',
      fixture.creationOid,
      '-m',
      'stray',
    );
    const strayError = await refused({ targetOid: stray }, delivered.tipOid);
    assert.deepEqual(
      [strayError.details.deliveryBranch, strayError.details.expectedOid],
      ['delivery', stray],
    );
    await refused({ deliveryBranch: 'work' }, fixture.creationOid);
    await refused({ deliveryBranch: 'gone' }, null);
    for (const deliveryBranch of ['main', 'bad..name', '-delivery', '']) {
      const error = await rejection(
        run(localMerge, updatePayload(fixture, delivered, { deliveryBranch })),
      );
      assert.deepEqual(
        [error.code, error.details.field],
        ['INVALID_PAYLOAD', 'deliveryBranch'],
        deliveryBranch,
      );
    }

    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });
    await refused(
      { expectedOid: moved, targetOid: delivered.tipOid, expectedParents: [moved, stray] },
      delivered.tipOid,
    );
    write(deliveryRoot, 'working.txt', 'committed after the tip\n');
    ugit(deliveryRoot, 'commit', '--quiet', '-am', 'later');
    const later = ugit(deliveryRoot, 'rev-parse', 'HEAD');
    ugit(sourceRoot, 'update-ref', 'refs/heads/main', fixture.creationOid, moved);
    await refused({}, later);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
  });

  // Invariant (#914, the update path validates its target): with the base at the expected OID, a
  // fast-forward target that does not descend from it is NOT_FAST_FORWARD, a target that changes a
  // path outside the manifest endpoints is TARGET_PATHS_MISMATCH, and a merge target whose parents
  // are not exactly the expected ones is MERGE_PARENTS_MISMATCH; each moves nothing.
  test('the update path refuses a non-fast-forward, a foreign path and other merge parents', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    const { sourceRoot, deliveryRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const refused = async (overrides, code, baseOid) => {
      const error = await rejection(
        run(localMerge, updatePayload(fixture, delivered, overrides), { apply: true }),
      );
      assert.equal(error.code, code);
      assert.equal(error.details.mutationMayHaveSucceeded, false);
      assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), baseOid);
      return error;
    };

    // The delivered tree on top of the creation OID's parent: the branch head, but no fast-forward.
    const sideways = ugit(
      sourceRoot,
      'commit-tree',
      `${delivered.tipOid}^{tree}`,
      '-p',
      `${fixture.creationOid}~1`,
      '-m',
      'sideways',
    );
    ugit(sourceRoot, 'update-ref', 'refs/heads/delivery', sideways);
    await refused({ targetOid: sideways }, 'NOT_FAST_FORWARD', fixture.creationOid);

    ugit(sourceRoot, 'update-ref', 'refs/heads/delivery', delivered.tipOid);
    write(deliveryRoot, 'extra.txt', 'not selected\n');
    ugit(deliveryRoot, 'add', '--', 'extra.txt');
    ugit(deliveryRoot, 'commit', '--quiet', '-m', 'extra');
    const extra = ugit(deliveryRoot, 'rev-parse', 'HEAD');
    const outside = await refused(
      { targetOid: extra },
      'TARGET_PATHS_MISMATCH',
      fixture.creationOid,
    );
    assert.deepEqual(outside.details.outside, ['extra.txt']);

    ugit(sourceRoot, 'update-ref', 'refs/heads/delivery', delivered.tipOid);
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });
    const single = ugit(
      sourceRoot,
      'commit-tree',
      `${delivered.tipOid}^{tree}`,
      '-p',
      moved,
      '-m',
      'one parent only',
    );
    const parents = await refused(
      { expectedOid: moved, targetOid: single, expectedParents: [moved, delivered.tipOid] },
      'MERGE_PARENTS_MISMATCH',
      moved,
    );
    assert.deepEqual(
      [parents.details.expected, parents.details.actual],
      [[moved, delivered.tipOid], [moved]],
    );
  });

  // Invariant (#914, the source HEAD on the base is re-verified): a source HEAD that is not the
  // expected base is SOURCE_HEAD_MOVED both in the check every call runs (here the HEAD read races
  // a base that is moved back before the base read) and under the held index lock right before
  // the ref update; neither moves the base or replaces the index, and the lock is released.
  test('a moved source HEAD on the base is SOURCE_HEAD_MOVED before the apply and under the lock', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const indexPath = join(sourceRoot, '.git', 'index');
    const other = ugit(
      sourceRoot,
      'commit-tree',
      `${fixture.creationOid}^{tree}`,
      '-p',
      fixture.creationOid,
      '-m',
      'other writer',
    );

    ugit(sourceRoot, 'update-ref', 'refs/heads/main', other);
    let movedBack = false;
    const racing = async (request) => {
      if (
        !movedBack &&
        request.args.includes('check-ref-format') &&
        request.args.includes('main')
      ) {
        movedBack = true;
        ugit(sourceRoot, 'update-ref', 'refs/heads/main', fixture.creationOid, other);
      }
      return await upstreamRunner(request);
    };
    const early = await rejection(
      localMerge(updatePayload(fixture, delivered), { runner: racing, apply: true }),
    );
    assert.equal(movedBack, true);
    assert.equal(early.code, 'SOURCE_HEAD_MOVED');
    assert.deepEqual(
      [early.details.expectedOid, early.details.actualOid, early.details.mutationMayHaveSucceeded],
      [fixture.creationOid, other, false],
    );
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), fixture.creationOid);

    const index = readFileSync(indexPath);
    let locked = null;
    const late = await rejection(
      run(localMerge, updatePayload(fixture, delivered), {
        apply: true,
        onPhase: (name) => {
          if (name === 'beforeApplyChecks') {
            locked = existsSync(`${indexPath}.lock`);
            ugit(sourceRoot, 'update-ref', 'refs/heads/main', other, fixture.creationOid);
          }
        },
      }),
    );
    assert.equal(locked, true, 'the late check runs under the held index lock');
    assert.equal(late.code, 'SOURCE_HEAD_MOVED');
    assert.deepEqual([late.details.actualOid, late.details.branch], [other, 'main']);
    assert.equal(late.details.mutationMayHaveSucceeded, false);
    assert.equal(ugit(sourceRoot, 'rev-parse', 'main'), other);
    assert.deepEqual(readFileSync(indexPath), index);
    assert.deepEqual(leftoverLocks(sourceRoot), []);
  });

  // Invariant (#914, late source re-checks): right before the ref update the apply re-reads the
  // source. Off the base, a source that changed branch (here onto the base, which would need the
  // index alignment) is SOURCE_CHECKOUT_CHANGED and an operation started in it is
  // SOURCE_OPERATION_IN_PROGRESS, without taking the source index lock; on the base, an operation
  // started while the lock is held is SOURCE_OPERATION_IN_PROGRESS. None moves the base.
  test('a source that switched onto the base or started an operation stops the apply late', async (t) => {
    const offBase = createLocalFixture(t, { onBase: false });
    write(offBase.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(offBase, [{ path: 'working.txt', state: 'working' }]);
    const late = async (fixture, payload, act) => {
      let locked = null;
      const error = await rejection(
        run(localMerge, payload, {
          apply: true,
          onPhase: (name) => {
            if (name === 'beforeApplyChecks') {
              locked = existsSync(join(fixture.sourceRoot, '.git', 'index.lock'));
              act();
            }
          },
        }),
      );
      assert.equal(error.details.mutationMayHaveSucceeded, false);
      assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);
      assert.deepEqual(leftoverLocks(fixture.sourceRoot), []);
      return { error, locked };
    };

    const switched = await late(offBase, updatePayload(offBase, delivered), () =>
      ugit(offBase.sourceRoot, 'checkout', '--quiet', 'main'),
    );
    assert.equal(switched.locked, false, 'off the base the source index lock is never taken');
    assert.equal(switched.error.code, 'SOURCE_CHECKOUT_CHANGED');
    assert.equal(switched.error.exitCode, 9);
    assert.deepEqual(
      [
        switched.error.details.expectedBranch,
        switched.error.details.actualBranch,
        switched.error.details.checkout,
      ],
      ['work', 'main', 'source-on-base'],
    );
    ugit(offBase.sourceRoot, 'checkout', '--quiet', 'work');

    const mergeHead = join(offBase.sourceRoot, '.git', 'MERGE_HEAD');
    const offOperation = await late(offBase, updatePayload(offBase, delivered), () =>
      writeFileSync(mergeHead, `${offBase.creationOid}\n`),
    );
    assert.equal(offOperation.error.code, 'SOURCE_OPERATION_IN_PROGRESS');
    unlinkSync(mergeHead);

    const onBase = createLocalFixture(t);
    write(onBase.sourceRoot, 'working.txt', 'selected working\n');
    const onDelivered = await deliver(onBase, [{ path: 'working.txt', state: 'working' }]);
    const index = readFileSync(join(onBase.sourceRoot, '.git', 'index'));
    const onOperation = await late(onBase, updatePayload(onBase, onDelivered), () =>
      writeFileSync(join(onBase.sourceRoot, '.git', 'CHERRY_PICK_HEAD'), `${onBase.creationOid}\n`),
    );
    assert.equal(onOperation.locked, true);
    assert.equal(onOperation.error.code, 'SOURCE_OPERATION_IN_PROGRESS');
    assert.deepEqual(onOperation.error.details.operations, [
      { marker: 'CHERRY_PICK_HEAD', state: 'present' },
    ]);
    assert.deepEqual(readFileSync(join(onBase.sourceRoot, '.git', 'index')), index);
  });

  // Invariant (#914, racy-clean protection): the rewritten source index keeps the timestamps of the
  // index it replaces (rounded down to whole seconds), so Git's racy-clean check of every entry
  // it did not change is as strict as before; a later index timestamp would let a file changed in
  // the same window pass by its stat data.
  test('the on-base index replacement keeps the replaced index timestamps', async (t) => {
    const fixture = createLocalFixture(t);
    const { sourceRoot } = fixture;
    write(sourceRoot, 'working.txt', 'selected working\n');
    write(sourceRoot, 'other-unstaged.txt', 'unselected unstaged\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const indexPath = join(sourceRoot, '.git', 'index');
    const past = Math.floor(Date.now() / 1000) - 3600;
    utimesSync(indexPath, past, past);
    const seen = [];
    const applied = await run(localMerge, updatePayload(fixture, delivered), {
      apply: true,
      fs: {
        rename: async (from, to) => {
          seen.push({ lock: statSync(from).mtimeMs, index: statSync(to).mtimeMs });
          await renameAsync(from, to);
        },
      },
    });
    assert.equal(applied.status, 'applied');
    assert.equal(seen.length, 1);
    const [{ lock, index }] = seen;
    assert.equal(lock, Math.floor(index / 1000) * 1000, 'the lock carries the replaced timestamp');
    assert.equal(statSync(indexPath).mtimeMs, lock);
    assert.deepEqual(statusMap(sourceRoot), { 'other-unstaged.txt': '.M' });
  });

  // Invariant (#914, the merge message stays the caller's): a configured `merge.log` appends no
  // shortlog, so the merge commit message is exactly the hidden-mode-safe message deliver wrote.
  test('local-merge-commit keeps the caller message unchanged under merge.log', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const moved = commitOnBranch(fixture, 'main', { 'shared.txt': 'base moved\n' });
    ugit(fixture.sourceRoot, 'config', 'merge.log', 'true');
    const merged = await run(localMergeCommit, mergeCommitPayload(fixture, delivered, moved), {
      apply: true,
    });
    assert.equal(merged.status, 'merged');
    assert.equal(
      ugit(fixture.deliveryRoot, 'log', '-1', '--format=%B', merged.mergeOid),
      'Merge the delivered change',
    );
  });

  test('the CLI previews local-merge by default, applies it only with --apply, and admits --restore only for local-merge-commit', async (t) => {
    const fixture = createLocalFixture(t, { onBase: false });
    write(fixture.sourceRoot, 'working.txt', 'selected working\n');
    const delivered = await deliver(fixture, [{ path: 'working.txt', state: 'working' }]);
    const script = fileURLToPath(new URL('../src/scripts/delivery-selection.mjs', import.meta.url));
    const cli = (args, input) =>
      spawnSync(process.execPath, [script, ...args], {
        input: JSON.stringify(input),
        env: UPSTREAM_GIT_ENV,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
      });
    const payload = updatePayload(fixture, delivered);

    const preview = cli(['local-merge'], payload);
    assert.equal(preview.status, 0, preview.stderr);
    assert.equal(JSON.parse(preview.stdout).dryRun, true);
    assert.equal(JSON.parse(preview.stdout).data.status, 'ready');
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);

    const misplaced = cli(['local-merge', '--restore', '--apply'], payload);
    assert.equal(misplaced.status, 2);
    assert.equal(JSON.parse(misplaced.stdout).error.code, 'INVALID_PAYLOAD');
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), fixture.creationOid);

    const blocked = cli(['local-merge'], { ...preflightPayload(fixture), localBranch: 'main~1' });
    assert.equal(blocked.status, 9);
    assert.equal(JSON.parse(blocked.stdout).error.code, 'BASE_NOT_LOCAL_BRANCH');

    const applied = cli(['local-merge', '--apply'], payload);
    assert.equal(applied.status, 0, applied.stderr);
    const envelope = JSON.parse(applied.stdout);
    assert.equal(envelope.dryRun, false);
    assert.equal(envelope.data.status, 'applied');
    assert.equal(ugit(fixture.sourceRoot, 'rev-parse', 'main'), delivered.tipOid);
  });
});
