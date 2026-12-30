import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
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
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import { collectIncludeNames } from '../build-lib.mjs';
import { CI_DEFERRAL_TEXT } from '../src/scripts/build-run-core.mjs';
import {
  createProcessRunner,
  executeOperation as executeConfigResolve,
} from '../src/scripts/config-resolve-core.mjs';
import { executeOperation as executeConflictValidation } from '../src/scripts/conflict-validation-core.mjs';
import { createProcessRunner as createTrackerRunner } from '../src/scripts/process-runner.mjs';
import { executeOperation as executeRemoteTracker } from '../src/scripts/remote-tracker-core.mjs';

// Contract tests for candidate validation (issue #1132): `build`, `fix` and `refactor` may leave
// the full test suite to pull request CI, only on complete evidence, never silently and never as a
// passed suite. The first part executes the literal helper calls the fragments ship, against a real
// repository and an injected forge; the second part reads the source prose that ships to every
// target and names the invariant each test protects.

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const SRC_DIR = join(ROOT_DIR, 'src');
const readSource = (...segments) => readFileSync(join(SRC_DIR, ...segments), 'utf8');
const readRepository = (path) => readFileSync(join(ROOT_DIR, path), 'utf8');

// Collapses line breaks and indentation, so a pin survives rewrapping but not rewording.
const prose = (text) => text.replace(/\s+/g, ' ');

function slice(text, start, end, context) {
  const from = text.indexOf(start);
  assert.notEqual(from, -1, `${context}: missing start anchor ${JSON.stringify(start)}`);
  const to = end === null ? text.length : text.indexOf(end, from + start.length);
  assert.notEqual(to, -1, `${context}: missing end anchor ${JSON.stringify(end)}`);
  return text.slice(from, to);
}

function includesAll(text, needles, context) {
  for (const needle of needles) {
    assert.ok(text.includes(needle), `${context}: missing ${JSON.stringify(needle)}`);
  }
}

const fragmentRaw = readSource('shared', 'candidate-validation.md');
const refactorRaw = readSource('shared', 'candidate-validation-refactor.md');
const fragment = prose(fragmentRaw);
const refactorPart = prose(refactorRaw);

// ---------------------------------------------------------------------------------------------
// The literal calls of both fragments

const HELPER_CALL = /`node <skill-root>\/scripts\/([a-z-]+)\.mjs ([a-z-]+) <<< '([^'`]*)'`/g;
const helperCalls = [...`${fragmentRaw}\n${refactorRaw}`.matchAll(HELPER_CALL)].map(
  ([, helper, operation, template]) => ({ helper, operation, template }),
);

// Fills a shipped template the way a run does: every `<…>` placeholder literally, the unquoted ones
// as JSON.
function fill(operation, values) {
  const found = helperCalls.filter((call) => call.operation === operation);
  assert.ok(found.length >= 1, `the fragments ship no ${operation} call`);
  const text = found[0].template.replace(/<([A-Za-z][^<>]*)>/g, (whole, name) => {
    assert.ok(Object.hasOwn(values, name), `${operation}: unfilled placeholder ${whole}`);
    const value = values[name];
    return typeof value === 'string' ? value : JSON.stringify(value);
  });
  return JSON.parse(text);
}

const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};

function git(root, args, env = {}) {
  const result = spawnSync('git', ['-C', root, ...args], {
    env: { ...GIT_ENV, ...env },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, relative, content) {
  mkdirSync(dirname(join(root, relative)), { recursive: true });
  writeFileSync(join(root, relative), content);
}

const MANIFEST = { scripts: { test: 'node --test' }, devDependencies: { left: '1.0.0' } };
const WORKFLOW = [
  'name: CI',
  'on:',
  '  pull_request:',
  '  push:',
  'jobs:',
  '  test:',
  '    name: Unit tests',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7',
  '      - run: pnpm test',
  '',
].join('\n');
const PLAIN_CI = { 'package.json': JSON.stringify(MANIFEST), '.github/workflows/ci.yml': WORKFLOW };
// This repository's own pipeline and the runner files its sharded contract is bound to.
const SHARDED_CI = Object.fromEntries(
  [
    'package.json',
    'scripts/shard-tests.mjs',
    'scripts/shard-tests-core.mjs',
    'scripts/shard-weights.json',
    'scripts/test-capabilities.mjs',
    '.github/workflows/ci.yml',
  ].map((name) => [name, readRepository(name)]),
);

const setupRow = (value) =>
  [
    '# Effective Flow project setup',
    '',
    '## Status',
    '',
    'Active',
    '',
    '## Configuration',
    '',
    '| Key | Value |',
    '| --- | --- |',
    ...(value === null
      ? ['| plan.dir | docs/plan |']
      : [`| validation.candidateMode | ${value} |`]),
    '',
  ].join('\n');

const GITHUB_ORIGIN = 'https://github.com/example/project.git';
const GITEA_HOST = 'gitea.example.com';
const GITEA_ORIGIN = `https://${GITEA_HOST}/example/project.git`;
const SETUP_ADR = 'docs/adr/effective-flow-project-setup.md';

function repository(t, { files, baseValue = 'quick', workingValue, origin = GITHUB_ORIGIN }) {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-candidate-')));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'main');
  mkdirSync(root);
  git(root, ['init', '--quiet', '--initial-branch=develop']);
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  write(root, SETUP_ADR, setupRow(baseValue));
  git(root, ['add', '-A']);
  git(root, ['commit', '--quiet', '-m', 'base']);
  git(root, ['update-ref', 'refs/remotes/origin/develop', 'HEAD']);
  git(root, ['remote', 'add', 'origin', origin]);
  if (workingValue !== undefined) write(root, SETUP_ADR, setupRow(workingValue));
  return { directory, root };
}

// The diff-baseline render: the working tree as a tree object that only its private directory holds.
function renderTree({ directory, root }) {
  const baseline = join(directory, 'diff-baseline');
  mkdirSync(join(baseline, 'objects'), { recursive: true });
  const env = {
    GIT_INDEX_FILE: join(baseline, 'index'),
    GIT_OBJECT_DIRECTORY: join(baseline, 'objects'),
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(root, '.git', 'objects'),
  };
  git(root, ['read-tree', 'HEAD'], env);
  git(root, ['add', '-A'], env);
  return { tree: git(root, ['write-tree'], env), baseline };
}

const ACTIONS_APP_ID = 15368;

function httpResponse(body, status = 200) {
  return {
    status: status === 200 ? 0 : 1,
    stdout: `HTTP/2.0 ${status} X\ncontent-type: application/json\n\n${JSON.stringify(body)}`,
    stderr: '',
  };
}

// Git runs for real; `gh` and `gt` answer from the fixture in the shapes of the documented calls.
function forgeRunner(forge, calls) {
  const local = createTrackerRunner();
  return async (plan) => {
    if (plan.executable === 'git') return local(plan);
    calls.push(plan);
    if (plan.executable === 'gt') {
      const account = { active: true, credential_available: true, host: GITEA_HOST, user: 'me' };
      return { status: 0, stdout: JSON.stringify([account]), stderr: '' };
    }
    assert.equal(plan.executable, 'gh');
    if (plan.args.includes('graphql')) {
      const { variables } = JSON.parse(plan.stdin);
      const nodes = forge.checks ?? [];
      return {
        status: forge.checksFail ? 1 : 0,
        stdout: JSON.stringify({
          data: {
            repository: {
              object: {
                __typename: 'Commit',
                oid: variables.oid,
                statusCheckRollup: { contexts: { totalCount: nodes.length, nodes } },
              },
            },
          },
        }),
        stderr: '',
      };
    }
    if (forge.policyFail) return httpResponse({ message: 'Forbidden' }, 403);
    const path = plan.args.at(-1);
    if (path.includes('/rules/branches/')) {
      return httpResponse([
        {
          type: 'required_status_checks',
          parameters: { required_status_checks: forge.required ?? [] },
        },
      ]);
    }
    if (path.endsWith('/branches/develop')) {
      return httpResponse({ name: 'develop', protected: true, protection: { enabled: false } });
    }
    assert.equal(path, 'apps/github-actions');
    return forge.appFail
      ? httpResponse({ message: 'Forbidden' }, 403)
      : httpResponse({ slug: 'github-actions', id: ACTIONS_APP_ID });
  };
}

const required = (context, integration_id = ACTIONS_APP_ID) =>
  integration_id === null ? { context } : { context, integration_id };

let checkId = 0;
function checkRun(name, overrides = {}) {
  checkId += 1;
  const { event = 'push', conclusion = 'SUCCESS', status = 'COMPLETED' } = overrides;
  return {
    __typename: 'CheckRun',
    name,
    status,
    conclusion: status === 'COMPLETED' ? conclusion : null,
    detailsUrl: `https://github.com/example/project/runs/${checkId}`,
    databaseId: checkId,
    startedAt: '2026-12-30T10:00:00Z',
    completedAt: status === 'COMPLETED' ? '2026-12-30T10:05:00Z' : null,
    checkSuite: {
      databaseId: 7,
      app: { slug: 'github-actions' },
      workflowRun: {
        databaseId: 42,
        event,
        file: { path: '.github/workflows/ci.yml' },
        workflow: { databaseId: 3 },
      },
    },
  };
}

async function local(execute, operation, input) {
  const envelope = await execute(operation, input, {
    runner: createProcessRunner(),
    env: process.env,
  });
  assert.equal(envelope.ok, true, `${operation}: ${JSON.stringify(envelope.error)}`);
  return envelope.data;
}

async function tracker(operation, input, runner) {
  const envelope = await executeRemoteTracker(operation, input, { runner });
  assert.equal(envelope.ok, true, `${operation}: ${JSON.stringify(envelope.error)}`);
  return envelope.data;
}

// The decision of "Decide the mode", with each helper called through its shipped template and in the
// fragment's order. `calls` records the helper operations, so a stop is visible.
async function decide(repo, run) {
  const { tool = 'build', delivery = 'pr', targeted = false, forge = {} } = run;
  const { root } = repo;
  const calls = [];
  const forgeCalls = [];
  const runner = forgeRunner(forge, forgeCalls);
  const base = { checkout: root, RUNTIME_STATE_ROOT: root, tool, base: 'develop' };
  const full = (reason) => ({ mode: 'full', reason, calls, forgeCalls });

  calls.push('candidate-validation');
  const { candidateValidation } = await local(
    executeConfigResolve,
    'candidate-validation',
    fill('candidate-validation', base),
  );
  if (candidateValidation.value !== 'quick') return full(null);
  if (candidateValidation.ceiling !== 'quick') return full('not-confirmed-on-base');
  if (delivery !== 'pr') return full('no-pull-request-delivery');
  if (targeted) return full('targeted-validation');

  calls.push('repository-resolve');
  const resolved = await tracker('repository-resolve', fill('repository-resolve', base), runner);
  if (resolved.provider !== 'github') return full('provider-not-github');

  calls.push('ci-detect');
  const detection = await local(executeConflictValidation, 'ci-detect', fill('ci-detect', base));
  if (detection.status !== 'detected') return full('no-ci-test-job');

  calls.push('base-required-checks-read');
  const policy = (
    await tracker('base-required-checks-read', fill('base-required-checks-read', base), runner)
  ).result;
  const sharded = detection.sharded === true;
  const jobs = sharded
    ? detection.detectedJobs.filter((job) => job.jobId === 'build')
    : detection.detectedJobs;
  const isRequired = (name) =>
    policy.required.some(
      (entry) => entry.context === name && ['github-actions', 'none'].includes(entry.app),
    );
  if (
    policy.availability !== 'available' ||
    jobs.length === 0 ||
    !jobs.flatMap((job) => job.expectedInstances).every(isRequired)
  ) {
    return full('test-job-not-required');
  }

  calls.push('ci-integrity');
  const integrityInput = {
    ...base,
    'detection.baseCommit': detection.baseCommit,
    sharded,
  };
  let input;
  if (tool === 'refactor') {
    // "Decision before the baseline": the committed tree, a clean checkout, no private objects.
    if (git(root, ['status', '--porcelain', '--untracked-files=all']) !== '') {
      return full('ci-definition-not-confirmed');
    }
    input = fill('ci-integrity', {
      ...integrityInput,
      currentTree: git(root, ['rev-parse', 'HEAD^{tree}']),
      'diff-baseline dir': 'unused',
    });
    delete input.objectDirectory;
  } else {
    const { tree, baseline } = renderTree(repo);
    input = fill('ci-integrity', {
      ...integrityInput,
      currentTree: tree,
      'diff-baseline dir': baseline,
    });
  }
  const integrity = await local(executeConflictValidation, 'ci-integrity', input);
  if (integrity.status !== 'ok') return full('ci-definition-not-confirmed');

  if (tool === 'refactor') {
    const evidenceCommit = git(root, ['merge-base', 'origin/develop', 'HEAD']);
    assert.equal(git(root, ['diff', '--name-only', '--no-renames', evidenceCommit, 'HEAD']), '');
    calls.push('commit-checks-read');
    const read = (
      await tracker(
        'commit-checks-read',
        fill('commit-checks-read', { ...base, 'evidence commit': evidenceCommit }),
        runner,
      )
    ).result;
    if (read.availability !== 'available') return full('no-base-ci-result');
    calls.push('ci-evidence-match');
    const match = await local(
      executeConflictValidation,
      'ci-evidence-match',
      fill('ci-evidence-match', {
        detection,
        'evidence commit': evidenceCommit,
        'data.result.checks of step 3': read.checks,
      }),
    );
    if (match.evidence !== true) return full('no-base-ci-result');
  }
  return { mode: 'quick', reason: null, calls, forgeCalls };
}

const PLAIN_REQUIRED = { required: [required('Unit tests')] };
const SHARD_AGGREGATE = 'Format, test and build';
const SHARDS = ['Unit tests (1/3)', 'Unit tests (2/3)', 'Unit tests (3/3)'];
const EVERY_CALL = [
  'candidate-validation',
  'repository-resolve',
  'ci-detect',
  'base-required-checks-read',
  'ci-integrity',
];

const change = (relative, content) => (root) => write(root, relative, content);
const manifestChange = (patch) => change('package.json', JSON.stringify({ ...MANIFEST, ...patch }));

// Invariant: `quick` needs every condition. With complete evidence each of the three tools gets it,
// through calls the fragments ship verbatim.
test('complete evidence decides quick for build, fix and refactor on GitHub', async (t) => {
  for (const tool of ['build', 'fix']) {
    const result = await decide(repository(t, { files: PLAIN_CI }), {
      tool,
      forge: PLAIN_REQUIRED,
    });
    assert.deepEqual([result.mode, result.reason], ['quick', null], tool);
    assert.deepEqual(result.calls, EVERY_CALL);
  }
  const refactor = await decide(repository(t, { files: PLAIN_CI }), {
    tool: 'refactor',
    forge: { ...PLAIN_REQUIRED, checks: [checkRun('Unit tests')] },
  });
  assert.deepEqual([refactor.mode, refactor.reason], ['quick', null]);
  assert.deepEqual(refactor.calls, [...EVERY_CALL, 'commit-checks-read', 'ci-evidence-match']);
});

// Invariant: this repository's sharded pipeline qualifies, and there only the aggregate job must be
// a required context; a required shard set without the aggregate is not enough.
test('sharded CI qualifies on the aggregate job alone', async (t) => {
  const aggregate = await decide(repository(t, { files: SHARDED_CI }), {
    forge: { required: [required(SHARD_AGGREGATE, null)] },
  });
  assert.deepEqual([aggregate.mode, aggregate.reason], ['quick', null]);
  const shardsOnly = await decide(repository(t, { files: SHARDED_CI }), {
    forge: { required: SHARDS.map((name) => required(name)) },
  });
  assert.deepEqual([shardsOnly.mode, shardsOnly.reason], ['full', 'test-job-not-required']);
  const refactor = await decide(repository(t, { files: SHARDED_CI }), {
    tool: 'refactor',
    forge: {
      required: [required(SHARD_AGGREGATE)],
      checks: [...SHARDS, SHARD_AGGREGATE].map((name) => checkRun(name)),
    },
  });
  assert.deepEqual([refactor.mode, refactor.reason], ['quick', null]);
});

// Invariant: a run without the opt-in behaves as before: `full`, no reason line, and no forge or CI
// call after the configuration read.
test('without the opt-in the decision stops after the configuration read', async (t) => {
  const result = await decide(repository(t, { files: PLAIN_CI, baseValue: null }), {});
  assert.deepEqual([result.mode, result.reason], ['full', null]);
  assert.deepEqual(result.calls, ['candidate-validation']);
  assert.deepEqual(result.forgeCalls, []);
});

// Invariant: each unmet condition gives `full` under its own reason id and no later call runs.
const FALLBACKS = [
  {
    name: 'the row is only in the working tree',
    repo: { baseValue: null, workingValue: 'quick' },
    reason: 'not-confirmed-on-base',
    calls: 1,
  },
  {
    name: 'merge delivery',
    run: { delivery: 'merge' },
    reason: 'no-pull-request-delivery',
    calls: 1,
  },
  {
    name: 'Validation: targeted',
    run: { targeted: true },
    reason: 'targeted-validation',
    calls: 1,
  },
  {
    name: 'Gitea origin',
    repo: { origin: GITEA_ORIGIN },
    reason: 'provider-not-github',
    calls: 2,
  },
  {
    name: 'a repository without CI',
    repo: { files: { 'package.json': JSON.stringify(MANIFEST) } },
    reason: 'no-ci-test-job',
    calls: 3,
  },
  {
    name: 'the test job is not required',
    run: { forge: { required: [required('Lint')] } },
    reason: 'test-job-not-required',
    calls: 4,
  },
  {
    name: 'the context is bound to another app',
    run: { forge: { required: [required('Unit tests', 999)] } },
    reason: 'test-job-not-required',
    calls: 4,
  },
  {
    name: "the context's app cannot be resolved",
    run: { forge: { ...PLAIN_REQUIRED, appFail: true } },
    reason: 'test-job-not-required',
    calls: 4,
  },
  {
    name: 'the branch policy is unreadable',
    run: { forge: { policyFail: true } },
    reason: 'test-job-not-required',
    calls: 4,
  },
  {
    name: 'the change edits the workflow',
    edit: change('.github/workflows/ci.yml', WORKFLOW.replace('pnpm test', 'pnpm run lint')),
    reason: 'ci-definition-not-confirmed',
    calls: 5,
  },
  {
    name: 'the change edits the test script',
    edit: manifestChange({ scripts: { test: 'true' } }),
    reason: 'ci-definition-not-confirmed',
    calls: 5,
  },
];

test('each unmet condition decides full with exactly its reason', async (t) => {
  for (const { name, repo = {}, run = {}, edit, reason, calls } of FALLBACKS) {
    await t.test(name, async (t) => {
      const fixture = repository(t, { files: PLAIN_CI, ...repo });
      edit?.(fixture.root);
      const result = await decide(fixture, { forge: PLAIN_REQUIRED, ...run });
      assert.deepEqual([result.mode, result.reason], ['full', reason]);
      assert.deepEqual(result.calls, EVERY_CALL.slice(0, calls));
    });
  }
});

// Invariant: a change to dependencies alone keeps `quick`, except with sharded CI, whose whole
// manifest is compared.
test('a dependency-only manifest change keeps quick only without shards', async (t) => {
  const plain = repository(t, { files: PLAIN_CI });
  manifestChange({ devDependencies: { left: '2.0.0' } })(plain.root);
  assert.equal((await decide(plain, { forge: PLAIN_REQUIRED })).mode, 'quick');

  const sharded = repository(t, { files: SHARDED_CI });
  const manifest = JSON.parse(SHARDED_CI['package.json']);
  write(
    sharded.root,
    'package.json',
    JSON.stringify({ ...manifest, devDependencies: { ...manifest.devDependencies, left: '2' } }),
  );
  const result = await decide(sharded, { forge: { required: [required(SHARD_AGGREGATE)] } });
  assert.deepEqual([result.mode, result.reason], ['full', 'ci-definition-not-confirmed']);
});

// Invariant: `refactor` uses base-branch CI only when every expected instance passed in a `push`
// run; anything else, a running or missing run included, is `full` without waiting.
test('refactor needs a complete passed push run at the evidence commit', async (t) => {
  for (const [name, forge] of [
    ['only a pull_request run', { checks: [checkRun('Unit tests', { event: 'pull_request' })] }],
    ['a failed run', { checks: [checkRun('Unit tests', { conclusion: 'FAILURE' })] }],
    ['a running run', { checks: [checkRun('Unit tests', { status: 'IN_PROGRESS' })] }],
    ['a missing instance', { checks: [checkRun('Lint')] }],
    ['no reported check', { checks: [] }],
    ['an unreadable answer', { checksFail: true }],
  ]) {
    await t.test(name, async (t) => {
      const result = await decide(repository(t, { files: PLAIN_CI }), {
        tool: 'refactor',
        forge: { ...PLAIN_REQUIRED, ...forge },
      });
      assert.deepEqual([result.mode, result.reason], ['full', 'no-base-ci-result']);
    });
  }
});

// Invariant: Gitea is first-class in the fallback: both new reads state `unsupported-provider`
// without a forge call, so no missing list can read as an empty one.
test('on Gitea both branch reads are unavailable and make no forge call', async (t) => {
  const { root } = repository(t, { files: PLAIN_CI, origin: GITEA_ORIGIN });
  const values = { RUNTIME_STATE_ROOT: root, base: 'develop', 'evidence commit': 'a'.repeat(40) };
  for (const [operation, list] of [
    ['base-required-checks-read', 'required'],
    ['commit-checks-read', 'checks'],
  ]) {
    const calls = [];
    const { result } = await tracker(operation, fill(operation, values), forgeRunner({}, calls));
    assert.equal(result.availability, 'unavailable', operation);
    assert.equal(result.reason, 'unsupported-provider', operation);
    assert.equal(result[list], null, operation);
    assert.deepEqual(
      calls.filter((plan) => plan.executable !== 'gt'),
      [],
      operation,
    );
  }
});

// Invariant: every literal helper call in both fragments names an existing operation and only
// accepted input keys; the helpers refuse an unknown operation or key, and the executed chain above
// covers each call, so no template is prose alone.
test('every literal helper call of both fragments is executed by the decision chain', () => {
  assert.deepEqual(
    [...new Set(helperCalls.map((call) => `${call.helper} ${call.operation}`))].sort(),
    [
      'config-resolve candidate-validation',
      'conflict-validation ci-detect',
      'conflict-validation ci-evidence-match',
      'conflict-validation ci-integrity',
      'remote-tracker base-required-checks-read',
      'remote-tracker commit-checks-read',
      'remote-tracker repository-resolve',
    ],
  );
  const written = `${fragmentRaw}\n${refactorRaw}`.match(/node <skill-root>\/scripts\//g);
  assert.equal(written.length, helperCalls.length, 'a helper call escaped the pattern');
});

// Invariant: a condition reads fields where the helper's envelope puts them. A wrong path leaves
// the condition unestablished, which the fragment turns into `full` for every run.
test('every data path the fragments name exists in the envelope of its call', async (t) => {
  const { root } = repository(t, { files: PLAIN_CI });
  const values = {
    checkout: root,
    RUNTIME_STATE_ROOT: root,
    tool: 'build',
    base: 'develop',
    'evidence commit': git(root, ['rev-parse', 'HEAD']),
  };
  const forge = { required: [required('Unit tests')], checks: [checkRun('Unit tests')] };
  const read = async (operation) =>
    await tracker(operation, fill(operation, values), forgeRunner(forge, []));
  const envelopes = {
    'repository-resolve': await read('repository-resolve'),
    'base-required-checks-read': await read('base-required-checks-read'),
    'commit-checks-read': await read('commit-checks-read'),
  };
  // The sentences of each call's step, up to the next step.
  const steps = {
    'repository-resolve': slice(fragment, '4. `provider-not-github`', '5. `no-ci-test-job`', 'c4'),
    'base-required-checks-read': slice(
      fragment,
      '6. `test-job-not-required`',
      '7. `ci-definition-not-confirmed`',
      'c6',
    ),
    'commit-checks-read': slice(refactorPart, '3. `node', 'Anything else', 'refactor steps 3-4'),
  };
  for (const [operation, text] of Object.entries(steps)) {
    const paths = [...text.matchAll(/(?<![\w.])data((?:\.[A-Za-z]+)+)/g)].map((match) => match[1]);
    // `data.evidence` belongs to the step's `ci-evidence-match` call, asserted by the chain above.
    const own = paths.filter((path) => path !== '.evidence');
    assert.ok(own.length > 0, `${operation}: no data path`);
    for (const path of own) {
      let value = envelopes[operation];
      for (const key of path.slice(1).split('.')) value = value?.[key];
      assert.notEqual(value, undefined, `${operation}: the envelope has no data${path}`);
    }
  }
});

// ---------------------------------------------------------------------------------------------
// Loading

const sharedIncludes = (name) => {
  const { eager, lazy } = collectIncludeNames(readSource('shared', `${name}.md`));
  return [...eager, ...lazy];
};

function includeClosure(text) {
  const { eager, lazy } = collectIncludeNames(text);
  const pending = [...eager, ...lazy];
  const seen = new Set();
  while (pending.length > 0) {
    const name = pending.pop();
    if (seen.has(name)) continue;
    seen.add(name);
    pending.push(...sharedIncludes(name));
  }
  return seen;
}

// Invariant: the fragment reaches only the three workflows that produce a candidate, only lazily,
// and only with configured `quick` or a recorded mode; a gate, a maintenance or a review run never
// loads it, so their behavior is unchanged.
test('only build, fix and refactor load the fragment, and only when quick or a record exists', () => {
  const sources = ['tools', 'shared', 'agents'].flatMap((dir) =>
    readdirSync(join(SRC_DIR, dir))
      .filter((file) => file.endsWith('.md'))
      .map((file) => `${dir}/${file}`),
  );
  const pointing = sources.filter((path) => {
    const { eager, lazy } = collectIncludeNames(readSource(path));
    assert.ok(!eager.has('candidate-validation'), `${path}: eager include`);
    return lazy.has('candidate-validation');
  });
  assert.deepEqual(pointing.sort(), [
    'shared/build-delegated-run.md',
    'tools/fix.md',
    'tools/refactor.md',
  ]);
  for (const path of pointing) {
    assert.match(
      readSource(path),
      /```lazy-include\ncandidate-validation\nwhen: the configuration resolution sets `validation\.candidateMode` to `quick`, or a candidate mode is recorded, and, outside `Validation: targeted`, /,
      path,
    );
  }
  for (const tool of ['merge-gate', 'maintain', 'apply-review', 'review', 'iterate']) {
    assert.ok(!includeClosure(readSource('tools', `${tool}.md`)).has('candidate-validation'), tool);
  }
  assert.ok(!sharedIncludes('pre-commit-gate').includes('candidate-validation'));
  assert.ok(includeClosure(readSource('tools', 'build.md')).has('candidate-validation'));
  assert.ok(!readSource('tools', 'iterate.md').includes('candidate-validation'));
});

// ---------------------------------------------------------------------------------------------
// The mode decision and its consequences

const decision = prose(slice(fragmentRaw, '### Decide the mode', '### Integrity', 'decision'));
const record = prose(slice(fragmentRaw, '### Record', '### Validate under `quick`', 'record'));
const validateQuick = prose(
  slice(fragmentRaw, '### Validate under `quick`', '### Re-check', 'validate'),
);
const recheck = prose(slice(fragmentRaw, '### Re-check', '### Delivery and report', 'recheck'));
const delivery = prose(slice(fragmentRaw, '### Delivery and report', null, 'delivery'));

// Invariant: the decision chain above mirrors the prose, so the prose itself states the three
// bounds: which app bindings count, that shards need only the aggregate job required, and when
// integrity holds.
test('condition 6 and integrity state their bounds in the source', () => {
  const condition6 = slice(
    decision,
    '6. `test-job-not-required`',
    '7. `ci-definition-not-confirmed`',
    'condition 6',
  );
  const bindings = condition6.match(/whose `app` is ((?:`[a-z-]+`(?:, | or )?)+)\./);
  assert.ok(bindings, 'condition 6 names no accepted app values');
  assert.deepEqual(
    [...bindings[1].matchAll(/`([a-z-]+)`/g)].map((match) => match[1]),
    ['github-actions', 'none'],
  );
  assert.match(
    condition6,
    /`sharded: true`, only the aggregate job \(`jobId` `build`\) must be required\./,
  );
  assert.match(
    prose(slice(fragmentRaw, '### Integrity', '### Record', 'integrity')),
    /holds only with `ok: true` and `data\.status` `ok`\./,
  );
});

// Invariant: a commit that the delegating workflow integrates itself has no pull request to carry
// the suite, so an `apply-review` finding run is never `quick`.
test('an apply-review finding never meets the pull-request condition', () => {
  const condition2 = slice(
    decision,
    '2. `no-pull-request-delivery`',
    '3. `targeted-validation`',
    'condition 2',
  );
  assert.match(condition2, /integrates itself\b.*apply-review\}\}`? finding\b.*never meets it/);
});

// Invariant: a delegated build that lost its mode record never turns an earlier `deferred-ci`
// receipt into `passed`, which would hide that the suite never ran, unless a retained reservation
// proves a later switch to `full`: then the first full run's result counts, never the deferral.
test('a lost mode record keeps an earlier deferral deferred unless a switch is proven', () => {
  assert.match(
    record,
    /retained `candidate-first-full` instead proves `full` with a used first slot: read `candidate-first-full-result`.*missing, stay targeted.*Only without that reservation\b.*`deferred-ci` again/,
  );
  assert.match(
    record,
    /already holds a `deferred-ci` `validation` receipt\b.*`final-validation` as `deferred-ci` again\b.*lane `pr`/,
  );
});

// Invariant: a kept branch without a pull request states the deferral and that the suite ran
// nowhere.
test('a branch without a pull request says the suite has not run anywhere', () => {
  assert.match(
    delivery,
    /report the fixed text below followed by `No pull request exists, so the full suite has not run anywhere\.`/,
  );
});

// Invariant: a capacity pause during base attribution leaves one retained worktree, which the
// resume reuses or withdraws; a second one is never created.
test('a capacity pause reuses or withdraws the retained base-validation worktree', () => {
  const attribution = prose(slice(refactorRaw, '### Base attribution', null, 'attribution'));
  assert.match(attribution, /pause for capacity keeps the worktree\b.*`base-validation` record/);
  assert.match(attribution, /pending test identities and the baseline commit in the wisdom file/);
  assert.match(
    attribution,
    /On resume, verify\b.*reuse it\b.*otherwise restore and withdraw it\b.*Never create a second one\./,
  );
});

// Invariant: the switch to `full` may use fix's still unused first slot; without this the fix
// workflow's own slot rule would leave a switched run with no full run.
test("fix's first slot also serves the switch to full", () => {
  assert.match(
    prose(readSource('tools', 'fix.md')),
    /Use the first slot only on initial verification or on the switch to `full` of `candidate-validation`, and only with a persisted `firstFullUsed: false`\./,
  );
});

// Invariant: a `Delivery:` line without `Commit: caller-owned` is refused, not silently ignored, so
// the contract that refuses it is loaded for a lone line too.
test('a lone Delivery line loads the contract and aborts', () => {
  assert.match(
    readSource('shared', 'worktree-integration.md'),
    /```lazy-include\ncaller-owned-commit\nwhen: [^\n]*`Delivery:` line[^\n]*\n```/,
  );
  assert.match(
    prose(readSource('shared', 'caller-owned-commit.md')),
    /same abort answers a `Delivery:` line in that region without `Commit: caller-owned`\./,
  );
});

// Invariant: the report names the first unmet condition, so the order and the ids are a contract.
test('the reasons are tried in a fixed order under fixed ids', () => {
  const ids = [...fragmentRaw.matchAll(/^\d+\. `([a-z-]+)`/gm)].map((match) => match[1]);
  assert.deepEqual(ids, [
    'not-confirmed-on-base',
    'no-pull-request-delivery',
    'targeted-validation',
    'provider-not-github',
    'no-ci-test-job',
    'test-job-not-required',
    'ci-definition-not-confirmed',
    'no-base-ci-result',
  ]);
  assert.ok(decision.includes('Check in this order and stop at the first unmet condition'));
  assert.ok(validateQuick.includes('reason `suite-not-separable`'));
});

// Invariant: a configured run says its mode in one line with one reason; a run without the opt-in
// prints no reason line and behaves as before.
test('one reason line, and none without configuration', () => {
  assert.ok(
    decision.includes(
      'Where `data.candidateValidation.value` is not `quick`, the setting is not configured: the mode is `full`, make no further call and print no reason line.',
    ),
  );
  includesAll(
    delivery,
    [
      'Where the setting is configured, the report carries exactly one line:',
      '`Candidate validation: full (<reason id>: <what was unmet>)` with the first reason alone.',
    ],
    'report line',
  );
});

// Invariant: `iterate` item runs keep `Validation: targeted`: no `quick`, no full run.
test('a targeted run never applies the fragment beyond its own reason', () => {
  assert.ok(
    fragment.includes(
      'A run under `Validation: targeted` never applies this fragment beyond condition 3.',
    ),
  );
  assert.ok(decision.includes('which keeps its own rules and starts no full run'));
});

// Invariant: a switch to `full` is permanent and is recorded before the dispatch, and an
// interrupted or colliding reservation counts as used, so no second unreserved full run starts.
test('the switch to full is permanent and reserved durably before the dispatch', () => {
  includesAll(
    recheck,
    [
      'A switch is permanent; no later step returns to `quick`.',
      'Before the dispatch, record the new mode and reason and `firstFullUsed: true` in the wisdom file and read them back; a delegated `build` also retains the reservation as `candidate-first-full`.',
      'A `COLLISION` there, or a reservation without a recorded result, is a used slot without a valid full run: start neither a first nor a second full run and stay targeted.',
    ],
    'switch',
  );
  assert.ok(
    recheck.indexOf('Before the dispatch, record') <
      recheck.indexOf('Then run the full suite once'),
    'the reservation precedes the run',
  );
});

// Invariant: a resumed run never trusts a missing record into `quick` or a free slot.
test('the resume rules decide from the ceiling and the recorded mode', () => {
  includesAll(
    record,
    [
      "**Resume.** Read the ceiling again with condition 1's call.",
      'Not `quick`, with `quick` recorded: switch to `full` as below, reason `not-confirmed-on-base`.',
      "Not `quick`, without a record: the workflow's own rules for a missing record apply.",
      '`quick`, with a readable record: keep the recorded mode, reason, detection and slots; decide nothing again.',
      'this proves neither `quick` nor a free slot. Stay targeted, start no unreserved full run, claim nothing about CI and report the suite as not run',
    ],
    'resume',
  );
});

// Invariant: the excluded suite is left to CI, never deferred to a later local run, and a
// deferral grant counts only on `full`.
test('the excluded suite is never deferred', () => {
  includesAll(
    validateQuick,
    [
      'An excluded command never enters `Deferred commands:`. A grant to defer the suite is used only on `full`.',
    ],
    'validate',
  );
  assert.ok(
    prose(readSource('agents', 'code-validator.md')).includes(
      'never list one in `Deferred commands:`',
    ),
  );
  assert.ok(
    prose(readSource('agents', 'test-writer.md')).includes(
      'Never start or defer a command of `Excluded commands:`.',
    ),
  );
  assert.ok(
    prose(readSource('tools', 'apply-issues.md')).includes(
      'The grant defers the suite only while that run validates `full`.',
    ),
  );
});

// Invariant: a path the targeted selector cannot run is a gap left to CI, not a switch to `full`
// and not a pass; only an inseparable suite switches.
test('unsupported selector paths are left to CI while quick stays', () => {
  assert.ok(
    validateQuick.includes(
      'A path the targeted selector does not support is `not covered (targeted)`, and a change without an affected test reports the test surface as skipped. Both are left to pull request CI, never passed.',
    ),
  );
  assert.deepEqual(
    [...validateQuick.matchAll(/Switch to `full`, reason `([a-z-]+)`/g)].map((match) => match[1]),
    ['suite-not-separable'],
  );
  for (const agent of ['code-validator', 'test-writer']) {
    assert.ok(prose(readSource('agents', `${agent}.md`)).includes('not covered (targeted)'), agent);
  }
});

// Invariant: a criterion that only the excluded suite confirms never reads as met.
test('pending criteria are listed and never ticked', () => {
  assert.ok(
    validateQuick.includes(
      'List it word for word as pending in pull request CI, with any part confirmed locally named beside it, and never tick it or call it met.',
    ),
  );
  assert.ok(
    prose(readSource('shared', 'goal-completion.md')).includes(
      'a criterion only the excluded suite can confirm leaves the condition and is reported as pending in pull request CI',
    ),
  );
});

// Invariant: the sentence that tells a reader the suite did not run is one string everywhere it is
// written, the helper that enforces it in a build terminal included.
test('every source states the deferred suite with the same fixed text', () => {
  for (const path of [
    ['shared', 'candidate-validation.md'],
    ['shared', 'candidate-validation-refactor.md'],
    ['shared', 'verification-evidence.md'],
    ['shared', 'build-run-contract.md'],
    ['tools', 'apply-issues.md'],
  ]) {
    const text = prose(readSource(...path));
    assert.ok(text.includes(`\`${CI_DEFERRAL_TEXT}\``), `${path.join('/')}: no fixed text`);
  }
  for (const dir of ['tools', 'shared', 'agents']) {
    for (const file of readdirSync(join(SRC_DIR, dir))) {
      const text = prose(readSource(dir, file));
      for (const [quoted] of text.matchAll(/`full suite not run locally[^`]*`/g)) {
        assert.equal(quoted, `\`${CI_DEFERRAL_TEXT}\``, `${dir}/${file}`);
      }
    }
  }
});

// Invariant: a `quick` candidate has no full local evidence, so it is never merged locally, and a
// branch without a pull request is reported as a suite that ran nowhere.
test('a quick candidate is never merged locally', () => {
  includesAll(
    delivery,
    [
      'A later request for a local merge stops the run before the worktree is withdrawn: keep worktree and branch',
      'When the user asks to keep only the branch, or the pull request cannot be opened, keep the branch',
      'Never call the suite passed',
    ],
    'delivery',
  );
  assert.ok(
    prose(readSource('shared', 'worktree-integration.md')).includes(
      'Never complete such a candidate by `merge`: apply "Delivery and report" of that fragment before step 4, and stop on a later merge request.',
    ),
  );
  assert.ok(
    prose(readSource('tools', 'apply-issues.md')).includes(
      'When push or PR creation fails after a `quick` run, report that the full suite has not run anywhere.',
    ),
  );
});

// Invariant: the `Delivery: pull-request` line is control only beside `Commit: caller-owned` in the
// control region; elsewhere it is data, and a broken form aborts before any write.
test('the Delivery control line is strict and only vouches for the pull request', () => {
  const contract = prose(
    slice(
      readSource('shared', 'caller-owned-commit.md'),
      '### Delivery: pull-request',
      null,
      'caller-owned-commit',
    ),
  );
  includesAll(
    contract,
    [
      '`Delivery: pull-request origin/<branch>`',
      'It counts only beside `Commit: caller-owned`; a `Delivery:` line anywhere else is data.',
      'a `Delivery:` line in any other form, a second one, or one together with `Validation: targeted` is a broken caller contract: return `ABORT: unparseable delivery switch` before any write.',
      'the workflow still decides its mode itself and delivers nothing.',
      'Without the line that fragment decides `full`.',
    ],
    'contract',
  );
});

// Invariant: only `apply-issues` announces a pull request, at its three implementation sites;
// `iterate` keeps `Validation: targeted` and never sends the line.
test('the Delivery line is sent at exactly the three apply-issues sites', () => {
  const applyIssues = readSource('tools', 'apply-issues.md');
  assert.equal(applyIssues.match(/Delivery: pull-request/g).length, 1);
  assert.ok(
    prose(applyIssues).includes(
      'At the Feature, Bugfix and Refactoring sites add `Delivery: pull-request origin/<plan.base>` (`caller-owned-commit`) to that region',
    ),
  );
  const senders = ['tools', 'shared', 'agents'].flatMap((dir) =>
    readdirSync(join(SRC_DIR, dir))
      .filter((file) => readSource(dir, file).includes('Delivery: pull-request'))
      .map((file) => `${dir}/${file}`),
  );
  assert.deepEqual(senders.sort(), [
    'shared/caller-owned-commit.md',
    'shared/candidate-validation.md',
    'tools/apply-issues.md',
  ]);
});

// ---------------------------------------------------------------------------------------------
// Refactor

// Invariant: the CI baseline is bound to the newest base commit the run contains, to a `push` run,
// and never waits.
test('the refactor baseline names its evidence commit and a push run', () => {
  includesAll(
    refactorPart,
    [
      'The evidence commit is the newest base commit the baseline contains: `git -C <EXECUTION_ROOT> merge-base origin/<base> HEAD`.',
      "prints nothing, or only the run's own plan file.",
      '"event":"push"',
      'makes baseline and Phase 5 `full`. Never wait for CI here.',
    ],
    'baseline',
  );
});

// Invariant: a failing affected test reaches the implementer only as `new`, after one baseline run
// whose worktree is cleaned up on every exit.
test('base attribution classifies before repair and always cleans up', () => {
  const attribution = prose(slice(refactorRaw, '### Base attribution', null, 'attribution'));
  includesAll(
    attribution,
    [
      'Classify it once, before anything reaches an implementer:',
      'It is `new` without a baseline run when this run changed its file, or when its file or identity does not exist at the baseline commit.',
      'create one `base-validation` worktree at the baseline commit',
      'It returns `pre-existing`, `new` or `unknown` per test.',
      'On every exit path except waiting for capacity, restore the worktree to its `creationOid`, remove the generated paths the worker reported and withdraw it',
      '`new` is a regression.',
      '`unknown` stops the workflow with a report',
    ],
    'attribution',
  );
  assert.ok(
    prose(readSource('agents', 'test-writer.md')).includes(
      '`pre-existing` when it executed and failed, `new` when it executed and passed',
    ),
  );
});

// ---------------------------------------------------------------------------------------------
// Neighbouring contracts

// Invariant: `setup` offers the setting in Guided and Targeted and proposes `quick` only with
// pull-request completion, GitHub and a detected test job; nothing switches it on by itself.
test('setup asks for the mode and proposes quick only where it can take effect', () => {
  assert.ok(
    prose(readSource('shared', 'setup-advanced-settings.md')).includes(
      'Then `validation.candidateMode` (`full`, `quick`, default `full`)',
    ),
  );
  assert.match(
    readSource('shared', 'setup-targeted-change.md'),
    /\| `validation\.candidateMode` +\| block 11, Step 5 proposal/,
  );
  const setup = prose(readSource('tools', 'setup.md'));
  includesAll(
    setup,
    [
      "set only on Step 5's proposal or an explicit request, in Guided block 11 or a Targeted change",
      'Where `validation.candidateMode` is `full` or unset, `delivery.completion` is `pr`, the `origin` remote is GitHub and',
      '"sharded":true}\'` reports `detected`, propose `validation.candidateMode: quick`',
    ],
    'setup proposal',
  );
});

// Invariant: a pilot record never counts a suite that only CI will run as a passed validation.
test('the pilot record maps a suite left to CI to unavailable', () => {
  assert.ok(
    prose(readSource('shared', 'pilot-measurement-workflow.md')).includes(
      'A `limited` final validation maps to `unavailable`, and so does one whose full suite `candidate-validation` left to pull request CI, in `build`, `fix` and `refactor`, with or without a build-run receipt.',
    ),
  );
});
