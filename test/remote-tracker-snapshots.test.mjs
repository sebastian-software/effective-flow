import assert from 'node:assert/strict';
import { test } from 'node:test';

import { executeOperation } from '../src/scripts/remote-tracker-core.mjs';
import { parseArgv } from '../src/scripts/remote-tracker.mjs';

const cwd = process.cwd();
const number = 9;
const sha = 'a'.repeat(40);
const repository = { host: 'github.com', owner: 'o', repository: 'r', provider: 'github' };
const input = { cwd, number };
const pull = {
  number,
  title: 'Snapshot fixture',
  body: 'Refs #17',
  state: 'open',
  user: { login: 'alice' },
  head: { ref: 'branch', sha, repo: { id: 1 } },
  base: { ref: 'develop', repo: { id: 1 } },
};

function fixture({ record = pull, failures = [], version = '2.70.0', replies = {} } = {}) {
  const calls = [];
  const authCalls = [];
  const pullRequestGraphql = (pullRequest, other = {}) => ({
    data: { repository: { pullRequest, ...other } },
  });
  const responses = {
    'pr-read': `HTTP/2 200\r\n\r\n${JSON.stringify(record)}`,
    'pr-status-read': pullRequestGraphql({
      number,
      state: 'OPEN',
      headRefOid: sha,
      baseRefName: 'develop',
      commits: {
        nodes: [{ commit: { oid: sha, committedDate: '2026-12-10T12:15:00Z' } }],
      },
    }),
    'review-threads-read': pullRequestGraphql({
      reviewThreads: { nodes: [], pageInfo: { hasNextPage: false } },
    }),
    'pr-comments-read': [[{ id: 10, body: 'A comment', user: { login: 'alice' } }]],
    'pr-reviews-read': [[{ id: 11, body: 'A review', state: 'COMMENTED' }]],
    'viewer-read': { login: 'alice', type: 'User' },
    permission: { permission: 'write' },
    closing: pullRequestGraphql(
      { baseRefName: 'develop', closingIssuesReferences: { nodes: [], totalCount: 0 } },
      { defaultBranchRef: { name: 'develop' } },
    ),
  };
  const operations = new Map([
    ['repos/o/r/pulls/9', 'pr-read'],
    ['repos/o/r/issues/9/comments', 'pr-comments-read'],
    ['repos/o/r/pulls/9/reviews?per_page=100', 'pr-reviews-read'],
    ['repos/o/r/collaborators/alice/permission', 'permission'],
    ['user', 'viewer-read'],
  ]);
  const ok = (stdout = '') => ({ status: 0, stdout, stderr: '' });
  const runner = async (call) => {
    assert.equal(call.cwd, cwd);
    const { executable, args, stdin } = call;
    if (executable === 'git') {
      if (args[0] === 'rev-parse') {
        calls.push('git-root');
        return ok('true\n');
      }
      if (args[0] === 'remote') {
        calls.push('git-origin');
        return ok('https://github.com/o/r.git\n');
      }
    }
    assert.equal(executable, 'gh');
    let operation = operations.get(args.at(-1));
    if (args[0] === '--version') operation = 'version';
    if (args[0] === 'auth') operation = 'auth';
    if (operation === 'auth') authCalls.push(call);
    if (args.at(-1) === '--help') operation = 'sub-issue-help';
    if (args.includes('graphql')) {
      if (stdin.includes('reviewThreads')) operation = 'review-threads-read';
      else if (stdin.includes('closingIssuesReferences')) operation = 'closing';
      else if (stdin.includes('headRefOid')) operation = 'pr-status-read';
    }
    assert.ok(operation, `unexpected command ${args.join(' ')}`);
    calls.push(operation);
    if (replies[operation] !== undefined) {
      const reply = replies[operation];
      return typeof reply === 'function' ? reply(call, calls) : reply;
    }
    if (failures.includes(operation)) return { status: 1, stdout: '', stderr: 'fixture failure' };
    if (operation === 'version') return ok(`gh version ${version}\n`);
    if (operation === 'auth') return ok();
    if (operation === 'sub-issue-help') return ok('  --parent string\n');
    const response = responses[operation];
    return ok(typeof response === 'string' ? response : JSON.stringify(response));
  };
  return { calls, authCalls, runner };
}

test('Forgejo snapshot parts use the selected login and keep unsupported reviews as a part error', async () => {
  const calls = [];
  const runner = async (call) => {
    calls.push(call);
    return {
      status: 0,
      stdout: '{"login":"alice"}',
      stderr: 'HTTP/1.1 200 OK\r\n',
    };
  };
  const providerInput = {
    ...input,
    repository: { ...repository, host: 'code.example.test', provider: 'forgejo' },
    probe: {
      login: 'selected-login',
      loginUrl: 'https://code.example.test/?token=private',
      capabilities: { prReviewsRead: false },
    },
  };
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { ...providerInput, parts: ['pr-reviews-read', 'viewer-read'] },
    { runner, skipProbe: true },
  );
  assert.equal(snapshot.ok, true);
  assert.equal(snapshot.data.parts['pr-reviews-read'].error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(snapshot.data.parts['viewer-read'].data.result.login, 'alice');
  assert.deepEqual(
    calls.map(({ executable, args, cwd }) => ({ executable, args, cwd })),
    [
      {
        executable: 'gt',
        args: ['api', 'user', '--include', '--host', 'selected-login'],
        cwd,
      },
    ],
  );

  const entry = await executeOperation('merge-gate-entry-snapshot', providerInput, {
    runner: async () => ({
      status: 0,
      stdout: JSON.stringify({ ...pull, state: 'closed' }),
      stderr: 'HTTP/1.1 200 OK\r\n',
    }),
    skipProbe: true,
  });
  assert.equal(entry.data.pullRequest.ok, true);
  assert.equal(entry.data.probe.login, 'selected-login');
  assert.equal(Object.hasOwn(entry.data.probe, 'loginUrl'), false);
  assert.equal(Object.hasOwn(entry.data, 'issueReferences'), false);
});

test('pr-round-snapshot probes once, reads each requested part once and preserves primitive data', async () => {
  const { calls, runner } = fixture();
  const parts = [
    'pr-status-read',
    'review-threads-read',
    'pr-comments-read',
    'pr-reviews-read',
    'viewer-read',
    'pr-read',
  ];
  const snapshot = await executeOperation('pr-round-snapshot', { ...input, parts }, { runner });
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  assert.deepEqual(calls.slice(0, 4), ['git-root', 'git-origin', 'version', 'auth']);
  assert.deepEqual(calls.slice(4).sort(), [...parts].sort());
  assert.deepEqual(Object.keys(snapshot.data.parts), parts);
  for (const part of parts) {
    const primitive = await executeOperation(part, input, { runner });
    assert.equal(primitive.ok, true, JSON.stringify(primitive.error));
    assert.deepEqual(snapshot.data.parts[part], { ok: true, data: primitive.data });
  }
});

test('pr-round-snapshot preserves unsupported status and failed review reads while returning threads', async () => {
  const { calls, runner } = fixture({ failures: ['pr-reviews-read'] });
  const parts = ['review-threads-read', 'pr-status-read', 'pr-reviews-read'];
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { ...input, repository, parts, probe: { capabilities: { pullRequestStatus: false } } },
    { runner, skipProbe: true },
  );
  assert.equal(snapshot.ok, true);
  assert.deepEqual(calls, ['review-threads-read', 'pr-reviews-read']);
  const results = snapshot.data.parts;
  assert.equal(results['review-threads-read'].ok, true);
  assert.deepEqual(results['pr-status-read'], {
    ok: false,
    error: { code: 'UNSUPPORTED_CAPABILITY', message: 'github does not support pr-status-read' },
  });
  assert.equal(results['pr-reviews-read'].ok, false);
  assert.equal(results['pr-reviews-read'].error.code, 'COMMAND_FAILED');
});

test('merge-gate-entry-snapshot keeps the public probe and primitive PR and issue-reference data', async () => {
  const { calls, runner } = fixture();
  const entryInput = { ...input, planDir: 'planning', hiddenMode: true };
  const entry = await executeOperation('merge-gate-entry-snapshot', entryInput, { runner });
  assert.equal(entry.ok, true, JSON.stringify(entry.error));
  assert.deepEqual(calls, [
    'git-root',
    'git-origin',
    'version',
    'auth',
    'sub-issue-help',
    'pr-read',
    'pr-read',
    'permission',
    'closing',
  ]);
  const probe = await executeOperation('probe', input, { runner });
  const pr = await executeOperation('pr-read', { ...input, receiptContext: {} }, { runner });
  const references = await executeOperation('pr-issue-references', entryInput, { runner });
  for (const part of [probe, pr, references])
    assert.equal(part.ok, true, JSON.stringify(part.error));
  assert.deepEqual(entry.data, {
    probe: probe.data,
    pullRequest: { ok: true, data: pr.data },
    issueReferences: { ok: true, data: references.data },
  });
  assert.deepEqual(
    entry.data.issueReferences.data.result.items.map(({ issue }) => issue),
    ['#17'],
  );
});

test('merge-gate-entry-snapshot limits fallback to absent receipts on open or merged pull requests', async () => {
  const marker = (
    await executeOperation('issue-lifecycle-receipt-build', {
      receipt: {
        target: 'forge',
        repository: 'o/r',
        externalTool: null,
        items: [{ issue: '#17', relationship: 'refs', container: null, containerMechanism: null }],
      },
    })
  ).data.marker;
  const cases = [
    [{ state: 'closed', merged_at: '2026-12-10T12:15:00Z' }, 'absent', true],
    [{ state: 'closed' }, 'absent', false],
    [{ body: undefined }, 'unavailable', false],
    [{ body: '<!-- effective-flow-issue-lifecycle:v1 malformed -->' }, 'invalid', false],
    [{ body: marker }, 'valid', false],
  ];
  for (const [fields, state, expectsFallback] of cases) {
    const { calls, runner } = fixture({ record: { ...pull, ...fields } });
    const entry = await executeOperation(
      'merge-gate-entry-snapshot',
      { ...input, repository, hiddenMode: true },
      { runner, skipProbe: true },
    );
    assert.equal(entry.ok, true);
    assert.equal(entry.data.pullRequest.data.result.issueLifecycleReceipt.state, state);
    assert.equal(Object.hasOwn(entry.data, 'issueReferences'), expectsFallback);
    assert.deepEqual(
      calls,
      expectsFallback ? ['pr-read', 'pr-read', 'permission', 'closing'] : ['pr-read'],
    );
  }
});

test('merge-gate-entry-snapshot retains PR and fallback failures in their respective parts', async () => {
  for (const [failed, part] of [
    ['pr-read', 'pullRequest'],
    ['closing', 'issueReferences'],
  ]) {
    const { calls, runner } = fixture({ failures: [failed] });
    const entry = await executeOperation(
      'merge-gate-entry-snapshot',
      { ...input, repository, hiddenMode: true },
      { runner, skipProbe: true },
    );
    assert.equal(entry.ok, true);
    assert.equal(entry.data[part].ok, false);
    assert.equal(entry.data[part].error.code, 'COMMAND_FAILED');
    if (failed === 'pr-read') assert.deepEqual(calls, ['pr-read']);
    else assert.equal(entry.data.pullRequest.ok, true);
  }
});

test('invalid fallback options are checked only for an absent lifecycle receipt', async () => {
  for (const [body, expected] of [
    ['Refs #17', 'absent'],
    ['<!-- effective-flow-issue-lifecycle:v1 malformed -->', 'invalid'],
  ]) {
    const { calls, runner } = fixture({ record: { ...pull, body } });
    const envelope = await executeOperation(
      'merge-gate-entry-snapshot',
      { ...input, repository, planDir: '-plans' },
      { runner, skipProbe: true },
    );
    assert.equal(envelope.ok, true);
    assert.equal(envelope.data.pullRequest.data.result.issueLifecycleReceipt.state, expected);
    if (expected === 'absent') {
      assert.equal(envelope.data.issueReferences.ok, false);
      assert.equal(envelope.data.issueReferences.error.code, 'INVALID_PAYLOAD');
    } else {
      assert.equal(Object.hasOwn(envelope.data, 'issueReferences'), false);
    }
    assert.deepEqual(calls, ['pr-read']);
  }
});

test('snapshot inputs, probing and the rollup capability fail before any part can run', async () => {
  const { calls, runner } = fixture();
  const round = 'pr-round-snapshot';
  const entry = 'merge-gate-entry-snapshot';
  for (const parts of [undefined, [], ['viewer-read', 'viewer-read'], ['pr-merge'], 'pr-read']) {
    const rejected = await executeOperation(round, { ...input, parts }, { runner });
    assert.equal(rejected.error.code, 'INVALID_PAYLOAD');
  }
  const invalidEntry = await executeOperation(entry, { ...input, number: 0 }, { runner });
  assert.equal(invalidEntry.error.code, 'INVALID_REFERENCE');
  assert.deepEqual(calls, []);
  for (const [operation, params] of [
    [round, { parts: ['pr-read'] }],
    [entry, {}],
  ]) {
    assert.throws(() => parseArgv([operation, '--apply']), /only for a mutation/);
    const unsupported = await executeOperation(
      operation,
      { ...input, ...params, repository, probe: { capabilities: { pullRequestRead: false } } },
      { runner, skipProbe: true },
    );
    assert.equal(unsupported.error.code, 'UNSUPPORTED_CAPABILITY');
    assert.deepEqual(calls, []);
    const unauthenticated = fixture({ failures: ['auth'] });
    const failed = await executeOperation(operation, { ...input, ...params }, unauthenticated);
    assert.equal(failed.error.code, 'AUTH_FAILED');
    assert.deepEqual(unauthenticated.calls, ['git-root', 'git-origin', 'version', 'auth']);
  }
});

const ALL_PARTS = [
  'pr-status-read',
  'review-threads-read',
  'pr-comments-read',
  'pr-reviews-read',
  'viewer-read',
  'pr-read',
];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// Holds the response of every named part back until all of them have started. A sequential
// implementation never reaches that point, so a 500 ms cap makes it fail instead of hang. After
// the release each part finishes after its own delay.
function holdBack({ calls, runner }, parts, delays = {}) {
  const events = [];
  let started = 0;
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const held = async (call) => {
    const before = calls.length;
    const answer = runner(call);
    const name = calls[before];
    if (!parts.includes(name)) return answer;
    events.push(`start ${name}`);
    started += 1;
    if (started === parts.length) release();
    let timer;
    await Promise.race([
      gate,
      new Promise((resolve) => {
        timer = setTimeout(resolve, 500);
      }),
    ]);
    clearTimeout(timer);
    await sleep(delays[name] ?? 0);
    const result = await answer;
    events.push(`end ${name}`);
    return result;
  };
  return { runner: held, events };
}

const rejected = (stderr, status = 1) => ({ status, stdout: '', stderr });
// The three 401 texts of gh 2.106.0 and its exit status 4 for a missing credential.
const REJECTIONS = {
  'gh api text': rejected('gh: Bad credentials (HTTP 401)\n'),
  'porcelain text': rejected('HTTP 401: Bad credentials (https://api.github.com/graphql)\n'),
  'graphql text': rejected('non-200 OK status code: 401 Unauthorized body: "{}"\n'),
  'exit status 4': rejected('To get started with GitHub CLI, please run:  gh auth login\n', 4),
};

test('pr-round-snapshot starts every part before the first one finishes and keeps the requested key order', async () => {
  // The first requested part is the slowest, so the parts finish in reverse order.
  const delays = Object.fromEntries(ALL_PARTS.map((part, index) => [part, (6 - index) * 15]));
  const { runner, events } = holdBack(fixture(), ALL_PARTS, delays);
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { ...input, parts: ALL_PARTS },
    { runner },
  );
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  const started = events.slice(0, ALL_PARTS.length);
  assert.deepEqual(started.map((event) => event.slice(0, 5)).sort(), Array(6).fill('start'));
  assert.deepEqual(
    started.map((event) => event.slice(6)).sort(),
    [...ALL_PARTS].sort(),
    'all six parts start before any of them finishes',
  );
  assert.deepEqual(
    events.slice(ALL_PARTS.length),
    [...ALL_PARTS].reverse().map((p) => `end ${p}`),
  );
  assert.deepEqual(Object.keys(snapshot.data.parts), ALL_PARTS);
});

test('pr-round-snapshot keeps the result and code of a failing, an unsupported and a successful part', async () => {
  const base = fixture({ failures: ['pr-reviews-read'] });
  const parts = ['pr-reviews-read', 'pr-status-read', 'viewer-read'];
  const { runner, events } = holdBack(base, ['pr-reviews-read', 'viewer-read'], {
    'pr-reviews-read': 40,
  });
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { ...input, repository, parts, probe: { capabilities: { pullRequestStatus: false } } },
    { runner, skipProbe: true },
  );
  assert.equal(snapshot.ok, true);
  assert.deepEqual(
    events.slice(0, 2).map((event) => event.slice(0, 5)),
    ['start', 'start'],
  );
  assert.deepEqual(Object.keys(snapshot.data.parts), parts);
  const results = snapshot.data.parts;
  assert.equal(results['pr-reviews-read'].error.code, 'COMMAND_FAILED');
  assert.equal(results['pr-status-read'].error.code, 'UNSUPPORTED_CAPABILITY');
  assert.deepEqual(results['viewer-read'], {
    ok: true,
    data: (await executeOperation('viewer-read', input, { runner: base.runner })).data,
  });
});

test('a rejected credential in one snapshot part fails the whole call as AUTH_FAILED, not retryable', async () => {
  for (const [name, answer] of Object.entries(REJECTIONS)) {
    const parts = ['pr-status-read', 'pr-comments-read', 'viewer-read'];
    const { runner } = fixture({ replies: { 'pr-comments-read': answer } });
    const snapshot = await executeOperation('pr-round-snapshot', { ...input, parts }, { runner });
    assert.equal(snapshot.ok, false, name);
    assert.equal(snapshot.error.code, 'AUTH_FAILED', name);
    assert.equal(snapshot.error.retryable, false, name);
    assert.equal(snapshot.error.details.host, 'github.com', name);
    assert.notEqual(snapshot.error.details.mutationMayHaveSucceeded, true, name);
  }
});

test('a 401 on a later page of a paginated read is AUTH_FAILED, never a shortened list', async () => {
  const firstPage = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: { nodes: [], pageInfo: { hasNextPage: true, endCursor: 'cursor-1' } },
        },
      },
    },
  };
  const { calls, runner } = fixture({
    replies: {
      'review-threads-read': (_call, seen) =>
        seen.filter((name) => name === 'review-threads-read').length === 1
          ? { status: 0, stdout: JSON.stringify(firstPage), stderr: '' }
          : REJECTIONS['gh api text'],
    },
  });
  const read = await executeOperation('review-threads-read', input, { runner });
  assert.equal(read.error.code, 'AUTH_FAILED');
  assert.equal(read.error.retryable, false);
  assert.equal(calls.filter((name) => name === 'review-threads-read').length, 2);
});

test('offline, pr-read fails as COMMAND_FAILED and pr-round-snapshot reports every part as COMMAND_FAILED', async () => {
  const offline = { status: 1, stdout: '', stderr: 'error connecting to api.github.com\n' };
  const replies = Object.fromEntries(ALL_PARTS.map((part) => [part, offline]));
  const { authCalls, runner } = fixture({ replies });
  const read = await executeOperation('pr-read', input, { runner });
  assert.equal(read.error.code, 'COMMAND_FAILED');
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { ...input, parts: ALL_PARTS },
    { runner },
  );
  assert.equal(snapshot.ok, true, JSON.stringify(snapshot.error));
  assert.deepEqual(Object.keys(snapshot.data.parts), ALL_PARTS);
  for (const part of ALL_PARTS) {
    assert.equal(snapshot.data.parts[part].ok, false, part);
    assert.equal(snapshot.data.parts[part].error.code, 'COMMAND_FAILED', part);
  }
  assert.ok(authCalls.every((call) => call.args[1] === 'token'));
});
