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
  'concept-run-rules-contract',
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
  'concept-run-rules-contract',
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
const SCRIPT_SCANS = [
  'concept-run-rules-contract',
  'effective-flow-mechanics',
  'execution-profile-contract',
  'plan-publication',
];
const MAPPING = {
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
  'src/agents/code-validator.md': [
    'build-lib',
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'concept-run-rules-contract',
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
    'concept-run-rules-contract',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
    'worker-capabilities',
  ],
  'src/scripts/autopilot-core.mjs': [
    ...SCRIPT_SCANS,
    'approved-plan-implementation-contract',
    'autopilot-core',
    'autopilot-delivery-base',
    'command-run-state',
    'concept-decisions-core',
    'concept-integration-core',
    'concept-run-core',
    'issue-buddy',
    'overview-core',
    'planning-claim',
    'remote-tracker',
    'scored-decisions-contract',
  ],
  'src/scripts/autopilot.mjs': [...SCRIPT_SCANS, 'autopilot-core'],
  'src/scripts/claude-settings-core.mjs': [
    ...SCRIPT_SCANS,
    'effective-flow-state-git',
    'effective-flow-state-harness',
    'merge-gate-run-record',
    'overview-contracts',
    'remote-tracker',
    'setup-allowlist-contract',
    'setup-status-core',
    'structure-gate',
  ],
  'src/scripts/concept-decisions.mjs': [...SCRIPT_SCANS, 'concept-decisions-core'],
  'src/scripts/concept-decisions-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-core',
    'concept-decisions-core',
    'concept-delivery-core',
    'concept-integration-core',
    'concept-run-core',
    'concept-run-end-to-end',
    'iterate-concept-decisions-contract',
  ],
  'src/scripts/concept-delivery.mjs': [...SCRIPT_SCANS, 'concept-delivery-core'],
  'src/scripts/concept-delivery-core.mjs': [
    ...SCRIPT_SCANS,
    'concept-delivery-core',
    'concept-integration-core',
    'iterate-concept-decisions-contract',
    'plan-approval-core',
    'requirement-deltas',
    'requirement-deltas-core',
  ],
  'src/scripts/concept-facts.mjs': [...SCRIPT_SCANS, 'concept-facts-core'],
  'src/scripts/concept-facts-core.mjs': [...SCRIPT_SCANS, 'concept-facts-core'],
  'src/scripts/concept-independence-core.mjs': [
    ...SCRIPT_SCANS,
    'concept-independence-core',
    'concept-run-core',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-parallel',
  ],
  'src/scripts/concept-integration.mjs': [
    ...SCRIPT_SCANS,
    'concept-integration-core',
    'concept-integration-parallel',
  ],
  'src/scripts/concept-integration-core.mjs': [
    ...SCRIPT_SCANS,
    'concept-integration-core',
    'concept-integration-parallel',
    'concept-run-end-to-end',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-observer-contract',
  ],
  'src/scripts/concept-run-approval.mjs': [...SCRIPT_SCANS, 'concept-run-approval-core'],
  'src/scripts/concept-run-approval-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-core',
    'concept-delivery-core',
    'concept-integration-core',
    'concept-package-planning-contract',
    'concept-run-approval-core',
    'concept-run-core',
  ],
  'src/scripts/concept-run.mjs': [...SCRIPT_SCANS, 'concept-run-core', 'concept-run-parallel'],
  'src/scripts/concept-run-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-core',
    'command-run-state',
    'concept-integration-core',
    'concept-integration-parallel',
    'concept-run-core',
    'concept-run-end-to-end',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-observer-contract',
    'concept-run-parallel',
  ],
  'src/scripts/config-resolve-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-core',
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
  'src/scripts/effective-flow-state-command-run-core.mjs': [
    ...SCRIPT_SCANS,
    'command-run-state',
    'top-level-gate-run-contract',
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
    'concept-integration-core',
    'delivery-selection',
    'effective-flow-state-git',
    'effective-flow-state-resume',
    'effective-flow-state-worktree',
    'iterate-concept-decisions-contract',
    'worktree-lifecycle-contract',
  ],
  'src/scripts/issue-buddy-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-contract',
    'issue-buddy',
    'issue-buddy-contract',
    'issue-buddy-git',
    'issue-buddy-pass',
    'planning-check-core',
  ],
  'src/scripts/overview-core.mjs': [...SCRIPT_SCANS, 'overview-core'],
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
  'src/scripts/plan-approval.mjs': [
    ...SCRIPT_SCANS,
    'flow-upgrade-merge',
    'plan-approval',
    'requirement-deltas',
  ],
  'src/scripts/plan-approval-core.mjs': [
    ...SCRIPT_SCANS,
    'autopilot-core',
    'concept-run-approval-core',
    'concept-run-core',
    'flow-upgrade-candidate',
    'flow-upgrade-cli',
    'flow-upgrade-hidden',
    'flow-upgrade-merge',
    'flow-upgrade-resume',
    'foundation-acceptance',
    'foundation-core',
    'issue-plan-core',
    'issue-state-sync',
    'plan-approval',
    'plan-approval-core',
    'plan-overlap-core',
    'plan-publication-git',
    'requirement-deltas',
    'requirement-deltas-core',
    'requirement-deltas-hidden-core',
  ],
  'src/scripts/plan-lint-core.mjs': [
    ...SCRIPT_SCANS,
    'build-lib',
    'concept-facts-core',
    'new-required-dependency-contract',
    'plan-lint',
    'planning-batch-contract',
    'standard-workflow-fit-contract',
  ],
  'src/scripts/plan-publication-core.mjs': [
    ...SCRIPT_SCANS,
    'concept-independence-core',
    'concept-integration-core',
    'issue-buddy-pass',
    'plan-publication-git',
    'planning-check-core',
  ],
  'src/scripts/planning-check-core.mjs': [
    ...SCRIPT_SCANS,
    'issue-buddy-pass',
    'plan-publication-git',
    'planning-check-core',
  ],
  'src/scripts/remote-tracker-core.mjs': [
    ...SCRIPT_SCANS,
    'backlog-audit-core',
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
    'remote-tracker',
    'remote-tracker-draft-classify',
    'remote-tracker-foreign-reads',
    'remote-tracker-operations-reference',
    'remote-tracker-polling-cli',
    'remote-tracker-snapshots',
  ],
  'src/scripts/remote-tracker-github-core.mjs': [
    ...SCRIPT_SCANS,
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
    'concept-delivery-core',
    'concept-run-rules-contract',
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
  'src/scripts/setup-status-core.mjs': [...SCRIPT_SCANS, 'build-lib', 'setup-status-core'],
  'src/shared/autopilot-blockers.md': [
    ...SHARED_SCANS,
    'approved-plan-implementation-contract',
    'autopilot-hidden-mode',
    'concept-package-planning-contract',
    'issue-security-stop-contract',
    'scored-decisions-contract',
  ],
  'src/shared/autopilot-concept-end.md': [...SHARED_SCANS, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-integration.md': [...SHARED_SCANS, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-package.md': [...SHARED_SCANS, 'concept-package-planning-contract'],
  'src/shared/autopilot-concept-parallel.md': [
    ...SHARED_SCANS,
    'concept-run-observer-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/autopilot-concept-restart.md': [...SHARED_SCANS, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-run.md': [...SHARED_SCANS, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-security-stop.md': [
    ...SHARED_SCANS,
    'concept-run-observer-contract',
  ],
  'src/shared/autopilot-delivery-conflict.md': [
    ...SHARED_SCANS,
    'autopilot-delivery-base',
    'capacity-refusal-retry-contract',
    'concept-run-observer-contract',
    'scored-decisions-contract',
  ],
  'src/shared/autopilot-intent-gates.md': [
    ...SHARED_SCANS,
    'approved-plan-implementation-contract',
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
  'src/shared/capacity-refusal-retry.md': [...SHARED_SCANS, 'capacity-refusal-retry-contract'],
  'src/shared/caller-owned-commit.md': [
    ...SHARED_SCANS,
    'iterate-concept-decisions-contract',
    'iterate-quick-validation-contract',
  ],
  'src/shared/iterate-concept-decisions.md': [
    ...SHARED_SCANS,
    'iterate-concept-decisions-contract',
  ],
  'src/shared/iterate-concept-pull-request.md': [
    ...SHARED_SCANS,
    'iterate-concept-decisions-contract',
  ],
  'src/shared/classify-only-validation.md': [...SHARED_SCANS, 'capacity-refusal-retry-contract'],
  'src/shared/cleanup-autopilot-ledgers.md': [
    ...SHARED_SCANS,
    'cleanup-concept-runs-contract',
    'concept-package-planning-contract',
  ],
  'src/shared/cleanup-concept-runs.md': [...SHARED_SCANS, 'cleanup-concept-runs-contract'],
  'src/shared/concept-delivery.md': [...SHARED_SCANS],
  'src/shared/concept-plan-check.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/concept-run-rules.md': [
    ...SHARED_SCANS,
    'capacity-refusal-retry-contract',
    'concept-package-planning-contract',
    'no-improvised-polling-contract',
    'scored-decisions-contract',
    'validation-environment-fallback-contract',
  ],
  'src/shared/concept-run-thread-wait.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
    'concept-run-observer-contract',
    'no-improvised-polling-contract',
  ],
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
  'src/shared/harness-branch-reuse.md': [...SHARED_SCANS],
  'src/shared/host-pr-watch.md': [...SHARED_SCANS, 'capture-contract'],
  'src/shared/existing-weakness-question.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/issue-weakness-reach.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/issue-buddy-security-stop.md': [...SHARED_SCANS, 'issue-security-stop-contract'],
  'src/shared/issue-tracker.md': [...SHARED_SCANS],
  'src/shared/issue-weakness-check.md': [...SHARED_SCANS, 'issue-security-stop-contract'],
  'src/shared/material-change-gate.md': [
    ...SHARED_SCANS,
    'approved-plan-implementation-contract',
    'system-state-contract',
  ],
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
  'src/shared/new-required-dependency.md': [...SHARED_SCANS, 'new-required-dependency-contract'],
  'src/shared/next-steps.md': [...SHARED_SCANS, 'build-lib', 'capture-contract', 'triage-contract'],
  'src/shared/overview-card.md': [...SHARED_SCANS, 'overview-contracts'],
  'src/shared/plan-approval.md': [...SHARED_SCANS, 'concept-approval-contract', 'plan-approval'],
  'src/shared/plan-concept-package.md': [...SHARED_SCANS],
  'src/shared/pr-review-comments.md': [
    ...SHARED_SCANS,
    'merge-gate-eval',
    'scored-decisions-contract',
  ],
  'src/shared/pr-review-integration.md': [...SHARED_SCANS, 'scored-decisions-contract'],
  'src/shared/pr-thread-bound-writer.md': [...SHARED_SCANS, 'concept-run-observer-contract'],
  'src/shared/refactor-capacity-recovery.md': [...SHARED_SCANS, 'capacity-refusal-retry-contract'],
  'src/shared/review-scope.md': [...SHARED_SCANS],
  'src/shared/scored-decisions.md': [
    ...SHARED_SCANS,
    'new-required-dependency-contract',
    'scored-decisions-contract',
  ],
  'src/shared/setup-allowlist.md': [...SHARED_SCANS, 'setup-allowlist-contract'],
  'src/shared/top-level-gate-run.md': [
    ...SHARED_SCANS,
    'capacity-refusal-retry-contract',
    'concept-run-observer-contract',
    'fix-validation-budget-contract',
    'merge-gate-eval',
  ],
  'src/shared/unattended-planning-package.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
  ],
  'src/shared/unattended-planning.md': [
    ...SHARED_SCANS,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
    'new-required-dependency-contract',
    'plan-formatting-contract',
    'scored-decisions-contract',
    'session-contracts',
    'standard-workflow-fit-contract',
    'system-state-contract',
  ],
  'src/shared/unresolved-review-report.md': [
    ...SHARED_SCANS,
    'build-lib',
    'execution-location-contract',
  ],
  'src/shared/validation-environment-continuation.md': [
    ...SHARED_SCANS,
    'build-validation-budget-contract',
    'validation-environment-fallback-contract',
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
  'src/tools/autopilot.md': [
    'approved-plan-implementation-contract',
    'autopilot-hidden-mode',
    'capacity-refusal-retry-contract',
    'capture-contract',
    'concept-package-planning-contract',
    'concept-run-observer-contract',
    'scored-decisions-contract',
    'system-state-contract',
  ],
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
    'iterate-concept-decisions-contract',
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
  'src/tools/overview.md': ['overview-contracts'],
  'src/tools/plan.md': [
    'build-validation-budget-contract',
    'concept-package-planning-contract',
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
