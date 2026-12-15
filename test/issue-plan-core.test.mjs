import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { executeOperation as mechanicsOperation } from '../src/scripts/effective-flow-mechanics-core.mjs';
import {
  GATE_SKIP_REASONS,
  executeOperation,
  exitCodeFor,
  gateDecision,
  linkedPlans,
  lookupOutcome,
} from '../src/scripts/issue-plan-core.mjs';
import { main } from '../src/scripts/issue-plan.mjs';
import {
  approvalDigest,
  executeOperation as approvalOperation,
} from '../src/scripts/plan-approval-core.mjs';
import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const PLAN_DIR = 'docs/plan';
const PLAN = `${PLAN_DIR}/2026-12-08-sort-names.md`;
const ARCHIVED = `${PLAN_DIR}/archive/2026-12-08-sort-names.md`;
const VIEW = '**Intent:** Sort the names.\n\n**Requirements:** R-1';
const DIGEST = approvalDigest({ kind: 'plan', view: VIEW });
const ISSUE = { issue: 12 };

function planText({
  issue = '**Issue:** #12',
  status = 'Not implemented',
  workflow = 'Bugfix',
  view = VIEW,
  base = null,
} = {}) {
  return [
    '# Sort names',
    '',
    `**Plan status:** ${status}`,
    `**Recommended workflow:** ${workflow}`,
    ...(issue === null ? [] : [issue]),
    ...(base === null ? [] : [`**Base branch:** ${base}`]),
    '',
    '## Approval view',
    '',
    view,
    '',
    '## Requirement',
    '',
    'Sort the names.',
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------------------------
// A repository whose `origin` is a real bare repository, reached through a github.com URL, and a
// fake GitHub that answers only reads. Every `gh` call is recorded.

function git(cwd, ...args) {
  const identity = ['user.name=Test', 'user.email=test@example.invalid', 'commit.gpgsign=false'];
  const result = spawnSync('git', [...identity.flatMap((entry) => ['-c', entry]), ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.trim();
}

const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
const failed = (stderr) => ({ status: 1, stdout: '', stderr });

function createWorld(t, { target = {}, branches = {}, pulls = [] } = {}) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-issue-plan-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const bare = join(container, 'origin.git');
  const author = join(container, 'author');
  const repo = join(container, 'repo');
  git(container, 'init', '--quiet', '--bare', '-b', 'main', bare);
  git(container, 'init', '--quiet', '-b', 'main', author);
  const commit = (files, message) => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) {
        git(author, 'rm', '--quiet', '--', file);
        continue;
      }
      mkdirSync(dirname(join(author, file)), { recursive: true });
      writeFileSync(join(author, file), text);
      git(author, 'add', '--', file);
    }
    git(author, 'commit', '--quiet', '--allow-empty', '-m', message);
    return git(author, 'rev-parse', 'HEAD');
  };
  const base = commit({ 'README.md': 'demo\n', ...target }, 'docs: base');
  git(author, 'push', '--quiet', bare, 'main');
  for (const [branch, files] of Object.entries(branches)) {
    git(author, 'checkout', '--quiet', '-b', branch, base);
    commit(files, 'docs: branch');
    git(author, 'push', '--quiet', bare, branch);
  }
  const heads = new Map();
  for (const pull of pulls) {
    git(author, 'checkout', '--quiet', '--detach', base);
    heads.set(pull.number, commit(pull.files ?? {}, 'docs: change'));
    git(author, 'push', '--quiet', bare, `HEAD:refs/pull/${pull.number}/head`);
  }
  git(container, 'init', '--quiet', '-b', 'main', repo);
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');

  const world = { repo, base, heads, calls: [], forge: { comments: [], listFails: false } };
  const pullJson = (pull) => ({
    number: pull.number,
    title: 'plan',
    body: pull.marker === undefined ? '' : buildPlanPrMarkerLine(pull.marker),
    state: 'open',
    merged: false,
    draft: true,
    html_url: `https://github.com/acme/widgets/pull/${pull.number}`,
    user: { login: 'alice' },
    head: {
      ref: `plan-${pull.number}`,
      sha: heads.get(pull.number),
      repo: { id: pull.sameRepository === false ? 2 : 1 },
    },
    base: { ref: pull.base ?? 'main', repo: { id: 1 } },
  });
  const answerForge = ({ args, stdin }) => {
    const key = args.join(' ');
    if (args[0] === '--version') return ok('gh version 2.90.0\n');
    if (args[0] === 'auth' || args.includes('--help')) return ok();
    if (args.includes('graphql')) {
      const { query } = JSON.parse(stdin);
      const connection = ['comments', 'reviews', 'commits'].find((name) =>
        query.includes(`${name}(first:100`),
      );
      const nodes = {
        comments: world.forge.comments,
        reviews: [],
        commits: [...heads.values()].map((oid) => ({ commit: { oid } })),
      }[connection];
      const page = {
        totalCount: nodes.length,
        nodes,
        pageInfo: { hasNextPage: false, endCursor: null },
      };
      return ok(JSON.stringify({ data: { repository: { pullRequest: { [connection]: page } } } }));
    }
    if (/collaborators\/alice\/permission/.test(key)) return ok('{"permission":"write"}');
    const single = key.match(/\/pulls\/(\d+)(?:\s|$)/);
    if (single) {
      const pull = pulls.find((entry) => entry.number === Number(single[1]));
      return ok(`HTTP/2 200\r\n\r\n${JSON.stringify(pullJson(pull))}`);
    }
    if (/\/pulls\?/.test(key)) {
      return world.forge.listFails
        ? failed('HTTP 502')
        : ok(JSON.stringify(pulls.map((pull) => pullJson(pull))));
    }
    if (args.at(-1) === 'user') return ok('{"login":"alice"}');
    return failed(`unhandled gh ${key}`);
  };
  const real = createProcessRunner();
  world.runner = async (call) => {
    world.calls.push(call);
    if (call.executable === 'gh') return answerForge(call);
    const network = call.args.findIndex((arg) => arg === 'fetch' || arg === 'ls-remote');
    if (network === -1) return real(call);
    const args = [...call.args];
    args.splice(network, 0, '-c', `url.${bare}.insteadOf=https://github.com/acme/widgets.git`);
    return real({ ...call, args });
  };
  world.input = (overrides = {}) => ({
    cwd: repo,
    planDir: PLAN_DIR,
    baseBranch: 'origin/main',
    references: [ISSUE],
    ...overrides,
  });
  world.run = async (operation, overrides) => {
    const envelope = await executeOperation(operation, world.input(overrides), {
      runner: world.runner,
    });
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data;
  };
  world.gate = async (overrides) => (await world.run('gate', overrides)).results[0];
  // The receipt the interactive `plan` or `review` run writes from its checkout's plan file.
  world.confirm = async (file = PLAN, text = planText()) => {
    mkdirSync(join(repo, PLAN_DIR), { recursive: true });
    writeFileSync(join(repo, file), text);
    const written = await approvalOperation(
      'receipt-write',
      {
        cwd: repo,
        kind: 'plan',
        artifactDir: PLAN_DIR,
        file,
        runState: 'interactive',
        invocation: 'top-level',
        confirmedDigest: DIGEST,
      },
      { runner: world.runner },
    );
    assert.equal(written.ok, true, JSON.stringify(written.error));
    rmSync(join(repo, file));
  };
  world.approvePull = (number, author = { __typename: 'User', login: 'alice' }) => {
    world.forge.comments = [
      {
        databaseId: 1,
        body: `approve-intent ${DIGEST} ${heads.get(number)}`,
        createdAt: '2026-12-10T10:00:00Z',
        updatedAt: '2026-12-10T10:00:00Z',
        lastEditedAt: null,
        includesCreatedEdit: false,
        author,
      },
    ];
  };
  return world;
}

// Invariant: the gate only reads. No forge write (label, comment, state or approval), no push and no
// local ref but the remote-tracking refs of the target and of a branch the plan names, whatever the
// outcome is.
function assertReadOnly(world, branches = ['main']) {
  for (const call of world.calls) {
    const key = call.args.join(' ');
    if (call.executable === 'gh') {
      assert.doesNotMatch(key, /(?:^|\s)(?:-X|--method)\s*=?\s*(?:POST|PUT|PATCH|DELETE)/i, key);
      assert.doesNotMatch(key, /^(?:issue|pr|label)\s/, key);
      if (call.stdin) assert.doesNotMatch(String(call.stdin), /mutation/, key);
    } else assert.doesNotMatch(key, /\s(?:push|commit|update-ref|checkout|merge)\s/, key);
  }
  const refs = git(world.repo, 'for-each-ref', '--format=%(refname)').split('\n').filter(Boolean);
  assert.ok(
    refs.every((ref) => branches.some((branch) => ref === `refs/remotes/origin/${branch}`)),
    refs.join(', '),
  );
}

// ---------------------------------------------------------------------------------------------
// The gate with the real `plan-approval verify`

test('an approved plan on the target routes to its recommended workflow', async (t) => {
  const world = createWorld(t, { target: { [PLAN]: planText() } });
  await world.confirm();
  world.calls.length = 0;
  const result = await world.gate();
  assert.equal(result.route, true, JSON.stringify(result));
  assert.equal(result.workflow, 'fix');
  assert.deepEqual(
    [result.plan.location, result.plan.path, result.plan.commit],
    ['target', PLAN, world.base],
  );
  assertReadOnly(world);
});

test('each recommended workflow routes to its tool, and an unreadable one is blocked', async (t) => {
  for (const [workflow, tool] of [
    ['Feature', 'build'],
    ['Refactoring', 'refactor'],
    ['Documentation', 'docs'],
    ['Something else', null],
  ]) {
    const text = planText({ workflow });
    const world = createWorld(t, { target: { [PLAN]: text } });
    await world.confirm(PLAN, text);
    const result = await world.gate();
    if (tool !== null) assert.equal(result.workflow, tool);
    else assert.deepEqual([result.reason, result.blocker], ['blocked', 'workflow-unroutable']);
  }
});

test('an approved plan in its open plan pull request routes to that pull request', async (t) => {
  const world = createWorld(t, {
    pulls: [{ number: 9, marker: PLAN, files: { [PLAN]: planText({ workflow: 'Feature' }) } }],
  });
  world.approvePull(9);
  const result = await world.gate();
  assert.equal(result.route, true, JSON.stringify(result));
  assert.equal(result.workflow, 'build');
  assert.deepEqual(
    [result.plan.location, result.plan.pullRequest, result.plan.headBranch, result.plan.commit],
    ['pull-request', 9, 'plan-9', world.heads.get(9)],
  );
  assertReadOnly(world);
});

test('every approval state but approved only skips, names itself and recommends the review', async (t) => {
  const changed = planText({ view: VIEW.replace('R-1', 'R-2') });
  const missing = planText().replace('## Approval view', '## Summary');
  const cases = {
    absent: () => createWorld(t, { target: { [PLAN]: planText() } }),
    stale: async () => {
      const world = createWorld(t, { target: { [PLAN]: changed } });
      await world.confirm();
      return world;
    },
    invalid: () => {
      const world = createWorld(t, {
        pulls: [{ number: 9, marker: PLAN, files: { [PLAN]: planText() } }],
      });
      // An approval by a bot account is never a person's.
      world.approvePull(9, { __typename: 'Bot', login: 'alice' });
      return world;
    },
    blocked: () => createWorld(t, { target: { [PLAN]: missing } }),
  };
  for (const [state, make] of Object.entries(cases)) {
    const world = await make();
    world.calls.length = 0;
    const result = await world.gate();
    assert.equal(result.route, false, state);
    assert.equal(result.reason, state, JSON.stringify(result));
    assert.equal(result.recommend, 'review', state);
    assert.equal(result.plan.path, PLAN, state);
    assertReadOnly(world);
  }
});

test('every lookup outcome but one linked plan only skips with its own reason', async (t) => {
  const second = `${PLAN_DIR}/2026-12-09-sort-again.md`;
  const cases = [
    ['no-linked-plan', 'plan', { target: { [PLAN]: planText({ issue: '**Issue:** #13' }) } }],
    ['no-linked-plan', 'plan', { target: { [ARCHIVED]: planText() } }],
    ['no-linked-plan', 'plan', { target: { [PLAN]: planText({ status: 'Implemented' }) } }],
    ['several-linked-plans', 'resolve', { target: { [PLAN]: planText(), [second]: planText() } }],
    [
      'several-linked-plans',
      'resolve',
      {
        target: { [PLAN]: planText() },
        pulls: [{ number: 9, marker: second, files: { [second]: planText() } }],
      },
    ],
    [
      'several-linked-plans',
      'resolve',
      {
        pulls: [9, 10].map((number) => ({ number, marker: PLAN, files: { [PLAN]: planText() } })),
      },
    ],
    [
      'plan-revision-pending',
      'resolve',
      {
        target: { [PLAN]: planText() },
        // An ordinary pull request without a plan marker changes the plan as well.
        pulls: [{ number: 9, files: { [PLAN]: `${planText()}More.\n` } }],
      },
    ],
  ];
  for (const [reason, recommend, setup] of cases) {
    const world = createWorld(t, setup);
    await world.confirm();
    world.calls.length = 0;
    const result = await world.gate();
    assert.equal(result.route, false, reason);
    assert.deepEqual([result.reason, result.recommend], [reason, recommend]);
    if (reason === 'plan-revision-pending') assert.deepEqual(result.pullRequests, [9]);
    assertReadOnly(world);
  }
});

test('a failed read and an unusable plan pull request are blocked, never an empty result', async (t) => {
  const world = createWorld(t, { target: { [PLAN]: planText() } });
  await world.confirm();
  world.forge.listFails = true;
  const forge = await world.gate();
  assert.deepEqual(
    [forge.route, forge.reason, forge.blocker, forge.recommend],
    [false, 'blocked', 'forge-read-failed', 'retry'],
  );
  const target = await world.gate({ baseBranch: 'missing' });
  assert.deepEqual(
    [target.reason, target.blocker, target.recommend],
    ['blocked', 'target-read-failed', 'retry'],
  );

  const delivered = createWorld(t, {
    pulls: [
      { number: 9, marker: PLAN, files: { [ARCHIVED]: planText({ status: 'Implemented' }) } },
    ],
  });
  const result = await delivered.gate();
  assert.deepEqual(
    [result.blocker, result.pullRequests, result.recommend],
    ['plan-pull-request-delivered', [9], 'resolve'],
  );

  const other = createWorld(t, {
    pulls: [{ number: 9, base: 'next', marker: PLAN, files: { [PLAN]: planText() } }],
  });
  const mismatch = await other.gate();
  assert.equal(mismatch.blocker, 'plan-pull-request-base-mismatch');
  // Both branches of the conflict are stated, so a report can name them.
  assert.deepEqual([mismatch.plan.base, mismatch.plan.pullRequestBase], ['main', 'next']);
});

// Invariant: the base the gate returns is a branch name without its remote, so the form the prose
// hands to base-branch resolution is one that helper accepts.
test('the base of a routed plan resolves in the form the callers pass on', async (t) => {
  const text = planText({ base: 'origin/release/2.0' });
  const world = createWorld(t, { target: { [PLAN]: text }, branches: { 'release/2.0': {} } });
  await world.confirm(PLAN, text);
  const { plan } = await world.gate();
  for (const file of ['tools/apply-issues.md', 'shared/issue-plan-gate.md']) {
    const prose = readFileSync(new URL(`../src/${file}`, import.meta.url), 'utf8');
    const form = prose.match(/`planBaseBranch: ([^`]+)`/)?.[1];
    assert.ok(form, `${file} states the value it passes`);
    const envelope = await mechanicsOperation(
      'base-branch-resolve',
      {
        cwd: world.repo,
        configured: 'origin/main',
        planBaseBranch: form.replace('<plan.base>', plan.base),
      },
      { runner: world.runner, env: {} },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    assert.deepEqual(
      [envelope.data.source, envelope.data.remote, envelope.data.branch],
      ['plan', 'origin', 'release/2.0'],
    );
  }
});

// Invariant: the plan's own `**Base branch:**` header names its target, in a pull request and on the
// configured branch, and the gate returns it as the branch to implement against.
test('the plan header decides the base the gate returns', async (t) => {
  const text = planText({ base: 'origin/next' });
  const inPull = createWorld(t, {
    branches: { next: {} },
    pulls: [{ number: 9, base: 'next', marker: PLAN, files: { [PLAN]: text } }],
  });
  inPull.approvePull(9);
  const pulled = await inPull.gate();
  assert.deepEqual([pulled.route, pulled.plan?.base], [true, 'next'], JSON.stringify(pulled));
  assertReadOnly(inPull, ['main', 'next']);

  const onBoth = createWorld(t, { target: { [PLAN]: text }, branches: { next: {} } });
  await onBoth.confirm(PLAN, text);
  const held = await onBoth.gate();
  assert.deepEqual([held.route, held.plan?.base], [true, 'next'], JSON.stringify(held));

  const plain = createWorld(t, { target: { [PLAN]: planText() } });
  await plain.confirm();
  assert.equal((await plain.gate()).plan.base, 'main');
});

// Invariant: a base conflict is no approval question, so no skip for one recommends the review, and
// the plan never routes onto a branch that holds other plan bytes or a pending revision of them.
test('a conflict about the plan base is skipped with its own blocker', async (t) => {
  const text = planText({ base: 'origin/next' });
  const pull = (base, plan = text) => ({ number: 9, base, marker: PLAN, files: { [PLAN]: plan } });
  const cases = {
    'the pull request targets another branch than its plan': [
      { pulls: [pull('main')] },
      ['blocked', 'plan-pull-request-base-mismatch', 'retarget'],
    ],
    'a headerless plan pull request leaves the configured base': [
      { pulls: [pull('next', planText())] },
      ['blocked', 'plan-pull-request-base-mismatch', 'retarget'],
    ],
    'the named branch does not hold the plan': [
      { target: { [PLAN]: text }, branches: { next: { [PLAN]: null } } },
      ['blocked', 'plan-base-mismatch', 'retarget'],
    ],
    'the named branch holds other plan bytes': [
      { target: { [PLAN]: text }, branches: { next: { [PLAN]: `${text}More.\n` } } },
      ['blocked', 'plan-base-mismatch', 'retarget'],
    ],
    'a pull request into the named branch changes the plan': [
      {
        target: { [PLAN]: text },
        branches: { next: {} },
        pulls: [{ number: 9, base: 'next', files: { [PLAN]: `${text}More.\n` } }],
      },
      ['plan-revision-pending', undefined, 'resolve'],
    ],
    'the named branch already holds the plan its pull request carries': [
      { branches: { next: { [PLAN]: `${text}More.\n` } }, pulls: [pull('next')] },
      ['plan-revision-pending', undefined, 'resolve'],
    ],
    'the named branch does not exist': [
      { target: { [PLAN]: text } },
      ['blocked', 'target-read-failed', 'retry'],
    ],
    'the header is malformed': [
      { target: { [PLAN]: planText({ base: 'two words' }) } },
      ['blocked', 'plan-base-invalid', 'review'],
    ],
  };
  for (const [name, [setup, expected]] of Object.entries(cases)) {
    const world = createWorld(t, setup);
    await world.confirm(PLAN, text);
    if (setup.pulls !== undefined) world.approvePull(9);
    const result = await world.gate();
    assert.equal(result.route, false, name);
    assert.deepEqual([result.reason, result.blocker, result.recommend], expected, name);
  }
});

// Invariant: a plan pull request without a readable plan status is no delivery under way.
test('an unclear plan status in a plan pull request has its own blocker', async (t) => {
  const world = createWorld(t, {
    pulls: [{ number: 9, marker: PLAN, files: { [PLAN]: planText({ status: 'Maybe' }) } }],
  });
  const result = await world.gate();
  assert.deepEqual(
    [result.reason, result.blocker, result.recommend, result.pullRequests],
    ['blocked', 'plan-status-unclear', 'review', [9]],
  );
});

test('a foreign plan pull request and a malformed header link nothing and are reported', async (t) => {
  const broken = `${PLAN_DIR}/2026-12-09-broken.md`;
  const world = createWorld(t, {
    target: { [broken]: planText({ issue: '**Issue:** #12\n**Issue:** #13' }) },
    pulls: [{ number: 9, sameRepository: false, marker: PLAN, files: { [PLAN]: planText() } }],
  });
  const data = await world.run('gate');
  assert.equal(data.results[0].reason, 'no-linked-plan');
  assert.deepEqual(data.ignoredPullRequests, [9]);
  assert.deepEqual(data.unreadable, [{ location: 'target', path: broken }]);
});

test('one call answers a batch of forge and external references, and lookup never verifies', async (t) => {
  const external = `${PLAN_DIR}/2026-12-09-external.md`;
  const world = createWorld(t, {
    target: {
      [PLAN]: planText(),
      [external]: planText({ issue: '**External issue:** ABC-7' }),
    },
  });
  await world.confirm();
  const references = [ISSUE, { externalIssue: 'ABC-7' }, { issue: 99 }];
  const gated = await world.run('gate', { references });
  assert.deepEqual(
    gated.results.map((result) => [result.reference, result.route, result.reason ?? null]),
    [
      [ISSUE, true, null],
      [{ externalIssue: 'ABC-7' }, false, 'absent'],
      [{ issue: 99 }, false, 'no-linked-plan'],
    ],
  );
  const looked = await world.run('lookup', { references });
  assert.deepEqual(
    looked.results.map(({ outcome, plan }) => [outcome, plan?.path ?? null]),
    [
      ['linked', PLAN],
      ['linked', external],
      ['no-linked-plan', null],
    ],
  );
  assert.equal(looked.targetOid, world.base);
});

// Invariant: a plan for an external issue is found and routed through its `**External issue:**`
// header alone, by the exact identifier, and never answers for a forge issue number.
test('an approved external plan routes through its header and no other reference', async (t) => {
  const text = planText({ issue: '**External issue:** ABC-7', workflow: 'Feature' });
  const world = createWorld(t, { target: { [PLAN]: text } });
  await world.confirm(PLAN, text);
  const references = [{ externalIssue: 'ABC-7' }, { externalIssue: 'ABC-8' }, { issue: 7 }, ISSUE];
  const { results } = await world.run('gate', { references });
  assert.deepEqual(
    results.map((result) => [result.route, result.reason ?? null, result.workflow ?? null]),
    [
      [true, null, 'build'],
      [false, 'no-linked-plan', null],
      [false, 'no-linked-plan', null],
      [false, 'no-linked-plan', null],
    ],
  );
  assert.equal(results[0].plan.path, PLAN);
});

// ---------------------------------------------------------------------------------------------
// Pure decisions

const plan = (overrides = {}) => ({
  location: 'target',
  path: PLAN,
  archived: false,
  commit: 'a'.repeat(40),
  status: 'open',
  issue: 12,
  externalIssue: null,
  workflow: 'fix',
  ...overrides,
});
const inventory = (plans, overrides = {}) => ({
  targetPaths: plans.filter((entry) => entry.location === 'target').map((entry) => entry.path),
  plans,
  revisions: [],
  ...overrides,
});

test('linkedPlans also returns implemented plans, which the gate names but never routes', () => {
  const implemented = plan({ status: 'implemented' });
  const data = inventory([implemented, plan({ path: `${PLAN_DIR}/other.md`, issue: 13 })]);
  assert.deepEqual(linkedPlans(data, ISSUE), [implemented]);
  const lookup = lookupOutcome(data, ISSUE);
  assert.deepEqual(lookup, { outcome: 'no-linked-plan', plans: [implemented] });
  assert.deepEqual(gateDecision(lookup), {
    route: false,
    reason: 'no-linked-plan',
    recommend: 'plan',
    plans: [implemented],
  });
});

test('a verify result only routes when it is bound to the looked-up plan bytes', () => {
  const lookup = { outcome: 'linked', plan: plan() };
  const decision = {
    state: 'approved',
    kind: 'plan',
    artifactId: '2026-12-08-sort-names',
    commit: 'a'.repeat(40),
    line: 'Intent approval: approved',
  };
  assert.equal(gateDecision(lookup, { ok: true, data: decision }).route, true);
  for (const [envelope, blocker] of [
    [{ ok: true, data: { ...decision, commit: 'b'.repeat(40) } }, 'decision-binding-mismatch'],
    [{ ok: true, data: { ...decision, artifactId: 'other' } }, 'decision-binding-mismatch'],
    [{ ok: true, data: { ...decision, state: 'unknown' } }, 'verify-failed'],
    [{ ok: false, error: { code: 'COMMIT_NOT_FOUND' } }, 'verify-failed'],
    [undefined, 'verify-failed'],
  ]) {
    const result = gateDecision(lookup, envelope);
    assert.deepEqual([result.route, result.reason, result.blocker], [false, 'blocked', blocker]);
    assert.equal(result.recommend, blocker === 'verify-failed' ? 'retry' : 'review');
    assert.ok(GATE_SKIP_REASONS.includes(result.reason));
  }
});

// ---------------------------------------------------------------------------------------------
// Input and CLI

test('a malformed input is refused before any forge or network read', async (t) => {
  const world = createWorld(t);
  for (const overrides of [
    { references: [] },
    { references: [{ issue: 0 }] },
    { references: [{ issue: 1, externalIssue: 'A-1' }] },
    { planDir: '../plans' },
    { baseBranch: '--upload-pack=x' },
    { cwd: 'relative' },
    { unknown: true },
  ]) {
    const envelope = await executeOperation('gate', world.input(overrides), {
      runner: world.runner,
    });
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(overrides));
    assert.equal(exitCodeFor(envelope), 2);
  }
  assert.ok(world.calls.every((call) => call.args.includes('check-ref-format')));
});

test('the CLI prints one envelope line and exits nonzero on a usage error', async (t) => {
  const world = createWorld(t);
  const run = async (argv, input) => {
    const io = { out: '', exit: 0 };
    await main(argv, {
      input,
      runner: world.runner,
      stdout: { write: (text) => (io.out += text) },
      stderr: { write: () => {} },
      setExitCode: (code) => (io.exit = code),
    });
    assert.equal(io.out.split('\n').length, 2);
    return { ...io, envelope: JSON.parse(io.out) };
  };
  const gated = await run(['gate'], world.input());
  assert.equal(gated.exit, 0);
  assert.equal(gated.envelope.data.results[0].reason, 'no-linked-plan');
  const usage = await run(['--help'], {});
  assert.deepEqual([usage.exit, usage.envelope.error.code], [2, 'INVALID_INPUT']);
});
