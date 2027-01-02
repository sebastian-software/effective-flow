// The overview of a concept run that a native Claude Code or Codex session leads. Only that session may
// ask for the next step, so every other view shows the run from read-only data alone.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { executeOperation, selectNextStep } from '../src/scripts/overview-core.mjs';
import {
  CONCEPT_FILE,
  GIT_ENV,
  PLAN_DIR,
  CONCEPT_DIR,
  createWorld,
} from './support/concept-run-fixtures.mjs';

const PLAIN = Object.fromEntries(
  Object.entries(GIT_ENV).filter(([key]) => !/^(?:T3CODE|CLAUDE|CODEX)/.test(key)),
);

// What `collect` shows from one session, with the step its seed leads to. It never writes.
async function view(world, { env, ...seen } = {}) {
  const before = world.snapshot();
  const { runner, ...deps } = { ...world.deps(), ...seen };
  const collected = await executeOperation(
    'collect',
    {
      ...{ cwd: world.repo, planDir: PLAN_DIR, conceptDir: CONCEPT_DIR, baseBranch: 'integration' },
      subject: { kind: 'none' },
    },
    { runner, env: env ?? deps.env, now: deps.now, stateDeps: { ...deps, ...(env && { env }) } },
  );
  assert.equal(collected.ok, true, JSON.stringify(collected.error));
  assert.deepEqual(world.snapshot(), before, 'the overview only reads');
  const { markers, nextStepSeed } = collected.data;
  const step = await executeOperation('next-step', nextStepSeed);
  assert.equal(step.ok, true, JSON.stringify(step.error));
  assert.equal(markers.conceptRuns.state, 'ok');
  return { run: markers.conceptRuns.runs[0], item: nextStepSeed.items[0], step: step.data };
}

for (const host of ['claude-code', 'codex']) {
  test(`${host}: every session sees the run, only its own one the step`, async (t) => {
    const world = await createWorld(t, { host });
    await world.openRun();
    const { dispatchId } = await world.ok(world.dispatch(1));
    await world.launched({ dispatchId });
    const observer = world.session;
    const foreign = world.machine.start(host, 'session-two');
    const t3 = { ...world.deps().env, T3CODE_THREAD_ID: 'thread-t3' };
    const running = [{ package: 1, stage: 'plan' }];
    for (const [label, seen, action, liveness = 'alive'] of [
      ['observer', {}, 'continue-stage'],
      ['foreign session', world.machine.deps(foreign), null],
      ['inside T3 Code', { env: t3 }, null],
      ['no session ID', { env: PLAIN }, null],
      ['ended session', 'end', null, 'dead'],
    ]) {
      if (seen === 'end') world.machine.end(observer);
      const { run, item, step } = await view(
        world,
        seen === 'end' ? world.machine.deps(foreign) : seen,
      );
      assert.deepEqual(
        [run.state, run.status, run.host, run.liveness, run.next?.action ?? null],
        ['valid', 'open', host, liveness, action],
        label,
      );
      assert.deepEqual(run.running, running, label);
      assert.equal(run.observer, observer.id, label);
      assert.deepEqual([item.conceptRun.local, item.conceptRun.action], [true, action], label);
      // No thread to watch: the start is the only step.
      const { primary, alternative } = step;
      assert.deepEqual(
        [primary.action, primary.tool, primary.args.path, primary.fact.code, alternative],
        ['run-tool', 'autopilot', CONCEPT_FILE, 'concept-run-open', null],
        label,
      );
    }
  });
}

// A session that was resumed has a new process; `run-next` would take the old one out of the claim.
test('the overview of a resumed observer leaves the claim alone', async (t) => {
  for (const [host, liveness] of [
    ['claude-code', 'dead'],
    ['claude-code', 'alive'],
    ['codex', 'dead'],
    ['codex', 'alive'],
  ]) {
    const world = await createWorld(t, { host });
    await world.openRun();
    if (liveness === 'dead') world.machine.end(world.session);
    world.machine.resume(world.session);
    const { run } = await view(world);
    assert.deepEqual([run.liveness, run.next], [liveness, null]);
    // A session that does not find its own process, where `run-next` would write instead of refusing.
    const hidden = world.machine.deps(world.session, { env: { CLAUDE_PID: undefined } });
    assert.equal((await view(world, hidden)).run.next, null);
  }
});

test('next-step: a local run offers only its start, also beside a thread of the same ID', () => {
  const step = (conceptRun) =>
    selectNextStep({
      ...{ mode: 'subject', subjectKind: 'concept', claimedPrs: [] },
      items: [
        {
          concept: { path: CONCEPT_FILE, workPackages: 3, unplannedPackage: 2 },
          conceptRun: { status: 'open', unfinished: true, local: true, ...conceptRun },
          sessions: [
            { threadId: 'session-one', status: 'running', minutesSinceActivity: 1, via: 'none' },
          ],
        },
      ],
    });
  for (const [action, code] of [
    ['continue-stage', 'concept-run-open'],
    [null, 'concept-run-open'],
    ['paused', 'concept-run-paused'],
  ]) {
    const { primary, alternative } = step({ action, observer: 'session-one' });
    assert.deepEqual(
      [primary.tool, primary.fact.code, alternative],
      ['autopilot', code, null],
      String(action),
    );
  }
});
