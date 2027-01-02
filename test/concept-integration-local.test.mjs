// The checkouts of the stages of a local concept run, against real repositories and a bare remote: what
// `stage-checkout` creates, finds and refuses, and what `release-stage-checkouts` removes and keeps.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as fsPromises from 'node:fs/promises';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  CONCEPT_INTEGRATION_OPERATIONS,
  exitCodeFor,
} from '../src/scripts/concept-integration-core.mjs';
import { NAME, integrationWorld, localStages } from './support/concept-integration-fixtures.mjs';
import { CONCEPT_FILE, PLAN_DIR, git } from './support/concept-run-fixtures.mjs';

const UNKNOWN = `pd-${'a'.repeat(16)}`;
const LOCAL_ONLY = { reportPath: '.effective-flow/private.md', findingId: 'S1' };

async function localWorld(t, host = 'claude-code') {
  const world = localStages(await integrationWorld(t, { host }));
  await world.publish();
  world.stageCheckout = (dispatchId, deps) => world.done('stage-checkout', { dispatchId }, deps);
  world.release = () => world.done('release-stage-checkouts');
  world.lifecycle = (dispatchId) => {
    const recordId = `${world.conceptRunId}-${dispatchId}`;
    const file = join(world.state, 'worktree-runs', `${recordId}.json`);
    return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
  };
  world.branches = () =>
    world.git('for-each-ref', '--format=%(refname:short)', `refs/heads/${NAME}-*`).split('\n');
  return world;
}
const dispatched = (world, number = 1, stage = 'plan', overrides) =>
  world.ok(world.dispatch(number, stage, overrides));
const planningBranch = (number, dispatchId) => `${NAME}-planning-${number}-${dispatchId}`;
const reasons = ({ kept }) => kept.map((item) => [item.package, item.stage, item.reason]);
const removed = (data) => data.removed.map((item) => [item.package, item.stage]);
// The session of the run ends, and the next one collects the open stage and goes on.
async function nextSession(world, { number, dispatchId }) {
  world.machine.end(world.session);
  world.session = world.machine.start(world.session.host, `${world.session.id}-next`);
  await world.ok(world.observe('takeover'));
  await world.ok(world.collect({ number, dispatchId }, { threadEnded: true }));
}

// ---------------------------------------------------------------------------------------------
// stage-checkout

for (const host of ['claude-code', 'codex']) {
  test(`${host}: a stage gets its own checkout, which the dispatch check accepts`, async (t) => {
    const world = await localWorld(t, host);
    const { dispatchId, baseCommit } = await dispatched(world);
    const data = await world.stageCheckout(dispatchId);
    const branch = planningBranch(1, dispatchId);
    const recordId = `${world.conceptRunId}-${dispatchId}`;
    assert.deepEqual(data, {
      ...{ conceptRunId: world.conceptRunId, package: 1, stage: 'plan', dispatchId, baseCommit },
      ...{ checkout: data.checkout, branch, recordId, created: true },
    });
    assert.equal(git(data.checkout, 'rev-parse', 'HEAD'), baseCommit);
    assert.equal(git(data.checkout, 'symbolic-ref', '--short', 'HEAD'), branch);
    const { status, worktreePath, purpose, creationOid } = world.lifecycle(dispatchId);
    assert.deepEqual([status, worktreePath, creationOid], ['active', data.checkout, baseCommit]);
    assert.equal(purpose ?? 'delivery', 'delivery');
    // Before and after the launch is recorded.
    assert.deepEqual(await world.stageCheckout(dispatchId), { ...data, created: false });
    await world.launched({ dispatchId });
    assert.deepEqual(await world.stageCheckout(dispatchId), { ...data, created: false });
    const run = { runtimeRoot: world.repo, cwd: data.checkout, conceptRunId: world.conceptRunId };
    await world.ok(world.run('dispatch-check', { ...run, package: 1, dispatchId }));
    const { runId } = await world.ok(
      world.autopilot('run-init', world.initInput({ checkout: data.checkout, dispatchId })),
    );
    assert.equal((await world.next()).checkout, data.checkout);
    assert.equal(world.ledger(runId).conceptDispatch.checkout, data.checkout);
    assert.equal(
      (await world.refused('stage-checkout', { dispatchId })).code,
      'DISPATCH_USED',
      'a stage that began is never handed out again',
    );
  });
}

test('an implementation works on the package branch at its plan commit', async (t) => {
  const world = await localWorld(t);
  await world.plannedPackage(1);
  const { commit, branch } = await world.done('commit-plan', { package: 1 });
  const { dispatchId } = await dispatched(world, 1, 'implement', { baseCommit: commit });
  const data = await world.stageCheckout(dispatchId);
  assert.deepEqual([data.stage, data.branch, data.baseCommit], ['implement', branch, commit]);
  assert.equal(git(data.checkout, 'symbolic-ref', '--short', 'HEAD'), branch);
  assert.ok(existsSync(join(data.checkout, world.package(1).plan.path)));
});

test('a repeated planning stage on the same base gets a second worktree', async (t) => {
  const world = await localWorld(t);
  const first = await world.stage(1);
  writeFileSync(join(first.checkout, 'draft.md'), 'half a plan\n');
  await nextSession(world, first);
  const second = await world.stage(1);
  assert.equal(second.baseCommit, first.baseCommit);
  assert.notEqual(second.checkout, first.checkout);
  assert.equal(readFileSync(join(first.checkout, 'draft.md'), 'utf8'), 'half a plan\n');
  assert.equal(git(second.checkout, 'status', '--porcelain'), '');
});

test('an implementation that ended before run-init starts again on a new package branch', async (t) => {
  const world = await localWorld(t);
  await world.plannedPackage(1);
  const planned = await world.done('commit-plan', { package: 1 });
  const first = await world.stage(1, 'implement', { baseCommit: planned.commit });
  assert.equal(first.branch, `${NAME}-package-1-1`);
  await nextSession(world, first);
  const again = await world.done('commit-plan', { package: 1 });
  assert.equal(again.branch, `${NAME}-package-1-2`);
  const second = await world.stage(1, 'implement', { baseCommit: again.commit });
  assert.equal(second.branch, again.branch);
  assert.notEqual(second.checkout, first.checkout);
  assert.equal(git(second.checkout, 'rev-parse', 'HEAD'), again.commit);
  assert.ok(existsSync(first.checkout));
});

test('two package branches at one commit give the repeated stage the newest one', async (t) => {
  const world = await localWorld(t);
  await world.plannedPackage(1);
  const { commit } = await world.done('commit-plan', { package: 1 });
  const first = await world.stage(1, 'implement', { baseCommit: commit });
  await nextSession(world, first);
  // The same plan committed again within one second is the same commit.
  git(world.repo, 'branch', `${NAME}-package-1-2`, commit);
  const second = await world.stage(1, 'implement', { baseCommit: commit });
  assert.equal(second.branch, `${NAME}-package-1-2`);
  assert.notEqual(second.checkout, first.checkout);
});

// Kills the helper around its k-th changing Git call, for every k, and repeats the same call.
test('stage-checkout finishes after a crash at any of its steps', async (t) => {
  const world = await localWorld(t);
  const { runner } = world.deps();
  // Every round dispatches anew from this record.
  const unused = readFileSync(world.recordPath(), 'utf8');
  let crashes = 0;
  for (const after of [false, true]) {
    for (let point = 0; ; point += 1) {
      const { dispatchId } = await dispatched(world);
      let calls = 0;
      let dead = false;
      const envelope = await world.integrate(
        'stage-checkout',
        { dispatchId },
        {
          runner: async (call) => {
            const command = call.args.slice(2).find((arg) => /^[a-z]/.test(arg));
            const changing = command === 'update-ref' || call.args.includes('add');
            const now = changing && calls++ === point;
            if (dead) throw new Error('died');
            dead = now;
            if (now && !after) throw new Error('died');
            const result = await runner(call);
            if (now) throw new Error('died');
            return result;
          },
        },
      );
      const data = await world.stageCheckout(dispatchId);
      assert.equal(git(data.checkout, 'status', '--porcelain'), '');
      assert.equal(world.lifecycle(dispatchId).status, 'active');
      writeFileSync(world.recordPath(), unused);
      if (!dead) {
        assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
        break;
      }
      crashes += 1;
    }
  }
  assert.equal(crashes, 4);
});

test('a worktree whose creation Git never finished is completed or made again', async (t) => {
  const world = await localWorld(t);
  const unused = readFileSync(world.recordPath(), 'utf8');
  // What a killed `git worktree add` leaves: its own lock, with a part of the files, an empty directory
  // without its link, or no directory at all.
  for (const damage of [
    (directory) => rmSync(join(directory, '.gitignore')),
    (directory) => {
      rmSync(directory, { recursive: true });
      mkdirSync(directory);
    },
    (directory) => rmSync(directory, { recursive: true }),
  ]) {
    const { dispatchId } = await dispatched(world);
    const { checkout, branch } = await world.stageCheckout(dispatchId);
    world.git('worktree', 'remove', checkout);
    world.git('worktree', 'add', '-q', '--lock', '--reason', 'initializing', checkout, branch);
    damage(checkout);
    assert.equal((await world.stageCheckout(dispatchId)).checkout, checkout);
    assert.equal(git(checkout, 'status', '--porcelain'), '');
    assert.equal(git(checkout, 'symbolic-ref', '--short', 'HEAD'), branch);
    assert.equal(world.git('worktree', 'list', '--porcelain').includes('locked'), false);
    writeFileSync(world.recordPath(), unused);
  }

  // The same without the link, but with files of someone else.
  const { dispatchId } = await dispatched(world);
  const { checkout, branch } = await world.stageCheckout(dispatchId);
  world.git('worktree', 'remove', checkout);
  world.git('worktree', 'add', '-q', '--lock', '--reason', 'initializing', checkout, branch);
  rmSync(checkout, { recursive: true });
  mkdirSync(checkout);
  writeFileSync(join(checkout, 'mine.txt'), 'mine\n');
  const error = await world.refused('stage-checkout', { dispatchId });
  assert.deepEqual([error.code, error.details.checkout], ['WORKTREE_PATH_EXISTS', checkout]);
  assert.equal(readFileSync(join(checkout, 'mine.txt'), 'utf8'), 'mine\n');
});

test('a foreign directory, a used branch and a changed worktree are refused and stay', async (t) => {
  const world = await localWorld(t);
  const { dispatchId, baseCommit } = await dispatched(world);
  const { checkout, branch } = await world.stageCheckout(dispatchId);
  const refused = async (code, target) => {
    const error = await world.refused('stage-checkout', { dispatchId });
    assert.equal(error.code, code, JSON.stringify(error));
    if (target !== undefined) assert.equal(error.details.checkout, target);
  };
  writeFileSync(join(checkout, 'mine.txt'), 'mine\n');
  await refused('WORKTREE_DIRTY', checkout);
  assert.equal(readFileSync(join(checkout, 'mine.txt'), 'utf8'), 'mine\n');
  rmSync(join(checkout, 'mine.txt'));

  git(checkout, 'switch', '-q', '--detach');
  await refused('WORKTREE_MOVED', checkout);
  world.git('worktree', 'remove', checkout);

  mkdirSync(checkout);
  writeFileSync(join(checkout, 'mine.txt'), 'mine\n');
  await refused('WORKTREE_PATH_EXISTS');
  assert.equal(readFileSync(join(checkout, 'mine.txt'), 'utf8'), 'mine\n');
  rmSync(checkout, { recursive: true });

  const elsewhere = join(world.container, 'elsewhere');
  world.git('worktree', 'add', '-q', elsewhere, branch);
  await refused('BRANCH_IN_USE', elsewhere);
  git(elsewhere, 'commit', '-q', '--allow-empty', '-m', 'work of a person');
  await refused('START_BRANCH_CONFLICT');
  assert.notEqual(git(elsewhere, 'rev-parse', 'HEAD'), baseCommit);
});

test('only the observer gets a checkout, only for an open dispatch of its own', async (t) => {
  const world = await localWorld(t);
  const code = async (dispatchId) => (await world.refused('stage-checkout', { dispatchId })).code;
  assert.equal(await code(UNKNOWN), 'DISPATCH_INVALID');
  assert.equal(await code('../escape'), 'INVALID_INPUT');
  const { dispatchId } = await dispatched(world);
  await world.launched({ dispatchId });
  const before = world.snapshot();
  const foreign = await world.integrate('stage-checkout', { dispatchId, threadId: 'typed' });
  assert.deepEqual([foreign.error.code, exitCodeFor(foreign)], ['NOT_OBSERVER', 3]);
  assert.deepEqual(world.snapshot(), before);

  world.machine.end(world.session);
  world.session = world.machine.start('claude-code', 'session-two');
  assert.equal(await code(dispatchId), 'NOT_OBSERVER');
  await world.ok(world.observe('takeover'));
  const other = await world.refused('stage-checkout', { dispatchId });
  assert.deepEqual([other.code, other.details.reason], ['DISPATCH_INVALID', 'other-thread']);
  await world.ok(world.collect({ number: 1, dispatchId }, { threadEnded: true }));
  assert.equal(await code(dispatchId), 'DISPATCH_USED');
});

// Invariant: no operation of this helper runs for a session that is not the observer.
test('every integration operation refuses a foreign session and T3 Code', async (t) => {
  const world = await localWorld(t);
  const head = world.remoteHead();
  const input = {
    'setup-record': { result: 'skipped' },
    'validation-record': { headOid: head },
    'commit-concept': { file: CONCEPT_FILE },
    'plan-start-branch': { package: 1, baseCommit: head },
    'commit-plan': { package: 1 },
    'commit-order': { artifactDir: PLAN_DIR },
    integrate: { package: 1 },
    push: { evidence: { base: head, candidate: head, route: 'forge', passed: true, failures: [] } },
    'mark-done': { package: 1 },
    'base-record': { result: 'capacity' },
    'stage-checkout': { dispatchId: UNKNOWN },
    'report-render': { provider: 'github' },
    'report-apply': { body: '', report: '' },
  };
  const { env } = world.deps();
  const callers = [
    ['NOT_OBSERVER', { ...env, CLAUDE_CODE_SESSION_ID: 'session-of-another' }],
    ['INSIDE_T3_CODE', { ...env, T3CODE_THREAD_ID: 'thread-t3' }],
  ];
  const before = world.snapshot();
  const trees = world.git('worktree', 'list');
  for (const operation of CONCEPT_INTEGRATION_OPERATIONS) {
    // `branch-check` precedes the run and names none.
    if (operation === 'branch-check') continue;
    for (const [code, foreign] of callers) {
      const error = await world.refused(operation, input[operation], { env: foreign });
      assert.equal(error.code, code, `${operation}: ${JSON.stringify(error)}`);
    }
  }
  assert.deepEqual(world.snapshot(), before);
  assert.equal(world.git('worktree', 'list'), trees);
  assert.equal(world.remoteHead(), head);
});

test('a run of T3 Code has no checkouts of its stages', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const { dispatchId } = await dispatched(world);
  const before = world.git('worktree', 'list');
  for (const [operation, input] of [
    ['stage-checkout', { dispatchId }],
    ['release-stage-checkouts', {}],
  ]) {
    assert.equal((await world.refused(operation, input)).code, 'NOT_LOCAL_RUN');
  }
  assert.equal(world.git('worktree', 'list'), before);
});

// ---------------------------------------------------------------------------------------------
// release-stage-checkouts

test('the worktrees of a finished package go, its package branch stays', async (t) => {
  const world = await localWorld(t);
  await world.deliver(1);
  const stages = world.package(1).dispatches;
  const data = await world.release();
  assert.deepEqual(removed(data), [
    [1, 'plan'],
    [1, 'implement'],
  ]);
  assert.deepEqual(data.kept, []);
  for (const [index, { dispatchId }] of stages.entries()) {
    assert.equal(data.removed[index].dispatchId, dispatchId);
    assert.equal(existsSync(data.removed[index].path), false);
    assert.equal(world.lifecycle(dispatchId), null);
  }
  assert.deepEqual(world.branches(), [`${NAME}-package-1-1`]);
  assert.ok(existsSync(world.checkout()), 'the integration worktree is not a stage');
  assert.deepEqual(await world.release(), { ...data, removed: [] });
});

test('unfinished work, a changed plan and commits nobody pushed keep their worktree', async (t) => {
  const world = await localWorld(t);
  await world.deliver(1);
  await world.plannedPackage(3);
  const [plan, implementation] = world.package(1).dispatches;
  const paths = Object.fromEntries(
    [plan, implementation].map(({ dispatchId, stage }) => [
      stage,
      join(world.lifecycle(dispatchId).worktreePath),
    ]),
  );
  const file = join(paths.plan, world.package(1).plan.path);
  const text = readFileSync(file, 'utf8');
  writeFileSync(file, `${text}\nA later note.\n`);
  git(paths.implement, 'commit', '-q', '--allow-empty', '-m', 'later');
  const data = await world.release();
  assert.deepEqual(data.removed, []);
  assert.deepEqual(reasons(data), [
    [1, 'plan', 'changes'],
    [1, 'implement', 'unpushed-commits'],
    [3, 'plan', 'package-planned'],
  ]);
  for (const { dispatchId, path, reason } of data.kept) {
    assert.ok(existsSync(path));
    const { status, reason: stored } = world.lifecycle(dispatchId);
    assert.deepEqual([status, stored], ['aborted', reason]);
  }
  assert.equal(world.branches().length, 3);

  // Ignored files keep a planning worktree, but not an implementation with its build output.
  writeFileSync(file, text);
  const ignored = Object.values(paths).map((directory) => join(directory, '.effective-flow'));
  for (const directory of ignored) {
    mkdirSync(directory);
    writeFileSync(join(directory, 'notes.md'), 'mine\n');
  }
  assert.deepEqual(reasons(await world.release())[0], [1, 'plan', 'changes']);
  assert.equal(readFileSync(join(ignored[0], 'notes.md'), 'utf8'), 'mine\n');
  rmSync(ignored[0], { recursive: true });

  // What no longer holds anything of its own goes with a later call.
  git(paths.implement, 'reset', '-q', '--hard', 'HEAD^');
  const later = await world.release();
  assert.deepEqual(removed(later), [
    [1, 'plan'],
    [1, 'implement'],
  ]);
  assert.deepEqual(reasons(later), [[3, 'plan', 'package-planned']]);

  // An extra file beside the plan, and a branch the user switched to.
  const next = world.lifecycle(world.package(3).dispatches[0].dispatchId).worktreePath;
  world.editRecord(({ packages }) => {
    packages[2].state = 'done';
  });
  writeFileSync(join(next, 'extra.txt'), 'mine\n');
  assert.deepEqual(reasons(await world.release()), [[3, 'plan', 'changes']]);
  rmSync(join(next, 'extra.txt'));
  assert.deepEqual(
    reasons(await world.release()),
    [[3, 'plan', 'changes']],
    'the plan was never pushed',
  );
  git(next, 'switch', '-q', '--detach');
  assert.deepEqual(reasons(await world.release()), [[3, 'plan', 'worktree-moved']]);
  assert.ok(existsSync(join(next, world.package(3).plan.path)));
});

test('an interrupted stage keeps its worktree, a broken-off release is finished by the next', async (t) => {
  const world = await localWorld(t);
  const lost = await world.stage(1);
  writeFileSync(join(lost.checkout, 'draft.md'), 'half a plan\n');
  await nextSession(world, lost);
  await world.deliver(1);
  const { runner } = world.deps();
  let dead = false;
  const died = await world.integrate(
    'release-stage-checkouts',
    {},
    {
      runner: async (call) => {
        if (dead) throw new Error('died');
        const result = await runner(call);
        dead ||= call.args.includes('worktree') && call.args.includes('remove');
        return result;
      },
    },
  );
  assert.equal(died.ok, false);
  const data = await world.release();
  assert.deepEqual(removed(data), [[1, 'implement']]);
  assert.deepEqual(reasons(data), [[1, 'plan', 'changes']]);
  assert.equal(data.kept[0].dispatchId, lost.dispatchId);
  // The branch of the finished planning is free of its worktree and gone; the kept one has its own.
  assert.deepEqual(world.branches(), [`${NAME}-package-1-1`, planningBranch(1, lost.dispatchId)]);
  assert.ok(existsSync(join(lost.checkout, 'draft.md')));
});

// Kills the helper around its k-th removing step, for every k, and repeats the same call.
test('release-stage-checkouts finishes after a crash at any of its removals', async (t) => {
  let crashes = 0;
  let refused = 0;
  // Both sides at once: every round has repositories of its own.
  const rounds = async (after) => {
    for (let point = 0, dead = true; dead; point += 1) {
      const world = await localWorld(t);
      await world.deliver(1);
      const { runner } = world.deps();
      let calls = 0;
      dead = false;
      const step = async (removing, act) => {
        if (dead) throw new Error('died');
        const now = removing && calls++ === point;
        dead = now;
        if (now && !after) throw new Error('died');
        const result = await act();
        if (now) throw new Error('died');
        return result;
      };
      const envelope = await world.integrate(
        'release-stage-checkouts',
        {},
        {
          runner: (call) =>
            step(call.args.includes('remove') || call.args.includes('update-ref'), () =>
              runner(call),
            ),
          fsPromises: {
            ...fsPromises,
            rm: (target, options) =>
              step(String(target).endsWith('.md'), () => fsPromises.rm(target, options)),
          },
        },
      );
      const data = await world.release();
      // A removal that broke off before Git ran keeps its claim, which nobody takes over: that worktree
      // stays and is named. Everything else is finished by the repeated call.
      for (const { path, reason } of data.kept) {
        assert.equal(reason, 'lifecycle-refused');
        assert.equal(git(path, 'status', '--porcelain', '--untracked-files=no'), '');
      }
      refused += data.kept.length;
      const trees = world.git('worktree', 'list').split('\n').length;
      assert.equal(trees, 2 + data.kept.length, 'the integration worktree and the repository');
      assert.ok(world.branches().includes(`${NAME}-package-1-1`));
      assert.deepEqual((await world.release()).removed, [], 'a third call removes nothing more');
      if (dead) crashes += 1;
      else assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    }
  };
  await Promise.all([false, true].map(rounds));
  // The plan file, two worktrees and the planning branch, each before and after.
  assert.equal(crashes, 8);
  // Only the two worktree removals that died before Git.
  assert.equal(refused, 2);
});

test('a worktree without its lifecycle record is removed all the same', async (t) => {
  const world = await localWorld(t);
  await world.deliver(1);
  for (const { dispatchId } of world.package(1).dispatches) {
    const recordId = `${world.conceptRunId}-${dispatchId}`;
    rmSync(join(world.state, 'worktree-runs', `${recordId}.json`));
  }
  assert.equal((await world.release()).removed.length, 2);
});

test('an open stage refuses the release, and after a security stop everything stays', async (t) => {
  const world = await localWorld(t);
  const thread = await world.startThread(1);
  const { dispatchId } = thread;
  const open = await world.refused('release-stage-checkouts');
  assert.deepEqual([open.code, open.details], ['DISPATCH_UNRESOLVED', { package: 1, dispatchId }]);
  await world.ok(
    world.autopilot('blocker-record', {
      ...{ cwd: world.repo, runId: thread.runId, kind: 'security', localOnly: LOCAL_ONLY },
    }),
  );
  await world.ok(world.observe('security-stop', { package: 1 }));
  for (const [operation, input] of [
    ['stage-checkout', { dispatchId }],
    ['release-stage-checkouts', {}],
  ]) {
    const error = await world.refused(operation, input);
    assert.deepEqual([error.code, error.details], ['SECURITY_STOP', undefined]);
  }
  assert.ok(existsSync(thread.checkout));
  assert.equal(world.lifecycle(dispatchId).status, 'active');
});
