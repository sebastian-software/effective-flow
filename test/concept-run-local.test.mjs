// Unit tests of a local concept run, whose observer is a native Claude Code or Codex session: its
// identity, the start check, the limit of one package, the open stage as the next step, and what proves
// that a session ended. The sessions and their processes are simulated (`sessionMachine`); repositories,
// records and ledgers are real. The T3 Code cases are in `concept-run-core.test.mjs`.

import assert from 'node:assert/strict';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, test } from 'node:test';

import {
  RUNTIME_MODE_UNKNOWN,
  changeConceptRun,
  exitCodeFor,
  isLocalRun,
  markPackageDone,
  markPackageWaiting,
  observerIdentity,
  readObservedRun,
  recordPushedHead,
} from '../src/scripts/concept-run-core.mjs';
import {
  isAncestorProcess,
  processAncestors,
} from '../src/scripts/effective-flow-state-planning-claim-core.mjs';
import {
  BRANCH,
  OBSERVER,
  affectedFiles,
  createWorld,
  planText,
} from './support/concept-run-fixtures.mjs';
import { at, drive, harness, logged, states } from './support/concept-run-parallel-harness.mjs';

const HOSTS = ['claude-code', 'codex'];
const VARIABLE = { 'claude-code': 'CLAUDE_CODE_SESSION_ID', codex: 'CODEX_THREAD_ID' };
const OTHER = { 'claude-code': 'codex', codex: 'claude-code' };
const LOCAL_ONLY = { reportPath: '.effective-flow/private.md', findingId: 'S1' };
const MINUTE = 60_000;

const codes = (blockers) => blockers.map(({ code }) => code);
const mode = (host, runtimeMode, extra = {}) => ({ host: { kind: host, runtimeMode, ...extra } });

async function openedWorld(t, host = 'claude-code') {
  const world = await createWorld(t, { host });
  await world.openRun();
  return world;
}
const claimOf = (world) =>
  JSON.parse(readFileSync(join(world.claimsDir, world.claimFiles()[0]), 'utf8'));
// The deps of the current session with changes of its environment or its process view.
const seenAs = (world, options) => world.machine.deps(world.session, options);
const refusal = async (promise) => {
  const envelope = await promise;
  assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
  return envelope.error;
};
// Another session of the same host, from which every further call comes; returns the one before.
function switchSession(world, id = 'session-two', host = world.session.host) {
  const before = world.session;
  world.session = world.machine.start(host, id);
  return before;
}
const takeover = (world, extra = {}, deps) => world.observe('takeover', extra, deps);
// A stage in the order of a local run: dispatched, launched in this session, then used by `run-init`.
async function dispatched(world, number = 1) {
  const { dispatchId, baseCommit } = await world.ok(world.dispatch(number));
  await world.launched({ dispatchId });
  return { number, dispatchId, baseCommit };
}
async function used(world, number = 1) {
  return world.launched(await world.startThread(number));
}
const waitOf = (world, thread, kind = 'gate', minutes = 60) =>
  world.ok(world.autopilot('wait-record', { cwd: world.repo, runId: thread.runId, kind, minutes }));
const secure = (world, { runId }) =>
  world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId, kind: 'security', localOnly: LOCAL_ONLY },
    }),
  );
const change = (world, edit, deps) =>
  changeConceptRun(
    {
      ...{ runtimeRoot: world.repo, cwd: world.repo },
      ...{ conceptRunId: world.conceptRunId, threadId: world.session.id },
    },
    (run, time) => ({ data: edit(run, time) }),
    world.deps(deps),
  );

// ---------------------------------------------------------------------------------------------
// Identity and start check

for (const host of HOSTS) {
  test(`session-identity names the ID and the process of a ${host} session`, async (t) => {
    const world = await createWorld(t, { host });
    const { id, pid } = world.session;
    const before = world.snapshot();
    const identity = await world.ok(world.runRoots('session-identity', { host }));
    assert.deepEqual(identity, { host, threadId: id, process: { pid, pidStartTime: pid * 10 } });
    assert.deepEqual(world.snapshot(), before);
    const error = await refusal(world.runRoots('session-identity', { host: 't3-code' }));
    assert.equal(error.code, 'INVALID_INPUT');
    for (const [code, env] of [
      ['INSIDE_T3_CODE', { T3CODE_THREAD_ID: 'thread-t3' }],
      ['SESSION_ID_MISSING', { [VARIABLE[host]]: undefined }],
    ]) {
      const call = world.runRoots('session-identity', { host }, seenAs(world, { env }));
      assert.equal((await refusal(call)).code, code);
    }
  });

  test(`${host}: a native session with a fitting mode may start, every other one is named`, async (t) => {
    const world = await createWorld(t, { host });
    const before = world.snapshot();
    const ready = await world.ok(world.startCheck());
    assert.deepEqual([ready.result, ready.notices], ['ready', []]);
    const unknown = await world.ok(world.startCheck(mode(host, 'unknown')));
    assert.deepEqual([unknown.result, unknown.notices], ['ready', [RUNTIME_MODE_UNKNOWN]]);
    for (const [code, overrides, env] of [
      ['runtime-mode-unsupported', mode(host, 'restricted')],
      ['runtime-mode-unsupported', mode(host, 'plan')],
      ['runtime-mode-unsupported', { host: { kind: host } }],
      ['inside-t3-code', {}, { T3CODE_THREAD_ID: 'thread-t3' }],
      ['session-id-missing', {}, { [VARIABLE[host]]: undefined }],
      ['session-id-mismatch', mode(host, 'full-access', { threadId: 'typed-by-hand' })],
    ]) {
      const deps = seenAs(world, { env });
      const checked = await world.ok(world.startCheck(overrides, deps));
      assert.deepEqual(codes(checked.blockers), [code]);
      const refused = await refusal(world.open(overrides, deps));
      assert.deepEqual([refused.code, codes(refused.details.blockers)], ['START_BLOCKED', [code]]);
    }
    assert.deepEqual(world.snapshot(), before);
  });
}

test('a headless Claude Code session is refused, a headless Codex one cannot be told apart', async (t) => {
  const claude = await createWorld(t, { host: 'claude-code' });
  for (const env of [
    { CLAUDE_CODE_SESSION_ATTENDED: '0' },
    { CLAUDE_CODE_ENTRYPOINT: 'sdk-cli' },
  ]) {
    const checked = await claude.ok(claude.startCheck({}, seenAs(claude, { env })));
    assert.deepEqual(codes(checked.blockers), ['session-headless']);
  }
  const attended = { CLAUDE_CODE_SESSION_ATTENDED: '1', CLAUDE_CODE_ENTRYPOINT: 'cli' };
  const data = await claude.ok(claude.startCheck({}, seenAs(claude, { env: attended })));
  assert.equal(data.result, 'ready');
  const codex = await createWorld(t, { host: 'codex' });
  const env = { CODEX_CI: '1' };
  assert.equal((await codex.ok(codex.startCheck({}, seenAs(codex, { env })))).result, 'ready');
});

test('T3 Code keeps its one mode and ignores the variables of its provider', async (t) => {
  const world = await createWorld(t);
  const env = { ...world.deps().env, T3CODE_THREAD_ID: OBSERVER, CLAUDE_CODE_SESSION_ID: 'inner' };
  const host = { kind: 't3-code', threadId: OBSERVER, runtimeMode: 'unknown' };
  const unknown = await world.ok(world.startCheck({ host }, { env }));
  assert.deepEqual(codes(unknown.blockers), ['runtime-mode-unsupported']);
  assert.deepEqual(unknown.notices, []);
  const opened = await world.ok(world.open({}, { env }));
  assert.equal(isLocalRun(opened.run), false);
  assert.deepEqual(await observerIdentity({ host: 't3-code', threadId: OBSERVER }, { env }), {
    ...{ host: 't3-code', threadId: OBSERVER, process: null },
  });
});

for (const host of HOSTS) {
  test(`${host}: the record and the claim name the session and its process`, async (t) => {
    const world = await createWorld(t, { host });
    const { run } = await world.openRun();
    const { id, pid } = world.session;
    assert.deepEqual(run.observer, { host, threadId: id });
    assert.ok(isLocalRun(run) && run.schemaVersion === 1);
    const claim = claimOf(world);
    assert.deepEqual([claim.pid, claim.pidStartTime, claim.hostname], [pid, pid * 10, 'box']);
    // The same session gets its run back.
    const again = await world.ok(world.open());
    assert.deepEqual([again.opened, again.conceptRunId], [false, world.conceptRunId]);
    const [listed] = (await world.ok(world.runRoots('run-list'))).runs;
    assert.deepEqual([listed.observer, listed.host, listed.liveness], [id, host, 'alive']);
  });

  // Invariant: a session that is not the observer writes nothing, through none of the helpers.
  test(`${host}: a write needs the environment of the observing session`, async (t) => {
    const world = await openedWorld(t, host);
    const thread = await world.planThread(1);
    await world.ok(world.collect(thread));
    const { path, checkout } = world.package(1).plan;
    const input = {
      ...{ runtimeRoot: world.repo, cwd: world.repo },
      ...{ conceptRunId: world.conceptRunId, threadId: world.session.id },
    };
    const before = world.snapshot();
    for (const [code, env] of [
      ['NOT_OBSERVER', { [VARIABLE[host]]: 'session-of-a-worker' }],
      ['SESSION_ID_MISSING', { [VARIABLE[host]]: undefined }],
      ['INSIDE_T3_CODE', { T3CODE_THREAD_ID: 'thread-t3' }],
    ]) {
      const deps = seenAs(world, { env });
      for (const refused of [
        await world.observe('run-resume', {}, deps),
        await world.observe('close', {}, deps),
        await world.observe('package-rework', { package: 1, reason: 'No.' }, deps),
        await world.run('run-next', {}, deps),
        await world.approvePlan(1, { path, checkout }, {}, deps),
      ]) {
        assert.equal(refused.error?.code, code, JSON.stringify(refused));
      }
      // What the helper of the integration branch reads and writes through.
      await assert.rejects(readObservedRun(input, world.deps(deps)), { code });
      await assert.rejects(
        change(world, () => null, deps),
        { code },
      );
    }
    const typed = await world.run('close', { threadId: 'typed-by-hand' });
    assert.deepEqual([typed.error?.code, exitCodeFor(typed)], ['NOT_OBSERVER', 3]);
    assert.deepEqual(world.snapshot(), before);
    // The environment is enough: neither call states an ID.
    assert.equal((await world.next()).action, 'approve');
    await world.ok(world.approvePlan(1));
  });
}

// ---------------------------------------------------------------------------------------------
// Limit and next step

test('a local run has one open dispatch and one package in progress', async (t) => {
  const world = await openedWorld(t);
  await dispatched(world, 1);
  const beside = await refusal(world.dispatch(3));
  assert.deepEqual([beside.code, beside.details.packages], ['THREAD_LIMIT', [1]]);
  const thread = await (async () => {
    const other = await openedWorld(t);
    await other.plannedPackage(1);
    return { other, error: await refusal(other.dispatch(3)) };
  })();
  assert.deepEqual([thread.error.code, thread.error.details.packages], ['PACKAGE_LIMIT', [1]]);
  const next = await thread.other.next();
  assert.deepEqual([next.action, next.package], ['implement', 1]);
});

test('a package that waits for test capacity is overtaken only after the independence check', async (t) => {
  const world = await openedWorld(t);
  const plan = (number) =>
    planText({ number, extra: affectedFiles(number === 1 ? 'one.txt' : 'three.txt') });
  await world.plannedPackage(1, { text: plan(1) });
  const thread = await world.launched(await world.implementThread(1));
  await world.ok(world.collect(thread));
  assert.equal((await world.next()).action, 'integrate');
  await change(world, (run, time) => markPackageWaiting(run, 1, time));
  const next = await world.next();
  assert.deepEqual([next.action, next.package], ['plan', 3]);
  await world.plannedPackage(3, { text: plan(3) });
  const check = await world.next();
  assert.deepEqual([check.action, check.package], ['check-independence', 3]);
  assert.equal((await refusal(world.dispatch(3, 'implement'))).code, 'INDEPENDENCE_UNKNOWN');
  await world.judge(3);
  assert.equal((await world.next()).action, 'implement');
});

test('the open stage of a local run is the next step, with all it takes to continue it', async (t) => {
  for (const host of HOSTS) {
    const world = await openedWorld(t, host);
    const { dispatchId, baseCommit, message } = await world.ok(world.dispatch(1));
    assert.equal(message, undefined, 'no thread is told anything');
    const notesPath = join(world.state, `.wisdom-accumulation-${world.conceptRunId}.tmp.md`);
    const step = async () => {
      const { action, skipped, waiting, queued, blocked, notStarted, conceptRunId, ...stage } =
        await world.next();
      assert.deepEqual([action, conceptRunId], ['continue-stage', world.conceptRunId]);
      assert.deepEqual([skipped, waiting, queued, blocked, notStarted].flat(), [
        // Package 4 needs 2, which needs the open package 1: neither is skipped nor waits for capacity.
      ]);
      return stage;
    };
    const stage = { package: 1, stage: 'plan', dispatchId, baseCommit, notesPath };
    const unused = { used: false, ledgerRunId: null, checkout: null };
    assert.deepEqual(await step(), { ...stage, ...unused, sessionId: null });
    const foreign = { dispatchId, launchedThreadId: 'thread-package' };
    assert.equal(
      (await refusal(world.observe('dispatch-launched', foreign))).code,
      'INVALID_INPUT',
    );
    await world.launched({ dispatchId });
    const sessionId = world.session.id;
    assert.deepEqual(await step(), { ...stage, ...unused, sessionId });
    const checkout = world.worktree(baseCommit);
    const { runId } = await world.ok(
      world.autopilot('run-init', world.initInput({ checkout, dispatchId })),
    );
    const known = { ...stage, used: true, ledgerRunId: runId, sessionId, checkout };
    assert.deepEqual(await step(), known);
    // A session that was resumed, and one after a compaction, get the same stage.
    world.machine.end(world.session);
    world.machine.resume(world.session);
    assert.deepEqual(await step(), known);
    await world.ok(world.close(runId, 'no-pull-request'));
    assert.equal((await world.next()).action, 'collect');
  }
});

test('a collection that broke off after giving the dispatch up is repeated, not continued', async (t) => {
  const world = await openedWorld(t);
  const { dispatchId } = await dispatched(world);
  const unwritten = readFileSync(world.recordPath(), 'utf8');
  const collect = () => world.collect({ number: 1, dispatchId }, { threadEnded: true });
  await world.ok(collect());
  writeFileSync(world.recordPath(), unwritten);
  assert.equal((await world.next()).action, 'collect');
  assert.equal((await world.ok(world.collect({ number: 1, dispatchId }))).result, 'lost');
  assert.equal((await world.next()).action, 'plan');
});

// ---------------------------------------------------------------------------------------------
// Restart and takeover

test('a stage whose session ended between the launch and run-init starts again', async (t) => {
  const world = await openedWorld(t);
  const { dispatchId } = await dispatched(world);
  const old = switchSession(world);
  world.machine.end(old);
  await world.ok(takeover(world));
  await world.ok(world.observe('run-resume'));
  const next = await world.next();
  assert.deepEqual(
    [next.action, next.used, next.sessionId, next.dispatchId],
    ['continue-stage', false, old.id, dispatchId],
  );
  // The dispatch names another session, so it is not handed out again.
  assert.equal((await refusal(world.dispatch(1))).code, 'DISPATCH_UNRESOLVED');
  const lost = await world.ok(world.collect({ number: 1, dispatchId }, { threadEnded: true }));
  assert.deepEqual([lost.result, lost.state], ['lost', 'open']);
  const again = await dispatched(world);
  assert.notEqual(again.dispatchId, dispatchId);
  assert.deepEqual(world.package(1).lost, { plan: 1, implement: 0 });
});

for (const host of HOSTS) {
  test(`${host}: another session takes over after a proven end or the user's word`, async (t) => {
    const world = await openedWorld(t, host);
    const { pid } = world.session;
    const old = switchSession(world);
    const before = world.snapshot();
    const held = await refusal(world.open());
    assert.deepEqual(
      [held.code, held.details.host, held.details.threadId, held.details.liveness],
      ['CONCEPT_CLAIMED', host, old.id, 'alive'],
    );
    const unproven = await refusal(takeover(world));
    assert.equal(unproven.code, 'OBSERVER_UNPROVEN');
    assert.deepEqual(unproven.details, {
      ...{ observer: old.id, host, liveness: 'alive' },
      process: { pid, pidStartTime: pid * 10, hostname: 'box' },
    });
    const about = { oldObserver: { threadId: 'session-zero' }, sessionGone: true };
    assert.equal((await refusal(takeover(world, about))).code, 'OBSERVER_CHANGED');
    assert.deepEqual(world.snapshot(), before);

    // The user's statement about exactly this session.
    const said = { oldObserver: { threadId: old.id }, sessionGone: true };
    assert.equal((await world.ok(takeover(world, said))).takenOver, true);
    assert.deepEqual(world.record().observer, { host, threadId: world.session.id });
    assert.equal(claimOf(world).pid, world.session.pid);

    // The process proves the next one.
    const second = switchSession(world, 'session-three');
    world.machine.end(second);
    assert.equal((await world.ok(takeover(world))).takenOver, true);
    assert.deepEqual(
      world.record().takeovers.map(({ from, to }) => [from, to]),
      [
        [old.id, second.id],
        [second.id, 'session-three'],
      ],
    );
    assert.equal((await world.ok(takeover(world))).takenOver, false);
  });
}

test('a new conversation in the same process and an unknown start time lead to the question', async (t) => {
  const world = await openedWorld(t);
  const cleared = { ...world.session, id: 'session-cleared' };
  world.session = cleared;
  const same = await refusal(takeover(world));
  assert.deepEqual([same.code, same.details.liveness], ['OBSERVER_UNPROVEN', 'alive']);

  // The number belongs to a new process: only a recorded start time tells it apart.
  const old = switchSession(world);
  world.machine.processes.set(old.pid, { name: 'node', parent: 1, start: 1 });
  const claimFile = join(world.claimsDir, world.claimFiles()[0]);
  const stored = claimOf(world);
  writeFileSync(claimFile, `${JSON.stringify({ ...stored, pidStartTime: null })}\n`);
  assert.equal((await refusal(takeover(world))).code, 'OBSERVER_UNPROVEN');
  writeFileSync(claimFile, `${JSON.stringify(stored)}\n`);
  assert.equal((await world.ok(takeover(world))).takenOver, true);
});

// Without a start time, as on macOS, a process that is missing is still proof; a present one is not.
test('a missing process without a start time ends the session without a question', async (t) => {
  const world = await openedWorld(t);
  const claimFile = join(world.claimsDir, world.claimFiles()[0]);
  writeFileSync(claimFile, `${JSON.stringify({ ...claimOf(world), pidStartTime: null })}\n`);
  world.machine.end(switchSession(world));
  assert.equal((await world.ok(takeover(world))).takenOver, true);
});

// Invariant: in an isolated process view every foreign process looks ended, so its absence is no proof.
test('an isolated process view leads to the question', async (t) => {
  for (const host of HOSTS) {
    const world = await openedWorld(t, host);
    const old = switchSession(world);
    world.machine.end(old);
    const isolated = seenAs(world, { isolated: true });
    const before = world.snapshot();
    const refused = await refusal(takeover(world, {}, isolated));
    assert.deepEqual([refused.code, refused.details.liveness], ['OBSERVER_UNPROVEN', 'unknown']);
    const pruned = await world.ok(world.run('run-prune', {}, isolated));
    assert.deepEqual([pruned.reason, pruned.liveness], ['observer-unproven', 'unknown']);
    assert.deepEqual(world.snapshot(), before);
    // The word of the user is enough, once it names the session; no process is stored that nobody saw.
    for (const refused of [
      await takeover(world, { sessionGone: true }, isolated),
      await world.run('run-prune', { sessionGone: true }, isolated),
    ]) {
      const { code, details } = refused.error;
      assert.deepEqual([code, details.field], ['INVALID_INPUT', 'oldObserver']);
    }
    assert.deepEqual(world.snapshot(), before);
    const said = { oldObserver: { threadId: old.id }, sessionGone: true };
    await world.ok(takeover(world, said, isolated));
    assert.deepEqual([claimOf(world).pid, claimOf(world).pidStartTime], [null, null]);
  }
});

test('an open run stays on its host', async (t) => {
  for (const host of HOSTS) {
    const world = await openedWorld(t, host);
    const old = switchSession(world, 'session-two', OTHER[host]);
    world.machine.end(old);
    const said = { oldObserver: { threadId: old.id }, sessionGone: true };
    const refused = await refusal(takeover(world, said));
    assert.deepEqual(
      [refused.code, refused.details],
      ['HOST_MISMATCH', { host, callerHost: OTHER[host] }],
    );
    const t3 = seenAs(world, { env: { T3CODE_THREAD_ID: 'thread-t3' } });
    const fromT3 = await refusal(takeover(world, { threadId: 'thread-t3' }, t3));
    assert.deepEqual([fromT3.code, fromT3.details.callerHost], ['HOST_MISMATCH', 't3-code']);
  }
  const world = await createWorld(t);
  await world.openRun();
  const machine = (await createWorld(t, { host: 'codex', approve: false })).machine;
  const session = machine.start('codex', 'session-one');
  const oldObserver = { threadId: OBSERVER, runningTurn: false, unsettledWork: false };
  const local = { threadId: session.id, oldObserver };
  const refused = await refusal(world.run('takeover', local, machine.deps(session)));
  assert.deepEqual([refused.code, refused.details.host], ['HOST_MISMATCH', 't3-code']);
  // The evidence of one host is none on the other.
  for (const input of [
    { threadId: 'thread-new' },
    { threadId: 'thread-new', oldObserver: { threadId: OBSERVER } },
    { threadId: 'thread-new', oldObserver, sessionGone: true },
  ]) {
    assert.equal((await refusal(world.run('takeover', input))).code, 'INVALID_INPUT');
  }
  const resume = await refusal(world.observe('run-resume', { oldObserver, sessionGone: true }));
  assert.deepEqual([resume.code, resume.details.field], ['INVALID_INPUT', 'oldObserver']);
});

// Invariant: a replaced session gets neither the stage nor the notes of the session that replaced it.
test('a replaced session that the user resumes gets no stage and writes nothing', async (t) => {
  const world = await openedWorld(t);
  await used(world);
  const old = switchSession(world);
  world.machine.end(old);
  const unwritten = readFileSync(world.recordPath(), 'utf8');
  await world.ok(takeover(world));
  const taken = readFileSync(world.recordPath(), 'utf8');
  const current = world.session;
  world.session = world.machine.resume(old);
  // Also while the takeover has not reached the record yet.
  for (const record of [taken, unwritten]) {
    writeFileSync(world.recordPath(), record);
    const before = world.snapshot();
    for (const refused of [
      await world.run('run-next'),
      await world.observe('run-resume'),
      await world.observe('close'),
    ]) {
      assert.equal(refused.error?.code, 'NOT_OBSERVER', JSON.stringify(refused));
    }
    assert.deepEqual(world.snapshot(), before);
  }
  world.session = current;
  // The repeated takeover needs no new evidence: its claim was written on it.
  assert.equal((await world.ok(takeover(world))).takenOver, true);
  assert.equal((await world.next()).action, 'continue-stage');
});

test('run-resume stores the process of a resumed session, other calls only forget a wrong one', async (t) => {
  const world = await openedWorld(t);
  const first = world.session.pid;
  world.machine.end(world.session);
  world.machine.resume(world.session);
  await world.next();
  assert.deepEqual([claimOf(world).pid, claimOf(world).pidStartTime], [null, null]);
  await change(world, () => null);
  assert.equal(claimOf(world).pid, null);
  await world.ok(world.observe('run-resume'));
  const { pid } = world.session;
  assert.notEqual(pid, first);
  assert.deepEqual([claimOf(world).pid, claimOf(world).pidStartTime], [pid, pid * 10]);
  const before = world.snapshot();
  await world.next();
  assert.deepEqual(world.snapshot(), before, 'the right process stays');
  world.machine.end(world.session);
  world.machine.resume(world.session);
  await change(world, () => null);
  assert.equal(claimOf(world).pid, null, 'a write forgets it too');
});

// Invariant: one conversation open in two processes has one session ID, but never two observers.
for (const host of HOSTS) {
  test(`${host}: a second process of the living session is refused until the user's word`, async (t) => {
    const world = await openedWorld(t, host);
    const { dispatchId } = await dispatched(world);
    const first = { ...world.session };
    world.machine.resume(world.session);
    const second = world.session;
    const before = world.snapshot();
    const [listed] = (await world.ok(world.runRoots('run-list'))).runs;
    assert.deepEqual([listed.liveness, listed.ownProcess], ['alive', false]);
    const own = { oldObserver: { threadId: second.id }, sessionGone: true };
    const other = { oldObserver: { threadId: 'session-zero' }, sessionGone: true };
    for (const refused of [
      await world.observe('run-resume'),
      await world.run('run-next'),
      await world.collect({ number: 1, dispatchId }, { threadEnded: true }),
      await world.observe('close'),
      await takeover(world),
    ]) {
      assert.equal(refused.error?.code, 'OBSERVER_UNPROVEN', JSON.stringify(refused));
      assert.deepEqual(refused.error.details, {
        ...{ observer: second.id, host, liveness: 'alive' },
        process: { pid: first.pid, pidStartTime: first.pid * 10, hostname: 'box' },
      });
    }
    await assert.rejects(
      change(world, () => null),
      { code: 'OBSERVER_UNPROVEN' },
    );
    assert.equal((await refusal(world.observe('run-resume', other))).code, 'OBSERVER_CHANGED');
    const unnamed = await refusal(world.observe('run-resume', { sessionGone: true }));
    assert.deepEqual([unnamed.code, unnamed.details.field], ['INVALID_INPUT', 'oldObserver']);
    assert.deepEqual(world.snapshot(), before);
    // The first process goes on undisturbed.
    world.session = first;
    assert.equal((await world.next()).action, 'continue-stage');
    assert.deepEqual(world.snapshot(), before);

    world.session = second;
    const resumed = await world.ok(world.observe('run-resume', own));
    assert.equal(resumed.openDispatches[0].dispatchId, dispatchId);
    assert.equal(claimOf(world).pid, second.pid);
    assert.equal((await world.next()).action, 'continue-stage');
    // Now the first one is the second.
    world.session = first;
    assert.equal((await refusal(world.run('run-next'))).code, 'OBSERVER_UNPROVEN');
  });
}

test('a caller that cannot prove a second process forgets the stored one as before', async (t) => {
  const world = await openedWorld(t);
  const claimFile = join(world.claimsDir, world.claimFiles()[0]);
  const stored = claimOf(world);
  world.machine.resume(world.session);
  for (const [claim, options] of [
    [{ ...stored, pidStartTime: null }],
    [{ ...stored, hostname: 'other-box' }],
    [stored, { env: { CLAUDE_PID: undefined } }],
  ]) {
    writeFileSync(claimFile, `${JSON.stringify(claim)}\n`);
    await world.ok(world.run('run-next', {}, seenAs(world, options)));
    assert.equal(claimOf(world).pid, null);
  }
});

test('an opening that broke off is finished by its resumed session with the new process', async (t) => {
  const world = await openedWorld(t);
  rmSync(world.recordPath());
  world.machine.end(world.session);
  world.machine.resume(world.session);
  const opened = await world.ok(world.open());
  assert.deepEqual([opened.opened, opened.conceptRunId], [true, world.conceptRunId]);
  assert.equal(claimOf(world).pid, world.session.pid);

  // Beside the living process only on the user's word, which `takeover` takes: there is no record yet.
  rmSync(world.recordPath());
  world.machine.resume(world.session);
  const before = world.snapshot();
  assert.equal((await refusal(world.open())).code, 'OBSERVER_UNPROVEN');
  assert.deepEqual(world.snapshot(), before);
  const said = { oldObserver: { threadId: world.session.id }, sessionGone: true };
  const taken = await world.ok(takeover(world, said));
  assert.deepEqual([taken.takenOver, taken.recorded], [false, false]);
  assert.equal((await world.ok(world.open())).conceptRunId, world.conceptRunId);
  assert.equal(claimOf(world).pid, world.session.pid);
});

// ---------------------------------------------------------------------------------------------
// Waits and settling

test('a wait of a stage ends with its session in a local run', async (t) => {
  for (const newSession of [false, true]) {
    const world = await openedWorld(t);
    const thread = await used(world);
    await waitOf(world, thread);
    assert.equal((await world.ok(world.collect(thread))).result, 'pending');
    if (newSession) {
      world.machine.end(switchSession(world));
      await world.ok(takeover(world));
    }
    const lost = await world.ok(world.collect(thread, { threadEnded: true }));
    assert.deepEqual([lost.result, lost.state], ['lost', 'open']);
    assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
  }
});

test('a session that died in run-init leaves its claim until it can be judged', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const thread = await world.launched(await world.startImplementation(1));
  rmSync(world.receiptPath(thread.dispatchId));
  rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
  world.machine.end(switchSession(world));
  await world.ok(takeover(world));
  const early = await world.ok(world.collect(thread, { threadEnded: true }));
  assert.deepEqual([early.result, early.reason], ['pending', 'claim-recent']);
  world.clock += 61_000;
  assert.equal((await world.ok(world.collect(thread, { threadEnded: true }))).result, 'lost');
  assert.deepEqual(world.implementationClaims(), []);
});

test('close keeps the claim while its own stage is too young to judge', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const thread = await world.launched(await world.startImplementation(1));
  rmSync(world.receiptPath(thread.dispatchId));
  rmSync(join(world.ledgerDir, thread.runId), { recursive: true });
  const refused = await refusal(world.observe('close'));
  assert.deepEqual(
    [refused.code, refused.details.dispatches[0].reason],
    ['DISPATCH_OPEN', 'claim-recent'],
  );
  assert.deepEqual([world.record().status, world.claimFiles().length], ['open', 1]);
  world.clock += 61_000;
  await world.ok(world.observe('close'));
  assert.deepEqual([world.claimFiles(), world.implementationClaims()], [[], []]);
});

test('close settles the open stage of its own session before the claim goes', async (t) => {
  const world = await openedWorld(t);
  await world.plannedPackage(1);
  const thread = await world.launched(await world.startImplementation(1));
  await waitOf(world, thread);
  await world.ok(world.observe('close'));
  assert.equal(world.record().status, 'closed');
  assert.equal(world.package(1).dispatches.at(-1).result, 'lost');
  assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
  assert.deepEqual([world.claimFiles(), world.implementationClaims()], [[], []]);
});

test('a repeated close removes the leftover claim also from a second process', async (t) => {
  const world = await openedWorld(t);
  const claimFile = join(world.claimsDir, world.claimFiles()[0]);
  const leftover = readFileSync(claimFile, 'utf8');
  await world.ok(world.observe('close'));
  // A crash between the record and the claim, while the first process still lives.
  writeFileSync(claimFile, leftover);
  world.machine.resume(world.session);
  assert.equal((await world.ok(world.observe('close'))).claim, 'removed');
  assert.deepEqual(world.claimFiles(), []);
});

test('close tells of a private finding nobody collected, once', async (t) => {
  const world = await openedWorld(t);
  await secure(world, await used(world));
  const refused = await refusal(world.observe('close'));
  assert.deepEqual([refused.code, refused.details.localOnly], ['SECURITY_STOP_FOUND', LOCAL_ONLY]);
  assert.equal(world.record().status, 'open');
  assert.equal((await world.next()).action, 'finish-security-stop');
  await world.ok(world.observe('close'));
});

// A run on this host with package 1 finished, closed by its session.
async function closedRun(t, host = 'claude-code') {
  const world = await openedWorld(t, host);
  await world.plannedPackage(1);
  const thread = await world.launched(await world.implementThread(1));
  await world.ok(world.collect(thread));
  world.git('update-ref', `refs/remotes/${BRANCH}`, thread.headOid);
  await change(world, (run) => {
    markPackageDone(run, 1, thread.headOid);
    recordPushedHead(run, thread.headOid);
  });
  await world.ok(world.observe('close'));
  return { world, previousRunId: world.conceptRunId };
}
const continued = (world, previousRunId, kind) =>
  world.runRoots('continue', {
    ...world.startInput({ previousRunId, pullRequestState: 'open', ...mode(kind, 'full-access') }),
  });

test('a closed run without an open dispatch continues on any host', async (t) => {
  const { world, previousRunId } = await closedRun(t);
  // An open dispatch as an older close could leave it: only its own host can judge it.
  const closed = readFileSync(world.recordPath(), 'utf8');
  world.editRecord(({ packages }) => {
    packages[2].state = 'planning';
    packages[2].dispatches = [
      {
        ...{ dispatchId: `pd-${'a'.repeat(16)}`, stage: 'plan', baseCommit: world.head },
        ...{ time: '2026-12-28T09:00:00.000Z', threadId: world.session.id, result: null },
      },
    ];
  });
  switchSession(world, 'session-two', 'codex');
  const refused = await refusal(continued(world, previousRunId, 'codex'));
  assert.deepEqual([refused.code, refused.details.host], ['HOST_MISMATCH', 'claude-code']);
  writeFileSync(world.recordPath(), closed);
  const data = await world.ok(continued(world, previousRunId, 'codex'));
  assert.deepEqual(data.run.observer, { host: 'codex', threadId: 'session-two' });
  assert.equal(data.run.packages[0].state, 'done');
});

test('run-prune ends a local run on its process or the word of the user', async (t) => {
  for (const [proof, end] of [
    [{}, true],
    [{ oldObserver: { threadId: 'session-one' }, sessionGone: true }, false],
  ]) {
    const world = await openedWorld(t);
    const thread = await used(world);
    await waitOf(world, thread);
    const old = switchSession(world);
    const before = world.snapshot();
    const kept = await world.ok(world.run('run-prune'));
    assert.deepEqual(
      [kept.result, kept.reason, kept.observer, kept.liveness],
      ['retained', 'observer-unproven', old.id, 'alive'],
    );
    const changed = { oldObserver: { threadId: 'session-zero' }, sessionGone: true };
    assert.equal((await world.ok(world.run('run-prune', changed))).reason, 'observer-changed');
    assert.deepEqual(world.snapshot(), before);
    if (end) world.machine.end(old);
    const data = await world.ok(world.run('run-prune', proof));
    assert.deepEqual([data.result, data.closed], ['removed', true]);
    assert.equal(world.ledger(thread.runId).outcome, 'package-lost');
    assert.deepEqual([world.claimFiles(), existsSync(world.runDir())], [[], false]);
  }
});

// ---------------------------------------------------------------------------------------------
// Process tree

describe('the ancestors of a helper', () => {
  test('ps answers where procfs does not, without a start time', async () => {
    const table = { 30: '20 /bin/zsh', 20: '  10 /Applications/My Tools/codex', 10: '1 login' };
    const calls = [];
    const runner = async ({ executable, args }) => {
      const pid = Number(args.at(-1));
      calls.push([executable, pid]);
      return { status: table[pid] ? 0 : 1, stdout: `${table[pid] ?? ''}\n` };
    };
    const deps = { parentPid: 30, readProcStat: () => undefined };
    const ancestors = await processAncestors({ runner }, deps);
    assert.deepEqual(
      ancestors.map(({ pid, name, pidStartTime }) => [pid, name, pidStartTime]),
      [
        [30, 'zsh', null],
        [20, 'codex', null],
        [10, 'login', null],
      ],
    );
    assert.deepEqual(calls[0], ['ps', 30]);
    assert.equal(isAncestorProcess({ pid: 20, pidStartTime: null }, ancestors), true);
    assert.equal(isAncestorProcess({ pid: 21, pidStartTime: null }, ancestors), false);
  });

  test('a reused number is no ancestor, and a tree that loops ends', async () => {
    const between = Array.from({ length: 17 }, () => '0').join(' ');
    const readProcStat = (pid) => `${pid} (a (b) c) S ${pid === 5 ? 6 : 5} ${between} 7 0`;
    const ancestors = await processAncestors({}, { parentPid: 5, readProcStat });
    assert.equal(ancestors[0].name, 'a (b) c');
    assert.ok(ancestors.length < 100);
    assert.equal(isAncestorProcess({ pid: 6, pidStartTime: 7 }, ancestors), true);
    assert.equal(isAncestorProcess({ pid: 6, pidStartTime: 8 }, ancestors), false);
  });
});

// ---------------------------------------------------------------------------------------------
// A whole run

test('a local run takes three packages one after another to one pull request', async (t) => {
  for (const host of HOSTS) {
    const world = await harness(t, { host, packages: { 1: [], 2: [1], 3: [] } });
    // The first session ends while it implements package 2; the next one repeats only that stage.
    const stopped = await drive(world, {
      until: (next) =>
        next.action === 'continue-stage' && next.stage === 'implement' && next.package === 2,
    });
    const finished = world.record().packages[0];
    world.machine.end(switchSession(world));
    await world.ok(takeover(world));
    await world.ok(world.observe('run-resume'));
    const { dispatchId } = await world.next();
    assert.equal(dispatchId, stopped.dispatchId);
    await world.ok(world.collect({ number: 2, dispatchId }, { threadEnded: true }));
    assert.equal((await drive(world)).action, 'end');
    assert.deepEqual(states(world), ['done', 'done', 'done']);
    assert.deepEqual(world.record().packages[0], finished, 'package 1 is unchanged');
    assert.equal(logged(world, /^start implement 2$/).length, 2);
    assert.equal(logged(world, /^start plan /).length, 3);
    assert.ok(at(world, 'end implement 1') < at(world, 'start plan 2'));
    assert.ok(at(world, 'end implement 2') < at(world, 'start plan 3'));
    assert.equal(world.forge.pulls.length, 1);
  }
});
