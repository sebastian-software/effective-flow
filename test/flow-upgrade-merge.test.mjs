import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { executeOperation } from '../src/scripts/flow-upgrade-core.mjs';
import {
  activationCandidateDigest,
  formatActivationRecord,
} from '../src/scripts/flow-upgrade-record-core.mjs';
import { approvalDigest } from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { buildMigrationPrMarkerLine } from '../src/scripts/remote-tracker-core.mjs';

const recordPath = 'docs/system/activation-record.md';
const entryPath = 'docs/system/index.md';
const retiredPath = 'docs/plan/legacy.md';
const policy = {
  recordPath,
  confinement: { directories: ['docs/system', 'docs/plan'], files: [] },
};

function command(script, operation, input) {
  const file = fileURLToPath(new URL('../src/scripts/' + script, import.meta.url));
  const result = JSON.parse(
    execFileSync(process.execPath, [file, operation], {
      input: JSON.stringify(input),
      encoding: 'utf8',
    }),
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  return result.data;
}

async function fixture(t, route) {
  const cwd = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'flow-upgrade-merge-')));
  t.after(() => fs.rm(cwd, { force: true, recursive: true }));
  const git = (...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  async function write(relative, content) {
    const file = path.join(cwd, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, content);
  }
  function commit(message) {
    git('add', '-A');
    git('commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  }
  git('init', '-q', '--initial-branch=develop');
  git('config', 'user.name', 'Flow');
  git('config', 'user.email', 'flow@example.test');
  await write(
    'docs/adr/effective-flow-project-setup.md',
    '# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n' +
      '| delivery.baseBranch | develop |\n' +
      '| delivery.completion | ' +
      (route === 'pr' ? 'pr' : 'merge') +
      ' |\n',
  );
  await write('.gitignore', '.effective-flow/\nignored.txt\n');
  await write(retiredPath, 'Legacy plan\n');
  const initial = commit('Set up the repository');

  async function stamp(stagedBase, target, { extra = false } = {}) {
    const entry = '# Active structure\n';
    await write(entryPath, entry);
    await fs.rm(path.join(cwd, retiredPath));
    if (extra) await write('unrelated.txt', 'Unapproved content\n');
    const candidate = {
      schema: 1,
      structureVersion: 2,
      route,
      target,
      objectFormat: git('rev-parse', '--show-object-format'),
      view: 'Migrate the reading layer.',
      withheld: null,
      files: [
        { path: entryPath, blob: git('hash-object', '--', entryPath) },
        { path: retiredPath, blob: 'absent' },
      ],
      decisions: [],
      details: ['Staged target commit: ' + stagedBase],
    };
    const candidateDigest = activationCandidateDigest(candidate, policy);
    const offer = {
      cwd,
      kind: 'migration',
      recordPath,
      view: candidate.view,
      payload: { version: 2, candidateDigest },
    };
    const confirmation = approvalDigest(offer);
    await write(recordPath, formatActivationRecord(candidate, { ...policy, confirmation }));
    return {
      candidateDigest,
      recordCommit: commit('Stamp activation'),
      approve: () =>
        command('plan-approval.mjs', 'receipt-write', {
          ...offer,
          confirmedDigest: confirmation,
          runState: 'interactive',
          invocation: 'top-level',
        }),
    };
  }
  const tree = (base, head) => git('merge-tree', '--write-tree', base, head);
  return { cwd, git, write, commit, initial, stamp, tree };
}

test('local merge CLI requires a real receipt and updates only the clean pinned target', async (t) => {
  const { cwd, git, write, commit, initial, stamp, tree } = await fixture(t, 'local-merge');
  git('switch', '-qc', 'migration');
  const { recordCommit, candidateDigest, approve } = await stamp(initial, 'develop');
  git('switch', '-q', 'develop');
  await write('README.md', 'Target advances independently\n');
  const currentBase = commit('Advance target');
  await write('ignored.txt', 'Keep ignored bytes');
  git('update-ref', 'ORIG_HEAD', initial);
  const head = recordCommit;
  const pins = {
    cwd,
    stagedBase: initial,
    currentBase,
    recordCommit,
    head,
    mergeTree: tree(currentBase, head),
    sourceBranch: 'migration',
  };
  const merge = (input = pins) => command('flow-upgrade.mjs', 'local-merge', input);
  assert.equal(merge().reason, 'confirmation-unproved');
  assert.equal(git('rev-parse', 'HEAD'), currentBase);
  assert.equal(approve().written, true);

  await write('README.md', 'Uncommitted work\n');
  assert.throws(
    () => merge(),
    (error) => {
      assert.equal(JSON.parse(error.stdout).error.code, 'LOCAL_TARGET_CHECKOUT_REQUIRED');
      return true;
    },
  );
  assert.equal(git('status', '--porcelain'), 'M README.md');
  await write('README.md', 'Target advances independently\n');
  assert.equal(merge({ ...pins, currentBase: initial }).reason, 'delivery-target-changed');
  assert.equal(
    merge({ ...pins, mergeTree: git('rev-parse', 'migration^{tree}') }).reason,
    'merge-tree-mismatch',
  );
  const applied = merge();
  assert.equal(applied.status, 'applied');
  assert.equal(git('symbolic-ref', '--short', 'HEAD'), 'develop');
  assert.equal(git('rev-parse', 'HEAD'), applied.newBaseOid);
  assert.equal(git('show', '-s', '--format=%P', 'HEAD'), currentBase + ' ' + head);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), pins.mergeTree);
  assert.equal(git('rev-parse', 'migration'), head);
  assert.equal(git('rev-parse', 'ORIG_HEAD'), initial);
  assert.equal(git('status', '--porcelain'), '');
  assert.equal(await fs.readFile(path.join(cwd, 'ignored.txt'), 'utf8'), 'Keep ignored bytes');
  const proof = command('flow-upgrade.mjs', 'record-verify', { cwd });
  assert.equal(proof.status, 'proved');
  assert.equal(proof.record.candidateDigest, candidateDigest);
});

test('local merge CLI refuses changes outside the approved record', async (t) => {
  const { cwd, git, initial, stamp, tree } = await fixture(t, 'local-merge');
  git('switch', '-qc', 'migration');
  const { recordCommit, approve } = await stamp(initial, 'develop', { extra: true });
  approve();
  git('switch', '-q', 'develop');
  const result = command('flow-upgrade.mjs', 'local-merge', {
    cwd,
    sourceBranch: 'migration',
    stagedBase: initial,
    currentBase: initial,
    recordCommit,
    head: recordCommit,
    mergeTree: tree(initial, recordCommit),
  });
  assert.equal(result.reason, 'local-merge-outside-record');
  assert.equal(git('rev-parse', 'HEAD'), initial);
  await assert.rejects(fs.stat(path.join(cwd, 'unrelated.txt')), { code: 'ENOENT' });
});

test('final squash pins separate staging, last sync, actual merge tree and authoritative forge base', async (t) => {
  const { cwd, git, write, commit, initial, stamp, tree } = await fixture(t, 'pr');
  git('remote', 'add', 'origin', 'https://github.com/example/shop.git');
  git('switch', '-qc', 'integration');
  await write('integration.txt', 'Pilot integration\n');
  commit('Prepare the pilot');
  git('switch', '-q', 'develop');
  await write(retiredPath, 'Last synced legacy plan\n');
  const syncedBase = commit('Update legacy plan before the sync');
  git('switch', '-q', 'integration');
  git('merge', '-q', '--no-ff', '-m', 'Sync develop into integration', 'develop');
  const stagedBase = git('rev-parse', 'HEAD');
  const { recordCommit, candidateDigest, approve } = await stamp(stagedBase, 'origin/integration');
  approve();
  await write('README.md', 'Final release notice\n');
  const head = commit('Announce the release');
  git('switch', '-q', 'develop');
  await write('target.txt', 'Target advances independently\n');
  const currentBase = commit('Advance develop after the sync');
  const targetRef = 'refs/remotes/origin/develop';
  git('update-ref', targetRef, currentBase);
  assert.equal(git('merge-base', stagedBase, currentBase), syncedBase);
  assert.equal(git('rev-parse', 'develop~2'), initial);
  const input = {
    cwd,
    stagedBase,
    currentBase,
    recordCommit,
    head,
    mergeTree: tree(currentBase, head),
    pullRequest: 11,
  };
  const runner = createProcessRunner();
  const check = async (overrides = {}, baseSha = currentBase) => {
    const result = await executeOperation(
      'record-verify',
      { ...input, ...overrides },
      {
        runner,
        tracker(operation, args) {
          assert.equal(operation, 'pr-read');
          assert.equal(args.number, 11);
          assert.equal(args.deliveryIdentity, true);
          return {
            ok: true,
            data: {
              result: {
                number: 11,
                state: 'open',
                sameRepository: true,
                base: 'develop',
                body: buildMigrationPrMarkerLine({ recordPath, candidateDigest }),
                deliveryIdentity: {
                  baseRepository: 'example/shop',
                  headSha: head,
                  baseSha,
                  merged: false,
                },
              },
            },
          };
        },
      },
    );
    return result.data;
  };
  assert.deepEqual((await check()).mergeGuard, {
    expectedBaseRef: 'develop',
    expectedBaseSha: currentBase,
    expectedHeadSha: head,
  });
  assert.equal((await check({}, syncedBase)).reason, 'pull-request-identity');
  assert.equal((await check({}, null)).reason, 'pull-request-identity');
  assert.equal(
    (await check({ mergeTree: git('rev-parse', head + '^{tree}') })).reason,
    'merge-tree-mismatch',
  );

  await write(retiredPath, 'Touched after staging\n');
  commit('Edit a recorded path on develop');
  await write(retiredPath, 'Last synced legacy plan\n');
  const revertedBase = commit('Revert the edit on develop');
  git('update-ref', targetRef, revertedBase);
  assert.equal(
    (await check({ currentBase: revertedBase }, revertedBase)).reason,
    'base-paths-changed',
  );

  git('update-ref', targetRef, currentBase);
  git('switch', '-q', 'integration');
  await write(entryPath, 'Touched after the stamp\n');
  commit('Edit a recorded path on integration');
  await write(entryPath, '# Active structure\n');
  const revertedHead = commit('Revert the edit on integration');
  assert.equal((await check({ head: revertedHead })).reason, 'branch-paths-changed');

  git('switch', '-qc', 'restamp-with-intervening-changes', stagedBase);
  await write(retiredPath, 'Edited between staging and recording\n');
  commit('Edit a staged path');
  await write(retiredPath, 'Last synced legacy plan\n');
  commit('Revert the intervening edit');
  const lateStamp = await stamp(stagedBase, 'origin/integration');
  assert.equal(
    (
      await check({
        recordCommit: lateStamp.recordCommit,
        head: lateStamp.recordCommit,
        mergeTree: tree(currentBase, lateStamp.recordCommit),
      })
    ).reason,
    'staging-paths-changed',
  );

  git('switch', '-q', 'develop');
  git('merge', '--squash', '-q', head);
  const merged = commit('Squash the integration into develop');
  git('update-ref', targetRef, merged);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), input.mergeTree);
  const installed = command('flow-upgrade.mjs', 'record-verify', { cwd });
  assert.equal(installed.status, 'proved');
  assert.equal(installed.record.candidateDigest, candidateDigest);
});
