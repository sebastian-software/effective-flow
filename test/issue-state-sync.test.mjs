import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { STATUS_MARKER_LINE, parseRecord } from '../src/scripts/issue-state-sync-core.mjs';
import {
  STILL_CARRIED,
  executeOperation,
  exitCodeFor,
} from '../src/scripts/issue-state-sync-forge-core.mjs';
import { main } from '../src/scripts/issue-state-sync.mjs';
import {
  approvalDigest,
  executeOperation as approvalOperation,
} from '../src/scripts/plan-approval-core.mjs';
import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  MERGED_PLAN_REJECTION_REASONS,
  bodyHash,
  executeOperation as realTracker,
} from '../src/scripts/remote-tracker-core.mjs';

const PLAN = 'docs/plan/2026-12-08-sort-names.md';
const SECOND = 'docs/plan/2026-12-09-sort-again.md';
const archived = (path) => path.replace('docs/plan/', 'docs/plan/archive/');
const VIEW = '**Intent:** Sort the names.\n\n**Requirements:** R-1';
const DIGEST = approvalDigest({ kind: 'plan', view: VIEW });
const ISSUE = { issue: 12 };

const planText = ({
  issue = '**Issue:** #12',
  status = 'Not implemented',
  view = VIEW,
  base = null,
} = {}) =>
  [
    '# Sort names',
    '',
    `**Plan status:** ${status}`,
    '**Recommended workflow:** Bugfix',
    issue,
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
const implemented = (options) => planText({ status: 'Implemented', ...options });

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

const success = (stdout = '') => ({ status: 0, stdout, stderr: '' });

// A repository whose delivery branch `develop` is not the default branch, a real bare `origin`, a
// configuration file `config-resolve` reads for real, and one issue on a stateful forge. Pull
// request lists and approvals go through the real remote-tracker and plan-approval cores over a
// fake `gh`; the issue operations are answered from `world.issue` and recorded in `world.writes`.
function createWorld(t, { config = {}, hidden = false } = {}) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-state-sync-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const bare = join(container, 'origin.git');
  const author = join(container, 'author');
  const repo = join(container, 'repo');
  git(container, 'init', '--quiet', '--bare', '-b', 'main', bare);
  git(container, 'init', '--quiet', '-b', 'develop', author);
  const commit = (files) => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) git(author, 'rm', '--quiet', '--', file);
      else {
        mkdirSync(dirname(join(author, file)), { recursive: true });
        writeFileSync(join(author, file), text);
        git(author, 'add', '--', file);
      }
    }
    git(author, 'commit', '--quiet', '--allow-empty', '-m', 'docs: change');
    return git(author, 'rev-parse', 'HEAD');
  };
  commit({ 'README.md': 'demo\n' });
  git(author, 'push', '--quiet', bare, 'develop');
  git(container, 'init', '--quiet', '-b', 'develop', repo);
  git(repo, 'remote', 'add', 'origin', 'https://github.com/acme/widgets.git');
  writeFileSync(join(repo, '.git', 'info', 'exclude'), '.effective-flow/\n');
  // A `null` value leaves its key out of the configuration.
  const rows = { 'tracker.mode': 'remote', 'delivery.baseBranch': 'origin/develop', ...config };
  for (const key of Object.keys(rows)) if (rows[key] === null) delete rows[key];
  const setup = hidden
    ? '.effective-flow/project-setup.md'
    : 'docs/adr/effective-flow-project-setup.md';
  if (hidden) rows.visibility = 'hidden';
  mkdirSync(dirname(join(repo, setup)), { recursive: true });
  const configure = (changes) =>
    writeFileSync(
      join(repo, setup),
      `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${Object.entries(
        { ...rows, ...changes },
      )
        .map(([key, value]) => `| ${key} | ${value} |`)
        .join('\n')}\n`,
    );
  configure({});

  const world = {
    repo,
    configure,
    pulls: new Map(),
    evidence: new Map(),
    approvals: [],
    commits: [],
    issue: { number: 12, state: 'open', labels: ['bug'], comments: [] },
    login: 'runner',
    fail: () => false,
    trackerCalls: [],
    writes: [],
  };
  world.issues = new Map([[12, world.issue]]);
  world.addIssue = (number) => {
    const added = { number, state: 'open', labels: [], comments: [] };
    world.issues.set(number, added);
    return added;
  };
  // Commits to a branch of `origin`; a new one starts from `develop`.
  world.target = (files, branch = 'develop') => {
    const exists = git(author, 'branch', '--list', branch) !== '';
    git(author, 'checkout', '--quiet', ...(exists ? [branch] : ['-b', branch, 'develop']));
    const oid = commit(files);
    git(author, 'push', '--quiet', bare, branch);
    return oid;
  };
  world.pull = (number, { files, marker, base = 'develop', sameRepository = true }) => {
    git(author, 'checkout', '--quiet', '--detach', 'develop');
    const sha = commit(files);
    world.commits.push(sha);
    git(author, 'push', '--quiet', '--force', bare, `HEAD:refs/pull/${number}/head`);
    world.pulls.set(number, {
      number,
      marker,
      base,
      sha,
      sameRepository,
      state: 'open',
      merged: false,
    });
  };
  world.close = (number) => Object.assign(world.pulls.get(number), { state: 'closed' });
  // Merges a pull request: its files arrive on the branch it targets.
  world.merge = (number, files, plans = []) => {
    const pull = world.pulls.get(number);
    const mergeCommit = world.target(files, pull.base);
    Object.assign(pull, { state: 'closed', merged: true, files, mergeCommit });
    world.evidence.set(number, plans);
  };
  world.approve = (number) => {
    world.approvals.push({
      databaseId: world.approvals.length + 1,
      body: `approve-intent ${DIGEST} ${world.pulls.get(number).sha}`,
      createdAt: '2026-12-10T10:00:00Z',
      updatedAt: '2026-12-10T10:00:00Z',
      lastEditedAt: null,
      includesCreatedEdit: false,
      author: { __typename: 'User', login: 'alice' },
    });
  };

  const pullJson = (pull) => ({
    number: pull.number,
    title: 'plan',
    body: pull.marker === undefined ? '' : buildPlanPrMarkerLine(pull.marker),
    state: pull.state,
    merged: pull.merged,
    merged_at: pull.merged ? '2026-12-11T10:00:00Z' : null,
    merge_commit_sha: pull.mergeCommit ?? null,
    changed_files: Object.keys(pull.files ?? {}).length,
    draft: false,
    html_url: `https://github.com/acme/widgets/pull/${pull.number}`,
    user: { login: 'alice' },
    head: {
      ref: `branch-${pull.number}`,
      sha: pull.sha,
      repo: { id: pull.sameRepository ? 1 : 2 },
    },
    base: { ref: pull.base, repo: { id: 1 } },
  });
  const gh = ({ args, stdin }) => {
    const key = args.join(' ');
    if (args[0] === '--version') return success('gh version 2.90.0\n');
    if (args[0] === 'auth' || args.includes('--help')) return success();
    if (args.includes('graphql')) {
      const { query } = JSON.parse(stdin);
      const name = ['comments', 'reviews', 'commits'].find((entry) =>
        query.includes(`${entry}(first:100`),
      );
      const nodes = {
        comments: world.approvals,
        reviews: [],
        commits: world.commits.map((oid) => ({ commit: { oid } })),
      }[name];
      const page = {
        totalCount: nodes.length,
        nodes,
        pageInfo: { hasNextPage: false, endCursor: null },
      };
      return success(JSON.stringify({ data: { repository: { pullRequest: { [name]: page } } } }));
    }
    if (/collaborators\/alice\/permission/.test(key)) return success('{"permission":"write"}');
    const single = key.match(/\/pulls\/(\d+)(?:\s|$)/);
    if (single) {
      return success(
        `HTTP/2 200\r\n\r\n${JSON.stringify(pullJson(world.pulls.get(Number(single[1]))))}`,
      );
    }
    const changed = key.match(/\/pulls\/(\d+)\/files\?/);
    if (changed) {
      const files = Object.entries(world.pulls.get(Number(changed[1])).files);
      return success(
        JSON.stringify(
          files.map(([filename, text]) => ({
            filename,
            status: text === null ? 'removed' : 'added',
          })),
        ),
      );
    }
    if (/\/pulls\?/.test(key)) {
      const state = key.match(/state=(\w+)/)?.[1] ?? 'open';
      const listed = [...world.pulls.values()].filter(
        (pull) => state === 'all' || pull.state === state,
      );
      return success(JSON.stringify(listed.map(pullJson)));
    }
    if (args.at(-1) === 'user') return success('{"login":"runner"}');
    return { status: 1, stdout: '', stderr: `unhandled gh ${key}` };
  };
  const real = createProcessRunner();
  world.runner = async (call) => {
    if (call.executable === 'gh') return gh(call);
    const network = call.args.findIndex((arg) => arg === 'fetch' || arg === 'ls-remote');
    if (network === -1) return real(call);
    const args = [...call.args];
    args.splice(network, 0, '-c', `url.${bare}.insteadOf=https://github.com/acme/widgets.git`);
    return real({ ...call, args });
  };

  const { issue } = world;
  const issueOf = ({ number }) => world.issues.get(number);
  let nextComment = 100;
  const mutations = {
    'issue-comment': ({ number, payload }) => {
      const comment = {
        id: (nextComment += 1),
        body: payload.body,
        author: { login: world.login },
      };
      issueOf({ number }).comments.push(comment);
      return comment;
    },
    'issue-comment-update': ({ number, commentId, expectedBodyHash, payload }) => {
      const comment = issueOf({ number }).comments.find((entry) => entry.id === commentId);
      assert.equal(expectedBodyHash, bodyHash(comment.body));
      assert.equal(comment.author.login, world.login, 'only the own comment is ever updated');
      comment.body = payload.body;
      return comment;
    },
    'label-create': () => ({ created: true }),
    'issue-label-add': ({ number, payload }) => issueOf({ number }).labels.push(...payload.labels),
    'issue-label-remove': ({ number, payload }) => {
      const labelled = issueOf({ number });
      labelled.labels = labelled.labels.filter((label) => label !== payload.label);
      return {};
    },
    'issue-close': (input) => Object.assign(issueOf(input), { state: 'closed' }),
  };
  const reads = {
    'repository-resolve': () => ({
      host: 'github.com',
      provider: world.provider ?? 'github',
      slug: 'acme/widgets',
    }),
    'repository-base-read': () => ({ defaultBranch: 'main' }),
    'viewer-read': () => ({ login: world.login }),
    'issue-read': (input) => {
      const { number, state, labels, stateReason } = issueOf(input);
      return { number, state, labels: [...labels], ...(stateReason ? { stateReason } : {}) };
    },
    'issue-comments-read': (input) => structuredClone(issueOf(input).comments),
    'issue-list': ({ state, labels }) =>
      [...world.issues.values()].filter(
        (entry) =>
          (state === 'all' || entry.state === state) &&
          // A forge that ignores an unknown label filter lists every issue.
          (world.ignoresFilter || (labels ?? []).every((label) => entry.labels.includes(label))),
      ),
    'pr-merged-plan-evidence': ({ number, issues }) => ({
      outcome: 'evaluated',
      pullRequest: {
        number,
        base: world.pulls.get(number).base,
        mergeCommit: world.pulls.get(number).mergeCommit ?? null,
      },
      issues: [{ number: issues[0], plans: [] }],
      // The plans of these fixtures record no test results, which is no reason to keep an issue open.
      rejected: (world.evidence.get(number) ?? []).map((path) => ({
        path,
        reason: 'no-test-results',
      })),
      truncated: [],
    }),
  };
  world.tracker = async (operation, input, options) => {
    world.trackerCalls.push(operation);
    const mutation = mutations[operation];
    if (mutation) {
      assert.equal(options.apply, true, `${operation} is applied, never previewed`);
      world.writes.push(operation);
    }
    const mode = world.fail(operation, input);
    // `lost` is a write the forge took although the call reported a failure.
    if (mode === 'lost') mutation(input);
    if (mode) return { ok: false, error: { code: 'COMMAND_FAILED' } };
    const evidence = operation === 'pr-merged-plan-evidence' && world.realEvidence;
    if (operation === 'pr-list' || operation === 'pr-read' || evidence) {
      return realTracker(operation, input, options);
    }
    assert.ok(mutation ?? reads[operation], operation);
    return { ok: true, data: { result: (mutation ?? reads[operation])(input) ?? {} } };
  };
  world.call = async (operation, entry = {}, overrides = {}) => {
    world.trackerCalls.length = 0;
    world.writes.length = 0;
    return executeOperation(
      operation,
      {
        cwd: repo,
        planDir: 'docs/plan',
        baseBranch: 'develop',
        entries: [{ reference: ISSUE, ...entry }],
        ...overrides,
      },
      { runner: world.runner, tracker: world.tracker },
    );
  };
  world.apply = async (event, operation = 'apply') => {
    const envelope = await world.call(operation, event === undefined ? {} : { event });
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data.results[0];
  };
  world.status = () =>
    issue.comments.filter((comment) => comment.body.startsWith(STATUS_MARKER_LINE));
  world.record = () => parseRecord(world.status()[0].body, ISSUE).record;
  return world;
}

// Publishes the plan in its pull request and mirrors it.
async function published(t, options) {
  const world = createWorld(t, options);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  const result = await world.apply();
  assert.equal(result.outcome, 'applied', JSON.stringify(result));
  return world;
}

// ---------------------------------------------------------------------------------------------

// Invariant: from publication to the close into a non-default branch the issue shows each state with
// the exact writes of its row, and a repeated call after each step writes nothing.
test('one plan runs through publication, approval, start, delivery and merge', async (t) => {
  const world = createWorld(t);
  const step = async (event, writes, labels) => {
    const preview = await world.apply(event, 'plan');
    assert.deepEqual(world.writes, [], 'plan never writes');
    assert.deepEqual(
      preview.writes.map((write) => write.operation),
      writes,
    );
    const result = await world.apply(event);
    assert.equal(result.outcome, 'applied', JSON.stringify(result));
    assert.deepEqual(world.writes, writes);
    assert.deepEqual([...world.issue.labels].sort(), [...labels].sort());
    assert.equal((await world.apply(event)).outcome, 'unchanged');
    assert.deepEqual(world.writes, []);
    assert.equal(world.status().length, 1);
  };
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  await step(
    undefined,
    ['issue-comment', 'label-create', 'issue-label-add', 'issue-comment-update'],
    ['bug', 'planned'],
  );
  world.approve(9);
  await step(
    undefined,
    ['issue-comment-update', 'label-create', 'issue-label-add', 'issue-comment-update'],
    ['bug', 'planned', 'approved'],
  );
  // The plan pull request is merged; the real `verify` still finds its approval through `pr-list`.
  world.merge(9, { [PLAN]: planText() });
  assert.equal((await world.apply()).plans[0].approval, 'approved');
  await step(
    { type: 'started', plan: PLAN, branch: 'fix/sort' },
    ['issue-comment-update', 'label-create', 'issue-label-add', 'issue-comment-update'],
    ['bug', 'planned', 'approved', 'in-progress'],
  );
  assert.match(world.status()[0].body, /in progress on \[`fix\/sort`\]/);
  const delivered = { [PLAN]: null, [archived(PLAN)]: implemented() };
  world.pull(20, { files: delivered });
  await step(
    { type: 'delivery', plan: PLAN, pullRequest: 20 },
    ['issue-comment-update'],
    ['bug', 'planned', 'approved', 'in-progress'],
  );
  world.merge(20, delivered, [archived(PLAN)]);
  await step(
    { type: 'merged', pullRequest: 20 },
    ['issue-comment', 'issue-close', 'issue-label-remove', 'issue-comment-update'],
    ['bug', 'planned', 'approved'],
  );
  assert.equal(world.issue.state, 'closed');
  assert.ok(
    world.issue.comments.some((comment) => /^Closed as implemented: \[#20\]/.test(comment.body)),
  );
  const { plans } = world.record();
  assert.deepEqual([plans[0].state, plans[0].delivery], ['implemented', 20]);
  assert.doesNotMatch(world.status()[0].body, /approve-intent|Sort the names/);
  assert.ok(!world.status()[0].body.includes(DIGEST));

  // Reopened by a person: the settled merge never closes it again, the next plan's merge does.
  world.issue.state = 'open';
  assert.equal((await world.apply()).outcome, 'unchanged');
  world.target({ [SECOND]: planText() });
  await world.apply();
  assert.equal(world.issue.state, 'open');
  const again = { [SECOND]: null, [archived(SECOND)]: implemented() };
  world.pull(30, { files: again });
  world.merge(30, again, [archived(SECOND)]);
  const closed = await world.apply({ type: 'merged', pullRequest: 30 });
  assert.deepEqual([closed.close, world.issue.state], [30, 'closed']);
});

test('a second open plan keeps the issue open with a note until it is delivered too', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText(), [SECOND]: planText() });
  await world.apply();
  const delivered = { [PLAN]: null, [archived(PLAN)]: implemented() };
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const result = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual(result.note, { pullRequest: 20, reason: 'other-plan-open' });
  assert.equal(world.issue.state, 'open');
  assert.equal((await world.apply()).outcome, 'unchanged');
});

test('a changed approval view voids the approval', async (t) => {
  const world = await published(t);
  world.approve(9);
  await world.apply();
  assert.ok(world.issue.labels.includes('approved'));
  world.pull(9, {
    marker: PLAN,
    files: { [PLAN]: planText({ view: VIEW.replace('R-1', 'R-2') }) },
  });
  const result = await world.apply();
  assert.deepEqual(world.writes, ['issue-label-remove', 'issue-comment-update']);
  assert.equal(result.plans[0].approval, 'stale');
  assert.match(world.status()[0].body, /approval void/);
});

// Invariant: a receipt is this machine's evidence. Two machines must mirror the same state, so an
// approved receipt never sets the label.
test('a local approval receipt is never mirrored', async (t) => {
  const world = createWorld(t);
  mkdirSync(join(world.repo, 'docs/plan'), { recursive: true });
  writeFileSync(join(world.repo, PLAN), planText());
  const written = await approvalOperation(
    'receipt-write',
    {
      cwd: world.repo,
      kind: 'plan',
      artifactDir: 'docs/plan',
      file: PLAN,
      runState: 'interactive',
      invocation: 'top-level',
      confirmedDigest: DIGEST,
    },
    { runner: world.runner },
  );
  assert.equal(written.ok, true, JSON.stringify(written.error));
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  const result = await world.apply();
  assert.equal(result.plans[0].approval, 'absent');
  assert.deepEqual(world.issue.labels, ['bug', 'planned']);
});

test('a closed plan pull request and a deleted target plan both count as discarded', async (t) => {
  const closed = await published(t);
  closed.close(9);
  assert.equal((await closed.apply()).plans[0].state, 'discarded');
  assert.deepEqual(closed.writes, ['issue-label-remove', 'issue-comment-update']);
  assert.deepEqual(closed.issue.labels, ['bug']);

  const deleted = createWorld(t);
  deleted.target({ [PLAN]: planText() });
  await deleted.apply();
  deleted.target({ [PLAN]: null });
  assert.equal((await deleted.apply()).plans[0].state, 'discarded');
  assert.deepEqual(deleted.issue.labels, ['bug']);
});

test('a local draft and a foreign plan pull request write nothing', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, sameRepository: false, files: { [PLAN]: planText() } });
  for (const event of [
    { type: 'started', plan: PLAN, branch: 'fix/sort' },
    { type: 'delivery', plan: PLAN, pullRequest: 9 },
  ]) {
    const result = await world.apply(event);
    assert.deepEqual([result.outcome, world.writes], ['unchanged', []]);
    assert.equal(result.reports[0].code, 'plan-not-published');
  }
});

test('a delivery pull request that publishes first yields one comment linking its plan', async (t) => {
  const world = createWorld(t);
  world.pull(20, { files: { [archived(PLAN)]: implemented() } });
  await world.apply({ type: 'delivery', plan: PLAN, pullRequest: 20 });
  assert.deepEqual(world.writes, ['issue-comment']);
  assert.ok(world.status()[0].body.includes(`/blob/branch-20/${archived(PLAN)}`));
});

// ---------------------------------------------------------------------------------------------
// Failures

// Invariant: whichever single write fails, the retry ends with one status comment and the same
// labels, ownership and state as a run without the failure, and a third run writes nothing.
test('a retry after any failed write converges to the same issue', async (t) => {
  const reference = await published(t);
  const expected = { labels: reference.issue.labels, record: reference.record() };
  for (const operation of ['issue-comment', 'label-create', 'issue-label-add']) {
    for (const mode of [true, 'lost']) {
      const world = createWorld(t);
      world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
      world.fail = (name) => name === operation && mode;
      const first = await world.apply();
      const taken = mode === 'lost' && operation !== 'label-create';
      assert.equal(first.outcome, taken ? 'applied' : 'partial', `${operation} ${mode}`);
      if (!taken && operation !== 'issue-comment') {
        assert.deepEqual(world.record().owned, {}, 'a failed add is not claimed');
        assert.equal(world.record().failure.operation, operation);
      }
      if (!taken && operation === 'issue-comment') {
        assert.deepEqual(world.issue.labels, ['bug'], 'no unrecorded label');
        assert.equal(first.notAttempted.length, 1);
      }
      world.fail = () => false;
      await world.apply();
      assert.equal(world.status().length, 1);
      assert.deepEqual({ labels: world.issue.labels, record: world.record() }, expected);
      assert.equal((await world.apply()).outcome, 'unchanged');
    }
  }
});

// What an issue shows after a run, apart from the IDs a forge assigns.
function snapshot(world) {
  const { failure, ...record } = world.record();
  return {
    labels: [...world.issue.labels].sort(),
    state: world.issue.state,
    statusComments: world.status().length,
    reasons: world.issue.comments.filter((comment) => /^Closed as implemented/.test(comment.body))
      .length,
    record,
    failure,
  };
}

const startPlan = { type: 'started', plan: PLAN, branch: 'fix/sort' };
const delivered = { [PLAN]: null, [archived(PLAN)]: implemented() };
// Each scenario brings a world to the point before one transition and names the call that makes it.
const TRANSITIONS = {
  approval: {
    prepare: async (world) => {
      world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
      await world.apply();
      world.approve(9);
    },
  },
  voided: {
    prepare: async (world) => {
      world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
      world.approve(9);
      await world.apply();
      world.pull(9, {
        marker: PLAN,
        files: { [PLAN]: planText({ view: VIEW.replace('R-1', 'R-2') }) },
      });
    },
  },
  start: {
    event: startPlan,
    prepare: async (world) => {
      world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
      world.approve(9);
      await world.apply();
      world.merge(9, { [PLAN]: planText() });
    },
  },
  remap: {
    prepare: async (world) => {
      world.target({ [PLAN]: planText() });
      await world.apply(startPlan);
      world.configure({
        'tracker.labels.planned': 'Plan ready',
        'tracker.labels.inProgress': 'Doing',
      });
    },
  },
  discard: {
    prepare: async (world) => {
      world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
      world.approve(9);
      await world.apply();
      world.close(9);
    },
  },
  close: {
    event: { type: 'merged', pullRequest: 20 },
    prepare: async (world) => {
      world.target({ [PLAN]: planText() });
      await world.apply(startPlan);
      world.pull(20, { files: delivered });
      world.merge(20, delivered, [archived(PLAN)]);
    },
  },
};

const COMMENTS_READ = 'issue-comments-read';
const nthCalls = (calls) => calls.map((operation, index) => ({ operation, nth: index + 1 }));

// Invariant: whichever single write of a transition fails, whether the forge took it or not, the
// retry ends on exactly the issue a run without the failure produced: the same labels, state,
// ownership and records, one status comment, one closing reason, and a clean failure field.
test('a retry after any single failed write of any transition converges', async (t) => {
  for (const [name, { prepare, event }] of Object.entries(TRANSITIONS)) {
    const reference = createWorld(t);
    await prepare(reference);
    assert.equal((await reference.apply(event)).outcome, 'applied', name);
    const writes = [...reference.writes];
    const commentReads = reference.trackerCalls.filter((called) => called === COMMENTS_READ);
    const operations = [...new Set(writes)];
    assert.ok(operations.length >= 2, `${name}: ${operations.join()}`);
    assert.equal((await reference.apply(event)).outcome, 'unchanged', name);
    const expected = snapshot(reference);
    assert.equal(expected.failure, null, name);

    // Every call of an operation, and then each single one while the others succeed. Only the comment
    // update is repeated within a run, so for another operation with one call both are the same.
    const failures = [
      ...operations.flatMap((operation) => {
        const single = nthCalls(writes.filter((called) => called === operation));
        const distinct = single.length > 1 || operation === 'issue-comment-update';
        return [{ operation, nth: null }, ...(distinct ? single : [])];
      }),
      ...nthCalls(commentReads),
    ];
    for (const { operation, nth } of failures) {
      for (const mode of operation === COMMENTS_READ ? [true] : [true, 'lost']) {
        const label = `${name} ${operation} ${nth ?? 'every'} ${mode}`;
        const world = createWorld(t);
        await prepare(world);
        let calls = 0;
        world.fail = (called) =>
          called === operation && ((calls += 1) === nth || nth === null) && mode;
        const first = await world.apply(event);
        assert.ok(['applied', 'partial', 'blocked'].includes(first.outcome), label);
        world.fail = () => false;
        await world.apply(event);
        assert.deepEqual(snapshot(world), expected, label);
        assert.equal((await world.apply(event)).outcome, 'unchanged', label);
      }
    }
  }
});

// Invariant: the confirming update is tried twice within a run. When both fail, no later run can tell
// the added label from a person's, so the report says at once that it stays unowned.
test('an added label whose claim cannot be confirmed twice is reported as unowned', async (t) => {
  for (const operation of [COMMENTS_READ, 'issue-comment-update']) {
    for (const times of [1, 2]) {
      const label = `${operation} ${times}`;
      const world = createWorld(t);
      world.target({ [PLAN]: planText() });
      let added = false;
      let failures = 0;
      world.fail = (called) => {
        added ||= called === 'issue-label-add';
        return added && called === operation && (failures += 1) <= times;
      };
      const result = await world.apply();
      const lost = times === 2;
      assert.equal(result.outcome, lost ? 'partial' : 'applied', label);
      assert.equal(result.failed.length, lost ? 1 : 0, label);
      assert.deepEqual(
        result.reports,
        lost ? [{ code: 'label-unowned', role: 'planned', label: 'planned' }] : [],
        label,
      );
      assert.deepEqual(world.record().pending, lost ? ['planned'] : [], label);
      assert.ok(world.issue.labels.includes('planned'), label);
    }
  }
});

// Invariant: after a changed role mapping a role never has two labels of which one lost its owner: the
// new one comes only once the old one is gone.
test('a failed removal after a changed role mapping keeps the old label and its claim', async (t) => {
  const world = createWorld(t);
  await TRANSITIONS.remap.prepare(world);
  world.fail = (name) => name === 'issue-label-remove';
  const first = await world.apply();
  assert.deepEqual([...world.issue.labels].sort(), ['bug', 'in-progress', 'planned']);
  assert.deepEqual(world.record().owned, { planned: 'planned', inProgress: 'in-progress' });
  assert.deepEqual(world.record().pending, []);
  assert.deepEqual(first.notAttempted, [
    { operation: 'issue-label-add', role: 'planned', reason: 'label-remove-failed' },
    { operation: 'issue-label-add', role: 'inProgress', reason: 'label-remove-failed' },
  ]);
  world.fail = () => false;
  await world.apply();
  assert.deepEqual([...world.issue.labels].sort(), ['Doing', 'Plan ready', 'bug']);
  assert.deepEqual(world.record().owned, { planned: 'Plan ready', inProgress: 'Doing' });
});

// Invariant: only a confirmed claim proves that a label was on the issue. A label that was announced
// but never written is added by the next run, not taken for one a person removed.
test('an in-progress label announced but never added is added by the next run', async (t) => {
  const interrupted = {
    'the add and both correcting updates fail': (world) => {
      let updates = 0;
      world.fail = (name) =>
        name === 'issue-label-add' || (name === 'issue-comment-update' && (updates += 1) >= 2);
    },
    'the run dies after the comment': (world) => {
      world.fail = (name) => {
        if (name === 'label-create') throw new Error('killed');
        return false;
      };
    },
  };
  for (const [name, breakOff] of Object.entries(interrupted)) {
    const world = createWorld(t);
    world.target({ [PLAN]: planText() });
    await world.apply();
    breakOff(world);
    await world.call('apply', { event: startPlan });
    assert.deepEqual(world.record().pending, ['inProgress'], name);
    assert.deepEqual(world.issue.labels, ['bug', 'planned'], name);
    world.fail = () => false;
    // `cleanup` sends no event, so the announced start alone brings the label back.
    assert.equal((await world.apply()).outcome, 'applied', name);
    assert.deepEqual(world.issue.labels, ['bug', 'planned', 'in-progress'], name);
    assert.deepEqual(
      [world.record().owned, world.record().pending],
      [{ planned: 'planned', inProgress: 'in-progress' }, []],
      name,
    );
    assert.equal((await world.apply()).outcome, 'unchanged', name);

    // The claim is confirmed now, so a person who takes the label off ends the shown run.
    world.issue.labels = ['bug', 'planned'];
    await world.apply();
    assert.deepEqual(world.issue.labels, ['bug', 'planned'], name);
    assert.equal(world.record().plans[0].started, false, name);
  }
});

// Invariant: after an interrupted add nothing tells the mirror's label from a person's, so it is never
// owned and never removed; the unknown ownership is reported once.
test('a label found under an unconfirmed claim counts as a person’s', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.fail = (name) => {
    if (name === 'label-create') throw new Error('killed');
    return false;
  };
  await world.call('apply', { event: startPlan });
  world.fail = () => false;
  world.issue.labels.push('in-progress');
  const result = await world.apply();
  assert.deepEqual(result.reports, [
    { code: 'label-ownership-unknown', role: 'inProgress', label: 'in-progress' },
  ]);
  assert.deepEqual(world.record().owned, { planned: 'planned' });
  const settled = await world.apply();
  assert.deepEqual([settled.outcome, settled.reports], ['unchanged', []]);
  world.target({ [PLAN]: null });
  await world.apply();
  assert.deepEqual(world.issue.labels, ['bug', 'in-progress']);
});

// Invariant: a recorded failed close stays recorded until the issue is closed. Forgejo states no
// reopening, so it is the only proof that repeating the close overrides nobody.
test('a failed read before the retried close keeps the recorded close failure', async (t) => {
  const world = createWorld(t);
  world.provider = 'forgejo';
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const event = { type: 'merged', pullRequest: 20 };
  world.fail = (name) => name === 'issue-close';
  await world.apply(event);
  assert.equal(world.record().failure.operation, 'issue-close');
  let reads = 0;
  world.fail = (name) => name === 'issue-read' && (reads += 1) === 2;
  const second = await world.apply(event);
  assert.deepEqual(second.failed, [{ operation: 'issue-read', code: 'COMMAND_FAILED' }]);
  assert.equal(world.record().failure.operation, 'issue-close');
  world.fail = () => false;
  const third = await world.apply(event);
  assert.deepEqual([third.close, world.issue.state], [20, 'closed'], JSON.stringify(third));
  assert.equal(world.record().failure, null);
});

// Invariant: ownership is only ever claimed for a label the record knows was added. When a label add
// reported a failure and its effect cannot be read back, the label stays on the issue unclaimed, so
// it is never added twice and never removed later; the claim errs towards keeping a label.
test('an add whose effect cannot be read back leaves the label unclaimed and never removes it', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  let added = false;
  world.fail = (operation) => {
    if (operation === 'issue-label-add') {
      added = true;
      return 'lost';
    }
    return added && operation === 'issue-read';
  };
  const first = await world.apply();
  assert.equal(first.outcome, 'partial');
  assert.ok(world.issue.labels.includes('planned'), 'the forge took the add');
  assert.deepEqual(world.record().owned, {});
  world.fail = () => false;
  const retry = await world.apply();
  assert.ok(!world.writes.includes('issue-label-add'), 'no second add');
  assert.equal(retry.outcome, 'applied');
  assert.deepEqual(world.record().owned, {});
  assert.equal(world.record().failure, null);
  world.close(9);
  await world.apply();
  assert.ok(world.issue.labels.includes('planned'), 'an unclaimed label is never removed');
  assert.equal((await world.apply()).outcome, 'unchanged');
});

test('a failed removal and a failed correction are reported and repaired by the next run', async (t) => {
  const world = await published(t);
  world.close(9);
  world.fail = (name) => name === 'issue-label-remove';
  const first = await world.apply();
  assert.deepEqual(first.failed, [
    { operation: 'issue-label-remove', target: 'planned', code: 'COMMAND_FAILED' },
  ]);
  assert.equal(world.record().owned.planned, 'planned');
  world.fail = () => false;
  await world.apply();
  assert.deepEqual([world.issue.labels, world.record().owned], [['bug'], {}]);

  const second = createWorld(t);
  second.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  second.fail = (name) => name === 'issue-label-add' || name === 'issue-comment-update';
  const result = await second.apply();
  assert.deepEqual(
    result.failed.map((entry) => entry.operation),
    ['issue-label-add', 'issue-comment-update'],
  );
  second.fail = () => false;
  await second.apply();
  assert.deepEqual(second.issue.labels, ['bug', 'planned']);
  assert.deepEqual(second.record().owned, { planned: 'planned' });
});

test('a failed close keeps the issue and its marker, and the retry posts no second reason', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply({ type: 'started', plan: PLAN });
  const delivered = { [PLAN]: null, [archived(PLAN)]: implemented() };
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  world.fail = (name) => name === 'issue-close';
  const first = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(first.outcome, 'partial');
  assert.ok(world.issue.labels.includes('in-progress'));
  assert.deepEqual(world.record().settled, []);
  world.fail = () => false;
  // Without the event: the recorded delivery is enough for `cleanup` to finish the close.
  assert.equal((await world.apply()).outcome, 'applied');
  assert.equal(world.issue.state, 'closed');
  assert.ok(!world.issue.labels.includes('in-progress'));
  assert.equal(world.issue.comments.length, 2);
  assert.equal((await world.apply()).outcome, 'unchanged');
});

test('an issue closed between the plan and the close gets no reason comment', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply();
  const delivered = { [PLAN]: null, [archived(PLAN)]: implemented() };
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  let reads = 0;
  world.fail = (name) => {
    if (name === 'issue-read' && (reads += 1) === 2) world.issue.state = 'closed';
    return false;
  };
  await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual(world.writes, ['issue-comment-update']);
  assert.deepEqual(world.record().settled, [20]);
});

// Invariant: a failed read is an unknown state, never an empty one.
test('every failed read blocks the issue without a write', async (t) => {
  const world = await published(t);
  for (const operation of [
    'repository-resolve',
    'viewer-read',
    'issue-read',
    'issue-comments-read',
    'pr-read',
    'pr-list',
  ]) {
    world.fail = (name) => name === operation;
    const result = await world.apply();
    assert.deepEqual([result.outcome, world.writes], ['blocked', []], operation);
    assert.equal(typeof result.blocker, 'string');
  }
  world.fail = () => false;
  const envelope = await world.call('apply', {}, { baseBranch: 'missing' });
  assert.equal(envelope.data.results[0].blocker, 'target-read-failed');
});

test('a comment by another login is never modified and blocks a second one', async (t) => {
  const world = await published(t);
  const before = structuredClone(world.issue.comments);
  world.login = 'other';
  world.close(9);
  const result = await world.apply();
  assert.deepEqual(world.writes, []);
  assert.deepEqual(world.issue.comments, before);
  assert.equal(result.reports.at(0).code, 'foreign-status-comment');
  assert.ok(world.issue.labels.includes('planned'));
});

// Invariant: a verification that could not be made states nothing. It neither sets nor voids an
// approval label, and it is reported; only a verdict of the forge moves the label.
test('a blocked verification keeps the label and sets none, and says why', async (t) => {
  const run = (world, verifyApproval) =>
    executeOperation(
      'apply',
      {
        cwd: world.repo,
        planDir: 'docs/plan',
        baseBranch: 'develop',
        entries: [{ reference: ISSUE }],
      },
      { runner: world.runner, tracker: world.tracker, verifyApproval },
    );
  const blocked = async () => ({ ok: false, error: { code: 'FORGE_READ_FAILED' } });
  const world = await published(t);
  world.approve(9);
  await world.apply();
  assert.deepEqual(world.issue.labels, ['bug', 'planned', 'approved']);
  world.writes.length = 0;
  const kept = (await run(world, blocked)).data.results[0];
  assert.deepEqual([kept.outcome, world.writes], ['unchanged', []]);
  assert.deepEqual(
    kept.reports.map(({ code, detail }) => [code, detail]),
    [['approval-blocked', 'FORGE_READ_FAILED']],
  );
  assert.deepEqual(world.issue.labels, ['bug', 'planned', 'approved']);

  // Without an earlier approval, a blocked verification sets none.
  const fresh = await published(t);
  fresh.approve(9);
  const first = (await run(fresh, blocked)).data.results[0];
  assert.equal(first.outcome, 'unchanged', JSON.stringify(first));
  assert.deepEqual(fresh.issue.labels, ['bug', 'planned']);
});

// Invariant: a plan name is data all the way from the forge: backticks, mentions, references and
// link syntax in it stay inside code spans, and the comment settles after one write.
test('a hostile plan file name stays inert through the whole mirror', async (t) => {
  const hostile = 'docs/plan/2026-12-08-x`@admin #1 [a](b) <i>.md';
  const world = createWorld(t);
  world.pull(9, { marker: hostile, files: { [hostile]: planText() } });
  const result = await world.apply();
  assert.equal(result.outcome, 'applied', JSON.stringify(result));
  const [status] = world.status();
  const prose = status.body
    .split('\n')[2]
    .replace(/`[^`]*`/g, '')
    .replace(/\]\([^)]*\)/g, ']');
  assert.doesNotMatch(prose, /@|<|#1|\[a\]/);
  assert.equal((await world.apply()).outcome, 'unchanged');
  assert.equal(world.status().length, 1);
});

// Invariant: the merge of a pull request closes the issue only through the plan it carried. A merge
// that carries no plan of the issue, and one into another branch than the target, close nothing.
test('a merge that carries no plan, or lands elsewhere, leaves the issue open', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.pull(40, { files: { 'src/other.txt': 'x\n' } });
  world.merge(40, { 'src/other.txt': 'x\n' });
  const unrelated = await world.apply({ type: 'merged', pullRequest: 40 });
  assert.equal(unrelated.close, null);
  assert.deepEqual(unrelated.note, { pullRequest: 40, reason: 'plan-not-implemented' });
  assert.equal(world.issue.state, 'open');
  assert.equal((await world.apply()).outcome, 'unchanged');

  // The plan reads `Implemented` on the pull request, which merged into another branch.
  world.pull(20, { files: delivered, base: 'release' });
  Object.assign(world.pulls.get(20), { state: 'closed', merged: true });
  world.evidence.set(20, [archived(PLAN)]);
  const elsewhere = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(elsewhere.close, null);
  assert.ok(elsewhere.reports.some((entry) => entry.code === 'merge-not-on-target'));
  assert.deepEqual([world.issue.state, world.writes.includes('issue-close')], ['open', false]);
});

// Invariant: another plan that still links the issue keeps it open, wherever that plan sits: on the
// target or only in an open plan pull request. A plan archived on the target does not count.
test('a second plan that is only in an open plan pull request keeps the issue open', async (t) => {
  const world = createWorld(t);
  const earlier = 'docs/plan/archive/2026-11-01-earlier.md';
  world.target({ [PLAN]: planText(), [earlier]: implemented() });
  world.pull(10, { marker: SECOND, files: { [SECOND]: planText() } });
  await world.apply();
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const kept = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual(kept.note, { pullRequest: 20, reason: 'other-plan-open' });
  assert.equal(world.issue.state, 'open');
  assert.deepEqual(
    kept.plans.map((entry) => [entry.path, entry.state]),
    [
      [PLAN, 'implemented'],
      [SECOND, 'open'],
    ],
  );
  // Once that pull request is closed unmerged, the delivered plan has settled the issue.
  world.close(10);
  const closed = await world.apply();
  assert.equal(closed.close, 20);
  assert.equal(world.issue.state, 'closed');
});

// ---------------------------------------------------------------------------------------------
// Configuration, hidden mode and external trackers

test('mapped role names come from the real configuration, and an unusable map stops the call', async (t) => {
  const world = await published(t, { config: { 'tracker.labels.planned': 'Plan ready' } });
  assert.deepEqual(world.issue.labels, ['bug', 'Plan ready']);
  const broken = createWorld(t, { config: { 'tracker.labels.planned': 'approved' } });
  const envelope = await broken.call('apply');
  assert.equal(envelope.error.code, 'CONFIGURATION_INVALID');
  assert.deepEqual(broken.trackerCalls, []);
  assert.equal(exitCodeFor(envelope), 1);
});

test('hidden mode, a local tracker and a reference of the other tracker call no tracker', async (t) => {
  for (const [options, reference, reason] of [
    [{ hidden: true }, ISSUE, 'hidden-mode'],
    [{ config: { 'tracker.mode': 'local' } }, ISSUE, 'no-tracker'],
    [{}, { externalIssue: 'ABC-7' }, 'reference-of-other-tracker'],
  ]) {
    const world = createWorld(t, options);
    const envelope = await world.call('apply', { reference });
    assert.deepEqual(envelope.data.results, [{ reference, outcome: 'skipped', reason }]);
    assert.deepEqual(world.trackerCalls, []);
  }
});

test('an external issue yields instructions and reaches no forge issue operation', async (t) => {
  const world = createWorld(t, {
    config: {
      'tracker.mode': 'external',
      'tracker.externalTool': 'linear',
      'tracker.externalStartedState': 'S1',
      'tracker.externalDoneState': 'D1',
    },
  });
  world.target({ [PLAN]: planText({ issue: '**External issue:** ABC-7' }) });
  const reference = { externalIssue: 'ABC-7' };
  const external = {
    login: 'bot',
    phase: 'unstarted',
    comments: [],
    capabilities: { commentCreate: true, commentUpdateById: true },
  };
  const run = async (entry) => {
    const envelope = await world.call('apply', { reference, ...entry });
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    return envelope.data.results[0];
  };
  const started = await run({ external, event: { type: 'started', plan: PLAN, branch: 'fix/x' } });
  assert.deepEqual(
    started.instructions.map((entry) => entry.action),
    ['set-state', 'comment-create'],
  );
  assert.equal(started.instructions[0].state, 'S1');
  const comments = [{ id: 'c1', body: started.instructions[1].body, author: { login: 'bot' } }];
  assert.equal(
    (await run({ external: { ...external, phase: 'started', comments } })).outcome,
    'unchanged',
  );
  const delivered = {
    [PLAN]: null,
    [archived(PLAN)]: implemented({ issue: '**External issue:** ABC-7' }),
  };
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const done = await run({
    external: { ...external, phase: 'started', comments },
    event: { type: 'merged', pullRequest: 20 },
  });
  assert.deepEqual(
    done.instructions.map((entry) => [entry.action, entry.state ?? entry.commentId]),
    [
      ['comment-update', 'c1'],
      ['set-state', 'D1'],
      ['comment-update', 'c1'],
    ],
  );
  assert.ok(!world.trackerCalls.some((name) => name.startsWith('issue-')));
});

// Invariant: the caller may pass the branch a pull request merged into; only the plan's declared
// target, else the configured one, else the repository default branch, is a delivery, so a merge into
// a stacked branch closes nothing.
test('a merge into another branch than the plan targets is skipped without a write', async (t) => {
  for (const { config, base, outcome } of [
    { config: {}, base: 'origin/release', outcome: 'skipped' },
    { config: { 'delivery.baseBranch': 'origin/main' }, base: null, outcome: 'skipped' },
    {
      config: { 'delivery.baseBranch': 'origin/main' },
      base: 'origin/develop',
      outcome: 'applied',
    },
    { config: { 'delivery.baseBranch': 'develop' }, base: null, outcome: 'applied' },
    { config: { 'delivery.baseBranch': null }, base: null, outcome: 'skipped' },
    { config: {}, base: 'two words', outcome: 'skipped' },
  ]) {
    const world = createWorld(t, { config });
    const delivered = { [archived(PLAN)]: implemented({ base }) };
    world.pull(20, { files: delivered });
    world.merge(20, delivered, [archived(PLAN)]);
    const result = await world.apply({ type: 'merged', pullRequest: 20 });
    const label = JSON.stringify({ config, base, result });
    assert.equal(result.outcome, outcome, label);
    if (outcome === 'applied') assert.equal(world.issue.state, 'closed', label);
    else {
      const named = base === null ? 'main' : base === 'two words' ? null : 'release';
      assert.deepEqual(
        result,
        {
          reference: ISSUE,
          outcome: 'skipped',
          reason: 'plan-targets-other-branch',
          planLinked: true,
          plan: PLAN,
          base: named,
        },
        label,
      );
      assert.deepEqual(world.writes, []);
    }
  }
});

test('without a configured base the repository default branch is the delivery target', async (t) => {
  const world = createWorld(t, { config: { 'delivery.baseBranch': null } });
  const files = { [archived(PLAN)]: implemented() };
  world.pull(20, { files, base: 'main' });
  world.merge(20, files, [archived(PLAN)]);
  const [result] = (
    await world.call(
      'apply',
      { event: { type: 'merged', pullRequest: 20 } },
      { baseBranch: 'main' },
    )
  ).data.results;
  assert.deepEqual([result.close, world.issue.state], [20, 'closed'], JSON.stringify(result));
});

// Invariant: a call for one branch neither discards a plan of another branch nor closes the issue
// over it, and calls for both branches settle on one comment.
test('an open plan of another target branch survives the call and blocks the close', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.target({ [PLAN]: null }, 'release');
  const text = { issue: '**Issue:** #12', base: 'origin/release' };
  world.pull(30, { files: { [archived(SECOND)]: implemented(text) }, base: 'release' });
  world.merge(30, { [archived(SECOND)]: implemented(text) }, [archived(SECOND)]);
  const entry = { event: { type: 'merged', pullRequest: 30 } };
  const release = { baseBranch: 'release' };
  const [result] = (await world.call('apply', entry, release)).data.results;
  assert.deepEqual(result.note, { pullRequest: 30, reason: 'other-plan-open' });
  assert.equal(world.issue.state, 'open');
  assert.ok(world.issue.labels.includes('planned'));
  assert.deepEqual(
    result.plans.map((plan) => [plan.path, plan.base, plan.state]),
    [
      [PLAN, 'develop', 'open'],
      [SECOND, 'release', 'implemented'],
    ],
  );
  assert.equal((await world.apply()).outcome, 'unchanged');
  const [again] = (await world.call('apply', {}, release)).data.results;
  assert.equal(again.outcome, 'unchanged');
});

// Invariant: where the merges of two target branches each keep the issue open, the calls for both
// branches settle on one note instead of replacing each other's for ever.
test('two target branches with a held merge each settle on one note', async (t) => {
  const world = createWorld(t);
  const third = 'docs/plan/2026-12-10-third.md';
  world.target({ [PLAN]: planText(), [third]: planText() });
  await world.apply();
  world.target({ [PLAN]: null, [third]: null }, 'release');
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const other = { [archived(SECOND)]: implemented({ base: 'origin/release' }) };
  world.pull(30, { files: other, base: 'release' });
  world.merge(30, other, [archived(SECOND)]);
  const release = { baseBranch: 'release' };
  await world.apply({ type: 'merged', pullRequest: 20 });
  const merged = { event: { type: 'merged', pullRequest: 30 } };
  const [second] = (await world.call('apply', merged, release)).data.results;
  assert.equal(second.plans.length, 3, JSON.stringify(second));
  for (const round of [1, 2]) {
    assert.equal((await world.apply()).outcome, 'unchanged', `develop ${round}`);
    const [result] = (await world.call('apply', {}, release)).data.results;
    assert.equal(result.outcome, 'unchanged', `release ${round}`);
  }
  assert.deepEqual(world.record().note, { pullRequest: 20, reason: 'other-plan-open' });
});

// Invariant: a note about another branch's merge stays although no recorded plan is open any more:
// an open revision holds the delivered plan, and the call for the discarded plan judges neither.
test('a note held by an open revision survives the call for a discarded plan of another branch', async (t) => {
  const world = createWorld(t);
  const base = 'origin/release';
  const release = { baseBranch: 'release' };
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.target({ [PLAN]: null, [SECOND]: planText({ base }) }, 'release');
  await world.call('apply', {}, release);
  world.target({ [SECOND]: null }, 'release');
  await world.call('apply', {}, release);
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  world.pull(21, { marker: PLAN, files: { [PLAN]: planText() } });
  const held = await world.apply({ type: 'merged', pullRequest: 20 });
  const note = { pullRequest: 20, reason: 'plan-revision-open' };
  assert.deepEqual(held.note, note, JSON.stringify(held));
  assert.deepEqual(
    held.plans.map((plan) => [plan.base, plan.state]),
    [
      ['develop', 'implemented'],
      ['release', 'discarded'],
    ],
  );
  for (const round of [1, 2]) {
    const [result] = (await world.call('apply', {}, release)).data.results;
    assert.equal(result.outcome, 'unchanged', `release ${round}`);
    assert.equal((await world.apply()).outcome, 'unchanged', `develop ${round}`);
  }
  assert.deepEqual(world.record().note, note);
});

// ---------------------------------------------------------------------------------------------
// Several issues in one call

const OTHER = { issue: 13 };
const otherPlan = { issue: '**Issue:** #13' };
const otherDelivery = { [SECOND]: null, [archived(SECOND)]: implemented(otherPlan) };

// Two issues whose plans are on the target, the second one mirrored and delivered by an open #20.
async function twoIssues(t) {
  const world = createWorld(t);
  world.addIssue(13);
  world.target({ [PLAN]: planText(), [SECOND]: planText(otherPlan) });
  world.pull(20, { files: otherDelivery });
  const entries = (event) => ({
    entries: [{ reference: ISSUE }, { reference: OTHER, ...(event ? { event } : {}) }],
  });
  const event = { type: 'delivery', plan: SECOND, pullRequest: 20 };
  await world.call('apply', {}, entries(event));
  world.both = async (next) => (await world.call('apply', {}, entries(next))).data.results;
  // Runs `change` when the call turns to the second issue, after the repository was read.
  world.meanwhile = (change) => {
    let pending = change;
    world.fail = (name, input) => {
      if (name === 'issue-read' && input.number === 13 && pending) {
        const run = pending;
        pending = null;
        run();
      }
      return false;
    };
  };
  return world;
}

// Invariant: a delivery that merges after the first issue's repository read is judged on a target
// that contains it, so its plan is never taken for discarded.
test('a merge during a call over several issues is read from a fresh target', async (t) => {
  const world = await twoIssues(t);
  world.meanwhile(() => world.merge(20, otherDelivery, [archived(SECOND)]));
  const [, second] = await world.both();
  assert.deepEqual([second.close, second.plans[0].state], [20, 'implemented']);
  assert.equal(world.issues.get(13).state, 'closed');
});

// Invariant: an issue is closed only on an inventory read for it, so a plan published while the call
// handled an earlier issue still keeps it open.
test('a plan published during the call keeps a later issue open', async (t) => {
  const world = await twoIssues(t);
  world.merge(20, otherDelivery, [archived(SECOND)]);
  const third = 'docs/plan/2026-12-10-third.md';
  world.meanwhile(() => world.target({ [third]: planText(otherPlan) }));
  const [, second] = await world.both();
  assert.deepEqual(second.note, { pullRequest: 20, reason: 'other-plan-open' });
  assert.equal(world.issues.get(13).state, 'open');
});

// Invariant: a merge the read target does not contain leaves the plan as recorded.
test('a merge commit that is no ancestor of the target leaves the plan unverified', async (t) => {
  const world = await published(t);
  world.merge(9, {});
  const elsewhere = world.target({ 'x.txt': 'x\n' }, 'side');
  world.pulls.get(9).mergeCommit = elsewhere;
  const result = await world.apply();
  assert.deepEqual([result.outcome, result.plans[0].state], ['unchanged', 'open']);
  assert.ok(result.reports.some((entry) => entry.code === 'plan-unreadable'));
  assert.ok(world.issue.labels.includes('planned'));
});

// Invariant: the plan pull requests are listed once per call and filtered in memory, however many
// issues and plans it covers.
test('a call over several issues lists the plan pull requests once', async (t) => {
  const world = await twoIssues(t);
  await world.both();
  // One listing of the open pull requests for the inventory, one of every plan pull request.
  assert.equal(world.trackerCalls.filter((name) => name === 'pr-list').length, 2);
});

// ---------------------------------------------------------------------------------------------
// People acting on the issue

// Invariant: a close that took effect is never repeated over a person who reopened the issue, also
// when the run could not record it.
test('an unrecorded close is not repeated after a person reopened the issue', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply(startPlan);
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  world.fail = (name) => name === 'issue-comment-update';
  await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(world.issue.state, 'closed');
  assert.deepEqual(world.record().settled, []);
  world.fail = () => false;
  Object.assign(world.issue, { state: 'open', stateReason: 'reopened' });
  const result = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(result.close, null);
  assert.ok(result.reports.some((entry) => entry.code === 'close-undecided'));
  assert.equal(world.issue.state, 'open');
});

// Invariant: an issue that was ever reopened is not closed by a merge the runner never recorded as a
// delivery; it is reported once as undecided and settled, so a later run whose record now holds that
// delivery leaves the issue open too.
test('a reopened issue stays open at a merge the runner never recorded', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply(startPlan);
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  Object.assign(world.issue, { state: 'open', stateReason: 'reopened' });
  const first = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(first.close, null);
  assert.ok(first.reports.some((entry) => entry.code === 'close-undecided'));
  assert.equal(world.issue.state, 'open');
  assert.deepEqual(world.record().settled, [20]);
  const again = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(again.close, null);
  assert.equal(world.issue.state, 'open');
});

test('a delivery closed unmerged takes the in-progress label off', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply(startPlan);
  world.pull(20, { files: delivered });
  await world.apply({ type: 'delivery', plan: PLAN, pullRequest: 20 });
  world.close(20);
  await world.apply();
  assert.deepEqual(world.issue.labels, ['bug', 'planned']);
  assert.equal((await world.apply()).outcome, 'unchanged');
});

// Invariant: a label a person set between the read and the add is theirs: it is neither added nor
// claimed, and so never removed.
test('a label a person adds during the call is not claimed', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  world.fail = (name) => {
    if (name === 'label-create') world.issue.labels.push('planned');
    return false;
  };
  const result = await world.apply();
  assert.ok(!world.writes.includes('issue-label-add'));
  assert.deepEqual(result.notAttempted, [
    { operation: 'issue-label-add', role: 'planned', reason: 'label-already-set' },
  ]);
  assert.deepEqual(world.record().owned, {});
  world.fail = () => false;
  world.close(9);
  await world.apply();
  assert.ok(world.issue.labels.includes('planned'));
});

// ---------------------------------------------------------------------------------------------
// Findings a caller has to see

// Invariant: a plan the sync cannot link is never dropped silently: the call names it, and at a
// close one that names the issue keeps it open.
test('unreadable and foreign plans are reported, and one naming the issue blocks the close', async (t) => {
  const world = createWorld(t);
  const broken = planText({ issue: '**Issue:** #12\n**Issue:** #13' });
  world.target({ [SECOND]: broken });
  world.pull(9, { marker: PLAN, sameRepository: false, files: { [PLAN]: planText() } });
  world.pull(20, { files: { [archived(PLAN)]: implemented() } });
  world.merge(20, { [archived(PLAN)]: implemented() }, [archived(PLAN)]);
  const { data } = await world.call('apply', { event: { type: 'merged', pullRequest: 20 } });
  assert.deepEqual(data.unreadable, [{ location: 'target', path: SECOND }]);
  assert.deepEqual(data.ignoredPullRequests, [9]);
  const [result] = data.results;
  assert.deepEqual(result.note, { pullRequest: 20, reason: 'other-plan-open' });
  assert.deepEqual(result.reports, [{ code: 'plan-header-unreadable', path: SECOND, named: true }]);
  assert.equal(world.issue.state, 'open');
});

// Invariant: the rejections this module reads as "still carried" are reasons the evidence read can
// return, and the real read closes an issue whose plan records no test results.
test('the merge evidence of the real tracker closes the issue', async (t) => {
  for (const reason of STILL_CARRIED) {
    assert.ok(MERGED_PLAN_REJECTION_REASONS.includes(reason), reason);
  }
  const world = createWorld(t);
  world.realEvidence = true;
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.pull(20, { files: delivered });
  world.merge(20, delivered);
  const result = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual([result.close, world.issue.state], [20, 'closed'], JSON.stringify(result));
});

// ---------------------------------------------------------------------------------------------
// Discovery

const discover = async (world, overrides = {}) => {
  world.trackerCalls.length = 0;
  world.writes.length = 0;
  return executeOperation(
    'discover',
    { cwd: world.repo, planDir: 'docs/plan', baseBranch: 'develop', ...overrides },
    { runner: world.runner, tracker: world.tracker },
  );
};

// Invariant: a reconciliation finds every issue whose mirror can be out of date, from the plans and
// from the runner's own records, and nothing else.
test('discovery finds linked plans and own status records, and goes quiet once settled', async (t) => {
  const world = createWorld(t);
  const groups = async () => {
    const { ok, data, error } = await discover(world);
    assert.equal(ok, true, JSON.stringify(error));
    assert.deepEqual(world.writes, [], 'discovery never writes');
    return data.groups;
  };
  const here = [{ baseBranch: 'develop', entries: [{ reference: ISSUE }] }];
  assert.deepEqual(await groups(), []);
  world.issue.labels.push('planned');
  assert.deepEqual(await groups(), [], 'a label alone is no mirror of this runner');
  world.issue.labels = ['bug'];
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  assert.deepEqual(await groups(), here, 'an unmirrored plan pull request is visited');
  await world.apply();
  // Discarded: only the own record and its label still name the issue.
  world.close(9);
  assert.deepEqual(await groups(), here);
  const result = await executeOperation(
    'apply',
    { cwd: world.repo, planDir: 'docs/plan', ...here[0] },
    { runner: world.runner, tracker: world.tracker },
  );
  assert.equal(result.data.results[0].plans[0].state, 'discarded');
  assert.deepEqual(await groups(), []);
});

test('discovery keeps visiting a closed issue until its running marker is gone', async (t) => {
  const world = await published(t);
  await world.apply({ type: 'started', plan: PLAN });
  world.close(9);
  world.issue.state = 'closed';
  assert.equal((await discover(world)).data.groups.length, 1);
  await world.apply();
  assert.deepEqual((await discover(world)).data.groups, []);
});

test('discovery groups a plan pull request by its own base branch', async (t) => {
  const world = createWorld(t);
  const files = { [PLAN]: planText({ base: 'origin/release' }) };
  world.pull(9, { marker: PLAN, files, base: 'release' });
  // A stacked pull request says nothing about the target: without a header that is the default.
  world.pull(10, { marker: SECOND, files: { [SECOND]: planText() }, base: 'feature/x' });
  const { data } = await discover(world);
  assert.deepEqual(
    new Set(data.groups.map((group) => group.baseBranch)),
    new Set(['release', 'develop']),
  );
  for (const group of data.groups) assert.deepEqual(group.entries, [{ reference: ISSUE }]);

  const unconfigured = createWorld(t, { config: { 'delivery.baseBranch': null } });
  unconfigured.pull(9, { marker: PLAN, files: { [PLAN]: planText() }, base: 'feature/x' });
  assert.deepEqual((await discover(unconfigured)).data.groups, [
    { baseBranch: 'main', entries: [{ reference: ISSUE }] },
  ]);
});

// Invariant: a forge that ignores a label filter never makes every issue a candidate, so comments
// are read only of issues that carry a mirrored label.
// Invariant: the runner's own status record finds an issue whatever its labels and state are, so a
// renamed or removed label, or a closed issue left with a stale mirror, is still reconciled.
test('discovery finds a recorded issue independently of its labels and state', async (t) => {
  const world = await published(t);
  world.close(9);
  world.issue.labels = ['bug'];
  world.issue.state = 'closed';
  const { data } = await discover(world);
  assert.deepEqual(data.groups, [{ baseBranch: 'develop', entries: [{ reference: ISSUE }] }]);
  assert.ok(world.trackerCalls.includes('issue-comments-read'));
});

// Invariant: a delivery whose pull request carries no plan marker is found, whether or not its first
// status comment ever persisted, and goes quiet once its merge is settled.
test('discovery finds an unmarked delivery pull request with or without a record', async (t) => {
  const world = createWorld(t);
  const delivered = { [archived(PLAN)]: implemented() };
  world.pull(20, { files: delivered });
  await world.apply({ type: 'delivery', plan: PLAN, pullRequest: 20 });
  const here = [{ baseBranch: 'develop', entries: [{ reference: ISSUE }] }];
  // The record names an implemented plan whose delivery is open: no label, no marker.
  assert.deepEqual(world.record().owned, {});
  assert.deepEqual((await discover(world)).data.groups, here);
  world.merge(20, delivered, [archived(PLAN)]);
  assert.equal((await discover(world)).data.groups.length, 1);
  await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual((await discover(world)).data.groups, []);

  // No record at all: the merged delivery alone leads to the issue, as a `merged` event.
  const unrecorded = createWorld(t);
  unrecorded.pull(20, { files: delivered });
  unrecorded.merge(20, delivered, [archived(PLAN)]);
  const { data } = await discover(unrecorded);
  assert.deepEqual(data.groups, [
    {
      baseBranch: 'develop',
      entries: [{ reference: ISSUE, event: { type: 'merged', pullRequest: 20 } }],
    },
  ]);
  assert.equal(data.unreadDeliveries, 0);
  const result = await unrecorded.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(result.close, 20, JSON.stringify(result));
});

// Invariant: one discovery reads a bounded number of issues, says so, and its cursor reaches the rest
// exactly once.
test('a truncated discovery continues at its cursor', async (t) => {
  const world = await published(t);
  world.close(9);
  for (let number = 200; number < 300; number += 1) world.addIssue(number).labels.push('planned');
  const [status] = world.status();
  world.issues.get(299).comments.push({
    id: 900,
    body: status.body.replace('{"issue":12}', '{"issue":299}'),
    author: { login: 'runner' },
  });
  const commentReads = () =>
    world.trackerCalls.filter((name) => name === 'issue-comments-read').length;
  const first = (await discover(world)).data;
  assert.deepEqual(first.groups, [{ baseBranch: 'develop', entries: [{ reference: ISSUE }] }]);
  assert.deepEqual([first.truncated, first.cursor, commentReads()], [true, 298, 100]);
  const rest = (await discover(world, { cursor: first.cursor })).data;
  assert.deepEqual(rest.groups, [
    { baseBranch: 'develop', entries: [{ reference: { issue: 299 } }] },
  ]);
  assert.deepEqual([rest.truncated, rest.cursor, commentReads()], [false, null, 1]);
  assert.equal((await discover(world, { cursor: 'x' })).error.code, 'INVALID_INPUT');
});

// Invariant: the first page returns every issue with an open plan, so a later page never repeats one
// that also carries a label and a status record.
test('a continued discovery repeats no issue the first page returned for its open plan', async (t) => {
  const world = await published(t);
  for (let number = 200; number <= 300; number += 1) world.addIssue(number).labels.push('planned');
  world.target({ [SECOND]: planText({ issue: '**Issue:** #300' }) });
  world.issues.get(300).comments.push({
    id: 900,
    body: world.status()[0].body.replace('{"issue":12}', '{"issue":300}'),
    author: { login: 'runner' },
  });
  const first = (await discover(world)).data;
  assert.ok(first.groups[0].entries.some(({ reference }) => reference.issue === 300));
  assert.equal(first.truncated, true);
  const rest = (await discover(world, { cursor: first.cursor })).data;
  assert.deepEqual([rest.groups, rest.truncated], [[], false]);
});

test('a truncated external discovery continues at its cursor', async (t) => {
  const world = createWorld(t, {
    config: { 'tracker.mode': 'external', 'tracker.externalTool': 'linear' },
  });
  for (let number = 1; number <= 21; number += 1) {
    const file = `docs/plan/2026-12-08-plan-${number}.md`;
    const text = planText({ issue: `**External issue:** ABC-${number}` });
    world.pull(number, { marker: file, files: { [file]: text } });
    world.close(number);
  }
  const first = (await discover(world)).data;
  assert.equal(first.groups[0].entries.length, 20);
  assert.deepEqual([first.truncated, first.cursor], [true, 2]);
  const rest = (await discover(world, { cursor: 2 })).data;
  assert.deepEqual(rest.groups, [
    { baseBranch: 'develop', entries: [{ reference: { externalIssue: 'ABC-1' } }] },
  ]);
  assert.equal(rest.truncated, false);
});

test('a failed discovery read is blocked, and hidden mode reads no tracker', async (t) => {
  const world = await published(t);
  for (const failing of ['pr-list', 'viewer-read', 'issue-list']) {
    world.fail = (operation) => operation === failing;
    const { data } = await discover(world);
    assert.ok(data.blocker, failing);
    assert.deepEqual(data.groups, []);
  }
  const hidden = createWorld(t, { hidden: true });
  const { data } = await discover(hidden);
  assert.deepEqual([data.skipped, data.groups, hidden.trackerCalls], ['hidden-mode', [], []]);
});

test('discovery of an external tracker reads open plans and closed plan pull requests', async (t) => {
  const world = createWorld(t, {
    config: { 'tracker.mode': 'external', 'tracker.externalTool': 'linear' },
  });
  const issue = (id) => `**External issue:** ${id}`;
  world.target({ [PLAN]: planText({ issue: issue('ABC-7') }) });
  world.pull(9, { marker: SECOND, files: { [SECOND]: planText({ issue: issue('ABC-8') }) } });
  world.close(9);
  const { data } = await discover(world);
  assert.deepEqual(data.groups, [
    {
      baseBranch: 'develop',
      entries: [
        { reference: { externalIssue: 'ABC-7' } },
        { reference: { externalIssue: 'ABC-8' } },
      ],
    },
  ]);
  assert.ok(!world.trackerCalls.some((name) => name.startsWith('issue-')));
});

// ---------------------------------------------------------------------------------------------
// Input and CLI

test('an invalid call is refused before any read', async (t) => {
  const world = createWorld(t);
  for (const entry of [
    { reference: { issue: 0 } },
    { event: { type: 'published' } },
    { event: { type: 'started', plan: '../x.md' } },
    { event: { type: 'started', plan: PLAN, branch: 'a b' } },
    { event: { type: 'merged' } },
    { event: { type: 'merged', pullRequest: 3, plan: PLAN } },
    { external: { login: 'x', phase: 'started' } },
    { extra: true },
    // Callers hand over a plan as its path alone, never its text or an approval digest.
    { planText: 'x' },
    { event: { type: 'started', plan: PLAN, digest: DIGEST } },
  ]) {
    const envelope = await world.call('apply', entry);
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(entry));
    assert.deepEqual(world.trackerCalls, []);
  }
  const twice = await world.call(
    'plan',
    {},
    { entries: [{ reference: ISSUE }, { reference: ISSUE }] },
  );
  assert.equal(twice.error.code, 'INVALID_INPUT');
});

test('the CLI writes one envelope line and its exit code', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  const run = async (argv, input) => {
    const out = { text: '', code: 0 };
    await main(argv, {
      input,
      stdout: { write: (text) => (out.text += text) },
      stderr: { write: () => {} },
      setExitCode: (code) => (out.code = code),
      runner: world.runner,
      deps: { tracker: world.tracker },
    });
    assert.equal(out.text.split('\n').length, 2);
    return { envelope: JSON.parse(out.text), code: out.code };
  };
  const input = {
    cwd: world.repo,
    planDir: 'docs/plan',
    baseBranch: 'develop',
    entries: [{ reference: ISSUE }],
  };
  const planned = await run(['plan'], input);
  assert.deepEqual([planned.code, planned.envelope.data.results[0].outcome], [0, 'planned']);
  assert.deepEqual(world.writes, []);
  assert.equal((await run(['status'], input)).code, 2);
  assert.equal((await run(['plan', '--apply'], input)).code, 2);
});
