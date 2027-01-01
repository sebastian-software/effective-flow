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
Unmapped paths are reported as unsupported and left to the full-suite point.
Exit status 3 with the no-mapped-tests marker line means no coverage, not a test failure.`;
// Authoritative over the exit status: a passed-through child status can be any value, 3 included.
export const NO_MAPPED_TESTS_MARKER =
  'workflow-contract-tests: no mapped tests; unsupported paths are left to the full-suite point';
export const NO_MAPPED_TESTS_STATUS = 3;

// These files assert on every tool source (including rendered output and closure scans).
// Inventory and per-workflow rationale: docs/developer-guide/build-system.md.
const COMMON = [
  'automation-emission-guard',
  'build-lib',
  'candidate-validation-contract',
  'context-budget',
  'delegation-mandate-contract',
  'effective-flow-mechanics',
  'execution-profile-contract',
  'full-suite-limits-contract',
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
// Grouped mapping: each key lists its files explicitly; these sets are spelled into the keys of
// their group, never added by path prefix. Rationale: docs/developer-guide/build-system.md.
// These files scan every src/shared fragment and assert on each one.
const SHARED_SCANS = [
  'automation-emission-guard',
  'candidate-validation-contract',
  'delegation-mandate-contract',
  'execution-profile-contract',
  'full-suite-limits-contract',
  'generated-memory-state-contract',
  'helper-call-shape-contract',
  'issue-assessment-contract',
  'issue-buddy-contract',
  'memory-state-contract',
  'model-tiers-contract',
  'plan-review-result-line-contract',
  'planning-batch-contract',
  'retro-contracts',
  'review-depth-contract',
  'runtime-dir-migration-contract',
  'runtime-state-safety-contract',
  'same-worker-correction-contract',
  'subagent-progress-contract',
  'top-level-gate-run-contract',
  'unattended-planning-contract',
  'validation-case-order-contract',
  'worker-edit-path-contract',
  'workflow-contracts',
  'worktree-lifecycle-contract',
];
// These files guard RUNTIME_SCRIPT_FILES shipping or scan every src/scripts module.
const SCRIPT_SCANS = ['effective-flow-mechanics', 'execution-profile-contract', 'plan-publication'];
const MAPPING = {
  '.github/workflows/ci.yml': [
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'shard-tests',
    'workflow-contracts',
  ],
  'AGENTS.md': ['build-lib', 'structure-gate', 'workflow-contracts'],
  'README.md.src': ['build-lib'],
  'docs/adr/top-level-gate-runs.md': ['build-lib'],
  'docs/developer-guide/build-system.md': [
    'build-lib',
    'focus-contracts',
    'session-contracts',
    'workflow-contracts',
  ],
  'docs/developer-guide/skill-ownership.json': [
    'build-lib',
    'retro-contracts',
    'setup-status-core',
    'workflow-contracts',
  ],
  'package.json': [
    'build-source-repository',
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'test-capabilities',
    'workflow-contracts',
  ],
  'scripts/shard-tests-core.mjs': [
    'await-ci-gate-core',
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'shard-tests',
  ],
  'scripts/shard-tests.mjs': [
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'shard-tests',
  ],
  'scripts/shard-weights.json': [
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'shard-tests',
  ],
  'scripts/test-capabilities.mjs': [
    'candidate-validation-contract',
    'conflict-validation',
    'setup-status-core',
    'shard-tests',
    'test-capabilities',
  ],
  'src/agents/code-validator.md': [
    'build-lib',
    'build-validation-budget-contract',
    'candidate-validation-contract',
    'capacity-refusal-retry-contract',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'iterate-quick-validation-contract',
    'merge-gate-conflict-validation-contract',
    'merge-gate-eval',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
    'worker-capabilities',
  ],
  'src/agents/test-writer.md': [
    'build-lib',
    'build-validation-budget-contract',
    'candidate-validation-contract',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
    'worker-capabilities',
  ],
  'src/scripts/build-run-core.mjs': [
    ...SCRIPT_SCANS,
    'build-context-basis',
    'build-context-evidence-contract',
    'build-run',
    'build-run-archive-retention',
    'build-run-evidence-completion',
    'build-run-handback-ownership',
    'build-run-harness-branch',
    'candidate-validation-contract',
    'effective-flow-state-git',
    'model-tiers-contract',
    'validation-environment-fallback-contract',
  ],
  'src/scripts/claude-settings-core.mjs': [
    ...SCRIPT_SCANS,
    'candidate-validation-contract',
    'effective-flow-state-git',
    'effective-flow-state-harness',
    'merge-gate-run-record',
    'overview-contracts',
    'remote-tracker',
    'setup-allowlist-contract',
    'setup-status-core',
    'structure-gate',
  ],
  'src/scripts/concept-facts.mjs': [...SCRIPT_SCANS, 'concept-facts-core'],
  'src/scripts/concept-facts-core.mjs': [...SCRIPT_SCANS, 'concept-facts-core'],
  'src/scripts/config-resolve-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-core',
    'candidate-validation-contract',
    'capacity-wait',
    'config-resolve',
    'conflict-validation',
    'effective-flow-mechanics-git',
    'effective-flow-state-harness',
    'runtime-state-safety-contract',
    'setup-status-core',
    'structure-gate',
    'tool-name-suggest',
    'workflow-contracts',
  ],
  'src/scripts/config-resolve.mjs': [
    ...SCRIPT_SCANS,
    'candidate-validation-contract',
    'config-resolve',
    'merge-gate-eval',
    'merge-gate-eval-merge-origin',
    'workflow-contracts',
  ],
  'src/scripts/conflict-validation.mjs': [
    ...SCRIPT_SCANS,
    'candidate-validation-contract',
    'conflict-validation',
    'merge-gate-eval',
    'merge-gate-eval-merge-origin',
    'merge-gate-eval-repair',
  ],
  'src/scripts/conflict-validation-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-delivery-base',
    'build-validation-budget-contract',
    'candidate-validation-contract',
    'conflict-validation',
    'effective-flow-state-harness',
    'full-suite-limits-contract',
    'merge-gate-conflict-validation-contract',
    'merge-gate-eval',
    'setup-status-core',
    'workflow-contracts',
  ],
  'src/scripts/delivery-selection-core.mjs': [
    ...SCRIPT_SCANS,
    'delivery-selection',
    'delivery-selection-git',
    'effective-flow-state-ledger',
    'effective-flow-state-resume',
    'plan-publication-git',
    'workflow-contracts',
  ],
  'src/scripts/effective-flow-state.mjs': [
    ...SCRIPT_SCANS,
    'command-run-state',
    'effective-flow-state',
    'effective-flow-state-commit',
    'effective-flow-state-git',
    'effective-flow-state-ledger',
    'effective-flow-state-memory',
    'effective-flow-state-presence',
    'effective-flow-state-review',
    'effective-flow-state-worktree',
    'merge-gate-eval',
    'merge-gate-run-record',
    'planning-claim',
  ],
  'src/scripts/effective-flow-state-core.mjs': [
    ...SCRIPT_SCANS,
    'build-run-handback-ownership',
    'command-run-state',
    'effective-flow-state',
    'effective-flow-state-commit',
    'effective-flow-state-git',
    'effective-flow-state-harness',
    'effective-flow-state-ledger',
    'effective-flow-state-memory',
    'effective-flow-state-pr-wake',
    'effective-flow-state-presence',
    'effective-flow-state-resume',
    'effective-flow-state-review',
    'effective-flow-state-worktree',
    'memory-state-contract',
    'merge-gate-report',
    'merge-gate-run-record',
    'overview-core',
    'planning-claim',
    'setup-allowlist-contract',
    'top-level-gate-run-contract',
    'worktree-lifecycle-contract',
  ],
  'src/scripts/effective-flow-state-worktree-core.mjs': [
    ...SCRIPT_SCANS,
    'build-run-handback-ownership',
    'delivery-selection',
    'effective-flow-state-git',
    'effective-flow-state-resume',
    'effective-flow-state-worktree',
    'worktree-lifecycle-contract',
  ],
  'src/scripts/issue-buddy-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-contract',
    'issue-buddy',
    'issue-buddy-contract',
    'issue-buddy-git',
    'issue-buddy-pass',
  ],
  'src/scripts/pilot-measurement-core.mjs': [
    ...SCRIPT_SCANS,
    'cleanup-pilot-reservations',
    'execution-profile-workflow-contract',
    'pilot-measurement',
    'pilot-measurement-adoption',
    'pilot-measurement-contract',
    'pilot-measurement-git',
    'pilot-measurement-orphans',
    'pilot-measurement-timing',
  ],
  'src/scripts/plan-lint-core.mjs': [
    ...SCRIPT_SCANS,
    'build-lib',
    'concept-facts-core',
    'fence-scan-growth',
    'new-required-dependency-contract',
    'plan-lint',
    'planning-batch-contract',
    'standard-workflow-fit-contract',
  ],
  'src/scripts/plan-publication-core.mjs': [
    ...SCRIPT_SCANS,
    'issue-buddy-pass',
    'plan-publication-git',
  ],
  'src/scripts/process-runner.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-core',
    'autopilot-delivery-base',
    'backlog-audit-core',
    'build-context-evidence-contract',
    'build-run-handback-ownership',
    'candidate-validation-contract',
    'capability-specs-core',
    'capture-core',
    'effective-flow-mechanics-git',
    'effective-flow-state-commit',
    'effective-flow-state-git',
    'effective-flow-state-review',
    'effective-flow-state-worktree',
    'flow-upgrade-candidate',
    'flow-upgrade-hidden',
    'flow-upgrade-merge',
    'flow-upgrade-record',
    'flow-upgrade-resume',
    'flow-upgrade-tracker',
    'foundation-acceptance',
    'foundation-core',
    'issue-buddy',
    'issue-buddy-flat-planning',
    'issue-buddy-git',
    'issue-plan-core',
    'issue-state-sync',
    'merge-gate-handoff',
    'overview-core',
    'plan-approval',
    'plan-approval-core',
    'plan-lint',
    'plan-overlap-core',
    'plan-publication-git',
    'pr-delivery-git-core',
    'process-runner',
    'remote-tracker',
    'remote-tracker-input-file',
    'remote-tracker-operations-reference',
    'repair-attempt-core',
    'requirement-deltas',
    'requirement-deltas-core',
    'requirement-deltas-forge-squash-gitea',
    'requirement-deltas-hidden-core',
    'runtime-state-guard',
    'structure-gate',
    'system-state-core',
    'triage-core',
    'verification-evidence',
    'workflow-contracts',
  ],
  'src/scripts/remote-tracker-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-core',
    'candidate-validation-contract',
    'capture-core',
    'effective-flow-state-harness',
    'eval-fixture-fidelity',
    'iterate-eval',
    'merge-gate-eval',
    'merge-gate-helper-calls-contract',
    'outcome-continuation-exercise',
    'overview-contracts',
    'plan-publication-git',
    'remote-tracker',
    'remote-tracker-argv',
    'remote-tracker-draft-classify',
    'remote-tracker-foreign-reads',
    'remote-tracker-operations-reference',
    'remote-tracker-polling-cli',
    'remote-tracker-snapshots',
    'triage-core',
    'workflow-contracts',
  ],
  'src/scripts/remote-tracker-forgejo-core.mjs': [
    ...SCRIPT_SCANS,
    'candidate-validation-contract',
    'remote-tracker',
    'remote-tracker-draft-classify',
    'remote-tracker-foreign-reads',
    'remote-tracker-operations-reference',
    'remote-tracker-polling-cli',
    'remote-tracker-snapshots',
  ],
  'src/scripts/remote-tracker-github-core.mjs': [
    ...SCRIPT_SCANS,
    'candidate-validation-contract',
    'plan-publication-git',
    'remote-tracker',
    'remote-tracker-draft-classify',
    'remote-tracker-foreign-reads',
    'remote-tracker-operations-reference',
    'remote-tracker-polling-cli',
    'remote-tracker-snapshots',
  ],
  'src/scripts/remote-tracker-shared-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-appendix-core',
    'next-steps-eval',
    'plan-publication-git',
    'remote-tracker',
  ],
  'src/scripts/requirement-deltas-merge-core.mjs': [
    'plan-approval-core',
    'process-runner',
    'requirement-deltas',
    'requirement-deltas-core',
    'system-state-core',
  ],
  'src/scripts/requirement-deltas-hidden-core.mjs': [
    ...SCRIPT_SCANS,
    'requirement-deltas-hidden-core',
  ],
  'src/scripts/requirement-deltas-delivery-core.mjs': [
    ...SCRIPT_SCANS,
    'delivery-selection-git',
    'remote-tracker',
    'requirement-deltas',
    'requirement-deltas-hidden-core',
  ],
  'src/scripts/setup-status-core.mjs': [
    ...SCRIPT_SCANS,
    'build-lib',
    'candidate-validation-contract',
    'setup-status-core',
  ],
  'src/shared/build-delegated-run.md': [
    ...SHARED_SCANS,
    'build-lib',
    'build-report-path-contract',
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'check-exit-status-contract',
    'diff-baseline',
    'effective-flow-mechanics',
    'execution-location-contract',
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
    'iterate-quick-validation-contract',
    'model-selection',
    'scored-decisions-contract',
    'session-contracts',
    'validation-environment-fallback-contract',
  ],
  'src/shared/build-run-contract.md': [
    ...SHARED_SCANS,
    'build-validation-budget-contract',
    'iterate-quick-validation-contract',
  ],
  'src/shared/caller-owned-commit.md': [...SHARED_SCANS, 'iterate-quick-validation-contract'],
  'src/shared/candidate-validation.md': [...SHARED_SCANS],
  'src/shared/candidate-validation-refactor.md': [...SHARED_SCANS],
  'src/shared/config-migration.md': [...SHARED_SCANS, 'execution-location-contract'],
  'src/shared/deferred-gate-continuation.md': [...SHARED_SCANS, 'merge-gate-eval'],
  'src/shared/delegation-mandate.md': [
    ...SHARED_SCANS,
    'execution-profile-rendering',
    'focus-digest-guard',
    'merge-gate-eval',
  ],
  'src/shared/environment-signature-classes.md': [
    ...SHARED_SCANS,
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-profile-rendering',
    'merge-gate-conflict-validation-contract',
  ],
  'src/shared/full-suite-limits.md': [
    ...SHARED_SCANS,
    'build-validation-budget-contract',
    'execution-profile-rendering',
  ],
  'src/shared/goal-completion.md': [...SHARED_SCANS, 'build-lib', 'execution-profile-rendering'],
  'src/shared/host-pr-watch.md': [...SHARED_SCANS, 'capture-contract'],
  'src/shared/issue-tracker.md': [...SHARED_SCANS],
  'src/shared/merge-gate-configured-reviewer.md': [...SHARED_SCANS, 'repair-attempt-contract'],
  'src/shared/merge-gate-delegated-run.md': [
    ...SHARED_SCANS,
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'iterate-quick-validation-contract',
    'merge-gate-conflict-validation-contract',
    'merge-gate-eval',
    'merge-gate-helper-calls-contract',
    'merge-gate-report',
    'repair-attempt-contract',
    'session-contracts',
  ],
  'src/shared/model-tiers.md': [
    ...SHARED_SCANS,
    'backlog-audit-contract',
    'build-validation-budget-contract',
    'capture-contract',
    'execution-profile-rendering',
    'scored-decisions-contract',
    'setup-status-core',
    'triage-contract',
  ],
  'src/shared/next-steps.md': [...SHARED_SCANS, 'build-lib', 'capture-contract', 'triage-contract'],
  'src/shared/pilot-measurement-workflow.md': [
    ...SHARED_SCANS,
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
  ],
  'src/shared/plan-concept-package.md': [...SHARED_SCANS],
  'src/shared/pr-review-comments.md': [
    ...SHARED_SCANS,
    'merge-gate-eval',
    'scored-decisions-contract',
  ],
  'src/shared/pr-review-integration.md': [...SHARED_SCANS, 'scored-decisions-contract'],
  'src/shared/review-scope.md': [...SHARED_SCANS],
  'src/shared/scored-decisions.md': [
    ...SHARED_SCANS,
    'new-required-dependency-contract',
    'scored-decisions-contract',
  ],
  'src/shared/setup-advanced-settings.md': [
    ...SHARED_SCANS,
    'capacity-refusal-retry-contract',
    'system-state-contract',
  ],
  'src/shared/setup-allowlist.md': [...SHARED_SCANS, 'setup-allowlist-contract'],
  'src/shared/setup-targeted-change.md': [
    ...SHARED_SCANS,
    'capacity-refusal-retry-contract',
    'system-state-contract',
  ],
  'src/shared/top-level-gate-run.md': [
    ...SHARED_SCANS,
    'fix-validation-budget-contract',
    'merge-gate-eval',
  ],
  'src/shared/unattended-planning.md': [
    ...SHARED_SCANS,
    'new-required-dependency-contract',
    'plan-formatting-contract',
    'scored-decisions-contract',
    'session-contracts',
    'standard-workflow-fit-contract',
  ],
  'src/shared/unresolved-review-report.md': [
    ...SHARED_SCANS,
    'build-lib',
    'execution-location-contract',
  ],
  'src/shared/verification-evidence.md': [...SHARED_SCANS, 'build-validation-budget-contract'],
  'src/shared/waiting.md': [...SHARED_SCANS, 'merge-gate-eval', 'no-improvised-polling-contract'],
  'src/shared/worktree-integration.md': [
    ...SHARED_SCANS,
    'execution-location-contract',
    'iterate-quick-validation-contract',
    'merge-gate-eval',
    'scored-decisions-contract',
    'validation-environment-fallback-contract',
  ],
  'src/tools/apply.md': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'src/tools/apply-issues.md': ['backlog-audit-contract', 'capacity-refusal-retry-contract'],
  'src/tools/apply-review.md': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'src/tools/build.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-profile-rendering',
    'scored-decisions-contract',
    'structure-gate',
  ],
  'src/tools/fix.md': [
    'build-validation-budget-contract',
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
  'src/tools/iterate.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'delegation-envelope',
    'helper-step-contract',
    'iterate-quick-validation-contract',
    'repair-attempt-contract',
    'validation-environment-fallback-contract',
  ],
  'src/tools/merge-gate.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-location-contract',
    'merge-gate-eval',
    'merge-gate-helper-calls-contract',
    'merge-gate-report',
  ],
  'src/tools/plan.md': [
    'build-validation-budget-contract',
    'merge-gate-eval',
    'new-required-dependency-contract',
    'plan-formatting-contract',
    'scored-decisions-contract',
    'standard-workflow-fit-contract',
  ],
  'src/tools/refactor.md': [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'diff-baseline',
    'execution-location-contract',
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
    'iterate-quick-validation-contract',
    'refactor-review-lifecycle-contract',
    'scored-decisions-contract',
  ],
  'src/tools/review.md': [
    'build-validation-budget-contract',
    'execution-location-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'helper-step-contract',
  ],
  'src/tools/setup.md': [
    'capacity-refusal-retry-contract',
    'setup-allowlist-contract',
    'structure-gate',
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
  const toolTests = supported.some((path) => path.startsWith('src/tools/')) ? COMMON : [];
  return {
    files: [...new Set([...toolTests, ...supported.flatMap((path) => MAPPING[path])])]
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
    if (!paths.length) throw new Error('No repository-relative paths given.');
    const { files, unsupported } = selectTests(paths);
    if (unsupported.length) {
      stderr.write(
        `Unsupported paths (${files.length ? 'partial coverage' : 'not covered'}; left to the full-suite point):\n${unsupported.join('\n')}\n`,
      );
    }
    // No coverage is a result, not a failure: launch nothing and report the fixed marker line.
    if (!files.length) {
      stderr.write(`${NO_MAPPED_TESTS_MARKER}\n`);
      return NO_MAPPED_TESTS_STATUS;
    }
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
