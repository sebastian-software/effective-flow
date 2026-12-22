import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { collectFlowUpgradeInventory } from '../src/scripts/flow-upgrade-inventory-core.mjs';

const MARKER = '<!-- effective-flow-plan-issues -->';
const SETUP = 'docs/adr/effective-flow-project-setup.md';
const CONFIG = '.effective-flow/config.json';
const issue = (number, labels = []) => ({ number, state: 'open', labels });
const envelope = (result) => ({ ok: true, data: { result } });
const comment = (id, login, body) => ({ id, author: { login }, body });
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const plan = (number) =>
  `# A plan\n\n**Plan status:** Not implemented\n**Issue:** #${number}\n\n## Goal\n\nGoal.\n`;

async function fixture(t) {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'flow-inventory-')));
  t.after(() => fs.rm(root, { force: true, recursive: true }));
  execFileSync('git', ['init', '--quiet', '--initial-branch=main', root]);
  const write = async (relative, text) => {
    const file = path.join(root, relative);
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, text);
  };
  const setup = (rows) =>
    `# Project setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${rows}\n`;
  return { root, write, setup };
}

function tracker({ issues = [], comments = {}, labels = [], overrides = {} } = {}) {
  const calls = [];
  return {
    calls,
    async readTracker(operation, input) {
      calls.push([operation, input]);
      switch (operation) {
        case 'viewer-read':
          return envelope({ login: 'Runner' });
        case 'collaborator-permission-read':
          return (
            overrides[input.login] ??
            envelope({
              permission:
                {
                  runner: 'write',
                  maintainer: 'maintain',
                  contributor: 'read',
                }[input.login] ?? 'none',
            })
          );
        case 'label-list':
          return envelope(labels.map((name) => ({ name })));
        case 'issue-list':
          assert.deepEqual(input, { state: 'open' });
          return envelope(issues);
        case 'issue-comments-read':
          assert.ok(issues.some(({ number }) => number === input.number));
          return envelope(comments[input.number] ?? []);
        default:
          assert.fail(`unexpected tracker operation: ${operation}`);
      }
    },
  };
}

test('inventory snapshots local sources and retains retired ADR and JSON rows', async (t) => {
  const { root, write, setup } = await fixture(t);
  await write(SETUP, setup('| plan.dir | planning |\n| worktree.baseBranch | origin/main |'));
  await write(CONFIG, '{"prReview":{"maxRounds":3}}');
  await write('.firmo/config.json', '{"worktree":{"branchPrefix":"legacy/"}}');
  await write('docs/guide.md', 'Guide.\r\n');
  await write('docs/adr/first.md', '# Decision');
  await write('planning/open.md', plan(5));
  await write('planning/archive/old.md', plan(5));
  await write('docs/concept/example.md', '# Concept');
  const input = { cwd: root, tracker: 'none' };
  const result = await collectFlowUpgradeInventory(input);
  assert.equal(result.visibility, 'standard');
  assert.deepEqual(result.configuration.source, { path: SETUP, root: 'checkout' });
  assert.equal(result.configuration.resolved.retired[0].raw, 'origin/main');
  assert.deepEqual(
    result.configuration.legacy.map((config) => [
      config.path,
      config.retired[0].key,
      config.retired[0].successor,
    ]),
    [
      [CONFIG, 'prReview.maxRounds', 'mergeGate.maxRounds'],
      ['.firmo/config.json', 'worktree.branchPrefix', 'delivery.branchPrefix'],
    ],
  );
  assert.deepEqual(Object.fromEntries(result.files.map((file) => [file.path, file.kind])), {
    [SETUP]: 'setup-configuration',
    [CONFIG]: 'legacy-configuration',
    '.firmo/config.json': 'legacy-configuration',
    'docs/guide.md': 'documentation',
    'docs/adr/first.md': 'adr',
    'planning/open.md': 'plan',
    'planning/archive/old.md': 'plan-archive',
    'docs/concept/example.md': 'concept',
  });
  assert.equal(
    result.files.find((file) => file.path === 'docs/guide.md').digest,
    sha256('Guide.\r\n'),
  );
  assert.equal(result.localPlans.length, 1);
  assert.deepEqual(result.decisions, []);
  assert.equal((await collectFlowUpgradeInventory(input)).inventoryDigest, result.inventoryDigest);
  await write('docs/guide.md', 'Guide.\n');
  assert.notEqual(
    (await collectFlowUpgradeInventory(input)).inventoryDigest,
    result.inventoryDigest,
  );
});

test('hidden inventory reads the hidden source and migration layers with no tracker calls', async (t) => {
  const { root, write, setup } = await fixture(t);
  await write('.gitignore', '/.effective-flow/\n');
  await write('.effective-flow/project-setup.md', setup('| visibility | hidden |'));
  await write('.effective-flow/plan/open.md', plan(4));
  await write('.effective-flow/plan/archive/old.md', plan(4));
  await write('.effective-flow/adr/a.md', '# Decision');
  await write('.effective-flow/concept/a.md', '# Concept');
  await write('docs/guide.md', '# User guide');
  const result = await collectFlowUpgradeInventory(
    { cwd: root, tracker: 'none' },
    { readTracker: () => assert.fail('tracker unavailable') },
  );
  assert.equal(result.visibility, 'hidden');
  assert.deepEqual(
    result.files.map(({ root, kind }) => [root, kind]),
    [
      ['checkout', 'documentation'],
      ['runtime-state', 'adr'],
      ['runtime-state', 'concept'],
      ['runtime-state', 'plan-archive'],
      ['runtime-state', 'plan'],
      ['runtime-state', 'setup-configuration'],
    ],
  );
  assert.equal(result.tracker.mode, 'none');
});

test('inventory admits only canonical existing author records and reports collisions without choosing a winner', async (t) => {
  const { root, write } = await fixture(t);
  await write('docs/plan/a.md', plan(9));
  await write('docs/plan/b.md', plan(12).replace('## Goal', '**Issue:** #13\n\n## Goal'));
  const comments = {
    9: [
      comment(60, 'RUNNER', `${MARKER}\n# Plan\n\nRunner text`),
      comment(61, 'Maintainer', `${MARKER}\r\n# Plan\r\n\r\nMaintainer text`),
      {
        ...comment(62, 'Contributor', `${MARKER}\nclassified contributor text`),
        author: { login: 'Contributor', write: true },
      },
      comment(63, 'Unknown', `${MARKER}\nclassified unknown text`),
      comment(64, 'Maintainer', `Intro\n${MARKER}\nnoncanonical text`),
    ],
    10: [comment(65, 'MAINTAINER', `${MARKER}\n${plan(11)}`)],
  };
  const options = tracker({
    issues: [issue(10, ['firmo-ready']), issue(9, ['foreign', 'firmo-ready'])],
    labels: ['firmo-ready', 'unused'],
    comments,
    overrides: {
      unknown: { ok: false, error: { code: 'COMMAND_FAILED', details: { status: 403 } } },
    },
  });
  const input = { cwd: root, tracker: 'forge' };
  const result = await collectFlowUpgradeInventory(input, options);
  assert.deepEqual(
    result.tracker.issuePlans.map(({ commentId }) => commentId),
    [60, 61, 65],
  );
  assert.equal(result.tracker.issuePlans[1].digest, sha256(comments[9][1].body));
  assert.deepEqual(result.tracker.skipped, [
    { number: 9, commentId: 62, reason: 'untrusted-author' },
    { number: 9, commentId: 63, reason: 'untrusted-author' },
  ]);
  assert.doesNotMatch(
    JSON.stringify(result),
    /classified.*text|noncanonical text|Contributor|Unknown/,
  );
  assert.deepEqual(result.decisions, [
    {
      identity: null,
      reason: 'invalid-plan-identity',
      sources: [{ root: 'checkout', path: 'docs/plan/b.md' }],
    },
    {
      identity: '#10',
      reason: 'invalid-comment-identity',
      sources: [{ number: 10, commentId: 65 }],
    },
    {
      identity: '#9',
      reason: 'duplicate-issue-plan',
      sources: [
        { root: 'checkout', path: 'docs/plan/a.md' },
        { number: 9, commentId: 60 },
        { number: 9, commentId: 61 },
      ],
    },
  ]);
  assert.deepEqual(
    result.tracker.labels.map(({ name, openIssues, definedInRepository }) => [
      name,
      openIssues,
      definedInRepository,
    ]),
    [
      ['firmo-ready', [9, 10], true],
      ['foreign', [9], false],
      ['unused', [], true],
    ],
  );
  assert.equal(
    options.calls.filter(
      ([op, input]) => op === 'collaborator-permission-read' && input.login === 'maintainer',
    ).length,
    1,
  );
  comments[9][2].body = `${MARKER}\nreplacement untrusted text`;
  assert.equal(
    (await collectFlowUpgradeInventory(input, options)).inventoryDigest,
    result.inventoryDigest,
  );
  comments[9][1].body += ' changed';
  assert.notEqual(
    (await collectFlowUpgradeInventory(input, options)).inventoryDigest,
    result.inventoryDigest,
  );
});

test('inventory rejects incomplete forge reads without exposing response excerpts', async (t) => {
  const { root } = await fixture(t);
  const options = tracker({ issues: [issue(3)] });
  const input = { cwd: root, tracker: 'forge' };
  await assert.rejects(collectFlowUpgradeInventory(input), { code: 'INVALID_INPUT' });
  for (const reply of [
    { ok: true, data: { complete: false, result: [] } },
    envelope({ comments: [] }),
    { ok: false, error: { details: { stderr: 'private untrusted body' } } },
  ])
    await assert.rejects(
      collectFlowUpgradeInventory(input, {
        readTracker: async (operation, input) =>
          operation === 'issue-comments-read' ? reply : options.readTracker(operation, input),
      }),
      (error) => error.code === 'TRACKER_READ_FAILED' && !JSON.stringify(error).includes('private'),
    );
});

test('inventory fails closed at a symlinked Markdown input', async (t) => {
  const { root, write } = await fixture(t);
  await write('private.md', 'Private text');
  await fs.mkdir(path.join(root, 'docs'));
  await fs.symlink('../private.md', path.join(root, 'docs', 'guide.md'));
  await assert.rejects(collectFlowUpgradeInventory({ cwd: root, tracker: 'none' }), {
    code: 'UNSAFE_PATH',
  });
});
