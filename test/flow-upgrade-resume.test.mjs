import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { resolveConfiguration } from '../src/scripts/config-resolve-core.mjs';
import { readActivationProof } from '../src/scripts/flow-upgrade-activation-core.mjs';
import { executeOperation } from '../src/scripts/flow-upgrade-core.mjs';
import { migrationDigest } from '../src/scripts/flow-upgrade-ledger-core.mjs';
import { formatActivationRecord } from '../src/scripts/flow-upgrade-record-core.mjs';
import { readTrackerRecordDetail } from '../src/scripts/flow-upgrade-tracker-core.mjs';
import {
  approvalDigest,
  executeOperation as approvalOperation,
} from '../src/scripts/plan-approval-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const setupPath = 'docs/adr/effective-flow-project-setup.md';
const planPath = 'docs/plan/2026-12-16-planned-work.md';
const remote = 'https://github.com/acme/shop.git';
const forgeRepository = {
  host: 'github.com',
  owner: 'acme',
  repository: 'shop',
  provider: 'github',
  slug: 'acme/shop',
};
const now = '2026-12-16T12:00:00Z';
const runner = createProcessRunner();
const git = (cwd, ...args) =>
  execFileSync(
    'git',
    ['-C', cwd, '-c', 'user.name=Flow', '-c', 'user.email=flow@example.test', ...args],
    { encoding: 'utf8' },
  ).trim();
const setup = (version = '', local = false) =>
  '# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n' +
  (local ? '' : '| delivery.baseBranch | origin/main |\n| delivery.completion | pr |\n') +
  version;
const issue = (number) => ({
  number,
  state: 'open',
  title: `Issue ${number}`,
  body: 'Reviewed issue body',
  labels: [],
  createdAt: now,
  updatedAt: now,
});
const comment = (id) => ({
  id,
  body: '<!-- effective-flow-plan-issues -->\n# Legacy plan',
  author: { login: 'writer' },
  createdAt: now,
});
const approvalReview = (head) => ({
  id: '1',
  state: 'APPROVED',
  commitSha: head,
  author: { login: 'writer', authorType: 'human' },
  submittedAt: now,
  authorWriteAccess: true,
});

async function fixture(t, { local = false } = {}) {
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'flow-upgrade-resume-')));
  t.after(() => rm(root, { force: true, recursive: true }));
  const cwd = path.join(root, 'work');
  await mkdir(cwd);
  git(cwd, 'init', '-q', '-b', local ? 'trunk' : 'main');
  if (!local) git(cwd, 'remote', 'add', 'origin', remote);
  await mkdir(path.join(cwd, 'docs/adr'), { recursive: true });
  await writeFile(
    path.join(cwd, setupPath),
    setup(local ? '| tracker.mode | local |\n' : '', local),
  );
  await writeFile(path.join(cwd, '.gitignore'), '/.effective-flow/\n');
  git(cwd, 'add', '.');
  git(cwd, 'commit', '-qm', 'Initial setup');
  if (!local) {
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(cwd, 'switch', '-qc', 'migration');
  }
  return { root, cwd, runId: '1'.repeat(64), runtimeRoot: cwd };
}

function fakeForge() {
  const issues = new Map();
  const comments = new Map();
  const calls = [];
  const duplicates = new Map();
  const duplicateApprovals = new Map();
  let pr;
  let approval;
  const tracker = async (operation, input, options) => {
    assert.ok(!options.apply);
    calls.push(operation);
    let result;
    switch (operation) {
      case 'repository-resolve':
        return { ok: true, operation, dryRun: false, data: forgeRepository };
      case 'viewer-read':
        result = { login: 'writer' };
        break;
      case 'collaborator-permission-read':
        result = { permission: 'write' };
        break;
      case 'label-list':
        result = [];
        break;
      case 'issue-list':
        result = [...issues.values()].filter((item) => item.state === 'open');
        break;
      case 'issue-read':
        result = issues.get(input.number);
        break;
      case 'issue-comments-read':
        result = comments.get(input.number) ?? [];
        break;
      case 'pr-list':
        result = [pr, ...duplicates.values()].filter(
          (item) => item && (!input.head || input.head === `acme:${item.head}`),
        );
        break;
      case 'pr-read':
        result = input.number === pr.number ? pr : duplicates.get(input.number);
        break;
      case 'pr-approval-evidence-read':
        result = input.number === pr.number ? approval : duplicateApprovals.get(input.number);
        break;
      default:
        assert.fail(operation);
    }
    return { ok: true, operation, dryRun: false, data: { result } };
  };
  return {
    issues,
    comments,
    calls,
    tracker,
    duplicates,
    duplicateApprovals,
    publish(staged, head) {
      pr = {
        number: 12,
        state: 'open',
        base: 'main',
        head: 'migration',
        sameRepository: true,
        body: staged.marker,
        deliveryIdentity: { baseRepository: 'acme/shop', headSha: head, merged: false },
      };
      approval = {
        provider: 'github',
        repository: forgeRepository,
        trusted: true,
        pullRequest: {
          number: 12,
          state: 'open',
          sameRepository: true,
          migrationPrMarker: {
            recordPath: staged.approval.recordPath,
            candidateDigest: staged.candidateDigest,
          },
        },
        commits: [head],
        commitsComplete: true,
        comments: [],
        reviews: [],
      };
      return { pr, approval };
    },
  };
}

function operation(forge, cwd, overrides = {}) {
  const deps = {
    runner,
    tracker: forge.tracker,
    validateCandidateTree: async () => ({
      'system-state': true,
      'capability-specs': true,
      'plan-lint': true,
    }),
    ...overrides,
  };
  return async (name, args = {}) => (await executeOperation(name, { cwd, ...args }, deps)).data;
}

function candidate(scan, extraFiles = []) {
  const { inventory } = scan;
  return {
    tracker: inventory.tracker.mode,
    inventoryDigest: inventory.inventoryDigest,
    view: 'Migrate the shop reading layer.',
    proposals: [
      [setupPath, setup('| structure.version | 2 |\n')],
      [
        'docs/system/index.md',
        '# Shop: Sells things\n\n## Glossary\n\n## Architecture\n\n## Decisions\n',
      ],
      ['docs/system/glossary.md', '# Glossary\n'],
      ['docs/system/architecture.md', '# Architecture\n\n## Components\n'],
      ...extraFiles,
    ].map(([file, content, source]) => ({
      path: file,
      action: 'write',
      content,
      expectedDigest: inventory.files.find((entry) => entry.path === file)?.digest ?? 'absent',
      ...(source ? { issuePlan: source } : {}),
    })),
  };
}

async function commitCandidate(run, cwd, inputs, staged) {
  await run('write', {
    ...inputs,
    candidateDigest: staged.candidateDigest,
    confirmation: 'publish-for-review',
  });
  git(cwd, 'add', 'docs');
  git(cwd, 'commit', '-qm', 'Install candidate');
  return git(cwd, 'rev-parse', 'HEAD');
}

test('a remote-free migration keeps its local target through staging, merge, and gate proof', async (t) => {
  const { cwd } = await fixture(t, { local: true });
  const run = operation(fakeForge(), cwd);
  const scan = await run('inventory', { tracker: 'none' });
  assert.equal(scan.delivery.target, 'trunk');
  const inputs = { ...candidate(scan), target: scan.delivery.target };
  inputs.proposals[0].content = setup(
    '| tracker.mode | local |\n| structure.version | 2 |\n',
    true,
  );
  git(cwd, 'switch', '-qc', 'migration');
  await assert.rejects(run('inspect'), { code: 'TARGET_UNAVAILABLE' });
  const staged = await run('stage', inputs);
  assert.equal(staged.record.target, 'trunk');
  const receipt = await approvalOperation(
    'receipt-write',
    {
      ...staged.approval,
      cwd,
      confirmedDigest: approvalDigest(staged.approval),
      invocation: 'top-level',
      runState: 'interactive',
    },
    { runner },
  );
  assert.equal(receipt.ok, true, JSON.stringify(receipt));
  await run('write', {
    ...inputs,
    candidateDigest: staged.candidateDigest,
    confirmation: 'receipt',
  });
  git(cwd, 'add', 'docs');
  git(cwd, 'commit', '-qm', 'Install candidate');
  const head = git(cwd, 'rev-parse', 'HEAD');
  const gateProof = async () =>
    readActivationProof(await resolveConfiguration({ cwd, tool: 'setup' }, { runner }), { runner });
  assert.equal((await run('activation-verify')).targetRef, 'refs/heads/trunk');
  assert.equal((await gateProof()).status, 'absent');
  const { recordPath } = staged.approval;
  const recordFile = path.join(cwd, recordPath);
  const original = await readFile(recordFile);
  await writeFile(
    recordFile,
    formatActivationRecord(
      { ...staged.record, target: 'migration' },
      {
        recordPath,
        confinement: { directories: ['docs/system'], files: [setupPath] },
        confirmation: approvalDigest(staged.approval),
      },
    ),
  );
  assert.equal((await gateProof()).reason, 'local-target-mismatch');
  assert.equal((await run('activation-verify')).reason, 'local-target-mismatch');
  await writeFile(recordFile, original);
  git(cwd, 'switch', '-q', 'trunk');
  const merge = await run('local-merge', {
    sourceBranch: 'migration',
    stagedBase: scan.baseCommit,
    currentBase: scan.baseCommit,
    recordCommit: head,
    head,
    mergeTree: git(cwd, 'merge-tree', '--write-tree', 'trunk', 'migration'),
  });
  assert.equal(merge.status, 'applied');
  git(cwd, 'switch', '-q', 'migration');
  const proof = await run('activation-verify');
  assert.equal(proof.status, 'proved');
  assert.equal(proof.targetRef, 'refs/heads/trunk');
  assert.deepEqual(await gateProof(), { status: 'proved' });
  assert.equal(git(cwd, 'rev-parse', 'trunk'), merge.newBaseOid);
  assert.equal(git(cwd, 'status', '--porcelain'), '');
});

test('preconfirmation restart discovers the legacy run and exact PR, then verifies its publication checkpoint', async (t) => {
  const { cwd, runtimeRoot, runId } = await fixture(t);
  const forge = fakeForge();
  forge.issues.set(1, issue(1));
  forge.comments.set(1, [comment(11)]);
  const run = operation(forge, cwd);
  const scan = await run('inventory', { tracker: 'forge' });
  const inputs = candidate(scan);
  const staged = await run('stage', inputs);
  const stage = { ...inputs, cwd, candidateDigest: staged.candidateDigest };
  const checkpoint = (phase, evidence) =>
    run('ledger-record', { runtimeRoot, runId, checkpoint: { phase, evidence } });
  await checkpoint('inventory', {
    tracker: 'forge',
    inventoryDigest: scan.inventory.inventoryDigest,
  });
  await checkpoint('candidate', { stage });
  const head = await commitCandidate(run, cwd, inputs, staged);
  const { pr, approval } = forge.publish(staged, head);
  git(cwd, 'branch', '-m', 'resumed-migration');
  const recovered = await run('ledger-resume', { runtimeRoot });
  assert.equal(recovered.runId, runId);
  assert.equal(recovered.next, 'publication');
  assert.deepEqual(recovered.stage, stage);
  assert.deepEqual(recovered.publication, {
    candidateDigest: staged.candidateDigest,
    commit: head,
    pullRequest: 12,
  });
  assert.ok(!forge.calls.includes('pr-approval-evidence-read'));
  assert.equal((await checkpoint('publication', recovered.publication)).status, 'recorded');
  const waiting = await run('ledger-resume', { runtimeRoot });
  assert.equal(waiting.status, 'verified');
  assert.equal(waiting.last.phase, 'publication');
  assert.equal(waiting.next, 'confirmation');
  assert.equal((await checkpoint('confirmation', { stage, pullRequest: 12 })).status, 'stale');
  approval.reviews.push(approvalReview(head));
  await writeFile(path.join(cwd, 'README.md'), 'External documentation added after publication\n');
  assert.equal((await checkpoint('confirmation', { stage, pullRequest: 12 })).status, 'stale');
  await rm(path.join(cwd, 'README.md'));
  forge.comments.get(1)[0].body += '\nEdited while awaiting approval.';
  const drifted = await run('ledger-resume', { runtimeRoot });
  assert.equal(drifted.status, 'stale');
  assert.equal(drifted.last.phase, 'publication');
  assert.equal((await checkpoint('confirmation', { stage, pullRequest: 12 })).status, 'stale');
  forge.comments.set(1, [comment(11)]);
  assert.equal((await checkpoint('confirmation', { stage, pullRequest: 12 })).status, 'recorded');
  pr.deliveryIdentity.headSha = 'e'.repeat(40);
  assert.equal((await run('ledger-resume', { runtimeRoot })).status, 'stale');
});

test('fresh clone recovers the approving commit for reconciliation after squash', async (t) => {
  const { cwd, root } = await fixture(t);
  const forge = fakeForge();
  const run = operation(forge, cwd);
  const inputs = candidate(await run('inventory', { tracker: 'none' }));
  const staged = await run('stage', inputs);
  const head = await commitCandidate(run, cwd, inputs, staged);
  const { pr, approval } = forge.publish(staged, head);
  pr.state = 'closed';
  pr.mergedAt = now;
  pr.deliveryIdentity.merged = true;
  approval.pullRequest.state = 'closed';
  forge.duplicates.set(13, {
    ...pr,
    number: 13,
    state: 'open',
    mergedAt: undefined,
    deliveryIdentity: { ...pr.deliveryIdentity, merged: false },
  });
  approval.reviews.push(approvalReview(head));
  git(cwd, 'switch', '-q', 'main');
  git(cwd, 'merge', '--squash', 'migration');
  git(cwd, 'commit', '-qm', 'Squash migration');
  pr.mergeCommit = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'switch', '-qc', 'unrelated');
  await writeFile(path.join(cwd, 'README.md'), 'Unrelated documentation\n');
  git(cwd, 'add', 'README.md');
  git(cwd, 'commit', '-qm', 'Unrelated PR commit');
  const copyHead = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'switch', '-q', 'main');
  git(cwd, 'merge', '--squash', 'unrelated');
  git(cwd, 'commit', '-qm', 'Squash unrelated PR');
  const copy = {
    ...pr,
    number: 14,
    head: 'unrelated',
    mergeCommit: git(cwd, 'rev-parse', 'HEAD'),
    deliveryIdentity: { ...pr.deliveryIdentity, headSha: copyHead },
  };
  forge.duplicateApprovals.set(copy.number, {
    ...approval,
    pullRequest: { ...approval.pullRequest, number: copy.number },
    commits: [copyHead],
    reviews: [approvalReview(copyHead)],
  });
  const upstream = path.join(root, 'upstream');
  git(root, 'clone', '-q', '--bare', cwd, upstream);
  git(upstream, 'branch', '-D', 'migration');
  const clone = path.join(root, 'clone');
  git(root, 'clone', '-q', '--no-local', upstream, clone);
  git(clone, 'remote', 'set-url', 'origin', remote);
  assert.throws(() => git(clone, 'rev-parse', '--verify', '--quiet', `${head}^{commit}`), {
    status: 1,
  });
  git(upstream, 'update-ref', 'refs/pull/12/head', head);
  const fetches = [];
  const read = operation(forge, clone, {
    runner: async (call) => {
      if (call.executable === 'git' && call.args[2] === 'fetch') {
        const [ref] = call.args.slice(-1);
        fetches.push(ref);
        return runner({ ...call, args: [...call.args.slice(0, -2), upstream, ref] });
      }
      return runner(call);
    },
  });
  assert.equal((await read('activation-verify')).status, 'proved');
  assert.deepEqual(fetches, []);
  assert.equal((await read('reconcile', { mode: 'preview' })).status, 'complete');
  assert.deepEqual(fetches, ['refs/pull/12/head']);
  forge.duplicates.set(copy.number, copy);
  await assert.rejects(read('reconcile', { mode: 'preview', pullRequest: copy.number }), {
    code: 'ACTIVATION_UNPROVED',
  });
  assert.equal((await read('reconcile', { mode: 'preview' })).status, 'complete');
  pr.state = 'open';
  delete pr.mergedAt;
  await assert.rejects(read('reconcile', { mode: 'preview' }), {
    code: 'ACTIVATION_UNPROVED',
  });
  pr.state = 'closed';
  pr.mergedAt = now;
  await assert.rejects(read('reconcile', { mode: 'preview', pullRequest: 13 }), {
    code: 'ACTIVATION_UNPROVED',
  });
  pr.base = 'other';
  await assert.rejects(read('reconcile', { mode: 'preview', pullRequest: 12 }), {
    code: 'ACTIVATION_UNPROVED',
  });
  pr.base = 'main';
  const { body } = pr;
  pr.body = 'Marker removed.';
  await assert.rejects(read('reconcile', { mode: 'preview', pullRequest: 12 }), {
    code: 'ACTIVATION_UNPROVED',
  });
  pr.body = body;
  assert.equal((await read('reconcile', { mode: 'preview', pullRequest: 12 })).status, 'complete');
  approval.reviews[0].authorWriteAccess = false;
  await assert.rejects(read('reconcile', { mode: 'preview', pullRequest: 12 }), {
    code: 'ACTIVATION_UNPROVED',
  });
});

for (const method of ['merge', 'rebase']) {
  test(`reconciliation binds a multi-commit ${method} to the migration PR`, async (t) => {
    const { cwd } = await fixture(t);
    const forge = fakeForge();
    const run = operation(forge, cwd);
    const inputs = candidate(await run('inventory', { tracker: 'none' }));
    const staged = await run('stage', inputs);
    const record = await commitCandidate(run, cwd, inputs, staged);
    await writeFile(path.join(cwd, 'README.md'), 'Later branch documentation\n');
    git(cwd, 'add', 'README.md');
    git(cwd, 'commit', '-qm', 'Unrecorded documentation');
    const head = git(cwd, 'rev-parse', 'HEAD');
    const { pr, approval } = forge.publish(staged, head);
    pr.state = 'closed';
    pr.mergedAt = now;
    pr.deliveryIdentity.merged = true;
    approval.pullRequest.state = 'closed';
    approval.commits = [record, head];
    approval.reviews.push(approvalReview(head));

    git(cwd, 'switch', '-q', 'main');
    await writeFile(path.join(cwd, 'NOTICE'), 'Independent base change\n');
    git(cwd, 'add', 'NOTICE');
    git(cwd, 'commit', '-qm', 'Advance target');
    if (method === 'merge') git(cwd, 'merge', '--no-ff', 'migration');
    else git(cwd, 'cherry-pick', record, head);
    pr.mergeCommit = git(cwd, 'rev-parse', 'HEAD');
    git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    assert.equal((await run('reconcile', { mode: 'preview' })).status, 'complete');
  });
}

test('a restamp transferred to the default branch retains its original PR after target deletion', async (t) => {
  const { cwd, root } = await fixture(t);
  const forge = fakeForge();
  const run = operation(forge, cwd);
  git(cwd, 'branch', 'pilot', 'main');
  git(cwd, 'update-ref', 'refs/remotes/origin/pilot', 'pilot');
  const target = '| structure.activationTarget | origin/pilot |\n';
  const inputs = {
    ...candidate(await run('inventory', { tracker: 'none', target: 'origin/pilot' })),
    target: 'origin/pilot',
  };
  inputs.proposals[0].content = setup('| structure.version | 2 |\n' + target);
  const initial = await run('stage', inputs);
  await commitCandidate(run, cwd, inputs, initial);
  git(cwd, 'switch', '-q', 'pilot');
  git(cwd, 'merge', '--squash', 'migration');
  git(cwd, 'commit', '-qm', 'Initial migration');
  git(cwd, 'update-ref', 'refs/remotes/origin/pilot', 'HEAD');

  git(cwd, 'switch', '-qc', 'restamp');
  const restamp = {
    ...candidate(await run('restamp', { tracker: 'none' })),
    restamp: true,
    view: 'Refresh the pilot record before transfer.',
  };
  restamp.proposals[0].content = inputs.proposals[0].content;
  const stamped = await run('stage', restamp);
  const head = await commitCandidate(run, cwd, restamp, stamped);
  const { pr, approval } = forge.publish(stamped, head);
  pr.base = 'pilot';
  pr.state = 'closed';
  pr.mergedAt = now;
  pr.deliveryIdentity.merged = true;
  approval.pullRequest.state = 'closed';
  approval.reviews.push(approvalReview(head));
  git(cwd, 'switch', '-q', 'pilot');
  git(cwd, 'merge', '--squash', 'restamp');
  git(cwd, 'commit', '-qm', 'Restamp migration on pilot');
  pr.mergeCommit = git(cwd, 'rev-parse', 'HEAD');
  git(cwd, 'update-ref', 'refs/remotes/origin/pilot', 'HEAD');

  git(cwd, 'switch', '-q', 'main');
  git(cwd, 'merge', '--squash', 'pilot');
  git(cwd, 'commit', '-qm', 'Transfer current record to the default branch');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal((await run('reconcile', { mode: 'preview' })).status, 'complete');
  git(cwd, 'update-ref', '-d', 'refs/remotes/origin/pilot');
  assert.equal((await run('reconcile', { mode: 'preview' })).status, 'complete');
  const refreshed = await run('restamp', { tracker: 'none' });
  assert.equal(refreshed.status, 'restamp');
  assert.equal(refreshed.delivery.target, 'origin/main');
  assert.equal(refreshed.targetRef, 'refs/remotes/origin/main');
  await writeFile(path.join(cwd, setupPath), setup('| structure.version | 2 |\n'));
  git(cwd, 'add', setupPath);
  git(cwd, 'commit', '-qm', 'Remove activation target after transfer');
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  assert.equal((await run('reconcile', { mode: 'preview' })).status, 'complete');

  const upstream = path.join(root, 'upstream');
  git(root, 'clone', '-q', '--bare', cwd, upstream);
  git(upstream, 'branch', '-D', 'pilot', 'restamp', 'migration');
  git(upstream, 'update-ref', 'refs/pull/12/head', head);
  git(upstream, 'update-ref', 'refs/pull/12/merge', pr.mergeCommit);
  const clone = path.join(root, 'clone');
  git(root, 'clone', '-q', '--no-local', upstream, clone);
  git(clone, 'remote', 'set-url', 'origin', remote);
  const fetches = [];
  const read = operation(forge, clone, {
    runner: async (call) => {
      if (call.executable === 'git' && call.args[2] === 'fetch') {
        const [ref] = call.args.slice(-1);
        fetches.push(ref);
        return runner({ ...call, args: [...call.args.slice(0, -2), upstream, ref] });
      }
      return runner(call);
    },
  });
  assert.equal((await read('activation-verify')).status, 'proved');
  assert.deepEqual(fetches, []);
  assert.equal((await read('reconcile', { mode: 'preview' })).status, 'complete');
  assert.deepEqual(fetches, [pr.mergeCommit, 'refs/pull/12/head']);
});

test('restamp carries unchanged tracker work and requires new decisions for changed inputs', async (t) => {
  const { cwd } = await fixture(t);
  const forge = fakeForge();
  forge.issues.set(1, issue(1));
  forge.issues.set(2, issue(2));
  forge.issues.set(3, issue(3));
  forge.issues.set(4, issue(4));
  forge.comments.set(1, [comment(11)]);
  forge.comments.set(4, [comment(41)]);
  const run = operation(forge, cwd);
  const plan = '# Planned work\n\n**Issue:** #1\n\n## Requirement\n\nDo the work.\n';
  const source = {
    number: 1,
    commentId: 11,
    digest: createHash('sha256').update(comment(11).body).digest('hex'),
  };
  const inputs = {
    ...candidate(await run('inventory', { tracker: 'forge' }), [[planPath, plan, source]]),
    items: [2, 3].map((number) => ({
      id: `issue:#${number}`,
      kind: 'closure',
      issue: number,
      detail: '  Reviewed closure.  ',
    })),
    decisions: [2, 3].map((number) => ({ id: `issue:#${number}`, decision: 'close' })),
  };
  const staged = await run('stage', inputs);
  await commitCandidate(run, cwd, inputs, staged);
  git(cwd, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  const recorded = readTrackerRecordDetail(staged.record.details);
  const reasonTime = '2026-12-16T12:01:00Z';
  for (const { number, issueDigest } of recorded.closures) {
    const reason = 'Reviewed closure.';
    const marker = migrationDigest([recorded.repository, number, issueDigest, reason]);
    forge.comments.set(number, [
      {
        ...comment(number * 10),
        body: `<!-- effective-flow-upgrade-close ${marker} -->\n${reason}`,
        createdAt: reasonTime,
      },
    ]);
  }
  forge.issues.get(2).updatedAt = reasonTime;
  forge.issues.get(3).updatedAt = '2026-12-16T12:02:00Z';
  forge.issues.get(4).state = 'closed';
  forge.comments.set(1, [comment(11), comment(12)]);
  const scan = await run('restamp', { tracker: 'forge' });
  assert.deepEqual(scan.restampTracker.imports, [{ number: 1, commentId: 11, path: planPath }]);
  assert.deepEqual(scan.restampTracker.newComments, [{ number: 1, commentId: 12 }]);
  assert.deepEqual(
    scan.inventory.decisions.map(({ sources }) => sources),
    [[{ number: 1, commentId: 12 }]],
  );
  assert.deepEqual(
    scan.restampTracker.closures.map(({ number, carry }) => [number, carry]),
    [
      [2, true],
      [3, false],
    ],
  );
  const restamped = await run('stage', {
    ...candidate(scan, [[planPath, plan]]),
    restamp: true,
    items: [{ id: 'issue:#3', kind: 'closure', issue: 3, detail: 'Keep open after the change.' }],
    decisions: [{ id: 'issue:#3', decision: 'keep' }],
  });
  const metadata = readTrackerRecordDetail(restamped.record.details);
  assert.deepEqual(metadata.imports, scan.restampTracker.imports);
  assert.deepEqual(
    metadata.comments.map(({ commentId }) => commentId),
    [11, 12],
  );
  assert.deepEqual(
    metadata.closures.map(({ number }) => number),
    [2],
  );
  assert.equal(metadata.closures[0].updatedAt, reasonTime);
  assert.deepEqual(
    restamped.record.decisions.map(({ id, decision }) => [id, decision]),
    [
      ['issue:#3', 'keep'],
      ['issue:#2', 'close'],
    ],
  );
});
