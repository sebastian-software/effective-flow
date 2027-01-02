import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import { normativePayloadFromText } from '../src/scripts/plan-approval-core.mjs';
import { footprint, intersection, planOverlap } from '../src/scripts/plan-overlap-core.mjs';
import { buildPlanPrMarkerLine } from '../src/scripts/plan-publication-core.mjs';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import { specIndex } from '../src/scripts/requirement-deltas-parse-core.mjs';

function plan(id, operation = 'modify') {
  return `# Plan\n\n**Plan status:** Not implemented\n\n## Requirement deltas\n\n### ${operation} ${id}\n\nBase: ${'a'.repeat(64)}\n\n\`\`\`markdown\n## ${id}: Invoice numbers\n\nInvoice numbers are sequential.\n\n### Scenario: Issue an invoice\n\n- WHEN an invoice is issued\n- THEN its number is sequential\n\`\`\`\n`;
}

function fixture(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'plan-overlap-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  mkdirSync(join(cwd, 'docs/plan'), { recursive: true });
  const write = (name, text) => writeFileSync(join(cwd, 'docs/plan', name), text);
  write('subject.md', plan('BILL-001'));
  const input = {
    cwd,
    planDir: 'docs/plan',
    file: 'docs/plan/subject.md',
    scope: 'local',
    site: 'approval',
  };
  const runner = async () => ({ status: 1, stdout: '', stderr: 'unavailable' });
  const git = (...args) =>
    execFileSync(
      'git',
      [
        '-c',
        'user.name=Test',
        '-c',
        'user.email=test@example.invalid',
        '-c',
        'commit.gpgsign=false',
        ...args,
      ],
      { cwd, encoding: 'utf8' },
    ).trim();
  return { cwd, write, input, runner, git };
}

function interactiveFixture(t, host) {
  const world = fixture(t);
  const { cwd, git } = world;
  git('init', '--quiet', '-b', 'main');
  git('commit', '--quiet', '--allow-empty', '-m', 'Initial target');
  git('remote', 'add', 'origin', `https://${host}/acme/flow.git`);
  const target = git('rev-parse', 'HEAD');
  const input = {
    ...world.input,
    runtimeRoot: cwd,
    scope: 'interactive',
    configuredBase: 'origin/main',
  };
  return { ...world, input, target };
}

const ok = (stdout, stderr = '') => ({ status: 0, stdout, stderr });

// An unresolved capability must not erase the exact ID intersection from actual parsed deltas.
test('local inventory reports an exact modify overlap even without a resolvable capability', async (t) => {
  const world = fixture(t);
  const parsed = normativePayloadFromText(plan('BILL-001'));
  assert.deepEqual(parsed.failures, []);
  assert.equal(parsed.deltas[0].capability, null);
  world.write('other.md', plan('BILL-001'));
  world.write('unrelated.md', plan('BILL-002'));
  const result = await planOverlap(world.input, { runner: world.runner });
  assert.deepEqual(result.published.matches, []);
  assert.deepEqual(
    result.session.matches.map(({ file, requirementIds, capabilities }) => ({
      file,
      requirementIds,
      capabilities,
    })),
    [{ file: 'docs/plan/other.md', requirementIds: ['BILL-001'], capabilities: [] }],
  );
  assert.ok(result.session.limitations.includes('capability-unresolved'));
});

// Invariant: a requirement without a known capability keeps its ID, so an exact match is never lost.
test('footprint and intersection give the shared IDs and capabilities of two plans', () => {
  const requirements = [
    { id: 'BILL-001', path: 'docs/specs/billing.md', hash: 'a'.repeat(64), name: 'One' },
    { id: 'BILL-002', path: 'docs/specs/billing.md', hash: 'a'.repeat(64), name: 'Two' },
  ];
  const of = (id, index = specIndex({ requirements, files: [] })) =>
    footprint(plan(id), index, new Set()).keys;
  assert.deepEqual([...of('BILL-001')], [['BILL-001', 'billing']]);
  assert.deepEqual([...of('BILL-001', specIndex(null))], [['BILL-001', null]]);
  assert.deepEqual(intersection(of('BILL-001'), of('BILL-001', specIndex(null))), {
    requirementIds: ['BILL-001'],
    capabilities: [],
  });
  assert.deepEqual(intersection(of('BILL-001'), of('BILL-002')), {
    requirementIds: [],
    capabilities: ['billing'],
  });
  assert.equal(
    footprint('# Plan\n\n## Requirement deltas\n\nBroken.\n', specIndex(null), new Set()).status,
    'malformed',
  );
});

// Draft discovery is restricted to regular direct children of the invocation checkout.
test('local inventory excludes nested plans, symlinks and closed plans', async (t) => {
  const world = fixture(t);
  mkdirSync(join(world.cwd, 'docs/plan/nested'));
  writeFileSync(join(world.cwd, 'docs/plan/nested/other.md'), plan('BILL-001'));
  world.write('closed.md', plan('BILL-001').replace('Not implemented', 'Implemented'));
  symlinkSync('subject.md', join(world.cwd, 'docs/plan/link.md'));
  const result = await planOverlap(world.input, { runner: world.runner });
  assert.deepEqual(result.session.matches, []);
});

test('a shared candidate limit preserves the verified prefix and reports incomplete coverage', async (t) => {
  const world = fixture(t);
  world.write('first.md', plan('BILL-001'));
  world.write('second.md', plan('BILL-001'));
  const result = await planOverlap(world.input, {
    runner: world.runner,
    limits: { timeMs: 2000, bytes: 16_384, candidates: 1, matches: 20 },
  });
  assert.equal(result.session.matches.length, 1);
  assert.equal(result.session.localCounts.compared, 1);
  assert.ok(result.session.limitations.includes('candidate-limit'));
  assert.deepEqual(result.published.matches, []);
});

test('target and PR inventory use pinned Git blobs and reconfirm eligibility at the same head', async (t) => {
  const world = fixture(t);
  const { git } = world;
  const commit = (title, ...files) => {
    git('add', '--', ...files);
    git('commit', '--quiet', '-m', title);
    return git('rev-parse', 'HEAD');
  };
  git('init', '--quiet', '-b', 'main');
  git('remote', 'add', 'origin', 'https://github.com/acme/flow.git');
  world.write('target.md', plan('BILL-001'));
  const target = commit('target plan', 'docs/plan/target.md');
  git('switch', '--quiet', '-c', 'plan-only');
  world.write('pr.md', plan('BILL-001'));
  const head = commit('PR plan', 'docs/plan/pr.md');
  git('switch', '--quiet', '-c', 'mixed');
  writeFileSync(join(world.cwd, 'extra.txt'), 'unrelated code\n');
  const mixedHead = commit('unrelated change', 'extra.txt');
  git('switch', '--quiet', 'main');
  world.write('private.md', plan('BILL-001'));

  const repo = { id: 1, full_name: 'acme/flow' };
  const candidate = (number, sha) => ({
    number,
    state: 'open',
    draft: true,
    body: buildPlanPrMarkerLine('docs/plan/pr.md'),
    head: { sha, repo },
    base: { ref: 'main', repo },
  });
  let open = true;
  const real = createProcessRunner();
  const runner = (call) => {
    if (call.executable === 'gh') {
      const endpoint = call.args.at(-1);
      if (endpoint.endsWith('/pulls/7')) {
        return ok(
          `HTTP/2 200\r\n\r\n${JSON.stringify({ ...candidate(7, head), state: open ? 'open' : 'closed' })}`,
        );
      }
      assert.match(endpoint, /\/pulls\?/);
      const rows = endpoint.endsWith('page=1') ? [candidate(7, head), candidate(8, mixedHead)] : [];
      return ok(JSON.stringify(rows));
    }
    if (call.args.includes('ls-remote')) {
      const ref = call.args.at(-1);
      const oid = {
        'refs/heads/main': target,
        'refs/pull/7/head': head,
        'refs/pull/8/head': mixedHead,
      }[ref];
      assert.ok(oid, ref);
      return ok(`${oid}\t${ref}\n`);
    }
    assert.ok(!call.args.includes('fetch'), 'all pinned objects already exist');
    return real(call);
  };
  const input = {
    ...world.input,
    runtimeRoot: world.cwd,
    scope: 'interactive',
    configuredBase: 'origin/main',
  };
  const refs = git('show-ref');
  const verified = await planOverlap(input, { runner });
  assert.deepEqual(
    verified.published.matches.map(({ file, locations }) => [file, locations[0].number]),
    [
      ['docs/plan/pr.md', 7],
      ['docs/plan/target.md', undefined],
    ],
  );
  assert.deepEqual(verified.published.sources, ['target', 'pull-requests']);
  assert.equal(verified.published.forgeExhausted, true);
  assert.ok(verified.session.matches.some(({ file }) => file === 'docs/plan/private.md'));
  assert.ok(!JSON.stringify(verified.published).includes('private.md'));
  open = false;
  const moved = await planOverlap(input, { runner });
  assert.deepEqual(
    moved.published.matches.map(({ file }) => file),
    ['docs/plan/target.md'],
  );
  assert.ok(moved.published.limitations.includes('forge-candidate-changed'));
  assert.equal(git('show-ref'), refs);
});

test('Forgejo exhaustion carries forward an earlier total when the empty page omits it', async (t) => {
  const host = 'code.example.test';
  const { input, target } = interactiveFixture(t, host);
  const real = createProcessRunner();
  let finalHeaders = 'HTTP/1.1 200 OK\r\n';
  const runner = (call) => {
    if (call.executable === 'gh') return { status: 1, stdout: '', stderr: '' };
    if (call.executable === 'gt' && call.args[0] === 'auth') {
      return ok(JSON.stringify([{ host, active: true, credential_available: true }]));
    }
    if (call.executable === 'gt') {
      const first = call.args.some((arg) => /[?&]page=1(?:&|$)/.test(arg));
      const rows = first ? Array.from({ length: 20 }, () => ({ body: '' })) : [];
      return ok(
        JSON.stringify(rows),
        first ? 'HTTP/1.1 200 OK\r\nX-Total-Count: 21\r\n' : finalHeaders,
      );
    }
    return real(call);
  };
  const result = await planOverlap({ ...input, targetOid: target }, { runner });
  assert.equal(result.published.counts.forgeListed, 20);
  assert.equal(result.published.forgeExhausted, false);
  assert.ok(result.published.limitations.includes('forge-pagination-incomplete'));
  finalHeaders += 'X-Total-Count: 20\r\n';
  const moving = await planOverlap({ ...input, targetOid: target }, { runner });
  assert.equal(moving.published.forgeExhausted, false);
  assert.ok(moving.published.limitations.includes('forge-pagination-changed'));
  assert.ok(moving.published.limitations.includes('forge-pagination-incomplete'));
});

test('a configured GitHub override enables inventory on the verified Enterprise host', async (t) => {
  const host = 'github.example.test';
  const { input, target } = interactiveFixture(t, host);
  const real = createProcessRunner();
  const calls = [];
  const runner = (call) => {
    if (call.executable === 'git') return real(call);
    calls.push(call);
    return call.executable === 'gh' && call.args[0] === 'api'
      ? ok('[]')
      : { status: 1, stdout: '', stderr: '' };
  };
  const result = await planOverlap(
    { ...input, targetOid: target, remoteToolOverride: 'github' },
    { runner },
  );
  assert.equal(result.target.repository, `${host}/acme/flow`);
  assert.deepEqual(result.published.sources, ['target', 'pull-requests']);
  assert.equal(result.published.forgeExhausted, true);
  assert.equal(calls.length, 1, 'the override precedes auth and login discovery');
  assert.equal(calls[0].executable, 'gh');
  assert.equal(calls[0].args[calls[0].args.indexOf('--hostname') + 1], host);
});

test('rescan fetches a newly pinned target without updating configured tracking refs or FETCH_HEAD', async (t) => {
  const { cwd, git, input, target } = interactiveFixture(t, 'github.com');
  const upstream = join(cwd, '.git', 'upstream');
  git('clone', '--quiet', '--no-local', cwd, upstream);
  git('config', 'remote.origin.fetch', '+refs/heads/main:refs/remotes/origin/main');
  git('update-ref', 'refs/remotes/origin/main', target);
  const fetchHead = join(cwd, '.git', 'FETCH_HEAD');
  writeFileSync(fetchHead, 'existing FETCH_HEAD\n');
  const before = git('show-ref');
  const real = createProcessRunner();
  const runner = (call) => {
    if (call.executable === 'gh') return ok('[]');
    if (call.args.includes('fetch') || call.args.includes('ls-remote')) {
      const args = [
        '-c',
        `url.${upstream}.insteadOf=https://github.com/acme/flow.git`,
        ...call.args,
      ];
      return real({ ...call, args });
    }
    return real(call);
  };
  const first = await planOverlap({ ...input, targetOid: target }, { runner });
  assert.deepEqual(first.published.matches, []);
  mkdirSync(join(upstream, 'docs/plan'), { recursive: true });
  writeFileSync(join(upstream, 'docs/plan/other.md'), plan('BILL-001'));
  git('-C', upstream, 'add', '--', 'docs/plan/other.md');
  git('-C', upstream, 'commit', '--quiet', '-m', 'Publish an overlap');
  const next = git('-C', upstream, 'rev-parse', 'HEAD');
  assert.throws(() => git('rev-parse', '--verify', '--quiet', `${next}^{commit}`));

  const refreshed = await planOverlap(input, { runner });
  assert.equal(refreshed.target.oid, next);
  assert.deepEqual(
    refreshed.published.matches.map(({ file }) => file),
    ['docs/plan/other.md'],
  );
  assert.equal(git('show-ref'), before);
  assert.equal(readFileSync(fetchHead, 'utf8'), 'existing FETCH_HEAD\n');
  assert.equal(git('status', '--porcelain'), '?? docs/');
});

test('inventory rejects a PR head moving during fetch even though the old object is available', async (t) => {
  const { cwd, git, input, target } = interactiveFixture(t, 'github.com');
  const upstream = join(cwd, '.git', 'upstream');
  git('clone', '--quiet', '--no-local', cwd, upstream);
  mkdirSync(join(upstream, 'docs/plan'), { recursive: true });
  writeFileSync(join(upstream, 'docs/plan/other.md'), plan('BILL-001'));
  git('-C', upstream, 'add', '--', 'docs/plan/other.md');
  git('-C', upstream, 'commit', '--quiet', '-m', 'Plan for review');
  const head = git('-C', upstream, 'rev-parse', 'HEAD');
  const ref = 'refs/pull/7/head';
  git('-C', upstream, 'update-ref', ref, head);
  const repo = { id: 1, full_name: 'acme/flow' };
  const candidate = {
    number: 7,
    state: 'open',
    draft: true,
    body: buildPlanPrMarkerLine('docs/plan/other.md'),
    head: { sha: head, repo },
    base: { ref: 'main', repo },
  };
  const real = createProcessRunner();
  const observed = [];
  const runner = async (call) => {
    if (call.executable === 'gh') {
      const endpoint = call.args.at(-1);
      observed.push(endpoint);
      return ok(JSON.stringify(endpoint.endsWith('page=1') ? [candidate] : []));
    }
    const fetch = call.args.includes('fetch');
    if (!fetch && !call.args.includes('ls-remote')) return real(call);
    const args = ['-c', `url.${upstream}.insteadOf=https://github.com/acme/flow.git`, ...call.args];
    const result = await real({ ...call, args });
    if (fetch && args.at(-1) === ref && result.status === 0) {
      assert.equal(git('rev-parse', '--verify', `${head}^{commit}`), head);
      git('-C', upstream, 'update-ref', ref, target, head);
    }
    return result;
  };
  const result = await planOverlap({ ...input, targetOid: target }, { runner });
  assert.ok(result.published.limitations.includes('forge-candidate-unverified'));
  assert.deepEqual(result.published.matches, []);
  assert.equal(git('rev-parse', '--verify', `${head}^{commit}`), head);
  assert.equal(git('-C', upstream, 'rev-parse', ref), target);
  assert.ok(observed.every((endpoint) => !endpoint.endsWith('/pulls/7')));
});
