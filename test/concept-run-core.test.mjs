// Unit tests of the run record of an unattended concept run: start check, opening, the claim per
// concept, the observer guard, package dispatches, the states of a work package, collection,
// context, notes and close. The expectations are the contract of work package 4 of the concept
// "Unattended concept delivery with autopilot", on real temporary Git repositories.

import assert from 'node:assert/strict';
import {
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
  executeOperation as conceptRunApproval,
  readConceptRun,
} from '../src/scripts/concept-run-approval-core.mjs';
import {
  CONCEPT_RUN_OPERATIONS,
  MAX_BAD_READINGS,
  MAX_NOTES,
  MAX_NOTE_LENGTH,
  MAX_WAIT_LIMIT_MINUTES,
  NOT_STARTED_MS,
  NO_VERIFIED_MERGE_ROUTE,
  WAIT_POLL_MS,
  executeOperation,
  exitCodeFor,
} from '../src/scripts/concept-run-core.mjs';
import { main } from '../src/scripts/concept-run.mjs';
import {
  BRANCH,
  CONCEPT,
  CONCEPT_DIR,
  OBSERVER,
  PLAN_DIR,
  REPOSITORY,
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
    'note-add',
    { package: 1, note: 'Waits.' },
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

const addNote = (world) => () =>
  world.ok(world.observe('note-add', { package: 3, note: 'Written in between.' }));

test('an observer write during a read leaves dispatch-check and run-read healthy', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const { dispatchId } = await world.ok(world.dispatch(1));
  const entry = { cwd: world.worktree(), package: 1, dispatchId };
  for (const [operation, input] of [
    ['dispatch-check', entry],
    ['run-read', {}],
  ]) {
    const open = openAfter(world.recordPath(), addNote(world));
    await world.ok(world.run(operation, input, { fsPromises: { ...fsPromises, open } }));
    assert.equal(open.calls, 1, operation);
  }
  assert.equal(world.package(3).notes.length, 2);
});

test('an observer write during the run-check of a planning thread keeps its run', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.startThread(1);
  // `run-check` takes no file system, so the built-in module carries the hook.
  const builtin = fsPromises.default;
  const original = builtin.open;
  const open = openAfter(world.recordPath(), addNote(world));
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
  ['note-add', async () => ({ package: 3, note: 'Mind the cache.' })],
  ['close', async () => ({})],
];

test('every writing operation refuses another thread with NOT_OBSERVER', async (t) => {
  const writing = CONCEPT_RUN_OPERATIONS.filter(
    (name) =>
      ![
        'start-check',
        'open',
        'dispatch-check',
        'package-context',
        'thread-wait',
        'run-read',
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

test('a dispatch returns the control line and a launched thread is recorded once', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const data = await world.ok(world.dispatch(1));
  assert.match(data.dispatchId, /^pd-[0-9a-f]{16}$/);
  assert.equal(data.controlLine, `Concept run package: ${world.conceptRunId}#1 ${data.dispatchId}`);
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
  // `done` is package 6's to set.
  world.editRecord((record) => (record.packages[0].state = 'done'));
  await world.ok(world.dispatch(2));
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
  const missing = await world.dispatch(1);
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

  test('a ledger closed without a recorded plan blocks, and blocked is dispatchable', async (t) => {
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

  test('a plan name used by another package blocks the package', async (t) => {
    const world = await opened(t);
    const name = '2026-12-28-shared-name.md';
    await world.ok(world.collect(await world.planThread(1, { name })));
    const third = await world.planThread(3, { name });
    assert.equal((await world.ok(world.collect(third))).result, 'blocked');
    assert.equal(world.package(3).state, 'blocked');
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
    const resolved = await world.collect(thread);
    assert.equal(resolved.error?.code, 'DISPATCH_INVALID', JSON.stringify(resolved));
  });

  test('an ended thread with an open or missing ledger loses its dispatch', async (t) => {
    for (const missing of [false, true]) {
      const world = await opened(t);
      const thread = await world.startThread(1);
      if (missing) rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
      assert.equal((await world.ok(world.collect(thread))).result, 'pending', String(missing));
      assert.equal(world.package(1).state, 'planning');
      assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
      assert.equal(world.package(1).state, 'open');
    }
  });

  test('a damaged receipt loses the dispatch only once the thread has ended', async (t) => {
    const world = await opened(t);
    const thread = await world.startThread(1);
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
    const thread = await world.planThread(1);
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
    await world.ok(world.dispatch(1));
    assert.equal(world.package(1).state, 'planning');
    const refused = await world.observe('package-reject', { package: 1, reason: 'Again.' });
    assert.equal(refused.error?.code, 'PACKAGE_NOT_READY', JSON.stringify(refused));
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

test('a finished implementation ledger cannot be collected yet', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const planning = await world.planThread(1);
  await world.ok(world.collect(planning));
  const { dispatchId } = await world.ok(world.dispatch(1, 'implement'));
  const source = {
    kind: 'plan',
    planPath: planning.planPath,
    planSha256: planning.planSha256,
    repository: REPOSITORY,
  };
  const { runId } = await world.ok(
    world.autopilot(
      'run-init',
      world.initInput({ checkout: world.worktree(), dispatchId, source }),
    ),
  );
  await world.ok(world.close(runId, 'no-pull-request'));
  const refused = await world.collect({ number: 1, dispatchId });
  assert.equal(refused.error?.code, 'STAGE_UNSUPPORTED', JSON.stringify(refused));
  assert.equal(world.package(1).state, 'implementing');
});

// ---------------------------------------------------------------------------------------------
// Context, notes, read and close

test('package-context gives the fixed copy, header lines and every dependency', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const thread = await world.planThread(1);
  await world.ok(world.collect(thread));
  await world.ok(world.observe('note-add', { package: 1, note: 'Cache lives in core.' }));
  await world.ok(world.observe('note-add', { package: 2, note: 'Two.' }));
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
    { package: 2, direct: true, planPath: null, notes: ['Two.'] },
  ]);
  const german = await world.ok(world.run('package-context', { package: 1, language: 'de' }));
  assert.equal(german.headerLines[1], `**Basisbranch:** ${BRANCH}`);
  assert.deepEqual(german.dependencies, []);
  assert.deepEqual(world.snapshot(), before, 'the context only reads');

  writeFileSync(join(world.runDir(), 'concept.md'), 'changed');
  const changed = await world.run('package-context', { package: 4, language: 'en' });
  assert.equal(changed.error?.code, 'CONCEPT_COPY_INVALID', JSON.stringify(changed));
});

test('notes are bounded in number and length', async (t) => {
  const world = await createWorld(t);
  await world.openRun();
  const long = await world.observe('note-add', {
    package: 1,
    note: 'x'.repeat(MAX_NOTE_LENGTH + 1),
  });
  assert.equal(long.error?.code, 'NOTE_LIMIT', JSON.stringify(long));
  assert.deepEqual([MAX_NOTES, MAX_NOTE_LENGTH], [20, 500]);
  for (let index = 0; index < MAX_NOTES; index += 1) {
    await world.ok(world.observe('note-add', { package: 1, note: 'x'.repeat(MAX_NOTE_LENGTH) }));
  }
  const over = await world.observe('note-add', { package: 1, note: 'one more' });
  assert.equal(over.error?.code, 'NOTE_LIMIT', JSON.stringify(over));
  assert.equal(world.package(1).notes.length, MAX_NOTES);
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
  const thread = await world.startThread(1);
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
    for (const [label, minutes, limitMinutes, overdue] of [
      ['no wait', null, 2, null],
      ['current wait', 30, 2, false],
      // The wait of one minute ends after eleven minutes with its reserve.
      ['at its end', 1, 11, false],
      ['overdue', 1, 12, true],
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
      assert.equal(elapsed, limitMinutes * MINUTE, label);
    }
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
