// A whole local concept run: one native session leads the run and works on every package stage itself,
// in the checkouts of `stage-checkout`, over real repositories with a bare remote and a simulated forge.

import { setTimeout } from 'node:timers/promises';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';

import { NAME, localStages } from './support/concept-integration-fixtures.mjs';
import {
  dispatches,
  drive,
  harness,
  logged,
  at,
  remoteFiles,
  section,
  states,
} from './support/concept-run-parallel-harness.mjs';

const openDispatches = (world) =>
  world.record().packages.flatMap((entry) => entry.dispatches.filter(({ result }) => !result));

// Drives the run and checks before every step that at most one stage is open, never two packages in work.
function driveAlone(world, until = () => false) {
  return drive(world, {
    until: (next) => {
      assert.ok(openDispatches(world).length <= 1, world.log.join('\n'));
      assert.ok(!['wait', 'check-independence', 'recheck-plan'].includes(next.action), next.action);
      return until(next);
    },
  });
}

for (const [host, provider, sameSession] of [
  ['claude-code', 'github', false],
  ['codex', 'forgejo', false],
  ['claude-code', 'forgejo', true],
  ['codex', 'github', true],
]) {
  const how = sameSession ? 'resumed by its session' : 'taken over by a new one';
  test(`${host}: three packages, one interrupted stage ${how}, one branch and one report`, async (t) => {
    const world = await harness(t, {
      ...{ host, provider, packages: { 1: [], 2: [1], 3: [] } },
      prepare: localStages,
    });
    const interrupted = await driveAlone(
      world,
      (next) =>
        next.action === 'continue-stage' && next.stage === 'implement' && next.package === 2,
    );
    const before = world.record().packages;
    assert.deepEqual(states(world), ['done', 'implementing', 'open']);
    const { dispatchId, checkout } = interrupted;
    assert.ok(interrupted.used && existsSync(checkout));

    // The session ends inside the stage. The next one takes the run over, a resumed one keeps it with a new
    // process; both repeat only that stage.
    const observer = world.session.id;
    world.machine.end(world.session);
    if (sameSession) {
      world.machine.resume(world.session);
    } else {
      world.session = world.machine.start(host, 'session-two');
      assert.equal((await world.ok(world.observe('takeover'))).takenOver, true);
    }
    await world.ok(world.observe('run-resume'));
    assert.equal(world.record().observer.threadId === observer, sameSession);
    assert.equal(world.record().takeovers?.length ?? 0, sameSession ? 0 : 1);
    const seen = await world.next();
    assert.deepEqual([seen.action, seen.dispatchId], ['continue-stage', dispatchId]);
    const collected = await world.ok(
      world.collect({ number: 2, dispatchId }, { threadEnded: true }),
    );
    assert.equal(collected.result, 'lost');
    // Within one second the repeated plan commit would be the same one, and the old worktree would hold nothing of its own.
    await setTimeout(1100);
    assert.equal((await driveAlone(world)).action, 'end');

    assert.deepEqual(states(world), ['done', 'done', 'done']);
    assert.deepEqual(world.record().packages[0], before[0], 'package 1 is unchanged');
    assert.equal(dispatches(world, 2, 'plan').length, 1);
    assert.equal(dispatches(world, 2, 'implement').length, 2);
    assert.equal(logged(world, /^start plan /).length, 3);
    assert.ok(at(world, 'mark-done 1') < at(world, 'start plan 2'));
    assert.ok(at(world, 'mark-done 2') < at(world, 'start plan 3'));

    // One integration branch, one pull request with one report of all packages.
    for (const number of [1, 2, 3]) {
      assert.ok(remoteFiles(world).includes(`package-${number}.txt`));
      assert.notEqual(section(world, number), undefined);
    }
    assert.equal(world.forge.pulls.length, 1);
    const heads = world.git('ls-remote', '--heads', 'origin').split('\n');
    assert.deepEqual(heads.map((line) => line.split('refs/heads/')[1]).sort(), [NAME, 'main']);

    // The end: only the interrupted stage keeps its worktree.
    const released = await world.done('release-stage-checkouts');
    assert.equal(released.removed.length, 6);
    assert.deepEqual(
      released.kept.map((item) => [item.dispatchId, item.path, item.reason]),
      [[dispatchId, checkout, 'unpushed-commits']],
    );
    await world.done('release');
    await world.ok(world.observe('close'));
    assert.equal(world.record().status, 'closed');
    const trees = world.git('worktree', 'list', '--porcelain').match(/^worktree .*$/gm);
    assert.deepEqual(trees, [`worktree ${world.repo}`, `worktree ${checkout}`]);
    const branches = world.git('for-each-ref', '--format=%(refname:short)', 'refs/heads');
    assert.doesNotMatch(branches, /-planning-/);
  });
}

// Invariant: a restart builds on what is on the branch, also on commits a person added meanwhile.
test('a new session continues beside the commit a person added to the branch', async (t) => {
  const world = await harness(t, {
    ...{ host: 'claude-code', packages: { 1: [], 2: [1] } },
    prepare: localStages,
  });
  await driveAlone(
    world,
    (next) => next.action === 'continue-stage' && next.stage === 'implement' && next.package === 2,
  );
  const [finished] = world.record().packages;
  const theirs = world.person({ 'person.txt': 'mine\n' });
  world.machine.end(world.session);
  world.session = world.machine.start('claude-code', 'session-two');
  await world.ok(world.observe('takeover'));
  await world.ok(world.observe('run-resume'));
  const { dispatchId } = await world.next();
  await world.ok(world.collect({ number: 2, dispatchId }, { threadEnded: true }));
  assert.equal((await driveAlone(world)).action, 'end');
  assert.deepEqual(states(world), ['done', 'done']);
  assert.deepEqual(world.record().packages[0], finished, 'package 1 is unchanged');
  assert.ok(remoteFiles(world).includes('person.txt'));
  world.git('merge-base', '--is-ancestor', theirs, `refs/remotes/origin/${NAME}`);
});
