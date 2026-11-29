import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';
import {
  DEADLINE_MS,
  ENVIRONMENT_VARIABLES,
  GATE_JOB_NAME,
  GateUsageError,
  MISSING_RUN_DEADLINE_MS,
  POLL_INTERVAL_MS,
  SECONDARY_RATE_LIMIT_WAIT_MS,
  USAGE,
  awaitGate,
  decide,
  jobsUrl,
  readEnvironment,
  runsUrl,
  selectRun,
} from '../scripts/await-ci-gate-core.mjs';
import { matchesDefaultTestPattern } from '../scripts/shard-tests-core.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(ROOT, 'scripts/await-ci-gate.mjs');
const SHA = 'a'.repeat(40);
const OTHER_SHA = 'b'.repeat(40);
const TOKEN = 'ghs_SENTINEL_TOKEN_must_never_be_logged';
const API = 'https://api.github.test';
const REPOSITORY = 'owner/repo';

function ciRun(overrides = {}) {
  return {
    id: 100,
    head_sha: SHA,
    event: 'push',
    head_branch: 'develop',
    path: '.github/workflows/ci.yml',
    run_attempt: 1,
    status: 'in_progress',
    conclusion: null,
    created_at: '2026-11-28T10:00:00Z',
    html_url: 'https://github.com/owner/repo/actions/runs/100',
    ...overrides,
  };
}

function gateJob(overrides = {}) {
  return {
    id: 1,
    run_id: 100,
    run_attempt: 1,
    name: GATE_JOB_NAME,
    status: 'completed',
    conclusion: 'success',
    ...overrides,
  };
}

function json(body, { status = 200, headers = {} } = {}) {
  return new Response(JSON.stringify(body), { status, headers });
}

function runList(...runs) {
  return json({ total_count: runs.length, workflow_runs: runs });
}

function jobList(...jobs) {
  return json({ total_count: jobs.length, jobs });
}

// A fake GitHub API: `respond(url, index)` answers each request, `index` counting from 0. Time is
// a fake clock that only `sleep` advances, so no real time passes and no wall clock is asserted.
function harness(respond) {
  let time = 0;
  const calls = [];
  const sleeps = [];
  const logs = [];
  const fetch = async (url, options) => {
    calls.push({ url, options });
    return respond(url, calls.length - 1);
  };
  return {
    calls,
    sleeps,
    logs,
    run: (overrides = {}) =>
      awaitGate({
        fetch,
        now: () => time,
        sleep: async (ms) => {
          assert.ok(ms > 0, `sleep must advance the clock, got ${ms}`);
          sleeps.push(ms);
          time += ms;
        },
        repository: REPOSITORY,
        sha: SHA,
        apiUrl: API,
        token: TOKEN,
        log: (line) => logs.push(line),
        ...overrides,
      }),
  };
}

const isRuns = (url) => url.includes('/actions/workflows/ci.yml/runs?');

// --- decide(): the three states ---

test('decide is pending while no matching CI run is listed', () => {
  assert.equal(decide([], [], SHA).state, 'pending');
  assert.match(decide([], [], SHA).reason, /no matching CI run/);
});

// Invariant: GitHub silently ignores a misspelled query filter, so a run for another SHA, event,
// branch or workflow file can never satisfy the gate, even when it is green.
test('decide ignores runs for another SHA, event, branch or workflow path', () => {
  const green = { status: 'completed', conclusion: 'success' };
  const foreign = [
    ciRun({ ...green, id: 1, head_sha: OTHER_SHA }),
    ciRun({ ...green, id: 2, event: 'pull_request' }),
    ciRun({ ...green, id: 3, head_branch: 'feature' }),
    ciRun({ ...green, id: 4, path: '.github/workflows/release.yml' }),
  ];
  const jobs = foreign.map((run) => gateJob({ run_id: run.id }));
  const decision = decide(foreign, jobs, SHA);
  assert.equal(decision.state, 'pending');
  assert.equal(decision.run, null);
});

test('decide is pending while the running attempt lists no gate job yet', () => {
  const decision = decide([ciRun()], [], SHA);
  assert.equal(decision.state, 'pending');
  assert.match(decision.reason, /not listed yet \(run in_progress\)/);
});

test('decide fails a completed run whose current attempt lists no gate job', () => {
  const run = ciRun({ status: 'completed', conclusion: 'failure' });
  const other = { ...gateJob(), name: 'Unit tests (1/3)' };
  const decision = decide([run], [other], SHA);
  assert.equal(decision.state, 'failure');
  assert.match(decision.reason, /gate job not found/);
});

test('decide is pending while the gate job is queued or in progress', () => {
  for (const status of ['queued', 'in_progress', 'waiting']) {
    const decision = decide([ciRun()], [gateJob({ status, conclusion: null })], SHA);
    assert.equal(decision.state, 'pending', status);
  }
});

test('decide succeeds only for a completed gate job concluded success', () => {
  const decision = decide([ciRun()], [gateJob()], SHA);
  assert.equal(decision.state, 'success');
  assert.equal(decision.job.conclusion, 'success');
});

// Invariant: every completed conclusion but `success`, an unknown one included, fails closed and
// never waits.
test('decide fails every other completed gate conclusion, unknown ones included', () => {
  for (const conclusion of [
    'failure',
    'cancelled',
    'skipped',
    'timed_out',
    'action_required',
    'neutral',
    'stale',
    'startup_failure',
    'something-new',
    null,
  ]) {
    const decision = decide([ciRun()], [gateJob({ conclusion })], SHA);
    assert.equal(decision.state, 'failure', String(conclusion));
    if (conclusion) assert.match(decision.reason, new RegExp(`concluded ${conclusion}`));
  }
});

// Invariant: the gate decides by its own conclusion; the advisory `Manager compatibility` job has
// no timeout and must never stall the release.
test('decide succeeds on a green gate while Manager compatibility still runs', () => {
  const managers = { ...gateJob({ id: 2 }), name: 'Manager compatibility', status: 'in_progress' };
  const decision = decide([ciRun({ status: 'in_progress' })], [managers, gateJob()], SHA);
  assert.equal(decision.state, 'success');
});

test('decide ignores an earlier attempt gate job next to a still-running current attempt', () => {
  const run = ciRun({ run_attempt: 2, status: 'in_progress' });
  const earlier = gateJob({ run_attempt: 1, conclusion: 'success' });
  assert.equal(decide([run], [earlier], SHA).state, 'pending');
  // Once that attempt completes without its own gate entry, the earlier one still never counts.
  const completed = { ...run, status: 'completed', conclusion: 'failure' };
  assert.equal(decide([completed], [earlier], SHA).state, 'failure');
});

test('decide is pending for an earlier failed gate next to the current queued gate', () => {
  const run = ciRun({ run_attempt: 2 });
  const jobs = [
    gateJob({ id: 1, run_attempt: 1, conclusion: 'failure' }),
    gateJob({ id: 2, run_attempt: 2, status: 'queued', conclusion: null }),
  ];
  const decision = decide([run], jobs, SHA);
  assert.equal(decision.state, 'pending');
  assert.equal(decision.job.id, 2);
});

// A "Re-run failed jobs" attempt lists every job of the run under the new attempt, the gate it
// did not repeat included, with its old result.
test('decide succeeds on a completed partial re-run that lists the copied green gate', () => {
  const run = ciRun({ run_attempt: 2, status: 'completed', conclusion: 'success' });
  const decision = decide([run], [gateJob({ run_attempt: 2 })], SHA);
  assert.equal(decision.state, 'success');
});

test('decide fails when the current attempt lists two gate jobs', () => {
  const jobs = [gateJob({ id: 1 }), gateJob({ id: 2 })];
  const decision = decide([ciRun()], jobs, SHA);
  assert.equal(decision.state, 'failure');
  assert.match(decision.reason, /ambiguous/);
});

test('decide ignores a gate job of another run', () => {
  const decision = decide([ciRun()], [gateJob({ run_id: 999 })], SHA);
  assert.equal(decision.state, 'pending');
});

test('the newest matching run decides, by created_at and then by id', () => {
  const older = ciRun({ id: 1, created_at: '2026-11-28T09:00:00Z' });
  const newer = ciRun({ id: 2, created_at: '2026-11-28T11:00:00Z' });
  assert.equal(selectRun([newer, older], SHA).id, 2);
  assert.equal(selectRun([older, newer], SHA).id, 2);
  const tieLow = ciRun({ id: 5 });
  const tieHigh = ciRun({ id: 7 });
  assert.equal(selectRun([tieHigh, tieLow], SHA).id, 7);
  assert.equal(selectRun([tieLow, tieHigh], SHA).id, 7);
  // The newest run's red gate decides even though an older run of the same SHA was green.
  const jobs = [gateJob({ run_id: 1 }), gateJob({ id: 9, run_id: 2, conclusion: 'failure' })];
  assert.equal(decide([older, newer], jobs, SHA).state, 'failure');
});

// --- awaitGate(): requests, deadlines, errors ---

test('awaitGate sends the exact requests and headers for the current attempt', async () => {
  const api = harness((url) =>
    isRuns(url)
      ? runList(ciRun({ id: 46, run_attempt: 3 }))
      : jobList(gateJob({ run_id: 46, run_attempt: 3 })),
  );
  const result = await api.run();
  assert.equal(result.ok, true);
  assert.deepEqual(
    api.calls.map(({ url }) => url),
    [
      `${API}/repos/${REPOSITORY}/actions/workflows/ci.yml/runs?head_sha=${SHA}&event=push&branch=develop&per_page=20`,
      `${API}/repos/${REPOSITORY}/actions/runs/46/attempts/3/jobs?per_page=100`,
    ],
  );
  assert.equal(runsUrl({ apiUrl: API, repository: REPOSITORY, sha: SHA }), api.calls[0].url);
  assert.equal(
    jobsUrl({ apiUrl: API, repository: REPOSITORY, runId: 46, attempt: 3 }),
    api.calls[1].url,
  );
  assert.doesNotMatch(api.calls[1].url, /filter=/);
  for (const { options } of api.calls) {
    assert.equal(options.method, 'GET');
    assert.deepEqual(options.headers, {
      Accept: 'application/vnd.github+json',
      Authorization: `Bearer ${TOKEN}`,
      'X-GitHub-Api-Version': '2022-11-28',
    });
    assert.ok(options.signal instanceof AbortSignal, 'every request carries a timeout signal');
  }
});

test('awaitGate returns success as soon as the gate concluded success', async () => {
  let poll = 0;
  const api = harness((url) => {
    if (isRuns(url)) {
      poll += 1;
      return runList(ciRun());
    }
    return poll < 3
      ? jobList(gateJob({ status: 'in_progress', conclusion: null }))
      : jobList(gateJob());
  });
  const result = await api.run();
  assert.deepEqual(result, {
    ok: true,
    state: 'success',
    reason: `"${GATE_JOB_NAME}" concluded success`,
    runUrl: 'https://github.com/owner/repo/actions/runs/100',
    attempt: 1,
    elapsedMs: 2 * POLL_INTERVAL_MS,
  });
  assert.deepEqual(api.sleeps, [POLL_INTERVAL_MS, POLL_INTERVAL_MS]);
  // One line per state change: the two identical pending polls log once, then the final line.
  assert.equal(api.logs.length, 2);
  assert.match(api.logs[0], /^ci-gate: pending: /);
  assert.match(
    api.logs[1],
    /^ci-gate: success: .*run https:\/\/github\.com\/owner\/repo\/actions\/runs\/100 attempt 1; gate conclusion success; elapsed 1m00s$/,
  );
});

test('awaitGate fails a red gate at once without waiting for a re-run', async () => {
  const api = harness((url) =>
    isRuns(url)
      ? runList(ciRun({ status: 'completed' }))
      : jobList(gateJob({ conclusion: 'failure' })),
  );
  const result = await api.run();
  assert.equal(result.ok, false);
  assert.equal(result.state, 'failure');
  assert.deepEqual(api.sleeps, []);
  assert.match(api.logs.at(-1), /gate conclusion failure/);
});

test('awaitGate fails after the no-run deadline, naming the SHA and the filter', async () => {
  const api = harness(() => runList());
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.ok, false);
  assert.equal(result.elapsedMs, MISSING_RUN_DEADLINE_MS);
  assert.match(result.reason, new RegExp(`head_sha=${SHA}, event=push, branch=develop`));
  assert.ok(api.sleeps.every((ms) => ms <= POLL_INTERVAL_MS));
});

test('a green run for another SHA ends in the no-run deadline, never in success', async () => {
  const foreign = ciRun({ head_sha: OTHER_SHA, status: 'completed', conclusion: 'success' });
  const api = harness((url) => (isRuns(url) ? runList(foreign) : jobList(gateJob())));
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, MISSING_RUN_DEADLINE_MS);
  assert.ok(
    api.calls.every(({ url }) => isRuns(url)),
    'no job list of a foreign run is read',
  );
});

test('awaitGate fails after the overall deadline, naming the last observed state', async () => {
  const api = harness((url) => (isRuns(url) ? runList(ciRun()) : jobList()));
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, DEADLINE_MS);
  assert.match(result.reason, /no gate result after 30m00s; last observed: .*not listed yet/);
  assert.equal(result.runUrl, 'https://github.com/owner/repo/actions/runs/100');
});

test('awaitGate fails at once on configuration errors', async () => {
  const cases = [
    [
      '401',
      () => json({ message: 'Bad credentials' }, { status: 401 }),
      /HTTP 401: Bad credentials/,
    ],
    ['404', () => json({ message: 'Not Found' }, { status: 404 }), /HTTP 404/],
    [
      'permission 403',
      () => json({ message: 'Resource not accessible' }, { status: 403 }),
      /HTTP 403/,
    ],
    ['malformed JSON', () => new Response('{not json', { status: 200 }), /malformed JSON/],
    ['missing list', () => json({ total_count: 0 }), /malformed response/],
  ];
  for (const [name, respond, reason] of cases) {
    const api = harness(respond);
    const result = await api.run();
    assert.equal(result.state, 'configuration', name);
    assert.match(result.reason, reason, name);
    assert.equal(api.calls.length, 1, `${name}: no retry`);
    assert.deepEqual(api.sleeps, [], `${name}: no wait`);
  }
});

test('awaitGate fails at once on a truncated job list', async () => {
  const api = harness((url) =>
    isRuns(url) ? runList(ciRun()) : json({ total_count: 8, jobs: [gateJob()] }),
  );
  const result = await api.run();
  assert.equal(result.state, 'configuration');
  assert.match(result.reason, /truncated, total_count 8 but 1 jobs returned/);
  assert.deepEqual(api.sleeps, []);
});

test('awaitGate retries transient errors within the deadline', async () => {
  const transient = [
    ['network error', () => Promise.reject(new TypeError('fetch failed'))],
    ['request timeout', () => Promise.reject(new DOMException('timed out', 'TimeoutError'))],
    ['500', () => json({}, { status: 500 })],
    ['502', () => json({}, { status: 502 })],
    ['429', () => json({}, { status: 429 })],
    [
      'rate-limit 403',
      () =>
        json(
          { message: 'API rate limit exceeded' },
          { status: 403, headers: { 'x-ratelimit-remaining': '0' } },
        ),
    ],
    ['retry-after 403', () => json({}, { status: 403, headers: { 'retry-after': '1' } })],
  ];
  for (const [name, failing] of transient) {
    const api = harness((url, index) => {
      if (index === 0) return failing();
      return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
    });
    const result = await api.run();
    assert.equal(result.state, 'success', name);
    assert.equal(api.sleeps.length, 1, name);
    assert.match(api.logs[0], /transient API error, retrying/, name);
  }
});

// Invariant: a secondary rate limit may send a 403 with neither `retry-after` nor
// `x-ratelimit-remaining`; its body still marks it as retryable, waiting at least a minute but
// never past the deadline. A 403 without such a body stays a permission error (test above).
test('awaitGate retries a 403 whose body names a rate limit, waiting at least 60 s', async () => {
  const secondary = () =>
    json(
      { message: 'You have exceeded a secondary rate limit. Please wait a few minutes.' },
      { status: 403 },
    );
  const once = harness((url, index) => {
    if (index === 0) return secondary();
    return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
  });
  const result = await once.run();
  assert.equal(result.state, 'success');
  assert.deepEqual(once.sleeps, [SECONDARY_RATE_LIMIT_WAIT_MS]);
  assert.match(once.logs[0], /transient API error, retrying: .*HTTP 403: .*secondary rate limit/);

  const persistent = harness(secondary);
  const timedOut = await persistent.run();
  assert.equal(timedOut.state, 'deadline');
  assert.equal(timedOut.elapsedMs, DEADLINE_MS);
  assert.ok(persistent.sleeps.every((ms) => ms <= SECONDARY_RATE_LIMIT_WAIT_MS));
  assert.match(timedOut.reason, /no gate result after 30m00s; last observed: .*HTTP 403/);
});

test('awaitGate honours retry-after and x-ratelimit-reset', async () => {
  const retryAfter = harness((url, index) => {
    if (index === 0) return json({}, { status: 429, headers: { 'retry-after': '120' } });
    return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
  });
  assert.equal((await retryAfter.run()).ok, true);
  assert.deepEqual(retryAfter.sleeps, [120_000]);

  // The fake clock starts at 0, so a reset at epoch second 300 is 300 s away.
  const reset = harness((url, index) => {
    if (index === 0) {
      return json(
        {},
        { status: 403, headers: { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': '300' } },
      );
    }
    return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
  });
  assert.equal((await reset.run()).ok, true);
  assert.deepEqual(reset.sleeps, [300_000]);

  // A short server pause never shortens the poll interval.
  const short = harness((url, index) => {
    if (index === 0) return json({}, { status: 503, headers: { 'retry-after': '2' } });
    return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
  });
  assert.equal((await short.run()).ok, true);
  assert.deepEqual(short.sleeps, [POLL_INTERVAL_MS]);
});

test('a server pause never extends past the deadline, which then names the last error', async () => {
  const api = harness(() => json({}, { status: 429, headers: { 'retry-after': '7200' } }));
  const result = await api.run();
  assert.deepEqual(api.sleeps, [DEADLINE_MS]);
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, DEADLINE_MS);
  assert.match(result.reason, /last observed: transient API error, retrying: .*HTTP 429/);
});

// Invariant: the token travels only in the Authorization header; no log line, reason or error
// message of the script carries it, even when the server or the network error echoes it.
test('no log line or error message contains the token', async () => {
  const api = harness((url, index) => {
    if (index === 0) return Promise.reject(new Error(`connect failed for ${TOKEN}`));
    return json({ message: `token ${TOKEN} is invalid` }, { status: 401 });
  });
  const result = await api.run();
  assert.equal(result.state, 'configuration');
  assert.equal(api.calls[0].options.headers.Authorization, `Bearer ${TOKEN}`);
  for (const text of [...api.logs, result.reason]) {
    assert.doesNotMatch(text, /SENTINEL_TOKEN/);
  }
  assert.ok(api.logs.some((line) => line.includes('[redacted]')));
});

// Invariant: a hung request is bounded and classified as a retryable timeout, distinct from a
// network error, so a slow API neither stalls the loop nor fails the release at once.
test('awaitGate names a request timeout or abort and retries it', async () => {
  for (const name of ['TimeoutError', 'AbortError']) {
    const api = harness((url, index) => {
      if (index === 0) return Promise.reject(new DOMException('aborted', name));
      return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
    });
    const result = await api.run();
    assert.equal(result.state, 'success', name);
    assert.match(api.logs[0], /request timeout after 15 s/, name);
    assert.doesNotMatch(api.logs[0], /network error/, name);
  }
});

// Invariant: only a missing run is bounded by the short no-run deadline. An API outage is no
// evidence that CI is missing, so it keeps the full overall deadline.
test('a persistent API outage before any run is bounded by the overall deadline', async () => {
  const api = harness(() => json({}, { status: 500 }));
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, DEADLINE_MS);
  assert.match(result.reason, /no gate result after 30m00s/);
});

// Invariant: an outage after a "no run" poll is no evidence that CI is missing, so it is not
// charged to the no-run deadline; only the overall deadline bounds it.
test('an API outage after a no-run poll is bounded by the overall deadline only', async () => {
  const api = harness((url, index) => (index === 0 ? runList() : json({}, { status: 500 })));
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, DEADLINE_MS);
  assert.match(result.reason, /no gate result after 30m00s; last observed: .*HTTP 500/);
  assert.doesNotMatch(result.reason, /no \.github\/workflows\/ci\.yml run/);
});

test('once a run is listed only the overall deadline bounds the wait', async () => {
  let polls = 0;
  const api = harness((url) => {
    if (isRuns(url)) {
      polls += 1;
      return polls < 4 ? runList() : runList(ciRun());
    }
    return jobList(gateJob({ status: 'in_progress', conclusion: null }));
  });
  const result = await api.run();
  assert.equal(result.state, 'deadline');
  assert.equal(result.elapsedMs, DEADLINE_MS);
  assert.match(result.reason, /no gate result after 30m00s/);
});

// Invariant: `run_attempt` is re-read on every poll, so a CI re-run started while the release
// waits is followed to its own attempt's jobs, and its green gate decides.
test('awaitGate follows a CI re-run to the jobs of the new attempt', async () => {
  let polls = 0;
  const api = harness((url) => {
    if (isRuns(url)) {
      polls += 1;
      return runList(ciRun({ run_attempt: polls === 1 ? 1 : 2 }));
    }
    return url.includes('/attempts/1/')
      ? jobList(gateJob({ run_attempt: 1, status: 'in_progress', conclusion: null }))
      : jobList(gateJob({ run_attempt: 2 }));
  });
  const result = await api.run();
  assert.equal(result.state, 'success');
  assert.equal(result.attempt, 2);
  const jobRequests = api.calls.map(({ url }) => url).filter((url) => !isRuns(url));
  assert.equal(jobRequests.length, 2);
  assert.match(jobRequests[0], /\/actions\/runs\/100\/attempts\/1\/jobs\?/);
  assert.match(jobRequests[1], /\/actions\/runs\/100\/attempts\/2\/jobs\?/);

  // A completed red attempt-1 gate fails at once; no later attempt is waited for.
  const red = harness((url) =>
    isRuns(url)
      ? runList(ciRun({ status: 'completed', conclusion: 'failure' }))
      : jobList(gateJob({ run_attempt: 1, conclusion: 'failure' })),
  );
  const failed = await red.run();
  assert.equal(failed.state, 'failure');
  assert.equal(failed.attempt, 1);
  assert.deepEqual(red.sleeps, []);
  assert.equal(red.calls.length, 2);
});

test('awaitGate honours a retry-after given as an HTTP date', async () => {
  const api = harness((url, index) => {
    if (index === 0) {
      return json({}, { status: 429, headers: { 'retry-after': new Date(90_000).toUTCString() } });
    }
    return isRuns(url) ? runList(ciRun()) : jobList(gateJob());
  });
  assert.equal((await api.run()).ok, true);
  assert.deepEqual(api.sleeps, [90_000]);
});

test('awaitGate fails at once on a malformed run without an integer id or attempt', async () => {
  for (const overrides of [{ id: '100' }, { run_attempt: null }, { run_attempt: 1.5 }]) {
    const api = harness(() => runList(ciRun(overrides)));
    const result = await api.run();
    assert.equal(result.state, 'configuration', JSON.stringify(overrides));
    assert.match(result.reason, /malformed run/);
    assert.equal(api.calls.length, 1);
  }
});

test('awaitGate fails at once when the job list carries no integer total_count', async () => {
  for (const total of [undefined, null, '1']) {
    const api = harness((url) =>
      isRuns(url) ? runList(ciRun()) : json({ total_count: total, jobs: [gateJob()] }),
    );
    const result = await api.run();
    assert.equal(result.state, 'configuration', String(total));
    assert.match(result.reason, /truncated/);
    assert.deepEqual(api.sleeps, []);
  }
});

// --- environment and CLI ---

test('readEnvironment requires all four variables, without defaults', () => {
  const complete = {
    GITHUB_API_URL: `${API}/`,
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: SHA,
    GITHUB_TOKEN: TOKEN,
  };
  assert.deepEqual(readEnvironment(complete), {
    apiUrl: API,
    repository: REPOSITORY,
    sha: SHA,
    token: TOKEN,
  });
  for (const name of ENVIRONMENT_VARIABLES) {
    for (const value of [undefined, '', '  ']) {
      assert.throws(
        () => readEnvironment({ ...complete, [name]: value }),
        (error) => error instanceof GateUsageError && error.message.includes(name),
        `${name}=${JSON.stringify(value)}`,
      );
    }
  }
  for (const [name, value] of [
    ['GITHUB_SHA', 'main'],
    ['GITHUB_REPOSITORY', 'no-slash'],
    ['GITHUB_API_URL', 'not a url'],
  ]) {
    assert.throws(() => readEnvironment({ ...complete, [name]: value }), GateUsageError);
  }
});

// Invariant: a missing variable fails before any API call. The API URL points at a closed local
// port, so a regression that did call would retry instead of exiting and hit the spawn timeout.
test('the CLI exits 1 with its usage line when a variable is missing', () => {
  const empty = spawnSync(process.execPath, [SCRIPT], {
    cwd: ROOT,
    encoding: 'utf8',
    env: {},
    timeout: 20_000,
  });
  assert.equal(empty.status, 1, empty.stderr);
  assert.ok(empty.stderr.includes(USAGE));
  for (const name of ENVIRONMENT_VARIABLES) assert.ok(empty.stderr.includes(name), name);
  assert.equal(empty.stdout, '');

  const complete = {
    GITHUB_API_URL: 'http://127.0.0.1:9',
    GITHUB_REPOSITORY: REPOSITORY,
    GITHUB_SHA: SHA,
    GITHUB_TOKEN: TOKEN,
  };
  for (const name of ENVIRONMENT_VARIABLES) {
    const env = { ...complete };
    delete env[name];
    const result = spawnSync(process.execPath, [SCRIPT], {
      cwd: ROOT,
      encoding: 'utf8',
      env,
      timeout: 20_000,
    });
    assert.equal(result.error, undefined, `${name}: the CLI must exit, not wait`);
    assert.equal(result.status, 1, `${name}: ${result.stderr}`);
    assert.ok(result.stderr.includes(USAGE), name);
    assert.match(result.stderr, new RegExp(`missing environment variable\\(s\\): ${name}`));
    assert.doesNotMatch(result.stderr, /SENTINEL_TOKEN/);
  }
});

// Invariant: a bare `node --test` never runs the CLI or its core as a test file.
test('the gate script and its core are not discovered as tests', () => {
  for (const file of ['scripts/await-ci-gate.mjs', 'scripts/await-ci-gate-core.mjs']) {
    assert.equal(matchesDefaultTestPattern(file), false, file);
  }
});
