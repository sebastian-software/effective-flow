// A whole unattended concept run over the shipped helpers: the record, the integration branch, a stub
// package thread that writes its ledger, and a simulated forge behind `remote-tracker-core`. The
// observer below takes every step from `run-next`, in the order `autopilot-concept-integration` and
// `autopilot-concept-end` give it.

import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';

import { executeOperation as integration } from '../src/scripts/concept-integration-core.mjs';
import { bodyHash, executeOperation as tracker } from '../src/scripts/remote-tracker-core.mjs';
import { executeOperation as deltas } from '../src/scripts/requirement-deltas-core.mjs';
import {
  BRANCH,
  CONCEPT_FILE,
  GIT_ENV,
  OBSERVER,
  PLAN_DIR,
  conceptText,
  createWorld,
  git,
  planText,
} from './support/concept-run-fixtures.mjs';

const NAME = BRANCH.slice('origin/'.length);
const DELIVERY_BASE = 'origin/main';
// 2 depends on 1, 3 is independent, 4 is blocked, 5 depends on 4 and is skipped.
const PACKAGES = { 1: [], 2: [1], 3: [], 4: [], 5: [4] };

// ---- the simulated forge ----------------------------------------------------------------------

const REPOSITORIES = {
  github: { host: 'github.com', owner: 'example', repository: 'project', provider: 'github' },
  forgejo: {
    host: 'code.example.test',
    owner: 'example',
    repository: 'project',
    slug: 'example/project',
    provider: 'forgejo',
    login: 'https://code.example.test',
  },
};

// Pull requests held in memory, reached only through the command lines the tracker builds.
function simulatedForge(provider) {
  const repository = REPOSITORIES[provider];
  const pulls = [];
  const calls = [];
  const url = (number) =>
    provider === 'github'
      ? `https://github.com/example/project/pull/${number}`
      : `https://code.example.test/example/project/pulls/${number}`;
  const raw = (pull) => ({
    number: pull.number,
    title: pull.title,
    body: pull.body,
    state: 'open',
    draft: pull.draft,
    html_url: url(pull.number),
    head: { ref: pull.head },
    base: { ref: pull.base },
  });
  const create = ({ title, body, head, base, draft }) => {
    const pull = { number: pulls.length + 7, title, body, head, base, draft };
    pulls.push(pull);
    return pull;
  };
  const find = (number) => pulls.find((pull) => pull.number === Number(number));
  const ok = (stdout, stderr = '') => ({ status: 0, stdout, stderr });
  const runner = async ({ args, stdin }) => {
    calls.push({ args, stdin });
    const flag = (name) => args[args.indexOf(name) + 1];
    if (args[0] === 'pr' && args[1] === 'create') {
      const pull = create({
        title: flag('--title'),
        body: flag('--body'),
        head: flag('--head'),
        base: flag('--base'),
        draft: args.includes('--draft'),
      });
      return ok(`${JSON.stringify({ number: pull.number, url: url(pull.number) })}\n`);
    }
    if (args[0] === 'pr' && args[1] === 'edit') {
      find(args[2]).body = flag('--body');
      return ok('');
    }
    const endpoint = args.find((arg) => arg.startsWith('repos/'));
    const [path, query] = endpoint.split('?');
    const number = path.match(/\/pulls\/(\d+)$/)?.[1];
    if (args.includes('-X') || args.includes('--method')) {
      const payload = JSON.parse(stdin);
      if (number === undefined) return ok(JSON.stringify(raw(create(payload))));
      find(number).body = payload.body;
      return ok(JSON.stringify(raw(find(number))));
    }
    if (number !== undefined) {
      const body = JSON.stringify(raw(find(number)));
      return provider === 'github'
        ? ok(`HTTP/2.0 200 OK\r\nContent-Type: application/json\r\n\r\n${body}`)
        : ok(body, 'HTTP/2 200\r\n');
    }
    const items = pulls.map(raw);
    if (provider === 'github') return ok(JSON.stringify([items]));
    const first = new URLSearchParams(query).get('page') === '1';
    return ok(JSON.stringify(first ? items : []), 'HTTP/2 200\r\n');
  };
  const probe = {
    executable: provider === 'github' ? 'gh' : 'gt',
    capabilities: { pullRequestDraftCreate: true },
  };
  const call = async (operation, input) => {
    const envelope = await tracker(
      operation,
      // What the probe of a current `gt` attests; without it a draft is refused on Gitea.
      { repository, probe, ...input },
      { runner, skipProbe: true, apply: true },
    );
    assert.equal(envelope.ok, true, `${operation}: ${JSON.stringify(envelope.error)}`);
    return envelope.data.result;
  };
  return { repository, pulls, calls, runner, call };
}

// ---- the observer -----------------------------------------------------------------------------

async function runWorld(t, packages = PACKAGES) {
  const world = await createWorld(t, { remote: true, concept: conceptText({ packages }) });
  world.forge = simulatedForge('github');
  world.gitCalls = [];
  world.integrate = (operation, input = {}) => {
    const base = world.deps();
    return integration(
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
        runner: (call) => {
          if (call.executable === 'git') world.gitCalls.push(call.args);
          return base.runner(call);
        },
      }),
    );
  };
  world.done = (operation, input) => world.ok(world.integrate(operation, input));
  world.remoteHead = () => git(world.bare, 'rev-parse', `refs/heads/${NAME}`);
  world.remotePaths = () =>
    git(world.bare, 'ls-tree', '-r', '--name-only', world.remoteHead()).split('\n');
  // Moves the delivery base without touching a file of the run.
  world.moveBase = (file) => {
    const directory = world.worktree('origin/main');
    writeFileSync(join(directory, file), `${file}\n`);
    git(directory, 'add', '.');
    git(directory, 'commit', '-q', '-m', 'work of a person');
    git(directory, 'push', '-q', 'origin', 'HEAD:refs/heads/main');
    return git(directory, 'rev-parse', 'HEAD');
  };
  return world;
}

async function startRun(world) {
  const { conceptRunId } = await world.ok(world.open({ deliveryBase: DELIVERY_BASE }));
  world.conceptRunId = conceptRunId;
  await world.done('open');
  await world.done('setup-record', { result: 'skipped' });
  await world.done('commit-concept', { file: CONCEPT_FILE });
  await world.done('push');
}

// The publication check the observer hands to `push`, by the shipped `merge-check`.
async function publicationCheck(world) {
  const { baseOid, candidate } = await world.done('base-check');
  const { pullRequest } = world.record();
  const envelope = await deltas(
    'merge-check',
    {
      cwd: world.repo,
      runtimeRoot: world.repo,
      tool: 'autopilot',
      artifactDir: PLAN_DIR,
      base: baseOid,
      candidate,
      route: 'forge',
      publication: pullRequest === undefined ? {} : { pullRequest },
    },
    { runner: world.deps().runner, env: GIT_ENV },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  return envelope.data;
}

// One `integrate` action as single steps: a crash can happen after each of them.
async function* integratePass(world, { package: number }) {
  await world.done('sync');
  yield 'sync';
  const integrated = await world.done('integrate', { package: number });
  yield 'integrate';
  if (integrated.result !== 'delivered') {
    if (integrated.validationRequired) {
      await world.done('validation-record', { headOid: integrated.headOid });
      yield 'validation-record';
    }
    const evidence = await publicationCheck(world);
    yield 'merge-check';
    await world.done('push', { evidence });
    yield 'push';
  }
  await world.done('mark-done', { package: number });
  yield 'mark-done';
}

// One `pull-request` action: find by head, render, announce, write, record.
async function* pullRequestPass(world, forge = world.forge) {
  const [found] = await forge.call('pr-list', { head: NAME });
  yield 'pr-list';
  const rendered = await world.done('report-render', { provider: forge.repository.provider });
  const current =
    found === undefined ? '' : (await forge.call('pr-read', { number: found.number })).body;
  const applied = await world.done('report-apply', { body: current, report: rendered.report });
  yield 'report-apply';
  assert.notEqual(applied.result, 'edited', 'no person touched the report');
  await world.ok(world.observe('pull-request-intent', { reportSha256: rendered.sha256 }));
  yield 'pull-request-intent';
  let number = found?.number;
  if (found === undefined) {
    const payload = {
      title: 'Fixture concept',
      body: applied.body,
      head: NAME,
      base: 'main',
      draft: true,
    };
    ({ number } = await forge.call('pr-create', { payload }));
  } else if (applied.result !== 'unchanged') {
    await forge.call('pr-update-body', {
      number,
      expectedBodyHash: bodyHash(current),
      payload: { body: applied.body },
    });
  }
  yield 'forge-write';
  await world.ok(
    world.observe('pull-request-record', {
      pullRequest: number,
      packages: rendered.packages,
      plans: rendered.plans,
      reportSha256: rendered.sha256,
    }),
  );
  yield 'pull-request-record';
}

async function finalCheck(world) {
  const merged = await world.done('base-merge');
  if (merged.result !== 'current') {
    if (merged.validationRequired) {
      await world.done('validation-record', { headOid: merged.headOid });
    }
    await world.done('push', { evidence: await publicationCheck(world) });
  }
  await world.ok(
    world.observe('final-check-record', { headOid: world.record().pushedHead, gaps: [] }),
  );
}

async function finish(steps) {
  for await (const step of steps) assert.ok(step);
}

// The package threads and the observer's step for one action of `run-next`.
async function perform(world, next, { blocked = [] } = {}) {
  const number = next.package;
  if (next.action === 'plan') {
    const extra = blocked.includes(number)
      ? ['## Requirement deltas', '', '### remove EXP-001', '', `Base: ${'0'.repeat(64)}`, '']
      : [];
    const thread = await world.planThread(number, { text: planText({ number, extra }) });
    await world.ok(world.collect(thread));
  } else if (next.action === 'approve' && blocked.includes(number)) {
    const reason = 'It contradicts a non-goal.';
    await world.ok(world.observe('package-reject', { package: number, reason }));
  } else if (next.action === 'approve') {
    await world.ok(world.approvePlan(number));
  } else if (next.action === 'implement') {
    const { commit } = await world.done('commit-plan', { package: number });
    const thread = await world.implementThread(number, { baseCommit: commit });
    await world.ok(world.collect(thread));
  } else if (next.action === 'integrate') {
    await finish(integratePass(world, next));
  } else if (next.action === 'pull-request') {
    await finish(pullRequestPass(world));
  } else {
    assert.equal(next.action, 'final-check');
    await finalCheck(world);
  }
}

// Runs `run-next` until it says `end`, then releases the worktree and closes the run.
async function observe(world, options = {}) {
  const actions = [];
  for (let step = 0; step < 60; step += 1) {
    const next = await world.next();
    actions.push([next.action, next.package ?? next.reason].filter((v) => v !== undefined));
    if (next.action === 'end') {
      await options.atEnd?.();
      await world.done('release');
      await world.ok(world.observe('close'));
      return { next, actions: actions.map((parts) => parts.join(' ')) };
    }
    await options.before?.(next);
    await perform(world, next, options);
  }
  return assert.fail(`the run never ends: ${JSON.stringify(actions)}`);
}

const states = (world) => world.record().packages.map(({ number, state }) => [number, state]);
const delivered = (world) =>
  world
    .remotePaths()
    .map((path) => path.match(/^package-(\d)\.txt$/)?.[1])
    .filter(Boolean)
    .map(Number);

// The one admitted `--force` form is the lease: it names the head the remote must still have, and the
// pushed head goes on from exactly that one.
function assertOnlyAppended(world) {
  assert.equal(
    world.gitCalls.some((args) => args.includes('rebase')),
    false,
  );
  const lease = new RegExp(`^--force-with-lease=refs/heads/${NAME}:([0-9a-f]{40})?$`);
  const pushes = world.gitCalls.filter((args) => args.includes('push'));
  assert.ok(pushes.length > 0);
  for (const args of pushes) {
    const forced = args.filter((arg) => /^(?:--force|-f$|\+)/.test(arg));
    assert.equal(forced.length, 1, args.join(' '));
    const found = lease.exec(forced[0]);
    assert.ok(found, args.join(' '));
    const [head] = args.at(-1).split(':');
    if (found[1] !== undefined) git(world.bare, 'merge-base', '--is-ancestor', found[1], head);
  }
}

// ---- the runs ---------------------------------------------------------------------------------

test('a run delivers what it can into one draft, and a changed concept finishes the rest in it', async (t) => {
  const world = await runWorld(t);
  await startRun(world);
  const firstRunId = world.conceptRunId;
  let moved;
  let mergeCheck;
  const first = await observe(world, {
    blocked: [4],
    // The check the merge of the draft runs, on the branch as the run leaves it.
    atEnd: async () => {
      mergeCheck = await publicationCheck(world);
    },
    before: (next) => {
      // The delivery base moves between two integrations, without a conflict.
      if (next.action === 'plan' && next.package === 2) moved = world.moveBase('base.txt');
    },
  });

  assert.deepEqual(
    first.actions.filter((action) => action.startsWith('integrate')),
    ['integrate 1', 'integrate 2', 'integrate 3'],
  );
  assert.deepEqual(states(world), [
    [1, 'done'],
    [2, 'done'],
    [3, 'done'],
    [4, 'blocked'],
    [5, 'open'],
  ]);
  assert.deepEqual(first.next.skipped, [{ package: 5, blockedBy: 4 }]);
  assert.deepEqual(delivered(world), [1, 2, 3]);
  const archived = (number) => `${PLAN_DIR}/archive/2026-12-28-package-${number}.md`;
  for (const number of [1, 2, 3]) assert.ok(world.remotePaths().includes(archived(number)));
  assert.deepEqual(
    world.remotePaths().filter((path) => /package-[45]/.test(path)),
    [],
    'neither code nor the plan with requirement changes of the blocked package',
  );
  // The moved base is merged once, at the end.
  const merges = (head) =>
    git(world.bare, 'log', '--merges', '--format=%P', head).split('\n').filter(Boolean);
  assert.deepEqual(
    merges(world.remoteHead()).map((parents) => parents.split(' ')[1]),
    [moved],
  );
  assert.deepEqual([mergeCheck.passed, mergeCheck.failures], [true, []]);

  assert.equal(world.forge.pulls.length, 1);
  const [pull] = world.forge.pulls;
  assert.deepEqual([pull.head, pull.base, pull.draft], [NAME, 'main', true]);
  assert.match(pull.body, /Work package 5: skipped, because package 4 is blocked/);
  pull.body = `${pull.body}\nA note of a person.\n`;
  const published = world.remoteHead();

  // The concept is changed, approved and started again.
  const text = readFileSync(world.conceptPath, 'utf8').replace('do 4.', 'do 4 within the goals.');
  writeFileSync(world.conceptPath, text);
  await world.approveConcept();
  const next = await world.ok(
    world.runRoots('continue', {
      ...world.startInput({ deliveryBase: DELIVERY_BASE }),
      previousRunId: firstRunId,
      pullRequestState: 'open',
    }),
  );
  world.conceptRunId = next.conceptRunId;
  await world.done('open');
  await world.done('setup-record', { result: 'skipped' });
  assert.equal((await world.done('commit-concept', { file: CONCEPT_FILE })).result, 'committed');
  await world.done('push', { evidence: await publicationCheck(world) });
  const second = await observe(world);

  assert.deepEqual(
    second.actions.filter((action) => /^(plan|implement|integrate) /.test(action)),
    ['plan 4', 'implement 4', 'integrate 4', 'plan 5', 'implement 5', 'integrate 5'],
    'no finished package runs again',
  );
  assert.deepEqual(delivered(world), [1, 2, 3, 4, 5]);
  git(world.bare, 'merge-base', '--is-ancestor', published, world.remoteHead());
  assert.equal(git(world.bare, 'show', `${world.remoteHead()}:${CONCEPT_FILE}`), text.trim());
  assert.equal(world.forge.pulls.length, 1, 'the same pull request');
  assert.match(pull.body, /A note of a person\./);
  assert.match(pull.body, /Work package 5/);
  assertOnlyAppended(world);
});

// Invariant: whatever helper or forge call the observer dies after, the next pass from `run-next`
// ends with the same branch and the same single pull request.
test('a crash after each call around an integration and its pull request is repaired by repeating', async (t) => {
  const world = await runWorld(t, { 1: [], 2: [] });
  await startRun(world);
  const crashedAfter = [];
  const passes = { integrate: integratePass, 'pull-request': pullRequestPass };
  for (let step = 0; step < 80; step += 1) {
    let next = await world.next();
    if (next.action === 'end') break;
    if (passes[next.action] === undefined) {
      // A person commits before the second integration, so that it has a merge to validate.
      if (next.action === 'implement' && next.package === 2) {
        const directory = world.worktree(world.remoteHead());
        writeFileSync(join(directory, 'person.txt'), 'mine\n');
        git(directory, 'add', '.');
        git(directory, 'commit', '-q', '-m', 'work of a person');
        await perform(world, next);
        git(directory, 'push', '-q', 'origin', `HEAD:refs/heads/${NAME}`);
      } else await perform(world, next);
      continue;
    }
    const kind = next.action;
    for (let survive = 1; next.action === kind; survive += 1) {
      const pass = passes[kind](world, ...(kind === 'integrate' ? [next] : []));
      let last;
      for (let count = 0; count < survive; count += 1) {
        const { done, value } = await pass.next();
        if (done) break;
        last = value;
      }
      crashedAfter.push(`${kind}:${last}`);
      // The observer is gone here; its next start reads the record again.
      await world.ok(world.observe('run-resume'));
      next = await world.next();
    }
  }
  assert.equal((await world.next()).action, 'end');
  for (const point of [
    'integrate:sync',
    'integrate:integrate',
    'integrate:validation-record',
    'integrate:merge-check',
    'integrate:push',
    'integrate:mark-done',
    'pull-request:pr-list',
    'pull-request:report-apply',
    'pull-request:pull-request-intent',
    'pull-request:forge-write',
    'pull-request:pull-request-record',
  ]) {
    assert.ok(crashedAfter.includes(point), `no crash after ${point}: ${crashedAfter}`);
  }
  assert.deepEqual(states(world), [
    [1, 'done'],
    [2, 'done'],
  ]);
  assert.deepEqual(delivered(world), [1, 2]);
  assert.ok(world.remotePaths().includes('person.txt'));
  assert.equal(world.forge.pulls.length, 1);
  assert.match(world.forge.pulls[0].body, /Work package 2/);
  assertOnlyAppended(world);
});

test('a security stop after the first delivered package leaves branch and pull request as they are', async (t) => {
  const world = await runWorld(t, { 1: [], 2: [1] });
  await startRun(world);
  let next = await world.next();
  for (; !(next.action === 'implement' && next.package === 2); next = await world.next()) {
    await perform(world, next);
  }
  const marker = 'PRIVATE-FINDING-91c4';
  const localOnly = { reportPath: `.effective-flow/${marker}.md`, findingId: marker };
  const head = world.remoteHead();
  const { body } = world.forge.pulls[0];
  const writes = () => world.forge.calls.filter(({ stdin, args }) => stdin || args[0] === 'pr');
  const written = writes().length;

  const { commit } = await world.done('commit-plan', { package: 2 });
  const thread = await world.launched(await world.startImplementation(2, { baseCommit: commit }));
  await world.ok(
    world.autopilot('blocker-record', {
      cwd: world.repo,
      runId: thread.runId,
      kind: 'security',
      localOnly,
    }),
  );
  await world.ok(world.observe('security-stop', { package: 2, localOnly }));
  await world.ok(world.collect(thread, { threadEnded: true }));
  assert.equal((await world.next()).action, 'finish-security-stop');

  const answers = [];
  for (const [operation, input] of [
    ['sync', {}],
    ['integrate', { package: 2 }],
    ['push', {}],
    ['report-render', { provider: 'github' }],
    ['report-apply', { body, report: 'x' }],
  ]) {
    const envelope = await world.integrate(operation, input);
    assert.equal(envelope.error?.code, 'SECURITY_STOP', operation);
    answers.push(envelope);
  }
  for (const refused of [
    await world.observe('pull-request-intent', { reportSha256: 'a'.repeat(64) }),
    await world.observe('pull-request-record', { pullRequest: 7, packages: [1] }),
    await world.dispatch(2),
  ]) {
    assert.equal(refused.error?.code, 'SECURITY_STOP', JSON.stringify(refused));
    answers.push(refused);
  }
  answers.push(await world.done('rollback'), await world.done('release'));
  await world.ok(world.observe('close'));
  answers.push(await world.ok(world.runRoots('run-list')));

  assert.equal(world.remoteHead(), head);
  assert.equal(world.forge.pulls[0].body, body);
  assert.equal(writes().length, written, 'no forge write after the finding');
  const published = git(world.bare, 'log', '--all', '-p', '--format=%B');
  for (const [label, text] of [
    ['answers and run list', JSON.stringify(answers)],
    ['pull request and forge requests', JSON.stringify([world.forge.pulls, world.forge.calls])],
    ['pushed history', published],
  ]) {
    assert.equal(text.includes(marker), false, label);
  }
});

// Invariant: the observer's three forge calls behave the same on GitHub and Gitea.
for (const provider of Object.keys(REPOSITORIES)) {
  test(`on ${provider} the draft is created with its head, found by head and updated only as read`, async () => {
    const forge = simulatedForge(provider);
    await forge.call('pr-create', {
      payload: { title: 'Other', body: '', head: 'other', base: 'main' },
    });
    assert.deepEqual(await forge.call('pr-list', { head: NAME }), []);
    const payload = { title: 'Fixture', body: 'First', head: NAME, base: 'main', draft: true };
    const { number } = await forge.call('pr-create', { payload });
    assert.deepEqual(
      [forge.pulls[1].head, forge.pulls[1].base, forge.pulls[1].draft],
      [NAME, 'main', true],
    );
    const found = await forge.call('pr-list', { head: NAME });
    assert.deepEqual(
      found.map((pull) => pull.number),
      [number],
    );
    const update = (read, body) =>
      tracker(
        'pr-update-body',
        {
          repository: forge.repository,
          number,
          expectedBodyHash: bodyHash(read),
          payload: { body },
        },
        { runner: forge.runner, skipProbe: true, apply: true },
      );
    // A person edits the body after the observer read it.
    forge.pulls[1].body = 'First, and a note';
    assert.equal((await update('First', 'Second')).error?.code, 'STALE_WRITE');
    assert.equal(forge.pulls[1].body, 'First, and a note');
    assert.equal((await update('First, and a note', 'Second, and a note')).ok, true);
    assert.equal(forge.pulls[1].body, 'Second, and a note');
  });
}
