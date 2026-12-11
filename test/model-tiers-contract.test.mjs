import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

import {
  collectSpawnSiteMarkers,
  extractFrontmatter,
  parseSpawnSiteTable,
  resolveAgentTier,
} from '../build-lib.mjs';
import {
  MODEL_TIER_MAPPINGS,
  PANEL_MODEL_ALLOWLIST,
  T3_MODEL_PINS,
} from './support/native-profile-config.mjs';
import { executeOperation } from '../src/scripts/model-selection-core.mjs';

const ROOT_DIR = dirname(dirname(fileURLToPath(import.meta.url)));
const SRC_DIR = join(ROOT_DIR, 'src');
const MODEL_TIERS_PATH = 'shared/model-tiers.md';
const readSource = (path) => readFileSync(join(SRC_DIR, path), 'utf8');
const isPortableOnlySite = ({ id }) => id.startsWith('issue-buddy-flat-planning/');

// --- Detection rule ----------------------------------------------------------------------------
//
// A spawn instruction must carry its spawn-site marker in its own paragraph, so the rendered tier
// line sits at the decision point. The rule below decides what a paragraph is and which paragraphs
// are candidates; every candidate either carries a marker or is on SPAWN_MENTION_ALLOWLIST with the
// reason it is not a spawn instruction.
//
// Paragraphs (blocks) of one source:
// - Fenced code blocks are excluded entirely. Their interiors are build directives (include and
//   lazy-include names, a lazy pointer's `when:` trigger, ask fences) or verbatim examples; a
//   marker cannot sit inside a fence, and the spawn a trigger refers to is marked at its own site.
// - Outside fences, a blank line ends a block, and a heading line is a block of its own.
// - A line that opens a list item (`-`, `*`, `+`, or `1.`/`1)` followed by a space) starts a new
//   block unless it is nested deeper than the list item that opened the current block: a list item
//   is one block together with its continuation lines and its nested sub-items.
// A block is a candidate when it contains `{{AGENT:` or `{{AGENT_PROFILE:` (case-sensitive),
// `sub-agent`/`subagent` or `fan-out` in any case, or `Explore` as a capitalized word (the
// Explore subagent type; the lowercase verb is ordinary prose).
// Scope: every Markdown source under src/tools and src/shared except src/shared/model-tiers.md,
// whose table describes the sites rather than instructing a spawn.
// Correction and respawn phrasing ("delegate the repair to the routed Quality implementer") names
// no role placeholder and is deliberately no candidate: such a spawn has no site line and resolves
// through model-tiers.md's role-default rule, so a deep role never moves down there either.
const LIST_ITEM_RE = /^( *)(?:[-*+]|\d+[.)]) /;
const FENCE_RE = /^ *(`{3,}|~{3,})/;
const MARKER_LINE_RE = /^[ \t]*<!-- spawn-site:/;

function spawnRuleBlocks(text) {
  const lines = text.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let current = null;
  let fence = null;
  const flush = () => {
    if (current) blocks.push(current);
    current = null;
  };
  for (const [index, line] of lines.entries()) {
    const fenceMatch = line.match(FENCE_RE);
    if (fence) {
      if (
        fenceMatch &&
        fenceMatch[1][0] === fence[0] &&
        fenceMatch[1].length >= fence.length &&
        line.trim() === fenceMatch[1]
      ) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      flush();
      fence = fenceMatch[1];
      continue;
    }
    if (line.trim() === '') {
      flush();
      continue;
    }
    if (/^#{1,6} /.test(line)) {
      flush();
      blocks.push({ start: index + 1, lines: [line] });
      continue;
    }
    const item = line.match(LIST_ITEM_RE);
    if (
      item &&
      (!current || current.listIndent === undefined || item[1].length <= current.listIndent)
    ) {
      flush();
      current = { start: index + 1, lines: [], listIndent: item[1].length };
    }
    if (!current) current = { start: index + 1, lines: [] };
    current.lines.push(line);
  }
  flush();
  return blocks.map((block) => ({ start: block.start, text: block.lines.join('\n') }));
}

function isSpawnCandidate(text) {
  return (
    /\{\{AGENT(?:_PROFILE)?:/.test(text) ||
    /sub-?agent/i.test(text) ||
    /fan-out/i.test(text) ||
    /\bExplore\b/.test(text)
  );
}

// Candidate paragraphs that are not spawn instructions, keyed by source and a substring unique to
// the block among that source's candidates. A stale entry fails as loudly as a missing one.
const SPAWN_MENTION_ALLOWLIST = [
  [
    'shared/issue-buddy-flat-planning.md',
    '| Unattended site',
    'maps existing sites to assignments; the actual dispatch sites are marked below the table',
  ],
  [
    'shared/execution-profiles.md',
    'The harness family is the `model-selection` harness.',
    'Fast capability rule of the adopting phase spawn marked there; starts nothing',
  ],
  [
    'shared/model-selection.md',
    'The Claude adapter, for a Fast selection only, is',
    'evidence reader for a spawn marked at its own site; starts nothing',
  ],
  [
    'tools/autopilot.md',
    '**Sub-agents.** Require a built-in sub-agent mechanism, as Issue Buddy',
    'capability check, not a spawn site',
  ],
  [
    'tools/autopilot.md',
    'Autopilot runs Issue Buddy, `{{SKILL:plan-review}}`, the implementing workflow',
    'same-session workflow chain; each workflow owns its own marked spawns',
  ],
  [
    'tools/issue-buddy.md',
    '10. **Subagent capability.** Require a built-in subagent mechanism.',
    'capability check, not a spawn site',
  ],
  // Handoff, return format or result handling of a spawn marked elsewhere in the same source.
  [
    'tools/focus.md',
    'Return the admitted identity, goal anchor, evidence level, host/version and candidate qualification',
    'snapshot output attribution; starts no analysis beyond focus/session-analysis',
  ],
  [
    'tools/focus.md',
    'The leaf starts no child, accesses no native session or other source',
    'leaf limits and the inline fallback of the focus/session-analysis spawn; starts nothing',
  ],
  [
    'tools/apply-issues.md',
    'Each analysis sub-agent receives',
    'handoff of apply-issues/issue-analysis',
  ],
  ['tools/pr.md', '**Bounds:** it starts no sub-agent', 'handoff of pr/body-draft'],
  [
    'shared/verification-evidence.md',
    'Its only source is the per-command outcomes',
    'result handling: maps outcomes the producer already received from its validator and test-writer spawns; starts nothing',
  ],
  [
    'tools/overview.md',
    '**Read-only.** Write no file',
    'boundary of a read-only tool without a spawn site; starts nothing',
  ],
  [
    'shared/overview-sessions.md',
    '`includeSubagents: false`',
    'host listing parameter that excludes delegated threads from the session listing; starts nothing',
  ],
  [
    'tools/apply-review.md',
    'Each pre-analysis sub-agent receives',
    'handoff of apply-review/finding-pre-analysis',
  ],
  [
    'tools/apply-review.md',
    'Each delegation sub-agent receives directly',
    'handoff of apply-review/component-delegation',
  ],
  [
    'tools/apply-review.md',
    'Check each sub-agent for `DONE`',
    'result check of apply-review/component-delegation',
  ],
  [
    'tools/apply-review.md',
    'Synchronization barrier before Phase 5',
    'barrier over apply-review/component-delegation results',
  ],
  [
    'tools/apply-review.md',
    'The Phase 4 delegation sub-agent per overlap component',
    'classifies the Phase 4 spawn marked at apply-review/component-delegation',
  ],
  [
    'tools/review.md',
    'In local mode (the `local` target outside the pull-request special case)',
    'persistence duty; a skipped fan-out starts nothing',
  ],
  [
    'tools/review.md',
    'Each sub-agent returns a list of design decisions',
    'return format of review/design-decision-sources',
  ],
  [
    'tools/review.md',
    'Directory-split heuristic',
    'splits the reviewers selected at review/quality-review',
  ],
  ['tools/review.md', 'Assignment to each reviewer sub-agent', 'handoff of review/quality-review'],
  [
    'tools/review.md',
    '4. All reviewer sub-agents run **in parallel**',
    'parallelism of review/quality-review',
  ],
  [
    'tools/docs.md',
    'Have the active `effective-delivery` owner verify',
    'names the validator that docs/validation starts in step 4',
  ],
  [
    'tools/iterate.md',
    'Give internal delegation sub-agents the completion protocol',
    'result handling of iterate/item-delegation',
  ],
  [
    'shared/merge-gate-conflict-resolution.md',
    'Hand `{{AGENT:merge-conflict-resolver}}`:',
    'handoff of merge-gate-conflict-resolution/resolver',
  ],
  [
    'shared/merge-gate-conflict-resolution.md',
    '**verify independently, second.**',
    'contract of merge-gate-conflict-resolution/verification',
  ],
  [
    'shared/merge-gate-conflict-resolution.md',
    '  Hand `{{AGENT:code-validator}}`:',
    'handoff of merge-gate-conflict-resolution/verification',
  ],
  [
    'shared/merge-gate-conflict-resolution.md',
    'own result declares the working-tree changes',
    'result handling of merge-gate-conflict-resolution/verification',
  ],
  [
    'shared/merge-gate-conflict-resolution.md',
    'fail closed on an unverified resolution',
    'verdict rule of merge-gate-conflict-resolution/verification',
  ],
  [
    'shared/pre-commit-review.md',
    '**Start the reviewer of every touched route:**',
    'reviewer selection for iterate/review and merge-gate-conflict-resolution/review; both sites own the spawn',
  ],
  [
    'tools/iterate.md',
    '`effective-delivery` is the declared domain owner for review-item judgment',
    'handoff contract of iterate/classification; Phase 2 step 3 owns the spawn',
  ],
  [
    'shared/diff-baseline.md',
    '**Validation:** hand',
    'handoff content for the validator sites of the hosts',
  ],
  [
    'shared/unattended-planning.md',
    'Every unattended worker handoff',
    'handoff constraints for existing planning workers; starts no new spawn',
  ],
  [
    'shared/unattended-planning.md',
    '| Site  | File',
    'question-site outcome inventory for existing planning decisions; starts no new spawn',
  ],
  // Completion protocol given to sub-agents, or how their keywords are read.
  ['tools/apply-review.md', 'Prescribe the completion protocol', 'completion-protocol rule'],
  [
    'shared/build-delegated-run.md',
    'Give internal sub-agents the instruction',
    'completion-protocol rule',
  ],
  ['tools/fix.md', 'give internal sub-agents the done protocol', 'completion-protocol rule'],
  [
    'tools/iterate.md',
    'Every `ABORT` this workflow returns is whole-run',
    'completion-protocol scope',
  ],
  [
    'shared/completion-protocol.md',
    'When you use internal sub-agents',
    'completion-protocol definition',
  ],
  [
    'shared/completion-protocol.md',
    'When an internal sub-agent ends without',
    'keyword-less resume rule',
  ],
  [
    'shared/merge-gate-delegation-contract.md',
    'returns is whole-run',
    'completion-protocol scope across a workflow handoff',
  ],
  // Rules that bind what a running sub-agent does, not whether one starts.
  [
    'tools/apply-review-commit-mechanics.md',
    'a global commit mutex applies to all delegation sub-agents',
    'commit mutex for running sub-agents',
  ],
  [
    'tools/apply-review-commit-mechanics.md',
    'Goal: parallel sub-agents may edit files',
    'commit mutex rationale',
  ],
  [
    'tools/apply-review-commit-mechanics.md',
    'the sub-agent must unstage its own staged changes',
    'commit mutex failure rule',
  ],
  [
    'tools/apply-review-commit-mechanics.md',
    'if a sub-agent later fails due to missing dependencies',
    'setup reporting',
  ],
  [
    'tools/apply-review-commit-mechanics.md',
    'Pass the delegation sub-agent the component receipt',
    'handoff content of apply-review/component-delegation',
  ],
  [
    'tools/apply-review-commit-mechanics.md',
    'sub-agents commit after each finding individually',
    'commit rule for running sub-agents',
  ],
  [
    'tools/apply-review.md',
    '**Individually:** commit the changes after each completed finding',
    'commit rule',
  ],
  // Task tracking of sub-agent progress.
  ['tools/apply-review.md', 'Create **all** tasks', 'task tracking'],
  ['tools/review.md', 'per-source and per-sub-reviewer granularity', 'task tracking'],
  ['tools/review.md', 'Per-source / per-sub-reviewer tasks', 'task tracking'],
  ['tools/review.md', 'On early overall abort', 'task tracking'],
  ['tools/review.md', 'Create tasks according to Point A and B', 'task tracking'],
  ['tools/review.md', 'Update tasks promptly as soon as a sub-agent reports', 'task tracking'],
  [
    'tools/review.md',
    'Within Phase 2c, all reviewer sub-agents in parallel',
    'parallelism rule restating review/quality-review',
  ],
  // Routing references: which role owns which surface; the spawn is marked at the phase step.
  [
    'tools/docs.md',
    'Root `README.md` as the marketing entry point of the standard doc structure',
    'routing reference',
  ],
  ['tools/docs.md', 'User and project documentation (incl. user docs', 'routing reference'],
  [
    'tools/docs.md',
    'In-code API documentation, inline comments, and CLI help texts',
    'routing reference',
  ],
  ['tools/docs.md', 'Technical check for generated artifacts', 'routing reference'],
  [
    'tools/docs.md',
    'create the three roles of the standard structure',
    'scaffold scope; spawns run through docs/implementation',
  ],
  [
    'tools/docs.md',
    'clarify replacement or a new slug with the user before',
    'precondition of docs/implementation',
  ],
  ['tools/docs.md', 'Determine the Effective Flow route and doc category', 'routing decision'],
  [
    'tools/refactor.md',
    'Classify affected files and domains',
    'routing rule; spawns run through refactor/initial-implementation',
  ],
  ['tools/maintain.md', '**Not in scope:**', 'scope routing to other tools'],
  [
    'shared/project-routing.md',
    '| Priority | Route',
    'routing table, also included into worker bodies',
  ],
  // Scope boundaries: this tool starts no validation of its own.
  ['tools/commit.md', 'Do not run any standalone project validation', 'scope boundary'],
  ['tools/pr.md', 'Do not start project validation', 'scope boundary'],
  ['tools/setup.md', 'Do not start project validation', 'scope boundary'],
  // Points to the fragment whose spawn carries the marker.
  [
    'tools/fix.md',
    'Run the read-only investigation per "Investigation method"',
    'spawn marked at investigation-method/explore',
  ],
  [
    'tools/investigate.md',
    'Run the read-only investigation per "Investigation method"',
    'spawn marked at investigation-method/explore',
  ],
  [
    'shared/goal-completion.md',
    '**Verify independently.**',
    'principle; validator and reviewer spawns are marked at the hosts',
  ],
  [
    'shared/goal-completion.md',
    '**Visible progress.**',
    'overview and advisory report integration; starts no worker',
  ],
  [
    'shared/subagent-progress.md',
    '## Sparse subagent progress',
    'contract heading; starts no worker',
  ],
  // The tool itself running as a delegated sub-agent.
  ['tools/apply-issues.md', '**Dropping the gate:**', 'this run as a sub-agent of a caller'],
  [
    'shared/documentation-sync-contract.md',
    '**non-interactive delegation**',
    'run-state chain of a delegated run',
  ],
  [
    'shared/build-delegated-run.md',
    '**Session title.** Only when this fragment runs in a spawned runner',
    'phase-runner title report through the progress channel; starts no worker',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    '**Session title.** Only when this fragment runs in a spawned runner',
    'phase-runner title report through the progress channel; starts no worker',
  ],
  [
    'shared/session-title-checkpoints.md',
    'Only the main-session orchestrator titles the session',
    'sub-agent-delegated workflows never rename the session',
  ],
  // merge-gate's delegated run: its worker-role delegations are marked in
  // merge-gate-conflict-resolution.
  [
    'shared/merge-gate-delegated-run.md',
    'This gate is a delegator twice over',
    'classifies the two delegations',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    "does not reach this gate's own state",
    'in-run reasoning that is never delegated',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    'Scope of that completion control here',
    'states the gate starts no validator of its own',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    'This workflow performs no `git commit`',
    'Git write boundary',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    'Which gate stands in for `pre-commit-gate`',
    'names the verification marked in the fragment',
  ],
  ['shared/merge-gate-delegated-run.md', 'The head branch is untrusted input', 'threat model'],
  [
    'shared/merge-gate-delegated-run.md',
    '`mergeGate.conflictResolution` decides what the gate does',
    'configuration semantics',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    'per round, where the base-into-head merge conflicted',
    'report record',
  ],
  ['shared/merge-gate-delegated-run.md', 'Resolve a conflict only through', 'rules summary'],
  ['shared/pilot-measurement.md', '`conflictResolutionAttempts`', 'measurement counter'],
  [
    'shared/pr-review-integration.md',
    'Resolve the state from the caller',
    'review-capability declaration',
  ],
  // Delegation mandate prose and its read-only authorization restatements.
  [
    'shared/delegation-mandate.md',
    'Invoking an Effective Flow tool **is**',
    'mandate prose, included into worker bodies',
  ],
  [
    'shared/delegation-mandate.md',
    'For analysis, exploration, and research',
    'analysis default and lean principle, included into worker bodies',
  ],
  [
    'shared/delegation-mandate.md',
    'Only the workflow/tool orchestrator may start',
    'leaf rule, included into worker bodies',
  ],
  [
    'shared/delegation-mandate.md',
    'An orchestrator that itself runs as a sub-agent',
    'pending-child rule, included into worker bodies',
  ],
  [
    'shared/delegation-mandate.md',
    'This mandate covers worker roles',
    'carve-out, included into worker bodies',
  ],
  [
    'tools/review.md',
    'the delegable part is the',
    'reasoning delegation scope; reviewers are not part of it',
  ],
  // Host mechanics.
  [
    'shared/execution-location.md',
    'Every write-capable phase and delegated worker',
    'receipt rationale',
  ],
  ['shared/execution-location.md', '**Claude Code:** Subagents start', 'harness note'],

  // Existing progress receivers and adapters mention the owner but create no new spawn.
  [
    'tools/apply-issues.md',
    'Each issue implementation, returning PR/delivery and review adapter uses',
    'returning-adapter progress policy; issue-delegation owns the spawn',
  ],
  [
    'tools/apply-review-remote.md',
    'Returning per-finding implementation, PR and review adapters retain',
    'returning-adapter overview policy; starts no worker',
  ],
  [
    'tools/apply.md',
    'Apply keeps the existing overview through returning apply-issues/apply-review adapters',
    'overview ownership across existing dispatches; starts no spawn',
  ],
  [
    'tools/concept.md',
    'Returning concept-review keeps this run',
    'returning review ownership; existing review call owns delegation',
  ],
  [
    'tools/deliver.md',
    'Returning commit groups and commit-only PR publication retain',
    'publication ownership; no worker starts here',
  ],
  [
    'tools/issue-buddy.md',
    'Only if the actual target/execution shape has observed useful pre-terminal delivery',
    'progress eligibility after the registered plan-run; not another spawn',
  ],
  [
    'tools/iterate.md',
    '**Optional progress context.**',
    'receiver parsing policy; item-delegation owns spawning',
  ],
  [
    'shared/caller-owned-commit.md',
    'Under the switch the workflow starts no full-suite run of any role',
    'Validation: targeted scope rule for the validator and test-writer runs the item workflows start at their own marked sites; starts nothing',
  ],
  [
    'shared/caller-owned-commit.md',
    '- Each such run covers the **targeted scope** instead',
    'Validation: targeted scope handoff for the validator and test-writer runs the item workflows start at their own marked sites; starts nothing',
  ],
  [
    'tools/iterate.md',
    'Every one of those delegations carries the literal line',
    'existing item dispatch controls; registered item-delegation owns spawning',
  ],
  [
    'tools/merge-gate.md',
    '- optionally one trusted `Progress context:`',
    'strict dispatch metadata; delegated-run owns spawning',
  ],
  [
    'tools/plan-issue.md',
    'Returning issue-plan review keeps this run',
    'existing review return overview policy; no new spawn',
  ],
  [
    'tools/plan-review.md',
    'Before normalization or authority-bearing work, validate an announced trusted',
    'strict receiver validation; no spawn',
  ],
  [
    'tools/plan.md',
    'Before normalization or authority-bearing work, validate an announced trusted',
    'strict receiver validation; no spawn',
  ],
  [
    'shared/merge-gate-delegated-run.md',
    '1. **Input lines.**',
    'strict receiver metadata validation; no spawn',
  ],
  [
    'shared/merge-gate-delegation-contract.md',
    '1. **Build.** Before building, read the selected bundled',
    'helper build and selected receiver negotiation; iterate-delegation owns spawning',
  ],
  [
    'shared/plan-input-gateway.md',
    'The non-returning issue-reference handoff transfers',
    'existing gateway ownership transfer; no new spawn',
  ],
  [
    'shared/plan-pr-continuation.md',
    'A returning publication/PR continuation retains',
    'publication continuation ownership; no new spawn',
  ],
  [
    'shared/plan-publication.md',
    'Returning commit/PR publication adapters retain',
    'existing publication ownership; no spawn',
  ],
  [
    'shared/task-tracking.md',
    'Only the active overview owner emits user-facing progress',
    'task-tracking consumer policy; no spawn',
  ],
  [
    'shared/unattended-planning.md',
    'One optional `Progress context:` may occur',
    'strict payload validation; existing plan review call owns spawning',
  ],
  [
    'shared/worktree-integration.md',
    'Returning commit, PR and review handoffs retain',
    'existing returning delivery ownership; no new spawn',
  ],
  [
    'shared/worktree-conflict-stop.md',
    'a leaf or subagent without a user channel stop and return',
    'aborts an already running worker without a user channel; no spawn',
  ],
  [
    'shared/host-pr-watch.md',
    '**The host owns every pull-request wait.**',
    'host-pr-watch: no-watch rule for a delegated context; no spawn',
  ],
  [
    'shared/host-pr-watch.md',
    '`{{SKILL:pr}}`: right after step 10',
    'host-pr-watch: no-link rule for a delegated context; no spawn',
  ],
  [
    'shared/host-pr-watch.md',
    '**Report-and-stop, caller side.**',
    'host-pr-watch: no-watch rule for a delegated caller; no spawn',
  ],
  [
    'shared/host-pr-watch.md',
    '**Inline run.**',
    'host-pr-watch: no-watch rule for a delegated inline run; no spawn',
  ],
  [
    'shared/host-pr-watch.md',
    'The exceptions are a delegated `merge-gate` run',
    'host-identity rule for a transport-started orchestrator whose spawn is marked at its own site; starts nothing',
  ],
  [
    'shared/next-steps.md',
    '**T4 (aborts only):**',
    'retrospective slot signal T4: defines a signal about sub-agents a run already spawned; instructs no spawn',
  ],
].map(([source, anchor, reason]) => ({ source, anchor, reason }));

function sourceFiles() {
  return ['tools', 'shared'].flatMap((dir) =>
    readdirSync(join(SRC_DIR, dir))
      .filter((file) => file.endsWith('.md'))
      .sort()
      .map((file) => `${dir}/${file}`)
      .filter((path) => path !== MODEL_TIERS_PATH),
  );
}

function agentTiers() {
  return new Map(
    readdirSync(join(SRC_DIR, 'agents'))
      .filter((file) => file.endsWith('.md'))
      .map((file) => {
        const name = file.slice(0, -3);
        const frontmatter = extractFrontmatter(readSource(`agents/${file}`));
        return [name, resolveAgentTier(frontmatter, { agentName: name, context: file })];
      }),
  );
}

function spawnSites() {
  return parseSpawnSiteTable(readSource(MODEL_TIERS_PATH), {
    agentTiers: agentTiers(),
    context: MODEL_TIERS_PATH,
  });
}

test('the block rule keeps nested sub-items with their item and skips fenced code', () => {
  const blocks = spawnRuleBlocks(
    [
      'Lead {{AGENT:a}}',
      '',
      '1. Start:',
      '   - nested sub-agent',
      '2. Sibling',
      '```text',
      'fenced sub-agent',
      '```',
      '## Heading fan-out',
    ].join('\n'),
  );
  assert.deepEqual(
    blocks.map(({ start, text }) => [start, isSpawnCandidate(text)]),
    [
      [1, true],
      [3, true],
      [5, false],
      [9, true],
    ],
  );
});

// Every spawn instruction renders its tier at the decision point, so a skipped lazy load of
// model-tiers can never leave a spawn silently inheriting the parent's model.
test('every spawn-instruction paragraph carries a marker or an allowlisted reason', () => {
  const unmarked = [];
  const consumed = new Set();
  for (const source of sourceFiles()) {
    for (const block of spawnRuleBlocks(readSource(source))) {
      if (!isSpawnCandidate(block.text)) continue;
      const marked = block.text.split('\n').some((line) => MARKER_LINE_RE.test(line));
      const entries = SPAWN_MENTION_ALLOWLIST.filter(
        (entry) => entry.source === source && block.text.includes(entry.anchor),
      );
      assert.ok(entries.length <= 1, `${source}:${block.start} matches several allowlist entries`);
      if (marked) {
        assert.equal(
          entries.length,
          0,
          `${source}:${block.start} carries a marker and an allowlist entry ("${entries[0]?.anchor}")`,
        );
        continue;
      }
      if (entries.length === 0) {
        unmarked.push(`${source}:${block.start}: ${block.text.split('\n')[0].slice(0, 100)}`);
        continue;
      }
      const key = `${entries[0].source}\0${entries[0].anchor}`;
      assert.ok(!consumed.has(key), `allowlist entry "${entries[0].anchor}" matches two blocks`);
      consumed.add(key);
    }
  }
  assert.deepEqual(
    unmarked,
    [],
    'spawn candidates without a spawn-site marker or allowlist reason: place a marker line in the ' +
      'paragraph and add its row to src/shared/model-tiers.md, or allowlist a mention that starts nothing',
  );
  const stale = SPAWN_MENTION_ALLOWLIST.filter(
    ({ source, anchor }) => !consumed.has(`${source}\0${anchor}`),
  ).map(({ source, anchor }) => `${source}: ${anchor}`);
  assert.deepEqual(stale, [], 'allowlist entries that match no unmarked spawn candidate');
  for (const { source, reason } of SPAWN_MENTION_ALLOWLIST) {
    assert.ok(reason.trim().length > 0, `${source}: allowlist entry needs a reason`);
  }
});

test('spawn-site markers and model-tiers table rows reconcile in both directions', () => {
  const markers = sourceFiles().flatMap((source) =>
    collectSpawnSiteMarkers(readSource(source), {
      owner: source.split('/')[1].slice(0, -3),
      context: source,
    }),
  );
  const markerIds = markers.map(({ id }) => id);
  assert.equal(new Set(markerIds).size, markerIds.length, 'every marker id is unique');
  const rowIds = spawnSites().map(({ id }) => id);
  assert.deepEqual(
    markerIds.filter((id) => !rowIds.includes(id)),
    [],
    'markers without a table row',
  );
  assert.deepEqual(
    rowIds.filter((id) => !markerIds.includes(id)),
    [],
    'table rows without a marker',
  );
});

// The plan's floor: the validator that verifies a merge-gate conflict resolution, every
// validation of a Fast-pilot packet and build's base-attribution run, whose verdict decides whether
// a failure is repaired, may not be moved below its default; `deep` never moves and `deep-fast`
// moves only up to `deep`.
test('conflict-resolution verification, Fast-packet validation and deep sites never move down', () => {
  const sites = new Map(spawnSites().map((site) => [site.id, site]));
  for (const id of [
    'merge-gate-conflict-resolution/verification',
    'build/delegated-run',
    'build-delegated-run/nested-spawn-probe',
    'build-delegated-run/unit-tests',
    'build-delegated-run/e2e-tests',
    'build-delegated-run/validation',
    'build-delegated-run/final-validation',
    'build-delegated-run/base-attribution',
    'refactor/post-validation-checks',
    'refactor/post-validation-tests',
    'fix/regression-test',
    'fix/verification',
    'fix/routed-review',
  ]) {
    assert.ok(sites.has(id), `missing spawn site ${id}`);
    assert.equal(sites.get(id).downAllowed, false, `${id} must be Down: no`);
  }
  for (const site of sites.values()) {
    if (site.clauses.every(({ tier }) => tier === 'deep' || tier === 'deep-fast')) {
      assert.equal(
        site.downAllowed,
        false,
        `${site.id} resolves to deep or deep-fast and must be Down: no`,
      );
    }
  }
});

// Maintainer decision 2026-11-09: orchestration runs at `standard`, and every code change the gate
// produces is reviewed at `deep` before its commit. This supersedes the earlier `deep` rationale
// ("irreversible merge and third-party-controlled PR text", user decision) as a deliberate
// trade-off, not because that reasoning became mechanical: the in-run state reading, human-comment
// guard, Phase-4 merge conditions and Phase-5.5 completion assessment still reason over third-party
// text inside this run, and now do so at `standard`. The run keeps merge authority, so it never
// moves down; its marker sits in the caller core, at the dispatch, so a skipped lazy load cannot
// leave the spawn inheriting the parent model.
test('the delegated merge-gate run is a standard, no-downward-move site marked at the caller dispatch', () => {
  const site = spawnSites().find(({ id }) => id === 'merge-gate/delegated-run');
  assert.ok(site, 'missing spawn site merge-gate/delegated-run');
  assert.deepEqual(
    site.clauses.map(({ tier }) => tier),
    ['standard'],
  );
  assert.equal(site.downAllowed, false);
  const markers = collectSpawnSiteMarkers(readSource('tools/merge-gate.md'), {
    owner: 'merge-gate',
    context: 'tools/merge-gate.md',
  }).map(({ id }) => id);
  assert.deepEqual(markers, ['merge-gate/delegated-run']);
});

// The delegated merge-gate run proves it can spawn by starting one no-op child before any write; a
// probe that only does nothing needs the cheapest tier. Its marker sits in Entry step 7 of the
// fragment, so the rendered tier line reaches the probe whenever the delegated run reads Entry.
test('the nested-spawn probe is a mechanical site marked in Entry step 7 of the delegated run', () => {
  const site = spawnSites().find(({ id }) => id === 'merge-gate-delegated-run/nested-spawn-probe');
  assert.ok(site, 'missing spawn site merge-gate-delegated-run/nested-spawn-probe');
  assert.deepEqual(
    site.clauses.map(({ tier }) => tier),
    ['mechanical'],
  );
  const fragment = readSource('shared/merge-gate-delegated-run.md');
  const markers = collectSpawnSiteMarkers(fragment, {
    owner: 'merge-gate-delegated-run',
    context: 'shared/merge-gate-delegated-run.md',
  }).map(({ id }) => id);
  assert.deepEqual(markers, ['merge-gate-delegated-run/nested-spawn-probe']);
  const step7 = fragment.slice(
    fragment.indexOf('7. **Nested-spawn probe.**'),
    fragment.indexOf('8. **Review verdicts.**'),
  );
  assert.ok(
    step7.includes('<!-- spawn-site:merge-gate-delegated-run/nested-spawn-probe -->'),
    'the marker sits inside Entry step 7',
  );
});

// Each iterate round the gate delegates keeps only orchestration (freshness, approval, routing,
// commits, replies, resolution): its judgment and code changes run at their own `deep` sites
// (iterate/classification, iterate/item-delegation, iterate/review). Per the maintainer decision of
// 2026-11-09 it therefore runs at `standard` and never moves down; its marker sits in the dispatch
// step itself.
test('the iterate round dispatch is a standard, no-downward-move site marked in the dispatch step', () => {
  const site = spawnSites().find(
    ({ id }) => id === 'merge-gate-delegation-contract/iterate-delegation',
  );
  assert.ok(site, 'missing spawn site merge-gate-delegation-contract/iterate-delegation');
  assert.deepEqual(
    site.clauses.map(({ tier }) => tier),
    ['standard'],
  );
  assert.equal(site.downAllowed, false);
  const fragment = readSource('shared/merge-gate-delegation-contract.md');
  const markers = collectSpawnSiteMarkers(fragment, {
    owner: 'merge-gate-delegation-contract',
    context: 'shared/merge-gate-delegation-contract.md',
  }).map(({ id }) => id);
  assert.deepEqual(markers, ['merge-gate-delegation-contract/iterate-delegation']);
  const step = fragment.slice(
    fragment.indexOf('4. **Dispatch**'),
    fragment.indexOf('Delete the message file and its snapshot'),
  );
  assert.ok(
    step.includes('<!-- spawn-site:merge-gate-delegation-contract/iterate-delegation -->'),
    'the marker sits inside the dispatch step',
  );
});

// With the iterate runner at `standard`, the review-item judgment it used to make in its own
// context (Mode C classification and high-risk triage) moves to one read-only `deep` spawn: a
// misclassification produces no diff a later review could catch. Its marker sits in Phase 2 step 3.
test('iterate classification is a deep, no-downward-move site marked in Phase 2 step 3', () => {
  const site = spawnSites().find(({ id }) => id === 'iterate/classification');
  assert.ok(site, 'missing spawn site iterate/classification');
  assert.deepEqual(
    site.clauses.map(({ tier }) => tier),
    ['deep'],
  );
  assert.equal(site.downAllowed, false);
  const phase2 = readSource('tools/iterate.md').split('### Phase 2: Classification')[1];
  const step3 = phase2.slice(phase2.indexOf('\n3. '), phase2.indexOf('\n4. '));
  assert.ok(
    step3.includes('<!-- spawn-site:iterate/classification -->'),
    'the marker sits inside Phase 2 step 3',
  );
});

// Every code change the gate produces is reviewed at `deep` before it is committed: an iterate item
// and a conflict resolution each start the routed deep reviewers. Both sites keep the four reviewer
// roles and never move down; the code-producing sites beside them stay `deep`.
test('both pre-commit review sites route to deep reviewers and never move down', () => {
  const sites = new Map(spawnSites().map((site) => [site.id, site]));
  for (const id of ['iterate/review', 'merge-gate-conflict-resolution/review']) {
    const site = sites.get(id);
    assert.ok(site, `missing spawn site ${id}`);
    assert.deepEqual(
      site.clauses.map(({ role }) => role).sort(),
      ['frontend-reviewer', 'generic-product-reviewer', 'nodejs-reviewer', 'rust-reviewer'],
      `${id} routes to the four reviewer roles`,
    );
    assert.ok(
      site.clauses.every(({ tier }) => tier === 'deep'),
      `${id} resolves to deep only`,
    );
    assert.equal(site.downAllowed, false, `${id} must be Down: no`);
  }
  for (const id of ['iterate/item-delegation', 'merge-gate-conflict-resolution/resolver']) {
    assert.ok(
      sites.get(id).clauses.every(({ tier }) => tier === 'deep'),
      `${id} stays deep`,
    );
  }
  const iterate = readSource('tools/iterate.md');
  const phase3 = iterate.slice(
    iterate.indexOf('### Phase 3: Implementation'),
    iterate.indexOf('#### Commit integrity for parallel items'),
  );
  const review = phase3.slice(phase3.indexOf('3. **Pre-commit review per item.**'));
  assert.ok(review.includes('<!-- spawn-site:iterate/review -->'), 'iterate marks its review');
  const fragment = readSource('shared/merge-gate-conflict-resolution.md');
  const step = fragment.slice(fragment.indexOf('5. **Review the staged merge, third**'));
  assert.ok(
    step
      .slice(0, step.indexOf('6. **Commit and push.**'))
      .includes('<!-- spawn-site:merge-gate-conflict-resolution/review -->'),
    'the conflict review marker sits in its own step before commit and push',
  );
});

// `fix` has no routed review of its own, so a Fast packet's fix adds the routed deep reviewer of its
// bucket in Phase 4; the degraded bucket keeps its existing review at fix/verification. That site
// and the regression test validate a Fast packet, so neither moves down.
test('a Fast fix packet adds the routed deep reviewer in Phase 4 and its validators never move down', () => {
  const sites = new Map(spawnSites().map((site) => [site.id, site]));
  const review = sites.get('fix/routed-review');
  assert.ok(review, 'missing spawn site fix/routed-review');
  assert.deepEqual(review.clauses.map(({ role }) => role).sort(), [
    'frontend-reviewer',
    'nodejs-reviewer',
    'rust-reviewer',
  ]);
  assert.ok(
    review.clauses.every(({ tier }) => tier === 'deep'),
    'fix/routed-review resolves to deep',
  );
  assert.equal(review.panel, false);
  for (const id of ['fix/routed-review', 'fix/regression-test', 'fix/verification']) {
    assert.equal(sites.get(id).downAllowed, false, `${id} must be Down: no`);
  }
  assert.ok(
    !sites.has('fix/implementation'),
    'the initial packet site replaces fix/implementation',
  );
  const fix = readSource('tools/fix.md');
  const phase4 = fix.slice(fix.indexOf('### Phase 4: Verification'), fix.indexOf('### Phase 5'));
  const item = phase4.slice(
    phase4.indexOf('   - for every packet whose Fast attempt started a child'),
  );
  // The routed-review bullet is the last list item, so the next lazy-include block bounds it.
  const itemEnd = item.indexOf('\n```lazy-include');
  assert.ok(itemEnd > 0, 'a lazy-include block follows the Fast-packet reviewer item');
  assert.ok(
    item.slice(0, itemEnd).includes('<!-- spawn-site:fix/routed-review -->'),
    'the marker sits in the Fast-packet reviewer item',
  );
  assert.match(flatten(item), /a Quality packet adds no reviewer/);
});

// The PR body draft reads a branch diff and writes nothing, so it is mechanical and may move down.
// Its marker sits in the step 9 description paragraph, so the rendered tier line reaches the
// delegation instruction in every target.
test('the PR body draft is a mechanical site marked in the step 9 description paragraph', () => {
  const site = spawnSites().find(({ id }) => id === 'pr/body-draft');
  assert.ok(site, 'missing spawn site pr/body-draft');
  assert.deepEqual(
    site.clauses.map(({ tier }) => tier),
    ['mechanical'],
  );
  assert.equal(site.downAllowed, true);
  const pr = readSource('tools/pr.md');
  const markers = collectSpawnSiteMarkers(pr, { owner: 'pr', context: 'tools/pr.md' }).map(
    ({ id }) => id,
  );
  assert.ok(markers.includes('pr/body-draft'), 'the pr/body-draft marker is missing');
  const start = pr.indexOf('   **Description:** use a supplied description as is');
  const end = pr.indexOf('   **Body check,**');
  assert.ok(start >= 0 && end >= 0, 'both step 9 paragraph anchors exist');
  const description = pr.slice(start, end);
  assert.ok(
    description.includes('<!-- spawn-site:pr/body-draft -->'),
    'the marker sits inside the step 9 description paragraph',
  );
});

function walk(dir) {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    return statSync(path).isDirectory() ? walk(path) : [path];
  });
}

// The tier rules have one owner. A second copy would drift from model-tiers.md, the file the
// mandate's lazy pointer loads. The Fast pilot's own presence-only check of the force variable in
// execution-profiles.md predates the tiers and is the one other place that variable may appear.
test('move table, floor, escalation, retry and host-override rules live only in model-tiers.md', () => {
  const anchors = [
    [/only to the targets its default allows/i, 'the per-default move table'],
    [/only on an eligible escalation/i, 'the deep-fast escalation target'],
    [/A failure is a failing validation or test result/i, 'the escalation failure definition'],
    [/every caller relaying a delegated run's summary/i, 'the escalation-count relay rule'],
    [/never moves down/i, 'the deep and Down: no floor'],
    [/at least on the role or site default/i, 'the retry floor'],
    [/Agent tool without a `model` parameter/i, 'the host-forced model rule'],
    [/rejected because of a tier parameter/i, 'the rejected-parameter rule'],
    [/CLAUDE_CODE_EFFORT_LEVEL/, 'the effort-level override'],
    [/refuses for its nesting depth/i, 'the depth-refusal rule'],
  ];
  const files = walk(SRC_DIR).map((path) => relative(SRC_DIR, path));
  for (const [pattern, rule] of anchors) {
    const holders = files.filter((path) => pattern.test(readSource(path)));
    assert.deepEqual(holders, [MODEL_TIERS_PATH], `${rule} must be stated only in model-tiers.md`);
  }
  const forceHolders = files.filter((path) =>
    readSource(path).includes('CLAUDE_CODE_SUBAGENT_MODEL_FORCE'),
  );
  assert.deepEqual(forceHolders.sort(), ['shared/execution-profiles.md', MODEL_TIERS_PATH].sort());
  assert.doesNotMatch(
    readSource('SKILL.md'),
    /\btiers?\b/i,
    'the router points at the delegation mandate and keeps no copy of the tier rule',
  );
});

// The Fast pilot keeps its contract: on Claude Code a per-invocation `model`/`effort` wins over the
// `-fast` sidecar's frontmatter, so a Fast spawn that took the site tier line would silently run on
// `deep`. The carve-out has one owner, "Initial implementation phase" of execution-profiles.md,
// which is loaded before every initial packet spawn; model-tiers.md only points there, and each
// adopting site binds its rendered line to the Quality selectors.
const FAST_CARVE_OUT =
  "A Fast spawn passes only its Fast reference's own values, never the spawn site's tier line: on " +
  'native Claude Code the `-fast` sidecar without a per-invocation `model` or `effort`, on native Codex ' +
  'the `-fast` sidecar without per-spawn `model` or `reasoning_effort`, on a portable build the routed ' +
  'worker contract with exactly the `model-selection` `fast` values of the rendered Fast tier line. ' +
  "The Quality spawn and every correction pass the site's tier.";
const QUALITY_BINDING =
  'The `Tier` line below binds each Quality selector; a Fast reference takes only its own values (portable: the `Fast tier` line):';
const flatten = (text) => text.replace(/\s+/g, ' ');

test('a Fast spawn passes only its own reference values, stated once in execution-profiles', () => {
  const profiles = readSource('shared/execution-profiles.md');
  const phase = profiles.slice(profiles.indexOf('\n## Initial implementation phase\n'));
  assert.ok(flatten(phase).includes(FAST_CARVE_OUT), 'the carve-out sits in its owning section');
  const holders = walk(SRC_DIR)
    .map((path) => relative(SRC_DIR, path))
    .filter((path) => flatten(readSource(path)).includes('A Fast spawn passes only'));
  assert.deepEqual(holders, ['shared/execution-profiles.md'], 'the carve-out has one owner');
  const tiers = flatten(readSource(MODEL_TIERS_PATH));
  assert.ok(
    tiers.includes(
      `A Fast spawn's values, and their exception from the site line, belong to "Initial implementation phase" of \`execution-profiles\`.`,
    ),
    'model-tiers.md points at the owner instead of restating the Fast rule',
  );
  for (const tool of ['build', 'refactor', 'fix']) {
    const lines = readSource(
      tool === 'build' ? 'shared/build-delegated-run.md' : `tools/${tool}.md`,
    ).split('\n');
    const at = lines.findIndex(
      (line) =>
        line.trim() ===
        `<!-- spawn-site:${tool === 'build' ? 'build-delegated-run' : tool}/initial-implementation -->`,
    );
    assert.ok(at > 0, `${tool}: initial-implementation marker`);
    assert.ok(lines[at - 1].endsWith(QUALITY_BINDING), `${tool}: the marker follows its binding`);
  }
});

// --- Built output ------------------------------------------------------------------------------

let sandbox;
let distRoot;

before(() => {
  sandbox = mkdtempSync(join(tmpdir(), 'effective-flow-model-tiers-'));
  const result = spawnSync(process.execPath, ['build.mjs'], {
    cwd: ROOT_DIR,
    env: {
      ...process.env,
      EFFECTIVE_FLOW_BUILD_GIT_HASH: 'model-tiers-contract-test',
      EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT: join(sandbox, 'output'),
    },
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  distRoot = join(sandbox, 'output', 'dist');
});

after(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

const TARGETS = ['claude', 'codex', 'portable'];
const CLAUDE_MODELS = [
  ...new Set(Object.values(MODEL_TIER_MAPPINGS).map(({ claude }) => claude.model)),
];
const CODEX_MODELS = [
  ...new Set(Object.values(MODEL_TIER_MAPPINGS).map(({ codex }) => codex.model)),
];
const RENDERED_TIER_LINE_RE = /^[ \t]*Tier `(?:mechanical|standard|deep)`/;
const namesAny = (line, names) =>
  names.some((name) =>
    new RegExp(`(?<![A-Za-z0-9_-])${name.replace(/[.]/g, '\\.')}(?![A-Za-z0-9_-])`).test(line),
  );

function workerArtifacts(target) {
  if (target === 'claude') return walk(join(distRoot, 'claude/agents'));
  if (target === 'codex') return walk(join(distRoot, 'codex/agents'));
  return walk(join(distRoot, 'portable/effective-flow/workers'));
}

// Workers are leaf executors in every target: the tier sentence the mandate gained binds the
// orchestrator, and the leaf sentence ships byte-identical to its source, with no tier
// qualification, even though the tier sentence closes the same bullet.
test('built worker bodies keep the leaf rule unqualified and the tier sentence names the orchestrator', () => {
  const mandate = readSource('shared/delegation-mandate.md');
  const leafSentence = mandate.match(
    /Every named worker is a \*\*leaf executor\*\*: [^\n]*?instead of seeking it through child delegation\./,
  )?.[0];
  assert.ok(leafSentence, 'the mandate keeps its leaf sentence');
  assert.equal(
    leafSentence,
    'Every named worker is a **leaf executor**: it starts no sub-agent, never re-delegates its ' +
      'assignment or a write, and returns missing essential context to the orchestrator instead of ' +
      'seeking it through child delegation.',
    'the leaf sentence stays byte-identical',
  );
  assert.doesNotMatch(leafSentence, /\btier/i, 'the leaf rule carries no tier qualification');
  const tierSentences = mandate
    .split('\n')
    .filter((line) => !line.startsWith('when:'))
    .flatMap((line) => line.split(/(?<=\.) /))
    .filter((sentence) => /\btier\b/i.test(sentence));
  assert.deepEqual(
    tierSentences.map((sentence) => sentence.startsWith('The orchestrator ')),
    [true],
    'exactly one eager tier sentence, with the orchestrator as its subject',
  );
  const pointer =
    '**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected';
  for (const target of TARGETS) {
    const artifacts = workerArtifacts(target);
    assert.ok(artifacts.length >= 16, `${target}: expected every worker artifact`);
    for (const artifact of artifacts) {
      const body = readFileSync(artifact, 'utf8');
      const where = relative(distRoot, artifact);
      assert.ok(body.includes(leafSentence), `${where}: leaf rule changed`);
      assert.ok(body.includes(tierSentences[0]), `${where}: tier sentence missing`);
      assert.ok(body.includes(pointer), `${where}: model-tiers pointer missing`);
    }
  }
});

// The executable selector must receive precisely the same validated policy as the prompt renderer.
test('every shipped selector resolves every generated site from the canonical build policy', async () => {
  const expectedRoles = Object.fromEntries(agentTiers());
  const expectedSites = spawnSites().map(({ id, downAllowed, panel, clauses }) => ({
    id,
    downAllowed,
    panel,
    clauses: clauses.map(({ role, tier }) => ({ role: role ?? null, tier })),
  }));
  for (const target of TARGETS) {
    const scripts = join(distRoot, target, 'effective-flow/scripts');
    const contract = JSON.parse(
      readFileSync(join(scripts, 'model-selection-contract.json'), 'utf8'),
    );
    // Only the portable contract carries the per-spawn Fast values and the sites that render them.
    assert.deepEqual(contract, {
      schemaVersion: 1,
      target,
      mappings: MODEL_TIER_MAPPINGS,
      panelModels: PANEL_MODEL_ALLOWLIST,
      roles: expectedRoles,
      sites:
        target === 'portable'
          ? expectedSites
          : expectedSites.filter((site) => !isPortableOnlySite(site)),
      ...(target === 'portable'
        ? {
            fast: {
              mappings: {
                claude: { model: 'sonnet', effort: 'medium' },
                codex: { model: 'gpt-6.1-terra', reasoning_effort: 'medium' },
              },
              sites: [
                'build-delegated-run/initial-implementation',
                'fix/initial-implementation',
                'refactor/initial-implementation',
              ],
            },
            t3Pins: T3_MODEL_PINS,
          }
        : {}),
    });
    const harness = target === 'claude' ? 'claude' : 'codex';
    for (const site of contract.sites) {
      // A panel site resolves only with a model from its harness allowlist; an empty list means
      // the harness has no panel member to select.
      if (site.panel) {
        for (const panelModel of PANEL_MODEL_ALLOWLIST[harness]) {
          const resolved = await executeOperation(
            'select',
            { harness, site: site.id, panelModel },
            { contract },
          );
          assert.equal(resolved.ok, true, `${target} ${site.id} ${panelModel}`);
          assert.deepEqual(resolved.data.expected, {
            model: panelModel,
            effort:
              MODEL_TIER_MAPPINGS.deep[harness].reasoning_effort ??
              MODEL_TIER_MAPPINGS.deep[harness].effort,
          });
        }
        continue;
      }
      for (const { role, tier } of site.clauses) {
        const request = {
          harness,
          site: site.id,
          ...(role ? { role, native: target !== 'portable' } : {}),
        };
        const resolved = await executeOperation('select', request, { contract });
        assert.equal(
          resolved.ok,
          true,
          `${target} ${site.id} ${role}: ${JSON.stringify(resolved)}`,
        );
        assert.equal(resolved.data.tier, tier);
        const mapping = MODEL_TIER_MAPPINGS[tier][harness];
        assert.deepEqual(resolved.data.expected, {
          model: mapping.model,
          effort: mapping.reasoning_effort ?? mapping.effort,
        });
        if (target === 'codex' && role) {
          assert.equal(resolved.data.spawn.role, `effective-flow-${role}`);
          assert.deepEqual(resolved.data.spawn.parameters, {});
        }
      }
    }
    // Exercise the installed CLI, rather than importing a source-only helper absent from delivery.
    const run = spawnSync(process.execPath, [join(scripts, 'model-selection.mjs'), 'select'], {
      input: JSON.stringify({
        harness: target === 'claude' ? 'claude' : 'codex',
        site: 'apply-issues/issue-analysis',
      }),
      encoding: 'utf8',
    });
    assert.equal(run.status, 0, run.stderr || run.stdout);
    const selection = JSON.parse(run.stdout);
    assert.equal(selection.ok, true);
    assert.equal(selection.data.tier, 'standard');
    assert.equal(
      selection.data.expected.model,
      MODEL_TIER_MAPPINGS.standard[target === 'claude' ? 'claude' : 'codex'].model,
    );
    for (const relativePath of walk(join(distRoot, target, 'effective-flow'))) {
      if (!relativePath.endsWith('.md')) continue;
      const body = readFileSync(relativePath, 'utf8');
      const siteLines = [...body.matchAll(/^\s*Model selection site: `([^`]+)`/gm)];
      for (const [, id] of siteLines) assert.ok(expectedSites.some((site) => site.id === id));
    }
  }
});

// Invariant (T3 delegation transport): the pins live only in the portable contract, so the native
// Claude and Codex contracts stay free of any T3 catalog ID and a native helper answers a transport
// request with `no-t3-pins`; the lazy fragment the `model-selection` pointer names ships in every
// target, since a pointer that resolves on one harness only would strand a portable or native run.
test('only the portable contract carries the T3 pins and every target ships the transport fragment', () => {
  const aliases = new Set([
    ...Object.values(MODEL_TIER_MAPPINGS).map(({ claude }) => claude.model),
    ...PANEL_MODEL_ALLOWLIST.claude,
  ]);
  for (const target of TARGETS) {
    const root = join(distRoot, target, 'effective-flow');
    const raw = readFileSync(join(root, 'scripts/model-selection-contract.json'), 'utf8');
    const contract = JSON.parse(raw);
    if (target === 'portable') {
      assert.deepEqual(contract.t3Pins, T3_MODEL_PINS, 'portable carries the build pins');
      assert.deepEqual(new Set(Object.keys(contract.t3Pins)), aliases, 'one pin per Claude alias');
    } else {
      assert.equal(Object.hasOwn(contract, 't3Pins'), false, `${target} carries no t3Pins`);
      for (const id of Object.values(T3_MODEL_PINS)) {
        assert.equal(raw.includes(id), false, `${target} contract names no T3 catalog ID ${id}`);
      }
    }
    const fragment = readFileSync(join(root, 'shared/t3-delegation-transport.md'), 'utf8');
    assert.match(fragment, /^# T3 delegation transport$/m, `${target} ships the fragment`);
    assert.doesNotMatch(fragment, /\{\{/, `${target} fragment keeps no unresolved placeholder`);
    assert.match(
      readFileSync(join(root, 'shared/model-selection.md'), 'utf8'),
      /Read `shared\/t3-delegation-transport\.md`/,
      `${target} model-selection points to the shipped fragment`,
    );
  }
});

// Invariant (T3 delegation transport): the installed helper of each target answers a transport
// request as its contract allows: a native build has no pins, so it is unavailable with exit code 3
// and `no-t3-pins` and the mandate's no-mechanism path applies, while the portable build resolves
// the tier's alias to the pinned catalog ID on the inherited instance.
test('the installed helper of each target resolves or refuses a transport selection by its contract', () => {
  const standard = MODEL_TIER_MAPPINGS.standard.claude;
  const pinned = T3_MODEL_PINS[standard.model];
  const input = {
    transport: 't3-delegate',
    site: 'apply-issues/issue-analysis',
    capabilities: {
      inheritedProviderInstanceId: 'claudeAgent',
      providers: [{ providerInstanceId: 'claudeAgent', driverKind: 'claudeAgent' }],
      models: [
        {
          id: pinned,
          providerInstanceId: 'claudeAgent',
          options: [{ id: 'effort', values: [standard.effort] }],
        },
      ],
    },
  };
  for (const target of TARGETS) {
    const run = spawnSync(
      process.execPath,
      [join(distRoot, target, 'effective-flow/scripts/model-selection.mjs'), 'select'],
      { input: JSON.stringify(input), encoding: 'utf8' },
    );
    const envelope = JSON.parse(run.stdout);
    if (target === 'portable') {
      assert.equal(run.status, 0, run.stderr || run.stdout);
      assert.equal(envelope.ok, true);
      assert.deepEqual(envelope.data.spawn, {
        target: {
          providerInstanceId: 'claudeAgent',
          model: pinned,
          options: { effort: standard.effort },
        },
      });
      assert.equal(envelope.data.expected.model, pinned);
    } else {
      assert.equal(run.status, 3, `${target}: ${run.stderr}`);
      assert.equal(envelope.error.code, 'TRANSPORT_UNAVAILABLE');
      assert.deepEqual(envelope.data, { reason: 'no-t3-pins' });
    }
  }
});

// The lean-orchestrator sentence ships into every worker body with the mandate, so it binds the
// orchestrator by name and leaves the leaf rule beside it untouched in every target; the judgment
// handoff it motivates is a spawn site, so no worker body may carry that fragment's tier line.
test('built worker bodies carry the lean sentence for the orchestrator and keep the leaf rule unqualified', () => {
  const mandate = readSource('shared/delegation-mandate.md');
  const lean = mandate
    .split('\n')
    .flatMap((line) => line.split(/(?<=\.) /))
    .filter((sentence) => /substantive work/.test(sentence));
  assert.equal(lean.length, 1, 'exactly one lean sentence');
  assert.match(lean[0], /^The orchestrator .*unless a tool's explicit in-run rule binds that work/);
  for (const target of TARGETS) {
    for (const artifact of workerArtifacts(target)) {
      const body = readFileSync(artifact, 'utf8');
      const where = relative(distRoot, artifact);
      assert.ok(body.includes(lean[0]), `${where}: lean sentence missing`);
      const leaf = body.match(/Every named worker is a \*\*leaf executor\*\*: [^\n]*?\./)?.[0];
      assert.ok(leaf, `${where}: leaf rule missing`);
      assert.doesNotMatch(leaf, /substantive|unless/, `${where}: leaf rule qualified`);
      assert.doesNotMatch(body, /Judgment handoff/, `${where}: workers carry no judgment handoff`);
    }
  }
});

// Invariant: every built worker in every target carries the foreground-first await rule exactly
// once, so no leaf returns DONE or ABORT while a command it started is still running. The span is
// taken from the source mandate, so the pin follows its wording instead of a second copy.
test('built worker bodies carry the leaf await-commands rule exactly once in every target', () => {
  const mandate = readSource('shared/delegation-mandate.md');
  const span = mandate.match(/child delegation\. ([^\n]+?) Start each worker/)?.[1];
  assert.ok(span, 'the mandate carries an insertion between the leaf definition and the handoff');
  assert.match(span, /background command/, 'the extracted span is the await-commands rule');
  for (const target of TARGETS) {
    for (const artifact of workerArtifacts(target)) {
      const body = readFileSync(artifact, 'utf8');
      const where = relative(distRoot, artifact);
      assert.equal(body.split(span).length, 2, `${where}: await-commands rule not exactly once`);
    }
  }
});

// In every target the initial-implementation tier line renders between its Quality-only binding
// and the selector list, so no Fast reference shares a sentence with the tier values.
test('the initial-implementation tier line renders right after its Quality-only binding', async () => {
  const qualityRoles = [
    'ui-implementer',
    'nodejs-implementer',
    'rust-implementer',
    'generic-product-implementer',
    'generic-implementer',
  ];
  for (const target of TARGETS) {
    const contract = JSON.parse(
      readFileSync(
        join(distRoot, target, 'effective-flow/scripts/model-selection-contract.json'),
        'utf8',
      ),
    );
    for (const tool of ['build', 'refactor', 'fix']) {
      const owner = tool === 'build' ? 'build-delegated-run' : tool,
        site = `${owner}/initial-implementation`,
        where = `${target} ${tool}`;
      const lines = readFileSync(
        join(
          distRoot,
          target,
          `effective-flow/${tool === 'build' ? 'shared/build-delegated-run.md' : `tools/${tool}.md`}`,
        ),
        'utf8',
      ).split('\n');
      const at = lines.findIndex((line) => line.endsWith(QUALITY_BINDING));
      assert.ok(at >= 0, `${where}: the Quality-only binding renders`);
      assert.match(lines[at + 1], /^ {3}Tier `deep-fast`: /, `${where}: ${lines[at + 1]}`);
      // Only portable renders the Fast tier line, between the Quality line and the site line.
      const fastLines = target === 'portable' ? 1 : 0;
      if (fastLines) {
        assert.match(lines[at + 2], /^ {3}Fast tier: .* \(rules: `execution-profiles`\)\.$/);
      }
      assert.equal(
        lines[at + 2 + fastLines],
        `   Model selection site: \`${site}\` (\`shared/model-selection.md\`).`,
      );
      assert.match(
        lines[at + 3 + fastLines],
        /^ {3}- Frontend: /,
        `${where}: ${lines[at + 3 + fastLines]}`,
      );
      const renderedSite = lines[at + 2 + fastLines].match(/Model selection site: `([^`]+)`/)[1];
      assert.deepEqual(
        contract.sites.find(({ id }) => id === renderedSite),
        {
          id: site,
          downAllowed: false,
          panel: false,
          clauses: qualityRoles.map((role) => ({ role, tier: 'deep-fast' })),
        },
      );
      for (const harness of target === 'portable' ? ['claude', 'codex'] : [target]) {
        for (const role of qualityRoles) {
          const request = { harness, site: renderedSite, role, native: target !== 'portable' },
            selected = await executeOperation('select', request, { contract }),
            mapping = MODEL_TIER_MAPPINGS['deep-fast'][harness];
          assert.equal(selected.ok, true, JSON.stringify(selected));
          assert.equal(selected.data.defaultTier, 'deep-fast');
          assert.equal(selected.data.tier, 'deep-fast');
          assert.deepEqual(selected.data.expected, {
            model: mapping.model,
            effort: mapping.reasoning_effort ?? mapping.effort,
          });
          assert.deepEqual(selected.data.spawn, {
            role: target === 'portable' ? role : `effective-flow-${role}`,
            parameters:
              target === 'codex'
                ? {}
                : {
                    model: mapping.model,
                    [harness === 'codex' ? 'reasoning_effort' : 'effort']:
                      mapping.reasoning_effort ?? mapping.effort,
                  },
          });
          const lowered = await executeOperation(
            'select',
            { ...request, tier: 'standard', reason: 'attempted implementation downgrade' },
            { contract },
          );
          assert.equal(lowered.ok, false);
          assert.equal(lowered.error.code, 'TIER_POLICY');
          const fast = await executeOperation(
            'select',
            { ...request, role: `${role}-fast` },
            { contract },
          );
          assert.equal(fast.ok, false);
          assert.equal(fast.error.code, 'INVALID_INPUT');
        }
      }
    }
  }
});

// The PR body draft renders its mechanical tier line right after the delegation sentence in every
// target, with the values the tier mapping assigns to each provider.
test('the PR body draft renders the mechanical tier line below its delegation sentence', () => {
  const { claude, codex } = MODEL_TIER_MAPPINGS.mechanical;
  const expected = {
    claude: `Tier \`mechanical\`: pass \`model: ${claude.model}\` and \`effort: ${claude.effort}\` on the Agent tool`,
    codex: `Tier \`mechanical\`: pass \`model: ${codex.model}\` and \`reasoning_effort: ${codex.reasoning_effort}\` on the spawn`,
    portable: `Tier \`mechanical\`: Claude Code Agent tool \`model: ${claude.model}\`, \`effort: ${claude.effort}\`; Codex spawn \`model: ${codex.model}\`, \`reasoning_effort: ${codex.reasoning_effort}\``,
  };
  for (const target of TARGETS) {
    const lines = readFileSync(join(distRoot, target, 'effective-flow/tools/pr.md'), 'utf8').split(
      '\n',
    );
    const at = lines.findIndex((line) => line.includes('delegate the draft to the host'));
    assert.ok(at >= 0, `${target}: the body-draft delegation sentence renders`);
    assert.ok(lines[at + 1].trim().startsWith(expected[target]), `${target}: ${lines[at + 1]}`);
  }
});

// Invariant: the two merge-gate orchestration dispatches render the `standard` tier line with the
// mapped model and effort and the no-downward-move rule, so the spawn never inherits the parent
// model and never lowers below `standard`. The merge authority stays on those two dispatches.
test('built merge-gate dispatches render the standard tier line with no downward move', () => {
  const { claude, codex } = MODEL_TIER_MAPPINGS.standard;
  const line = `Tier \`standard\`: Claude Code Agent tool \`model: ${claude.model}\`, \`effort: ${claude.effort}\`; Codex spawn \`model: ${codex.model}\`, \`reasoning_effort: ${codex.reasoning_effort}\` (rules: \`model-tiers\`, no downward move).`;
  for (const [file, site] of [
    ['tools/merge-gate.md', 'merge-gate/delegated-run'],
    [
      'shared/merge-gate-delegation-contract.md',
      'merge-gate-delegation-contract/iterate-delegation',
    ],
  ]) {
    const lines = readFileSync(join(distRoot, 'portable/effective-flow', file), 'utf8').split('\n');
    const at = lines.findIndex((text) => text.trim() === line);
    assert.ok(at >= 0, `${file}: the standard tier line renders`);
    assert.equal(
      lines[at + 1].trim(),
      `Model selection site: \`${site}\` (\`shared/model-selection.md\`).`,
      `${file}: the tier line belongs to ${site}`,
    );
  }
});

test('rendered tier text carries only its own provider in native targets and both in portable', () => {
  const counts = {};
  const portableOnlyCount = spawnSites().filter(isPortableOnlySite).length;
  for (const target of TARGETS) {
    const files = walk(join(distRoot, target));
    let rendered = 0;
    for (const file of files) {
      if (!/\.(?:md|toml|json)$/.test(file)) continue;
      const text = readFileSync(file, 'utf8');
      const where = relative(distRoot, file);
      assert.doesNotMatch(text, /<!-- spawn-site:/, `${where}: a spawn-site marker survived`);
      for (const line of text.split('\n')) {
        if (!RENDERED_TIER_LINE_RE.test(line)) continue;
        rendered += 1;
        if (target === 'claude') {
          assert.match(line, /on the Agent tool/, `${where}: ${line}`);
          assert.ok(
            !namesAny(line, CODEX_MODELS) && !/reasoning_effort/.test(line),
            `${where}: ${line}`,
          );
        } else if (target === 'codex') {
          assert.match(
            line,
            /on the spawn|select the named role’s configured sidecar/,
            `${where}: ${line}`,
          );
          assert.ok(!namesAny(line, CLAUDE_MODELS) && !/`effort:/.test(line), `${where}: ${line}`);
        } else {
          // A panel site names no model in any target: its model comes from `model-selection`.
          assert.match(
            line,
            /Claude Code Agent tool `model: [^`]+`, `effort: [^`]+`; Codex spawn|the `model-selection` panel model; Claude Code Agent tool `effort: [^`]+`; Codex spawn `reasoning_effort: [^`]+`/,
            `${where}: ${line}`,
          );
        }
      }
    }
    counts[target] = rendered;

    const tiers = readFileSync(join(distRoot, target, 'effective-flow', MODEL_TIERS_PATH), 'utf8');
    assert.equal(
      namesAny(tiers, CLAUDE_MODELS),
      target !== 'codex',
      `${target}: Claude values in model-tiers`,
    );
    assert.equal(
      namesAny(tiers, CODEX_MODELS),
      target !== 'claude',
      `${target}: Codex values in model-tiers`,
    );
  }
  assert.ok(
    counts.claude >= spawnSites().length - portableOnlyCount,
    'every native spawn site renders at least once',
  );
  assert.deepEqual(
    { codex: counts.codex, portable: counts.portable },
    { codex: counts.claude, portable: counts.claude + portableOnlyCount },
    'only the portable target adds the flat planning spawn-site lines',
  );
});

test('all targets ship bounded build caller and complete runner control with helpers', () => {
  for (const target of TARGETS) {
    const skillRoot = join(distRoot, target, 'effective-flow');
    const caller = readFileSync(join(skillRoot, 'tools/build.md'), 'utf8');
    assert.ok(caller.split('\n').length <= 320, `${target}: caller exceeds approved cap`);
    assert.equal(
      (caller.match(/Tier `deep`:/g) ?? []).length,
      1,
      `${target}: one fresh runner site`,
    );
    for (const file of [
      'shared/build-delegated-run.md',
      'shared/build-run-contract.md',
      'scripts/build-run.mjs',
      'scripts/build-run-core.mjs',
    ]) {
      assert.ok(readFileSync(join(skillRoot, file), 'utf8').length > 0, `${target}: ${file}`);
    }
  }
});

// Invariant: both lazy partial-diff recovery fragments ship into every built skill, so a retained
// `partial-diff` record can be resumed or released from any installed skill, while the deliver core
// only points at the resume entry and the lifecycle contract at the recovery contract.
test('all targets ship the lazy partial-diff resume and recovery fragments behind their pointers', () => {
  for (const target of TARGETS) {
    const skillRoot = join(distRoot, target, 'effective-flow');
    const read = (file) => readFileSync(join(skillRoot, file), 'utf8');
    for (const name of ['deliver-partial-diff-resume', 'worktree-partial-diff-recovery']) {
      assert.ok(read(`shared/${name}.md`).length > 0, `${target}: ships shared/${name}.md`);
    }
    const deliver = read('tools/deliver.md');
    assert.ok(
      deliver.includes('shared/deliver-partial-diff-resume.md'),
      `${target}: deliver pointer`,
    );
    assert.ok(
      !deliver.includes('## Resume or release a retained delivery'),
      `${target}: the deliver core does not inline the resume entry`,
    );
    assert.ok(
      read('shared/worktree-lifecycle.md').includes('shared/worktree-partial-diff-recovery.md'),
      `${target}: worktree-lifecycle points at the recovery contract`,
    );
  }
});

// Invariant: the committed-range fragment ships into every built skill behind its deliver pointer,
// while the always-loaded deliver core never inlines its content.
test('all targets ship the lazy committed-range fragment behind its deliver pointer', () => {
  for (const target of TARGETS) {
    const skillRoot = join(distRoot, target, 'effective-flow');
    const read = (file) => readFileSync(join(skillRoot, file), 'utf8');
    assert.ok(
      read('shared/deliver-committed-range.md').includes('### Session-known commits'),
      `${target}: ships shared/deliver-committed-range.md`,
    );
    const deliver = read('tools/deliver.md');
    assert.ok(deliver.includes('shared/deliver-committed-range.md'), `${target}: deliver pointer`);
    assert.ok(
      !deliver.includes('### Session-known commits'),
      `${target}: the deliver core does not inline the committed-range fragment`,
    );
  }
});

// Invariant: the publication-path stop fragment ships into every built skill behind its deliver
// pointer, while the always-loaded deliver core never inlines its content.
test('all targets ship the lazy publication-path stop fragment behind its deliver pointer', () => {
  for (const target of TARGETS) {
    const skillRoot = join(distRoot, target, 'effective-flow');
    const read = (file) => readFileSync(join(skillRoot, file), 'utf8');
    assert.ok(
      read('shared/deliver-publication-preflight.md').includes('### Stop report'),
      `${target}: ships shared/deliver-publication-preflight.md`,
    );
    const deliver = read('tools/deliver.md');
    assert.ok(
      deliver.includes('shared/deliver-publication-preflight.md'),
      `${target}: deliver pointer`,
    );
    assert.ok(
      !deliver.includes('### Stop report'),
      `${target}: the deliver core does not inline the publication-path stop fragment`,
    );
  }
});

// Invariant: the acceptance lens's one read-only leaf is spawned at its own marked site, resolves
// to the `deep` role it names and never moves down, and the marker sits beside the spawn it
// classifies rather than in the router.
test('the acceptance-lens spawn site resolves to the deep acceptance-reviewer and never moves down', () => {
  const site = spawnSites().find(
    (entry) => entry.id === 'review-acceptance-lens/acceptance-review',
  );
  assert.ok(site, 'missing spawn site review-acceptance-lens/acceptance-review');
  assert.deepEqual(
    site.clauses.map(({ role, tier }) => [role, tier]),
    [['acceptance-reviewer', 'deep']],
  );
  assert.equal(site.downAllowed, false);
  const fragment = readSource('shared/review-acceptance-lens.md');
  assert.match(
    fragment,
    /\{\{AGENT:acceptance-reviewer\}\}[\s\S]{0,200}<!-- spawn-site:review-acceptance-lens\/acceptance-review -->/,
  );
  assert.equal(
    (fragment.match(/<!-- spawn-site:review-acceptance-lens\/acceptance-review -->/g) ?? []).length,
    1,
  );
});
