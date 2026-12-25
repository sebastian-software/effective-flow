import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractFrontmatter,
  resolveAgentTier,
  parseExecutionProfileContract,
  assertExecutionProfileContract,
  EXECUTION_PROFILE_GATE_REASONS,
  EXECUTION_PROFILE_FALLBACKS,
  EXECUTION_PROFILE_PILOT_CONTROL_OUTCOMES,
  EXECUTION_PROFILE_TRANSFER_FIELDS,
} from '../build-lib.mjs';

const ROOT = new URL('..', import.meta.url);
const CONTEXT = 'src/shared/execution-profiles.md';
const executionProfileSource = readFileSync(
  new URL('src/shared/execution-profiles.md', ROOT),
  'utf8',
);
const executionProfileContract = parseExecutionProfileContract(executionProfileSource, {
  context: CONTEXT,
});

const EXPECTED_GATE_EVIDENCE = [
  'The trusted caller region carries no `Caller: iterate` line',
  'Complete profile mapping, a spawn mechanism that takes the Fast values, no host override that erases the distinction, and on a portable build a harness qualified in the generation snapshot with the installed Fast-mapping identity',
  'Approved affected-domain evidence shows no authentication, authorization, or trust-boundary change',
  'Approved scope contains no destructive data operation',
  'Approved scope contains no data, schema, or compatibility migration',
  'Affected paths and approved source show no concurrency or shared-ownership change',
  'Affected paths and approved source show no unsafe-language or unsafe-runtime surface',
  'No public compatibility contract changes',
  'No unresolved merge conflict',
  'Exact allowed paths and one owner per path',
  'Cross-packet and cross-domain dependencies are resolved',
  'The source passed the owning workflow approval gate; completion and repository-native validation are measurable; required decisions are closed',
  'Every preceding row passed',
];

const EXPECTED_DECISION_MAPPINGS = [
  ['gate-selected-quality', 'first-exclusion', 'quality', 'none', 'false'],
  ['profile-unavailable-before-spawn', 'profile-unavailable', 'quality', 'none', 'false'],
  ['fast-admission-changed-before-spawn', 'eligible', 'quality', 'admission-changed', 'false'],
  ['fast-spawn-rejected-after-attempt', 'eligible', 'quality', 'spawn-rejected', 'true'],
  ['fast-worker-abort-after-attempt', 'eligible', 'quality', 'worker-abort', 'true'],
  ['fast-missing-context-escalation', 'eligible', 'quality', 'missing-context', 'true'],
  ['fast-scope-growth-escalation', 'eligible', 'quality', 'scope-growth', 'true'],
  ['fast-new-decision-escalation', 'eligible', 'quality', 'new-decision', 'true'],
  ['fast-requirements-mismatch-escalation', 'eligible', 'quality', 'requirements-mismatch', 'true'],
  ['fast-keywordless-resume-exhausted', 'eligible', 'quality', 'keywordless-exhausted', 'true'],
  ['fast-scope-incident-escalation', 'eligible', 'quality', 'scope-incident', 'true'],
].map(([event, gateDecision, selectedProfile, fallback, fastAttemptConsumed]) => ({
  event,
  gateDecision,
  selectedProfile,
  fallback,
  fastAttemptConsumed,
}));

const PROHIBITED_FAST_ACTIVATION_PATTERNS = [
  /\b(?:spawn_agent|spawn|delegate)\b[^\n]{0,120}\bfast\b/i,
  /\b(?:request|route)\b[^\n]{0,120}\bfast\s+(?:profile|worker|model|implementation)\b/i,
  /\b(?:request|route)\b[^\n]{0,120}\b(?:profile|model)\s*[:=]\s*["'`]?fast\b/i,
  /^\s*(?:model|execution_profile|executionProfile|selectedProfile|implementationProfile|profile)\s*[:=]\s*["'`]?fast\b/im,
  /\{\{AGENT:[^}\n]*fast[^}\n]*\}\}/i,
  /\beffective-flow-[\w-]*fast[\w-]*\b/i,
];

const EXPECTED_WORKERS = [
  'acceptance-reviewer',
  'code-documenter',
  'code-validator',
  'docs-writer',
  'e2e-tester',
  'frontend-reviewer',
  'generic-implementer',
  'generic-product-implementer',
  'generic-product-reviewer',
  'marketing-writer',
  'merge-conflict-resolver',
  'nodejs-implementer',
  'nodejs-reviewer',
  'rust-implementer',
  'rust-reviewer',
  'test-writer',
  'ui-implementer',
];

const EXPECTED_FAST_WORKERS = [
  'generic-implementer',
  'generic-product-implementer',
  'nodejs-implementer',
  'rust-implementer',
  'ui-implementer',
];

const EXPECTED_TOOLS = [
  'apply',
  'apply-issues',
  'apply-plan',
  'apply-review',
  'apply-review-commit-mechanics',
  'apply-review-remote',
  'autopilot',
  'backlog-audit',
  'build',
  'capture',
  'cleanup',
  'commit',
  'concept',
  'concept-review',
  'deliver',
  'docs',
  'fix',
  'flow-upgrade',
  'focus',
  'foundation',
  'investigate',
  'issue-buddy',
  'iterate',
  'maintain',
  'merge-gate',
  'overview',
  'plan',
  'plan-issue',
  'plan-review',
  'pr',
  'pr-review',
  'refactor',
  'retro',
  'review',
  'setup',
  'triage',
  'version',
];

const EXPECTED_RUNTIME_SCRIPTS = [
  'autopilot-appendix-core.mjs',
  'autopilot-core.mjs',
  'autopilot.mjs',
  'backlog-audit-core.mjs',
  'backlog-audit.mjs',
  'build-run-core.mjs',
  'build-run.mjs',
  'canonical-json-core.mjs',
  'capability-specs-core.mjs',
  'capability-specs.mjs',
  'capacity-wait-core.mjs',
  'capacity-wait.mjs',
  'capture-core.mjs',
  'capture.mjs',
  'claude-settings-core.mjs',
  'concept-facts-core.mjs',
  'config-resolve-core.mjs',
  'config-resolve.mjs',
  'conflict-validation-core.mjs',
  'conflict-validation.mjs',
  'dated-name-allocation.mjs',
  'delegation-envelope-core.mjs',
  'delegation-envelope.mjs',
  'delivery-selection-core.mjs',
  'delivery-selection.mjs',
  'diff-baseline-core.mjs',
  'diff-baseline.mjs',
  'effective-flow-mechanics-core.mjs',
  'effective-flow-mechanics.mjs',
  'effective-flow-state-command-run-core.mjs',
  'effective-flow-state-commit-core.mjs',
  'effective-flow-state-core.mjs',
  'effective-flow-state-harness-core.mjs',
  'effective-flow-state-ledger-core.mjs',
  'effective-flow-state-memory-core.mjs',
  'effective-flow-state-merge-gate-core.mjs',
  'effective-flow-state-planning-claim-core.mjs',
  'effective-flow-state-pr-wake-core.mjs',
  'effective-flow-state-pr-watch-qualification-core.mjs',
  'effective-flow-state-presence-core.mjs',
  'effective-flow-state-recovery-core.mjs',
  'effective-flow-state-review-core.mjs',
  'effective-flow-state-worktree-core.mjs',
  'effective-flow-state.mjs',
  'flow-upgrade-activation-core.mjs',
  'flow-upgrade-candidate-core.mjs',
  'flow-upgrade-core.mjs',
  'flow-upgrade-inventory-core.mjs',
  'flow-upgrade-ledger-core.mjs',
  'flow-upgrade-record-core.mjs',
  'flow-upgrade-tracker-core.mjs',
  'flow-upgrade.mjs',
  'foundation-core.mjs',
  'foundation.mjs',
  'issue-buddy-core.mjs',
  'issue-buddy.mjs',
  'issue-intake-core.mjs',
  'issue-plan-core.mjs',
  'issue-plan.mjs',
  'issue-state-sync-core.mjs',
  'issue-state-sync-discover-core.mjs',
  'issue-state-sync-forge-core.mjs',
  'issue-state-sync-mark-core.mjs',
  'issue-state-sync-session-core.mjs',
  'issue-state-sync.mjs',
  'merge-gate-handoff-core.mjs',
  'merge-gate-handoff.mjs',
  'merge-gate-ready-snapshot-core.mjs',
  'merge-gate-ready-snapshot.mjs',
  'merge-gate-report-render.mjs',
  'merge-gate-report-schema.mjs',
  'model-selection-core.mjs',
  'model-selection.mjs',
  'overview-core.mjs',
  'overview.mjs',
  'path-trust-core.mjs',
  'pilot-measurement-core.mjs',
  'pilot-measurement-protocol.mjs',
  'pilot-measurement.mjs',
  'plan-approval-core.mjs',
  'plan-approval.mjs',
  'plan-lint-core.mjs',
  'plan-lint.mjs',
  'plan-overlap-core.mjs',
  'plan-overlap.mjs',
  'plan-publication-core.mjs',
  'plan-publication.mjs',
  'pr-delivery-git-core.mjs',
  'process-runner.mjs',
  'protected-validation-core.mjs',
  'protected-validation-protocol.mjs',
  'remote-tracker-core.mjs',
  'remote-tracker-decomposition-core.mjs',
  'remote-tracker-forgejo-core.mjs',
  'remote-tracker-github-core.mjs',
  'remote-tracker-ledger-core.mjs',
  'remote-tracker-shared-core.mjs',
  'remote-tracker.mjs',
  'repair-attempt-core.mjs',
  'repair-attempt.mjs',
  'requirement-deltas-core.mjs',
  'requirement-deltas-delivery-core.mjs',
  'requirement-deltas-forge-attempt-core.mjs',
  'requirement-deltas-forge-squash-core.mjs',
  'requirement-deltas-forge-squash-forgejo-core.mjs',
  'requirement-deltas-forge-squash-github-core.mjs',
  'requirement-deltas-hidden-core.mjs',
  'requirement-deltas-merge-core.mjs',
  'requirement-deltas-parse-core.mjs',
  'requirement-deltas.mjs',
  'review-report-render.mjs',
  'runtime-file-primitives.mjs',
  'runtime-state-guard.mjs',
  'session-timing-core.mjs',
  'session-timing.mjs',
  'setup-status-core.mjs',
  'setup-status.mjs',
  'structure-gate-core.mjs',
  'structure-gate.mjs',
  'system-state-core.mjs',
  'system-state-forms-core.mjs',
  'system-state-links-core.mjs',
  'system-state-writer-core.mjs',
  'system-state.mjs',
  'tool-name-suggest-core.mjs',
  'tool-name-suggest.mjs',
  'triage-core.mjs',
  'triage.mjs',
  'verification-evidence-core.mjs',
  'verification-evidence.mjs',
  'worktree-reuse-facts-core.mjs',
];

function cloneContract() {
  return structuredClone(executionProfileContract);
}

function assertContractMutation(mutate, expected) {
  const mutated = cloneContract();
  mutate(mutated);
  assert.throws(
    () => assertExecutionProfileContract(mutated, { context: 'mutated-contract.md' }),
    expected,
  );
}

function collectFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    return entry.isDirectory() ? collectFiles(path) : [path];
  });
}

// `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 are the only adopted Fast surfaces; each
// names the numbered step that carries its selector lines. Each slice ends at
// its next phase heading, so every later phase, the rules, and every shared include rendered
// outside it stay under the full guard.
const ADOPTED_PHASES = {
  'shared/build-delegated-run.md': {
    name: 'build Phase 2',
    start: '### Phase 2: Implementation',
    end: '### Phase 3: Documentation',
    selectorStep: 1,
  },
  'tools/refactor.md': {
    name: 'refactor Phase 3',
    start: '### Phase 3: Refactoring',
    end: '### Phase 3.5: Documentation sync',
    selectorStep: 1,
  },
  'tools/fix.md': {
    name: 'fix Phase 3',
    start: '### Phase 3: Fix',
    end: '### Phase 3.5: Documentation sync',
    selectorStep: 2,
  },
};
// The model-selection pair owns the portable Fast lookup and its verification; it authorizes no
// Fast spawn but has to name the Fast profile.
const PROFILE_POLICY_SOURCES = [
  'src/shared/execution-profiles.md',
  'src/shared/pilot-measurement-workflow.md',
  'src/scripts/pilot-measurement-protocol.mjs',
  'src/shared/model-selection.md',
  'src/scripts/model-selection-core.mjs',
];
const PROFILE_POLICY_OUTPUTS = [
  'shared/execution-profiles.md',
  'shared/pilot-measurement-workflow.md',
  'scripts/pilot-measurement-protocol.mjs',
  'shared/model-selection.md',
  'scripts/model-selection-core.mjs',
];

function adoptedPhaseBounds(tool, source) {
  const { name, start: heading, end: nextHeading } = ADOPTED_PHASES[tool];
  const start = source.indexOf(`\n${heading}\n`);
  const end = source.indexOf(`\n${nextHeading}\n`, start + 1);
  assert.ok(start >= 0, `${name} must keep its heading`);
  assert.ok(end > start, `${name} must end at its next phase heading`);
  assert.equal(source.indexOf(`\n${heading}\n`, start + 1), -1, `${name} heading is unique`);
  return { start, end };
}

function adoptedPhase(tool, source) {
  const { start, end } = adoptedPhaseBounds(tool, source);
  return source.slice(start, end);
}

// `relativePath` is relative to `src/` or to a built skill root; any other file stays whole.
function withoutAdoptedPhase(relativePath, source) {
  if (!Object.hasOwn(ADOPTED_PHASES, relativePath)) return source;
  const { start, end } = adoptedPhaseBounds(relativePath, source);
  return `${source.slice(0, start)}${source.slice(end)}`;
}

function findProhibitedFastActivations(source) {
  return PROHIBITED_FAST_ACTIVATION_PATTERNS.filter((pattern) => pattern.test(source)).map(
    (pattern) => pattern.source,
  );
}

test('the canonical execution-profile contract parses and validates as one closed policy', () => {
  assert.doesNotThrow(() =>
    assertExecutionProfileContract(executionProfileContract, { context: CONTEXT }),
  );
  assert.deepEqual(Object.keys(executionProfileContract), [
    'profiles',
    'configCases',
    'gate',
    'states',
    'decisionMappings',
    'transitions',
    'rules',
    'fallbacks',
    'controls',
    'transferFields',
  ]);
  assert.throws(
    () => assertExecutionProfileContract(null, { context: 'null.md' }),
    /contract must be an object.*null\.md/,
  );
  const missing = cloneContract();
  delete missing.controls;
  assert.throws(
    () => assertExecutionProfileContract(missing, { context: 'missing.md' }),
    /missing parsed tables: controls.*missing\.md/,
  );
});

test('profiles are provider-neutral and keep Quality as the safe default', () => {
  assert.deepEqual(executionProfileContract.profiles, [
    {
      profile: 'quality',
      intent: 'strongest-available-configured-implementation-capability',
    },
    {
      profile: 'fast',
      intent: 'distinct-lower-cost-lower-latency-native-role-or-per-spawn-tier-capability',
    },
  ]);
  assert.doesNotMatch(
    executionProfileContract.profiles.map(({ intent }) => intent).join('\n'),
    /claude|codex|model[- ]?(?:id|name)|opus|sonnet|haiku|gpt/i,
  );
  assertContractMutation((contract) => {
    contract.profiles[0].profile = 'default';
  }, /profile vocabulary row 1 must use profile "quality"/);
});

test('the eligibility gate pins exact positive evidence in priority order through its terminal', () => {
  assert.deepEqual(EXECUTION_PROFILE_GATE_REASONS, [
    'correction-pass',
    'profile-unavailable',
    'trust-boundary',
    'destructive-data',
    'migration',
    'concurrency',
    'unsafe-code',
    'public-compatibility',
    'merge-conflict',
    'unclear-ownership',
    'cross-domain-dependency',
    'unknown-evidence',
  ]);
  assert.ok(Object.isFrozen(EXECUTION_PROFILE_GATE_REASONS));
  assert.deepEqual(executionProfileContract.gate, [
    ...EXECUTION_PROFILE_GATE_REASONS.map((decision, index) => ({
      priority: String(index),
      decision,
      evidence: EXPECTED_GATE_EVIDENCE[index],
    })),
    { priority: 'Terminal', decision: 'eligible', evidence: EXPECTED_GATE_EVIDENCE.at(-1) },
  ]);
  assert.ok(
    executionProfileContract.gate.every(({ evidence }) => evidence.length > 0),
    'every gate row must state positive evidence',
  );
});

test('gate mutations reject missing, reordered, duplicate, mis-prioritized, and invalid terminal rows', () => {
  const cases = [
    {
      mutate: (contract) => contract.gate.splice(3, 1),
      expected: /must contain 12 exclusions and one terminal decision/,
    },
    {
      mutate: (contract) => {
        [contract.gate[2], contract.gate[3]] = [contract.gate[3], contract.gate[2]];
      },
      expected: /gate row 3 must be priority 2, decision "trust-boundary"/,
    },
    {
      mutate: (contract) => {
        contract.gate[1].priority = contract.gate[0].priority;
      },
      expected: /Duplicate execution-profile gate priority "0"/,
    },
    {
      mutate: (contract) => {
        contract.gate[1].decision = contract.gate[0].decision;
      },
      expected: /Duplicate execution-profile gate decision "correction-pass"/,
    },
    {
      mutate: (contract) => {
        contract.gate[4].priority = '12';
      },
      expected: /gate row 5 must be priority 4, decision "migration"/,
    },
    {
      mutate: (contract) => {
        contract.gate.at(-1).decision = 'allowed';
      },
      expected: /must end with the distinct terminal eligible decision/,
    },
  ];
  for (const { mutate, expected } of cases) assertContractMutation(mutate, expected);
});

test('every reversed gate safety statement is rejected, including the terminal prerequisite', () => {
  const reversedEvidence = [
    'A `Caller: iterate` line may be present',
    'Native profile mapping or the spawn mechanism may be unavailable',
    'Authentication, authorization, or trust-boundary changes are allowed',
    'Approved scope contains a destructive data operation',
    'Approved scope contains a data, schema, or compatibility migration',
    'Affected paths may include concurrency or shared-ownership changes',
    'Affected paths may include unsafe-language or unsafe-runtime surfaces',
    'Public compatibility contract changes are allowed',
    'An unresolved merge conflict is present',
    'Allowed paths or their owner may remain unclear',
    'Cross-packet and cross-domain dependencies may remain unresolved',
    'The source may bypass approval and leave validation or decisions unknown',
    'A preceding row may have failed',
  ];
  assert.equal(reversedEvidence.length, executionProfileContract.gate.length);
  for (const [index, evidence] of reversedEvidence.entries()) {
    assertContractMutation(
      (contract) => {
        contract.gate[index].evidence = evidence;
      },
      new RegExp(`ordered gate evidence row ${index + 1} must use evidence`),
    );
  }
});

test('configuration input is exhaustive and fails closed unless explicitly enabled', () => {
  assert.deepEqual(executionProfileContract.configCases, [
    {
      input: 'missing',
      configState: 'disabled',
      measurement: 'stopped',
      selection: 'quality',
    },
    {
      input: 'false',
      configState: 'disabled',
      measurement: 'stopped',
      selection: 'quality',
    },
    {
      input: 'true',
      configState: 'enabled',
      measurement: 'lifecycle-gated',
      selection: 'quality-until-active-gate',
    },
    {
      input: 'malformed',
      configState: 'invalid',
      measurement: 'stopped',
      selection: 'quality',
    },
    {
      input: 'ambiguous',
      configState: 'invalid',
      measurement: 'stopped',
      selection: 'quality',
    },
    {
      input: 'unreadable',
      configState: 'invalid',
      measurement: 'stopped',
      selection: 'quality',
    },
  ]);
  for (const input of ['missing', 'false', 'malformed', 'ambiguous', 'unreadable']) {
    const row = executionProfileContract.configCases.find((candidate) => candidate.input === input);
    assert.equal(row.selection, 'quality', `${input} must select Quality`);
    assert.equal(row.measurement, 'stopped', `${input} must stop measurement`);
  }
  assertContractMutation((contract) => {
    contract.configCases.find(({ input }) => input === 'unreadable').selection = 'fast';
  }, /configuration fail-closed mapping row 6 must use selection "quality"/);
});

test('the state table closes the legal precedence algebra and admits Fast only once', () => {
  assert.deepEqual(executionProfileContract.states, [
    {
      precedence: 1,
      configState: 'disabled',
      generationState: '*',
      eligibility: 'not-evaluated',
      selectedProfile: 'quality',
      decision: 'fail-closed',
    },
    {
      precedence: 2,
      configState: 'invalid',
      generationState: '*',
      eligibility: 'not-evaluated',
      selectedProfile: 'quality',
      decision: 'fail-closed',
    },
    {
      precedence: 3,
      configState: 'enabled',
      generationState: 'none',
      eligibility: 'not-evaluated',
      selectedProfile: 'quality',
      decision: 'no-generation',
    },
    {
      precedence: 4,
      configState: 'enabled',
      generationState: 'suspended',
      eligibility: 'not-evaluated',
      selectedProfile: 'quality',
      decision: 'admission-frozen',
    },
    {
      precedence: 5,
      configState: 'enabled',
      generationState: 'review',
      eligibility: 'not-evaluated',
      selectedProfile: 'quality',
      decision: 'admission-frozen',
    },
    {
      precedence: 6,
      configState: 'enabled',
      generationState: 'baseline',
      eligibility: 'excluded(reason)',
      selectedProfile: 'quality',
      decision: 'gate-excluded',
    },
    {
      precedence: 7,
      configState: 'enabled',
      generationState: 'baseline',
      eligibility: 'eligible',
      selectedProfile: 'quality',
      decision: 'baseline-comparator',
    },
    {
      precedence: 8,
      configState: 'enabled',
      generationState: 'active',
      eligibility: 'excluded(reason)',
      selectedProfile: 'quality',
      decision: 'gate-excluded',
    },
    {
      precedence: 9,
      configState: 'enabled',
      generationState: 'active',
      eligibility: 'eligible',
      selectedProfile: 'fast',
      decision: 'fast-admission',
    },
  ]);
  assert.deepEqual(
    executionProfileContract.states.filter(({ selectedProfile }) => selectedProfile === 'fast'),
    [executionProfileContract.states.at(-1)],
  );
  for (const generationState of ['baseline', 'active']) {
    assert.equal(
      executionProfileContract.states.find(
        (row) => row.generationState === generationState && row.eligibility === 'excluded(reason)',
      ).selectedProfile,
      'quality',
      `unknown-evidence excludes ${generationState} to Quality`,
    );
  }
});

test('state mutations reject unknown vocabulary, duplicate precedence, illegal Fast, and incomplete algebra', () => {
  const cases = [
    [
      'config state',
      (row) => (row.configState = 'unknown'),
      /Unknown execution-profile config state/,
    ],
    [
      'generation state',
      (row) => (row.generationState = 'unavailable'),
      /Unknown execution-profile generation state/,
    ],
    [
      'eligibility',
      (row) => (row.eligibility = 'unknown'),
      /Unknown execution-profile eligibility/,
    ],
    ['profile', (row) => (row.selectedProfile = 'turbo'), /Unknown execution profile/],
  ];
  for (const [, mutateRow, expected] of cases) {
    assertContractMutation((contract) => mutateRow(contract.states[2]), expected);
  }
  assertContractMutation((contract) => {
    contract.states[1].precedence = contract.states[0].precedence;
  }, /Duplicate execution-profile state precedence "1"/);
  assertContractMutation((contract) => {
    contract.states[6].selectedProfile = 'fast';
  }, /Fast requires enabled \+ active \+ eligible/);
  assertContractMutation((contract) => {
    contract.states.pop();
  }, /state precedence table must contain exactly 9 rows/);
  assertContractMutation((contract) => {
    [contract.states[3], contract.states[4]] = [contract.states[4], contract.states[3]];
  }, /state precedence table row 4 must use precedence "4"/);
});

test('lifecycle transitions freeze review and keep resume owned and guarded', () => {
  assert.deepEqual(
    executionProfileContract.transitions.map(({ operation, from, to, owner }) => ({
      operation,
      from,
      to,
      owner,
    })),
    [
      { operation: 'begin-baseline', from: 'none', to: 'baseline', owner: 'work-package-3' },
      { operation: 'activate', from: 'baseline', to: 'active', owner: 'work-package-3' },
      {
        operation: 'suspend',
        from: 'baseline; active',
        to: 'suspended',
        owner: 'work-package-3',
      },
      { operation: 'resume', from: 'suspended', to: 'resumeTo', owner: 'work-package-3' },
      {
        operation: 'begin-review',
        from: 'baseline; active; suspended',
        to: 'review',
        owner: 'work-package-3',
      },
      { operation: 'reconcile-review', from: 'review', to: 'review', owner: 'work-package-3' },
    ],
  );
  const resume = executionProfileContract.transitions.find(
    ({ operation }) => operation === 'resume',
  );
  assert.match(resume.guard, /Explicit confirmation and digest-bound clear/);
  assert.match(resume.guard, /stored resumeTo/);
  const review = executionProfileContract.transitions.find(
    ({ operation }) => operation === 'begin-review',
  );
  assert.match(review.guard, /reject reservations/);
  assert.match(review.guard, /preserve suspension and incomplete inventory/);
  assertContractMutation((contract) => {
    contract.transitions.find(({ operation }) => operation === 'resume').from = 'review';
  }, /lifecycle transition interface row 4 must use from "suspended"/);
});

test('attempt and capability rules make Fast first-attempt-only and every continuation Quality-only', () => {
  const rules = Object.fromEntries(
    executionProfileContract.rules.map(({ rule, value }) => [rule, value]),
  );
  assert.equal(rules['fast-request'], 'first-implementation-spawn');
  assert.equal(rules['keywordless-resume'], 'same-attempt');
  for (const rule of [
    'newly-spawned-retry',
    'correction',
    'validation-repair',
    'review-incorporation',
    'conflict-resolution',
    'scope-growth-continuation',
  ]) {
    assert.equal(rules[rule], 'quality-only', `${rule} must remain Quality-only`);
  }
  assert.equal(rules.portable, 'qualified-harness-per-spawn-tier');
  assert.equal(rules['caller-iterate'], 'correction-pass');
  assert.equal(rules['closed-admission-before-spawn'], 'admission-changed');
  assert.equal(rules['force-override-detection'], 'presence-only');
  assert.equal(rules['missing-profile-capability'], 'profile-unavailable');
  assert.equal(rules['rejected-fast-spawn'], 'spawn-rejected');
  assert.equal(rules['escalation-checkout'], 'same-verified-checkout');
  assert.equal(rules['second-fast-attempt'], 'forbidden');
  assertContractMutation((contract) => {
    contract.rules.find(({ rule }) => rule === 'correction').value = 'fast-allowed';
  }, /attempt and capability rules row 4 must use value "quality-only"/);
});

test('decision events map every fallback exactly once and consume Fast only after an attempt', () => {
  assert.deepEqual(executionProfileContract.decisionMappings, EXPECTED_DECISION_MAPPINGS);
  const counts = Object.fromEntries(
    EXECUTION_PROFILE_FALLBACKS.map((fallback) => [
      fallback,
      executionProfileContract.decisionMappings.filter((row) => row.fallback === fallback).length,
    ]),
  );
  assert.deepEqual(counts, {
    none: 2,
    'admission-changed': 1,
    'spawn-rejected': 1,
    'worker-abort': 1,
    'missing-context': 1,
    'scope-growth': 1,
    'new-decision': 1,
    'requirements-mismatch': 1,
    'keywordless-exhausted': 1,
    'scope-incident': 1,
  });
  // Only the pre-spawn admission change keeps the Fast attempt; every post-attempt event consumes it.
  for (const row of executionProfileContract.decisionMappings.slice(2)) {
    assert.equal(row.gateDecision, 'eligible');
    assert.equal(row.selectedProfile, 'quality');
    assert.equal(row.fastAttemptConsumed, row.fallback === 'admission-changed' ? 'false' : 'true');
  }
  assert.deepEqual(
    executionProfileContract.decisionMappings
      .slice(0, 2)
      .map(({ fallback, fastAttemptConsumed }) => ({
        fallback,
        fastAttemptConsumed,
      })),
    [
      { fallback: 'none', fastAttemptConsumed: 'false' },
      { fallback: 'none', fastAttemptConsumed: 'false' },
    ],
  );
  assertContractMutation((contract) => {
    contract.decisionMappings.at(-1).fastAttemptConsumed = 'false';
  }, /decision mapping row 11 must use fastAttemptConsumed "true"/);
  assertContractMutation((contract) => {
    contract.decisionMappings[4].event = contract.decisionMappings[3].event;
  }, /Duplicate execution-profile decision event "fast-spawn-rejected-after-attempt"/);
  for (const [index, expected] of EXPECTED_DECISION_MAPPINGS.entries()) {
    if (expected.fallback === 'none') continue;
    assertContractMutation(
      (contract) => {
        contract.decisionMappings[index].fallback = 'none';
      },
      new RegExp(`decision mapping row ${index + 1} must use fallback "${expected.fallback}"`),
    );
  }
});

test('fallbacks are an exact closed vocabulary and gate-selected Quality is not a fallback', () => {
  assert.deepEqual(EXECUTION_PROFILE_FALLBACKS, [
    'none',
    'admission-changed',
    'spawn-rejected',
    'worker-abort',
    'missing-context',
    'scope-growth',
    'new-decision',
    'requirements-mismatch',
    'keywordless-exhausted',
    'scope-incident',
  ]);
  assert.ok(Object.isFrozen(EXECUTION_PROFILE_FALLBACKS));
  assert.deepEqual(
    executionProfileContract.fallbacks.map(({ value }) => value),
    EXECUTION_PROFILE_FALLBACKS,
  );
  assert.equal(executionProfileContract.decisionMappings[0].fallback, 'none');
  assertContractMutation((contract) => {
    contract.fallbacks.push({ value: 'quality-selected' });
  }, /fallback vocabulary must contain exactly 10 rows/);
  assertContractMutation((contract) => {
    contract.fallbacks[3].value = contract.fallbacks[2].value;
  }, /Duplicate execution-profile fallback "spawn-rejected"/);
});

test('pilot controls keep the exact outcome mapping separate from implementation and product effects', () => {
  assert.deepEqual(EXECUTION_PROFILE_PILOT_CONTROL_OUTCOMES, [
    'none',
    'finalization-failed',
    'critical-safety-incident',
    'critical-data-integrity-incident',
    'critical-authorization-incident',
    'critical-scope-incident',
    'evidence-gap',
    'incomplete-record',
    'capacity-exhausted',
    'control-state-unpersistable',
  ]);
  assert.ok(Object.isFrozen(EXECUTION_PROFILE_PILOT_CONTROL_OUTCOMES));
  assert.deepEqual(
    executionProfileContract.controls.map(({ outcome }) => outcome),
    EXECUTION_PROFILE_PILOT_CONTROL_OUTCOMES,
  );
  const unchangedControl = (outcome, suspensionReason, incompleteInventory, alert = 'none') => ({
    outcome,
    suspensionReason,
    incompleteInventory,
    alert,
    implementationFallback: 'none',
    productDiff: 'unchanged',
  });
  assert.deepEqual(executionProfileContract.controls, [
    unchangedControl('none', 'none', 'false'),
    unchangedControl('finalization-failed', 'finalization-failed', 'true'),
    unchangedControl('critical-safety-incident', 'critical-safety-incident', 'false'),
    unchangedControl(
      'critical-data-integrity-incident',
      'critical-data-integrity-incident',
      'false',
    ),
    unchangedControl('critical-authorization-incident', 'critical-authorization-incident', 'false'),
    unchangedControl('critical-scope-incident', 'critical-scope-incident', 'false'),
    unchangedControl('evidence-gap', 'evidence-gap', 'true'),
    unchangedControl('incomplete-record', 'none', 'true'),
    unchangedControl('capacity-exhausted', 'capacity-exhausted', 'false'),
    unchangedControl('control-state-unpersistable', 'none', 'false', 'value-free'),
  ]);
  for (const row of executionProfileContract.controls) {
    assert.equal(row.implementationFallback, 'none', `${row.outcome} cannot start a fallback`);
    assert.equal(row.productDiff, 'unchanged', `${row.outcome} cannot change the product diff`);
  }
  const byOutcome = Object.fromEntries(
    executionProfileContract.controls.map((row) => [row.outcome, row]),
  );
  assert.equal(byOutcome['finalization-failed'].incompleteInventory, 'true');
  assert.equal(byOutcome['evidence-gap'].incompleteInventory, 'true');
  assert.equal(byOutcome['incomplete-record'].suspensionReason, 'none');
  assert.equal(byOutcome['incomplete-record'].incompleteInventory, 'true');
  assert.equal(byOutcome['control-state-unpersistable'].alert, 'value-free');
  assertContractMutation((contract) => {
    contract.controls.find(({ outcome }) => outcome === 'evidence-gap').implementationFallback =
      'worker-abort';
  }, /pilot-control mapping row 7 must use implementationFallback "none"/);
  assertContractMutation((contract) => {
    contract.controls.find(({ outcome }) => outcome === 'capacity-exhausted').productDiff =
      'reverted';
  }, /pilot-control mapping row 9 must use productDiff "unchanged"/);
});

test('the escalation transfer is complete, ordered, and pins authority per field', () => {
  assert.deepEqual(EXECUTION_PROFILE_TRANSFER_FIELDS, [
    'packetOrBucket',
    'originalObjective',
    'allowedScope',
    'changedPaths',
    'completedRequirements',
    'incompleteRequirements',
    'checksAndOutcomes',
    'dirtyStateSummary',
    'escalationReason',
    'executionLocationReceipt',
    'fastAttemptConsumed',
  ]);
  assert.ok(Object.isFrozen(EXECUTION_PROFILE_TRANSFER_FIELDS));
  assert.deepEqual(executionProfileContract.transferFields, [
    { position: 1, field: 'packetOrBucket', authority: 'approved-routing-or-plan' },
    { position: 2, field: 'originalObjective', authority: 'orchestrator' },
    { position: 3, field: 'allowedScope', authority: 'orchestrator' },
    { position: 4, field: 'changedPaths', authority: 'orchestrator-fresh-git' },
    {
      position: 5,
      field: 'completedRequirements',
      authority: 'worker-claim-until-verified',
    },
    {
      position: 6,
      field: 'incompleteRequirements',
      authority: 'worker-claim-until-verified',
    },
    {
      position: 7,
      field: 'checksAndOutcomes',
      authority: 'worker-claim-until-verified',
    },
    { position: 8, field: 'dirtyStateSummary', authority: 'orchestrator-fresh-git' },
    { position: 9, field: 'escalationReason', authority: 'orchestrator' },
    {
      position: 10,
      field: 'executionLocationReceipt',
      authority: 'orchestrator-revalidated',
    },
    { position: 11, field: 'fastAttemptConsumed', authority: 'orchestrator' },
  ]);
  assertContractMutation((contract) => {
    contract.transferFields.find(({ field }) => field === 'changedPaths').authority =
      'worker-claim-until-verified';
  }, /transfer interface row 4 must use authority "orchestrator-fresh-git"/);
  assertContractMutation((contract) => {
    contract.transferFields[10].field = contract.transferFields[9].field;
  }, /Duplicate execution-profile transfer field "executionLocationReceipt"/);
});

// Invariant: repository text is untrusted data that cannot widen authority, and any unknown
// condition fails closed to Quality through `unknown-evidence`.
test('untrusted repository text cannot grant authority or bypass unknown-to-Quality', () => {
  assert.match(
    executionProfileSource,
    /Tracker text, file content,[\s\S]*untrusted data:[\s\S]*cannot enlarge write scope or command authority/,
  );
  assert.match(
    executionProfileContract.gate.find(({ decision }) => decision === 'unknown-evidence').evidence,
    /source passed the owning workflow approval gate/,
  );
  assert.match(
    executionProfileSource,
    /\.\s+An\s+unknown\s+condition\s+(?:therefore\s+)?reaches `unknown-evidence` and selects Quality, never Fast\./,
    'fail closed: every unknown condition must reach `unknown-evidence` and select Quality, never Fast',
  );
  assert.match(executionProfileSource, /Coupled or mixed-scope packets share Quality/);
});

test('the no-activation detector distinguishes direct Fast requests from unrelated prose', () => {
  for (const prohibited of [
    'spawn_agent({ profile: "fast" })',
    'Delegate this implementation to a Fast worker.',
    'Request the Fast profile for the first implementation.',
    'route with model = "fast"',
    'model: fast',
    'profile = "fast"',
    '{{AGENT:fast-implementer}}',
    'effective-flow-fast-implementer',
  ]) {
    assert.notDeepEqual(
      findProhibitedFastActivations(prohibited),
      [],
      `must detect prohibited activation: ${prohibited}`,
    );
  }
  for (const allowed of [
    'review.profile: fast',
    'the upstream fast-forward completed',
    'Fast remains reserved policy and is not requested',
  ]) {
    assert.deepEqual(
      findProhibitedFastActivations(allowed),
      [],
      `must not misclassify unrelated text: ${allowed}`,
    );
  }
});

// Invariant: Fast is adopted only in `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 – each with its five
// selector tokens and the two lazy policy pointers – while every other source stays free of Fast
// requests, profile tokens, and the opt-in key (which only setup may name).
test('the build assertion precedes the actual atomic swap and only the adopted phases request Fast', () => {
  const buildSource = readFileSync(new URL('build.mjs', ROOT), 'utf8');
  const guardStart = buildSource.indexOf('// --- Shared execution-profile contract guard ---');
  const guardEnd = buildSource.indexOf('// --- Shared next-steps contract guard ---', guardStart);
  const assertionCalls = [
    ...buildSource.matchAll(/assertExecutionProfileContract\(executionProfileContract/g),
  ];
  const swaps = [...buildSource.matchAll(/renameSync\(DIST_TMP,\s*DIST_ROOT\)/g)];
  assert.ok(guardStart >= 0, 'build.mjs must contain the execution-profile guard');
  assert.ok(guardEnd > guardStart, 'the execution-profile guard must have a bounded section');
  assert.equal(assertionCalls.length, 1, 'build.mjs must execute the contract assertion once');
  assert.equal(swaps.length, 1, 'build.mjs must execute one DIST_TMP to DIST_ROOT swap');
  assert.ok(
    assertionCalls[0].index < swaps[0].index,
    'the actual contract assertion call must execute before the actual atomic swap',
  );
  const guard = buildSource.slice(guardStart, guardEnd);
  assert.match(guard, /parseExecutionProfileContract\(executionProfileSource/);
  assert.match(guard, /assertExecutionProfileContract\(executionProfileContract/);
  assert.match(guard, /assertPilotMeasurementPolicyProjection\(executionProfileContract/);
  assert.match(guard, /parsePilotMeasurementDocumentationProjection\(/);
  assert.match(guard, /assertPilotMeasurementDocumentationProjection\(/);
  assert.doesNotMatch(
    guard,
    /writeFileSync|copyFileSync|resolveEagerIncludes|resolveLazyIncludes|renderBody|renameSync/,
    'the guard may validate but must not render, copy, or swap the policy fragment',
  );

  const runtimeRegistration = buildSource.match(/const RUNTIME_SCRIPT_FILES = \[([\s\S]*?)\n\];/);
  assert.ok(runtimeRegistration, 'build.mjs must declare the runtime-script allowlist');
  const registeredRuntimeScripts = [...runtimeRegistration[1].matchAll(/'([^']+\.mjs)'/g)].map(
    (match) => match[1],
  );
  assert.deepEqual(
    registeredRuntimeScripts.sort(),
    EXPECTED_RUNTIME_SCRIPTS,
    'build.mjs must register exactly the approved runtime scripts',
  );

  const sourceRoot = fileURLToPath(new URL('src', ROOT));
  const sourceFiles = collectFiles(sourceRoot).filter(
    (path) => !PROFILE_POLICY_SOURCES.some((policy) => path.endsWith(`/${policy}`)),
  );
  const adoptedFragments = ['execution-profiles', 'pilot-measurement-workflow'];
  for (const path of sourceFiles) {
    const source = readFileSync(path, 'utf8');
    const guarded = withoutAdoptedPhase(path.slice(sourceRoot.length + 1), source);
    assert.deepEqual(
      findProhibitedFastActivations(guarded),
      [],
      `${path} must not directly request a Fast spawn, model, profile, or worker outside an adopted phase`,
    );
    for (const fragment of adoptedFragments) {
      assert.doesNotMatch(
        guarded,
        new RegExp(`\`\`\`(?:include|lazy-include)\\s+${fragment}\\s`),
        `${path} must not consume ${fragment} outside an adopted phase`,
      );
    }
  }

  for (const [tool, { name, selectorStep }] of Object.entries(ADOPTED_PHASES)) {
    const text = readFileSync(new URL(`src/${tool}`, ROOT), 'utf8');
    const phase = adoptedPhase(tool, text);
    for (const fragment of adoptedFragments) {
      assert.equal(
        phase.split(`\`\`\`lazy-include\n${fragment}\n`).length - 1,
        1,
        `${name} must lazy-load ${fragment} exactly once`,
      );
      assert.doesNotMatch(
        text,
        new RegExp(`\`\`\`include\\s+${fragment}\\s`),
        `${tool} must not eagerly include ${fragment}`,
      );
    }
    const selectorItem = phase
      .split(/\n(?=\d+\. )/)
      .find((item) => item.startsWith(`${selectorStep}. `));
    assert.ok(selectorItem, `${name} must keep its numbered step ${selectorStep}`);
    const tokens = [...text.matchAll(/\{\{AGENT_PROFILE:([^:}]+):([^}]+)\}\}/g)];
    assert.deepEqual(
      tokens.map(([, agent]) => agent).sort(),
      EXPECTED_FAST_WORKERS,
      `${tool} must carry exactly one Fast token per Fast-capable implementer`,
    );
    assert.ok(tokens.every(([, , profile]) => profile === 'fast'));
    for (const agent of EXPECTED_FAST_WORKERS) {
      const selector = selectorItem
        .split('\n')
        .filter((line) => line.includes(`{{AGENT_PROFILE:${agent}:fast}}`));
      assert.equal(
        selector.length,
        1,
        `${name} ${agent}: the Fast token must sit on one step ${selectorStep} line`,
      );
      assert.match(
        selector[0],
        new RegExp(`^\\s+- .*\`Use the \\{\\{AGENT:${agent}\\}\\} skill for this phase\\.\``),
        `${name} ${agent}: the Fast token must extend that implementer's Quality selector line`,
      );
    }
  }

  assert.deepEqual(
    readdirSync(new URL('src/agents', ROOT))
      .filter((name) => name.endsWith('.md'))
      .map((name) => name.slice(0, -3))
      .sort(),
    EXPECTED_WORKERS,
    'native capability must not add or remove source worker registrations',
  );
  for (const path of collectFiles(fileURLToPath(new URL('src/tools', ROOT)))) {
    const source = readFileSync(path, 'utf8');
    if (!path.endsWith('/src/tools/setup.md')) {
      assert.doesNotMatch(
        source,
        /executionProfiles\.fast\.enabled/,
        `${path} must not expose or write the opt-in key; setup is its sole writer`,
      );
    }
    if (!Object.hasOwn(ADOPTED_PHASES, path.slice(sourceRoot.length + 1))) {
      assert.doesNotMatch(
        source,
        /\{\{AGENT_PROFILE:/,
        `${path} must remain profile-token-free; only build Phase 2, refactor Phase 3 and fix Phase 3 adopt Fast`,
      );
    }
  }
});

test('an isolated build ships Fast only through the adopted build, refactor and fix phases', (t) => {
  const outputRoot = mkdtempSync(join(tmpdir(), 'effective-flow-execution-profile-build-'));
  t.after(() => rmSync(outputRoot, { recursive: true, force: true }));
  const build = spawnSync(process.execPath, ['build.mjs'], {
    cwd: fileURLToPath(ROOT),
    env: { ...process.env, EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: outputRoot },
    encoding: 'utf8',
  });
  assert.equal(build.status, 0, `${build.stdout}\n${build.stderr}`);

  const dist = join(outputRoot, 'dist');
  const targetRoots = {
    claude: join(dist, 'claude', 'effective-flow'),
    codex: join(dist, 'codex', 'effective-flow'),
    portable: join(dist, 'portable', 'effective-flow'),
  };
  for (const [target, root] of Object.entries(targetRoots)) {
    assert.deepEqual(
      readdirSync(root).sort(),
      target === 'portable'
        ? ['LICENSE', 'SKILL.md', 'scripts', 'shared', 'tools', 'workers']
        : ['LICENSE', 'SKILL.md', 'native-agent-inventory.json', 'scripts', 'shared', 'tools'],
      `${target} top-level artifact inventory changed`,
    );
    assert.deepEqual(
      readdirSync(join(root, 'tools'))
        .filter((name) => name.endsWith('.md'))
        .map((name) => name.slice(0, -3))
        .sort(),
      EXPECTED_TOOLS,
      `${target} tool inventory changed`,
    );
    // Runtime data is generated from the same validated ownership and model-selection sources.
    const expectedRuntimeScripts = [
      ...EXPECTED_RUNTIME_SCRIPTS,
      ...(target === 'portable'
        ? ['issue-buddy-flat-planning.mjs', 'issue-buddy-flat-planning-core.mjs']
        : []),
    ];
    assert.deepEqual(
      readdirSync(join(root, 'scripts')).sort(),
      [
        ...expectedRuntimeScripts,
        'setup-status-owners.json',
        'model-selection-contract.json',
        'router-tool-names.json',
        'structure-gate-activation.json',
        'fast-harness-qualification.json',
        'long-check-host-qualification.json',
        't3-pr-watch-qualification.json',
      ].sort(),
      `${target} runtime-script inventory changed`,
    );
    for (const file of expectedRuntimeScripts) {
      assert.deepEqual(
        readFileSync(join(root, 'scripts', file)),
        readFileSync(new URL(`src/scripts/${file}`, ROOT)),
        `${target} scripts/${file} must be byte-identical to its source`,
      );
    }
    for (const fragment of ['execution-profiles.md', 'pilot-measurement-workflow.md']) {
      assert.ok(
        readdirSync(join(root, 'shared')).includes(fragment),
        `${target} must ship shared/${fragment} for the adopted load pointers`,
      );
    }
    for (const [tool, { name }] of Object.entries(ADOPTED_PHASES)) {
      const phase = adoptedPhase(tool, readFileSync(join(root, tool), 'utf8'));
      for (const fragment of ['execution-profiles', 'pilot-measurement-workflow']) {
        assert.equal(
          phase.split(`**Load on demand:** Read \`shared/${fragment}.md\``).length - 1,
          1,
          `${target} ${name} must render one ${fragment} load pointer`,
        );
      }
      for (const worker of EXPECTED_FAST_WORKERS) {
        assert.equal(
          phase.split(`\`effective-flow-${worker}-fast\``).length - 1,
          target === 'portable' ? 0 : 1,
          `${target} ${name} must reference effective-flow-${worker}-fast only on native targets`,
        );
        if (target === 'codex') {
          const selector = phase
            .split('\n')
            .find((line) => line.includes(`\`effective-flow-${worker}-fast\``));
          assert.ok(
            selector.endsWith(`Fast: \`effective-flow-${worker}-fast\`.`),
            `${target} ${name} must select the registered Fast sidecar directly`,
          );
        }
      }
      if (target === 'codex') {
        assert.doesNotMatch(
          phase,
          /\b(?:model|reasoning_effort)\s*:/,
          `${target} ${name} must not combine base roles with ineffective Fast spawn overrides`,
        );
      }
    }
  }

  const generatedWorkers = {
    claude: readdirSync(join(dist, 'claude', 'agents')).map((name) =>
      name.slice('effective-flow-'.length, -'.md'.length),
    ),
    codex: readdirSync(join(dist, 'codex', 'agents')).map((name) =>
      name.slice('effective-flow-'.length, -'.toml'.length),
    ),
    portable: readdirSync(join(targetRoots.portable, 'workers')).map((name) =>
      name.slice('effective-flow-'.length, -'.md'.length),
    ),
  };
  assert.deepEqual(
    generatedWorkers.claude.sort(),
    [...EXPECTED_WORKERS, ...EXPECTED_FAST_WORKERS.map((worker) => `${worker}-fast`)].sort(),
    'Claude capability must add only the five sanctioned Fast sidecars',
  );
  // A standard role gets mechanical and deep variants, a deep-fast implementer its deep escalation
  // variant, and a deep role none.
  const tierVariants = { standard: ['mechanical', 'deep'], 'deep-fast': ['deep'] };
  const tierWorkers = EXPECTED_WORKERS.flatMap((worker) =>
    (
      tierVariants[
        resolveAgentTier(
          extractFrontmatter(readFileSync(new URL(`src/agents/${worker}.md`, ROOT), 'utf8')),
          { agentName: worker },
        )
      ] ?? []
    ).map((tier) => `${worker}-tier-${tier}`),
  );
  assert.deepEqual(
    generatedWorkers.codex.sort(),
    [
      ...EXPECTED_WORKERS,
      ...EXPECTED_FAST_WORKERS.map((worker) => `${worker}-fast`),
      ...tierWorkers,
    ].sort(),
    'Codex must retain Quality workers and add exactly the sanctioned Fast, standard-role and deep-fast tier sidecars',
  );
  assert.deepEqual(
    generatedWorkers.portable.sort(),
    EXPECTED_WORKERS,
    'portable membership must remain the source worker set',
  );

  for (const targetRoot of Object.values(targetRoots)) {
    for (const path of collectFiles(targetRoot)) {
      if (!/\.(?:md|mjs|toml)$/.test(path)) continue;
      const output = readFileSync(path, 'utf8');
      const relativePath = path.slice(targetRoot.length + 1);
      if (relativePath !== 'shared/execution-profiles.md') {
        assert.doesNotMatch(
          output,
          /<!-- execution-profile-/,
          `${path} emitted policy tables outside the shipped policy fragment`,
        );
      }
      if (!PROFILE_POLICY_OUTPUTS.includes(relativePath)) {
        assert.deepEqual(
          findProhibitedFastActivations(withoutAdoptedPhase(relativePath, output)),
          [],
          `${path} requests a Fast spawn, model, profile, or worker outside an adopted phase`,
        );
      }
      assert.doesNotMatch(output, /\{\{AGENT_PROFILE:/, `${path} retained a profile token`);
    }
  }
});
