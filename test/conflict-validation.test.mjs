import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

import {
  CONFLICT_VALIDATION_OPERATIONS,
  EVIDENCE_MISMATCHES,
  EVIDENCE_NOT_YET_REASONS,
  EVIDENCE_REASONS,
  INDEX_TREE,
  QUICK_MARKER_FAILURES,
  YamlSubsetError,
  evaluateWorkflow,
  executeOperation,
  hasQuickMarker,
  manifestTestCommands,
  matchEvidence,
  parseWorkflowYaml,
} from '../src/scripts/conflict-validation-core.mjs';
import { createProcessRunner } from '../src/scripts/config-resolve-core.mjs';
import { main } from '../src/scripts/conflict-validation.mjs';

const ROOT = new URL('../', import.meta.url);
const CLI = fileURLToPath(new URL('../src/scripts/conflict-validation.mjs', import.meta.url));
const GIT_ENV = {
  ...process.env,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_OPTIONAL_LOCKS: '0',
  GIT_AUTHOR_NAME: 'Effective Flow Test',
  GIT_AUTHOR_EMAIL: 'effective-flow@example.invalid',
  GIT_COMMITTER_NAME: 'Effective Flow Test',
  GIT_COMMITTER_EMAIL: 'effective-flow@example.invalid',
};
const HEAD_SHA = 'a'.repeat(40);
const PNPM_MANIFEST = JSON.stringify({ scripts: { test: 'node --test' } });
const PNPM_COMMANDS = manifestTestCommands({ 'package.json': PNPM_MANIFEST });

// ---------------------------------------------------------------------------------------------
// Fixtures

function git(root, ...args) {
  const result = spawnSync('git', ['-C', root, ...args], { env: GIT_ENV, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  return result.stdout.trim();
}

function write(root, relative, content) {
  mkdirSync(dirname(join(root, relative)), { recursive: true });
  writeFileSync(join(root, relative), content);
}

// A repository whose `main` commit holds `files` (and `links`, relative path → symlink target), with
// `origin/main` pointing at it as merge-gate's base fetch leaves it.
function baseRepository(t, files, links = {}) {
  const directory = realpathSync(
    mkdtempSync(join(tmpdir(), 'effective-flow-conflict-validation-')),
  );
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const root = join(directory, 'main');
  mkdirSync(root, { recursive: true });
  git(root, 'init', '--quiet', '--initial-branch=main');
  write(root, 'tracked.txt', 'tracked\n');
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  for (const [relative, target] of Object.entries(links)) {
    mkdirSync(dirname(join(root, relative)), { recursive: true });
    symlinkSync(target, join(root, relative));
  }
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'base');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  return root;
}

// Commits `files` on a new head branch and returns that commit's id; `origin/main` stays put.
function headCommit(root, files, branch = 'feature') {
  git(root, 'checkout', '--quiet', '-b', branch);
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', 'head');
  return git(root, 'rev-parse', 'HEAD');
}

const deps = () => ({ runner: createProcessRunner(), env: process.env });

async function operation(name, input) {
  const envelope = await executeOperation(name, input, deps());
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  assert.equal(envelope.operation, name);
  return envelope.data;
}

// A minimal workflow with one test job; `parts` replaces whole sections by name.
function workflow(parts = {}) {
  const on = parts.on ?? 'on:\n  pull_request:\n';
  const job =
    parts.job ??
    [
      '  test:',
      '    name: Unit tests',
      '    runs-on: ubuntu-latest',
      ...(parts.jobExtra ?? []),
      '    steps:',
      '      - uses: actions/checkout@0123456789abcdef0123456789abcdef01234567 # v7',
      ...(parts.steps ?? ['      - run: pnpm test']),
    ].join('\n');
  return `name: CI\n${parts.top ?? ''}${on}jobs:\n${job}\n`;
}

function evaluate(text, { commands = PNPM_COMMANDS, base = 'main' } = {}) {
  return evaluateWorkflow('.github/workflows/ci.yml', text, { commands, base });
}

function jobOf(result, jobId = 'test') {
  return result.jobs.find((job) => job.jobId === jobId);
}

function assertUndetected(text, reason, options) {
  const result = evaluate(text, options);
  assert.notEqual(result.status, 'detected', `expected ${reason}, got detected`);
  const reasons = [...result.reasons, ...result.jobs.flatMap((job) => job.reasons)];
  assert.ok(reasons.includes(reason), `expected ${reason} in ${JSON.stringify(reasons)}`);
  return result;
}

// ---------------------------------------------------------------------------------------------
// YAML subset

test('parse: the declared subset reads mappings, sequences, scalars, flow sequences and literal blocks', () => {
  const document = parseWorkflowYaml(
    [
      '---',
      '# leading comment',
      'name: "Quoted \\"name\\""',
      "single: 'it''s'",
      'plain: a b # trailing comment',
      'empty:',
      'flow: [main, "release", \'x\']',
      'list:',
      '- one',
      '- key: value',
      '  other: 2',
      'nested:',
      '  - - inner',
      'clip: |',
      '  line one',
      '',
      '  line two',
      'strip: |-',
      '  kept',
      'keep: |+',
      '  kept',
      '',
      'url: https://example.invalid/a:b',
    ].join('\n'),
  );
  assert.equal(document.get('name'), 'Quoted "name"');
  assert.equal(document.get('single'), "it's");
  assert.equal(document.get('plain'), 'a b');
  assert.equal(document.get('empty'), null);
  assert.deepEqual(document.get('flow'), ['main', 'release', 'x']);
  const list = document.get('list');
  assert.equal(list[0], 'one');
  assert.deepEqual(
    [...list[1].entries()],
    [
      ['key', 'value'],
      ['other', '2'],
    ],
  );
  assert.deepEqual(document.get('nested'), [['inner']]);
  assert.equal(document.get('clip'), 'line one\n\nline two\n');
  assert.equal(document.get('strip'), 'kept');
  assert.equal(document.get('keep'), 'kept\n\n');
  assert.equal(document.get('url'), 'https://example.invalid/a:b');
});

// Each construct outside the declared subset makes the file unparsable, which is never evidence.
const UNSUPPORTED = [
  ['anchor', 'on:\n  pull_request: &trigger\n    types: [synchronize]\n'],
  ['alias', 'on: *trigger\n'],
  ['tag', 'on: !!str pull_request\n'],
  ['flow-mapping', 'on: {pull_request: null}\n'],
  ['nested-flow-collection', 'on: [[pull_request]]\n'],
  ['flow-mapping', 'on: [pull_request: x]\n'],
  ['multiline-flow-sequence', 'on: [pull_request,\n  push]\n'],
  ['folded-block-scalar', 'note: >\n  folded\n'],
  ['block-indentation-indicator', 'note: |2\n    indented\n'],
  ['multiple-documents', 'on: pull_request\n---\non: push\n'],
  ['multiline-scalar', 'on: pull\n  _request\n'],
  ['multiline-quoted-scalar', 'name: "open\n  close"\n'],
  ['tab-indentation', 'on:\n\tpull_request:\n'],
  ['duplicate-key', 'on: push\non: pull_request\n'],
  ['merge-key', 'base:\n  a: b\nderived:\n  <<: x\n'],
  ['directive', '%YAML 1.2\non: pull_request\n'],
  ['complex-key', 'on:\n  ? pull_request\n'],
];

for (const [reason, text] of UNSUPPORTED) {
  test(`parse: ${reason} is outside the subset and makes the workflow unparsable`, () => {
    assert.throws(
      () => parseWorkflowYaml(text),
      (error) => {
        assert.ok(error instanceof YamlSubsetError);
        assert.equal(error.reason, reason);
        return true;
      },
    );
    const result = evaluate(text);
    assert.equal(result.status, 'unparsable');
    assert.deepEqual(result.reasons, ['unparsable']);
    assert.equal(result.unparsable.reason, reason);
  });
}

// ---------------------------------------------------------------------------------------------
// Manifest test commands

test('manifest: each manifest declares its bare test command with a normalized identity', () => {
  const pnpm = PNPM_COMMANDS.find((command) => command.normalized === 'pnpm test');
  assert.deepEqual(pnpm.forms, ['pnpm test', 'pnpm run test']);
  assert.deepEqual(
    PNPM_COMMANDS.map((command) => command.normalized),
    ['npm test', 'pnpm test', 'yarn test', 'bun run test'],
  );
  const others = manifestTestCommands({
    'Cargo.toml': '[package]\n',
    'go.mod': 'module x\n',
    'pyproject.toml': '[project]\n',
    Makefile: 'build:\n\tcc x.c\ntest: build\n\t./x\n',
  });
  assert.deepEqual(
    others.map((command) => command.normalized),
    ['cargo test', 'go test', 'pytest', 'make test'],
  );
  assert.deepEqual(manifestTestCommands({ Makefile: 'test := value\nbuild:\n' }), []);
  assert.deepEqual(manifestTestCommands({ 'package.json': '{"scripts":{"build":"x"}}' }), []);
  assert.deepEqual(manifestTestCommands({ 'package.json': 'not json' }), []);
});

test('detect: `pnpm run test` and `pnpm test` are one script; `bun test` is not the script', () => {
  const run = evaluate(workflow({ steps: ['      - run: pnpm run test'] }));
  assert.equal(run.status, 'detected');
  assert.equal(jobOf(run).step.normalizedCommand, 'pnpm test');
  assertUndetected(workflow({ steps: ['      - run: bun test'] }), 'no-test-step');
  for (const command of ['cargo test', 'go test', 'pytest', 'make test']) {
    const commands = manifestTestCommands({
      'Cargo.toml': '',
      'go.mod': '',
      'pytest.ini': '',
      Makefile: 'test:\n\ttrue\n',
    });
    const result = evaluate(workflow({ steps: [`      - run: ${command}`] }), { commands });
    assert.equal(result.status, 'detected', command);
    assert.equal(jobOf(result).step.normalizedCommand, command);
  }
});

test('detect: without a manifest test command nothing is detected', () => {
  assertUndetected(workflow(), 'no-test-step', { commands: [] });
});

// ---------------------------------------------------------------------------------------------
// Detection conditions

// Invariant: this repository's own CI is not recognized by the quick detector, so it falls back to
// full validation. The test pins the exact per-job reasons, so a change that makes any job
// detectable, or undetected for a different reason, is a deliberate decision. The sharded
// `unit-tests` job carries a templated matrix name and runs `pnpm test:shard`, which is not the
// manifest's `test` script, so it has no test step; the YAML subset reads the matrix values as
// strings, so `dynamic-matrix` does not fire. The `checks` job runs the build checks and no test
// step. The required `build` job gates on both under `if: always()` and runs no suite itself. The
// `step-before-test` path stays covered by the synthetic cases below.
test("detect: this repository's own ci.yml jobs are undetected, so it falls back to full validation", () => {
  const text = readFileSync(new URL('.github/workflows/ci.yml', ROOT), 'utf8');
  const files = { 'package.json': readFileSync(new URL('package.json', ROOT), 'utf8') };
  const result = evaluateWorkflow('.github/workflows/ci.yml', text, {
    commands: manifestTestCommands(files),
    base: 'develop',
  });
  assert.equal(result.status, 'undetected', JSON.stringify(result));
  const shards = jobOf(result, 'unit-tests');
  assert.equal(shards.status, 'undetected');
  assert.deepEqual(shards.reasons, ['templated-name', 'no-test-step']);
  assert.equal(shards.step, null);
  assert.deepEqual(shards.expectedInstances, []);
  const checks = jobOf(result, 'checks');
  assert.equal(checks.jobName, 'Build checks');
  assert.equal(checks.status, 'undetected');
  assert.deepEqual(checks.reasons, ['no-test-step']);
  assert.equal(checks.step, null);
  assert.deepEqual(checks.expectedInstances, []);
  const build = jobOf(result, 'build');
  assert.equal(build.jobName, 'Format, test and build');
  assert.equal(build.status, 'undetected');
  assert.deepEqual(build.reasons, ['job-condition', 'no-test-step']);
  assert.equal(build.step, null);
  assert.deepEqual(build.expectedInstances, []);
  assert.equal(jobOf(result, 'shellcheck').status, 'undetected');
});

test('detect: the minimal workflow is detected with its single expected instance', () => {
  const result = evaluate(workflow());
  assert.equal(result.status, 'detected');
  assert.deepEqual(result.trigger, {
    event: 'pull_request',
    base: 'main',
    triggers: true,
    reasons: [],
  });
  assert.deepEqual(jobOf(result).expectedInstances, ['Unit tests']);
  assert.equal(jobOf(result).step.index, 1);
});

test('detect: a job without a name is expected under its job id', () => {
  const job = [
    '  unit:',
    '    runs-on: ubuntu-latest',
    '    steps:',
    '      - uses: actions/checkout@v4',
    '      - run: pnpm test',
  ];
  const result = evaluate(workflow({ job: job.join('\n') }));
  assert.deepEqual(jobOf(result, 'unit').expectedInstances, ['unit']);
});

test('detect: the trigger must be pull_request without paths filters', () => {
  assert.equal(evaluate(workflow({ on: 'on: pull_request\n' })).status, 'detected');
  assert.equal(evaluate(workflow({ on: 'on: [push, pull_request]\n' })).status, 'detected');
  assertUndetected(workflow({ on: 'on:\n  push:\n' }), 'no-pull-request-trigger');
  assertUndetected(workflow({ on: 'on: pull_request_target\n' }), 'no-pull-request-trigger');
  assertUndetected(workflow({ on: '' }), 'no-pull-request-trigger');
  assertUndetected(workflow({ on: 'on:\n  pull_request:\n    paths: [src/**]\n' }), 'paths-filter');
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    paths-ignore:\n      - docs/**\n' }),
    'paths-filter',
  );
});

test('detect: a branches filter must be an exact literal list that includes the base', () => {
  assert.equal(
    evaluate(workflow({ on: 'on:\n  pull_request:\n    branches: [main, develop]\n' })).status,
    'detected',
  );
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    branches: [develop]\n' }),
    'base-not-in-branches',
  );
  assertUndetected(
    workflow({ on: "on:\n  pull_request:\n    branches: ['ma*']\n" }),
    'branches-filter',
  );
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    branches-ignore: [main]\n' }),
    'base-in-branches-ignore',
  );
  assert.equal(
    evaluate(workflow({ on: 'on:\n  pull_request:\n    branches-ignore: [gh-pages]\n' })).status,
    'detected',
  );
  assertUndetected(
    workflow({ on: "on:\n  pull_request:\n    branches-ignore: ['release/**']\n" }),
    'branches-filter',
  );
});

test('detect: types must include synchronize when present', () => {
  assert.equal(
    evaluate(workflow({ on: 'on:\n  pull_request:\n    types: [opened, synchronize]\n' })).status,
    'detected',
  );
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    types: [opened]\n' }),
    'types-without-synchronize',
  );
});

test('detect: the test step must be exactly the bare invocation', () => {
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test --coverage'] }),
    'test-command-not-bare',
  );
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test | tee log'] }),
    'test-command-not-bare',
  );
  assertUndetected(
    workflow({ steps: ['      - run: pnpm install && pnpm test'] }),
    'test-command-not-bare',
  );
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test || true'] }),
    'test-command-not-bare',
  );
  assertUndetected(
    workflow({ steps: ['      - run: |', '          pnpm install', '          pnpm test'] }),
    'test-command-not-bare',
  );
  const literal = evaluate(workflow({ steps: ['      - run: |', '          pnpm test'] }));
  assert.equal(literal.status, 'detected');
});

test('detect: a shell other than bash on the step, job or workflow defaults is excluded', () => {
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test', '        shell: sh'] }),
    'shell-override',
  );
  assert.equal(
    evaluate(workflow({ steps: ['      - run: pnpm test', '        shell: bash'] })).status,
    'detected',
  );
  assertUndetected(
    workflow({ jobExtra: ['    defaults:', '      run:', '        shell: pwsh'] }),
    'shell-override',
  );
  assertUndetected(workflow({ top: 'defaults:\n  run:\n    shell: sh\n' }), 'shell-override');
});

test('detect: a condition or continue-on-error on the step or its job is excluded', () => {
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test', "        if: github.actor != 'bot'"] }),
    'step-condition',
  );
  assertUndetected(workflow({ jobExtra: ['    if: always()'] }), 'job-condition');
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test', '        continue-on-error: true'] }),
    'continue-on-error',
  );
  assertUndetected(workflow({ jobExtra: ['    continue-on-error: true'] }), 'continue-on-error');
});

test("detect: the working directory must be the manifest's directory", () => {
  assertUndetected(
    workflow({ steps: ['      - run: pnpm test', '        working-directory: packages/app'] }),
    'working-directory-mismatch',
  );
  assert.equal(
    evaluate(workflow({ steps: ['      - run: pnpm test', '        working-directory: ./'] }))
      .status,
    'detected',
  );
  assertUndetected(
    workflow({ jobExtra: ['    defaults:', '      run:', '        working-directory: app'] }),
    'working-directory-mismatch',
  );
  assertUndetected(
    workflow({ top: 'defaults:\n  run:\n    working-directory: app\n' }),
    'working-directory-mismatch',
  );
});

test('detect: a literal matrix yields its complete static instance set', () => {
  const result = evaluate(
    workflow({
      jobExtra: [
        '    strategy:',
        '      matrix:',
        '        node: [22, 24]',
        '        os:',
        '          - ubuntu-latest',
        '          - macos-latest',
      ],
    }),
  );
  assert.equal(result.status, 'detected');
  assert.deepEqual(jobOf(result).expectedInstances, [
    'Unit tests (22, ubuntu-latest)',
    'Unit tests (22, macos-latest)',
    'Unit tests (24, ubuntu-latest)',
    'Unit tests (24, macos-latest)',
  ]);
});

// Invariant: a trigger or matrix the static reading cannot bound is never detected, so an
// unrecognized filter, a path exclusion, contradictory branch filters and an oversized matrix
// cannot yield an expected instance set that CI evidence would later be matched against.
test('detect: path exclusions, unknown trigger filters, mixed branch filters and oversized matrices are excluded', () => {
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    paths-ignore: [docs/**]\n' }),
    'paths-filter',
  );
  assertUndetected(
    workflow({ on: 'on:\n  pull_request:\n    labels: [ready]\n' }),
    'unknown-trigger-filter',
  );
  assertUndetected(
    workflow({
      on: 'on:\n  pull_request:\n    branches: [main]\n    branches-ignore: [gh-pages]\n',
    }),
    'branches-filter',
  );
  const axis = (name, count) =>
    `        ${name}: [${Array.from({ length: count }, (_, index) => `v${index}`).join(', ')}]`;
  assertUndetected(
    workflow({
      jobExtra: ['    strategy:', '      matrix:', axis('a', 17), axis('b', 17)],
    }),
    'matrix-too-large',
  );
});

test('detect: a matrix that is not statically enumerable is excluded', () => {
  const matrix = (lines) => workflow({ jobExtra: ['    strategy:', '      matrix:', ...lines] });
  assertUndetected(
    matrix(['        node: [22]', '        include:', '          - node: 24']),
    'matrix-include-exclude',
  );
  assertUndetected(
    matrix(['        node: [22, 24]', '        exclude:', '          - node: 22']),
    'matrix-include-exclude',
  );
  assertUndetected(
    workflow({
      jobExtra: ['    strategy:', '      matrix: ${{ fromJSON(needs.plan.outputs.m) }}'],
    }),
    'dynamic-matrix',
  );
  assertUndetected(matrix(['        node: ${{ fromJSON(vars.NODES) }}']), 'dynamic-matrix');
  assertUndetected(matrix(['        node: []']), 'empty-matrix');
});

test('detect: a templated job name is excluded', () => {
  const job = [
    '  test:',
    '    name: Unit tests ${{ matrix.node }}',
    '    runs-on: ubuntu-latest',
    '    strategy:',
    '      matrix:',
    '        node: [22]',
    '    steps:',
    '      - run: pnpm test',
  ];
  assertUndetected(workflow({ job: job.join('\n') }), 'templated-name');
});

test('detect: a test only inside a reusable workflow or composite action is excluded', () => {
  assertUndetected(
    workflow({ job: '  test:\n    uses: ./.github/workflows/test.yml' }),
    'reusable-workflow',
  );
  assertUndetected(
    workflow({ steps: ['      - uses: ./.github/actions/test'] }),
    'test-in-local-action',
  );
});

// Invariant: evidence matches a check run by workflow path and name, never by job id, so a test job
// stays detected only when no other job of its workflow, and no second instance of its own matrix,
// can report under one of its expected instance names; a job whose name or instance set is not
// statically known counts as reporting under every name it could take. Otherwise another job's
// green run could satisfy a test instance that has not registered yet.
test('detect: a test job whose check-run name another job of the workflow can report is excluded', () => {
  const TEST_JOB = workflow().split('jobs:\n')[1].trimEnd();
  const withJob = (...lines) => workflow({ job: [TEST_JOB, ...lines].join('\n') });
  const other = (id, extra, steps = ['      - run: pnpm lint']) => [
    `  ${id}:`,
    ...extra,
    '    runs-on: ubuntu-latest',
    '    steps:',
    ...steps,
  ];
  const collided = (text, jobId = 'test') => {
    const job = jobOf(assertUndetected(text, 'name-collision'), jobId);
    assert.equal(job.status, 'undetected');
    assert.deepEqual(job.reasons, ['name-collision']);
    assert.deepEqual(job.expectedInstances, []);
  };

  collided(withJob(...other('lint', ['    name: Unit tests'])));
  collided(withJob(...other('lint', ['    name: " unit  TESTS"'])));
  const twin = withJob(
    ...other(
      'again',
      ['    name: Unit tests'],
      ['      - uses: actions/checkout@v4', '      - run: pnpm test'],
    ),
  );
  collided(twin);
  collided(twin, 'again');

  const matrixJob = (values) =>
    workflow({ jobExtra: ['    strategy:', '      matrix:', `        node: [${values}]`] });
  collided(matrixJob('22, 22'));
  collided(
    `${matrixJob('22, 24').trimEnd()}\n${other('plain', ['    name: Unit tests (24)']).join('\n')}\n`,
  );

  collided(withJob(...other('lint', ['    name: Lint ${{ github.event_name }}'])));
  collided(withJob('  broken: 7'));
  const dynamic = (name) =>
    other('lint', [`    name: ${name}`, '    strategy:', '      matrix: ${{ fromJSON(vars.M) }}']);
  collided(withJob(...dynamic('Unit tests')));
  collided(withJob(`  deploy:\n    name: Unit tests\n    uses: ./.github/workflows/test.yml`));
  collided(
    `${matrixJob('22').trimEnd()}\n  deploy:\n    name: Unit tests\n    uses: ./.github/workflows/test.yml\n`,
  );

  for (const text of [
    withJob(...other('lint', ['    name: Lint'])),
    withJob(...other('lint', ['    name: Unit tests lint'])),
    withJob(...dynamic('Lint')),
    withJob('  deploy:\n    name: Deploy\n    uses: ./.github/workflows/deploy.yml'),
  ]) {
    const result = evaluate(text);
    assert.equal(result.status, 'detected', JSON.stringify(result));
    assert.deepEqual(jobOf(result).expectedInstances, ['Unit tests']);
  }
});

// Invariant: a check run's head SHA names the pull request, not the tree its job tested, so a test
// step counts only after exactly one unconditional checkout of the default pull request ref into
// the workspace; a job that tests another ref, repository or directory never yields evidence for a
// conflict commit it did not test.
test('detect: the test step must run on the single default checkout of the pull request', () => {
  const checkout = (inputs) =>
    workflow({
      steps: [
        '        with:',
        ...inputs.map((line) => `          ${line}`),
        '      - run: pnpm test',
      ],
    });
  assertUndetected(checkout(['ref: develop']), 'checkout-ref');
  assertUndetected(checkout(['ref: ${{ github.event.pull_request.head.sha }}']), 'checkout-ref');
  assertUndetected(checkout(['repository: other/project']), 'checkout-repository');
  assertUndetected(checkout(['path: other']), 'checkout-path');
  assertUndetected(checkout(['path: ${{ matrix.dir }}']), 'checkout-path');
  assertUndetected(checkout(['sparse-checkout: src']), 'unknown-checkout-input');
  assertUndetected(
    workflow({ steps: ['        with: develop', '      - run: pnpm test'] }),
    'invalid-checkout-inputs',
  );
  assert.equal(evaluate(checkout(['path: .'])).status, 'detected');
  assert.equal(
    evaluate(checkout(['fetch-depth: 0', 'token: ${{ secrets.CI_TOKEN }}', 'submodules: true']))
      .status,
    'detected',
  );

  const job = (steps) =>
    workflow({ job: ['  test:', '    runs-on: ubuntu-latest', '    steps:', ...steps].join('\n') });
  const CHECKOUT = '      - uses: actions/checkout@v4';
  assertUndetected(job(['      - run: pnpm test']), 'no-checkout');
  assertUndetected(job(['      - run: pnpm test', CHECKOUT]), 'no-checkout');
  assertUndetected(job([CHECKOUT, CHECKOUT, '      - run: pnpm test']), 'multiple-checkouts');
  assertUndetected(
    job([CHECKOUT, '        if: always()', '      - run: pnpm test']),
    'step-condition',
  );
  assertUndetected(
    job([CHECKOUT, '        continue-on-error: true', '      - run: pnpm test']),
    'continue-on-error',
  );
  assertUndetected(
    job([CHECKOUT, '        env:', '          GIT_DIR: other', '      - run: pnpm test']),
    'action-before-test',
  );
  assert.equal(
    evaluate(job([CHECKOUT, '      - run: pnpm test', '      - run: git status'])).status,
    'detected',
  );
  // The first test run precedes the checkout, and to the second it is a pre-test step off the
  // allowlist, so neither counts.
  assertUndetected(
    job(['      - run: pnpm test', CHECKOUT, '      - run: pnpm test']),
    'no-checkout',
  );
  assertUndetected(
    job([CHECKOUT, '      - run: pnpm test', '        if: always()', '      - run: pnpm test']),
    'step-condition',
  );
});

// Invariant: a pre-test step counts only when it is on the explicit allowlist of steps proven to
// leave the checked-out tree unchanged — the checkout, `actions/setup-node`, `pnpm/action-setup`
// without an install, `actions/cache` and `actions/cache/restore` on known package-manager cache
// directories, and the test manager's frozen-lockfile install with lifecycle scripts disabled.
// `ci-integrity` proves the compared text unchanged, not what a step runs, so anything else may
// replace the tested tree while every compared file stays unchanged and leaves the job on full
// validation.
test('detect: only allowlisted pre-test steps keep a job detected', () => {
  const CHECKOUT = '      - uses: actions/checkout@v4';
  const job = (...steps) =>
    workflow({
      job: ['  test:', '    runs-on: ubuntu-latest', '    steps:', CHECKOUT, ...steps].join('\n'),
    });
  const npmCommands = manifestTestCommands({ 'package.json': PNPM_MANIFEST }).filter(
    ({ normalized }) => normalized === 'npm test',
  );
  const detected = (text, options) =>
    assert.equal(evaluate(text, options).status, 'detected', text);

  // (a) One detected case per allowlist entry.
  detected(job('      - uses: actions/setup-node@v4', '      - run: pnpm test'));
  detected(
    job(
      '      - uses: actions/setup-node@v4',
      '        with:',
      '          node-version: 24',
      '          cache: pnpm',
      '      - run: pnpm test',
    ),
  );
  detected(job('      - uses: pnpm/action-setup@v4', '      - run: pnpm test'));
  detected(
    job(
      '      - uses: pnpm/action-setup@v4',
      '        with:',
      '          version: 10',
      '          run_install: false',
      '      - run: pnpm test',
    ),
  );
  detected(
    job(
      '      - uses: actions/cache@v4',
      '        with:',
      '          path: ~/.npm',
      '          key: npm-cache',
      '      - run: pnpm test',
    ),
  );
  detected(
    job(
      '      - uses: actions/cache/restore@v4',
      '        with:',
      '          path: |',
      '            ~/.cache/pnpm',
      '            ~/.local/share/pnpm/store',
      '          key: pnpm-store',
      '      - run: pnpm test',
    ),
  );
  detected(
    job(
      '      - uses: actions/cache@v4',
      '        with:',
      '          path: |',
      '            ~/.pnpm-store',
      '            ~/.npm/_cacache',
      '            ~/.bun/install/cache/',
      '          key: k',
      '      - run: pnpm test',
    ),
  );
  detected(
    job(
      '      - name: Install',
      '        run: pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
      '        working-directory: .',
      '      - run: pnpm test',
    ),
  );
  detected(job('      - run: npm ci --ignore-scripts', '      - run: npm test'), {
    commands: npmCommands,
  });

  // (b) Repository code, file operations, package scripts, Git and every unlisted command.
  const run = (line, test = 'pnpm test') => job(`      - run: ${line}`, `      - run: ${test}`);
  for (const line of [
    'cp package.ci.json package.json',
    'cargo run --bin setup',
    'go run .',
    'node scripts/setup.mjs',
    'bash scripts/setup.sh',
    'sed -i s/a/b/ package.json',
    'echo x > package.json',
    'git checkout origin/develop',
    "bash -c 'git checkout origin/develop'",
    'gh pr checkout 1',
    'pnpm agent:check',
    'pnpm run setup',
    'make setup',
    'npx some-tool',
    'echo setup',
    'pnpm install',
    'pnpm install --frozen-lockfile',
    'pnpm install --frozen-lockfile --ignore-scripts',
    'pnpm install --ignore-scripts --ignore-pnpmfile',
    'pnpm install --frozen-lockfile --ignore-scripts=true --ignore-pnpmfile',
    'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile --filter app',
    'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile && git pull',
    '|\n          pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile\n          git pull',
    'npm ci --ignore-scripts',
  ]) {
    assertUndetected(run(line), 'step-before-test');
  }
  for (const line of [
    'npm ci',
    'npm install --ignore-scripts',
    'npm ci --ignore-scripts=false',
    'npm ci --ignore-scripts --no-ignore-scripts',
    'npm ci --ignore-scripts ${{ inputs.extra }}',
    'pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
  ]) {
    assertUndetected(run(line, 'npm test'), 'step-before-test', { commands: npmCommands });
  }
  for (const [key, value] of [
    ['env', '\n          NODE_OPTIONS: --require ./setup.js'],
    ['if', ' always()'],
    ['continue-on-error', ' true'],
    ['working-directory', ' sub'],
    ['shell', ' sh'],
  ]) {
    assertUndetected(
      job(
        '      - run: pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
        `        ${key}:${value}`,
        '      - run: pnpm test',
      ),
      'step-before-test',
    );
  }
  // Yarn, cargo, go, pytest and make test steps have no allowed install.
  const yarnCommands = manifestTestCommands({ 'package.json': PNPM_MANIFEST }).filter(
    ({ normalized }) => normalized === 'yarn test',
  );
  assertUndetected(
    run('yarn install --frozen-lockfile --ignore-scripts', 'yarn test'),
    'step-before-test',
    { commands: yarnCommands },
  );
  assertUndetected(run('cargo fetch', 'cargo test'), 'step-before-test', {
    commands: manifestTestCommands({ 'Cargo.toml': '' }),
  });

  // (c) Every unlisted action, and a listed one with an install, a workspace path, an unlisted
  // input, an expression or a step key beyond the allowlist.
  const uses = (action, ...lines) =>
    job(`      - uses: ${action}`, ...lines, '      - run: pnpm test');
  for (const text of [
    uses('./.github/actions/setup'),
    uses('docker://alpine/git:latest'),
    uses('some/checkout-action@v1'),
    uses('actions/setup-python@v5'),
    uses('actions/setup-node/sub@v4'),
    uses('actions/cache/save@v4', '        with:', '          path: ~/.npm', '          key: k'),
    uses('pnpm/action-setup@v4', '        with:', '          run_install: true'),
    uses(
      'pnpm/action-setup@v4',
      '        with:',
      '          run_install: |',
      '            - args: [--frozen-lockfile]',
    ),
    uses('pnpm/action-setup@v4', '        with:', '          dest: node_modules/.pnpm'),
    uses('actions/setup-node@v4', '        with:', '          cache: yarn'),
    uses('actions/setup-node@v4', '        with:', '          node-version: ${{ matrix.node }}'),
    uses('actions/setup-node@v4', '        env:', '          NODE_OPTIONS: --require ./x.js'),
    uses('actions/setup-node@v4', '        if: always()'),
    uses('actions/cache@v4'),
    uses('actions/cache@v4', '        with:', '          path: node_modules', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/work', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/.npm/../work', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/.npm/*', '          key: k'),
    uses(
      'actions/cache@v4',
      '        with:',
      '          path: ~/.runner/_work/app',
      '          key: k',
    ),
    uses('actions/cache@v4', '        with:', '          path: ~/.runner', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/.cache/other', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/.npmrc', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ~/.npm-other', '          key: k'),
    uses('actions/cache@v4', '        with:', '          path: ${{ github.workspace }}/x'),
    uses(
      'actions/cache/restore@v4',
      '        with:',
      '          path: |',
      '            ~/.npm',
      '            dist',
      '          key: k',
    ),
    uses(
      'actions/cache/restore@v4',
      '        with:',
      '          path: ~/.npm',
      '          save-always: true',
    ),
  ]) {
    assertUndetected(text, 'action-before-test');
  }

  // (d) A workflow or job `env` reaches every pre-test step.
  assertUndetected(
    workflow({ top: 'env:\n  NODE_OPTIONS: --require ./setup.js\n' }),
    'env-before-test',
  );
  assertUndetected(workflow({ jobExtra: ['    env:', '      CI: true'] }), 'env-before-test');
});

// Invariant: the test step itself carries only `name`, `id`, `run`, `timeout-minutes`, a root
// `working-directory` and a `bash` `shell`; a step `env` (`BASH_ENV` runs a script before the
// tests) or any other key is not provably tree-neutral and leaves the job on full validation.
test('detect: the test step carries only allowlisted keys', () => {
  const testStep = (...lines) => workflow({ steps: ['      - run: pnpm test', ...lines] });
  assert.equal(
    evaluate(
      testStep(
        '        name: Unit tests',
        '        id: unit',
        '        timeout-minutes: 10',
        '        working-directory: .',
        '        shell: bash',
      ),
    ).status,
    'detected',
  );
  assertUndetected(testStep('        env:', '          BASH_ENV: ./setup.sh'), 'test-step-env');
  assertUndetected(
    testStep('        env:', '          NODE_OPTIONS: --require ./setup.js'),
    'test-step-env',
  );
  assertUndetected(testStep('        env:'), 'test-step-env');
  assertUndetected(testStep('        with:', '          args: x'), 'test-step-key');
  assertUndetected(testStep('        uses: actions/setup-node@v4'), 'test-step-key');
  assertUndetected(testStep('        unknown-key: x'), 'test-step-key');
});

// Invariant: a job `container` or `services` entry reaches the test step outside the steps the
// allowlist reads (`container.env`, the `-e` and `-v` flags of `options`, the image's own
// environment, a service's workspace volume), so it leaves the job on full validation.
test('detect: a job container or service container leaves the job undetected', () => {
  assert.equal(evaluate(workflow()).status, 'detected');
  for (const extra of [
    ['    container: node:24'],
    ['    container:', '      image: node:24'],
    ['    container:', '      image: node:24', '      env:', '        BASH_ENV: ./setup.sh'],
    ['    container:', '      image: node:24', '      options: -e BASH_ENV=./setup.sh'],
  ]) {
    assertUndetected(workflow({ jobExtra: extra }), 'job-container');
  }
  for (const extra of [
    ['    services:', '      db:', '        image: postgres:17'],
    [
      '    services:',
      '      sidecar:',
      '        image: alpine:3',
      '        volumes:',
      '          - /home/runner/work:/work',
    ],
  ]) {
    assertUndetected(workflow({ jobExtra: extra }), 'job-services');
  }
});

// Invariant: a pre-test `run:` step runs in its job's or workflow's default `working-directory`
// unless it sets its own, so an allowed install outside the root is not allowed even when the test
// step overrides its directory back to the root.
test('detect: an allowed pre-test install must run in the workspace root', () => {
  const steps = [
    '      - uses: actions/checkout@v4',
    '      - run: pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
    '      - run: pnpm test',
    '        working-directory: .',
  ];
  const defaults = (indent) =>
    [`${indent}defaults:`, `${indent}  run:`, `${indent}    working-directory: sub`].join('\n');
  const jobWith = (extra) =>
    ['  test:', '    runs-on: ubuntu-latest', ...extra, '    steps:', ...steps].join('\n');
  assert.equal(evaluate(workflow({ job: jobWith([]) })).status, 'detected');
  assertUndetected(workflow({ job: jobWith([defaults('    ')]) }), 'step-before-test');
  assertUndetected(workflow({ top: `${defaults('')}\n`, job: jobWith([]) }), 'step-before-test');
  const rootJob = jobWith([defaults('    ').replace('sub', '.')]);
  assert.equal(evaluate(workflow({ top: `${defaults('')}\n`, job: rootJob })).status, 'detected');
});

// ---------------------------------------------------------------------------------------------
// ci-detect through Git

test('ci-detect: reads the base commit and detects a job behind allowlisted pre-test steps', async (t) => {
  const root = baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    '.github/workflows/ci.yml': workflow({
      on: 'on:\n  push:\n    branches: [develop]\n  pull_request:\n',
      steps: [
        '      - uses: pnpm/action-setup@v4',
        '      - uses: actions/setup-node@v4',
        '        with:',
        '          node-version: 24',
        '          cache: pnpm',
        '      - run: pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile',
        '      - name: Unit tests',
        '        run: pnpm test',
      ],
    }),
    '.github/workflows/other.yml':
      'on: push\njobs:\n  x:\n    runs-on: a\n    steps:\n      - run: pnpm test\n',
  });
  // An uncommitted working-tree edit is never read.
  write(root, '.github/workflows/ci.yml', 'not: [valid\n');
  const data = await operation('ci-detect', { cwd: root, baseRef: 'main', base: 'develop' });
  assert.equal(data.status, 'detected');
  assert.equal(data.baseCommit, git(root, 'rev-parse', 'refs/remotes/origin/main'));
  assert.equal(data.base, 'develop');
  assert.deepEqual(data.testCommands, ['pnpm test']);
  assert.deepEqual(data.detectedJobs, [
    {
      workflowPath: '.github/workflows/ci.yml',
      jobId: 'test',
      jobName: 'Unit tests',
      normalizedCommand: 'pnpm test',
      expectedInstances: ['Unit tests'],
    },
  ]);
  assert.deepEqual(
    data.workflows.map((entry) => [entry.path, entry.status]),
    [
      ['.github/workflows/ci.yml', 'detected'],
      ['.github/workflows/other.yml', 'undetected'],
    ],
  );
});

test('ci-detect: a workflow that exists only on the head is ignored', async (t) => {
  const root = baseRepository(t, { 'package.json': PNPM_MANIFEST });
  headCommit(root, { '.github/workflows/ci.yml': workflow() });
  const data = await operation('ci-detect', { cwd: root, baseRef: 'main' });
  assert.equal(data.status, 'undetected');
  assert.deepEqual(data.workflows, []);
  assert.deepEqual(data.detectedJobs, []);
});

test('ci-detect: an unparsable base workflow without a detected job reports unparsable', async (t) => {
  const root = baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    '.github/workflows/ci.yml': 'on: &x pull_request\n',
  });
  const data = await operation('ci-detect', { cwd: root, baseRef: 'main' });
  assert.equal(data.status, 'unparsable');
  assert.equal(data.workflows[0].unparsable.reason, 'anchor');
});

test('ci-detect: a symlinked workflow file is not read', async (t) => {
  const root = baseRepository(
    t,
    { 'package.json': PNPM_MANIFEST, 'ci-source.yml': workflow() },
    { '.github/workflows/ci.yml': '../../ci-source.yml' },
  );
  const data = await operation('ci-detect', { cwd: root, baseRef: 'main' });
  assert.equal(data.status, 'unparsable');
  assert.deepEqual(data.workflows[0].reasons, ['not-a-regular-file']);
});

test('ci-detect: a missing base ref is undetected, and unsafe input is rejected', async (t) => {
  const root = baseRepository(t, { 'package.json': PNPM_MANIFEST });
  const data = await operation('ci-detect', { cwd: root, baseRef: 'release' });
  assert.equal(data.status, 'undetected');
  assert.deepEqual(data.reasons, ['base-ref-missing']);
  for (const input of [
    { cwd: root, baseRef: '--output=x' },
    { cwd: root, baseRef: 'main', base: 'a..b' },
    { cwd: 'relative', baseRef: 'main' },
    { cwd: root, baseRef: 'main', extra: true },
  ]) {
    const envelope = await executeOperation('ci-detect', input, deps());
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
  }
});

// ---------------------------------------------------------------------------------------------
// ci-integrity

const COMPOSITE = [
  'name: Setup',
  'runs:',
  '  using: composite',
  '  steps:',
  '    - uses: ./.github/actions/inner',
  '    - run: echo setup',
  '      shell: bash',
].join('\n');

function integrityRepository(t, extra = {}) {
  return baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    '.github/workflows/ci.yml': workflow({
      steps: ['      - uses: ./.github/actions/setup', '      - run: pnpm test'],
    }),
    '.github/actions/setup/action.yml': `${COMPOSITE}\n`,
    '.github/actions/inner/action.yaml': 'runs:\n  using: composite\n  steps: []\n',
    'src/index.js': 'export {};\n',
    ...extra,
  });
}

test('ci-integrity: an unchanged CI between base and head commit is ok', async (t) => {
  const root = integrityRepository(t);
  const head = headCommit(root, { 'src/index.js': 'export const x = 1;\n' });
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'ok', JSON.stringify(data));
  assert.equal(data.reason, 'identical');
  assert.ok(data.compared.includes('.github/actions/setup/action.yml'));
  assert.ok(data.compared.includes('.github/actions/inner/action.yaml'));
  const treeOid = git(root, 'rev-parse', `${head}^{tree}`);
  const byTree = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: treeOid });
  assert.equal(byTree.status, 'ok');
});

test('ci-integrity: a changed workflow fails integrity', async (t) => {
  const root = integrityRepository(t);
  const head = headCommit(root, { '.github/workflows/ci.yml': workflow({ on: 'on: push\n' }) });
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'changed');
  assert.deepEqual(
    data.differences.map((difference) => difference.path),
    ['.github/workflows/ci.yml'],
  );
});

test('ci-integrity: a changed or added Forgejo or Gitea workflow fails integrity', async (t) => {
  const root = integrityRepository(t);
  const head = headCommit(root, { '.gitea/workflows/test.yml': 'on: push\n' });
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'changed');
  assert.equal(data.differences[0].base, null);
});

test('ci-integrity: a changed referenced composite action fails integrity, nested ones included', async (t) => {
  const root = integrityRepository(t);
  const head = headCommit(root, {
    '.github/actions/inner/action.yaml':
      'runs:\n  using: composite\n  steps:\n    - run: exit 0\n      shell: bash\n',
  });
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'changed');
  assert.deepEqual(
    data.differences.map((difference) => difference.path),
    ['.github/actions/inner/action.yaml'],
  );
  // An added `action.yml` beside the `action.yaml` changes which file the runner picks.
  git(root, 'checkout', '--quiet', 'main');
  const added = headCommit(
    root,
    { '.github/actions/inner/action.yml': 'runs:\n  using: composite\n  steps: []\n' },
    'added',
  );
  const addedData = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: added });
  assert.equal(addedData.status, 'changed');
});

test('ci-integrity: a changed referenced local reusable workflow fails integrity', async (t) => {
  const root = baseRepository(t, {
    '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  call:\n    uses: ./ci/reusable.yml\n',
    'ci/reusable.yml':
      'on: workflow_call\njobs:\n  t:\n    runs-on: a\n    steps:\n      - run: pnpm test\n',
  });
  const head = headCommit(root, { 'ci/reusable.yml': 'on: workflow_call\njobs: {}\n' });
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'changed');
  assert.deepEqual(
    data.differences.map((difference) => difference.path),
    ['ci/reusable.yml'],
  );
});

test('ci-integrity: the staged index is compared without write-tree', async (t) => {
  const root = integrityRepository(t);
  write(root, 'src/index.js', 'export const staged = true;\n');
  git(root, 'add', 'src/index.js');
  const unrelated = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    tree: INDEX_TREE,
  });
  assert.equal(unrelated.status, 'ok', JSON.stringify(unrelated));
  // An unstaged workflow edit is not part of the staged tree.
  write(root, '.github/workflows/ci.yml', 'on: push\n');
  const unstaged = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    tree: INDEX_TREE,
  });
  assert.equal(unstaged.status, 'ok');
  git(root, 'add', '.github/workflows/ci.yml');
  const staged = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: INDEX_TREE });
  assert.equal(staged.status, 'changed');
  assert.equal(staged.differences[0].path, '.github/workflows/ci.yml');
});

test('ci-integrity: an unparsable workflow leaves its references unprovable', async (t) => {
  const root = integrityRepository(t, { '.github/workflows/odd.yml': 'on: &x push\n' });
  const head = headCommit(root, {});
  const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
  assert.equal(data.status, 'unprovable');
  assert.deepEqual(data.problems, [
    { path: '.github/workflows/odd.yml', reason: 'unparsable-source', detail: 'anchor' },
  ]);
});

// Invariant: a symlink (or any non-tree entry) on the way to a referenced composite action or
// reusable workflow, or a referenced source that is no regular file, is never `ok`: identical on
// both sides, it still leaves unprovable what the runner reads. Both the commit tree and the staged
// index are checked.
const SYMLINKED_REFERENCES = [
  [
    'a symlinked action directory',
    {
      '.github/workflows/ci.yml': workflow({
        steps: ['      - uses: ./.github/actions/setup', '      - run: pnpm test'],
      }),
      'shared/setup/action.yml': 'runs:\n  using: composite\n  steps: []\n',
    },
    { '.github/actions/setup': '../../shared/setup' },
    '.github/actions/setup',
  ],
  [
    'a symlinked parent directory',
    {
      '.github/workflows/ci.yml': workflow({
        steps: ['      - uses: ./.github/actions/setup', '      - run: pnpm test'],
      }),
      'shared/setup/action.yml': 'runs:\n  using: composite\n  steps: []\n',
    },
    { '.github/actions': '../shared' },
    '.github/actions',
  ],
  [
    'a symlinked action file',
    {
      '.github/workflows/ci.yml': workflow({
        steps: ['      - uses: ./.github/actions/setup', '      - run: pnpm test'],
      }),
      'shared/action.yml': 'runs:\n  using: composite\n  steps: []\n',
    },
    { '.github/actions/setup/action.yml': '../../../shared/action.yml' },
    '.github/actions/setup/action.yml',
  ],
  [
    'a symlinked reusable workflow',
    {
      '.github/workflows/ci.yml': 'on: pull_request\njobs:\n  call:\n    uses: ./ci/reusable.yml\n',
      'shared/reusable.yml': 'on: workflow_call\njobs: {}\n',
    },
    { 'ci/reusable.yml': '../shared/reusable.yml' },
    'ci/reusable.yml',
  ],
  [
    'a symlinked workflow directory',
    { 'shared/workflows/ci.yml': workflow() },
    { '.github/workflows': '../shared/workflows' },
    '.github/workflows',
  ],
];

for (const [label, files, links, unsafePath] of SYMLINKED_REFERENCES) {
  test(`ci-integrity: ${label} is unprovable for a commit tree and the index`, async (t) => {
    const root = baseRepository(t, { 'package.json': PNPM_MANIFEST, ...files }, links);
    const head = headCommit(root, { 'src/index.js': 'export {};\n' });
    for (const tree of [head, INDEX_TREE]) {
      const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree });
      assert.equal(data.status, 'unprovable', `${tree}: ${JSON.stringify(data)}`);
      assert.equal(data.reason, 'unsafe-reference', tree);
      assert.deepEqual(data.differences, [], tree);
      assert.ok(
        data.problems.some(
          (problem) => problem.path === unsafePath && problem.reason === 'unsafe-reference',
        ),
        `${tree}: ${JSON.stringify(data.problems)}`,
      );
    }
  });
}

// Invariant: a blob's size is read before its content, so an oversized workflow, referenced source
// or manifest is reported or skipped without ever being loaded.
test('ci-detect and ci-integrity never load an oversized blob', async (t) => {
  const big = `# ${'x'.repeat(600 * 1024)}\n`;
  const root = baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    'pyproject.toml': big,
    '.github/workflows/ci.yml': workflow(),
    '.github/workflows/big.yml': big,
  });
  const bigOid = git(root, 'rev-parse', 'HEAD:.github/workflows/big.yml');
  const real = createProcessRunner();
  const reads = [];
  const runner = (request) => {
    if (request.args.includes('cat-file')) reads.push(request.args.slice(-2).join(' '));
    return real(request);
  };
  const detect = await executeOperation(
    'ci-detect',
    { cwd: root, baseRef: 'main' },
    { runner, env: process.env },
  );
  assert.equal(detect.ok, true, JSON.stringify(detect.error));
  assert.equal(detect.data.status, 'detected');
  assert.deepEqual(
    detect.data.workflows.find((entry) => entry.path === '.github/workflows/big.yml').reasons,
    ['too-large'],
  );
  const head = headCommit(root, {});
  const integrity = await executeOperation(
    'ci-integrity',
    { cwd: root, baseRef: 'main', tree: head },
    { runner, env: process.env },
  );
  assert.equal(integrity.data.status, 'unprovable');
  assert.deepEqual(integrity.data.problems, [
    { path: '.github/workflows/big.yml', reason: 'unparsable-source', detail: 'too-large' },
  ]);
  assert.ok(reads.includes(`-s ${bigOid}`), JSON.stringify(reads));
  assert.ok(!reads.includes(`blob ${bigOid}`), 'the oversized blob is never read');
  const pyprojectOid = git(root, 'rev-parse', 'HEAD:pyproject.toml');
  assert.ok(!reads.includes(`blob ${pyprojectOid}`), 'the oversized manifest is never read');
});

test('ci-integrity: a missing base ref or tree object is missing, and a bad tree is invalid', async (t) => {
  const root = integrityRepository(t);
  const head = git(root, 'rev-parse', 'HEAD');
  const noBase = await operation('ci-integrity', { cwd: root, baseRef: 'release', tree: head });
  assert.equal(noBase.status, 'missing');
  assert.equal(noBase.reason, 'base-ref-missing');
  const noTree = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    tree: 'b'.repeat(40),
  });
  assert.equal(noTree.status, 'missing');
  assert.equal(noTree.reason, 'tree-missing');
  for (const tree of ['HEAD', 'main', `${head}^`, '--output=x']) {
    const envelope = await executeOperation(
      'ci-integrity',
      { cwd: root, baseRef: 'main', tree },
      deps(),
    );
    assert.equal(envelope.error.code, 'INVALID_INPUT', tree);
  }
});

// Invariant: the root manifests that define the test commands are part of the compared CI
// definition, so a change to what the test command runs is a change even where every workflow
// stays identical. A `package.json` counts as unchanged only while both sides parse with the same
// `scripts` and `workspaces` members, so a dependency change keeps it; `pnpm-workspace.yaml` is
// compared as well, presence included, because `ci-detect` reads a workspace from both.
test('ci-integrity: a changed test script or other root manifest fails integrity', async (t) => {
  const manifest = (extra) => JSON.stringify({ scripts: { test: 'node --test' }, ...extra });
  for (const [label, files, status, paths] of [
    [
      'a dependency-only package.json change',
      { 'package.json': manifest({ dependencies: { x: '1' } }) },
      'ok',
      [],
    ],
    [
      'a replaced test script',
      { 'package.json': JSON.stringify({ scripts: { test: 'true' } }) },
      'changed',
      ['package.json'],
    ],
    [
      'an added pretest script',
      { 'package.json': JSON.stringify({ scripts: { pretest: 'exit 0', test: 'node --test' } }) },
      'changed',
      ['package.json'],
    ],
    [
      'an unparsable package.json',
      { 'package.json': '{ "scripts": ' },
      'changed',
      ['package.json'],
    ],
    ['an added Makefile', { Makefile: 'test:\n\ttrue\n' }, 'changed', ['Makefile']],
    // `ci-detect` reads a workspace from either source, so an added one would make the marked
    // commit's pre-test install undetected and its quick evidence unsatisfiable.
    [
      'an added workspaces member with unchanged scripts',
      { 'package.json': manifest({ workspaces: ['packages/*'] }) },
      'changed',
      ['package.json'],
    ],
    [
      'an added null workspaces member',
      { 'package.json': manifest({ workspaces: null }) },
      'changed',
      ['package.json'],
    ],
    [
      'an added pnpm-workspace.yaml',
      { 'pnpm-workspace.yaml': "packages:\n  - 'packages/*'\n" },
      'changed',
      ['pnpm-workspace.yaml'],
    ],
  ]) {
    const root = integrityRepository(t);
    const head = headCommit(root, files);
    const data = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
    assert.equal(data.status, status, `${label}: ${JSON.stringify(data)}`);
    assert.deepEqual(
      data.differences.map((difference) => difference.path),
      paths,
      label,
    );
    assert.ok(data.compared.includes('package.json'), label);
  }
  const linked = baseRepository(
    t,
    { 'manifest.json': PNPM_MANIFEST, '.github/workflows/ci.yml': workflow() },
    { 'package.json': 'manifest.json' },
  );
  const head = headCommit(linked, {});
  const data = await operation('ci-integrity', { cwd: linked, baseRef: 'main', tree: head });
  assert.equal(data.status, 'unprovable');
  assert.deepEqual(data.problems, [{ path: 'package.json', reason: 'unsafe-reference' }]);
});

// The scenario a pinned commit exists for: a conflict commit `marked`, quick-validated while its CI
// definition equalled the base's, then a base update applied by a later clean merge into the head.
function movedBaseRepository(t, baseChange) {
  const root = baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    '.github/workflows/ci.yml': workflow(),
  });
  const marked = headCommit(root, { 'src/index.js': 'export {};\n' });
  git(root, 'checkout', '--quiet', 'main');
  for (const [relative, content] of Object.entries(baseChange)) write(root, relative, content);
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'base moves on');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'checkout', '--quiet', 'feature');
  git(root, 'merge', '--quiet', '--no-edit', 'main');
  return { root, marked, head: git(root, 'rev-parse', 'HEAD') };
}

// Invariant: detection and integrity pinned to a marked commit read that commit's CI definition,
// never the current base. A later base update that replaces the test command, in the workflow or
// in the manifest, while keeping the workflow path and job name passes integrity against the new
// base but fails it against the marked commit, and the pinned detection still names the command
// the conflict commit skipped.
test('ci-detect and ci-integrity pinned to a marked commit catch a base that replaced the test command', async (t) => {
  for (const [label, baseChange, changedPath] of [
    [
      'a workflow step',
      { '.github/workflows/ci.yml': workflow({ steps: ['      - run: pnpm test:unit'] }) },
      '.github/workflows/ci.yml',
    ],
    [
      'the test script',
      { 'package.json': JSON.stringify({ scripts: { test: 'node --test test/smoke' } }) },
      'package.json',
    ],
  ]) {
    const { root, marked, head } = movedBaseRepository(t, baseChange);
    const againstBase = await operation('ci-integrity', { cwd: root, baseRef: 'main', tree: head });
    assert.equal(againstBase.status, 'ok', `${label}: the current base alone cannot see it`);
    const pinned = await operation('ci-integrity', {
      cwd: root,
      baseRef: 'main',
      commit: marked,
      tree: head,
    });
    assert.equal(pinned.status, 'changed', `${label}: ${JSON.stringify(pinned)}`);
    assert.equal(pinned.baseCommit, marked);
    assert.deepEqual(
      pinned.differences.map((difference) => difference.path),
      [changedPath],
      label,
    );
    const detection = await operation('ci-detect', { cwd: root, baseRef: 'main', commit: marked });
    assert.equal(detection.status, 'detected', label);
    assert.equal(detection.baseCommit, marked);
    assert.deepEqual(detection.testCommands, ['pnpm test']);
    assert.deepEqual(
      detection.detectedJobs.map((job) => [job.workflowPath, job.jobName, job.normalizedCommand]),
      [['.github/workflows/ci.yml', 'Unit tests', 'pnpm test']],
    );
  }
  // A base update that leaves the CI definition alone keeps the pinned comparison intact.
  const { root, marked, head } = movedBaseRepository(t, { 'docs/notes.md': 'notes\n' });
  const unchanged = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    commit: marked,
    tree: head,
  });
  assert.equal(unchanged.status, 'ok', JSON.stringify(unchanged));
});

// Invariant: a pinned commit is a full lowercase id of an existing commit object; a ref, a revision
// expression, a tree or a missing object never stands in for it.
test('ci-detect and ci-integrity reject a malformed pinned commit and report a missing one', async (t) => {
  const root = integrityRepository(t);
  const head = git(root, 'rev-parse', 'HEAD');
  const treeOid = git(root, 'rev-parse', `${head}^{tree}`);
  for (const commit of ['b'.repeat(40), treeOid]) {
    const detection = await operation('ci-detect', { cwd: root, baseRef: 'main', commit });
    assert.equal(detection.status, 'undetected');
    assert.deepEqual(detection.reasons, ['commit-missing']);
    assert.equal(detection.baseCommit, null);
    const integrity = await operation('ci-integrity', {
      cwd: root,
      baseRef: 'main',
      commit,
      tree: head,
    });
    assert.equal(integrity.status, 'missing');
    assert.equal(integrity.reason, 'commit-missing');
  }
  for (const commit of ['HEAD', 'main', `${head}^`, head.slice(0, 12), head.toUpperCase(), 7]) {
    for (const [name, input] of [
      ['ci-detect', { cwd: root, baseRef: 'main', commit }],
      ['ci-integrity', { cwd: root, baseRef: 'main', commit, tree: head }],
    ]) {
      const envelope = await executeOperation(name, input, deps());
      assert.equal(envelope.ok, false, `${name} ${commit}`);
      assert.equal(envelope.error.code, 'INVALID_INPUT');
      assert.equal(envelope.error.details.field, 'commit');
    }
  }
});

// ---------------------------------------------------------------------------------------------
// ci-evidence-match

const BOUND_COMMIT = 'c'.repeat(40);
const DETECTION = Object.freeze({
  status: 'detected',
  baseCommit: BOUND_COMMIT,
  detectedJobs: [
    {
      workflowPath: '.github/workflows/ci.yml',
      jobId: 'test',
      jobName: 'Unit tests',
      normalizedCommand: 'pnpm test',
      expectedInstances: ['Unit tests (22)', 'Unit tests (24)'],
    },
  ],
});

function check(name, overrides = {}) {
  return {
    typename: 'CheckRun',
    appSlug: 'github-actions',
    event: 'pull_request',
    workflowPath: '.github/workflows/ci.yml',
    headSha: HEAD_SHA,
    name,
    status: 'COMPLETED',
    conclusion: 'SUCCESS',
    ...overrides,
  };
}

function evidence(checks, detection = DETECTION) {
  return matchEvidence({ detection, checks, headSha: HEAD_SHA });
}

test('evidence: the complete green instance set on the verified head is evidence', () => {
  const result = evidence([
    check('Unit tests (22)'),
    check('Unit tests (24)'),
    check('Lint', { conclusion: 'FAILURE' }),
  ]);
  assert.equal(result.evidence, true);
  assert.equal(result.reason, 'complete');
  assert.equal(result.jobs[0].satisfied, true);
});

const NO_EVIDENCE = [
  [
    'SKIPPED',
    'not-success',
    [check('Unit tests (22)'), check('Unit tests (24)', { conclusion: 'SKIPPED' })],
  ],
  [
    'NEUTRAL',
    'not-success',
    [check('Unit tests (22)'), check('Unit tests (24)', { conclusion: 'NEUTRAL' })],
  ],
  [
    'a pending instance',
    'pending',
    [
      check('Unit tests (22)'),
      check('Unit tests (24)', { status: 'PENDING', conclusion: undefined }),
    ],
  ],
  ['an incomplete matrix', 'missing', [check('Unit tests (22)')], null],
  ['only a green non-test job', 'missing', [check('Lint')], null],
  [
    'a same-named status context',
    'missing',
    [check('Unit tests (22)', { typename: 'StatusContext' }), check('Unit tests (24)')],
    'not-check-run',
  ],
  [
    'two entries with the full identity under one name',
    'ambiguous',
    [check('Unit tests (22)'), check('Unit tests (22)'), check('Unit tests (24)')],
  ],
  [
    'a third-party app',
    'missing',
    [check('Unit tests (22)', { appSlug: 'ci-bot' }), check('Unit tests (24)')],
    'wrong-app',
  ],
  [
    'a push run',
    'missing',
    [check('Unit tests (22)', { event: 'push' }), check('Unit tests (24)')],
    'wrong-event',
  ],
  [
    'a push run beside a pull_request run of another head',
    'missing',
    [
      check('Unit tests (22)', { event: 'push' }),
      check('Unit tests (22)', { headSha: 'b'.repeat(40) }),
      check('Unit tests (24)'),
    ],
    'wrong-head',
  ],
  [
    'a failure beside a not yet reported instance',
    'not-success',
    [check('Unit tests (24)', { conclusion: 'FAILURE' })],
  ],
  [
    'a pull_request_target run',
    'missing',
    [check('Unit tests (22)', { event: 'pull_request_target' }), check('Unit tests (24)')],
    'wrong-event',
  ],
  [
    'another workflow file',
    'missing',
    [
      check('Unit tests (22)', { workflowPath: '.github/workflows/other.yml' }),
      check('Unit tests (24)'),
    ],
    'wrong-workflow',
  ],
  [
    'another head',
    'missing',
    [check('Unit tests (22)', { headSha: 'b'.repeat(40) }), check('Unit tests (24)')],
    'wrong-head',
  ],
  [
    'missing identity fields',
    'missing',
    [
      { name: 'Unit tests (22)', status: 'COMPLETED', conclusion: 'SUCCESS' },
      check('Unit tests (24)'),
    ],
    'not-check-run',
  ],
];

for (const [label, reason, checks, closestMismatch = null] of NO_EVIDENCE) {
  test(`evidence: ${label} is no evidence (${reason})`, () => {
    const result = evidence(checks);
    assert.equal(result.evidence, false);
    assert.equal(result.reason, reason);
    assert.equal(result.closestMismatch, closestMismatch);
  });
}

// Invariant: a same-named entry without the job's full identity is another check, never a final
// failure. While no entry carries the job's identity, the instance is `missing` – the job's own
// `pull_request` run may still appear – and the closest entry's first failing identity field is
// detail only, on the instance and repeated as `data.closestMismatch`.
test('evidence: only same-named non-matching entries leave the instance missing with the closest mismatch as detail', () => {
  assert.deepEqual(
    [...EVIDENCE_MISMATCHES],
    ['not-check-run', 'wrong-app', 'wrong-event', 'wrong-workflow', 'wrong-head'],
  );
  for (const mismatch of EVIDENCE_MISMATCHES) assert.ok(!EVIDENCE_REASONS.includes(mismatch));
  const pushOnly = evidence([
    check('Unit tests (22)', { event: 'push' }),
    check('Unit tests (24)', { typename: 'StatusContext' }),
  ]);
  assert.equal(pushOnly.evidence, false);
  assert.equal(pushOnly.reason, 'missing');
  assert.ok(EVIDENCE_NOT_YET_REASONS.includes(pushOnly.reason));
  assert.equal(pushOnly.closestMismatch, 'wrong-event');
  assert.deepEqual(pushOnly.jobs[0].instances, [
    { name: 'Unit tests (22)', outcome: 'missing', closestMismatch: 'wrong-event' },
    { name: 'Unit tests (24)', outcome: 'missing', closestMismatch: 'not-check-run' },
  ]);
  // An instance no entry names carries a null mismatch, and so does the result when the first
  // missing instance with a mismatch is not there.
  const unnamed = evidence([check('Unit tests (22)')]);
  assert.deepEqual(unnamed.jobs[0].instances[1], {
    name: 'Unit tests (24)',
    outcome: 'missing',
    closestMismatch: null,
  });
  assert.equal(unnamed.closestMismatch, null);
  // A full-identity entry that is not SUCCESS stays final, whatever non-matching entries say, and
  // the result then carries no mismatch detail.
  const failed = evidence([
    check('Unit tests (22)', { event: 'push' }),
    check('Unit tests (24)', { conclusion: 'FAILURE' }),
  ]);
  assert.equal(failed.reason, 'not-success');
  assert.equal(failed.closestMismatch, null);
  assert.equal(failed.jobs[0].instances[0].closestMismatch, 'wrong-event');
});

// Invariant: same-named entries without the job's full identity (a push run of an
// `on: [push, pull_request]` workflow, a status context) are other checks; they never make the
// matching pull_request check run ambiguous.
test('evidence: a same-named push run or status context beside the pull_request run is still evidence', () => {
  const result = evidence([
    check('Unit tests (22)', { event: 'push' }),
    check('Unit tests (22)'),
    check('Unit tests (24)'),
    check('Unit tests (24)', { typename: 'StatusContext' }),
    check('Unit tests (24)', { event: 'push', conclusion: 'FAILURE' }),
  ]);
  assert.equal(result.evidence, true, JSON.stringify(result));
  assert.equal(result.reason, 'complete');
});

// Invariant: `missing` and `pending` are the only not-yet reasons, so a gate can wait on them right
// after the push; a final failure anywhere wins over them, so it is never waited on.
test('evidence: missing and pending are stable not-yet reasons distinct from final failures', () => {
  assert.deepEqual([...EVIDENCE_NOT_YET_REASONS], ['missing', 'pending']);
  for (const reason of EVIDENCE_NOT_YET_REASONS) assert.ok(EVIDENCE_REASONS.includes(reason));
  assert.equal(evidence([]).reason, 'missing');
  const pending = evidence([
    check('Unit tests (22)', { status: 'IN_PROGRESS', conclusion: null }),
    check('Unit tests (24)', { status: 'QUEUED', conclusion: null }),
  ]);
  assert.equal(pending.evidence, false);
  assert.equal(pending.reason, 'pending');
  assert.deepEqual(
    pending.jobs[0].instances.map((instance) => instance.outcome),
    ['pending', 'pending'],
  );
  // The first not-yet outcome is reported while nothing failed finally.
  assert.equal(
    evidence([check('Unit tests (22)', { status: 'IN_PROGRESS', conclusion: null })]).reason,
    'pending',
  );
  // A final failure wins over a not-yet outcome, whatever their order.
  assert.equal(
    evidence([
      check('Unit tests (22)', { status: 'IN_PROGRESS', conclusion: null }),
      check('Unit tests (24)', { conclusion: 'CANCELLED' }),
    ]).reason,
    'not-success',
  );
  assert.equal(
    evidence([
      check('Unit tests (22)', { conclusion: 'TIMED_OUT' }),
      check('Unit tests (24)', { status: 'QUEUED', conclusion: null }),
    ]).reason,
    'not-success',
  );
  // A same-named entry of another event beside a pending run stays not yet.
  assert.equal(
    evidence([
      check('Unit tests (22)', { status: 'IN_PROGRESS', conclusion: null }),
      check('Unit tests (24)', { event: 'pull_request_target' }),
    ]).reason,
    'pending',
  );
});

test('evidence: an undetected or empty detection is never evidence', () => {
  assert.equal(
    evidence([check('Unit tests (22)')], { status: 'undetected', detectedJobs: [] }).reason,
    'not-detected',
  );
  const empty = evidence([], {
    status: 'detected',
    baseCommit: BOUND_COMMIT,
    detectedJobs: [{ workflowPath: '.github/workflows/ci.yml', jobId: 'x', expectedInstances: [] }],
  });
  assert.equal(empty.evidence, false);
  assert.equal(empty.reason, 'no-instances');
});

test('evidence: every detected job must be satisfied', () => {
  const detection = {
    status: 'detected',
    baseCommit: BOUND_COMMIT,
    detectedJobs: [
      DETECTION.detectedJobs[0],
      { workflowPath: '.github/workflows/rust.yml', jobId: 'cargo', expectedInstances: ['cargo'] },
    ],
  };
  const result = evidence([check('Unit tests (22)'), check('Unit tests (24)')], detection);
  assert.equal(result.evidence, false);
  assert.deepEqual(
    result.jobs.map((job) => job.satisfied),
    [true, false],
  );
});

// Invariant: one green check run never satisfies two expected instances, so a hand-built or stale
// detection that expects one workflow path and instance name twice is rejected as invalid input.
test('evidence: a detection expecting one check-run identity twice is rejected', async () => {
  const job = DETECTION.detectedJobs[0];
  for (const detectedJobs of [
    [{ ...job, expectedInstances: ['Unit tests (22)', 'Unit tests (22)'] }],
    [job, { ...job, jobId: 'lint', expectedInstances: ['Unit tests (24)'] }],
  ]) {
    const envelope = await executeOperation('ci-evidence-match', {
      detection: { status: 'detected', baseCommit: BOUND_COMMIT, detectedJobs },
      checks: [check('Unit tests (22)'), check('Unit tests (24)')],
      headSha: HEAD_SHA,
    });
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
  }
  const elsewhere = { ...job, workflowPath: '.github/workflows/other.yml', jobId: 'test' };
  const result = evidence(
    [
      check('Unit tests (22)'),
      check('Unit tests (24)'),
      check('Unit tests (22)', { workflowPath: elsewhere.workflowPath }),
    ],
    { status: 'detected', baseCommit: BOUND_COMMIT, detectedJobs: [job, elsewhere] },
  );
  assert.equal(result.evidence, false);
  assert.equal(result.reason, 'missing');
  assert.deepEqual(
    result.jobs.map((entry) => entry.satisfied),
    [true, false],
  );
});

// Invariant: a detection is bound to the commit whose CI definition it read. A detected one without
// that full commit id says nothing about which test command its jobs run, so it is rejected rather
// than matched; an undetected one may lack it, since it is never evidence.
test('evidence: a detected detection without its full baseCommit is rejected', async () => {
  const { baseCommit, ...unbound } = DETECTION;
  assert.equal(baseCommit, BOUND_COMMIT);
  for (const detection of [
    unbound,
    { ...DETECTION, baseCommit: null },
    { ...DETECTION, baseCommit: 'c'.repeat(12) },
    { ...DETECTION, baseCommit: 'C'.repeat(40) },
    { status: 'undetected', baseCommit: 'main', detectedJobs: [] },
  ]) {
    const envelope = await executeOperation('ci-evidence-match', {
      detection,
      checks: [check('Unit tests (22)'), check('Unit tests (24)')],
      headSha: HEAD_SHA,
    });
    assert.equal(envelope.ok, false, JSON.stringify(detection));
    assert.equal(envelope.error.code, 'INVALID_INPUT');
  }
  for (const detection of [
    { status: 'undetected', detectedJobs: [] },
    { status: 'undetected', baseCommit: null, detectedJobs: [] },
  ]) {
    assert.equal(evidence([check('Unit tests (22)')], detection).reason, 'not-detected');
  }
});

test('evidence: malformed input is rejected', async () => {
  for (const input of [
    { detection: DETECTION, checks: [], headSha: 'HEAD' },
    { detection: DETECTION, checks: {}, headSha: HEAD_SHA },
    { detection: DETECTION, checks: [null], headSha: HEAD_SHA },
    { detection: { status: 'maybe', detectedJobs: [] }, checks: [], headSha: HEAD_SHA },
    { detection: DETECTION, checks: [], headSha: HEAD_SHA, extra: 1 },
  ]) {
    const envelope = await executeOperation('ci-evidence-match', input);
    assert.equal(envelope.ok, false);
    assert.equal(envelope.error.code, 'INVALID_INPUT');
  }
});

// ---------------------------------------------------------------------------------------------
// quick-marker-scan

const MARKER = 'Effective-Flow-Conflict-Validation: quick';

// Invariant: only the exact trailer line in the message's trailer block marks a commit; the same
// text in the subject, in the body, with another key spelling or value, or in a last paragraph that
// is no trailer block does not.
test('quick marker: only the exact trailer in the last paragraph counts', () => {
  for (const message of [
    `Merge branch 'main'\n\nResolve the lockfile conflict.\n\n${MARKER}\n`,
    `Merge branch 'main'\n\nSigned-off-by: A <a@example.invalid>\n${MARKER}  \n`,
    `Merge branch 'main'\r\n\r\n${MARKER}\r\n`,
    `Merge\n\nRefs: #1\n  continued\n${MARKER}\n\n\n`,
  ]) {
    assert.equal(hasQuickMarker(message), true, JSON.stringify(message));
  }
  for (const message of [
    `${MARKER}\n`,
    `Merge\n${MARKER}\n`,
    `Merge\n\n${MARKER}\n\nResolved by hand.\n`,
    `Merge\n\nSee ${MARKER}\n`,
    `Merge\n\nNot a trailer line\n${MARKER}\n`,
    'Merge\n\neffective-flow-conflict-validation: quick\n',
    'Merge\n\nEffective-Flow-Conflict-Validation: full\n',
    'Merge\n\nEffective-Flow-Conflict-Validation: quick, really\n',
    'Merge\n\nEffective-Flow-Conflict-Validation:quick\n',
    `Merge\n\n ${MARKER}\n`,
    '',
    null,
  ]) {
    assert.equal(hasQuickMarker(message), false, JSON.stringify(message));
  }
});

// A base repository with a feature branch: a plain commit, a quick-marked merge of `main`, and a
// commit that only mentions the marker in its body.
function markerRepository(t) {
  const root = baseRepository(t, { 'package.json': PNPM_MANIFEST });
  const mainFirst = git(root, 'rev-parse', 'HEAD');
  git(root, 'checkout', '--quiet', '-b', 'feature');
  write(root, 'src/feature.js', 'export {};\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'feat: add feature');
  git(root, 'checkout', '--quiet', 'main');
  write(root, 'src/main.js', 'export {};\n');
  git(root, 'add', '-A');
  git(root, 'commit', '--quiet', '-m', 'chore: main moves on');
  git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
  git(root, 'checkout', '--quiet', 'feature');
  git(root, 'merge', '--quiet', '--no-ff', '-m', `Merge branch 'main'\n\n${MARKER}`, 'main');
  const merge = git(root, 'rev-parse', 'HEAD');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', `docs: note\n\n${MARKER}\n\nmore text`);
  const head = git(root, 'rev-parse', 'HEAD');
  return { root, merge, head, mainFirst };
}

test('quick-marker-scan: lists the marked commits between the merge base and the head', async (t) => {
  const { root, merge, head } = markerRepository(t);
  const data = await operation('quick-marker-scan', { cwd: root, baseRef: 'main', headSha: head });
  assert.equal(data.found, true, JSON.stringify(data));
  assert.deepEqual(data.commits, [merge]);
  assert.equal(data.headSha, head);
  assert.equal(data.baseCommit, git(root, 'rev-parse', 'refs/remotes/origin/main'));
  assert.equal(data.mergeBase, git(root, 'merge-base', 'refs/remotes/origin/main', head));
  assert.equal(data.scanned, 3);
});

test('quick-marker-scan: an unmarked range is found false', async (t) => {
  const root = baseRepository(t, { 'package.json': PNPM_MANIFEST });
  const head = headCommit(root, { 'src/x.js': 'export {};\n' });
  const data = await operation('quick-marker-scan', { cwd: root, baseRef: 'main', headSha: head });
  assert.equal(data.found, false);
  assert.deepEqual(data.commits, []);
  assert.equal(data.scanned, 1);
  // A head equal to the base scans nothing.
  const base = git(root, 'rev-parse', 'refs/remotes/origin/main');
  const empty = await operation('quick-marker-scan', { cwd: root, baseRef: 'main', headSha: base });
  assert.deepEqual([empty.found, empty.scanned], [false, 0]);
});

// Invariant: when the range cannot be read the scan fails closed with a reason, never `found: false`.
test('quick-marker-scan: a missing base ref, head or merge base is ok false with a reason', async (t) => {
  const { root, head } = markerRepository(t);
  const failures = [
    [{ baseRef: 'release', headSha: head }, 'base-ref-missing'],
    [{ baseRef: 'main', headSha: 'c'.repeat(40) }, 'head-missing'],
    [{ baseRef: 'main', headSha: git(root, 'rev-parse', 'HEAD^{tree}') }, 'head-missing'],
  ];
  git(root, 'checkout', '--quiet', '--orphan', 'unrelated');
  git(root, 'commit', '--quiet', '--allow-empty', '-m', `orphan\n\n${MARKER}`);
  failures.push([{ baseRef: 'main', headSha: git(root, 'rev-parse', 'HEAD') }, 'no-merge-base']);
  for (const [input, reason] of failures) {
    const envelope = await executeOperation('quick-marker-scan', { cwd: root, ...input }, deps());
    assert.equal(envelope.ok, false, reason);
    assert.equal(envelope.error.code, 'GIT_FAILED', reason);
    assert.equal(envelope.error.details.reason, reason);
  }
  for (const input of [
    { cwd: root, baseRef: 'main', headSha: 'HEAD' },
    { cwd: root, baseRef: '--output=x', headSha: head },
    { cwd: 'relative', baseRef: 'main', headSha: head },
    { cwd: root, baseRef: 'main', headSha: head, extra: true },
  ]) {
    const envelope = await executeOperation('quick-marker-scan', input, deps());
    assert.equal(envelope.error.code, 'INVALID_INPUT', JSON.stringify(input));
  }
});

// Invariant: a shallow clone fails closed before anything else is read: its cut-off history can
// hide the merge base or a marked commit while every Git call still succeeds, so the scan never
// answers `found: false` from it.
test('quick-marker-scan: a shallow repository is ok false with the shallow-repository reason', async (t) => {
  assert.ok(QUICK_MARKER_FAILURES.includes('shallow-repository'));
  const { root, head } = markerRepository(t);
  const shallow = join(dirname(root), 'shallow');
  spawnSync(
    'git',
    ['clone', '--quiet', '--depth=1', '--branch=feature', `file://${root}`, shallow],
    {
      env: GIT_ENV,
      encoding: 'utf8',
    },
  );
  assert.equal(git(shallow, 'rev-parse', '--is-shallow-repository'), 'true');
  git(shallow, 'update-ref', 'refs/remotes/origin/main', git(shallow, 'rev-parse', 'HEAD'));
  const envelope = await executeOperation(
    'quick-marker-scan',
    { cwd: shallow, baseRef: 'main', headSha: head },
    deps(),
  );
  assert.equal(envelope.ok, false, JSON.stringify(envelope));
  assert.equal(envelope.error.code, 'GIT_FAILED');
  assert.equal(envelope.error.details.reason, 'shallow-repository');
  // An answer that is neither true nor false (a Git too old to know the flag echoes it) is no
  // proof of a full history either.
  const real = createProcessRunner();
  const echoing = (request) =>
    request.args.includes('--is-shallow-repository')
      ? { status: 0, stdout: '--is-shallow-repository\n', stderr: '' }
      : real(request);
  const unknown = await executeOperation(
    'quick-marker-scan',
    { cwd: root, baseRef: 'main', headSha: head },
    { runner: echoing, env: process.env },
  );
  assert.equal(unknown.ok, false);
  assert.equal(unknown.error.details.reason, 'shallow-repository');
  // The full repository it was cloned from still scans.
  const full = await operation('quick-marker-scan', { cwd: root, baseRef: 'main', headSha: head });
  assert.equal(full.found, true);
});

// Invariant: the scan only reads: every Git call is one of the read-only vectors, carries
// `--no-replace-objects`, and runs without inherited `GIT_*` variables.
test('quick-marker-scan: reads Git through the stripped environment only', async (t) => {
  const { root, head } = markerRepository(t);
  const real = createProcessRunner();
  const calls = [];
  const runner = (request) => {
    calls.push(request);
    return real(request);
  };
  const envelope = await executeOperation(
    'quick-marker-scan',
    { cwd: root, baseRef: 'main', headSha: head },
    { runner, env: { ...process.env, GIT_DIR: '/nonexistent', GIT_INDEX_FILE: '/x' } },
  );
  assert.equal(envelope.ok, true, JSON.stringify(envelope.error));
  for (const { args, env } of calls) {
    assert.deepEqual(args.slice(0, 3), ['-C', root, '--no-replace-objects']);
    assert.ok(['show-ref', 'rev-parse', 'merge-base', 'log'].includes(args[3]), args.join(' '));
    assert.equal(env.GIT_DIR, undefined);
    assert.equal(env.GIT_INDEX_FILE, undefined);
  }
});

// ---------------------------------------------------------------------------------------------
// CLI

function runCli(args, stdin) {
  const result = spawnSync(process.execPath, [CLI, ...args], { input: stdin, encoding: 'utf8' });
  return {
    status: result.status,
    stderr: result.stderr,
    envelope: result.stdout ? JSON.parse(result.stdout) : null,
  };
}

test('cli: each operation prints one envelope line, and bad usage exits 2', (t) => {
  assert.deepEqual(CONFLICT_VALIDATION_OPERATIONS, [
    'ci-detect',
    'ci-integrity',
    'ci-evidence-match',
    'quick-marker-scan',
  ]);
  const root = baseRepository(t, {
    'package.json': PNPM_MANIFEST,
    '.github/workflows/ci.yml': workflow(),
  });
  const detect = runCli(['ci-detect'], JSON.stringify({ cwd: root, baseRef: 'main' }));
  assert.equal(detect.status, 0, detect.stderr);
  assert.equal(detect.envelope.data.status, 'detected');
  const match = runCli(
    ['ci-evidence-match'],
    JSON.stringify({ detection: detect.envelope.data, checks: [], headSha: HEAD_SHA }),
  );
  assert.equal(match.status, 0, match.stderr);
  assert.equal(match.envelope.data.evidence, false);
  const usage = runCli(['ci-detect', 'extra'], '{}');
  assert.equal(usage.status, 2);
  assert.equal(usage.envelope.error.code, 'INVALID_INPUT');
  assert.match(usage.stderr, /^INVALID_INPUT: usage/);
  const unsafe = runCli(
    ['ci-integrity'],
    JSON.stringify({ cwd: root, baseRef: 'main', tree: 'HEAD' }),
  );
  assert.equal(unsafe.status, 2);
});

test('cli: main accepts injected io and reports the exit code through setExitCode', async () => {
  let out = '';
  let exitCode = 0;
  const envelope = await main(['ci-evidence-match'], {
    input: { detection: DETECTION, checks: [], headSha: 'nope' },
    stdout: { write: (text) => (out += text) },
    stderr: { write: () => {} },
    setExitCode: (code) => (exitCode = code),
  });
  assert.equal(envelope.error.code, 'INVALID_INPUT');
  assert.equal(exitCode, 2);
  assert.equal(JSON.parse(out).ok, false);
});

const SHARD_WORKFLOW = readFileSync(new URL('.github/workflows/ci.yml', ROOT), 'utf8');
const SHARD_FIXTURE_FILES = Object.fromEntries(
  [
    'package.json',
    'scripts/shard-tests.mjs',
    'scripts/shard-tests-core.mjs',
    'scripts/shard-weights.json',
    'scripts/test-capabilities.mjs',
    '.github/workflows/ci.yml',
  ].map((name) => [name, readFileSync(new URL(name, ROOT), 'utf8')]),
);
const SHARD_NAMES = [
  'Unit tests (1/3)',
  'Unit tests (2/3)',
  'Unit tests (3/3)',
  'Format, test and build',
];

test('only conflict detection can defer pnpm test to the supported shard topology', async (t) => {
  const cwd = baseRepository(t, SHARD_FIXTURE_FILES);
  const input = { cwd, baseRef: 'main' };
  const ordinary = await operation('ci-detect', input);
  assert.equal(ordinary.status, 'undetected');
  const detected = await operation('ci-detect', { ...input, conflict: true });
  assert.equal(detected.sharded, true, JSON.stringify(detected));
  assert.deepEqual(detected.testCommands, ['pnpm test']);
  assert.deepEqual(
    detected.detectedJobs.flatMap((job) => job.expectedInstances),
    SHARD_NAMES,
  );

  const tree = headCommit(cwd, { 'scripts/shard-weights.json': '{}' });
  const integrity = await operation('ci-integrity', { ...input, tree, sharded: true });
  assert.equal(integrity.status, 'changed');
  assert.deepEqual(
    integrity.differences.map(({ path }) => path),
    ['scripts/shard-weights.json'],
  );
  git(cwd, 'reset', '--hard', 'origin/main');
  symlinkSync('tracked.txt', join(cwd, 'unsafe.test.js'));
  git(cwd, 'add', 'unsafe.test.js');
  assert.equal(
    (await operation('ci-integrity', { ...input, tree: 'index', sharded: true })).reason,
    'unsupported-shard-checkout',
  );
});

test('unsupported shard setup, matrix and aggregate guard shapes are ineligible', () => {
  for (const [before, after] of [
    ['shard: [1, 2, 3]', 'shard: [1, 1, 3]'],
    ['--test-concurrency=4', '--test-concurrency=0'],
    ['--test-concurrency=4', '--test-concurrency=${{ matrix.shard }}'],
    ['--ignore-scripts --ignore-pnpmfile', '--ignore-scripts'],
    ['node-version: 24', 'node-version: 22'],
    ['needs: [unit-tests, checks]', 'needs: [unit-tests]'],
    ['CHECKS_RESULT: ${{ needs.checks.result }}', 'CHECKS_RESULT: ${{ needs.unit-tests.result }}'],
    ['      - name: Unit test shards and build checks', '      - if: false\n        name: Guard'],
    ['exit "$status"\n\n  shellcheck:', 'exit 0\n\n  shellcheck:'],
  ]) {
    assert.ok(SHARD_WORKFLOW.includes(before), before);
    const result = evaluateWorkflow(
      '.github/workflows/ci.yml',
      SHARD_WORKFLOW.replace(before, after),
      {
        commands: PNPM_COMMANDS,
        base: 'develop',
        sharded: true,
      },
    );
    assert.equal(result.status, 'undetected', before);
  }
});

test('an unknown shard runner cannot establish coverage even with an unchanged pipeline', async (t) => {
  const cwd = baseRepository(t, { ...SHARD_FIXTURE_FILES, 'scripts/shard-tests-core.mjs': '' });
  assert.equal(
    (await operation('ci-detect', { cwd, baseRef: 'main', conflict: true })).status,
    'undetected',
  );
});

test('sharded evidence needs all four current successes from one workflow run', () => {
  const detection = {
    ...DETECTION,
    sharded: true,
    detectedJobs: [
      { ...DETECTION.detectedJobs[0], expectedInstances: SHARD_NAMES.slice(0, 3) },
      { ...DETECTION.detectedJobs[0], jobId: 'build', expectedInstances: SHARD_NAMES.slice(3) },
    ],
  };
  const checks = SHARD_NAMES.map((name) => check(name, { workflowRunId: 42 }));
  // Successful jobs retained across attempts of the same run are still current.
  assert.equal(
    evidence(
      checks.map((item, index) => ({ ...item, supersededRuns: index })),
      detection,
    ).evidence,
    true,
  );
  assert.equal(evidence(checks.slice(0, -1), detection).reason, 'missing');
  assert.equal(evidence([...checks, checks[0]], detection).reason, 'ambiguous');
  for (const [override, reason] of [
    [{ workflowRunId: 43 }, 'unproven-shard-run'],
    [{ workflowRunId: undefined }, 'unproven-shard-run'],
    [{ status: 'IN_PROGRESS' }, 'pending'],
    [{ conclusion: 'FAILURE' }, 'not-success'],
    [{ conclusion: 'SKIPPED' }, 'not-success'],
    [{ workflowPath: '.github/workflows/other.yml' }, 'missing'],
    [{ event: 'push' }, 'missing'],
    [{ headSha: BOUND_COMMIT }, 'missing'],
  ]) {
    assert.equal(
      evidence([...checks.slice(0, -1), { ...checks.at(-1), ...override }], detection).reason,
      reason,
    );
  }
});

// ---------------------------------------------------------------------------------------------
// Candidate validation: the sharded opt-in, private object directories and push evidence

// Invariant: on a workflow without a `types` filter, `sharded` only opts into the reviewed sharded
// contract that `conflict` already allows.
test('ci-detect: the sharded opt-in equals the conflict contract and is off without either', async (t) => {
  const cwd = baseRepository(t, SHARD_FIXTURE_FILES);
  const input = { cwd, baseRef: 'main' };
  const sharded = await operation('ci-detect', { ...input, sharded: true });
  assert.equal(sharded.sharded, true, JSON.stringify(sharded));
  assert.equal(sharded.status, 'detected');
  assert.deepEqual(sharded, await operation('ci-detect', { ...input, conflict: true }));
  for (const off of [{}, { sharded: false }, { conflict: false, sharded: false }]) {
    const data = await operation('ci-detect', { ...input, ...off });
    assert.equal(data.status, 'undetected', JSON.stringify(off));
    assert.notEqual(data.sharded, true);
  }
  for (const value of ['true', 1, null]) {
    const envelope = await executeOperation('ci-detect', { ...input, sharded: value }, deps());
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(value));
  }
});

// Invariant: a candidate's pull request does not exist yet, so a detection asked with `sharded: true`
// needs a workflow that also runs on `opened`. A conflict or review-fix round pushes to an open pull
// request, so its detection keeps asking for `synchronize` alone.
test('ci-detect: only the sharded option requires opened in an explicit types filter', async (t) => {
  for (const [types, reasons] of [
    ['[synchronize]', ['types-without-opened']],
    ['[reopened]', ['types-without-synchronize', 'types-without-opened']],
    ['[opened, synchronize]', []],
    [null, []],
  ]) {
    const on = `on:\n  pull_request:\n${types === null ? '' : `    types: ${types}\n`}`;
    const cwd = baseRepository(t, {
      'package.json': PNPM_MANIFEST,
      '.github/workflows/ci.yml': workflow({ on }),
    });
    const input = { cwd, baseRef: 'main' };
    const candidate = await operation('ci-detect', { ...input, sharded: true });
    assert.equal(candidate.status, reasons.length === 0 ? 'detected' : 'undetected', types);
    assert.deepEqual(candidate.workflows[0].reasons, reasons, types);
    const other = reasons.filter((reason) => reason !== 'types-without-opened');
    for (const options of [{}, { sharded: false }, { conflict: true }]) {
      const label = `${types} ${JSON.stringify(options)}`;
      const data = await operation('ci-detect', { ...input, ...options });
      assert.equal(data.status, other.length === 0 ? 'detected' : 'undetected', label);
      assert.deepEqual(data.workflows[0].reasons, other, label);
    }
  }
});

// Invariant: the `opened` requirement also binds the sharded contract itself.
test('ci-detect: a sharded workflow without opened is undetected for a candidate only', async (t) => {
  const document = parseWorkflowYaml(SHARD_WORKFLOW);
  assert.equal(document.get('on').get('pull_request'), null, 'the fixture has no types filter');
  const cwd = baseRepository(t, {
    ...SHARD_FIXTURE_FILES,
    '.github/workflows/ci.yml': SHARD_WORKFLOW.replace(
      /^  pull_request:$/m,
      '  pull_request:\n    types: [synchronize]',
    ),
  });
  const input = { cwd, baseRef: 'main' };
  const candidate = await operation('ci-detect', { ...input, sharded: true });
  assert.equal(candidate.status, 'undetected');
  assert.notEqual(candidate.sharded, true);
  const conflict = await operation('ci-detect', { ...input, conflict: true });
  assert.equal(conflict.status, 'detected');
  assert.equal(conflict.sharded, true);
});

// Invariant: only the two reviewed `test` scripts have a proven shard population.
test('ci-detect: the sharded contract accepts both reviewed test scripts and no third', async (t) => {
  const manifest = JSON.parse(SHARD_FIXTURE_FILES['package.json']);
  const guard = 'node scripts/test-capabilities.mjs && node --test';
  for (const [script, status] of [
    [guard, 'detected'],
    [`${guard} --test-concurrency=4`, 'detected'],
    [`${guard} --test-concurrency=8`, 'undetected'],
  ]) {
    const cwd = baseRepository(t, {
      ...SHARD_FIXTURE_FILES,
      'package.json': JSON.stringify({
        ...manifest,
        scripts: { ...manifest.scripts, test: script },
      }),
    });
    const data = await operation('ci-detect', { cwd, baseRef: 'main', sharded: true });
    assert.equal(data.status, status, script);
  }
});

// Writes the tree of `root` plus `files` into a private object directory only, as a diff baseline
// does, and restores the checkout.
function privateTree(t, root, files) {
  const scratch = realpathSync(mkdtempSync(join(tmpdir(), 'effective-flow-private-objects-')));
  t.after(() => rmSync(scratch, { recursive: true, force: true }));
  const objectDirectory = join(scratch, 'objects');
  mkdirSync(objectDirectory);
  const env = {
    ...GIT_ENV,
    GIT_INDEX_FILE: join(scratch, 'index'),
    GIT_OBJECT_DIRECTORY: objectDirectory,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: join(root, '.git', 'objects'),
  };
  const run = (...args) => {
    const result = spawnSync('git', ['-C', root, ...args], { env, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  run('read-tree', 'HEAD');
  for (const [relative, content] of Object.entries(files)) write(root, relative, content);
  run('add', '-A');
  const tree = run('write-tree');
  git(root, 'reset', '--quiet', '--hard', 'HEAD');
  git(root, 'clean', '--quiet', '-fd');
  return { tree, objectDirectory };
}

const listing = (directory) => readdirSync(directory, { recursive: true }).sort();

async function privateIntegrity(t, root, files, extra = {}) {
  const { tree, objectDirectory } = privateTree(t, root, files);
  const before = [listing(objectDirectory), listing(join(root, '.git', 'objects'))];
  const data = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    tree,
    objectDirectory,
    ...extra,
  });
  assert.deepEqual(
    [listing(objectDirectory), listing(join(root, '.git', 'objects'))],
    before,
    'nothing is written',
  );
  return data;
}

// Invariant: a candidate tree that exists only in a private object directory is checked like any
// other tree, read-only.
test('ci-integrity: a tree in a private objectDirectory is compared without writing', async (t) => {
  const root = integrityRepository(t);
  const source = { 'src/index.js': 'export const candidate = 1;\n' };
  const unknown = privateTree(t, root, source);
  const without = await operation('ci-integrity', {
    cwd: root,
    baseRef: 'main',
    tree: unknown.tree,
  });
  assert.equal(without.status, 'missing', 'the tree is absent from the real object store');

  assert.equal((await privateIntegrity(t, root, source)).status, 'ok');
  for (const [files, path] of [
    [{ '.github/workflows/ci.yml': workflow({ on: 'on: push\n' }) }, '.github/workflows/ci.yml'],
    [{ 'package.json': JSON.stringify({ scripts: { test: 'true' } }) }, 'package.json'],
  ]) {
    const data = await privateIntegrity(t, root, files);
    assert.equal(data.status, 'changed', path);
    assert.deepEqual(
      data.differences.map((difference) => difference.path),
      [path],
    );
  }
});

test('ci-integrity: a dependency-only manifest change counts only for sharded CI', async (t) => {
  const cwd = baseRepository(t, SHARD_FIXTURE_FILES);
  const manifest = JSON.parse(SHARD_FIXTURE_FILES['package.json']);
  const dependencies = {
    'package.json': JSON.stringify({ ...manifest, devDependencies: { added: '1.0.0' } }),
  };
  assert.equal((await privateIntegrity(t, cwd, dependencies)).status, 'ok');
  const sharded = await privateIntegrity(t, cwd, dependencies, { sharded: true });
  assert.equal(sharded.status, 'changed');
  const runner = await privateIntegrity(
    t,
    cwd,
    { 'scripts/shard-tests.mjs': 'export {};\n' },
    { sharded: true },
  );
  assert.equal(runner.status, 'changed');
  assert.deepEqual(
    runner.differences.map((difference) => difference.path),
    ['scripts/shard-tests.mjs'],
  );
});

test('ci-integrity: a relative, missing or non-directory objectDirectory is refused', async (t) => {
  const root = integrityRepository(t);
  const tree = git(root, 'rev-parse', 'HEAD');
  for (const objectDirectory of [
    '.git/objects',
    '',
    join(root, 'absent'),
    join(root, 'tracked.txt'),
  ]) {
    const envelope = await executeOperation(
      'ci-integrity',
      { cwd: root, baseRef: 'main', tree, objectDirectory },
      deps(),
    );
    assert.equal(envelope.error?.code, 'INVALID_INPUT', objectDirectory);
  }
});

function pushEvidence(checks, event = 'push') {
  return matchEvidence({ detection: DETECTION, checks, headSha: HEAD_SHA, event });
}

const pushRun = (name, overrides = {}) => check(name, { event: 'push', ...overrides });

// Invariant: `event: push` proves one base commit from its push runs only, with the same outcomes as
// pull request evidence.
test('evidence: push runs prove a base commit and a pull_request run never stands in', () => {
  const first = pushRun('Unit tests (22)');
  const complete = pushEvidence([first, pushRun('Unit tests (24)')]);
  assert.equal(complete.evidence, true, JSON.stringify(complete));
  for (const [second, reason] of [
    [[check('Unit tests (24)')], 'missing'],
    [[pushRun('Unit tests (24)', { conclusion: 'FAILURE' })], 'not-success'],
    [[pushRun('Unit tests (24)', { status: 'IN_PROGRESS', conclusion: null })], 'pending'],
    [[pushRun('Unit tests (24)'), pushRun('Unit tests (24)')], 'ambiguous'],
  ]) {
    const result = pushEvidence([first, ...second]);
    assert.equal(result.evidence, false, reason);
    assert.equal(result.reason, reason);
  }
  const onlyPullRequest = pushEvidence([check('Unit tests (22)'), check('Unit tests (24)')]);
  assert.equal(onlyPullRequest.reason, 'missing');
});

test('evidence: the default event stays pull_request and an unknown event is refused', async () => {
  const checks = [pushRun('Unit tests (22)'), pushRun('Unit tests (24)')];
  assert.equal(evidence(checks).reason, 'missing');
  assert.equal(pushEvidence(checks, 'pull_request').reason, 'missing');
  for (const event of ['workflow_dispatch', '', null]) {
    const envelope = await executeOperation('ci-evidence-match', {
      detection: DETECTION,
      checks,
      headSha: HEAD_SHA,
      event,
    });
    assert.equal(envelope.error?.code, 'INVALID_INPUT', JSON.stringify(event));
  }
});
