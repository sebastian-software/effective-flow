import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runWorkflowContractTests, selectTests } from '../scripts/workflow-contract-tests.mjs';

// Independent inventory: assert exact file sets, including cross-cutting scans and the four
// PR #864 regression assertions (workflow-contracts, model-tiers, execution-profile-workflow).
const common = [
  'automation-emission-guard',
  'build-lib',
  'context-budget',
  'delegation-mandate-contract',
  'effective-flow-mechanics',
  'execution-profile-contract',
  'generated-memory-state-contract',
  'helper-call-shape-contract',
  'issue-assessment-contract',
  'issue-buddy-contract',
  'memory-state-contract',
  'model-tiers-contract',
  'plan-review-result-line-contract',
  'planning-batch-contract',
  'review-depth-contract',
  'runtime-dir-migration-contract',
  'runtime-state-safety-contract',
  'session-contracts',
  'setup-status-core',
  'subagent-progress-contract',
  'top-level-gate-run-contract',
  'unattended-planning-contract',
  'workflow-contracts',
  'worktree-lifecycle-contract',
];
const expected = {
  apply: ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'apply-issues': ['backlog-audit-contract', 'capacity-refusal-retry-contract'],
  'apply-review': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  fix: [
    'build-validation-budget-contract',
    'codex-native-profiles',
    'diff-baseline',
    'execution-location-contract',
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
    'fix-validation-budget-contract',
    'iterate-quick-validation-contract',
    'model-selection',
    'same-worker-correction-contract',
    'scored-decisions-contract',
  ],
  iterate: [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'delegation-envelope',
    'helper-step-contract',
    'iterate-quick-validation-contract',
    'repair-attempt-contract',
    'validation-environment-fallback-contract',
  ],
  'merge-gate': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-location-contract',
    'merge-gate-eval',
    'merge-gate-helper-calls-contract',
    'merge-gate-report',
  ],
  refactor: [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'codex-native-profiles',
    'diff-baseline',
    'execution-location-contract',
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
    'iterate-quick-validation-contract',
    'refactor-review-lifecycle-contract',
    'scored-decisions-contract',
  ],
};
// Non-tool paths carry only their own directly justified tests, without the common tool set.
const expectedPaths = {
  'scripts/compare-native-agent-baseline.mjs': [
    'compare-native-agent-baseline',
    'execution-profile-rendering',
  ],
  'src/agents/code-validator.md': [
    'build-lib',
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'compare-native-agent-baseline',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'iterate-quick-validation-contract',
    'merge-gate-conflict-validation-contract',
    'merge-gate-eval',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
  ],
  'src/agents/test-writer.md': [
    'build-lib',
    'build-validation-budget-contract',
    'compare-native-agent-baseline',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
  ],
  'src/shared/deferred-gate-continuation.md': [
    'merge-gate-eval',
    'top-level-gate-run-contract',
    'workflow-contracts',
  ],
  'src/shared/delegation-mandate.md': [
    'compare-native-agent-baseline',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'focus-digest-guard',
    'merge-gate-eval',
    'model-tiers-contract',
    'subagent-progress-contract',
    'top-level-gate-run-contract',
  ],
  'src/shared/merge-gate-delegated-run.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'helper-call-shape-contract',
    'iterate-quick-validation-contract',
    'merge-gate-conflict-validation-contract',
    'merge-gate-eval',
    'merge-gate-helper-calls-contract',
    'merge-gate-report',
    'model-tiers-contract',
    'repair-attempt-contract',
    'session-contracts',
    'top-level-gate-run-contract',
    'workflow-contracts',
    'worktree-lifecycle-contract',
  ],
  'src/shared/pr-review-comments.md': [
    'merge-gate-eval',
    'scored-decisions-contract',
    'unattended-planning-contract',
    'workflow-contracts',
  ],
  'src/shared/scored-decisions.md': ['scored-decisions-contract', 'workflow-contracts'],
  'src/shared/top-level-gate-run.md': [
    'fix-validation-budget-contract',
    'helper-call-shape-contract',
    'merge-gate-eval',
    'top-level-gate-run-contract',
  ],
  'src/shared/waiting.md': [
    'merge-gate-eval',
    'model-tiers-contract',
    'no-improvised-polling-contract',
  ],
};
const path = (tool) => `src/tools/${tool}.md`;
const files = (names) => names.map((name) => `test/${name}.test.mjs`).sort();

for (const [tool, extra] of Object.entries(expected)) {
  test(`${tool} selects exactly its inventoried contract files`, () => {
    assert.deepEqual(selectTests([path(tool)]), {
      files: files([...common, ...extra]),
      unsupported: [],
    });
  });
}

for (const [source, names] of Object.entries(expectedPaths)) {
  test(`${source} selects exactly its inventoried contract files in isolation`, () => {
    assert.deepEqual(selectTests([source]), { files: files(names), unsupported: [] });
  });
}

test('selection is a deterministic deduplicated union independent of input order', () => {
  const paths = Object.keys(expected).map(path);
  const wanted = files([...new Set([...common, ...Object.values(expected).flat()])]);
  assert.deepEqual(selectTests([...paths, ...paths]).files, wanted);
  assert.deepEqual(selectTests(paths.reverse()).files, wanted);
});

function invoke(argv, overrides = {}) {
  let out = '';
  let err = '';
  const calls = [];
  const code = runWorkflowContractTests(argv, {
    stdout: {
      write: (text) => {
        out += text;
      },
    },
    stderr: {
      write: (text) => {
        err += text;
      },
    },
    run: (...args) => {
      calls.push(args);
      return { status: 0 };
    },
    ...overrides,
  });
  return { code, out, err, calls };
}

// Relevant paths from the pinned base/head diffs, including both sides of any renames.
// The fixtures are lexical and never require those historical commits at test time.
const historicalCases = [
  {
    pr: 966,
    paths: [
      'scripts/compare-native-agent-baseline.mjs',
      'src/agents/code-validator.md',
      'src/agents/test-writer.md',
      'src/shared/top-level-gate-run.md',
      'src/tools/fix.md',
      'docs/developer-guide/build-system.md',
    ],
    failures: ['compare-native-agent-baseline', 'merge-gate-eval', 'workflow-contracts'],
  },
  {
    pr: 967,
    paths: [
      'src/shared/deferred-gate-continuation.md',
      'src/shared/delegation-mandate.md',
      'src/shared/merge-gate-delegated-run.md',
      'src/shared/pr-review-comments.md',
      'src/shared/top-level-gate-run.md',
      'src/shared/waiting.md',
      'src/tools/fix.md',
      'src/tools/iterate.md',
      'docs/developer-guide/build-system.md',
    ],
    failures: [
      'focus-digest-guard',
      'model-tiers-contract',
      'scored-decisions-contract',
      'unattended-planning-contract',
      'merge-gate-eval',
    ],
  },
  {
    pr: 968,
    paths: [
      'src/shared/merge-gate-delegated-run.md',
      'src/tools/merge-gate.md',
      'src/shared/merge-gate-delegation-contract.md',
      'docs/developer-guide/build-system.md',
    ],
    failures: ['worktree-lifecycle-contract'],
  },
];

for (const { pr, paths, failures } of historicalCases) {
  test(`PR #${pr} changed paths select every historically failing file`, () => {
    const result = invoke(['--list', ...paths]);
    assert.equal(result.code, 0);
    assert.deepEqual(result.calls, []);
    assert.match(result.err, /partial coverage/);
    const selected = new Set(result.out.trim().split('\n'));
    for (const file of files(failures)) assert.ok(selected.has(file), `${pr}: missing ${file}`);
  });
}

test('mixed narrow sources forward their exact deduplicated union once', () => {
  const waiting = 'src/shared/waiting.md';
  const delegated = 'src/shared/merge-gate-delegated-run.md';
  const wanted = files([...new Set([...expectedPaths[waiting], ...expectedPaths[delegated]])]);
  const result = invoke([delegated, waiting, delegated, 'docs/old.md']);
  assert.equal(result.code, 0);
  assert.equal(result.out, `${wanted.join('\n')}\n`);
  assert.match(result.err, /partial coverage/);
  assert.equal(result.calls.length, 1);
  assert.deepEqual(result.calls[0][1], ['test', ...wanted]);
});

test('a renamed source stays selectable by its missing old path', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'workflow-contract-rename-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const oldPath = 'src/shared/waiting.md';
  const newPath = 'src/shared/renamed-waiting.md';
  const wanted = files(expectedPaths[oldPath]);
  mkdirSync(join(root, dirname(oldPath)), { recursive: true });
  mkdirSync(join(root, 'test'));
  writeFileSync(join(root, oldPath), '');
  renameSync(join(root, oldPath), join(root, newPath));
  for (const file of wanted) writeFileSync(join(root, file), '');
  assert.equal(existsSync(join(root, oldPath)), false);

  const result = invoke(['--list', oldPath, newPath], { root });
  assert.equal(result.code, 0);
  assert.equal(result.out, `${wanted.join('\n')}\n`);
  assert.match(result.err, /partial coverage/);
  assert.ok(result.err.includes(newPath));
  assert.deepEqual(result.calls, []);
});

test('list-only prints real mapped files and never launches tests', () => {
  const result = invoke(['--list', path('apply')]);
  assert.equal(result.code, 0);
  assert.equal(result.out, `${files([...common, ...expected.apply]).join('\n')}\n`);
  assert.equal(result.err, '');
  assert.deepEqual(result.calls, []);
});

test('execution forwards the printed selection once through pnpm test with no shell', () => {
  const result = invoke([path('apply'), path('apply')]);
  assert.equal(result.code, 0);
  assert.equal(result.calls.length, 1);
  const [command, argv, options] = result.calls[0];
  assert.equal(command, 'pnpm');
  assert.deepEqual(argv, ['test', ...result.out.trim().split('\n')]);
  assert.equal(options.stdio, 'inherit');
  assert.equal(options.shell, false);
  assert.equal(options.cwd, fileURLToPath(new URL('..', import.meta.url)));
});

for (const list of [[], ['--list']]) {
  test(`mixed input reports partial coverage and ${list.length ? 'lists' : 'runs'} mapped files`, () => {
    const result = invoke([
      ...list,
      path('apply'),
      'docs/old.md',
      'src/shared/new.md',
      'docs/old.md',
    ]);
    assert.equal(result.code, 0);
    assert.match(result.err, /partial coverage/);
    assert.match(result.err, /docs\/old.md\nsrc\/shared\/new.md/);
    assert.equal(result.calls.length, list.length ? 0 : 1);
    assert.ok(result.out.includes('test/workflow-contracts.test.mjs'));
  });
}

for (const argv of [[], ['--list'], ['unknown.md'], ['--list', 'unknown.md']]) {
  test(`empty selection ${JSON.stringify(argv)} fails without a runner`, () => {
    const result = invoke(argv);
    assert.equal(result.code, 1);
    assert.match(result.err, /No mapped test files selected.*pnpm test/);
    assert.deepEqual(result.calls, []);
    assert.equal(result.out, '');
  });
}

for (const invalid of [
  '/src/tools/apply.md',
  '../apply.md',
  './src/tools/apply.md',
  'src//tools/apply.md',
  'src/../tools/apply.md',
  'C:/src/tools/apply.md',
  'src\\tools\\apply.md',
  'src/tools/apply.md\n',
  '',
  '--',
  '--unknown',
]) {
  test(`invalid input ${JSON.stringify(invalid)} fails before running mapped files`, () => {
    const result = invoke([path('apply'), invalid]);
    assert.equal(result.code, 1);
    assert.deepEqual(result.calls, []);
    assert.equal(result.out, '');
  });
}

test('shell metacharacters in unsupported paths are data and never forwarded', () => {
  const result = invoke([path('apply'), '$(touch-pwned).md', 'x;touch-pwned.md']);
  assert.equal(result.code, 0);
  assert.match(result.err, /\$\(touch-pwned\)\.md/);
  assert.deepEqual(result.calls[0][1], ['test', ...files([...common, ...expected.apply])]);
});

for (const list of [[], ['--list']]) {
  test(`a missing mapped file blocks the entire ${list.length ? 'listing' : 'run'}`, () => {
    const result = invoke([...list, path('apply')], {
      stat: () => {
        throw new Error('ENOENT');
      },
    });
    assert.equal(result.code, 1);
    assert.match(
      result.err,
      /Mapped test file unavailable: test\/automation-emission-guard.test.mjs: ENOENT/,
    );
    assert.deepEqual(result.calls, []);
    assert.equal(result.out, '');
  });
}

test('a directory in place of a mapped file blocks execution', () => {
  const result = invoke([path('apply')], { stat: () => ({ isFile: () => false }) });
  assert.equal(result.code, 1);
  assert.match(result.err, /not a regular file/);
  assert.deepEqual(result.calls, []);
});

test('test and preflight exit statuses propagate unchanged', () => {
  for (const status of [0, 1, 7, 124]) {
    assert.equal(invoke([path('apply')], { run: () => ({ status }) }).code, status);
  }
});

test('spawn errors and missing statuses fail with their cause', () => {
  for (const result of [{ error: new Error('spawn pnpm ENOENT') }, { status: null }]) {
    const actual = invoke([path('apply')], { run: () => result });
    assert.equal(actual.code, 1);
    assert.match(actual.err, /spawn pnpm ENOENT|no exit status/);
  }
});

test('termination by signal fails with the conventional signal exit status', () => {
  const result = invoke([path('apply')], { run: () => ({ status: null, signal: 'SIGTERM' }) });
  assert.equal(result.code, 143);
  assert.match(result.err, /terminated by SIGTERM/);
});

test('help succeeds without test discovery or execution', () => {
  const result = invoke(['--help'], {
    stat: () => {
      throw new Error('must not inspect');
    },
  });
  assert.equal(result.code, 0);
  assert.match(result.out, /Usage: pnpm test:workflow-contracts/);
  assert.deepEqual(result.calls, []);
});
