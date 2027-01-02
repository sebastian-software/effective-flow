// The integration branch of an unattended concept run against real repositories and a bare remote, and
// the report the observer puts into the pull request.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { MACHINE_BLOCK_BEGIN, MACHINE_BLOCK_END } from '../src/scripts/autopilot-core.mjs';
import {
  applyDecisionChanges,
  executeOperation as decisionOperation,
} from '../src/scripts/concept-decisions-core.mjs';
import {
  CHANGES_RESERVE_CHARS,
  CONCEPT_INTEGRATION_OPERATIONS,
  REPORT_BEGIN,
  REPORT_DROPS,
  REPORT_END,
  executeOperation,
  exitCodeFor,
  renderReport,
} from '../src/scripts/concept-integration-core.mjs';
import { main } from '../src/scripts/concept-integration.mjs';
import { executeOperation as deltas } from '../src/scripts/requirement-deltas-core.mjs';
import { DELIVERY_BASE, NAME, integrationWorld } from './support/concept-integration-fixtures.mjs';
import {
  CONCEPT,
  CONCEPT_FILE,
  GIT_ENV,
  OBSERVER,
  PLAN_DIR,
  git,
  planText,
  sha256,
} from './support/concept-run-fixtures.mjs';

const paths = (world, commit) =>
  world.git('ls-tree', '-r', '--name-only', commit).split('\n').sort();

test('a run creates its branch from the fresh delivery base and publishes the approved concept first', async (t) => {
  const world = await integrationWorld(t);
  const base = world.person({ 'later.txt': 'later\n' }, { branch: 'main' });
  const opened = await world.done('open');
  assert.equal(opened.created, true);
  assert.deepEqual(
    [opened.headOid, opened.baseOid, opened.pushedHead, opened.setup],
    [base, base, null, 'pending'],
  );
  assert.equal(git(opened.checkout, 'rev-parse', '--abbrev-ref', 'HEAD'), NAME);
  assert.equal((await world.done('open')).created, false, 'a repeated call attaches');

  const committed = await world.done('commit-concept', { file: CONCEPT_FILE });
  assert.equal(committed.result, 'committed');
  assert.equal(
    git(opened.checkout, 'show', `HEAD:${CONCEPT_FILE}`),
    readFileSync(world.conceptPath, 'utf8').trim(),
  );
  assert.equal((await world.done('commit-concept', { file: CONCEPT_FILE })).result, 'unchanged');
  assert.equal(
    git(opened.checkout, 'log', '-1', '--format=%s%n%b'),
    'docs: add the approved concept',
  );

  const pushed = await world.done('push');
  assert.deepEqual([pushed.result, pushed.previousHead], ['pushed', null]);
  assert.equal(world.remoteHead(), committed.headOid);
  assert.equal(world.record().pushedHead, committed.headOid);
  assert.equal(world.record().pushing, undefined);
  assert.equal(world.integration(), committed.headOid, 'the next dispatch reads the tracking ref');
  assert.equal((await world.done('push')).result, 'current');
  assert.equal((await world.done('sync')).result, 'current');
});

test('a branch of this name that no run of the concept made is refused, before and in the run', async (t) => {
  const world = await integrationWorld(t, { start: false });
  const check = (branchPrefix) =>
    executeOperation(
      'branch-check',
      { runtimeRoot: world.repo, cwd: world.repo, concept: CONCEPT, branchPrefix },
      world.deps(),
    );
  const free = (await check('team')).data;
  assert.deepEqual([free.branch, free.state], [`team/concept/${CONCEPT}`, 'free']);
  world.person({ 'x.txt': 'x\n' }, { branch: free.branch, reset: 'origin/main' });
  assert.equal((await check('team')).data.state, 'foreign');
  assert.equal((await check('../x')).error.code, 'INVALID_INPUT');

  const foreign = world.person({ 'x.txt': 'x\n' }, { reset: 'origin/main' });
  await world.startRun();
  const refused = await world.refused('open');
  assert.equal(refused.code, 'BRANCH_FOREIGN');
  assert.equal(world.remoteHead(), foreign);
  assert.equal(world.record().integration, undefined);
});

test('a package goes from its plan commit by fast-forward to the remote, and every step repeats', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.plannedPackage(1);
  const plan = world.package(1).plan;
  const first = await world.done('commit-plan', { package: 1 });
  assert.deepEqual(
    [first.result, first.branch, first.baseCommit],
    ['committed', `${NAME}-package-1-1`, world.remoteHead()],
  );
  assert.equal(world.git('rev-parse', `${first.commit}^`), world.remoteHead());
  assert.equal(world.git('diff', '--name-only', `${first.commit}^`, first.commit), plan.path);
  assert.equal(git(world.checkout(), 'rev-parse', '--abbrev-ref', 'HEAD'), NAME);
  assert.equal(world.local(), world.remoteHead(), 'the open plan is not on the integration branch');
  const again = await world.done('commit-plan', { package: 1 });
  assert.deepEqual([again.result, again.commit], ['existing', first.commit]);

  const thread = await world.implementThread(1, { baseCommit: first.commit });
  await world.ok(world.collect(thread));
  assert.equal((await world.refused('mark-done', { package: 1 })).code, 'NOT_DELIVERED');
  const integrated = await world.done('integrate', { package: 1 });
  assert.deepEqual(
    [integrated.result, integrated.headOid, integrated.validationRequired],
    ['fast-forward', thread.headOid, false],
  );
  assert.equal((await world.done('integrate', { package: 1 })).result, 'contained');
  assert.equal((await world.refused('push')).code, 'EVIDENCE_MISSING');
  assert.equal(world.package(1).state, 'implemented');
  await world.done('push', { evidence: await world.evidence() });
  // A crash before `mark-done`: the remote already has the package.
  assert.equal((await world.done('integrate', { package: 1 })).result, 'delivered');
  assert.equal((await world.done('mark-done', { package: 1 })).state, 'done');
  assert.equal((await world.done('mark-done', { package: 1 })).state, 'done');
  assert.equal((await world.refused('integrate', { package: 1 })).code, 'PACKAGE_NOT_READY');
  assert.ok(paths(world, world.remoteHead()).includes(thread.archivePath));
  assert.ok(!paths(world, world.remoteHead()).includes(plan.path));
});

test('commits of a person stay, and a merge is pushed only after its own validation', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.implement(1);
  const foreign = world.person({ 'person.txt': 'mine\n' });
  assert.equal((await world.refused('integrate', { package: 1 })).code, 'NOT_SYNCED');
  const synced = await world.done('sync');
  assert.deepEqual([synced.result, synced.headOid], ['fast-forward', foreign]);
  const merged = await world.done('integrate', { package: 1 });
  assert.deepEqual([merged.result, merged.validationRequired], ['merged', true]);
  assert.deepEqual(
    world.git('rev-list', '--parents', '-n', '1', merged.headOid).split(' ').slice(1),
    [foreign, thread.headOid],
  );
  const evidence = await world.evidence();
  assert.equal((await world.refused('push', { evidence })).code, 'UNVALIDATED_MERGE');
  assert.equal(world.remoteHead(), foreign);
  const wrong = await world.refused('validation-record', { headOid: thread.headOid });
  assert.equal(wrong.code, 'HEAD_MISMATCH');
  await world.done('validation-record', { headOid: merged.headOid });

  // A person pushes between validation and push: the merged state changes, so it is validated again.
  const second = world.person({ 'person-2.txt': 'mine\n' });
  assert.equal((await world.refused('push', { evidence })).code, 'REMOTE_MOVED');
  const resynced = await world.done('sync');
  assert.deepEqual([resynced.result, resynced.validationRequired], ['merged', true]);
  const next = await world.evidence();
  assert.equal((await world.refused('push', { evidence: next })).code, 'UNVALIDATED_MERGE');
  await world.done('validation-record', { headOid: resynced.headOid });
  await world.done('push', { evidence: next });
  for (const commit of [foreign, second, thread.headOid]) {
    world.git('merge-base', '--is-ancestor', commit, world.remoteHead());
  }
});

test('a conflict is a result, changes nothing and leaves the other packages free', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const shared = (content) => (checkout) => writeFileSync(join(checkout, 'shared.txt'), content);
  await world.implement(1, { files: ['package-1.txt'], edit: shared('package\n') });
  world.person({ 'shared.txt': 'person\n' });
  await world.done('sync');
  const before = world.local();
  const conflict = await world.done('integrate', { package: 1 });
  assert.deepEqual([conflict.result, conflict.paths], ['conflict', ['shared.txt']]);
  assert.equal(world.local(), before);
  assert.equal(git(world.checkout(), 'status', '--porcelain'), '');
  assert.equal((await world.done('integrate', { package: 1 })).result, 'conflict');

  // A person's commit that conflicts with an unpushed integration stops `sync` the same way.
  await world.implement(3, { files: ['package-3.txt'], edit: shared('person\nthree\n') });
  await world.done('integrate', { package: 3 });
  const held = world.local();
  const theirs = world.person({ 'shared.txt': 'other\n' });
  const synced = await world.done('sync');
  assert.deepEqual([synced.result, synced.remoteOid, synced.headOid], ['conflict', theirs, held]);
  const back = await world.done('rollback');
  assert.deepEqual([back.headOid, back.result], [theirs, 'rolled-back']);
  assert.equal(world.remoteHead(), theirs);
});

test('rollback drops only what was never pushed, also without the remote and after a stop', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.implement(1);
  await world.done('integrate', { package: 1 });
  writeFileSync(join(world.checkout(), 'left.txt'), 'left\n');
  assert.equal((await world.refused('push', {})).code, 'WORKTREE_DIRTY');
  world.git('config', `url.${join(world.container, 'gone.git')}.insteadOf`, world.bare);
  world.git('config', '--unset', `url.${world.bare}.insteadOf`);
  world.git(
    'config',
    `url.${join(world.container, 'gone.git')}.insteadOf`,
    'https://github.com/example/project.git',
  );
  assert.equal((await world.refused('sync')).code, 'REMOTE_UNREACHABLE');
  await world.ok(world.observe('security-stop', { package: 1 }));
  const back = await world.done('rollback');
  assert.deepEqual([back.dropped, back.headOid], [2, world.record().pushedHead]);
  assert.equal(existsSync(join(world.checkout(), 'left.txt')), false);
  assert.equal(
    world.git('rev-parse', thread.branch),
    thread.headOid,
    'the package branch keeps them',
  );
  assert.equal((await world.done('rollback')).result, 'current');
  assert.equal((await world.done('release')).result, 'released');
  assert.equal((await world.done('release')).result, 'absent');
});

test('after a security stop nothing is pushed or prepared, and no answer names the finding', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  const evidence = await world.evidence();
  const pushed = world.remoteHead();
  // The stop arrives after every check of `push`, right before the push itself.
  const envelope = await world.integrate(
    'push',
    { evidence },
    {
      runner: async (call) => {
        if (call.args.includes('--all') && call.args.includes('get-url')) {
          await world.ok(world.observe('security-stop', { package: 1 }));
        }
        return world.deps().runner(call);
      },
    },
  );
  assert.equal(envelope.error?.code, 'SECURITY_STOP', JSON.stringify(envelope));
  assert.equal(world.remoteHead(), pushed);
  const input = {
    'setup-record': { result: 'skipped' },
    'validation-record': { headOid: pushed },
    'commit-concept': { file: CONCEPT_FILE },
    'plan-start-branch': { package: 3, baseCommit: pushed },
    'commit-plan': { package: 1 },
    'commit-order': { artifactDir: PLAN_DIR },
    integrate: { package: 1 },
    'base-record': { result: 'capacity' },
    'stage-checkout': { dispatchId: `pd-${'a'.repeat(16)}` },
    'report-render': { provider: 'github' },
    'report-apply': { body: '', report: '' },
  };
  for (const operation of CONCEPT_INTEGRATION_OPERATIONS) {
    if (['branch-check', 'mark-done', 'rollback', 'release'].includes(operation)) continue;
    const error = await world.refused(operation, input[operation]);
    assert.equal(error.code, 'SECURITY_STOP', operation);
    assert.equal(error.details, undefined, 'not even the package is named');
  }
  await world.done('rollback');
  await world.done('release');
  assert.equal(world.remoteHead(), pushed);
});

test('a deleted or rewritten remote branch stops the work and is never overwritten', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const { pushedHead } = world.record();
  const forced = world.person({ 'new.txt': 'new\n' }, { reset: 'origin/main', flags: ['--force'] });
  for (const operation of ['sync', 'push', 'open']) {
    const error = await world.refused(operation);
    assert.equal(error.code, 'REMOTE_REWRITTEN', operation);
    assert.deepEqual(error.details.lostPackages, [1]);
  }
  assert.equal(world.remoteHead(), forced);
  assert.equal(world.record().pushedHead, pushedHead);
  assert.equal((await world.done('rollback')).headOid, pushedHead);
  git(world.bare, 'update-ref', '-d', `refs/heads/${NAME}`);
  const error = await world.refused('sync');
  assert.deepEqual([error.code, error.details.lostPackages], ['REMOTE_BRANCH_DELETED', [1]]);
  assert.equal(world.package(1).state, 'done', 'nothing is repeated silently');
});

// Invariant: what a person deletes or rewinds between the last read and the push stays deleted or rewound.
test('a push never restores a branch that was deleted or rewound right before it', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const theirs = world.person({ 'person.txt': 'mine\n' });
  await world.done('sync');
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  const evidence = await world.evidence();
  const ref = `refs/heads/${NAME}`;
  const pushAfter = (...change) => {
    const { runner } = world.deps();
    return world.refused(
      'push',
      { evidence },
      {
        runner: (call) => {
          if (call.args.includes('push') && call.args.includes('--porcelain')) {
            git(world.bare, 'update-ref', ...change);
          }
          return runner(call);
        },
      },
    );
  };
  const before = git(world.bare, 'rev-parse', `${theirs}^`);
  assert.equal((await pushAfter(ref, before)).code, 'REMOTE_MOVED');
  assert.equal(world.remoteHead(), before);
  assert.equal((await world.refused('push', { evidence })).code, 'REMOTE_REWRITTEN');
  git(world.bare, 'update-ref', ref, theirs);
  assert.equal((await pushAfter('-d', ref)).code, 'REMOTE_MOVED');
  assert.equal(git(world.bare, 'for-each-ref', ref), '');
  assert.equal((await world.refused('push', { evidence })).code, 'REMOTE_BRANCH_DELETED');
  git(world.bare, 'update-ref', ref, theirs);
  assert.equal((await world.done('push', { evidence })).result, 'pushed');
});

test('a push the remote refuses, or whose answer is lost, is decided by the remote branch', async (t) => {
  const world = await integrationWorld(t);
  await world.done('open');
  await world.done('commit-concept', { file: CONCEPT_FILE });
  const hook = join(world.bare, 'hooks', 'pre-receive');
  mkdirSync(join(world.bare, 'hooks'), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "policy" >&2\nexit 1\n', { mode: 0o755 });
  const refused = await world.refused('push');
  assert.deepEqual([refused.code, refused.details.by], ['PUSH_REJECTED', 'remote']);
  assert.equal(world.record().pushedHead, undefined);
  writeFileSync(hook, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  // The refused push leaves its intent, which still proves the local branch as the run's own.
  await world.done('rollback');
  await world.done('release');
  assert.equal((await world.done('open')).created, true);
  await world.done('commit-concept', { file: CONCEPT_FILE });

  // The process dies after the push landed: the remote has the branch, the record does not know it.
  const { runner } = world.deps();
  const died = await world.integrate(
    'push',
    {},
    {
      runner: async (call) => {
        const result = await runner(call);
        if (call.args.includes('push')) throw new Error('died');
        return result;
      },
    },
  );
  assert.equal(died.ok, false);
  assert.equal(world.record().pushedHead, undefined);
  assert.equal(world.record().pushing, world.remoteHead());
  // By the next start a person has gone on from that push.
  const theirs = world.person({ 'person.txt': 'mine\n' });
  world.git('fetch', '-q', 'origin', `+refs/heads/${NAME}:refs/remotes/origin/${NAME}`);
  assert.equal((await world.done('rollback')).headOid, theirs, 'the intent proves it here as well');
  const opened = await world.done('open');
  assert.equal(opened.headOid, theirs);
  assert.equal(
    opened.pushedHead,
    world.remoteHead(),
    'the intent proves the branch as the run’s own',
  );
  assert.equal(world.record().pushedHead, world.remoteHead());

  // A lost answer alone is no failure.
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  const pushed = await world.done(
    'push',
    { evidence: await world.evidence() },
    {
      runner: async (call) => {
        const result = await runner(call);
        return call.args.includes('push') ? { ...result, status: null, timedOut: true } : result;
      },
    },
  );
  assert.equal(pushed.pushedHead, world.remoteHead());
});

test('publication evidence is bound to the current base and to exactly this head', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.implement(1);
  const early = await world.evidence();
  await world.done('integrate', { package: 1 });
  const good = await world.evidence();
  const reasonOf = async (evidence) => {
    const { code, details } = await world.refused('push', { evidence });
    assert.equal(code, 'EVIDENCE_STALE');
    return details.reason;
  };
  assert.equal(await reasonOf(early), 'other-head');
  assert.equal(await reasonOf({ ...good, passed: false }), 'not-passed');
  assert.equal(await reasonOf({ ...good, route: 'local' }), 'not-passed');
  assert.equal(await reasonOf({ ...good, failures: [{ code: 'x' }] }), 'not-passed');
  assert.equal(await reasonOf({}), 'not-passed');

  // The delivery base moves without a conflict: no merge on the branch and no validation.
  const base = world.person({ 'moved.txt': 'moved\n' }, { branch: 'main' });
  assert.equal(await reasonOf(good), 'other-base');
  assert.equal(await reasonOf({ ...good, base }), 'base-not-combined');
  const checked = await world.done('base-check');
  assert.deepEqual([checked.result, checked.baseOid, checked.blocksRun], ['clean', base, false]);
  const parents = world.git('rev-list', '--parents', '-n', '1', checked.candidate).split(' ');
  assert.deepEqual(parents.slice(1), [base, world.local()]);
  const moved = { ...good, base, candidate: checked.candidate };
  const tree = world.git('rev-parse', `${base}^{tree}`);
  const forged = world.git('commit-tree', tree, '-p', base, '-p', world.local(), '-m', 'x');
  assert.equal(await reasonOf({ ...moved, candidate: forged }), 'other-content');
  const head = world.local();
  await world.done('push', { evidence: moved });
  assert.equal(world.remoteHead(), head);
});

test('the shipped publication check gives evidence that push accepts', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  world.person({ 'moved.txt': 'moved\n' }, { branch: 'main' });
  const { baseOid, candidate } = await world.done('base-check');
  const checked = await deltas(
    'merge-check',
    {
      cwd: world.repo,
      runtimeRoot: world.repo,
      tool: 'build',
      artifactDir: PLAN_DIR,
      base: baseOid,
      candidate,
      route: 'forge',
      publication: {},
    },
    { runner: world.deps().runner, env: GIT_ENV },
  );
  assert.equal(checked.ok, true, JSON.stringify(checked.error));
  assert.equal((await world.done('push', { evidence: checked.data })).result, 'pushed');
});

test('requirement changes need the publication evidence of the run’s own pull request', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.implement(1);
  await world.done('integrate', { package: 1 });
  const file = `${PLAN_DIR}/archive/${CONCEPT}.delivery-order.json`;
  const target = join(world.checkout(), file);
  assert.equal((await world.done('commit-order', { artifactDir: PLAN_DIR })).result, 'unchanged');
  const entry = {
    conceptRunId: world.conceptRunId,
    package: 1,
    plan: thread.archivePath.split('/').at(-1),
  };
  const order = (entries) => `${JSON.stringify({ schemaVersion: 1, concept: CONCEPT, entries })}\n`;
  writeFileSync(target, order([{ ...entry, conceptRunId: 'cr-20260101T000000Z-00000000' }]));
  const foreign = await world.refused('commit-order', { artifactDir: PLAN_DIR });
  assert.equal(foreign.code, 'ORDER_FILE_INVALID');
  writeFileSync(target, order([entry]));
  assert.equal((await world.refused('integrate', { package: 1 })).code, 'WORKTREE_DIRTY');
  const committed = await world.done('commit-order', { artifactDir: PLAN_DIR });
  assert.equal(committed.result, 'committed');
  assert.equal(world.git('diff', '--name-only', thread.headOid, committed.headOid), file);

  const plain = await world.evidence();
  const plan = (pullRequest) => ({
    file: thread.archivePath,
    approval: { approved: true, approver: 'observer', pullRequest },
  });
  const reasonOf = async (change) =>
    (await world.refused('push', { evidence: { ...plain, ...change } })).details.reason;
  assert.equal(await reasonOf({}), 'no-publication-authority');
  const authority = 'publication';
  assert.equal(await reasonOf({ authority, plans: [plan(7)] }), 'other-pull-request');
  assert.equal(await reasonOf({ authority, plans: [] }), 'approval-missing');
  await world.done('push', { evidence: { ...plain, authority, plans: [plan(null)] } });
});

// Invariant: a push names one admitted approval for every plan it adds to the delivery order: the person's
// for a follow-up plan, the observer's for every other one, and neither in place of the other.
test('a further run pushes beside follow-up plans, alone and together with package plans', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  world.editRecord((record) => {
    record.pullRequest = 7;
  });
  const file = `${PLAN_DIR}/archive/${CONCEPT}.delivery-order.json`;
  const { conceptRunId } = world;
  const followUp = {
    conceptRunId,
    package: 1,
    plan: '2026-12-29-follow-up.md',
    revises: '1-D1',
  };
  const order = (entries) => `${JSON.stringify({ schemaVersion: 1, concept: CONCEPT, entries })}\n`;
  world.person({
    [file]: order([followUp]),
    [`${PLAN_DIR}/archive/${followUp.plan}`]: '# Follow-up\n',
  });
  await world.done('sync');

  const person = {
    file: `${PLAN_DIR}/archive/${followUp.plan}`,
    approval: { approved: true, approver: 'person', revises: '1-D1', pullRequest: 7 },
  };
  const having = (plan, change) => ({ ...plan, approval: { ...plan.approval, ...change } });
  const push = async (plans) =>
    world.integrate('push', {
      evidence: { ...(await world.evidence()), authority: 'publication', plans },
    });
  const reasonOf = async (plans) => {
    const { error } = await push(plans);
    assert.equal(error?.code, 'EVIDENCE_STALE');
    return error.details.reason;
  };
  const integrate = async (number) => {
    const thread = await world.implement(number);
    const { headOid, validationRequired } = await world.done('integrate', { package: number });
    if (validationRequired) await world.done('validation-record', { headOid });
    return thread;
  };

  // Alone: package 2 changes no requirement, so the order holds the follow-up plan only.
  await integrate(2);
  assert.equal(await reasonOf([]), 'approval-missing');
  assert.equal(await reasonOf(undefined), 'approval-missing');
  assert.equal(await reasonOf([person, person]), 'approval-missing');
  assert.equal(await reasonOf([{ ...person, file: `${file}.md` }]), 'approval-missing');
  for (const change of [
    { approved: false },
    { approver: 'observer' },
    { approver: 'observer', revises: undefined },
    { revises: '1-D2' },
    { revises: undefined },
  ]) {
    assert.equal(await reasonOf([having(person, change)]), 'approval-missing');
  }
  for (const pullRequest of [8, null, undefined]) {
    assert.equal(await reasonOf([having(person, { pullRequest })]), 'other-pull-request');
  }
  assert.equal((await push([person])).data?.result, 'pushed');
  await world.done('mark-done', { package: 2 });

  // Together with the plan of a package, which only the observer's own operation may add.
  const thread = await integrate(3);
  const target = join(world.checkout(), file);
  const entry = { conceptRunId, package: 3, plan: thread.archivePath.split('/').at(-1) };
  for (const entries of [
    [followUp, { ...entry, revises: '3-D1' }],
    [{ ...followUp, revises: '1-D2' }, entry],
    [entry],
  ]) {
    writeFileSync(target, order(entries));
    const refused = await world.refused('commit-order', { artifactDir: PLAN_DIR });
    assert.equal(refused.code, 'ORDER_FILE_INVALID');
  }
  writeFileSync(target, order([followUp, entry]));
  await world.done('commit-order', { artifactDir: PLAN_DIR });
  const observer = {
    file: thread.archivePath,
    approval: { approved: true, approver: 'observer', pullRequest: 7 },
  };
  assert.equal(await reasonOf([observer]), 'approval-missing');
  assert.equal(await reasonOf([person]), 'approval-missing');
  assert.equal(
    await reasonOf([person, having(observer, { approver: 'person' })]),
    'approval-missing',
  );
  assert.equal(
    await reasonOf([having(person, { pullRequest: 8 }), observer]),
    'other-pull-request',
  );
  assert.equal(
    await reasonOf([person, having(observer, { pullRequest: 8 })]),
    'other-pull-request',
  );
  assert.equal((await push([observer, person])).data?.result, 'pushed');
});

test('the commit of the order file keeps a validation, any other commit loses it', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.implement(1);
  world.person({ 'person.txt': 'mine\n' });
  await world.done('sync');
  const { headOid } = await world.done('integrate', { package: 1 });
  await world.done('validation-record', { headOid });
  const directory = world.checkout();
  const target = join(directory, PLAN_DIR, 'archive', `${CONCEPT}.delivery-order.json`);
  const entry = {
    conceptRunId: world.conceptRunId,
    package: 1,
    plan: thread.archivePath.split('/').at(-1),
  };
  writeFileSync(target, JSON.stringify({ schemaVersion: 1, concept: CONCEPT, entries: [entry] }));
  await world.done('commit-order', { artifactDir: PLAN_DIR });
  const synced = await world.done('sync');
  assert.deepEqual([synced.result, synced.validationRequired], ['ahead', false]);
  writeFileSync(join(directory, 'more.txt'), 'more\n');
  git(directory, 'add', '.');
  git(directory, 'commit', '-q', '-m', 'more');
  assert.equal((await world.done('sync')).validationRequired, true);
});

test('a changed plan, a missing approval and a refused approval never reach a package branch', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.planThread(1);
  await world.ok(world.collect(thread));
  assert.equal((await world.refused('commit-plan', { package: 1 })).code, 'APPROVAL_REQUIRED');
  assert.equal((await world.refused('commit-plan', { package: 3 })).code, 'PACKAGE_NOT_READY');
  await world.ok(world.approvePlan(1));

  const deltas = [
    '## Requirement deltas',
    '',
    '### remove EXP-001',
    '',
    `Base: ${'0'.repeat(64)}`,
    '',
  ];
  const text = planText({ number: 3, extra: deltas });
  const three = await world.planThread(3, { text });
  await world.ok(world.collect(three));
  const precheck = (code) => async () => ({
    passed: code === null,
    oid: null,
    failures: code === null ? [] : [{ code }],
    inherited: [],
    ...(code === null ? {} : { code, repair: 'x' }),
  });
  const { plan } = world.package(3);
  const { executeOperation: approval } =
    await import('../src/scripts/concept-run-approval-core.mjs');
  const approved = await approval(
    'approve',
    {
      role: 'observer',
      runtimeRoot: world.repo,
      cwd: plan.checkout,
      conceptRunId: world.conceptRunId,
      package: 3,
      artifactDir: PLAN_DIR,
      file: plan.path,
      verdict: 'within-concept',
      reason: 'x',
    },
    world.deps({ precheckDeltas: precheck(null) }),
  );
  assert.equal(approved.ok, true, JSON.stringify(approved.error));
  // An unreadable target is no verdict on the plan.
  const unreadable = await world.refused(
    'commit-plan',
    { package: 3 },
    { precheckDeltas: precheck('delta-target-unreadable') },
  );
  assert.equal(unreadable.code, 'TARGET_UNREADABLE');
  assert.equal(world.package(3).state, 'planned');
  // The branch moved, so the same plan no longer applies: its one rework.
  const refused = await world.done(
    'commit-plan',
    { package: 3 },
    { precheckDeltas: precheck('delta-base-stale') },
  );
  assert.deepEqual([refused.result, refused.refusal], ['rework', 'delta-base-stale']);
  assert.equal(world.package(3).state, 'open');
  assert.match(world.package(3).rework.reason, /delta-base-stale/);

  writeFileSync(join(thread.checkout, thread.planPath), 'other\n');
  const changed = await world.done('commit-plan', { package: 1 });
  assert.deepEqual([changed.result, changed.blocker.kind], ['blocked', 'plan-changed']);
  assert.equal(world.package(1).state, 'blocked');
  assert.equal(world.git('for-each-ref', `refs/heads/${NAME}-package-*`), '');
  assert.equal((await world.done('sync')).result, 'current');
});

test('a crash inside commit-plan is undone, and a new dispatch gets a new plan commit', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.plannedPackage(1);
  const { runner } = world.deps();
  const died = await world.integrate(
    'commit-plan',
    { package: 1 },
    {
      runner: async (call) => {
        if (call.args.includes('commit') || call.args.at(-1) === NAME) throw new Error('died');
        return runner(call);
      },
    },
  );
  assert.equal(died.error.code, 'INTERNAL');
  assert.equal(git(world.checkout(), 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  const first = await world.done('commit-plan', { package: 1 });
  assert.equal(first.result, 'committed');
  const lost = await world.ok(world.dispatch(1, 'implement', { baseCommit: first.commit }));
  world.clock += 16 * 60 * 1000;
  await world.ok(world.collect({ number: 1, dispatchId: lost.dispatchId }, { threadEnded: true }));
  assert.equal(world.package(1).state, 'planned');
  const second = await world.done('commit-plan', { package: 1 });
  assert.deepEqual([second.result, second.branch], ['committed', `${NAME}-package-1-2`]);
  assert.equal(world.git('rev-parse', first.branch), first.commit, 'earlier branches stay');
});

test('a hook that refuses or changes a commit leaves the branch as it was', async (t) => {
  const world = await integrationWorld(t);
  const { checkout } = await world.done('open');
  const before = world.local();
  const hook = join(world.repo, '.git', 'hooks', 'pre-commit');
  mkdirSync(join(world.repo, '.git', 'hooks'), { recursive: true });
  writeFileSync(hook, '#!/bin/sh\necho "error: not today" >&2\nexit 1\n', { mode: 0o755 });
  const refused = await world.refused('commit-concept', { file: CONCEPT_FILE });
  assert.equal(refused.code, 'COMMIT_REFUSED');
  assert.match(refused.details.detail, /not today/);
  writeFileSync(hook, `#!/bin/sh\necho more >> '${CONCEPT_FILE}'\ngit add '${CONCEPT_FILE}'\n`, {
    mode: 0o755,
  });
  const changed = await world.refused('commit-concept', { file: CONCEPT_FILE });
  assert.equal(changed.code, 'COMMIT_CHANGED');
  assert.equal(world.local(), before);
  assert.equal(git(checkout, 'status', '--porcelain'), '');
});

test('open repairs a creation that broke off at any step', async (t) => {
  const world = await integrationWorld(t);
  const { runner } = world.deps();
  const crash = async (matches) => {
    const died = await world.integrate(
      'open',
      {},
      {
        runner: async (call) => {
          const result = await runner(call);
          if (matches(call.args)) throw new Error('died');
          return result;
        },
      },
    );
    assert.equal(died.error?.code, 'INTERNAL', JSON.stringify(died));
  };
  const target = world.remoteHead('main');
  await crash((args) => args.includes('update-ref') && args.includes(`refs/heads/${NAME}`));
  assert.equal(world.local(), target);
  await crash((args) => args.includes('worktree') && args.includes('add'));
  const opened = await world.done('open');
  assert.deepEqual([opened.created, opened.headOid], [false, target]);
  assert.equal((await world.done('release')).result, 'released');
  assert.equal(existsSync(opened.checkout), false);
  assert.equal(world.record().integration, undefined);
  const reopened = await world.done('open');
  assert.deepEqual([reopened.created, reopened.setup], [true, 'pending']);
  await world.done('setup-record', { result: 'complete' });
  assert.equal((await world.done('open')).setup, 'complete');
});

// Kills the helper around its k-th changing Git call, for every k, and repeats the same call each time.
test('every operation finishes after a crash at any of its changing Git calls', async (t) => {
  const world = await integrationWorld(t);
  const changing = ['update-ref', 'worktree', 'switch', 'reset', 'add', 'commit', 'merge', 'push'];
  const { runner } = world.deps();
  let crashes = 0;
  const survive = async (operation, input = {}) => {
    for (const after of [false, true]) {
      for (let point = 0; ; point += 1) {
        let calls = 0;
        const died = { reached: false };
        const envelope = await world.integrate(operation, input, {
          runner: async (call) => {
            const command = call.args.slice(2).find((arg) => /^[a-z]/.test(arg));
            const counted = call.executable === 'git' && changing.includes(command);
            const now = counted && calls++ === point;
            if (died.reached) throw new Error('died');
            if (now) died.reached = true;
            if (now && !after) throw new Error('died');
            const result = await runner(call);
            if (now) throw new Error('died');
            return result;
          },
        });
        if (!died.reached) {
          assert.equal(envelope.ok, true, `${operation} ${point}: ${JSON.stringify(envelope)}`);
          break;
        }
        crashes += 1;
      }
    }
    return world.done(operation, input);
  };
  await survive('open');
  await survive('setup-record', { result: 'complete' });
  await survive('commit-concept', { file: CONCEPT_FILE });
  assert.equal((await survive('push')).result, 'current');
  await world.plannedPackage(1);
  const { commit } = await survive('commit-plan', { package: 1 });
  await world.ok(world.collect(await world.implementThread(1, { baseCommit: commit })));
  world.person({ 'person.txt': 'mine\n' });
  await survive('sync');
  const { headOid } = await survive('integrate', { package: 1 });
  await survive('validation-record', { headOid });
  await survive('push', { evidence: await world.evidence() });
  assert.equal(world.remoteHead(), headOid);
  await survive('mark-done', { package: 1 });
  world.person({ 'base.txt': 'base\n' }, { branch: 'main' });
  await survive('base-merge');
  await survive('rollback');
  assert.equal(world.local(), headOid);
  // The lifecycle never takes over the claim of a removal that died; the branch is free all the same.
  assert.ok(['absent', 'kept'].includes((await survive('release')).result));
  assert.equal(world.git('worktree', 'list').includes(`[${NAME}]`), false);
  await world.done('open');
  await world.done('release');
  assert.equal(world.record().pushedHead, headOid);
  assert.ok(crashes > 25, `${crashes} crashes`);
});

test('a branch that is checked out elsewhere is not taken away', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.done('release');
  const elsewhere = join(world.container, 'elsewhere');
  world.git('worktree', 'add', '-q', elsewhere, NAME);
  const refused = await world.refused('open');
  assert.deepEqual([refused.code, refused.details.checkout], ['BRANCH_IN_USE', elsewhere]);
  assert.equal((await world.refused('rollback')).code, 'BRANCH_IN_USE');
});

test('a worktree whose removal died in an earlier run is kept and named, and blocks nothing', async (t) => {
  const world = await integrationWorld(t);
  const { checkout } = await world.publish();
  const { runner } = world.deps();
  let dead = false;
  const died = await world.integrate(
    'release',
    {},
    {
      runner: async (call) => {
        dead ||= call.args.includes('remove');
        if (dead) throw new Error('died');
        return runner(call);
      },
    },
  );
  assert.equal(died.ok, false);
  await world.ok(world.observe('close'));
  const previousRunId = world.conceptRunId;
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      previousRunId,
    }),
  );
  world.conceptRunId = next.conceptRunId;
  for (const call of ['first', 'repeated']) {
    const { released, checkout: own } = await world.done('open');
    assert.deepEqual([released[0].result, released[0].checkout], ['kept', checkout], call);
    assert.notEqual(own, checkout);
    assert.equal(git(checkout, 'rev-parse', '--abbrev-ref', 'HEAD'), 'HEAD');
  }
  assert.equal((await world.done('sync')).result, 'current');
});

test('release keeps unpushed commits until they are rolled back', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  assert.equal((await world.refused('release')).code, 'UNPUSHED_COMMITS');
  await world.done('rollback');
  await world.done('release');
  assert.equal(world.git('rev-parse', NAME), world.record().pushedHead, 'the branch stays');
});

test('a takeover goes on in the same worktree, and the old observer can do nothing', async (t) => {
  const world = await integrationWorld(t);
  const { checkout } = await world.publish();
  const oldObserver = { threadId: OBSERVER, runningTurn: false, unsettledWork: false };
  await world.ok(world.run('takeover', { threadId: 'thread-next', oldObserver }));
  for (const operation of ['sync', 'rollback', 'release', 'push', 'open']) {
    const envelope = await world.integrate(operation);
    assert.deepEqual([envelope.error?.code, exitCodeFor(envelope)], ['NOT_OBSERVER', 3], operation);
  }
  const opened = await world.done('open', { threadId: 'thread-next' });
  assert.deepEqual([opened.checkout, opened.created], [checkout, false]);
});

test('a continued run releases the earlier worktree and removes the plans of a plans-only draft', async (t) => {
  const world = await integrationWorld(t);
  const { checkout } = await world.publish();
  await world.plannedPackage(1);
  await world.plannedPackage(3);
  const planned = [world.package(1).plan.path, world.package(3).plan.path];
  const committed = await world.done('commit-plans');
  assert.deepEqual(
    committed.plans.map(({ path }) => path),
    planned,
  );
  assert.equal((await world.done('commit-plans')).result, 'unchanged');
  await world.done('push');
  assert.ok(planned.every((file) => paths(world, world.remoteHead()).includes(file)));
  // A person goes on with one of the plans on the branch.
  world.person({ [planned[1]]: 'changed\n' });
  await world.ok(world.observe('close'));
  const { conceptRunId: previousRunId } = world;
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      previousRunId,
      pullRequestState: 'open',
    }),
  );
  world.conceptRunId = next.conceptRunId;
  const opened = await world.done('open');
  assert.deepEqual(opened.released, [{ conceptRunId: previousRunId, result: 'released' }]);
  assert.equal(existsSync(checkout), false);
  assert.notEqual(opened.checkout, checkout);
  assert.equal(opened.headOid, world.remoteHead(), 'the commit of the person stays');
  assert.deepEqual(opened.publishedPlans, [
    { path: planned[0], changed: false },
    { path: planned[1], changed: true },
  ]);
  const removed = await world.done('remove-plans');
  assert.deepEqual([removed.removed, removed.kept], [[planned[0]], [planned[1]]]);
  assert.equal((await world.done('remove-plans')).result, 'none');
  await world.done('push', { evidence: await world.evidence() });
  assert.equal(paths(world, world.remoteHead()).includes(planned[0]), false);
});

test('the delivery base is merged once at the end, and its conflict uses the one attempt', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const clean = world.person({ 'base.txt': 'base\n' }, { branch: 'main' });
  const merged = await world.done('base-merge');
  assert.deepEqual(
    [merged.result, merged.baseOid, merged.validationRequired],
    ['merged', clean, true],
  );
  // Missing test capacity: the merge goes, the attempt stays unused.
  await world.done('rollback');
  const held = await world.done('base-record', { result: 'capacity' });
  assert.deepEqual([typeof held.base.waiting, held.base.attempt], ['string', undefined]);
  assert.equal(world.local(), world.remoteHead());

  const base = world.person({ 'package-1.txt': 'base\n' }, { branch: 'main' });
  const checked = await world.done('base-check');
  assert.deepEqual(
    [checked.result, checked.candidate, checked.blocksRun, checked.paths],
    ['conflict', null, true, ['package-1.txt']],
  );
  assert.equal(world.record().base.conflict, 'open');
  const conflict = await world.done('base-merge');
  assert.deepEqual([conflict.result, conflict.paths], ['conflict', ['package-1.txt']]);
  assert.equal(
    (await world.refused('base-record', { result: 'resolved' })).code,
    'BASE_NOT_MERGED',
  );
  // The resolver works in the worktree.
  const directory = world.checkout();
  git(directory, 'merge', '-q', '-s', 'ours', '-m', 'chore: merge the delivery base', base);
  // Only the push resolves it: a crash before it drops the merge, and the attempt has to stay open.
  const early = await world.refused('base-record', { result: 'resolved' });
  assert.deepEqual([early.code, early.details.remoteOid], ['BASE_NOT_MERGED', world.remoteHead()]);
  assert.equal(world.record().base.attempt, undefined);
  const headOid = world.local();
  const evidence = await world.evidence();
  assert.equal((await world.refused('push', { evidence })).code, 'UNVALIDATED_MERGE');
  await world.done('validation-record', { headOid });
  await world.done('push', { evidence });
  const recorded = await world.done('base-record', { result: 'resolved' });
  assert.deepEqual(
    [recorded.base.conflict, recorded.base.attempt.result, recorded.base.attempt.cause],
    ['resolved', 'resolved', undefined],
  );
  assert.equal((await world.done('base-check')).result, 'current');
});

// Invariant: an attempt is about the base commit it merged. One that lands while that merge is validated
// neither undoes the resolution nor costs a second merge.
test('a base that moves during the validation leaves a pushed attempt resolved', async (t) => {
  for (const conflicting of [true, false]) {
    const world = await integrationWorld(t);
    await world.publish();
    await world.deliver(1);
    const file = conflicting ? 'package-1.txt' : 'base.txt';
    const base = world.person({ [file]: 'base\n' }, { branch: 'main' });
    await world.done('base-check');
    if (conflicting) {
      git(world.checkout(), 'merge', '-q', '-s', 'ours', '-m', 'chore: merge the base', base);
    } else await world.done('base-merge');
    await world.done('validation-record', { headOid: world.local() });
    const later = world.person({ 'later.txt': 'later\n' }, { branch: 'main' });
    await world.done('push', { evidence: await world.evidence() });
    assert.equal(world.record().base.check.baseOid, later);
    assert.deepEqual(world.record().base.target, { baseOid: base, conflict: conflicting });
    const { base: recorded } = await world.done('base-record', { result: 'resolved' });
    assert.equal(recorded.attempt.result, 'resolved');
  }
});

// Invariant: an earlier conflict that a newer base no longer has is not blamed for red checks.
test('a base that conflicted, moved and then failed its checks is reported as refused', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const before = world.git('rev-parse', 'refs/remotes/origin/main');
  world.person({ 'package-1.txt': 'base\n' }, { branch: 'main' });
  assert.equal((await world.done('base-check')).result, 'conflict');
  world.person({ 'base.txt': 'base\n' }, { branch: 'main', reset: before, flags: ['--force'] });
  assert.equal((await world.done('base-check')).result, 'clean');
  await world.done('base-merge');
  await world.done('rollback');
  const { base } = await world.done('base-record', { result: 'unresolved' });
  assert.deepEqual([base.attempt.cause, base.conflict], ['validation', 'unresolved']);
  for (const [language, refused, conflict] of [
    ['en', /did not pass its checks/, /base conflicts with/],
    [
      'de',
      /hat seine Prüfungen nicht bestanden/,
      /steht mit diesem Branch in Konflikt|Konflikt steht/,
    ],
  ]) {
    const { report } = await world.done('report-render', { provider: 'github', language });
    assert.match(report, refused);
    assert.doesNotMatch(report, conflict);
    assert.match(
      report,
      /package 2: not started|Arbeitspaket 2: nicht begonnen|Work package 2: not started/,
    );
  }
});

// Invariant: the report blames a conflict only where there was one.
test('the report tells a conflict of the delivery base from a merge that failed its checks', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const start = readFileSync(world.recordPath(), 'utf8');
  for (const [file, cause, said, unsaid] of [
    ['base.txt', 'validation', /did not pass its checks/, /base conflicts with this branch/],
    ['package-1.txt', 'conflict', /base conflicts with this branch/, /did not pass its checks/],
  ]) {
    writeFileSync(world.recordPath(), start);
    world.person({ [file]: 'base\n' }, { branch: 'main' });
    await world.done('base-check');
    await world.done('base-merge');
    await world.done('rollback');
    const { base } = await world.done('base-record', { result: 'unresolved' });
    assert.equal(base.attempt.cause, cause);
    for (const outsideLength of [0, 60_000]) {
      const { report } = await world.done('report-render', { provider: 'github', outsideLength });
      assert.match(report, said);
      assert.doesNotMatch(report, unsaid);
    }
  }
});

// Invariant: a plan whose recorded text is gone counts no longer, so the end of a run that finished
// nothing neither publishes it nor asks for it again and again.
test('approved plans that changed or vanished lead to the end', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const files = [];
  for (const number of [1, 3]) {
    await world.plannedPackage(number);
    const { checkout, path } = world.package(number).plan;
    files.push(join(checkout, path));
  }
  // One is noticed by `commit-plan`, one only after its package was blocked for another reason.
  writeFileSync(files[0], 'changed\n');
  assert.equal((await world.done('commit-plan', { package: 1 })).result, 'blocked');
  assert.equal(world.package(1).plan, null);
  world.editRecord(({ packages }) => {
    const entry = packages.find(({ number }) => number === 3);
    Object.assign(entry, {
      state: 'blocked',
      blocker: { kind: 'validation-red', summary: 'Red.' },
    });
  });
  const next = await world.next();
  assert.deepEqual([next.action, next.reason, next.plans], ['pull-request', 'plans-only', [3]]);
  rmSync(files[1]);
  assert.equal((await world.done('commit-plans')).result, 'none');
  assert.deepEqual([(await world.next()).action, (await world.next()).pullRequest], ['end', null]);
});

test('a base that conflicts with one unpushed package alone leaves the rest of the run', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.implement(1);
  await world.done('integrate', { package: 1 });
  world.person({ 'package-1.txt': 'base\n' }, { branch: 'main' });
  const checked = await world.done('base-check');
  assert.deepEqual(
    [checked.result, checked.blocksRun, checked.paths],
    ['conflict', false, ['package-1.txt']],
  );
  assert.equal(world.record().base?.conflict, undefined, 'the one attempt of the run is untouched');
  await world.done('rollback');
  await world.ok(
    world.observe('package-reject', {
      package: 1,
      kind: 'delivery-base-conflict',
      reason: 'The delivery base changes the same file.',
    }),
  );
  await world.deliver(3);
  assert.equal(world.package(3).state, 'done');
});

test('a blocked plan with requirement changes beside a finished package hinders no push', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const extra = [
    '## Requirement deltas',
    '',
    '### remove EXP-001',
    '',
    `Base: ${'0'.repeat(64)}`,
    '',
  ];
  await world.ok(
    world.collect(await world.planThread(1, { text: planText({ number: 1, extra }) })),
  );
  await world.ok(world.observe('package-reject', { package: 1, reason: 'Not in the concept.' }));
  await world.deliver(3);
  assert.equal(
    paths(world, world.remoteHead()).some((file) => /package-1\.md$/.test(file)),
    false,
  );
  assert.equal(world.package(3).state, 'done');
});

// ---------------------------------------------------------------------------------------------
// Report

const decision = (change = {}) => ({
  question: 'Which format?',
  winner: { label: 'JSON', score: 8, reason: 'fits' },
  alternatives: [],
  classification: 'documented',
  site: 'S-APP',
  ...change,
});

test('the report names decisions first, then every package, what did not run and the final check', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  // The decision record created the completion section; a workflow adds its report to it.
  const completion = ['**Result:** done', '', '**Deviations:** none of the tests moved', ''];
  const { readPackageLedger } = world.deps();
  const delivered = await world.deliver(1, {
    notes: ['The parser is in lib/, closes #12 for @someone.'],
    edit: (checkout) => {
      const file = join(checkout, PLAN_DIR, 'archive', '2026-12-28-package-1.md');
      writeFileSync(file, `${readFileSync(file, 'utf8')}\n${completion.join('\n')}`);
    },
  });
  await world.plannedPackage(3);
  await world.ok(world.collect(await world.planThread(2)));
  await world.ok(world.observe('package-reject', { package: 2, reason: 'Needs a person.' }));
  const render = (input = {}, decisions = []) =>
    world.integrate(
      'report-render',
      { provider: 'github', ...input },
      {
        readPackageLedger: async (...args) => ({
          ...(await readPackageLedger(...args)),
          decisions,
        }),
      },
    );
  const marked = [decision({ needsUserDecision: 'It fixes the public format.' }), decision()];
  const envelope = await render({}, marked);
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  const { report, packages, plans, omitted, dropped } = envelope.data;
  assert.deepEqual([packages, plans, omitted, dropped], [[1], [3], [], []]);
  const lines = report.split('\n');
  assert.deepEqual([lines[0], lines.at(-1)], [REPORT_BEGIN, REPORT_END]);
  const order = [
    '### Needs your decision',
    'It fixes the public format.',
    '### Work package 1',
    '### Work package 2',
    '### Packages that did not run',
    '### Final check',
  ].map((part) => report.indexOf(part));
  assert.ok(
    order.every((at, index) => at > (order[index - 1] ?? 0)),
    JSON.stringify(order),
  );
  assert.match(report, /- \*\*Plan summary:\*\* Build it\./);
  assert.match(report, /Observer approval:\*\* within the concept\. The plan stays inside/);
  assert.match(report, /Deviations from the plan:\*\* none of the tests moved/);
  assert.match(report, new RegExp(`- ${delivered.headOid.slice(0, 12)} implement`));
  assert.match(report, /Blocker:\*\* .*Needs a person\./);
  assert.match(report, /Work package 4: skipped, because package 2 is blocked/);
  assert.match(report, /The final check has not run yet/);
  const { pushedHead } = world.record();
  const link = (view) =>
    `(https://github.com/example/project/${view}/${pushedHead}/${delivered.archivePath})`;
  assert.ok(report.includes(link('blob')));
  assert.equal(/closes #12|@someone/.test(report), false);
  assert.ok((await render({ provider: 'forgejo' })).data.report.includes(link('src/commit')));
  const german = (await render({ language: 'de' })).data.report;
  assert.match(german, /### Braucht deine Entscheidung/);

  // The same record gives the same text, so a repeated call writes nothing new.
  assert.equal((await render({}, marked)).data.sha256, envelope.data.sha256);
  assert.equal(sha256(report), envelope.data.sha256);
  await world.ok(
    world.observe('final-check-record', { headOid: pushedHead, gaps: ['No export yet'] }),
  );
  const checked = (await render()).data.report;
  assert.match(checked, /\*\*Gap:\*\* No export yet/);
  // An open gap needs a person too, so the first section never says there is nothing to decide.
  assert.match(checked, /### Needs your decision\n\nThe final check below names open gaps\./);
  assert.doesNotMatch(checked, /No point is marked/);
  const both = (await render({}, marked)).data.report;
  assert.match(both, /fixes the public format\.\n\nThe final check below names open gaps\./);
});

// Invariant: a plan's own words stay true in the pull request: spaces in code are content, and a link
// relative to the plan file leads nowhere there.
test('a plan summary keeps the spaces of code and only the label of a relative link', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const body =
    'Keep  `a   b` of [the concept](../../concept/x.md), `[raw](x.md)` and [docs](https://example.com/a).';
  await world.plannedPackage(1, { text: planText({ body }) });
  const { report } = await world.done('report-render', { provider: 'github' });
  assert.ok(
    report.includes(
      'Keep `a   b` of the concept, `[raw](x.md)` and [docs](https://example.com/a).',
    ),
    report,
  );
});

test('a text with a content finding is left out and named, without its value', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const secret = `ghp_${'a'.repeat(36)}`;
  await world.deliver(1, { notes: ['A harmless note.', `Use ${secret} for it.`] });
  const { report, omitted } = await world.done('report-render', { provider: 'github' });
  assert.equal(report.includes(secret), false);
  assert.match(report, /A harmless note\./);
  assert.match(report, /Work package 1: Notes for later packages was left out because/);
  assert.deepEqual(omitted, [
    { package: 1, text: 'Notes for later packages', classes: ['provider-token'] },
  ]);
});

test('a private finding reaches neither report, body nor any answer', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const marker = 'PRIVATE-FINDING-7f3a';
  const { readPackageLedger } = world.deps();
  const answers = [];
  // A finding in a ledger the observer has not collected yet already ends the report.
  for (const ledger of [
    { securityStop: { localOnly: { reportPath: marker, findingId: marker } } },
    { blocker: { kind: 'security', summary: marker } },
  ]) {
    const deps = {
      readPackageLedger: async (...args) => ({ ...(await readPackageLedger(...args)), ...ledger }),
    };
    const envelope = await world.integrate('report-render', { provider: 'github' }, deps);
    assert.equal(envelope.error?.code, 'SECURITY_STOP');
    answers.push(envelope);
  }
  const { report } = await world.done('report-render', { provider: 'github' });
  await world.ok(
    world.observe('security-stop', {
      package: 3,
      localOnly: { reportPath: `docs/${marker}.md`, findingId: marker },
    }),
  );
  for (const [operation, input] of [
    ['report-render', { provider: 'github' }],
    ['report-apply', { body: '', report }],
    ['push', {}],
    ['rollback', {}],
    ['release', {}],
  ]) {
    answers.push(await world.integrate(operation, input));
  }
  assert.equal(JSON.stringify([answers, report]).includes(marker), false);
  assert.equal(
    JSON.stringify(answers.map(({ error }) => error ?? null)).includes('package'),
    false,
  );
});

test('a report over the limit drops the plan summaries first and says so', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.plannedPackage(1, { text: planText({ body: `${'word '.repeat(80)}end.` }) });
  const full = await world.done('report-render', { provider: 'github' });
  const outsideLength = 65_536 - CHANGES_RESERVE_CHARS - full.report.length + 1;
  const { report, dropped } = await world.done('report-render', {
    provider: 'github',
    outsideLength,
  });
  // Without a decision the first stage saves nothing, so the second follows at once.
  assert.deepEqual(dropped, ['clear-decisions', 'plan-summaries']);
  assert.match(report, /plan summaries were left out, because the report exceeds the limit/);
  assert.equal(report.includes('word word'), false);
  // The last resort still says where each package stands, with no text of a plan or a blocker.
  world.editRecord(({ packages }) => {
    for (const entry of packages.filter(({ number }) => number !== 1)) {
      Object.assign(entry, {
        state: 'blocked',
        blocker: { kind: 'review', summary: 'word '.repeat(100) },
      });
    }
  });
  for (const [language, state] of [
    ['en', 'Work package 1: planned, not implemented'],
    ['de', 'Arbeitspaket 1: geplant, nicht umgesetzt'],
  ]) {
    const least = await world.done('report-render', {
      provider: 'github',
      language,
      outsideLength: 60_000,
    });
    assert.equal(least.report.includes('word word'), false);
    assert.deepEqual(least.dropped, REPORT_DROPS);
    assert.deepEqual([least.packages, least.plans, least.omitted], [[], [1], []]);
    assert.ok(least.report.includes(`- ${state}`));
    assert.match(least.report, /The details, .* were left out|Die Einzelheiten fehlen/);
    const applied = await world.done('report-apply', { body: '', report: least.report });
    assert.equal(applied.result, 'added');
  }
  const none = await world.refused('report-render', { provider: 'github', outsideLength: 65_500 });
  assert.equal(none.code, 'REPORT_TOO_LARGE');
  assert.match(none.message, /outside the markers/);
  // The record of the untouched body needs the same lists, or `run-next` would ask for it again.
  assert.deepEqual([none.details.packages, none.details.plans], [[], [1]]);
});

// A numbered decision as `concept-decisions-core.mjs` hands it on. `lead` is the distance between the
// choice and its strongest alternative.
const numbered = (id, { lead = 5, ...change } = {}) => {
  const [number, order] = id.split('-D').map(Number);
  const options = [{ label: `File of ${id}`, score: 9 - lead }];
  return {
    id,
    package: number,
    number: order,
    stage: null,
    question: `Which store for ${id}?`,
    choice: { label: `SQLite of ${id}`, score: 9 },
    reason: 'It is in use.',
    options,
    strongestAlternative: options[0],
    needsUserDecision: null,
    ...change,
  };
};
const reported = (number, change = {}) => ({
  number,
  dependencies: [],
  state: 'done',
  decisions: [],
  bookkeeping: 0,
  decisionNotice: null,
  newRunOnly: false,
  notes: [],
  commits: null,
  plan: { path: `docs/plan/p${number}.md`, verdict: 'within-concept', reason: 'fine' },
  implementation: { archivePath: `docs/plan/archive/p${number}.md` },
  approval: { verdict: 'within-concept', reason: 'It fits.' },
  planText: planText({ number }),
  blocker: null,
  ...change,
});
const rendered = (packages, options = {}, facts = {}) =>
  renderReport(
    {
      packages,
      standing: { skipped: [], waiting: [], notStarted: [] },
      planUrl: (file) => `https://example.com/${file}`,
      ...facts,
    },
    options,
  );
const change = (values = {}) => ({
  changes: [
    { date: '2026-12-30', before: 'SQLite', choice: 'File', reason: 'x', followUpPlan: null },
  ],
  current: { label: 'File', score: 4, changed: true },
  ...values,
});

// Invariant: a marked decision can be judged from the first section alone, in both languages.
test('a marked decision stands first with choice, alternative, users and the reason of its mark', () => {
  const packages = [
    reported(1, { notes: ['It follows 3-D1.'] }),
    reported(3, {
      decisions: [
        numbered('3-D1', { needsUserDecision: 'The license is open.' }),
        numbered('3-D2', { lead: 0, choice: { label: 'A', score: 9, rescore: 8 } }),
      ],
      bookkeeping: 2,
      notes: ['It builds on 3-D1 itself.'],
    }),
    reported(4, { notes: ['Uses 3-D12, 13-D1 and x-3-D1.'] }),
    reported(5, { planText: planText({ number: 5, body: 'It keeps (3-D1), see there.' }) }),
    reported(6, { notes: ['Reads the store of 3-D1.'] }),
  ];
  const { report } = rendered(packages);
  const expected = [
    '- **3-D1** (Work package 3): Which store for 3-D1?',
    '  - **Choice:** SQLite of 3-D1 (9/10)',
    '  - **Strongest alternative:** File of 3-D1 (4/10)',
    '  - **Used by:** Work package 5, Work package 6',
    '  - **Reason of the mark:** The license is open.',
  ];
  assert.ok(report.includes(`### Needs your decision\n\n${expected.join('\n')}\n`), report);
  assert.match(report, /"Used by" lists only packages whose plan or notes name the ID/);
  assert.match(
    report,
    / {2}- \*\*3-D2:\*\* Which store for 3-D2\? → A \(9\/10, tie-break 8\/10\)\. Strongest alternative: File of 3-D2 \(9\/10\)/,
  );
  assert.match(report, /Decisions about the run's own bookkeeping:\*\* 2/);
  assert.equal(report.split('**3-D1').length, 2, 'a marked decision is listed once');
  const german = rendered(packages, { language: 'de' }).report;
  for (const part of [
    '- **3-D1** (Arbeitspaket 3): Which store for 3-D1?',
    '  - **Gewählt:** SQLite of 3-D1 (9/10)',
    '  - **Stärkste Alternative:** File of 3-D1 (4/10)',
    '  - **Verwendet von:** Arbeitspaket 5, Arbeitspaket 6',
    '  - **Grund der Markierung:** The license is open.',
    'Stichwertung 8/10',
    '„Verwendet von“ nennt nur Pakete',
  ]) {
    assert.ok(german.includes(part), part);
  }
});

test('a decision text keeps the spaces of code and only the label of a relative link', () => {
  const question = 'Keep  `a   b` of [the concept](../x.md)? effective-flow-concept-report: x';
  const { report } = rendered([
    reported(1, { decisions: [numbered('1-D1', { question, needsUserDecision: 'Yes.' })] }),
  ]);
  assert.ok(report.includes('Keep `a   b` of the concept? effective-flow-concept-report x'));
});

// Invariant: a text that hides a mention, a closing keyword or a tag behind another one is not shown raw,
// neither in a full point nor in a line.
test('a decision text in the report never mentions, closes or hides anything', () => {
  const question = 'Ask @@octocat, Fixes: fixes #1, effective-flow-concept-report:: x, `Map<K>`?';
  const choice = { label: 'Return Promise<Result>', score: 9 };
  const { report } = rendered([
    reported(1, {
      decisions: [
        numbered('1-D1', { question, choice, needsUserDecision: 'Yes.' }),
        numbered('1-D2', { question, choice }),
      ],
    }),
  ]);
  const shown = 'Ask octocat, #1, effective-flow-concept-report x, `Map<K>`?';
  assert.equal(report.split(shown).length, 3);
  assert.equal(report.split('Return Promise\\<Result> (9/10)').length, 3);
  assert.equal(report.split('effective-flow-concept-report:').length, 3, 'only the two markers');
});

// Invariant: a person's change is never covered by the approval of the observer.
test('a changed decision shows who changed it, its follow-up plan and what was approved', () => {
  const followUpPlan = 'docs/plan/archive/2026-12-30-x.md';
  const [plain] = change().changes;
  const packages = [
    reported(1, {
      decisions: [
        numbered('1-D1', change({ changes: [{ ...plain, followUpPlan }] })),
        numbered('1-D2'),
        numbered('1-D3', {
          ...change({ current: { label: 'New', score: null, changed: true } }),
          needsUserDecision: 'Open.',
        }),
      ],
    }),
    reported(2),
  ];
  const { report } = rendered(packages);
  assert.match(
    report,
    /1-D1:\*\* .* → File \(4\/10\), changed by a person on 2026-12-30\. .*Before: SQLite of 1-D1\. Follow-up plan: \[2026-12-30-x\.md\]\(https:\/\/example\.com\/docs\/plan\/archive\/2026-12-30-x\.md\)/,
  );
  assert.match(report, /\*\*Choice:\*\* New \(not scored\)\n/);
  assert.match(report, /\*\*Changed by a person:\*\* 2026-12-30\. Before: SQLite of 1-D3\n/);
  assert.match(
    report,
    /Observer approval of the original plan:\*\* within the concept\. It fits\.\n {2}- The observer did not approve the later change of 1-D1, 1-D3\./,
  );
  assert.equal(report.split('**Observer approval:**').length, 2, 'only the unchanged package');
  const short = rendered(packages, { drops: REPORT_DROPS.slice(0, 1) }).report;
  assert.match(short, /1-D1:\*\* File \(4\/10\), changed by a person on 2026-12-30\n/);
  assert.match(
    rendered(packages, { language: 'de' }).report,
    /für den ursprünglichen Plan:\*\* .*\n {2}- Die spätere Änderung von 1-D1, 1-D3 hat der Beobachter nicht freigegeben\./,
  );
  // Changed back: the last step, never the same choice twice.
  const back = change({ current: { label: 'SQLite of 1-D1', score: 9, changed: true } });
  back.changes = [{ ...plain, before: 'File', choice: 'SQLite of 1-D1' }];
  const returned = rendered([reported(1, { decisions: [numbered('1-D1', back)] })]).report;
  assert.match(returned, /→ SQLite of 1-D1 \(9\/10\), changed by .* Before: File\n/);
});

const LARGE = [
  reported(1, {
    decisions: [
      numbered('1-D1', { needsUserDecision: 'MARK-REASON.' }),
      numbered('1-D2', { question: 'CLEAR-QUESTION?' }),
      numbered('1-D3', { question: 'CLOSE-QUESTION?', lead: 3 }),
      numbered('1-D4', { strongestAlternative: null, options: [] }),
    ],
    plan: { path: 'docs/plan/p1.md', verdict: 'extension-unavoidable', reason: 'EXTENSION.' },
    planText: planText({ body: 'PLAN-SUMMARY.' }),
    commits: { total: 1, listed: [{ oid: 'a'.repeat(40), subject: 'COMMIT-SUBJECT' }] },
    notes: ['KNOWLEDGE-NOTE.'],
  }),
  reported(2, {
    state: 'blocked',
    implementation: undefined,
    decisions: [numbered('2-D1', { needsUserDecision: 'SECOND-MARK.' }), numbered('2-D2')],
    blocker: { kind: 'review', summary: 'BLOCKER-TEXT.' },
  }),
];
const LARGE_IDS = ['1-D1', '1-D2', '1-D3', '1-D4', '2-D1', '2-D2'];
const GAPS = { finalCheck: { gaps: ['A gap.'] } };

// Invariant: a report gets shorter in one fixed order; marked points, blockers, extensions, the notice
// about open gaps and every ID outlast each stage but the last, which still has the IDs and the notice.
test('each stage of a long report leaves out exactly its own texts and says so', () => {
  assert.deepEqual(REPORT_DROPS, [
    'clear-decisions',
    'plan-summaries',
    'commits',
    'notes',
    'close-decisions',
    'details',
  ]);
  const lost = [
    'CLEAR-QUESTION',
    'PLAN-SUMMARY',
    'COMMIT-SUBJECT',
    'KNOWLEDGE-NOTE',
    'CLOSE-QUESTION',
  ];
  const kept = ['MARK-REASON', 'SECOND-MARK', 'EXTENSION', 'BLOCKER-TEXT', 'File of 1-D1'];
  for (const language of ['en', 'de']) {
    const notices = [];
    for (let count = 0; count <= REPORT_DROPS.length; count += 1) {
      const { report } = rendered(LARGE, { language, drops: REPORT_DROPS.slice(0, count) }, GAPS);
      const last = count === REPORT_DROPS.length;
      for (const id of LARGE_IDS) assert.match(report, new RegExp(`\\b${id}\\b`), `${id} ${count}`);
      assert.match(report, /names open gaps|nennt offene Lücken/);
      lost.forEach((text, index) =>
        assert.equal(report.includes(text), !last && index >= count, `${text} ${count}`),
      );
      for (const text of kept) assert.equal(report.includes(text), !last, `${text} ${count}`);
      const quoted = report.split('\n').filter((line) => line.startsWith('> '));
      assert.equal(quoted.length, last ? 1 : count);
      if (count > 0) notices.push(quoted.at(-1));
    }
    assert.equal(new Set(notices).size, REPORT_DROPS.length, 'every stage has its own notice');
  }
  const { report } = rendered(LARGE, { drops: REPORT_DROPS.slice(0, 5) }, GAPS);
  assert.match(report, / {2}- \*\*1-D2:\*\* SQLite of 1-D2 \(9\/10\)\n/);
  assert.match(report, / {2}- \*\*1-D3:\*\* SQLite of 1-D3 \(9\/10\)\n/);
});

test('the last stage names the marked decisions first, with state, blocker kind and plan', () => {
  const { report } = rendered(LARGE, { drops: REPORT_DROPS }, GAPS);
  const expected = [
    '### Needs your decision',
    '',
    '- Work package 1, marked decisions: 1-D1. Plan: `p1.md`',
    '- Work package 2, marked decisions: 2-D1. Plan: `p2.md`',
    '',
    'The final check below names open gaps. Decide whether they need a change.',
    '',
    '- Work package 1: finished. Further decisions: 1-D2, 1-D3, 1-D4. Plan: `p1.md`',
    '- Work package 2: blocked (`review`). Further decisions: 2-D2. Plan: `p2.md`',
  ];
  assert.ok(report.includes(expected.join('\n')), report);
  const german = rendered(LARGE, { drops: REPORT_DROPS, language: 'de' }).report;
  assert.match(german, /- Arbeitspaket 1, markierte Entscheidungen: 1-D1\. Plan: `p1\.md`/);
  assert.match(german, /- Arbeitspaket 2: blockiert \(`review`\)\. Weitere Entscheidungen: 2-D2/);
});

// Invariant: the numbers of packages implemented at the same time and a missed overlap stand in every
// stage; the reasons go with the notes, and one with a finding costs only itself.
test('work at the same time keeps its numbers in every stage and its reasons until the notes go', () => {
  const beside = (number, independent, reason) => ({
    ...{ package: number, result: independent ? 'independent' : 'unclear' },
    ...{ source: 'reviewer', reason },
  });
  const packages = [
    reported(1, {
      parallel: [beside(2, true, 'Closes #12 for @someone.'), beside(3, false, 'WHY-NOT.')],
    }),
    reported(2, {
      parallel: [beside(1, true, `Uses ${`ghp_${'a'.repeat(36)}`}.`)],
      missedOverlap: [1, 3],
    }),
    // Together the two reasons read like a credential, each one alone does not.
    reported(4, { parallel: [beside(5, true, 'It names a password:'), beside(6, true, 'x')] }),
  ];
  const render = (count, language = 'en') =>
    rendered(packages, { language, drops: REPORT_DROPS.slice(0, count) });
  const lines = (report) => report.split('\n').filter((line) => /at the same time as/.test(line));
  const { report, omitted } = render(3);
  assert.match(
    lines(report)[0],
    /Work package 2 \(independent: .*\), Work package 3 \(no longer independent after a later check: WHY-NOT\.\)$/,
  );
  assert.doesNotMatch(report, /ghp_|closes #12|@someone/i);
  assert.equal(lines(report)[1], '- **Implemented at the same time as:** Work package 1');
  assert.deepEqual(omitted, [
    { package: 2, text: 'Reason for the work beside package 1', classes: ['provider-token'] },
    { package: 4, text: 'Reasons for work at the same time', classes: ['credential-assignment'] },
  ]);
  assert.match(lines(report)[2], /as:\*\* Work package 5, Work package 6$/);
  for (const count of [4, 5, REPORT_DROPS.length]) {
    const shortened = render(count).report;
    assert.deepEqual(
      lines(shortened).map((line) => line.trim()),
      [
        '- **Implemented at the same time as:** Work package 2, Work package 3',
        '- **Implemented at the same time as:** Work package 1',
        '- **Implemented at the same time as:** Work package 5, Work package 6',
      ],
      String(count),
    );
    assert.match(shortened, /work of Work package 1, Work package 3 \(missed overlap\)/);
    assert.match(
      render(count, 'de').report,
      /Arbeit von Arbeitspaket 1, Arbeitspaket 3 \(übersehene Überschneidung\)/,
    );
  }
  assert.match(render(4).report, /the reasons for work at the same time were left out/);
  assert.match(
    render(0, 'de').report,
    /mit:\*\* Arbeitspaket 2 \(unabhängig: .*\(nach einer späteren Prüfung nicht mehr unabhängig: WHY/,
  );
});

// Invariant: the report says why work at the same time counted as safe, also after a later check found
// otherwise, and what the helper found itself is said in the language of the report.
test('work at the same time shows the reason it relied on and a later finding in the report language', () => {
  const secret = `ghp_${'a'.repeat(36)}`;
  const line = (item, language, drops = []) => {
    const packages = [reported(1, { parallel: [{ package: 2, parallelReason: null, ...item }] })];
    const { report, omitted } = rendered(packages, { language, drops });
    const found = report
      .split('\n')
      .find((text) => /at the same time as|Gleichzeitig um/.test(text));
    return { text: found.slice(found.indexOf('2') + 1), omitted, report };
  };
  const helper = 'Both packages change: a.txt.';
  const relied = 'They share no interface.';
  const rows = [
    ['files', 'affected', 'both packages change the same files', 'beide Pakete ändern dieselben'],
    ['files', 'unclear', 'their affected files cannot be compared', 'ihre betroffenen Dateien'],
    ['requirements', 'affected', 'both packages change the same req', 'dieselben Anforderungen'],
    ['requirements', 'unclear', 'their requirement changes cannot', 'ihre Anforderungsänderungen'],
    ['integration', 'affected', 'their joined state failed', 'ihr gemeinsamer Stand ist'],
    // The words of a reviewer stay as they are.
    ['reviewer', 'affected', helper, helper],
  ];
  const later = {
    en: 'no longer independent after a later check',
    de: 'nach einer späteren Prüfung nicht mehr unabhängig',
  };
  const safe = { en: `independent: ${relied}`, de: `unabhängig: ${relied}` };
  for (const [source, result, en, de] of rows) {
    for (const [language, words] of Object.entries({ en, de })) {
      const answer = { source, result, reason: helper };
      const { text } = line({ ...answer, parallelReason: relied }, language);
      assert.ok(text.startsWith(` (${safe[language]}; ${later[language]}: `), text);
      assert.ok(text.includes(words), text);
      assert.equal(text.includes(helper), source === 'reviewer', text);
      const plain = line(answer, language).text;
      assert.ok(plain.startsWith(` (${later[language]}: `) && plain.includes(words), plain);
    }
  }
  const reviewed = { source: 'reviewer', result: 'independent', reason: 'Judged again.' };
  for (const language of ['en', 'de']) {
    assert.equal(
      line({ ...reviewed, parallelReason: relied }, language).text,
      ` (${safe[language]})`,
    );
    const hidden = line({ ...reviewed, parallelReason: secret }, language);
    assert.equal(hidden.text, '');
    assert.equal(hidden.omitted.length, 1);
    assert.equal(hidden.report.includes(secret), false);
    // One withheld text never hides that a later check found otherwise.
    const overruled = { source: 'reviewer', result: 'unclear' };
    const one = line({ ...overruled, reason: secret, parallelReason: relied }, language);
    assert.equal(one.text, ` (${safe[language]}; ${later[language]})`);
    const other = line({ ...overruled, reason: 'WHY.', parallelReason: secret }, language);
    assert.equal(other.text, ` (${later[language]}: WHY.)`);
    for (const drops of [REPORT_DROPS.slice(0, 4), REPORT_DROPS]) {
      const { text } = line(
        { ...overruled, reason: 'WHY.', parallelReason: relied },
        language,
        drops,
      );
      assert.equal(text, '');
    }
  }
});

// Invariant: the sentence about a missed overlap is true with and without a further attempt.
test('a missed overlap reads the same in every state of its package', () => {
  const expected = {
    en: '- One implementation did not pass together with the delivered work of Work package 1 (missed overlap).\n',
    de: '- Eine Umsetzung bestand nicht zusammen mit der gelieferten Arbeit von Arbeitspaket 1 (übersehene Überschneidung).\n',
  };
  for (const state of ['planned', 'implementing', 'done', 'blocked']) {
    for (const [language, sentence] of Object.entries(expected)) {
      const packages = [reported(2, { state, missedOverlap: [1] })];
      for (const drops of [[], REPORT_DROPS]) {
        const { report } = rendered(packages, { language, drops });
        assert.ok(report.includes(sentence), report);
      }
    }
  }
});

// Invariant: the last stage has room for far more packages than a concept has, each with the most
// decisions a package can score, all of them marked and with a notice.
test('the last stage of a very large run fits beside the block of changed decisions', () => {
  const packages = Array.from({ length: 100 }, (_, index) => {
    const number = index + 1;
    return reported(number, {
      implementation: { archivePath: `docs/plan/archive/2026-12-28-${'x'.repeat(50)}.md` },
      decisions: Array.from({ length: 20 }, (_item, order) =>
        numbered(`${number}-D${order + 1}`, {
          needsUserDecision: order % 2 === 0 ? 'Open.' : null,
        }),
      ),
    });
  });
  for (const language of ['en', 'de']) {
    const { report } = rendered(packages, { language, drops: REPORT_DROPS });
    assert.ok(report.length <= 65_536 - CHANGES_RESERVE_CHARS, String(report.length));
    assert.equal(report.match(/\b\d+-D\d+\b/g).length, 2_000);
  }
});

test('a source that cannot be read is named in every stage, with all IDs', () => {
  for (const [decisionNotice, said] of [
    [{ kind: 'record-unreadable', line: 12 }, /cannot be read \(line 12\).*later changes may be/],
    [{ kind: 'record-unreadable', line: null }, /cannot be read\. .*later changes may be/],
    [{ kind: 'incomplete' }, /could not be read completely/],
  ]) {
    const packages = [reported(1, { decisions: [numbered('1-D1')], decisionNotice })];
    for (const drops of [[], REPORT_DROPS.slice(0, 5), REPORT_DROPS]) {
      const { report } = rendered(packages, { drops });
      assert.match(report, said);
      assert.match(report, /\b1-D1\b/);
      // The approval may be older than a change nobody can read here.
      assert.doesNotMatch(report, /Observer approval:/);
    }
    assert.match(rendered(packages, { language: 'de' }).report, /nicht (vollständig )?lesbar/);
  }
});

// Invariant: a content finding costs one text, never the decision, its ID or its mark.
test('a content finding in a decision removes only that text', () => {
  const secret = `ghp_${'a'.repeat(36)}`;
  const packages = [
    reported(1, {
      decisions: [
        numbered('1-D1', { question: `Use ${secret}?`, needsUserDecision: 'Open.' }),
        numbered('1-D2', { needsUserDecision: `Because of ${secret}.` }),
        numbered('1-D3', { choice: { label: secret, score: 9 } }),
        // Only the whole line is a finding.
        numbered('1-D4', { question: 'Is it password:', choice: { label: 'hunter2x9', score: 9 } }),
      ],
    }),
  ];
  const { report, omitted } = rendered(packages);
  assert.equal(report.includes(secret), false);
  assert.match(report, /- \*\*1-D1\*\* \(Work package 1\): Text left out because of/);
  assert.match(report, /Choice:\*\* SQLite of 1-D1 \(9\/10\)/);
  assert.match(report, /\*\*Reason of the mark:\*\* Text left out because of/);
  assert.match(report, /1-D3:\*\* Which store for 1-D3\? → Text left out .* \(9\/10\)/);
  assert.match(report, /\*\*1-D4:\*\* /);
  assert.match(report, /Work package 1: 1-D1 \(Question\) was left out because of/);
  assert.deepEqual(
    omitted.map(({ text }) => text).filter((text) => !text.startsWith('1-D4')),
    ['1-D1 (Question)', '1-D2 (Reason of the mark)', '1-D3 (Choice)'],
  );
});

// Invariant: whatever a thread wrote, the run has a report: its last resort holds only fixed texts,
// numbers, states, IDs and the plain name of a plan file.
test('the least report shows no word of a thread, a plan or a commit', () => {
  const free = 'FREE TEXT';
  const entry = {
    number: 1,
    state: 'done',
    decisions: [
      numbered('1-D1', { question: free, needsUserDecision: free }),
      numbered('1-D2', { choice: { label: free, score: 9 } }),
    ],
    decisionNotice: null,
    notes: [free],
    commits: { total: 1, listed: [{ oid: 'a'.repeat(40), subject: free }] },
    plan: { path: `docs/plan/${free}.md`, verdict: 'extension-unavoidable', reason: free },
    approval: { verdict: 'within-concept', reason: free },
    planText: free,
    blocker: { kind: 'review', summary: free },
  };
  const { report, omitted } = renderReport(
    {
      packages: [entry],
      standing: { skipped: [], waiting: [], notStarted: [] },
      finalCheck: { gaps: [free, free] },
      planUrl: () => free,
    },
    { drops: REPORT_DROPS },
  );
  assert.equal(report.includes(free), false);
  assert.deepEqual(omitted, []);
  assert.match(report, /- Work package 1: finished/);
  assert.match(report, /The final check found 2 gaps\./);
});

// Invariant: a finding only the whole text shows leads to the least report, never to an error.
test('a report the content scan blocks as a whole is written without its details', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  // A package branch that leaves the repository's file names free gives the link a token.
  const secret = `ghp_${'a'.repeat(36)}`;
  world.editRecord(({ packages }) => {
    packages.find(({ number }) => number === 1).implementation.archivePath = `docs/${secret}.md`;
  });
  const { report, dropped } = await world.done('report-render', { provider: 'github' });
  assert.deepEqual(dropped, REPORT_DROPS);
  assert.equal(report.includes(secret), false);
  assert.match(report, /- Work package 1: finished/);
});

test('a draft with open plans that change requirements says why its merge check refuses it', () => {
  const extra = [
    '## Requirement deltas',
    '',
    '### remove EXP-001',
    '',
    `Base: ${'0'.repeat(64)}`,
    '',
  ];
  const entry = {
    number: 1,
    state: 'blocked',
    decisions: [numbered('1-D1', { needsUserDecision: 'A new dependency.' })],
    decisionNotice: null,
    newRunOnly: true,
    notes: [],
    commits: null,
    plan: {
      path: 'docs/plan/p.md',
      verdict: 'extension-unavoidable',
      reason: 'It needs a parser.',
    },
    approval: { verdict: 'within-concept', reason: 'fine' },
    planText: planText({ extra }),
    blocker: { kind: 'review', summary: '<!-- effective-flow-concept-report:end --> open' },
    conceptTextChanged: true,
  };
  const { report } = renderReport({
    packages: [entry],
    standing: { skipped: [], waiting: [{ package: 2, waitsFor: 1 }], notStarted: [3] },
    finalCheck: undefined,
    baseConflict: true,
    planUrl: () => null,
  });
  assert.match(report, /only open plans, some with requirement changes/);
  assert.match(report, /goes on in a new start of the run/);
  assert.match(report, /Extension of the concept:\*\* It needs a parser\./);
  assert.match(report, /changed the text of this package after it was finished/);
  assert.match(report, /delivery base conflicts with this branch and is not merged/);
  assert.match(report, /Work package 2: waits for package 1/);
  assert.match(report, /Work package 3: not started/);
  assert.equal(report.split(REPORT_END).length, 2, 'no text of a thread closes the report');
});

const scored = (question, change = {}) => ({
  site: 'S-APP',
  question,
  options: ['SQLite', 'File'],
  scores: [
    { label: 'SQLite', score: 9, reason: 'It is in use.' },
    { label: 'File', score: 3, reason: 'It is simple.' },
  ],
  ...change,
});
// The assumptions of a plan with its machine block.
const planned = (...records) => [
  '## Assumptions and open points',
  '',
  '### Decided by score',
  '',
  MACHINE_BLOCK_BEGIN,
  '```json',
  JSON.stringify(records),
  '```',
  MACHINE_BLOCK_END,
  '',
];
const reportOf = async (world, input) =>
  (await world.done('report-render', { provider: 'github', ...input })).report;
// Edits the archived plan of a delivered package on the pushed branch, as a person does.
const editArchived = async (world, { archivePath }, edit) => {
  const text = git(world.bare, 'show', `${world.remoteHead()}:${archivePath}`);
  world.person({ [archivePath]: `${edit(text)}\n` });
  await world.done('sync');
};

// Invariant: a decision has the same ID, choice and score in the report and in the archived plan, and
// the run's bookkeeping shows only as a number.
test('a finished package shows its record, the change of a person and a broken record', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const first = scored('Which store?', { needsUserDecision: 'The license is open.' });
  const extra = planned(first);
  const thread = await world.deliver(1, {
    plan: { text: planText({ extra }) },
    decisions: [first, scored('Which log?'), scored('Repeat?', { site: 'S-INC' })],
    notes: ['Later work reads 1-D2.'],
  });
  await world.plannedPackage(3, { text: planText({ number: 3, body: 'It keeps 1-D2.' }) });
  const before = await reportOf(world);
  assert.match(before, /- \*\*1-D1\*\* \(Work package 1\): Which store\?\n/);
  assert.match(before, /1-D2:\*\* Which log\? → SQLite \(9\/10\)\..*Used by: Work package 3\n/);
  assert.match(before, /Observer approval:\*\* /);
  assert.match(before, /own bookkeeping:\*\* 1\n/);
  assert.equal(before.includes('Repeat?'), false);
  assert.equal(before.includes('1-D3'), false);

  // `iterate` writes the change into the archived plan and pushes it.
  const directory = world.worktree(world.remoteHead());
  await world.ok(
    decisionOperation(
      'change',
      {
        cwd: directory,
        planPath: thread.archivePath,
        id: '1-D2',
        choice: 'File',
        reason: 'No database.',
      },
      world.deps(),
    ),
  );
  git(directory, 'commit', '-q', '-am', 'change a decision');
  git(directory, 'push', '-q', 'origin', `HEAD:refs/heads/${NAME}`);
  await world.done('sync');
  const changed = await reportOf(world);
  assert.match(changed, /1-D2:\*\* Which log\? → File \(3\/10\), changed by a person on /);
  assert.match(changed, /did not approve the later change of 1-D2\./);

  // By hand: a line of the record nobody can read, then no record at all.
  const line = '- **Choice:** SQLite (9/10)';
  await editArchived(world, thread, (text) => text.replace(line, '- **Choice:** SQLite'));
  for (const outsideLength of [0, 59_500]) {
    const broken = await reportOf(world, { outsideLength });
    assert.match(broken, /decision record in the archived plan cannot be read \(line \d+\)/);
    for (const id of ['1-D1', '1-D2']) assert.ok(broken.includes(id), id);
  }
  await editArchived(world, thread, (text) =>
    text.slice(0, text.indexOf('<!-- effective-flow-decision-record:begin')),
  );
  const removed = await reportOf(world);
  assert.match(removed, /cannot be read\. The decisions come from the private record/);
  assert.match(removed, /1-D2:\*\* Which log\? → SQLite \(9\/10\)\./);

  // Without the ledger too, the planned decision stays and the gap is named.
  const { readPackageLedger } = world.deps();
  const lost = await world.integrate(
    'report-render',
    { provider: 'github' },
    {
      readPackageLedger: async (...args) => {
        const ledger = await readPackageLedger(...args);
        return ledger.sourcePlanPath === null ? ledger : { state: 'missing' };
      },
    },
  );
  assert.match(lost.data.report, /could not be read completely/);
  assert.match(lost.data.report, /- \*\*1-D1\*\* /);
});

// Invariant: a German plan keeps its decisions readable from the open plan to a changed one.
test('a German plan shows its decisions and a later change in a German report', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const mark = scored('Welcher Speicher?', { needsUserDecision: 'Die Lizenz ist offen.' });
  // Every heading is German, so the plan is classified as German.
  const headings = {
    '## Assumptions and open points': '## Annahmen und offene Punkte',
    '### Decided by score': '### Nach Bewertung entschieden',
    '## Approval view': '## Freigabeansicht',
    '**Intent:** Ship the package.': '**Absicht:** Das Paket liefern.',
    '## Requirement': '## Anforderung',
    '## Plan review': '## Plan-Review',
    '**Result:** Approved': '**Ergebnis:** Freigegeben',
    '**Base branch:** origin/integration': '**Basisbranch:** origin/integration',
  };
  const german = planText({
    status: '**Planungsstatus:** Nicht umgesetzt',
    openPoints: ['## Offene Punkte', '', '- Keine offenen Punkte.'],
    extra: planned(mark),
  })
    .split('\n')
    .map((line) => headings[line] ?? line)
    .join('\n');
  const thread = await world.deliver(1, { plan: { text: german }, decisions: [mark] });
  const archivedText = () => git(world.bare, 'show', `${world.remoteHead()}:${thread.archivePath}`);
  assert.match(archivedText(), /## Workflow-Abschluss\n[\s\S]*### Bewertete Entscheidungen/);
  const first = await reportOf(world, { language: 'de' });
  assert.match(first, /- \*\*1-D1\*\* \(Arbeitspaket 1\): Welcher Speicher\?/);

  const directory = world.worktree(world.remoteHead());
  await world.ok(
    decisionOperation(
      'change',
      {
        cwd: directory,
        planPath: thread.archivePath,
        id: '1-D1',
        choice: 'File',
        reason: 'Einfacher.',
      },
      world.deps(),
    ),
  );
  git(directory, 'commit', '-q', '-am', 'change a decision');
  git(directory, 'push', '-q', 'origin', `HEAD:refs/heads/${NAME}`);
  await world.done('sync');
  assert.match(archivedText(), /\*\*Geändert am /);
  const changed = await reportOf(world, { language: 'de' });
  assert.match(changed, /\*\*Gewählt:\*\* File \(3\/10\)/);
  assert.doesNotMatch(changed, /nicht (vollständig )?lesbar/);
});

// Invariant: a package delivered before decisions were recorded is shown from its ledger, whose
// entries know no options, without a notice.
test('a finished package without a record is shown from its ledger', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const thread = await world.deliver(1);
  const { readPackageLedger } = world.deps();
  const render = () =>
    world.integrate(
      'report-render',
      { provider: 'github' },
      {
        readPackageLedger: async (...args) => ({
          ...(await readPackageLedger(...args)),
          decisions: [decision({ needsUserDecision: 'Public.' }), decision()],
        }),
      },
    );
  // The archived plan never had a record: not at the delivered head and not at the pushed one.
  const strip = (text) => text.slice(0, text.indexOf('## Build completion'));
  await editArchived(world, thread, strip);
  world.editRecord(({ packages }) => {
    packages.find(({ number }) => number === 1).implementation.headOid = world.remoteHead();
  });
  const { report } = (await render()).data;
  assert.match(report, /- \*\*1-D1\*\* \(Work package 1\): Which format\?\n/);
  assert.match(report, /\*\*Strongest alternative:\*\* none recorded/);
  assert.match(report, /1-D2:\*\* Which format\? → JSON \(8\/10\)/);
  assert.doesNotMatch(report, /cannot be read|could not be read/);
});

// Invariant: a marked decision is visible in every state after its plan exists.
test('a planned, blocked or paused package shows its decisions', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  const mark = scored('Which license?', { needsUserDecision: 'A person has to agree.' });
  const extra = planned(mark, scored('Which log?'));
  await world.plannedPackage(1, { text: planText({ extra }) });
  const markedFirst =
    /### Needs your decision\n\n- \*\*1-D1\*\* \(Work package 1\): Which license\?/;
  const check = async (state) => {
    const report = await reportOf(world);
    assert.match(report, markedFirst, state);
    assert.match(report, /1-D2:\*\* Which log\?/);
    assert.match(report, new RegExp(`State:\\*\\* ${state}`));
    assert.doesNotMatch(report, /could not be read/);
    return report;
  };
  await check('planned, not implemented');
  const { commit } = await world.done('commit-plan', { package: 1 });
  const { runId } = await world.startImplementation(1, { baseCommit: commit });
  // Until the thread is collected the run does not know its ledger, so the plan counts.
  await check('being implemented');
  // What `package-collect` leaves of a thread that stopped.
  const collected = (state) =>
    world.editRecord(({ packages }) => {
      const entry = packages.find(({ number }) => number === 1);
      entry.state = state;
      entry.dispatches.at(-1).autopilotRunId = runId;
      if (state === 'blocked') entry.blocker = { kind: 'review', summary: 'Open.' };
    });
  const record = (value) =>
    world.ok(world.autopilot('decision-record', { cwd: world.repo, runId, record: value }));
  // It stopped before it had copied all decisions of the plan.
  await record(mark);
  collected('paused');
  await check('paused, waiting for test capacity');
  await record(scored('Which log?'));
  await record(scored('Which cache?'));
  assert.match(await check('paused, waiting for test capacity'), /1-D3:\*\* Which cache\?/);
  collected('blocked');
  assert.match(await check('blocked'), /1-D3:\*\* Which cache\?/);
});

// Invariant: a decision about a private finding leaves no trace, not even a gap in the numbers.
test('a local-only decision leaves no trace in the report', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1, { decisions: [scored('Which store?'), scored('Which log?')] });
  const clean = await reportOf(world);
  const marker = 'PRIVATE-FINDING-7f3a';
  const { autopilotRunId } = world.package(1).dispatches.at(-1);
  const file = join(world.ledgerDir, autopilotRunId, 'run.json');
  const ledger = JSON.parse(readFileSync(file, 'utf8'));
  ledger.decisions.splice(1, 0, {
    site: 'S-APP',
    localOnly: { reportPath: `.effective-flow/${marker}.md`, findingId: marker },
    classification: 'silent',
    recordedAt: ledger.decisions[0].recordedAt,
  });
  writeFileSync(file, JSON.stringify(ledger));
  assert.equal(await reportOf(world), clean);
});

// Invariant: the block of changed decisions always finds its room beside a report at its limit, and a
// later report leaves it as it is.
test('a new report at the length limit keeps the block of changed decisions', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1, { notes: ['word '.repeat(90)], decisions: [scored('Which store?')] });
  const intro = 'Intro of a person.';
  const first = await world.done('report-render', { provider: 'github' });
  const added = await world.done('report-apply', { body: intro, report: first.report });
  await world.ok(
    world.observe('pull-request-record', {
      pullRequest: 7,
      packages: first.packages,
      reportSha256: first.sha256,
    }),
  );
  const block = [
    '<!-- effective-flow-concept-changes:begin -->',
    `- **1-D1:** ${'x'.repeat(CHANGES_RESERVE_CHARS - 200)}`,
    '<!-- effective-flow-concept-changes:end -->',
  ].join('\n');
  // The person's text fills the body up to the block's room.
  const room = 65_536 - CHANGES_RESERVE_CHARS - first.report.length;
  const filled = added.body.replace(intro, 'y'.repeat(room - 10));
  const { body, form } = applyDecisionChanges({ body: filled, full: block, short: null });
  assert.equal(form, 'full');
  await world.ok(
    world.observe('final-check-record', {
      headOid: world.record().pushedHead,
      gaps: ['gap '.repeat(100)],
    }),
  );
  const second = await world.done('report-render', { provider: 'github' });
  const refused = await world.refused('report-apply', { body, report: second.report });
  assert.equal(refused.code, 'REPORT_TOO_LARGE');
  const { outsideLength } = refused.details;
  const shorter = await world.done('report-render', { provider: 'github', outsideLength });
  assert.ok(shorter.dropped.length > 0);
  assert.match(shorter.report, /names open gaps/);
  assert.match(shorter.report, /1-D1/);
  const replaced = await world.done('report-apply', { body, report: shorter.report });
  assert.equal(replaced.result, 'replaced');
  assert.ok(replaced.body.includes(`\n${block}\n\n${REPORT_BEGIN}`));
  assert.ok(replaced.body.startsWith('yyy'));
  assert.ok(replaced.body.length <= 65_536);
});

test('only the last written report is replaced; text around it and a changed report stay', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const first = await world.done('report-render', { provider: 'github' });
  const added = await world.done('report-apply', { body: 'Intro.\n', report: first.report });
  assert.deepEqual([added.result, added.sha256], ['added', first.sha256]);
  assert.equal(added.body, `Intro.\n\n${first.report}\n`);
  // The pull request was created, but the crash came before its record.
  const again = await world.done('report-apply', { body: added.body, report: first.report });
  assert.equal(again.result, 'unchanged');
  await world.ok(
    world.observe('pull-request-record', {
      pullRequest: 7,
      packages: first.packages,
      reportSha256: first.sha256,
    }),
  );
  await world.ok(
    world.observe('final-check-record', { headOid: world.record().pushedHead, gaps: [] }),
  );
  const second = await world.done('report-render', { provider: 'github' });
  const body = `${added.body}Outro of a person.\n`.replaceAll('\n', '\r\n');
  const replaced = await world.done('report-apply', { body, report: second.report });
  assert.equal(replaced.result, 'replaced');
  assert.equal(replaced.body, `Intro.\n\n${second.report}\nOutro of a person.\n`);

  for (const changed of [
    added.body.replace('finished', 'almost finished'),
    'Intro.\n',
    added.body.replace(REPORT_END, ''),
    `${added.body}\n${first.report}`,
  ]) {
    const edited = await world.done('report-apply', { body: changed, report: second.report });
    assert.deepEqual([edited.result, edited.body], ['edited', undefined]);
  }
  const wrong = await world.refused('report-apply', { body: '', report: 'x' });
  assert.equal(wrong.code, 'INVALID_INPUT');
  const large = await world.refused('report-apply', {
    body: added.body.replace('Intro.', 'x'.repeat(65_000)),
    report: second.report,
  });
  assert.deepEqual([large.code, large.details.outsideLength > 65_000], ['REPORT_TOO_LARGE', true]);
});

// Invariant: a crash between the forge write and its record never makes the run's own report look like
// one a person edited, also when the next start renders another text.
test('an announced report is still the run’s own after a crash before its record', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1);
  const first = await world.done('report-render', { provider: 'github' });
  await world.ok(world.observe('pull-request-intent', { reportSha256: first.sha256 }));
  const { body } = await world.done('report-apply', { body: '', report: first.report });
  await world.ok(
    world.observe('final-check-record', { headOid: world.record().pushedHead, gaps: [] }),
  );
  const second = await world.done('report-render', { provider: 'github' });
  assert.notEqual(second.sha256, first.sha256);
  const replaced = await world.done('report-apply', { body, report: second.report });
  assert.equal(replaced.result, 'replaced');
  const changed = body.replace('finished', 'almost finished');
  const edited = await world.done('report-apply', { body: changed, report: second.report });
  assert.equal(edited.result, 'edited');
  await world.ok(
    world.observe('pull-request-record', {
      pullRequest: 7,
      packages: second.packages,
      reportSha256: second.sha256,
    }),
  );
  assert.equal(world.record().reportIntents, undefined);
});

test('a continued run reports the packages the earlier run finished', async (t) => {
  const world = await integrationWorld(t);
  await world.publish();
  await world.deliver(1, { notes: ['Kept by the first run.'] });
  await world.ok(world.observe('close'));
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      previousRunId: world.conceptRunId,
    }),
  );
  world.conceptRunId = next.conceptRunId;
  await world.done('open');
  const { report, packages } = await world.done('report-render', { provider: 'github' });
  assert.deepEqual(packages, [1]);
  assert.match(report, /Observer approval:\*\* within the concept\. The plan stays inside/);
  assert.match(report, /Kept by the first run\./);
  assert.match(report, / implement\n/);
});

test('the CLI writes one envelope and refuses bad usage', async () => {
  const run = async (argv, input) => {
    let out = '';
    let code = 0;
    const envelope = await main(argv, {
      input,
      stdout: { write: (chunk) => (out += chunk) },
      stderr: { write: () => {} },
      setExitCode: (value) => (code = value),
    });
    assert.deepEqual(JSON.parse(out), envelope);
    return [envelope.error.code, code];
  };
  assert.deepEqual(await run(['--help'], {}), ['INVALID_INPUT', 2]);
  assert.deepEqual(await run(['sync', 'x'], {}), ['INVALID_INPUT', 2]);
  assert.deepEqual(await run(['sync'], { force: true }), ['INVALID_INPUT', 2]);
});
