// Pure core of `scripts/await-ci-gate.mjs`: the gate decision over CI's run and job lists, the
// bounded polling loop with injected fetch, clock and sleep, the classification of GitHub API
// errors, and the status lines. Repository tooling only; it is not listed in
// `RUNTIME_SCRIPT_FILES` and is never shipped. Neither this file's name nor the CLI's may match a
// default `node --test` pattern, or every bare `node --test` would run it as a test.
//
// The release workflow's `ci-gate` job runs it so `Release Please` starts only after CI's required
// gate job `Format, test and build` concluded `success` for the same commit. Everything that is
// not that result fails closed.

// The CI run that decides: the push run of `ci.yml` on `develop` for the release run's own SHA.
// `test/workflow-contracts.test.mjs` pins the job name against the name in `ci.yml`, so a rename
// breaks a test instead of stalling every release until the deadline.
export const GATE_JOB_NAME = 'Format, test and build';
export const CI_WORKFLOW_FILE = 'ci.yml';
export const CI_WORKFLOW_PATH = `.github/workflows/${CI_WORKFLOW_FILE}`;
export const CI_EVENT = 'push';
export const CI_BRANCH = 'develop';

export const POLL_INTERVAL_MS = 30_000;
// About twice the slowest of the last 30 develop push CI runs (4.3–15.1 min).
export const DEADLINE_MS = 30 * 60_000;
// A delayed run listing, or a disabled or renamed CI workflow, fails without the full deadline.
export const MISSING_RUN_DEADLINE_MS = 10 * 60_000;
// Per request, so a hung request cannot outlast the deadline.
export const REQUEST_TIMEOUT_MS = 15_000;
// GitHub's secondary rate limit may answer 403 with neither `retry-after` nor
// `x-ratelimit-remaining`; its guidance then is to wait at least one minute.
export const SECONDARY_RATE_LIMIT_WAIT_MS = 60_000;
export const RUNS_PER_PAGE = 20;
export const JOBS_PER_PAGE = 100;

export const ENVIRONMENT_VARIABLES = Object.freeze([
  'GITHUB_API_URL',
  'GITHUB_REPOSITORY',
  'GITHUB_SHA',
  'GITHUB_TOKEN',
]);

export const USAGE =
  'usage: GITHUB_API_URL=<url> GITHUB_REPOSITORY=<owner/name> GITHUB_SHA=<40-hex sha> ' +
  'GITHUB_TOKEN=<token> node scripts/await-ci-gate.mjs';

export class GateUsageError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GateUsageError';
  }
}

// A response that retrying cannot fix: a missing permission, a renamed workflow, a malformed or
// truncated body. The loop fails at once instead of spending the deadline on it.
export class GateConfigurationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'GateConfigurationError';
  }
}

// A response worth another poll within the deadline. `waitMs` is the server's requested pause.
export class GateTransientError extends Error {
  constructor(message, { waitMs = 0 } = {}) {
    super(message);
    this.name = 'GateTransientError';
    this.waitMs = waitMs;
  }
}

// The four variables from the Actions environment, without defaults. Formats are checked too, so
// a malformed value fails here instead of producing a request URL GitHub misreads.
export function readEnvironment(env) {
  const missing = ENVIRONMENT_VARIABLES.filter(
    (name) => typeof env[name] !== 'string' || env[name].trim() === '',
  );
  if (missing.length > 0) {
    throw new GateUsageError(`missing environment variable(s): ${missing.join(', ')}`);
  }
  const apiUrl = env.GITHUB_API_URL.trim().replace(/\/+$/, '');
  let parsed;
  try {
    parsed = new URL(apiUrl);
  } catch {
    parsed = null;
  }
  if (!parsed || !['https:', 'http:'].includes(parsed.protocol)) {
    throw new GateUsageError('GITHUB_API_URL must be an http(s) URL');
  }
  const repository = env.GITHUB_REPOSITORY.trim();
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) {
    throw new GateUsageError('GITHUB_REPOSITORY must have the form <owner>/<name>');
  }
  const sha = env.GITHUB_SHA.trim();
  if (!/^[0-9a-f]{40}$/.test(sha)) {
    throw new GateUsageError('GITHUB_SHA must be a 40-character lowercase hex commit SHA');
  }
  return { apiUrl, repository, sha, token: env.GITHUB_TOKEN.trim() };
}

export function runsUrl({ apiUrl, repository, sha }) {
  const query = new URLSearchParams({
    head_sha: sha,
    event: CI_EVENT,
    branch: CI_BRANCH,
    per_page: String(RUNS_PER_PAGE),
  });
  return `${apiUrl}/repos/${repository}/actions/workflows/${CI_WORKFLOW_FILE}/runs?${query}`;
}

// The jobs of exactly one attempt. `filter=latest` is deliberately not used: it selects jobs by
// `completed_at`, so while a re-run attempt starts it can still return the previous failed gate.
export function jobsUrl({ apiUrl, repository, runId, attempt }) {
  return `${apiUrl}/repos/${repository}/actions/runs/${runId}/attempts/${attempt}/jobs?per_page=${JOBS_PER_PAGE}`;
}

export function requestHeaders(token) {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

// GitHub silently ignores an unknown or misspelled query parameter, so the server-side filters
// are re-checked here: a run for another SHA, event, branch or workflow never decides.
export function matchingRuns(runs, sha) {
  return runs.filter(
    (run) =>
      run !== null &&
      typeof run === 'object' &&
      run.head_sha === sha &&
      run.event === CI_EVENT &&
      run.head_branch === CI_BRANCH &&
      run.path === CI_WORKFLOW_PATH,
  );
}

// The newest matching run by `created_at`, then by `id`; `null` when none matches.
export function selectRun(runs, sha) {
  const time = (run) => {
    const value = Date.parse(run.created_at);
    return Number.isNaN(value) ? -Infinity : value;
  };
  const sorted = matchingRuns(runs, sha).sort(
    (a, b) => time(b) - time(a) || Number(b.id) - Number(a.id),
  );
  return sorted[0] ?? null;
}

// One of `pending`, `success` or `failure` for the newest matching run and the job list of its
// current attempt. Only the gate job decides, never the whole run: `Manager compatibility` is
// advisory and has no timeout, so waiting for the run would let it stall the release.
export function decide(runs, jobs, sha) {
  const run = selectRun(runs, sha);
  if (!run) return { state: 'pending', reason: 'no matching CI run yet', run: null, job: null };
  const attempt = run.run_attempt;
  // A partial re-run lists every job of the run under the new attempt, the ones it did not re-run
  // included, with their old result; so only entries of the current attempt count.
  const gates = jobs.filter(
    (job) =>
      job !== null &&
      typeof job === 'object' &&
      job.run_id === run.id &&
      job.name === GATE_JOB_NAME &&
      job.run_attempt === attempt,
  );
  if (gates.length > 1) {
    return {
      state: 'failure',
      reason: `ambiguous: attempt ${attempt} lists ${gates.length} "${GATE_JOB_NAME}" jobs`,
      run,
      job: null,
    };
  }
  if (gates.length === 0) {
    // GitHub creates the gate's job record only once its `needs` finish, so a running CI run
    // without one is the normal state.
    if (run.status !== 'completed') {
      return {
        state: 'pending',
        reason: `"${GATE_JOB_NAME}" not listed yet (run ${run.status})`,
        run,
        job: null,
      };
    }
    return {
      state: 'failure',
      reason: `gate job not found: completed attempt ${attempt} lists no "${GATE_JOB_NAME}" job`,
      run,
      job: null,
    };
  }
  const [job] = gates;
  if (job.status !== 'completed') {
    return { state: 'pending', reason: `"${GATE_JOB_NAME}" ${job.status}`, run, job };
  }
  // Every conclusion but `success`, an unknown or missing one included, fails closed.
  if (job.conclusion === 'success') {
    return { state: 'success', reason: `"${GATE_JOB_NAME}" concluded success`, run, job };
  }
  return {
    state: 'failure',
    reason: `"${GATE_JOB_NAME}" concluded ${job.conclusion ?? 'without a conclusion'}`,
    run,
    job,
  };
}

// Replaces every occurrence of the token, so no log line or error message can carry it.
export function redact(text, token) {
  const value = String(text);
  return token ? value.split(token).join('[redacted]') : value;
}

// The server's requested pause before the next request: `retry-after` (seconds or an HTTP date),
// else the `x-ratelimit-reset` epoch when the rate limit is exhausted. 0 when it requests none.
export function requestedWaitMs(headers, nowMs) {
  const retryAfter = headers.get('retry-after');
  if (retryAfter !== null) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
    const date = Date.parse(retryAfter);
    if (!Number.isNaN(date)) return Math.max(0, date - nowMs);
  }
  const reset = headers.get('x-ratelimit-reset');
  if (headers.get('x-ratelimit-remaining') === '0' && reset !== null) {
    const seconds = Number(reset);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000 - nowMs);
  }
  return 0;
}

function isRateLimited(headers) {
  return headers.get('x-ratelimit-remaining') === '0' || headers.get('retry-after') !== null;
}

// The `message` of a JSON error body, or `null`. A body is read once, so the caller keeps it.
async function readApiMessage(response) {
  try {
    const body = JSON.parse(await response.text());
    if (typeof body?.message === 'string') return body.message;
  } catch {
    // The status code alone still names the failure.
  }
  return null;
}

function formatApiMessage(message, token) {
  return message === null ? '' : `: ${redact(message, token).slice(0, 200)}`;
}

// One GET with the timeout and the error classification. `label` names the request in messages;
// the URL is never logged with credentials, since the token travels only in the header.
export async function getJson({ fetch, url, token, label, now }) {
  let response;
  try {
    response = await fetch(url, {
      method: 'GET',
      headers: requestHeaders(token),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch (error) {
    const kind =
      error?.name === 'TimeoutError' || error?.name === 'AbortError'
        ? `request timeout after ${REQUEST_TIMEOUT_MS / 1000} s`
        : `network error: ${error?.message ?? error}`;
    throw new GateTransientError(redact(`${label}: ${kind}`, token));
  }
  const { status, headers } = response;
  if (status >= 200 && status < 300) {
    let text;
    try {
      text = await response.text();
    } catch (error) {
      throw new GateTransientError(
        redact(`${label}: network error reading body: ${error?.message ?? error}`, token),
      );
    }
    try {
      return JSON.parse(text);
    } catch {
      throw new GateConfigurationError(`${label}: malformed JSON in HTTP ${status} response`);
    }
  }
  const waitMs = requestedWaitMs(headers, now());
  if (status >= 500 || status === 429) {
    throw new GateTransientError(`${label}: HTTP ${status}`, { waitMs });
  }
  const message = await readApiMessage(response);
  if (status === 403) {
    // A secondary rate limit may name itself only in the body; it waits at least a minute.
    const bodyRateLimited = /rate limit/i.test(message ?? '');
    if (bodyRateLimited || isRateLimited(headers)) {
      throw new GateTransientError(`${label}: HTTP ${status}${formatApiMessage(message, token)}`, {
        waitMs: bodyRateLimited ? Math.max(waitMs, SECONDARY_RATE_LIMIT_WAIT_MS) : waitMs,
      });
    }
  }
  // 401, 404, any other 403 and every other status: a permission or configuration problem.
  throw new GateConfigurationError(`${label}: HTTP ${status}${formatApiMessage(message, token)}`);
}

function expectList(body, key, label) {
  if (body === null || typeof body !== 'object' || !Array.isArray(body[key])) {
    throw new GateConfigurationError(`${label}: malformed response without a "${key}" list`);
  }
  return body[key];
}

// One poll: list the runs, select the newest matching one, list its current attempt's jobs, and
// decide. Throws a GateTransientError or GateConfigurationError for an API problem.
export async function pollOnce({ fetch, apiUrl, repository, sha, token, now }) {
  const runsBody = await getJson({
    fetch,
    url: runsUrl({ apiUrl, repository, sha }),
    token,
    label: `list ${CI_WORKFLOW_FILE} runs`,
    now,
  });
  const runs = expectList(runsBody, 'workflow_runs', 'run list');
  const run = selectRun(runs, sha);
  if (!run) return decide(runs, [], sha);
  if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt)) {
    throw new GateConfigurationError(
      'run list: malformed run without an integer id or run_attempt',
    );
  }
  const jobsBody = await getJson({
    fetch,
    url: jobsUrl({ apiUrl, repository, runId: run.id, attempt: run.run_attempt }),
    token,
    label: `list jobs of run ${run.id} attempt ${run.run_attempt}`,
    now,
  });
  const jobs = expectList(jobsBody, 'jobs', 'job list');
  // No pagination: CI has 7 jobs, so a list shorter than its total fails closed.
  if (!Number.isSafeInteger(jobsBody.total_count) || jobsBody.total_count > jobs.length) {
    throw new GateConfigurationError(
      `job list: truncated, total_count ${jobsBody.total_count} but ${jobs.length} jobs returned`,
    );
  }
  return decide(runs, jobs, sha);
}

export function formatDuration(ms) {
  const seconds = Math.max(0, Math.round(ms / 1000));
  return `${Math.floor(seconds / 60)}m${String(seconds % 60).padStart(2, '0')}s`;
}

function describe({ state, reason, runUrl, attempt, conclusion, elapsedMs }) {
  const where = runUrl ? `; run ${runUrl} attempt ${attempt}` : '';
  const gate = conclusion ? `; gate conclusion ${conclusion}` : '';
  return `ci-gate: ${state}: ${reason}${where}${gate}; elapsed ${formatDuration(elapsedMs)}`;
}

// Polls until the gate decides or a deadline passes. Returns
// `{ ok, state, reason, runUrl, attempt, elapsedMs }` with `state` one of `success`, `failure`,
// `deadline` or `configuration`; only `success` has `ok: true`. Logs one line per state change.
export async function awaitGate({
  fetch,
  now,
  sleep,
  repository,
  sha,
  apiUrl,
  token,
  intervalMs = POLL_INTERVAL_MS,
  deadlineMs = DEADLINE_MS,
  missingRunDeadlineMs = MISSING_RUN_DEADLINE_MS,
  log,
}) {
  const start = now();
  let last = null;
  let lastKey = null;
  const write = (fields) => log(redact(describe(fields), token));
  // A pending poll logs only when its state differs from the previous poll's; the elapsed time
  // alone is no change.
  const emitChange = (fields) => {
    const key = JSON.stringify([fields.state, fields.reason, fields.runUrl, fields.attempt]);
    if (key !== lastKey) write(fields);
    lastKey = key;
  };
  // The final line always names the run URL, the attempt, the gate conclusion and the elapsed
  // time, so a red release run explains itself.
  const finish = (state, reason) => {
    const result = {
      ok: state === 'success',
      state,
      reason: redact(reason, token),
      runUrl: last?.runUrl ?? null,
      attempt: last?.attempt ?? null,
      elapsedMs: now() - start,
    };
    write({ ...result, conclusion: last?.conclusion ?? null });
    return result;
  };

  for (;;) {
    let observation;
    let waitMs = 0;
    try {
      const decision = await pollOnce({ fetch, apiUrl, repository, sha, token, now });
      observation = {
        state: decision.state,
        reason: decision.reason,
        runUrl: decision.run?.html_url ?? null,
        attempt: decision.run?.run_attempt ?? null,
        conclusion: decision.job?.status === 'completed' ? decision.job.conclusion : null,
        noRun: decision.run === null,
      };
    } catch (error) {
      if (error instanceof GateConfigurationError) {
        return finish('configuration', `configuration error: ${error.message}`);
      }
      if (!(error instanceof GateTransientError)) throw error;
      // An API outage keeps the previous observation's run but is no evidence that CI is
      // missing: it never sets `noRun`, so only a successful poll can reach the no-run deadline
      // and an outage after a "no run" poll is bounded by the overall deadline alone.
      observation = {
        runUrl: last?.runUrl ?? null,
        attempt: last?.attempt ?? null,
        conclusion: last?.conclusion ?? null,
        noRun: false,
        state: 'pending',
        reason: `transient API error, retrying: ${error.message}`,
      };
      waitMs = error.waitMs;
    }
    last = observation;
    if (observation.state === 'success' || observation.state === 'failure') {
      return finish(observation.state, observation.reason);
    }

    const elapsed = now() - start;
    if (observation.noRun && elapsed >= missingRunDeadlineMs) {
      return finish(
        'deadline',
        `no ${CI_WORKFLOW_PATH} run for head_sha=${sha}, event=${CI_EVENT}, branch=${CI_BRANCH} ` +
          `after ${formatDuration(missingRunDeadlineMs)}; last observed: ${observation.reason}`,
      );
    }
    if (elapsed >= deadlineMs) {
      return finish(
        'deadline',
        `no gate result after ${formatDuration(deadlineMs)}; last observed: ${observation.reason}`,
      );
    }
    emitChange({ ...observation, elapsedMs: elapsed });
    const bound = observation.noRun ? Math.min(missingRunDeadlineMs, deadlineMs) : deadlineMs;
    await sleep(Math.min(Math.max(intervalMs, waitMs), bound - elapsed));
  }
}
