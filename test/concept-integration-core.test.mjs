// The integration branch of an unattended concept run against real repositories and a bare remote, and
// the report the observer puts into the pull request.

import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import {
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
import {
  BRANCH,
  CONCEPT,
  CONCEPT_FILE,
  GIT_ENV,
  OBSERVER,
  PLAN_DIR,
  createWorld,
  git,
  planText,
  sha256,
} from './support/concept-run-fixtures.mjs';

const NAME = BRANCH.slice('origin/'.length);
const DELIVERY_BASE = 'origin/main';

// An open run whose integration branch is not created yet, with a person's clone of the remote.
async function integrationWorld(t, options = {}) {
  const world = await createWorld(t, { remote: true, ...options });
  world.integrate = (operation, input = {}, deps = {}) =>
    executeOperation(
      operation,
      {
        runtimeRoot: world.repo,
        cwd: world.repo,
        conceptRunId: world.conceptRunId,
        threadId: OBSERVER,
        ...input,
      },
      world.deps({
        precheckDeltas: async () => ({ passed: true, oid: null, failures: [], inherited: [] }),
        ...deps,
      }),
    );
  world.done = (operation, input, deps) => world.ok(world.integrate(operation, input, deps));
  world.refused = async (operation, input, deps) => {
    const envelope = await world.integrate(operation, input, deps);
    assert.equal(envelope.ok, false, JSON.stringify(envelope.data));
    return envelope.error;
  };
  world.startRun = async (overrides = {}) => {
    const data = await world.ok(world.open({ deliveryBase: DELIVERY_BASE, ...overrides }));
    world.conceptRunId = data.conceptRunId;
    return data;
  };
  world.checkout = () => world.record().integration.checkout;
  world.local = () => world.git('rev-parse', `refs/heads/${NAME}`);
  world.remoteHead = (branch = NAME) => git(world.bare, 'rev-parse', `refs/heads/${branch}`);
  // Commits of a person, pushed from a clone of their own.
  world.person = (files, { branch = NAME, flags = [], reset } = {}) => {
    const clone = join(world.container, 'person');
    if (!existsSync(clone)) git(world.container, 'clone', '-q', world.bare, clone);
    git(clone, 'fetch', '-q', 'origin');
    git(clone, 'checkout', '-q', '-B', branch, reset ?? `origin/${branch}`);
    for (const [file, content] of Object.entries(files)) writeFileSync(join(clone, file), content);
    git(clone, 'add', '.');
    git(clone, 'commit', '-q', '-m', 'work of a person');
    git(clone, 'push', '-q', ...flags, 'origin', `HEAD:refs/heads/${branch}`);
    return git(clone, 'rev-parse', 'HEAD');
  };
  // What the publication check of `requirement-deltas merge-check` answers for one candidate.
  world.evidence = async (change = {}) => {
    const { baseOid, candidate } = await world.done('base-check');
    return { base: baseOid, candidate, route: 'forge', passed: true, failures: [], ...change };
  };
  // The branch with the concept on the remote, as the start of a run leaves it.
  world.publish = async () => {
    const opened = await world.done('open');
    await world.done('setup-record', { result: 'skipped' });
    await world.done('commit-concept', { file: CONCEPT_FILE });
    await world.done('push');
    return opened;
  };
  // A package from its plan to its collected implementation.
  world.implement = async (number, { plan = {}, ...options } = {}) => {
    await world.plannedPackage(number, plan);
    const { commit } = await world.done('commit-plan', { package: number });
    const thread = await world.implementThread(number, { baseCommit: commit, ...options });
    await world.ok(world.collect(thread));
    return thread;
  };
  world.deliver = async (number, options) => {
    const thread = await world.implement(number, options);
    const { headOid, validationRequired } = await world.done('integrate', { package: number });
    if (validationRequired) await world.done('validation-record', { headOid });
    await world.done('push', { evidence: await world.evidence() });
    await world.done('mark-done', { package: number });
    return thread;
  };
  if (options.start !== false) await world.startRun();
  return world;
}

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
  await world.implement(1, { edit: shared('package\n') });
  world.person({ 'shared.txt': 'person\n' });
  await world.done('sync');
  const before = world.local();
  const conflict = await world.done('integrate', { package: 1 });
  assert.deepEqual([conflict.result, conflict.paths], ['conflict', ['shared.txt']]);
  assert.equal(world.local(), before);
  assert.equal(git(world.checkout(), 'status', '--porcelain'), '');
  assert.equal((await world.done('integrate', { package: 1 })).result, 'conflict');

  // A person's commit that conflicts with an unpushed integration stops `sync` the same way.
  await world.implement(3, { edit: shared('person\nthree\n') });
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
    'commit-plan': { package: 1 },
    'commit-order': { artifactDir: PLAN_DIR },
    integrate: { package: 1 },
    'base-record': { result: 'capacity' },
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
  const plan = (pullRequest) => ({ approval: { approver: 'observer', pullRequest } });
  const reasonOf = async (change) =>
    (await world.refused('push', { evidence: { ...plain, ...change } })).details.reason;
  assert.equal(await reasonOf({}), 'no-publication-authority');
  const authority = 'publication';
  assert.equal(await reasonOf({ authority, plans: [plan(7)] }), 'other-pull-request');
  assert.equal(await reasonOf({ authority, plans: [] }), 'other-pull-request');
  await world.done('push', { evidence: { ...plain, authority, plans: [plan(null)] } });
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
    for (const outsideLength of [0, 64_500]) {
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
  const completion = [
    '## Build completion',
    '',
    '**Result:** done',
    '',
    '**Deviations:** none of the tests moved',
    '',
  ];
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
  const outsideLength = 65_536 - full.report.length + 1;
  const { report, dropped } = await world.done('report-render', {
    provider: 'github',
    outsideLength,
  });
  assert.deepEqual(dropped, ['plan-summaries']);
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
      outsideLength: 64_500,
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

// Invariant: whatever a thread wrote, the run has a report: its last resort holds only fixed texts,
// numbers and states.
test('the least report shows no word of a thread, a plan or a commit', () => {
  const free = 'FREE-TEXT';
  const entry = {
    number: 1,
    state: 'done',
    decisions: [decision({ question: free, needsUserDecision: free })],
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
    decisions: [decision({ site: 'S-CRD', needsUserDecision: 'A new dependency.' })],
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
