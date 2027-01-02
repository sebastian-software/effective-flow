import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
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
  'candidate-validation-contract',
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
const expected = {
  autopilot: [
    'approved-plan-implementation-contract',
    'autopilot-hidden-mode',
    'capacity-refusal-retry-contract',
    'capture-contract',
    'concept-package-planning-contract',
    'concept-run-observer-contract',
    'scored-decisions-contract',
    'system-state-contract',
  ],
  apply: ['capacity-refusal-retry-contract', 'execution-location-contract'],
  'apply-issues': ['backlog-audit-contract', 'capacity-refusal-retry-contract'],
  'apply-review': ['capacity-refusal-retry-contract', 'execution-location-contract'],
  build: [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-profile-rendering',
    'scored-decisions-contract',
    'structure-gate',
  ],
  fix: [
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
  iterate: [
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'delegation-envelope',
    'helper-step-contract',
    'iterate-concept-decisions-contract',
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
  overview: ['overview-contracts'],
  plan: [
    'build-validation-budget-contract',
    'concept-package-planning-contract',
    'merge-gate-eval',
    'new-required-dependency-contract',
    'plan-formatting-contract',
    'scored-decisions-contract',
    'standard-workflow-fit-contract',
  ],
  refactor: [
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
  review: [
    'build-validation-budget-contract',
    'execution-location-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'helper-step-contract',
  ],
  setup: ['capacity-refusal-retry-contract', 'setup-allowlist-contract', 'structure-gate'],
};
// Group scan sets, spelled into each key of their group: every src/shared fragment, and the
// runtime-script shipping list plus the scans over every src/scripts module.
const sharedScans = [
  'automation-emission-guard',
  'candidate-validation-contract',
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
const scriptScans = [
  'concept-run-rules-contract',
  'effective-flow-mechanics',
  'execution-profile-contract',
  'plan-publication',
];
// Non-tool paths carry only their own listed files, without the common tool set.
const expectedPaths = {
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
    'candidate-validation-contract',
    'concept-run-rules-contract',
    'delegation-mandate-contract',
    'execution-profile-rendering',
    'full-suite-limits-contract',
    'top-level-gate-run-contract',
    'validation-environment-fallback-contract',
    'worker-capabilities',
  ],
  'src/scripts/autopilot.mjs': [...scriptScans, 'autopilot-core'],
  'src/scripts/autopilot-core.mjs': [
    ...scriptScans,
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
  'src/scripts/build-run-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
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
  'src/scripts/concept-decisions.mjs': [...scriptScans, 'concept-decisions-core'],
  'src/scripts/concept-decisions-core.mjs': [
    ...scriptScans,
    'autopilot-core',
    'concept-decisions-core',
    'concept-delivery-core',
    'concept-integration-core',
    'concept-run-core',
    'concept-run-end-to-end',
    'iterate-concept-decisions-contract',
  ],
  'src/scripts/concept-delivery.mjs': [...scriptScans, 'concept-delivery-core'],
  'src/scripts/concept-delivery-core.mjs': [
    ...scriptScans,
    'concept-delivery-core',
    'concept-integration-core',
    'iterate-concept-decisions-contract',
    'plan-approval-core',
    'requirement-deltas',
    'requirement-deltas-core',
  ],
  'src/scripts/concept-facts.mjs': [...scriptScans, 'concept-facts-core'],
  'src/scripts/concept-facts-core.mjs': [...scriptScans, 'concept-facts-core'],
  'src/scripts/concept-independence-core.mjs': [
    ...scriptScans,
    'concept-independence-core',
    'concept-run-core',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-parallel',
  ],
  'src/scripts/concept-integration.mjs': [
    ...scriptScans,
    'concept-integration-core',
    'concept-integration-parallel',
  ],
  'src/scripts/concept-integration-core.mjs': [
    ...scriptScans,
    'concept-integration-core',
    'concept-integration-parallel',
    'concept-run-end-to-end',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-observer-contract',
  ],
  'src/scripts/concept-run-approval.mjs': [...scriptScans, 'concept-run-approval-core'],
  'src/scripts/concept-run-approval-core.mjs': [
    ...scriptScans,
    'autopilot-core',
    'concept-delivery-core',
    'concept-integration-core',
    'concept-package-planning-contract',
    'concept-run-approval-core',
    'concept-run-core',
  ],
  'src/scripts/concept-run.mjs': [...scriptScans, 'concept-run-core', 'concept-run-parallel'],
  'src/scripts/concept-run-core.mjs': [
    ...scriptScans,
    'autopilot-core',
    'command-run-state',
    'concept-integration-core',
    'concept-integration-parallel',
    'concept-run-end-to-end',
    'concept-run-core',
    'concept-run-end-to-end-overlaps',
    'concept-run-end-to-end-parallel',
    'concept-run-end-to-end-stops',
    'concept-run-observer-contract',
    'concept-run-parallel',
  ],
  'src/scripts/config-resolve-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
    'candidate-validation-contract',
    'config-resolve',
    'merge-gate-eval',
    'merge-gate-eval-merge-origin',
    'workflow-contracts',
  ],
  'src/scripts/conflict-validation.mjs': [
    ...scriptScans,
    'candidate-validation-contract',
    'conflict-validation',
    'merge-gate-eval',
    'merge-gate-eval-merge-origin',
    'merge-gate-eval-repair',
  ],
  'src/scripts/conflict-validation-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
    'delivery-selection',
    'delivery-selection-git',
    'effective-flow-state-ledger',
    'effective-flow-state-resume',
    'plan-publication-git',
    'workflow-contracts',
  ],
  'src/scripts/effective-flow-state.mjs': [
    ...scriptScans,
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
    ...scriptScans,
    'command-run-state',
    'top-level-gate-run-contract',
  ],
  'src/scripts/effective-flow-state-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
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
    ...scriptScans,
    'backlog-audit-contract',
    'issue-buddy',
    'issue-buddy-contract',
    'issue-buddy-git',
    'issue-buddy-pass',
    'planning-check-core',
  ],
  'src/scripts/overview-core.mjs': [...scriptScans, 'overview-core'],
  'src/scripts/pilot-measurement-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
    'flow-upgrade-merge',
    'plan-approval',
    'requirement-deltas',
  ],
  'src/scripts/plan-approval-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
    'build-lib',
    'concept-facts-core',
    'fence-scan-growth',
    'new-required-dependency-contract',
    'plan-lint',
    'planning-batch-contract',
    'standard-workflow-fit-contract',
  ],
  'src/scripts/plan-publication-core.mjs': [
    ...scriptScans,
    'concept-independence-core',
    'concept-integration-core',
    'issue-buddy-pass',
    'plan-publication-git',
    'planning-check-core',
  ],
  'src/scripts/planning-check-core.mjs': [
    ...scriptScans,
    'issue-buddy-pass',
    'plan-publication-git',
    'planning-check-core',
  ],
  'src/scripts/process-runner.mjs': [
    ...scriptScans,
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
    ...scriptScans,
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
    ...scriptScans,
    'candidate-validation-contract',
    'remote-tracker',
    'remote-tracker-draft-classify',
    'remote-tracker-foreign-reads',
    'remote-tracker-operations-reference',
    'remote-tracker-polling-cli',
    'remote-tracker-snapshots',
  ],
  'src/scripts/remote-tracker-github-core.mjs': [
    ...scriptScans,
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
    ...scriptScans,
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
  'src/shared/autopilot-blockers.md': [
    ...sharedScans,
    'approved-plan-implementation-contract',
    'autopilot-hidden-mode',
    'concept-package-planning-contract',
    'issue-security-stop-contract',
    'scored-decisions-contract',
  ],
  'src/shared/autopilot-concept-end.md': [...sharedScans, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-integration.md': [...sharedScans, 'concept-run-observer-contract'],
  'src/shared/autopilot-concept-package.md': [...sharedScans, 'concept-package-planning-contract'],
  'src/shared/autopilot-concept-parallel.md': [
    ...sharedScans,
    'concept-run-observer-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/autopilot-concept-restart.md': [
    ...sharedScans,
    'concept-run-local-contract',
    'concept-run-observer-contract',
  ],
  'src/shared/autopilot-concept-run.md': [
    ...sharedScans,
    'concept-run-local-contract',
    'concept-run-observer-contract',
  ],
  'src/shared/autopilot-concept-security-stop.md': [
    ...sharedScans,
    'concept-run-local-contract',
    'concept-run-observer-contract',
  ],
  'src/shared/autopilot-delivery-conflict.md': [
    ...sharedScans,
    'autopilot-delivery-base',
    'capacity-refusal-retry-contract',
    'concept-run-local-contract',
    'concept-run-observer-contract',
    'scored-decisions-contract',
  ],
  'src/shared/autopilot-intent-gates.md': [...sharedScans, 'approved-plan-implementation-contract'],
  'src/scripts/setup-status-core.mjs': [
    ...scriptScans,
    'build-lib',
    'candidate-validation-contract',
    'setup-status-core',
  ],
  'src/shared/build-delegated-run.md': [
    ...sharedScans,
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
  'src/shared/capacity-refusal-retry.md': [...sharedScans, 'capacity-refusal-retry-contract'],
  'src/shared/classify-only-validation.md': [...sharedScans, 'capacity-refusal-retry-contract'],
  'src/shared/caller-owned-commit.md': [
    ...sharedScans,
    'iterate-concept-decisions-contract',
    'iterate-quick-validation-contract',
  ],
  'src/shared/iterate-concept-decisions.md': [...sharedScans, 'iterate-concept-decisions-contract'],
  'src/shared/iterate-concept-pull-request.md': [
    ...sharedScans,
    'iterate-concept-decisions-contract',
  ],
  'src/shared/cleanup-autopilot-ledgers.md': [
    ...sharedScans,
    'cleanup-concept-runs-contract',
    'concept-package-planning-contract',
  ],
  'src/shared/cleanup-concept-runs.md': [...sharedScans, 'cleanup-concept-runs-contract'],
  'src/shared/concept-delivery.md': [...sharedScans],
  'src/shared/concept-plan-check.md': [
    ...sharedScans,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/concept-run-rules.md': [
    ...sharedScans,
    'capacity-refusal-retry-contract',
    'concept-package-planning-contract',
    'no-improvised-polling-contract',
    'scored-decisions-contract',
    'validation-environment-fallback-contract',
  ],
  'src/shared/concept-run-thread-wait.md': [
    ...sharedScans,
    'concept-package-planning-contract',
    'concept-run-observer-contract',
    'no-improvised-polling-contract',
  ],
  'src/shared/build-run-contract.md': [
    ...sharedScans,
    'build-validation-budget-contract',
    'iterate-quick-validation-contract',
  ],
  'src/shared/candidate-validation.md': [...sharedScans],
  'src/shared/candidate-validation-refactor.md': [...sharedScans],
  'src/shared/config-migration.md': [...sharedScans, 'execution-location-contract'],
  'src/shared/deferred-gate-continuation.md': [...sharedScans, 'merge-gate-eval'],
  'src/shared/delegation-mandate.md': [
    ...sharedScans,
    'execution-profile-rendering',
    'focus-digest-guard',
    'merge-gate-eval',
  ],
  'src/shared/environment-signature-classes.md': [
    ...sharedScans,
    'build-validation-budget-contract',
    'capacity-refusal-retry-contract',
    'execution-profile-rendering',
    'merge-gate-conflict-validation-contract',
  ],
  'src/shared/full-suite-limits.md': [
    ...sharedScans,
    'build-validation-budget-contract',
    'execution-profile-rendering',
  ],
  'src/shared/harness-branch-reuse.md': [...sharedScans],
  'src/shared/goal-completion.md': [...sharedScans, 'build-lib', 'execution-profile-rendering'],
  'src/shared/host-pr-watch.md': [...sharedScans, 'capture-contract'],
  'src/shared/existing-weakness-definition.md': [
    ...sharedScans,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/existing-weakness-question.md': [
    ...sharedScans,
    'concept-package-planning-contract',
    'issue-security-stop-contract',
  ],
  'src/shared/issue-buddy-security-stop.md': [...sharedScans, 'issue-security-stop-contract'],
  'src/shared/issue-tracker.md': [...sharedScans],
  'src/shared/issue-weakness-check.md': [...sharedScans, 'issue-security-stop-contract'],
  'src/shared/material-change-gate.md': [
    ...sharedScans,
    'approved-plan-implementation-contract',
    'system-state-contract',
  ],
  'src/shared/merge-gate-configured-reviewer.md': [...sharedScans, 'repair-attempt-contract'],
  'src/shared/merge-gate-delegated-run.md': [
    ...sharedScans,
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
    ...sharedScans,
    'backlog-audit-contract',
    'build-validation-budget-contract',
    'capture-contract',
    'execution-profile-rendering',
    'scored-decisions-contract',
    'setup-status-core',
    'triage-contract',
  ],
  'src/shared/new-required-dependency.md': [...sharedScans, 'new-required-dependency-contract'],
  'src/shared/next-steps.md': [...sharedScans, 'build-lib', 'capture-contract', 'triage-contract'],
  'src/shared/overview-card.md': [...sharedScans, 'overview-contracts'],
  'src/shared/plan-approval.md': [...sharedScans, 'concept-approval-contract', 'plan-approval'],
  'src/shared/pilot-measurement-workflow.md': [
    ...sharedScans,
    'execution-profile-rendering',
    'execution-profile-workflow-contract',
  ],
  'src/shared/plan-concept-package.md': [...sharedScans],
  'src/shared/pr-review-comments.md': [
    ...sharedScans,
    'merge-gate-eval',
    'scored-decisions-contract',
  ],
  'src/shared/pr-review-integration.md': [...sharedScans, 'scored-decisions-contract'],
  'src/shared/pr-thread-bound-writer.md': [...sharedScans, 'concept-run-observer-contract'],
  'src/shared/refactor-capacity-recovery.md': [...sharedScans, 'capacity-refusal-retry-contract'],
  'src/shared/review-scope.md': [...sharedScans],
  'src/shared/scored-decisions.md': [
    ...sharedScans,
    'new-required-dependency-contract',
    'scored-decisions-contract',
  ],
  'src/shared/setup-advanced-settings.md': [
    ...sharedScans,
    'capacity-refusal-retry-contract',
    'system-state-contract',
  ],
  'src/shared/setup-allowlist.md': [...sharedScans, 'setup-allowlist-contract'],
  'src/shared/setup-targeted-change.md': [
    ...sharedScans,
    'capacity-refusal-retry-contract',
    'system-state-contract',
  ],
  'src/shared/top-level-gate-run.md': [
    ...sharedScans,
    'capacity-refusal-retry-contract',
    'concept-run-local-contract',
    'concept-run-observer-contract',
    'fix-validation-budget-contract',
    'merge-gate-eval',
  ],
  'src/shared/unattended-planning-package.md': [
    ...sharedScans,
    'concept-package-planning-contract',
  ],
  'src/shared/unattended-planning.md': [
    ...sharedScans,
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
    ...sharedScans,
    'build-lib',
    'execution-location-contract',
  ],
  'src/shared/validation-environment-continuation.md': [
    ...sharedScans,
    'build-validation-budget-contract',
    'validation-environment-fallback-contract',
  ],
  'src/shared/verification-evidence.md': [...sharedScans, 'build-validation-budget-contract'],
  'src/shared/waiting.md': [
    ...sharedScans,
    'concept-run-local-contract',
    'merge-gate-eval',
    'no-improvised-polling-contract',
  ],
  'src/shared/worktree-integration.md': [
    ...sharedScans,
    'execution-location-contract',
    'iterate-quick-validation-contract',
    'merge-gate-eval',
    'scored-decisions-contract',
    'validation-environment-fallback-contract',
  ],
};
const path = (tool) => `src/tools/${tool}.md`;
// The selector sorts test names, so `plan-publication` precedes `plan-publication-git`.
const files = (names) => [...new Set(names)].sort().map((name) => `test/${name}.test.mjs`);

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

// Invariant: a stale mapping entry fails this suite, not a later targeted round.
test('every mapped test file exists in the checkout', () => {
  const all = selectTests([...Object.keys(expected).map(path), ...Object.keys(expectedPaths)]);
  assert.deepEqual(all.unsupported, []);
  const root = fileURLToPath(new URL('..', import.meta.url));
  for (const file of all.files) assert.ok(existsSync(join(root, file)), file);
});

// Invariant: a mapped fragment eagerly included in a worker body changes rendered agent bodies, so
// its key selects the rendering tests.
test('mapped fragments included by worker bodies select the rendering tests', () => {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const agents = join(root, 'src/agents');
  const included = new Set();
  for (const name of readdirSync(agents).filter((entry) => entry.endsWith('.md'))) {
    const body = readFileSync(join(agents, name), 'utf8');
    for (const [, fragment] of body.matchAll(/^```include\n([\w-]+)\n```$/gm))
      included.add(`src/shared/${fragment}.md`);
  }
  const mapped = [...included].filter((source) => Object.hasOwn(expectedPaths, source));
  assert.ok(mapped.includes('src/shared/full-suite-limits.md'));
  for (const source of mapped)
    assert.ok(
      expectedPaths[source].includes('execution-profile-rendering'),
      `${source}: missing execution-profile-rendering`,
    );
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
    // The third historical failure, the native baseline comparison, was removed with its test.
    failures: ['merge-gate-eval', 'workflow-contracts'],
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
    // Paths mapped since then drop out of the unsupported report; the rest stay reported.
    for (const unmapped of selectTests(paths).unsupported) assert.ok(result.err.includes(unmapped));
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

// One mapped key per group beside an unmapped path: the group's exact files run once and the
// unmapped path is reported, never silently dropped.
const groupCases = {
  tool: [path('setup'), files([...common, ...expected.setup])],
  shared: ['src/shared/next-steps.md', files(expectedPaths['src/shared/next-steps.md'])],
  script: [
    'src/scripts/plan-lint-core.mjs',
    files(expectedPaths['src/scripts/plan-lint-core.mjs']),
  ],
  documentation: ['AGENTS.md', files(expectedPaths['AGENTS.md'])],
};
for (const [group, [mapped, wanted]] of Object.entries(groupCases)) {
  test(`mixed ${group} input runs its exact selection once and reports the unmapped path`, () => {
    const result = invoke([mapped, 'docs/old.md']);
    assert.equal(result.code, 0);
    assert.equal(result.out, `${wanted.join('\n')}\n`);
    assert.match(result.err, /partial coverage; left to the full-suite point\):\ndocs\/old\.md\n/);
    assert.doesNotMatch(result.err, /no mapped tests/);
    assert.equal(result.calls.length, 1);
    assert.deepEqual(result.calls[0][1], ['test', ...wanted]);
  });
}

// Invariant: an all-unsupported round is reported as no coverage, never as advice to run the full
// suite: status 3, the fixed marker line as the last stderr line, no child and no stdout.
for (const argv of [
  ['unknown.md'],
  ['--list', 'unknown.md'],
  ['docs/old.md', 'src/shared/new.md'],
]) {
  test(`all-unsupported input ${JSON.stringify(argv)} reports no coverage without a runner`, () => {
    const result = invoke(argv, {
      stat: () => {
        throw new Error('must not inspect');
      },
    });
    assert.equal(result.code, 3);
    assert.ok(
      result.err.endsWith(
        'workflow-contract-tests: no mapped tests; unsupported paths are left to the full-suite point\n',
      ),
    );
    for (const unsupported of argv.filter((arg) => arg !== '--list'))
      assert.ok(result.err.includes(`\n${unsupported}\n`), unsupported);
    assert.doesNotMatch(result.err, /pnpm test|partial coverage/);
    assert.match(result.err, /^Unsupported paths \(not covered; left to the full-suite point\):\n/);
    assert.deepEqual(result.calls, []);
    assert.equal(result.out, '');
  });
}

// Invariant: no message of the selector recommends the full suite; usage names the marker meaning.
test('usage and messages carry no full-suite advice', () => {
  const help = invoke(['--help']).out;
  assert.doesNotMatch(help, /pnpm test\b(?!:)/);
  assert.match(help, /left to the full-suite point/);
  assert.match(help, /status 3/);
  assert.doesNotMatch(invoke([path('apply'), 'docs/old.md']).err, /pnpm test\b(?!:)/);
});

for (const argv of [[], ['--list']]) {
  test(`no paths ${JSON.stringify(argv)} is a usage error without a runner`, () => {
    const result = invoke(argv);
    assert.equal(result.code, 1);
    assert.match(result.err, /No repository-relative paths given/);
    assert.doesNotMatch(result.err, /no mapped tests/);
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
