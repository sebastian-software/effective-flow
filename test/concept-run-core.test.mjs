// Unit tests of the run record of an unattended concept run: start check, opening, the claim per
// concept, the observer guard, package dispatches, the states of a work package, collection,
// context, notes and close. The expectations are the contract of work package 4 of the concept
// "Unattended concept delivery with autopilot", on real temporary Git repositories.

import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import {
  executeOperation as decisions,
  renderDecisionRecord,
} from '../src/scripts/concept-decisions-core.mjs';
import {
  executeOperation as conceptRunApproval,
  readConceptRun,
} from '../src/scripts/concept-run-approval-core.mjs';
import {
  CONCEPT_RUN_OPERATIONS,
  MAX_BAD_READINGS,
  MAX_STAGE_DISPATCHES,
  MAX_WAIT_LIMIT_MINUTES,
  NOT_STARTED_MS,
  NO_VERIFIED_MERGE_ROUTE,
  THREAD_DATA_NOTICE,
  WAIT_POLL_MS,
  blockPackage,
  changeConceptRun,
  executeOperation,
  exitCodeFor,
  markPackageDone,
  markPackageWaiting,
  readObservedRun,
  recordBaseAttempt,
  recordBaseCheck,
  recordPushedHead,
  recordValidatedHead,
  returnPackage,
} from '../src/scripts/concept-run-core.mjs';
import { main } from '../src/scripts/concept-run.mjs';
import {
  BRANCH,
  CONCEPT,
  CONCEPT_DIR,
  OBSERVER,
  PLAN_DIR,
  REPOSITORY,
  affectedFiles,
  conceptText,
  createWorld,
  deadPid,
  git,
  planText,
} from './support/concept-run-fixtures.mjs';

const host = (extra = {}) => ({
  host: { kind: 't3-code', threadId: OBSERVER, runtimeMode: 'full-access', ...extra },
});
const otherThread = () => host({ threadId: 'thread-other' });
const codes = (blockers) => blockers.map(({ code }) => code);

// `start-check` reports the blockers and `open` refuses with them; neither writes anything.
async function assertBlocked(world, expected, overrides = {}, label = expected.join()) {
  const before = world.snapshot();
  const checked = await world.startCheck(overrides);
  assert.equal(checked.ok, true, `${label}: ${JSON.stringify(checked.error)}`);
  assert.equal(checked.data.result, 'blocked', label);
  for (const code of expected) {
    assert.ok(
      codes(checked.data.blockers).includes(code),
      `${label}: start-check lacks ${code} in ${JSON.stringify(checked.data.blockers)}`,
    );
  }
  assert.deepEqual(world.snapshot(), before, `${label}: start-check wrote`);
  const opened = await world.open(overrides);
  assert.equal(opened.ok, false, label);
  assert.equal(opened.error.code, 'START_BLOCKED', `${label}: ${JSON.stringify(opened.error)}`);
  for (const code of expected) {
    assert.ok(codes(opened.error.details.blockers).includes(code), `${label}: open lacks ${code}`);
  }
  assert.deepEqual(world.snapshot(), before, `${label}: open wrote`);
  return checked.data.blockers;
}

// ---------------------------------------------------------------------------------------------
// Start check

const SETTINGS = [
  ['hidden-mode', { visibility: 'hidden' }],
  ['visibility-invalid', { visibility: 'public' }],
  ['forge-repository-missing', { repository: '' }],
  ['forge-repository-missing', { repository: 'local:0123' }],
  ['forge-provider-unsupported', { provider: 'gitlab' }],
  ['forge-provider-unsupported', { provider: 'gitea' }],
  ['integration-branch-invalid', { integrationBranch: 'integration' }],
  ['integration-branch-invalid', { integrationBranch: 'origin/HEAD' }],
  ['host-unsupported', { host: { kind: 'cli' } }],
  ['host-thread-missing', { host: { kind: 't3-code', runtimeMode: 'full-access' } }],
  ['runtime-mode-unsupported', host({ runtimeMode: 'approval-required' })],
];

test('every unfit setting is named before anything is written, on a first run too', async (t) => {
  const world = await createWorld(t);
  for (const [code, overrides] of SETTINGS) {
    await assertBlocked(world, [code], overrides, `${code} ${JSON.stringify(overrides)}`);
  }
  assert.equal(existsSync(world.claimsDir), false, 'no claim directory on a refused first run');
  assert.equal(existsSync(join(world.state, 'concept-runs')), false);
});

const UNFIT_CONCEPTS = [
  ['concept-not-elaborated', { status: '**Concept status:** Draft' }],
  ['approval-view-missing', { view: null }],
  [
    'approval-view-over-budget',
    { view: Array.from({ length: 60 }, (_, index) => `- Point ${index}`).join('\n') },
  ],
  ['approval-view-ambiguous', { extraView: ['## Approval view', '', 'Second.', ''] }],
  ['concept-open-points', { openPoints: ['## Open points', '', '- Who pays?'] }],
  ['concept-open-points-missing', { openPoints: [] }],
  ['concept-packages-invalid', { packages: { 1: [9] } }],
];

test('every unfit concept is named and leaves the runtime directory unchanged', async (t) => {
  const world = await createWorld(t);
  for (const [code, change] of UNFIT_CONCEPTS) {
    writeFileSync(world.conceptPath, conceptText(change));
    const blockers = await assertBlocked(world, [code]);
    if (code === 'concept-packages-invalid') {
      const blocker = blockers.find((item) => item.code === code);
      assert.ok(blocker.packageProblems.length > 0, 'package problems are reported');
    }
  }
  const undated = `${CONCEPT_DIR}/undated-concept.md`;
  writeFileSync(join(world.repo, undated), conceptText({ name: 'undated-concept' }));
  await assertBlocked(world, ['concept-name-invalid'], { file: undated });
  rmSync(world.conceptPath);
  await assertBlocked(world, ['concept-unreadable']);
  assert.equal(existsSync(world.claimsDir), false);
});

test('a concept without a current run approval is refused', async (t) => {
  const world = await createWorld(t, { approve: false });
  await assertBlocked(world, ['run-approval-missing']);
  await world.approveConcept();
  writeFileSync(world.conceptPath, `${conceptText()}\nOne more line.\n`);
  const blockers = await assertBlocked(world, ['run-approval-missing']);
  assert.equal(blockers.find(({ code }) => code === 'run-approval-missing').state, 'stale');
});

test('a concept fault and every settings fault are reported together', async (t) => {
  const world = await createWorld(t);
  writeFileSync(world.conceptPath, conceptText({ status: '**Concept status:** Draft' }));
  await assertBlocked(
    world,
    [
      'concept-not-elaborated',
      'run-approval-missing',
      'hidden-mode',
      'forge-repository-missing',
      'forge-provider-unsupported',
      'integration-branch-invalid',
      'runtime-mode-unsupported',
      'host-thread-missing',
    ],
    {
      visibility: 'hidden',
      repository: 'nonsense',
      provider: 'other',
      integrationBranch: 'main',
      host: { kind: 't3-code' },
    },
  );
});

test('forgejo keeps the run ready with the manual-merge notice, github has none', async (t) => {
  const world = await createWorld(t);
  const gitea = await world.ok(world.startCheck({ provider: 'forgejo' }));
  assert.equal(gitea.result, 'ready');
  assert.deepEqual(gitea.blockers, []);
  assert.deepEqual(gitea.notices, [NO_VERIFIED_MERGE_ROUTE]);
  const github = await world.ok(world.startCheck());
  assert.equal(github.result, 'ready');
  assert.deepEqual(github.notices, []);
  assert.equal(
    world.snapshot().some((entry) => entry.startsWith('concept-run')),
    false,
  );
  const opened = await world.ok(world.open({ provider: 'forgejo' }));
  assert.deepEqual(opened.notices, [NO_VERIFIED_MERGE_ROUTE]);
});

// ---------------------------------------------------------------------------------------------
// Opening

test('open fixes the concept, takes the claim and writes the record of the plan', async (t) => {
  const world = await createWorld(t);
  const data = await world.openRun();
  assert.equal(data.opened, true);
  assert.match(data.conceptRunId, /^cr-20261228T090000Z-[0-9a-f]{8}$/);
  const record = world.record();
  assert.equal(record.schemaVersion, 1);
  assert.equal(record.status, 'open');
  assert.deepEqual(record.observer, { host: 't3-code', threadId: OBSERVER });
  assert.equal(record.integrationBranch, BRANCH);
  assert.equal(record.forgeRepository, REPOSITORY);
  assert.equal(record.startedAt, '2026-12-28T09:00:00.000Z');
  assert.equal(Object.hasOwn(record, 'pullRequest'), false);
  assert.deepEqual(
    record.packages,
    [
      [1, []],
      [2, [1]],
      [3, []],
      [4, [2]],
    ].map(([number, dependencies]) => ({
      number,
      dependencies,
      state: 'open',
      dispatches: [],
      plan: null,
      blocker: null,
      notes: [],
    })),
  );
  assert.equal(world.claimFiles().length, 1);
  const claim = JSON.parse(readFileSync(join(world.claimsDir, world.claimFiles()[0]), 'utf8'));
  assert.equal(claim.conceptRunId, data.conceptRunId);
  assert.equal(claim.repository, record.repository);
});

test('package 2 and package 3 read the written record unchanged', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const approval = (operation, extra) =>
    conceptRunApproval(
      operation,
      { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId, ...extra },
      world.deps(),
    );
  const copy = await approval('concept-read');
  assert.equal(copy.ok, true, JSON.stringify(copy.error));
  assert.equal(readFileSync(copy.data.path, 'utf8'), conceptText());

  const checkout = world.worktree();
  mkdirSync(join(checkout, PLAN_DIR), { recursive: true });
  const file = `${PLAN_DIR}/2026-12-28-package-1.md`;
  writeFileSync(join(checkout, file), planText());
  const plan = { cwd: checkout, package: 1, artifactDir: PLAN_DIR, file };
  const approved = await approval('approve', {
    ...plan,
    role: 'observer',
    verdict: 'within-concept',
    reason: 'Fits.',
  });
  assert.equal(approved.ok, true, JSON.stringify(approved.error));
  const verified = await approval('verify', { ...plan, gate: 'entry' });
  assert.equal(verified.data?.state, 'approved', JSON.stringify(verified));

  const read = await readConceptRun(
    { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId },
    world.deps(),
  );
  assert.equal(read.blocker, null);
  assert.equal(read.record.conceptRunId, world.conceptRunId);
});

test('a second thread is refused with the holder and changes nothing', async (t) => {
  const world = await createWorld(t);
  // The first thread's process is already gone when the second one asks.
  const first = await world.ok(
    world.open({}, { ownerPid: deadPid(), ownerPidStartTime: 1, hostname: () => 'box' }),
  );
  world.clock += 60_000;
  const before = world.snapshot();
  for (const overrides of [
    otherThread(),
    { ...otherThread(), repository: 'github.com/other/elsewhere' },
  ]) {
    const refused = await world.open(overrides, { hostname: () => 'box' });
    assert.equal(refused.error?.code, 'CONCEPT_CLAIMED', JSON.stringify(refused));
    const { details } = refused.error;
    assert.equal(details.conceptRunId, first.conceptRunId);
    assert.equal(details.threadId, OBSERVER);
    assert.equal(details.ageMs, 60_000);
    assert.equal(details.liveness, 'dead');
    const checked = await world.ok(world.startCheck(overrides, { hostname: () => 'box' }));
    assert.equal(checked.result, 'blocked');
    assert.ok(codes(checked.blockers).includes('concept-claimed'));
  }
  assert.deepEqual(world.snapshot(), before);
});

test('of two concurrent opens exactly one creates a run', async (t) => {
  const world = await createWorld(t);
  const results = await Promise.all([world.open(), world.open(otherThread())]);
  const won = results.filter(({ ok }) => ok);
  assert.equal(won.length, 1, JSON.stringify(results));
  assert.equal(results.find(({ ok }) => !ok).error.code, 'CONCEPT_CLAIMED');
  assert.equal(world.claimFiles().length, 1);
  assert.equal(world.snapshot().filter((entry) => /^concept-runs\/[^/]+\/$/.test(entry)).length, 1);
});

test('a concept edited between the check and the opening writes no run', async (t) => {
  const world = await createWorld(t);
  // The guard is taken between the two reads of the concept.
  const edit = {
    ...fsPromises,
    mkdir: async (target, options) => {
      if (String(target).endsWith('.guard')) {
        writeFileSync(world.conceptPath, conceptText({ view: '**Intent:** Edited.' }));
      }
      return fsPromises.mkdir(target, options);
    },
  };
  const refused = await world.open({}, { fsPromises: edit });
  assert.equal(refused.error?.code, 'CONCEPT_CHANGED', JSON.stringify(refused));
  assert.deepEqual(world.claimFiles(), []);
  assert.equal(existsSync(join(world.state, 'concept-runs')), false);
});

// ---------------------------------------------------------------------------------------------
// Claim table

describe('claim table', () => {
  test('own claim with an open run returns it without a check or write', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    writeFileSync(world.conceptPath, conceptText({ status: '**Concept status:** Draft' }));
    const before = world.snapshot();
    const again = await world.ok(world.open({ visibility: 'hidden' }));
    assert.equal(again.opened, false);
    assert.equal(again.conceptRunId, world.conceptRunId);
    assert.deepEqual(again.run, world.record());
    assert.deepEqual(world.snapshot(), before);
  });

  test('own claim without a record is finished under its ID with a fresh copy', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    rmSync(world.runDir(), { recursive: true });
    const changed = conceptText({ view: '**Intent:** Revised.' });
    writeFileSync(world.conceptPath, changed);

    const before = world.snapshot();
    const blocked = await world.open();
    assert.equal(blocked.error?.code, 'START_BLOCKED', JSON.stringify(blocked));
    assert.equal(blocked.error.details.conceptRunId, world.conceptRunId);
    assert.deepEqual(world.snapshot(), before);

    await world.approveConcept();
    const data = await world.ok(world.open());
    assert.equal(data.conceptRunId, world.conceptRunId);
    assert.equal(data.opened, true);
    assert.equal(readFileSync(join(world.runDir(), 'concept.md'), 'utf8'), changed);
    assert.equal(world.record().status, 'open');
    assert.equal(world.claimFiles().length, 1);
  });

  test('close releases an own claim that never got a record, only for its thread', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    rmSync(world.runDir(), { recursive: true });
    const before = world.snapshot();
    const refused = await world.run('close', { threadId: 'thread-other' });
    assert.equal(refused.error?.code, 'NOT_OBSERVER', JSON.stringify(refused));
    assert.deepEqual(world.snapshot(), before);
    await world.ok(world.observe('close'));
    assert.deepEqual(world.claimFiles(), []);
    assert.equal(existsSync(world.recordPath()), false);
  });

  for (const [label, thread] of [
    ['its own thread', OBSERVER],
    ['another thread', 'thread-other'],
  ]) {
    test(`a claim of a closed run is replaced for ${label} after the start check`, async (t) => {
      const world = await createWorld(t);
      await world.openRun();
      const old = world.conceptRunId;
      // `close` broke off between the record and the claim.
      world.editRecord((record) => (record.status = 'closed'));
      const before = world.snapshot();
      const blocked = await world.open({ ...host({ threadId: thread }), visibility: 'hidden' });
      assert.equal(blocked.error?.code, 'START_BLOCKED', JSON.stringify(blocked));
      assert.deepEqual(world.snapshot(), before);
      const data = await world.ok(world.open(host({ threadId: thread })));
      assert.equal(data.opened, true);
      assert.notEqual(data.conceptRunId, old);
      const claim = JSON.parse(readFileSync(join(world.claimsDir, world.claimFiles()[0]), 'utf8'));
      assert.equal(claim.conceptRunId, data.conceptRunId);
      assert.equal(claim.observer.threadId, thread);
    });
  }

  test('a close that broke off between record and claim is finished by close', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    world.editRecord((record) => (record.status = 'closed'));
    assert.equal(world.claimFiles().length, 1);
    await world.ok(world.observe('close'));
    assert.deepEqual(world.claimFiles(), []);
    assert.equal(world.record().status, 'closed');
  });

  test('another thread meets CONCEPT_CLAIMED on an unfinished claim', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    rmSync(world.runDir(), { recursive: true });
    const before = world.snapshot();
    const refused = await world.open(otherThread());
    assert.equal(refused.error?.code, 'CONCEPT_CLAIMED', JSON.stringify(refused));
    assert.equal(refused.error.details.threadId, OBSERVER);
    assert.deepEqual(world.snapshot(), before);
  });

  test('a damaged claim or a bad record is refused and never overwritten', async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    const claim = join(world.claimsDir, world.claimFiles()[0]);
    const good = readFileSync(claim, 'utf8');
    writeFileSync(world.recordPath(), '{ broken');
    for (const overrides of [{}, otherThread()]) {
      const before = world.snapshot();
      const refused = await world.open(overrides);
      assert.equal(refused.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(refused));
      assert.deepEqual(world.snapshot(), before);
    }
    writeFileSync(claim, `${good.trim()}garbage`);
    for (const overrides of [{}, otherThread()]) {
      const before = world.snapshot();
      const refused = await world.open(overrides);
      assert.equal(refused.error?.code, 'CLAIM_INVALID', JSON.stringify(refused));
      assert.deepEqual(world.snapshot(), before);
    }
  });
});

test('a claim that disagrees with its record is refused as claim-mismatch', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const good = readFileSync(world.recordPath(), 'utf8');
  for (const edit of [
    (record) => (record.observer.threadId = 'thread-other'),
    (record) => (record.concept.artifactId = '2026-12-21-other-concept'),
  ]) {
    world.editRecord(edit);
    const before = world.snapshot();
    const refused = await world.open();
    assert.equal(refused.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(refused));
    assert.equal(refused.error.details.reason, 'claim-mismatch');
    const { blockers } = await world.ok(world.startCheck());
    assert.equal(blockers.find(({ code }) => code === 'record-invalid')?.reason, 'claim-mismatch');
    assert.deepEqual(world.snapshot(), before);
    writeFileSync(world.recordPath(), good);
  }
});

test('a leftover claim guard refuses a write and names its path', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const guard = join(world.claimsDir, `.${world.claimFiles()[0].replace('.json', '')}.guard`);
  mkdirSync(guard);
  const before = world.snapshot();
  let elapsed = 0;
  const refused = await world.observe(
    'package-dispatch',
    { package: 1, stage: 'plan', baseCommit: world.head },
    { monotonicNow: () => (elapsed += 60_000), sleep: async () => {} },
  );
  assert.equal(refused.error?.code, 'RUNTIME_STATE_UNSAFE', JSON.stringify(refused));
  assert.ok(refused.error.message.includes(guard), refused.error.message);
  assert.deepEqual(world.snapshot(), before);
});

test('a symlinked run record is refused', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const outside = join(world.container, 'run.json');
  renameSync(world.recordPath(), outside);
  symlinkSync(outside, world.recordPath());
  const before = world.snapshot();
  const content = readFileSync(outside, 'utf8');
  for (const refused of [
    await world.run('run-read'),
    await world.dispatch(1),
    await world.open(),
  ]) {
    assert.equal(refused.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(refused));
  }
  assert.deepEqual(world.snapshot(), before);
  assert.equal(readFileSync(outside, 'utf8'), content);
});

// ---------------------------------------------------------------------------------------------
// Reads while the observer replaces a file

// An `open` that runs `change` between a reader's `lstat` and `open` of `target`, `times` times.
function openAfter(target, change, times = 1) {
  const { open } = fsPromises;
  const hook = async (file, ...rest) => {
    if (String(file) === target && hook.calls < times) {
      hook.calls += 1;
      await change();
    }
    return open(file, ...rest);
  };
  hook.calls = 0;
  return hook;
}

// A write of the observer that every reader of package 1 must survive.
const observerWrite = (world) => () => world.ok(world.dispatch(3));

test('an observer write during a read leaves dispatch-check and run-read healthy', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { dispatchId } = await world.ok(world.dispatch(1));
  const entry = { cwd: world.worktree(), package: 1, dispatchId };
  let writes = 0;
  for (const [operation, input] of [
    ['dispatch-check', entry],
    ['run-read', {}],
  ]) {
    const open = openAfter(world.recordPath(), async () => {
      const launchedThreadId = 'thread-package';
      await world.ok(world.observe('dispatch-launched', { dispatchId, launchedThreadId }));
      writes += 1;
    });
    await world.ok(world.run(operation, input, { fsPromises: { ...fsPromises, open } }));
    assert.equal(open.calls, 1, operation);
  }
  assert.equal(writes, 2);
});

test('an observer write during the run-check of a planning thread keeps its run', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.startThread(1);
  // `run-check` takes no file system, so the built-in module carries the hook.
  const builtin = fsPromises.default;
  const original = builtin.open;
  const open = openAfter(world.recordPath(), observerWrite(world));
  builtin.open = open;
  syncBuiltinESMExports();
  try {
    await world.ok(world.autopilot('run-check', { cwd: world.repo, runId: thread.runId }));
  } finally {
    builtin.open = original;
    syncBuiltinESMExports();
  }
  assert.equal(open.calls, 1);
});

test('a record that changes during every read is refused after a bounded number', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { dispatchId } = await world.ok(world.dispatch(1));
  const replace = () => {
    const copy = `${world.recordPath()}.copy`;
    writeFileSync(copy, readFileSync(world.recordPath()));
    renameSync(copy, world.recordPath());
  };
  const open = openAfter(world.recordPath(), replace, 50);
  const refused = await world.run(
    'dispatch-check',
    { cwd: world.worktree(), package: 1, dispatchId },
    { fsPromises: { ...fsPromises, open } },
  );
  assert.equal(refused.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(refused));
  assert.equal(open.calls, 5);
});

test('a claim replaced or released during a read is judged by its new state', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const claim = join(world.claimsDir, world.claimFiles()[0]);
  const check = async (change) => {
    const open = openAfter(claim, change);
    const deps = { fsPromises: { ...fsPromises, open } };
    const data = await world.ok(world.startCheck(otherThread(), deps));
    assert.equal(open.calls, 1);
    return codes(data.blockers);
  };
  // The claim of a closed run is replaced by the next opening, then released by its close.
  world.editRecord((record) => (record.status = 'closed'));
  assert.deepEqual(await check(() => world.openRun()), ['concept-claimed']);
  assert.deepEqual(await check(() => world.ok(world.observe('close'))), []);
});

test('an observer approval renewed during its verification stays approved', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { checkout, planPath } = await world.planThread(1);
  const approval = (operation, extra, deps) =>
    conceptRunApproval(
      operation,
      {
        runtimeRoot: world.repo,
        cwd: checkout,
        conceptRunId: world.conceptRunId,
        package: 1,
        artifactDir: PLAN_DIR,
        file: planPath,
        ...extra,
      },
      world.deps(deps),
    );
  const approve = () =>
    world.ok(approval('approve', { role: 'observer', verdict: 'within-concept', reason: 'Fits.' }));
  await approve();
  const directory = join(world.runDir(), 'approvals');
  const open = openAfter(join(directory, readdirSync(directory)[0]), approve);
  const deps = { fsPromises: { ...fsPromises, open } };
  const data = await world.ok(approval('verify', { gate: 'entry' }, deps));
  assert.equal(open.calls, 1);
  assert.equal(data.state, 'approved', JSON.stringify(data));
});

// ---------------------------------------------------------------------------------------------
// Observer guard and `pullRequest`

// Packages 1 and 3 with approved plans that name one file each.
async function twoPlanned(world, file = 'package-1.txt') {
  for (const number of [1, 3]) {
    const extra = affectedFiles(number === 1 ? file : 'package-3.txt');
    await world.plannedPackage(number, { text: planText({ number, extra }) });
  }
}
// Package 1 is delivered after both plans were written, and its plan names `file`; package 3 was compared
// with it. Returns the head of the integration branch.
async function deliveredBeside(world, file) {
  await twoPlanned(world, file);
  await world.judge(1);
  const { thread } = await collectImplementation(world);
  await integrate(world, thread);
  await world.judge(3);
  return thread.headOid;
}

// Every writing operation with the state in which it succeeds, and its input.
const WRITES = [
  ['package-dispatch', async (world) => ({ package: 3, stage: 'plan', baseCommit: world.head })],
  [
    'dispatch-launched',
    async (world) => {
      const { dispatchId } = await world.ok(world.dispatch(3));
      return { dispatchId, launchedThreadId: 'thread-package' };
    },
  ],
  [
    'package-collect',
    async (world) => {
      const thread = await world.planThread(3);
      return { package: 3, dispatchId: thread.dispatchId };
    },
  ],
  [
    'package-reject',
    async (world) => {
      await world.ok(world.collect(await world.planThread(3)));
      return { package: 3, reason: 'The plan no longer fits.' };
    },
  ],
  [
    'package-rework',
    async (world) => {
      await world.ok(world.collect(await world.planThread(3)));
      return { package: 3, reason: 'The plan names a removed file.' };
    },
  ],
  [
    'package-wait',
    async (world) => {
      await world.ok(world.collect(await world.planThread(3)));
      world.editRecord(({ packages }) => {
        const entry = packages.find(({ number }) => number === 3);
        entry.state = 'implemented';
        entry.implementation = IMPLEMENTATION;
      });
      return { package: 3 };
    },
  ],
  [
    'independence-compare',
    async (world) => {
      await twoPlanned(world);
      return { package: 3 };
    },
  ],
  [
    'independence-record',
    async (world) => {
      await twoPlanned(world);
      const answers = [{ package: 1, result: 'independent', reason: 'They share nothing.' }];
      return { package: 3, answers, finding: null };
    },
  ],
  [
    'recheck-prepare',
    async (world) => ({ package: 3, headOid: await deliveredBeside(world, 'package-3.txt') }),
  ],
  [
    'recheck-record',
    async (world) => ({
      package: 3,
      headOid: await deliveredBeside(world, 'package-3.txt'),
      result: 'valid',
      reason: 'It still fits.',
      existingWeakness: 'none',
      finding: null,
    }),
  ],
  ['run-resume', async () => ({})],
  ['pull-request-intent', async () => ({ reportSha256: '0'.repeat(64) })],
  ['security-stop', async () => ({ package: 3 })],
  [
    'pull-request-record',
    async () => ({ pullRequest: 7, packages: [], reportSha256: '0'.repeat(64) }),
  ],
  ['final-check-record', async (world) => ({ headOid: world.head, gaps: [] })],
  ['close', async () => ({})],
];

test('every writing operation refuses another thread with NOT_OBSERVER', async (t) => {
  // The others read only, or take a run over instead of writing as its observer.
  const writing = CONCEPT_RUN_OPERATIONS.filter(
    (name) =>
      ![
        'session-identity',
        'start-check',
        'open',
        'continue',
        'takeover',
        'run-next',
        'dispatch-check',
        'package-context',
        'thread-wait',
        'run-read',
        'run-list',
        'run-prune',
      ].includes(name),
  );
  assert.deepEqual(WRITES.map(([name]) => name).sort(), [...writing].sort());
  for (const [operation, prepare] of WRITES) {
    const world = await createWorld(t);
    await world.openRun();
    const input = await prepare(world);
    const before = world.snapshot();
    const refused = await world.run(operation, { ...input, threadId: 'thread-other' });
    assert.equal(refused.error?.code, 'NOT_OBSERVER', `${operation}: ${JSON.stringify(refused)}`);
    assert.equal(exitCodeFor(refused), 3);
    assert.deepEqual(world.snapshot(), before, operation);
    await world.ok(world.observe(operation, input));
  }
});

test('pullRequest survives every writing operation and close', async (t) => {
  for (const [operation, prepare] of WRITES) {
    const world = await createWorld(t);
    await world.openRun();
    const input = await prepare(world);
    world.editRecord((record) => (record.pullRequest = 7));
    await world.ok(world.observe(operation, input));
    assert.equal(world.record().pullRequest, 7, operation);
    if (operation !== 'close') await world.ok(world.observe('close'));
    const read = await readConceptRun(
      { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId },
      world.deps(),
    );
    assert.equal(read.blocker, null, operation);
    assert.equal(read.record.status, 'closed', operation);
    assert.equal(read.record.pullRequest, 7, operation);
  }
});

// ---------------------------------------------------------------------------------------------
// Dispatch

// The control line and the sentence `autopilot-concept-package` defines, the same for both stages. The
// thread accepts nothing else beside its control line.
function launchMessage(controlLine) {
  const text = readFileSync(
    new URL('../src/shared/autopilot-concept-package.md', import.meta.url),
    'utf8',
  );
  const [, sentence] = /### Observer sentence\n[\s\S]*?```text\n([^\n]+)\n```/.exec(text);
  assert.match(sentence, /waits up to 60 minutes before/);
  return `${controlLine}\n${sentence}`;
}

test('a dispatch returns the launch message and a launched thread is recorded once', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const data = await world.ok(world.dispatch(1));
  assert.match(data.dispatchId, /^pd-[0-9a-f]{16}$/);
  assert.equal(data.controlLine, `Concept run package: ${world.conceptRunId}#1 ${data.dispatchId}`);
  assert.equal(data.message, launchMessage(data.controlLine));
  const other = await createWorld(t);
  await other.openRun();
  await other.plannedPackage(1);
  const implementing = await other.ok(other.dispatch(1, 'implement'));
  assert.equal(implementing.message, launchMessage(implementing.controlLine));
  assert.equal(world.package(1).state, 'planning');
  const launched = { dispatchId: data.dispatchId, launchedThreadId: 'thread-package' };
  await world.ok(world.observe('dispatch-launched', launched));
  assert.equal(world.package(1).dispatches[0].threadId, 'thread-package');
  for (const change of [
    { launchedThreadId: 'thread-second' },
    { dispatchId: 'pd-0000000000000000' },
  ]) {
    const refused = await world.observe('dispatch-launched', { ...launched, ...change });
    assert.equal(refused.error?.code, 'DISPATCH_INVALID', JSON.stringify(refused));
  }
});

test('an unfinished dependency or an unresolved dispatch is not handed out', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const waiting = await world.dispatch(2);
  assert.equal(waiting.error?.code, 'PACKAGE_NOT_READY', JSON.stringify(waiting));
  assert.deepEqual(world.package(2).dispatches, []);
  // A dependency that is planned but not done does not count.
  await world.ok(world.collect(await world.planThread(1)));
  assert.equal((await world.dispatch(2)).error?.code, 'PACKAGE_NOT_READY');
  world.editRecord((record) => (record.packages[0].state = 'done'));
  const { dispatchId } = await world.ok(world.dispatch(2));
  const launched = { dispatchId, launchedThreadId: 'thread-package' };
  await world.ok(world.observe('dispatch-launched', launched));
  const again = await world.dispatch(2);
  assert.equal(again.error?.code, 'DISPATCH_UNRESOLVED', JSON.stringify(again));
  assert.equal(world.package(2).dispatches.length, 1);
  assert.equal((await world.dispatch(3, 'implement')).error?.code, 'PACKAGE_NOT_READY');
});

test('the base commit must be the current commit of the integration branch', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  world.git('commit', '-q', '--allow-empty', '-m', 'moved');
  const local = world.git('rev-parse', 'HEAD');
  const before = world.snapshot();
  const stale = await world.dispatch(1, 'plan', { baseCommit: local });
  assert.equal(stale.error?.code, 'BASE_NOT_CURRENT', JSON.stringify(stale));
  world.git('update-ref', '-d', `refs/remotes/${BRANCH}`);
  const missing = await world.dispatch(1, 'plan', { baseCommit: world.head });
  assert.equal(missing.error?.code, 'BASE_NOT_FOUND', JSON.stringify(missing));
  assert.deepEqual(world.snapshot(), before);
});

// ---------------------------------------------------------------------------------------------
// The thread's entry

// Both entries of a thread refuse, and no ledger exists afterwards.
async function assertRefusedEntry(world, { checkout, dispatchId, number = 1, run }, code, label) {
  const conceptRunId = run ?? world.conceptRunId;
  const checked = await executeOperation(
    'dispatch-check',
    { runtimeRoot: world.repo, cwd: checkout, conceptRunId, package: number, dispatchId },
    world.deps(),
  );
  assert.equal(checked.error?.code, code, `${label}: ${JSON.stringify(checked)}`);
  const started = await world.autopilot(
    'run-init',
    world.initInput({ checkout, number, dispatchId, conceptDispatch: { conceptRunId } }),
  );
  assert.equal(started.error?.code, code, `${label}: ${JSON.stringify(started)}`);
  assert.deepEqual(world.ledgers(), [], label);
}

test('a wrong run, package or dispatch is refused before any ledger exists', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { dispatchId } = await world.ok(world.dispatch(1));
  const checkout = world.worktree();
  const entry = { checkout, dispatchId };
  const checked = await world.ok(
    world.run('dispatch-check', { cwd: checkout, package: 1, dispatchId }),
  );
  assert.equal(checked.stage, 'plan');
  assert.equal(checked.baseCommit, world.head);
  assert.equal(checked.checkout, checkout);
  await assertRefusedEntry(
    world,
    { ...entry, run: 'cr-20260101T000000Z-00000000' },
    'RUN_NOT_OPEN',
    'wrong run',
  );
  await assertRefusedEntry(world, { ...entry, number: 3 }, 'DISPATCH_INVALID', 'wrong package');
  await assertRefusedEntry(
    world,
    { ...entry, dispatchId: 'pd-0000000000000000' },
    'DISPATCH_INVALID',
    'wrong dispatch',
  );
  world.editRecord((record) => {
    const [first] = record.packages[0].dispatches;
    record.packages[0].dispatches.push({ ...first, dispatchId: 'pd-00000000000000aa' });
  });
  await assertRefusedEntry(world, entry, 'DISPATCH_INVALID', 'replaced dispatch');
});

test('a dirty, main, nested or differently committed checkout is refused', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { dispatchId } = await world.ok(world.dispatch(1));
  const dirty = world.worktree();
  writeFileSync(join(dirty, 'stray.txt'), 'x');
  const moved = world.worktree();
  git(moved, 'commit', '-q', '--allow-empty', '-m', 'ahead');
  const nested = join(world.worktree(), CONCEPT_DIR);
  for (const [label, checkout] of [
    ['dirty', dirty],
    ['main checkout', world.repo],
    ['other commit', moved],
    ['not the toplevel', nested],
  ]) {
    await assertRefusedEntry(world, { checkout, dispatchId }, 'CHECKOUT_INVALID', label);
  }
  assert.equal(world.receipt(dispatchId), null, 'a refused checkout leaves the dispatch unused');
});

test('a used, revoked or closed dispatch is refused', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.startThread(1);
  assert.equal(world.receipt(thread.dispatchId).state, 'used');
  assert.equal(world.receipt(thread.dispatchId).autopilotRunId, thread.runId);
  const second = world.worktree();
  const used = await world.autopilot(
    'run-init',
    world.initInput({ checkout: second, dispatchId: thread.dispatchId }),
  );
  assert.equal(used.error?.code, 'DISPATCH_USED', JSON.stringify(used));
  assert.equal(world.ledgers().length, 1, 'no second ledger');

  const lost = await world.ok(world.dispatch(3));
  await world.ok(
    world.observe('package-collect', {
      package: 3,
      dispatchId: lost.dispatchId,
      threadEnded: true,
    }),
  );
  const late = await world.autopilot(
    'run-init',
    world.initInput({ checkout: second, number: 3, dispatchId: lost.dispatchId }),
  );
  assert.equal(late.error?.code, 'DISPATCH_USED', JSON.stringify(late));
  assert.equal(world.ledgers().length, 1);

  const open = await world.ok(world.dispatch(3));
  await world.ok(world.observe('close'));
  const closed = await world.autopilot(
    'run-init',
    world.initInput({ checkout: second, number: 3, dispatchId: open.dispatchId }),
  );
  assert.equal(closed.error?.code, 'RUN_NOT_OPEN', JSON.stringify(closed));
  assert.equal(world.ledgers().length, 1);
});

// ---------------------------------------------------------------------------------------------
// State table

describe('state table', () => {
  const opened = async (t) => {
    const world = await createWorld(t);
    await world.openRun();
    return world;
  };
  const planned = async (t) => {
    const world = await opened(t);
    const thread = await world.planThread(1);
    await world.ok(world.collect(thread));
    return { world, thread };
  };

  test('open goes to planning and a recorded plan to planned', async (t) => {
    const world = await opened(t);
    const thread = await world.startThread(1);
    assert.equal(world.package(1).state, 'planning');
    const pending = await world.ok(world.collect(thread));
    assert.equal(pending.result, 'pending');
    assert.equal(world.package(1).state, 'planning', 'an open ledger changes nothing');

    const plan = world.writePlan(thread);
    await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
    await world.ok(world.close(thread.runId, 'package-planned'));
    const data = await world.ok(world.collect(thread));
    assert.equal(data.result, 'planned');
    const entry = world.package(1);
    assert.equal(entry.state, 'planned');
    assert.equal(entry.dispatches[0].result, 'planned');
    assert.deepEqual(entry.plan, {
      checkout: thread.checkout,
      path: plan.planPath,
      sha256: plan.planSha256,
      verdict: 'within-concept',
      reason: 'The plan stays inside the package.',
    });
  });

  test('a ledger closed without a recorded plan blocks until the run is resumed', async (t) => {
    const world = await opened(t);
    const thread = await world.startThread(1);
    await world.ok(
      world.autopilot('blocker-record', {
        cwd: world.repo,
        runId: thread.runId,
        kind: 'concept-boundary',
        summary: 'The package needs a non-goal.',
      }),
    );
    await world.ok(world.close(thread.runId, 'no-pull-request'));
    const data = await world.ok(world.collect(thread));
    assert.equal(data.result, 'blocked');
    assert.equal(world.package(1).state, 'blocked');
    assert.equal(world.package(1).blocker.kind, 'concept-boundary');
    const refused = await world.dispatch(1);
    assert.equal(refused.error?.code, 'PACKAGE_NOT_READY', JSON.stringify(refused));
    await world.ok(world.observe('run-resume'));
    await world.ok(world.dispatch(1));
    assert.equal(world.package(1).state, 'planning');
  });

  test('a ledger without any blocker or plan blocks the package', async (t) => {
    const world = await opened(t);
    const thread = await world.startThread(1);
    await world.ok(world.close(thread.runId, 'no-pull-request'));
    assert.equal((await world.ok(world.collect(thread))).result, 'blocked');
    assert.ok(world.package(1).blocker.summary);
    assert.equal(world.package(1).plan, null);
  });

  test('a plan changed or removed since its record blocks the package', async (t) => {
    for (const change of ['edit', 'remove']) {
      const world = await opened(t);
      const thread = await world.planThread(1);
      const target = join(thread.checkout, thread.planPath);
      if (change === 'edit') writeFileSync(target, planText({ body: 'Changed.' }));
      else rmSync(target);
      assert.equal((await world.ok(world.collect(thread))).result, 'blocked', change);
      assert.equal(world.package(1).state, 'blocked', change);
      assert.equal(world.package(1).plan, null, change);
    }
  });

  // Invariant: two plans written at the same time can take one name; the later one is planned once more.
  test('a plan name used by another package asks for one new plan, then blocks', async (t) => {
    const world = await opened(t);
    const name = '2026-12-28-shared-name.md';
    await world.ok(world.collect(await world.planThread(1, { name })));
    const collectAgain = async () => {
      const data = await world.ok(world.collect(await world.planThread(3, { name })));
      return [data.result, data.state];
    };
    assert.deepEqual(await collectAgain(), ['rework', 'open']);
    const { stage, reason } = world.package(3).rework;
    assert.equal(stage, 'plan');
    assert.ok(reason.includes(name) && reason.includes('package 1'), reason);
    assert.deepEqual(await collectAgain(), ['rework', 'blocked']);
    assert.equal(world.package(3).blocker.kind, 'rework-limit');
    assert.equal(world.package(1).state, 'planned');
  });

  test('a lost planning dispatch reopens the package', async (t) => {
    const world = await opened(t);
    const { dispatchId } = await world.ok(world.dispatch(1));
    const thread = { number: 1, dispatchId };
    const waiting = await world.ok(world.collect(thread));
    assert.equal(waiting.result, 'pending');
    assert.equal(world.receipt(dispatchId), null);
    const lost = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.equal(lost.result, 'lost');
    assert.equal(world.package(1).state, 'open');
    assert.equal(world.package(1).dispatches[0].result, 'lost');
    assert.equal(world.receipt(dispatchId).state, 'revoked');
    const before = world.snapshot();
    const again = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual([again.result, again.state, again.repeated], ['lost', 'open', true]);
    assert.deepEqual(world.snapshot(), before);
  });

  test('an ended thread with an open or missing ledger loses its dispatch', async (t) => {
    for (const missing of [false, true]) {
      const world = await opened(t);
      const thread = await world.launched(await world.startThread(1));
      if (missing) rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
      assert.equal((await world.ok(world.collect(thread))).result, 'pending', String(missing));
      assert.equal(world.package(1).state, 'planning');
      assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
      assert.equal(world.package(1).state, 'open');
    }
  });

  test('a damaged receipt loses the dispatch only once the thread has ended', async (t) => {
    const world = await opened(t);
    const thread = await world.launched(await world.startThread(1));
    writeFileSync(world.receiptPath(thread.dispatchId), '{ broken');
    const before = world.snapshot();
    const refused = await world.collect(thread);
    assert.equal(refused.error?.code, 'DISPATCH_INVALID', JSON.stringify(refused));
    assert.equal(refused.error.details.reason, 'receipt-invalid');
    assert.deepEqual(world.snapshot(), before);

    assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
    assert.equal(world.package(1).state, 'open');
    assert.equal(readFileSync(world.receiptPath(thread.dispatchId), 'utf8'), '{ broken');
    const checked = await world.autopilot('run-check', { cwd: world.repo, runId: thread.runId });
    assert.equal(checked.error?.code, 'RUN_NOT_OPEN', JSON.stringify(checked));
    const { dispatchId } = thread;
    const late = await world.autopilot(
      'run-init',
      world.initInput({ checkout: world.worktree(), dispatchId }),
    );
    assert.equal(late.error?.code, 'DISPATCH_USED', JSON.stringify(late));
    assert.equal(world.ledgers().length, 1);
    await world.ok(world.dispatch(1));
  });

  test('a symlinked dispatches directory is refused, not lost', async (t) => {
    const world = await opened(t);
    const { dispatchId } = await world.ok(world.dispatch(1));
    const outside = join(world.container, 'outside');
    mkdirSync(outside);
    symlinkSync(outside, join(world.runDir(), 'dispatches'));
    const before = world.snapshot();
    for (const threadEnded of [false, true]) {
      const refused = await world.collect({ number: 1, dispatchId }, { threadEnded });
      assert.equal(refused.error?.code, 'DISPATCH_INVALID', JSON.stringify(refused));
      assert.equal(refused.error.details.reason, 'receipt-unsafe');
    }
    const started = await world.autopilot(
      'run-init',
      world.initInput({ checkout: world.worktree(), dispatchId }),
    );
    assert.equal(started.error?.code, 'DISPATCH_USED', JSON.stringify(started));
    assert.deepEqual(world.snapshot(), before);
    assert.deepEqual(readdirSync(outside), []);
  });

  test('a revoked receipt without its record write is finished as lost', async (t) => {
    const world = await opened(t);
    const { dispatchId } = await world.ok(world.dispatch(1));
    const thread = { number: 1, dispatchId };
    const unwritten = readFileSync(world.recordPath(), 'utf8');
    await world.ok(world.collect(thread, { threadEnded: true }));
    // The call broke off between the receipt and the record.
    writeFileSync(world.recordPath(), unwritten);
    assert.equal(world.receipt(dispatchId).state, 'revoked');
    assert.equal(world.package(1).state, 'planning');
    assert.equal((await world.ok(world.collect(thread))).result, 'lost');
    assert.equal(world.package(1).state, 'open');
    assert.equal(world.package(1).dispatches[0].result, 'lost');
  });

  test('a damaged or foreign ledger is never collected as planned', async (t) => {
    const world = await opened(t);
    const thread = await world.launched(await world.planThread(1));
    const target = join(world.ledgerDir, thread.runId, 'run.json');
    const good = world.ledger(thread.runId);
    const edited = (edit) => {
      const ledger = structuredClone(good);
      edit(ledger);
      return JSON.stringify(ledger);
    };
    for (const [label, content] of [
      ['damaged', '{ broken'],
      ['other package', edited((ledger) => (ledger.conceptRun.package = 3))],
      [
        'other dispatch',
        edited((ledger) => (ledger.conceptDispatch.dispatchId = 'pd-00000000000000aa')),
      ],
    ]) {
      writeFileSync(target, content);
      const data = await world.ok(world.collect(thread));
      assert.equal(data.result, 'pending', label);
      assert.equal(data.reason, 'ledger-invalid', label);
      assert.equal(world.package(1).plan, null, label);
    }
    assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
    assert.equal(world.package(1).plan, null);
  });

  test('a closed ledger of an ended thread is collected normally', async (t) => {
    const world = await opened(t);
    const thread = await world.planThread(1);
    assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'planned');
  });

  test('planned goes to implementing by an implement dispatch', async (t) => {
    const { world } = await planned(t);
    await world.ok(world.dispatch(1, 'implement'));
    assert.equal(world.package(1).state, 'implementing');
    assert.equal((await world.dispatch(3, 'implement')).error?.code, 'PACKAGE_NOT_READY');
  });

  test('planned is rejected to blocked with a reason and can be planned again', async (t) => {
    const { world } = await planned(t);
    await world.ok(world.observe('package-reject', { package: 1, reason: 'The precheck failed.' }));
    const entry = world.package(1);
    assert.equal(entry.state, 'blocked');
    assert.equal(entry.plan, null);
    assert.match(entry.blocker.summary, /precheck failed/);
    await world.ok(world.observe('run-resume'));
    await world.ok(world.dispatch(1));
    assert.equal(world.package(1).state, 'planning');
    const refused = await world.observe('package-reject', { package: 1, reason: 'Again.' });
    assert.equal(refused.error?.code, 'DISPATCH_UNRESOLVED', JSON.stringify(refused));
  });

  test('a lost implement dispatch returns the package to planned', async (t) => {
    const { world } = await planned(t);
    const { dispatchId } = await world.ok(world.dispatch(1, 'implement'));
    const data = await world.ok(world.collect({ number: 1, dispatchId }, { threadEnded: true }));
    assert.equal(data.result, 'lost');
    assert.equal(world.package(1).state, 'planned');
    assert.ok(world.package(1).plan);
  });
});

// ---------------------------------------------------------------------------------------------
// Context, notes, read and close

test('package-context gives the fixed copy, header lines and every dependency', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.planThread(1);
  await world.ok(world.collect(thread));
  world.editRecord(({ packages }) => {
    packages[0].notes = ['Cache lives in core.'];
    packages[2].state = 'done';
    packages[2].notes = ['Three.'];
  });
  const before = world.snapshot();
  const data = await world.ok(world.run('package-context', { package: 4, language: 'en' }));
  assert.equal(data.package, 4);
  assert.equal(data.conceptPath, join(world.runDir(), 'concept.md'));
  assert.deepEqual(data.headerLines, [
    `**Concept package:** ${CONCEPT}#4`,
    `**Base branch:** ${BRANCH}`,
  ]);
  assert.deepEqual(data.dependencies, [
    { package: 1, direct: false, planPath: thread.planPath, notes: ['Cache lives in core.'] },
    { package: 2, direct: true, planPath: null, notes: [] },
  ]);
  assert.deepEqual(data.otherFinishedPackages, [{ package: 3, planPath: null, notes: ['Three.'] }]);
  assert.equal(data.notesNotice, THREAD_DATA_NOTICE);
  assert.equal(data.rework, null);
  const german = await world.ok(world.run('package-context', { package: 1, language: 'de' }));
  assert.equal(german.headerLines[1], `**Basisbranch:** ${BRANCH}`);
  assert.deepEqual(german.dependencies, []);
  assert.deepEqual(world.snapshot(), before, 'the context only reads');

  writeFileSync(join(world.runDir(), 'concept.md'), 'changed');
  const changed = await world.run('package-context', { package: 4, language: 'en' });
  assert.equal(changed.error?.code, 'CONCEPT_COPY_INVALID', JSON.stringify(changed));
});

test('close closes an unresolved run, removes the claim and keeps the record readable', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  await world.ok(world.dispatch(1));
  await world.ok(world.observe('close'));
  assert.deepEqual(world.claimFiles(), []);
  const read = await world.ok(world.run('run-read'));
  assert.equal(read.run.status, 'closed');
  assert.equal(read.run.packages[0].dispatches[0].result, null);
  assert.equal((await world.dispatch(3)).error?.code, 'RUN_NOT_OPEN');
  assert.equal(
    (await world.run('package-context', { package: 1, language: 'en' })).error?.code,
    'RUN_NOT_OPEN',
  );
  await world.ok(world.observe('close'));
});

test('a run ID with path characters and unknown input keys are refused', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  for (const overrides of [{ conceptRunId: '../escape' }, { extra: 1 }]) {
    const refused = await world.run('run-read', overrides);
    assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
    assert.equal(exitCodeFor(refused), 2);
  }
});

test('the CLI writes one envelope and reads ledgers for package-collect', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.planThread(1);
  const lines = [];
  const exits = [];
  const io = (input) => ({
    input,
    stdout: { write: (line) => lines.push(line) },
    stderr: { write: () => {} },
    setExitCode: (code) => exits.push(code),
    deps: { now: () => world.clock },
  });
  await main(
    ['package-collect'],
    io({
      runtimeRoot: world.repo,
      cwd: world.repo,
      conceptRunId: world.conceptRunId,
      threadId: OBSERVER,
      package: 1,
      dispatchId: thread.dispatchId,
    }),
  );
  assert.equal(JSON.parse(lines[0]).data.result, 'planned', lines[0]);
  await main(['nope'], io({}));
  assert.equal(lines.length, 2);
  assert.deepEqual(exits, [2]);
});

// ---------------------------------------------------------------------------------------------
// Thread waiter

const BROKEN = '{ broken';
const MINUTE = 60 * 1000;
// Sleeps of one minute of readings: reading n + 1 follows sleep n, 30 seconds later each.
const readingsPerMinute = MINUTE / WAIT_POLL_MS;

// Runs a waiter on an injected clock. `steps[n]` changes the world during the n-th sleep. Between two
// steps, and up to the end, the runtime directory stays byte-identical.
async function waitFor(world, dispatchId, { limitMinutes = 60, steps = {}, deps = {} } = {}) {
  const started = world.clock;
  const sleeps = [];
  let expected = world.snapshot();
  const envelope = await world.run(
    'thread-wait',
    { dispatchId, limitMinutes },
    {
      sleep: async (ms) => {
        sleeps.push(ms);
        assert.ok(sleeps.length <= 300, 'the waiter passed every limit');
        assert.deepEqual(world.snapshot(), expected, 'the waiter wrote');
        world.clock += ms;
        await steps[sleeps.length]?.();
        expected = world.snapshot();
      },
      ...deps,
    },
  );
  assert.deepEqual(world.snapshot(), expected, 'the waiter wrote');
  return { envelope, data: envelope.data, sleeps, elapsed: world.clock - started };
}

async function waiterWorld(t) {
  const world = await createWorld(t);
  await world.openRun();
  return world;
}

async function launchedThread(t) {
  const world = await waiterWorld(t);
  const thread = await world.launched(await world.startThread(1));
  return { world, thread };
}

// A dispatch whose thread never ran `run-init`, so it has no receipt.
async function silentDispatch(t) {
  const world = await waiterWorld(t);
  const { dispatchId } = await world.ok(world.dispatch(1));
  return { world, thread: { number: 1, dispatchId } };
}

const ledgerPath = (world, thread) => join(world.ledgerDir, thread.runId, 'run.json');
const waitOf = (world, thread, kind, minutes) =>
  world.ok(world.autopilot('wait-record', { cwd: world.repo, runId: thread.runId, kind, minutes }));
// Damages a file and returns its repair.
function damage(target) {
  const content = readFileSync(target, 'utf8');
  writeFileSync(target, BROKEN);
  return () => writeFileSync(target, content);
}

test('the waiter constants bound its interval, limit, start time and bad readings', () => {
  assert.deepEqual(
    [WAIT_POLL_MS, MAX_WAIT_LIMIT_MINUTES, NOT_STARTED_MS, MAX_BAD_READINGS],
    [30_000, 110, 15 * MINUTE, 3],
  );
});

describe('thread-wait result', () => {
  const identity = (world, thread) => ({
    conceptRunId: world.conceptRunId,
    package: 1,
    dispatchId: thread.dispatchId,
  });

  test('run-closed once the concept run is closed', async (t) => {
    const { world, thread } = await launchedThread(t);
    const { data } = await waitFor(world, thread.dispatchId, {
      steps: { 2: () => world.ok(world.observe('close')) },
    });
    assert.deepEqual(data, { ...identity(world, thread), result: 'run-closed' });
  });

  for (const [label, dispatchResult, settle] of [
    [
      'a collected plan',
      'planned',
      async (world, thread) => {
        const plan = world.writePlan(thread);
        await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
        await world.ok(world.close(thread.runId, 'package-planned'));
        await world.ok(world.collect(thread));
      },
    ],
    [
      'a blocked plan',
      'blocked',
      async (world, thread) => {
        await world.ok(world.close(thread.runId, 'no-pull-request'));
        await world.ok(world.collect(thread));
      },
    ],
    [
      'a dispatch given up',
      'lost',
      (world, thread) => world.ok(world.collect(thread, { threadEnded: true })),
    ],
  ]) {
    test(`resolved with ${dispatchResult} for ${label}`, async (t) => {
      const { world, thread } = await launchedThread(t);
      const { data } = await waitFor(world, thread.dispatchId, {
        steps: { 1: () => settle(world, thread) },
      });
      assert.deepEqual(data, { ...identity(world, thread), result: 'resolved', dispatchResult });
    });
  }

  test('resolved as lost for a revoked receipt whose record write is missing', async (t) => {
    const { world, thread } = await silentDispatch(t);
    const unwritten = readFileSync(world.recordPath(), 'utf8');
    await world.ok(world.collect(thread, { threadEnded: true }));
    writeFileSync(world.recordPath(), unwritten);
    const { data, sleeps } = await waitFor(world, thread.dispatchId);
    assert.deepEqual([data.result, data.dispatchResult], ['resolved', 'lost']);
    assert.deepEqual(sleeps, []);
  });

  test('closed with the outcome of a thread that made no commit', async (t) => {
    const { world, thread } = await launchedThread(t);
    const head = git(thread.checkout, 'rev-parse', 'HEAD');
    const { data, elapsed } = await waitFor(world, thread.dispatchId, {
      steps: {
        3: async () => {
          const plan = world.writePlan(thread);
          await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
          await world.ok(world.close(thread.runId, 'package-planned'));
        },
      },
    });
    assert.deepEqual(data, {
      ...identity(world, thread),
      result: 'closed',
      outcome: 'package-planned',
      blocker: null,
      waitingFor: null,
    });
    assert.equal(git(thread.checkout, 'rev-parse', 'HEAD'), head);
    assert.equal(elapsed, 3 * WAIT_POLL_MS);
  });

  test('closed with the blocker of a blocked thread', async (t) => {
    const { world, thread } = await launchedThread(t);
    await world.ok(
      world.autopilot('blocker-record', {
        cwd: world.repo,
        runId: thread.runId,
        kind: 'validation-red',
        summary: 'The suite stayed red.',
        site: 'S-GBLD',
      }),
    );
    await world.ok(world.close(thread.runId, 'no-pull-request'));
    const { data } = await waitFor(world, thread.dispatchId);
    assert.equal(data.result, 'closed');
    assert.equal(data.outcome, 'no-pull-request');
    assert.equal(data.blocker.kind, 'validation-red');
    assert.equal(data.waitingFor, null);
  });

  test('closed with waitingFor of a thread that ran out of capacity', async (t) => {
    const { world, thread } = await launchedThread(t);
    await waitOf(world, thread, 'capacity', 30);
    const { data } = await waitFor(world, thread.dispatchId, {
      steps: {
        1: () => world.ok(world.close(thread.runId, 'no-pull-request', { waitingFor: 'capacity' })),
      },
    });
    assert.deepEqual(
      [data.result, data.outcome, data.blocker, data.waitingFor],
      ['closed', 'no-pull-request', null, 'capacity'],
    );
  });

  for (const [unreadable, label, spoil] of [
    ['record', 'a damaged record', (world) => writeFileSync(world.recordPath(), BROKEN)],
    [
      'receipt',
      'a damaged receipt',
      (world, thread) => writeFileSync(world.receiptPath(thread.dispatchId), BROKEN),
    ],
    [
      'ledger',
      'a damaged ledger',
      (world, thread) => writeFileSync(ledgerPath(world, thread), BROKEN),
    ],
    [
      'ledger',
      'a used receipt without a ledger',
      (world, thread) => rmSync(join(world.ledgerDir, thread.runId), { recursive: true }),
    ],
  ]) {
    test(`invalid after three readings of ${label}`, async (t) => {
      const { world, thread } = await launchedThread(t);
      const { data, sleeps } = await waitFor(world, thread.dispatchId, {
        steps: { 1: () => spoil(world, thread) },
      });
      assert.deepEqual(data, { ...identity(world, thread), result: 'invalid', unreadable });
      // The reading after the first sleep is the first bad one.
      assert.equal(sleeps.length, MAX_BAD_READINGS);
    });
  }

  test('one bad reading, or two, a good one and two more, do not end the waiter', async (t) => {
    for (const target of ['record', 'receipt', 'ledger']) {
      const { world, thread } = await launchedThread(t);
      const path = {
        record: world.recordPath(),
        receipt: world.receiptPath(thread.dispatchId),
        ledger: ledgerPath(world, thread),
      }[target];
      let repair;
      const { data, sleeps } = await waitFor(world, thread.dispatchId, {
        steps: {
          1: () => (repair = damage(path)),
          2: () => repair(),
          3: () => (repair = damage(path)),
          5: () => repair(),
          6: () => (repair = damage(path)),
          8: () => repair(),
          9: () => world.ok(world.close(thread.runId, 'no-pull-request')),
        },
      });
      assert.equal(data.result, 'closed', target);
      assert.equal(sleeps.length, 9, target);
    }
  });

  // A runner that, while `broken` is true, answers as `process-runner.mjs` does for a Git call that
  // cannot be started: no status, no output and the `error`.
  function flakyRunner(world) {
    const real = world.deps().runner;
    const flaky = { broken: false, failed: 0 };
    flaky.runner = (...args) => {
      if (!flaky.broken) return real(...args);
      flaky.failed += 1;
      const error = Object.assign(new Error('spawn git EAGAIN'), { code: 'EAGAIN' });
      return { status: null, stdout: '', stderr: '', error };
    };
    return flaky;
  }

  test('a Git call that fails once after the first reading does not end the waiter', async (t) => {
    const { world, thread } = await launchedThread(t);
    const flaky = flakyRunner(world);
    const { envelope, sleeps } = await waitFor(world, thread.dispatchId, {
      deps: { runner: flaky.runner },
      steps: {
        1: () => (flaky.broken = true),
        2: () => (flaky.broken = false),
        3: () => world.ok(world.close(thread.runId, 'no-pull-request')),
      },
    });
    assert.ok(flaky.failed > 0, 'a reading failed');
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    assert.equal(envelope.data.result, 'closed');
    assert.equal(sleeps.length, 3);
  });

  test('Git calls that fail in three readings in a row end the waiter as invalid', async (t) => {
    const { world, thread } = await launchedThread(t);
    const flaky = flakyRunner(world);
    const { envelope, sleeps } = await waitFor(world, thread.dispatchId, {
      deps: { runner: flaky.runner },
      steps: { 1: () => (flaky.broken = true) },
    });
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    assert.deepEqual(envelope.data, {
      ...identity(world, thread),
      result: 'invalid',
      unreadable: 'record',
    });
    assert.equal(sleeps.length, MAX_BAD_READINGS);
  });

  test('not-started when no receipt exists 15 minutes after the start', async (t) => {
    const { world, thread } = await silentDispatch(t);
    const { data, elapsed } = await waitFor(world, thread.dispatchId);
    assert.deepEqual(data, { ...identity(world, thread), result: 'not-started' });
    assert.equal(elapsed, NOT_STARTED_MS);
  });

  test('a thread that starts just before the 15 minutes is no not-started', async (t) => {
    const { world, thread } = await silentDispatch(t);
    const late = NOT_STARTED_MS / WAIT_POLL_MS - 1;
    const { data } = await waitFor(world, thread.dispatchId, {
      limitMinutes: 20,
      steps: {
        [late]: () =>
          world.ok(
            world.autopilot(
              'run-init',
              world.initInput({ checkout: world.worktree(), dispatchId: thread.dispatchId }),
            ),
          ),
      },
    });
    assert.equal(data.result, 'limit');
  });

  test('limit with no wait, a current wait or an overdue wait', async (t) => {
    for (const [label, minutes, limitMinutes, overdue, endsAfter = limitMinutes] of [
      ['no wait', null, 2, null],
      ['current wait', 30, 2, false],
      // The wait of one minute ends after eleven minutes with its reserve.
      ['at its end', 1, 11, false],
      // The first reading after the end ends the waiter, before its limit.
      ['overdue', 1, 12, true, 11.5],
    ]) {
      const { world, thread } = await launchedThread(t);
      const recorded = minutes === null ? null : await waitOf(world, thread, 'gate', minutes);
      const { data, elapsed } = await waitFor(world, thread.dispatchId, { limitMinutes });
      assert.deepEqual(
        data,
        {
          ...identity(world, thread),
          result: 'limit',
          wait: recorded === null ? null : { ...recorded.wait, overdue },
        },
        label,
      );
      assert.equal(elapsed, endsAfter * MINUTE, label);
    }
  });

  test('a wait recorded after the waiter started ends it once the wait is over', async (t) => {
    const { world, thread } = await launchedThread(t);
    let recorded;
    const { data, elapsed } = await waitFor(world, thread.dispatchId, {
      // Recorded after one minute, over after twelve; the next reading is half a minute later.
      steps: { 2: async () => (recorded = await waitOf(world, thread, 'gate', 1)) },
    });
    assert.deepEqual([data.result, data.wait], ['limit', { ...recorded.wait, overdue: true }]);
    assert.equal(elapsed, 12.5 * MINUTE);
  });

  test('a wait that is over at the first reading runs to the limit', async (t) => {
    const { world, thread } = await launchedThread(t);
    await waitOf(world, thread, 'gate', 1);
    world.clock += 12 * MINUTE;
    const { data, elapsed } = await waitFor(world, thread.dispatchId, { limitMinutes: 2 });
    assert.deepEqual([data.result, data.wait.overdue, elapsed], ['limit', true, 2 * MINUTE]);
  });

  test('a renewed wait ends the waiter only at its new end', async (t) => {
    const { world, thread } = await launchedThread(t);
    await waitOf(world, thread, 'gate', 1);
    const { data, elapsed } = await waitFor(world, thread.dispatchId, {
      limitMinutes: 30,
      // Renewed after one minute, so it is over after fourteen instead of eleven.
      steps: { 2: () => waitOf(world, thread, 'gate', 3) },
    });
    assert.deepEqual([data.result, data.wait.overdue], ['limit', true]);
    assert.equal(elapsed, 14.5 * MINUTE);
  });

  test('a cleared wait does not end the waiter early', async (t) => {
    const { world, thread } = await launchedThread(t);
    await waitOf(world, thread, 'gate', 1);
    const { data, elapsed } = await waitFor(world, thread.dispatchId, {
      limitMinutes: 15,
      steps: {
        2: () =>
          world.ok(
            world.autopilot('wait-record', { cwd: world.repo, runId: thread.runId, kind: 'none' }),
          ),
      },
    });
    assert.deepEqual([data.result, data.wait, elapsed], ['limit', null, 15 * MINUTE]);
  });

  test('limit with no wait for a short limit on a thread that has not started', async (t) => {
    const { world, thread } = await silentDispatch(t);
    const { data } = await waitFor(world, thread.dispatchId, { limitMinutes: 14 });
    assert.deepEqual([data.result, data.wait], ['limit', null]);
  });

  test('the last sleep ends at the limit', async (t) => {
    const { world, thread } = await launchedThread(t);
    const { data, sleeps } = await waitFor(world, thread.dispatchId, {
      limitMinutes: 1,
      // A slow reading: 15 seconds pass besides the first sleep.
      steps: { 1: () => (world.clock += 15_000) },
    });
    assert.equal(data.result, 'limit');
    assert.deepEqual(sleeps, [WAIT_POLL_MS, 15_000]);
  });

  test('the limit is a whole number of minutes from 1 to 110', async (t) => {
    const { world, thread } = await launchedThread(t);
    const longest = await waitFor(world, thread.dispatchId, { limitMinutes: 110 });
    assert.equal(longest.data.result, 'limit');
    assert.equal(longest.elapsed, 110 * MINUTE);
    for (const limitMinutes of [0, 111, 1.5, -1, '10', undefined]) {
      const refused = await world.run('thread-wait', {
        dispatchId: thread.dispatchId,
        ...(limitMinutes === undefined ? {} : { limitMinutes }),
      });
      assert.equal(refused.error?.code, 'INVALID_INPUT', String(limitMinutes));
      assert.equal(exitCodeFor(refused), 2);
    }
  });
});

// Invariant: when several results hold at one reading, the first row of the result table wins:
// run-closed, resolved, closed, invalid, not-started, limit.
describe('thread-wait precedence', () => {
  const closeRun = (world) => world.ok(world.observe('close'));
  const closeLedger = (world, thread) => world.ok(world.close(thread.runId, 'no-pull-request'));
  const collectBlocked = async (world, thread) => {
    await closeLedger(world, thread);
    await world.ok(world.collect(thread));
  };
  const spoilReceipt = (world, thread) =>
    writeFileSync(world.receiptPath(thread.dispatchId), BROKEN);
  const lastReading = readingsPerMinute;

  async function resultOf(world, thread, options) {
    const { data, sleeps } = await waitFor(world, thread.dispatchId, options);
    return { result: data.result, unreadable: data.unreadable, sleeps: sleeps.length };
  }

  for (const [label, expected, arrange] of [
    [
      'run-closed over resolved',
      'run-closed',
      async (world, thread) => {
        await collectBlocked(world, thread);
        await closeRun(world);
      },
    ],
    [
      'run-closed over closed',
      'run-closed',
      async (world, thread) => {
        await closeLedger(world, thread);
        await closeRun(world);
      },
    ],
    [
      'run-closed over invalid',
      'run-closed',
      async (world, thread) => {
        spoilReceipt(world, thread);
        await closeRun(world);
      },
    ],
    ['resolved over closed', 'resolved', (world, thread) => collectBlocked(world, thread)],
    [
      'resolved over invalid',
      'resolved',
      async (world, thread) => {
        await collectBlocked(world, thread);
        spoilReceipt(world, thread);
      },
    ],
    [
      'closed over a damaged record',
      'closed',
      async (world, thread) => {
        await closeLedger(world, thread);
        writeFileSync(world.recordPath(), BROKEN);
      },
    ],
  ]) {
    test(`${label} at the first reading`, async (t) => {
      const { world, thread } = await launchedThread(t);
      await arrange(world, thread);
      const found = await resultOf(world, thread);
      assert.deepEqual([found.result, found.sleeps], [expected, 0]);
    });
  }

  for (const [label, expected, change] of [
    ['run-closed over limit', 'run-closed', (world) => closeRun(world)],
    ['resolved over limit', 'resolved', collectBlocked],
    ['closed over limit', 'closed', closeLedger],
  ]) {
    test(`${label} at the last reading`, async (t) => {
      const { world, thread } = await launchedThread(t);
      const found = await resultOf(world, thread, {
        limitMinutes: 1,
        steps: { [lastReading]: () => change(world, thread) },
      });
      assert.deepEqual([found.result, found.sleeps], [expected, lastReading]);
    });
  }

  test('closed over invalid at the reading that would be the third bad one', async (t) => {
    const { world, thread } = await launchedThread(t);
    let repair;
    const found = await resultOf(world, thread, {
      steps: {
        1: () => (repair = damage(ledgerPath(world, thread))),
        3: async () => {
          repair();
          await closeLedger(world, thread);
        },
      },
    });
    assert.deepEqual([found.result, found.sleeps], ['closed', 3]);
  });

  test('invalid over limit when the third bad reading is the last one', async (t) => {
    const { world, thread } = await launchedThread(t);
    const found = await resultOf(world, thread, {
      limitMinutes: 1,
      // The readings at 0, 30 and 60 seconds are bad: the third one is at the limit.
      deps: {
        readPackageLedger: async () => ({ state: 'invalid' }),
      },
    });
    assert.deepEqual([found.result, found.unreadable], ['invalid', 'ledger']);
  });

  test('invalid over not-started for a damaged record without a receipt', async (t) => {
    const { world, thread } = await silentDispatch(t);
    const found = await resultOf(world, thread, {
      steps: {
        // Three bad readings end at 15 minutes, where the start would be overdue too.
        [NOT_STARTED_MS / WAIT_POLL_MS - 2]: () => writeFileSync(world.recordPath(), BROKEN),
      },
    });
    assert.deepEqual([found.result, found.unreadable], ['invalid', 'record']);
    assert.equal(found.sleeps, NOT_STARTED_MS / WAIT_POLL_MS);
  });

  for (const [label, expected, change] of [
    ['run-closed over not-started', 'run-closed', (world) => closeRun(world)],
    [
      'resolved over not-started',
      'resolved',
      (world, thread) => world.ok(world.collect(thread, { threadEnded: true })),
    ],
    ['not-started over limit', 'not-started', () => {}],
  ]) {
    test(`${label} at 15 minutes`, async (t) => {
      const { world, thread } = await silentDispatch(t);
      const at = NOT_STARTED_MS / WAIT_POLL_MS;
      const found = await resultOf(world, thread, {
        limitMinutes: 15,
        steps: { [at]: () => change(world, thread) },
      });
      assert.deepEqual([found.result, found.sleeps], [expected, at]);
    });
  }
});

test('thread-wait refuses an unknown run or dispatch and a run of another repository', async (t) => {
  const { world, thread } = await launchedThread(t);
  const unknownRun = await world.run('thread-wait', {
    conceptRunId: 'cr-20261228T090000Z-00000000',
    dispatchId: thread.dispatchId,
    limitMinutes: 1,
  });
  assert.equal(unknownRun.error?.code, 'RUN_NOT_OPEN', JSON.stringify(unknownRun));
  assert.equal(exitCodeFor(unknownRun), 1);
  const { envelope, sleeps } = await waitFor(world, 'pd-00000000000000aa');
  assert.equal(envelope.error?.code, 'DISPATCH_INVALID', JSON.stringify(envelope));
  assert.equal(envelope.error.details.reason, 'unknown');
  assert.equal(exitCodeFor(envelope), 1);
  assert.deepEqual(sleeps, []);
  world.editRecord((record) => (record.repository = join(world.container, 'elsewhere')));
  const foreign = await waitFor(world, thread.dispatchId);
  assert.equal(foreign.envelope.error?.code, 'RUN_RECORD_INVALID', JSON.stringify(foreign));
  assert.equal(exitCodeFor(foreign.envelope), 1);
});

test('the CLI ends a waiter with one envelope and exit 0', async (t) => {
  const { world, thread } = await launchedThread(t);
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const lines = [];
  const exits = [];
  await main(['thread-wait'], {
    input: {
      runtimeRoot: world.repo,
      cwd: world.repo,
      conceptRunId: world.conceptRunId,
      dispatchId: thread.dispatchId,
      limitMinutes: 1,
    },
    stdout: { write: (line) => lines.push(line) },
    stderr: { write: () => {} },
    setExitCode: (code) => exits.push(code),
    deps: { now: () => world.clock },
  });
  assert.equal(lines.length, 1);
  assert.equal(JSON.parse(lines[0]).data.result, 'closed', lines[0]);
  assert.ok(exits.every((code) => code === 0));
});

// ---------------------------------------------------------------------------------------------
// Implementation: from the plan commit to the integrated package

const DIGEST = '0'.repeat(64);
const LOCAL_ONLY = { reportPath: '.effective-flow/private.md', findingId: 'S1' };
const openedWorld = waiterWorld;

// A state change as the helper of the integration branch makes it.
const change = (world, edit, threadId = OBSERVER) =>
  changeConceptRun(
    { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId, threadId },
    (run, time) => ({ data: edit(run, time) }),
    world.deps(),
  );
const collectImplementation = async (world, number = 1, options = {}) => {
  const thread = await world.implementThread(number, options);
  return { thread, data: await world.ok(world.collect(thread)) };
};
// The integration of a collected package as a fast-forward of the branch.
async function integrate(world, thread) {
  world.git('update-ref', `refs/remotes/${BRANCH}`, thread.headOid);
  await change(world, (run) => {
    markPackageDone(run, thread.number, thread.headOid);
    recordPushedHead(run, thread.headOid);
  });
}
const report = (world, packages, extra = {}) =>
  world.observe('pull-request-record', {
    pullRequest: 7,
    packages,
    reportSha256: DIGEST,
    ...extra,
  });
const blockLedger = (world, thread, kind, extra) =>
  world.ok(
    world.autopilot('blocker-record', { cwd: world.repo, runId: thread.runId, kind, ...extra }),
  );
const secure = (world, thread) => blockLedger(world, thread, 'security', { localOnly: LOCAL_ONLY });
const stateOf = (world, number = 1) => world.package(number).state;

test('an implementation starts only from the commit that adds the collected plan', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const { plan } = world.package(1);
  const before = world.snapshot();
  const extraFile = (directory) => writeFileSync(join(directory, 'extra.txt'), 'x');
  const otherText = (directory) => writeFileSync(join(directory, plan.path), 'other');
  const onIntegration = world.planCommit(plan);
  for (const [reason, baseCommit] of [
    ['commit-missing', 'a'.repeat(40)],
    ['other-parent', world.integration()],
    ['other-parent', world.planCommit(plan, { onto: onIntegration, edit: extraFile })],
    ['other-change', world.planCommit(plan, { edit: extraFile })],
    ['other-plan', world.planCommit(plan, { edit: otherText })],
  ]) {
    const refused = await world.dispatch(1, 'implement', { baseCommit });
    assert.equal(refused.error?.code, 'BASE_NOT_PLAN_COMMIT', JSON.stringify(refused));
    assert.equal(refused.error.details.reason, reason);
  }
  assert.deepEqual(world.snapshot(), before);
  const first = await world.ok(world.dispatch(1, 'implement', { baseCommit: onIntegration }));
  // An unlaunched dispatch comes back on a repeated call.
  const again = await world.ok(world.dispatch(1, 'implement', { baseCommit: onIntegration }));
  assert.equal(again.dispatchId, first.dispatchId);
  assert.equal(again.repeated, true);
  assert.equal(world.package(1).dispatches.length, 2);
});

test('a finished implementation is collected with its branch, head, plan and notes', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const { thread, data } = await collectImplementation(world, 1, { notes: ['Cache in core.'] });
  const { branch, headOid, archivePath } = thread;
  assert.equal(data.result, 'implemented');
  assert.deepEqual(data.implementation, { branch, headOid, archivePath });
  const entry = world.package(1);
  assert.equal(entry.state, 'implemented');
  assert.deepEqual(entry.implementation, data.implementation);
  assert.deepEqual(entry.notes, ['Cache in core.']);
  const dispatch = entry.dispatches.at(-1);
  assert.deepEqual(
    [dispatch.result, dispatch.autopilotRunId, dispatch.checkout, dispatch.branch],
    ['implemented', thread.runId, thread.checkout, branch],
  );
  assert.deepEqual(world.implementationClaims(), []);

  const before = world.snapshot();
  const again = await world.ok(world.collect(thread));
  assert.deepEqual(again, { ...data, repeated: true });
  assert.deepEqual(world.snapshot(), before);

  const context = await world.ok(world.run('package-context', { package: 2, language: 'en' }));
  assert.deepEqual(context.dependencies, [
    { package: 1, direct: true, planPath: archivePath, notes: ['Cache in core.'] },
  ]);
});

test('package-context names the decisions a person changed, their follow-up plans and unreadable plans', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const { thread } = await collectImplementation(world);
  const context = async () => {
    const data = await world.ok(world.run('package-context', { package: 2, language: 'en' }));
    return [data.changedDecisions, data.followUpPlans, data.unreadablePlans];
  };
  assert.deepEqual(await context(), [[], [], []], 'nothing is integrated yet');
  await integrate(world, thread);
  assert.deepEqual(await context(), [[], [], []]);

  const directory = world.worktree(world.integration());
  const push = () => {
    git(directory, 'add', '.');
    git(directory, 'commit', '-q', '-m', 'change');
    world.git('update-ref', `refs/remotes/${BRANCH}`, git(directory, 'rev-parse', 'HEAD'));
  };
  const planFile = join(directory, thread.archivePath);
  const decision = (id) => ({
    id,
    stage: 'planning',
    question: `Which encoding for ${id}?`,
    choice: { label: 'Plain', score: 8 },
    reason: 'It is the default.',
    options: [{ label: 'Marked', score: 5 }],
    needsUserDecision: null,
  });
  const { lines } = renderDecisionRecord([decision('1-D1'), decision('1-D2')], 'en');
  // The fixture recorded that no decision was made; this record takes its place.
  const [head] = readFileSync(planFile, 'utf8').split('## Build completion');
  writeFileSync(planFile, `${head}## Build completion\n\n${lines.join('\n')}\n`);
  const change = (id, followUpPlan) =>
    world.ok(
      decisions(
        'change',
        {
          cwd: directory,
          planPath: thread.archivePath,
          id,
          choice: 'Marked',
          reason: 'A consumer needs it.',
          ...(followUpPlan === undefined ? {} : { followUpPlan }),
        },
        world.deps(),
      ),
    );
  const followUpPlan = `${PLAN_DIR}/archive/2026-12-23-follow-up.md`;
  writeFileSync(
    join(directory, followUpPlan),
    `# Follow-up\n\n**Plan status:** Implemented\n**Concept package:** ${CONCEPT}#1\n`,
  );
  await change('1-D1', followUpPlan);
  await change('1-D2');
  push();
  const changed = (id, plan) => ({
    id,
    question: `Which encoding for ${id}?`,
    from: 'Plain',
    to: 'Marked',
    date: '2026-12-28',
    reason: 'A consumer needs it.',
    followUpPlan: plan,
    planPath: thread.archivePath,
  });
  const expected = [changed('1-D1', followUpPlan), changed('1-D2', null)];
  const before = world.snapshot();
  assert.deepEqual(await context(), [expected, [followUpPlan], []]);
  assert.deepEqual(world.snapshot(), before, 'the context only reads');

  // A plan that cannot be read may hold more changes, and a named follow-up plan may be missing.
  const damaged = `${PLAN_DIR}/archive/2026-12-24-damaged.md`;
  writeFileSync(
    join(directory, damaged),
    readFileSync(planFile, 'utf8').replace('- **Stage:** Planning', 'Nonsense'),
  );
  rmSync(join(directory, followUpPlan));
  push();
  const [decided, followUps, unreadable] = await context();
  assert.deepEqual(decided, expected);
  assert.deepEqual(followUps, [followUpPlan]);
  assert.deepEqual(
    unreadable.map(({ path }) => path),
    [damaged, followUpPlan],
  );
  assert.ok(unreadable[0].line > 0);

  world.git('update-ref', '-d', `refs/remotes/${BRANCH}`);
  const missing = await world.run('package-context', { package: 2, language: 'en' });
  assert.equal(missing.error?.code, 'BASE_NOT_FOUND', JSON.stringify(missing));
});

test('a finished implementation that git contradicts blocks its package', async (t) => {
  const editResult = (world, thread, headOid) => {
    const target = ledgerPath(world, thread);
    const stored = world.ledger(thread.runId);
    stored.packageResult.headOid = headOid;
    writeFileSync(target, JSON.stringify(stored));
  };
  for (const [kind, spoil] of [
    [
      'branch-head-mismatch',
      (_world, { checkout }) => git(checkout, 'commit', '-q', '--allow-empty', '-m', 'late'),
    ],
    ['checkout-invalid', (_world, { checkout }) => writeFileSync(join(checkout, 'x.txt'), 'x')],
    ['checkout-invalid', (_world, { checkout }) => rmSync(checkout, { recursive: true })],
    [
      'no-commit-on-base',
      (world, thread) => {
        git(thread.checkout, 'reset', '-q', '--hard', thread.baseCommit);
        editResult(world, thread, thread.baseCommit);
      },
    ],
    [
      'plan-not-archived',
      (world, thread) => {
        const { checkout, archivePath, planPath } = thread;
        git(checkout, 'mv', archivePath, planPath);
        git(checkout, 'commit', '-q', '-m', 'back');
        editResult(world, thread, git(checkout, 'rev-parse', 'HEAD'));
      },
    ],
  ]) {
    const world = await openedWorld(t);
    await world.plannedPackage(1);
    const thread = await world.implementThread(1);
    spoil(world, thread);
    const data = await world.ok(world.collect(thread));
    assert.deepEqual([data.result, data.blocker.kind], ['blocked', kind]);
    assert.equal(stateOf(world), 'blocked');
    assert.equal(world.package(1).implementation, undefined);
  }
});

test('capacity pauses, a blocker blocks and a material change asks for one new plan', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  let thread = await world.startImplementation(1);
  await world.ok(world.close(thread.runId, 'no-pull-request', { waitingFor: 'capacity' }));
  assert.equal((await world.ok(world.collect(thread))).result, 'paused');
  assert.equal(stateOf(world), 'paused');
  assert.equal((await world.dispatch(1, 'implement')).error?.code, 'PACKAGE_NOT_READY');
  const resumed = await world.ok(world.observe('run-resume'));
  assert.deepEqual(resumed.resumed, [{ package: 1, from: 'paused', to: 'planned' }]);

  thread = await world.startImplementation(1);
  await blockLedger(world, thread, 'material-change', { summary: 'The API is gone.' });
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const changed = await world.ok(world.collect(thread));
  assert.deepEqual([changed.result, changed.state], ['rework', 'open']);
  assert.equal(world.package(1).plan, null);
  const { rework } = await world.ok(world.run('package-context', { package: 1, language: 'en' }));
  assert.deepEqual(rework, { notice: THREAD_DATA_NOTICE, reason: 'The API is gone.' });

  await world.plannedPackage(1, { name: '2026-12-28-package-1-again.md' });
  assert.equal(world.package(1).rework, undefined);
  thread = await world.startImplementation(1);
  await blockLedger(world, thread, 'material-change', { summary: 'Gone again.' });
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const second = await world.ok(world.collect(thread));
  assert.deepEqual([second.state, second.blocker.kind], ['blocked', 'rework-limit']);

  // The next start by the user gives the package its attempts back.
  await world.ok(world.observe('run-resume'));
  await world.plannedPackage(1, { name: '2026-12-28-package-1-third.md' });
  thread = await world.startImplementation(1);
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const silent = await world.ok(world.collect(thread));
  assert.deepEqual([silent.result, silent.blocker.kind], ['blocked', 'no-result-recorded']);
});

test('a failed integration returns the package once and then blocks it', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  await collectImplementation(world);
  for (let call = 0; call < 2; call += 1) {
    await change(world, (run) => returnPackage(run, 1, 'It conflicts with package 3.'));
    assert.equal(stateOf(world), 'planned', 'a repeated call uses no second attempt');
  }
  const { dispatchId, baseCommit } = await world.ok(world.dispatch(1, 'implement'));
  const cwd = world.worktree(baseCommit);
  const checked = await world.ok(world.run('dispatch-check', { cwd, package: 1, dispatchId }));
  assert.deepEqual(checked.rework, {
    notice: THREAD_DATA_NOTICE,
    reason: 'It conflicts with package 3.',
  });
  assert.equal(checked.planPath, world.package(1).plan.path);
  await world.ok(world.collect({ number: 1, dispatchId }, { threadEnded: true }));
  await collectImplementation(world);
  await change(world, (run) => returnPackage(run, 1, 'Red again.'));
  assert.deepEqual(world.package(1).blocker, { kind: 'rework-limit', summary: 'Red again.' });
});

test('three lost dispatches of a stage block the package until the run is resumed', async (t) => {
  const world = await openedWorld(t);
  const lose = async (reason) => {
    const { dispatchId } = await world.ok(world.dispatch(1));
    const extra = { threadEnded: true, ...(reason === undefined ? {} : { reason }) };
    return world.ok(world.collect({ number: 1, dispatchId }, extra));
  };
  for (let count = 1; count < MAX_STAGE_DISPATCHES; count += 1) {
    assert.equal((await lose()).state, 'open');
  }
  const last = await lose('The provider was down.');
  assert.deepEqual([last.result, last.state], ['lost', 'blocked']);
  assert.equal(last.blocker.kind, 'dispatch-limit');
  assert.match(last.blocker.summary, /The provider was down/);
  assert.equal(world.package(1).dispatches.at(-1).reason, 'The provider was down.');
  await world.ok(world.observe('run-resume'));
  assert.equal((await lose()).state, 'open');
});

// ---------------------------------------------------------------------------------------------
// Dead threads

// Every point at which an implementation thread can die, with what its collection must leave.
const DEATHS = [
  [
    'after the claim, before the receipt',
    (world, thread) => {
      rmSync(world.receiptPath(thread.dispatchId));
      rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
    },
    { recent: true, reason: /never used/ },
  ],
  [
    'after the receipt, before the ledger',
    (world, thread) => rmSync(join(world.ledgerDir, thread.runId), { recursive: true }),
    { reason: /without closing/ },
  ],
  ['with an open ledger', () => {}, { ledger: true, reason: /without closing/ }],
  [
    'with an open ledger and a damaged receipt',
    (world, thread) => writeFileSync(world.receiptPath(thread.dispatchId), BROKEN),
    { ledger: true, reason: /receipt is damaged/ },
  ],
];

for (const [label, die, { recent = false, ledger = false, reason }] of DEATHS) {
  test(`a thread that died ${label} gives its claim and dispatch back`, async (t) => {
    const world = await openedWorld(t);
    await world.plannedPackage(1);
    const thread = await world.launched(await world.startImplementation(1));
    die(world, thread);
    const alive = world.snapshot();
    await world.collect(thread);
    assert.deepEqual(world.snapshot(), alive, 'without proof nothing is released');
    assert.equal(world.implementationClaims().length, 1);
    if (recent) {
      const early = await world.ok(world.collect(thread, { threadEnded: true }));
      assert.deepEqual([early.result, early.reason], ['pending', 'claim-recent']);
      assert.equal(world.implementationClaims().length, 1);
      world.clock += 61_000;
    }
    const lost = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual([lost.result, lost.state], ['lost', 'planned']);
    assert.match(world.package(1).dispatches.at(-1).reason, reason);
    assert.deepEqual(world.implementationClaims(), []);
    if (ledger) {
      const { status, outcome } = world.ledger(thread.runId);
      assert.deepEqual([status, outcome], ['closed', 'package-lost']);
    }
    // The package is free for its next thread.
    await world.startImplementation(1);
  });
}

test('a claim left behind a closed ledger is released with the result', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const thread = await world.deliverImplementation(await world.startImplementation(1));
  await world.ok(world.recordResult(thread));
  const claims = join(world.state, 'implementation-claims');
  const kept = join(world.container, 'claims');
  cpSync(claims, kept, { recursive: true });
  await world.ok(world.close(thread.runId, 'package-implemented'));
  cpSync(kept, claims, { recursive: true });
  assert.equal(world.implementationClaims().length, 1);
  assert.equal((await world.ok(world.collect(thread))).result, 'implemented');
  assert.deepEqual(world.implementationClaims(), []);
});

test('the claim of a run that is not this dispatch stays', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const { path: planPath, sha256: planSha256 } = world.package(1).plan;
  const { dispatchId } = await world.ok(world.dispatch(1, 'implement'));
  const { runId } = await world.ok(
    world.autopilot('run-init', {
      cwd: world.repo,
      source: { kind: 'plan', planPath, planSha256, repository: REPOSITORY },
      visibility: 'private',
      language: 'en',
    }),
  );
  world.clock += 61_000;
  const lost = await world.ok(world.collect({ number: 1, dispatchId }, { threadEnded: true }));
  assert.equal(lost.result, 'lost');
  assert.equal(world.implementationClaims().length, 1);
  assert.equal(world.ledger(runId).status, 'open');
});

test('a current wait refuses the proof that a thread ended', async (t) => {
  const { world, thread } = await launchedThread(t);
  await waitOf(world, thread, 'gate', 30);
  const before = world.snapshot();
  const refused = await world.collect(thread, { threadEnded: true });
  assert.equal(refused.error?.code, 'WAIT_CURRENT', JSON.stringify(refused));
  assert.equal(refused.error.details.wait.kind, 'gate');
  assert.deepEqual(world.snapshot(), before);
  assert.equal((await world.ok(world.collect(thread))).result, 'pending');
  // The recorded wait ends ten minutes after its stated length.
  world.clock += 40 * MINUTE;
  assert.equal((await world.collect(thread, { threadEnded: true })).error?.code, 'WAIT_CURRENT');
  world.clock += 1;
  assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
});

// Invariant: a restarted observer learns the recorded wait, and since when it runs, from the collection.
test('package-collect answers pending with the recorded wait', async (t) => {
  const { world, thread } = await launchedThread(t);
  assert.equal('wait' in (await world.ok(world.collect(thread))), false);
  const { wait } = await waitOf(world, thread, 'gate', 30);
  const current = await world.ok(world.collect(thread));
  assert.deepEqual([current.result, current.wait], ['pending', { ...wait, overdue: false }]);
  world.clock += 40 * MINUTE + 1;
  const over = await world.ok(world.collect(thread));
  assert.deepEqual([over.result, over.wait], ['pending', { ...wait, overdue: true }]);
});

// ---------------------------------------------------------------------------------------------
// Security stop

test('a security finding of a live thread stops the run at once', async (t) => {
  const { world, thread } = await launchedThread(t);
  const third = await world.ok(world.dispatch(3));
  await secure(world, thread);
  const waited = await waitFor(world, thread.dispatchId);
  const { conceptRunId } = world;
  assert.deepEqual(waited.data, {
    conceptRunId,
    package: 1,
    dispatchId: thread.dispatchId,
    result: 'security',
    localOnly: LOCAL_ONLY,
    ledger: 'open',
  });
  const found = await world.ok(world.collect(thread));
  assert.deepEqual(
    [found.result, found.pending, found.localOnly],
    ['security', 'ledger-open', LOCAL_ONLY],
  );
  assert.deepEqual([stateOf(world), world.record().securityStop.package], ['planning', 1]);

  const cwd = world.worktree();
  for (const refused of [
    await world.dispatch(1),
    await world.observe('run-resume'),
    await report(world, []),
    await world.observe('final-check-record', { headOid: world.head, gaps: [] }),
    await world.run('dispatch-check', { cwd, package: 3, dispatchId: third.dispatchId }),
  ]) {
    assert.equal(refused.error?.code, 'SECURITY_STOP', JSON.stringify(refused));
  }
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['finish-security-stop', 1]);
  assert.deepEqual(
    next.openDispatches.map(({ dispatchId }) => dispatchId),
    [thread.dispatchId, third.dispatchId],
  );
  // The stop outlives the end of the thread, with no text of the finding in the record.
  const ended = await world.ok(world.collect(thread, { threadEnded: true }));
  assert.deepEqual([ended.result, ended.state], ['security', 'blocked']);
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
  assert.equal(world.package(1).blocker.kind, 'security');
  assert.deepEqual((await world.ok(world.collect(thread))).localOnly, LOCAL_ONLY);
});

test('a security finding wins over a later blocker, a result and a dead thread', async (t) => {
  for (const [label, end] of [
    [
      'later blocker',
      async (world, thread) => {
        await blockLedger(world, thread, 'validation-red', { summary: 'Red.', site: 'S-GBLD' });
        await world.ok(world.close(thread.runId, 'no-pull-request'));
      },
    ],
    [
      'waiting for capacity',
      (world, thread) =>
        world.ok(world.close(thread.runId, 'no-pull-request', { waitingFor: 'capacity' })),
    ],
    ['dead thread', async () => {}],
    [
      'damaged receipt',
      (world, thread) => writeFileSync(world.receiptPath(thread.dispatchId), BROKEN),
    ],
  ]) {
    const world = await openedWorld(t);
    await world.plannedPackage(1);
    const thread = await world.launched(await world.startImplementation(1));
    await secure(world, thread);
    await end(world, thread);
    const data = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual([data.result, data.localOnly], ['security', LOCAL_ONLY], label);
    assert.deepEqual([stateOf(world), world.package(1).blocker.kind], ['blocked', 'security']);
    assert.deepEqual(world.record().securityStop.localOnly, LOCAL_ONLY, label);
    assert.deepEqual(world.implementationClaims(), [], label);
    assert.equal((await world.next()).action, 'finish-security-stop', label);
  }
});

test('the waiter reports a security finding before the end of the run or its result', async (t) => {
  for (const end of [
    (world) => world.ok(world.observe('close')),
    (world, thread) => world.ok(world.collect(thread)),
  ]) {
    const { world, thread } = await launchedThread(t);
    await secure(world, thread);
    await world.ok(world.close(thread.runId, 'no-pull-request'));
    await end(world, thread);
    const { data } = await waitFor(world, thread.dispatchId);
    assert.deepEqual(
      [data.result, data.localOnly, data.ledger],
      ['security', LOCAL_ONLY, 'closed'],
    );
  }
});

test('security-stop records the first finding once', async (t) => {
  const world = await openedWorld(t);
  const stop = (extra) => world.ok(world.observe('security-stop', extra));
  const { securityStop } = await stop({ package: 3, localOnly: LOCAL_ONLY });
  assert.deepEqual([securityStop.package, securityStop.localOnly], [3, LOCAL_ONLY]);
  assert.deepEqual((await stop({ package: 1 })).securityStop, securityStop);
  const refused = await world.observe('security-stop', { package: 9 });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
});

// Invariant: the stop is recorded before its local report exists and gets the reference later, once.
test('a security stop without a local report gets its reference later', async (t) => {
  const world = await openedWorld(t);
  const stop = async (extra) =>
    (await world.ok(world.observe('security-stop', extra))).securityStop.localOnly;
  assert.equal(await stop({ package: 3 }), null);
  assert.equal(await stop({ package: 1, localOnly: LOCAL_ONLY }), null, 'another finding');
  assert.deepEqual(await stop({ package: 3, localOnly: LOCAL_ONLY }), LOCAL_ONLY);
  const other = { ...LOCAL_ONLY, findingId: 'S2' };
  assert.deepEqual(await stop({ package: 3, localOnly: other }), LOCAL_ONLY);
  assert.deepEqual(world.record().securityStop.localOnly, LOCAL_ONLY);
});

// ---------------------------------------------------------------------------------------------
// Next step

test('run-next leads one package from its plan to the pull request, and writes nothing', async (t) => {
  const world = await openedWorld(t);
  const next = async (expected) => {
    const before = world.snapshot();
    const data = await world.next();
    assert.deepEqual(await world.next(), data, 'the same record gives the same step');
    assert.deepEqual(world.snapshot(), before);
    for (const [key, value] of Object.entries(expected)) assert.deepEqual(data[key], value, key);
    return data;
  };
  const empty = { skipped: [], waiting: [], queued: [], blocked: [], notStarted: [] };
  await next({ action: 'plan', package: 1, ...empty });
  // Only the line of package 1 is under way here; `concept-run-parallel` covers several packages.
  await change(world, (run) => blockPackage(run, 3, { kind: 'floor', summary: 'No.' }));
  const planning = await world.startThread(1);
  const launched = { dispatchId: planning.dispatchId, launchedThreadId: 'thread-package' };
  await next({ action: 'wait', stage: 'plan', threadId: null, dispatchId: planning.dispatchId });
  await world.ok(world.observe('dispatch-launched', launched));
  const waiting = await next({ action: 'wait', threadId: 'thread-package' });
  assert.match(waiting.controlLine, new RegExp(`#1 ${planning.dispatchId}$`));
  assert.equal(waiting.message, launchMessage(waiting.controlLine));
  const plan = world.writePlan(planning);
  await world.ok(world.autopilot('package-plan-record', world.recordInput(planning, plan)));
  await world.ok(world.close(planning.runId, 'package-planned'));
  await world.ok(world.collect(planning));
  await next({ action: 'approve', package: 1, approval: 'absent' });
  await world.ok(world.approvePlan(1));
  await next({ action: 'implement', package: 1, plan: world.package(1).plan });
  const { thread } = await collectImplementation(world);
  const { branch, headOid } = thread;
  await next({ action: 'integrate', package: 1, branch, headOid, pullRequest: null });
  await integrate(world, thread);
  await next({ action: 'pull-request', reason: 'package-done', packages: [1], pullRequest: null });
  await world.ok(report(world, [1]));
  await next({ action: 'plan', package: 2 });
});

const PLAN = {
  checkout: '/nowhere',
  path: `${PLAN_DIR}/2026-12-28-stored.md`,
  sha256: DIGEST,
  verdict: 'within-concept',
  reason: 'Fits.',
};
const IMPLEMENTATION = {
  branch: 'package-1',
  headOid: 'b'.repeat(40),
  archivePath: `${PLAN_DIR}/archive/2026-12-28-stored.md`,
};
const TIME = '2026-12-28T09:00:00.000Z';
// Sets package states directly; the steps that lead there have their own tests.
function setStates(world, states, facts = {}) {
  world.editRecord((record) => {
    for (const entry of record.packages) {
      const state = states[entry.number] ?? 'open';
      entry.state = state === 'waiting' ? 'implemented' : state;
      if (['open', 'blocked'].includes(state)) entry.plan = null;
      else entry.plan = { ...PLAN, path: PLAN.path.replace('stored', `stored-${entry.number}`) };
      entry.blocker = state === 'blocked' ? { kind: 'floor', summary: 'No.' } : null;
      if (['implemented', 'waiting', 'done'].includes(state)) entry.implementation = IMPLEMENTATION;
      if (state === 'waiting') entry.waiting = TIME;
    }
    Object.assign(record, facts);
  });
}
const reportOf = (packages, extra = {}) => ({
  pullRequest: 7,
  pullRequestReport: {
    packages,
    plans: [],
    sha256: DIGEST,
    edited: false,
    finalCheck: null,
    time: TIME,
    ...extra,
  },
});

// Invariant: an integration without test capacity keeps the finished implementation, holds back only its
// dependents, and goes on at the next start alone.
test('package-wait keeps the implementation until the next start', async (t) => {
  const world = await openedWorld(t);
  world.editRecord(({ packages }) => {
    Object.assign(packages[0], { state: 'implemented', implementation: IMPLEMENTATION });
  });
  const waiting = await world.ok(world.observe('package-wait', { package: 1 }));
  assert.equal(waiting.state, 'implemented');
  const before = world.record();
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.deepEqual(world.record(), before);
  assert.equal((await world.ok(world.run('run-next'))).action, 'plan');
  await world.ok(world.observe('run-resume'));
  const next = await world.ok(world.run('run-next'));
  assert.deepEqual([next.action, next.package, next.headOid], ['integrate', 1, 'b'.repeat(40)]);
  const refused = await world.observe('package-wait', { package: 3 });
  assert.equal(refused.error?.code, 'PACKAGE_NOT_READY');
});

test('run-next over branches, blocked, paused and waiting packages', async (t) => {
  const world = await openedWorld(t);
  const both = (by) => [
    { package: 2, ...by },
    { package: 4, ...by },
  ];
  for (const [label, states, facts, expected] of [
    [
      'a written plan is approved before the next one is written',
      { 3: 'planned' },
      {},
      { action: 'approve', package: 3 },
    ],
    [
      'a plan waits behind an integration',
      { 3: 'implemented' },
      {},
      { action: 'integrate', package: 3 },
    ],
    [
      'a blocked package skips its line only',
      { 1: 'blocked' },
      {},
      { action: 'plan', package: 3, skipped: both({ blockedBy: 1 }), blocked: [1] },
    ],
    [
      'a paused package holds its line only',
      { 1: 'paused' },
      {},
      { action: 'plan', package: 3, waiting: both({ waitsFor: 1 }) },
    ],
    [
      'an integration without capacity does not hold others',
      { 1: 'waiting' },
      {},
      { action: 'plan', package: 3, waiting: both({ waitsFor: 1 }) },
    ],
    [
      'only paused work is left',
      { 1: 'paused', 3: 'blocked' },
      {},
      { action: 'paused', reason: 'capacity', packages: [1] },
    ],
    [
      'a paused package never ends the run',
      { 1: 'waiting', 3: 'done' },
      reportOf([3]),
      { action: 'paused', reason: 'capacity', packages: [1], pullRequest: 7 },
    ],
    [
      'a blocked dependency wins over a paused one',
      { 1: 'paused', 2: 'blocked', 3: 'blocked' },
      {},
      { action: 'paused', skipped: [{ package: 4, blockedBy: 2 }], waiting: [] },
    ],
    [
      'nothing was finished',
      { 1: 'blocked', 3: 'blocked' },
      {},
      { action: 'end', pullRequest: null },
    ],
    [
      'finished packages reach the pull request before the next plan',
      { 1: 'done', 3: 'done' },
      reportOf([1]),
      { action: 'pull-request', reason: 'package-done', packages: [3], pullRequest: 7 },
    ],
    [
      'the chain goes on after its dependency',
      { 1: 'done', 3: 'done' },
      reportOf([1, 3]),
      { action: 'plan', package: 2 },
    ],
  ]) {
    setStates(world, states, facts);
    const data = await world.next();
    for (const [key, value] of Object.entries(expected)) {
      assert.deepEqual(data[key], value, `${label}: ${key} of ${JSON.stringify(data)}`);
    }
    world.editRecord((record) => {
      delete record.pullRequest;
      delete record.pullRequestReport;
    });
  }
});

test('the end checks the pushed head, reports the check and then ends', async (t) => {
  const world = await openedWorld(t);
  const all = [1, 2, 3, 4];
  setStates(world, { 1: 'done', 2: 'done', 3: 'done', 4: 'done' }, reportOf(all));
  await change(world, (run) => recordPushedHead(run, world.head));
  const check = (headOid, gaps = []) => world.observe('final-check-record', { headOid, gaps });
  const step = async () => {
    const { action, reason, conflictAttempt } = await world.next();
    return [action, reason ?? conflictAttempt];
  };
  assert.deepEqual(await step(), ['final-check', false]);
  assert.equal((await check('c'.repeat(40))).error?.code, 'HEAD_MISMATCH');
  const { finalCheck } = await world.ok(check(world.head, ['No migration note.']));
  assert.deepEqual(
    (await world.ok(check(world.head, ['No migration note.']))).finalCheck,
    finalCheck,
  );
  assert.deepEqual(await step(), ['pull-request', 'final-check']);
  await world.ok(report(world, all));
  assert.deepEqual(await step(), ['end', undefined]);
  // A push after the check needs a new one.
  await change(world, (run) => recordPushedHead(run, 'c'.repeat(40)));
  assert.deepEqual(await step(), ['final-check', false]);
});

test('a run that finished no package leaves its approved plans for a pull request', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const thread = await world.startImplementation(1);
  await blockLedger(world, thread, 'validation-red', { summary: 'Red.', site: 'S-GBLD' });
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  await world.ok(world.collect(thread));
  await change(world, (run) => blockPackage(run, 3, { kind: 'floor', summary: 'No.' }));
  const next = await world.next();
  assert.deepEqual([next.action, next.reason, next.plans], ['pull-request', 'plans-only', [1]]);
  await world.ok(report(world, [], { plans: [1] }));
  assert.equal((await world.next()).action, 'end');

  // A later run plans the package again. The report still shows the plan of this one.
  await world.ok(world.observe('close'));
  const { conceptRunId } = await world.ok(
    continueRun({ world, previousRunId: world.conceptRunId }),
  );
  world.conceptRunId = conceptRunId;
  const start = readFileSync(world.recordPath(), 'utf8');
  const blockAll = () =>
    change(world, (run) => {
      for (const number of [1, 3]) blockPackage(run, number, { kind: 'floor', summary: 'No.' });
    });
  await world.plannedPackage(1, { text: planText({ body: 'Build it another way.' }) });
  await blockAll();
  const again = await world.next();
  assert.deepEqual([again.action, again.reason, again.plans], ['pull-request', 'plans-only', [1]]);
  await world.ok(report(world, [], { plans: [1] }));
  assert.equal((await world.next()).action, 'end');

  // Without any approved plan the existing pull request still gets the report of this run, once.
  writeFileSync(world.recordPath(), start);
  await blockAll();
  const none = await world.next();
  assert.deepEqual(
    [none.action, none.reason, none.plans, none.pullRequest],
    ['pull-request', 'no-plan', [], 7],
  );
  await world.ok(report(world, []));
  assert.equal((await world.next()).action, 'end');
});

test('a conflict of the delivery base with the pushed branch brings the end forward', async (t) => {
  const baseOid = 'd'.repeat(40);
  const conflicted = async () => {
    const world = await openedWorld(t);
    setStates(world, { 1: 'done', 3: 'implemented' }, reportOf([1]));
    const check = { baseOid, headOid: world.head, result: 'conflict', blocksRun: true };
    await change(world, (run, time) => recordBaseCheck(run, check, time));
    return world;
  };
  const attempt = (world, result) =>
    change(world, (run, time) => recordBaseAttempt(run, result, time));
  const step = async (world) => {
    const { action, reason, conflictAttempt } = await world.next();
    return [action, reason ?? conflictAttempt];
  };

  const world = await conflicted();
  assert.deepEqual(await step(world), ['final-check', true]);
  assert.deepEqual((await world.next()).notStarted, [2]);
  assert.equal((await world.dispatch(2)).error?.code, 'BASE_CONFLICT');
  // Without test capacity the attempt stays unused, and only the next start goes on.
  await attempt(world, 'capacity');
  assert.deepEqual(await step(world), ['paused', 'final-check']);
  await world.ok(world.observe('run-resume'));
  assert.deepEqual(await step(world), ['final-check', true]);
  await attempt(world, 'resolved');
  await attempt(world, 'resolved');
  assert.equal((await world.next()).action, 'integrate');
  await assert.rejects(attempt(world, 'unresolved'), { code: 'BASE_ATTEMPT_USED' });
  setStates(world, { 1: 'done', 3: 'done' }, reportOf([1, 3]));
  assert.deepEqual(await step(world), ['final-check', false], 'no new package in this run');
  await world.ok(world.observe('run-resume'));
  assert.equal((await world.next()).action, 'plan');

  const open = await conflicted();
  await attempt(open, 'unresolved');
  assert.deepEqual(await step(open), ['final-check', false]);
  await open.ok(open.observe('final-check-record', { headOid: open.head, gaps: [] }));
  await open.ok(report(open, [1]));
  assert.equal((await open.next()).action, 'end');

  // A conflict that does not concern the pushed branch holds nothing back.
  const free = await openedWorld(t);
  await change(free, (run, time) =>
    recordBaseCheck(run, { baseOid, headOid: free.head, result: 'conflict' }, time),
  );
  assert.equal((await free.next()).action, 'plan');
});

// ---------------------------------------------------------------------------------------------
// State changes for the helper of the integration branch, and the pull request

test('the exported state changes refuse other threads, states and heads', async (t) => {
  const world = await openedWorld(t);
  const input = { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId };
  setStates(world, { 1: 'implemented' });
  const before = world.snapshot();
  await assert.rejects(
    change(world, () => null, 'thread-other'),
    { code: 'NOT_OBSERVER' },
  );
  await assert.rejects(readObservedRun({ ...input, threadId: 'thread-other' }, world.deps()), {
    code: 'NOT_OBSERVER',
  });
  await assert.rejects(
    change(world, (run) => markPackageDone(run, 1, 'c'.repeat(40))),
    { code: 'HEAD_MISMATCH' },
  );
  for (const edit of [
    (run) => markPackageDone(run, 3, IMPLEMENTATION.headOid),
    (run) => markPackageWaiting(run, 3, TIME),
    (run) => returnPackage(run, 3, 'No.'),
  ]) {
    await assert.rejects(change(world, edit), { code: 'PACKAGE_NOT_READY' });
  }
  // An edit its readers would refuse is never written.
  await assert.rejects(
    change(world, (run) => recordValidatedHead(run, 'short')),
    { code: 'RUN_RECORD_INVALID' },
  );
  assert.deepEqual(world.snapshot(), before);

  await change(world, (run, time) => markPackageWaiting(run, 1, time));
  assert.ok(world.package(1).waiting);
  await change(world, (run) => recordValidatedHead(run, IMPLEMENTATION.headOid));
  for (let call = 0; call < 2; call += 1) {
    await change(world, (run) => markPackageDone(run, 1, IMPLEMENTATION.headOid));
  }
  assert.deepEqual([stateOf(world), world.package(1).waiting], ['done', undefined]);
  assert.equal(world.record().validatedHead, IMPLEMENTATION.headOid);
  await assert.rejects(
    change(world, (run) => blockPackage(run, 1, { kind: 'floor', summary: 'No.' })),
    { code: 'PACKAGE_NOT_READY' },
  );
  const { record } = await readObservedRun({ ...input, threadId: OBSERVER }, world.deps());
  assert.deepEqual(record, world.record());
});

test('pull-request-record keeps one number, finished packages and a foreign edit', async (t) => {
  const world = await openedWorld(t);
  setStates(world, { 1: 'done' });
  assert.equal((await report(world, [3])).error?.code, 'PACKAGE_NOT_READY');
  for (const extra of [{ reportEdited: true }, { reportSha256: undefined }]) {
    assert.equal((await report(world, [1], extra)).error?.code, 'INVALID_INPUT');
  }
  assert.equal(world.record().pullRequest, undefined);
  await world.ok(report(world, [1]));
  const other = await report(world, [1], { pullRequest: 8 });
  assert.equal(other.error?.code, 'PULL_REQUEST_MISMATCH', JSON.stringify(other));
  const edited = { reportSha256: undefined, reportEdited: true };
  const { report: kept } = await world.ok(report(world, [1], edited));
  assert.deepEqual([kept.edited, kept.sha256], [true, DIGEST]);
});

test('a record without the later fields still reads, and a damaged one is refused', async (t) => {
  const { world, thread } = await launchedThread(t);
  assert.deepEqual(Object.keys(world.record()), [
    'schemaVersion',
    'conceptRunId',
    'status',
    'repository',
    'concept',
    'observer',
    'integrationBranch',
    'forgeRepository',
    'startedAt',
    'packages',
  ]);
  assert.deepEqual(Object.keys(world.package(1)), [
    'number',
    'dependencies',
    'state',
    'dispatches',
    'plan',
    'blocker',
    'notes',
  ]);
  const good = readFileSync(world.recordPath(), 'utf8');
  for (const edit of [
    (record) => (record.securityStop = true),
    (record) => (record.pushedHead = 'short'),
    (record) => (record.base = { conflict: 'maybe' }),
    ({ packages }) => (packages[0].state = 'implemented'),
    ({ packages }) => (packages[0].reworks = { plan: -1, implement: 0 }),
  ]) {
    world.editRecord(edit);
    assert.equal((await world.run('run-next')).error?.code, 'RUN_RECORD_INVALID');
    writeFileSync(world.recordPath(), good);
  }
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  assert.equal((await world.ok(world.collect(thread))).result, 'blocked');
});

// ---------------------------------------------------------------------------------------------
// Takeover

const TAKER = 'thread-new';
const ended = (extra = {}) => ({
  threadId: OBSERVER,
  runningTurn: false,
  unsettledWork: false,
  ...extra,
});
// The proof for a dispatch recorded without a thread, once that thread was found.
const endedThread = ({ dispatchId }) => ({ dispatchId, threadId: 'thread-package' });
const takeover = (world, extra = {}) =>
  world.run('takeover', { threadId: TAKER, oldObserver: ended(), ...extra });
const byTaker = (world, operation, input) =>
  world.observe(operation, { ...input, threadId: TAKER });

test('takeover needs evidence about the observer that ended', async (t) => {
  const world = await openedWorld(t);
  const before = world.snapshot();
  for (const [code, oldObserver] of [
    ['OBSERVER_ACTIVE', ended({ runningTurn: true })],
    ['OBSERVER_ACTIVE', ended({ unsettledWork: true })],
    ['OBSERVER_CHANGED', ended({ threadId: 'thread-other' })],
    ['INVALID_INPUT', { threadId: OBSERVER }],
  ]) {
    const refused = await takeover(world, { oldObserver });
    assert.equal(refused.error?.code, code, JSON.stringify(refused));
  }
  assert.deepEqual(world.snapshot(), before);
  const same = await world.ok(takeover(world, { threadId: OBSERVER }));
  assert.equal(same.takenOver, false);
  assert.deepEqual(world.snapshot(), before);
});

test('after a takeover the old observer writes nothing any more', async (t) => {
  for (const [operation, prepare] of WRITES) {
    const world = await openedWorld(t);
    const input = await prepare(world);
    assert.equal((await world.ok(takeover(world))).takenOver, true);
    const before = world.snapshot();
    const refused = await world.observe(operation, input);
    assert.equal(refused.error?.code, 'NOT_OBSERVER', `${operation}: ${JSON.stringify(refused)}`);
    assert.deepEqual(world.snapshot(), before, operation);
    await world.ok(byTaker(world, operation, input));
  }
  const world = await openedWorld(t);
  await world.ok(takeover(world));
  assert.equal((await world.open()).error?.code, 'CONCEPT_CLAIMED');
  await assert.rejects(
    change(world, () => null),
    { code: 'NOT_OBSERVER' },
  );
  const again = await world.ok(takeover(world));
  assert.deepEqual([again.takenOver, again.observer], [false, TAKER]);
  const { takeovers } = world.record();
  assert.deepEqual(
    takeovers.map(({ from, to }) => [from, to]),
    [[OBSERVER, TAKER]],
  );
  assert.equal(
    (await takeover(world, { threadId: 'thread-third' })).error?.code,
    'OBSERVER_CHANGED',
  );
});

test('a takeover that broke off refuses the old observer and is finished by its repetition', async (t) => {
  const world = await openedWorld(t);
  const unwritten = readFileSync(world.recordPath(), 'utf8');
  await world.ok(takeover(world));
  writeFileSync(world.recordPath(), unwritten);
  const before = world.snapshot();
  for (const refused of [await world.dispatch(1), await world.observe('close')]) {
    assert.equal(refused.error?.code, 'NOT_OBSERVER', JSON.stringify(refused));
  }
  assert.equal((await world.open()).error?.code, 'CONCEPT_CLAIMED');
  assert.deepEqual(world.snapshot(), before);
  assert.equal((await world.ok(takeover(world))).takenOver, true);
  await world.ok(byTaker(world, 'close', {}));
  assert.deepEqual(world.claimFiles(), []);
});

test('an opening that broke off before its record can be taken over and opened', async (t) => {
  const world = await openedWorld(t);
  rmSync(world.recordPath());
  const taken = await world.ok(takeover(world));
  assert.deepEqual([taken.takenOver, taken.recorded], [true, false]);
  assert.equal((await world.open()).error?.code, 'CONCEPT_CLAIMED');
  const opened = await world.ok(world.open(host({ threadId: TAKER })));
  assert.deepEqual([opened.opened, opened.conceptRunId], [true, world.conceptRunId]);
});

// ---------------------------------------------------------------------------------------------
// Continuation

// A closed run with package 1 finished and reported in pull request 7.
async function closedRun(t, { notes = ['Cache in core.'], before = async () => {} } = {}) {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const { thread } = await collectImplementation(world, 1, { notes });
  await integrate(world, thread);
  await world.ok(report(world, [1]));
  await before(world);
  await world.ok(world.observe('close'));
  return { world, thread, previousRunId: world.conceptRunId };
}
const continueRun = ({ world, previousRunId }, extra = {}) =>
  executeOperation(
    'continue',
    world.startInput({ previousRunId, pullRequestState: 'open', ...extra }),
    world.deps(),
  );
async function changeConcept(world, edit) {
  writeFileSync(world.conceptPath, edit(readFileSync(world.conceptPath, 'utf8')));
  await world.approveConcept();
}

test('continue opens a new run with the finished packages, branch and pull request', async (t) => {
  const closed = await closedRun(t);
  const { world, thread, previousRunId } = closed;
  const old = readFileSync(world.recordPath(), 'utf8');
  const data = await world.ok(continueRun(closed));
  assert.deepEqual([data.opened, data.previousRunId], [true, previousRunId]);
  assert.notEqual(data.conceptRunId, previousRunId);
  assert.equal(readFileSync(world.recordPath(), 'utf8'), old, 'the earlier record stays');
  world.conceptRunId = data.conceptRunId;
  const record = world.record();
  assert.deepEqual(
    [record.previousRun, record.pullRequest, record.pushedHead, record.pullRequestReport.packages],
    [previousRunId, 7, thread.headOid, [1]],
  );
  const { state, notes, finishedIn, conceptTextChanged, dispatches, plan } = world.package(1);
  assert.deepEqual(
    [state, notes, finishedIn, conceptTextChanged, dispatches],
    ['done', ['Cache in core.'], previousRunId, undefined, []],
  );
  assert.equal(plan.path, thread.planPath);
  assert.deepEqual(
    [2, 3, 4].map((number) => stateOf(world, number)),
    ['open', 'open', 'open'],
  );
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['plan', 2]);

  const before = world.snapshot();
  const again = await world.ok(continueRun(closed));
  assert.deepEqual([again.opened, again.conceptRunId], [false, world.conceptRunId]);
  assert.deepEqual(world.snapshot(), before);
  assert.equal((await continueRun(closed, otherThread())).error?.code, 'PREVIOUS_RUN_CONTINUED');
});

// Every package finished, and the final check in the report.
function finishAll(record) {
  for (const entry of record.packages) entry.state = 'done';
  record.finalCheck = { headOid: 'c'.repeat(40), gaps: [], time: TIME };
  record.pullRequestReport.finalCheck = TIME;
}

// Invariant: a run that stopped after its last package, before its final check was reported, makes the
// check up in the next one.
test('continue makes up a final check that was never reported', async (t) => {
  const closed = await closedRun(t);
  const { world } = closed;
  world.editRecord((record) => {
    finishAll(record);
    record.pullRequestReport = { ...record.pullRequestReport, packages: [1, 2, 3, 4] };
    record.pullRequestReport.finalCheck = null;
  });
  const { conceptRunId } = await world.ok(continueRun(closed));
  world.conceptRunId = conceptRunId;
  assert.equal((await world.next()).action, 'final-check');
});

// Invariant: no path leads from a run with finished packages to a new one that repeats them.
test('open never replaces a run that has to be continued', async (t) => {
  const closed = await closedRun(t);
  const { world, previousRunId } = closed;
  const refusedOpen = async () => {
    const before = world.snapshot();
    const refused = await world.open();
    assert.deepEqual(
      [refused.error?.code, refused.error?.details.previousRunId],
      ['CONTINUE_REQUIRED', previousRunId],
    );
    assert.deepEqual(world.snapshot(), before);
  };
  await refusedOpen();

  // The process died inside `continue`, between the claim and the record.
  const { conceptRunId } = await world.ok(continueRun(closed));
  world.conceptRunId = conceptRunId;
  rmSync(world.runDir(), { recursive: true });
  await refusedOpen();
  const unfinished = (await world.ok(world.runRoots('run-list'))).runs.find(
    ({ state }) => state === 'unfinished',
  );
  assert.deepEqual(
    [unfinished.conceptRunId, unfinished.previousRunId],
    [conceptRunId, previousRunId],
  );
  // Another thread takes the opening over, which keeps what it continues.
  await world.ok(takeover(world));
  const taken = await world.open(host({ threadId: TAKER }));
  assert.equal(taken.error?.details.previousRunId, previousRunId, JSON.stringify(taken));
  const finished = await world.ok(continueRun(closed, host({ threadId: TAKER })));
  assert.deepEqual([finished.opened, finished.conceptRunId], [true, conceptRunId]);
  assert.equal(world.package(1).state, 'done');
});

test('a closed run without a finished package or a pull request may start anew', async (t) => {
  const world = await openedWorld(t);
  await world.ok(world.observe('close'));
  assert.equal((await world.ok(world.open())).opened, true);
});

// Invariant: a private finding that only the continuation brings up is shown to the user before the run
// goes on.
test('continue refuses once when settling finds a security stop', async (t) => {
  let thread;
  const closed = await closedRun(t, {
    before: async (world) => {
      await world.plannedPackage(3);
      thread = await world.startImplementation(3);
      await secure(world, thread);
    },
  });
  const extra = { endedDispatches: [endedThread(thread)] };
  const refused = await continueRun(closed, extra);
  assert.deepEqual(
    [refused.error?.code, refused.error?.details.localOnly],
    ['SECURITY_STOP_FOUND', LOCAL_ONLY],
  );
  assert.deepEqual(closed.world.record().securityStop.package, 3);
  const data = await closed.world.ok(continueRun(closed, extra));
  assert.deepEqual([data.opened, data.previousSecurityStop.localOnly], [true, LOCAL_ONLY]);
});

// Invariant: whether the user was told about a found stop is stored with it, so a failure between finding
// and telling delays the message and never swallows it.
test('a security stop found by a settling that fails is still announced once', async (t) => {
  const failing = { settlePackageLedger: async () => ({ claim: 'failed', code: 'EIO' }) };
  let thread;
  const before = async (world) => {
    await world.plannedPackage(3);
    thread = await world.startImplementation(3);
    await secure(world, thread);
  };
  const closed = await closedRun(t, { before });
  const again = { previousRunId: closed.previousRunId, pullRequestState: 'open' };
  const input = closed.world.startInput({ ...again, endedDispatches: [endedThread(thread)] });
  const call = (extra) => executeOperation('continue', input, closed.world.deps(extra));
  assert.equal((await call(failing)).error?.code, 'CLAIM_RELEASE_FAILED');
  assert.equal(closed.world.record().securityStop.package, 3);
  const told = await call();
  assert.deepEqual(
    [told.error?.code, told.error?.details.localOnly],
    ['SECURITY_STOP_FOUND', LOCAL_ONLY],
  );
  assert.equal((await closed.world.ok(call())).opened, true);

  for (const abandoned of [false, true]) {
    const world = await openedWorld(t);
    await before(world);
    if (!abandoned) await world.ok(world.observe('close'));
    const prune = (extra) =>
      executeOperation(
        'run-prune',
        {
          runtimeRoot: world.repo,
          cwd: world.repo,
          conceptRunId: world.conceptRunId,
          endedDispatches: [endedThread(thread)],
          ...(abandoned ? { oldObserver: ended() } : {}),
        },
        world.deps(extra),
      );
    assert.equal((await prune(failing)).error?.code, 'CLAIM_RELEASE_FAILED');
    const kept = await world.ok(prune());
    assert.deepEqual([kept.reason, kept.localOnly], ['security-stop', LOCAL_ONLY]);
    assert.equal((await world.ok(prune())).result, 'removed');
  }
});

// Invariant: a removal never takes the run away that a broken-off continuation goes on with, and a
// continuation whose earlier run is gone all the same does not lock its concept.
test('run-prune keeps the run an unfinished continuation names, and open survives its loss', async (t) => {
  const closed = await closedRun(t);
  const { world, previousRunId } = closed;
  const { conceptRunId } = await world.ok(continueRun(closed));
  rmSync(join(world.state, 'concept-runs', conceptRunId), { recursive: true });
  const merged = { pullRequest: 7, pullRequestState: 'merged' };
  const kept = await world.ok(world.run('run-prune', merged));
  assert.deepEqual([kept.result, kept.reason], ['retained', 'continuation-unfinished']);
  assert.ok(existsSync(world.recordPath()));

  rmSync(world.runDir(), { recursive: true });
  const [unfinished] = (await world.ok(world.runRoots('run-list'))).runs;
  assert.deepEqual([unfinished.state, unfinished.previousRunId], ['unfinished', null]);
  const opened = await world.ok(world.open());
  assert.deepEqual([opened.opened, opened.conceptRunId], [true, conceptRunId]);
  const [claim] = world.claimFiles();
  assert.equal(readFileSync(join(world.claimsDir, claim), 'utf8').includes(previousRunId), false);
});

test('continue refuses each unfit earlier run with its own code and writes nothing', async (t) => {
  const closed = await closedRun(t);
  const { world } = closed;
  const good = readFileSync(world.recordPath(), 'utf8');
  const edited = (edit) => () => world.editRecord(edit);
  for (const [code, extra, prepare = () => {}] of [
    ['PREVIOUS_RUN_NOT_FOUND', { previousRunId: 'cr-20260101T000000Z-00000000' }],
    ['PREVIOUS_RUN_OPEN', {}, edited((record) => (record.status = 'open'))],
    ['PREVIOUS_RUN_MISMATCH', { integrationBranch: 'origin/other' }],
    ['PREVIOUS_RUN_MISMATCH', { repository: 'github.com/example/other' }],
    ['PULL_REQUEST_NOT_OPEN', { pullRequestState: 'merged' }],
    ['PULL_REQUEST_NOT_OPEN', { pullRequestState: 'closed' }],
    ['PULL_REQUEST_UNREADABLE', { pullRequestState: 'unavailable' }],
    ['PULL_REQUEST_UNREADABLE', { pullRequestState: undefined }],
    ['START_BLOCKED', { visibility: 'hidden' }],
    ['NOTHING_TO_CONTINUE', {}, edited(finishAll)],
    ['RUN_RECORD_INVALID', {}, () => writeFileSync(world.recordPath(), BROKEN)],
  ]) {
    await prepare();
    const before = world.snapshot();
    const refused = await continueRun(closed, extra);
    assert.equal(refused.error?.code, code, JSON.stringify(refused));
    assert.deepEqual(world.snapshot(), before, code);
    writeFileSync(world.recordPath(), good);
  }
});

test('a concept that removes or renumbers a finished package is refused', async (t) => {
  const closed = await closedRun(t);
  const { world } = closed;
  const original = readFileSync(world.conceptPath, 'utf8');
  const details = async (text) => {
    await changeConcept(world, () => text);
    const refused = await continueRun(closed);
    assert.equal(refused.error?.code, 'FINISHED_PACKAGE_CHANGED', JSON.stringify(refused));
    return refused.error.details;
  };
  const removed = conceptText({ packages: { 2: [], 3: [], 4: [2] } });
  assert.deepEqual(await details(removed), { removed: [1], renumbered: [] });
  const moved = conceptText({ packages: { 1: [], 5: [] } })
    .replace('1. **Package 1.**', '1. **Another package.**')
    .replace('5. **Package 5.**', '5. **Package 1.**');
  assert.deepEqual(await details(moved), { removed: [], renumbered: [1] });

  // Only its text changed: the package stays finished and carries the mark.
  await changeConcept(world, () => original.replace('- Goal: do 1.', '- Goal: do 1 better.'));
  const { run } = await world.ok(continueRun(closed));
  assert.deepEqual([run.packages[0].state, run.packages[0].conceptTextChanged], ['done', true]);
  assert.equal(run.packages[1].conceptTextChanged, undefined);
});

test('continue settles the dispatches of the closed run only with proof', async (t) => {
  let thread;
  const closed = await closedRun(t, {
    before: async (world) => {
      await world.plannedPackage(3);
      thread = await world.startImplementation(3);
    },
  });
  const { world, previousRunId } = closed;
  const before = world.snapshot();
  const refused = await continueRun(closed);
  assert.equal(refused.error?.code, 'DISPATCH_OPEN', JSON.stringify(refused));
  assert.deepEqual(refused.error.details.dispatches, [
    { package: 3, dispatchId: thread.dispatchId, threadId: null, reason: 'ledger-open' },
  ]);
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.implementationClaims().length, 1);
  const data = await world.ok(continueRun(closed, { endedDispatches: [endedThread(thread)] }));
  assert.deepEqual(world.implementationClaims(), []);
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
  assert.equal(world.conceptRunId, previousRunId);
  assert.equal(world.package(3).dispatches.at(-1).result, 'lost');
  assert.equal(data.run.packages[2].state, 'open');
});

// The three calls that settle the dispatches of an old run. Each world has package 3 planned; `start` leaves
// the dispatch in question and returns it.
const SETTLING = {
  continue: async (t, start) => {
    let thread;
    const before = async (world) => {
      await world.plannedPackage(3);
      thread = await start(world);
    };
    const { world, previousRunId } = await closedRun(t, { before });
    const again = { previousRunId, pullRequestState: 'open' };
    const call = (endedDispatches, deps) =>
      executeOperation(
        'continue',
        world.startInput({ ...again, endedDispatches }),
        world.deps(deps),
      );
    return { world, thread, call };
  },
  'run-prune of a closed run': (t, start) => prunedRun(t, start, false),
  'run-prune of an abandoned run': (t, start) => prunedRun(t, start, true),
};
async function prunedRun(t, start, abandoned) {
  const world = await openedWorld(t);
  await world.plannedPackage(3);
  const thread = await start(world);
  if (!abandoned) await world.ok(world.observe('close'));
  const roots = { runtimeRoot: world.repo, cwd: world.repo, conceptRunId: world.conceptRunId };
  const observer = abandoned ? { oldObserver: ended() } : {};
  const call = (endedDispatches, deps) =>
    executeOperation('run-prune', { ...roots, ...observer, endedDispatches }, world.deps(deps));
  return { world, thread, call };
}
const threadUnknown = ({ dispatchId }) => [
  { package: 3, dispatchId, threadId: null, reason: 'thread-unknown' },
];

// Invariant: a search that found no thread never ends a dispatch a thread has used, since that thread may
// still work; nothing is written, and the ID of the thread, once known, is the way out.
for (const [label, arrange] of Object.entries(SETTLING)) {
  test(`${label}: a used dispatch without a thread ID ends only with that ID`, async (t) => {
    const { world, thread, call } = await arrange(t, (started) => started.startImplementation(3));
    const before = world.snapshot();
    const refused = await call([thread.dispatchId]);
    assert.equal(refused.error?.code, 'DISPATCH_OPEN', JSON.stringify(refused));
    assert.deepEqual(refused.error.details.dispatches, threadUnknown(thread));
    assert.deepEqual(world.snapshot(), before);
    assert.equal(world.ledger(thread.runId).status, 'open');
    assert.equal(world.implementationClaims().length, 1);

    await world.ok(call([endedThread(thread)]));
    assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
    assert.deepEqual(world.implementationClaims(), []);
  });

  test(`${label}: an unused dispatch without a thread ends without an ID`, async (t) => {
    const { world, thread, call } = await arrange(t, (started) =>
      started.ok(started.dispatch(3, 'implement')),
    );
    const data = await world.ok(call([thread.dispatchId]));
    if (label !== 'continue') return assert.equal(data.result, 'removed');
    // The earlier run stays: its revoked receipt refuses a late start.
    assert.equal(world.receipt(thread.dispatchId).state, 'revoked');
    assert.equal(world.package(3).dispatches.at(-1).result, 'lost');
  });

  test(`${label}: a used dispatch with a closed ledger settles without an ID`, async (t) => {
    const { world, thread, call } = await arrange(t, async (started) => {
      const used = await started.startImplementation(3);
      await started.ok(started.close(used.runId, 'no-pull-request'));
      return used;
    });
    await world.ok(call([thread.dispatchId]));
    assert.equal(world.ledger(thread.runId).outcome, 'no-pull-request');
  });

  test(`${label}: a thread that starts during the call keeps its ledger`, async (t) => {
    const { world, thread, call } = await arrange(t, (started) => started.startImplementation(3));
    const before = world.snapshot();
    const target = world.receiptPath(thread.dispatchId);
    const receipt = readFileSync(target);
    rmSync(target);
    // The thread takes the receipt right before the helper would revoke it.
    const now = () => {
      if (new Error('here').stack.includes('createReceipt')) writeFileSync(target, receipt);
      return world.clock;
    };
    const refused = await call([thread.dispatchId], { now });
    assert.equal(refused.error?.code, 'DISPATCH_OPEN', JSON.stringify(refused));
    assert.deepEqual(refused.error.details.dispatches, threadUnknown(thread));
    assert.deepEqual(world.snapshot(), before);
  });
}

// Invariant: a thread nobody can name is given up only on the explicit statement that it is gone, and that
// statement never replaces a recorded thread. An open run takes it through `package-collect`.
const STATING_GONE = {
  ...SETTLING,
  'package-collect': async (t, start) => {
    const world = await openedWorld(t);
    await world.plannedPackage(3);
    const thread = await start(world);
    // The same statement in the form of this operation.
    const call = ([{ dispatchId, ...statement }]) =>
      world.observe('package-collect', { package: 3, dispatchId, ...statement });
    return { world, thread, call };
  },
};
for (const [label, arrange] of Object.entries(STATING_GONE)) {
  test(`${label}: threadGone settles a used dispatch without a thread ID`, async (t) => {
    const { world, thread, call } = await arrange(t, (started) => started.startImplementation(3));
    await world.ok(call([{ dispatchId: thread.dispatchId, threadGone: true }]));
    assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
    assert.deepEqual(world.implementationClaims(), []);
  });

  test(`${label}: threadGone is refused with another value or a recorded thread`, async (t) => {
    const { world, thread, call } = await arrange(t, async (started) =>
      started.launched(await started.startImplementation(3)),
    );
    const { dispatchId } = thread;
    const before = world.snapshot();
    for (const threadGone of [false, 'true', 1, null]) {
      const refused = await call([{ dispatchId, threadGone }]);
      assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
    }
    const recorded = await call([{ dispatchId, threadGone: true }]);
    assert.deepEqual(
      [recorded.error?.code, recorded.error?.details.reason],
      ['DISPATCH_INVALID', 'thread-recorded'],
    );
    if (label !== 'package-collect') {
      const both = await call([{ dispatchId, threadId: 'thread-package', threadGone: true }]);
      assert.equal(both.error?.code, 'INVALID_INPUT', JSON.stringify(both));
    }
    assert.deepEqual(world.snapshot(), before);
  });
}

// Invariant: without a named thread `threadEnded` proves nothing about a used dispatch, so the collection
// keeps its ledger and claim and still records a private finding first.
for (const stage of ['plan', 'implement']) {
  const used = async (t) => {
    const world = await openedWorld(t);
    if (stage === 'plan') return { world, thread: await world.startThread(3) };
    await world.plannedPackage(3);
    return { world, thread: await world.startImplementation(3) };
  };

  test(`threadEnded without a thread ID keeps a used ${stage} dispatch`, async (t) => {
    const { world, thread } = await used(t);
    const before = world.snapshot();
    const claims = world.implementationClaims();
    assert.equal(claims.length, stage === 'plan' ? 0 : 1);
    const data = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual(
      [data.result, data.reason, data.checkout],
      ['pending', 'thread-unknown', thread.checkout],
    );
    assert.deepEqual(world.snapshot(), before);
    assert.equal(world.ledger(thread.runId).status, 'open');
    await world.launched(thread);
    assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
  });

  test(`threadEnded without a thread ID records a security stop (${stage})`, async (t) => {
    const { world, thread } = await used(t);
    await secure(world, thread);
    const data = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual(
      [data.result, data.pending, data.localOnly],
      ['security', 'thread-unknown', LOCAL_ONLY],
    );
    assert.deepEqual(world.record().securityStop.localOnly, LOCAL_ONLY);
    assert.equal(world.ledger(thread.runId).status, 'open');
  });
}

test('threadEnded without a thread ID still gives up an unused dispatch', async (t) => {
  const { world, thread } = await silentDispatch(t);
  assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
  assert.equal(world.receipt(thread.dispatchId).state, 'revoked');
});

test('a contradiction between threadGone and threadEnded is refused', async (t) => {
  const { world, thread } = await silentDispatch(t);
  const refused = await world.collect(thread, { threadEnded: false, threadGone: true });
  assert.equal(refused.error?.code, 'INVALID_INPUT', JSON.stringify(refused));
  assert.equal(world.receipt(thread.dispatchId), null);
});

// Invariant: a recorded thread that declined because another one holds the dispatch never blocks naming the
// real one, and until that one is named nothing ends its ledger.
test('a declined thread leaves the record so that the thread that works can be named', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(3);
  const thread = await world.launched(await world.startImplementation(3), 'thread-declined');
  const { dispatchId } = thread;
  const launch = (fields) => world.observe('dispatch-launched', { dispatchId, ...fields });
  const real = { launchedThreadId: 'thread-real' };
  const declined = { declinedThreadId: 'thread-declined' };
  assert.equal((await launch(real)).error?.details.reason, 'other-thread');
  const other = await launch({ declinedThreadId: 'thread-real' });
  assert.equal(other.error?.details.reason, 'other-thread');
  for (const fields of [{}, { ...real, ...declined }]) {
    assert.equal((await launch(fields)).error?.code, 'INVALID_INPUT');
  }
  for (let call = 0; call < 2; call += 1) {
    assert.equal((await world.ok(launch(declined))).threadId, null, 'a repeated call is safe');
  }
  const open = await world.ok(world.collect(thread, { threadEnded: true }));
  assert.deepEqual([open.result, open.reason], ['pending', 'thread-unknown']);
  await world.ok(launch(real));
  assert.equal(world.package(3).dispatches.at(-1).threadId, 'thread-real');
  assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
});

test('a proof about another thread than the recorded one ends nothing', async (t) => {
  const { world, thread, call } = await prunedRun(
    t,
    async (started) => {
      const used = await started.startImplementation(3);
      const { dispatchId } = used;
      const launched = { dispatchId, launchedThreadId: 'thread-recorded' };
      await started.ok(started.observe('dispatch-launched', launched));
      return used;
    },
    false,
  );
  const before = world.snapshot();
  const refused = await call([endedThread(thread)]);
  assert.equal(refused.error?.code, 'DISPATCH_OPEN', JSON.stringify(refused));
  assert.equal(refused.error.details.dispatches[0].reason, 'ledger-open');
  assert.deepEqual(world.snapshot(), before);
  await world.ok(call([thread.dispatchId]));
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
});

// ---------------------------------------------------------------------------------------------
// Inventory and removal

test('run-list names every run with its threads, and an opening that broke off', async (t) => {
  const { world, thread } = await launchedThread(t);
  await world.plannedPackage(3);
  const [run] = (await world.ok(world.runRoots('run-list'))).runs;
  assert.deepEqual(
    [run.conceptRunId, run.state, run.status, run.concept, run.observer, run.continuedBy],
    [world.conceptRunId, 'valid', 'open', CONCEPT, OBSERVER, null],
  );
  assert.deepEqual(run.openDispatches, [
    { package: 1, stage: 'plan', dispatchId: thread.dispatchId, threadId: 'thread-package' },
  ]);
  assert.ok(run.ledgers.includes(thread.runId) && run.ledgers.length === 2);
  assert.ok(run.worktrees.includes(thread.checkout) && run.worktrees.length === 2);
  const other = await world.ok(world.runRoots('run-list', { concept: '2026-12-21-other-concept' }));
  assert.deepEqual(other.runs, []);

  const record = readFileSync(world.recordPath(), 'utf8');
  writeFileSync(world.recordPath(), BROKEN);
  const [damaged] = (await world.ok(world.runRoots('run-list'))).runs;
  assert.deepEqual([damaged.state, damaged.reason], ['invalid', 'run-record-invalid']);
  rmSync(world.recordPath());
  const [unfinished] = (await world.ok(world.runRoots('run-list'))).runs;
  assert.deepEqual([unfinished.state, unfinished.observer], ['unfinished', OBSERVER]);
  writeFileSync(world.recordPath(), record);
});

test('run-prune removes a run only when nothing needs its record any more', async (t) => {
  const closed = await closedRun(t);
  const { world, previousRunId } = closed;
  const prune = async (extra) => {
    const { result, reason } = await world.ok(world.run('run-prune', extra));
    return [result, reason];
  };
  assert.deepEqual(await prune(), ['retained', 'pull-request-mismatch']);
  assert.deepEqual(await prune({ pullRequest: 7 }), ['retained', 'forge-unavailable']);
  assert.deepEqual(await prune({ pullRequest: 7, pullRequestState: 'open' }), [
    'retained',
    'pull-request-open',
  ]);
  const merged = { pullRequest: 7, pullRequestState: 'merged' };
  const { conceptRunId } = await world.ok(continueRun(closed));
  assert.deepEqual(await prune(merged), ['retained', 'continued-run-open']);
  world.conceptRunId = conceptRunId;
  assert.deepEqual(await prune(merged), ['retained', 'run-open']);
  await world.ok(world.observe('close'));
  const stray = join(world.runDir(), 'mine.txt');
  writeFileSync(stray, 'x');
  assert.deepEqual(await prune(merged), ['retained', 'unexpected-entry']);
  assert.ok(existsSync(world.recordPath()));
  rmSync(stray);
  assert.deepEqual(await prune(merged), ['removed', undefined]);
  assert.equal(existsSync(world.runDir()), false);
  assert.deepEqual(await prune(merged), ['missing', undefined]);
  world.conceptRunId = previousRunId;
  assert.deepEqual(await prune(merged), ['removed', undefined]);
});

test('run-prune ends an abandoned run only with proof for observer and threads', async (t) => {
  const { world, thread } = await launchedThread(t);
  const before = world.snapshot();
  const reason = async (extra) => (await world.ok(world.run('run-prune', extra))).reason;
  assert.equal(await reason(), 'run-open');
  assert.equal(await reason({ oldObserver: ended({ threadId: 'x' }) }), 'observer-changed');
  const active = await world.run('run-prune', { oldObserver: ended({ runningTurn: true }) });
  assert.equal(active.error?.code, 'OBSERVER_ACTIVE', JSON.stringify(active));
  const open = await world.run('run-prune', { oldObserver: ended() });
  assert.equal(open.error?.code, 'DISPATCH_OPEN', JSON.stringify(open));
  assert.deepEqual(world.snapshot(), before);
  const endedDispatches = [endedThread(thread)];
  const data = await world.ok(world.run('run-prune', { oldObserver: ended(), endedDispatches }));
  assert.deepEqual([data.result, data.closed], ['removed', true]);
  assert.deepEqual(world.claimFiles(), []);
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
});

// Invariant: a removal never frees the ledger and claim of a thread that may still work, and never
// deletes the only trace of a private finding nobody was told about.
test('run-prune settles a closed run only with proof and keeps a new security stop once', async (t) => {
  for (const abandoned of [false, true]) {
    const world = await openedWorld(t);
    await world.plannedPackage(1);
    const thread = await world.startImplementation(1);
    await secure(world, thread);
    if (!abandoned) await world.ok(world.observe('close'));
    const proof = abandoned ? { oldObserver: ended() } : {};
    const before = world.snapshot();
    const open = await world.run('run-prune', proof);
    assert.equal(open.error?.code, 'DISPATCH_OPEN', JSON.stringify(open));
    assert.deepEqual(world.snapshot(), before);
    const settled = { ...proof, endedDispatches: [endedThread(thread)] };
    const kept = await world.ok(world.run('run-prune', settled));
    assert.deepEqual(
      [kept.result, kept.reason, kept.localOnly, kept.closed],
      ['retained', 'security-stop', LOCAL_ONLY, abandoned ? true : undefined],
    );
    assert.equal(world.record().status, 'closed');
    assert.deepEqual(world.implementationClaims(), []);
    assert.equal((await world.ok(world.run('run-prune'))).result, 'removed');
  }
});

// ---------------------------------------------------------------------------------------------
// Interrupted writes

// Runs `call` as a process that dies before its `at`-th change of the file system; the claim guard is
// still released, as a leftover one has its own test. Returns whether it died.
async function dyingAt(at, call) {
  const builtin = fsPromises.default;
  const names = ['rename', 'link', 'unlink', 'rmdir', 'mkdir'];
  const original = Object.fromEntries(names.map((name) => [name, builtin[name]]));
  let count = 0;
  let died = false;
  for (const name of names) {
    builtin[name] = async (target, ...rest) => {
      if (/\.guard/.test(String(target))) return original[name](target, ...rest);
      count += 1;
      if (count >= at) {
        died = true;
        throw Object.assign(new Error('the process died'), { code: 'EIO' });
      }
      return original[name](target, ...rest);
    };
  }
  syncBuiltinESMExports();
  try {
    await call();
  } finally {
    Object.assign(builtin, original);
    syncBuiltinESMExports();
  }
  return died;
}

// Every state-changing operation that touches more than one file: interrupted before each change of
// the file system and then repeated, it must end where an uninterrupted call ends.
const INTERRUPTED = [
  [
    'the collection of a dead implementation thread',
    async (t) => {
      const world = await openedWorld(t);
      await world.plannedPackage(1);
      const thread = await world.launched(await world.startImplementation(1));
      return { world, call: () => world.collect(thread, { threadEnded: true }) };
    },
  ],
  [
    'the collection of a thread that never started',
    async (t) => {
      const { world, thread } = await silentDispatch(t);
      return { world, call: () => world.collect(thread, { threadEnded: true }) };
    },
  ],
  [
    'the collection of a security finding',
    async (t) => {
      const world = await openedWorld(t);
      await world.plannedPackage(1);
      const thread = await world.launched(await world.startImplementation(1));
      await secure(world, thread);
      return { world, call: () => world.collect(thread, { threadEnded: true }) };
    },
  ],
  [
    'a takeover',
    async (t) => {
      const world = await openedWorld(t);
      return { world, call: () => takeover(world) };
    },
  ],
  [
    'a close',
    async (t) => {
      const world = await openedWorld(t);
      return { world, call: () => world.observe('close') };
    },
  ],
  [
    'a removal',
    async (t) => {
      const closed = await closedRun(t);
      const input = { pullRequest: 7, pullRequestState: 'merged' };
      return { world: closed.world, call: () => closed.world.run('run-prune', input) };
    },
  ],
  [
    'a continuation that settles an open dispatch',
    async (t) => {
      let thread;
      const closed = await closedRun(t, {
        before: async (world) => {
          await world.plannedPackage(3);
          thread = await world.startImplementation(3);
        },
      });
      const extra = { endedDispatches: [endedThread(thread)] };
      return { world: closed.world, call: () => continueRun(closed, extra) };
    },
  ],
];

// What a finished operation leaves, without the random run ID of a new run.
function outcomeOf(world) {
  const runs = join(world.state, 'concept-runs');
  const names = existsSync(runs) ? readdirSync(runs).sort() : [];
  const label = (text) =>
    names.reduce((value, name, index) => value.replaceAll(name, `run-${index}`), text);
  const read = (path) => JSON.parse(label(readFileSync(path, 'utf8')));
  return {
    runs: names.map((name) => read(join(runs, name, 'run.json'))),
    claims: world.claimFiles().map((name) => read(join(world.claimsDir, name))),
    implementationClaims: world.implementationClaims(),
    ledgers: world
      .ledgers()
      .map((runId) => [world.ledger(runId).status, world.ledger(runId).outcome]),
  };
}

for (const [label, arrange] of INTERRUPTED) {
  test(`${label} is finished by repeating it after a break at any point`, async (t) => {
    const { world, call } = await arrange(t);
    const saved = join(world.container, 'saved-state');
    cpSync(world.state, saved, { recursive: true });
    await world.ok(call());
    const expected = outcomeOf(world);
    let breaks = 0;
    for (let at = 1; ; at += 1) {
      assert.ok(at < 60, 'the operation never ends');
      rmSync(world.state, { recursive: true });
      cpSync(saved, world.state, { recursive: true });
      if (!(await dyingAt(at, call))) break;
      breaks += 1;
      await world.ok(call());
      assert.deepEqual(outcomeOf(world), expected, `break ${at}`);
    }
    assert.ok(breaks >= 2, `only ${breaks} breaks`);
  });
}
