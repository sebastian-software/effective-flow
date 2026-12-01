#!/usr/bin/env node

// Repository tooling only. Select whole files: test title changes must not reduce coverage.
import { spawnSync } from 'node:child_process';
import { statSync } from 'node:fs';
import { constants } from 'node:os';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const USAGE = `Usage: pnpm test:workflow-contracts [--list] <repository-relative-path> ...
Pass explicit changed paths, including both sides of renames.
Unmapped paths need additional verification; use pnpm test for the full suite.`;

// These files assert on every tool source (including rendered output and closure scans).
// Inventory and per-workflow rationale: docs/developer-guide/build-system.md.
const COMMON = [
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
const MAPPING = {
  'src/tools/apply.md': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'src/tools/apply-issues.md': ['backlog-audit-contract', 'capacity-refusal-retry-contract'],
  'src/tools/apply-review.md': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'src/tools/iterate.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'delegation-envelope',
    'helper-step-contract',
    'iterate-quick-validation-contract',
    'repair-attempt-contract',
    'validation-environment-fallback-contract',
  ],
  'src/tools/refactor.md': [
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

// Deliberately lexical: deleted/renamed source paths need not exist. Reject ambiguous forms
// instead of silently normalizing them into a supported path.
function validPath(path) {
  return (
    path.length > 0 &&
    !/[\\\s\x00-\x1f\x7f:]/.test(path) &&
    !path.startsWith('/') &&
    path.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
  );
}

export function selectTests(paths) {
  const invalid = paths.filter((path) => !validPath(path));
  if (invalid.length)
    throw new Error(`Invalid repository-relative paths: ${invalid.map(JSON.stringify).join(', ')}`);
  const supported = [...new Set(paths.filter((path) => Object.hasOwn(MAPPING, path)))].sort();
  return {
    files: [...new Set(supported.flatMap((path) => [...COMMON, ...MAPPING[path]]))]
      .sort()
      .map((name) => `test/${name}.test.mjs`),
    unsupported: [...new Set(paths.filter((path) => !Object.hasOwn(MAPPING, path)))].sort(),
  };
}

export function runWorkflowContractTests(
  argv,
  {
    root = ROOT,
    run = spawnSync,
    stat = statSync,
    stdout = process.stdout,
    stderr = process.stderr,
  } = {},
) {
  try {
    if (argv.length === 1 && argv[0] === '--help') {
      stdout.write(`${USAGE}\n`);
      return 0;
    }
    const list = argv.includes('--list');
    const paths = argv.filter((arg) => arg !== '--list');
    if (paths.some((arg) => arg.startsWith('-')))
      throw new Error('Unknown option; only --list and --help are supported.');
    const { files, unsupported } = selectTests(paths);
    if (unsupported.length) {
      stderr.write(
        `Unsupported paths (partial coverage; use pnpm test for full verification):\n${unsupported.join('\n')}\n`,
      );
    }
    if (!files.length)
      throw new Error('No mapped test files selected; run pnpm test for the full suite.');
    // Check the entire selection before launching anything, also in list-only mode.
    for (const file of files) {
      try {
        if (!stat(resolve(root, file)).isFile()) throw new Error('not a regular file');
      } catch (error) {
        throw new Error(`Mapped test file unavailable: ${file}: ${error.message}`, {
          cause: error,
        });
      }
    }
    stdout.write(`${files.join('\n')}\n`);
    if (list) return 0;
    // Preserve pnpm test's capability preflight. Only fixed mapped files enter the child argv.
    const result = run('pnpm', ['test', ...files], { cwd: root, stdio: 'inherit', shell: false });
    if (result.error) throw result.error;
    if (result.signal) {
      stderr.write(`workflow-contract-tests: pnpm test terminated by ${result.signal}\n`);
      return 128 + (constants.signals[result.signal] ?? 1);
    }
    if (!Number.isInteger(result.status)) throw new Error('pnpm test returned no exit status.');
    return result.status;
  } catch (error) {
    stderr.write(`workflow-contract-tests: ${error.message}\n${USAGE}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runWorkflowContractTests(process.argv.slice(2));
}
