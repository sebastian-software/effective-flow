import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';

import { STATUS_MARKER_LINE, parseRecord } from '../src/scripts/issue-state-sync-core.mjs';
import {
  STILL_CARRIED,
  executeOperation,
  exitCodeFor,
} from '../src/scripts/issue-state-sync-forge-core.mjs';
import { storedEntries } from '../src/scripts/issue-state-sync-mark-core.mjs';
import { readMerge } from '../src/scripts/issue-state-sync-session-core.mjs';
import { main } from '../src/scripts/issue-state-sync.mjs';
import {
  approvalDigest,
  executeOperation as approvalOperation,
} from '../src/scripts/plan-approval-core.mjs';
import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';
import { forgeAttemptStore } from '../src/scripts/requirement-deltas-forge-attempt-core.mjs';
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
  const commit = (files, message = 'docs: change') => {
    for (const [file, text] of Object.entries(files)) {
      if (text === null) git(author, 'rm', '--quiet', '--', file);
      else {
        mkdirSync(dirname(join(author, file)), { recursive: true });
        writeFileSync(join(author, file), text);
        git(author, 'add', '--', file);
      }
    }
    git(author, 'commit', '--quiet', '--allow-empty', '-m', message);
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
    trackerInputs: [],
    writes: [],
  };
  world.issues = new Map([[12, world.issue]]);
  world.addIssue = (number) => {
    const added = { number, state: 'open', labels: [], comments: [] };
    world.issues.set(number, added);
    return added;
  };
  // Commits to a branch of `origin`; a new one starts from `develop`.
  world.target = (files, branch = 'develop', message = 'docs: change') => {
    const exists = git(author, 'branch', '--list', branch) !== '';
    git(author, 'checkout', '--quiet', ...(exists ? [branch] : ['-b', branch, 'develop']));
    const oid = commit(files, message);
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
    // A squash merge: its subject ends in the pull request number, as the forge writes it.
    const mergeCommit = world.target(files, pull.base, `docs: deliver (#${number})`);
    Object.assign(pull, { state: 'closed', merged: true, files, mergeCommit });
    world.evidence.set(number, plans);
  };
  // A merge commit: its subject is `Merge pull request #N from …` and its files arrive on the
  // second parent, so only the first-parent diff shows them.
  world.mergeCommit = (
    number,
    files,
    plans = [],
    message = `Merge pull request #${number} from acme/side-${number}`,
  ) => {
    const pull = world.pulls.get(number);
    git(author, 'checkout', '--quiet', 'develop');
    git(author, 'checkout', '--quiet', '-b', `side-${number}`, 'develop');
    commit(files);
    git(author, 'checkout', '--quiet', 'develop');
    git(author, 'merge', '--quiet', '--no-ff', '-m', message, `side-${number}`);
    git(author, 'push', '--quiet', bare, 'develop');
    const mergeCommit = git(author, 'rev-parse', 'HEAD');
    Object.assign(pull, { state: 'closed', merged: true, files, mergeCommit });
    world.evidence.set(number, plans);
    return mergeCommit;
  };
  // Rewrites the history of `develop`: it restarts at its first commit, so no later commit stays an
  // ancestor of the new head.
  world.rewriteTarget = (files, message = 'docs: rewritten') => {
    git(author, 'checkout', '--quiet', 'develop');
    git(
      author,
      'reset',
      '--quiet',
      '--hard',
      git(author, 'rev-list', '--max-parents=0', 'develop'),
    );
    const oid = commit(files, message);
    git(author, 'push', '--quiet', '--force', bare, 'develop');
    return oid;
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
    if (/collaborators\/alice\/permission/.test(key)) {
      return world.permissionUnreadable
        ? { status: 1, stdout: '', stderr: 'HTTP 502' }
        : success('{"permission":"write"}');
    }
    if (args.at(-1) === 'repos/acme/widgets') {
      return success(
        '{"default_branch":"main","owner":{"login":"acme"},"name":"widgets","has_issues":true}',
      );
    }
    if (args.at(-1) === 'repos/acme/widgets/git/ref/heads/main') {
      return success(JSON.stringify({ object: { sha: 'a'.repeat(40) } }));
    }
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
    'viewer-read': () => ({ login: world.login }),
    'issue-read': (input) => {
      const { number, state, labels, stateReason } = issueOf(input);
      return { number, state, labels: [...labels], ...(stateReason ? { stateReason } : {}) };
    },
    'issue-comments-read': (input) => structuredClone(issueOf(input).comments),
    'issue-list': ({ state, labels, since }) =>
      [...world.issues.values()].filter(
        (entry) =>
          (state === 'all' || entry.state === state) &&
          // A forge lists only the issues updated since then; an issue is old unless a test says not.
          (since === undefined || (entry.updatedAt ?? '2000-01-01T00:00:00Z') >= since) &&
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
    world.trackerInputs.push([operation, input]);
    const mutation = mutations[operation];
    if (mutation) {
      assert.equal(options.apply, true, `${operation} is applied, never previewed`);
      world.writes.push(operation);
    }
    const mode = world.fail(operation, input);
    // `lost` is a write the forge took although the call reported a failure.
    if (mode === 'lost') mutation(input);
    // `not-found` is the code a forge gives for a number that names no pull request.
    if (mode) {
      return {
        ok: false,
        error: { code: mode === 'not-found' ? 'TARGET_NOT_FOUND' : 'COMMAND_FAILED' },
      };
    }
    const evidence = operation === 'pr-merged-plan-evidence' && world.realEvidence;
    if (operation === 'repository-resolve') {
      const envelope = await realTracker(operation, input, options);
      if (envelope.ok && world.provider !== undefined) envelope.data.provider = world.provider;
      return envelope;
    }
    if (operation === 'repository-base-read') return realTracker(operation, input, options);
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

// Invariant: the status record remains the source of the start after a failed or removed label.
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

    // Removing the display label does not change the recorded delivery state.
    world.issue.labels = ['bug', 'planned'];
    const reconciled = await world.apply();
    assert.deepEqual(world.issue.labels, ['bug', 'planned', 'in-progress'], name);
    assert.equal(world.record().plans[0].started, true, name);
    assert.equal(reconciled.plans[0].started, true, name);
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

// Invariant: a revision of a plan the target already archived is still pending work, whether or not
// its pull request carries a plan marker: it changes the archive path, and the issue stays open.
test('an unmarked open revision of an archived plan holds the issue open', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply();
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  world.pull(21, { files: { [archived(PLAN)]: implemented({ view: `${VIEW}\n\nRevised` }) } });
  const held = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual(
    held.note,
    { pullRequest: 20, reason: 'plan-revision-open' },
    JSON.stringify(held),
  );
  assert.equal(world.issue.state, 'open');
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
    {
      cwd: world.repo,
      runtimeRoot: world.repo,
      planDir: 'docs/plan',
      baseBranch: 'develop',
      ...overrides,
    },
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
  assert.equal(data.unreadDeliveries, undefined, 'the delivery cursor pages deliveries instead');
  assert.deepEqual(data.deliveries, [
    { reference: ISSUE, pullRequest: 20, commit: unrecorded.pulls.get(20).mergeCommit },
  ]);
  assert.equal(data.failed, 0);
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
  assert.deepEqual([first.truncated, typeof first.cursor, commentReads()], [true, 'string', 100]);
  const rest = (await discover(world, { cursor: first.cursor })).data;
  assert.deepEqual(rest.groups, [
    { baseBranch: 'develop', entries: [{ reference: { issue: 299 } }] },
  ]);
  assert.deepEqual([rest.truncated, rest.cursor, commentReads()], [false, null, 1]);
  // A cursor is opaque: only a returned one is accepted.
  for (const bad of ['x', 298, { issue: 298 }]) {
    assert.equal((await discover(world, { cursor: bad })).error.code, 'INVALID_INPUT');
    assert.equal((await discover(world, { deliveryCursor: bad })).error.code, 'INVALID_INPUT');
  }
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
  assert.deepEqual([first.truncated, typeof first.cursor], [true, 'string']);
  const rest = (await discover(world, { cursor: first.cursor })).data;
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
// Bounded, resumable delivery discovery: the stored mark, the pages and the failures

const stateDirectory = (world) => join(world.repo, '.effective-flow', 'issue-state-sync');
const stateFiles = (world) =>
  existsSync(stateDirectory(world))
    ? readdirSync(stateDirectory(world)).filter((name) => name.endsWith('.json'))
    : [];
const readState = (world) => {
  assert.equal(stateFiles(world).length, 1, 'exactly one state file');
  return JSON.parse(readFileSync(join(stateDirectory(world), stateFiles(world)[0]), 'utf8'));
};
// An unsettled entry is `{ reference, event }` (a failed delivery keeps its event) or, for a recorded
// issue no delivery is known for, a bare reference; assertions that do not care about the event read
// the reference alone.
const refOf = (entry) => entry.reference ?? entry;
const referencesOf = (entries) => entries.map(refOf);
const storedReferences = (world) => referencesOf(readState(world).unsettled);
const storedEntry = (world, reference) =>
  readState(world).unsettled.find(
    (entry) => JSON.stringify(refOf(entry)) === JSON.stringify(reference),
  );
const hasReference = (entries, reference) =>
  referencesOf(entries).some((entry) => JSON.stringify(entry) === JSON.stringify(reference));
const dependencies = (world) => ({ runner: world.runner, tracker: world.tracker });
const archivedOf = (number) => `docs/plan/archive/2026-12-08-plan-${number}.md`;
const parentOf = (world, oid) => git(world.repo, 'rev-parse', `${oid}^`);

// One archived plan delivered by pull request `number`: a squash commit ending in `(#N)`, or a merge
// commit. Returns the commit that landed on the target.
function deliver(world, number, { issue = number, how = 'squash', external = null } = {}) {
  const header = external === null ? `**Issue:** #${issue}` : `**External issue:** ${external}`;
  const files = { [archivedOf(number)]: implemented({ issue: header }) };
  world.pull(number, { files });
  if (how === 'merge') world.mergeCommit(number, files, [archivedOf(number)]);
  else world.merge(number, files, [archivedOf(number)]);
  return world.pulls.get(number).mergeCommit;
}

// Runs a discovery to its end the way the consumer does: each call continues with the cursors the
// previous one returned.
async function sweep(world, overrides = {}) {
  const pages = [];
  const calls = [];
  let continuation = {};
  for (let guard = 0; guard < 30; guard += 1) {
    const envelope = await discover(world, { ...overrides, ...continuation });
    assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
    pages.push(envelope.data);
    calls.push(...world.trackerCalls);
    if (envelope.data.truncated === false) break;
    continuation = {};
    if (envelope.data.cursor != null) continuation.cursor = envelope.data.cursor;
    if (envelope.data.deliveryCursor != null) {
      continuation.deliveryCursor = envelope.data.deliveryCursor;
    }
  }
  const flat = (key) => pages.flatMap((page) => page[key] ?? []);
  return {
    pages,
    calls,
    last: pages.at(-1),
    entries: pages.flatMap((page) => page.groups.flatMap((group) => group.entries)),
    deliveries: flat('deliveries'),
    hold: flat('hold'),
    failures: flat('failures'),
    unsettled: flat('unsettled'),
  };
}

// What the consumer does after a successful `apply`: the final page's `advance` values, the pages'
// deliveries and the per-entry `results` of the `apply` (or the final `plan`), plus the commits and
// references it holds back itself.
async function advanceAfter(
  world,
  run,
  { hold = [], unsettled = [], replaceUnsettled = null, ...overrides } = {},
) {
  // A handled delivery: a forge result settles its pull request, an external one is confirmed and
  // settles it too.
  const handled = run.deliveries.map((delivery) =>
    delivery.reference.externalIssue === undefined
      ? { reference: delivery.reference, outcome: 'applied', settled: [delivery.pullRequest] }
      : {
          reference: delivery.reference,
          outcome: 'instructions',
          instructions: [],
          settled: [delivery.pullRequest],
          confirmed: true,
        },
  );
  return executeOperation(
    'advance',
    {
      cwd: world.repo,
      runtimeRoot: world.repo,
      planDir: 'docs/plan',
      baseBranch: 'develop',
      ...run.last.advance,
      deliveries: run.deliveries,
      results: handled,
      hold: [...new Set([...run.hold, ...hold])],
      unsettled: replaceUnsettled ?? [...run.unsettled, ...unsettled],
      ...overrides,
    },
    dependencies(world),
  );
}

async function guardedSquash(world, number = 20, plan = PLAN) {
  const files = { [archived(plan)]: implemented() };
  world.pull(number, { files });
  world.merge(number, files, Object.keys(files));
  const resultOid = world.pulls.get(number).mergeCommit;
  assert.equal((await discover(world)).ok, true);
  const base = parentOf(world, resultOid);
  const repository = 'github.com/acme/widgets';
  const store = await forgeAttemptStore(
    { cwd: world.repo, repository, number },
    dependencies(world),
  );
  const claim = {
    schema: 1,
    provider: 'github',
    method: 'squash',
    repository,
    repositoryId: 1,
    number,
    generation: 1,
    nodeId: `PR_${number}`,
    branch: 'delivery',
    target: 'develop',
    head: world.pulls.get(number).sha,
    base,
    candidate: resultOid,
    artifactDir: 'docs/plan',
    plans: [{ original: plan, file: archived(plan), digest: DIGEST, ids: ['R-1'] }],
    hiddenKey: null,
    hiddenAttempt: null,
  };
  await store.claim(claim);
  return {
    resultOid,
    async verify() {
      await store.response(claim, { status: 'acknowledged', resultOid });
      await store.verdict(claim, {
        status: 'verified',
        actualTarget: claim.target,
        resultOid,
        parent: base,
        reason: null,
        failures: [],
        changes: [],
      });
    },
  };
}

function linkedSession(world) {
  const linked = join(world.repo, '..', 'linked');
  git(world.repo, 'worktree', 'add', '--detach', linked, 'refs/remotes/origin/develop');
  const setup = 'docs/adr/effective-flow-project-setup.md';
  mkdirSync(dirname(join(linked, setup)), { recursive: true });
  writeFileSync(join(linked, setup), readFileSync(join(world.repo, setup)));
  return { cwd: linked, runtimeRoot: world.repo };
}

// Invariant: the guarded verdict, including across worktrees and cursor advancement, decides
// whether an archive can change issue state. No status comment or input merge event is needed.
test('a guarded squash blocks issue-only apply and survives cleanup cursor advancement', async (t) => {
  const world = createWorld(t);
  const number = 20;
  const claim = await guardedSquash(world, number);
  const first = await world.apply();
  assert.equal(first.blocker, 'squash-delivery-blocked');
  assert.equal(world.writes.length, 0);
  assert.equal(world.status().length, 0);
  const inWorktree = linkedSession(world);
  const discovery = await sweep(world, inWorktree);
  assert.deepEqual(discovery.entries, [
    { reference: ISSUE, event: { type: 'merged', pullRequest: number } },
  ]);
  assert.deepEqual(discovery.deliveries, []);
  assert.equal(discovery.failures[0]?.blocker, 'squash-delivery-blocked');
  const advanced = await advanceAfter(world, discovery, { results: [first] });
  assert.equal(advanced.data.mark, claim.resultOid);
  assert.deepEqual(storedEntry(world, ISSUE), { reference: ISSUE, event: { pullRequest: number } });
  const again = await sweep(world, inWorktree);
  assert.deepEqual(again.entries, discovery.entries);
  const direct = await world.call('apply', {}, inWorktree);
  assert.equal(direct.data.results[0].blocker, 'squash-delivery-blocked');
  assert.deepEqual(world.writes, []);

  await claim.verify();
  const later = world.target({ 'unrelated.md': 'later target change\n' });
  world.pulls.get(number).mergeCommit = later;
  const contradictory = await world.call(
    'apply',
    { event: { type: 'merged', pullRequest: number } },
    inWorktree,
  );
  assert.equal(contradictory.data.results[0].detail, 'merge-evidence-mismatch');
  assert.deepEqual(world.writes, []);
  world.pulls.get(number).mergeCommit = claim.resultOid;
  const verified = await world.call('apply', {}, inWorktree);
  assert.equal(verified.data.results[0].close, number);
  assert.equal(world.issue.state, 'closed');

  const attemptDir = join(world.repo, '.effective-flow', 'requirement-delta-forge-attempts');
  const receipt = readdirSync(attemptDir).find((file) => file.endsWith('-terminal.json'));
  writeFileSync(join(attemptDir, receipt), '{}');
  const unreadable = await world.call('apply', {}, inWorktree);
  assert.equal(unreadable.data.results[0].blocker, 'squash-attempt-unreadable');
  assert.deepEqual(world.writes, []);
  const blockedDiscovery = await discover(world, inWorktree);
  assert.equal(blockedDiscovery.data.blocker, 'squash-attempt-unreadable');
  assert.equal(blockedDiscovery.data.advance, undefined);
});

test('a fresh apply blocks a verified squash dropped by a rewrite that keeps its archive', async (t) => {
  const world = createWorld(t);
  const number = 20;
  const claim = await guardedSquash(world, number);
  await claim.verify();
  const inWorktree = linkedSession(world);
  const rewritten = world.rewriteTarget(
    { [archived(PLAN)]: implemented() },
    'docs: rewritten (#20)',
  );
  const blocked = async (entry) => {
    const result = await world.call('apply', entry, inWorktree);
    assert.deepEqual(result.data.results, [
      {
        reference: ISSUE,
        outcome: 'blocked',
        blocker: 'squash-delivery-blocked',
        detail: 'result-unreachable',
      },
    ]);
    assert.ok(!world.trackerCalls.includes('pr-merged-plan-evidence'));
    assert.deepEqual(world.writes, []);
  };
  await blocked({});
  // A local replacement making the old result appear reachable cannot authorize issue writes.
  git(world.repo, 'replace', '--graft', rewritten, claim.resultOid);
  await blocked({});
  await blocked({ event: { type: 'merged', pullRequest: number } });
  assert.equal(world.status().length, 0);
  assert.equal(world.issue.state, 'open');
  const run = await sweep(world, inWorktree);
  assert.deepEqual(run.deliveries, []);
  assert.equal(run.failures[0]?.detail, 'result-unreachable');
  assert.deepEqual(run.unsettled, [{ reference: ISSUE, event: { pullRequest: number } }]);
});

test('a guarded archive reconciles after verification beside an unrelated settled delivery', async (t) => {
  const world = createWorld(t);
  deliver(world, 9, { issue: ISSUE.issue });
  await world.apply({ type: 'merged', pullRequest: 9 });
  assert.deepEqual(world.record().settled, [9]);
  assert.equal(world.issue.state, 'closed');

  const claim = await guardedSquash(world, 20, SECOND);
  const run = await sweep(world);
  const entry = run.entries.find((entry) => entry.event?.pullRequest === 20);
  assert.ok(entry);
  const blocked = await world.call('apply', entry);
  assert.equal(blocked.data.results[0].blocker, 'squash-delivery-blocked');
  assert.deepEqual(world.writes, []);
  const advanced = await advanceAfter(world, run, { results: blocked.data.results });
  assert.equal(advanced.data.mark, claim.resultOid);
  assert.deepEqual(storedEntry(world, ISSUE), { reference: ISSUE, event: { pullRequest: 20 } });

  await claim.verify();
  const next = await sweep(world);
  assert.equal(next.last.scan, 'incremental');
  assert.deepEqual(next.entries, [
    { reference: ISSUE, event: { type: 'merged', pullRequest: 20 } },
  ]);
  const reconciled = await world.call('apply', next.entries[0]);
  assert.deepEqual(reconciled.data.results[0].settled, [9, 20]);
  assert.deepEqual(world.record().settled, [9, 20]);
  const settled = await advanceAfter(world, next, { results: reconciled.data.results });
  assert.equal(settled.data.unsettled, 0);
  assert.deepEqual((await sweep(world)).entries, []);
});

// Invariant: a discovery is read-only; only `advance` stores the mark, and it stores the target the
// whole discovery was pinned to. After it the next discovery is incremental and returns nothing that
// was already advanced past.
test('a paged discovery pins its target, advance stores the mark, and the next scan is incremental', async (t) => {
  const world = createWorld(t);
  for (let number = 101; number <= 125; number += 1) {
    world.addIssue(number);
    deliver(world, number);
  }
  const target = world.pulls.get(125).mergeCommit;
  const run = await sweep(world);
  assert.ok(run.pages.length >= 2, 'more than 20 entries need more than one page');
  assert.ok(run.pages.slice(0, -1).some((page) => typeof page.deliveryCursor === 'string'));
  for (const page of run.pages) {
    assert.equal(page.scan, 'full', 'no mark yet');
    assert.equal(page.truncated, page.cursor !== null || page.deliveryCursor !== null);
    assert.deepEqual(page.failures, []);
    assert.equal(page.failed, 0);
  }
  assert.deepEqual(
    run.pages.slice(0, -1).map((page) => page.advance),
    run.pages.slice(0, -1).map(() => null),
  );
  assert.equal(run.last.advance.through, target);
  assert.match(run.last.advance.scannedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.deepEqual(
    run.deliveries.map((delivery) => delivery.pullRequest).sort((a, b) => a - b),
    Array.from({ length: 25 }, (_, index) => 101 + index),
  );
  assert.deepEqual(stateFiles(world), [], 'discovery never writes the mark');

  const advanced = await advanceAfter(world, run);
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, target);
  assert.deepEqual(stateFiles(world).length, 1);
  assert.match(stateFiles(world)[0], /^[0-9a-f]{32}\.json$/);
  const state = readState(world);
  assert.deepEqual(
    [state.version, state.baseBranch, state.planDir, state.mark, state.scannedAt, state.unsettled],
    [1, 'develop', 'docs/plan', target, run.last.advance.scannedAt, []],
  );
  assert.equal(typeof state.repository, 'string');

  const again = await sweep(world);
  assert.deepEqual([again.pages[0].scan, again.deliveries, again.entries], ['incremental', [], []]);
});

// Invariant: a held commit keeps the mark before it, so a delivery whose status update failed is
// visited again, while everything before it stays advanced past.
test('advance with a held commit stops the mark at its first parent', async (t) => {
  const world = createWorld(t);
  const commits = [101, 102, 103].map((number) => {
    world.addIssue(number);
    return deliver(world, number);
  });
  const run = await sweep(world);
  const outside = await advanceAfter(world, run, { hold: [world.pulls.get(101).sha] });
  assert.equal(outside.error?.code, 'INVALID_INPUT', 'a held commit off the target is refused');
  assert.deepEqual(stateFiles(world), []);

  const advanced = await advanceAfter(world, run, { hold: [commits[2], commits[1]] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commits[0], 'the first parent of the oldest held commit');
  assert.equal(readState(world).mark, commits[0]);
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(
    next.deliveries.map((delivery) => delivery.commit),
    [commits[1], commits[2]],
  );
  // Holding what the mark already stands before changes nothing.
  const same = await advanceAfter(world, next, { hold: [commits[1]] });
  assert.equal(same.data.mark, commits[0]);
});

// Invariant: without a usable mark the whole target history is scanned, and a mark the target no
// longer contains is no mark.
test('a missing, unusable or rewritten mark makes the scan full again', async (t) => {
  const world = createWorld(t);
  world.addIssue(101);
  deliver(world, 101);
  const first = await sweep(world);
  assert.equal(first.pages[0].scan, 'full');
  assert.equal((await advanceAfter(world, first)).ok, true);
  assert.equal((await sweep(world)).pages[0].scan, 'incremental');

  const file = join(stateDirectory(world), stateFiles(world)[0]);
  const stored = readFileSync(file, 'utf8');
  for (const unusable of ['', '{', '[]', JSON.stringify({ ...JSON.parse(stored), version: 2 })]) {
    writeFileSync(file, unusable);
    const run = await sweep(world);
    assert.equal(run.pages[0].scan, 'full', JSON.stringify(unusable));
    assert.deepEqual(
      run.deliveries.map((delivery) => delivery.pullRequest),
      [101],
    );
  }
  writeFileSync(file, stored);
  assert.equal((await sweep(world)).pages[0].scan, 'incremental');

  world.rewriteTarget({ 'README.md': 'rewritten\n' });
  world.addIssue(105);
  deliver(world, 105);
  const rewritten = await sweep(world);
  assert.equal(rewritten.pages[0].scan, 'full', 'the stored mark is no ancestor of the target');
  assert.deepEqual(
    rewritten.deliveries.map((delivery) => delivery.pullRequest),
    [105],
  );
  assert.equal((await advanceAfter(world, rewritten)).ok, true);
  assert.equal((await sweep(world)).pages[0].scan, 'incremental');
});

// Invariant: one page reads at most 20 delivery entries, so a commit that archives many plans is
// spread over pages through the delivery cursor, and every entry is returned exactly once.
test('a bulk archive commit is spread over pages of at most 20 entries', async (t) => {
  const world = createWorld(t);
  const files = {};
  for (let issue = 300; issue < 325; issue += 1) {
    world.addIssue(issue);
    files[`docs/plan/archive/2026-12-08-bulk-${issue}.md`] = implemented({
      issue: `**Issue:** #${issue}`,
    });
  }
  world.pull(50, { files });
  world.merge(50, files, Object.keys(files));
  const commit = world.pulls.get(50).mergeCommit;
  const run = await sweep(world);
  assert.ok(run.pages.length >= 2);
  for (const page of run.pages) assert.ok(page.deliveries.length <= 20, 'at most 20 per page');
  for (const page of run.pages.slice(0, -1)) assert.equal(typeof page.deliveryCursor, 'string');
  assert.equal(run.last.deliveryCursor, null);
  assert.equal(run.deliveries.length, 25);
  assert.ok(run.deliveries.every((delivery) => delivery.commit === commit));
  const issues = run.entries.map((entry) => entry.reference.issue).sort((a, b) => a - b);
  assert.deepEqual(
    issues,
    Array.from({ length: 25 }, (_, index) => 300 + index),
  );
});

// Invariant: an external tracker reads no comments, so what was delivered stays delivered through
// the mark alone: after `advance` neither the merge is read again nor its entry returned.
test('an advanced external delivery is neither read nor returned again', async (t) => {
  const world = createWorld(t, {
    config: { 'tracker.mode': 'external', 'tracker.externalTool': 'linear' },
  });
  const commit = deliver(world, 20, { external: 'ABC-7' });
  const run = await sweep(world);
  assert.deepEqual(run.entries, [
    { reference: { externalIssue: 'ABC-7' }, event: { type: 'merged', pullRequest: 20 } },
  ]);
  assert.deepEqual(run.deliveries, [
    { reference: { externalIssue: 'ABC-7' }, pullRequest: 20, commit },
  ]);
  const confirmed = {
    reference: { externalIssue: 'ABC-7' },
    outcome: 'instructions',
    instructions: [],
    settled: [20],
    confirmed: true,
  };
  assert.equal((await advanceAfter(world, run, { results: [confirmed] })).ok, true);
  const again = await sweep(world);
  assert.deepEqual([again.entries, again.deliveries], [[], []]);
  assert.ok(!again.calls.includes('pr-merged-plan-evidence'), 'the delivered merge is not re-read');
  assert.ok(!again.calls.some((name) => name.startsWith('issue-')));
});

// Invariant: a delivery no result names was never handled, yet its issue is known, so `advance`
// never holds the mark for it: the mark passes both commits, each delivery is stored with its event,
// and the next sweep revisits them from the stored entries although the mark is past them.
test('deliveries advanced without any result are stored with their events and the mark passes', async (t) => {
  const world = createWorld(t);
  const commits = [101, 102].map((number) => {
    world.addIssue(number);
    return deliver(world, number);
  });
  const run = await sweep(world);
  assert.equal(run.deliveries.length, 2);
  const advanced = await advanceAfter(world, run, { results: [] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commits[1], 'the mark passes the unhandled deliveries');
  assert.equal(advanced.data.unsettled, 2);
  for (const [index, number] of [101, 102].entries()) {
    const stored = storedEntry(world, { issue: number });
    assert.deepEqual(
      [stored?.event?.pullRequest, stored?.event?.commit],
      [number, commits[index]],
      JSON.stringify(readState(world).unsettled),
    );
  }
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(next.hold, []);
  assert.deepEqual(
    next.entries.map((entry) => [entry.reference.issue, entry.event?.pullRequest]),
    [
      [101, 101],
      [102, 102],
    ],
    'the stored events come back as deliveries',
  );
  assert.deepEqual(
    next.deliveries.map((delivery) => delivery.commit),
    commits,
  );
});

// Invariant: the same holds on an external tracker, where no comments exist to rediscover a lost
// delivery: an unhandled delivery is stored with its event, never held, and comes back.
test('an external delivery advanced without any result is stored and returned again without a hold', async (t) => {
  const world = createWorld(t, {
    config: { 'tracker.mode': 'external', 'tracker.externalTool': 'linear' },
  });
  const commit = deliver(world, 20, { external: 'ABC-7' });
  const run = await sweep(world);
  assert.equal(run.deliveries.length, 1);
  const advanced = await advanceAfter(world, run, { results: [] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit, 'the mark passes the unhandled delivery');
  const stored = storedEntry(world, { externalIssue: 'ABC-7' });
  assert.deepEqual([stored?.event?.pullRequest, stored?.event?.commit], [20, commit]);
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(next.hold, []);
  assert.deepEqual(
    next.deliveries.map((delivery) => delivery.commit),
    [commit],
  );
});

// Invariant: a candidate whose read fails is counted and held, never a blocker for the page: the
// other deliveries are still returned, and a commit that names no pull request is no failure.
test('an unreadable pull request names no issue yet, so it is one failure and a hold while the other deliveries are returned', async (t) => {
  const world = createWorld(t);
  for (const number of [101, 102]) world.addIssue(number) && deliver(world, number);
  world.target({ [archivedOf(998)]: implemented() }, 'develop', 'docs: archive a plan');
  const bad = world.target({ [archivedOf(999)]: implemented() }, 'develop', 'docs: deliver (#999)');
  world.fail = (operation, input) =>
    operation === 'pr-merged-plan-evidence' && input.number === 999;
  const run = await sweep(world);
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.deepEqual(
    run.deliveries.map((delivery) => delivery.pullRequest),
    [101, 102],
  );
  assert.equal(run.failures.length, 1);
  const [failure] = run.failures;
  assert.deepEqual(
    [failure.kind, failure.number, failure.commit, typeof failure.blocker, typeof failure.detail],
    ['pull-request', 999, bad, 'string', 'string'],
  );
  assert.equal(
    run.pages.reduce((sum, page) => sum + page.failed, 0),
    1,
  );
  assert.deepEqual(run.hold, [bad], 'the unnamed commit is neither held nor a failure');
  const advanced = await advanceAfter(world, run);
  assert.equal(advanced.data.mark, parentOf(world, bad));
  assert.deepEqual(
    readState(world).unsettled,
    [],
    'no issue reference is known, so none is stored',
  );
});

// Invariant: a failed read tied to a known issue never holds the mark: the issue reference is known,
// so the delivery is stored with its event and revisited until it settles, while the other
// deliveries are handled and passed as usual.
test('unreadable comments of an issue are a failure that stores its delivery and holds nothing', async (t) => {
  const world = createWorld(t);
  world.addIssue(13);
  const good = deliver(world, 101, { issue: 12 });
  const stored = deliver(world, 102, { issue: 13 });
  world.fail = (operation, input) => operation === 'issue-comments-read' && input.number === 13;
  const run = await sweep(world);
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.ok(
    run.failures.some((entry) => entry.kind === 'issue' && entry.reference?.issue === 13),
    JSON.stringify(run.failures),
  );
  assert.deepEqual(run.hold, [], 'a failure tied to an issue holds no commit');
  assert.ok(!run.hold.includes(good));
  assert.deepEqual(
    run.deliveries.map((delivery) => delivery.pullRequest),
    [101],
  );
  assert.ok(hasReference(run.unsettled, { issue: 13 }));
  const advanced = await advanceAfter(world, run);
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, stored, 'the mark passes the failed delivery');
  const entry = storedEntry(world, { issue: 13 });
  assert.deepEqual(
    [entry?.event?.pullRequest, entry?.event?.commit],
    [102, stored],
    JSON.stringify(readState(world).unsettled),
  );
});

// Invariant: a transient failed issue read in discovery stores the delivery with its event and passes
// the mark. The delivery is not recorded in the status record, so only the stored event can lead the
// following runs to it: they revisit it while the read keeps failing, keep its event, and the run
// that reads again closes the issue from that stored event; settling drops the entry.
test('a transient issue read failure stores the delivery event, and a later run closes the issue from it', async (t) => {
  const world = createWorld(t);
  const commit = deliver(world, 20, { issue: 12 });
  world.fail = (operation, input) =>
    ['issue-read', 'issue-comments-read'].includes(operation) && input.number === 12;
  const run = await sweep(world);
  assert.ok(run.failures.some((entry) => entry.kind === 'issue' && entry.reference?.issue === 12));
  assert.deepEqual(run.hold, []);
  const advanced = await advanceAfter(world, run);
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit, 'the transient failure does not hold the mark');
  const entry = storedEntry(world, ISSUE);
  assert.deepEqual([entry?.event?.pullRequest, entry?.event?.commit], [20, commit]);
  assert.equal(world.issue.state, 'open');

  // Still failing: the delivery is no longer found through the mark, only through the stored entry,
  // which reports again with its event and is stored again.
  const still = await sweep(world);
  assert.equal(still.pages[0].scan, 'incremental');
  assert.deepEqual(still.hold, []);
  assert.ok(hasReference(still.unsettled, ISSUE), 'reported again on every run');
  assert.equal((await advanceAfter(world, still)).ok, true);
  const kept = storedEntry(world, ISSUE);
  assert.deepEqual([kept?.event?.pullRequest, kept?.event?.commit], [20, commit]);

  // The read works again: the stored event is revisited as a delivery and closes the issue.
  world.fail = () => false;
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(
    next.entries.map((item) => [item.reference, item.event?.pullRequest]),
    [[ISSUE, 20]],
  );
  assert.deepEqual(next.deliveries, [{ reference: ISSUE, pullRequest: 20, commit }]);
  const result = await world.call('apply', next.entries[0]);
  assert.equal(result.ok, true, JSON.stringify(result.error));
  assert.equal(result.data.results[0].close, 20, JSON.stringify(result.data.results[0]));
  assert.equal(world.issue.state, 'closed');
  const settled = await advanceAfter(world, next, { results: result.data.results });
  assert.equal(settled.data.mark, commit);
  assert.deepEqual(readState(world).unsettled, [], 'a settled delivery is dropped');
  assert.deepEqual((await sweep(world)).entries, []);
});

// Invariant: a plan pull request that becomes the delivery with its marker still on it and a failed
// delivery-status write is found through the target's archive history; when the issue read fails at
// that discovery, the delivery is stored with its event instead of holding the mark, and the run that
// reads again closes the issue.
test('a finalized plan pull request whose status write failed is stored on a failed read and closes the issue', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  assert.equal((await world.apply()).outcome, 'applied');
  const files = { [archived(PLAN)]: implemented() };
  world.pull(9, { marker: PLAN, files });
  world.fail = (operation) => operation === 'issue-comment-update';
  const blocked = await world.call('apply', {
    event: { type: 'delivery', plan: PLAN, pullRequest: 9 },
  });
  assert.notEqual(blocked.data?.results?.[0]?.outcome, 'applied', JSON.stringify(blocked));
  world.merge(9, files, [archived(PLAN)]);
  const commit = world.pulls.get(9).mergeCommit;
  const [plan] = world.record().plans;
  assert.deepEqual([plan.planPullRequest, plan.delivery], [9, null]);

  world.fail = (operation, input) => operation === 'issue-comments-read' && input.number === 12;
  const run = await sweep(world);
  assert.ok(run.failures.some((entry) => entry.kind === 'issue' && entry.reference?.issue === 12));
  assert.deepEqual(run.hold, []);
  assert.equal((await advanceAfter(world, run)).data.mark, commit);
  const entry = storedEntry(world, ISSUE);
  assert.deepEqual([entry?.event?.pullRequest, entry?.event?.commit], [9, commit]);

  world.fail = () => false;
  const next = await sweep(world);
  assert.deepEqual(
    next.entries.map((item) => [item.reference, item.event?.pullRequest]),
    [[ISSUE, 9]],
  );
  const result = await world.call('apply', next.entries[0]);
  assert.equal(result.data.results[0].close, 9, JSON.stringify(result.data.results[0]));
  assert.equal(world.issue.state, 'closed');
  assert.equal(
    (await advanceAfter(world, next, { results: result.data.results })).data.mark,
    commit,
  );
  // The apply closed the issue, but the stored reference drops out only at the next run that finds
  // its record settled.
  const settled = await sweep(world);
  assert.equal((await advanceAfter(world, settled)).ok, true);
  assert.deepEqual(readState(world).unsettled, []);
});

// Invariant: on GitHub a deleted issue (HTTP 404 or 410, `TARGET_NOT_FOUND`) is the one definitive
// answer: discovery reports it as a failure with blocker `issue-not-found`, but it neither holds the
// mark nor stays stored, since no later run could ever read it.
test('discovery reports a deleted issue as issue-not-found without a hold or a stored entry', async (t) => {
  for (const read of ['issue-comments-read', 'issue-read']) {
    const world = createWorld(t);
    world.addIssue(13);
    deliver(world, 101, { issue: 12 });
    const gone = deliver(world, 102, { issue: 13 });
    world.fail = (operation, input) =>
      (operation === 'issue-comments-read' || operation === read) &&
      input.number === 13 &&
      'not-found';
    const run = await sweep(world);
    const failures = run.failures.filter((entry) => entry.reference?.issue === 13);
    assert.ok(failures.length > 0, `${read}: ${JSON.stringify(run.failures)}`);
    for (const failure of failures) {
      assert.deepEqual([failure.kind, failure.blocker], ['issue', 'issue-not-found'], read);
    }
    assert.deepEqual(run.hold, [], read);
    assert.equal(hasReference(run.unsettled, { issue: 13 }), false, read);
    assert.deepEqual(
      run.deliveries.map((delivery) => delivery.pullRequest),
      [101],
      read,
    );
    const advanced = await advanceAfter(world, run);
    assert.equal(advanced.data.mark, gone, `${read}: the mark passes the commit`);
    assert.equal(hasReference(readState(world).unsettled, { issue: 13 }), false, read);
  }
});

// Invariant: an entry stored after a transient failure is dropped by the definitive not-found a later
// run reads for its issue, for both reads that can state it.
test('a stored delivery is dropped once its issue is definitively not found', async (t) => {
  const world = createWorld(t);
  const commit = deliver(world, 20, { issue: 12 });
  world.fail = (operation, input) => operation === 'issue-comments-read' && input.number === 12;
  const run = await sweep(world);
  assert.equal((await advanceAfter(world, run)).data.mark, commit);
  assert.ok(storedEntry(world, ISSUE));

  world.fail = (operation, input) =>
    ['issue-read', 'issue-comments-read'].includes(operation) && input.number === 12 && 'not-found';
  const next = await sweep(world);
  assert.ok(
    next.failures.some(
      (entry) => entry.reference?.issue === 12 && entry.blocker === 'issue-not-found',
    ),
    JSON.stringify(next.failures),
  );
  assert.deepEqual(next.hold, []);
  assert.equal(hasReference(next.unsettled, ISSUE), false);
  assert.equal((await advanceAfter(world, next)).ok, true);
  assert.equal(hasReference(readState(world).unsettled, ISSUE), false);
  assert.equal(world.issue.state, 'open');
});

// Invariant: `plan` and `apply` give a deleted issue the same definitive answer as discovery: a
// reported skip with reason `issue-not-found`, no writes, and a result that neither holds the mark
// nor is stored. A transient failure of the same read stays a blocked result.
test('plan and apply skip a deleted issue as issue-not-found while a transient read stays blocked', async (t) => {
  for (const read of ['issue-read', 'issue-comments-read']) {
    for (const operation of ['plan', 'apply']) {
      const world = createWorld(t);
      const commit = deliver(world, 20, { issue: 12 });
      const run = await sweep(world);
      world.fail = (name, input) => name === read && input.number === 12 && 'not-found';
      const envelope = await world.call(operation, { event: { type: 'merged', pullRequest: 20 } });
      assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
      assert.deepEqual(
        envelope.data.results,
        [{ reference: ISSUE, outcome: 'skipped', reason: 'issue-not-found' }],
        `${operation} ${read}`,
      );
      assert.deepEqual(world.writes, [], `${operation} ${read}`);
      const advanced = await advanceAfter(world, run, { results: envelope.data.results });
      assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
      assert.equal(advanced.data.mark, commit, `${operation} ${read}`);
      assert.deepEqual(readState(world).unsettled, [], `${operation} ${read}`);
    }
  }
  const world = createWorld(t);
  deliver(world, 20, { issue: 12 });
  world.fail = (name, input) => name === 'issue-read' && input.number === 12;
  const transient = await world.call('apply', { event: { type: 'merged', pullRequest: 20 } });
  assert.equal(transient.data.results[0].outcome, 'blocked', JSON.stringify(transient.data));
});

// Invariant: the runner's status record is the evidence of an issue to reconcile, so one whose
// mirrored label was renamed is still found, and it stays visited through the stored unsettled
// references after the mark moved on, although the forge no longer lists it as changed.
test('an issue with a renamed label is found by its record and kept in the unsettled list', async (t) => {
  const world = await published(t);
  world.close(9);
  world.issue.labels = ['bug'];
  const run = await sweep(world);
  assert.deepEqual(run.entries, [{ reference: ISSUE }]);
  assert.ok(hasReference(run.unsettled, ISSUE));
  assert.equal((await advanceAfter(world, run)).ok, true);
  assert.deepEqual(storedReferences(world), [ISSUE]);
  const later = await sweep(world);
  assert.equal(later.pages[0].scan, 'incremental');
  assert.deepEqual(later.entries, [{ reference: ISSUE }]);
});

// Invariant: an `applied` result does not drop a stored unsettled reference. A forge need not bump an
// issue's `updated_at` for a write such as a status-comment edit, so the next incremental listing
// may not return it; an issue whose record stays unsettled after the apply (its plan still open) is
// revisited through the stored reference, and a plan discarded on the target afterwards is mirrored.
test('an apply that leaves the record unsettled keeps the issue visited until a later run mirrors a discarded plan', async (t) => {
  const world = await published(t);
  world.issue.labels = ['bug'];
  const run = await sweep(world);
  assert.deepEqual(run.entries, [{ reference: ISSUE }]);
  assert.ok(hasReference(run.unsettled, ISSUE), 'the open plan leaves the issue unsettled');
  const applied = await world.call('apply', run.entries[0]);
  assert.equal(applied.ok, true, JSON.stringify(applied.error));
  assert.equal(applied.data.results[0].outcome, 'applied', JSON.stringify(applied.data));
  assert.equal(world.record().plans[0].state, 'open');
  assert.equal((await advanceAfter(world, run, { results: applied.data.results })).ok, true);
  assert.deepEqual(storedReferences(world), [ISSUE], 'the unsettled issue stays stored');

  // The plan is discarded; the forge reports no change of the issue, so only the stored reference
  // can lead the next incremental run to it.
  world.close(9);
  const later = await sweep(world);
  assert.equal(later.pages[0].scan, 'incremental');
  assert.deepEqual(later.entries, [{ reference: ISSUE }]);
  const discarded = await world.call('apply', later.entries[0]);
  assert.equal(discarded.ok, true, JSON.stringify(discarded.error));
  assert.equal(world.record().plans[0].state, 'discarded');
  const settled = await advanceAfter(world, later, { results: discarded.data.results });
  assert.equal(settled.ok, true, JSON.stringify(settled.error));
  // The advance stores what that run's discovery reported; the settled record is reported no more,
  // so the next run's advance drops the reference.
  const done = await sweep(world);
  assert.deepEqual([done.entries, done.unsettled], [[], []]);
  assert.equal((await advanceAfter(world, done)).ok, true);
  assert.deepEqual(
    readState(world).unsettled,
    [],
    'the settled record drops out of the stored set',
  );
});

// Invariant: a status update that failed never holds the mark: `advance` derives from the real
// `apply` result alone that the delivery was not carried out, passes its commit and stores the
// delivery with its event, so the next discovery revisits it from the stored entry until `apply`
// settles it.
test('a blocked apply stores its delivery with the event, passes the mark and the delivery comes back', async (t) => {
  const world = createWorld(t);
  const commit = deliver(world, 20, { issue: 12 });
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference: ISSUE, pullRequest: 20, commit }]);
  world.fail = (operation) => operation === 'issue-comment';
  const blocked = await world.call('apply', { event: { type: 'merged', pullRequest: 20 } });
  assert.notEqual(blocked.data?.results?.[0]?.outcome, 'applied', JSON.stringify(blocked));
  assert.ok(['blocked', 'partial'].includes(blocked.data.results[0].outcome));
  assert.equal(world.issue.state, 'open');
  const advanced = await advanceAfter(world, run, { results: blocked.data.results });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit, 'a blocked result no longer holds the mark');
  assert.equal(advanced.data.unsettled, 1, 'the delivery is stored unsettled');
  const entry = storedEntry(world, ISSUE);
  assert.deepEqual([entry?.event?.pullRequest, entry?.event?.commit], [20, commit]);

  world.fail = () => false;
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(next.hold, []);
  assert.deepEqual(
    next.entries.map((item) => [item.reference, item.event?.pullRequest]),
    [[ISSUE, 20]],
  );
  assert.deepEqual(next.deliveries, [{ reference: ISSUE, pullRequest: 20, commit }]);
  const result = await world.call('apply', next.entries[0]);
  assert.equal(result.data.results[0].close, 20, JSON.stringify(result.data.results[0]));
  assert.equal(
    (await advanceAfter(world, next, { results: result.data.results })).data.mark,
    commit,
  );
  assert.deepEqual(readState(world).unsettled, [], 'the settled delivery is dropped');
  const done = await sweep(world);
  assert.deepEqual([done.deliveries, done.entries], [[], []]);
});

// The input of an external issue the workflow reads from its tracker tool.
const EXTERNAL = { externalIssue: 'ABC-7' };
const externalWorld = (t) =>
  createWorld(t, {
    config: {
      'tracker.mode': 'external',
      'tracker.externalTool': 'linear',
      'tracker.externalStartedState': 'S1',
      'tracker.externalDoneState': 'D1',
    },
  });
const externalEntry = {
  reference: EXTERNAL,
  external: {
    login: 'bot',
    phase: 'unstarted',
    comments: [],
    capabilities: { commentCreate: true, commentUpdateById: true },
  },
  event: { type: 'merged', pullRequest: 20 },
};

// Invariant: an external delivery whose entry could not be read or built, so it has no result, is
// stored and reported on every run until its instructions are confirmed; it never holds the mark
// and survives a second run without a result, since an external tracker has no comments to
// rediscover it from.
test('an unreadable external delivery stays stored and reported on consecutive runs without holding the mark', async (t) => {
  const world = externalWorld(t);
  const commit = deliver(world, 20, { external: 'ABC-7' });
  const first = await sweep(world);
  assert.deepEqual(first.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);
  const one = await advanceAfter(world, first, { results: [] });
  assert.equal(one.ok, true, JSON.stringify(one.error));
  assert.equal(one.data.mark, commit);
  assert.deepEqual(storedReferences(world), [EXTERNAL]);

  for (const round of [2, 3]) {
    const again = await sweep(world);
    assert.equal(again.pages[0].scan, 'incremental', `run ${round}`);
    assert.deepEqual(again.hold, [], `run ${round}`);
    assert.ok(hasReference(again.unsettled, EXTERNAL), `run ${round} reports it`);
    assert.deepEqual(
      again.entries.map((entry) => entry.reference),
      [EXTERNAL],
      `run ${round} returns it`,
    );
    const kept = await advanceAfter(world, again, { results: [] });
    assert.equal(kept.data.mark, commit, `run ${round} keeps the mark past the commit`);
    const stored = storedEntry(world, EXTERNAL);
    assert.deepEqual(
      [stored?.event?.pullRequest, stored?.event?.commit],
      [20, commit],
      `run ${round} keeps the event`,
    );
  }

  const last = await sweep(world);
  const confirmed = await advanceAfter(world, last, {
    results: [
      {
        reference: EXTERNAL,
        outcome: 'instructions',
        instructions: [],
        settled: [20],
        confirmed: true,
      },
    ],
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.error));
  assert.deepEqual(readState(world).unsettled, []);
  const done = await sweep(world);
  assert.deepEqual([done.entries, done.deliveries, done.unsettled], [[], [], []]);
});

// Invariant: on an external tracker `advance` derives from the per-entry results alone that a
// blocked result and an `instructions` result the workflow did not confirm carried out are not
// done: the mark passes the commit, the delivery is stored with its event and comes back on every
// run until the workflow confirms it; a confirmed result drops it.
test('an external blocked or unconfirmed result stores its delivery, a confirmed one drops it', async (t) => {
  const world = externalWorld(t);
  const commit = deliver(world, 20, { external: 'ABC-7' });
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);

  world.fail = (operation) => operation === 'pr-merged-plan-evidence';
  const blocked = await world.call('plan', externalEntry);
  assert.equal(blocked.ok, true, JSON.stringify(blocked.error));
  assert.equal(blocked.data.results[0].outcome, 'blocked', JSON.stringify(blocked.data));
  const held = await advanceAfter(world, run, { results: blocked.data.results });
  assert.equal(held.ok, true, JSON.stringify(held.error));
  assert.equal(held.data.mark, commit, 'a blocked result no longer holds the mark');
  const stored = storedEntry(world, EXTERNAL);
  assert.deepEqual([stored?.event?.pullRequest, stored?.event?.commit], [20, commit]);
  world.fail = () => false;
  const again = await sweep(world);
  assert.equal(again.pages[0].scan, 'incremental');
  assert.deepEqual(again.hold, []);
  assert.deepEqual(again.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);

  const planned = await world.call('plan', externalEntry);
  const [instructions] = planned.data.results;
  assert.equal(instructions.outcome, 'instructions', JSON.stringify(instructions));
  assert.equal(instructions.confirmed, undefined);
  const unconfirmed = await advanceAfter(world, again, { results: [instructions] });
  assert.equal(unconfirmed.data.mark, commit, 'instructions nobody confirmed do not hold the mark');
  const kept = storedEntry(world, EXTERNAL);
  assert.deepEqual([kept?.event?.pullRequest, kept?.event?.commit], [20, commit]);
  const next = await sweep(world);
  assert.deepEqual(next.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);

  const confirmed = await advanceAfter(world, next, {
    results: [{ ...instructions, confirmed: true }],
  });
  assert.equal(confirmed.ok, true, JSON.stringify(confirmed.error));
  assert.equal(confirmed.data.mark, commit, 'confirmed instructions pass the commit');
  assert.deepEqual(readState(world).unsettled, []);
  assert.deepEqual((await sweep(world)).deliveries, []);
});

// Invariant: without a configured done state an external delivery is carried out but not settled,
// so a confirmed comment-only `instructions` result and an `unchanged` one both keep its event; once
// the state is set the next sweep returns the delivery and the plan closes the issue.
test('an external delivery without a done state keeps its event until the state is set', async (t) => {
  const world = createWorld(t, {
    config: {
      'tracker.mode': 'external',
      'tracker.externalTool': 'linear',
      'tracker.externalStartedState': 'S1',
    },
  });
  const commit = deliver(world, 20, { external: 'ABC-7' });
  const event = (entry) => [entry?.event?.pullRequest, entry?.event?.commit];
  const first = await sweep(world);
  assert.deepEqual(first.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);
  const planned = await world.call('plan', externalEntry);
  const [commentOnly] = planned.data.results;
  assert.deepEqual(
    [commentOnly.outcome, commentOnly.instructions.map((entry) => entry.action)],
    ['instructions', ['comment-create']],
    JSON.stringify(commentOnly),
  );
  assert.ok(commentOnly.reports.some((report) => report.code === 'external-state-unset'));
  assert.ok(!commentOnly.settled.includes(20), 'no close was requested, so nothing settles');
  const carried = await advanceAfter(world, first, {
    results: [{ ...commentOnly, confirmed: true }],
  });
  assert.equal(carried.data.mark, commit, JSON.stringify(carried.error));
  assert.deepEqual(event(storedEntry(world, EXTERNAL)), [20, commit], 'confirmed keeps the event');

  const comments = [{ id: 'c1', body: commentOnly.instructions[0].body, author: { login: 'bot' } }];
  const withComment = { ...externalEntry, external: { ...externalEntry.external, comments } };
  const second = await sweep(world);
  assert.deepEqual(second.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);
  const [unchanged] = (await world.call('plan', withComment)).data.results;
  assert.deepEqual([unchanged.outcome, unchanged.settled], ['unchanged', []]);
  assert.equal((await advanceAfter(world, second, { results: [unchanged] })).ok, true);
  assert.deepEqual(event(storedEntry(world, EXTERNAL)), [20, commit], 'unchanged keeps the event');

  world.configure({ 'tracker.externalDoneState': 'D1' });
  const third = await sweep(world);
  assert.deepEqual(third.deliveries, [{ reference: EXTERNAL, pullRequest: 20, commit }]);
  const [closing] = (await world.call('plan', withComment)).data.results;
  assert.ok(
    closing.instructions.some((entry) => entry.action === 'set-state' && entry.state === 'D1'),
    JSON.stringify(closing),
  );
  assert.ok(closing.settled.includes(20));
  assert.equal(
    (await advanceAfter(world, third, { results: [{ ...closing, confirmed: true }] })).ok,
    true,
  );
  assert.deepEqual(readState(world).unsettled, []);
});

// Invariant: a permanent skip (the plan targets another branch) is neither held nor stored, so it
// never pins the mark or the unsettled list for ever.
test('a skipped result neither holds its delivery nor stays unsettled', async (t) => {
  const world = createWorld(t);
  world.addIssue(30);
  const files = {
    [archivedOf(30)]: implemented({ issue: '**Issue:** #30', base: 'origin/release' }),
  };
  world.pull(30, { files });
  world.merge(30, files, [archivedOf(30)]);
  const commit = world.pulls.get(30).mergeCommit;
  const reference = { issue: 30 };
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference, pullRequest: 30, commit }]);
  const applied = await world.call('apply', {
    reference,
    event: { type: 'merged', pullRequest: 30 },
  });
  const [result] = applied.data.results;
  assert.deepEqual(
    [result.outcome, result.reason],
    ['skipped', 'plan-targets-other-branch'],
    JSON.stringify(result),
  );
  const advanced = await advanceAfter(world, run, { results: [result] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit);
  assert.deepEqual(readState(world).unsettled, []);
});

// Invariant: an issue that stays open behind a second open plan is no hold, since its merge was
// handled, but it stays unsettled: `advance` stores the reference, so the next discovery no longer
// returns the delivery yet still visits the issue and reads its comments.
test('a delivery behind another open plan passes the mark and leaves its issue unsettled', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText(), [SECOND]: planText() });
  await world.apply();
  const files = { [PLAN]: null, [archived(PLAN)]: implemented() };
  world.pull(20, { files });
  world.merge(20, files, [archived(PLAN)]);
  const commit = world.pulls.get(20).mergeCommit;
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference: ISSUE, pullRequest: 20, commit }]);
  const result = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.deepEqual(result.note, { pullRequest: 20, reason: 'other-plan-open' });
  assert.ok(['applied', 'unchanged'].includes(result.outcome), JSON.stringify(result));
  assert.ok(!result.settled.includes(20), 'the merge is not settled while the other plan is open');
  assert.equal(world.issue.state, 'open');

  const advanced = await advanceAfter(world, run, { results: [result], replaceUnsettled: [] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit, 'the mark passes the handled delivery');
  assert.deepEqual(advanced.data.unsettled, 1);
  assert.deepEqual(storedReferences(world), [ISSUE]);
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(next.deliveries, []);
  assert.deepEqual(next.entries, [{ reference: ISSUE }]);
  assert.ok(next.calls.includes('issue-comments-read'), 'the issue is visited again');
});

// Invariant: a guard that withholds the close and the record write settles nothing and reports the
// result unwritable, so `advance` stores the delivery with its event and the next sweep returns it,
// since no record of the runner's own could hold it.
test('a delivery beside a newer or oversized status record keeps its event', async (t) => {
  // Enough plans delivered by the same merge that their status comment exceeds the size bound.
  const many = [
    PLAN,
    ...Array.from(
      { length: 100 },
      (_, index) => `docs/plan/2026-12-01-${'x'.repeat(200)}-${index}.md`,
    ),
  ];
  for (const [name, code, paths] of [
    ['newer', 'record-newer', [PLAN]],
    ['oversized', 'comment-too-large', many],
  ]) {
    const world = createWorld(t);
    world.target(Object.fromEntries(paths.map((path) => [path, planText()])));
    if (name === 'newer') {
      assert.equal((await world.apply()).outcome, 'applied');
      const [status] = world.status();
      status.body = status.body.replace(':v1 ', ':v2 ');
    }
    const files = Object.fromEntries(
      paths.flatMap((path) => [
        [path, null],
        [archived(path), implemented()],
      ]),
    );
    world.pull(20, { files });
    world.merge(20, files, paths.map(archived));
    const commit = world.pulls.get(20).mergeCommit;
    const run = await sweep(world);
    // A bulk archive commit is listed on each page it spans, always as the same delivery.
    const delivery = { reference: ISSUE, pullRequest: 20, commit };
    assert.deepEqual(
      new Set(run.deliveries.map(JSON.stringify)),
      new Set([JSON.stringify(delivery)]),
    );
    const result = await world.apply({ type: 'merged', pullRequest: 20 });
    assert.deepEqual(
      [result.outcome, result.settled.includes(20), result.writable],
      ['unchanged', false, false],
      name,
    );
    assert.ok(
      result.reports.some((report) => report.code === code),
      name,
    );
    assert.equal(world.issue.state, 'open', name);
    const advanced = await advanceAfter(world, run, { results: [result] });
    assert.equal(advanced.data.mark, commit, JSON.stringify(advanced.error));
    const stored = storedEntry(world, ISSUE);
    assert.deepEqual([stored?.event?.pullRequest, stored?.event?.commit], [20, commit], name);
    const next = await sweep(world);
    assert.deepEqual(
      new Set(next.deliveries.map(JSON.stringify)),
      new Set([JSON.stringify(delivery)]),
    );
  }
});

// Invariant: a plan pull request that becomes the delivery is found through the target's archive
// history even when its delivery-status write failed, so the record names only the plan pull
// request, and the following `apply` closes the issue.
test('a finalized plan pull request is discovered as a delivery without a recorded delivery', async (t) => {
  const world = createWorld(t);
  world.pull(9, { marker: PLAN, files: { [PLAN]: planText() } });
  assert.equal((await world.apply()).outcome, 'applied');
  // The same pull request now carries the archived plan; its delivery status never got written.
  const files = { [archived(PLAN)]: implemented() };
  world.pull(9, { marker: PLAN, files });
  world.fail = (operation) => operation === 'issue-comment-update';
  const blocked = await world.call('apply', {
    event: { type: 'delivery', plan: PLAN, pullRequest: 9 },
  });
  assert.notEqual(blocked.data?.results?.[0]?.outcome, 'applied', JSON.stringify(blocked));
  world.fail = () => false;
  world.merge(9, files, [archived(PLAN)]);
  const commit = world.pulls.get(9).mergeCommit;
  const [plan] = world.record().plans;
  assert.deepEqual([plan.planPullRequest, plan.delivery], [9, null]);

  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference: ISSUE, pullRequest: 9, commit }]);
  const result = await world.apply({ type: 'merged', pullRequest: 9 });
  assert.equal(result.close, 9, JSON.stringify(result));
  assert.equal(world.issue.state, 'closed');
  const advanced = await advanceAfter(world, run, { results: [result] });
  assert.equal(advanced.data.mark, commit);
});

// Invariant: a settled issue costs nothing again: a closed issue that never had a record and a
// closed one whose every plan is delivered and settled are not returned, and the next incremental
// scan does not read their comments.
test('settled closed issues are not returned and not read again', async (t) => {
  const world = createWorld(t);
  // A direct delivery leaves a record that owns no label, so its settled merge closes it for good.
  const direct = { [archived(PLAN)]: implemented() };
  world.pull(20, { files: direct });
  await world.apply({ type: 'delivery', plan: PLAN, pullRequest: 20 });
  world.merge(20, direct, [archived(PLAN)]);
  await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(world.issue.state, 'closed');
  assert.deepEqual(world.record().owned, {});
  world.addIssue(40).state = 'closed';
  const run = await sweep(world);
  assert.deepEqual([run.entries, run.unsettled], [[], []]);
  assert.ok(run.calls.includes('issue-comments-read'), 'a full scan reads them once');
  assert.equal((await advanceAfter(world, run)).ok, true);
  const again = await sweep(world);
  assert.equal(again.pages[0].scan, 'incremental');
  assert.deepEqual([again.entries, again.unsettled], [[], []]);
  assert.ok(!again.calls.includes('issue-comments-read'), 'no settled issue is read again');
});

// Invariant: the merge commit of a real merge and the squash commit of a real subject both lead to
// their pull request, but only a trusted pull request whose recorded merge commit is the archiving
// commit counts; any other is skipped without a failure.
test('real merge and squash commits are discovered only for trusted, matching pull requests', async (t) => {
  const world = createWorld(t);
  world.realEvidence = true;
  for (const number of [51, 52, 53, 54]) world.addIssue(number);
  const merged = deliver(world, 51, { how: 'merge' });
  const squashed = deliver(world, 52);
  world.pull(53, {
    files: { [archivedOf(53)]: implemented({ issue: '**Issue:** #53' }) },
    sameRepository: false,
  });
  world.merge(53, { [archivedOf(53)]: implemented({ issue: '**Issue:** #53' }) }, [archivedOf(53)]);
  deliver(world, 54);
  world.pulls.get(54).mergeCommit = world.pulls.get(54).sha;
  const run = await sweep(world);
  assert.match(git(world.repo, 'log', '-1', '--format=%s', merged), /^Merge pull request #51 /);
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.deepEqual(run.failures, []);
  assert.deepEqual(run.hold, []);
  assert.deepEqual(
    run.deliveries.map((delivery) => [delivery.pullRequest, delivery.commit]),
    [
      [51, merged],
      [52, squashed],
    ],
  );
  assert.deepEqual(run.entries.map((entry) => entry.reference.issue).sort(), [51, 52]);
});

// Invariant: hidden mode reads nothing and writes nothing, the mark included.
test('hidden mode skips discover and advance without touching the state file', async (t) => {
  const world = createWorld(t, { hidden: true });
  const { data } = await discover(world);
  assert.deepEqual([data.skipped, data.groups], ['hidden-mode', []]);
  const advanced = await executeOperation(
    'advance',
    {
      cwd: world.repo,
      runtimeRoot: world.repo,
      planDir: 'docs/plan',
      baseBranch: 'develop',
      through: 'a'.repeat(40),
      scannedAt: '2026-12-14T10:00:00Z',
      deliveries: [],
      results: [],
      hold: [],
      unsettled: [],
    },
    dependencies(world),
  );
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.skipped, 'hidden-mode');
  assert.deepEqual(world.trackerCalls, []);
  assert.equal(existsSync(stateDirectory(world)), false);
});

// A merge commit as Forgejo writes it, with `subject` for its message; the archived plan arrives on
// the second parent.
function deliverForgejoMerge(world, number, subject, { sameRepository = true } = {}) {
  const files = { [archivedOf(number)]: implemented({ issue: `**Issue:** #${number}` }) };
  world.pull(number, { files, sameRepository });
  world.mergeCommit(number, files, [archivedOf(number)], subject);
  return world.pulls.get(number).mergeCommit;
}
const forgejoSubject = (number, tail = 'into develop') =>
  `Merge pull request 'docs: deliver plan ${number}' (#${number}) from acme/side-${number} ${tail}`.trim();

// Invariant: the merge commit Forgejo writes (`Merge pull request '<title>' (#N) from <branch> into
// <base>`) leads to its pull request exactly like a squash commit does. A subject of another shape
// names no pull request, which the merge listing then finds from the commit itself; the trusted
// evidence has to state this very commit on the target in either case, so a commit that is no
// pull request's merge, or one of an untrusted source, is passed.
test('a Forgejo merge commit subject is discovered as the delivery of its pull request', async (t) => {
  const world = createWorld(t);
  world.provider = 'forgejo';
  world.realEvidence = true;
  for (const number of [61, 62, 63, 64, 65, 66]) world.addIssue(number);
  const exact = deliverForgejoMerge(world, 61, forgejoSubject(61));
  // Subjects that only resemble the shape: text after the base, no base, a different verb.
  const resembling = [
    deliverForgejoMerge(world, 62, forgejoSubject(62, 'into develop and more')),
    deliverForgejoMerge(world, 63, forgejoSubject(63, '').replace(/ into .*$/, '')),
    deliverForgejoMerge(
      world,
      64,
      `Revert pull request 'docs: deliver plan 64' (#64) from acme/side-64 into develop`,
    ),
  ];
  // The shape alone is no evidence: another commit on record, or an untrusted source.
  deliverForgejoMerge(world, 65, forgejoSubject(65));
  world.pulls.get(65).mergeCommit = world.pulls.get(65).sha;
  deliverForgejoMerge(world, 66, forgejoSubject(66), { sameRepository: false });
  const run = await sweep(world);
  assert.match(
    git(world.repo, 'log', '-1', '--format=%s', exact),
    /^Merge pull request 'docs: deliver plan 61' \(#61\) from acme\/side-61 into develop$/,
  );
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.deepEqual(run.failures, []);
  assert.deepEqual(run.hold, []);
  assert.deepEqual(
    run.deliveries.map((delivery) => [delivery.pullRequest, delivery.commit]),
    [[61, exact], ...[62, 63, 64].map((number, index) => [number, resembling[index]])],
  );
});

// Invariant: a delivery does not have to name its pull request in the subject. A rebase merge keeps
// the ordinary commit subjects and leaves the archive on an earlier commit than the merge commit
// the forge reports, and a squash subject may be written freely; the merged pull request that ends
// the commit's first-parent range is still found, under the same trusted evidence.
test('a rebase merge and a custom squash subject are discovered as deliveries of their pull requests', async (t) => {
  const world = createWorld(t);
  world.realEvidence = true;
  for (const number of [81, 82, 83]) world.addIssue(number);
  const filesOf = (number) => ({
    [archivedOf(number)]: implemented({ issue: `**Issue:** #${number}` }),
  });
  const merged = (number, mergeCommit) => {
    Object.assign(world.pulls.get(number), {
      state: 'closed',
      merged: true,
      files: filesOf(number),
      mergeCommit,
    });
    world.evidence.set(number, [archivedOf(number)]);
  };
  world.pull(81, { files: filesOf(81) });
  world.target(filesOf(81), 'develop', 'docs: archive the plan');
  const tip = world.target({ 'notes.md': 'follow up\n' }, 'develop', 'chore: follow up');
  merged(81, tip);
  world.pull(82, { files: filesOf(82) });
  const squash = world.target(filesOf(82), 'develop', 'docs: a subject without the number');
  merged(82, squash);
  // An archive no merged pull request ends, such as a direct push, is no delivery.
  world.target(filesOf(83), 'develop', 'docs: direct push');
  // An earlier commit of a rebase merge can end in the number of its own pull request while a later
  // commit is the reported merge tip: the tip is read against the same evidence.
  world.addIssue(84);
  world.pull(84, { files: filesOf(84) });
  world.target(filesOf(84), 'develop', 'docs: archive the plan (#84)');
  const tip84 = world.target({ 'notes.md': 'later\n' }, 'develop', 'chore: later follow up');
  merged(84, tip84);
  const run = await sweep(world);
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.deepEqual(run.failures, []);
  assert.deepEqual(run.hold, []);
  assert.deepEqual(
    run.deliveries.map((delivery) => [delivery.pullRequest, delivery.commit]),
    [
      [81, tip],
      [82, squash],
      [84, tip84],
    ],
  );
});

// Invariant: evidence that cannot be read yet is no verdict. A failed author permission read holds
// the commit instead of skipping it, so the delivery comes back once the read works.
test('a delivery whose author permission cannot be read holds its commit until it can', async (t) => {
  const world = createWorld(t);
  world.realEvidence = true;
  world.addIssue(91);
  const commit = deliver(world, 91);
  world.permissionUnreadable = true;
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, []);
  assert.deepEqual(run.hold, [commit]);
  assert.deepEqual(
    run.failures.map((failure) => [failure.kind, failure.number, failure.commit]),
    [['pull-request', 91, commit]],
  );
  const advanced = await advanceAfter(world, run);
  assert.equal(advanced.data.mark, parentOf(world, commit), 'the mark stays before the commit');
  world.permissionUnreadable = false;
  const next = await sweep(world);
  assert.deepEqual(
    next.deliveries.map((delivery) => [delivery.pullRequest, delivery.commit]),
    [[91, commit]],
  );
});

// Invariant: a changed-file listing that came back incomplete is no verdict and can be read again,
// so it is retryable; a pull request beyond the listing bounds never lists fully and is not.
test('an incomplete changed-file listing is retryable, a listing beyond its bounds is not', async () => {
  const read = (truncated) =>
    readMerge(
      { read: async () => ({ outcome: 'truncated', issues: [], rejected: [], truncated }) },
      { planDir: 'docs/plan', baseBranch: 'develop' },
      { issue: 1 },
      7,
      [],
    );
  const listing = (bound) => [{ source: 'file-listing', bound }];
  assert.equal((await read(listing('changedFiles'))).retry, true);
  assert.equal((await read(listing('listedFiles'))).retry, false);
  assert.equal((await read(listing('listingPages'))).retry, false);
  assert.equal((await read([{ source: 'candidates', bound: 'candidates' }])).retry, false);
});

// Invariant: a delivery whose evidence the apply could not judge keeps its event; the empty
// projection is no verdict, so only the bare issue reference is not enough to find it again.
test('a stored delivery stays with its event while its evidence was unavailable', () => {
  const reference = { issue: 13 };
  const delivery = { reference, pullRequest: 20, commit: 'a'.repeat(40) };
  const result = (reports, extra = {}) => ({
    reference,
    outcome: 'unchanged',
    writable: true,
    settled: [],
    reports,
    ...extra,
  });
  const keeps = (results) =>
    storedEntries(results, [delivery], [], false).some((entry) => entry.event?.pullRequest === 20);
  const unverified = { code: 'merge-unverified', pullRequest: 20, detail: 'untrusted' };
  assert.equal(keeps([result([{ ...unverified, retryable: true }])]), true);
  assert.equal(keeps([result([{ code: 'plan-unreadable', path: 'docs/plan/a.md' }])]), true);
  assert.equal(
    keeps([result([unverified])]),
    false,
    'a pull request that is not trusted is passed',
  );
  assert.equal(
    keeps([result([{ ...unverified, retryable: true }], { settled: [20] })]),
    false,
    'a settled delivery is done',
  );
});

// Invariant: a number in a subject that names an issue, not a pull request, is a permanent
// not-found and never a failure: it would otherwise hold the mark before its commit for ever. A
// transient read failure of a real pull request still is a failure and a hold.
test('a subject number that names no pull request is skipped, a transient read failure holds', async (t) => {
  const world = createWorld(t);
  world.addIssue(101);
  deliver(world, 101);
  world.target({ [archivedOf(998)]: implemented() }, 'develop', 'docs: archive a plan');
  world.target({ [archivedOf(997)]: implemented() }, 'develop', 'docs: deliver (#997)');
  const flaky = world.target(
    { [archivedOf(996)]: implemented() },
    'develop',
    'docs: deliver (#996)',
  );
  world.fail = (operation, input) => {
    if (operation !== 'pr-merged-plan-evidence') return false;
    if (input.number === 997) return 'not-found';
    return input.number === 996;
  };
  const run = await sweep(world);
  assert.ok(run.pages.every((page) => page.blocker === undefined));
  assert.deepEqual(
    run.deliveries.map((delivery) => delivery.pullRequest),
    [101],
  );
  assert.deepEqual(
    run.failures.map((failure) => failure.number),
    [996],
    'only the transient failure is reported',
  );
  assert.deepEqual(run.hold, [flaky], 'the number that names no pull request holds nothing');
  assert.equal(
    run.pages.reduce((sum, page) => sum + page.failed, 0),
    1,
  );
});

// Invariant: a delivery whose merge the record settled is passed by the mark even though its issue
// stays open (an issue that was ever reopened): `advance` derives from the real `apply` result,
// whose `settled` names the merge, that nothing is held, so the next discovery returns nothing.
test('a reopened issue that stays open does not pin the mark once its merge is settled', async (t) => {
  const world = createWorld(t);
  world.target({ [PLAN]: planText() });
  await world.apply(startPlan);
  world.pull(20, { files: delivered });
  world.merge(20, delivered, [archived(PLAN)]);
  const commit = world.pulls.get(20).mergeCommit;
  Object.assign(world.issue, { state: 'open', stateReason: 'reopened' });
  const run = await sweep(world);
  assert.deepEqual(run.deliveries, [{ reference: ISSUE, pullRequest: 20, commit }]);
  const result = await world.apply({ type: 'merged', pullRequest: 20 });
  assert.equal(result.close, null);
  assert.equal(world.issue.state, 'open');
  assert.deepEqual(world.record().settled, [20]);
  assert.deepEqual(result.settled, [20]);
  const advanced = await advanceAfter(world, run, { results: [result] });
  assert.equal(advanced.ok, true, JSON.stringify(advanced.error));
  assert.equal(advanced.data.mark, commit, 'the mark passes the open issue’s settled delivery');
  const next = await sweep(world);
  assert.equal(next.pages[0].scan, 'incremental');
  assert.deepEqual(next.deliveries, []);
  assert.deepEqual(next.failures, []);
});

// Invariant: `advance` is a compare-and-swap on the mark the discovery started from: the final page
// names it as `advance.from` (null without a usable mark), and `advance` stores nothing unless the
// stored usable mark still equals it, so a concurrent or stale discovery never moves the mark.
test('advance refuses to move a mark that changed since its discovery started', async (t) => {
  const world = createWorld(t);
  for (const number of [101, 102, 103]) world.addIssue(number);
  const first = deliver(world, 101);
  const initial = await sweep(world);
  assert.equal(initial.last.advance.from, null, 'no mark yet');
  assert.equal((await advanceAfter(world, initial)).data.mark, first);

  const second = deliver(world, 102);
  const stale = await sweep(world);
  const racing = await sweep(world);
  assert.equal(stale.last.advance.from, first);
  assert.equal(racing.last.advance.from, first);
  const winner = await advanceAfter(world, stale);
  assert.equal(winner.ok, true, JSON.stringify(winner.error));
  assert.equal(winner.data.mark, second);

  const lost = await advanceAfter(world, racing, { hold: [second] });
  assert.equal(lost.data?.blocker, 'mark-changed', JSON.stringify(lost));
  assert.equal(readState(world).mark, second, 'the first advance keeps its mark');

  // A forged `from`: a later commit than the stored mark, no mark at all, or none given.
  const third = deliver(world, 103);
  const fresh = await sweep(world);
  assert.equal(fresh.last.advance.from, second);
  for (const from of [third, null, first]) {
    const forged = await advanceAfter(world, fresh, { from });
    assert.equal(forged.data?.blocker, 'mark-changed', JSON.stringify(from));
    assert.equal(readState(world).mark, second);
  }
  const missing = await advanceAfter(world, fresh, { from: undefined });
  assert.equal(missing.error?.code, 'INVALID_INPUT', 'from is required');
  assert.equal(readState(world).mark, second);
  for (const key of ['results', 'deliveries']) {
    const without = await advanceAfter(world, fresh, { [key]: undefined });
    assert.equal(without.error?.code, 'INVALID_INPUT', `${key} is required`);
    assert.equal(readState(world).mark, second);
  }

  // The hold range starts at `from`: a commit at or before it is outside, a later one holds.
  const outside = await advanceAfter(world, fresh, { hold: [second] });
  assert.equal(outside.error?.code, 'INVALID_INPUT');
  const held = await advanceAfter(world, fresh, { hold: [third] });
  assert.equal(held.ok, true, JSON.stringify(held.error));
  assert.equal(held.data.mark, second, 'the first parent of the held commit');
  assert.equal(readState(world).mark, second);
  assert.equal((await advanceAfter(world, fresh)).data.mark, third);
});

// Invariant: a merged plan (publishing-only) pull request whose plan is still open on the target is
// no delivery: neither `plan` nor `apply` reads its merge evidence, so a failing read of it never
// blocks an issue whose plan has not been delivered.
test('a merged plan pull request with a still open plan is read as no delivery', async (t) => {
  const world = await published(t);
  world.merge(9, { [PLAN]: planText() }, []);
  const evidenceReads = () =>
    world.trackerCalls.filter((operation) => operation === 'pr-merged-plan-evidence').length;
  for (const operation of ['plan', 'apply', 'plan', 'apply']) {
    const result = await world.call(operation);
    assert.equal(result.ok, true, JSON.stringify(result.error));
    assert.equal(
      evidenceReads(),
      0,
      `${operation} reads no merge evidence of the plan pull request`,
    );
  }
  const before = await world.call('plan');
  world.fail = (operation) => operation === 'pr-merged-plan-evidence';
  const after = await world.call('plan');
  assert.equal(after.ok, true, JSON.stringify(after.error));
  assert.equal(after.data.results[0].blocker, before.data.results[0].blocker);
  assert.equal(after.data.results[0].blocker, undefined);
  assert.deepEqual(after.data.results[0].writes ?? [], before.data.results[0].writes ?? []);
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
