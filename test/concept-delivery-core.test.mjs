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
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';

import {
  canonicalRecord,
  parseSpec,
  requirementHash,
} from '../src/scripts/capability-specs-core.mjs';
import {
  executeOperation as decisions,
  renderDecisionRecord,
} from '../src/scripts/concept-decisions-core.mjs';
import {
  executeOperation as delivery,
  exitCodeFor,
  parseOrder,
  sameEntry,
} from '../src/scripts/concept-delivery-core.mjs';
import { main as cli } from '../src/scripts/concept-delivery.mjs';
import { executeOperation as observer } from '../src/scripts/concept-run-approval-core.mjs';
import {
  approvalViewFromText,
  approvalDigest,
  executeOperation as approval,
  localApprovalRepositoryId,
} from '../src/scripts/plan-approval-core.mjs';
import { main as approvalCli } from '../src/scripts/plan-approval.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { executeOperation as tracker } from '../src/scripts/remote-tracker-core.mjs';
import {
  checkForgeSquashIntegration,
  executeOperation as deltas,
  precheckDeltas,
} from '../src/scripts/requirement-deltas-core.mjs';
import {
  executeForgeSquash,
  prospectiveSquashCheck,
} from '../src/scripts/requirement-deltas-forge-squash-core.mjs';
import { sessionMachine } from './support/concept-run-fixtures.mjs';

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

const PACKAGE_PLAN = {
  title: (number) => `Package ${number}`,
  source: 'effective-flow autopilot',
  intent: (number) => `Deliver package ${number}.`,
};
const FOLLOW_UP_PLAN = {
  title: () => 'Follow-up',
  source: 'effective-flow iterate',
  intent: (number) => `Change decision ${number}-D1.`,
};

// `block` null leaves the requirement deltas out.
function planText(number, block, { title, source, intent } = PACKAGE_PLAN) {
  return [
    `# ${title(number)}`,
    '',
    '**Plan status:** Not implemented',
    `**Source:** ${source}`,
    `**Concept package:** ${CONCEPT}#${number}`,
    '**Base branch:** origin/integration',
    '',
    '## Approval view',
    '',
    `**Intent:** ${intent(number)}`,
    '',
    ...(block === null ? [] : ['## Requirement deltas', '', ...block]),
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

// The decision record every archived package plan carries, with the one decision `<number>-D1`.
const decisionRecord = (number) => [
  '## Build completion',
  '',
  ...renderDecisionRecord(
    [
      {
        id: `${number}-D1`,
        stage: 'planning',
        question: 'Which encoding do exports use?',
        choice: { label: 'Plain', score: 8 },
        reason: 'It is the default.',
        options: [{ label: 'Marked', score: 5 }],
        needsUserDecision: null,
      },
    ],
    'en',
  ).lines,
  '',
];
const archived = (text) => text.replace('Not implemented', 'Implemented');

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
  f.append = (number, commitId, overrides = {}, deps = {}) =>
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
      { runner: realRunner, ...deps },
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
  f.apply = async (file, digest) => {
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
  };
  // The steps of `iterate` for a changed decision with a requirement. `f.head` is the pushed head the
  // delta starts from, and nothing here is committed or pushed. The one simulated fetch moves the
  // remote-tracking branch to that head.
  f.offer = async (block, { number = 1, name = '2026-12-23-follow-up.md' } = {}) => {
    const file = `${PLAN_DIR}/${name}`;
    const text = planText(number, block, FOLLOW_UP_PLAN);
    write(file, text);
    const runner = (call) => {
      if (!call.args.includes('fetch')) return realRunner(call);
      git('update-ref', 'refs/remotes/origin/integration', f.head);
      return { status: 0, stdout: '', stderr: '' };
    };
    const input = { cwd: root, kind: 'plan', artifactDir: PLAN_DIR, file };
    const { data } = await approval('view', input, { runner, precheckDeltas });
    const receipt = (time = '2026-12-27T12:30:00.400Z', target = file) =>
      approval(
        'receipt-write',
        {
          ...input,
          file: target,
          runtimeRoot: root,
          runState: 'interactive',
          invocation: 'top-level',
          confirmedDigest: data.digest,
        },
        { runner: realRunner, now: () => Date.parse(time) },
      );
    return { file, name, text, number, view: data, receipt };
  };
  // The offer of an archived plan as `review <plan>` runs it, through the command itself: the view with
  // its checkpoint, then the receipt of a person. The pushed branch stands at `f.head`.
  f.reoffer = async (file, time = '2026-12-27T14:00:00.000Z') => {
    const runner = (call) => {
      if (call.args.includes('fetch')) {
        git('update-ref', 'refs/remotes/origin/integration', f.head);
        return { status: 0, stdout: '', stderr: '' };
      }
      if (call.args.includes('ls-remote')) {
        return { status: 0, stdout: `${f.head}\trefs/heads/integration\n`, stderr: '' };
      }
      return realRunner(call);
    };
    const run = (operation, extra) =>
      approvalCli([operation], {
        input: { cwd: root, kind: 'plan', artifactDir: PLAN_DIR, file, ...extra },
        runner,
        stdout: { write: () => {} },
        stderr: { write: () => {} },
        setExitCode: () => {},
        deps: { now: () => Date.parse(time) },
      });
    const { data: view } = await run('view', { trackOffer: true });
    if (view.offer !== 'ready') return { view, written: null };
    const written = await run('receipt-write', {
      runtimeRoot: root,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: view.digest,
      offerCheckpoint: view.offerCheckpoint,
    });
    return { view, written };
  };
  f.archive = ({ file, name, text }) => {
    write(`${PLAN_DIR}/archive/${name}`, archived(text));
    rmSync(join(root, file), { force: true });
    return `${PLAN_DIR}/archive/${name}`;
  };
  f.change = ({ name, number }) =>
    decisions(
      'change',
      {
        cwd: root,
        planPath: `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
        id: `${number}-D1`,
        choice: 'Marked',
        reason: 'A consumer needs it.',
        followUpPlan: `${PLAN_DIR}/archive/${name}`,
      },
      { runner: realRunner, now: () => NOW },
    );
  f.appendFollowUp = ({ name, number }, overrides = {}) =>
    delivery(
      'order-append-follow-up',
      {
        runtimeRoot: root,
        cwd: root,
        artifactDir: PLAN_DIR,
        pullRequest: f.number,
        file: `${PLAN_DIR}/archive/${name}`,
        revises: `${number}-D1`,
        decisionPlan: `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
        ...overrides,
      },
      { runner: realRunner },
    );
  // The whole change as one commit that is not pushed.
  f.followUp = async (block, options) => {
    const plan = await f.offer(block, options);
    assert.equal(plan.view.offer, 'ready', JSON.stringify(plan.view));
    assert.equal((await plan.receipt()).ok, true);
    await f.apply(plan.file, plan.view.digest);
    f.archive(plan);
    assert.equal((await f.change(plan)).data?.result, 'written');
    const appended = await f.appendFollowUp(plan);
    assert.equal(appended.data?.status, 'appended', JSON.stringify(appended));
    git('add', '-A');
    const check = await f.check();
    assert.equal(check.passed, true, JSON.stringify(check));
    return {
      ...plan,
      digest: plan.view.digest,
      entry: appended.data.entry,
      check,
      commit: commit('change a decision'),
    };
  };
  // The check before a commit, on the staged tree against the pushed head.
  f.check = async (overrides = {}) => {
    const envelope = await delivery(
      'requirement-check',
      { runtimeRoot: root, cwd: root, artifactDir: PLAN_DIR, prHead: f.head, ...overrides },
      { runner: realRunner },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    return envelope.data;
  };
  f.publish = (candidate = git('rev-parse', 'HEAD')) =>
    f.mergeCheck({ candidate, publication: { pullRequest: f.number } });
  f.integrate = async (number, block, conceptRunId = RUN_ID) => {
    const file = `${PLAN_DIR}/2026-12-22-package-${number}.md`;
    const digest = await f.approve(number, planText(number, block), conceptRunId);
    if (block !== null) await f.apply(file, digest);
    write(
      `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`,
      `${archived(planText(number, block))}\n${decisionRecord(number).join('\n')}`,
    );
    rmSync(join(root, file));
    const integrated = commit(`integrate package ${number}`);
    f.head = integrated;
    if (block === null) return;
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
      if (f.unreadable) return { status: 1, stdout: '', stderr: 'HTTP 502: Bad Gateway' };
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
    const page = (body) => ({ ...answer(body), stderr: 'HTTP/2.0 200 OK\n\n' });
    const command = call.args.join(' ');
    if (/(?:^|[\s/])user(?:\s|$)/.test(command)) {
      return f.viewerUnreadable
        ? { status: 1, stdout: '', stderr: 'HTTP/2.0 502 Bad Gateway\n\n' }
        : page({ login: 'alice' });
    }
    if (command.includes('/permission')) return page({ permission: f.permission });
    if (command.includes(`/issues/${f.number}/comments`)) {
      if (f.unreadable) return { status: 1, stdout: '', stderr: 'HTTP/2.0 502 Bad Gateway\n\n' };
      return page(
        /page=1(?:&|\s|$)/.test(command)
          ? f.comments.map(({ databaseId, body, createdAt, lastEditedAt, author }) => ({
              id: databaseId,
              body,
              created_at: createdAt,
              updated_at: lastEditedAt ?? createdAt,
              user: { login: author.login },
            }))
          : [],
      );
    }
    if (command.includes(`/pulls/${f.number}/reviews`)) return page([]);
    if (command.includes(`/pulls/${f.number}/commits`)) {
      return page(/page=1(?:&|\s|$)/.test(command) ? [{ sha: f.head }] : []);
    }
    assert.match(command, new RegExp(`/pulls/${f.number}(?:\\s|$)`));
    return page({ ...pull(), id: 7 });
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

test('order-append of a local run belongs to the session that observes it', async (t) => {
  const f = await world(t);
  for (const host of ['claude-code', 'codex']) {
    const machine = sessionMachine();
    const session = machine.start(host, 'session-one');
    const other = machine.start(host, 'session-two');
    f.openRun({ observer: { host, threadId: session.id } });
    const append = (deps, threadId = session.id) => f.append(2, f.head, { threadId }, deps);
    const done = await append(machine.deps(session));
    assert.equal(done.data?.status, 'unchanged', JSON.stringify(done));
    for (const [code, refused] of [
      ['NOT_OBSERVER', await append(machine.deps(other))],
      ['NOT_OBSERVER', await append(machine.deps(other), other.id)],
      ['NOT_OBSERVER', await append(machine.deps(session), 'typed-by-hand')],
      [
        'INSIDE_T3_CODE',
        await append(machine.deps(session, { env: { T3CODE_THREAD_ID: 'thread-t3' } })),
      ],
    ]) {
      assert.equal(refused.error?.code, code);
    }
  }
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

// ---------------------------------------------------------------------------------------------
// Follow-up plans: the changed requirement of one decision a person changed after delivery.

const THIRD = requirement('EXP-001', 'Exports are UTF-16');
const RECEIPTS = ['.effective-flow', 'plan-approvals'];
const FOLLOW_UP = '2026-12-23-follow-up.md';
const FOLLOW_UP_PATH = `${PLAN_DIR}/archive/${FOLLOW_UP}`;
const packagePath = (number) => `${PLAN_DIR}/archive/2026-12-22-package-${number}.md`;
// A world whose run recorded the pull request, as after its first push.
async function deliveredWorld(t, blocks, options) {
  const f = await world(t, blocks, options);
  f.openRun({ pullRequest: NUMBER });
  return f;
}
const blockers = (result) => result.failures.map(({ code, blocker }) => [code, blocker]);

test('an order file with and without `revises` parses, and the field belongs to the comparison', () => {
  const entry = { conceptRunId: RUN_ID, package: 1, plan: '2026-12-22-package-1.md' };
  const parse = (value) =>
    parseOrder(
      JSON.stringify({ schemaVersion: 1, concept: CONCEPT, entries: [{ ...entry, ...value }] }),
      ORDER_FILE,
    );
  assert.deepEqual(parse({}), [entry]);
  assert.deepEqual(parse({ revises: '1-D2' }), [{ ...entry, revises: '1-D2' }]);
  for (const revises of ['2-D1', '1-D0', '1-d1', '01-D1', ' 1-D1', '', null, 1, ['1-D1']]) {
    assert.equal(parse({ revises }), null, JSON.stringify(revises));
  }
  assert.equal(parse({ revises: '1-D1', extra: 1 }), null);
  assert.equal(sameEntry(entry, { ...entry }), true);
  assert.equal(sameEntry(entry, { ...entry, revises: '1-D1' }), false);
  assert.equal(sameEntry({ ...entry, revises: '1-D2' }, { ...entry, revises: '1-D1' }), false);
});

test('order-append-follow-up adds one entry, repeats its last step and keeps the older entries', async (t) => {
  const f = await deliveredWorld(t);
  const before = readFileSync(join(f.root, ORDER_FILE), 'utf8');
  const { entries } = f.order();
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  assert.deepEqual(f.order().entries, [
    ...entries,
    { conceptRunId: RUN_ID, package: 1, plan: FOLLOW_UP, revises: '1-D1' },
  ]);
  const after = readFileSync(join(f.root, ORDER_FILE), 'utf8');
  const kept = before.slice(0, before.lastIndexOf('}\n  ]'));
  assert.ok(after.startsWith(kept), 'the entries without the field stay byte-identical');
  assert.equal((await f.appendFollowUp(plan)).data?.status, 'unchanged');
  assert.equal(readFileSync(join(f.root, ORDER_FILE), 'utf8'), after);
});

test('order-append-follow-up takes the newest run of the pull request, open or closed', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.offer(modify(THIRD, hashOf(CHANGED)));
  await plan.receipt();
  f.archive(plan);
  assert.equal((await f.change(plan)).data?.result, 'written');
  assert.equal((await f.appendFollowUp(plan, { pullRequest: 77 })).error?.code, 'RUN_NOT_FOUND');
  // A newer run of another pull request does not count; one that cannot be read may be the right one.
  f.openRun({ pullRequest: 20 }, 'cr-20261230T100000Z-00000001');
  const damaged = 'cr-20261231T100000Z-00000002';
  mkdirSync(f.runDir(damaged));
  writeFileSync(join(f.runDir(damaged), 'run.json'), '{');
  const refused = await f.appendFollowUp(plan);
  assert.equal(refused.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(refused));
  assert.equal(refused.error.details.conceptRunId, damaged);
  rmSync(f.runDir(damaged), { recursive: true });

  f.openRun({ pullRequest: NUMBER, status: 'closed' }, NEXT_RUN_ID);
  const appended = await f.appendFollowUp(plan);
  assert.equal(appended.data?.entry.conceptRunId, NEXT_RUN_ID, JSON.stringify(appended));
});

test('order-append-follow-up refuses what no person approved and what is no follow-up plan', async (t) => {
  const f = await deliveredWorld(t);
  const order = readFileSync(join(f.root, ORDER_FILE), 'utf8');
  const plan = await f.offer(modify(THIRD, hashOf(CHANGED)));
  const archivedFile = f.archive(plan);
  const errorOf = async (overrides) => {
    const { error } = await f.appendFollowUp(plan, overrides);
    assert.equal(readFileSync(join(f.root, ORDER_FILE), 'utf8'), order, 'nothing is written');
    return [error?.code, error?.details?.blocker];
  };
  assert.deepEqual(await errorOf(), ['PLAN_NOT_ELIGIBLE', 'decision-change-missing']);
  assert.equal((await f.change(plan)).data?.result, 'written');
  assert.deepEqual(await errorOf(), ['PERSON_APPROVAL_REQUIRED', 'receipt-required']);
  await plan.receipt(undefined, archivedFile);
  const archivedText = readFileSync(join(f.root, archivedFile), 'utf8');
  f.write(archivedFile, archivedText.replace('Change decision 1-D1.', 'Change much more.'));
  assert.deepEqual(await errorOf(), ['PERSON_APPROVAL_REQUIRED', 'receipt-stale']);

  const eligible = async (text, blocker) => {
    f.write(archivedFile, text);
    assert.deepEqual(await errorOf(), ['PLAN_NOT_ELIGIBLE', blocker]);
  };
  const source = '**Source:** effective-flow iterate';
  await eligible(archivedText.replace(`${CONCEPT}#1`, `${CONCEPT}#2`), 'concept-package-mismatch');
  await eligible(
    archivedText.replace(CONCEPT, '2026-12-20-other-concept'),
    'concept-package-mismatch',
  );
  await eligible(
    archivedText.replace(source, '**Source:** effective-flow autopilot'),
    'not-a-follow-up-plan',
  );
  await eligible(archivedText.replace(source, `${source}\n${source}`), 'not-a-follow-up-plan');
  await eligible(`${archivedText}\n${decisionRecord(1).join('\n')}`, 'not-a-follow-up-plan');
  await eligible(archived(planText(1, null, FOLLOW_UP_PLAN)), 'plan-without-deltas');
  f.write(archivedFile, archivedText);

  assert.deepEqual(await errorOf({ revises: '1-D9' }), ['PLAN_NOT_ELIGIBLE', 'unknown-decision']);
  assert.deepEqual(await errorOf({ revises: '2-D1' }), [
    'PLAN_NOT_ELIGIBLE',
    'concept-package-mismatch',
  ]);
  assert.deepEqual(await errorOf({ decisionPlan: packagePath(2) }), [
    'PLAN_NOT_ELIGIBLE',
    'concept-package-mismatch',
  ]);
  assert.deepEqual(await errorOf({ decisionPlan: archivedFile }), [
    'PLAN_NOT_ELIGIBLE',
    'decision-record-absent',
  ]);
  assert.deepEqual(await errorOf({ file: packagePath(1) }), [
    'PLAN_NOT_ELIGIBLE',
    'not-a-follow-up-plan',
  ]);
  for (const overrides of [
    { revises: '1-D' },
    { pullRequest: 0 },
    { file: `${PLAN_DIR}/${FOLLOW_UP}` },
    { file: `${PLAN_DIR}/archive/../${FOLLOW_UP}` },
  ]) {
    assert.equal((await errorOf(overrides))[0], 'INVALID_INPUT', JSON.stringify(overrides));
  }
  // The refusals above did not come from a broken fixture.
  assert.equal((await f.appendFollowUp(plan)).data?.status, 'appended');
});

// The delta starts from the requirement as the branch holds it, and the plan's precheck, the apply, the
// check before the commit and the publication take it unchanged.
for (const [name, blocks, block, effect] of [
  ['modify', [add()], modify(), 'added'],
  ['remove', [add()], remove(), 'retired'],
  ['rename', [add()], rename(requirement('EXP-001', 'Text exports'), hashOf(ADDED)), 'added'],
  ['the first delta of the pull request', [null], add(), 'added'],
  [
    'a requirement a later package changed',
    [add(), modify()],
    modify(THIRD, hashOf(CHANGED)),
    'added',
  ],
]) {
  test(`a follow-up plan starts from the requirement of the branch: ${name}`, async (t) => {
    const f = await deliveredWorld(t, blocks);
    const plan = await f.followUp(block);
    assert.deepEqual(plan.check.followUpPlans, [
      { file: FOLLOW_UP_PATH, revises: '1-D1', digest: plan.digest },
    ]);
    assert.deepEqual(
      plan.check.changes.map(({ id }) => id),
      ['EXP-001'],
    );
    const pushed = await f.publish();
    assert.equal(pushed.passed, true, JSON.stringify(pushed.failures));
    const { approval: evidence } = pushed.plans.find(({ file }) => file === FOLLOW_UP_PATH);
    assert.deepEqual(evidence, {
      approved: true,
      approver: 'person',
      revises: '1-D1',
      conceptRunId: RUN_ID,
      package: 1,
      pullRequest: NUMBER,
    });
    assert.equal(pushed.deliveryOrder.requirements[0].effect, effect);
    assert.equal(pushed.deliveryOrder.plans.at(-1).revises, '1-D1');
    assert.equal('revises' in pushed.deliveryOrder.plans[0], blocks[0] === null);
  });
}

test('a delta that starts from an older requirement than the branch holds is refused before approval', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.offer(modify(THIRD, hashOf(ADDED)));
  assert.notEqual(plan.view.offer, 'ready', JSON.stringify(plan.view));
});

for (const origin of ['github', 'gitea']) {
  test(`the evidence of a follow-up plan decides its publication (${origin})`, async (t) => {
    const f = await deliveredWorld(t, undefined, { origin });
    const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
    // The change is not pushed: the pull request still has the head from before.
    assert.notEqual(f.head, plan.commit);
    const passes = async () => {
      const result = await f.publish(plan.commit);
      assert.equal(result.passed, true, JSON.stringify(result.failures));
    };
    const refuses = async (blocker, detail) => {
      const result = await f.publish(plan.commit);
      assert.equal(result.passed, false);
      assert.deepEqual(
        result.failures.map((entry) => [entry.code, entry.blocker, entry.detail]),
        [['delta-publication-refused', blocker, detail]],
      );
      const [failed] = result.failures;
      assert.deepEqual([failed.plan, failed.revises], [FOLLOW_UP_PATH, '1-D1']);
      assert.ok(failed.repair);
      const kept = result.plans.filter(({ approval: found }) => found?.approver === 'observer');
      assert.equal(kept.length, 2, 'the packages keep their approval');
    };
    await passes();

    // Withdrawals: of this digest, not older than the receipt, by an author the rules trust.
    f.comments = [withdrawal(plan.digest)];
    await refuses('follow-up-approval-withdrawn', 'approval-withdrawn');
    f.comments = [withdrawal(plan.digest, 'alice', '2026-12-27T12:30:00.000Z')];
    await refuses('follow-up-approval-withdrawn', 'approval-withdrawn');
    f.comments = [withdrawal(plan.digest, 'alice', '2026-12-27T12:29:59.000Z')];
    await passes();
    f.comments = [withdrawal('0'.repeat(64))];
    await passes();
    f.permission = 'read';
    f.comments = [withdrawal(plan.digest, 'mallory')];
    await passes();
    f.permission = 'write';

    // An edit after the receipt may have removed a withdrawal.
    const edited = { lastEditedAt: '2026-12-27T13:30:00.000Z', includesCreatedEdit: true };
    f.comments = [{ ...withdrawal(plan.digest), body: 'Fine.', ...edited }];
    await refuses('follow-up-approval-required', 'approval-withdrawal-unverifiable');

    // An approval after the objection counts again.
    f.comments = [withdrawal(plan.digest)];
    assert.equal((await plan.receipt('2026-12-27T14:00:00.000Z', FOLLOW_UP_PATH)).ok, true);
    await passes();
    f.comments = [];

    f.unreadable = true;
    const unreadable = await f.publish(plan.commit);
    assert.deepEqual(blockers(unreadable), [['delta-publication-refused', 'forge-read-failed']]);
    f.unreadable = false;

    // Without any receipt, also not by an observer approval of the same package.
    const receipts = join(f.root, ...RECEIPTS);
    renameSync(receipts, `${receipts}-elsewhere`);
    await refuses('follow-up-approval-required', 'receipt-required');
    f.unreadable = true;
    await refuses('follow-up-approval-required', 'receipt-required');
    f.unreadable = false;
    renameSync(`${receipts}-elsewhere`, receipts);
    await passes();

    // Gitea counts only the runner's own login, so it has to be known.
    if (origin === 'gitea') {
      const later = '2026-12-27T15:00:00.000Z';
      const changed = { ...edited, lastEditedAt: later };
      f.comments = [{ ...withdrawal(plan.digest, 'bob', later), body: 'Fine.', ...changed }];
      await passes();
      f.comments = [withdrawal(plan.digest, 'alice', later)];
      f.viewerUnreadable = true;
      const unknown = await f.publish(plan.commit);
      assert.deepEqual(blockers(unknown), [['delta-publication-refused', 'forge-read-failed']]);
      f.viewerUnreadable = false;
      f.comments = [];
    }

    // The receipt covers one version of the plan: a later edit of it needs a new one.
    const text = readFileSync(join(f.root, FOLLOW_UP_PATH), 'utf8');
    f.write(FOLLOW_UP_PATH, text.replace('Change decision 1-D1.', 'Change much more.'));
    const amended = await f.publish(f.commit('amend the approved plan'));
    assert.deepEqual(
      amended.failures.map(({ blocker, detail }) => [blocker, detail]),
      [['follow-up-approval-required', 'receipt-stale']],
    );
    f.git('reset', '-q', '--hard', plan.commit);

    // A missing observer approval of a package stays a failure of that package.
    rmSync(join(f.runDir(), 'approvals', '2.json'));
    const unapproved = await f.publish(plan.commit);
    assert.deepEqual(blockers(unapproved), [
      ['delta-approval-mismatch', 'observer-approval-absent'],
    ]);
  });

  test(`a person's receipt replaces no observer approval of a package plan (${origin})`, async (t) => {
    const f = await deliveredWorld(t, undefined, { origin });
    const { digest } = (
      await approval(
        'view',
        { cwd: f.root, kind: 'plan', artifactDir: PLAN_DIR, file: packagePath(2) },
        { runner: realRunner },
      )
    ).data;
    const written = await approval(
      'receipt-write',
      {
        cwd: f.root,
        runtimeRoot: f.root,
        kind: 'plan',
        artifactDir: PLAN_DIR,
        file: packagePath(2),
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: digest,
      },
      { runner: realRunner, now: () => NOW },
    );
    assert.equal(written.ok, true, JSON.stringify(written));
    rmSync(join(f.runDir(), 'approvals', '2.json'));
    assert.deepEqual(blockers(await f.publish()), [
      ['delta-approval-mismatch', 'observer-approval-absent'],
    ]);
  });
}

test('a follow-up plan is not published without its pull request or beside a changed pushed entry', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  const unnamed = () => f.mergeCheck({ candidate: plan.commit, publication: {} });
  assert.equal((await unnamed()).failures[0].blocker, 'pull-request-recorded');
  f.openRun();
  assert.deepEqual(blockers(await unnamed()), [
    ['delta-publication-refused', 'pull-request-not-recorded'],
  ]);
  f.openRun({ pullRequest: NUMBER });

  // The entry is pushed now. Its field, its place and its presence are settled.
  f.head = plan.commit;
  assert.equal((await f.publish()).passed, true);
  const order = f.order();
  const [first, second, third] = order.entries;
  const { revises, ...bare } = third;
  const candidate = (entries) => {
    f.write(ORDER_FILE, `${JSON.stringify({ ...order, entries }, null, 2)}\n`);
    return f.commit('edit the order');
  };
  assert.equal(revises, '1-D1');
  f.openRun({ pullRequest: NUMBER }, NEXT_RUN_ID);
  for (const [blocker, entries] of [
    ['follow-up-plan-without-decision', [first, second, bare]],
    ['decision-change-missing', [first, second, { ...third, revises: '1-D2' }]],
    ['pushed-entry-changed', [first, second, { ...third, conceptRunId: NEXT_RUN_ID }]],
    ['not-a-follow-up-plan', [{ ...first, revises: '1-D1' }, second, third]],
  ]) {
    const result = await f.publish(candidate(entries));
    assert.equal(result.passed, false);
    assert.deepEqual(blockers(result), [['delta-order-invalid', blocker]], JSON.stringify(entries));
  }
  assert.equal((await f.publish(candidate([first, second, third]))).passed, true);
});

for (const origin of ['github', 'gitea']) {
  test(`a later run publishes its package only beside an approved follow-up plan (${origin})`, async (t) => {
    const f = await deliveredWorld(t, [add()], { origin });
    const plan = await f.followUp(modify());
    f.head = plan.commit;
    f.openRun({ pullRequest: NUMBER, status: 'closed' });
    f.openRun({ pullRequest: NUMBER }, NEXT_RUN_ID);
    const pushed = f.head;
    await f.integrate(2, modify(THIRD, hashOf(CHANGED)), NEXT_RUN_ID);
    const candidate = f.head;
    f.head = pushed;
    const result = await f.publish(candidate);
    assert.equal(result.passed, true, JSON.stringify(result.failures));
    assert.deepEqual(
      result.deliveryOrder.plans.map(({ package: number, revises }) => [number, revises]),
      [
        [1, undefined],
        [1, '1-D1'],
        [2, undefined],
      ],
    );
    assert.deepEqual(result.plans.map(({ approval: found }) => found.approver).sort(), [
      'observer',
      'observer',
      'person',
    ]);
    f.comments = [withdrawal(plan.digest)];
    const withdrawn = await f.publish(candidate);
    assert.deepEqual(blockers(withdrawn), [
      ['delta-publication-refused', 'follow-up-approval-withdrawn'],
    ]);
    assert.equal(withdrawn.failures[0].plan, FOLLOW_UP_PATH, 'the refusal names the older plan');
    f.comments = [];

    f.head = candidate;
    // The final confirmation has no verified merge route on Gitea.
    if (origin === 'gitea') {
      assert.equal((await f.view()).data.reason, 'no-verified-merge-route');
      return;
    }
    const view = await f.confirmed();
    assert.deepEqual(
      view.plans.map(({ observer: seen, person }) => [seen?.state, person?.state]),
      [
        ['approved', undefined],
        [undefined, 'approved'],
        ['approved', undefined],
      ],
    );
    assert.equal((await f.precheck()).status, 'qualified');
  });
}

test('a later run publishes beside only follow-up plans', async (t) => {
  const f = await deliveredWorld(t, [null], { origin: 'gitea' });
  f.head = (await f.followUp(add())).commit;
  assert.deepEqual(
    f.order().entries.map(({ revises }) => revises),
    ['1-D1'],
  );
  f.openRun({ pullRequest: NUMBER, status: 'closed' });
  f.openRun({ pullRequest: NUMBER }, NEXT_RUN_ID);
  await f.integrate(2, null, NEXT_RUN_ID);
  const result = await f.publish();
  assert.equal(result.passed, true, JSON.stringify(result.failures));
});

test('the final confirmation names a follow-up plan as approved by a person and stays required', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  f.head = plan.commit;
  assert.deepEqual(codes(await f.precheck()), ['delivery-confirmation-missing']);
  const shown = async () => (await f.view()).data;
  const view = await shown();
  assert.equal(view.offer, 'ready', JSON.stringify(view));
  const last = view.plans.at(-1);
  assert.deepEqual(
    [last.package, last.revises, last.person],
    [1, '1-D1', { state: 'approved', time: '2026-12-27T12:30:00.400Z' }],
  );
  assert.equal('observer' in last, false);
  assert.ok(view.plans.slice(0, 2).every(({ person, observer: seen }) => !person && seen));

  f.comments = [withdrawal(plan.digest)];
  assert.deepEqual((await shown()).plans.at(-1).person, {
    state: 'absent',
    blocker: 'approval-withdrawn',
  });
  f.comments = [];
  const approvals = join(f.root, ...RECEIPTS);
  renameSync(approvals, `${approvals}-elsewhere`);
  assert.equal((await shown()).plans.at(-1).person.blocker, 'receipt-required');
  renameSync(`${approvals}-elsewhere`, approvals);

  await f.confirmed();
  assert.equal((await f.precheck()).status, 'qualified');
  const merged = await f.squash('forge-squash-merge', {
    artifactDir: PLAN_DIR,
    expectedHead: f.head,
    expectedTarget: 'main',
    mergeSubject: SUBJECT,
  });
  assert.equal(merged.status, 'acknowledged', JSON.stringify(merged));
  assert.equal((await f.squash('forge-squash-verify')).status, 'verified');
});

// Invariant: an approval that no longer counts can always be given again. The pushed entry stays, so
// without that no later push of the pull request would ever pass.
for (const origin of ['github', 'gitea']) {
  for (const [name, blocks, block, later] of [
    ['modify', [add()], modify()],
    ['remove', [add()], remove()],
    ['rename', [add()], rename(requirement('EXP-001', 'Text exports'), hashOf(ADDED))],
    ['add', [null], add()],
    ['a later package changed it', [add()], modify(), modify(THIRD, hashOf(CHANGED))],
  ]) {
    test(`a pushed follow-up plan is approved again after a withdrawal: ${name} (${origin})`, async (t) => {
      const f = await deliveredWorld(t, blocks, { origin });
      const plan = await f.followUp(block);
      f.head = plan.commit;
      if (later !== undefined) await f.integrate(2, later);
      f.comments = [withdrawal(plan.digest)];
      assert.deepEqual(blockers(await f.publish()), [
        ['delta-publication-refused', 'follow-up-approval-withdrawn'],
      ]);
      const { view, written } = await f.reoffer(FOLLOW_UP_PATH);
      assert.equal(view.offer, 'ready', JSON.stringify(view));
      assert.deepEqual([view.digest, view.offerCheckpoint.targetOid], [plan.digest, f.head]);
      assert.deepEqual(view.preOffer[0].delivered, { revises: '1-D1' });
      assert.equal(written.ok, true, JSON.stringify(written));
      const pushed = await f.publish();
      assert.equal(pushed.passed, true, JSON.stringify(pushed.failures));
      assert.equal(f.git('status', '--porcelain'), '', 'the archived plan keeps its bytes');

      // The next objection counts again.
      f.comments = [withdrawal(plan.digest, 'alice', '2026-12-27T15:00:00.000Z')];
      assert.equal((await f.publish()).passed, false);
    });
  }

  test(`an unpushed follow-up plan is approved again (${origin})`, async (t) => {
    const f = await deliveredWorld(t, undefined, { origin });
    const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
    f.comments = [withdrawal(plan.digest)];
    assert.equal((await f.publish()).passed, false);
    const { view, written } = await f.reoffer(FOLLOW_UP_PATH);
    assert.equal(view.offer, 'ready', JSON.stringify(view));
    assert.equal('delivered' in view.preOffer[0], false, 'the pushed branch does not hold it yet');
    assert.equal(written.ok, true, JSON.stringify(written));
    assert.equal((await f.publish()).passed, true);
  });
}

test('an approval after an edited comment counts again', async (t) => {
  const f = await deliveredWorld(t, [add()]);
  const plan = await f.followUp(modify());
  f.head = plan.commit;
  const edited = { lastEditedAt: '2026-12-27T13:30:00.000Z', includesCreatedEdit: true };
  f.comments = [{ ...withdrawal(plan.digest), body: 'Fine.', ...edited }];
  assert.equal((await f.publish()).failures[0].blocker, 'follow-up-approval-required');
  assert.equal((await f.reoffer(FOLLOW_UP_PATH)).written?.ok, true);
  assert.equal((await f.publish()).passed, true);
});

// Invariant: only the pushed follow-up plan itself skips the comparison with the present requirements.
test('no other plan is offered against a branch that already holds its change', async (t) => {
  const f = await deliveredWorld(t, [add()]);
  const plan = await f.followUp(modify());
  f.head = plan.commit;
  const blocked = async (file) => {
    const { view, written } = await f.reoffer(file);
    assert.deepEqual([view.offer, written], ['blocked', null], JSON.stringify(view));
    assert.ok(['delta-base-stale', 'delta-id-used'].includes(view.blocker), view.blocker);
  };
  await blocked(packagePath(1));
  const text = readFileSync(join(f.root, FOLLOW_UP_PATH), 'utf8');
  const other = `${PLAN_DIR}/archive/2026-12-24-other.md`;
  f.write(other, text);
  await blocked(other);
  rmSync(join(f.root, other));
  const open = `${PLAN_DIR}/${FOLLOW_UP}`;
  f.write(open, text);
  await blocked(open);
  rmSync(join(f.root, open));
  f.write(FOLLOW_UP_PATH, `${text}\nOne more line.\n`);
  await blocked(FOLLOW_UP_PATH);

  // What the pushed branch itself holds decides: another source, no entry, an entry of a package plan.
  const push = async (planText, entries) => {
    f.write(FOLLOW_UP_PATH, planText);
    f.write(ORDER_FILE, `${JSON.stringify({ ...order, entries }, null, 2)}\n`);
    f.head = f.commit('push');
  };
  const order = f.order();
  const [first, { revises, ...bare }] = order.entries;
  await push(text.replace('effective-flow iterate', 'effective-flow autopilot'), order.entries);
  await blocked(FOLLOW_UP_PATH);
  await push(text, [first]);
  await blocked(FOLLOW_UP_PATH);
  await push(text, [first, bare]);
  await blocked(FOLLOW_UP_PATH);
  await push(text, [first, { ...bare, package: 2, revises: '2-D1' }]);
  await blocked(FOLLOW_UP_PATH);
  await push(text, [first, { ...bare, revises }]);
  assert.equal((await f.reoffer(FOLLOW_UP_PATH)).view.offer, 'ready');
});

// `requirement-check` before a commit on the pull request.

test('the requirement check accepts an ordinary change and one of a decision record', async (t) => {
  const f = await deliveredWorld(t);
  f.write('src/export.txt', 'better\n');
  const file = packagePath(1);
  f.write(file, readFileSync(join(f.root, file), 'utf8').replace('the default', 'a default'));
  f.git('add', '-A');
  const refs = f.git('for-each-ref');
  const check = await f.check();
  assert.equal(check.passed, true, JSON.stringify(check));
  assert.deepEqual([check.changes, check.followUpPlans], [[], []]);
  assert.equal(check.tree, f.git('write-tree'));
  assert.equal((await f.check({ mode: 'local' })).passed, true);
  assert.equal(f.git('for-each-ref'), refs);
  assert.equal(f.git('rev-parse', 'HEAD'), f.head);
});

// Invariant: a completion record in the follow-up plan changes neither its approval nor its delivery,
// also when a correction pass replaces it, and it closes the plan out.
test('a completion record keeps a follow-up plan approved and delivered and closes it out', async (t) => {
  for (const heading of ['## Build completion', '## Workflow-Abschluss']) {
    const f = await deliveredWorld(t);
    const openPath = `${PLAN_DIR}/${FOLLOW_UP}`;
    const read = (file) => readFileSync(join(f.root, file), 'utf8');
    const item = { runtimeRoot: f.root, cwd: f.root, owner: 'run-1', item: '1-D1' };
    const note = async (operation, paths) => {
      const envelope = await decisions(operation, { ...item, paths }, { runner: realRunner });
      const expected = operation === 'files-begin' ? 'ready' : 'recorded';
      assert.equal(envelope.data?.result, expected, JSON.stringify(envelope));
    };
    const writeNoted = async (file, content) => {
      await note('files-begin', [file]);
      f.write(file, content);
      await note('files-wrote', [file]);
    };
    const digestOf = (text) => approvalViewFromText(text, { kind: 'plan' }).digest;
    const commitChecked = async (message) => {
      f.git('add', '-A');
      const check = await f.check();
      assert.equal(check.passed, true, `${heading}: ${JSON.stringify(check)}`);
      return f.commit(message);
    };

    await note('files-begin', [openPath, FOLLOW_UP_PATH]);
    const plan = await f.offer(modify(THIRD, hashOf(CHANGED)));
    await note('files-wrote', [openPath]);
    assert.equal(plan.view.offer, 'ready', JSON.stringify(plan.view));
    assert.equal((await plan.receipt()).ok, true);
    assert.equal(digestOf(plan.text), plan.view.digest);

    const record = `\n${heading}\n\n1-D1: Plain, now Marked. Written before the last review.\n`;
    await writeNoted(openPath, `${plan.text}${record}`);
    assert.equal(digestOf(read(openPath)), plan.view.digest, heading);
    await f.apply(plan.file, plan.view.digest);
    f.archive({ ...plan, text: read(openPath) });
    await note('files-wrote', [openPath, FOLLOW_UP_PATH]);
    assert.equal((await f.change(plan)).data?.result, 'written');
    const appended = await f.appendFollowUp(plan);
    assert.equal(appended.data?.status, 'appended', JSON.stringify(appended));
    // The item's own correction pass, before the commit.
    const own = read(FOLLOW_UP_PATH).replace('1-D1: Plain', '1-D1: plain');
    await writeNoted(FOLLOW_UP_PATH, own);
    await commitChecked('change a decision');
    const cleaned = await decisions('files-clean', item, { runner: realRunner });
    assert.equal(cleaned.data?.result, 'clean', JSON.stringify(cleaned));

    // A correction after the commit starts from the plan as HEAD holds it.
    const first = read(FOLLOW_UP_PATH);
    const replaced = first.replace('before the last review.', 'before the last validation.');
    assert.notEqual(replaced, first);
    await writeNoted(FOLLOW_UP_PATH, replaced);
    assert.equal(digestOf(read(FOLLOW_UP_PATH)), plan.view.digest, heading);
    assert.equal((await f.appendFollowUp(plan)).data?.status, 'unchanged');
    const corrected = await commitChecked('correct the change');

    // The pull request's base is the pushed head the change started from.
    f.git('update-ref', 'refs/remotes/origin/integration', f.head);
    const reasons = async (headSha) => {
      const envelope = await tracker(
        'plan-closeout-check',
        { cwd: f.root, planDir: PLAN_DIR, headSha, baseRef: 'integration', textTrusted: true },
        { runner: realRunner, skipProbe: true },
      );
      assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
      return envelope.data.plans.find(({ path }) => path === FOLLOW_UP_PATH)?.reasons;
    };
    assert.deepEqual(await reasons(corrected), [], heading);
    const without = replaced.slice(0, replaced.indexOf(`\n${heading}\n`));
    f.write(FOLLOW_UP_PATH, without);
    assert.deepEqual(await reasons(f.commit('without the record')), ['no-completion-record']);
  }
});

test('the requirement check refuses every uncovered change of a requirement or of deltas', async (t) => {
  const f = await deliveredWorld(t);
  const refused = async (code, change) => {
    change();
    f.git('add', '-A');
    const check = await f.check();
    assert.equal(check.passed, false, code);
    assert.equal(check.code, code, JSON.stringify(check.failures));
    f.git('reset', '-q', '--hard', f.head);
  };
  const edit = (file, change) => f.write(file, change(readFileSync(join(f.root, file), 'utf8')));
  await refused('delta-uncovered-change', () =>
    edit(SPEC, (text) => text.replace('- THEN it follows', '- THEN it still follows')),
  );
  await refused('delta-uncovered-change', () =>
    edit(SPEC, (text) => `${text}\n${requirement('EXP-007', 'Smuggled').join('\n')}\n`),
  );
  await refused('delta-uncovered-change', () =>
    edit(packagePath(2), (text) => text.replace('- THEN it follows', '- THEN it still follows')),
  );
  await refused('delta-plan-deleted', () => rmSync(join(f.root, packagePath(2))));
  await refused('delta-section-dropped', () =>
    edit(packagePath(2), (text) => text.replace('## Requirement deltas', '## Old notes')),
  );
  await refused('delta-uncovered-change', () =>
    f.write(FOLLOW_UP_PATH, archived(planText(1, modify(THIRD, hashOf(CHANGED)), FOLLOW_UP_PLAN))),
  );
});

test('the requirement check needs the person and exactly the approved requirements', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  const tree = f.git('rev-parse', `${plan.commit}^{tree}`);
  assert.equal((await f.check({ tree })).passed, true, 'a given tree');

  const approvals = join(f.root, ...RECEIPTS);
  renameSync(approvals, `${approvals}-elsewhere`);
  const unapproved = await f.check();
  assert.deepEqual(blockers(unapproved), [
    ['delta-approval-mismatch', 'follow-up-approval-required'],
  ]);
  renameSync(`${approvals}-elsewhere`, approvals);

  // An entry without the field would ask for another approval than the plan needs.
  const order = f.order();
  const { revises, ...bare } = order.entries.at(-1);
  assert.equal(revises, '1-D1');
  const entries = [...order.entries.slice(0, -1), bare];
  f.write(ORDER_FILE, `${JSON.stringify({ ...order, entries }, null, 2)}\n`);
  f.git('add', '-A');
  assert.deepEqual(blockers(await f.check()), [
    ['delta-order-invalid', 'follow-up-plan-without-decision'],
  ]);
  f.git('reset', '-q', '--hard', plan.commit);

  const spec = readFileSync(join(f.root, SPEC), 'utf8');
  f.write(SPEC, `${spec}\n${requirement('EXP-008', 'More').join('\n')}\n`);
  f.git('add', '-A');
  assert.equal((await f.check()).code, 'delta-uncovered-change');
});

test('the requirement check accepts a complete take-back only while the entry is not pushed', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  const pushed = f.head;
  const restore = (...files) => {
    f.git('reset', '-q', '--hard', plan.commit);
    f.git('rm', '-q', '--cached', FOLLOW_UP_PATH);
    f.git('checkout', '-q', pushed, '--', ...files);
  };
  restore(ORDER_FILE, SPEC);
  assert.equal((await f.check()).passed, true);
  // The decision record may keep both changes.
  assert.match(f.git('show', `:${packagePath(1)}`), /Marked/);
  const takeBack = f.git('write-tree');

  restore(ORDER_FILE);
  assert.equal((await f.check()).passed, false, 'the requirement is still changed');
  restore(SPEC);
  assert.equal((await f.check()).passed, false, 'the entry is still there');
  f.git('reset', '-q', '--hard', plan.commit);
  f.git('checkout', '-q', pushed, '--', ORDER_FILE, SPEC);
  assert.equal((await f.check()).code, 'delta-uncovered-change', 'the plan is still there');

  f.head = plan.commit;
  const late = await f.check({ tree: takeBack });
  assert.equal(late.passed, false, 'a pushed change needs a further follow-up plan');
});

// Invariant: `revises` never swaps the approval a plan needs. The plan itself has to confirm the field.
for (const origin of ['github', 'gitea']) {
  test(`an entry whose decision contradicts its plan fails for push, commit and merge (${origin})`, async (t) => {
    const f = await deliveredWorld(t, undefined, { origin });
    const pushed = f.head;
    const all = async (expected) => {
      const { head } = f;
      const merge = codes(await f.mergeCheck());
      const view = (await f.view()).data;
      if (origin === 'github') {
        const squash = await f.precheck();
        assert.deepEqual(blockers(squash), [expected], JSON.stringify(squash));
        assert.deepEqual([view.offer, view.reason], ['blocked', expected[0]]);
      }
      f.head = pushed;
      const published = await f.publish(head);
      f.git('read-tree', head);
      const checked = await f.check();
      f.head = head;
      for (const result of [published, checked]) {
        assert.equal(result.passed, false);
        assert.deepEqual(blockers(result), [expected], JSON.stringify(result.failures));
        assert.ok(result.failures[0].plan && result.failures[0].repair);
      }
      assert.ok(merge.includes(expected[0]), JSON.stringify(merge));
      return published.failures[0];
    };
    // The plan of a package with a person's receipt instead of the observer's approval.
    await f.integrate(3, modify(THIRD, hashOf(CHANGED)));
    const { view, written } = await f.reoffer(packagePath(3));
    assert.equal(written, null, 'no offer reaches a delivered package plan');
    const receipt = await approval(
      'receipt-write',
      {
        cwd: f.root,
        runtimeRoot: f.root,
        kind: 'plan',
        artifactDir: PLAN_DIR,
        file: packagePath(3),
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: view.digest,
      },
      { runner: realRunner, now: () => NOW },
    );
    assert.equal(receipt.ok, true, JSON.stringify(receipt));
    rmSync(join(f.runDir(), 'approvals', '3.json'));
    const order = f.order();
    order.entries.at(-1).revises = '3-D1';
    f.writeOrder(order);
    const failed = await all(['delta-order-invalid', 'not-a-follow-up-plan']);
    assert.deepEqual([failed.plan, failed.revises], [packagePath(3), '3-D1']);

    // A follow-up plan whose entry hides that a person has to approve it.
    f.git('reset', '-q', '--hard', pushed);
    f.head = pushed;
    const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
    f.head = plan.commit;
    const hidden = f.order();
    delete hidden.entries.at(-1).revises;
    f.writeOrder(hidden);
    await all(['delta-order-invalid', 'follow-up-plan-without-decision']);

    // A plan a person approved as the plan of its package, made to look like a follow-up plan afterwards.
    // Its Source and its record are outside the approved digest.
    f.git('reset', '-q', '--hard', pushed);
    f.head = pushed;
    await f.integrate(3, modify(THIRD, hashOf(CHANGED)));
    const approved = readFileSync(join(f.root, packagePath(3)), 'utf8');
    f.write(
      packagePath(3),
      approved
        .replace('effective-flow autopilot', 'effective-flow iterate')
        .replace(decisionRecord(3).join('\n'), ''),
    );
    const forged = f.order();
    forged.entries.at(-1).revises = '3-D1';
    f.writeOrder(forged);
    const unrecorded = await all(['delta-order-invalid', 'decision-change-missing']);
    assert.deepEqual([unrecorded.plan, unrecorded.revises], [packagePath(3), '3-D1']);

    // Even with an invented record of the change, the run knows the plan as the plan of a package.
    const invented = `${PLAN_DIR}/archive/2026-12-24-invented.md`;
    f.write(invented, `${archived(planText(3, null))}\n${decisionRecord(3).join('\n')}`);
    const change = await decisions(
      'change',
      {
        cwd: f.root,
        planPath: invented,
        id: '3-D1',
        choice: 'Marked',
        reason: 'A consumer needs it.',
        followUpPlan: packagePath(3),
      },
      { runner: realRunner, now: () => NOW },
    );
    assert.equal(change.data?.result, 'written', JSON.stringify(change));
    const candidate = f.commit('invent a change');
    f.head = pushed;
    for (const field of [
      { plan: { path: `${PLAN_DIR}/${basename(packagePath(3))}` } },
      { implementation: { archivePath: packagePath(3) } },
    ]) {
      f.openRun({ pullRequest: NUMBER, packages: [{ number: 3, ...field }] });
      for (const result of [await f.publish(candidate), await f.check()]) {
        assert.deepEqual(blockers(result), [['delta-order-invalid', 'not-a-follow-up-plan']]);
        assert.deepEqual(
          [result.failures[0].plan, result.failures[0].revises],
          [packagePath(3), '3-D1'],
        );
      }
    }
  });
}

// Invariant: the entry of a follow-up plan needs the recorded change of its decision, and nothing that
// happens to the decision later takes that proof away.
test('the recorded change of a decision confirms its follow-up plan', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  const file = packagePath(1);
  const judge = async () => {
    f.git('add', '-A');
    return [await f.check(), await f.publish(f.commit('edit the record'))];
  };
  const record = readFileSync(join(f.root, file), 'utf8');
  const again = await decisions(
    'change',
    { cwd: f.root, planPath: file, id: '1-D1', choice: 'Plain', reason: 'Back again.' },
    { runner: realRunner, now: () => NOW },
  );
  assert.equal(again.data?.result, 'written', JSON.stringify(again));
  for (const result of await judge()) assert.equal(result.passed, true, JSON.stringify(result));

  const refused = async (text, blocker) => {
    assert.notEqual(text, record);
    f.write(file, text);
    for (const result of await judge()) {
      // A damaged header also fails the entry of the package itself, at the push.
      const failed = result.failures.find(({ revises }) => revises === '1-D1');
      assert.deepEqual([failed?.blocker, failed?.plan], [blocker, FOLLOW_UP_PATH]);
      assert.ok(failed.repair.includes(file), failed.repair);
    }
    f.git('reset', '-q', '--hard', plan.commit);
  };
  await refused(record.replaceAll(FOLLOW_UP, '2026-12-24-other.md'), 'decision-change-missing');
  await refused(record.replace(/^.*1-D1.*$/m, '### 1-D1'), 'decision-record-unreadable');
  await refused(record.replace(`${CONCEPT}#1`, 'nonsense'), 'decision-record-unreadable');
  rmSync(join(f.root, file));
  f.write(`${PLAN_DIR}/archive/2026-12-24-plain.md`, archived(planText(1, null)));
  f.git('add', '-A');
  const removed = await f.check();
  assert.equal(removed.passed, false, 'the plan with the record is gone');

  // The run record is part of the proof before a commit.
  f.git('reset', '-q', '--hard', plan.commit);
  assert.equal((await f.check()).passed, true);
  rmSync(join(f.runDir(), 'run.json'));
  assert.deepEqual(blockers(await f.check()), [
    ['delta-approval-mismatch', 'concept-run-unproven'],
  ]);
});

test('the requirement check refuses a new or changed open plan with deltas, not an unchanged one', async (t) => {
  const f = await deliveredWorld(t);
  const open = `${PLAN_DIR}/2026-12-29-open.md`;
  const text = planText(4, modify(THIRD, hashOf(CHANGED)));
  const staged = async () => {
    f.git('add', '-A');
    return f.check();
  };
  f.write(open, text);
  const added = await staged();
  assert.deepEqual(codes(added), ['delta-plan-unarchived']);
  assert.equal(added.failures[0].path, open);
  f.head = f.commit('push the open plan');
  f.write('README.md', 'ordinary\n');
  assert.equal((await staged()).passed, true, 'the pushed plan is unchanged');
  f.write(open, text.replace('Deliver package 4.', 'Deliver it.'));
  assert.equal((await staged()).passed, true, 'its deltas are unchanged');
  f.write(open, text.replace('- THEN it follows', '- THEN it still follows'));
  assert.deepEqual(codes(await staged()), ['delta-plan-unarchived']);
  f.write(open, text);
  f.write(`${PLAN_DIR}/2026-12-29-plain.md`, planText(5, null));
  assert.equal((await staged()).passed, true, 'a plan without deltas');

  // It may not vanish or lose its deltas either, as the push says of a plan the merge target holds.
  f.git('reset', '-q', '--hard', f.head);
  f.git('switch', '-q', 'main');
  f.write(open, text);
  f.tip = f.commit('the open plan at the merge target');
  f.git('switch', '-q', 'integration');
  f.git('merge', '-q', '--no-edit', 'main');
  f.head = f.git('rev-parse', 'HEAD');
  const both = async (code) => {
    const checked = await staged();
    assert.deepEqual(codes(checked), [code]);
    assert.equal(checked.failures[0].path, open);
    assert.ok(codes(await f.publish(f.commit('lose the deltas'))).includes(code));
    f.git('reset', '-q', '--hard', f.head);
  };
  rmSync(join(f.root, open));
  await both('delta-plan-deleted');
  f.write(open, text.replace('## Requirement deltas', '## Old notes'));
  await both('delta-section-dropped');
  rmSync(join(f.root, open));
  f.write(`${PLAN_DIR}/archive/2026-12-29-open.md`, archived(planText(4, null)));
  await both('delta-section-dropped');
});

test('the requirement check lets a pushed open follow-up plan move to the archive', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.offer(modify(THIRD, hashOf(CHANGED)));
  await plan.receipt();
  f.head = f.commit('push the open plan');
  await f.apply(plan.file, plan.view.digest);
  f.archive(plan);
  await f.change(plan);
  assert.equal((await f.appendFollowUp(plan)).data?.status, 'appended');
  f.git('add', '-A');
  const check = await f.check();
  assert.equal(check.passed, true, JSON.stringify(check.failures));
  const pushed = await f.publish(f.commit('change a decision'));
  assert.equal(pushed.passed, true, JSON.stringify(pushed.failures));
});

test('the requirement check sees open plans in the repository root', async (t) => {
  const f = await deliveredWorld(t);
  const staged = () => {
    f.git('add', '-A');
    return f.check({ artifactDir: '.' });
  };
  assert.equal((await staged()).passed, true);
  const text = planText(4, modify(THIRD, hashOf(CHANGED)));
  f.write('2026-12-29-open.md', text);
  const added = await staged();
  assert.deepEqual(codes(added), ['delta-plan-unarchived']);
  assert.equal(added.failures[0].path, '2026-12-29-open.md');
  f.head = f.commit('push the open plan');
  rmSync(join(f.root, '2026-12-29-open.md'));
  assert.deepEqual(codes(await staged()), ['delta-plan-deleted']);
});

test('the requirement check accepts a repair after the delivery base was merged into the branch', async (t) => {
  const f = await deliveredWorld(t, [add()]);
  f.openRun({ pullRequest: NUMBER, deliveryBase: 'origin/main' });
  f.head = (await f.followUp(modify())).commit;
  const approved = readFileSync(join(f.root, SPEC), 'utf8');
  f.git('switch', '-q', 'main');
  f.write('src/other.txt', 'delivered elsewhere\n');
  f.write(
    'docs/system/specs/other.md',
    `# Other\n\n${requirement('OTH-001', 'Others').join('\n')}\n`,
  );
  f.tip = f.commit('deliver something else');
  f.git('update-ref', 'refs/remotes/origin/main', f.tip);
  f.git('switch', '-q', 'integration');
  f.write(SPEC, approved.replace('- THEN it follows', '- THEN it may follow'));
  f.commit('edit the spec by hand');
  f.git('merge', '-q', '--no-edit', 'main');
  f.head = f.git('rev-parse', 'HEAD');
  assert.equal((await f.publish()).passed, false);
  f.write(SPEC, approved);
  f.git('add', '-A');
  const repaired = await f.check();
  assert.equal(repaired.passed, true, JSON.stringify(repaired.failures));
  assert.deepEqual(repaired.restored, ['EXP-001']);

  // The base's own requirement is no plan's, so a change of it stays refused.
  const other = 'docs/system/specs/other.md';
  f.write(other, readFileSync(join(f.root, other), 'utf8').replace('- THEN it', '- THEN maybe it'));
  f.git('add', '-A');
  const refused = await f.check();
  assert.deepEqual([refused.passed, refused.restored], [false, ['EXP-001']]);
  f.git('checkout', '-q', 'HEAD', '--', other);
  assert.equal((await f.publish(f.commit('repair the spec'))).passed, true);
});

// Invariant: the only change of a requirement without a new plan is the return to what the approved
// plans of the branch prescribe.
test('the requirement check accepts the exact repair of a spec that left its approved plans', async (t) => {
  const f = await deliveredWorld(t, [add()]);
  f.openRun({ pullRequest: NUMBER, deliveryBase: 'origin/main' });
  f.git('update-ref', 'refs/remotes/origin/main', f.base);
  f.head = (await f.followUp(modify())).commit;
  const approved = readFileSync(join(f.root, SPEC), 'utf8');
  const drift = approved.replace('- THEN it follows', '- THEN it may follow');
  assert.notEqual(drift, approved);
  f.write(SPEC, `${drift}\n${requirement('EXP-009', 'Smuggled').join('\n')}\n`);
  f.head = f.commit('edit the spec by hand');
  assert.equal((await f.publish()).passed, false);
  const staged = async (spec) => {
    f.write(SPEC, spec);
    f.git('add', '-A');
    return f.check();
  };
  const smuggled = `\n${requirement('EXP-009', 'Smuggled').join('\n')}\n`;
  const repaired = await staged(`${approved}${smuggled}`);
  assert.equal(repaired.passed, true, JSON.stringify(repaired.failures));
  assert.deepEqual(repaired.restored, ['EXP-001']);

  // Any other text, a requirement no plan names and a state between two plans stay refused.
  const older = approved.replaceAll(' without a byte order mark', '');
  for (const spec of [
    `${approved.replace('- THEN it follows', '- THEN it will follow')}${smuggled}`,
    `${older}${smuggled}`,
    approved,
  ]) {
    const refused = await staged(spec);
    assert.equal(refused.passed, false, spec);
    assert.ok(codes(refused).every((code) => code === 'delta-uncovered-change'));
    assert.match(refused.repair, /`effective-flow iterate` with the decision ID/);
    assert.match(refused.repair, /commit and push that repair yourself/);
  }

  // Without the approvals, the delivery base or the run record nothing is proven.
  const unproven = async () => {
    const result = await staged(`${approved}${smuggled}`);
    assert.deepEqual([result.passed, result.restored], [false, []]);
  };
  const away = async (path) => {
    renameSync(path, `${path}-elsewhere`);
    await unproven();
    renameSync(`${path}-elsewhere`, path);
  };
  await away(join(f.root, ...RECEIPTS));
  await away(join(f.runDir(), 'approvals', '1.json'));
  await away(join(f.runDir(), 'run.json'));
  f.git('update-ref', '-d', 'refs/remotes/origin/main');
  await unproven();
  f.git('update-ref', 'refs/remotes/origin/main', f.base);
  f.openRun({ pullRequest: NUMBER });
  await unproven();
  f.openRun({ pullRequest: NUMBER, deliveryBase: 'origin/main' });
  assert.equal((await staged(`${approved}${smuggled}`)).passed, true);

  // The whole repair passes the push too.
  f.write(SPEC, approved);
  assert.equal((await f.publish(f.commit('repair the spec'))).passed, true);
});

test('the confirmation view and the push judge a withdrawal in the second of the receipt alike', async (t) => {
  const f = await deliveredWorld(t);
  const plan = await f.followUp(modify(THIRD, hashOf(CHANGED)));
  f.head = plan.commit;
  f.comments = [withdrawal(plan.digest, 'alice', '2026-12-27T12:30:00.000Z')];
  assert.equal((await f.publish()).failures[0].blocker, 'follow-up-approval-withdrawn');
  assert.deepEqual((await f.view()).data.plans.at(-1).person, {
    state: 'absent',
    blocker: 'approval-withdrawn',
  });
});

test('the requirement check refuses an unknown head and an unresolved index', async (t) => {
  const f = await deliveredWorld(t);
  const check = (overrides) =>
    delivery(
      'requirement-check',
      { runtimeRoot: f.root, cwd: f.root, artifactDir: PLAN_DIR, prHead: f.head, ...overrides },
      { runner: realRunner },
    );
  assert.equal((await check({ prHead: 'f'.repeat(40) })).error?.code, 'COMMIT_NOT_FOUND');
  assert.equal((await check({ tree: 'f'.repeat(40) })).error?.code, 'TREE_UNREADABLE');
  assert.equal((await check({ prHead: 'main' })).error?.code, 'INVALID_INPUT');
  f.write('conflict.txt', 'ours\n');
  f.commit('ours');
  f.git('switch', '-q', '-c', 'theirs', f.head);
  f.write('conflict.txt', 'theirs\n');
  f.commit('theirs');
  spawnSync('git', ['-C', f.root, 'merge', '-q', 'integration'], { env: GIT_ENV });
  assert.equal((await check()).error?.code, 'TREE_UNREADABLE');
});

test('a follow-up change interrupted after any step is refused until it is whole, then completed', async (t) => {
  const f = await deliveredWorld(t);
  const staged = async () => {
    f.git('add', '-A');
    return (await f.check()).passed;
  };
  const plan = await f.offer(modify(THIRD, hashOf(CHANGED)));
  assert.equal(await staged(), false, 'the open plan is not committed');
  await plan.receipt();
  await f.apply(plan.file, plan.view.digest);
  assert.equal(await staged(), false, 'applied without an entry');
  f.archive(plan);
  assert.equal(await staged(), false, 'archived without an entry');
  assert.equal((await f.change(plan)).data?.result, 'written');
  assert.equal(await staged(), false, 'the changed decision covers nothing');
  assert.equal((await f.appendFollowUp(plan)).data?.status, 'appended');
  assert.equal(await staged(), true);
  assert.equal((await f.appendFollowUp(plan)).data?.status, 'unchanged');
  const candidate = f.commit('change a decision');
  assert.equal(await staged(), true, 'committed and not pushed');
  assert.equal((await f.publish(candidate)).passed, true);
  f.head = candidate;
  assert.equal(await staged(), true, 'pushed');
  assert.equal((await f.publish()).passed, true);
});
