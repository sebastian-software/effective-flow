// Real-Git suite for the mechanics computation helper, against a local bare remote.
//
// Every expectation names its source: `shared/base-branch-resolution.md`,
// `shared/worktree-integration.md` step 4, or the pinned decision of
// `docs/plan/2026-10-29-mechanics-computation-helper.md` ("plan: <section>").

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

import { executeOperation as resolveConfiguration } from '../src/scripts/config-resolve-core.mjs';
import { executeOperation } from '../src/scripts/effective-flow-mechanics-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  XDG_CONFIG_HOME: join(tmpdir(), 'effective-flow-mechanics-no-xdg-config'),
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
  GIT_ASKPASS: undefined,
  SSH_ASKPASS: undefined,
};

// The shipped runner with the isolated Git environment underneath the call's own environment.
const shippedRunner = createProcessRunner();
const runner = (call) => shippedRunner({ ...call, env: { ...GIT_ENV, ...(call.env ?? {}) } });

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function commit(root, file, content) {
  writeFileSync(join(root, file), content);
  git(root, 'add', file);
  git(root, 'commit', '-q', '-m', file);
  return git(root, 'rev-parse', 'HEAD');
}

// A bare remote with `main` and `develop`, a `seed` that publishes, and a full clone `local`.
function fixture(t) {
  const container = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-mechanics-git-')));
  t.after(() => rmSync(container, { recursive: true, force: true }));
  const remote = join(container, 'remote.git');
  const seed = join(container, 'seed');
  const local = join(container, 'local');
  mkdirSync(remote);
  git(remote, 'init', '-q', '--bare', '--initial-branch=main');
  mkdirSync(seed);
  git(seed, 'init', '-q', '--initial-branch=main');
  git(seed, 'remote', 'add', 'origin', remote);
  commit(seed, 'a.txt', 'a\n');
  git(seed, 'push', '-q', 'origin', 'main');
  git(seed, 'switch', '-q', '-c', 'develop');
  commit(seed, 'b.txt', 'b\n');
  git(seed, 'push', '-q', 'origin', 'develop');
  git(container, 'clone', '-q', remote, local);
  return { container, remote, seed, local };
}

async function data(operation, input) {
  const envelope = await executeOperation(operation, input, { runner, env: {} });
  assert.equal(envelope.ok, true, JSON.stringify(envelope));
  return envelope.data;
}

async function fetchBase(cwd, input = {}) {
  return await data('base-branch-fetch', {
    cwd,
    remote: 'origin',
    branch: 'develop',
    deliberateDivergence: false,
    ...input,
  });
}

test('base-branch-resolve: remote ref is fetch-required, derived default from origin/HEAD', async (t) => {
  // base-branch-resolution.md: classification against `git remote`; default from origin/HEAD.
  const { local } = fixture(t);
  const explicit = await data('base-branch-resolve', { cwd: local, configured: 'origin/develop' });
  assert.equal(explicit.outcome, 'fetch-required');
  assert.deepEqual([explicit.remote, explicit.branch], ['origin', 'develop']);
  const derived = await data('base-branch-resolve', { cwd: local, configured: null });
  assert.equal(derived.outcome, 'fetch-required');
  assert.deepEqual([derived.remote, derived.branch], ['origin', 'main']);
  git(local, 'remote', 'set-head', 'origin', '--delete');
  const fallback = await data('base-branch-resolve', { cwd: local, configured: null });
  assert.deepEqual([fallback.remote, fallback.branch], ['origin', 'main']);
});

test('base-branch-resolve: local arm without a remote', async (t) => {
  // base-branch-resolution.md "Remote not configured".
  const { seed } = fixture(t);
  git(seed, 'remote', 'remove', 'origin');
  git(seed, 'branch', 'feature/foo');
  const plain = await data('base-branch-resolve', { cwd: seed, configured: 'main' });
  assert.equal(plain.outcome, 'resolved');
  assert.equal(plain.baseRef, 'main');
  // `feature/foo` with no remote named `feature` is the local branch.
  const slashed = await data('base-branch-resolve', { cwd: seed, configured: 'feature/foo' });
  assert.equal(slashed.outcome, 'resolved');
  assert.equal(slashed.localBranch, 'feature/foo');
  const substituted = await data('base-branch-resolve', {
    cwd: seed,
    configured: 'origin/develop',
  });
  assert.equal(substituted.outcome, 'resolved-substituted');
  assert.deepEqual([substituted.baseRef, substituted.localBranch], ['develop', 'develop']);
  for (const configured of ['origin/nope', 'nope', '-x', '--all']) {
    const result = await data('base-branch-resolve', { cwd: seed, configured });
    assert.equal(result.outcome, 'unresolvable', configured);
  }
  assert.equal(git(seed, 'branch', '--list', 'nope'), '', 'no base branch is ever created');
});

test('base-branch-resolve: a plan Base branch precedes delivery.baseBranch, absent changes nothing', async (t) => {
  // base-branch-resolution.md step 1 and plan-contract.md "Base branch": the plan field is the
  // per-run integration target; without it the configured or derived value resolves as before.
  const { local } = fixture(t);
  const integration = 'origin/effective-flow/2.0-integration';
  const fromPlan = await data('base-branch-resolve', {
    cwd: local,
    configured: 'origin/develop',
    planBaseBranch: integration,
  });
  assert.equal(fromPlan.outcome, 'fetch-required');
  assert.equal(fromPlan.source, 'plan');
  assert.deepEqual(
    [fromPlan.value, fromPlan.remote, fromPlan.branch, fromPlan.derived],
    [integration, 'origin', 'effective-flow/2.0-integration', false],
  );
  const overDerived = await data('base-branch-resolve', {
    cwd: local,
    configured: null,
    planBaseBranch: integration,
  });
  assert.deepEqual(
    [overDerived.branch, overDerived.source],
    ['effective-flow/2.0-integration', 'plan'],
  );
  for (const planBaseBranch of [undefined, null]) {
    const configured = await data('base-branch-resolve', {
      cwd: local,
      configured: 'origin/develop',
      ...(planBaseBranch === undefined ? {} : { planBaseBranch }),
    });
    assert.deepEqual([configured.branch, configured.source], ['develop', 'configuration']);
    const derived = await data('base-branch-resolve', {
      cwd: local,
      configured: null,
      ...(planBaseBranch === undefined ? {} : { planBaseBranch }),
    });
    assert.deepEqual([derived.branch, derived.source], ['main', 'derived']);
  }
  for (const planBaseBranch of [
    'develop',
    'upstream/develop',
    'origin/',
    'origin/-x',
    'origin/a..b',
    // The plan-lint rule (`baseBranchValueValid`) decides, not `git check-ref-format --branch`,
    // which would expand `@{-N}`; a `HEAD` part never names a branch.
    'origin/@{-1}',
    'origin/HEAD',
    'origin/release/HEAD',
    7,
  ]) {
    const envelope = await executeOperation(
      'base-branch-resolve',
      { cwd: local, configured: 'origin/develop', planBaseBranch },
      { runner, env: {} },
    );
    assert.equal(envelope.ok, false, String(planBaseBranch));
    assert.equal(envelope.error.code, 'INVALID_INPUT', String(planBaseBranch));
  }
});

test('base-branch-resolve: a Base branch argument precedes the plan, configuration and the derived default', async (t) => {
  // base-branch-resolution.md: the user's argument is the highest-precedence source and is
  // `origin/<branch>` like the plan value; `source` names which of the four supplied the value.
  const { local } = fixture(t);
  const integration = 'origin/effective-flow/2.0-integration';
  const alone = await data('base-branch-resolve', {
    cwd: local,
    configured: null,
    argumentBaseBranch: integration,
  });
  assert.equal(alone.outcome, 'fetch-required');
  assert.deepEqual(
    [alone.value, alone.remote, alone.branch, alone.derived, alone.source],
    [integration, 'origin', 'effective-flow/2.0-integration', false, 'argument'],
  );
  const overConfigured = await data('base-branch-resolve', {
    cwd: local,
    configured: 'origin/develop',
    argumentBaseBranch: integration,
  });
  assert.deepEqual(
    [overConfigured.branch, overConfigured.source],
    ['effective-flow/2.0-integration', 'argument'],
  );
  const overDerived = await data('base-branch-resolve', {
    cwd: local,
    configured: null,
    argumentBaseBranch: 'origin/develop',
  });
  assert.deepEqual([overDerived.branch, overDerived.derived], ['develop', false]);
  assert.equal(overDerived.source, 'argument');
  const equalToPlan = await data('base-branch-resolve', {
    cwd: local,
    configured: 'origin/develop',
    planBaseBranch: integration,
    argumentBaseBranch: integration,
  });
  assert.deepEqual(
    [equalToPlan.branch, equalToPlan.source],
    ['effective-flow/2.0-integration', 'argument'],
  );
});

test('base-branch-resolve: an argument differing from the plan Base branch is a conflict that names both', async (t) => {
  // The argument never silently overrides a plan: INVALID_INPUT with both values in the details.
  const { local } = fixture(t);
  const envelope = await executeOperation(
    'base-branch-resolve',
    {
      cwd: local,
      configured: 'origin/develop',
      planBaseBranch: 'origin/effective-flow/2.0-integration',
      argumentBaseBranch: 'origin/develop',
    },
    { runner, env: {} },
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.deepEqual(envelope.error.details, {
    field: 'argumentBaseBranch',
    argument: 'origin/develop',
    plan: 'origin/effective-flow/2.0-integration',
  });
});

test('base-branch-resolve: an invalid argumentBaseBranch is refused like an invalid plan value', async (t) => {
  const { local } = fixture(t);
  for (const argumentBaseBranch of [
    'develop',
    'upstream/develop',
    'origin/',
    'origin/-x',
    'origin/a..b',
    'origin/@{-1}',
    'origin/HEAD',
    'origin/release/HEAD',
    '',
    7,
    {},
  ]) {
    const envelope = await executeOperation(
      'base-branch-resolve',
      { cwd: local, configured: 'origin/develop', argumentBaseBranch },
      { runner, env: {} },
    );
    assert.equal(envelope.ok, false, String(argumentBaseBranch));
    assert.equal(envelope.error.code, 'INVALID_INPUT', String(argumentBaseBranch));
    assert.equal(envelope.error.details.field, 'argumentBaseBranch', String(argumentBaseBranch));
  }
});

test('base-branch-resolve: calls without argumentBaseBranch resolve exactly as before', async (t) => {
  // An absent or null argument changes nothing: plan, configuration and derived sources stand.
  const { local } = fixture(t);
  for (const argument of [{}, { argumentBaseBranch: null }]) {
    const fromPlan = await data('base-branch-resolve', {
      cwd: local,
      configured: 'origin/develop',
      planBaseBranch: 'origin/effective-flow/2.0-integration',
      ...argument,
    });
    assert.deepEqual(
      [fromPlan.branch, fromPlan.source],
      ['effective-flow/2.0-integration', 'plan'],
    );
    const configured = await data('base-branch-resolve', {
      cwd: local,
      configured: 'origin/develop',
      ...argument,
    });
    assert.deepEqual([configured.branch, configured.source], ['develop', 'configuration']);
    const derived = await data('base-branch-resolve', {
      cwd: local,
      configured: null,
      ...argument,
    });
    assert.deepEqual([derived.branch, derived.source], ['main', 'derived']);
  }
});

test('base-branch-fetch resolves the fetched ref and names an origin/HEAD divergence', async (t) => {
  // base-branch-resolution.md "Remote configured" and its origin/HEAD comparison.
  const { seed, local } = fixture(t);
  const tip = commit(seed, 'c.txt', 'c\n');
  git(seed, 'push', '-q', 'origin', 'develop');
  const result = await fetchBase(local);
  assert.equal(result.outcome, 'resolved');
  assert.equal(result.baseRef, 'origin/develop');
  assert.equal(result.localBranch, 'develop');
  assert.equal(result.oid, tip);
  assert.deepEqual(result.divergence, { originHead: 'origin/main' });
  assert.equal((await fetchBase(local, { deliberateDivergence: true })).divergence, null);
  assert.equal((await fetchBase(local, { branch: 'main' })).divergence, null);
  git(local, 'remote', 'add', 'upstream', git(local, 'remote', 'get-url', 'origin'));
  git(local, 'fetch', '-q', 'upstream');
  const upstream = await fetchBase(local, { remote: 'upstream' });
  assert.equal(upstream.outcome, 'resolved');
  assert.equal(upstream.divergence, null, 'a non-origin remote is not compared');
});

test('a failed fetch with a remote configured never falls back to a local branch', async (t) => {
  // base-branch-resolution.md: "never fall back here".
  const { local } = fixture(t);
  git(local, 'branch', 'gone');
  const absent = await fetchBase(local, { branch: 'gone' });
  assert.ok(['fetch-failed', 'unresolvable'].includes(absent.outcome), absent.outcome);
  assert.equal(absent.baseRef, undefined);
  git(local, 'remote', 'add', 'broken', join(local, 'does-not-exist.git'));
  const broken = await fetchBase(local, { remote: 'broken', branch: 'gone' });
  assert.equal(broken.outcome, 'fetch-failed');
  assert.equal(typeof broken.error, 'string');
  assert.equal(broken.baseRef, undefined);
});

test('a single-branch clone or narrowed refspec leaves the tracking ref stale', async (t) => {
  // plan: "base-branch-fetch" — FETCH_HEAD against refs/remotes/<remote>/<branch>.
  const { container, remote, local } = fixture(t);
  const single = join(container, 'single');
  git(container, 'clone', '-q', '--single-branch', '--branch', 'main', remote, single);
  assert.equal((await fetchBase(single)).outcome, 'tracking-stale');
  git(local, 'update-ref', '-d', 'refs/remotes/origin/develop');
  git(local, 'config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  assert.equal((await fetchBase(local)).outcome, 'tracking-stale');
});

test('option and refspec injection is refused before any fetch', async (t) => {
  // plan: "Edge cases" — "Injection attempts".
  const { local } = fixture(t);
  for (const branch of ['--upload-pack=touch x', '-x', 'x:refs/heads/main', '+x']) {
    const envelope = await executeOperation(
      'base-branch-fetch',
      { cwd: local, remote: 'origin', branch, deliberateDivergence: false },
      { runner, env: {} },
    );
    assert.equal(envelope.ok, false, branch);
    assert.equal(envelope.error.code, 'INVALID_INPUT', branch);
  }
  const unlisted = await executeOperation(
    'base-branch-fetch',
    { cwd: local, remote: 'elsewhere', branch: 'main', deliberateDivergence: false },
    { runner, env: {} },
  );
  assert.equal(unlisted.error.code, 'INVALID_INPUT');
});

test('a fetch that would prompt for credentials fails instead of hanging', async (t) => {
  // plan: "Edge cases" — "Hang": the non-interactive environment fails the prompt.
  const { local } = fixture(t);
  const server = createServer((request, response) => {
    response.writeHead(401, { 'WWW-Authenticate': 'Basic realm="x"' });
    response.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const { port } = server.address();
  git(local, 'remote', 'add', 'locked', `http://127.0.0.1:${port}/r.git`);
  const started = Date.now();
  const result = await fetchBase(local, { remote: 'locked', branch: 'main' });
  assert.equal(result.outcome, 'fetch-failed');
  assert.ok(Date.now() - started < 30_000, 'ended well within the fetch bound');
});

test('delivery-branch-name counts local and remote-tracking branches as taken', async (t) => {
  // worktree-integration.md step 4; plan: "Delivery branch naming".
  const { seed, local } = fixture(t);
  const name = async () =>
    (
      await data('delivery-branch-name', {
        cwd: local,
        branchPrefix: 'team',
        skill: 'build',
        text: 'User login',
        visibility: 'standard',
      })
    ).branch;
  assert.equal(await name(), 'team/build/user-login');
  git(local, 'branch', 'team/build/user-login');
  assert.equal(await name(), 'team/build/user-login-2');
  git(seed, 'push', '-q', 'origin', 'HEAD:refs/heads/team/build/user-login-2');
  git(local, 'fetch', '-q', 'origin');
  const chosen = await name();
  assert.equal(chosen, 'team/build/user-login-3');
  const check = spawnSync('git', ['check-ref-format', '--branch', chosen], { encoding: 'utf8' });
  assert.equal(check.status, 0);
});

// Cross-helper contract: the resolver's `data.visibility` passes verbatim into
// `delivery-branch-name` (deliver.md step 3.2, worktree-integration.md step 4), in both modes.
function setupDocument(rows) {
  const table = Object.entries(rows)
    .map(([key, value]) => `| ${key} | ${value} |`)
    .join('\n');
  return `# Effective Flow project setup\n\n## Status\n\nActive\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${table}\n`;
}

function writeSetup(root, relative, rows) {
  const target = join(root, relative);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, setupDocument(rows));
}

async function resolvedConfiguration(cwd) {
  const envelope = await resolveConfiguration('resolve', { cwd, tool: 'deliver' }, {});
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  return envelope.data;
}

async function branchFromResolution(cwd, resolution, input = {}) {
  return await data('delivery-branch-name', {
    cwd,
    branchPrefix: resolution.values['delivery.branchPrefix'].value,
    skill: 'build',
    text: 'Effective Flow login',
    visibility: resolution.visibility,
    ...input,
  });
}

test('a standard config-resolve visibility names the delivery branch unchanged', async (t) => {
  const { local } = fixture(t);
  writeSetup(local, join('docs', 'adr', 'effective-flow-project-setup.md'), {
    'delivery.branchPrefix': 'team',
  });
  const resolution = await resolvedConfiguration(local);
  assert.equal(resolution.visibility, 'standard');
  const named = await branchFromResolution(local, resolution);
  assert.equal(named.outcome, 'named');
  assert.equal(named.branch, 'team/build/effective-flow-login');
  assert.equal(named.sanitized, false);
});

test('a hidden config-resolve visibility keeps the disclosure handling', async (t) => {
  const { local } = fixture(t);
  writeSetup(local, join('.effective-flow', 'project-setup.md'), {
    visibility: 'hidden',
    'delivery.branchPrefix': 'work',
  });
  const resolution = await resolvedConfiguration(local);
  assert.equal(resolution.visibility, 'hidden');
  const named = await branchFromResolution(local, resolution);
  assert.equal(named.outcome, 'named');
  assert.equal(named.branch, 'work/build/login');
  assert.equal(named.originalSlug, 'effective-flow-login');
  assert.equal(named.sanitized, true);
  const disclosing = await branchFromResolution(local, resolution, {
    branchPrefix: 'Effective-Flow',
  });
  assert.equal(disclosing.outcome, 'prefix-discloses');
  assert.equal(disclosing.branch, undefined);
});

// ---------------------------------------------------------------------------------------------
// review-scope-resolve (plan 2026-12-26 "Approach" step 1 and "Edge cases"); real Git throughout.

async function scope(cwd, argument, kind) {
  return await data('review-scope-resolve', {
    cwd,
    argument,
    ...(kind === undefined ? {} : { kind }),
  });
}

test('review-scope-resolve: commits resolve by full hash, short hash, HEAD, HEAD~n and tag', async (t) => {
  const { local } = fixture(t);
  const second = commit(local, 'c.txt', 'c\n');
  const first = git(local, 'rev-parse', 'HEAD~1');
  git(local, 'tag', 'v1', first);
  const full = await scope(local, second);
  assert.deepEqual([full.outcome, full.form, full.oid], ['resolved', 'commit', second]);
  const short = await scope(local, second.slice(0, 8));
  assert.deepEqual([short.outcome, short.form, short.oid], ['resolved', 'commit', second]);
  const head = await scope(local, 'HEAD');
  assert.deepEqual([head.outcome, head.form, head.oid], ['resolved', 'commit', second]);
  const parent = await scope(local, 'HEAD~1');
  assert.deepEqual([parent.outcome, parent.form, parent.oid], ['resolved', 'commit', first]);
  const tag = await scope(local, 'v1');
  assert.deepEqual([tag.outcome, tag.form, tag.oid], ['resolved', 'commit', first]);
  // `HEAD` and `origin/HEAD` are never branch names.
  const originHead = await scope(local, 'origin/HEAD');
  assert.equal(originHead.outcome, 'resolved');
  assert.equal(originHead.form, 'commit');
  // An explicit `commit` kind accepts exactly these.
  const forced = await scope(local, 'v1', 'commit');
  assert.deepEqual([forced.outcome, forced.oid], ['resolved', first]);
});

test('review-scope-resolve: both range notations, an omitted side means HEAD', async (t) => {
  const { local } = fixture(t);
  const main = git(local, 'rev-parse', 'main');
  const develop = git(local, 'rev-parse', 'origin/develop');
  const two = await scope(local, 'origin/main..origin/develop');
  assert.deepEqual(
    [two.outcome, two.form, two.notation, two.baseOid, two.headOid],
    ['resolved', 'range', '..', main, develop],
  );
  const three = await scope(local, 'origin/main...origin/develop');
  assert.deepEqual(
    [three.outcome, three.form, three.notation, three.baseOid, three.headOid],
    ['resolved', 'range', '...', main, develop],
  );
  const noHead = await scope(local, 'origin/develop..');
  assert.deepEqual([noHead.form, noHead.baseOid, noHead.headOid], ['range', develop, main]);
  const noBase = await scope(local, '..origin/develop');
  assert.deepEqual([noBase.form, noBase.baseOid, noBase.headOid], ['range', main, develop]);
  const forced = await scope(local, 'origin/main..origin/develop', 'range');
  assert.equal(forced.outcome, 'resolved');
});

test('review-scope-resolve: local branch, origin/<branch> and a branch only on origin', async (t) => {
  const { local } = fixture(t);
  git(local, 'branch', 'feature/login');
  const main = git(local, 'rev-parse', 'main');
  const develop = git(local, 'rev-parse', 'origin/develop');
  const localBranch = await scope(local, 'feature/login');
  assert.deepEqual(
    [localBranch.outcome, localBranch.form, localBranch.remote, localBranch.ref, localBranch.oid],
    ['resolved', 'branch', null, 'refs/heads/feature/login', main],
  );
  const remote = await scope(local, 'origin/develop');
  assert.deepEqual(
    [remote.outcome, remote.form, remote.remote, remote.branch, remote.oid],
    ['resolved', 'branch', 'origin', 'develop', develop],
  );
  // `develop` exists only as `origin/develop`; there is no local branch of that name.
  assert.equal(git(local, 'branch', '--list', 'develop'), '');
  const onlyOrigin = await scope(local, 'develop');
  assert.deepEqual(
    [onlyOrigin.outcome, onlyOrigin.form, onlyOrigin.remote, onlyOrigin.branch, onlyOrigin.oid],
    ['resolved', 'branch', 'origin', 'develop', develop],
  );
  const forced = await scope(local, 'develop', 'branch');
  assert.deepEqual([forced.outcome, forced.form], ['resolved', 'branch']);
  // The local branch wins over the remote-tracking one of the same name.
  git(local, 'branch', 'develop', 'main');
  const both = await scope(local, 'develop');
  assert.deepEqual([both.outcome, both.remote, both.oid], ['resolved', null, main]);
});

test('review-scope-resolve: unknown side, suffix, remote prefix and hash are unresolved', async (t) => {
  const { local } = fixture(t);
  const unknownBase = await scope(local, 'nope..main');
  assert.deepEqual(
    [unknownBase.outcome, unknownBase.reason, unknownBase.missing],
    ['unresolved', 'range-side', ['nope']],
  );
  const unknownHead = await scope(local, 'main...nope');
  assert.deepEqual(
    [unknownHead.outcome, unknownHead.reason, unknownHead.missing],
    ['unresolved', 'range-side', ['nope']],
  );
  const suffix = await scope(local, 'main~5');
  assert.deepEqual([suffix.outcome, suffix.reason], ['unresolved', 'revision-suffix']);
  const prefix = await scope(local, 'origin/nope');
  assert.deepEqual(
    [prefix.outcome, prefix.reason, prefix.remote],
    ['unresolved', 'remote-prefix', 'origin'],
  );
  const hash = await scope(local, 'deadbee');
  assert.deepEqual([hash.outcome, hash.reason], ['unresolved', 'hash']);
  const longHash = await scope(local, 'f'.repeat(40));
  assert.deepEqual([longHash.outcome, longHash.reason], ['unresolved', 'hash']);
  // A mistyped local branch cannot be told from an area name.
  const typo = await scope(local, 'featur');
  assert.equal(typo.outcome, 'none');
});

test('review-scope-resolve: an explicit kind without a match is unresolved', async (t) => {
  const { local } = fixture(t);
  git(local, 'branch', 'feature');
  const cases = [
    ['HEAD~0', 'branch'],
    ['HEAD', 'branch'],
    ['feature', 'range'],
    ['origin/main..origin/develop', 'commit'],
    ['origin/main..origin/develop', 'branch'],
    ['authentication', 'commit'],
    ['src/components', 'branch'],
    ['', 'commit'],
    ['#12', 'branch'],
  ];
  for (const [argument, kind] of cases) {
    const result = await scope(local, argument, kind);
    assert.deepEqual(
      [result.outcome, result.reason, result.kind],
      ['unresolved', 'kind-mismatch', kind],
      `${argument} as ${kind}`,
    );
  }
  const noRange = await scope(local, 'nope..main', 'range');
  assert.deepEqual([noRange.outcome, noRange.reason], ['unresolved', 'range-side']);
  const envelope = await executeOperation(
    'review-scope-resolve',
    { cwd: local, argument: 'main', kind: 'tag' },
    { runner, env: {} },
  );
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'INVALID_INPUT');
});

test('review-scope-resolve: relative paths and free text are none', async (t) => {
  const { local } = fixture(t);
  mkdirSync(join(local, 'src'));
  for (const argument of [
    '../src',
    'src/..',
    '..',
    '...',
    'src/components',
    'authentication',
    'login page',
    'the checkout flow, please',
    'main navigation',
  ]) {
    const result = await scope(local, argument);
    assert.equal(result.outcome, 'none', argument);
  }
  // A path that exists and resolves to no ref is an area, not a mistyped ref.
  const area = await scope(local, 'src');
  assert.equal(area.outcome, 'none');
});

test('review-scope-resolve: empty, #12, URL and four digits answer none without calling Git', async (t) => {
  const { local } = fixture(t);
  const calls = [];
  const spy = (call) => {
    calls.push(call.args);
    return runner(call);
  };
  for (const argument of ['', '   ', '#12', 'https://example.com/pull/12', '2024']) {
    const envelope = await executeOperation(
      'review-scope-resolve',
      { cwd: local, argument },
      { runner: spy, env: {} },
    );
    assert.equal(envelope.ok, true, JSON.stringify(envelope));
    assert.equal(envelope.data.outcome, 'none', argument);
  }
  assert.deepEqual(calls, []);
  // A four-digit value is a legacy plan reference even when a tag of that name exists.
  git(local, 'tag', '2024');
  assert.equal((await scope(local, '2024')).outcome, 'none');
  // Five digits are not.
  git(local, 'tag', '20240');
  assert.equal((await scope(local, '20240')).outcome, 'resolved');
});

test('review-scope-resolve: a branch and a tag of the same name are ambiguous', async (t) => {
  const { local } = fixture(t);
  git(local, 'branch', 'release');
  git(local, 'tag', 'release');
  const result = await scope(local, 'release');
  assert.equal(result.outcome, 'ambiguous');
  assert.deepEqual(
    result.candidates.map((entry) => entry.form),
    ['branch', 'commit'],
  );
  assert.equal(result.candidates[0].ref, 'refs/heads/release');
  assert.equal(result.candidates[1].ref, 'refs/tags/release');
  // The kind answers the question.
  const asBranch = await scope(local, 'release', 'branch');
  assert.deepEqual([asBranch.outcome, asBranch.form], ['resolved', 'branch']);
  const asCommit = await scope(local, 'release', 'commit');
  assert.deepEqual([asCommit.outcome, asCommit.form], ['resolved', 'commit']);
});

test('review-scope-resolve: a ref that is also a path of the checkout is ambiguous', async (t) => {
  const { local } = fixture(t);
  mkdirSync(join(local, 'docs'));
  git(local, 'branch', 'docs');
  git(local, 'tag', 'notes');
  writeFileSync(join(local, 'notes'), 'untracked file\n');
  const branch = await scope(local, 'docs');
  assert.equal(branch.outcome, 'ambiguous');
  assert.deepEqual(
    branch.candidates.map((entry) => entry.form),
    ['branch', 'path'],
  );
  assert.equal(branch.candidates[1].path, 'docs');
  const tag = await scope(local, 'notes');
  assert.equal(tag.outcome, 'ambiguous');
  assert.deepEqual(
    tag.candidates.map((entry) => entry.form),
    ['commit', 'path'],
  );
  // An explicit kind drops the competing path.
  const forced = await scope(local, 'docs', 'branch');
  assert.deepEqual([forced.outcome, forced.form], ['resolved', 'branch']);
  const forcedCommit = await scope(local, 'notes', 'commit');
  assert.deepEqual([forcedCommit.outcome, forcedCommit.form], ['resolved', 'commit']);
});

test('review-scope-resolve: an argument starting with "-" never reaches Git as an option', async (t) => {
  const { local, container } = fixture(t);
  const sentinel = join(container, 'option-effect');
  const values = [
    '-x',
    '--all',
    `--output=${sentinel}`,
    `--upload-pack=touch ${sentinel}`,
    `--output=${sentinel}..main`,
    `main..--output=${sentinel}`,
    '-h',
  ];
  const calls = [];
  const spy = (call) => {
    calls.push(call.args);
    return runner(call);
  };
  for (const argument of values) {
    for (const kind of [undefined, 'commit', 'branch', 'range']) {
      const envelope = await executeOperation(
        'review-scope-resolve',
        { cwd: local, argument, ...(kind === undefined ? {} : { kind }) },
        { runner: spy, env: {} },
      );
      assert.equal(envelope.ok, true, JSON.stringify(envelope));
      assert.notEqual(envelope.data.outcome, 'resolved', `${argument} ${kind}`);
    }
  }
  assert.equal(spawnSync('test', ['-e', sentinel]).status, 1, 'no option took effect');
  assert.ok(calls.length > 0);
  const spelling = /^-(?:x|h)|^--(?:all|output|upload-pack)/;
  for (const args of calls) {
    args.forEach((arg, index) => {
      // A value that starts with "-" is only ever read after `--end-of-options`; no other
      // argument of any call carries one of its spellings.
      const isValue = spelling.test(arg);
      assert.ok(
        !isValue || args[index - 1] === '--end-of-options',
        `${arg} reached Git in ${args}`,
      );
    });
  }
  const guarded = calls.filter((args) => args.some((arg) => spelling.test(arg)));
  assert.ok(guarded.length > 0, 'the values were observed in the calls that read them');
});

test('review-scope-resolve: a linked worktree reads its own HEAD and paths', async (t) => {
  const { container, local } = fixture(t);
  const mainHead = git(local, 'rev-parse', 'HEAD');
  const linked = join(container, 'linked');
  git(local, 'worktree', 'add', '-q', '-b', 'linked-branch', linked);
  const linkedHead = commit(linked, 'wtonly', 'only in the linked worktree\n');
  git(local, 'tag', 'wtonly');
  assert.notEqual(linkedHead, mainHead);
  const inMain = await scope(local, 'HEAD');
  const inLinked = await scope(linked, 'HEAD');
  assert.equal(inMain.oid, mainHead);
  assert.equal(inLinked.oid, linkedHead);
  const parent = await scope(linked, 'HEAD~1');
  assert.equal(parent.oid, mainHead);
  const range = await scope(linked, 'main..');
  assert.deepEqual([range.baseOid, range.headOid], [mainHead, linkedHead]);
  const sameRangeInMain = await scope(local, 'main..');
  assert.deepEqual([sameRangeInMain.baseOid, sameRangeInMain.headOid], [mainHead, mainHead]);
  // The file exists only in the linked checkout, so only there does the tag compete with a path.
  assert.equal((await scope(local, 'wtonly')).outcome, 'resolved');
  const ambiguous = await scope(linked, 'wtonly');
  assert.equal(ambiguous.outcome, 'ambiguous');
  assert.deepEqual(
    ambiguous.candidates.map((entry) => entry.form),
    ['commit', 'path'],
  );
});

test('review-scope-resolve: a range side that is a branch and a tag is ambiguous, not the tag', async (t) => {
  const { local } = fixture(t);
  const main = git(local, 'rev-parse', 'main');
  const develop = git(local, 'rev-parse', 'origin/develop');
  git(local, 'branch', 'release', 'origin/develop');
  git(local, 'tag', 'release', 'main');
  const asBranch = {
    form: 'range',
    notation: '..',
    base: 'main',
    head: 'refs/heads/release',
    baseOid: main,
    headOid: develop,
  };
  const asTag = { ...asBranch, head: 'refs/tags/release', headOid: main };
  for (const kind of [undefined, 'range']) {
    const result = await scope(local, 'main..release', kind);
    assert.equal(result.outcome, 'ambiguous', String(kind));
    assert.deepEqual(result.candidates, [asBranch, asTag]);
  }
  const base = await scope(local, 'release...main');
  assert.deepEqual(
    base.candidates.map((entry) => [entry.notation, entry.base, entry.head]),
    [
      ['...', 'refs/heads/release', 'main'],
      ['...', 'refs/tags/release', 'main'],
    ],
  );
  // A candidate's own spelling answers the question.
  const chosen = await scope(local, 'main..refs/heads/release');
  assert.deepEqual([chosen.outcome, chosen.headOid], ['resolved', develop]);
  const chosenTag = await scope(local, 'main..refs/tags/release');
  assert.deepEqual([chosenTag.outcome, chosenTag.headOid], ['resolved', main]);
  // An unknown other side stays the problem to report.
  const missing = await scope(local, 'nope..release');
  assert.deepEqual([missing.outcome, missing.missing], ['unresolved', ['nope']]);
});

test('review-scope-resolve: qualified branch spellings are the branch, not a commit', async (t) => {
  const { local } = fixture(t);
  git(local, 'branch', 'feature/login');
  git(local, 'tag', 'v1');
  const main = git(local, 'rev-parse', 'main');
  const develop = git(local, 'rev-parse', 'origin/develop');
  for (const argument of ['refs/heads/feature/login', 'heads/feature/login']) {
    for (const kind of [undefined, 'branch']) {
      const { argument: _, outcome, ...found } = await scope(local, argument, kind);
      assert.equal(outcome, 'resolved', argument);
      assert.deepEqual(found, {
        form: 'branch',
        remote: null,
        branch: 'feature/login',
        ref: 'refs/heads/feature/login',
        oid: main,
      });
    }
  }
  for (const argument of ['refs/remotes/origin/develop', 'remotes/origin/develop']) {
    const { argument: _, outcome, ...found } = await scope(local, argument);
    assert.equal(outcome, 'resolved', argument);
    assert.deepEqual(found, {
      form: 'branch',
      remote: 'origin',
      branch: 'develop',
      ref: 'refs/remotes/origin/develop',
      oid: develop,
    });
  }
  // A symbolic remote HEAD and a qualified tag stay commits.
  for (const argument of ['refs/remotes/origin/HEAD', 'refs/tags/v1']) {
    assert.equal((await scope(local, argument)).form, 'commit', argument);
  }
  // A qualified name that does not exist is reported, not read as free text.
  const unknown = await scope(local, 'refs/heads/nope');
  assert.deepEqual([unknown.outcome, unknown.reason], ['unresolved', 'full-ref']);
  const unknownRemote = await scope(local, 'remotes/origin/nope');
  assert.deepEqual([unknownRemote.outcome, unknownRemote.reason], ['unresolved', 'remote-prefix']);
});

test('review-scope-resolve: replace refs do not redirect a revision', async (t) => {
  const { local } = fixture(t);
  const first = commit(local, 'one.txt', '1\n');
  const second = commit(local, 'two.txt', '2\n');
  const elsewhere = git(local, 'rev-parse', 'origin/develop');
  git(local, 'replace', second, elsewhere);
  // The precondition: Git itself walks through the replacement.
  assert.notEqual(git(local, 'rev-parse', 'HEAD~1'), first);
  assert.equal((await scope(local, 'HEAD~1')).oid, first);
});

test('review-scope-resolve: an inherited GIT_DIR never answers for another checkout', (t) => {
  const { container, local } = fixture(t);
  const linked = join(container, 'linked');
  git(local, 'worktree', 'add', '-q', '-b', 'linked-branch', linked);
  const linkedHead = commit(linked, 'other.txt', 'other\n');
  const mainHead = git(local, 'rev-parse', 'HEAD');
  assert.notEqual(linkedHead, mainHead);
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(new URL('../src/scripts/effective-flow-mechanics.mjs', import.meta.url)),
      'review-scope-resolve',
    ],
    {
      input: JSON.stringify({ cwd: linked, argument: 'HEAD' }),
      encoding: 'utf8',
      env: { ...GIT_ENV, GIT_DIR: join(local, '.git'), GIT_WORK_TREE: local },
    },
  );
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).data.oid, linkedHead);
});
