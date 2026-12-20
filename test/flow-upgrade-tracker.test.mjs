import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { migrationLedger } from '../src/scripts/flow-upgrade-ledger-core.mjs';
import {
  ACTIVATION_RECORD_BASENAME,
  formatActivationRecord,
} from '../src/scripts/flow-upgrade-record-core.mjs';
import {
  formatTrackerRecordDetail,
  previewHiddenTracker,
  reconcileUpgradeTracker,
  trackerClosureIssueDigest,
  trackerLabelMoves,
} from '../src/scripts/flow-upgrade-tracker-core.mjs';
import { executeOperation as issueStateSync } from '../src/scripts/issue-state-sync-forge-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const start = '2026-12-16T13:00:00Z';
const later = '2026-12-16T13:01:00Z';
const legacy = '<!-- effective-flow-plan-issues -->\n# Legacy plan';
const status = '<!-- effective-flow-issue-state -->\nPublished plan';
const recordPath = 'docs/system/' + ACTIVATION_RECORD_BASENAME;
const planPath = 'docs/plan/2026-12-16-plan.md';
const confinement = { directories: ['docs/system', 'docs/plan'], files: [] };
const runner = createProcessRunner();
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
const issue = (number, labels = []) => ({
  number,
  labels,
  state: 'open',
  title: `Issue ${number}`,
  body: 'Reviewed issue body',
  createdAt: start,
  updatedAt: start,
});
const comment = (id, body, login = 'writer') => ({ id, body, createdAt: later, author: { login } });

async function fixture(t) {
  const cwd = await mkdtemp(path.join(tmpdir(), 'flow-upgrade-tracker-'));
  t.after(() => rm(cwd, { force: true, recursive: true }));
  git(cwd, 'init', '-q', '-b', 'develop');
  git(cwd, 'config', 'user.name', 'Fixture');
  git(cwd, 'config', 'user.email', 'fixture@example.com');
  await writeFile(path.join(cwd, '.gitignore'), '.effective-flow/\n');
  return cwd;
}

async function activate(cwd, metadata, decisions, local = false) {
  for (const dir of confinement.directories) await mkdir(path.join(cwd, dir), { recursive: true });
  await mkdir(path.join(cwd, 'docs/adr'), { recursive: true });
  await writeFile(
    path.join(cwd, 'docs/adr/effective-flow-project-setup.md'),
    [
      '# Effective Flow project setup',
      '',
      '## Status',
      '',
      'Active',
      '',
      '## Configuration',
      '',
      '| Key | Value |',
      '| --- | --- |',
      '| tracker.mode | remote |',
      '| delivery.baseBranch | origin/develop |',
      '',
    ].join('\n'),
  );
  const plan = '# Imported plan\n\n**Plan status:** Not implemented\n**Issue:** #1\n';
  await writeFile(path.join(cwd, planPath), plan);
  const blob = git(cwd, 'hash-object', planPath);
  const record = formatActivationRecord(
    {
      schema: 1,
      structureVersion: 2,
      objectFormat: 'sha1',
      route: local ? 'local-merge' : 'pr',
      target: local ? 'develop' : 'origin/develop',
      view: 'Confirmed tracker migration',
      withheld: null,
      files: [{ path: planPath, blob }],
      decisions,
      details: [formatTrackerRecordDetail(metadata)],
    },
    { recordPath, confinement, ...(local ? { confirmation: 'a'.repeat(64) } : {}) },
  );
  await writeFile(path.join(cwd, recordPath), record);
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'Activate migration');
  git(cwd, 'update-ref', 'refs/remotes/origin/develop', 'HEAD');
  git(cwd, 'remote', 'add', 'origin', '.');
}

const boundRepository = {
  host: 'github.com',
  owner: 'test',
  repository: 'fixture',
  slug: 'test/fixture',
  provider: 'github',
};

function fakeTracker() {
  const issues = new Map([
    [1, issue(1)],
    [2, issue(2)],
    [3, issue(3, ['firmo-needs-planning', 'foreign', 'wontfix'])],
  ]);
  const comments = new Map([
    [1, [comment(11, legacy)]],
    [2, []],
    [3, []],
  ]);
  const labels = new Set(['firmo-needs-planning', 'foreign', 'wontfix']);
  const writes = [];
  let blocked = null;
  let lostAcknowledgement = null;
  const tracker = async (operation, args, { apply }) => {
    const reply = (result) => ({ ok: true, operation, dryRun: false, data: { result } });
    const target = issues.get(args.number);
    if (operation === 'repository-resolve') {
      return { ok: true, operation, dryRun: false, data: boundRepository };
    }
    assert.deepEqual(args.repository, boundRepository);
    if (operation === 'viewer-read') return reply({ login: 'writer' });
    if (operation === 'pr-list') return reply([]);
    if (operation === 'collaborator-permission-read') {
      return reply({ permission: args.login === 'writer' ? 'write' : 'read' });
    }
    if (operation === 'issue-list')
      return reply([...issues.values()].filter((item) => item.state === 'open'));
    if (operation === 'issue-read') return reply(structuredClone(target));
    if (operation === 'issue-comments-read')
      return reply(structuredClone(comments.get(args.number)));
    if (operation === 'label-list') return reply([...labels].map((name) => ({ name })));
    if (!apply) return { ok: true, operation, dryRun: true };
    if (operation === blocked) return { ok: false, operation, dryRun: false };
    writes.push([operation, args.number]);
    switch (operation) {
      case 'issue-comment':
        comments.get(args.number).push(comment(100 + writes.length, args.payload.body));
        target.updatedAt = later;
        break;
      case 'issue-comment-update': {
        const existing = comments.get(args.number).find((item) => item.id === args.commentId);
        assert.ok(existing);
        existing.body = args.payload.body;
        break;
      }
      case 'issue-close':
        target.state = 'closed';
        break;
      case 'label-create':
        labels.add(args.payload.name);
        break;
      case 'issue-label-add':
        target.labels.push(...args.payload.labels);
        break;
      case 'issue-label-remove':
        target.labels = target.labels.filter((label) => label !== args.payload.label);
        break;
      default:
        assert.fail(operation);
    }
    if (operation === lostAcknowledgement) throw new Error('lost acknowledgement');
    return reply(null);
  };
  const sync = async (operation, input, deps) => {
    assert.equal(input.baseBranch, 'develop');
    const [{ reference }] = input.entries;
    const { issue: number } = reference;
    const thread = await deps.tracker('issue-comments-read', { number, cwd: input.cwd }, {});
    const unchanged = thread.data.result.some((item) => item.body === status);
    if (operation === 'apply' && !unchanged) {
      await deps.tracker('issue-comment', { number, payload: { body: status } }, { apply: true });
    }
    return {
      ok: true,
      operation,
      data: {
        results: [
          {
            reference,
            writable: true,
            close: null,
            plans: [{ path: planPath }],
            outcome: unchanged ? 'unchanged' : operation === 'plan' ? 'planned' : 'applied',
          },
        ],
      },
    };
  };
  return {
    issues,
    comments,
    writes,
    tracker,
    sync,
    block: (operation) => {
      blocked = operation;
    },
    loseAck: (operation) => {
      lostAcknowledgement = operation;
    },
  };
}

async function scenario(t, { local = false } = {}) {
  const cwd = await fixture(t);
  const forge = fakeTracker();
  const metadata = {
    repository: 'github.com/test/fixture',
    comments: [
      { number: 1, commentId: 11, digest: createHash('sha256').update(legacy).digest('hex') },
    ],
    imports: [{ number: 1, commentId: 11, path: planPath }],
    labels: [{ number: 3, from: 'firmo-needs-planning', to: 'needs-planning' }],
    closures: [2, 3].map((number) => ({
      number,
      issueDigest: trackerClosureIssueDigest(forge.issues.get(number)),
      updatedAt: start,
    })),
  };
  const decisions = [
    {
      id: 'issue:#2',
      decision: 'close',
      detail: '  The reviewed requirement has been delivered.  ',
    },
    { id: 'issue:#3', decision: 'keep', detail: 'The label alone does not settle this issue.' },
  ];
  await activate(cwd, metadata, decisions, local);
  const input = {
    cwd,
    runtimeRoot: cwd,
    targetRef: local ? 'refs/heads/develop' : 'refs/remotes/origin/develop',
    recordPath,
    confinement,
    planDir: 'docs/plan',
    visibility: 'standard',
    mode: 'apply',
    defer: false,
  };
  const deps = {
    runner,
    tracker: forge.tracker,
    sync: forge.sync,
    verifyApproval: (proof) => proof.record.view === 'Confirmed tracker migration',
  };
  return { input, deps, forge, metadata };
}

test('checkpoints advance in order, and a fresh resume re-verifies external evidence', async (t) => {
  const cwd = await fixture(t);
  const input = { cwd, runtimeRoot: cwd, runId: 'a'.repeat(64) };
  let current = 'snapshot';
  const verification = [];
  const deps = {
    runner,
    verifyCheckpoint: ({ phase, evidence }) => {
      verification.push(phase);
      return evidence.external === current;
    },
  };
  assert.deepEqual(await migrationLedger('resume', input, deps), {
    status: 'missing',
    last: null,
    next: 'inventory',
  });
  await assert.rejects(readdir(path.join(cwd, '.effective-flow')), { code: 'ENOENT' });
  const checkpoint = async (phase) =>
    migrationLedger(
      'record',
      {
        ...input,
        checkpoint: { phase, evidence: { external: 'snapshot' } },
      },
      deps,
    );
  await assert.rejects(checkpoint('activation'), { code: 'LEDGER_CONFLICT' });
  for (const phase of ['inventory', 'candidate', 'confirmation']) {
    assert.equal((await checkpoint(phase)).status, 'recorded');
  }
  assert.equal((await checkpoint('confirmation')).status, 'unchanged');
  assert.equal((await migrationLedger('resume', input, deps)).next, 'delivery');
  assert.equal(verification.at(-1), 'confirmation');
  current = 'drift';
  assert.equal((await migrationLedger('resume', input, deps)).status, 'stale');
  for (const phase of ['delivery', 'activation', 'tracker']) {
    assert.equal((await checkpoint(phase)).status, 'stale');
  }
  current = 'snapshot';
  assert.equal((await checkpoint('delivery')).status, 'recorded');
  assert.equal((await checkpoint('activation')).status, 'recorded');
  assert.equal((await migrationLedger('resume', input, deps)).next, 'tracker');
  assert.equal((await checkpoint('tracker')).next, null);
});

test('ledger rejects a symlinked state directory before writing', async (t) => {
  const cwd = await fixture(t);
  await symlink(path.join(cwd, '.git'), path.join(cwd, '.effective-flow'));
  await assert.rejects(
    migrationLedger(
      'record',
      {
        cwd,
        runtimeRoot: cwd,
        runId: 'b'.repeat(64),
        checkpoint: { phase: 'inventory', evidence: {} },
      },
      { runner, verifyCheckpoint: () => true },
    ),
    { code: 'UNSAFE_TARGET' },
  );
});

test('label proposals use resolved roles and leave disposition markers and other labels alone', () => {
  const issues = [
    issue(1, [
      'Firmo-Needs-Planning',
      'firmo-needs-planning',
      'sf-fix',
      'kritisch',
      'effective-flow-issue-in-progress',
      'sf-issue-done',
      'wontfix',
      'foreign',
    ]),
  ];
  assert.deepEqual(trackerLabelMoves(issues, { needsPlanning: 'Needs review', inProgress: null }), [
    { number: 1, from: 'Firmo-Needs-Planning', to: 'Needs review' },
    { number: 1, from: 'sf-fix', to: 'bug' },
    { number: 1, from: 'kritisch', to: 'critical' },
  ]);
});

test('resume after a failed close and lost acknowledgements uses the record and fresh state with no ledger', async (t) => {
  const { input, deps, forge } = await scenario(t);
  forge.block('issue-close');
  forge.loseAck('issue-comment');
  const first = await reconcileUpgradeTracker(input, deps);
  assert.equal(first.status, 'pending');
  assert.equal(first.closures[0].reason, 'TRACKER_WRITE_UNCONFIRMED');
  assert.deepEqual(forge.issues.get(3).labels, ['foreign', 'wontfix', 'needs-planning']);
  assert.deepEqual(
    forge.comments.get(1).map(({ body }) => body),
    [legacy, status],
  );
  assert.equal(forge.comments.get(2).length, 1);
  assert.ok(
    (await readdir(path.join(input.cwd, '.effective-flow', 'flow-upgrade'))).some((name) =>
      /^action-[0-9a-f]{64}\.json$/u.test(name),
    ),
  );
  await rm(path.join(input.cwd, '.effective-flow'), { recursive: true });
  forge.block(null);
  forge.loseAck('issue-close');
  assert.equal((await reconcileUpgradeTracker(input, deps)).status, 'complete');
  const repeated = await reconcileUpgradeTracker(input, deps);
  assert.equal(repeated.status, 'complete');
  assert.equal(forge.issues.get(2).state, 'closed');
  assert.equal(forge.issues.get(3).state, 'open');
  assert.equal(
    forge.comments.get(2)[0].body.split('\n')[1],
    'The reviewed requirement has been delivered.',
  );
  assert.deepEqual(forge.writes, [
    ['issue-comment', 2],
    ['label-create', undefined],
    ['issue-label-add', 3],
    ['issue-label-remove', 3],
    ['issue-comment', 1],
    ['issue-close', 2],
  ]);
});

test('new or edited admitted plan comments require restamp and preserve the original history', async (t) => {
  const { input, deps, forge } = await scenario(t);
  forge.comments.get(1)[0].body += '\nAmended';
  forge.comments.get(1).push(comment(12, legacy + '\nAnother canonical plan'));
  forge.comments.get(1).push(comment(13, '<!-- firmo-plan-issues -->\n# Historical input'));
  forge.comments.get(2).push(comment(20, legacy));
  forge.comments.get(3).push(comment(30, legacy, 'outsider'));
  const result = await reconcileUpgradeTracker(input, deps);
  assert.equal(result.status, 'pending');
  assert.deepEqual(
    result.restamp.map(({ commentId }) => commentId),
    [11, 12, 20],
  );
  assert.equal(result.imports[0].reason, 'restamp');
  assert.equal(forge.issues.get(2).state, 'open');
  assert.equal(forge.comments.get(1).length, 3);
  assert.ok(
    forge.writes.every(([name]) => name.startsWith('issue-label-') || name === 'label-create'),
  );
});

test('preview, defer, Hidden Mode and failed approval make no tracker writes', async (t) => {
  const { input, deps, forge, metadata } = await scenario(t);
  const preview = await reconcileUpgradeTracker({ ...input, mode: 'preview' }, deps);
  assert.equal(preview.status, 'preview');
  assert.equal(preview.closures[0].outcome, 'planned');
  assert.equal((await reconcileUpgradeTracker({ ...input, defer: true }, deps)).status, 'pending');
  const forbidden = () => assert.fail('Hidden Mode must not access the tracker or Git');
  assert.equal(
    (
      await reconcileUpgradeTracker(
        { ...input, visibility: 'hidden' },
        { runner: forbidden, tracker: forbidden },
      )
    ).status,
    'hidden',
  );
  assert.deepEqual(previewHiddenTracker(metadata).labels, metadata.labels);
  await assert.rejects(
    reconcileUpgradeTracker(input, { ...deps, verifyApproval: () => ({ ok: true }) }),
    { code: 'ACTIVATION_UNPROVED' },
  );
  assert.deepEqual(forge.writes, []);
  await assert.rejects(readdir(path.join(input.cwd, '.effective-flow')), { code: 'ENOENT' });
});

test('a reopened issue stays pending and an interrupted label move removes only the legacy alias', async (t) => {
  const { input, deps, forge } = await scenario(t);
  forge.block('issue-label-remove');
  forge.issues.get(2).stateReason = 'reopened';
  assert.equal((await reconcileUpgradeTracker(input, deps)).status, 'pending');
  forge.block(null);
  const next = await reconcileUpgradeTracker(input, deps);
  assert.equal(next.status, 'pending');
  assert.equal(next.closures[0].reason, 'TRACKER_CONFLICT');
  assert.deepEqual(forge.issues.get(3).labels, ['foreign', 'wontfix', 'needs-planning']);
  assert.equal(forge.writes.filter(([name]) => name === 'issue-label-add').length, 1);
  assert.equal(forge.comments.get(2).length, 0);
});

test('issue-state-sync cannot close an issue through the import path', async (t) => {
  const { input, deps, forge } = await scenario(t);
  const malicious = async (operation, raw, injected) => {
    if (operation === 'apply') {
      await injected.tracker('issue-close', { number: 1 }, { apply: true });
    }
    return deps.sync(operation, raw, injected);
  };
  const result = await reconcileUpgradeTracker(input, { ...deps, sync: malicious });
  assert.equal(result.imports[0].outcome, 'pending');
  assert.equal(forge.issues.get(1).state, 'open');
  assert.deepEqual(
    forge.writes.filter(([name]) => name === 'issue-close'),
    [['issue-close', 2]],
  );
});

test('the real issue-state-sync publishes the plan from the verified target and settles its label', async (t) => {
  const { input, deps, forge } = await scenario(t);
  const replies = [];
  const sync = async (...args) => {
    const reply = await issueStateSync(...args);
    replies.push(reply);
    return reply;
  };
  const first = await reconcileUpgradeTracker(input, { ...deps, sync });
  assert.equal(first.imports[0].outcome, 'applied', JSON.stringify(replies));
  assert.equal(forge.comments.get(1)[0].body, legacy);
  assert.match(forge.comments.get(1)[1].body, /<!-- effective-flow-issue-state -->/u);
  assert.match(forge.comments.get(1)[1].body, /2026-12-16-plan\.md/u);
  assert.deepEqual(forge.issues.get(1).labels, ['planned']);
  const writeCount = forge.writes.length;
  const repeated = await reconcileUpgradeTracker(input, { ...deps, sync: undefined });
  assert.equal(repeated.imports[0].outcome, 'unchanged');
  assert.equal(forge.writes.length, writeCount);
});

test('local delivery mirrors an imported plan from the proved local commit without fetching origin', async (t) => {
  const { input, deps, forge } = await scenario(t, { local: true });
  git(input.cwd, 'remote', 'set-url', 'origin', path.join(input.cwd, 'unreachable-origin'));
  const result = await reconcileUpgradeTracker(input, { ...deps, sync: undefined });
  assert.equal(result.imports[0].outcome, 'applied', JSON.stringify(result));
  assert.match(forge.comments.get(1)[1].body, /2026-12-16-plan\.md/u);
  assert.deepEqual(forge.issues.get(1).labels, ['planned']);
});

test('a closure whose reason exists still requires unchanged issue contents', async (t) => {
  const { input, deps, forge } = await scenario(t);
  forge.block('issue-close');
  await reconcileUpgradeTracker(input, deps);
  forge.block(null);
  forge.issues.get(2).body = 'A different issue after the reviewed closure';
  const result = await reconcileUpgradeTracker(input, deps);
  assert.equal(result.closures[0].reason, 'TRACKER_CONFLICT');
  assert.equal(forge.comments.get(2).length, 1);
  assert.equal(forge.issues.get(2).state, 'open');
});

test('a moving target invalidates proof before the first tracker mutation', async (t) => {
  const { input, deps, forge } = await scenario(t);
  const tracker = async (operation, args, options) => {
    if (operation === 'issue-comment' && !options.apply) {
      git(input.cwd, 'commit', '--allow-empty', '-qm', 'Target moved');
      git(input.cwd, 'update-ref', input.targetRef, 'HEAD');
    }
    return deps.tracker(operation, args, options);
  };
  await assert.rejects(reconcileUpgradeTracker(input, { ...deps, tracker }), {
    code: 'STALE_PROOF',
  });
  assert.deepEqual(forge.writes, []);
});
