#!/usr/bin/env node

import {
  readFileSync,
  writeFileSync,
  copyFileSync,
  mkdirSync,
  rmSync,
  renameSync,
  readdirSync,
  existsSync,
} from 'node:fs';
import { join, basename, dirname, relative, resolve, sep } from 'node:path';
import { execSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import {
  normalizeLineEndings,
  extractFrontmatter,
  extractBody,
  getField,
  getNested,
  getNestedArray,
  cleanDescription,
  tomlString,
  normalizeCodexSandboxMode,
  validateAgentProfileMappings,
  validateModelTierMappings,
  validatePanelModelAllowlist,
  validateT3ModelPins,
  resolveAgentTier,
  collectSpawnSiteMarkers,
  parseSpawnSiteTable,
  reconcileSpawnSites,
  renderModelTierDirectives,
  findProviderModelNames,
  findRenderedSpawnSiteLines,
  findRenderedFastTierLines,
  SPAWN_SITE_MARKER_PREFIX,
  MODEL_TIER_GENERATED_PLACEHOLDERS,
  MODEL_TIER_TABLE_START,
  MODEL_TIER_TABLE_END,
  validateRefs,
  assertPortableRouteSources,
  projectTargetGraph,
  portableRouteDependencies,
  assertAutopilotSpawnRoutes,
  assertQuotedDescription,
  renderBody,
  renderDeprecatedAliasClause,
  missingCategoryReadmes,
  README_MANDATORY_CATEGORIES,
  findSelfReferentialContractPhrases,
  resolveLazyIncludes,
  resolveEagerIncludes,
  assertNoUnresolvedEagerIncludes,
  assertNoUnresolvedLazyIncludes,
  assertNoUnresolvedPlaceholders,
  collectIncludeNames,
  assertNoEagerLazyOverlap,
  AUTOMATION_GROUP_TITLE,
  findAutomationEmissionViolations,
  assertDocumentationSyncConsumers,
  findRuntimeStateSafetyViolations,
  findRuntimeDirMigrationViolations,
  findMemoryStateContractViolations,
  findProseRuntimeRemovalViolations,
  collectRenderedWorkerRefs,
  findProhibitedConsumerScriptCommands,
  findRetiredConfigDocViolations,
  findStaleAdrContractClaims,
  findStaleBrandReferences,
  findForeignHarnessToolParameters,
  collectRepositoryOnlyFiles,
  applyRepositoryOnlyAllowlist,
  findRepositoryOnlyReferences,
  findVerbatimSourceLocations,
  findRemoteTrackerRecipeViolations,
  parseProjectRoutingTable,
  assertProjectRoutingContract,
  parseExecutionProfileContract,
  assertExecutionProfileContract,
  assertPilotMeasurementPolicyProjection,
  parsePilotMeasurementDocumentationProjection,
  assertPilotMeasurementDocumentationProjection,
  parseNextStepsTable,
  assertNextStepsContract,
  findNextStepsDocViolations,
  parseSkillOwnershipManifest,
  parseSkillOwnershipTable,
  assertDisjointConsumerNames,
  assertWorkflowEdgeContract,
  assertSuccessorSetsReachExposedTools,
  deriveSetupStatusProjection,
  collectRecommendedSkillChains,
  collectRecommendedSkillSections,
  parseSkillOwnershipRelevanceGateOwners,
  assertSkillOwnershipContract,
  assertAgentSkillRecommendationRoster,
  NATIVE_AGENT_INVENTORY_SCHEMA_VERSION,
  parseNativeAgentInventory,
  reconcileNativeAgentInventories,
  readContextBudget,
  declaresContextBudget,
  resolveContextBudgetNonToolSources,
  CONTEXT_BUDGET_FIELD,
  PLAN_CONTRACT_MAPPING_START,
  PLAN_CONTRACT_MAPPING_END,
  PLAN_CONTRACT_PLACEHOLDERS_START,
  PLAN_CONTRACT_PLACEHOLDERS_END,
  parsePlanContractMarkedTable,
  assertPlanContractProjection,
  assertPlanPlaceholderProjection,
  invocationGuidanceForHarness,
  assertRouterInvocationGuidance,
  docAnchorResolves as docAnchorResolvesBelow,
  STRUCTURE_GATE_FRAGMENT,
  STRUCTURE_GATE_LINE_EXCEPTIONS,
  structureGateEntries,
  findStructureGateAllowlistViolations,
  findStructureGateWiringViolations,
  resolveStructureGatePlaceholder,
  findRenderedStructureGateViolations,
} from './build-lib.mjs';
import {
  ACTIVATION_FILE as STRUCTURE_GATE_ACTIVATION_FILE,
  ACTIVATION_SCHEMA_VERSION as STRUCTURE_GATE_ACTIVATION_SCHEMA_VERSION,
  STRUCTURE_GATE_ALLOWLIST,
  isExemptTool as isStructureGateExemptTool,
} from './src/scripts/structure-gate-core.mjs';
import {
  PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY,
  canonicalizeJson,
} from './src/scripts/pilot-measurement-protocol.mjs';
import {
  MODE_TOOLS,
  RETIRED_EXEMPT_TOOLS,
  SUCCESSOR_SETS,
  SUCCESSOR_SET_TOOLS,
  toolAliasDivergence,
} from './src/scripts/config-resolve-core.mjs';
import { exposedToolsReaching } from './src/scripts/setup-status-core.mjs';
import {
  FAST_HARNESS_QUALIFICATION_FILE,
  validateFastHarnessQualification,
} from './src/scripts/model-selection-core.mjs';
import {
  LONG_CHECK_QUALIFICATION_FILE,
  validateLongCheckHostQualification,
} from './src/scripts/effective-flow-state-command-run-core.mjs';
import {
  T3_PR_WATCH_QUALIFICATION_FILE,
  validateT3PrWatchQualification,
} from './src/scripts/effective-flow-state-pr-watch-qualification-core.mjs';

const ROOT_DIR = dirname(fileURLToPath(import.meta.url));
const SOURCE_DIR = join(ROOT_DIR, 'src');
const SHARED_DIR = join(SOURCE_DIR, 'shared');
const TOOLS_DIR = join(SOURCE_DIR, 'tools');
const AGENTS_DIR = join(SOURCE_DIR, 'agents');
const RUNTIME_SCRIPTS_DIR = join(SOURCE_DIR, 'scripts');
const ROUTER_SRC = join(SOURCE_DIR, 'SKILL.md');
const LICENSE_SRC = join(ROOT_DIR, 'LICENSE');
// Allowlist of the dependency-free runtime scripts shared by every target.
// Target-owned additions are projected by projectTargetGraph alongside their owner fragment.
const RUNTIME_SCRIPT_FILES = [
  'autopilot.mjs',
  'autopilot-core.mjs',
  'autopilot-appendix-core.mjs',
  'backlog-audit.mjs',
  'backlog-audit-core.mjs',
  'build-run.mjs',
  'build-run-core.mjs',
  'protected-validation-protocol.mjs',
  'protected-validation-core.mjs',
  'delegation-envelope.mjs',
  'delegation-envelope-core.mjs',
  'merge-gate-handoff.mjs',
  'merge-gate-handoff-core.mjs',
  'diff-baseline.mjs',
  'diff-baseline-core.mjs',
  'effective-flow-state.mjs',
  'effective-flow-state-core.mjs',
  'effective-flow-state-memory-core.mjs',
  'effective-flow-state-harness-core.mjs',
  'effective-flow-state-commit-core.mjs',
  'effective-flow-state-review-core.mjs',
  'effective-flow-state-worktree-core.mjs',
  'effective-flow-state-ledger-core.mjs',
  'effective-flow-state-recovery-core.mjs',
  'effective-flow-state-presence-core.mjs',
  'effective-flow-state-merge-gate-core.mjs',
  'merge-gate-report-schema.mjs',
  'merge-gate-report-render.mjs',
  'effective-flow-state-planning-claim-core.mjs',
  'effective-flow-state-command-run-core.mjs',
  'effective-flow-state-pr-wake-core.mjs',
  // The long-check host qualification table `command-run eligibility` reads beside itself; it is
  // validated below and copied byte for byte like every runtime script.
  'long-check-host-qualification.json',
  'effective-flow-state-pr-watch-qualification-core.mjs',
  // The T3 PR-watch qualification record `pr-watch qualification` reads beside itself; validated
  // below and copied byte for byte like every runtime script.
  't3-pr-watch-qualification.json',
  'review-report-render.mjs',
  'dated-name-allocation.mjs',
  'claude-settings-core.mjs',
  'path-trust-core.mjs',
  'worktree-reuse-facts-core.mjs',
  'runtime-file-primitives.mjs',
  'runtime-state-guard.mjs',
  'delivery-selection.mjs',
  'delivery-selection-core.mjs',
  'effective-flow-mechanics.mjs',
  'effective-flow-mechanics-core.mjs',
  'issue-buddy.mjs',
  'issue-buddy-core.mjs',
  'issue-intake-core.mjs',
  'model-selection.mjs',
  'model-selection-core.mjs',
  'remote-tracker.mjs',
  'remote-tracker-core.mjs',
  'remote-tracker-shared-core.mjs',
  'remote-tracker-decomposition-core.mjs',
  'remote-tracker-forgejo-core.mjs',
  'remote-tracker-github-core.mjs',
  'remote-tracker-ledger-core.mjs',
  'repair-attempt.mjs',
  'merge-gate-ready-snapshot.mjs',
  'merge-gate-ready-snapshot-core.mjs',
  'repair-attempt-core.mjs',
  'pilot-measurement.mjs',
  'pilot-measurement-core.mjs',
  'pilot-measurement-protocol.mjs',
  'overview.mjs',
  'overview-core.mjs',
  'plan-approval.mjs',
  'plan-approval-core.mjs',
  'plan-overlap.mjs',
  'plan-overlap-core.mjs',
  'issue-plan.mjs',
  'issue-plan-core.mjs',
  'issue-state-sync.mjs',
  'issue-state-sync-core.mjs',
  'issue-state-sync-discover-core.mjs',
  'issue-state-sync-forge-core.mjs',
  'issue-state-sync-mark-core.mjs',
  'issue-state-sync-session-core.mjs',
  'plan-lint.mjs',
  'plan-lint-core.mjs',
  'plan-publication.mjs',
  'plan-publication-core.mjs',
  'pr-delivery-git-core.mjs',
  'process-runner.mjs',
  'config-resolve.mjs',
  'config-resolve-core.mjs',
  'conflict-validation.mjs',
  'conflict-validation-core.mjs',
  'capacity-wait.mjs',
  'capacity-wait-core.mjs',
  'setup-status.mjs',
  'setup-status-core.mjs',
  'session-timing.mjs',
  'session-timing-core.mjs',
  'structure-gate.mjs',
  'structure-gate-core.mjs',
  'system-state.mjs',
  'system-state-core.mjs',
  'system-state-writer-core.mjs',
  'system-state-forms-core.mjs',
  'system-state-links-core.mjs',
  'capability-specs.mjs',
  'capability-specs-core.mjs',
  'canonical-json-core.mjs',
  'requirement-deltas.mjs',
  'requirement-deltas-core.mjs',
  'foundation.mjs',
  'foundation-core.mjs',
  'flow-upgrade.mjs',
  'flow-upgrade-core.mjs',
  'flow-upgrade-activation-core.mjs',
  'flow-upgrade-candidate-core.mjs',
  'flow-upgrade-inventory-core.mjs',
  'flow-upgrade-ledger-core.mjs',
  'flow-upgrade-record-core.mjs',
  'flow-upgrade-tracker-core.mjs',
  'concept-facts-core.mjs',
  'requirement-deltas-delivery-core.mjs',
  'requirement-deltas-forge-attempt-core.mjs',
  'requirement-deltas-forge-squash-core.mjs',
  'requirement-deltas-forge-squash-forgejo-core.mjs',
  'requirement-deltas-forge-squash-github-core.mjs',
  'requirement-deltas-hidden-core.mjs',
  'requirement-deltas-merge-core.mjs',
  'requirement-deltas-parse-core.mjs',
  'capture.mjs',
  'capture-core.mjs',
  'tool-name-suggest.mjs',
  'tool-name-suggest-core.mjs',
  'triage.mjs',
  'triage-core.mjs',
  'verification-evidence.mjs',
  'verification-evidence-core.mjs',
];
// Generated beside the runtime scripts in every target: the setup-status ownership projection.
const SETUP_STATUS_PROJECTION_FILE = 'setup-status-owners.json';
const MODEL_SELECTION_CONTRACT_FILE = 'model-selection-contract.json';
// Generated beside the runtime scripts in every target: the router's candidate names, read by
// tool-name-suggest-core.mjs. Its drift guard is the distribution smoke check.
const ROUTER_TOOL_NAMES_FILE = 'router-tool-names.json';
// The repository-structure migration gate's activation (src/scripts/structure-gate-core.mjs). It is
// projected into `scripts/structure-gate-activation.json` of every target and is the only switch:
// no configuration key, environment variable or argument changes it. While false, every tool entry
// still computes and reports its structure outcome, and every decision is `proceed`.
const STRUCTURE_GATE_ACTIVE = true;
// The per-harness Fast probe outcome, copied byte for byte beside the runtime scripts of every
// target and validated below against AGENT_PROFILE_MAPPINGS.fast.
const FAST_HARNESS_QUALIFICATION_SRC = join(RUNTIME_SCRIPTS_DIR, FAST_HARNESS_QUALIFICATION_FILE);

// Hand-maintained user guide (not generated from src/). A content guard below
// protects the canonical Plan->Build handoff examples against regression (#107).
const DOCS_USER_GUIDE = join(ROOT_DIR, 'docs', 'user-guide');
const SKILL_OWNERSHIP_MANIFEST = join(ROOT_DIR, 'docs', 'developer-guide', 'skill-ownership.json');
const SKILL_OWNERSHIP_GUIDE = join(ROOT_DIR, 'docs', 'developer-guide', 'skill-ownership.md');
const RELEVANCE_GATE_SOURCE = join(SHARED_DIR, 'central-reasoning-delegation.md');

// The build writes into a temporary tree and swaps it onto dist/ only after a
// fully successful build (see the atomic swap below), so dist/ is always either
// entirely the previous build or entirely the new one — never a half-written
// mix left behind by a mid-build throw.
//
// Where that tree lands is overridable, because the swap goes through fixed
// `dist.tmp` and `dist.bak` paths: two builds of the same checkout running at
// once collide on them and one of them dies mid-rename. That is not
// hypothetical — `pnpm test` runs its files concurrently, and more than one of
// them needs a build of its own. A caller that cannot afford to contend for
// `dist/` sets EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT and gets the same three
// directories under a root of its choosing. Unset, which is every ordinary
// build, nothing about the layout changes.
const OUTPUT_ROOT = process.env.EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT
  ? resolve(process.env.EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT)
  : ROOT_DIR;
const DIST_ROOT = join(OUTPUT_ROOT, 'dist');
const DIST_TMP = join(OUTPUT_ROOT, 'dist.tmp');
const DIST_BAK = join(OUTPUT_ROOT, 'dist.bak');

const SKILL_NAME = 'effective-flow';
const DIST_CODEX = join(DIST_TMP, 'codex');
const DIST_CLAUDE = join(DIST_TMP, 'claude');
const DIST_PORTABLE = join(DIST_TMP, 'portable');
const CODEX_SKILL_DIR = join(DIST_CODEX, SKILL_NAME);
const CLAUDE_SKILL_DIR = join(DIST_CLAUDE, SKILL_NAME);
const PORTABLE_SKILL_DIR = join(DIST_PORTABLE, SKILL_NAME);
// Native agents ship separately from the skill and are registered into each
// harness's discovery directory by the direct installer. The shared namespace
// avoids collisions and is also used by portable worker-contract identifiers.
const CLAUDE_AGENTS_DIR = join(DIST_CLAUDE, 'agents');
const CODEX_AGENTS_DIR = join(DIST_CODEX, 'agents');
const PORTABLE_WORKERS_DIR = join(PORTABLE_SKILL_DIR, 'workers');
const AGENT_PREFIX = 'effective-flow-';
const FAST_PROFILE_DESCRIPTION_SUFFIX =
  ' Fast-profile variant; use only for the first eligible implementation attempt.';
const AGENT_PROFILE_MAPPINGS = Object.freeze({
  fast: Object.freeze({
    claude: Object.freeze({ model: 'sonnet', effort: 'medium' }),
    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'medium' }),
  }),
});
// Provider-neutral model tiers: the one place each tier's Claude Code and Codex values live. Agent
// sources declare a `tier:`, and spawn sites resolve through src/shared/model-tiers.md; both derive
// their rendered values from this map. The Fast sidecars keep AGENT_PROFILE_MAPPINGS.
const MODEL_TIER_MAPPINGS = Object.freeze({
  mechanical: Object.freeze({
    claude: Object.freeze({ model: 'haiku', effort: 'low' }),
    codex: Object.freeze({ model: 'gpt-6-luna', reasoning_effort: 'low' }),
  }),
  standard: Object.freeze({
    claude: Object.freeze({ model: 'sonnet', effort: 'medium' }),
    codex: Object.freeze({ model: 'gpt-6.1-terra', reasoning_effort: 'medium' }),
  }),
  'deep-fast': Object.freeze({
    claude: Object.freeze({ model: 'opus', effort: 'medium' }),
    codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'medium' }),
  }),
  deep: Object.freeze({
    claude: Object.freeze({ model: 'opus', effort: 'high' }),
    codex: Object.freeze({ model: 'gpt-6.2-sol', reasoning_effort: 'high' }),
  }),
});
// The host-native models a panel spawn site (`Panel: yes` in src/shared/model-tiers.md) may name,
// per harness. A panel member runs beside the primary `deep` assessor, so its model must differ
// from that harness's deep model.
const PANEL_MODEL_ALLOWLIST = Object.freeze({
  claude: Object.freeze(['fable']),
  codex: Object.freeze(['gpt-6.3-astra']),
});
// The T3 Code catalog ID of every Claude alias in MODEL_TIER_MAPPINGS and PANEL_MODEL_ALLOWLIST,
// for the T3 delegation transport (src/shared/t3-delegation-transport.md). Only the portable
// contract carries them, as `t3Pins`; Codex model IDs are T3 catalog IDs already.
const T3_MODEL_PINS = Object.freeze({
  haiku: 'claude-haiku-5-5',
  sonnet: 'claude-sonnet-5-6',
  opus: 'claude-opus-5-6',
  fable: 'claude-fable-5-2',
});
const ROUTE_PROFILE_CLASSIFICATION_ENTRIES = Object.freeze([
  Object.freeze(['excluded-generated-vendored', 'non-implementation']),
  Object.freeze(['documentation', 'quality-only-implementation']),
  Object.freeze(['tooling', 'fast-capable']),
  Object.freeze(['frontend-js-ts', 'fast-capable']),
  Object.freeze(['node-backend-cli', 'fast-capable']),
  Object.freeze(['rust', 'fast-capable']),
  Object.freeze(['generic-product', 'fast-capable']),
  Object.freeze(['ambiguous', 'non-implementation']),
]);
const FAST_CAPABLE_ROUTE_IDS = Object.freeze([
  'tooling',
  'frontend-js-ts',
  'node-backend-cli',
  'rust',
  'generic-product',
]);

// The tools exposed via `/effective-flow <tool>`, grouped by user intent. The router
// catalog renders these groups (title + optional "when" line + tools); the flat
// `EXPOSED_TOOLS` order equals the concatenation of the groups in order.
// Orchestrator/utility skills whose mapped name is not listed here are treated
// as internal (built as tool files, but not shown in the router catalog).
// A tool's usage-oriented one-line `catalogHint` (frontmatter) is what the
// catalog shows per line; see the catalogHint guard below.
const TOOL_GROUPS = [
  {
    title: 'Record work',
    when: 'turn a described problem or idea into tracker issues',
    tools: ['capture'],
  },
  {
    title: 'Understand what to do',
    when: 'Analysis & planning before code',
    tools: [
      'concept',
      'foundation',
      'investigate',
      'plan',
      'overview',
      'plan-issue',
      'triage',
      'issue-buddy',
      'backlog-audit',
    ],
  },
  {
    title: 'Implement a change',
    when: 'from a clarified plan/issue to code',
    tools: ['apply', 'build', 'fix', 'refactor', 'docs', 'maintain', 'iterate'],
  },
  {
    title: 'Ensure quality',
    tools: ['review', 'retro', 'focus'],
  },
  {
    title: 'Deliver changes',
    tools: ['deliver', 'commit', 'pr', 'merge-gate'],
  },
  {
    title: 'Automation',
    when: 'unattended from issue or plan to a draft pull request',
    tools: ['autopilot'],
  },
  {
    title: 'Set up & info',
    tools: ['setup', 'flow-upgrade', 'cleanup', 'version'],
  },
];

// Guard: each exposed tool is assigned to exactly one group (no duplicates).
// The "unknown name" case is caught by the "every exposed tool must exist" check.
{
  const seenInGroups = new Set();
  for (const group of TOOL_GROUPS) {
    for (const name of group.tools) {
      if (seenInGroups.has(name)) {
        process.stderr.write(`ERROR: tool "${name}" appears in more than one TOOL_GROUPS entry\n`);
        process.exit(1);
      }
      seenInGroups.add(name);
    }
  }
}

const EXPOSED_TOOLS = TOOL_GROUPS.flatMap((group) => group.tools);

// Retired tool names that stay invocable for one generation, each forwarding to
// the tool that replaced it. An alias is declared here instead of being listed
// in TOOL_GROUPS on purpose: TOOL_GROUPS drives the router catalog, the
// catalogHint guard, and the `argument-hint`, so listing an alias there would
// advertise the retired name again. Declared rather than implicit, because the
// router routes an unlisted name to the catalog — the rendered dispatch clause
// derived from this list is what makes the old name route at all. An entry is
// removed with the next deliberate major release.
const DEPRECATED_TOOL_ALIASES = [{ alias: 'pr-review', replacement: 'merge-gate' }];

// Declared tool-to-tool workflow edges: `from` runs `to` as part of its own run. The setup-status
// ownership projection follows exactly these edges (and the deprecated aliases never), so the domain
// owners of `to` are reported for `from` too; a plain `{{SKILL:X}}` mention is no edge. The workflow
// edge guard checks each against the `from` source and its eager/lazy shared include closure, and
// requires every internal-tool reference in that closure to be declared here or in
// WORKFLOW_POINTER_REFERENCES. Exposed-tool references are not checked in reverse, so their actual
// execution handoffs must be declared explicitly, including delivery and plan publication through
// shared fragments. An optional `mode` says `from` runs `to` only in that resolver mode
// (`MODE_TOOLS`); retired-row stops map per (tool, mode), owner reach ignores it.
const WORKFLOW_EDGES = [
  { from: 'merge-gate', to: 'iterate', mode: 'pr' },
  ...['apply-plan', 'apply-issues', 'apply-review', 'iterate'].flatMap((from) =>
    ['build', 'fix', 'refactor', 'docs'].map((to) => ({ from, to })),
  ),
  ...['build', 'fix', 'refactor', 'docs', 'maintain', 'iterate', 'deliver', 'plan'].flatMap(
    (from) => ['commit', 'pr'].map((to) => ({ from, to })),
  ),
  { from: 'issue-buddy', to: 'plan' },
  // The Automation tool chains these same-session (docs/adr/automation-tool-category.md).
  ...['issue-buddy', 'plan-review', 'build', 'fix', 'refactor', 'docs', 'commit', 'pr'].map(
    (to) => ({
      from: 'autopilot',
      to,
    }),
  ),
  { from: 'apply', to: 'apply-plan' },
  { from: 'apply', to: 'apply-review' },
  { from: 'apply', to: 'apply-issues' },
  { from: 'apply-review', to: 'apply-review-remote' },
  { from: 'apply-review', to: 'apply-review-commit-mechanics' },
  { from: 'concept', to: 'concept-review' },
  { from: 'review', to: 'concept-review' },
  { from: 'plan', to: 'plan-review' },
  { from: 'review', to: 'plan-review' },
];
// References from a tool source to an internal tool that run nothing: a redirect that ends the run
// and points the user elsewhere, a back-reference from a sub-file to its host, or a hand-off the user
// starts later. The projection does not follow them; declaring them keeps the reverse guard exact.
// The guard whitelists per (from, to) pair, not per occurrence: once a pair is listed here, a later
// real delegation between the same two tools passes it silently, so a new in-run delegation must be
// declared in WORKFLOW_EDGES (and removed from this list).
const WORKFLOW_POINTER_REFERENCES = [
  { from: 'apply-issues', to: 'apply-plan' }, // wrong source type: point and end
  { from: 'apply-issues', to: 'apply-review' }, // wrong source type: point and end
  { from: 'apply-plan', to: 'apply-review' }, // wrong source type: point and end
  { from: 'apply-plan', to: 'apply-issues' }, // wrong source type: point and end
  { from: 'apply-review-remote', to: 'apply-plan' }, // wrong source type: point and end
  { from: 'apply-review-remote', to: 'apply-issues' }, // wrong source type: point and end
  { from: 'apply-review-remote', to: 'apply-review' }, // sub-file naming its host
  { from: 'apply-review-commit-mechanics', to: 'apply-review' }, // sub-file naming its host
  { from: 'plan', to: 'apply-plan' }, // the plan's later implementation, started by the user
  { from: 'plan-issue', to: 'apply-issues' }, // `issue-tracker` names the issue-driven flow
  { from: 'backlog-audit', to: 'apply-issues' }, // `tracker-target` names the issue-driven flow
  { from: 'flow-upgrade', to: 'apply-issues' }, // `issue-state-sync` names the issue-driven caller
  { from: 'refactor', to: 'apply-review' }, // findings applied later by the user
  { from: 'setup', to: 'apply-review' }, // the owner of the `applyReview` config keys
  { from: 'apply-review', to: 'apply-plan' }, // shared source classification, not execution
  // Shared contracts describe their caller chains and later apply workflows without running them.
  ...['build', 'fix', 'refactor', 'docs'].flatMap((from) =>
    ['apply-plan', 'apply-issues', 'apply-review-remote'].map((to) => ({ from, to })),
  ),
  ...[
    'build',
    'fix',
    'docs',
    'cleanup',
    'iterate',
    'maintain',
    'merge-gate',
    'plan',
    'plan-issue',
    'review',
  ].map((from) => ({ from, to: 'apply-review' })),
  ...[
    'apply-review',
    'cleanup',
    'iterate',
    'maintain',
    'merge-gate',
    'plan',
    'review',
    'setup',
  ].map((from) => ({ from, to: 'apply-issues' })),
  ...['apply-issues', 'iterate', 'maintain', 'merge-gate', 'plan', 'review'].map((from) => ({
    from,
    to: 'apply-review-remote',
  })),
  // The question-site table of the lazy `scored-decisions` names `src/tools/plan-review.md` as a
  // question source; the implementing workflows and `pr` never run plan-review through it.
  ...['build', 'fix', 'refactor', 'docs', 'pr'].map((from) => ({ from, to: 'plan-review' })),
  // The lazy `tracker-target` behind `issue-state-sync` names the issue-driven flow.
  ...['issue-buddy', 'pr'].map((from) => ({ from, to: 'apply-issues' })),
  // autopilot's lazy source detection, worktree and delivery fragments name the apply chain; it
  // routes a non-plain issue to `apply` and never runs these itself.
  ...['apply-plan', 'apply-review', 'apply-issues', 'apply-review-remote'].map((to) => ({
    from: 'autopilot',
    to,
  })),
];

// Guard: an alias is reachable by name only. It must never be an exposed tool
// (that would put the retired name back into the catalog and the autocomplete),
// and it must forward to a tool that is actually invocable.
{
  const exposed = new Set(EXPOSED_TOOLS);
  for (const { alias, replacement } of DEPRECATED_TOOL_ALIASES) {
    if (exposed.has(alias)) {
      process.stderr.write(
        `ERROR: deprecated alias "${alias}" must not be listed in TOOL_GROUPS/EXPOSED_TOOLS\n`,
      );
      process.exit(1);
    }
    if (!exposed.has(replacement)) {
      process.stderr.write(
        `ERROR: deprecated alias "${alias}" forwards to "${replacement}", which is not an exposed tool\n`,
      );
      process.exit(1);
    }
  }
}

// Guard: every structure-gate allowlist entry names a guarded entry, so a renamed tool cannot keep
// a stale admission while its successor is silently gated, and an internal tool an admitted tool
// delegates to is admitted for at least the same outcomes.
{
  const violations = findStructureGateAllowlistViolations(STRUCTURE_GATE_ALLOWLIST, {
    exposedTools: EXPOSED_TOOLS,
    aliases: DEPRECATED_TOOL_ALIASES,
    workflowEdges: WORKFLOW_EDGES,
  });
  for (const { tool, reason } of violations) {
    process.stderr.write(`ERROR: structure-gate allowlist: "${tool}" ${reason}\n`);
  }
  if (violations.length > 0) process.exit(1);
}
// Guard: a structure-gate line exception carries no preflight call, so the allowlist must admit it
// under every outcome.
for (const tool of STRUCTURE_GATE_LINE_EXCEPTIONS) {
  if (!isStructureGateExemptTool(tool)) {
    process.stderr.write(
      `ERROR: structure-gate line exception "${tool}" is not admitted under every outcome\n`,
    );
    process.exit(1);
  }
}

// Tools outside the next-steps emission contract. Every other `src/tools/*.md`
// must lazily load the fragment and carry at least one row in its table, so the
// emitting set is `count(src/tools/*.md) - |exemptions|` and a newly added tool
// has to opt in or out deliberately instead of silently shipping without a
// recommendation. Each entry names why the generic block does not apply, including
// internal runs whose end states belong to their user-facing parent.
const NEXT_STEPS_EXEMPT_TOOLS = new Set([
  'version', // informational output; there is no run state to continue from
  'retro', // chat recommendations are the requested result; no saved executable source
  'focus',
  'overview', // its card's "Next step" block is the recommendation; a second block would compete
  'flow-upgrade', // the migration proof and receipt determine the exact recovery or resume action
  'pr-review', // deprecated forwarder; the tool it forwards to emits
  'apply-plan', // not user-invocable (src/SKILL.md); its end states live on `apply`
  'apply-review', // not user-invocable; its end states live on `apply`
  'apply-issues', // not user-invocable; its end states live on `apply`
  'plan-review', // not user-invocable; its end states live on `review` and `plan`
  'concept-review', // not user-invocable; its end states live on `review` and `concept`
  'apply-review-remote', // internal sub-file of apply-review with no completion phase
  'apply-review-commit-mechanics', // internal sub-file of apply-review with no completion phase
]);

// Agents outside the central-skill recommendation contract. Every other
// `src/agents/*.md` must carry a `## Recommended skills` section, so the
// obligated set is `count(src/agents/*.md) - |exemptions|` and a newly added
// agent has to name its domain owner or opt out deliberately instead of
// silently shipping a second copy of a centrally owned playbook. The set covers
// agents only: `src/shared/skill-discovery.md` states that a missing section is
// legitimate for a tool, and tools such as `version` or `cleanup` have no domain
// owner to name. Each entry names the reason no central skill owns its work.
const SKILL_RECOMMENDATION_EXEMPT_AGENTS = new Set([
  // resolving a merge conflict has no declared central domain owner; the role
  // carries that rationale in its own source prose
  'merge-conflict-resolver',
]);

// Repository-only reference guard (#497). Files under these roots exist only in
// this source repository: no build target ships them, so shipped text that
// links to one or names one in a code span is dead for every consumer.
const REPOSITORY_ONLY_ROOTS = [
  'docs/developer-guide', // maintainer documentation; never copied into a target
  'test', // unit and distribution suites
  'evals', // behavioural eval suites and their recorded evidence
  'src', // sources are shipped only in rendered form, under different paths
  'scripts', // repository maintenance scripts (runtime scripts ship from src/scripts)
  'site', // project website sources
];
const REPOSITORY_ONLY_ROOT_FILES = [
  'build.mjs', // the build itself
  'build-lib.mjs', // the build's pure helpers
  'README.md.src', // README source; only the generated README is published
];
// Repository-only files shipped text may still name. Each entry must name an
// existing file under the roots above, or the build fails as stale.
const REPOSITORY_ONLY_REFERENCE_ALLOWLIST = [
  // `docs.md` and `doc-categories.md` name it as a target-project path, not this repository's file
  'docs/developer-guide/README.md',
  // build's Phase 7 closed list (b) names it as a target-project build file, not this repository's
  'build.mjs',
  // autopilot's architecture-fit sources name it as a target-project path, not this repository's
  'docs/developer-guide/architecture.md',
];

const releasePleaseManifestPath = join(ROOT_DIR, '.release-please-manifest.json');
if (!existsSync(releasePleaseManifestPath)) {
  process.stderr.write('ERROR: .release-please-manifest.json not found in project root\n');
  process.exit(1);
}
let VERSION;
try {
  const manifest = JSON.parse(readFileSync(releasePleaseManifestPath, 'utf8'));
  VERSION = manifest['.'];
} catch (err) {
  process.stderr.write(`ERROR: Could not read .release-please-manifest.json: ${err.message}\n`);
  process.exit(1);
}
if (!/^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(VERSION ?? '')) {
  process.stderr.write(
    'ERROR: .release-please-manifest.json must contain a semver string at key "."\n',
  );
  process.exit(1);
}
// The git hash is purely cosmetic version metadata; outside a git repo
// (e.g. a source export) fall back to a placeholder instead of failing.
//
// It is also overridable, and for a reason that is not cosmetic at all. Because
// the hash changes with every commit, so does every built artifact — which makes
// the output unusable as an identity for anything that outlives one commit. The
// behavioural eval suite hashes the built skill to bind its recorded runs to the
// gate they exercised; with a moving hash in the tree, committing that evidence
// changes the very thing it claims to describe, and it can never validate. A
// caller that needs a commit-independent build sets
// EFFECTIVE_FLOW_BUILD_GIT_HASH to a fixed marker. Ordinary builds set nothing
// and keep stamping the real hash.
let GIT_SHORT_HASH = process.env.EFFECTIVE_FLOW_BUILD_GIT_HASH;
if (!GIT_SHORT_HASH) {
  try {
    GIT_SHORT_HASH = execSync('git rev-parse --short HEAD', {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    GIT_SHORT_HASH = 'nogit';
    process.stderr.write('WARN: git hash unavailable, using "nogit"\n');
  }
}
const VERSION_STRING = `${VERSION} (${GIT_SHORT_HASH})`;

// --- Guard: the skill's source repository ---
// The root package.json `repository` is the one source of truth for where Effective Flow's source
// lives. Every target ships it as frontmatter `metadata.source-repository` of SKILL.md, from which
// `capture` maps a skill named as a finding's owner to the repository that takes the issue. Only
// the plain canonical form is accepted, an https URL of exactly `<host>/<owner>/<repo>` on a GitHub
// or Forgejo host, so the shipped value is usable verbatim as an issue target and equals the field.
const SOURCE_REPOSITORY_PATTERN =
  /^https:\/\/[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+\/[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9_-])?\/[A-Za-z0-9._-]*[A-Za-z0-9_-]$/;
let SOURCE_REPOSITORY;
try {
  SOURCE_REPOSITORY = JSON.parse(readFileSync(join(ROOT_DIR, 'package.json'), 'utf8')).repository;
} catch (err) {
  process.stderr.write(`ERROR: Could not read package.json: ${err.message}\n`);
  process.exit(1);
}
if (
  typeof SOURCE_REPOSITORY !== 'string' ||
  !SOURCE_REPOSITORY_PATTERN.test(SOURCE_REPOSITORY) ||
  /\.git$/.test(SOURCE_REPOSITORY)
) {
  process.stderr.write(
    'ERROR: package.json "repository" must be a plain https repository URL ' +
      `(https://<host>/<owner>/<repo>, no .git suffix); found ${JSON.stringify(SOURCE_REPOSITORY)}\n`,
  );
  process.exit(1);
}

// --- Guard: mandatory curated README per documentation category ---
// doc-categories.md requires a README.md landing page in user-guide and
// developer-guide once the category holds any document. Enforce it here so the
// required entry point cannot silently disappear (CI runs `node build.mjs`).
{
  const docsDir = join(ROOT_DIR, 'docs');
  const entriesByCategory = {};
  for (const category of README_MANDATORY_CATEGORIES) {
    const categoryDir = join(docsDir, category);
    entriesByCategory[category] = existsSync(categoryDir) ? readdirSync(categoryDir) : [];
  }
  const missingReadmes = missingCategoryReadmes(entriesByCategory);
  if (missingReadmes.length > 0) {
    for (const category of missingReadmes) {
      process.stderr.write(
        `ERROR: docs/${category}/ holds documents but is missing the mandatory docs/${category}/README.md landing page\n`,
      );
    }
    process.exit(1);
  }
}

// --- Guard: developer-only scripts never become consumer install commands ---
// README.md and all user-guide Markdown files are delivered to the default
// branch. Plain filename mentions remain valid; executable local commands do
// not, because manager installation consumes the built default-branch payload.
{
  const markdownFiles = [join(ROOT_DIR, 'README.md')];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith('.md')) markdownFiles.push(path);
    }
  };
  visit(DOCS_USER_GUIDE);

  const violations = markdownFiles.flatMap((file) =>
    findProhibitedConsumerScriptCommands(readFileSync(file, 'utf8')).map((hit) => ({
      file: relative(ROOT_DIR, file),
      ...hit,
    })),
  );
  if (violations.length > 0) {
    process.stderr.write(
      'ERROR: consumer docs guard (#160): developer-only scripts must not be executable install commands:\n' +
        violations.map(({ file, line, command }) => `  ${file}:${line}: ${command}`).join('\n') +
        '\n',
    );
    process.exit(1);
  }
}

// --- Guard: retired config paths stay confined to migration documentation ---
// The living project-setup ADR is the only current configuration interface.
// Scan the hand-maintained consumer sources recursively so stale operational
// `.effective-flow/config.json` instructions cannot reach the delivery branch.
{
  const markdownFiles = [join(ROOT_DIR, 'README.md')];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && entry.name.endsWith('.md')) markdownFiles.push(path);
    }
  };
  visit(DOCS_USER_GUIDE);

  const violations = markdownFiles.flatMap((file) =>
    findRetiredConfigDocViolations(relative(ROOT_DIR, file), readFileSync(file, 'utf8')),
  );
  if (violations.length > 0) {
    process.stderr.write(
      'ERROR: delivery docs config guard (#166): retired config references are allowed only in explicit migration sections:\n' +
        violations
          .map(({ file, line, kind, reference }) => `  ${file}:${line}: ${kind}: ${reference}`)
          .join('\n') +
        '\n',
    );
    process.exit(1);
  }
}

// --- Guard: current ADR guidance follows the effective-product ownership contract ---
// The central skill discovers and follows this repository's living ADR
// convention. Scan only current normative/contributor guidance: archived plans
// remain historical records and are intentionally outside this guard's scope.
{
  const guidanceFiles = [
    join(ROOT_DIR, 'AGENTS.md'),
    join(ROOT_DIR, 'docs', 'developer-guide', 'configuration.md'),
    join(ROOT_DIR, 'docs', 'developer-guide', 'skill-ownership.md'),
    join(ROOT_DIR, 'src', 'shared', 'adr-convention.md'),
    // Added when the fragment below gained its relationship paragraph. A word-ban in
    // `test/workflow-contracts.test.mjs` previously kept `effective-product` out of it precisely
    // because the guard could not see it; scanning it is the restoration of that property, not its
    // removal.
    join(ROOT_DIR, 'src', 'shared', 'project-adr-convention.md'),
  ];
  const violations = guidanceFiles.flatMap((file) =>
    findStaleAdrContractClaims(readFileSync(file, 'utf8')).map((hit) => ({
      file: relative(ROOT_DIR, file),
      ...hit,
    })),
  );
  if (violations.length > 0) {
    process.stderr.write(
      'ERROR: ADR ownership-contract guard (#167): current guidance must describe the living ADR model as a declared repository convention followed by effective-product:\n' +
        violations
          .map(({ file, line, kind, claim }) => `  ${file}:${line}: ${kind}: ${claim}`)
          .join('\n') +
        '\n',
    );
    process.exit(1);
  }
}

// --- Guard: the retired brand never returns to the sources ---
// The `firmo` -> `effective-flow` rename left the capitalized brand behind in
// prose, where nothing marked it as stale. Scan every hand-written source so a
// capitalized leftover, in prose or in an all-caps build token, fails the build
// instead of shipping; the lowercase `firmo-` label prefix and `.firmo/` legacy
// paths are live read compatibility and stay untouched. The two build scripts
// are in scope alongside `src/`: a guard blind to its own host file is how the
// first leftover survived here, in a comment naming the product. They stay
// clean on the marker exemption, not on being skipped. Like the neighbouring
// literal scans this reports every offender and exits, rather than throwing on
// the first one, so one build names the full list.
{
  const sourceFiles = [join(ROOT_DIR, 'build.mjs'), join(ROOT_DIR, 'build-lib.mjs')];
  const visit = (directory) => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile() && /\.(?:md|mjs|json)$/.test(entry.name)) sourceFiles.push(path);
    }
  };
  visit(SOURCE_DIR);

  // Normative documentation is in scope alongside the sources, enumerated like
  // the ADR ownership-contract guard above rather than walked from `docs/`, so
  // the excluded neighbours stay excluded on purpose and nobody "completes" the
  // list later:
  //   - `docs/plan/` including its archive: plans are historical records and
  //     legitimately quote the retired brand, down to their file names;
  //   - `docs/review/`: the architecture review carries the retired brand as
  //     the subject of its finding F-02;
  //   - shell scripts such as `local-common.sh`: they read the frozen legacy
  //     repository environment alias, whose name carries the brand in capitals.
  // Normative documents that sit outside those directories are enumerated
  // individually here.
  sourceFiles.push(
    join(ROOT_DIR, 'AGENTS.md'),
    join(ROOT_DIR, 'README.md.src'),
    join(ROOT_DIR, 'README.md'),
    join(ROOT_DIR, 'docs', 'readme-theme.md'),
  );
  for (const directory of [
    join(ROOT_DIR, 'docs', 'adr'),
    join(ROOT_DIR, 'docs', 'developer-guide'),
    DOCS_USER_GUIDE,
  ]) {
    visit(directory);
  }

  // A file name carries the brand just as publicly as the prose inside it, so
  // scan it too -- separately, because the scanner reports 1-based line numbers
  // and prepending the name to the content would shift every content hit by one
  // line. A name hit is reported as its own kind instead of a line number.
  const violations = sourceFiles.flatMap((file) => {
    const path = relative(ROOT_DIR, file);
    return [
      ...findStaleBrandReferences(basename(file)).map(({ reference }) => ({
        file: path,
        kind: 'file name',
        reference,
      })),
      ...findStaleBrandReferences(readFileSync(file, 'utf8')).map(({ line, reference }) => ({
        file: path,
        line,
        reference,
      })),
    ];
  });
  if (violations.length > 0) {
    process.stderr.write(
      'ERROR: stale brand guard: src/, the build scripts and the normative documentation name the product "Effective Flow"; the frozen backcompat marker "**Firmo project setup:**" is the only permitted occurrence:\n' +
        violations
          .map(({ file, line, kind, reference }) =>
            kind ? `  ${file}: ${kind}: ${reference}` : `  ${file}:${line}: ${reference}`,
          )
          .join('\n') +
        '\n',
    );
    process.exit(1);
  }
}

// --- Clean and (re)create the temporary output tree ---

rmSync(DIST_TMP, { recursive: true, force: true });
rmSync(DIST_BAK, { recursive: true, force: true });
// Native skill payloads are separate from their registered agent sidecars.
mkdirSync(join(CODEX_SKILL_DIR, 'tools'), { recursive: true });
mkdirSync(CODEX_AGENTS_DIR, { recursive: true });
mkdirSync(join(CLAUDE_SKILL_DIR, 'tools'), { recursive: true });
mkdirSync(CLAUDE_AGENTS_DIR, { recursive: true });
// Managers receive one harness-neutral skill with bundled worker contracts.
mkdirSync(join(PORTABLE_SKILL_DIR, 'tools'), { recursive: true });
mkdirSync(PORTABLE_WORKERS_DIR, { recursive: true });

// Runtime prompts delegate provider mechanics to the shipped helper. Keep raw
// CLI/API recipes and runtime flag discovery out of tool/shared Markdown.
{
  const violations = [];
  for (const directory of [TOOLS_DIR, SHARED_DIR, AGENTS_DIR]) {
    for (const file of readdirSync(directory).filter((name) => name.endsWith('.md'))) {
      const path = join(directory, file);
      for (const hit of findRemoteTrackerRecipeViolations(readFileSync(path, 'utf8'))) {
        violations.push(`${relative(ROOT_DIR, path)}:${hit.line}: ${hit.kind}: ${hit.text}`);
      }
    }
  }
  for (const hit of findRemoteTrackerRecipeViolations(readFileSync(ROUTER_SRC, 'utf8'))) {
    violations.push(`${relative(ROOT_DIR, ROUTER_SRC)}:${hit.line}: ${hit.kind}: ${hit.text}`);
  }
  if (violations.length > 0) {
    process.stderr.write(
      `ERROR: remote-tracker recipe guard (#169): runtime prompts must delegate deterministic transport mechanics to scripts/remote-tracker.mjs:\n${violations.join('\n')}\n`,
    );
    process.exit(1);
  }
}

// --- Dependency-free runtime guard ---
// The patterns below are a text scan, not a parser, so their limits are worth
// stating. They see a static `import`/`export … from '<specifier>'` including a
// multi-line clause, a side-effect `import '<specifier>'`, and a dynamic
// `import('<specifier>')`. A static form has to open a statement — file start,
// newline, `;` or `}` — and the span before the specifier may cross neither a
// quote nor a parenthesis; that is what keeps prose out of the results, because
// a comment quoting a phrase after the word "from" never opens a statement.
// (An unanchored `from\s+['"]…['"]` scan did match such comments, since `\s`
// crosses newlines.) What the scan does not see: a specifier assembled at
// runtime (`import(name)`, a template literal) or reached through
// `createRequire`. A script needing either has to be checked by hand.
const STATIC_IMPORT_SPECIFIER =
  /(?:^|[\n;}])\s*(?:import|export)\b[^'";()]*\bfrom\s*['"]([^'"\n]+)['"]/g;
const SIDE_EFFECT_IMPORT_SPECIFIER = /(?:^|[\n;}])\s*import\s*['"]([^'"\n]+)['"]/g;
const DYNAMIC_IMPORT_SPECIFIER = /\bimport\s*\(\s*['"]([^'"\n]+)['"]\s*\)/g;

for (const file of projectTargetGraph({
  target: 'portable',
  sources: new Map(),
  runtimeScriptFiles: RUNTIME_SCRIPT_FILES,
}).runtimeScriptFiles) {
  const path = join(RUNTIME_SCRIPTS_DIR, file);
  if (!existsSync(path)) {
    process.stderr.write(`ERROR: runtime script source missing: ${path}\n`);
    process.exit(1);
  }
  const source = readFileSync(path, 'utf8');
  const imports = [
    ...source.matchAll(STATIC_IMPORT_SPECIFIER),
    ...source.matchAll(SIDE_EFFECT_IMPORT_SPECIFIER),
    ...source.matchAll(DYNAMIC_IMPORT_SPECIFIER),
  ].map((match) => match[1]);
  const thirdParty = imports.filter(
    (specifier) => !specifier.startsWith('node:') && !specifier.startsWith('./'),
  );
  if (thirdParty.length > 0) {
    process.stderr.write(
      `ERROR: runtime scripts must be dependency-free; ${file} imports ${thirdParty.join(', ')}\n`,
    );
    process.exit(1);
  }
}

// Whether `doc` (a path below docs/) exists in this checkout and carries the heading `anchor`.
const docAnchorResolves = (doc, anchor) => docAnchorResolvesBelow(ROOT_DIR, doc, anchor);

// --- Include transforms (I/O; the pure transforms live in build-lib.mjs) ---

function resolveIncludes(body, context) {
  return resolveEagerIncludes(body, {
    context,
    readFragment(name) {
      const filePath = join(SHARED_DIR, `${name}.md`);
      if (!existsSync(filePath)) throw new Error(`include target not found: ${filePath}`);
      return readFileSync(filePath, 'utf8');
    },
  });
}

// --- Collect sources ---

const tools = []; // { name, description, body }
const agents = []; // { name, fm, body }
let budgetReport = []; // [{ name, lines, limit }] — always-loaded size of every tool (#99)
let fastProfileAgents = new Set();
// The spawn sites that render the portable Fast tier line: the one site each authorized initial
// implementation phase binds its Fast references to.
const fastSpawnSites = new Set();
// The structure-gate entries (exposed tools, aliases and every tool they reach); set by the wiring
// guard once every tool source is read.
let structureGateEntrySet = new Set();
const setupStatusProjections = new Map();
const targetGraphs = new Map();
let setupStatusProjectionJson = null; // generated scripts/setup-status-owners.json (#485)

try {
  const toolFiles = readdirSync(TOOLS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();
  const agentFiles = readdirSync(AGENTS_DIR)
    .filter((f) => f.endsWith('.md'))
    .sort();

  // Known-name sets for the dead-reference guard: every {{SKILL:X}} must be a
  // tool source and every {{AGENT:X}} an agent source.
  const knownTools = new Set(toolFiles.map((f) => basename(f, '.md')));
  const knownAgents = new Set(agentFiles.map((f) => basename(f, '.md')));

  // Guard: every tool the configuration resolver's retired-row successor sets (or its exemption)
  // name is a real tool source, internal ones included. A renamed tool would otherwise silently
  // lose its retired-row stop, because the resolver treats an unnamed tool as resolving no successor.
  for (const name of SUCCESSOR_SET_TOOLS) {
    if (!knownTools.has(name)) {
      throw new Error(
        `stale config-resolve successor set: scripts/config-resolve-core.mjs names "${name}", but src/tools/${name}.md does not exist`,
      );
    }
  }

  // Guard: the resolver's alias map equals DEPRECATED_TOOL_ALIASES in both directions. A forwarding
  // alias that the resolver did not know would resolve no successor set and lose its target's
  // retired-row stops; a resolver alias the build no longer declares would outlive its removal.
  const aliasDivergence = toolAliasDivergence(DEPRECATED_TOOL_ALIASES);
  if (aliasDivergence.length > 0) {
    throw new Error(
      `config-resolve alias map diverges from DEPRECATED_TOOL_ALIASES: ${aliasDivergence.join('; ')}`,
    );
  }

  // Guard: no dead next-steps exemption. The emitting set is derived as
  // `tool sources - exemptions`, so an entry for a renamed or deleted tool would
  // not fail anywhere — it would silently keep the set one tool too small.
  for (const name of NEXT_STEPS_EXEMPT_TOOLS) {
    if (!knownTools.has(name)) {
      throw new Error(
        `stale next-steps exemption: NEXT_STEPS_EXEMPT_TOOLS lists "${name}", but src/tools/${name}.md does not exist`,
      );
    }
  }
  const refConfig = {
    // Reference rendering counts an alias as invocable: a deprecation notice
    // addressed to a user has to name the invocation, so `{{SKILL:<alias>}}`
    // must render as `/effective-flow <alias>` rather than as the internal
    // `tools/<alias>.md`. The catalog and the `argument-hint` below stay on the
    // pure EXPOSED_TOOLS, which is what keeps the retired name unadvertised.
    exposedTools: [...EXPOSED_TOOLS, ...DEPRECATED_TOOL_ALIASES.map((entry) => entry.alias)],
    agentPrefix: AGENT_PREFIX,
    skillName: SKILL_NAME,
    knownTools,
    knownAgents,
  };
  // Set once every agent tier and the spawn-site table are validated, before any target renders.
  let modelTierConfig = null;
  const renderGeneratedBody = (body, harness, config) => {
    if (!modelTierConfig) {
      throw new Error(`model-tier configuration is not ready (in ${config.context})`);
    }
    const rendered = renderBody(
      renderModelTierDirectives(targetGraphs.get(harness).projectText(body), harness, {
        ...modelTierConfig,
        sites: new Map(targetGraphs.get(harness).spawnSites.map((site) => [site.id, site])),
        context: `${config.context} (${harness})`,
      }),
      harness,
      config,
    );
    assertNoUnresolvedEagerIncludes(rendered, { context: `${config.context} (${harness})` });
    // A lazy fence is just as unshippable as an eager one: the delivered skill
    // never explains the directive, so a raw fence reads as inert prose and the
    // deferred fragment is silently skipped.
    assertNoUnresolvedLazyIncludes(rendered, { context: `${config.context} (${harness})` });
    return rendered;
  };

  // Workers spawn nothing, so a rendered worker body in any target carries no tier line.
  const assertNoWorkerTierLine = (body, harness, context) => {
    const lines = findRenderedSpawnSiteLines(body);
    if (lines.length > 0) {
      throw new Error(
        `Worker tier-line guard: ${context} (${harness}) renders a spawn-site tier line at body line ${lines.join(', ')}; workers spawn nothing`,
      );
    }
    return body;
  };

  // --- Central-skill ownership guard (#168) ---
  // Validate only Effective Flow's declared relationships. This guard reads no
  // upstream checkout, performs no network access, and treats provenance in the
  // manifest as informational rather than as a compatibility pin.
  for (const path of [SKILL_OWNERSHIP_MANIFEST, SKILL_OWNERSHIP_GUIDE, RELEVANCE_GATE_SOURCE]) {
    if (!existsSync(path)) {
      throw new Error(`Skill-ownership contract file not found: ${path}`);
    }
  }
  const ownershipManifest = parseSkillOwnershipManifest(
    readFileSync(SKILL_OWNERSHIP_MANIFEST, 'utf8'),
    { context: relative(ROOT_DIR, SKILL_OWNERSHIP_MANIFEST) },
  );
  const ownershipRows = parseSkillOwnershipTable(readFileSync(SKILL_OWNERSHIP_GUIDE, 'utf8'), {
    context: relative(ROOT_DIR, SKILL_OWNERSHIP_GUIDE),
  });
  const toolRecommendationSources = toolFiles.map((file) => ({
    consumer: basename(file, '.md'),
    context: `tools/${file}`,
    text: readFileSync(join(TOOLS_DIR, file), 'utf8'),
  }));
  const agentRecommendationSources = agentFiles.map((file) => ({
    consumer: basename(file, '.md'),
    context: `agents/${file}`,
    text: readFileSync(join(AGENTS_DIR, file), 'utf8'),
  }));
  const recommendationSources = [...toolRecommendationSources, ...agentRecommendationSources];
  // The ownership manifest and the pair keys inside assertSkillOwnershipContract
  // identify a consumer by bare name, so the two kinds must stay distinguishable
  // by name alone.
  const sharedOwnershipSources = new Map(
    readdirSync(SHARED_DIR)
      .filter((file) => file.endsWith('.md'))
      .sort()
      .map((file) => [basename(file, '.md'), readFileSync(join(SHARED_DIR, file), 'utf8')]),
  );
  assertDisjointConsumerNames(
    {
      toolNames: toolRecommendationSources.map((source) => source.consumer),
      agentNames: agentRecommendationSources.map((source) => source.consumer),
      sharedNames: [...sharedOwnershipSources.keys()],
    },
    { context: 'central-skill ownership guard' },
  );
  const recommendationChains = collectRecommendedSkillChains(recommendationSources);
  // Roster guard: every agent either names its domain owner or is exempt. The
  // chains are collected from the agent sources alone so a same-named tool can
  // never satisfy an agent's obligation.
  assertAgentSkillRecommendationRoster(
    {
      agents: agentFiles.map((file) => basename(file, '.md')),
      sectionAgents: collectRecommendedSkillSections(agentRecommendationSources),
      recommendationChains: collectRecommendedSkillChains(agentRecommendationSources),
      exemptAgents: SKILL_RECOMMENDATION_EXEMPT_AGENTS,
      // What satisfies the roster is the manifest, not any parsed bullet: an
      // allowlisted external skill is a legitimate fallback but owns no domain,
      // so it must not stand in for the central owner.
      ownedSkills: new Set(
        ownershipManifest.relationships.map((relationship) => relationship.skill),
      ),
    },
    { context: 'agent skill-recommendation roster' },
  );
  const knownOwnershipConsumers = new Set([
    ...toolFiles.map((file) => basename(file, '.md')),
    ...agentFiles.map((file) => basename(file, '.md')),
    ...readdirSync(SHARED_DIR)
      .filter((file) => file.endsWith('.md'))
      .map((file) => basename(file, '.md')),
  ]);
  const relevanceGateOwners = parseSkillOwnershipRelevanceGateOwners(
    readFileSync(RELEVANCE_GATE_SOURCE, 'utf8'),
    { context: relative(ROOT_DIR, RELEVANCE_GATE_SOURCE) },
  );
  assertSkillOwnershipContract(
    {
      manifest: ownershipManifest,
      inventoryRows: ownershipRows,
      recommendationChains,
      relevanceGateOwners,
      knownConsumers: knownOwnershipConsumers,
      // Only tools and agents can carry a `## Recommended skills` section, so
      // the reverse check is limited to them; shared fragments are exempt by
      // kind. `knownOwnershipConsumers` above deliberately stays wider.
      recommendationCapableConsumers: new Set(
        recommendationSources.map((source) => source.consumer),
      ),
    },
    { context: 'central-skill ownership guard' },
  );

  // --- Setup-status ownership projection (#485) ---
  // The declared tool-to-tool edges are checked against the tool sources in both directions, then
  // the ownership projection below uses those edges and the validated spawn-site roles. It ships
  // beside the runtime scripts; guards (a) and (b) run inside the derivation.
  const toolOwnershipSources = new Map(
    toolRecommendationSources.map((source) => [source.consumer, source.text]),
  );
  assertSuccessorSetsReachExposedTools(
    {
      successorSets: SUCCESSOR_SETS,
      exemptTools: RETIRED_EXEMPT_TOOLS,
      exposedTools: EXPOSED_TOOLS,
      workflowEdges: WORKFLOW_EDGES,
      reaching: exposedToolsReaching,
    },
    { context: 'setup-status workflow edges' },
  );

  // --- Shared project-routing contract guard (#164) ---
  // All project-aware workflows load this runtime contract. Parse and validate
  // its ordered table before rendering so missing fallback routes, reordered
  // priorities, or dead agent references fail every distribution build.
  const projectRoutingContext = 'shared/project-routing.md';
  const projectRoutingPath = join(SHARED_DIR, 'project-routing.md');
  if (!existsSync(projectRoutingPath)) {
    throw new Error(`Project-routing contract not found: ${projectRoutingPath}`);
  }
  const projectRoutingSource = normalizeLineEndings(readFileSync(projectRoutingPath, 'utf8'));
  const projectRoutes = parseProjectRoutingTable(projectRoutingSource, {
    context: projectRoutingContext,
  });
  assertProjectRoutingContract(projectRoutes, { context: projectRoutingContext });
  validateRefs(projectRoutingSource, {
    knownTools,
    knownAgents,
    context: projectRoutingContext,
  });

  const routeClassificationIds = new Set();
  for (const [routeId] of ROUTE_PROFILE_CLASSIFICATION_ENTRIES) {
    if (routeClassificationIds.has(routeId)) {
      throw new Error(`Duplicate execution-profile route classification for "${routeId}"`);
    }
    routeClassificationIds.add(routeId);
  }
  const routeProfileClassification = Object.freeze(
    Object.fromEntries(ROUTE_PROFILE_CLASSIFICATION_ENTRIES),
  );
  const classifiedRoutes = Object.keys(routeProfileClassification).sort();
  const actualRoutes = projectRoutes.map(({ route }) => route).sort();
  if (JSON.stringify(classifiedRoutes) !== JSON.stringify(actualRoutes)) {
    throw new Error(
      `Execution-profile route classification must cover every project route exactly once; classified=${classifiedRoutes.join(', ')} actual=${actualRoutes.join(', ')}`,
    );
  }
  const classifiedFastRoutes = Object.entries(routeProfileClassification)
    .filter(([, classification]) => classification === 'fast-capable')
    .map(([route]) => route)
    .sort();
  if (JSON.stringify(classifiedFastRoutes) !== JSON.stringify([...FAST_CAPABLE_ROUTE_IDS].sort())) {
    throw new Error(
      `Execution-profile Fast-capable routes must be exactly ${FAST_CAPABLE_ROUTE_IDS.join(', ')}`,
    );
  }
  const allowedRouteClassifications = new Set([
    'fast-capable',
    'quality-only-implementation',
    'non-implementation',
  ]);
  for (const route of projectRoutes) {
    const classification = routeProfileClassification[route.route];
    if (!allowedRouteClassifications.has(classification)) {
      throw new Error(`Unsupported execution-profile classification for route "${route.route}"`);
    }
    if (classification === 'non-implementation' && route.implementer !== '') {
      throw new Error(`Non-implementation route "${route.route}" must not name an implementer`);
    }
    if (classification === 'quality-only-implementation' && route.implementer === '') {
      throw new Error(`Quality-only route "${route.route}" must name an implementer`);
    }
  }
  fastProfileAgents = new Set(
    FAST_CAPABLE_ROUTE_IDS.map((routeId) => {
      const route = projectRoutes.find(({ route }) => route === routeId);
      const match = route?.implementer.match(/^\{\{AGENT:([a-z0-9]+(?:-[a-z0-9]+)*)\}\}$/);
      if (!match) {
        throw new Error(
          `Fast-capable route "${routeId}" must resolve to exactly one implementation worker`,
        );
      }
      return match[1];
    }),
  );
  if (fastProfileAgents.size !== FAST_CAPABLE_ROUTE_IDS.length) {
    throw new Error('Fast-capable routes must resolve to unique implementation workers');
  }
  for (const agent of fastProfileAgents) {
    if (!knownAgents.has(agent)) {
      throw new Error(`Fast-capable route resolves to unknown worker "${agent}"`);
    }
    if (knownAgents.has(`${agent}-fast`)) {
      throw new Error(`Generated Fast worker name collides with src/agents/${agent}-fast.md`);
    }
  }
  validateAgentProfileMappings(AGENT_PROFILE_MAPPINGS, {
    context: 'native execution-profile mappings',
  });
  validateModelTierMappings(MODEL_TIER_MAPPINGS, { context: 'MODEL_TIER_MAPPINGS (build.mjs)' });
  validatePanelModelAllowlist(PANEL_MODEL_ALLOWLIST, MODEL_TIER_MAPPINGS, {
    context: 'PANEL_MODEL_ALLOWLIST (build.mjs)',
  });
  validateT3ModelPins(T3_MODEL_PINS, MODEL_TIER_MAPPINGS, PANEL_MODEL_ALLOWLIST, {
    context: 'T3_MODEL_PINS (build.mjs)',
  });
  // The pilot protocol script is copied byte for byte and cannot import this file, so its
  // Quality-mapping identity is checked here: a drift would let one generation span a Quality change.
  // Quality packets run on `deep-fast` and a tier-escalated one on `deep`, so both mappings count.
  const qualityMappingIdentity = `sha256:${createHash('sha256')
    .update(
      canonicalizeJson({
        'deep-fast': MODEL_TIER_MAPPINGS['deep-fast'],
        deep: MODEL_TIER_MAPPINGS.deep,
      }),
      'utf8',
    )
    .digest('hex')}`;
  if (PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY !== qualityMappingIdentity) {
    throw new Error(
      `Pilot protocol Quality-mapping identity ${PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY} ` +
        `(scripts/pilot-measurement-protocol.mjs) differs from MODEL_TIER_MAPPINGS deep-fast and deep ` +
        `${qualityMappingIdentity}; a change needs a new protocol version and migration`,
    );
  }
  refConfig.profileMappings = AGENT_PROFILE_MAPPINGS;
  refConfig.fastProfileAgents = fastProfileAgents;
  // The harness-qualification record must describe the Fast mapping this build ships: a changed
  // mapping invalidates every probe until a new one is recorded.
  if (!existsSync(FAST_HARNESS_QUALIFICATION_SRC)) {
    throw new Error(`Fast harness qualification not found: ${FAST_HARNESS_QUALIFICATION_SRC}`);
  }
  try {
    validateFastHarnessQualification(
      JSON.parse(readFileSync(FAST_HARNESS_QUALIFICATION_SRC, 'utf8')),
      { fastMappings: AGENT_PROFILE_MAPPINGS.fast },
    );
  } catch (error) {
    throw new Error(`${error.message} (in src/scripts/${FAST_HARNESS_QUALIFICATION_FILE})`, {
      cause: error,
    });
  }

  // The long-check host qualification table: a row may be `qualified` only with a set `authority`
  // and an `acceptance` entry whose doc and anchor exist under docs/ and whose `releasedVersion`
  // is not newer than this build's version.
  const releasedCore = VERSION.match(/^\d+\.\d+\.\d+/)[0];
  try {
    validateLongCheckHostQualification(
      JSON.parse(readFileSync(join(RUNTIME_SCRIPTS_DIR, LONG_CHECK_QUALIFICATION_FILE), 'utf8')),
      { resolveAcceptance: docAnchorResolves, currentVersion: releasedCore },
    );
  } catch (error) {
    throw new Error(`${error.message} (in src/scripts/${LONG_CHECK_QUALIFICATION_FILE})`, {
      cause: error,
    });
  }

  // The T3 PR-watch qualification record: strict schema, and every row's acceptance doc and anchor
  // exist under docs/. It carries no released version, since its acceptance observed T3 Code
  // behaviour without an Effective Flow tool running.
  try {
    validateT3PrWatchQualification(
      JSON.parse(readFileSync(join(RUNTIME_SCRIPTS_DIR, T3_PR_WATCH_QUALIFICATION_FILE), 'utf8')),
      { resolveAcceptance: docAnchorResolves },
    );
  } catch (error) {
    throw new Error(`${error.message} (in src/scripts/${T3_PR_WATCH_QUALIFICATION_FILE})`, {
      cause: error,
    });
  }

  // Fast-profile tokens are legal only inside each workflow's initial implementation phase.
  // `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 adopt them on their five Fast-capable
  // implementer selector lines.
  const profilePhaseAuthorizations = new Map([
    [
      'shared/build-delegated-run.md',
      {
        phase: 'Build Phase 2',
        startHeading: '### Phase 2: Implementation',
        endHeading: '### Phase 3: Documentation',
      },
    ],
    [
      'tools/refactor.md',
      {
        phase: 'Refactor Phase 3',
        startHeading: '### Phase 3: Refactoring',
        endHeading: '### Phase 3.5: Documentation sync',
      },
    ],
    [
      'tools/fix.md',
      {
        phase: 'Fix Phase 3',
        startHeading: '### Phase 3: Fix',
        endHeading: '### Phase 3.5: Documentation sync',
      },
    ],
  ]);
  const profileSources = [
    { context: 'SKILL.md', text: readFileSync(ROUTER_SRC, 'utf8') },
    ...toolFiles.map((file) => ({
      context: `tools/${file}`,
      text: readFileSync(join(TOOLS_DIR, file), 'utf8'),
    })),
    ...agentFiles.map((file) => ({
      context: `agents/${file}`,
      text: readFileSync(join(AGENTS_DIR, file), 'utf8'),
    })),
    ...readdirSync(SHARED_DIR)
      .filter((file) => file.endsWith('.md'))
      .map((file) => ({
        context: `shared/${file}`,
        text: readFileSync(join(SHARED_DIR, file), 'utf8'),
      })),
  ];
  for (const source of profileSources) {
    const profileSourceText = normalizeLineEndings(source.text);
    const profileRefs = [...profileSourceText.matchAll(/\{\{AGENT_PROFILE:[^}]+\}\}/g)];
    if (profileRefs.length === 0) continue;
    const authorization = profilePhaseAuthorizations.get(source.context);
    if (!authorization) {
      throw new Error(
        `Fast-profile references are allowed only in the initial implementation phases of shared/build-delegated-run.md, tools/refactor.md and tools/fix.md; found one in ${source.context}`,
      );
    }

    const headingOffsets = (heading) => {
      const offsets = [];
      let offset = 0;
      for (const line of profileSourceText.split('\n')) {
        if (line === heading) offsets.push({ start: offset, end: offset + line.length });
        offset += line.length + 1;
      }
      if (offsets.length !== 1) {
        throw new Error(
          `${authorization.phase} authorization requires exactly one "${heading}" heading in ${source.context}`,
        );
      }
      return offsets[0];
    };
    const phaseStart = headingOffsets(authorization.startHeading);
    const phaseEnd = headingOffsets(authorization.endHeading);
    if (phaseStart.end >= phaseEnd.start) {
      throw new Error(
        `${authorization.phase} authorization headings are out of order in ${source.context}`,
      );
    }
    for (const profileRef of profileRefs) {
      if (profileRef.index <= phaseStart.end || profileRef.index >= phaseEnd.start) {
        throw new Error(
          `Fast-profile references in ${source.context} are allowed only inside ${authorization.phase}`,
        );
      }
    }
    // Every Fast reference binds to the last spawn-site marker before it inside the phase, and all
    // of them to the same one: that site alone renders the portable Fast tier line.
    const lineAt = (offset) => profileSourceText.slice(0, offset).split('\n').length;
    const phaseMarkers = collectSpawnSiteMarkers(profileSourceText, {
      context: source.context,
    }).filter(({ line }) => line > lineAt(phaseStart.start) && line < lineAt(phaseEnd.start));
    const boundSites = new Set(
      profileRefs.map((profileRef) => {
        const refLine = lineAt(profileRef.index);
        return phaseMarkers.filter(({ line }) => line < refLine).at(-1)?.id ?? null;
      }),
    );
    if (boundSites.size !== 1 || boundSites.has(null)) {
      throw new Error(
        `Fast-profile references in ${source.context} must all follow one spawn-site marker inside ${authorization.phase}`,
      );
    }
    fastSpawnSites.add([...boundSites][0]);
    validateRefs(profileSourceText, { knownTools, knownAgents, context: source.context });
  }

  // --- Shared execution-profile contract guard ---
  // This Markdown policy remains canonical. `build` Phase 2 adopts it through a load
  // pointer and inline profile tokens, and `refactor` Phase 3 and `fix` Phase 3 do the same.
  // Validate its closed tables and the shipped pilot runtime projection before
  // rendering so neither consumer can inherit a malformed or drifted contract.
  const executionProfileContext = 'shared/execution-profiles.md';
  const executionProfilePath = join(SHARED_DIR, 'execution-profiles.md');
  if (!existsSync(executionProfilePath)) {
    throw new Error(`Execution-profile contract not found: ${executionProfilePath}`);
  }
  const executionProfileSource = normalizeLineEndings(readFileSync(executionProfilePath, 'utf8'));
  const executionProfileContract = parseExecutionProfileContract(executionProfileSource, {
    context: executionProfileContext,
  });
  assertExecutionProfileContract(executionProfileContract, {
    context: executionProfileContext,
  });
  assertPilotMeasurementPolicyProjection(executionProfileContract, {
    context: `${executionProfileContext} ↔ scripts/pilot-measurement-protocol.mjs`,
  });

  const pilotProtocolGuideContext = 'docs/developer-guide/model-tiering-pilot-protocol.md';
  const pilotProtocolGuidePath = join(ROOT_DIR, pilotProtocolGuideContext);
  if (!existsSync(pilotProtocolGuidePath)) {
    throw new Error(`Pilot-measurement protocol guide not found: ${pilotProtocolGuidePath}`);
  }
  const pilotProtocolGuide = normalizeLineEndings(readFileSync(pilotProtocolGuidePath, 'utf8'));
  const pilotDocumentationProjection = parsePilotMeasurementDocumentationProjection(
    pilotProtocolGuide,
    { context: pilotProtocolGuideContext },
  );
  assertPilotMeasurementDocumentationProjection(pilotDocumentationProjection, {
    context: `${pilotProtocolGuideContext} ↔ scripts/pilot-measurement-protocol.mjs`,
  });

  // --- Plan-lint contract projection guard ---
  // `scripts/plan-lint-core.mjs` owns the bilingual plan mapping and the template placeholder
  // list; `shared/plan-contract.md` mirrors both as marked tables. Fail on drift in either
  // direction, and on a bracketed `plan` Phase 3 template token the placeholder table lacks.
  const planContractContext = 'shared/plan-contract.md';
  const planContractPath = join(SHARED_DIR, 'plan-contract.md');
  const planToolContext = 'tools/plan.md';
  const planToolPath = join(TOOLS_DIR, 'plan.md');
  for (const path of [planContractPath, planToolPath]) {
    if (!existsSync(path)) throw new Error(`plan-lint projection source not found: ${path}`);
  }
  const planContractSource = normalizeLineEndings(readFileSync(planContractPath, 'utf8'));
  const planLintContext = `${planContractContext} ↔ scripts/plan-lint-core.mjs`;
  assertPlanContractProjection(
    parsePlanContractMarkedTable(planContractSource, {
      startMarker: PLAN_CONTRACT_MAPPING_START,
      endMarker: PLAN_CONTRACT_MAPPING_END,
      context: planContractContext,
    }),
    { context: planLintContext },
  );
  assertPlanPlaceholderProjection(
    parsePlanContractMarkedTable(planContractSource, {
      startMarker: PLAN_CONTRACT_PLACEHOLDERS_START,
      endMarker: PLAN_CONTRACT_PLACEHOLDERS_END,
      context: planContractContext,
    }),
    {
      context: planLintContext,
      planTemplateSource: normalizeLineEndings(readFileSync(planToolPath, 'utf8')),
      planTemplateContext: planToolContext,
    },
  );

  // --- Shared next-steps contract guard ---
  // Every completed run closes with up to two concrete follow-up invocations,
  // taken from one canonical edge table. Validate the table, cross-check it in
  // both directions against the emitting tool set, and reconcile the mirrored
  // user-guide page before rendering, so a dead edge, a tool without a row, or a
  // drifted documentation table fails every distribution build. The emitting set
  // is derived here rather than in the per-file fence check below, because that
  // check runs later and cannot feed this cross-check.
  const nextStepsContext = 'shared/next-steps.md';
  const nextStepsPath = join(SHARED_DIR, 'next-steps.md');
  if (!existsSync(nextStepsPath)) {
    throw new Error(`Next-steps contract not found: ${nextStepsPath}`);
  }
  const nextStepsSource = normalizeLineEndings(readFileSync(nextStepsPath, 'utf8'));
  const nextStepsEdges = parseNextStepsTable(nextStepsSource, { context: nextStepsContext });
  const nextStepsEmittingTools = new Set(
    toolFiles
      .map((file) => basename(file, '.md'))
      .filter((name) => !NEXT_STEPS_EXEMPT_TOOLS.has(name)),
  );
  // The invocable set is EXPOSED_TOOLS, not the emitting set and not the alias-
  // widened `refConfig.exposedTools`: an edge is rendered as `/effective-flow
  // <name>` only for an exposed tool, and a retired alias must never be
  // recommended as the next step. Passing it explicitly stops the two sets from
  // agreeing merely by accident of the exemption list.
  assertNextStepsContract(nextStepsEdges, {
    emittingTools: nextStepsEmittingTools,
    invocableTools: new Set(EXPOSED_TOOLS),
    terminalTools: ['overview'],
    context: nextStepsContext,
  });
  // A fragment is otherwise ref-validated only through its consumers; this one
  // is validated directly so a dead edge target fails even before a tool loads it.
  validateRefs(nextStepsSource, {
    knownTools,
    knownAgents,
    context: nextStepsContext,
  });

  const toolFlowPath = join(DOCS_USER_GUIDE, 'tool-flow.md');
  if (!existsSync(toolFlowPath)) {
    throw new Error(
      `next-steps documentation mirror not found: ${relative(ROOT_DIR, toolFlowPath)} must mirror the ${nextStepsContext} table`,
    );
  }
  const toolFlowViolations = findNextStepsDocViolations(
    readFileSync(toolFlowPath, 'utf8'),
    nextStepsEdges,
    { context: relative(ROOT_DIR, toolFlowPath) },
  );
  if (toolFlowViolations.length > 0) {
    throw new Error(
      `next-steps documentation guard: ${relative(ROOT_DIR, toolFlowPath)} must mirror the ` +
        `${nextStepsContext} table, with every edge cell in its rendered invocation form:\n  ` +
        toolFlowViolations
          .map(
            ({ row, column, expected, actual }) =>
              `row ${row}, ${column}: expected "${expected}", found "${actual}"`,
          )
          .join('\n  '),
    );
  }

  // Shared fragments deferred via ```lazy-include across all sources; each is
  // shipped once per harness as shared/<name>.md (see the per-harness loop).
  const lazyFragments = new Set();
  const projectRoutingConsumers = new Set([
    'shared/build-delegated-run.md',
    'tools/fix.md',
    'tools/refactor.md',
    'tools/review.md',
    'tools/maintain.md',
    'tools/docs.md',
    'agents/generic-implementer.md',
    'agents/generic-product-implementer.md',
    'agents/generic-product-reviewer.md',
    'agents/merge-conflict-resolver.md',
    'agents/test-writer.md',
    'agents/code-validator.md',
    'agents/code-documenter.md',
    'agents/docs-writer.md',
  ]);

  // Runtime writers are derived from their ordered source instructions rather
  // than maintained in a second allowlist. Shared fragments are traversed at
  // their owning include position, so a parent or the fragment itself may load
  // the canonical guard before the first mutation.
  const runtimeStateSources = new Map();
  for (const file of toolFiles) {
    runtimeStateSources.set(
      `tools/${file}`,
      extractBody(normalizeLineEndings(readFileSync(join(TOOLS_DIR, file), 'utf8'))),
    );
  }
  for (const file of agentFiles) {
    runtimeStateSources.set(
      `agents/${file}`,
      extractBody(normalizeLineEndings(readFileSync(join(AGENTS_DIR, file), 'utf8'))),
    );
  }
  for (const file of readdirSync(SHARED_DIR)
    .filter((entry) => entry.endsWith('.md'))
    .sort()) {
    runtimeStateSources.set(
      `shared/${file}`,
      normalizeLineEndings(readFileSync(join(SHARED_DIR, file), 'utf8')),
    );
  }
  const runtimeStateViolations = findRuntimeStateSafetyViolations(runtimeStateSources);
  if (runtimeStateViolations.length > 0) {
    throw new Error(
      'runtime-state writer guard (#165): every operational mutation below `.effective-flow/` ' +
        'must follow the canonical runtime-state-safety contract:\n  ' +
        runtimeStateViolations
          .map(
            ({ context, line, reason, target, includeChain }) =>
              `${context}:${line}: ${reason} (${target}; via ${includeChain.join(' -> ')})`,
          )
          .join('\n  '),
    );
  }
  const runtimeDirMigrationViolations = findRuntimeDirMigrationViolations(runtimeStateSources);
  if (runtimeDirMigrationViolations.length > 0) {
    throw new Error(
      'runtime-directory migration guard (#174): every operational mutation below ' +
        '`.effective-flow/` must follow the canonical migration prerequisite:\n  ' +
        runtimeDirMigrationViolations
          .map(
            ({ context, line, reason, target, includeChain }) =>
              `${context}:${line}: ${reason} (${target}; via ${includeChain.join(' -> ')})`,
          )
          .join('\n  '),
    );
  }
  // Automation emission guard: only sources of `Automation` group tools emit the scored control
  // lines (docs/adr/automation-tool-category.md). The group may still be absent; then no source
  // may emit them.
  const automationTools =
    TOOL_GROUPS.find((group) => group.title === AUTOMATION_GROUP_TITLE)?.tools ?? [];
  const automationEmissionViolations = findAutomationEmissionViolations(
    new Map([...runtimeStateSources, ['SKILL.md', readFileSync(ROUTER_SRC, 'utf8')]]),
    automationTools,
  );
  if (automationEmissionViolations.length > 0) {
    throw new Error(
      'Automation emission guard: only tools of the Automation group may emit the scored ' +
        'control lines; downstream tools recognize them only in inline code within prose, and a ' +
        'fragment emits only when every include or `shared/<name>.md` pointer reaching it is an ' +
        'Automation tool:\n  ' +
        automationEmissionViolations
          .map(({ context, line, token, reason }) => `${context}:${line}: ${token} (${reason})`)
          .join('\n  '),
    );
  }
  const deliveredRuntimeStateSources = new Map(
    [...runtimeStateSources].map(([context, body]) => [
      context,
      resolveIncludes(body, `${context} (delivered memory-state guard)`),
    ]),
  );
  const memoryStateViolations = findMemoryStateContractViolations(deliveredRuntimeStateSources, {
    delivered: true,
  });
  if (memoryStateViolations.length > 0) {
    throw new Error(
      'memory-state writer guard (#176): every `.effective-flow/memory.json` mutation must ' +
        'call a named `memory` operation after the memory-operations contract and the ' +
        'runtime-directory migration prerequisite:\n  ' +
        memoryStateViolations
          .map(
            ({ context, line, reason, target, includeChain }) =>
              `${context}:${line}: ${reason} (${target}; via ${includeChain.join(' -> ')})`,
          )
          .join('\n  '),
    );
  }

  const proseRemovalViolations = findProseRuntimeRemovalViolations(runtimeStateSources);
  if (proseRemovalViolations.length > 0) {
    throw new Error(
      'prose runtime-removal guard (work package 4): runtime state and legacy paths are removed, ' +
        'and worktree-run records written, only through runtime-state helper operations:\n  ' +
        proseRemovalViolations
          .map(({ context, line, reason, target }) => `${context}:${line}: ${reason} (${target})`)
          .join('\n  '),
    );
  }

  // Include names per read source; consumed by the documentation-sync guard
  // once every tool has been read.
  const sourceIncludes = new Map();
  const readSource = (dir, file, context) => {
    const content = normalizeLineEndings(readFileSync(join(dir, file), 'utf8'));
    const fm = extractFrontmatter(content);
    const rawBody = extractBody(content);
    // Guard: no fragment is both eager- and lazy-included in the same file.
    const { eager, lazy } = collectIncludeNames(rawBody);
    assertNoEagerLazyOverlap(eager, lazy, { context });
    sourceIncludes.set(context, { eager, lazy });
    if (
      projectRoutingConsumers.has(context) &&
      !eager.has('project-routing') &&
      !lazy.has('project-routing')
    ) {
      throw new Error(
        `project-routing consumer guard (#164): ${context} must include project-routing`,
      );
    }
    // Next-steps consumers are derived from the tool file list, not allowlisted:
    // an emitting tool defers the fragment (an eager include would spend the
    // whole table on every run), an exempt tool carries no pointer at all.
    if (dir === TOOLS_DIR) {
      const toolName = basename(file, '.md');
      if (NEXT_STEPS_EXEMPT_TOOLS.has(toolName)) {
        if (eager.has('next-steps') || lazy.has('next-steps')) {
          throw new Error(
            `next-steps exemption guard: ${context} is exempt and must not include next-steps`,
          );
        }
      } else if (!lazy.has('next-steps')) {
        throw new Error(
          `next-steps consumer guard: ${context} must lazily include next-steps or be listed in NEXT_STEPS_EXEMPT_TOOLS`,
        );
      }
    }
    // Eager includes inline now; each lazy include becomes a load pointer and is
    // recorded for shipping as a standalone shared/<name>.md fragment.
    const { body: withPointers, names } = resolveLazyIncludes(resolveIncludes(rawBody, context), {
      context,
    });
    for (const name of names) lazyFragments.add(name);
    const body = withPointers.replace(/\{\{VERSION\}\}/g, VERSION_STRING);
    // Guard: description is strictly double-quoted, and every SKILL/AGENT
    // reference (in frontmatter and body) points at an existing source.
    assertQuotedDescription(fm, { context });
    validateRefs(`${fm}\n${body}`, { knownTools, knownAgents, context });
    return { fm, body };
  };

  for (const file of toolFiles) {
    const context = `tools/${file}`;
    const { fm, body: sourceBody } = readSource(TOOLS_DIR, file, context);
    const name = basename(file, '.md');
    // The structure-gate decision line, rendered with this tool's own name; the wiring guard below
    // requires it in every entry.
    const exempt = isStructureGateExemptTool(name);
    const body = resolveStructureGatePlaceholder(sourceBody, name, { exempt });
    if (body !== sourceBody && !exempt) lazyFragments.add(STRUCTURE_GATE_FRAGMENT);
    // Guard: every exposed tool carries a non-empty, strictly double-quoted
    // catalogHint — the usage-oriented one-liner shown in the router catalog.
    if (EXPOSED_TOOLS.includes(name)) {
      const hintLine = fm.split('\n').find((l) => /^catalogHint:/.test(l));
      if (!hintLine) {
        throw new Error(`Exposed tool "${name}" is missing a catalogHint field (${context})`);
      }
      if (!/^catalogHint:\s*".+"\s*$/.test(hintLine)) {
        throw new Error(
          `catalogHint for "${name}" must be a non-empty, strictly double-quoted string (${context})`,
        );
      }
    }
    // Guard (#99): a malformed `contextBudget` line fails here, naming the file; a missing one
    // fails once every tool has been read, so a single build names every unbudgeted tool.
    const contextBudget = readContextBudget(fm, { context: `src/tools/${file}` });
    tools.push({
      name,
      description: getField(fm, 'description'),
      catalogHint: getField(fm, 'catalogHint'),
      contextBudget,
      body,
    });
  }

  // --- Structure-gate wiring guard (work package 0) ---
  // Every exposed tool, alias and internal tool reachable from them through an alias or a declared
  // workflow edge carries its own structure-gate decision line, so no path reaches a tool file
  // without the preflight.
  const structureGateEntryList = structureGateEntries({
    exposedTools: EXPOSED_TOOLS,
    aliases: DEPRECATED_TOOL_ALIASES,
    workflowEdges: WORKFLOW_EDGES,
  });
  structureGateEntrySet = new Set(structureGateEntryList);
  const structureGateViolations = findStructureGateWiringViolations(
    new Map(
      toolFiles.map((file) => [basename(file, '.md'), runtimeStateSources.get(`tools/${file}`)]),
    ),
    structureGateEntryList,
  );
  if (structureGateViolations.length > 0) {
    throw new Error(
      'structure-gate wiring guard: every tool entry must carry one `{{STRUCTURE_GATE}}` line ' +
        'before its first section:\n  ' +
        structureGateViolations
          .map(({ tool, reason }) => `tools/${tool}.md: ${reason}`)
          .join('\n  '),
    );
  }

  // --- Documentation-sync consumer guard ---
  // Keeping documentation in sync is a fixed phase of every implementation
  // tool. Removing the eager include from any consumer fails the build.
  sourceIncludes.set(
    'shared/build-delegated-run.md',
    collectIncludeNames(readFileSync(join(SHARED_DIR, 'build-delegated-run.md'), 'utf8')),
  );
  assertDocumentationSyncConsumers(sourceIncludes);

  for (const file of agentFiles) {
    const context = `agents/${file}`;
    const { fm, body } = readSource(AGENTS_DIR, file, context);
    const name = basename(file, '.md');
    agents.push({ name, fm, body, tier: resolveAgentTier(fm, { agentName: name, context }) });
  }
  // The pilot protocol's Quality-mapping identity binds MODEL_TIER_MAPPINGS deep-fast (and deep for
  // a tier escalation), so every Fast-capable implementer's Quality run must resolve to deep-fast.
  for (const name of fastProfileAgents) {
    const tier = agents.find((agent) => agent.name === name)?.tier;
    if (tier !== 'deep-fast') {
      throw new Error(
        `Fast-capable implementer "${name}" resolves to tier "${tier}"; the pilot protocol's ` +
          'Quality-mapping identity binds MODEL_TIER_MAPPINGS deep-fast, so it must declare "tier: deep-fast"',
      );
    }
  }

  // --- Model-tier spawn sites ---
  // Every spawn-site marker in src/tools and src/shared resolves through exactly one row of the
  // model-tiers spawn-site table, and every row has its marker. The router and the worker sources
  // spawn nothing of their own, so a marker there fails. The two generated model-tiers parts and the
  // generated-table markers are build output only: their placeholders live in model-tiers.md, once
  // each, and no source writes a table marker by hand.
  const modelTiersPath = join(SHARED_DIR, 'model-tiers.md');
  if (!existsSync(modelTiersPath)) {
    throw new Error(`Model-tier contract not found: ${modelTiersPath}`);
  }
  const agentTiers = new Map(agents.map(({ name, tier }) => [name, tier]));
  const modelTiersSource = normalizeLineEndings(readFileSync(modelTiersPath, 'utf8'));
  const spawnSites = parseSpawnSiteTable(modelTiersSource, {
    agentTiers,
    context: 'shared/model-tiers.md',
  });
  const spawnSiteMarkers = [];
  const tierDirectiveSources = [
    { context: 'SKILL.md', owner: null, text: readFileSync(ROUTER_SRC, 'utf8') },
    ...agentFiles.map((file) => ({
      context: `agents/${file}`,
      owner: null,
      text: readFileSync(join(AGENTS_DIR, file), 'utf8'),
    })),
    ...toolFiles.map((file) => ({
      context: `tools/${file}`,
      owner: basename(file, '.md'),
      text: readFileSync(join(TOOLS_DIR, file), 'utf8'),
    })),
    ...readdirSync(SHARED_DIR)
      .filter((file) => file.endsWith('.md'))
      .sort()
      .map((file) => ({
        context: `shared/${file}`,
        owner: basename(file, '.md'),
        text: readFileSync(join(SHARED_DIR, file), 'utf8'),
      })),
  ];
  assertPortableRouteSources(tierDirectiveSources);
  for (const { context, owner, text } of tierDirectiveSources) {
    if (owner === null) {
      if (text.includes(SPAWN_SITE_MARKER_PREFIX)) {
        throw new Error(
          `Spawn-site markers belong in src/tools or src/shared only; found one in ${context}`,
        );
      }
    } else {
      spawnSiteMarkers.push(...collectSpawnSiteMarkers(text, { owner, context }));
    }
    for (const token of MODEL_TIER_GENERATED_PLACEHOLDERS) {
      const count = text.split(token).length - 1;
      const expected = context === 'shared/model-tiers.md' ? 1 : 0;
      if (count !== expected) {
        throw new Error(
          `${token} must appear exactly once in shared/model-tiers.md and nowhere else; found ${count} in ${context}`,
        );
      }
    }
    for (const marker of [MODEL_TIER_TABLE_START, MODEL_TIER_TABLE_END]) {
      if (text.includes(marker)) {
        throw new Error(`${marker} is generated by {{MODEL_TIER_TABLE}}; found it in ${context}`);
      }
    }
  }
  reconcileSpawnSites(spawnSites, spawnSiteMarkers, { context: 'shared/model-tiers.md' });
  // A Fast tier line stands beside a Quality line: every Fast site must resolve to `deep-fast` alone.
  for (const id of fastSpawnSites) {
    const site = spawnSites.find((entry) => entry.id === id);
    if (!site || site.clauses.some(({ tier }) => tier !== 'deep-fast')) {
      throw new Error(
        `Fast spawn site "${id}" must resolve to the Quality tier \`deep-fast\` in shared/model-tiers.md`,
      );
    }
  }
  // Workers spawn nothing, so no fragment an agent includes eagerly, directly or nested, may carry a
  // spawn-site marker.
  const markedFragments = new Set(
    spawnSiteMarkers
      .filter(({ context }) => context.startsWith('shared/'))
      .map(({ context }) => basename(context, '.md')),
  );
  for (const file of agentFiles) {
    const pending = [...sourceIncludes.get(`agents/${file}`).eager];
    const seen = new Set();
    while (pending.length > 0) {
      const fragment = pending.pop();
      if (seen.has(fragment)) continue;
      seen.add(fragment);
      if (markedFragments.has(fragment)) {
        throw new Error(
          `Spawn-site marker guard: agents/${file} eagerly includes shared/${fragment}.md, which carries a spawn-site marker; workers spawn nothing`,
        );
      }
      const fragmentPath = join(SHARED_DIR, `${fragment}.md`);
      if (existsSync(fragmentPath)) {
        pending.push(...collectIncludeNames(readFileSync(fragmentPath, 'utf8')).eager);
      }
    }
  }
  for (const target of ['claude', 'codex', 'portable']) {
    const graph = projectTargetGraph({
      target,
      sources: new Map(tierDirectiveSources.map(({ context, text }) => [context, text])),
      spawnSites,
      runtimeScriptFiles: RUNTIME_SCRIPT_FILES,
      workflowEdges: WORKFLOW_EDGES,
      manifest: ownershipManifest,
    });
    targetGraphs.set(target, graph);
    assertAutopilotSpawnRoutes(
      [...graph.sources].map(([context, text]) => ({ context, text })),
      graph.workflowEdges,
      graph,
    );
  }
  modelTierConfig = {
    sites: new Map(spawnSites.map((site) => [site.id, site])),
    mappings: MODEL_TIER_MAPPINGS,
    agentTiers,
    fastSites: fastSpawnSites,
    profileMappings: AGENT_PROFILE_MAPPINGS,
  };

  // Project ownership only after the execution sites and their named roles are validated.
  for (const [target, graph] of targetGraphs) {
    const sharedSources = new Map(
      [...graph.sources]
        .filter(([context]) => context.startsWith('shared/'))
        .map(([context, text]) => [basename(context, '.md'), text]),
    );
    assertWorkflowEdgeContract(
      {
        toolSources: toolOwnershipSources,
        sharedSources,
        exposedTools: EXPOSED_TOOLS,
        aliases: DEPRECATED_TOOL_ALIASES.map((entry) => entry.alias),
        workflowEdges: graph.workflowEdges,
        pointerReferences: WORKFLOW_POINTER_REFERENCES,
        toolModes: MODE_TOOLS,
        targetGraph: graph,
      },
      { context: `setup-status workflow edges (${target})` },
    );
    setupStatusProjections.set(
      target,
      `${JSON.stringify(
        deriveSetupStatusProjection(
          {
            manifest: graph.manifest,
            toolSources: toolOwnershipSources,
            agentSources: new Map(
              agentRecommendationSources.map((source) => [source.consumer, source.text]),
            ),
            sharedSources,
            exposedTools: EXPOSED_TOOLS,
            workflowEdges: graph.workflowEdges,
            spawnSites: graph.spawnSites,
            targetGraph: graph,
            version: VERSION,
          },
          { context: `setup-status ownership projection (${target})` },
        ),
        null,
        2,
      )}\n`,
    );
  }

  if (tools.length === 0 || agents.length === 0) {
    throw new Error(`No tool or agent sources found under ${SOURCE_DIR}`);
  }

  // Sanity check: every exposed tool must exist.
  const builtToolNames = new Set(tools.map((t) => t.name));
  for (const name of EXPOSED_TOOLS) {
    if (!builtToolNames.has(name)) {
      throw new Error(`Exposed tool "${name}" has no matching skill source`);
    }
  }

  // Same for every deprecated alias: the router clause sends the retired name at
  // `tools/<alias>.md`, so that forwarding source has to be built.
  for (const { alias } of DEPRECATED_TOOL_ALIASES) {
    if (!builtToolNames.has(alias)) {
      throw new Error(`Deprecated tool alias "${alias}" has no matching skill source`);
    }
  }

  // --- Content guard: versioned frontend standards live only in the central
  // `effective-web` skill, never copied back into agent/tool sources (#104). A
  // versioned WCAG claim (e.g. "WCAG 2.1 AA") pins an evolving standard that the
  // delegate/route frontend agents must source from effective-web, so it must
  // not reappear here — otherwise Effective Flow carries a second, drifting
  // standards copy. Bare, unversioned mentions (e.g. "wende WCAG an") are
  // allowed. Descriptions flow into both harness outputs, so scan frontmatter
  // together with the body.
  const VERSIONED_STANDARD = /\bWCAG\s*\d/i;
  const assertNoVersionedStandard = (text, context) => {
    if (VERSIONED_STANDARD.test(text)) {
      throw new Error(
        `content guard (#104): "${context}" pins a versioned frontend standard ` +
          '(matched /WCAG\\s*\\d/); evolving standards like WCAG live only in the central ' +
          'effective-web skill — delegate to it and drop the versioned claim',
      );
    }
  };
  for (const a of agents) assertNoVersionedStandard(`${a.fm}\n${a.body}`, `agents/${a.name}.md`);
  for (const t of tools) {
    assertNoVersionedStandard(
      `${t.description}\n${t.catalogHint ?? ''}\n${t.body}`,
      `tools/${t.name}.md`,
    );
  }

  // --- Content guard: self-contained agent contracts (#100). Every agent
  // description/body is the complete runtime contract handed to its subagent, so
  // it must not defer meaning to a historical "original" agent, to a sibling by
  // relative comparison, or to another agent via a "Wie bei {{AGENT:…}}"
  // shorthand. A legitimate {{AGENT:X}} delegation reference stays allowed. Scan
  // frontmatter together with the body, since descriptions flow into both
  // harness outputs. The pure checker lives in build-lib.mjs and is unit-tested.
  const contractViolations = [];
  for (const a of agents) {
    for (const v of findSelfReferentialContractPhrases(`${a.fm}\n${a.body}`)) {
      contractViolations.push(`agents/${a.name}.md — ${v.label}: "${v.match}"`);
    }
  }
  if (contractViolations.length > 0) {
    throw new Error(
      'content guard (#100): agent descriptions/contracts must be self-contained ' +
        '(no historical "original"/sibling comparison, no "Wie bei {{AGENT:…}}" contract ' +
        'substitute; a bare {{AGENT:X}} delegation reference stays allowed):\n  ' +
        contractViolations.join('\n  '),
    );
  }

  // --- Router template ---

  if (!existsSync(ROUTER_SRC)) {
    throw new Error(`Router template not found: ${ROUTER_SRC}`);
  }
  const routerRaw = normalizeLineEndings(readFileSync(ROUTER_SRC, 'utf8'));
  const routerFm = extractFrontmatter(routerRaw);
  const routerName = getField(routerFm, 'name') || SKILL_NAME;
  const routerDescRaw = getField(routerFm, 'description');

  // Guard: the description's tool list is generated, never hand-written. The
  // frontmatter description is the only catalog a harness sees before it loads
  // anything, so a tool missing from it is a tool nobody discovers by name --
  // and a hand-maintained list drifts silently from EXPOSED_TOOLS. Without this
  // guard someone can delete the placeholder, write the names out again, and
  // reintroduce exactly that drift.
  {
    const placeholders = routerDescRaw.match(/\{\{TOOL_LIST\}\}/g) ?? [];
    if (placeholders.length !== 1) {
      process.stderr.write(
        `ERROR: src/SKILL.md description must contain exactly one {{TOOL_LIST}} placeholder ` +
          `(found ${placeholders.length}); the tool list is generated from EXPOSED_TOOLS\n`,
      );
      process.exit(1);
    }
  }

  // The catalog a harness reads before loading anything, in EXPOSED_TOOLS order.
  // Deprecated aliases are excluded structurally: they are deliberately not part
  // of TOOL_GROUPS, so a retired name can never be advertised here.
  const routerDesc = routerDescRaw.replace(/\{\{TOOL_LIST\}\}/g, EXPOSED_TOOLS.join(', '));
  const routerBodyRaw = resolveIncludes(extractBody(routerRaw), 'SKILL.md').replace(
    /\{\{VERSION\}\}/g,
    VERSION_STRING,
  );
  assertQuotedDescription(routerFm, { context: 'SKILL.md' });
  validateRefs(`${routerFm}\n${routerBodyRaw}`, {
    knownTools,
    knownAgents,
    context: 'SKILL.md',
  });

  const skillInvocation = (harness, name) =>
    harness === 'codex'
      ? `$${SKILL_NAME} ${name}`
      : harness === 'portable'
        ? `${SKILL_NAME} ${name}`
        : `/${SKILL_NAME} ${name}`;
  const routerDescForHarness = (harness) =>
    harness === 'codex'
      ? routerDesc.replaceAll(`/${SKILL_NAME}`, `$${SKILL_NAME}`)
      : harness === 'portable'
        ? routerDesc.replaceAll(`/${SKILL_NAME}`, SKILL_NAME)
        : routerDesc;
  const workerResolutionForHarness = (harness) => {
    if (harness === 'claude') {
      return `registered native Claude Code agents named \`${AGENT_PREFIX}<worker>\``;
    }
    if (harness === 'codex') {
      return `registered native Codex agents named \`${AGENT_PREFIX}<worker>\``;
    }
    return "bundled `workers/effective-flow-<worker>.md` contracts delegated through the host harness's built-in general-purpose subagent mechanism or, for eligible worker leaves, the transport in `shared/t3-delegation-transport.md`";
  };
  const catalogForHarness = (harness) =>
    TOOL_GROUPS.map((group) => {
      const lines = [`### ${group.title}`];
      if (group.when) lines.push(`_${group.when}_`);
      lines.push('');
      for (const name of group.tools) {
        const t = tools.find((x) => x.name === name);
        lines.push(`- \`${skillInvocation(harness, name)}\` — ${t.catalogHint}`);
      }
      return lines.join('\n');
    }).join('\n\n');

  // Router dispatch clause for the retired names. Rendered from the declared
  // alias list through the same per-harness invocation helper as the catalog.
  const deprecatedAliasesForHarness = (harness) =>
    renderDeprecatedAliasClause(DEPRECATED_TOOL_ALIASES, (name) => skillInvocation(harness, name));

  // Static autocomplete hint for the `<tool>` argument, kept in sync with
  // EXPOSED_TOOLS. Deprecated aliases stay out: a user who types the old name is
  // still routed, but nothing suggests it.
  const argumentHint = `[${EXPOSED_TOOLS.join('|')}]`;

  // --- Lazy-fragment closure (#99) ---
  //
  // A shipped fragment goes through the same two-stage include resolution as a
  // tool body: eager includes inline, then every remaining ```lazy-include fence
  // — its own or one pulled in by an eager include — becomes a load pointer.
  // Skipping the second stage shipped the raw fence into shared/<name>.md, where
  // the directive means nothing to a worker.
  //
  // Resolving a fragment can name fragments no tool references directly, so the
  // walk is a worklist rather than one pass: a newly discovered name is queued
  // and shipped too, which is what makes its own pointer resolve. `seen` doubles
  // as the cycle guard the lazy path otherwise lacks (the eager resolver tracks
  // its own chain).
  //
  // Bodies retain the common include semantics, but each target follows its own explicit
  // route edges before rendering. Native fragments and their ordering keep the baseline closure.
  const lazyFragmentBodiesByTarget = new Map();
  for (const [target, graph] of targetGraphs) {
    const bodies = new Map();
    const pending = [...lazyFragments].filter(graph.applies);
    for (const text of graph.sources.values()) {
      pending.push(...portableRouteDependencies(text, target));
    }
    const seen = new Set();
    while (pending.length > 0) {
      const name = pending.shift();
      if (seen.has(name)) continue;
      seen.add(name);
      const fragPath = join(SHARED_DIR, `${name}.md`);
      if (!existsSync(fragPath))
        throw new Error(`lazy-include fragment source not found: ${fragPath}`);
      const context = `shared/${name}.md`;
      const eager = resolveIncludes(graph.sources.get(context), context);
      const { body } = resolveLazyIncludes(eager, { context });
      pending.push(...graph.includeNames(eager).lazy);
      bodies.set(name, body.replace(/\{\{VERSION\}\}/g, VERSION_STRING));
    }
    lazyFragmentBodiesByTarget.set(target, bodies);
  }

  // --- Per-consumer output ---

  for (const harness of ['claude', 'codex', 'portable']) {
    const skillDir =
      harness === 'claude'
        ? CLAUDE_SKILL_DIR
        : harness === 'codex'
          ? CODEX_SKILL_DIR
          : PORTABLE_SKILL_DIR;

    const graph = targetGraphs.get(harness);
    setupStatusProjectionJson = setupStatusProjections.get(harness);

    // Every independently installable skill carries the canonical repository license.
    copyFileSync(LICENSE_SRC, join(skillDir, 'LICENSE'));

    // Router SKILL.md
    const routerBody = renderGeneratedBody(
      routerBodyRaw
        // Replacer functions insert generated text literally; a replacement string
        // would read `$` sequences (such as the portable "`$`" chip text) as patterns.
        .replace(/\{\{TOOL_CATALOG\}\}/g, () => catalogForHarness(harness))
        .replace(/\{\{DEPRECATED_ALIASES\}\}/g, () => deprecatedAliasesForHarness(harness))
        .replace(/\{\{WORKER_RESOLUTION\}\}/g, () => workerResolutionForHarness(harness))
        .replace(/\{\{INVOCATION_GUIDANCE\}\}/g, () => invocationGuidanceForHarness(harness)),
      harness,
      {
        ...refConfig,
        context: 'SKILL.md',
      },
    );
    assertRouterInvocationGuidance(routerBody, harness);
    const routerContent = [
      '---',
      `name: ${routerName}`,
      `description: "${routerDescForHarness(harness)}"`,
      `argument-hint: "${argumentHint}"`,
      'metadata:',
      `  source-repository: "${SOURCE_REPOSITORY}"`,
      '---',
      routerBody,
    ].join('\n');
    writeFileSync(join(skillDir, 'SKILL.md'), routerContent);

    // Dependency-free runtime helper, byte-identical in every consumer target.
    mkdirSync(join(skillDir, 'scripts'), { recursive: true });
    for (const file of graph.runtimeScriptFiles) {
      copyFileSync(join(RUNTIME_SCRIPTS_DIR, file), join(skillDir, 'scripts', file));
    }
    copyFileSync(
      FAST_HARNESS_QUALIFICATION_SRC,
      join(skillDir, 'scripts', FAST_HARNESS_QUALIFICATION_FILE),
    );
    // Generated, not copied: the ownership projection the setup-status script reads beside itself.
    writeFileSync(
      join(skillDir, 'scripts', SETUP_STATUS_PROJECTION_FILE),
      setupStatusProjectionJson,
    );
    // The exposed tools and alias -> replacement map the router's typo helper compares against.
    writeFileSync(
      join(skillDir, 'scripts', ROUTER_TOOL_NAMES_FILE),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          tools: EXPOSED_TOOLS,
          aliases: Object.fromEntries(
            DEPRECATED_TOOL_ALIASES.map(({ alias, replacement }) => [alias, replacement]),
          ),
        },
        null,
        2,
      )}\n`,
    );
    // Project the validated build-owned policy; runtime selection never maintains another map.
    writeFileSync(
      join(skillDir, 'scripts', MODEL_SELECTION_CONTRACT_FILE),
      `${JSON.stringify(
        {
          schemaVersion: 1,
          target: harness,
          mappings: MODEL_TIER_MAPPINGS,
          panelModels: PANEL_MODEL_ALLOWLIST,
          roles: Object.fromEntries(agentTiers),
          sites: graph.spawnSites.map(({ id, downAllowed, panel, clauses }) => ({
            id,
            downAllowed,
            panel,
            clauses: clauses.map(({ role, tier }) => ({ role: role ?? null, tier })),
          })),
          // Only the portable build renders the per-spawn Fast tier; native builds use sidecars.
          // Only the portable build can delegate through T3 Code, so only it carries the pins.
          ...(harness === 'portable'
            ? {
                fast: {
                  mappings: AGENT_PROFILE_MAPPINGS.fast,
                  sites: [...fastSpawnSites].sort(),
                },
                t3Pins: T3_MODEL_PINS,
              }
            : {}),
        },
        null,
        2,
      )}\n`,
    );

    // The structure gate's build-time activation, read by structure-gate.mjs beside itself.
    writeFileSync(
      join(skillDir, 'scripts', STRUCTURE_GATE_ACTIVATION_FILE),
      `${JSON.stringify(
        { schemaVersion: STRUCTURE_GATE_ACTIVATION_SCHEMA_VERSION, active: STRUCTURE_GATE_ACTIVE },
        null,
        2,
      )}\n`,
    );

    // Tools (exposed + internal), no frontmatter — loaded on demand by the router.
    for (const t of tools) {
      const rendered = renderGeneratedBody(t.body, harness, {
        ...refConfig,
        context: `tools/${t.name}.md`,
      });
      // Guard: the generated entry carries exactly its own structure-gate decision line.
      if (structureGateEntrySet.has(t.name)) {
        const violations = findRenderedStructureGateViolations(rendered, t.name, {
          exempt: isStructureGateExemptTool(t.name),
        });
        if (violations.length > 0) {
          throw new Error(
            `structure-gate wiring guard: rendered ${harness} tools/${t.name}.md: ` +
              violations.map(({ reason }) => reason).join('; '),
          );
        }
      }
      writeFileSync(join(skillDir, 'tools', `${t.name}.md`), rendered);
    }

    // Lazy-loaded shared fragments (#99): each deferred fragment is shipped once
    // per harness as shared/<name>.md so a tool's load pointer resolves. Bodies
    // come from the closure above (nested eager includes, nested load pointers,
    // version); only the harness-specific rendering (refs/ask) happens here.
    const lazyFragmentBodies = lazyFragmentBodiesByTarget.get(harness);
    if (lazyFragmentBodies.size > 0) {
      mkdirSync(join(skillDir, 'shared'), { recursive: true });
      for (const [name, fragBody] of lazyFragmentBodies) {
        writeFileSync(
          join(skillDir, 'shared', `${name}.md`),
          renderGeneratedBody(fragBody, harness, {
            ...refConfig,
            context: `shared/${name}.md`,
          }),
        );
      }
    }

    // Native sidecars or portable worker-contract resources.
    for (const a of agents) {
      const context = `agents/${a.name}.md`;
      if (harness === 'claude') {
        const { model: claudeModel, effort: claudeEffort } = MODEL_TIER_MAPPINGS[a.tier].claude;
        const claudeColor = getNested(a.fm, 'claude', 'color', { context });
        const claudeTools = getNestedArray(a.fm, 'claude', 'tools', { context });
        const agentDesc = cleanDescription(getField(a.fm, 'description')).replace(/"/g, '\\"');

        const claudeAgentName = `${AGENT_PREFIX}${a.name}`;
        let agentFm = '---\n';
        agentFm += `name: ${claudeAgentName}\n`;
        agentFm += `description: "${agentDesc}"\n`;
        agentFm += `model: ${claudeModel}\n`;
        agentFm += `effort: ${claudeEffort}\n`;
        if (claudeColor) agentFm += `color: ${claudeColor}\n`;
        if (claudeTools) {
          const toolList = claudeTools
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
            .join(', ');
          agentFm += `tools: ${toolList}\n`;
        }
        agentFm += '---\n';
        const renderedBody = assertNoWorkerTierLine(
          renderGeneratedBody(a.body, 'claude', { ...refConfig, context }),
          'claude',
          context,
        );
        const baseArtifact = agentFm + renderedBody;
        writeFileSync(join(CLAUDE_AGENTS_DIR, `${claudeAgentName}.md`), baseArtifact);

        if (fastProfileAgents.has(a.name)) {
          const fastName = `${claudeAgentName}-fast`;
          const fastDescription =
            `${cleanDescription(getField(a.fm, 'description'))}${FAST_PROFILE_DESCRIPTION_SUFFIX}`.replace(
              /"/g,
              '\\"',
            );
          const fastMapping = AGENT_PROFILE_MAPPINGS.fast.claude;
          let fastFm = '---\n';
          fastFm += `name: ${fastName}\n`;
          fastFm += `description: "${fastDescription}"\n`;
          fastFm += `model: ${fastMapping.model}\n`;
          fastFm += `effort: ${fastMapping.effort}\n`;
          if (claudeColor) fastFm += `color: ${claudeColor}\n`;
          if (claudeTools) {
            const toolList = claudeTools
              .split(',')
              .map((tool) => tool.trim())
              .filter(Boolean)
              .join(', ');
            fastFm += `tools: ${toolList}\n`;
          }
          fastFm += '---\n';
          const fastArtifact = fastFm + renderedBody;
          if (extractBody(fastArtifact) !== extractBody(baseArtifact)) {
            throw new Error(`Claude Fast worker body differs from its base worker: ${fastName}`);
          }
          writeFileSync(join(CLAUDE_AGENTS_DIR, `${fastName}.md`), fastArtifact);
        }
      } else if (harness === 'codex') {
        const { model: codexModel, reasoning_effort: codexEffort } =
          MODEL_TIER_MAPPINGS[a.tier].codex;
        const codexSandbox = normalizeCodexSandboxMode(
          getNested(a.fm, 'codex', 'sandbox_mode', { context }),
          a.name,
        );
        const tomlDesc = cleanDescription(getField(a.fm, 'description'));

        const codexAgentName = `${AGENT_PREFIX}${a.name}`;
        const codexBody = assertNoWorkerTierLine(
          renderGeneratedBody(a.body, 'codex', { ...refConfig, context }),
          'codex',
          context,
        );
        const writeCodexAgent = (name, description, mapping) => {
          let toml = `name = ${tomlString(name)}\n`;
          toml += `description = ${tomlString(description)}\n`;
          toml += `model = ${tomlString(mapping.model)}\n`;
          toml += `model_reasoning_effort = ${tomlString(mapping.reasoning_effort)}\n`;
          if (codexSandbox) toml += `sandbox_mode = ${tomlString(codexSandbox)}\n`;
          toml += `developer_instructions = '''\n${codexBody.replace(/\n+$/, '')}\n'''\n`;
          writeFileSync(join(CODEX_AGENTS_DIR, `${name}.toml`), toml);
        };
        writeCodexAgent(codexAgentName, tomlDesc, {
          model: codexModel,
          reasoning_effort: codexEffort,
        });
        if (fastProfileAgents.has(a.name)) {
          writeCodexAgent(
            `${codexAgentName}-fast`,
            `${tomlDesc}${FAST_PROFILE_DESCRIPTION_SUFFIX}`,
            AGENT_PROFILE_MAPPINGS.fast.codex,
          );
        }
        // Codex loads the role file after spawn parameters, so every allowed tier move needs its own
        // sidecar: a standard role moves to mechanical or deep, a deep-fast role escalates to deep.
        const variantTiers = { standard: ['mechanical', 'deep'], 'deep-fast': ['deep'] }[a.tier];
        if (variantTiers) {
          for (const tier of variantTiers) {
            writeCodexAgent(
              `${codexAgentName}-tier-${tier}`,
              `${tomlDesc} ${tier} tier variant; use only for an allowed tier move.`,
              MODEL_TIER_MAPPINGS[tier].codex,
            );
          }
        }
      } else {
        const workerName = `${AGENT_PREFIX}${a.name}`;
        const description = cleanDescription(getField(a.fm, 'description'));
        const contract = [
          `# ${workerName}`,
          '',
          description,
          '',
          assertNoWorkerTierLine(
            renderGeneratedBody(a.body, 'portable', { ...refConfig, context }),
            'portable',
            context,
          ).replace(/\n+$/, ''),
          '',
        ].join('\n');
        writeFileSync(join(PORTABLE_WORKERS_DIR, `${workerName}.md`), contract);
      }
    }
  }

  const baseWorkerStems = agents.map(({ name }) => `${AGENT_PREFIX}${name}`).sort();
  const claudeFastWorkerStems = [...fastProfileAgents]
    .map((name) => `${AGENT_PREFIX}${name}-fast`)
    .sort();
  const standardWorkerStems = agents
    .filter(({ tier }) => tier === 'standard')
    .map(({ name }) => `${AGENT_PREFIX}${name}`)
    .sort();
  const deepFastWorkerStems = agents
    .filter(({ tier }) => tier === 'deep-fast')
    .map(({ name }) => `${AGENT_PREFIX}${name}`)
    .sort();
  const codexTierWorkerStems = [
    ...standardWorkerStems.flatMap((stem) => [`${stem}-tier-mechanical`, `${stem}-tier-deep`]),
    ...deepFastWorkerStems.map((stem) => `${stem}-tier-deep`),
  ].sort();
  const nativeInventories = {
    claude: {
      schemaVersion: NATIVE_AGENT_INVENTORY_SCHEMA_VERSION,
      harness: 'claude',
      baseWorkers: baseWorkerStems,
      fastWorkers: claudeFastWorkerStems,
      tierWorkers: [],
      standardWorkers: standardWorkerStems,
      deepFastWorkers: deepFastWorkerStems,
    },
    codex: {
      schemaVersion: NATIVE_AGENT_INVENTORY_SCHEMA_VERSION,
      harness: 'codex',
      baseWorkers: baseWorkerStems,
      fastWorkers: claudeFastWorkerStems,
      tierWorkers: codexTierWorkerStems,
      standardWorkers: standardWorkerStems,
      deepFastWorkers: deepFastWorkerStems,
    },
  };
  const nativeInventoryPaths = {
    claude: join(CLAUDE_SKILL_DIR, 'native-agent-inventory.json'),
    codex: join(CODEX_SKILL_DIR, 'native-agent-inventory.json'),
  };
  for (const harness of ['claude', 'codex']) {
    writeFileSync(
      nativeInventoryPaths[harness],
      `${JSON.stringify(nativeInventories[harness], null, 2)}\n`,
    );
  }
  const parsedClaudeInventory = parseNativeAgentInventory(
    readFileSync(nativeInventoryPaths.claude, 'utf8'),
    { context: 'generated Claude native-agent-inventory.json' },
  );
  const parsedCodexInventory = parseNativeAgentInventory(
    readFileSync(nativeInventoryPaths.codex, 'utf8'),
    { context: 'generated Codex native-agent-inventory.json' },
  );
  reconcileNativeAgentInventories(parsedClaudeInventory, parsedCodexInventory, {
    claudeArtifacts: readdirSync(CLAUDE_AGENTS_DIR),
    codexArtifacts: readdirSync(CODEX_AGENTS_DIR),
    context: 'generated native agent distribution',
  });

  // --- License shipping guard ---
  const canonicalLicense = readFileSync(LICENSE_SRC);
  for (const [target, skillDir] of [
    ['claude', CLAUDE_SKILL_DIR],
    ['codex', CODEX_SKILL_DIR],
    ['portable', PORTABLE_SKILL_DIR],
  ]) {
    const shipped = join(skillDir, 'LICENSE');
    if (!existsSync(shipped)) {
      throw new Error(`license shipping guard: ${target} is missing ${shipped}`);
    }
    if (!canonicalLicense.equals(readFileSync(shipped))) {
      throw new Error(`license shipping guard: ${target} copy differs from LICENSE`);
    }
  }

  // --- Runtime helper shipping guard (#169) ---
  for (const [target, skillDir] of [
    ['claude', CLAUDE_SKILL_DIR],
    ['codex', CODEX_SKILL_DIR],
    ['portable', PORTABLE_SKILL_DIR],
  ]) {
    const graph = targetGraphs.get(target);
    for (const file of graph.runtimeScriptFiles) {
      const source = readFileSync(join(RUNTIME_SCRIPTS_DIR, file));
      const shipped = join(skillDir, 'scripts', file);
      if (!existsSync(shipped)) {
        throw new Error(`runtime helper shipping guard: ${target} is missing ${shipped}`);
      }
      if (!source.equals(readFileSync(shipped))) {
        throw new Error(
          `runtime helper shipping guard: ${target} copy differs from src/scripts/${file}`,
        );
      }
    }
    // A qualification overlay exists only as a core-function parameter in tests; no file that
    // could serve as one is ever shipped.
    const overlays = readdirSync(join(skillDir, 'scripts')).filter((name) => /overlay/i.test(name));
    if (overlays.length > 0) {
      throw new Error(`runtime helper shipping guard: ${target} ships ${overlays.join(', ')}`);
    }
    const projection = join(skillDir, 'scripts', SETUP_STATUS_PROJECTION_FILE);
    if (
      !existsSync(projection) ||
      readFileSync(projection, 'utf8') !== setupStatusProjections.get(target)
    ) {
      throw new Error(
        `runtime helper shipping guard: ${target} is missing or differs in scripts/${SETUP_STATUS_PROJECTION_FILE}`,
      );
    }
  }

  // --- Guard: every lazy-loaded fragment ships on its applicable target (#99) ---
  // Common pointers resolve everywhere; explicit portable route edges resolve only there.
  for (const [harness, skillDir] of [
    ['claude', CLAUDE_SKILL_DIR],
    ['codex', CODEX_SKILL_DIR],
    ['portable', PORTABLE_SKILL_DIR],
  ]) {
    for (const name of lazyFragmentBodiesByTarget.get(harness).keys()) {
      const shipped = join(skillDir, 'shared', `${name}.md`);
      if (!existsSync(shipped)) {
        throw new Error(
          `lazy-include guard (#99): fragment "${name}" is referenced but not shipped for ${harness} (${shipped})`,
        );
      }
    }
  }

  // --- Rendered worker-reference completeness guard (#159) ---
  // Source validation proves only that a worker source exists. This second
  // layer walks every rendered instruction and verifies the actual consumer
  // artifact: native registered sidecar or portable bundled contract.
  const renderedFiles = (root) => {
    const files = [];
    const visit = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) visit(path);
        else if (entry.name.endsWith('.md') || entry.name.endsWith('.toml')) files.push(path);
      }
    };
    visit(root);
    return files.sort();
  };

  const targetConfigs = [
    {
      name: 'claude',
      root: DIST_CLAUDE,
      workerPath: (ref) => join(CLAUDE_AGENTS_DIR, `${ref}.md`),
      metadata: (ref) => `name: ${ref}`,
      workerNames: new Set([...baseWorkerStems, ...claudeFastWorkerStems]),
    },
    {
      name: 'codex',
      root: DIST_CODEX,
      workerPath: (ref) => join(CODEX_AGENTS_DIR, `${ref}.toml`),
      metadata: (ref) => `name = ${tomlString(ref)}`,
      workerNames: new Set([...baseWorkerStems, ...claudeFastWorkerStems, ...codexTierWorkerStems]),
    },
    {
      name: 'portable',
      root: DIST_PORTABLE,
      workerPath: (ref) => join(PORTABLE_WORKERS_DIR, `${ref}.md`),
      metadata: (ref) => `# ${ref}`,
      workerNames: new Set(baseWorkerStems),
    },
  ];
  const foreignParameterDiagnostics = [];
  const tierProfiles = [
    ...Object.values(MODEL_TIER_MAPPINGS),
    ...Object.values(AGENT_PROFILE_MAPPINGS),
  ];
  // Panel models and T3 catalog pins are provider names too: no rendered prose may name one,
  // since the panel line defers the model to `model-selection` and the pins live only in the
  // portable contract.
  const claudeModelNames = [
    ...new Set([
      ...tierProfiles.map(({ claude }) => claude.model),
      ...PANEL_MODEL_ALLOWLIST.claude,
      ...Object.values(T3_MODEL_PINS),
    ]),
  ];
  const codexModelNames = [
    ...new Set([...tierProfiles.map(({ codex }) => codex.model), ...PANEL_MODEL_ALLOWLIST.codex]),
  ];

  // Repository-only reference guard (#497): the set is collected once from the
  // source tree by a filesystem walk (no Git), and the sources map lets each
  // diagnostic point at the `src/` line that carries the reference verbatim.
  const repositoryOnlyFiles = applyRepositoryOnlyAllowlist(
    collectRepositoryOnlyFiles(ROOT_DIR, {
      roots: REPOSITORY_ONLY_ROOTS,
      rootFiles: REPOSITORY_ONLY_ROOT_FILES,
    }),
    REPOSITORY_ONLY_REFERENCE_ALLOWLIST,
    { context: 'REPOSITORY_ONLY_REFERENCE_ALLOWLIST (build.mjs)' },
  );
  const repositoryOnlySources = new Map();
  const collectSourceMarkdown = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) collectSourceMarkdown(path);
      else if (entry.isFile() && entry.name.endsWith('.md')) {
        repositoryOnlySources.set(
          relative(ROOT_DIR, path).split(sep).join('/'),
          readFileSync(path, 'utf8'),
        );
      }
    }
  };
  collectSourceMarkdown(SOURCE_DIR);
  const payloadRelative = (root, file) => relative(root, file).split(sep).join('/');
  const repositoryOnlyDiagnostics = [];

  for (const target of targetConfigs) {
    const files = renderedFiles(target.root);
    const payloadFiles = new Set();
    const collectPayload = (dir) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) collectPayload(path);
        else payloadFiles.add(payloadRelative(target.root, path));
      }
    };
    collectPayload(target.root);
    for (const file of files) {
      const content = readFileSync(file, 'utf8');
      const foreignParameters = findForeignHarnessToolParameters(content, target.name);
      for (const finding of foreignParameters) {
        foreignParameterDiagnostics.push(
          `target=${target.name} ` +
            `file=${relative(target.root, file)} line=${finding.line} ` +
            `parameter=${finding.parameter}`,
        );
      }
      const filePath = payloadRelative(target.root, file);
      const repositoryOnlyReferences = findRepositoryOnlyReferences(content, {
        filePath,
        payloadFiles,
        repositoryOnlyFiles,
        sidecar: target.name !== 'portable' && filePath.startsWith('agents/'),
      });
      for (const finding of repositoryOnlyReferences) {
        const sources = findVerbatimSourceLocations(finding.reference, repositoryOnlySources);
        repositoryOnlyDiagnostics.push(
          `target=${target.name} file=${filePath} line=${finding.line} ` +
            `kind=${finding.kind} reference=${finding.reference} ` +
            `sources=${sources.length > 0 ? sources.join(', ') : 'no verbatim source match'}`,
        );
      }
      // Shape-matched, not allowlisted: see assertNoUnresolvedPlaceholders.
      assertNoUnresolvedPlaceholders(content, {
        context: `rendered ${target.name} file ${relative(target.root, file)}`,
      });
      if (content.includes(SPAWN_SITE_MARKER_PREFIX)) {
        throw new Error(
          `spawn-site marker guard: rendered ${target.name} file ${relative(target.root, file)} still carries a spawn-site marker`,
        );
      }
      // The Fast tier line is portable-only and stands directly before the Model selection line
      // of an authorized Fast site.
      const contentLines = content.split('\n');
      for (const line of findRenderedFastTierLines(content)) {
        const site = contentLines[line]?.match(/^[ \t]*Model selection site: `([^`]+)`/)?.[1];
        if (target.name !== 'portable' || !fastSpawnSites.has(site)) {
          throw new Error(
            `Fast tier line guard: ${target.name} file ${relative(target.root, file)} line ${line} renders a Fast tier line outside an authorized portable Fast spawn site`,
          );
        }
      }
      // A native target names only its own provider's models; portable is checked below, where
      // build-generated tier text is the one place both providers' names may appear.
      if (target.name !== 'portable') {
        const foreign = findProviderModelNames(content, {
          modelNames: target.name === 'claude' ? codexModelNames : claudeModelNames,
        });
        if (foreign.length > 0) {
          throw new Error(
            `foreign provider-model guard: ${target.name} file ${relative(target.root, file)} names ` +
              foreign.map(({ line, name }) => `${name} (line ${line})`).join(', '),
          );
        }
      }
      for (const ref of collectRenderedWorkerRefs(content, AGENT_PREFIX, target.workerNames)) {
        const workerPath = target.workerPath(ref);
        if (!existsSync(workerPath)) {
          throw new Error(
            `worker-reference guard (#159): ${target.name} reference ${ref} in ${file} has no artifact ${workerPath}`,
          );
        }
      }
    }

    for (const ref of target.workerNames) {
      const workerPath = target.workerPath(ref);
      if (!existsSync(workerPath)) {
        throw new Error(
          `worker-reference guard (#159): ${target.name} is missing worker artifact ${workerPath}`,
        );
      }
      if (!readFileSync(workerPath, 'utf8').includes(target.metadata(ref))) {
        throw new Error(
          `worker-reference guard (#159): ${target.name} worker ${workerPath} has mismatched metadata`,
        );
      }
    }
  }

  if (foreignParameterDiagnostics.length > 0) {
    throw new Error(
      `foreign harness tool-parameter guard (#163):\n${foreignParameterDiagnostics.join('\n')}`,
    );
  }
  if (repositoryOnlyDiagnostics.length > 0) {
    throw new Error(
      'repository-only reference guard (#497): shipped text names a file that exists only in this repository:\n' +
        repositoryOnlyDiagnostics.join('\n'),
    );
  }

  for (const file of renderedFiles(PORTABLE_SKILL_DIR)) {
    const content = readFileSync(file, 'utf8');
    const refs = collectRenderedWorkerRefs(content, AGENT_PREFIX, new Set(baseWorkerStems));
    if (refs.length > 0 && !content.includes('built-in general-purpose subagent mechanism')) {
      throw new Error(
        `portable worker-reference guard (#159): ${file} names workers without the built-in delegation contract`,
      );
    }
    if (/^(?:model|effort|model_reasoning_effort|reasoning_effort)\s*[:=]/m.test(content)) {
      throw new Error(`portable native-profile metadata guard: ${file}`);
    }
    // Provider model names reach portable output only as build-generated tier text: the marked
    // model-tier table and the two-harness values of a rendered spawn-site line.
    const providerNames = findProviderModelNames(content, {
      modelNames: [...claudeModelNames, ...codexModelNames],
      allowGenerated: true,
      mappings: MODEL_TIER_MAPPINGS,
      profileMappings: AGENT_PROFILE_MAPPINGS,
      context: relative(PORTABLE_SKILL_DIR, file),
    });
    if (providerNames.length > 0) {
      throw new Error(
        `portable native-profile alias guard: ${file} contains ` +
          providerNames.map(({ line, name }) => `${name} (line ${line})`).join(', ') +
          ' outside build-generated tier text',
      );
    }
    for (const fastWorker of claudeFastWorkerStems) {
      if (content.includes(fastWorker)) {
        throw new Error(`portable Fast-worker guard: ${file} contains ${fastWorker}`);
      }
    }
  }
  if (existsSync(join(PORTABLE_SKILL_DIR, 'native-agent-inventory.json'))) {
    throw new Error('portable output must not contain a native agent inventory');
  }

  // --- Context budget report + guard (#99) ---
  // Each tool declares its budget as the last frontmatter line `contextBudget: <n>`; the rationale
  // lives in docs/developer-guide/build-system.md ("Context budget").
  {
    const unbudgeted = tools
      .filter((t) => t.contextBudget === null)
      .map((t) => t.name)
      .sort();
    if (unbudgeted.length > 0) {
      throw new Error(
        `context budget (#99): no ${CONTEXT_BUDGET_FIELD} frontmatter line for ` +
          `${unbudgeted.join(', ')} — every src/tools/*.md is measured; take the built size from ` +
          'the "Always-loaded core (lines/budget)" line this build prints (it counts one more ' +
          'line than wc -l), add up to ten lines of headroom, and write it as the last ' +
          `frontmatter line \`${CONTEXT_BUDGET_FIELD}: <n>\` of src/tools/<name>.md`,
      );
    }
    // Only tools carry a budget: a declaration in the router, a worker or a shared fragment would
    // read as a measured budget that no guard compares against.
    for (const path of resolveContextBudgetNonToolSources(ROOT_DIR)) {
      const content = normalizeLineEndings(readFileSync(join(ROOT_DIR, path), 'utf8'));
      if (declaresContextBudget(extractFrontmatter(content))) {
        throw new Error(
          `context budget (#99): ${path} declares ${CONTEXT_BUDGET_FIELD} in its frontmatter, ` +
            'but only src/tools/<name>.md carries a context budget; remove the line',
        );
      }
    }
  }

  const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  budgetReport = tools
    .map(({ name, contextBudget: limit }) => {
      const lines = [CLAUDE_SKILL_DIR, CODEX_SKILL_DIR, PORTABLE_SKILL_DIR].map(
        (skillDir) =>
          readFileSync(join(skillDir, 'tools', `${name}.md`), 'utf8').split('\n').length,
      );
      return { name, lines: Math.max(...lines), limit };
    })
    .sort((a, b) => b.limit - a.limit || compareCodeUnits(a.name, b.name));
  const overBudget = budgetReport.filter((r) => r.lines > r.limit);
  if (overBudget.length > 0) {
    throw new Error(
      'context budget (#99): always-loaded tool core exceeds its line budget: ' +
        overBudget.map((r) => `${r.name} (${r.lines} lines, budget ${r.limit})`).join(', '),
    );
  }

  // --- Version-drift guard: all three routers carry the same version ---

  const claudeRouter = readFileSync(join(CLAUDE_SKILL_DIR, 'SKILL.md'), 'utf8');
  const codexRouter = readFileSync(join(CODEX_SKILL_DIR, 'SKILL.md'), 'utf8');
  const portableRouter = readFileSync(join(PORTABLE_SKILL_DIR, 'SKILL.md'), 'utf8');
  if (
    !claudeRouter.includes(VERSION_STRING) ||
    !codexRouter.includes(VERSION_STRING) ||
    !portableRouter.includes(VERSION_STRING)
  ) {
    throw new Error(`version drift — expected "${VERSION_STRING}" in all router outputs`);
  }

  // --- Docs handoff guard: the user guide must document an executable Plan->Build
  // handoff and keep maintain out of the shared plan-reference contract (#107). ---

  const gettingStarted = readFileSync(join(DOCS_USER_GUIDE, 'getting-started.md'), 'utf8');
  if (!/\/effective-flow build docs\/plan\//.test(gettingStarted)) {
    throw new Error(
      'docs guard (#107): getting-started.md must show the Plan->Build handoff passing an ' +
        'explicit plan path (e.g. `/effective-flow build docs/plan/<datei>`), not a bare build call',
    );
  }

  const umsetzen = readFileSync(join(DOCS_USER_GUIDE, 'tools-implement.md'), 'utf8');
  const sharedGroup = umsetzen.match(/Tools\s*\(([^)]*?)\)\s*share the same base pattern/);
  if (!sharedGroup) {
    throw new Error(
      'docs guard (#107): tools-implement.md is missing the shared plan-reference intro sentence ' +
        '("… Tools (…) share the same base pattern")',
    );
  }
  for (const tool of ['build', 'fix', 'refactor', 'docs']) {
    if (!sharedGroup[1].includes(tool)) {
      throw new Error(
        `docs guard (#107): "${tool}" must be listed in the shared plan-reference group in tools-implement.md`,
      );
    }
  }
  for (const tool of ['maintain', 'apply', 'iterate']) {
    if (sharedGroup[1].includes(tool)) {
      throw new Error(
        `docs guard (#107): "${tool}" must not be in the shared plan-reference group in ` +
          'tools-implement.md (it has no plan-file input / is a router or continuation tool)',
      );
    }
  }

  // --- Atomic swap: only now, after a fully successful build, replace dist/ ---

  if (existsSync(DIST_ROOT)) renameSync(DIST_ROOT, DIST_BAK);
  try {
    renameSync(DIST_TMP, DIST_ROOT);
  } catch (swapErr) {
    // Restore the previous dist/ so a failed swap never leaves it missing.
    if (!existsSync(DIST_ROOT) && existsSync(DIST_BAK)) renameSync(DIST_BAK, DIST_ROOT);
    throw swapErr;
  }
  rmSync(DIST_BAK, { recursive: true, force: true });
} catch (err) {
  // Leave the previous dist/ untouched; drop only the temporary tree.
  rmSync(DIST_TMP, { recursive: true, force: true });
  process.stderr.write(`ERROR: Build failed: ${err.message}\n`);
  process.exit(1);
}

// --- Summary ---

const exposedCount = tools.filter((t) => EXPOSED_TOOLS.includes(t.name)).length;
const internalCount = tools.length - exposedCount;

process.stdout.write(`Built ${SKILL_NAME} skill:\n`);
process.stdout.write(
  `  Claude Code (native): ${exposedCount} tools (+${internalCount} internal) -> dist/claude/${SKILL_NAME}/, ${agents.length} base + ${fastProfileAgents.size} Fast agents -> dist/claude/agents/${AGENT_PREFIX}*.md\n`,
);
process.stdout.write(
  `  Codex (native):      ${exposedCount} tools (+${internalCount} internal) -> dist/codex/${SKILL_NAME}/, ${agents.length} base + ${fastProfileAgents.size} Fast + ${agents.filter(({ tier }) => tier === 'standard').length * 2 + agents.filter(({ tier }) => tier === 'deep-fast').length} tier agents -> dist/codex/agents/${AGENT_PREFIX}*.toml\n`,
);
process.stdout.write(
  `  Managers (portable): ${exposedCount} tools (+${internalCount} internal), ${agents.length} worker contracts -> dist/portable/${SKILL_NAME}/\n`,
);
if (budgetReport.length > 0) {
  const sizes = budgetReport.map((r) => `${r.name} ${r.lines}/${r.limit}`).join(', ');
  process.stdout.write(`  Always-loaded core (lines/budget): ${sizes}\n`);
}
