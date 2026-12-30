// The Forgejo adapter of the remote tracker drives the Gitea CLI `gt` (minimum 2.1.0), never `tea`.
// Every test below runs the real `executeOperation`, `probeProvider`, `buildCommandPlan` or
// `resolveForeignProvider` against one fake runner that routes on `{ executable, args }` and answers
// the way the real `gt` 2.1.0 was observed to: `gt api --include` writes the status line and header
// block to stderr and the body to stdout, exits 0 on 2xx, 1 on any other status and 4 on 401, and
// states no status line at all when the transport itself failed. A call of `tea` throws.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import {
  buildCommandPlan,
  executeOperation,
  probeProvider,
  resolveForeignProvider,
} from '../src/scripts/remote-tracker-core.mjs';

const INSTANCE = 'https://git.example';
const HEAD = 'a'.repeat(40);
const COMMITTED_AT = '2026-07-28T20:01:19Z';

const repository = {
  host: 'git.example',
  owner: 'team',
  repository: 'flow',
  slug: 'team/flow',
  provider: 'forgejo',
  login: INSTANCE,
};
// The same repository before a probe chose a login, as `probeProvider` receives it.
const unprobedRepository = { ...repository, login: undefined };

const flagValues = (args, name) =>
  args.flatMap((arg, index) => (arg === name && index + 1 < args.length ? [args[index + 1]] : []));
const flagValue = (args, name) => flagValues(args, name)[0];

function gtVersion(version = '2.1.0') {
  return (
    `gt version ${version} (2026-11-30)\n` +
    `https://gitea.com/gitea/cli/releases/tag/v${version}\n` +
    'built with go1.27.4\n'
  );
}

const account = (host, overrides = {}) => ({
  active: true,
  credential_available: true,
  host,
  user: 'me',
  ...overrides,
});

const REASONS = {
  200: 'OK',
  201: 'Created',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  405: 'Method Not Allowed',
  409: 'Conflict',
  412: 'Precondition Failed',
  502: 'Bad Gateway',
};

// One `gt api --include` answer: status line and headers on stderr, the body on stdout.
function gtApi(status, body, headers = {}) {
  return ({ method, path }) => {
    const ok = status >= 200 && status < 300;
    const reason = REASONS[status] ?? 'Status';
    const head = [
      `HTTP/2.0 ${status} ${reason}`,
      'Content-Type: application/json',
      ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    ];
    return {
      status: ok ? 0 : status === 401 ? 4 : 1,
      stdout: body === undefined ? '' : typeof body === 'string' ? body : JSON.stringify(body),
      stderr: `${head.join('\r\n')}\r\n\r\n${
        ok ? '' : `Error: ${reason.toLowerCase()} (HTTP ${status} ${method} /api/v1/${path})\n`
      }`,
    };
  };
}

const GENERIC_HELP =
  'Flags: --include --method --input --header --title --body --head --base --draft --label ' +
  '--add-label --remove-label --json --page --limit --repo --host --color --description --ready';
const PR_READY_HELP =
  'Mark a pull request ready. Gitea treats a pull request as a draft while its title starts ' +
  'with "WIP:" or "[WIP]".';

// `options.routes` maps `"METHOD endpoint"` (query string removed) to a `gtApi` answer; the other
// options answer the subcommands that are not raw API calls.
function createGt(options = {}) {
  const routes = options.routes ?? {};
  const calls = [];
  const apiCall = (plan) => {
    const [target, query = ''] = plan.args[1].split('?');
    const path = target.replace(/^\/+/, '').replace(/^api\/v1\//, '');
    const method = flagValues(plan.args, '--method').at(-1) ?? 'GET';
    const route = routes[`${method} ${path}`];
    if (route === undefined) throw new Error(`no gt route for ${method} ${path}`);
    return route({ method, path, query: new URLSearchParams(query), plan });
  };
  const gt = (plan) => {
    const { args } = plan;
    if (args[0] === '--version') {
      return { status: 0, stdout: options.version ?? gtVersion(), stderr: '' };
    }
    if (args.at(-1) === '--help') {
      const name = args.slice(0, -1).join(' ');
      if (name === 'api' && options.apiHelp !== undefined) return options.apiHelp;
      let help = GENERIC_HELP;
      if (name === 'pr ready') help = options.prReadyHelp ?? PR_READY_HELP;
      if (name === 'pr edit') help = options.prEditHelp ?? GENERIC_HELP;
      return { status: 0, stdout: help, stderr: '' };
    }
    if (args[0] === 'auth') {
      return {
        status: 0,
        stdout: JSON.stringify(options.accounts ?? [account(INSTANCE)]),
        stderr: '',
      };
    }
    if (args[0] === 'api') return apiCall(plan);
    const verb = args.slice(0, 2).join(' ');
    const handler = options.commands?.[verb];
    if (handler !== undefined) return handler(plan);
    if (verb === 'pr edit' || verb === 'issue edit') return { status: 0, stdout: '', stderr: '' };
    throw new Error(`no fake answer for gt ${args.join(' ')}`);
  };
  const runner = async (plan) => {
    calls.push(plan);
    switch (plan.executable) {
      case 'gt':
        return gt(plan);
      case 'gh':
        return { status: 1, stdout: '', stderr: 'no token for this host' };
      case 'curl':
        if (options.curl === undefined) throw new Error('unexpected curl call');
        return options.curl(plan);
      default:
        throw new Error(`${plan.executable} must not be called: ${plan.args?.join(' ')}`);
    }
  };
  runner.calls = calls;
  runner.gt = (...prefix) =>
    calls.filter(
      (call) =>
        call.executable === 'gt' && prefix.every((word, index) => call.args[index] === word),
    );
  return runner;
}

const assertOk = (envelope) =>
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error ?? envelope));

const apply = (runner) => ({ runner, skipProbe: true, apply: true });

function pull(overrides = {}) {
  return {
    number: 12,
    title: 'feat: add the gate',
    state: 'open',
    draft: false,
    mergeable: true,
    html_url: 'https://git.example/team/flow/pulls/12',
    head: { sha: HEAD, ref: 'topic' },
    base: { ref: 'develop' },
    ...overrides,
  };
}

function issueBody(overrides = {}) {
  return {
    number: 5,
    title: 'An issue',
    body: 'Body',
    state: 'open',
    pull_request: null,
    labels: [{ name: 'bug' }],
    html_url: 'https://git.example/team/flow/issues/5',
    ...overrides,
  };
}

// The three reads `pr-merge` runs before the write, plus the read-back after it.
function mergeRoutes(merge) {
  return {
    'GET repos/team/flow/pulls/12': gtApi(200, pull()),
    [`GET repos/team/flow/commits/${HEAD}/status`]: gtApi(200, {
      state: 'success',
      sha: HEAD,
      statuses: [],
    }),
    [`GET repos/team/flow/git/commits/${HEAD}`]: gtApi(200, {
      sha: HEAD,
      commit: { committer: { date: COMMITTED_AT }, author: { date: COMMITTED_AT } },
    }),
    'POST repos/team/flow/pulls/12/merge': merge,
  };
}

const threadProbe = {
  executable: 'gt',
  capabilities: { reviewThreadReplies: true, reviewThreadResolution: true },
};

const PLAN_CASES = [
  ['label-list', {}],
  ['label-create', { payload: { name: 'bug' } }],
  ['issue-read', { number: 5 }],
  ['issue-state-wait', { number: 5 }],
  ['issue-comments-read', { number: 5 }],
  ['issue-list', {}],
  ['issue-create', { payload: { title: 'T', body: 'B', labels: ['bug'] } }],
  ['issue-update-body', { number: 5, payload: { body: 'B' } }],
  ['issue-close', { number: 5 }],
  ['issue-comment', { number: 5, payload: { body: 'B' } }],
  ['issue-comment-update', { number: 5, commentId: 7, payload: { body: 'B' } }],
  ['issue-label-add', { number: 5, payload: { labels: ['bug'] } }],
  ['issue-label-remove', { number: 5, payload: { label: 'bug' } }],
  ['pr-read', { number: 9 }],
  ['pr-files-read', { number: 9, page: 1 }],
  ['pr-comments-read', { number: 9 }],
  ['pr-list', {}],
  ['pr-create', { payload: { title: 'T', body: 'B', head: 'topic', base: 'main', draft: true } }],
  ['pr-update-body', { number: 9, payload: { body: 'B' } }],
  ['pr-update-title', { number: 9, payload: { title: 'T' } }],
  ['pr-mark-ready', { number: 9, payload: { title: 'T' } }],
  ['pr-comment', { number: 9, payload: { body: 'B' } }],
  ['review-threads-read', { number: 9 }],
  ['pr-reviews-read', { number: 9 }],
  ['repository-visibility-read', {}],
  ['repository-base-read', {}],
  ['repository-paths-check', { oid: HEAD }],
  ['repository-forge-language-read', { oid: HEAD }],
  ['viewer-read', {}],
  ['collaborator-permission-read', { login: 'alice' }],
  ['pr-status-read', { number: 9 }],
  ['pr-merge', { number: 9, payload: { method: 'squash', expectedHeadSha: HEAD } }],
  ['review-thread-reply', { number: 9, commentId: 3, payload: { body: 'B' }, probe: threadProbe }],
  ['review-thread-resolve', { number: 9, threadId: 3, probe: threadProbe }],
];

const allPlans = () =>
  PLAN_CASES.map(([operation, input]) => ({
    operation,
    plan: buildCommandPlan(operation, input, repository),
  }));

// --- plans -------------------------------------------------------------------------------------

test('no Forgejo plan runs tea; every one runs gt against the instance given by --host', () => {
  const offenders = [];
  for (const { operation, plan } of allPlans()) {
    if (plan.executable !== 'gt') offenders.push(`${operation}: executable ${plan.executable}`);
    if (flagValue(plan.args, '--host') !== INSTANCE) offenders.push(`${operation}: no --host`);
    if (plan.args.includes('--login')) offenders.push(`${operation}: --login`);
    if (plan.args[0] !== 'api' && flagValue(plan.args, '--repo') !== 'team/flow') {
      offenders.push(`${operation}: no --repo`);
    }
  }
  assert.deepEqual(offenders, []);
});

test('gt api plans keep --include and send request bodies on stdin with --input -', () => {
  const offenders = [];
  for (const { operation, plan } of allPlans()) {
    if (plan.args[0] !== 'api') continue;
    if (!plan.args.includes('--include')) {
      offenders.push(`${operation}: no --include`);
    }
    if (plan.args.includes('--data') || plan.args.includes('@-')) {
      offenders.push(`${operation}: tea body flags`);
    }
    if (plan.stdin !== undefined && flagValue(plan.args, '--input') !== '-') {
      offenders.push(`${operation}: body without --input -`);
    }
    if (plan.stdin === undefined && plan.args.includes('--input')) {
      offenders.push(`${operation}: --input without a body`);
    }
  }
  assert.deepEqual(offenders, []);
  // The body itself never enters the argv, which the dry-run preview publishes.
  const close = buildCommandPlan('issue-close', { number: 5 }, repository);
  assert.deepEqual(JSON.parse(close.stdin), { state: 'closed' });
  assert.equal(JSON.stringify(close.args).includes('closed'), false);
});

test('edit, create and label plans use the gt flag spellings and never --force', () => {
  const create = buildCommandPlan(
    'pr-create',
    { payload: { title: 'T', body: 'B', head: 'topic', base: 'main', draft: true } },
    repository,
  );
  assert.deepEqual(create.args.slice(0, 2), ['pr', 'create']);
  assert.equal(create.args.includes('--draft'), true);
  assert.equal(flagValue(create.args, '--head'), 'topic');
  assert.equal(flagValue(create.args, '--base'), 'main');
  // gt itself prepends `WIP: ` for --draft, so the title is passed through untouched.
  assert.equal(flagValue(create.args, '--title'), 'T');
  assert.equal(flagValue(create.args, '--body'), 'B');
  assert.deepEqual(flagValue(create.args, '--json').split(',').sort(), ['number', 'url']);
  const ready = buildCommandPlan(
    'pr-create',
    { payload: { title: 'T', body: 'B', head: 'topic', base: 'main' } },
    repository,
  );
  assert.equal(ready.args.includes('--draft'), false);

  const title = buildCommandPlan(
    'pr-update-title',
    { number: 9, payload: { title: 'T2' } },
    repository,
  );
  assert.deepEqual(title.args.slice(0, 3), ['pr', 'edit', '9']);
  assert.equal(flagValue(title.args, '--title'), 'T2');
  const kept = buildCommandPlan(
    'pr-update-title',
    { number: 9, payload: { title: 'T2', keepDraft: true } },
    repository,
  );
  assert.equal(flagValue(kept.args, '--title'), 'WIP: T2');
  const body = buildCommandPlan(
    'pr-update-body',
    { number: 9, payload: { body: 'New' } },
    repository,
  );
  assert.deepEqual(body.args.slice(0, 3), ['pr', 'edit', '9']);
  assert.equal(flagValue(body.args, '--body'), 'New');
  assert.equal(body.args.includes('--description'), false);

  const issueEdit = buildCommandPlan(
    'issue-update-body',
    { number: 5, payload: { body: 'New' } },
    repository,
  );
  assert.deepEqual(issueEdit.args.slice(0, 3), ['issue', 'edit', '5']);
  assert.equal(flagValue(issueEdit.args, '--body'), 'New');
  const add = buildCommandPlan(
    'issue-label-add',
    { number: 5, payload: { labels: ['a', 'b'] } },
    repository,
  );
  assert.equal(add.args[1], 'repos/team/flow/issues/5/labels');
  assert.equal(flagValue(add.args, '--method'), 'POST');
  assert.deepEqual(JSON.parse(add.stdin), { labels: ['a', 'b'] });
  const remove = buildCommandPlan(
    'issue-label-remove',
    { number: 5, payload: { label: 'a' } },
    repository,
  );
  assert.equal(remove.args[1], 'repos/team/flow/issues/5/labels/{id}');
  assert.equal(flagValue(remove.args, '--method'), 'DELETE');

  const list = buildCommandPlan('label-list', { page: 2, limit: 100 }, repository);
  assert.deepEqual(list.args.slice(0, 2), ['label', 'list']);
  assert.equal(flagValue(list.args, '--page'), '2');
  assert.equal(flagValue(list.args, '--limit'), '100');
  assert.equal(list.args.includes('--exclude-org'), false);
  for (const name of ['bug', '-dash']) {
    const labelCreate = buildCommandPlan('label-create', { payload: { name } }, repository);
    assert.deepEqual(labelCreate.args.slice(0, 2), ['label', 'create']);
    assert.equal(labelCreate.args.includes(name), true);
    assert.equal(labelCreate.args.includes('--force'), false);
    assert.equal(flagValue(labelCreate.args, '--color'), 'ededed');
  }
  // A name that starts with a dash would read as a flag, so it follows `--` as the last argument.
  const dashed = buildCommandPlan('label-create', { payload: { name: '-dash' } }, repository);
  assert.deepEqual(dashed.args.slice(-2), ['--', '-dash']);
});

// --- version gate and login matching -----------------------------------------------------------

test('probe accepts gt 2.1.0, names the instance URL as the login and uses no tea', async () => {
  const runner = createGt();
  const probe = await probeProvider(unprobedRepository, runner);
  assert.equal(probe.executable, 'gt');
  assert.equal(probe.authenticated, true);
  assert.equal(probe.login, INSTANCE);
  assert.equal(probe.loginUrl, INSTANCE);
  for (const capability of [
    'issueCreate',
    'issueClose',
    'pullRequestMerge',
    'pullRequestMarkReady',
    'pullRequestDraftCreate',
    'labelCreate',
    'viewerRead',
  ]) {
    assert.equal(probe.capabilities[capability], true, capability);
  }
  assert.equal(
    runner.calls.every((call) => call.executable === 'gt'),
    true,
  );
  assert.deepEqual(runner.calls[0].args, ['--version']);
  const status = runner.gt('auth', 'status');
  assert.equal(status.length, 1);
  assert.equal(status[0].args.includes('--json'), true);
  // Every raw read and write rides on the one `gt api --help` probe.
  assert.equal(runner.gt('api', '--help').length, 1);
  assert.equal(
    runner.calls.slice(1).every((call) => call.args[0] === 'auth' || call.args.at(-1) === '--help'),
    true,
  );
});

test('probe rejects a gt below 2.1.0, a foreign gt and a missing gt', async () => {
  const reject = (options) =>
    probeProvider(unprobedRepository, createGt(options)).then(
      () => assert.fail('the probe must reject this gt'),
      (error) => error,
    );
  const old = await reject({ version: gtVersion('2.0.9') });
  assert.equal(old.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(old.details.capability, 'version');
  assert.equal(old.details.minimum, '2.1.0');

  // Graphite prints a bare version, and another `gt` may print a version line without the Gitea
  // CLI release URL; neither is the tool this adapter drives.
  for (const version of [
    '1.7.2\n',
    'gt version 2.5.0\n',
    'gt version 2.5.0 (2026-11-30)\nbuilt with go1.27.4\n',
  ]) {
    const foreign = await reject({ version });
    assert.equal(foreign.code, 'UNSUPPORTED_CAPABILITY', version);
    assert.equal(foreign.details.capability, 'version', version);
    assert.match(foreign.message, /Gitea CLI/i, version);
  }

  await assert.rejects(
    probeProvider(unprobedRepository, async () => ({ error: { code: 'ENOENT' } })),
    (error) => error.code === 'CLI_MISSING' && error.details.executable === 'gt',
  );
});

test('login matching reads gt auth status for the host, port and sub-path of the instance', async () => {
  const withSubPath = await probeProvider(
    unprobedRepository,
    createGt({
      accounts: [account('https://other.example'), account('https://git.example/forge')],
    }),
  );
  assert.equal(withSubPath.login, 'https://git.example/forge');
  assert.equal(withSubPath.loginUrl, 'https://git.example/forge');

  const withPort = await probeProvider(
    { ...unprobedRepository, host: 'git.example:8443' },
    createGt({ accounts: [account('https://git.example:8443')] }),
  );
  assert.equal(withPort.login, 'https://git.example:8443');

  // Only the active, usable account of a host counts, whatever the order of the listing.
  const accounts = [
    account('https://git.example/old', { active: false }),
    account('https://git.example/forge'),
  ];
  for (const listed of [accounts, [...accounts].reverse()]) {
    const several = await probeProvider(unprobedRepository, createGt({ accounts: listed }));
    assert.equal(several.login, 'https://git.example/forge');
  }

  // A token from the environment lists an account without a user name.
  const anonymous = await probeProvider(
    unprobedRepository,
    createGt({ accounts: [account(INSTANCE, { user: '' })] }),
  );
  assert.equal(anonymous.login, INSTANCE);
});

test('login matching fails with AUTH_FAILED for inactive, credential-less, foreign and no accounts', async () => {
  const unusable = {
    inactive: [account(INSTANCE, { active: false })],
    'no credential': [account(INSTANCE, { credential_available: false })],
    'other host': [account('https://elsewhere.example')],
    none: [],
  };
  for (const [name, accounts] of Object.entries(unusable)) {
    await assert.rejects(
      probeProvider(unprobedRepository, createGt({ accounts })),
      (error) => error.code === 'AUTH_FAILED',
      name,
    );
  }
});

// --- repository resolution ---------------------------------------------------------------------

test('repository-resolve classifies an unknown host through gt auth status', async () => {
  const runner = createGt();
  const resolved = await executeOperation(
    'repository-resolve',
    { remote: 'git@git.example:team/flow.git' },
    { runner },
  );
  assertOk(resolved);
  assert.equal(resolved.provider, 'forgejo');
  assert.equal(resolved.data.slug, 'team/flow');
  assert.equal(resolved.data.login, INSTANCE);
  assert.equal(runner.gt('auth', 'status').length, 1);

  const unknown = await executeOperation(
    'repository-resolve',
    { remote: 'git@stranger.example:team/flow.git' },
    { runner: createGt() },
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.code, 'AMBIGUOUS_HOST');
});

test('resolveForeignProvider answers through gt and leaks no userinfo of the account host', async () => {
  const secret = 'tok3n-SENTINEL';
  const runner = createGt({
    accounts: [account(`https://deploy:${secret}@git.example/forge`)],
  });
  const result = await resolveForeignProvider({ host: 'git.example', runner });
  assert.equal(result.provider, 'forgejo');
  assert.equal(Object.hasOwn(result, 'teaLogins'), false);
  assert.equal(result.gtLogins.length, 1);
  assert.equal(result.gtLogins[0].host, 'git.example');
  assert.equal(result.gtLogins[0].name, result.login);
  assert.equal(Object.hasOwn(result.gtLogins[0], 'url'), false);
  assert.equal(JSON.stringify(result).includes(secret), false);
  assert.equal(
    runner.calls.some((call) => call.executable === 'tea'),
    false,
  );

  const plain = await resolveForeignProvider({ host: 'git.example', runner: createGt() });
  assert.equal(plain.login, INSTANCE);

  for (const accounts of [
    [account('https://elsewhere.example')],
    [account(INSTANCE, { active: false })],
  ]) {
    assert.equal(
      await resolveForeignProvider({ host: 'git.example', runner: createGt({ accounts }) }),
      null,
    );
  }
});

test('capabilities follow the gt api help and the gt pr ready draft wording', async () => {
  const withoutInput = await probeProvider(
    unprobedRepository,
    createGt({ apiHelp: { status: 0, stdout: '--include --method', stderr: '' } }),
  );
  for (const capability of ['issueClose', 'pullRequestMerge', 'pullRequestStatus', 'viewerRead']) {
    assert.equal(withoutInput.capabilities[capability], false, capability);
  }
  const noApi = await probeProvider(
    unprobedRepository,
    createGt({ apiHelp: { status: 1, stdout: '', stderr: 'unknown command' } }),
  );
  assert.equal(noApi.capabilities.pullRequestMerge, false);

  const noWip = await probeProvider(
    unprobedRepository,
    createGt({ prReadyHelp: { status: 0, stdout: 'Mark a pull request ready.', stderr: '' } }),
  );
  assert.equal(noWip.capabilities.pullRequestMarkReady, false);
  assert.equal(noWip.capabilities.pullRequestMerge, true);
});

// --- status classification of gt api -----------------------------------------------------------

test('pr-merge is decided by the HTTP status on stderr, not by the exit code', async () => {
  const input = {
    repository,
    number: 12,
    payload: { method: 'squash', expectedHeadSha: HEAD },
  };
  const run = (merge) => {
    const runner = createGt({ routes: mergeRoutes(merge) });
    return executeOperation('pr-merge', input, apply(runner)).then((envelope) => ({
      envelope,
      runner,
    }));
  };

  const merged = await run(gtApi(200, undefined));
  assertOk(merged.envelope);
  const write = merged.runner.gt('api', 'repos/team/flow/pulls/12/merge')[0];
  assert.equal(flagValue(write.args, '--input'), '-');
  assert.equal(JSON.parse(write.stdin).head_commit_id, HEAD);

  for (const status of [405, 403]) {
    const { envelope } = await run(gtApi(status, { message: 'not allowed' }));
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'COMMAND_FAILED');
    assert.equal(envelope.error.details.status, status);
    assert.notEqual(envelope.error.details.mutationMayHaveSucceeded, true);
  }

  const raced = await run(gtApi(409, { message: 'head out of date' }));
  assert.equal(raced.envelope.error.code, 'STALE_WRITE');
  assert.equal(raced.envelope.error.details.merged, false);
  assert.notEqual(raced.envelope.error.details.mutationMayHaveSucceeded, true);

  // A proxy's HTML 502 may hide a merge the forge applied.
  const unstated = await run(gtApi(502, '<html>Bad Gateway</html>'));
  assert.equal(unstated.envelope.error.code, 'COMMAND_FAILED');
  assert.equal(unstated.envelope.error.details.status, 502);
  assert.equal(unstated.envelope.error.details.mutationMayHaveSucceeded, true);
  assert.equal(unstated.envelope.error.retryable, false);

  // No status line: the exit-code path applies, and the merge may have been applied.
  const dropped = await run(() => ({
    status: 1,
    stdout: '',
    stderr: 'Error: dial tcp 10.0.0.1:443: connect: connection refused\n',
  }));
  assert.equal(dropped.envelope.error.code, 'COMMAND_FAILED');
  assert.equal(dropped.envelope.error.details.mutationMayHaveSucceeded, true);
  assert.equal(dropped.envelope.error.retryable, false);

  // A killed process is never read as success.
  const killed = await run(() => ({
    status: null,
    signal: 'SIGTERM',
    timedOut: true,
    stdout: '',
    stderr: '',
  }));
  assert.equal(killed.envelope.ok, false);
  assert.equal(killed.envelope.error.details.mutationMayHaveSucceeded, true);
});

test('a response that breaks off behind a 2xx status never reports success and flags the mutation', async () => {
  const brokenOff = (request) => ({
    ...gtApi(200, '{"number": 5, "sta')(request),
    status: 1,
    stderr: `${gtApi(200, '')(request).stderr}Error: unexpected EOF\n`,
  });
  const runner = createGt({ routes: { 'PATCH repos/team/flow/issues/5': brokenOff } });
  const envelope = await executeOperation('issue-close', { repository, number: 5 }, apply(runner));
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'COMMAND_FAILED');
  assert.equal(envelope.error.retryable, false);
  assert.equal(envelope.error.details.mutationMayHaveSucceeded, true);
});

test('issue-close, reads, auth and permission failures keep their status-based classification', async () => {
  const run = (operation, input, routes) => {
    const runner = createGt({ routes });
    return executeOperation(operation, { repository, ...input }, apply(runner));
  };

  const closed = await run(
    'issue-close',
    { number: 5 },
    {
      'PATCH repos/team/flow/issues/5': gtApi(200, issueBody({ state: 'closed' })),
    },
  );
  assertOk(closed);
  assert.equal(closed.data.result.state, 'closed');

  const unstated = await run(
    'issue-close',
    { number: 5 },
    {
      'PATCH repos/team/flow/issues/5': gtApi(502, '<html>Bad Gateway</html>'),
    },
  );
  assert.equal(unstated.error.code, 'COMMAND_FAILED');
  assert.equal(unstated.error.details.mutationMayHaveSucceeded, true);
  assert.equal(unstated.error.retryable, false);

  const forbidden = await run(
    'issue-close',
    { number: 5 },
    {
      'PATCH repos/team/flow/issues/5': gtApi(403, { message: 'locked' }),
    },
  );
  assert.equal(forbidden.error.code, 'COMMAND_FAILED');
  assert.equal(forbidden.error.details.status, 403);
  assert.notEqual(forbidden.error.details.mutationMayHaveSucceeded, true);
  assert.equal(forbidden.error.retryable, false);

  // A read observes nothing, so a 5xx stays retryable and carries no applied flag.
  const read = await run(
    'pr-read',
    { number: 9 },
    {
      'GET repos/team/flow/pulls/9': gtApi(502, '<html>Bad Gateway</html>'),
    },
  );
  assert.equal(read.error.code, 'COMMAND_FAILED');
  assert.equal(read.error.retryable, true);
  assert.notEqual(read.error.details.mutationMayHaveSucceeded, true);

  // gt exits 4 on a 401; it is a refusal, not a transport failure.
  const unauthorized = await run(
    'viewer-read',
    {},
    {
      'GET user': gtApi(401, { message: 'token is required' }),
    },
  );
  assert.equal(unauthorized.error.code, 'COMMAND_FAILED');
  assert.equal(unauthorized.error.details.status, 401);
  assert.equal(unauthorized.error.retryable, false);
  assert.notEqual(unauthorized.error.details.mutationMayHaveSucceeded, true);

  const unknownUser = await run(
    'collaborator-permission-read',
    { login: 'alice' },
    {
      'GET repos/team/flow/collaborators/alice/permission': gtApi(404, { message: 'not found' }),
    },
  );
  assert.equal(unknownUser.error.code, 'TARGET_NOT_FOUND');
  const known = await run(
    'collaborator-permission-read',
    { login: 'alice' },
    {
      'GET repos/team/flow/collaborators/alice/permission': gtApi(200, {
        permission: 'write',
        role_name: 'write',
      }),
    },
  );
  assert.equal(known.data.result.permission, 'write');
});

// --- creates -----------------------------------------------------------------------------------

const ISSUES = 'POST repos/team/flow/issues';

// The two label reads: `own` is the repository's list, `shared` the organization's, where
// `undefined` is a repository owned by a user. Repository ids start at 1, organization ids at 900.
function labelReads(own, shared) {
  const entries = (names, base) => names.map((name, index) => ({ id: base + index, name }));
  return {
    commands: {
      'label list': ({ args }) => ({
        status: 0,
        stdout: JSON.stringify(flagValue(args, '--page') === '1' ? entries(own, 1) : []),
        stderr: '',
      }),
    },
    routes: {
      'GET orgs/team/labels':
        shared === undefined
          ? gtApi(404, { message: 'not found' })
          : gtApi(200, entries(shared, 900), { 'X-Total-Count': String(shared.length) }),
    },
  };
}

// The forge's answer to a create: the issue with exactly the labels the request named.
const createsIssue = (request) =>
  gtApi(
    201,
    issueBody({ labels: (JSON.parse(request.plan.stdin).labels ?? []).map((id) => ({ id })) }),
  )(request);

async function issueCreate({
  labels,
  reads = labelReads(['bug', 'triage']),
  answer = createsIssue,
} = {}) {
  const runner = createGt({
    commands: reads.commands,
    routes: { ...reads.routes, [ISSUES]: answer },
  });
  const payload = { title: 'Fix it', body: 'Body text', ...(labels && { labels }) };
  const envelope = await executeOperation('issue-create', { repository, payload }, apply(runner));
  const writes = runner
    .gt('api', 'repos/team/flow/issues')
    .map((call) => ({ call, body: JSON.parse(call.stdin) }));
  return { envelope, runner, writes };
}

test('issue-create sends one raw create with resolved label ids', async () => {
  const { envelope, writes } = await issueCreate({ labels: ['bug', 'triage'] });
  assertOk(envelope);
  assert.equal(envelope.data.result.number, 5);
  assert.equal(envelope.data.result.url, 'https://git.example/team/flow/issues/5');
  assert.deepEqual(envelope.data.result.labels, ['bug', 'triage']);
  assert.equal(writes.length, 1);
  assert.equal(flagValue(writes[0].call.args, '--host'), INSTANCE);
  assert.equal(flagValue(writes[0].call.args, '--method'), 'POST');
  assert.deepEqual(writes[0].body, { title: 'Fix it', body: 'Body text', labels: [1, 2] });

  // Without labels nothing is resolved and the field stays out of the request.
  const plain = await issueCreate();
  assertOk(plain.envelope);
  assert.deepEqual(plain.writes[0].body, { title: 'Fix it', body: 'Body text' });
  assert.equal(plain.runner.gt('label', 'list').length, 0);
});

test('issue-create resolves every label name to one label, whoever else owns the name', async () => {
  const cases = [
    ['the organization owns the same name', ['dup'], labelReads(['dup'], ['dup']), [1]],
    ['only the organization has it', ['shared'], labelReads(['bug'], ['x', 'shared']), [901]],
    ['the repository holds copies', ['twice'], labelReads(['twice', 'twice']), [1]],
    ['another case', ['Bug'], labelReads(['x', 'bug']), [2]],
    ['exact before another case', ['Bug'], labelReads(['bug', 'Bug']), [2]],
    ['a comma in the name', ['a,b'], labelReads(['a', 'b', 'a,b']), [3]],
  ];
  for (const [name, labels, reads, ids] of cases) {
    const { envelope, writes } = await issueCreate({ labels, reads });
    assert.equal(envelope.ok, true, `${name}: ${JSON.stringify(envelope.error)}`);
    assert.deepEqual(writes[0].body.labels, ids, name);
  }

  // The organization is asked only for a name the repository does not have.
  const own = await issueCreate({ labels: ['dup'], reads: labelReads(['dup'], ['dup']) });
  assert.equal(
    own.runner.gt('api').some(({ args }) => args[1].startsWith('orgs/')),
    false,
  );

  // An unknown label creates nothing and is not worth a retry, also without an organization.
  for (const shared of [['other'], undefined]) {
    const unknown = await issueCreate({ labels: ['nope'], reads: labelReads(['bug'], shared) });
    assert.equal(unknown.envelope.error.code, 'COMMAND_FAILED');
    assert.equal(unknown.envelope.error.retryable, false);
    assert.equal(unknown.writes.length, 0);
  }
});

// A forge whose issue 5 really stores labels, so a lost concurrent change is visible. `between` runs
// after the adapter's last read and before its first write.
function labelForge(own, shared, carried, between = () => {}) {
  const reads = labelReads(own, shared);
  const all = [
    ...own.map((name, index) => ({ id: 1 + index, name })),
    ...(shared ?? []).map((name, index) => ({ id: 900 + index, name })),
  ];
  const state = { ids: [...carried] };
  let changed = false;
  const write = (apply) => (request) => {
    if (!changed) between(state);
    changed = true;
    return apply(request);
  };
  const labels = () => all.filter(({ id }) => state.ids.includes(id));
  const routes = {
    ...reads.routes,
    'GET repos/team/flow/issues/5': (request) =>
      gtApi(200, issueBody({ labels: labels() }))(request),
    'POST repos/team/flow/issues/5/labels': write((request) => {
      state.ids = [...new Set([...state.ids, ...JSON.parse(request.plan.stdin).labels])];
      return gtApi(200, labels())(request);
    }),
  };
  for (const { id } of all) {
    routes[`DELETE repos/team/flow/issues/5/labels/${id}`] = write((request) => {
      state.ids = state.ids.filter((entry) => entry !== id);
      return { ...gtApi(204)(request) };
    });
  }
  return { state, runner: createGt({ routes, commands: reads.commands }) };
}

const editLabels = (operation, payload, runner) =>
  executeOperation(operation, { repository, number: 5, payload }, apply(runner));

test('a label edit keeps a label somebody else changes meanwhile', async () => {
  const concurrent = (state) => state.ids.push(3);
  const add = labelForge(['a', 'b', 'c'], undefined, [1], concurrent);
  assertOk(await editLabels('issue-label-add', { labels: ['b'] }, add.runner));
  assert.deepEqual(add.state.ids.sort(), [1, 2, 3]);

  const remove = labelForge(['a', 'b', 'c'], undefined, [1, 2], concurrent);
  assertOk(await editLabels('issue-label-remove', { label: 'b' }, remove.runner));
  assert.deepEqual(remove.state.ids.sort(), [1, 3]);

  // `gt issue edit` would write the complete list back.
  assert.equal(add.runner.gt('issue', 'edit').length, 0);
  assert.equal(remove.runner.gt('issue', 'edit').length, 0);
});

test('a label edit works when the organization owns a label of the same name', async () => {
  const add = labelForge(['dup'], ['dup', 'shared'], []);
  assertOk(await editLabels('issue-label-add', { labels: ['dup', 'shared'] }, add.runner));
  assert.deepEqual(add.state.ids, [1, 901]);

  // The issue may carry the organization's copy; a removal leaves neither.
  const remove = labelForge(['dup'], ['dup'], [1, 900]);
  const removed = await editLabels('issue-label-remove', { label: 'dup' }, remove.runner);
  assertOk(removed);
  assert.deepEqual(remove.state.ids, []);
  assert.equal(removed.data.unchanged, false);
  assert.deepEqual(
    removed.data.commands.map(({ args }) => args[1]),
    ['', '/labels/1', '/labels/900'].map((path) => `repos/team/flow/issues/5${path}`),
  );
});

test('sf-label-migrate edits single labels on Forgejo as well', async () => {
  const forge = labelForge(['sf-fix', 'effective-flow-fix', 'kept'], undefined, [1, 3]);
  const envelope = await executeOperation(
    'sf-label-migrate',
    { repository, issues: [{ number: 5, labels: ['sf-fix', 'kept'] }] },
    apply(forge.runner),
  );
  assertOk(envelope);
  assert.deepEqual(forge.state.ids.sort(), [2, 3]);
  assert.equal(forge.runner.gt('issue', 'edit').length, 0);
});

test('a label edit writes nothing for an absent or unknown label and reports a refusal', async () => {
  const absent = labelForge(['a', 'b'], undefined, [1]);
  const unchanged = await editLabels('issue-label-remove', { label: 'b' }, absent.runner);
  assertOk(unchanged);
  assert.equal(unchanged.data.unchanged, true);
  assert.deepEqual(absent.state.ids, [1]);

  const preview = await executeOperation(
    'issue-label-remove',
    { repository, number: 5, payload: { label: 'b' } },
    { runner: () => assert.fail('a dry run calls nothing'), skipProbe: true },
  );
  assert.equal(preview.dryRun, true);
  assert.equal(preview.data.label, 'b');

  const unknown = await editLabels('issue-label-add', { labels: ['nope'] }, absent.runner);
  assert.equal(unknown.error.code, 'TARGET_NOT_FOUND');
  assert.equal(unknown.error.retryable, false);
  assert.deepEqual(absent.state.ids, [1]);

  const reads = labelReads(['a']);
  const refused = await editLabels(
    'issue-label-add',
    { labels: ['a'] },
    createGt({
      commands: reads.commands,
      routes: { 'POST repos/team/flow/issues/5/labels': gtApi(403, { message: 'locked' }) },
    }),
  );
  assert.equal(refused.error.code, 'COMMAND_FAILED');
  assert.equal(refused.error.details.status, 403);
  assert.equal(refused.error.retryable, false);
});

test('issue-create failures never become success and flag an issue that may exist', async () => {
  const possiblyCreated = async (name, code, options) => {
    const { envelope, writes } = await issueCreate(options);
    assert.equal(envelope.ok, false, name);
    assert.equal(envelope.error.code, code, name);
    assert.equal(envelope.error.retryable, false, name);
    assert.equal(envelope.error.details.mutationMayHaveSucceeded, true, name);
    assert.equal(writes.length, 1, name);
    return envelope.error;
  };
  // The forge drops the labels of an account that may not set them and still answers 201.
  const dropped = await possiblyCreated('dropped labels', 'COMMAND_FAILED', {
    labels: ['bug'],
    answer: gtApi(201, issueBody({ labels: [] })),
  });
  assert.equal(dropped.details.number, 5);
  assert.deepEqual(dropped.details.missing, ['bug']);

  await possiblyCreated('5xx', 'COMMAND_FAILED', { answer: gtApi(502, '<html>Bad Gateway') });
  await possiblyCreated('no answer', 'COMMAND_FAILED', {
    answer: () => ({ status: 1, stdout: '', stderr: 'Error: unexpected EOF\n' }),
  });
  await possiblyCreated('unreadable 2xx', 'INVALID_PAYLOAD', { answer: gtApi(201, '{"numb') });
  // The URL must name this repository and the issue kind: not another repository, a pull request, a
  // sub-path or another public host.
  for (const url of [
    'https://git.example/other/repo/issues/5',
    'https://git.example/team/flow/pulls/5',
    'https://git.example/git/team/flow/issues/5',
    'https://public.example/team/flow/issues/5',
  ]) {
    await possiblyCreated(url, 'INVALID_PAYLOAD', {
      answer: gtApi(201, issueBody({ html_url: url })),
    });
  }

  // A stated refusal created nothing.
  const refused = await issueCreate({ answer: gtApi(403, { message: 'locked' }) });
  assert.equal(refused.envelope.error.code, 'COMMAND_FAILED');
  assert.equal(refused.envelope.error.retryable, false);
  assert.notEqual(refused.envelope.error.details.mutationMayHaveSucceeded, true);
});

test('a pr-create that fails but states a pull request is never retryable', async () => {
  const prCreate = (stdout) =>
    executeOperation(
      'pr-create',
      { repository, payload: { title: 'T', body: 'B', head: 'topic', base: 'main' } },
      apply(
        createGt({
          commands: {
            'pr create': () => ({
              status: 1,
              stdout,
              stderr: 'Error: created without reviewers\n',
            }),
          },
        }),
      ),
    );
  const url = 'https://git.example/team/flow/pulls/5';
  const stated = await prCreate(JSON.stringify({ number: 5, url }));
  assert.equal(stated.error.code, 'COMMAND_FAILED');
  assert.equal(stated.error.details.url, url);

  for (const reported of [
    { number: 5, url },
    { number: 5, url: 'https://git.example/git/team/flow/pulls/5' },
    { number: 5, url: 'https://public.example/team/flow/pulls/5' },
    { number: 5 },
  ]) {
    const name = JSON.stringify(reported);
    const { error } = await prCreate(name);
    assert.equal(error.code, 'COMMAND_FAILED', name);
    assert.equal(error.retryable, false, name);
    assert.equal(error.details.mutationMayHaveSucceeded, true, name);
  }

  const nothing = await prCreate('');
  assert.equal(nothing.error.code, 'COMMAND_FAILED');
  assert.notEqual(nothing.error.details.mutationMayHaveSucceeded, true);
});

test('pr-create sends --draft once the probe attests it and reports the draft', async () => {
  const created = { number: 5, url: 'https://git.example/team/flow/pulls/5' };
  const runner = createGt({
    commands: { 'pr create': () => ({ status: 0, stdout: JSON.stringify(created), stderr: '' }) },
  });
  const envelope = await executeOperation(
    'pr-create',
    {
      repository,
      payload: { title: 'T', body: '', head: 'topic', base: 'main', draft: true },
      probe: { executable: 'gt', capabilities: { pullRequestDraftCreate: true } },
    },
    apply(runner),
  );
  assertOk(envelope);
  assert.equal(envelope.data.result.number, 5);
  assert.equal(envelope.data.result.draft, true);
  const [call] = runner.gt('pr', 'create');
  assert.equal(call.args.includes('--draft'), true);
  assert.equal(flagValue(call.args, '--title'), 'T');
  assert.equal(flagValue(call.args, '--head'), 'topic');
  assert.equal(flagValue(call.args, '--base'), 'main');

  const unsupported = await executeOperation(
    'pr-create',
    {
      repository,
      payload: { title: 'T', body: 'B', head: 'topic', base: 'main', draft: true },
      probe: { executable: 'gt', capabilities: { pullRequestDraftCreate: false } },
    },
    apply(createGt()),
  );
  assert.equal(unsupported.error.code, 'UNSUPPORTED_CAPABILITY');
});

// --- raw API reads -----------------------------------------------------------------------------

test('issue-comments-read returns every comment of the raw API, not a count', async () => {
  const comments = [1, 2, 3].map((id) => ({
    id,
    body: `comment ${id}\nsecond line`,
    user: { login: id === 2 ? 'bot' : 'alice' },
    created_at: '2026-07-28T20:01:19Z',
    html_url: `https://git.example/team/flow/issues/5#issuecomment-${id}`,
  }));
  const runner = createGt({
    routes: {
      'GET repos/team/flow/issues/5/comments': ({ query, ...context }) =>
        Number(query.get('page') ?? 1) > 1
          ? gtApi(200, [])(context)
          : gtApi(200, comments, { 'X-Total-Count': String(comments.length) })(context),
    },
  });
  const envelope = await executeOperation(
    'issue-comments-read',
    { repository, number: 5 },
    { runner, skipProbe: true },
  );
  assertOk(envelope);
  assert.deepEqual(
    envelope.data.result.map((comment) => [comment.id, comment.body]),
    comments.map((comment) => [comment.id, comment.body]),
  );
  assert.equal(runner.gt('issue', 'view').length, 0);
});

test('issue-read reads the raw issue and rejects a pull request behind the number', async () => {
  const read = (number, body) =>
    executeOperation(
      'issue-read',
      { repository, number },
      {
        runner: createGt({
          routes: { [`GET repos/team/flow/issues/${number}`]: gtApi(200, body) },
        }),
        skipProbe: true,
      },
    );
  const issue = await read(5, issueBody());
  assertOk(issue);
  assert.equal(issue.data.result.number, 5);
  assert.equal(issue.data.result.state, 'open');
  assert.deepEqual(issue.data.result.labels, ['bug']);

  const pullRequest = await read(7, issueBody({ number: 7, pull_request: { merged: false } }));
  assert.equal(pullRequest.ok, false);
  assert.equal(pullRequest.error.code, 'INVALID_PAYLOAD');
  assert.equal(pullRequest.error.details.reason, 'pull-request');
});

// --- labels ------------------------------------------------------------------------------------

function labelRoutes(existing, create) {
  return createGt({
    commands: {
      'label list': (plan) => ({
        status: 0,
        stdout: JSON.stringify(flagValue(plan.args, '--page') === '1' ? existing : []),
        stderr: '',
      }),
      'label create': create ?? (() => ({ status: 1, stdout: '', stderr: 'unexpected create' })),
    },
  });
}

const labelInput = (name) => ({ repository, payload: { name, color: 'ededed', description: '' } });

test('label-create lists first, creates only a missing label and tolerates the already-exists race', async () => {
  const bug = { id: 1, name: 'bug', color: 'ededed', description: '' };

  const existing = labelRoutes([bug]);
  const unchanged = await executeOperation('label-create', labelInput('bug'), apply(existing));
  assertOk(unchanged);
  assert.equal(unchanged.data.result.created, false);
  assert.equal(existing.gt('label', 'create').length, 0);
  assert.equal(existing.gt('label', 'list').length >= 1, true);

  const fresh = labelRoutes([bug], () => ({
    status: 0,
    stdout: JSON.stringify({ id: 3, name: 'new-label', color: 'ededed', description: '' }),
    stderr: '',
  }));
  const created = await executeOperation('label-create', labelInput('new-label'), apply(fresh));
  assertOk(created);
  assert.equal(created.data.result.created, true);
  assert.equal(created.data.result.label.id, 3);
  const [create] = fresh.gt('label', 'create');
  assert.equal(create.args.includes('new-label'), true);
  assert.equal(create.args.includes('--force'), false);
  assert.equal(flagValue(create.args, '--host'), INSTANCE);

  // Another run created the label between the list and the create.
  const raced = labelRoutes([], () => ({
    status: 1,
    stdout: '',
    stderr: 'Error: label "bug" already exists in team/flow; pass --force to update it\n',
  }));
  const tolerated = await executeOperation('label-create', labelInput('bug'), apply(raced));
  assertOk(tolerated);
  assert.equal(tolerated.data.result.created, false);
  assert.equal(tolerated.data.unchanged, true);
  assert.equal(raced.gt('label', 'create')[0].args.includes('--force'), false);

  // Any other create failure still fails.
  const failed = labelRoutes([], () => ({ status: 1, stdout: '', stderr: 'Error: forbidden\n' }));
  const refused = await executeOperation('label-create', labelInput('bug'), apply(failed));
  assert.equal(refused.ok, false);
  assert.equal(refused.error.code, 'COMMAND_FAILED');
});

// --- API description ---------------------------------------------------------------------------

const SWAGGER = {
  info: { version: '1.22.0' },
  paths: {
    '/repos/{owner}/{repo}/pulls/{index}/comments/{id}/replies': { post: {} },
    '/repos/{owner}/{repo}/pulls/comments/{id}/resolve': { post: {} },
  },
};

const curlAnswer = (document) => () => ({
  status: 0,
  stdout: `${JSON.stringify(document)}\n200`,
  stderr: '',
});
const curlUrl = (call) => call.args[call.args.indexOf('--url') + 1];

test('the API description is read once with anonymous curl on the login base, sub-path kept', async () => {
  const login = 'https://git.example/forge';
  const runner = createGt({ accounts: [account(login)], curl: curlAnswer(SWAGGER) });
  const probe = await probeProvider(unprobedRepository, runner, { reviewThreadWrites: true });
  const curls = runner.calls.filter((call) => call.executable === 'curl');
  assert.equal(curls.length, 1);
  assert.equal(curlUrl(curls[0]), `${login}/swagger.v1.json`);
  // gt refuses an absolute URL outside /api/v1, so the description never goes through gt api.
  assert.equal(
    runner.calls.some((call) => call.executable === 'gt' && call.args[1]?.includes('swagger')),
    false,
  );
  assert.equal(probe.capabilities.reviewThreadReplies, true);
  assert.equal(probe.capabilities.reviewThreadResolution, true);

  // Without the request the description is not downloaded at all.
  const quiet = createGt({ curl: curlAnswer(SWAGGER) });
  const plain = await probeProvider(unprobedRepository, quiet);
  assert.equal(
    quiet.calls.some((call) => call.executable === 'curl'),
    false,
  );
  assert.equal(plain.capabilities.reviewThreadReplies, false);

  // One declared route alone enables neither write.
  const oneRoute = createGt({
    curl: curlAnswer({
      paths: { '/repos/{owner}/{repo}/pulls/{index}/comments/{id}/replies': { post: {} } },
    }),
  });
  const partial = await probeProvider(unprobedRepository, oneRoute, { reviewThreadWrites: true });
  assert.equal(partial.capabilities.reviewThreadReplies, false);
  assert.equal(partial.capabilities.reviewThreadResolution, false);
});

test('an unreadable API description leaves both thread writes unsupported and the rest working', async () => {
  const failures = {
    'curl failure': {
      accounts: undefined,
      curl: () => ({ status: 6, stdout: '', stderr: 'resolve' }),
    },
    'curl missing': { accounts: undefined, curl: () => ({ error: { code: 'ENOENT' } }) },
    'non-2xx': {
      accounts: undefined,
      curl: () => ({ status: 0, stdout: '{"message":"no"}\n404', stderr: '' }),
    },
    'not JSON': {
      accounts: undefined,
      curl: () => ({ status: 0, stdout: 'oops\n200', stderr: '' }),
    },
  };
  for (const [name, options] of Object.entries(failures)) {
    const probe = await probeProvider(unprobedRepository, createGt(options), {
      reviewThreadWrites: true,
    });
    assert.equal(probe.capabilities.reviewThreadReplies, false, name);
    assert.equal(probe.capabilities.reviewThreadResolution, false, name);
    assert.equal(probe.capabilities.pullRequestMerge, true, name);
    assert.equal(probe.capabilities.issueCreate, true, name);
  }

  // Plain http is not read anonymously: no curl call, same outcome.
  const insecure = createGt({
    accounts: [account('http://git.example')],
    curl: curlAnswer(SWAGGER),
  });
  const probe = await probeProvider(unprobedRepository, insecure, { reviewThreadWrites: true });
  assert.equal(
    insecure.calls.some((call) => call.executable === 'curl'),
    false,
  );
  assert.equal(probe.capabilities.reviewThreadReplies, false);
  assert.equal(probe.capabilities.pullRequestMerge, true);
});

test('Gitea pr-round-snapshot starts every API part before the first finishes and keeps each part its own code', async () => {
  const inner = createGt({
    routes: {
      'GET user': gtApi(200, { login: 'me' }),
      'GET repos/team/flow/pulls/12': gtApi(200, pull()),
      'GET repos/team/flow/issues/12/comments': gtApi(502, '<html>Bad Gateway</html>'),
    },
  });
  // The response of each `gt api` call is held back until all three have started; a sequential
  // implementation never gets there, so a 500 ms cap fails it instead of hanging. The parts then
  // finish in the reverse of the requested order.
  const delays = { comments: 40, user: 20, pulls: 0 };
  const events = [];
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const runner = async (plan) => {
    if (plan.executable !== 'gt' || plan.args[0] !== 'api') return inner(plan);
    const name = ['comments', 'user', 'pulls'].find((word) => plan.args[1].includes(word));
    events.push(`start ${name}`);
    if (events.length === 3) release();
    let timer;
    await Promise.race([
      gate,
      new Promise((resolve) => {
        timer = setTimeout(resolve, 500);
      }),
    ]);
    clearTimeout(timer);
    await new Promise((resolve) => setTimeout(resolve, delays[name]));
    const result = inner(plan);
    events.push(`end ${name}`);
    return result;
  };
  const parts = ['pr-comments-read', 'pr-reviews-read', 'viewer-read', 'pr-read'];
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    {
      cwd: process.cwd(),
      number: 12,
      repository,
      parts,
      probe: { login: INSTANCE, capabilities: { prReviewsRead: false } },
    },
    { runner, skipProbe: true },
  );
  assertOk(snapshot);
  assert.deepEqual(
    events.slice(0, 3).map((event) => event.slice(0, 5)),
    ['start', 'start', 'start'],
  );
  assert.deepEqual(events.slice(3), ['end pulls', 'end user', 'end comments']);
  assert.deepEqual(Object.keys(snapshot.data.parts), parts);
  const results = snapshot.data.parts;
  assert.equal(results['pr-comments-read'].error.code, 'COMMAND_FAILED');
  assert.equal(results['pr-reviews-read'].error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(results['viewer-read'].ok, true);
  assert.equal(results['pr-read'].ok, true);
});

test('a 401 from gt stays a part error of the Gitea snapshot, never AUTH_FAILED', async () => {
  const runner = createGt({
    routes: {
      'GET user': gtApi(401, { message: 'token is required' }),
      'GET repos/team/flow/pulls/12': gtApi(200, pull()),
    },
  });
  const snapshot = await executeOperation(
    'pr-round-snapshot',
    { cwd: process.cwd(), number: 12, repository, parts: ['viewer-read', 'pr-read'] },
    { runner },
  );
  assertOk(snapshot);
  assert.equal(runner.gt('auth').length, 1, 'the probe ran');
  assert.equal(snapshot.data.parts['viewer-read'].error.code, 'COMMAND_FAILED');
  assert.equal(snapshot.data.parts['pr-read'].ok, true);
});

// --- the draft state lives in the title (issue #1135) -------------------------------------------

const DRAFT_PREFIX = /^(?:WIP:|\[WIP\])\s*/i;

// Pull request 12 behind a `gt` 2.1.0 that keeps its title: `pr edit --title` on a draft restores
// `WIP: ` unless the new title already has a prefix or `--ready` is given, which strips it. Every
// read computes `draft` from the stored title, as Gitea does.
function createDraftGt(options = {}) {
  const stored = { title: 'WIP: feat: add the gate' };
  const isDraft = () => DRAFT_PREFIX.test(stored.title);
  const runner = createGt({
    ...options,
    commands: {
      'pr edit': ({ args }) => {
        const title = flagValue(args, '--title') ?? stored.title;
        if (args.includes('--ready')) stored.title = title.replace(DRAFT_PREFIX, '');
        else if (isDraft() && !args.includes('--draft') && !DRAFT_PREFIX.test(title)) {
          stored.title = `WIP: ${title}`;
        } else stored.title = title;
        return { status: 0, stdout: '', stderr: '' };
      },
    },
    routes: {
      'GET repos/team/flow/pulls/12': (request) =>
        gtApi(200, pull({ title: stored.title, draft: isDraft() }))(request),
    },
  });
  return { runner, stored, isDraft };
}

// Invariant: marking a Gitea draft ready ends the draft in one edit that carries the final title
// and `--ready`, confirmed by one read, with no second write.
test('pr-mark-ready ends the draft of a gt that restores the WIP prefix', async () => {
  const { runner, stored } = createDraftGt();
  const envelope = await executeOperation(
    'pr-mark-ready',
    { repository, number: 12, payload: { title: 'feat: publish the plan' } },
    apply(runner),
  );
  assertOk(envelope);
  assert.equal(envelope.data.result.ready, true);
  assert.equal(stored.title, 'feat: publish the plan');
  assert.equal(runner.calls.length, 2, 'one edit and one read, no other call');
  const [edit, read] = runner.calls;
  assert.deepEqual(edit.args.slice(0, 2), ['pr', 'edit']);
  assert.equal(flagValue(edit.args, '--title'), 'feat: publish the plan');
  assert.equal(edit.args.includes('--ready'), true);
  assert.equal(read.args[0], 'api');
});

// Invariant: a retitle under `keepDraft` leaves a draft with exactly one `WIP: ` prefix, whether or
// not the requested title already carries one.
test('pr-update-title with keepDraft keeps a gt draft with exactly one WIP prefix', async () => {
  for (const title of ['feat: retitled', 'WIP: feat: retitled', '[WIP] WIP: feat: retitled']) {
    const { runner, stored, isDraft } = createDraftGt();
    const envelope = await executeOperation(
      'pr-update-title',
      { repository, number: 12, payload: { title, keepDraft: true } },
      apply(runner),
    );
    assertOk(envelope);
    assert.equal(stored.title, 'WIP: feat: retitled', title);
    assert.equal(isDraft(), true, title);
  }
});

// Invariant: a plain retitle never ends a draft as a side effect.
test('pr-update-title without keepDraft leaves a gt draft a draft', async () => {
  const { runner, stored, isDraft } = createDraftGt();
  const envelope = await executeOperation(
    'pr-update-title',
    { repository, number: 12, payload: { title: 'feat: retitled' } },
    apply(runner),
  );
  assertOk(envelope);
  assert.equal(stored.title, 'WIP: feat: retitled');
  assert.equal(isDraft(), true);
});

// Invariant: without `gt pr edit --ready` the adapter cannot end a draft, so it says so before any
// write, while plain title edits stay supported.
test('a gt without pr edit --ready cannot mark ready but still edits titles', async () => {
  const options = { prEditHelp: 'Flags: --title --body --add-label --remove-label --repo' };
  const probe = await probeProvider(unprobedRepository, createGt(options));
  assert.equal(probe.capabilities.pullRequestMarkReady, false);
  assert.equal(probe.capabilities.pullRequestTitleUpdate, true);

  const { runner, stored } = createDraftGt(options);
  const envelope = await executeOperation(
    'pr-mark-ready',
    { cwd: process.cwd(), repository, number: 12, payload: { title: 'feat: publish the plan' } },
    { runner, apply: true },
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'UNSUPPORTED_CAPABILITY');
  assert.equal(envelope.error.details.capability, 'pullRequestMarkReady');
  assert.equal(stored.title, 'WIP: feat: add the gate');
  assert.equal(
    runner.gt('pr', 'edit').every((call) => call.args.at(-1) === '--help'),
    true,
  );
});
