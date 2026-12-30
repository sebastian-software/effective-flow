// Whole concept runs with several package threads open at once: takeover, new start and private
// findings.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { OBSERVER, git } from './support/concept-run-fixtures.mjs';
import { publicationCheck } from './support/concept-run-forge.mjs';
import { DELIVERY_BASE } from './support/concept-integration-fixtures.mjs';
import {
  harness,
  drive,
  recheckInput,
  byOrder,
  states,
  logged,
  dispatches,
  refusedCode,
} from './support/concept-run-parallel-harness.mjs';

const TAKER = 'thread-new';

// ---- takeover and new start -------------------------------------------------------------------

const threeImplementing = (next) =>
  next.action === 'wait' &&
  next.openDispatches.length === 3 &&
  next.openDispatches.every((item) => item.stage === 'implement');

test('a takeover with three working threads starts and repeats nothing', async (t) => {
  const world = await harness(t);
  const waiting = await drive(world, { until: threeImplementing });
  const takeover = (oldObserver) =>
    world.run('takeover', {
      threadId: TAKER,
      oldObserver: { threadId: OBSERVER, runningTurn: false, unsettledWork: false, ...oldObserver },
    });
  const record = world.record();
  for (const busy of [{ runningTurn: true }, { unsettledWork: true }]) {
    assert.equal(await refusedCode(takeover(busy)), 'OBSERVER_ACTIVE');
  }
  assert.deepEqual(world.record(), record);
  assert.equal((await world.ok(takeover({}))).takenOver, true);
  assert.equal(await refusedCode(world.observe('run-resume')), 'NOT_OBSERVER');
  world.observerId = TAKER;

  // What `overview` reads: all running packages of the run.
  const { runs } = await world.ok(world.runRoots('run-list'));
  assert.deepEqual(
    runs[0].openDispatches.map((item) => [item.package, item.stage]),
    [
      [1, 'implement'],
      [2, 'implement'],
      [3, 'implement'],
    ],
  );
  await world.ok(world.observe('run-resume'));
  const seen = await world.next();
  assert.deepEqual(seen.openDispatches, waiting.openDispatches);
  const before = world.record();
  for (const number of [1, 2, 3]) {
    const input = { package: number, stage: 'implement', baseCommit: world.remoteHead() };
    await refusedCode(world.observe('package-dispatch', input));
  }
  assert.deepEqual(world.record(), before);

  await drive(world);
  assert.deepEqual(states(world), ['done', 'done', 'done']);
  for (const number of [1, 2, 3]) {
    assert.equal(dispatches(world, number, 'plan').length, 1);
    assert.equal(dispatches(world, number, 'implement').length, 1);
  }
});

test('a new start beside working threads repeats no finished package and starts no second thread', async (t) => {
  const world = await harness(t);
  await drive(world, {
    order: byOrder('implement 1'),
    until: (next) =>
      next.action === 'wait' &&
      world.package(1).state === 'done' &&
      next.openDispatches.every((item) => item.stage === 'implement'),
  });
  const open = (await world.next()).openDispatches;
  assert.deepEqual(
    open.map((item) => item.package),
    [2, 3],
  );
  const previousRunId = world.conceptRunId;
  await world.ok(world.observe('close'));
  const published = world.remoteHead();
  const proof = open.map(({ dispatchId, threadId }) => ({ dispatchId, threadId }));
  const startAgain = (endedDispatches) =>
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      ...{ previousRunId, pullRequestState: 'open', endedDispatches },
    });
  for (const ended of [[], proof.slice(0, 1)]) {
    const envelope = await startAgain(ended);
    assert.equal(envelope.error?.code, 'DISPATCH_OPEN', JSON.stringify(envelope));
    assert.equal(envelope.error.details.dispatches.length, 2 - ended.length);
  }
  world.conceptRunId = (await world.ok(startAgain(proof))).conceptRunId;
  await world.done('open');
  await world.done('setup-record', { result: 'skipped' });
  await world.done('commit-concept', { file: 'docs/concept/2026-12-20-fixture-concept.md' });
  assert.equal(world.remoteHead(), published);
  assert.deepEqual(states(world), ['done', 'open', 'open']);
  world.log = [];
  await drive(world);
  assert.deepEqual(states(world), ['done', 'done', 'done']);
  assert.equal(logged(world, /^start (plan|implement) 1$/).length, 0);
  assert.equal(world.forge.pulls.length, 1);
});

// ---- security ---------------------------------------------------------------------------------

const found = (marker) => ({ reportPath: `.effective-flow/${marker}.md`, findingId: marker });
const record = (world, thread, localOnly) =>
  world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: thread.runId, kind: 'security', localOnly },
    }),
  );
const threadOf = (world, stage, number) =>
  [...world.threads.values()].find((item) => item.stage === stage && item.number === number);
const publicText = (world, answers) =>
  JSON.stringify([answers, world.forge.pulls, world.forge.calls]) +
  git(world.bare, 'log', '--all', '-p', '--format=%B');
const assertStopped = async (world, answers) => {
  for (const [operation, input] of [
    ['push', {}],
    ['report-render', { provider: 'github' }],
  ]) {
    const envelope = await world.integrate(operation, input);
    assert.equal(envelope.error?.code, 'SECURITY_STOP', operation);
    answers.push(envelope);
  }
  const intent = await world.observe('pull-request-intent', { reportSha256: '0'.repeat(64) });
  assert.equal(intent.error?.code, 'SECURITY_STOP');
  answers.push(intent);
};

test('a finding while another package is being pushed refuses push and pull request and stops all', async (t) => {
  const world = await harness(t);
  await drive(world, {
    order: byOrder('plan 1', 'plan 2', 'implement 1'),
    until: (next) => next.action === 'integrate' && next.package === 1,
  });
  await world.done('sync');
  await world.done('integrate', { package: 1 });
  const evidence = await publicationCheck(world);
  const head = world.remoteHead();
  const writes = world.forge.calls.length;

  await record(world, threadOf(world, 'implement', 2), found('PRIVATE-TWO'));
  await record(world, threadOf(world, 'plan', 3), found('PRIVATE-THREE'));
  const answers = [];
  const push = await world.integrate('push', { evidence });
  const intent = await world.observe('pull-request-intent', { reportSha256: '0'.repeat(64) });
  assert.deepEqual(
    [push.error?.code, intent.error?.code],
    ['FINDING_UNCOLLECTED', 'FINDING_UNCOLLECTED'],
  );
  answers.push(push, intent);

  // Both reports reach the observer; only its final message names them.
  const next = await world.next();
  assert.equal(next.action, 'collect');
  await world.ok(world.collect(threadOf(world, 'implement', 2), { threadEnded: true }));
  const stop = await world.next();
  assert.equal(stop.action, 'finish-security-stop');
  assert.deepEqual(
    stop.openDispatches.map((item) => item.package),
    [3],
  );
  await world.ok(world.collect(threadOf(world, 'plan', 3), { threadEnded: true }));
  const last = await world.next();
  assert.deepEqual(
    [last.localOnly, ...last.furtherFindings.map((item) => item.localOnly)],
    [found('PRIVATE-TWO'), found('PRIVATE-THREE')],
  );
  assert.deepEqual(last.openDispatches, []);
  await assertStopped(world, answers);
  answers.push(await world.done('rollback'), await world.done('release'));
  assert.equal(world.remoteHead(), head);
  assert.equal(world.forge.calls.length, writes, 'no forge call after the finding');
  assert.doesNotMatch(publicText(world, answers), /PRIVATE-/);
});

// Invariant: a finding of the independence reviewer or of the check of a waiting plan stores nothing
// and stops the thread of the package that is being implemented.
test('a finding of the independence reviewer stops the implementation beside it', async (t) => {
  const world = await harness(t, { packages: { 1: [], 2: [] } });
  await drive(world, {
    order: byOrder('plan 1'),
    until: (next) =>
      next.action === 'check-independence' && world.package(1).state === 'implementing',
  });
  const compared = await world.ok(world.observe('independence-compare', { package: 2 }));
  const answers = [{ package: compared.open[0].package, result: 'independent', reason: 'None.' }];
  const refused = await world.observe('independence-record', {
    ...{ package: 2, answers, finding: 'PRIVATE-REVIEWER in src/a.mjs' },
  });
  assert.equal(refused.error?.code, 'FINDING_REPORTED');
  assert.equal(world.record().independence, undefined);
  await world.ok(world.observe('security-stop', { package: 2, localOnly: found('PRIVATE-R') }));
  const next = await world.next();
  assert.equal(next.action, 'finish-security-stop');
  assert.deepEqual(
    next.openDispatches.map((item) => item.package),
    [1],
  );
  const stopped = [refused];
  await assertStopped(world, stopped);
  assert.doesNotMatch(publicText(world, stopped), /PRIVATE-/);
});

test('a finding of the check of a waiting plan records no valid and stops the implementation', async (t) => {
  const world = await harness(t, {
    files: (number) => [number === 3 ? 'package-3.txt' : 'shared.txt'],
  });
  await drive(world, {
    order: byOrder('plan 1', 'plan 2', 'plan 3', 'implement 1'),
    until: (next) => next.action === 'recheck-plan',
  });
  assert.equal(world.package(3).state, 'implementing');
  const known = world.package(2).knownCommit;
  const input = recheckInput(world, 2, 'valid', { existingWeakness: 'found' });
  const refused = await world.observe('recheck-record', input);
  assert.equal(refused.error?.code, 'FINDING_REPORTED');
  assert.equal(world.package(2).knownCommit, known);
  await world.ok(world.observe('security-stop', { package: 2, localOnly: found('PRIVATE-C') }));
  const next = await world.next();
  assert.equal(next.action, 'finish-security-stop');
  assert.deepEqual(
    next.openDispatches.map((item) => item.package),
    [3],
  );
  const stopped = [refused];
  await assertStopped(world, stopped);
  assert.doesNotMatch(publicText(world, stopped), /PRIVATE-/);
});
