// The simulated forge of a whole concept run and the steps an observer takes against it, shared by the
// end-to-end suites.

import assert from 'node:assert/strict';

import { executeOperation as delivery } from '../../src/scripts/concept-delivery-core.mjs';
import { executeOperation as tracker, bodyHash } from '../../src/scripts/remote-tracker-core.mjs';
import { executeOperation as deltas } from '../../src/scripts/requirement-deltas-core.mjs';
import { BRANCH, GIT_ENV, OBSERVER, PLAN_DIR, git } from './concept-run-fixtures.mjs';

const NAME = BRANCH.slice('origin/'.length);
const DELIVERY_BASE = 'origin/main';

// ---- the simulated forge ----------------------------------------------------------------------

export const REPOSITORIES = {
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
export function simulatedForge(provider) {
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

// The runner of a helper that reads the recorded pull request with its comments: `gh` answers from the
// simulated forge, and `origin` shows the URL that the fixture redirects to its bare repository.
export function forgeRunner(world) {
  const { runner } = world.deps();
  const repository = { id: 1, full_name: 'example/project' };
  const ok = (stdout) => ({ status: 0, stdout, stderr: '' });
  const pull = (number) => {
    const found = world.forge.pulls.find((item) => item.number === Number(number));
    return {
      ...{ number: found.number, title: found.title, body: found.body, draft: found.draft },
      ...{ node_id: 'PR_7', state: 'open', merged: false, user: { login: 'alice', type: 'User' } },
      head: { ref: found.head, sha: world.remoteHead(), repo: repository },
      base: { ref: found.base, sha: world.git('rev-parse', DELIVERY_BASE), repo: repository },
    };
  };
  return async (call) => {
    const { executable, args } = call;
    if (executable === 'git' && args.slice(-3).join(' ') === 'remote get-url origin') {
      return ok('https://github.com/example/project.git\n');
    }
    if (executable !== 'gh') return runner(call);
    if (args[0] === '--version') return ok('gh version 2.50.0 (2024-05-01)\n');
    if (args[0] === 'auth' || args.includes('--help')) return ok('');
    if (args.includes('graphql')) {
      const { query } = JSON.parse(call.stdin);
      const field = ['comments', 'reviews', 'commits'].find((name) =>
        query.includes(`${name}(first:100`),
      );
      const nodes =
        { comments: world.comments ?? [], commits: [{ commit: { oid: world.remoteHead() } }] }[
          field
        ] ?? [];
      const page = { nodes, totalCount: nodes.length, pageInfo: { hasNextPage: false } };
      return ok(JSON.stringify({ data: { repository: { pullRequest: { [field]: page } } } }));
    }
    const command = args.join(' ');
    if (command.includes('/permission')) return ok(JSON.stringify({ permission: 'write' }));
    if (args.at(-1) === 'user') return ok(JSON.stringify({ login: 'alice' }));
    const body = JSON.stringify(pull(/\/pulls\/(\d+)(?:\s|$)/.exec(command)[1]));
    return ok(args.includes('--include') ? `HTTP/2 200\r\n\r\n${body}` : body);
  };
}

// The publication check the observer hands to `push`, by the shipped `merge-check`.
export async function publicationCheck(world) {
  // Its runner speaks `gh`; for a Gitea run the passed result is stood in for.
  if (world.provider === 'forgejo') return world.evidence();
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
    { runner: forgeRunner(world), env: GIT_ENV },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  return envelope.data;
}

// One `integrate` action as single steps: a crash can happen after each of them.
// `refused` sees what `integrate` answered; a truthy return ends the pass there.
export async function* integratePass(world, { package: number, archivePath }, refused) {
  await world.done('sync');
  yield 'sync';
  const integrated = await world.done('integrate', { package: number });
  yield 'integrate';
  if (await refused?.(integrated)) return;
  if (integrated.result !== 'delivered') {
    if (integrated.validationRequired) {
      await world.done('validation-record', { headOid: integrated.headOid });
      yield 'validation-record';
    }
    const ordered = await delivery(
      'order-append',
      {
        role: 'observer',
        runtimeRoot: world.repo,
        cwd: world.record().integration.checkout,
        artifactDir: PLAN_DIR,
        conceptRunId: world.conceptRunId,
        threadId: world.observerId ?? OBSERVER,
        package: number,
        file: archivePath,
        commit: integrated.headOid,
      },
      world.deps(),
    );
    if (ordered.ok) await world.done('commit-order', { artifactDir: PLAN_DIR });
    else assert.equal(ordered.error.details.blocker, 'plan-without-deltas');
    const evidence = await publicationCheck(world);
    world.lastCheck = evidence;
    yield 'merge-check';
    await world.done('push', { evidence });
    yield 'push';
  }
  await world.done('mark-done', { package: number });
  yield 'mark-done';
}

// One `pull-request` action: find by head, render, announce, write, record.
export async function* pullRequestPass(world, forge = world.forge) {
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

export async function finalCheck(world) {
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
