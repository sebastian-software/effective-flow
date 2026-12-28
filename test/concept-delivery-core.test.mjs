// Delivery of a concept run whose plans change the same recorded requirement: the delivery order,
// the fold in the merge check, the publication evidence and the final confirmation, against a real
// Git fixture with two plans of one concept (one adds a requirement, the next changes it) and a fake
// forge.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  canonicalRecord,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import {
  executeOperation as delivery,
  exitCodeFor,
} from '../src/scripts/concept-delivery-core.mjs';
import { main as cli } from '../src/scripts/concept-delivery.mjs';
import { executeOperation as observer } from '../src/scripts/concept-run-approval-core.mjs';
import {
  approvalDigest,
  executeOperation as approval,
  localApprovalRepositoryId,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  checkForgeSquashIntegration,
  executeOperation as deltas,
} from '../src/scripts/requirement-deltas-core.mjs';
import {
  executeForgeSquash,
  prospectiveSquashCheck,
} from '../src/scripts/requirement-deltas-forge-squash-core.mjs';

const CONCEPT = '2026-12-20-demo-concept';
const RUN_ID = 'cr-20261227T100000Z-0123abcd';
const NEXT_RUN_ID = 'cr-20261228T100000Z-89abcdef';
const OBSERVER = 'thread-observer';
const PLAN_DIR = 'docs/plan';
const ORDER_FILE = `${PLAN_DIR}/archive/${CONCEPT}.delivery-order.json`;
const SPEC = 'docs/system/specs/export.md';
const NUMBER = 19;
const SUBJECT = 'feat: deliver the export concept';
const NOW = Date.parse('2026-12-27T12:00:00.000Z');
const realRunner = createProcessRunner();
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};

const requirement = (id, name) => [
  `## ${id}: ${name}`,
  '',
  `${name}.`,
  '',
  '### Scenario: One export',
  '',
  '- WHEN an export is written',
  '- THEN it follows this rule',
];
const hashOf = (lines) =>
  requirementHash(
    canonicalRecord(parseSpec(['# Export', '', ...lines].join('\n')).requirements[0]),
  );
const ADDED = requirement('EXP-001', 'Exports are UTF-8');
const CHANGED = requirement('EXP-001', 'Exports are UTF-8 without a byte order mark');
const add = (lines = ADDED, id = 'EXP-001') => [
  `### add ${id}`,
  '',
  'Capability: export',
  '',
  '```markdown',
  ...lines,
  '```',
  '',
];
const modify = (lines = CHANGED, base = hashOf(ADDED)) => [
  '### modify EXP-001',
  '',
  `Base: ${base}`,
  '',
  '```markdown',
  ...lines,
  '```',
  '',
];
const remove = (base = hashOf(ADDED)) => ['### remove EXP-001', '', `Base: ${base}`, ''];
const rename = (lines, base) => [
  '### rename EXP-001',
  '',
  `Base: ${base}`,
  '',
  '```markdown',
  ...lines,
  '```',
  '',
];

function planText(number, block) {
  return [
    `# Package ${number}`,
    '',
    '**Plan status:** Not implemented',
    `**Concept package:** ${CONCEPT}#${number}`,
    '**Base branch:** origin/integration',
    '',
    '## Approval view',
    '',
    `**Intent:** Deliver package ${number}.`,
    '',
    '## Requirement deltas',
    '',
    ...block,
    '## Requirement',
    '',
    'Ship it.',
    '',
    '## Plan review',
    '',
    '**Result:** Approved',
    '',
    '## Open points',
    '',
    '- No open points.',
    '',
  ].join('\n');
}

const answer = (body) => ({ status: 0, stdout: JSON.stringify(body), stderr: '' });

// A repository on `integration` whose packages were approved, applied, archived and appended to the
// order one by one, with an open pull request to `main` at the head.
async function world(t, blocks = [add(), modify()], { origin = 'github' } = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-concept-delivery-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
    return result.stdout.trim();
  };
  const write = (file, content) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), content);
  };
  const commit = (message) => {
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', message);
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '--initial-branch=main');
  write('.git/info/exclude', '.effective-flow/\n');
  write('docs/system/index.md', '# Fixture\n\n## Glossary\n\n## Architecture\n\n## Decisions\n');
  const base = commit('base');
  const host = origin === 'github' ? 'github.com' : 'forge.example';
  git('remote', 'add', 'origin', `https://${host}/acme/widgets.git`);
  git('switch', '-q', '-c', 'integration');

  const runDir = (runId = RUN_ID) => join(root, '.effective-flow', 'concept-runs', runId);
  const openRun = (record = {}, runId = RUN_ID) => {
    // Six packages, so that a later plan or a second pull request has its own number.
    const content = `# Demo\n\n**Concept status:** Elaborated\n\n## Roadmap and work packages\n\n${Array.from(
      { length: 6 },
      (_, index) => `${index + 1}. Package\n   - Dependencies: none\n`,
    ).join('')}`;
    const contentSha256 = createHash('sha256').update(content).digest('hex');
    mkdirSync(join(runDir(runId), 'concept'), { recursive: true });
    writeFileSync(join(runDir(runId), 'concept', `${CONCEPT}.md`), content);
    const value = {
      schemaVersion: 1,
      conceptRunId: runId,
      status: 'open',
      repository: localApprovalRepositoryId(join(root, '.git')),
      concept: {
        artifactId: CONCEPT,
        approvalDigest: approvalDigest({ kind: 'run-concept', contentSha256 }),
        approvedAt: '2026-12-27T09:00:00.000Z',
        contentSha256,
        contentPath: `concept/${CONCEPT}.md`,
      },
      observer: { host: 't3-code', threadId: OBSERVER },
      ...record,
    };
    writeFileSync(join(runDir(runId), 'run.json'), JSON.stringify(value));
  };
  openRun();

  const f = { root, git, write, commit, base, openRun, runDir, tip: base, permission: 'write' };
  Object.assign(f, { number: NUMBER, comments: [], now: NOW });
  const run = { runtimeRoot: root, cwd: root, conceptRunId: RUN_ID, artifactDir: PLAN_DIR };
  f.append = (number, commitId, overrides = {}) =>
    delivery(
      'order-append',
      {
        ...run,
        role: 'observer',
        threadId: OBSERVER,
        package: number,
        file: `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
        commit: commitId,
        ...overrides,
      },
      { runner: realRunner },
    );
  f.approve = async (number, text, conceptRunId = RUN_ID) => {
    const file = `${PLAN_DIR}/2026-12-22-package-${number}.md`;
    write(file, text);
    const approved = await observer(
      'approve',
      {
        ...run,
        conceptRunId,
        role: 'observer',
        package: number,
        file,
        verdict: 'within-concept',
        reason: 'x',
      },
      {
        runner: realRunner,
        now: () => NOW,
        precheckDeltas: async () => ({ passed: true, oid: null, failures: [], inherited: [] }),
      },
    );
    assert.equal(approved.ok, true, JSON.stringify(approved));
    return approved.data.viewDigest;
  };
  f.integrate = async (number, block, conceptRunId = RUN_ID) => {
    const file = `${PLAN_DIR}/2026-12-22-package-${number}.md`;
    const digest = await f.approve(number, planText(number, block), conceptRunId);
    const applied = await deltas(
      'apply',
      {
        cwd: root,
        tool: 'build',
        artifactDir: PLAN_DIR,
        file,
        approvalDigest: digest,
      },
      { runner: realRunner, env: GIT_ENV },
    );
    assert.equal(applied.data?.status, 'applied', JSON.stringify(applied));
    write(
      `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
      planText(number, block).replace('Not implemented', 'Implemented'),
    );
    rmSync(join(root, file));
    const integrated = commit(`integrate package ${number}`);
    const appended = await f.append(number, integrated, { conceptRunId });
    assert.equal(appended.data?.status, 'appended', JSON.stringify(appended));
    f.head = commit(`order package ${number}`);
  };
  for (const [index, block] of blocks.entries()) await f.integrate(index + 1, block);

  const repository = { id: 1, full_name: 'acme/widgets' };
  f.pull = {
    number: NUMBER,
    node_id: 'PR_19',
    title: SUBJECT,
    body: 'Unattended delivery.',
    state: 'open',
    merged: false,
    draft: false,
    mergeable_state: 'clean',
    merge_commit_sha: null,
    user: { login: 'alice', type: 'User' },
    head: { ref: 'integration', repo: repository },
    base: { ref: 'main', sha: base, repo: repository },
  };
  const pull = () => ({ ...f.pull, head: { ...f.pull.head, sha: f.head } });
  const github = (call) => {
    const pulls = `/pulls/${f.number}`;
    if (call.args[0] === '--version') {
      return { status: 0, stdout: 'gh version 2.50.0 (2024-05-01)\n', stderr: '' };
    }
    if (call.args[0] === 'auth' || call.args.includes('--help')) {
      return { status: 0, stdout: '', stderr: '' };
    }
    const command = call.args.join(' ');
    if (call.args.includes('graphql')) {
      const { query } = JSON.parse(call.stdin);
      if (query.includes('MERGED_EVENT')) {
        const { merge_commit_sha: oid } = f.pull;
        return answer({
          data: {
            node: {
              id: 'PR_19',
              number: f.number,
              merged: true,
              mergeCommit: { oid },
              headRefOid: f.head,
              headRefName: 'integration',
              repository: { databaseId: 1, nameWithOwner: 'acme/widgets' },
              timelineItems: {
                pageInfo: { hasNextPage: false },
                nodes: [{ mergeRefName: 'main', commit: { oid } }],
              },
            },
          },
        });
      }
      const field = ['comments', 'reviews', 'commits'].find((name) =>
        query.includes(`${name}(first:100`),
      );
      const nodes =
        field === 'commits'
          ? [{ commit: { oid: f.head } }]
          : field === 'comments'
            ? f.comments
            : [];
      return answer({
        data: {
          repository: {
            pullRequest: {
              [field]: { nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } },
            },
          },
        },
      });
    }
    // `bob` has the permission of its own field, so a commenter can differ from the author.
    if (command.includes('/bob/permission') && f.bob !== undefined) {
      return f.bob === null
        ? { status: 1, stdout: '', stderr: 'HTTP 502: Bad Gateway' }
        : answer({ permission: f.bob });
    }
    if (command.includes('/permission')) return answer({ permission: f.permission });
    if (call.args.at(-1) === 'user') return answer({ login: 'alice' });
    if (command.includes(`${pulls}/merge`)) {
      const tree = git('merge-tree', '--write-tree', f.tip, f.head);
      const result = git('commit-tree', tree, '-p', f.tip, '-m', SUBJECT);
      Object.assign(f.pull, { state: 'closed', merged: true, merge_commit_sha: result });
      f.tip = result;
      const body = JSON.stringify({ merged: true, sha: result });
      return { status: 0, stdout: `HTTP/2 200 OK\r\n\r\n${body}`, stderr: '' };
    }
    assert.match(command, new RegExp(`${pulls}(?:\\s|$)`));
    const result = answer(pull());
    if (call.args.includes('--include')) result.stdout = `HTTP/2 200\r\n\r\n${result.stdout}`;
    return result;
  };
  const gitea = (call) => {
    if (call.args[0] === '--version') {
      const stdout = 'gt version 2.1.0 (2026-11-30)\nhttps://gitea.com/gitea/cli/releases\n';
      return { status: 0, stdout, stderr: '' };
    }
    if (call.args.includes('--help')) {
      return { status: 0, stdout: '--include --method --input --header --json', stderr: '' };
    }
    if (call.args[0] === 'auth') {
      return answer([{ host, user: 'user', active: true, credential_available: true }]);
    }
    if (call.args[1] === 'version') {
      return { ...answer({ version: '28.1.0' }), stderr: 'HTTP/2.0 200 OK\n\n' };
    }
    assert.match(call.args.join(' '), new RegExp(`/pulls/${f.number}(?:\\s|$)`));
    return { ...answer({ ...pull(), id: 7 }), stderr: 'HTTP/2.0 200 OK\n\n' };
  };
  f.runner = async (call) => {
    if (call.executable === 'gh') return github(call);
    if (call.executable === 'gt') return gitea(call);
    // The optional API description of a Gitea server.
    if (call.executable === 'curl') return { status: 22, stdout: '', stderr: '' };
    if (call.args[0] === 'ls-remote') {
      return { status: 0, stdout: `${f.tip}\trefs/heads/main\n`, stderr: '' };
    }
    assert.ok(!call.args.includes('fetch'), 'the fixture has no external remote');
    return realRunner(call);
  };
  const deps = { runner: f.runner, prospectiveCheck: prospectiveSquashCheck, now: () => f.now };
  const target = () => ({ expectedHead: f.head, expectedTarget: 'main' });
  const pr = () => ({ cwd: root, runtimeRoot: root, artifactDir: PLAN_DIR, number: f.number });
  f.view = (overrides = {}, extra = {}) =>
    delivery('confirmation-view', { ...pr(), ...target(), ...overrides }, { ...deps, ...extra });
  // Confirms what a view showed: its digest and its withdrawals.
  f.confirm = (view, overrides = {}, extra = {}) =>
    delivery(
      'confirmation-write',
      {
        ...pr(),
        ...target(),
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: view.digest,
        confirmedWithdrawals: view.withdrawalsDigest,
        ...overrides,
      },
      { ...deps, ...extra },
    );
  f.confirmed = async () => {
    const view = await f.view();
    assert.equal(view.data?.offer, 'ready', JSON.stringify(view));
    const written = await f.confirm(view.data);
    assert.equal(written.ok, true, JSON.stringify(written));
    return view.data;
  };
  f.squash = (operation, extra = {}, injected = {}) =>
    executeForgeSquash(
      operation,
      { cwd: root, runtimeRoot: root, number: f.number, tool: 'merge-gate', ...extra },
      { runner: f.runner, ...injected },
    );
  f.precheck = (injected) =>
    f.squash('forge-squash-precheck', { artifactDir: PLAN_DIR, ...target() }, injected);
  f.mergeCheck = async (extra = {}) => {
    const envelope = await deltas(
      'merge-check',
      {
        cwd: root,
        runtimeRoot: root,
        tool: 'build',
        artifactDir: PLAN_DIR,
        base: f.tip,
        candidate: f.head,
        route: 'forge',
        ...extra,
      },
      { runner: f.runner, env: GIT_ENV },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    return envelope.data;
  };
  f.order = () => JSON.parse(readFileSync(join(root, ORDER_FILE), 'utf8'));
  f.writeOrder = (order) => {
    write(ORDER_FILE, typeof order === 'string' ? order : `${JSON.stringify(order, null, 2)}\n`);
    f.head = commit('edit the order');
  };
  f.confirmationFile = join(runDir(), 'confirmations', `${NUMBER}.json`);
  return f;
}

const withdrawal = (digest, login = 'alice', time = '2026-12-27T13:00:00.000Z') => ({
  id: `comment-${login}`,
  databaseId: login.length,
  body: `withdraw-intent ${digest}`,
  createdAt: time,
  updatedAt: time,
  lastEditedAt: null,
  includesCreatedEdit: false,
  author: { __typename: 'User', login },
});
// Two runs of the concept, each with one of the two plans.
async function twoRuns(t) {
  const f = await world(t, [add()]);
  f.openRun({}, NEXT_RUN_ID);
  await f.integrate(2, modify(), NEXT_RUN_ID);
  f.confirmationFile = join(f.runDir(NEXT_RUN_ID), 'confirmations', `${NUMBER}.json`);
  return f;
}
const codes = (result) => result.failures.map(({ code }) => code);
const pick = ({ kind, artifactDir, file }) => ({ kind, artifactDir, file });

test('two plans that add and change one requirement pass the squash check and the check after the merge', async (t) => {
  const f = await world(t);
  const missing = await f.precheck();
  assert.equal(missing.status, 'blocked');
  assert.deepEqual(codes(missing), ['delivery-confirmation-missing'], JSON.stringify(missing));
  assert.equal(missing.plans.length, 2);

  const { data: view } = await f.view();
  assert.equal(view.offer, 'ready', JSON.stringify(view));
  assert.equal(view.runOpen, true);
  assert.deepEqual(
    view.plans.map(({ package: number, title, observer: { state } }) => [number, title, state]),
    [
      [1, 'Package 1', 'approved'],
      [2, 'Package 2', 'approved'],
    ],
  );
  assert.deepEqual(view.deliveryOrder.requirements, [
    {
      id: 'EXP-001',
      name: 'Exports are UTF-8 without a byte order mark',
      before: null,
      after: {
        name: 'Exports are UTF-8 without a byte order mark',
        file: SPEC,
        hash: hashOf(CHANGED),
      },
      operations: [
        {
          operation: 'add',
          name: 'Exports are UTF-8',
          plan: `${PLAN_DIR}/archive/2026-12-22-package-1.md`,
          package: 1,
        },
        {
          operation: 'modify',
          name: 'Exports are UTF-8 without a byte order mark',
          plan: `${PLAN_DIR}/archive/2026-12-22-package-2.md`,
          package: 2,
        },
      ],
      effect: 'added',
    },
  ]);

  await f.confirmed();
  const record = JSON.parse(readFileSync(f.confirmationFile, 'utf8'));
  assert.deepEqual(Object.keys(record).sort(), [
    'approver',
    'head',
    'orderSha256',
    'plans',
    'pullRequest',
    'repository',
    'schemaVersion',
    'source',
    'target',
    'time',
  ]);
  const passed = await f.precheck();
  assert.equal(passed.status, 'qualified', JSON.stringify(passed));
  assert.equal(passed.plans[0].approval.source, 'final-confirmation');

  const merged = await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  assert.equal(merged.status, 'acknowledged', JSON.stringify(merged));
  const verified = await f.squash('forge-squash-verify');
  assert.equal(verified.status, 'verified', JSON.stringify(verified));
});

test('a later commit, a foreign record, receipts and observer approvals are no confirmation', async (t) => {
  const f = await world(t);
  await f.confirmed();
  const stored = JSON.parse(readFileSync(f.confirmationFile, 'utf8'));
  for (const change of [
    { head: 'f'.repeat(40) },
    { pullRequest: 20 },
    { target: 'release' },
    { repository: 'github.com/acme/other' },
    { orderSha256: '0'.repeat(64) },
    { plans: [stored.plans[1], stored.plans[0]] },
    { plans: [stored.plans[0], { ...stored.plans[1], digest: '0'.repeat(64) }] },
  ]) {
    writeFileSync(f.confirmationFile, JSON.stringify({ ...stored, ...change }));
    assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-stale'], String(change));
  }
  for (const content of ['null', '{', JSON.stringify({ ...stored, extra: 1 })]) {
    writeFileSync(f.confirmationFile, content);
    const result = await f.precheck();
    assert.deepEqual(codes(result), ['delivery-confirmation-missing'], content);
    assert.equal(result.failures[0].blocker, 'confirmation-malformed');
  }
  writeFileSync(f.confirmationFile, JSON.stringify(stored));
  f.write('README.md', 'later\n');
  f.head = f.commit('later push');
  assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-stale']);
  assert.equal((await f.view()).data.offer, 'ready');
});

test('a wrong, incomplete or malformed order is rejected with its code', async (t) => {
  const f = await world(t);
  await f.confirmed();
  const order = f.order();
  const [first, second] = order.entries;
  const cases = [
    ['delta-unknown-id', { ...order, entries: [second, first] }],
    ['delta-order-incomplete', { ...order, entries: [first] }],
    [
      'delta-order-incomplete',
      { ...order, entries: [first, second, { ...second, package: 3, plan: 'missing.md' }] },
    ],
    ['delta-order-invalid', { ...order, entries: [first, { ...second, package: 3 }] }],
    ['delta-order-invalid', { ...order, entries: [first, second, second] }],
    ['delta-order-invalid', { ...order, concept: '2026-12-20-other' }],
    ['delta-order-invalid', { ...order, extra: true }],
    ['delta-order-invalid', '{'],
  ];
  for (const [code, content] of cases) {
    f.writeOrder(content);
    const result = await f.precheck();
    assert.equal(result.status, 'blocked');
    assert.equal(result.code, code, JSON.stringify(result.failures));
    assert.equal(result.plans.length, 2, 'the plans stay for the provider block');
    const { data: view } = await f.view();
    assert.deepEqual([view.offer, view.reason], ['blocked', code]);
  }
  f.writeOrder(order);
  f.write(`${PLAN_DIR}/archive/2026-12-20-second.delivery-order.json`, '{}\n');
  f.head = f.commit('second order file');
  assert.equal((await f.precheck()).code, 'delta-order-invalid');
});

test('the fold passes add then remove, and swapped plans of different requirements', async (t) => {
  const removed = await world(t, [add(), remove()]);
  await removed.confirmed();
  const result = await removed.precheck();
  assert.equal(result.status, 'qualified', JSON.stringify(result));
  assert.equal((await removed.view()).data.deliveryOrder.requirements[0].effect, 'retired');

  const other = requirement('EXP-002', 'Exports end with a line break');
  const swapped = await world(t, [add(), add(other, 'EXP-002')]);
  const order = swapped.order();
  swapped.writeOrder({ ...order, entries: order.entries.toReversed() });
  await swapped.confirmed();
  assert.equal((await swapped.precheck()).status, 'qualified');

  // A change no plan names is still uncovered beside the combined ones.
  const spec = readFileSync(join(swapped.root, SPEC), 'utf8');
  swapped.write(SPEC, `${spec}\n${requirement('EXP-003', 'Smuggled').join('\n')}\n`);
  swapped.head = swapped.commit('uncovered change');
  assert.equal((await swapped.precheck()).code, 'delta-uncovered-change');
});

test('without an order file two plans changing one requirement stay rejected', async (t) => {
  const f = await world(t);
  f.git('rm', '-q', ORDER_FILE);
  f.head = f.commit('no order');
  for (const result of [
    await f.mergeCheck(),
    await f.mergeCheck({ publication: { pullRequest: NUMBER } }),
    await f.precheck(),
  ]) {
    assert.ok(codes(result).includes('delta-repeated-id'), JSON.stringify(result.failures));
    assert.equal('deliveryOrder' in result, false);
    assert.equal('authority' in result, false);
  }
  // Without an order nothing combines: the states of a repeated ID are those of its last plan.
  const repeated = (await f.precheck()).failures.find(({ code }) => code === 'delta-repeated-id');
  assert.deepEqual(
    [repeated.expectedBefore, repeated.expectedAfter],
    [hashOf(ADDED), hashOf(CHANGED)],
  );
  assert.equal((await f.view()).data.reason, 'no-delivery-order');
});

for (const origin of ['github', 'gitea']) {
  test(`publication passes only for the recorded pull request (${origin})`, async (t) => {
    const f = await world(t, undefined, { origin });
    const push = (pullRequest) =>
      f.mergeCheck({ publication: pullRequest === null ? {} : { pullRequest } });
    const refused = async (blocker, pullRequest = NUMBER) => {
      const result = await push(pullRequest);
      assert.equal(result.passed, false, blocker);
      assert.equal(result.authority, 'publication');
      assert.deepEqual(
        result.failures.map(({ code, blocker: found }) => [code, found]),
        [['delta-publication-refused', blocker]],
      );
    };
    const first = await push(null);
    assert.equal(first.passed, true, JSON.stringify(first));
    assert.equal(first.authority, 'publication');
    assert.equal(first.plans[0].approval.approver, 'observer');
    // `push` accepts the evidence only for the pull request it was given for.
    assert.equal(first.plans[0].approval.pullRequest, null);
    assert.equal((await f.mergeCheck()).code, 'delta-order-route-unsupported');
    assert.equal((await f.mergeCheck({ route: 'local' })).code, 'delta-order-route-unsupported');
    await refused('pull-request-not-recorded');

    f.openRun({ pullRequest: NUMBER });
    const later = await push(NUMBER);
    assert.equal(later.passed, true, JSON.stringify(later.failures));
    assert.equal(later.plans[0].approval.pullRequest, NUMBER);
    await refused('pull-request-recorded', null);
    await refused('pull-request-mismatch', 20);
    f.pull.draft = true;
    f.openRun({ pullRequest: NUMBER, status: 'closed' });
    assert.equal((await push(NUMBER)).passed, true, 'draft state and a closed run do not matter');

    const { tip, head, pull } = f;
    f.tip = head;
    const moved = await f.mergeCheck({ base: tip, publication: { pullRequest: NUMBER } });
    assert.equal(moved.failures[0].blocker, 'target-moved');
    f.tip = tip;
    f.pull = { ...pull, head: { ...pull.head, repo: { id: 2, full_name: 'mallory/widgets' } } };
    await refused('pull-request-identity-unproven');
    f.pull = { ...pull, state: 'closed' };
    await refused('pull-request-not-open');
    f.pull = pull;
    f.git('switch', '-q', '-c', 'diverged', f.base);
    f.head = f.commit('foreign head');
    const diverged = await f.mergeCheck({
      candidate: head,
      publication: { pullRequest: NUMBER },
    });
    assert.equal(diverged.failures[0].blocker, 'pull-request-head-not-contained');
    f.head = head;

    rmSync(join(f.runDir(), 'approvals', '2.json'));
    const unapproved = await push(NUMBER);
    assert.deepEqual(codes(unapproved), ['delta-approval-mismatch']);
    assert.equal(unapproved.failures[0].blocker, 'observer-approval-absent');
    rmSync(f.runDir(), { recursive: true });
    await refused('concept-run-unproven');

    if (origin === 'gitea') {
      assert.equal((await f.precheck()).reason, 'affected-deltas-unqualified-provider');
      const { data: view } = await f.view();
      assert.deepEqual([view.offer, view.reason], ['blocked', 'no-verified-merge-route']);
    }
  });
}

test('no confirmation is offered without the run or for an untrusted author, and none is written', async (t) => {
  const f = await world(t);
  const view = await f.confirmed();
  for (const overrides of [{ runState: 'unattended' }, { invocation: 'delegated' }]) {
    const envelope = await f.confirm(view, overrides);
    assert.equal(envelope.error.code, 'CONFIRMATION_WRITE_FORBIDDEN');
    assert.equal(exitCodeFor(envelope), 3);
  }
  rmSync(f.confirmationFile);
  assert.equal(
    (await f.confirm({ ...view, digest: '0'.repeat(64) })).error.code,
    'DIGEST_MISMATCH',
  );
  const unnamed = await f.confirm(view, { confirmedWithdrawals: undefined });
  assert.deepEqual(unnamed.error.details.fields, ['confirmedWithdrawals']);
  f.permission = 'read';
  const untrusted = await f.view();
  assert.equal(untrusted.data.reason, 'pull-request-untrusted', JSON.stringify(untrusted));
  assert.equal((await f.confirm(view)).error.details.reason, 'pull-request-untrusted');
  f.permission = 'write';
  const outside = join(f.root, '.effective-flow', 'elsewhere');
  mkdirSync(outside);
  rmSync(dirname(f.confirmationFile), { recursive: true });
  symlinkSync(outside, dirname(f.confirmationFile));
  assert.equal((await f.confirm(view)).error.code, 'UNSAFE_TARGET');
  assert.equal(existsSync(join(outside, `${NUMBER}.json`)), false);
  renameSync(f.runDir(), join(f.root, '.effective-flow', 'gone'));
  assert.equal((await f.view()).data.reason, 'concept-run-unproven');
});

test('order-append belongs to the observer, repeats its last step and keeps every other file', async (t) => {
  const f = await world(t);
  const untouched = readFileSync(join(f.root, ORDER_FILE), 'utf8');
  const envelope = await delivery('order-append', { role: 'implementer' }, { runner: f.runner });
  assert.equal(envelope.error.code, 'ORDER_APPEND_FORBIDDEN');
  assert.equal(exitCodeFor(envelope), 3);
  assert.equal((await f.append(2, f.head)).data.status, 'unchanged');
  // After a takeover the old observer writes nothing.
  const old = await f.append(2, f.head, { threadId: 'thread-before' });
  assert.deepEqual([old.error.code, exitCodeFor(old)], ['NOT_OBSERVER', 3]);
  assert.equal((await f.append(2, f.head, { threadId: undefined })).error.code, 'INVALID_INPUT');
  assert.equal((await f.append(1, f.head)).error.code, 'ORDER_PLAN_REPEATED');
  assert.equal((await f.append(2, f.base)).error.code, 'NOT_FOUND');
  f.openRun({ status: 'closed' });
  assert.equal((await f.append(2, f.head)).error.code, 'RUN_NOT_OPEN');
  f.openRun();
  rmSync(join(f.runDir(), 'approvals', '2.json'));
  assert.equal((await f.append(2, f.head)).error.code, 'OBSERVER_APPROVAL_REQUIRED');
  assert.equal(readFileSync(join(f.root, ORDER_FILE), 'utf8'), untouched);
  const outside = join(f.root, 'outside.json');
  renameSync(join(f.root, ORDER_FILE), outside);
  symlinkSync(outside, join(f.root, ORDER_FILE));
  assert.equal((await f.append(1, f.head)).error.code, 'ORDER_FILE_INVALID');
});

test('the CLI writes one envelope and refuses bad usage', async () => {
  const written = [];
  const sink = { write: (text) => written.push(text) };
  let exitCode = 0;
  await cli(['--help'], {
    stdout: sink,
    stderr: { write() {} },
    setExitCode: (c) => (exitCode = c),
  });
  assert.equal(JSON.parse(written.join('')).error.code, 'INVALID_INPUT');
  assert.equal(exitCode, 2);
});

// The concept's first pull request merged and its run directory deleted, then a second run on the
// merged target whose plans become the pull request number 20.
async function secondPullRequest(t, blocks, first) {
  const f = await world(t, first);
  await f.confirmed();
  const merged = await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  assert.equal(merged.status, 'acknowledged', JSON.stringify(merged));
  rmSync(f.runDir(), { recursive: true });
  f.git('switch', '-q', '-c', 'next', f.tip);
  f.openRun({}, NEXT_RUN_ID);
  for (const [index, block] of blocks.entries()) {
    await f.integrate(index + 3, block, NEXT_RUN_ID);
  }
  f.number = 20;
  Object.assign(f.pull, {
    number: 20,
    state: 'open',
    merged: false,
    merge_commit_sha: null,
    head: { ...f.pull.head, ref: 'next' },
    base: { ...f.pull.base, sha: f.tip },
  });
  f.confirmationFile = join(f.runDir(NEXT_RUN_ID), 'confirmations', '20.json');
  return f;
}

test('a second pull request of the concept is offered and passes after the first run is deleted', async (t) => {
  const f = await secondPullRequest(t, [modify(ADDED, hashOf(CHANGED))]);
  const view = await f.confirmed();
  assert.deepEqual(
    view.plans.map(({ package: number }) => number),
    [3],
    'only the entries after the unchanged beginning are judged',
  );
  assert.equal(view.deliveryOrder.requirements[0].effect, 'changed');
  const passed = await f.precheck();
  assert.equal(passed.status, 'qualified', JSON.stringify(passed));

  const order = f.order();
  const [first, second, third] = order.entries;
  for (const content of [
    { ...order, entries: [second, first, third] },
    { ...order, entries: [{ ...first, package: 6 }, second, third] },
    { ...order, entries: [second, third] },
    { ...order, entries: [first] },
    // The target's two entries reformatted: a changed file that adds none.
    `${JSON.stringify({ ...order, entries: [first, second] })}\n`,
  ]) {
    f.writeOrder(content);
    const result = await f.precheck();
    assert.equal(result.code, 'delta-order-invalid', JSON.stringify(result.failures));
  }
  f.git('rm', '-q', ORDER_FILE);
  f.head = f.commit('delete the order');
  assert.equal((await f.precheck()).code, 'delta-order-invalid', 'a deleted order file');
});

test('the fold passes change and change back, and rename then change', async (t) => {
  const back = await secondPullRequest(t, [
    modify(ADDED, hashOf(CHANGED)),
    modify(CHANGED, hashOf(ADDED)),
  ]);
  const view = await back.confirmed();
  assert.equal(view.deliveryOrder.requirements[0].effect, 'unchanged');
  assert.equal(view.plans.length, 2, 'the plans still count as affected');
  const result = await back.precheck();
  assert.equal(result.status, 'qualified', JSON.stringify(result));
  assert.equal(result.plans.length, 2);

  const renamed = requirement('EXP-001', 'Exports use UTF-8');
  const reworded = [...renamed.slice(0, -1), '- THEN it follows the renamed rule'];
  const f = await secondPullRequest(t, [
    rename(renamed, hashOf(CHANGED)),
    modify(reworded, hashOf(renamed)),
  ]);
  const [change] = (await f.confirmed()).deliveryOrder.requirements;
  assert.deepEqual(
    [change.name, change.effect, change.operations.map(({ operation }) => operation)],
    ['Exports use UTF-8', 'changed', ['rename', 'modify']],
  );
  assert.equal((await f.precheck()).status, 'qualified');
});

test('a target that changed the same requirement fails the first plan with delta-base-stale', async (t) => {
  const f = await secondPullRequest(t, [modify(ADDED, hashOf(CHANGED))]);
  f.git('switch', '-q', '-c', 'advanced', f.tip);
  const spec = readFileSync(join(f.root, SPEC), 'utf8');
  f.write(SPEC, spec.replaceAll('without a byte order mark', 'with a byte order mark'));
  const advanced = f.commit('target changes the requirement');
  f.git('switch', '-q', 'next');
  f.tip = advanced;
  const result = await f.mergeCheck({ publication: {} });
  assert.equal(result.passed, false);
  const [stale] = result.failures.filter(({ code }) => code === 'delta-base-stale');
  assert.deepEqual([stale?.id, stale?.position], ['EXP-001', 1], JSON.stringify(result.failures));
  assert.match(stale.repair, /^check the order of the plans/);
});

test('an unrelated target advance keeps the confirmation, a later push only publishes', async (t) => {
  const f = await world(t);
  await f.confirmed();
  f.git('switch', '-q', 'main');
  f.write('OTHER.md', 'unrelated\n');
  f.tip = f.commit('unrelated advance');
  f.git('switch', '-q', 'integration');
  const passed = await f.precheck();
  assert.equal(passed.status, 'qualified', JSON.stringify(passed));

  f.tip = f.base;
  f.openRun({ pullRequest: NUMBER });
  f.pull.draft = false;
  const confirmedHead = f.head;
  f.write('README.md', 'later\n');
  f.head = f.commit('later push');
  f.pull.head = { ...f.pull.head };
  const push = await f.mergeCheck({ publication: { pullRequest: NUMBER } });
  assert.equal(push.passed, true, JSON.stringify(push.failures));
  assert.notEqual(f.head, confirmedHead);
  assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-stale']);
});

test('one plan with deltas takes the same path with a list of one', async (t) => {
  const f = await world(t, [add()]);
  const view = await f.confirmed();
  assert.equal(view.plans.length, 1);
  assert.equal((await f.precheck()).status, 'qualified');
});

test('a retirement recorded in another spec file than the fold names is rejected', async (t) => {
  const f = await world(t, [add(), remove()]);
  const spec = readFileSync(join(f.root, SPEC), 'utf8');
  f.git('mv', SPEC, 'docs/system/specs/other.md');
  f.write('docs/system/specs/other.md', spec.replace('# Export', '# Other'));
  f.head = f.commit('move the retirement');
  const result = await f.precheck();
  assert.equal(result.status, 'blocked');
  assert.equal(result.code, 'delta-verify-diverged', JSON.stringify(result.failures));
});

test('ordinary receipts beside the observer approvals are no confirmation', async (t) => {
  const f = await world(t);
  for (const number of [1, 2]) {
    const input = {
      cwd: f.root,
      runtimeRoot: f.root,
      kind: 'plan',
      artifactDir: PLAN_DIR,
      file: `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
    };
    const deps = { runner: f.runner };
    const view = await approval('view', { cwd: f.root, ...pick(input) }, deps);
    assert.equal(view.ok, true, JSON.stringify(view));
    const written = await approval(
      'receipt-write',
      {
        ...input,
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: view.data.digest,
      },
      deps,
    );
    assert.equal(written.ok, true, JSON.stringify(written));
  }
  assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-missing']);
});

test('a withdrawal revokes the confirmation; a new, later confirmation is accepted again', async (t) => {
  const f = await world(t);
  const { plans } = await f.confirmed();
  f.comments = [withdrawal(plans[1].digest)];
  const revoked = await f.precheck();
  assert.equal(revoked.status, 'blocked');
  assert.deepEqual(
    revoked.failures.map(({ code, blocker }) => [code, blocker]),
    [['delta-approval-mismatch', 'approval-withdrawn']],
  );
  // The offer reads no stored confirmation, so an older withdrawal does not block a new one.
  f.now = Date.parse('2026-12-27T14:00:00.000Z');
  await f.confirmed();
  assert.equal((await f.precheck()).status, 'qualified');
});

test('a withdrawal posted while the question is open refuses the write', async (t) => {
  const f = await world(t);
  const { data: view } = await f.view();
  f.comments = [withdrawal(view.plans[1].digest)];
  f.now = Date.parse('2026-12-27T14:00:00.000Z');
  const refused = await f.confirm(view);
  assert.equal(refused.error?.code, 'WITHDRAWALS_CHANGED', JSON.stringify(refused));
  assert.equal(exitCodeFor(refused), 1);
  assert.equal(existsSync(f.confirmationFile), false);

  // Shown in the new view, the same withdrawal no longer refuses the write.
  const shown = (await f.view()).data;
  assert.equal(shown.digest, view.digest);
  assert.notEqual(shown.withdrawalsDigest, view.withdrawalsDigest);
  assert.equal((await f.confirm(shown)).ok, true);
  assert.equal((await f.precheck()).status, 'qualified');
});

test('the withdrawals digest ignores the listing order and names the plan', async (t) => {
  const f = await world(t);
  const digestOf = async (comments) => {
    f.comments = comments;
    return (await f.view()).data.withdrawalsDigest;
  };
  const [first, second] = (await f.view()).data.plans;
  const alice = withdrawal(first.digest);
  const bob = withdrawal(first.digest, 'bob');
  assert.equal(await digestOf([alice, bob]), await digestOf([bob, alice]));
  assert.notEqual(await digestOf([alice]), await digestOf([withdrawal(second.digest)]));
});

// The forge states whole seconds, so the comment carries the start of the second it arrived in.
test('a withdrawal that arrives while the confirmation is written counts as later', async (t) => {
  const f = await world(t);
  const { data: view } = await f.view();
  f.now = NOW + 700;
  const prospectiveCheck = async (...args) => {
    const result = await prospectiveSquashCheck(...args);
    f.comments = [withdrawal(view.plans[0].digest, 'alice', new Date(NOW).toISOString())];
    f.now += 5000;
    return result;
  };
  const written = await f.confirm(view, {}, { prospectiveCheck });
  assert.equal(written.ok, true, JSON.stringify(written));
  assert.equal((await f.precheck()).failures[0]?.blocker, 'approval-withdrawn');
});

test('a withdrawal by a deleted account is shown unattributed and keeps the offer', async (t) => {
  const f = await world(t);
  const { digest } = (await f.view()).data.plans[1];
  const time = '2026-12-27T11:00:00.000Z';
  f.comments = [{ ...withdrawal(digest, 'ghost', time), author: null }];
  const view = await f.confirmed();
  assert.deepEqual(
    view.plans.map(({ withdrawals }) => withdrawals),
    [[], [{ author: null, time }]],
  );
  assert.equal((await f.precheck()).status, 'qualified');

  // After the confirmation the check still cannot attribute it, and stops as before.
  f.comments = [{ ...withdrawal(digest, 'ghost'), author: null }];
  const later = await f.precheck();
  assert.deepEqual(
    later.failures.map(({ code, blocker }) => [code, blocker]),
    [['delta-approval-mismatch', 'forge-evidence-missing']],
  );
});

test('an older withdrawal whose author cannot be read leaves the confirmation valid', async (t) => {
  const f = await world(t);
  const { plans } = await f.confirmed();
  f.bob = null;
  f.comments = [withdrawal(plans[0].digest, 'bob', '2026-12-27T11:00:00.000Z')];
  const passed = await f.precheck();
  assert.equal(passed.status, 'qualified', JSON.stringify(passed));
});

test('no confirmation is offered for another merge method or in hidden mode', async (t) => {
  const f = await world(t);
  const offer = async (values, hidden) => {
    const resolveForgeSquashLayout = async () => ({
      config: { values },
      layout: { hidden },
      stop: null,
    });
    const { data } = await f.view({}, { prospectiveDeps: { resolveForgeSquashLayout } });
    return [data.offer, data.reason, data.detail];
  };
  const method = { 'delivery.mergeMethod': { state: 'set', value: 'merge' } };
  assert.deepEqual(await offer(method, false), [
    'blocked',
    'no-verified-merge-route',
    'merge-method-unsupported',
  ]);
  assert.deepEqual(await offer({}, true), ['blocked', 'no-verified-merge-route', 'hidden-mode']);
});

test('a failed confirmation write leaves no record', async (t) => {
  const f = await world(t);
  const { data: view } = await f.view();
  // A directory in the record's place makes the last step of the write fail.
  mkdirSync(f.confirmationFile, { recursive: true });
  const written = await f.confirm(view);
  assert.equal(written.ok, false, JSON.stringify(written));
  assert.deepEqual(readdirSync(dirname(f.confirmationFile)), [`${NUMBER}.json`]);
  assert.deepEqual(readdirSync(f.confirmationFile), []);
});

test('publication refuses a merged pull request, and {} once the run closed', async (t) => {
  const f = await world(t);
  f.openRun({ status: 'closed' });
  const closed = await f.mergeCheck({ publication: {} });
  assert.equal(closed.failures[0].blocker, 'run-not-open');
  f.openRun({ pullRequest: NUMBER, status: 'closed' });
  Object.assign(f.pull, { state: 'closed', merged: true });
  const merged = await f.mergeCheck({ publication: { pullRequest: NUMBER } });
  assert.equal(merged.failures[0].blocker, 'pull-request-not-open');
  assert.equal(
    (await f.mergeCheck({ publication: {} })).failures[0].blocker,
    'pull-request-recorded',
    'the closed run of a merged pull request accepts no bare publication',
  );
});

for (const recorded of [true, false]) {
  test(`a new run after a closed run publishes ${recorded ? 'with its pull request number' : 'with {}'}`, async (t) => {
    const f = await world(t, [add()]);
    const pullRequest = recorded ? { pullRequest: NUMBER } : {};
    f.openRun({ ...pullRequest, status: 'closed' });
    f.openRun(pullRequest, NEXT_RUN_ID);
    await f.integrate(2, modify(), NEXT_RUN_ID);
    const result = await f.mergeCheck({ publication: pullRequest });
    assert.equal(result.passed, true, JSON.stringify(result.failures));
    assert.deepEqual(
      result.plans.map(({ approval: { conceptRunId } }) => conceptRunId),
      [RUN_ID, NEXT_RUN_ID],
    );
  });
}

test('publication belongs to the forge route and is ignored without an order file', async (t) => {
  const f = await world(t, [add()]);
  const input = {
    cwd: f.root,
    runtimeRoot: f.root,
    tool: 'build',
    artifactDir: PLAN_DIR,
    base: f.tip,
    candidate: f.head,
    route: 'forge',
  };
  for (const change of [
    { route: 'local', publication: {} },
    { publication: null },
    { publication: [] },
    { publication: { pullRequest: 0 } },
    { publication: { pullRequest: '19' } },
    { publication: { number: NUMBER } },
  ]) {
    const envelope = await deltas('merge-check', { ...input, ...change }, { runner: f.runner });
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(change));
  }
  f.git('rm', '-q', ORDER_FILE);
  f.head = f.commit('no order');
  assert.deepEqual(await f.mergeCheck({ publication: {} }), await f.mergeCheck());
});

test('publication evidence is refused by the squash check', async (t) => {
  const f = await world(t);
  await assert.rejects(
    checkForgeSquashIntegration({ publication: {} }, { runner: f.runner }),
    ({ code }) => code === 'INVALID_INPUT',
  );
  const result = await f.precheck({
    checkForgeSquashIntegration: async () => ({
      passed: true,
      affected: true,
      plans: [{ file: 'x' }],
      failures: [],
      authority: 'publication',
    }),
  });
  assert.deepEqual([result.status, result.reason], ['blocked', 'prospective-deltas']);
});

test('order-append refuses a file that changed since it was read', async (t) => {
  const f = await world(t);
  const target = join(f.root, ORDER_FILE);
  const order = f.order();
  const append = (content) =>
    delivery(
      'order-append',
      {
        role: 'observer',
        runtimeRoot: f.root,
        cwd: f.root,
        conceptRunId: RUN_ID,
        threadId: OBSERVER,
        artifactDir: PLAN_DIR,
        package: 2,
        file: `${PLAN_DIR}/archive/2026-12-22-package-2.md`,
        commit: f.head,
      },
      {
        runner: realRunner,
        fsPromises: {
          ...fsPromises,
          writeFile: async (...args) => {
            await fsPromises.writeFile(...args);
            writeFileSync(target, content);
          },
        },
      },
    );
  const shortened = `${JSON.stringify({ ...order, entries: [order.entries[0]] })}\n`;
  writeFileSync(target, shortened);
  const concurrent = `${shortened}\n`;
  assert.equal((await append(concurrent)).error.code, 'ORDER_FILE_CHANGED');
  assert.equal(readFileSync(target, 'utf8'), concurrent);
  rmSync(target);
  assert.equal((await append('other\n')).error.code, 'ORDER_FILE_CHANGED');
  assert.equal(readFileSync(target, 'utf8'), 'other\n');
  assert.deepEqual(
    readdirSync(dirname(target)).filter((name) => name.endsWith('.tmp')),
    [],
  );
});

test('the view names each withdrawal of a current plan and the state of an earlier record', async (t) => {
  const f = await world(t);
  const absent = (await f.view()).data;
  assert.deepEqual(absent.storedConfirmation, { state: 'absent', blocker: 'confirmation-absent' });
  assert.deepEqual(
    absent.plans.map(({ withdrawals }) => withdrawals),
    [[], []],
  );
  const { digest, plans } = await f.confirmed();
  assert.equal(digest, absent.digest);
  const time = '2026-12-27T13:00:00.000Z';
  f.bob = 'read';
  f.comments = [
    withdrawal(plans[1].digest),
    withdrawal(plans[0].digest, 'bob'),
    withdrawal('0'.repeat(64), 'carol'),
  ];
  const objections = [[], [{ author: 'alice', time }]];
  const same = (await f.view()).data;
  assert.equal(same.offer, 'ready', JSON.stringify(same));
  assert.deepEqual(
    same.plans.map(({ withdrawals }) => withdrawals),
    objections,
  );
  assert.equal(same.digest, digest, 'neither field belongs to the digest');
  const confirmedAt = new Date(NOW).toISOString();
  assert.deepEqual(same.storedConfirmation, { state: 'approved', time: confirmedAt });
  assert.equal((await f.precheck()).failures[0].blocker, 'approval-withdrawn');

  f.write('README.md', 'later\n');
  f.head = f.commit('later push');
  const pushed = (await f.view()).data;
  assert.equal(pushed.offer, 'ready', JSON.stringify(pushed));
  assert.deepEqual(
    pushed.plans.map(({ withdrawals }) => withdrawals),
    objections,
  );
  assert.deepEqual(pushed.storedConfirmation, {
    state: 'stale',
    time: confirmedAt,
    blocker: 'confirmation-outdated',
  });
  assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-stale']);

  f.bob = null;
  const unread = (await f.view()).data;
  assert.deepEqual(
    [unread.offer, unread.reason],
    ['blocked', 'approver-permission-unavailable'],
    'a withdrawal that cannot be judged is never left out silently',
  );
  f.comments = [];
  writeFileSync(f.confirmationFile, '{');
  assert.deepEqual((await f.view()).data.storedConfirmation, {
    state: 'absent',
    blocker: 'confirmation-malformed',
  });
});

test('a reused integration branch owes only its new plans after merging the target back', async (t) => {
  const f = await world(t);
  await f.confirmed();
  const merged = await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  assert.equal(merged.status, 'acknowledged', JSON.stringify(merged));
  f.git('merge', '-q', '--no-edit', f.tip);
  await f.integrate(3, modify(ADDED, hashOf(CHANGED)));
  f.number = 20;
  Object.assign(f.pull, { number: 20, state: 'open', merged: false, merge_commit_sha: null });
  const pushed = await f.mergeCheck({ publication: {} });
  assert.equal(pushed.passed, true, JSON.stringify(pushed.failures));
  assert.equal(pushed.plans.length, 1);
  assert.deepEqual(
    (await f.confirmed()).plans.map(({ package: number }) => number),
    [3],
  );
  assert.equal((await f.precheck()).status, 'qualified');
});

test('an order file that the integration changes against the head is rejected', async (t) => {
  const f = await world(t);
  await f.confirmed();
  const merged = await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  assert.equal(merged.status, 'acknowledged', JSON.stringify(merged));
  f.git('merge', '-q', '--no-edit', f.tip);
  await f.integrate(3, modify(ADDED, hashOf(CHANGED)));
  // The target edits an old entry, far enough from the new one for a clean merge.
  f.git('switch', '-q', '--detach', f.tip);
  const order = f.order();
  order.entries[0].conceptRunId = NEXT_RUN_ID;
  f.write(ORDER_FILE, `${JSON.stringify(order, null, 2)}\n`);
  f.tip = f.commit('edit the order on the target');
  f.git('switch', '-q', 'integration');
  f.number = 20;
  Object.assign(f.pull, { number: 20, state: 'open', merged: false, merge_commit_sha: null });
  const result = await f.precheck();
  assert.deepEqual(
    result.failures.map(({ code, blocker }) => [code, blocker]),
    [['delta-order-invalid', 'integration-order-mismatch']],
    JSON.stringify(result),
  );
});

test('every run of the new entries counts, not only the last one', async (t) => {
  const f = await twoRuns(t);
  const blocker = async (publication) =>
    (await f.mergeCheck({ publication })).failures.map((entry) => entry.blocker);
  f.openRun({ pullRequest: 20, status: 'closed' });
  assert.deepEqual(await blocker({}), ['pull-request-recorded']);
  f.openRun({ pullRequest: NUMBER }, NEXT_RUN_ID);
  assert.deepEqual(await blocker({ pullRequest: NUMBER }), ['pull-request-mismatch']);
  f.openRun({ pullRequest: NUMBER, status: 'closed' });
  assert.deepEqual(await blocker({ pullRequest: NUMBER }), []);

  await f.confirmed();
  assert.equal((await f.precheck()).status, 'qualified');
  const record = join(f.runDir(), 'run.json');
  const run = JSON.parse(readFileSync(record, 'utf8'));
  const other = '2026-12-21-other-concept';
  Object.assign(run.concept, { artifactId: other, contentPath: `concept/${other}.md` });
  writeFileSync(record, JSON.stringify(run));
  const foreign = (await f.view()).data;
  assert.equal(foreign.reason, 'concept-run-unproven', JSON.stringify(foreign));
  assert.deepEqual(foreign.runs, [
    { conceptRunId: RUN_ID, blocker: 'run-concept-mismatch' },
    { conceptRunId: NEXT_RUN_ID, blocker: null },
  ]);
  rmSync(f.runDir(), { recursive: true });
  const unproven = await f.precheck();
  assert.deepEqual(
    unproven.failures.map((entry) => [entry.code, entry.blocker]),
    [['delivery-confirmation-missing', 'concept-run-unproven']],
  );
});

test('a pull request of another base repository accepts no publication', async (t) => {
  const f = await world(t);
  f.openRun({ pullRequest: NUMBER });
  const repo = { id: 2, full_name: 'mallory/widgets' };
  Object.assign(f.pull, { head: { ...f.pull.head, repo }, base: { ...f.pull.base, repo } });
  const result = await f.mergeCheck({ publication: { pullRequest: NUMBER } });
  assert.equal(result.failures[0]?.blocker, 'pull-request-identity-unproven');
});

test('a closed, retargeted or moved pull request gets no offer', async (t) => {
  const f = await world(t);
  const { pull, head } = f;
  const reason = async (overrides) => (await f.view(overrides)).data.reason;
  f.pull = { ...pull, state: 'closed' };
  assert.equal(await reason(), 'pull-request-changed');
  f.pull = { ...pull, base: { ...pull.base, ref: 'release' } };
  assert.equal(await reason(), 'pull-request-changed');
  f.pull = pull;
  f.head = f.commit('later push');
  assert.equal(await reason({ expectedHead: head }), 'pull-request-changed');
});

test('publication evidence never verifies a merge', async (t) => {
  const f = await world(t);
  await f.confirmed();
  await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  const check = { passed: true, affected: true, plans: [], failures: [], changes: [] };
  const verify = (extra) =>
    f.squash(
      'forge-squash-verify',
      {},
      { checkForgeSquashIntegration: async () => ({ ...check, ...extra }) },
    );
  assert.equal((await verify({ authority: 'publication' })).status, 'unverified');
  assert.equal((await verify({})).status, 'verified');
});

test('order-append takes only a plan with deltas from a commit of this checkout', async (t) => {
  const f = await world(t);
  const elsewhere = f.git('commit-tree', `${f.head}^{tree}`, '-p', f.head, '-m', 'elsewhere');
  assert.equal((await f.append(2, elsewhere)).error?.code, 'COMMIT_NOT_IN_CHECKOUT');
  assert.equal((await f.append(2, f.git('rev-parse', 'HEAD~1'))).data?.status, 'unchanged');

  const text = planText(3, []).replace('## Requirement deltas\n\n', '');
  await f.approve(3, text);
  f.write(`${PLAN_DIR}/archive/2026-12-22-package-3.md`, text);
  rmSync(join(f.root, PLAN_DIR, '2026-12-22-package-3.md'));
  const refused = await f.append(3, f.commit('integrate package 3'));
  assert.equal(refused.error?.code, 'PLAN_NOT_ELIGIBLE', JSON.stringify(refused));
  assert.equal(refused.error.details.blocker, 'plan-without-deltas');

  // An archive directory that leads elsewhere is refused, and nothing is written there.
  const order = f.order();
  f.writeOrder({ ...order, entries: [order.entries[0]] });
  const archive = join(f.root, PLAN_DIR, 'archive');
  const outside = join(f.root, '.effective-flow', 'outside');
  renameSync(archive, outside);
  symlinkSync(outside, archive);
  const file = join(outside, `${CONCEPT}.delivery-order.json`);
  const before = readFileSync(file, 'utf8');
  assert.equal((await f.append(2, f.head)).error?.code, 'UNSAFE_TARGET');
  assert.equal(readFileSync(file, 'utf8'), before);
});

test('a changed retirement of a requirement no plan touches is rejected', async (t) => {
  const f = await secondPullRequest(
    t,
    [add(requirement('EXP-002', 'Exports are complete'), 'EXP-002')],
    [add(), remove()],
  );
  assert.equal((await f.view()).data.offer, 'ready');
  const spec = readFileSync(join(f.root, SPEC), 'utf8');
  const lines = spec.split('\n').filter((line) => !line.includes('EXP-001'));
  f.write(SPEC, lines.join('\n'));
  f.head = f.commit('drop a retirement');
  const result = await f.precheck();
  assert.deepEqual(
    result.failures.map(({ code, id }) => [code, id]),
    [['delta-retirement-change', 'EXP-001']],
    spec,
  );
});
