// Several packages of one concept run at the same time: who is compared, who waits, both limits, the check
// of a waiting plan against the new state, a missed overlap, freed test capacity and private findings of
// several threads. On real temporary Git repositories, through the shipped operations. The operations of
// one package alone are in `concept-run-core.test.mjs`.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import {
  MAX_PARALLEL_PACKAGES,
  MAX_PARALLEL_THREADS,
  OUTDATED_REQUIREMENT_CODES,
  changeConceptRun,
  executeOperation,
  markPackageDone,
  recordBaseAttempt,
  recordBaseCheck,
  recordIntegrationStart,
  recordPushedHead,
  refuseUncollectedFinding,
  returnFailedIntegration,
  returnRefusedPlan,
} from '../src/scripts/concept-run-core.mjs';
import {
  BRANCH,
  GIT_ENV,
  OBSERVER,
  affectedFiles,
  conceptText,
  createWorld,
  planText,
} from './support/concept-run-fixtures.mjs';

const TIME = '2026-12-28T09:00:00.000Z';
const LOCAL_ONLY = { reportPath: '.effective-flow/private.md', findingId: 'S1' };

async function parallelWorld(t, packages = { 1: [], 2: [], 3: [], 4: [] }) {
  const world = await createWorld(t, { concept: conceptText({ packages }) });
  await world.openRun();
  world.change = (edit) =>
    changeConceptRun(
      {
        ...{ runtimeRoot: world.repo, cwd: world.repo },
        ...{ conceptRunId: world.conceptRunId, threadId: OBSERVER },
      },
      async (run, time) => ({ data: await edit(run, time) }),
      world.deps(),
    );
  // A planned and approved package whose plan names `files`.
  world.plan = (number, ...files) =>
    world.plannedPackage(number, {
      text: planText({
        number,
        extra: affectedFiles(...(files.length > 0 ? files : [`package-${number}.txt`])),
      }),
    });
  world.implemented = async (number, options) => {
    const thread = await world.implementThread(number, options);
    await world.ok(world.collect(thread));
    return thread;
  };
  // The branch takes a finished implementation over, by a merge where it moved on meanwhile; false for a
  // conflict, which changes nothing.
  world.join = async ({ number, headOid }) => {
    const current = world.integration();
    let head = headOid;
    if (world.git('merge-base', current, headOid) !== current) {
      const args = ['-C', world.repo, 'merge-tree', '--write-tree', current, headOid];
      const merged = spawnSync('git', args, { env: GIT_ENV, encoding: 'utf8' });
      if (merged.status !== 0) return false;
      head = world.git(
        'commit-tree',
        merged.stdout.trim(),
        '-p',
        current,
        '-p',
        headOid,
        '-m',
        'merge',
      );
    }
    world.git('update-ref', `refs/remotes/${BRANCH}`, head);
    await world.change((run) => {
      markPackageDone(run, number, headOid);
      recordPushedHead(run, head);
    });
    return true;
  };
  world.report = (packages) =>
    world.ok(
      world.observe('pull-request-record', {
        ...{ pullRequest: 7, packages },
        reportSha256: '0'.repeat(64),
      }),
    );
  world.answer = (left, right) =>
    (world.record().independence ?? []).findLast(
      ({ packages }) => packages.join() === [left, right].join(),
    );
  return world;
}

const refusalOf = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
  return envelope.error;
};

// ---------------------------------------------------------------------------------------------
// Next step

const independent = (...pair) => [pair, 'independent'];
const affected = (...pair) => [pair, 'affected'];

// Rows: package states, the recorded answers, and what `run-next` returns. `running` is an open
// implementation, `planning` an open planning thread; `waiting` lacks test capacity, `done` was delivered
// after every plan was written. `refused` names what `package-dispatch` answers per package.
const NEXT_STEPS = [
  [
    'a planned package is compared with every other planned one first',
    { 1: 'planned', 2: 'planned', 3: 'planned' },
    {},
    {
      action: 'check-independence',
      package: 1,
      pairs: [
        { package: 2, state: 'planned' },
        { package: 3, state: 'planned' },
      ],
    },
    { 1: 'INDEPENDENCE_UNKNOWN' },
  ],
  [
    'an independent package starts beside a running one',
    { 1: 'running', 2: 'planned' },
    { answers: [independent(1, 2)] },
    { action: 'implement', package: 2, queued: [] },
  ],
  [
    'of two planned packages that affect each other the lower one starts',
    { 1: 'planned', 2: 'planned' },
    { answers: [affected(1, 2)] },
    { action: 'implement', package: 1, queued: [{ package: 2, waitsFor: [1] }] },
    { 2: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'an unclear answer counts as affected',
    { 1: 'running', 2: 'planned', 3: 'blocked', 4: 'blocked' },
    { answers: [[[1, 2], 'unclear']] },
    { action: 'wait', package: 1, queued: [{ package: 2, waitsFor: [1] }] },
    { 2: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'in a chain of three planned packages each one waits for the lower one it affects',
    { 1: 'running', 2: 'planned', 3: 'planned' },
    { answers: [affected(1, 2), affected(2, 3), independent(1, 3)] },
    {
      ...{ action: 'wait', package: 1 },
      queued: [
        { package: 2, waitsFor: [1] },
        { package: 3, waitsFor: [2] },
      ],
    },
  ],
  [
    'in a chain of three the outer ones run together while the middle one is still being planned',
    { 1: 'running', 2: 'planning', 3: 'planned' },
    { answers: [independent(1, 3)] },
    { action: 'implement', package: 3, queued: [] },
  ],
  [
    'the middle of a chain waits for both once the higher one runs',
    { 1: 'running', 2: 'planned', 3: 'running' },
    { answers: [affected(1, 2), affected(2, 3), independent(1, 3)] },
    { action: 'wait', queued: [{ package: 2, waitsFor: [1, 3] }] },
  ],
  [
    'a lower package that is ready later waits for a started one that it affects',
    { 1: 'planned', 2: 'running', 3: 'blocked', 4: 'blocked' },
    { answers: [affected(1, 2)] },
    { action: 'wait', package: 2, queued: [{ package: 1, waitsFor: [2] }] },
    { 1: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'nobody waits for a blocked partner',
    { 1: 'blocked', 2: 'planned' },
    {},
    { action: 'implement', package: 2 },
  ],
  [
    'nobody waits for a paused partner',
    { 1: 'paused', 2: 'planned' },
    { answers: [affected(1, 2)] },
    { action: 'implement', package: 2 },
  ],
  [
    'nobody waits for a plan that is still being written',
    { 1: 'planning', 2: 'planned' },
    {},
    { action: 'implement', package: 2 },
  ],
  [
    'a partner without test capacity holds an affected package, and the run pauses',
    { 1: 'waiting', 2: 'planned', 3: 'blocked', 4: 'blocked' },
    { answers: [affected(1, 2)] },
    {
      ...{ action: 'paused', reason: 'capacity', packages: [1] },
      queued: [{ package: 2, waitsFor: [1] }],
    },
    { 2: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'a partner without test capacity does not hold an independent package',
    { 1: 'waiting', 2: 'planned' },
    { answers: [independent(1, 2)] },
    { action: 'implement', package: 2 },
  ],
  [
    'a changed implementation head needs a new comparison',
    { 1: 'waiting', 2: 'planned' },
    { answers: [independent(1, 2)], heads: { 1: null } },
    { action: 'check-independence', package: 2, pairs: [{ package: 1, state: 'implemented' }] },
    { 2: 'INDEPENDENCE_UNKNOWN' },
  ],
  [
    'a package delivered beside the plan is compared too',
    { 1: 'done', 2: 'planned' },
    {},
    { action: 'check-independence', package: 2, pairs: [{ package: 1, state: 'done' }] },
    { 2: 'INDEPENDENCE_UNKNOWN' },
  ],
  [
    'an affected plan is checked against the delivered package',
    { 1: 'done', 2: 'planned' },
    { answers: [affected(1, 2)] },
    { action: 'recheck-plan', package: 2, packages: [1] },
    { 2: 'RECHECK_REQUIRED' },
  ],
  [
    'an independent package needs no check against the delivered one',
    { 1: 'done', 2: 'planned' },
    { answers: [independent(1, 2)] },
    { action: 'implement', package: 2 },
  ],
  [
    'a missed answer never counts as independent again',
    { 1: 'done', 2: 'planned' },
    { answers: [independent(1, 2)], missed: 2 },
    { action: 'recheck-plan', package: 2, packages: [1] },
  ],
  [
    'a package marked alone goes before every planned one, also one that it affects',
    { 1: 'planned', 2: 'planned', 3: 'planned' },
    { alone: [2], answers: [affected(1, 2)] },
    {
      ...{ action: 'implement', package: 2 },
      queued: [
        { package: 1, waitsFor: [2] },
        { package: 3, waitsFor: [2] },
      ],
    },
    { 1: 'PACKAGE_MUST_WAIT', 3: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'a package marked alone waits for what already runs, and nothing else starts',
    { 1: 'planned', 2: 'planned', 3: 'running', 4: 'blocked' },
    { alone: [2], answers: [independent(1, 3), independent(2, 3)] },
    {
      ...{ action: 'wait', package: 3 },
      queued: [
        { package: 1, waitsFor: [2] },
        { package: 2, waitsFor: [3] },
      ],
    },
    { 1: 'PACKAGE_MUST_WAIT', 2: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'of two packages marked alone the lower one goes first',
    { 1: 'planned', 2: 'planned', 3: 'planned' },
    { alone: [2, 3], answers: [affected(1, 2), affected(1, 3)] },
    { action: 'implement', package: 2 },
    { 3: 'PACKAGE_MUST_WAIT' },
  ],
  [
    'a running package marked alone holds every other one',
    { 1: 'planned', 2: 'running', 3: 'planned', 4: 'blocked' },
    { alone: [2, 3] },
    {
      ...{ action: 'wait', package: 2 },
      queued: [
        { package: 1, waitsFor: [2] },
        { package: 3, waitsFor: [2] },
      ],
    },
  ],
  [
    'a paused package marked alone holds nobody',
    { 1: 'planned', 2: 'paused' },
    { alone: [2] },
    { action: 'implement', package: 1 },
  ],
  [
    'no fourth thread starts',
    { 1: 'running', 2: 'running', 3: 'planning', 4: 'planned' },
    { answers: [independent(1, 2), independent(1, 4), independent(2, 4)] },
    { action: 'wait', package: 1 },
    { 4: 'THREAD_LIMIT' },
  ],
  [
    'no planning starts while three packages are under way',
    { 1: 'running', 2: 'planned', 3: 'planned' },
    { answers: [affected(1, 2), affected(1, 3), affected(2, 3)] },
    { action: 'wait', package: 1 },
    { 4: 'PACKAGE_LIMIT' },
  ],
  [
    'a package without test capacity does not count against the limit',
    { 1: 'waiting', 2: 'planned', 3: 'planned' },
    { answers: [affected(1, 2), affected(1, 3), affected(2, 3)] },
    { action: 'plan', package: 4 },
  ],
  [
    'a conflict of the delivery base starts nothing and waits for the threads',
    { 1: 'running', 2: 'planned' },
    { answers: [independent(1, 2)], conflict: true },
    { action: 'wait', package: 1, queued: [], notStarted: [2, 3, 4] },
    { 2: 'BASE_CONFLICT' },
  ],
  [
    'after the threads that conflict leads to the final check',
    { 1: 'planned', 2: 'implemented' },
    { answers: [independent(1, 2)], conflict: true },
    { action: 'final-check', conflictAttempt: true, queued: [], notStarted: [1, 3, 4] },
  ],
  [
    'a conflict names a plan that still has to be checked against a delivered package',
    { 1: 'done', 2: 'planned', 3: 'blocked', 4: 'blocked' },
    { answers: [affected(1, 2)], conflict: true },
    { action: 'final-check', queued: [], notStarted: [2] },
  ],
  [
    'a conflict names packages without an answer, and queued ones only once',
    { 1: 'planned', 2: 'planned', 3: 'planned', 4: 'blocked' },
    { answers: [affected(1, 2), independent(1, 3)], conflict: true },
    { queued: [{ package: 2, waitsFor: [1] }], notStarted: [1, 3] },
  ],
];

// One repository with four planned packages, a delivered commit that no plan knows and the plan commits;
// every row then writes its own record.
const BUILT = ['running', 'implemented', 'waiting', 'done'];
async function stepWorld(t) {
  const world = await parallelWorld(t);
  // The limit keeps `package-dispatch` from planning the fourth one beside three others.
  for (const number of [1, 2, 3]) await world.plan(number);
  const three = readFileSync(world.recordPath(), 'utf8');
  world.editRecord(({ packages }) => {
    packages[0].state = 'blocked';
    packages[0].blocker = { kind: 'floor', summary: 'No.' };
  });
  await world.plan(4);
  const planned = world.record();
  planned.packages[0] = JSON.parse(three).packages[0];
  const commits = Object.fromEntries(
    planned.packages.map(({ number, plan }) => [number, world.planCommit(plan)]),
  );
  world.arrange = (states, { answers = [], heads = {}, missed, alone = [], conflict } = {}) => {
    const record = structuredClone(planned);
    const answerHeads = {};
    for (const entry of record.packages) {
      const { number } = entry;
      const state = states[number] ?? 'open';
      const stage = state === 'planning' ? 'plan' : 'implement';
      entry.state = { running: 'implementing', waiting: 'implemented' }[state] ?? state;
      if (state === 'blocked') entry.blocker = { kind: 'floor', summary: 'No.' };
      if (['planning', 'open', 'blocked'].includes(state)) {
        entry.plan = null;
        delete entry.knownCommit;
      }
      if (state === 'waiting') entry.waiting = TIME;
      if (alone.includes(number)) entry.alone = true;
      const headOid = commits[number];
      if (['planning', ...BUILT].includes(state)) {
        const open = ['running', 'planning'].includes(state);
        entry.dispatches.push({
          dispatchId: `pd-${String(number).repeat(16)}`,
          ...{ stage, baseCommit: world.head, time: TIME, threadId: null },
          result: open ? null : 'implemented',
        });
        if (BUILT.includes(state) && !open) {
          entry.implementation = { branch: `package-${number}`, headOid, archivePath: 'a/b.md' };
          answerHeads[number] = headOid;
        }
      }
    }
    const byNumber = (number) => record.packages.find((item) => item.number === number);
    if (answers.length > 0) {
      record.independence = answers.map(([packages, result]) => ({
        packages,
        plans: packages.map((number) => byNumber(number).plan.sha256),
        heads: packages.map(
          (number) => (number in heads ? heads[number] : answerHeads[number]) ?? null,
        ),
        ...{ result, source: 'reviewer', reason: 'Judged.', parallel: false },
        missed: missed ?? null,
        time: TIME,
      }));
    }
    const done = Object.keys(states).filter((number) => states[number] === 'done');
    if (done.length > 0) {
      record.pullRequest = 7;
      record.pullRequestReport = {
        ...{ packages: done.map(Number), plans: [], sha256: null, edited: false },
        ...{ finalCheck: null, time: TIME },
      };
    }
    if (conflict) record.base = { conflict: 'open' };
    writeFileSync(world.recordPath(), `${JSON.stringify(record, null, 2)}\n`);
  };
  return world;
}

test('run-next and package-dispatch follow one rule over states, answers and limits', async (t) => {
  const world = await stepWorld(t);
  for (const [label, states, facts, expected, refused = {}] of NEXT_STEPS) {
    world.arrange(states, facts);
    const data = await world.next();
    for (const [key, value] of Object.entries(expected)) {
      assert.deepEqual(data[key], value, `${label}: ${key} of ${JSON.stringify(data)}`);
    }
    const before = world.snapshot();
    for (const [number, code] of Object.entries(refused)) {
      const stage = states[number] === undefined ? 'plan' : 'implement';
      const input = { package: Number(number), stage, baseCommit: world.head };
      const error = await refusalOf(world.observe('package-dispatch', input));
      assert.equal(error.code, code, `${label}: ${number} ${JSON.stringify(error)}`);
    }
    assert.deepEqual(world.snapshot(), before, label);
    if (expected.action === 'implement') {
      const at = await world.ok(world.dispatch(expected.package, 'implement'));
      assert.equal(at.stage, 'implement', label);
      for (const { packages, parallel } of world.record().independence ?? []) {
        const other = packages.find((number) => number !== expected.package);
        const together = packages.includes(expected.package) && states[other] === 'running';
        assert.equal(parallel, together, `${label}: ${packages}`);
      }
    }
  }
});

test('a conflict also names a package whose plan nobody approved', async (t) => {
  const world = await parallelWorld(t);
  await world.ok(world.collect(await world.planThread(1)));
  world.editRecord((record) => (record.base = { conflict: 'open' }));
  const { action, queued, notStarted } = await world.next();
  assert.deepEqual([action, queued, notStarted], ['final-check', [], [1, 2, 3, 4]]);
});

// Invariant: a planned package is never left behind in silence. Only a damaged record can lead there.
test('a planned package that nothing can move on is an error, never the end of the run', async (t) => {
  const world = await stepWorld(t);
  world.arrange(
    { 1: 'running', 2: 'planned', 3: 'blocked', 4: 'blocked' },
    { answers: [affected(1, 2)] },
  );
  world.editRecord(({ packages }) => packages[0].dispatches.pop());
  const error = await refusalOf(world.run('run-next'));
  assert.deepEqual([error.code, error.details.packages], ['RUN_STALLED', [2]]);
});

// Invariant: a package without test capacity is integrated again once a thread that ran then ended, also
// when it ended during the validation, and each further try needs another ended thread.
test('an integration without capacity goes on after a thread of the run ended', async (t) => {
  const world = await stepWorld(t);
  const dispatch = (number) => `pd-${String(number).repeat(16)}`;
  const end = (number) =>
    world.editRecord(({ packages }) => {
      packages[number - 1].dispatches.at(-1).result = 'blocked';
      Object.assign(packages[number - 1], {
        ...{ state: 'blocked', plan: null, blocker: { kind: 'floor', summary: 'No.' } },
      });
    });
  const step = async () => (await world.next()).action;
  world.arrange({ 1: 'implemented', 2: 'running', 3: 'running', 4: 'blocked' });
  assert.equal(await step(), 'integrate');
  await world.change((run) => recordIntegrationStart(run, 1));
  end(2);
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.deepEqual(world.package(1).waitingOn, [dispatch(2), dispatch(3)]);
  assert.equal(await step(), 'integrate', 'one ended during the validation');
  await world.change((run) => recordIntegrationStart(run, 1));
  assert.equal(world.package(1).waiting, undefined);
  await world.ok(world.observe('package-wait', { package: 1 }));
  const waiting = world.record();
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.deepEqual(world.record(), waiting, 'a repeated call changes nothing');
  assert.equal(await step(), 'wait');
  end(3);
  assert.equal(await step(), 'integrate');
  await world.change((run) => recordIntegrationStart(run, 1));
  await world.ok(world.observe('package-wait', { package: 1 }));
  assert.equal(world.package(1).waitingOn, undefined);
  assert.equal(await step(), 'paused', 'without a thread the run waits for the user');
  await world.ok(world.observe('run-resume'));
  assert.equal(await step(), 'integrate');
});

// ---------------------------------------------------------------------------------------------
// Independence check

test('three independent packages are planned, compared and implemented at the same time', async (t) => {
  const world = await parallelWorld(t);
  const threads = [];
  for (const number of [1, 2, 3]) {
    const next = await world.next();
    assert.deepEqual([next.action, next.package], ['plan', number]);
    threads.push(await world.startThread(number));
  }
  const waiting = await world.next();
  assert.equal(waiting.action, 'wait');
  assert.deepEqual(
    waiting.openDispatches.map((item) => item.package),
    [1, 2, 3],
  );
  assert.equal((await refusalOf(world.dispatch(4))).code, 'THREAD_LIMIT');
  // The highest one ends first, and is collected and approved while the others still plan.
  for (const thread of [...threads].reverse()) {
    const { number } = thread;
    const text = planText({ number, extra: affectedFiles(`package-${number}.txt`) });
    const plan = world.writePlan(thread, { text });
    await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
    await world.ok(world.close(thread.runId, 'package-planned'));
    const next = await world.next();
    assert.deepEqual([next.action, next.package], ['collect', number]);
    assert.equal(next.dispatchId, thread.dispatchId);
    await world.ok(world.collect(thread));
    assert.equal(world.package(number).knownCommit, world.head);
    assert.equal((await world.next()).action, 'approve');
    await world.ok(world.approvePlan(number));
  }
  assert.equal((await refusalOf(world.dispatch(4))).code, 'PACKAGE_LIMIT');
  for (const number of [1, 2, 3]) {
    while ((await world.next()).action === 'check-independence') await world.judge(number);
    const next = await world.next();
    assert.deepEqual([next.action, next.package], ['implement', number]);
    await world.ok(world.dispatch(number, 'implement'));
  }
  assert.equal((await world.next()).action, 'wait');
  assert.deepEqual(
    world.record().independence.map(({ packages, parallel }) => [...packages, parallel]),
    [
      [1, 2, true],
      [1, 3, true],
      [2, 3, true],
    ],
  );
});

test('the comparison answers what the plans show, and only the rest is open', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1, 'src/shared.mjs');
  await world.plan(2, 'src/shared.mjs');
  await world.plannedPackage(3);
  const first = await world.ok(world.observe('independence-compare', { package: 1 }));
  assert.deepEqual(first.open, []);
  assert.deepEqual(
    first.answers.map(({ package: number, result, source }) => [number, result, source]),
    [
      [2, 'affected', 'files'],
      [3, 'unclear', 'files'],
    ],
  );
  assert.ok(first.answers[0].reason.includes('src/shared.mjs'), first.answers[0].reason);
  assert.equal(first.plan.sha256, world.package(1).plan.sha256);
  const before = world.snapshot();
  assert.deepEqual(
    (await world.ok(world.observe('independence-compare', { package: 1 }))).answers,
    [],
  );
  assert.deepEqual(world.snapshot(), before);
  assert.equal((await world.next()).action, 'implement');
});

test('an open pair names what its reviewer needs, and takes a valid answer only', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  const compared = await world.ok(world.observe('independence-compare', { package: 1 }));
  const plan = ({ checkout, path }) => join(checkout, path);
  assert.equal(compared.plan.file, plan(world.package(1).plan));
  assert.deepEqual(compared.open, [
    {
      ...{ package: 2, state: 'planned' },
      plan: {
        file: plan(world.package(2).plan),
        path: world.package(2).plan.path,
        sha256: world.package(2).plan.sha256,
        commit: null,
      },
      ...{ branch: null, headOid: null, changedPaths: null, changedPathCount: null },
    },
  ]);
  const good = { package: 2, result: 'independent', reason: 'They share no interface.' };
  const record = (answers, extra = {}) =>
    world.observe('independence-record', { package: 1, answers, finding: null, ...extra });
  const before = world.snapshot();
  for (const [answers, extra, code] of [
    [[], {}, 'INVALID_INPUT'],
    [[good, good], {}, 'INVALID_INPUT'],
    [[{ ...good, result: 'fine' }], {}, 'INVALID_INPUT'],
    [[{ ...good, reason: '' }], {}, 'INVALID_INPUT'],
    [[{ ...good, reason: 'x'.repeat(301) }], {}, 'INVALID_INPUT'],
    [[{ package: 2, result: 'independent' }], {}, 'INVALID_INPUT'],
    [[{ ...good, package: 4 }], {}, 'INVALID_INPUT'],
    [[{ ...good, package: 1 }], {}, 'INVALID_INPUT'],
    [[good], { finding: undefined }, 'INVALID_INPUT'],
    [[good], { finding: 'A secret weakness.' }, 'FINDING_REPORTED'],
  ]) {
    const error = await refusalOf(record(answers, extra));
    assert.equal(error.code, code, JSON.stringify([answers, extra, error]));
    assert.ok(!JSON.stringify(error).includes('secret'), 'no answer names the finding');
  }
  assert.deepEqual(world.snapshot(), before);
  const { answers, open } = await world.ok(record([good]));
  assert.deepEqual([answers, open], [[{ ...good, source: 'reviewer' }], []]);
  const stored = world.snapshot();
  await world.ok(record([{ ...good, result: 'affected' }]));
  assert.deepEqual(world.snapshot(), stored, 'an answer that holds stays');
});

// Invariant: the report can still show on what packages that ran together relied.
test('an answer that was relied on keeps its reason when a later one replaces it', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  await world.judge(1, 'independent', 'They share no interface.');
  assert.deepEqual(
    [world.answer(1, 2).source, 'parallelReason' in world.answer(1, 2)],
    ['reviewer', false],
  );
  const first = await world.startImplementation(1);
  await world.implemented(2, {
    edit: (checkout) => writeFileSync(join(checkout, 'package-1.txt'), 'two\n'),
  });
  await world.ok(world.observe('package-wait', { package: 2 }));
  // Its integration failed, so the first package waits as a plan beside the finished second one.
  const thread = await world.deliverImplementation(first);
  await world.ok(world.recordResult(thread));
  await world.ok(world.close(thread.runId, 'package-implemented'));
  await world.ok(world.collect(thread));
  await world.ok(world.observe('package-rework', { package: 1, reason: 'Red.' }));
  for (const round of ['first', 'second']) {
    if (round === 'second') {
      world.editRecord(({ independence }) => (independence[0].heads = [null, null]));
    }
    await world.judge(1);
    const { result, source, reason, parallel, parallelReason } = world.answer(1, 2);
    assert.deepEqual([result, source, parallel], ['affected', 'files', true], round);
    assert.ok(reason.includes('package-1.txt'), reason);
    assert.equal(parallelReason, 'They share no interface.', round);
  }
});

// Invariant: what an implementation really changed counts, although its plan does not name it.
test('a finished implementation that changed an unnamed file turns an answer into affected', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  await world.plan(3);
  await world.judge(1);
  await world.implemented(1, {
    edit: (checkout) => writeFileSync(join(checkout, 'package-2.txt'), 'one\n'),
  });
  assert.equal(world.answer(1, 2).result, 'independent');
  await world.ok(world.observe('package-wait', { package: 1 }));
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['check-independence', 2]);
  const second = await world.judge(2);
  assert.deepEqual(
    second.answers.map(({ package: number, result }) => [number, result]),
    [[1, 'affected']],
  );
  assert.deepEqual(
    second.open.map(({ package: number }) => number),
    [3],
  );
  // Without a new match the reviewer's answer stays, now for the finished implementation.
  const third = await world.judge(3);
  assert.deepEqual(third.open, []);
  assert.deepEqual(
    [world.answer(1, 3).source, world.answer(1, 3).heads],
    ['reviewer', [world.package(1).implementation.headOid, null]],
  );
  // The plan of a started implementation is read from its commit.
  const recorded = world.package(1).dispatches.at(-1).baseCommit;
  assert.ok(world.git('show', `${recorded}:${world.package(1).plan.path}`));
});

test('a package planned on top of a delivered one is not compared with it', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.join(await world.implemented(1));
  await world.report([1]);
  await world.plan(2, 'package-1.txt');
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['implement', 2]);
});

// ---------------------------------------------------------------------------------------------
// Check against the new state

// Package 1 delivered beside the plan of package 2, which it affects.
async function recheckWorld(t) {
  const world = await parallelWorld(t);
  await world.plan(1, 'package-1.txt', 'shared.txt');
  await world.plan(2, 'package-2.txt', 'shared.txt');
  await world.judge(1);
  await world.join(await world.implemented(1, { notes: ['The cache moved.'] }));
  await world.report([1]);
  await world.judge(2);
  world.recheck = (extra) =>
    world.observe('recheck-record', {
      ...{ package: 2, headOid: world.integration(), result: 'valid', reason: 'It still fits.' },
      ...{ existingWeakness: 'none', finding: null, ...extra },
    });
  return world;
}

test('a waiting plan is valid only with the answer about existing weaknesses', async (t) => {
  const world = await recheckWorld(t);
  const headOid = world.integration();
  const next = await world.next();
  assert.deepEqual([next.action, next.package, next.packages], ['recheck-plan', 2, [1]]);
  assert.equal(next.knownCommit, world.head);
  const before = world.snapshot();
  const prepared = await world.ok(world.observe('recheck-prepare', { package: 2, headOid }));
  assert.equal(prepared.result, 'open');
  assert.equal(prepared.knownCommit, world.head);
  assert.deepEqual(
    prepared.delivered.map(({ package: number, notes, result }) => [number, notes, result]),
    [[1, ['The cache moved.'], 'affected']],
  );
  for (const [extra, code] of [
    [{ existingWeakness: undefined }, 'INVALID_INPUT'],
    [{ existingWeakness: 'unknown' }, 'INVALID_INPUT'],
    [{ existingWeakness: 'found' }, 'FINDING_REPORTED'],
    [{ finding: undefined }, 'INVALID_INPUT'],
    [{ finding: 'src/a.mjs, input, effect' }, 'FINDING_REPORTED'],
    [{ result: 'revise', existingWeakness: 'found' }, 'FINDING_REPORTED'],
    [{ result: 'maybe' }, 'INVALID_INPUT'],
    [{ headOid: world.head }, 'BASE_NOT_CURRENT'],
  ]) {
    const error = await refusalOf(world.recheck(extra));
    assert.equal(error.code, code, JSON.stringify([extra, error]));
  }
  assert.deepEqual(world.snapshot(), before);
  await world.ok(world.recheck());
  assert.equal(world.package(2).knownCommit, headOid);
  assert.equal((await world.ok(world.recheck())).repeated, true);
  const then = await world.next();
  assert.deepEqual([then.action, then.package], ['implement', 2], 'the approval stays');
  await world.ok(world.dispatch(2, 'implement'));
});

// Invariant: a new plan because of a delivered package uses up no repetition.
test('revise plans a waiting package again on the new state', async (t) => {
  const world = await recheckWorld(t);
  const revise = { result: 'revise', reason: 'The cache moved.' };
  const data = await world.ok(
    world.recheck({ ...revise, existingWeakness: undefined, finding: undefined }),
  );
  assert.deepEqual([data.result, data.state], ['revise', 'open']);
  const { state, plan, knownCommit, reworks, rework } = world.package(2);
  assert.deepEqual([state, plan, knownCommit, reworks], ['open', null, undefined, undefined]);
  assert.deepEqual(rework, { stage: 'plan', reason: 'The cache moved.' });
  assert.equal((await world.ok(world.recheck(revise))).repeated, true);
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['plan', 2]);
  const context = await world.ok(world.run('package-context', { package: 2, language: 'en' }));
  assert.equal(context.rework.reason, 'The cache moved.');
});

// Invariant: an approval judges one planning, also when the next plan has the same bytes.
test('a plan written again needs a new approval although its bytes are the same', async (t) => {
  const world = await recheckWorld(t);
  const approved = world.package(2).plan;
  const text = readFileSync(join(approved.checkout, approved.path), 'utf8');
  await world.ok(world.recheck({ result: 'revise', reason: 'The cache moved.' }));
  world.clock += 60_000;
  await world.ok(world.collect(await world.planThread(2, { text })));
  const { path, sha256 } = world.package(2).plan;
  assert.deepEqual([path, sha256], [approved.path, approved.sha256]);
  const next = await world.next();
  assert.deepEqual([next.action, next.package, next.approval], ['approve', 2, 'stale']);
  await world.ok(world.approvePlan(2));
  assert.deepEqual([(await world.next()).action, (await world.next()).package], ['implement', 2]);
});

const DELTA = [
  '## Requirement deltas',
  '',
  '### remove EXP-001',
  '',
  `Base: ${'a'.repeat(64)}`,
  '',
];
const precheck = (code) => ({
  precheckDeltas: async () => ({
    passed: code === null,
    oid: 'f'.repeat(40),
    code,
    repair: null,
    failures: code === null ? [] : [{ code, id: 'EXP-001', repair: 'refresh Base' }],
    inherited: [],
  }),
});

test('an outdated requirement change is revised without a reviewer', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  const extra = [...DELTA, ...affectedFiles('package-2.txt')];
  const thread = await world.planThread(2, { text: planText({ number: 2, extra }) });
  await world.ok(world.collect(thread));
  await world.ok(world.approvePlan(2, undefined, {}, precheck(null)));
  // The capability of the changed requirement exists nowhere, so the pair is unclear.
  const { answers } = await world.judge(1);
  assert.deepEqual([answers[0].result, answers[0].source], ['unclear', 'requirements']);
  await world.join(await world.implemented(1));
  await world.report([1]);
  await world.judge(2);
  const prepare = (code) =>
    world.observe(
      'recheck-prepare',
      { package: 2, headOid: world.integration() },
      code === undefined ? {} : precheck(code),
    );
  const before = world.snapshot();
  assert.equal((await refusalOf(prepare('delta-target-unreadable'))).code, 'TARGET_UNREADABLE');
  assert.equal((await refusalOf(prepare())).code, 'TARGET_UNREADABLE');
  assert.equal((await world.ok(prepare('delta-section-dropped'))).result, 'open');
  assert.deepEqual(world.snapshot(), before);
  const data = await world.ok(prepare('delta-id-retired'));
  assert.deepEqual([data.result, data.state, data.code], ['revise', 'open', 'delta-id-retired']);
  assert.ok(data.reason.includes('package 1'), data.reason);
  assert.deepEqual([world.package(2).state, world.package(2).reworks], ['open', undefined]);
  // The answer may be lost, so the same call gives the recorded result again.
  const after = world.snapshot();
  const again = await world.ok(prepare('delta-id-retired'));
  assert.deepEqual(again, { ...data, repeated: true });
  assert.deepEqual(world.snapshot(), after);
});

test('a changed plan blocks its package, and the repeated check says so again', async (t) => {
  const world = await recheckWorld(t);
  const { checkout, path } = world.package(2).plan;
  writeFileSync(join(checkout, path), 'changed');
  const input = { package: 2, headOid: world.integration() };
  const data = await world.ok(world.observe('recheck-prepare', input));
  assert.deepEqual([data.result, data.state], ['blocked', 'blocked']);
  const before = world.snapshot();
  const again = await world.ok(world.observe('recheck-prepare', input));
  assert.deepEqual(again, { ...data, repeated: true });
  assert.deepEqual(world.snapshot(), before);
});

// ---------------------------------------------------------------------------------------------
// Outdated requirement changes

test('a refusal by an outdated requirement change plans again only beside a delivered package', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  await world.judge(1);
  const early = readFileSync(world.recordPath(), 'utf8');
  await world.join(await world.implemented(1));
  const late = readFileSync(world.recordPath(), 'utf8');
  const reject = (input) =>
    world.ok(world.observe('package-reject', { package: 2, reason: 'It was refused.', ...input }));
  for (const code of OUTDATED_REQUIREMENT_CODES) {
    for (const input of [{ kind: code }, { reason: code }]) {
      writeFileSync(world.recordPath(), late);
      const data = await reject(input);
      assert.deepEqual([data.result, data.state], ['revise', 'open'], code);
      const before = world.snapshot();
      assert.equal((await reject(input)).result, 'revise', `${code} repeated`);
      assert.deepEqual(world.snapshot(), before);
      const { rework, reworks } = world.package(2);
      assert.ok(rework.reason.includes(code) && rework.reason.includes('package 1'));
      assert.equal(reworks, undefined);
    }
    // The same through the function that the plan commit uses.
    writeFileSync(world.recordPath(), late);
    for (let call = 0; call < 2; call += 1) {
      await world.change((run) => returnRefusedPlan(run, 2, { code, reason: 'Refused.' }));
      assert.deepEqual([world.package(2).state, world.package(2).reworks], ['open', undefined]);
    }
    writeFileSync(world.recordPath(), early);
    assert.deepEqual((await reject({ kind: code })).state, 'blocked', code);
    writeFileSync(world.recordPath(), early);
    await world.change((run) => returnRefusedPlan(run, 2, { code, reason: 'Refused.' }));
    assert.deepEqual(world.package(2).reworks, { plan: 1, implement: 0 }, code);
  }
  writeFileSync(world.recordPath(), late);
  const other = await reject({ kind: 'delta-invalid-block' });
  assert.deepEqual([other.result, other.state], ['rejected', 'blocked']);
});

test('a planning thread whose requirement change became outdated is planned again', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  const thread = await world.startThread(2);
  const summary = 'The precheck refused it with delta-base-stale for EXP-001.';
  await world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: thread.runId, kind: 'plan-not-approved', summary },
    }),
  );
  await world.ok(world.close(thread.runId, 'no-pull-request'));
  const alone = readFileSync(world.recordPath(), 'utf8');
  assert.equal((await world.ok(world.collect(thread))).result, 'blocked', 'nothing was delivered');
  writeFileSync(world.recordPath(), alone);
  await world.join(await world.implemented(1));
  const data = await world.ok(world.collect(thread));
  assert.deepEqual([data.result, data.state], ['rework', 'open']);
  assert.ok(world.package(2).rework.reason.includes('delta-base-stale'));
  assert.equal(world.package(2).reworks, undefined);
});

// ---------------------------------------------------------------------------------------------
// Missed overlap

test('a failed integration beside a delivered package is implemented once more, alone', async (t) => {
  const world = await parallelWorld(t);
  for (const number of [1, 2, 3]) await world.plan(number);
  const shared = (content) => (checkout) => writeFileSync(join(checkout, 'shared.txt'), content);
  await world.judge(1);
  await world.judge(2);
  const first = await world.startImplementation(1);
  const second = await world.startImplementation(2);
  const finish = async (started, edit) => {
    const thread = await world.deliverImplementation(started, edit);
    await world.ok(world.recordResult(thread));
    await world.ok(world.close(thread.runId, 'package-implemented'));
    await world.ok(world.collect(thread));
    return thread;
  };
  assert.equal(await world.join(await finish(first, shared('one\n'))), true);
  await world.report([1]);
  const failed = await finish(second, shared('two\n'));
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['integrate', 2]);
  const before = world.integration();
  assert.equal(await world.join(failed), false);
  assert.equal(world.integration(), before);
  const rework = { package: 2, reason: 'shared.txt conflicts.' };
  const returned = await world.ok(world.observe('package-rework', rework));
  assert.deepEqual([returned.state, returned.missedOverlap], ['planned', [1]]);
  const record = world.record();
  assert.deepEqual(await world.ok(world.observe('package-rework', rework)), returned);
  assert.deepEqual(world.record(), record, 'a repeated call uses no second attempt');
  assert.equal(world.package(2).alone, true);
  const { result, parallel, missed } = world.answer(1, 2);
  assert.deepEqual([result, parallel, missed], ['independent', true, 2]);

  // It is compared with the delivered package again, checked against it and then goes first.
  const check = await world.next();
  assert.deepEqual([check.action, check.package], ['check-independence', 2]);
  assert.deepEqual(check.queued, [{ package: 3, waitsFor: [2] }]);
  await world.judge(2);
  assert.equal(world.answer(1, 2).missed, 2);
  assert.equal((await world.next()).action, 'recheck-plan');
  await world.ok(
    world.observe('recheck-record', {
      ...{ package: 2, headOid: world.integration(), result: 'valid', reason: 'It fits.' },
      ...{ existingWeakness: 'none', finding: null },
    }),
  );
  const again = await world.next();
  assert.deepEqual([again.action, again.package], ['implement', 2]);
  await world.implemented(2);
  await world.ok(world.observe('package-rework', { package: 2, reason: 'Red again.' }));
  assert.deepEqual(world.package(2).blocker, { kind: 'rework-limit', summary: 'Red again.' });
  assert.equal(world.package(2).alone, undefined);
});

test('a failure without a package delivered meanwhile is no missed overlap', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.implemented(1);
  await world.change(async (run, time) => {
    const { missedOverlap } = await returnFailedIntegration(run, 1, 'Red.', time);
    assert.deepEqual(missedOverlap, []);
  });
  const { state, alone, reworks } = world.package(1);
  assert.deepEqual([state, alone, reworks.implement], ['planned', undefined, 1]);
});

test('an implementation refused by an outdated requirement change is a missed overlap', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  await world.judge(1);
  const first = await world.startImplementation(1);
  await world.implemented(2);
  const early = readFileSync(world.recordPath(), 'utf8');
  const reject = () =>
    world.ok(
      world.observe('package-reject', {
        ...{ package: 2, kind: 'delta-base-stale', reason: 'The publication check refused it.' },
      }),
    );
  assert.equal((await reject()).state, 'blocked', 'without a delivered package as before');
  writeFileSync(world.recordPath(), early);
  const thread = await world.deliverImplementation(first);
  await world.ok(world.recordResult(thread));
  await world.ok(world.close(thread.runId, 'package-implemented'));
  await world.ok(world.collect(thread));
  await world.join(thread);
  const late = readFileSync(world.recordPath(), 'utf8');
  const data = await reject();
  assert.deepEqual([data.result, data.state, data.missedOverlap], ['rework', 'planned', [1]]);
  assert.equal(world.package(2).alone, true);
  const before = world.snapshot();
  assert.deepEqual((await reject()).missedOverlap, [1]);
  assert.deepEqual(world.snapshot(), before);

  // The second failure blocks: with the delivered package in its reason, its answer missed, repeatable.
  writeFileSync(world.recordPath(), late);
  world.editRecord(({ packages }) => (packages[1].reworks = { plan: 0, implement: 1 }));
  const blocked = await reject();
  assert.deepEqual([blocked.state, blocked.missedOverlap], ['blocked', [1]]);
  assert.equal(blocked.blocker.kind, 'rework-limit');
  assert.ok(blocked.blocker.summary.endsWith('delivered meanwhile: package 1.'));
  assert.equal(world.answer(1, 2).missed, 2);
  const stored = world.snapshot();
  assert.deepEqual(await reject(), blocked);
  assert.deepEqual(world.snapshot(), stored);
});

// ---------------------------------------------------------------------------------------------
// Private findings of several threads

const block = (world, thread, localOnly) =>
  world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: thread.runId, kind: 'security', localOnly },
    }),
  );

test('a finding that nobody collected refuses a change of the pull request', async (t) => {
  const world = await parallelWorld(t);
  const first = await world.startThread(1);
  const second = await world.startThread(2);
  // Dispatched, not started: it refuses nothing.
  await world.ok(world.dispatch(3));
  const intent = () => world.observe('pull-request-intent', { reportSha256: '0'.repeat(64) });
  await world.ok(intent());
  const guard = () => world.change((run) => refuseUncollectedFinding(run, world.deps()));
  await guard();

  const ledger = join(world.ledgerDir, first.runId, 'run.json');
  const good = readFileSync(ledger, 'utf8');
  writeFileSync(ledger, '{');
  assert.equal((await refusalOf(intent())).code, 'THREAD_STATE_UNREADABLE');
  await assert.rejects(guard(), { code: 'THREAD_STATE_UNREADABLE' });
  writeFileSync(ledger, good);

  await block(world, second, LOCAL_ONLY);
  const error = await refusalOf(intent());
  assert.deepEqual([error.code, error.details.package], ['FINDING_UNCOLLECTED', 2]);
  assert.ok(!JSON.stringify(error).includes(LOCAL_ONLY.reportPath));
  await assert.rejects(guard(), { code: 'FINDING_UNCOLLECTED' });
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['collect', 2]);
  assert.ok(!/security|finding|private/i.test(JSON.stringify(next)), 'the reason is not named');
  assert.equal((await world.ok(world.collect(second))).result, 'security');
  assert.equal((await refusalOf(intent())).code, 'SECURITY_STOP');
});

test('every further finding is kept beside the first one', async (t) => {
  const world = await parallelWorld(t);
  const first = await world.startThread(1);
  const second = await world.startThread(2);
  const other = { ...LOCAL_ONLY, findingId: 'S2' };
  const reviewer = { ...LOCAL_ONLY, findingId: 'S3' };
  await block(world, first, LOCAL_ONLY);
  await block(world, second, other);
  await world.ok(world.collect(first));
  await world.ok(world.collect(second));
  const { securityStop, furtherFindings } = await world.ok(
    world.observe('security-stop', { package: 2, localOnly: reviewer }),
  );
  assert.deepEqual([securityStop.package, securityStop.localOnly], [1, LOCAL_ONLY]);
  const expected = [
    { package: 2, localOnly: other },
    { package: 2, localOnly: reviewer },
  ];
  assert.deepEqual(furtherFindings, expected);
  const before = world.snapshot();
  await world.ok(world.observe('security-stop', { package: 2, localOnly: other }));
  assert.deepEqual(world.snapshot(), before, 'each one once');
  const next = await world.next();
  assert.deepEqual(
    [next.action, next.package, next.furtherFindings],
    ['finish-security-stop', 1, expected],
  );
  const collected = await world.ok(world.collect(second, { threadEnded: true }));
  assert.deepEqual([collected.result, collected.localOnly], ['security', other]);
  for (const operation of ['independence-compare', 'package-dispatch']) {
    const extra = operation === 'package-dispatch' ? { stage: 'plan', baseCommit: world.head } : {};
    const error = await refusalOf(world.observe(operation, { package: 3, ...extra }));
    assert.equal(error.code, 'SECURITY_STOP');
  }
});

// Invariant: no finding is lost or completed with the reference of another package.
test('a further finding without a reference is kept and completed later', async (t) => {
  const world = await parallelWorld(t);
  const reference = (findingId) => ({ ...LOCAL_ONLY, findingId });
  const stop = async (extra) => {
    const data = await world.ok(world.observe('security-stop', extra));
    return [data.securityStop, ...data.furtherFindings].map(({ package: number, localOnly }) => [
      number,
      localOnly?.findingId ?? null,
    ]);
  };
  const repeated = async (extra, expected) => {
    assert.deepEqual(await stop(extra), expected);
    const before = world.snapshot();
    assert.deepEqual(await stop(extra), expected);
    assert.deepEqual(world.snapshot(), before, JSON.stringify(extra));
  };
  await repeated({ package: 1, localOnly: reference('S1') }, [[1, 'S1']]);
  await repeated({ package: 1 }, [
    [1, 'S1'],
    [1, null],
  ]);
  // One without a package is a finding of its own and takes no reference from or to package 1.
  await repeated({ localOnly: reference('S2') }, [
    [1, 'S1'],
    [1, null],
    [null, 'S2'],
  ]);
  await repeated({ package: 1, localOnly: reference('S3') }, [
    [1, 'S1'],
    [1, 'S3'],
    [null, 'S2'],
  ]);
  await repeated({}, [
    [1, 'S1'],
    [1, 'S3'],
    [null, 'S2'],
    [null, null],
  ]);
});

// ---------------------------------------------------------------------------------------------
// Records

test('a planned package of an older record is known by its last plan dispatch', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1, 'shared.txt');
  await world.plan(2, 'shared.txt');
  await world.judge(1);
  await world.join(await world.implemented(1));
  await world.report([1]);
  world.editRecord((record) => {
    delete record.independence;
    for (const entry of record.packages) delete entry.knownCommit;
  });
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['check-independence', 2]);
  await world.judge(2);
  const then = await world.next();
  assert.deepEqual([then.action, then.knownCommit], ['recheck-plan', world.head]);
});

test('damaged new fields are refused', async (t) => {
  const world = await parallelWorld(t);
  await world.plan(1);
  await world.plan(2);
  await world.judge(1);
  const good = readFileSync(world.recordPath(), 'utf8');
  for (const edit of [
    ({ independence }) => independence[0].packages.reverse(),
    ({ independence }) => (independence[0].missed = 3),
    ({ independence }) => (independence[0].result = 'fine'),
    ({ independence }) => (independence[0].reason = 'x'.repeat(301)),
    ({ independence }) => (independence[0].parallelReason = 'x'.repeat(301)),
    ({ independence }) => (independence[0].parallelReason = ''),
    ({ independence }) => (independence[0].parallelReason = null),
    ({ independence }) => (independence[0].heads = ['short', null]),
    ({ independence }) => delete independence[0].parallel,
    (record) => (record.securityFindings = [{ package: 1 }]),
    (record) => (record.integrating = { package: 1 }),
    ({ packages }) => (packages[0].alone = false),
    ({ packages }) => (packages[0].waitingOn = []),
    ({ packages }) => (packages[0].knownCommit = 'short'),
  ]) {
    world.editRecord(edit);
    assert.equal((await refusalOf(world.run('run-next'))).code, 'RUN_RECORD_INVALID', edit);
    writeFileSync(world.recordPath(), good);
  }
  assert.equal((await world.next()).action, 'implement');
});

test('a continued run keeps the answers of finished packages alone', async (t) => {
  const world = await parallelWorld(t);
  for (const number of [1, 2, 3]) await world.plan(number);
  await world.judge(1);
  await world.judge(2);
  await world.join(await world.implemented(1));
  await world.report([1]);
  await world.ok(world.observe('close'));
  const data = await world.ok(
    executeOperation(
      'continue',
      world.startInput({ previousRunId: world.conceptRunId, pullRequestState: 'open' }),
      world.deps(),
    ),
  );
  assert.deepEqual(data.previousFurtherFindings, []);
  world.conceptRunId = data.conceptRunId;
  const { independence, integrating, packages } = world.record();
  assert.deepEqual(
    independence.map((item) => item.packages),
    [
      [1, 2],
      [1, 3],
    ],
  );
  assert.equal(integrating, undefined);
  for (const entry of packages) {
    for (const field of ['knownCommit', 'alone', 'waitingOn'])
      assert.equal(entry[field], undefined);
  }
});

// ---------------------------------------------------------------------------------------------
// Random walk

function randomOf(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

const MAX_STEPS = 250;

// Follows `run-next` with results drawn at random until the run ends or pauses for good.
async function walk(t, seed, { conflictAt = null } = {}) {
  const random = randomOf(seed);
  const chance = (share) => random() < share;
  const pick = (items) => items[Math.floor(random() * items.length)];
  const world = await parallelWorld(t, { 1: [], 2: [], 3: [1], 4: [], 5: [2] });
  const threads = new Map();
  const seen = [];
  let resumes = 1;
  const trail = () => `seed ${seed}: ${seen.join(' ')}`;
  const { change } = world;

  // Ends one running thread with a random result; its collection is the next step.
  const end = async (thread) => {
    const { number, runId, stage } = thread;
    const close = (outcome) => world.ok(world.close(runId, outcome));
    if (chance(0.1)) {
      await world.ok(world.collect(thread, { threadEnded: true, reason: 'It died.' }));
      return threads.delete(thread.dispatchId);
    }
    if (chance(0.1)) {
      const input = { runId, kind: 'validation-red', summary: 'Red.', site: 'S-GBLD' };
      await world.ok(world.autopilot('blocker-record', { cwd: world.repo, ...input }));
      return close('no-pull-request');
    }
    if (stage === 'plan') {
      const files = [`package-${number}.txt`, ...(chance(0.3) ? ['shared.txt'] : [])];
      const body = `Build it as ${thread.dispatchId} says.`;
      const text = planText({ number, body, extra: affectedFiles(...files) });
      const plan = world.writePlan(thread, { text });
      await world.ok(world.autopilot('package-plan-record', world.recordInput(thread, plan)));
      return close('package-planned');
    }
    const edit = (checkout) => {
      if (chance(0.5)) writeFileSync(join(checkout, 'shared.txt'), `${thread.dispatchId}\n`);
    };
    await world.ok(world.recordResult(await world.deliverImplementation(thread, edit)));
    return close('package-implemented');
  };

  const steps = {
    collect: async ({ dispatchId }) => {
      await world.ok(world.collect(threads.get(dispatchId)));
      threads.delete(dispatchId);
    },
    plan: async ({ package: number }) => {
      const thread = { ...(await world.launched(await world.startThread(number))), stage: 'plan' };
      threads.set(thread.dispatchId, thread);
    },
    implement: async ({ package: number }) => {
      const building = world.record().packages.filter(({ state }) => state === 'implementing');
      const thread = {
        ...(await world.launched(await world.startImplementation(number))),
        stage: 'implement',
      };
      threads.set(thread.dispatchId, thread);
      for (const other of building) {
        const { result, parallel } = world.answer(...[number, other.number].sort());
        assert.deepEqual([result, parallel], ['independent', true], trail());
        assert.equal(other.alone, undefined, trail());
        assert.equal(world.package(number).alone, undefined, trail());
      }
    },
    approve: ({ package: number }) => world.ok(world.approvePlan(number)),
    'check-independence': ({ package: number }) =>
      world.judge(number, pick(['independent', 'independent', 'affected', 'unclear'])),
    'recheck-plan': async ({ package: number }) => {
      const headOid = world.integration();
      const input = { package: number, headOid };
      assert.equal((await world.ok(world.observe('recheck-prepare', input))).result, 'open');
      const verdict = chance(0.7)
        ? { result: 'valid', existingWeakness: 'none', finding: null }
        : { result: 'revise' };
      await world.ok(world.observe('recheck-record', { ...input, ...verdict, reason: 'Checked.' }));
    },
    integrate: async ({ package: number, headOid }) => {
      await change((run) => recordIntegrationStart(run, number));
      if (chance(0.2)) return world.ok(world.observe('package-wait', { package: number }));
      if (!chance(0.15) && (await world.join({ number, headOid }))) return undefined;
      const reason = `The joined state of ${headOid.slice(0, 8)} failed.`;
      return world.ok(world.observe('package-rework', { package: number, reason }));
    },
    'pull-request': ({ packages }) => {
      const { pullRequestReport } = world.record();
      return world.report([...(pullRequestReport?.packages ?? []), ...packages]);
    },
    wait: ({ openDispatches }) => end(threads.get(pick(openDispatches).dispatchId)),
    'final-check': ({ conflictAttempt }) =>
      conflictAttempt
        ? change((run, time) =>
            recordBaseAttempt(run, pick(['resolved', 'unresolved', 'capacity']), time),
          )
        : world.ok(world.observe('final-check-record', { headOid: world.integration(), gaps: [] })),
  };

  for (;;) {
    assert.ok(seen.length < MAX_STEPS, `the run does not end; ${trail()}`);
    if (seen.length === conflictAt) {
      const check = { baseOid: 'd'.repeat(40), headOid: world.integration(), result: 'conflict' };
      await change((run, time) => recordBaseCheck(run, { ...check, blocksRun: true }, time));
    }
    const next = await world.next();
    seen.push(`${next.action}${next.package ?? ''}`);
    const { packages } = world.record();
    const open = packages.flatMap(({ dispatches }) => dispatches.filter(({ result }) => !result));
    assert.ok(open.length <= MAX_PARALLEL_THREADS, trail());
    const under = packages.filter(({ state, waiting }) =>
      state === 'implemented'
        ? waiting === undefined
        : ['planning', 'planned', 'implementing'].includes(state),
    );
    if (next.action === 'plan') assert.ok(under.length < MAX_PARALLEL_PACKAGES, trail());
    if (['end', 'paused', 'final-check'].includes(next.action)) {
      assert.equal(open.length, 0, trail());
      const planned = packages
        .filter(({ state }) => state === 'planned')
        .map((item) => item.number);
      const queued = next.queued.map((item) => item.package);
      const left = next.notStarted.filter((number) => planned.includes(number));
      assert.deepEqual([...queued, ...left].sort(), planned, trail());
      if (world.record().base?.conflict === undefined) {
        assert.deepEqual(next.notStarted, [], trail());
        if (next.action !== 'paused') assert.deepEqual(planned, [], trail());
      }
    }
    if (next.action === 'paused' && resumes > 0) {
      resumes -= 1;
      await world.ok(world.observe('run-resume'));
    } else if (['end', 'paused'].includes(next.action)) return seen;
    else if (next.action === 'pull-request' && next.reason !== 'package-done') {
      // A run that finished nothing shows its plans; `concept-run-core` covers that report.
      if (next.reason !== 'final-check') return seen;
      await world.report(world.record().pullRequestReport.packages);
    } else await steps[next.action](next);
  }
}

describe('random results always lead to an end within the limits', { concurrency: true }, () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    test(`seed ${seed}`, async (t) => {
      const seen = await walk(t, seed);
      t.diagnostic(`${seen.length} steps: ${seen.join(' ')}`);
    });
  }
  for (const [seed, conflictAt] of [
    [7, 12],
    [8, 18],
    [9, 24],
    [10, 30],
  ]) {
    test(`seed ${seed} with a conflict of the delivery base`, async (t) => {
      const seen = await walk(t, seed, { conflictAt });
      t.diagnostic(`${seen.length} steps: ${seen.join(' ')}`);
    });
  }
});

test('a conflict of the delivery base during parallel work holds every new start back', async (t) => {
  const world = await parallelWorld(t);
  const thread = await world.launched(await world.startThread(1));
  await world.change((run, time) =>
    recordBaseCheck(
      run,
      {
        ...{ baseOid: 'd'.repeat(40), headOid: world.head },
        ...{ result: 'conflict', blocksRun: true },
      },
      time,
    ),
  );
  assert.equal((await world.next()).action, 'wait');
  await world.ok(world.collect(thread, { threadEnded: true }));
  assert.equal((await world.next()).action, 'final-check');
});
