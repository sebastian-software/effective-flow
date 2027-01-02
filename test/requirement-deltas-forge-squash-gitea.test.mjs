// The qualified forge squash route on Gitea (tracker provider `forgejo`), against real temporary
// repositories and a fake `gt` whose answers come from the sanitized evidence of a live Gitea 28.1.0
// server (`test/fixtures/gitea-squash-*.json`). It also pins the provider seam: the schema-1 GitHub
// record, the shared Forgejo/Gitea merge classification and the read-only eligibility probe.

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createProcessRunner } from '../src/scripts/process-runner.mjs';
import {
  buildCommandPlan,
  classifyForgejoMergeResponse,
} from '../src/scripts/remote-tracker-core.mjs';
import {
  classifyForgejoMergeStatus,
  parseForgeServerVersion,
} from '../src/scripts/remote-tracker-forgejo-core.mjs';
import { forgeAttemptStore } from '../src/scripts/requirement-deltas-forge-attempt-core.mjs';
import { executeForgeSquash } from '../src/scripts/requirement-deltas-forge-squash-core.mjs';
import { MERGEABLE_REREAD_DELAY_MS } from '../src/scripts/requirement-deltas-forge-squash-forgejo-core.mjs';
import { main as cli } from '../src/scripts/requirement-deltas.mjs';

const fixture = (name) =>
  JSON.parse(readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8'));
const EVIDENCE = fixture('gitea-squash-evidence.json');
const COMMITS = fixture('gitea-squash-commits.json');

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const SUBJECT = 'fix: keep the approved subject';
const ORIGIN = 'https://forge.example/owner/repo.git';
const PULL = 'repos/owner/repo/pulls/7';
const realRunner = createProcessRunner();

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV });
  assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr}`);
  return result.stdout.toString('utf8').trim();
}

function write(root, file, content) {
  mkdirSync(dirname(join(root, file)), { recursive: true });
  writeFileSync(join(root, file), content);
}

function commit(root, message, files = {}) {
  for (const [file, content] of Object.entries(files)) write(root, file, content);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '--allow-empty', '-m', message);
  return git(root, 'rev-parse', 'HEAD');
}

function gitInput(root, args, stdin) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, input: stdin });
  assert.equal(result.status, 0, String(result.stderr));
  return String(result.stdout).trim();
}

// One `gt api --include` answer: gt writes the status block to stderr and the body to stdout, and
// exits 1 on any status outside 2xx.
function answer(code, body, line = `HTTP/2.0 ${code} OK`) {
  return {
    status: code >= 200 && code < 300 ? 0 : 1,
    stdout: body === null || body === undefined ? '' : JSON.stringify(body),
    stderr: `${line}\n\n`,
  };
}

// The recorded answer of the live server, replayed as gt reports it.
function recorded(name) {
  const { status, body } = EVIDENCE[name];
  return answer(Number(/^HTTP\/\S+ (\d{3})/.exec(status)[1]), body, status);
}

const LOGINS = JSON.stringify([
  { host: 'forge.example', user: 'user', active: true, credential_available: true },
]);

function giteaFixture(t, options = {}) {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-gitea-squash-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-gitea-home-')));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  git(
    root,
    'init',
    '-q',
    '--initial-branch=main',
    ...(options.objectFormat ? [`--object-format=${options.objectFormat}`] : []),
  );
  const base = commit(root, 'base', {
    '.gitignore': '.effective-flow/\n',
    'shared.txt': 'one\n',
    ...options.baseFiles,
  });
  git(root, 'remote', 'add', 'origin', options.origin ?? ORIGIN);
  git(root, 'checkout', '-q', '-b', 'feature', base);
  const head = commit(root, 'source subject', {
    'feature.txt': 'approved\n',
    ...options.headFiles,
  });
  git(root, 'checkout', '-q', 'main');
  const target = commit(root, 'unrelated advance', {
    'target.txt': 'unrelated\n',
    ...options.targetFiles,
  });
  const before = EVIDENCE['s1-pr-before'].body;
  const pr = structuredClone(before);
  Object.assign(pr, {
    number: 7,
    title: SUBJECT,
    state: 'open',
    merged: false,
    draft: false,
    mergeable: true,
    merge_commit_sha: null,
  });
  pr.head = { ...pr.head, sha: head, ref: 'feature' };
  pr.base = { ...pr.base, sha: target, ref: 'main' };
  const state = {
    tip: target,
    calls: 0,
    bodies: [],
    reads: 0,
    version: '28.1.0',
    versionAnswer: null,
    login: true,
    merge: null,
    onRead: null,
    onSleep: null,
    sleeps: [],
    inputs: [],
    semantic: null,
    hiddenAuthorized: 0,
    calledGh: 0,
  };
  const resultOn = (parent, subject = SUBJECT, from = head) => {
    const tree = gitInput(root, ['merge-tree', '--write-tree', parent, from]);
    return gitInput(root, ['commit-tree', tree, '-p', parent], `${subject}\n`);
  };
  const mergeOnServer = (result = resultOn(state.tip)) => {
    Object.assign(pr, { state: 'closed', merged: true, merge_commit_sha: result });
    state.tip = result;
    return result;
  };
  const runner = async (call) => {
    if (call.executable === 'git') {
      if (call.args[0] === 'ls-remote')
        return { status: 0, stdout: `${state.tip}\trefs/heads/main\n`, stderr: '' };
      assert.notEqual(call.args[0], 'fetch', 'the fixture has no external remote calls');
      return realRunner({
        ...call,
        env: { ...call.env, HOME: home, XDG_CONFIG_HOME: join(home, '.config') },
      });
    }
    if (call.executable === 'gh') {
      state.calledGh++;
      return options.gh ? options.gh(call) : { status: 1, stdout: '', stderr: 'no gh here' };
    }
    assert.equal(call.executable, 'gt');
    const { args } = call;
    if (args[0] === 'auth')
      return state.login
        ? { status: 0, stdout: LOGINS, stderr: '' }
        : { status: 0, stdout: '[]', stderr: '' };
    assert.equal(args[0], 'api');
    // Every forge call goes through the selected login.
    assert.equal(args[args.indexOf('--host') + 1], 'https://forge.example');
    if (args[1] === 'version')
      return state.versionAnswer?.() ?? answer(200, { version: state.version });
    if (args[1] === `${PULL}/merge`) {
      state.calls++;
      state.bodies.push(call.stdin);
      if (state.merge) return state.merge(call);
      mergeOnServer();
      return recorded('s1-merge');
    }
    if (args[1] === PULL) {
      state.reads++;
      state.onRead?.(state.reads);
      return answer(200, pr);
    }
    assert.fail(`unexpected gt argv: ${args.join(' ')}`);
  };
  const clean = { passed: true, affected: false, plans: [], failures: [], changes: [] };
  const deps = {
    runner,
    sleep: async (ms) => {
      state.sleeps.push(ms);
      state.onSleep?.();
    },
    ...(options.realLayout
      ? {}
      : {
          resolveForgeSquashLayout: async () => ({
            stop: null,
            layout: { hidden: options.hidden ?? false },
            config: options.config,
          }),
        }),
    checkForgeSquashIntegration: async (input) => {
      state.inputs.push(input);
      return state.semantic?.(input) ?? { ...clean, forgeSystemState: 'present' };
    },
    authorizeHiddenSquash: async () => {
      state.hiddenAuthorized++;
      return { status: 'blocked', reason: 'hidden-path-reached' };
    },
  };
  const verifyInput = { cwd: root, tool: 'merge-gate', number: 7 };
  const mergeInput = {
    ...verifyInput,
    artifactDir: 'docs/plan',
    expectedHead: head,
    expectedTarget: 'main',
  };
  const store = () =>
    forgeAttemptStore({ cwd: root, repository: 'forge.example/owner/repo', number: 7 }, deps);
  return {
    root,
    base,
    head,
    target,
    pr,
    state,
    deps,
    resultOn,
    mergeOnServer,
    store,
    check: () => executeForgeSquash('forge-squash-precheck', mergeInput, deps),
    merge: (mergeSubject = SUBJECT) =>
      executeForgeSquash('forge-squash-merge', { ...mergeInput, mergeSubject }, deps),
    verify: () => executeForgeSquash('forge-squash-verify', verifyInput, deps),
    eligibility: () => executeForgeSquash('forge-squash-eligibility', verifyInput, deps),
  };
}

test('a Gitea PR without delta changes qualifies, merges with one guarded request and verifies by reachability', async (t) => {
  const f = giteaFixture(t);
  const check = await f.check();
  assert.equal(check.status, 'qualified', JSON.stringify(check));
  assert.deepEqual(check.plans, []);
  assert.equal(check.base, f.target);

  const merge = await f.merge();
  assert.deepEqual(merge, { status: 'acknowledged', resultOid: null, attempt: 1 });
  assert.equal(f.state.calls, 1);
  // The existing `pr-merge` body, byte for byte: Do, head_commit_id and MergeTitleField.
  const planned = buildCommandPlan(
    'pr-merge',
    { number: 7, payload: { method: 'squash', expectedHeadSha: f.head, subject: SUBJECT } },
    {
      host: 'forge.example',
      owner: 'owner',
      repository: 'repo',
      slug: 'owner/repo',
      provider: 'forgejo',
      login: 'https://forge.example',
    },
  );
  assert.equal(f.state.bodies[0], planned.stdin);
  assert.equal(
    f.state.bodies[0],
    `{"Do":"squash","head_commit_id":"${f.head}","MergeTitleField":"${SUBJECT}"}\n`,
  );
  const [record] = await (await f.store()).list();
  assert.equal(record.schema, 2);
  assert.equal(record.provider, 'forgejo');
  assert.deepEqual(record.response, { status: 'acknowledged', resultOid: null });

  const verified = await f.verify();
  assert.equal(verified.status, 'verified', JSON.stringify(verified));
  assert.equal(verified.targetEvidence, 'reachability');
  assert.equal(verified.actualTarget, null);
  assert.equal(verified.resultOid, f.pr.merge_commit_sha);
  assert.equal(verified.parent, f.target);
  assert.deepEqual(f.state.inputs.at(-1).approvedPlans, []);
  assert.equal(f.state.inputs.at(-1).candidate, f.pr.merge_commit_sha);
  // Re-entry only verifies; nothing is sent twice.
  assert.deepEqual(await f.merge(), verified);
  assert.deepEqual(await f.check(), verified);
  assert.equal(f.state.calls, 1);
  assert.equal(f.state.calledGh, 0);
});

test('the strict version parser qualifies only plain Gitea versions from 1.16 on', () => {
  assert.deepEqual(parseForgeServerVersion(EVIDENCE.version.body.version), {
    status: 'gitea',
    flavor: 'gitea',
    version: '28.1.0',
  });
  assert.equal(parseForgeServerVersion(COMMITS.server.version).status, 'gitea');
  assert.equal(parseForgeServerVersion('1.16.0').status, 'gitea');
  assert.equal(parseForgeServerVersion('2.0.0').status, 'gitea');
  assert.equal(parseForgeServerVersion('1.15.11').status, 'head-guard-unproven');
  assert.equal(parseForgeServerVersion('0.99.0').status, 'head-guard-unproven');
  for (const value of [
    '11.0.1+gitea-1.22.0',
    '1.22.0+dev-12-gabcdef0',
    '1.22.0-rc1',
    'v1.22.0',
    '01.16.0',
    '1.16',
    '',
    null,
    22,
  ])
    assert.equal(parseForgeServerVersion(value).status, 'provider-unsupported', String(value));
});

test('the precheck refuses a Forgejo version, an old Gitea and an unreadable version before any PR read', async (t) => {
  const f = giteaFixture(t);
  f.state.version = '11.0.1+gitea-1.22.0';
  assert.deepEqual(await f.check(), { status: 'blocked', reason: 'provider-unsupported' });
  f.state.version = '1.15.11';
  assert.deepEqual(await f.check(), { status: 'blocked', reason: 'head-guard-unproven' });
  f.state.versionAnswer = () => answer(502, null, 'HTTP/2.0 502 Bad Gateway');
  assert.deepEqual(await f.check(), { status: 'blocked', reason: 'version-unreadable' });
  f.state.versionAnswer = () => ({ status: 1, stdout: '', stderr: 'Error: connection refused\n' });
  assert.deepEqual(await f.merge(), { status: 'blocked', reason: 'version-unreadable' });
  assert.equal(f.state.reads, 0);
  assert.equal(f.state.calls, 0);
});

test('a non-squash merge method and an origin without a gt login are refused before any request', async (t) => {
  const method = giteaFixture(t, {
    config: { values: { 'delivery.mergeMethod': { state: 'set', value: 'merge' } } },
  });
  assert.deepEqual(await method.check(), { status: 'blocked', reason: 'merge-method-unsupported' });
  const unresolved = giteaFixture(t);
  unresolved.state.login = false;
  assert.deepEqual(await unresolved.check(), { status: 'blocked', reason: 'provider-unsupported' });
  assert.deepEqual(await unresolved.verify(), {
    status: 'unresolved',
    reason: 'provider-unsupported',
  });
  for (const f of [method, unresolved]) assert.equal(f.state.calls + f.state.reads, 0);
});

test('an unrelated target advance between the final check and the merge verifies against the actual parent', async (t) => {
  const f = giteaFixture(t);
  let parent;
  f.state.merge = () => {
    parent = commit(f.root, 'advance before the squash lands', { 'later.txt': 'later\n' });
    f.state.tip = parent;
    f.mergeOnServer(f.resultOn(parent));
    return recorded('s2-merge');
  };
  assert.equal((await f.merge()).status, 'acknowledged');
  const [record] = await (await f.store()).list();
  assert.equal(record.base, f.target);
  const verified = await f.verify();
  assert.equal(verified.status, 'verified', JSON.stringify(verified));
  assert.equal(verified.parent, parent);
  assert.notEqual(verified.parent, record.base);
  assert.equal(f.state.calls, 1);
});

test('missing or contradicting merge evidence is never verified', async (t) => {
  const outcome = async (t, setup) => {
    const f = giteaFixture(t);
    f.state.merge = () => {
      setup(f);
      return recorded('s1-merge');
    };
    assert.equal((await f.merge()).status, 'acknowledged');
    const verdict = await f.verify();
    assert.notEqual(verdict.status, 'verified', JSON.stringify(verdict));
    assert.equal(f.state.calls, 1);
    return verdict;
  };
  await t.test('a missing merge_commit_sha', async (t) => {
    const verdict = await outcome(t, (f) =>
      Object.assign(f.pr, { state: 'closed', merged: true, merge_commit_sha: null }),
    );
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'merged-pr-evidence-unavailable');
  });
  await t.test('a result unreachable from the target', async (t) => {
    const verdict = await outcome(t, (f) => {
      const result = f.resultOn(f.target);
      Object.assign(f.pr, { state: 'closed', merged: true, merge_commit_sha: result });
    });
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'result-not-reachable');
  });
  await t.test('a result with two parents', async (t) => {
    const verdict = await outcome(t, (f) => {
      const tree = gitInput(f.root, ['merge-tree', '--write-tree', f.target, f.head]);
      const result = gitInput(
        f.root,
        ['commit-tree', tree, '-p', f.target, '-p', f.head],
        `${SUBJECT}\n`,
      );
      f.mergeOnServer(result);
    });
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'unexpected-result-parents');
  });
  await t.test('a failed tree rebuild', async (t) => {
    const verdict = await outcome(t, (f) => {
      const tree = git(f.root, 'rev-parse', `${f.target}^{tree}`);
      f.mergeOnServer(gitInput(f.root, ['commit-tree', tree, '-p', f.target], `${SUBJECT}\n`));
    });
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'result-tree-not-corroborated');
  });
  await t.test('a result subject different from the checked title', async (t) => {
    const verdict = await outcome(t, (f) => f.mergeOnServer(f.resultOn(f.target, 'Squashed PR')));
    assert.equal(verdict.status, 'mismatch');
    assert.equal(verdict.reason, 'result-subject-differs');
    assert.deepEqual(verdict.failures, [
      { code: 'result-subject-differs', expected: SUBJECT, actual: 'Squashed PR' },
    ]);
  });
  await t.test('a reread base.ref different from the claim', async (t) => {
    const verdict = await outcome(t, (f) => {
      f.mergeOnServer();
      f.pr.base = { ...f.pr.base, ref: 'retargeted' };
    });
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'merged-pr-target-or-branch-differs');
  });
  await t.test('a reread head.ref different from the claim', async (t) => {
    const verdict = await outcome(t, (f) => {
      f.mergeOnServer();
      f.pr.head = { ...f.pr.head, ref: 'another-branch' };
    });
    assert.equal(verdict.status, 'unverified');
    assert.equal(verdict.reason, 'merged-pr-target-or-branch-differs');
  });
  await t.test('a result that introduces a requirement delta', async (t) => {
    const failures = [{ code: 'delta-uncovered-change', id: 'BILL-001' }];
    const verdict = await outcome(t, (f) => {
      const result = f.mergeOnServer();
      f.state.semantic = (input) =>
        input.candidate === result
          ? { passed: false, affected: true, plans: [], failures, changes: [{ id: 'BILL-001' }] }
          : undefined;
    });
    assert.equal(verdict.status, 'mismatch');
    assert.equal(verdict.reason, 'result-deltas-differ');
    assert.deepEqual(verdict.failures, failures);
    assert.deepEqual(verdict.changes, [{ id: 'BILL-001' }]);
  });
});

test('a head pushed after a correct merge still verifies through the tree rebuild', async (t) => {
  const f = giteaFixture(t);
  assert.equal((await f.merge()).status, 'acknowledged');
  // The live evidence: a push after the merge moves the reread head.sha; merge_commit_sha stays.
  assert.notEqual(EVIDENCE['s1-pr-after'].body.head.sha, COMMITS.headAfterPostMergePush.headSha);
  f.pr.head = { ...f.pr.head, sha: f.target };
  const verified = await f.verify();
  assert.equal(verified.status, 'verified', JSON.stringify(verified));
  assert.equal(verified.expectedHead, f.head);
});

test('an ambiguous merge answer is followed only by verification and needs no response record', async (t) => {
  for (const ambiguous of [
    () => ({ status: 1, stdout: '', stderr: 'Error: connection reset by peer\n' }),
    () => answer(502, null, 'HTTP/2.0 502 Bad Gateway'),
  ]) {
    await t.test(String(ambiguous().stderr.trim()), async (t) => {
      const f = giteaFixture(t);
      f.state.merge = () => {
        f.mergeOnServer();
        return ambiguous();
      };
      assert.deepEqual(await f.merge(), {
        status: 'unresolved',
        reason: 'merge-response-unavailable',
      });
      const verified = await f.merge();
      assert.equal(verified.status, 'verified', JSON.stringify(verified));
      assert.deepEqual(await f.verify(), verified);
      assert.equal(f.state.calls, 1);
      const [record] = await (await f.store()).list();
      assert.equal(record.response, null);
      assert.equal(record.verdict.status, 'verified');
    });
  }
  await t.test('an unmerged PR after an ambiguous answer stays unresolved', async (t) => {
    const f = giteaFixture(t);
    f.state.merge = () => ({ status: 1, stdout: '', stderr: 'Error: timeout\n' });
    assert.equal((await f.merge()).status, 'unresolved');
    assert.equal((await f.verify()).status, 'unresolved');
    assert.equal((await f.merge()).status, 'unresolved');
    assert.equal(f.state.calls, 1);
  });
});

test('a Gitea repository in hidden layout is blocked before the hidden squash path', async (t) => {
  const f = giteaFixture(t, { hidden: true });
  for (const run of [f.check, f.merge])
    assert.deepEqual(await run(), {
      status: 'blocked',
      reason: 'hidden-deltas-unqualified-provider',
    });
  assert.equal(f.state.hiddenAuthorized, 0);
  assert.equal(f.state.calls + f.state.reads, 0);
});

test('a draft or unmergeable Gitea PR is blocked by the policy predicate before any request', async (t) => {
  await t.test('draft field', async (t) => {
    const f = giteaFixture(t);
    f.pr.draft = true;
    // No `cause`: the subject is the title.
    assert.deepEqual(await f.merge(), {
      status: 'blocked',
      reason: 'forge-policy',
      mergeable: true,
      draft: true,
    });
    assert.equal(f.state.calls, 0);
  });
  await t.test('a subject that differs from the title names the cause', async (t) => {
    const f = giteaFixture(t);
    const refused = await f.merge(`${SUBJECT} (#7)`);
    assert.equal(refused.reason, 'forge-policy', JSON.stringify(refused));
    assert.equal(refused.cause, 'subject-differs-from-title');
    assert.equal(f.state.calls, 0);
  });
  await t.test('work-in-progress title prefix', async (t) => {
    const f = giteaFixture(t);
    // The recorded WIP refusal shows the server reads the prefix as a draft.
    assert.equal(EVIDENCE['s6-merge-wip'].body.message, COMMITS.refusals[3].message);
    f.pr.title = `WIP: ${SUBJECT}`;
    const blocked = await f.merge();
    assert.equal(blocked.reason, 'forge-policy');
    assert.equal(blocked.draft, true);
    assert.equal(f.state.calls, 0);
  });
  await t.test('not mergeable on the reread', async (t) => {
    const f = giteaFixture(t);
    f.pr.mergeable = false;
    assert.deepEqual(await f.merge(), {
      status: 'blocked',
      reason: 'forge-policy',
      mergeable: false,
      draft: false,
    });
    assert.deepEqual(f.state.sleeps, [MERGEABLE_REREAD_DELAY_MS]);
    assert.equal(f.state.calls, 0);
  });
  await t.test('a transient false right after a push', async (t) => {
    const f = giteaFixture(t);
    // Recorded: right after a push some immediate reads answered false before true.
    assert.ok(COMMITS.mergeableAfterPush.includes('false'));
    f.pr.mergeable = false;
    f.state.onSleep = () => (f.pr.mergeable = true);
    assert.equal((await f.merge()).status, 'acknowledged');
    assert.deepEqual(f.state.sleeps, [MERGEABLE_REREAD_DELAY_MS]);
    assert.equal(f.state.calls, 1);
  });
});

test('approved deltas on Gitea are blocked before any request', async (t) => {
  const f = giteaFixture(t);
  f.state.semantic = () => ({
    passed: true,
    affected: true,
    forgeSystemState: 'present',
    failures: [],
    changes: [],
    plans: [
      {
        original: 'docs/plan/2026-12-25-plan.md',
        file: 'docs/plan/archive/2026-12-25-plan.md',
        digest: 'c'.repeat(64),
        ids: ['BILL-001'],
      },
    ],
  });
  for (const run of [f.check, f.merge])
    assert.deepEqual(await run(), {
      status: 'blocked',
      reason: 'affected-deltas-unqualified-provider',
    });
  assert.equal(f.state.calls, 0);
});

test("affected deltas on Gitea are answered before the shared checker's receipt failure", async (t) => {
  const f = giteaFixture(t);
  // The real shared checker verifies receipt evidence, which only GitHub supplies: an affected
  // plan on Gitea comes back with `passed: false` and a receipt blocker.
  f.state.semantic = () => ({
    passed: false,
    affected: true,
    forgeSystemState: 'unproven',
    code: 'delta-approval-mismatch',
    failures: [
      {
        code: 'delta-approval-mismatch',
        id: null,
        blocker: 'receipt-required',
        ids: ['BILL-001'],
      },
    ],
    plans: [
      {
        original: 'docs/plan/2026-12-25-plan.md',
        file: 'docs/plan/archive/2026-12-25-plan.md',
        digest: 'c'.repeat(64),
        ids: ['BILL-001'],
      },
    ],
  });
  for (const run of [f.check, f.merge])
    assert.deepEqual(await run(), {
      status: 'blocked',
      reason: 'affected-deltas-unqualified-provider',
    });
  assert.equal(f.state.calls, 0);
});

test('the recorded Gitea refusals are classified as refused and accepted in schema-2 records', async (t) => {
  const cases = [
    ['s3-merge-stale', 409, 'stale-head'],
    ['s4-merge-conflict', 405, 'refused'],
    ['s6-merge-wip', 405, 'refused'],
    ['s5-merge-closed', 404, 'refused'],
  ];
  for (const [name, httpStatus, kind] of cases) {
    assert.equal(classifyForgejoMergeResponse(recorded(name)).outcome, kind, name);
    await t.test(name, async (t) => {
      const f = giteaFixture(t);
      f.state.merge = () => recorded(name);
      assert.deepEqual(await f.merge(), {
        status: 'blocked',
        reason: 'forge-policy',
        httpStatus,
        class: kind,
        mergeable: true,
        mutationMayHaveSucceeded: false,
      });
      const [record] = await (await f.store()).list();
      assert.deepEqual(record.response, { status: 'refused', httpStatus, class: kind });
      assert.equal(record.status, 'refused');
      const verdict = await f.verify();
      assert.equal(verdict.reason, 'authoritative-refusal');
      assert.equal(verdict.retryAllowed, true);
      // After an authoritative refusal of an open PR a later run may qualify again.
      f.state.merge = null;
      assert.deepEqual(await f.merge(), { status: 'acknowledged', resultOid: null, attempt: 2 });
      assert.equal(f.state.calls, 2);
    });
  }
  // The accepted answer is a 2xx with an empty body; a 2xx carrying a body is a refusal, and a
  // 5xx may have applied.
  assert.equal(classifyForgejoMergeResponse(recorded('s1-merge')).outcome, 'accepted');
  assert.equal(classifyForgejoMergeResponse(recorded('s7-merge-checking')).outcome, 'accepted');
  assert.equal(
    classifyForgejoMergeResponse(answer(200, { message: 'not mergeable' })).outcome,
    'refused',
  );
  assert.equal(classifyForgejoMergeResponse(answer(502, null)).outcome, 'outcome-unstated');
  assert.equal(
    classifyForgejoMergeStatus(409, () => assert.fail('no body read')),
    'stale-head',
  );
  assert.equal(
    classifyForgejoMergeStatus(503, () => assert.fail('no body read')),
    'outcome-unstated',
  );
  assert.equal(classifyForgejoMergeStatus(403, false), 'refused');
  assert.equal(classifyForgejoMergeStatus(200, false), 'accepted');
});

const GITHUB_CLAIM = (overrides = {}) => ({
  schema: 1,
  provider: 'github',
  method: 'squash',
  repository: 'github.com/example/flow',
  repositoryId: 17,
  number: 7,
  generation: 1,
  nodeId: 'PR_fixture',
  branch: 'feature',
  target: 'main',
  head: 'a'.repeat(40),
  base: 'b'.repeat(40),
  candidate: 'c'.repeat(40),
  artifactDir: 'docs/plan',
  plans: [],
  hiddenKey: null,
  hiddenAttempt: null,
  ...overrides,
});

test('a schema-1 GitHub record from 2.0.1 stays valid and verifies beside schema-2 records', async (t) => {
  const f = giteaFixture(t, { origin: 'https://github.com/example/flow.git' });
  const result = f.resultOn(f.target);
  f.state.tip = result;
  const github = await forgeAttemptStore(
    { cwd: f.root, repository: 'github.com/example/flow', number: 7 },
    f.deps,
  );
  const claim = GITHUB_CLAIM({ head: f.head, base: f.target, candidate: result });
  assert.equal(await github.claim(claim), true);
  await github.response(claim, { status: 'acknowledged', resultOid: result });
  await github.verdict(claim, {
    status: 'verified',
    actualTarget: 'main',
    resultOid: result,
    parent: f.target,
    reason: null,
    failures: [],
    changes: [],
  });
  // A schema-2 Gitea record in the same shared directory, under another repository key.
  const gitea = await f.store();
  const giteaClaim = {
    schema: 2,
    provider: 'forgejo',
    method: 'squash',
    repository: 'forge.example/owner/repo',
    repositoryId: 24,
    pullRequestId: 642,
    number: 7,
    generation: 1,
    branch: 'feature',
    target: 'main',
    head: f.head,
    base: f.target,
    candidate: result,
    artifactDir: 'docs/plan',
    subject: SUBJECT,
    plans: [],
    hiddenKey: null,
    hiddenAttempt: null,
    targetEvidence: 'reachability',
  };
  assert.equal(await gitea.claim(giteaClaim), true);
  await gitea.response(giteaClaim, { status: 'refused', httpStatus: 404, class: 'refused' });
  const records = await github.list();
  assert.equal(records.length, 1);
  assert.equal(records[0].status, 'verified');
  assert.equal((await gitea.list())[0].status, 'refused');

  const verified = await f.verify();
  assert.equal(verified.status, 'verified', JSON.stringify(verified));
  assert.equal(verified.resultOid, result);
  assert.equal('targetEvidence' in verified, false);
  assert.equal(f.state.calledGh, 0);
});

test('the store scopes refusal validation per provider and reports a provider mismatch', async (t) => {
  await t.test('a schema-1 record never accepts a Gitea-only refusal status', async (t) => {
    const f = giteaFixture(t);
    const github = await forgeAttemptStore(
      { cwd: f.root, repository: 'github.com/example/flow', number: 7 },
      f.deps,
    );
    const claim = GITHUB_CLAIM();
    await github.claim(claim);
    await github.response(claim, { status: 'refused', httpStatus: 404 });
    await assert.rejects(github.list(), /unreadable or inconsistent/);
  });
  await t.test(
    'a schema-2 record rejects a refusal the shared classification does not state',
    async (t) => {
      const f = giteaFixture(t);
      f.state.merge = () => answer(503, null, 'HTTP/2.0 503 Service Unavailable');
      assert.equal((await f.merge()).status, 'unresolved');
      const store = await f.store();
      const [record] = await store.list();
      await store.response(record, { status: 'refused', httpStatus: 503, class: 'refused' });
      await assert.rejects(store.list(), /unreadable or inconsistent/);
    },
  );
  await t.test('a stored attempt of another provider', async (t) => {
    const f = giteaFixture(t);
    const store = await f.store();
    await store.claim(GITHUB_CLAIM({ repository: 'forge.example/owner/repo' }));
    assert.deepEqual(await f.verify(), { status: 'unresolved', reason: 'provider-mismatch' });
    assert.deepEqual(await f.check(), { status: 'blocked', reason: 'provider-mismatch' });
    assert.equal(f.state.calls + f.state.reads, 0);
  });
});

// The read-only eligibility probe runs on the real layout resolution, so System-State presence is
// read from the target commit itself.
const SYSTEM = {
  'docs/system/index.md':
    '# Shop: Sells things\n\n## Glossary\n\n## Architecture\n\n## Decisions\n',
};
const setup = (rows) => ({
  'docs/adr/effective-flow-project-setup.md': `# Setup\n\n## Configuration\n\n| Key | Value |\n| --- | --- |\n${rows
    .map(([key, value]) => `| ${key} | ${value} |\n`)
    .join('')}`,
});
const githubPr = (f) => (call) => {
  assert.ok(call.args.includes('repos/example/flow/pulls/7'), call.args.join(' '));
  const repo = { id: 17, full_name: 'example/flow' };
  return {
    status: 0,
    stdout: JSON.stringify({
      number: 7,
      node_id: 'PR_fixture',
      state: 'open',
      merged: false,
      head: { sha: f.head, ref: 'feature', repo },
      base: { sha: f.target, ref: 'main', repo },
    }),
    stderr: '',
  };
};

function eligible(t, options = {}) {
  let f;
  f = giteaFixture(t, {
    realLayout: true,
    ...options,
    ...(options.github
      ? { origin: 'https://github.com/example/flow.git', gh: (call) => githubPr(f)(call) }
      : {}),
  });
  return f;
}

function assertNoWrites(f) {
  assert.equal(existsSync(join(f.root, '.effective-flow')), false);
  assert.equal(git(f.root, 'status', '--porcelain'), '');
}

test('eligibility is not-needed without System-State at the target tip, for every provider and method', async (t) => {
  for (const [name, options] of [
    ['gitea squash', {}],
    ['gitea merge', { baseFiles: setup([['delivery.mergeMethod', 'merge']]) }],
    ['github rebase', { github: true, baseFiles: setup([['delivery.mergeMethod', 'rebase']]) }],
    [
      'unresolved provider',
      { login: false, baseFiles: setup([['delivery.baseBranch', 'origin/main']]) },
    ],
  ]) {
    await t.test(name, async (t) => {
      const f = eligible(t, options);
      if (options.login === false) f.state.login = false;
      assert.deepEqual(await f.eligibility(), { status: 'not-needed' });
      assert.equal(f.state.calls, 0);
      assertNoWrites(f);
    });
  }
});

test('eligibility qualifies squash on GitHub and on Gitea 1.16 or later with System-State present', async (t) => {
  const gitea = eligible(t, { targetFiles: SYSTEM });
  assert.deepEqual(await gitea.eligibility(), {
    status: 'qualified',
    provider: 'forgejo',
    flavor: 'gitea',
    version: '28.1.0',
  });
  assertNoWrites(gitea);
  const github = eligible(t, { github: true, targetFiles: SYSTEM });
  assert.deepEqual(await github.eligibility(), { status: 'qualified', provider: 'github' });
  assertNoWrites(github);
  for (const f of [gitea, github]) assert.equal(f.state.calls, 0);
});

test('eligibility names the unsupported reason with System-State present', async (t) => {
  const unsupported = async (t, options, reason, prepare = () => {}) => {
    const f = eligible(t, { targetFiles: SYSTEM, ...options });
    prepare(f);
    assert.deepEqual(await f.eligibility(), { status: 'unsupported', reason });
    assert.equal(f.state.calls, 0);
    assertNoWrites(f);
  };
  const base = setup([['delivery.baseBranch', 'origin/main']]);
  await t.test('an unidentified provider', (t) =>
    unsupported(t, { baseFiles: base }, 'provider-unsupported', (f) => (f.state.login = false)),
  );
  await t.test('an old Gitea', (t) =>
    unsupported(t, {}, 'head-guard-unproven', (f) => (f.state.version = '1.15.11')),
  );
  await t.test('a Forgejo version string', (t) =>
    unsupported(t, {}, 'provider-unsupported', (f) => (f.state.version = '11.0.1+gitea-1.22.0')),
  );
  await t.test('a non-squash method on Gitea', (t) =>
    unsupported(
      t,
      { baseFiles: setup([['delivery.mergeMethod', 'merge']]) },
      'merge-method-unsupported',
    ),
  );
  await t.test('a non-squash method on GitHub', (t) =>
    unsupported(
      t,
      { github: true, baseFiles: setup([['delivery.mergeMethod', 'rebase']]) },
      'merge-method-unsupported',
    ),
  );
  await t.test('a sub-path origin', (t) =>
    unsupported(
      t,
      { origin: 'https://forge.example/gitea/owner/repo.git', baseFiles: base },
      'origin-unsupported',
    ),
  );
  await t.test('a SHA-256 repository', (t) =>
    unsupported(t, { objectFormat: 'sha256' }, 'object-format-unsupported'),
  );
});

// Without `delivery.baseBranch`, an unidentified provider's target is the origin default branch,
// so eligibility does not depend on that key being configured; with neither the call fails.
test('eligibility of an unidentified provider falls back to the origin default branch', async (t) => {
  await t.test('origin HEAD names the target', async (t) => {
    const f = eligible(t, { targetFiles: SYSTEM });
    f.state.login = false;
    git(f.root, 'update-ref', 'refs/remotes/origin/main', f.target);
    git(f.root, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main');
    assert.deepEqual(await f.eligibility(), {
      status: 'unsupported',
      reason: 'provider-unsupported',
    });
    assert.equal(f.state.calls, 0);
  });
  await t.test('without origin HEAD the target stays unresolved', async (t) => {
    const f = eligible(t, { targetFiles: SYSTEM });
    f.state.login = false;
    await assert.rejects(f.eligibility(), (error) => error.details?.reason === 'target-unresolved');
    assert.equal(f.state.calls, 0);
  });
});

test('a failed version read or unproven System-State fails the eligibility call', async (t) => {
  const f = eligible(t, { targetFiles: SYSTEM });
  f.state.versionAnswer = () => answer(500, null, 'HTTP/2.0 500 Internal Server Error');
  await assert.rejects(f.eligibility(), (error) => error.details?.reason === 'version-unreadable');
  assertNoWrites(f);

  // Through the CLI the failure is an error envelope, never a status a caller could act on.
  let stdout = '';
  await cli(['forge-squash-eligibility'], {
    input: { cwd: f.root, tool: 'merge-gate', number: 7 },
    runner: f.deps.runner,
    stdout: { write: (text) => (stdout += text) },
    stderr: { write() {} },
    setExitCode() {},
  });
  const envelope = JSON.parse(stdout);
  assert.equal(envelope.ok, false);
  assert.equal(envelope.error.code, 'ELIGIBILITY_UNPROVEN');

  const unproven = giteaFixture(t, { targetFiles: SYSTEM });
  unproven.deps.resolveForgeSquashLayout = async (_context, { oid }) =>
    oid === null
      ? { stop: null, layout: { hidden: false } }
      : { stop: { status: 'config-error' }, layout: null };
  await assert.rejects(
    unproven.eligibility(),
    (error) => error.details?.reason === 'system-state-unproven',
  );
  assertNoWrites(unproven);
});

// Phase 0 eligibility reads real delta plans of the head. An `add` delta needs a capability and a
// fenced requirement; without the capability the archived plan is malformed.
const deltaPlan = ({ intent = 'Change billing.', capability = 'Capability: export' } = {}) =>
  [
    '# Demo plan',
    '',
    '**Plan status:** Not implemented',
    '**Base branch:** origin/main',
    '',
    '## Approval view',
    '',
    `**Intent:** ${intent}`,
    '',
    '## Requirement deltas',
    '',
    '### add EXP-001',
    '',
    capability,
    '',
    '```markdown',
    '## EXP-001: Exports are UTF-8',
    '',
    'Every export file is encoded as UTF-8.',
    '',
    '### Scenario: CSV export',
    '',
    '- WHEN a CSV export is written',
    '- THEN its bytes are valid UTF-8',
    '```',
    '',
    '## Requirement',
    '',
    'Ship it.',
    '',
  ].join('\n');

const ACTIVE_PLAN = 'docs/plan/2026-12-25-plan.md';
const ARCHIVED_PLAN = 'docs/plan/archive/2026-12-25-plan.md';
const MALFORMED_PLAN = 'docs/plan/archive/2026-12-26-malformed.md';
const DELTA_HEAD = { [ARCHIVED_PLAN]: deltaPlan() };
const PROVIDER_BLOCK = { status: 'unsupported', reason: 'affected-deltas-unqualified-provider' };
const QUALIFIED_GITEA = {
  status: 'qualified',
  provider: 'forgejo',
  flavor: 'gitea',
  version: '28.1.0',
};

const unreadableVersion = (f) =>
  (f.state.versionAnswer = () => answer(500, null, 'HTTP/2.0 500 Internal Server Error'));

test('eligibility answers the Gitea provider block for a head that brings an archived delta plan', async (t) => {
  for (const [name, options, prepare = () => {}] of [
    ['System-State present', { targetFiles: SYSTEM }],
    ['System-State absent', {}],
    [
      'merge method squash',
      { targetFiles: SYSTEM, baseFiles: setup([['delivery.mergeMethod', 'squash']]) },
    ],
    [
      'merge method merge',
      { targetFiles: SYSTEM, baseFiles: setup([['delivery.mergeMethod', 'merge']]) },
    ],
    [
      'a second, malformed delta plan',
      {
        targetFiles: SYSTEM,
        headFiles: { ...DELTA_HEAD, [MALFORMED_PLAN]: deltaPlan({ capability: '' }) },
      },
    ],
    [
      'a configured plan.dir',
      {
        targetFiles: SYSTEM,
        baseFiles: setup([['plan.dir', 'docs/other']]),
        headFiles: { 'docs/other/archive/2026-12-25-plan.md': deltaPlan() },
      },
    ],
    ['Gitea below 1.16', { targetFiles: SYSTEM }, (f) => (f.state.version = '1.15.11')],
    ['an unreadable version', { targetFiles: SYSTEM }, unreadableVersion],
  ]) {
    await t.test(name, async (t) => {
      const f = eligible(t, { headFiles: DELTA_HEAD, ...options });
      prepare(f);
      assert.deepEqual(await f.eligibility(), PROVIDER_BLOCK);
      assert.equal(f.state.calls, 0);
      assertNoWrites(f);
    });
  }
});

test('the Gitea precheck with the real shared checker gives the same reason as eligibility', async (t) => {
  const f = eligible(t, { targetFiles: SYSTEM, headFiles: DELTA_HEAD });
  delete f.deps.checkForgeSquashIntegration;
  assert.deepEqual(await f.eligibility(), PROVIDER_BLOCK);
  assertNoWrites(f);
  assert.deepEqual(await f.check(), { status: 'blocked', reason: PROVIDER_BLOCK.reason });
  assert.equal(f.state.calls, 0);
  assertNoWrites(f);
});

test('an inconclusive or inapplicable delta check leaves the eligibility answer unchanged', async (t) => {
  // Without the check the answer is `qualified` where System-State is present, else `not-needed`.
  const planAtTarget = (intent) => ({
    ...SYSTEM,
    [ARCHIVED_PLAN]: deltaPlan({ intent }),
  });
  const mismatchedHead = { ...DELTA_HEAD, ...setup([['plan.dir', 'docs/other']]) };
  for (const [name, options, expected = QUALIFIED_GITEA] of [
    ['a plan.dir mismatch at the head', { headFiles: mismatchedHead }],
    [
      'a plan.dir mismatch at the head without System-State',
      { targetFiles: {}, headFiles: mismatchedHead },
      { status: 'not-needed' },
    ],
    [
      'a hidden layout',
      { realLayout: false, hidden: true, targetFiles: {} },
      { status: 'not-needed' },
    ],
    [
      'only a malformed delta plan',
      { headFiles: { [MALFORMED_PLAN]: deltaPlan({ capability: '' }) } },
    ],
    ['only an unarchived delta plan', { headFiles: { [ACTIVE_PLAN]: deltaPlan() } }],
    ['a plan the target already holds', { targetFiles: planAtTarget('Change billing.') }],
    [
      'a plan the target holds with other content',
      { targetFiles: planAtTarget('Change billing again.') },
    ],
  ]) {
    await t.test(name, async (t) => {
      const f = eligible(t, { targetFiles: SYSTEM, headFiles: DELTA_HEAD, ...options });
      assert.deepEqual(await f.eligibility(), expected);
      assert.equal(f.state.calls, 0);
      assertNoWrites(f);
    });
  }
});

// The fixture's own "no fetch" assertion would be swallowed by the check, so these cases record the
// fetch themselves and fail it.
function recordFetches(f) {
  const fetches = [];
  const { runner } = f.deps;
  f.deps.runner = async (call) => {
    if (call.executable === 'git' && call.args.includes('fetch')) {
      fetches.push(call.args);
      return { status: 128, stdout: '', stderr: 'fatal: could not read from remote\n' };
    }
    return runner(call);
  };
  return fetches;
}

test('a failed head fetch leaves the eligibility answer unchanged', async (t) => {
  const f = eligible(t, { targetFiles: SYSTEM, headFiles: DELTA_HEAD });
  const missing = 'f'.repeat(40);
  f.pr.head.sha = missing;
  const fetches = recordFetches(f);
  assert.deepEqual(await f.eligibility(), QUALIFIED_GITEA);
  assert.equal(fetches.length, 1, 'the head fetch was attempted');
  assert.equal(fetches[0].at(-1), missing);
  assertNoWrites(f);
});

test('a head that is no full object ID starts no fetch and leaves the eligibility answer unchanged', async (t) => {
  for (const [name, headOf] of [
    // Git would resolve the abbreviation locally, so it must not count as the pull request head.
    ['an abbreviated object ID', (f) => f.head.slice(0, 12)],
    ['an option-like value', () => '--upload-pack=false'],
    ['no head', () => undefined],
  ]) {
    await t.test(name, async (t) => {
      const f = eligible(t, { targetFiles: SYSTEM, headFiles: DELTA_HEAD });
      f.pr.head.sha = headOf(f);
      const fetches = recordFetches(f);
      assert.deepEqual(await f.eligibility(), QUALIFIED_GITEA);
      assert.deepEqual(fetches, []);
      assertNoWrites(f);
    });
  }
});

test('GitHub eligibility stays qualified for a head with a delta plan and never reads that head', async (t) => {
  const f = eligible(t, { github: true, targetFiles: SYSTEM, headFiles: DELTA_HEAD });
  const gitArgs = [];
  const { runner } = f.deps;
  f.deps.runner = async (call) => {
    if (call.executable === 'git') gitArgs.push(call.args.join(' '));
    return runner(call);
  };
  assert.deepEqual(await f.eligibility(), { status: 'qualified', provider: 'github' });
  assert.ok(gitArgs.length > 0, 'the target was read through the recording runner');
  assert.deepEqual(
    gitArgs.filter((args) => args.includes(f.head) || args.startsWith('fetch')),
    [],
  );
  assertNoWrites(f);
});

// The fixtures and their scrub list: every scrubbed field holds only a fixed placeholder, every
// URL or email names only the placeholder domains, and every repository slug is `owner/repo`. The
// assertions are positive on purpose, so this test never has to name a real value.
test('the Gitea evidence fixtures carry only the scrub placeholders', () => {
  const URL_FIELDS = new Set([
    'html_url',
    'url',
    'clone_url',
    'ssh_url',
    'original_url',
    'avatar_url',
    'diff_url',
    'patch_url',
  ]);
  const USER_FIELDS = {
    login: ['user', 'owner'],
    username: ['user', 'owner'],
    email: ['user@example.invalid'],
  };
  const SLUG_FIELDS = new Set(['label', 'full_name', 'repository']);
  // A commit's `author` and `committer` carry a person's name and email like a user object.
  const PERSON_KEYS = new Set(['author', 'committer']);
  const FREE_TEXT_FIELDS = new Set(['description', 'website', 'location']);
  const strings = [];
  const walk = (value, key, parent, parentKey) => {
    if (Array.isArray(value)) return value.forEach((item) => walk(item, key, parent, parentKey));
    if (value && typeof value === 'object') {
      for (const name of Object.keys(value))
        assert.doesNotMatch(name, /cookie|authorization|token/i, `header field ${name}`);
      for (const [name, item] of Object.entries(value)) walk(item, name, value, key);
      return;
    }
    if (typeof value !== 'string') return;
    strings.push(value);
    if (URL_FIELDS.has(key))
      assert.ok(value === '' || value.startsWith('https://forge.example/'), `${key} is scrubbed`);
    if (Object.hasOwn(USER_FIELDS, key))
      assert.ok(value === '' || USER_FIELDS[key].includes(value), `${key} is a placeholder`);
    if (FREE_TEXT_FIELDS.has(key))
      assert.ok(value === '' || value === 'REDACTED', `${key} is empty or REDACTED`);
    // A user object's full_name is a display name; a repository's is the slug.
    const userObject =
      parent && ('login' in parent || 'username' in parent || PERSON_KEYS.has(parentKey));
    if (SLUG_FIELDS.has(key) && !userObject)
      assert.ok(value === '' || value === 'owner/repo', `${key} is the placeholder slug`);
    if ((key === 'full_name' || key === 'name') && userObject)
      assert.ok(['', 'user', 'owner'].includes(value), `a user ${key} is a placeholder`);
    if (key === 'name' && parent && 'full_name' in parent && !userObject)
      assert.equal(value, 'repo');
    // A pull request's description is free text: empty or the fixed placeholder.
    if (key === 'body' && parent && 'head' in parent && 'base' in parent)
      assert.ok(['', 'evidence', 'REDACTED'].includes(value), 'a PR body is a placeholder');
    if (key === 'host') assert.equal(value, 'forge.example');
  };
  walk(EVIDENCE);
  walk(COMMITS);
  for (const value of strings) {
    for (const [url] of value.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s"]+/gi))
      assert.match(
        url,
        /^https:\/\/forge\.example(?:\/|$)/,
        'a URL names only the placeholder host',
      );
    for (const [email] of value.matchAll(/[^\s@"]+@[^\s@"]+/g))
      assert.match(email, /@example\.invalid$/, 'an email names only the placeholder domain');
    assert.doesNotMatch(value, /^(?:Reviewed-on|Co-authored-by|Signed-off-by):/im, 'no trailers');
  }
  // Timeline bodies keep only the structured push payload or nothing at all.
  for (const event of EVIDENCE['s1-timeline'].body) {
    if (event.body === '') continue;
    const payload = JSON.parse(event.body);
    assert.deepEqual(Object.keys(payload).sort(), ['commit_ids', 'is_force_push']);
    assert.ok(payload.commit_ids.every((oid) => /^[a-f0-9]{40}$/.test(oid)));
  }
  assert.equal(COMMITS.server.repository, 'owner/repo');
  for (const entry of COMMITS.cases) assert.deepEqual(entry.trailers ?? [], []);
});

// The ADR records the same live evidence in prose. Its Gitea evidence section (the paragraph that
// introduces it and the bullet list after it) may name no URL, email or host other than the
// placeholder domains and no trailer, so the record cannot carry what the fixtures scrubbed.
test('the ADR Gitea evidence section names only the placeholder domains', () => {
  const adr = readFileSync(
    new URL('../docs/adr/merging-requirement-deltas-in-the-delivery-branch.md', import.meta.url),
    'utf8',
  );
  const lines = adr.split('\n');
  const start = lines.findIndex((line) => line.startsWith('The Gitea evidence comes from'));
  assert.notEqual(start, -1, 'the ADR records the Gitea evidence');
  const section = [lines[start]];
  for (const line of lines.slice(start + 1)) {
    if (line !== '' && !line.startsWith('- ') && !line.startsWith('  ')) break;
    section.push(line);
  }
  const text = section.join('\n');
  assert.ok(
    section.some((line) => line.startsWith('- ')),
    'the evidence list is in the section',
  );
  for (const [url] of text.matchAll(/[a-z][a-z0-9+.-]*:\/\/[^\s)>"]+/gi))
    assert.match(url, /^https:\/\/forge\.example(?:\/|$)/, 'a URL names only the placeholder host');
  for (const [email] of text.matchAll(/[^\s@"`(]+@[^\s@"`)]+/g))
    assert.match(email, /@example\.invalid$/, 'an email names only the placeholder domain');
  // Host names in prose; code spans hold identifiers such as `delivery.mergeMethod`.
  const prose = text.replace(/`[^`]*`/g, '');
  for (const [host] of prose.matchAll(/\b(?:[a-z0-9-]+\.)+[a-z]{2,}\b/gi))
    assert.ok(
      ['forge.example', 'example.invalid'].includes(host.toLowerCase()),
      'a placeholder host',
    );
  assert.doesNotMatch(text, /(?:Reviewed-on|Co-authored-by|Signed-off-by):/i, 'no trailers');
});
