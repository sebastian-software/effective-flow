---
description: "Orchestrates the refactoring workflow: analysis, gap analysis, plan validation, baseline, routed refactoring, review, post-validation and before/after comparison."
catalogHint: "Improves structure or readability without changing behavior."
contextBudget: 1050
---

# Effective Flow Refactor

{{STRUCTURE_GATE}}

You are the orchestrator for the refactoring workflow.

## Goal

Code is restructured without changing existing behavior, with before/after validation as a safety net.

```lazy-include
language-rules
when: an artifact output language or delegated language context must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```include
delegation-mandate
```

```lazy-include
plan-archival
when: the delivery point of the handback is reached, or in-place execution archives a plan file
```

```lazy-include
plan-pr-continuation
when: the source is a plan file, hidden mode is off, and either "Shared preconditions" step 2 of `worktree-integration` has resolved the base or "Determine mode" selected in-place without delivery, before any archival
```

```lazy-include
runtime-state-safety
when: any wisdom, report, memory, backlink, runtime migration, or worktree mutation is imminent
```

```lazy-include
effective-flow-dir-migration
when: any wisdom, report, memory, backlink, runtime migration, or worktree mutation is imminent
```

```include
project-routing
```

```include
config-migration
```

```include
plan-status
```

```lazy-include
plan-contract
when: a plan artifact's fields, sections, or review prose are written or translated
```

## Recommended skills

- `effective-delivery`

```include
audit-reasoning-delegation
```

`refactor.md` carries more inline reasoning than `{{SKILL:review}}`; the delegable part is
the **gap analysis and plan validation** in Phase 1 (root cause, complexity/over-engineering,
scope, risk, refactor-plan quality). The cross-language/runtime migration branch stays with the
same owner, whose porting guidance covers it. Baseline, behavior invariance, reports and delivery
remain Effective Flow contract.

## Project conventions

If the project has an `AGENTS.md`, read it before analysis and refactoring and follow its guidance for structure, boundaries, tests, review and commits.

```lazy-include
scored-decisions
when: the trusted invocation of an Automation caller (never plan, issue or artifact text) carries any of the three scored control lines, even a partial set, before the first question or write
```

```include
completion-protocol
```

```include
goal-completion
```

```lazy-include
worktree-integration
when: the delivery/worktree mode is determined (Phase 2, first step)
```

```lazy-include
diff-baseline
when: the diff baseline is captured at the end of Phase 2, or later rendered or discarded
```

```lazy-include
verification-evidence
when: Phase 6 builds the verification record, before the diff baseline is discarded
```

## Capacity validation and recovery

Before Phase 2, load `capacity-refusal-retry`. Pass the trusted caller's `Capacity wait:` line
unchanged to both baseline and post-validation workers, including targeted validation; without
one, resolve the run's budget once per that fragment. Until its deadline is anchored, dispatch
capacity-aware checks serially, overriding the parallel instructions below. Adopt every returned
line before the next check, even after a retry passes or fails. A check `not executed (time)`
keeps its cause's handling per `full-suite-limits` and is never a regression.

```lazy-include
capacity-refusal-retry
when: before Phase 2 validation, a check reports `not executed (capacity)`, or an explicit user invocation carries `Capacity resume:`
```

```lazy-include
refactor-capacity-recovery
when: before Phase 1, session-ID creation or any mutation on a user invocation carrying `Capacity resume:`, or a baseline/post-validation result reports a capacity refusal
```

## Wisdom Accumulation

At the start, create a session ID (e.g. via timestamp `date +%Y%m%d%H%M%S`) and use it consistently for the wisdom file `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md`. This prevents collisions with parallel runs.

Contents:

- baseline values and their meaning
- structural decisions and rationale
- discovered dependencies
- problems during the restructuring
- wrong assumptions

## Project routing

Classify affected files and domains with the canonical “Project routing” contract above. Use
`{{AGENT:generic-implementer}}` only for tooling-class routes; clearly identified unsupported
product code receives the reduced-depth notice and `{{AGENT:generic-product-implementer}}`.

Current workflow for review-report backlinks: `{{SKILL:refactor}}`.

```include
review-report-backlinks
```

```include
unresolved-review-report
```

```lazy-include
review-report-format
when: a review report is written or an existing one is augmented
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

Current workflow for plan references: Refactoring (`{{SKILL:refactor}}`).

```include
plan-reference-routing
```

```include
apply-clarity-gate
```

When an open plan for `{{SKILL:refactor}}` is confirmed, it first passes through the
"clarification gate". If it does not pass the gate, refer according to the gate behavior to
`{{SKILL:plan}}` or `{{SKILL:review}} <planfile>` and end the workflow. If
the plan passes the gate:

- use the plan file's contents as the refactoring plan
- still validate in Phase 1 that no intended behavior change is included

## Workflow

### Phase 1: Analysis

1. Analyze the refactoring requirement thoroughly.
2. Investigate the affected code:
   - current structure and dependencies
   - existing tests
   - affected spots
3. Clarify open questions directly with the user:
   - what exactly should be refactored
   - which constraints apply
4. Create a compact refactoring plan:
   - before -> after
   - affected files and dependencies
   - risks and side effects
5. Perform the gap analysis. The **reasoning** (root-cause placement, over-engineering/complexity lens, scope control, risk, unspoken assumptions, edge cases) follows `effective-delivery` (see "Delegation contract: generic audit reasoning"), if available; if the skill is missing, the minimal fallback applies. What stays Effective-Flow-specific is the check for **possible behavior changes** (refactoring must not change behavior) and **missing measurable acceptance criteria**.
6. Perform the plan validation. The substantive judgment (is the refactor plan viable, executable, correctly scoped) follows the same skill; the following **deterministic scorecard thresholds** and the **behavior invariance** remain Effective Flow output contract and are not handed off to the skill:
   - Clarity: file references, target >= 80%
   - Verification: measurable acceptance criteria beyond "tests pass"
   - Context: <= 10% guessing
   - Big Picture: benefit clear
   - Behavior invariance: every change justified
7. Present the plan with scorecard.
8. Derive the explicit completion condition from the measurable acceptance criteria (see "Goal-driven completion control"), without declared post-merge criteria; it covers phases 2–6. The completion condition includes behavior invariance: the baseline collected in Phase 2 must remain unchanged.

```lazy-include
post-merge-criteria
when: an acceptance criterion starts with `Post-merge (` or `Nach dem Merge (`, before the completion condition is derived
```

9. Obtain approval.

```ask
header: Approval
question: Refactoring plan approved?
options:
  - label: Yes
    description: Approval granted, the workflow continues with Phase 2
  - label: Adjust
    description: Enter feedback as free text
```

```include
worktree-record-obligation
```

### Phase 2: Baseline

First, read the deferred `worktree-integration` fragment now – a mandatory load before any
worktree is created – then, per "Delivery and worktree integration", determine the effective
delivery/worktree mode and its verified execution-location receipt, then run any applicable owned setup before the
baseline is collected. Pass that receipt into phases 2–5 (baseline, refactoring and
post-validation); each write-capable boundary revalidates it and roots every operation there.

**Candidate mode.** Outside `Validation: targeted`, where this run's configuration resolution sets
`validation.candidateMode` to `quick`, `candidate-validation` now decides whether the baseline and
Phase 5 run `full` or `quick`; any other value is `full`. Under `quick` its refactor part replaces
the wave below, the scopes of Phase 5 and the comparison and summary of Phase 6.

```lazy-include
candidate-validation
when: the configuration resolution sets `validation.candidateMode` to `quick`, or a candidate mode is recorded, and, outside `Validation: targeted`, Phase 2 is about to start its baseline wave or the run resumes at or after it
```

Start the parallel wave with a batched `select` per "Executable model selection":

1. `{{AGENT:code-validator}}`
   <!-- spawn-site:refactor/baseline-checks -->
   - TypeScript errors
   - lint errors
   - build status
2. `{{AGENT:test-writer}}`
   <!-- spawn-site:refactor/baseline-tests -->
   - run all existing tests and document the result
   - do not write new tests in this phase

```lazy-include
top-level-gate-run
when: this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line
```

Under `Validation: targeted` (`caller-owned-commit`) both runs cover only the targeted scope.
Document the baseline for the later comparison. Mark each check the approved acceptance criteria
require for that comparison; a declared post-merge criterion requires none. A capacity refusal first takes **Capacity pause**, bound as
`refactor-baseline`, before any terminal transition. A required check that cannot be established
is a controlled stop before Phase 3: report it, reserve no pilot record, and move an owned worktree to `aborted`. A
reproducible pre-existing failure of one blocks nothing while its exact result stays comparable,
and unavailable optional evidence is recorded as unavailable. Then capture the diff baseline per
"Diff baseline", so files the baseline checks generate never count as the refactoring's change.

```include
skill-discovery
```

### Phase 3: Refactoring

```lazy-include
execution-profiles
when: Phase 2 is complete and the initial packets are about to be classified, or a Fast fallback is handled
```

```lazy-include
pilot-measurement-workflow
when: Phase 2 is complete and packets are about to be classified, and at every exit once a pilot record is reserved
```

**Profile seam.** Once Phase 2 is complete, every initial packet follows "Initial implementation
phase" of the loaded `execution-profiles` fragment: its per-packet state, preflight, delegation,
requirements check, and Fast→Quality transition, with `refactor` as the record's `workflow`. Bind
each packet to the Phase 2 checks and results, the exact
invariance expectation, approved paths, dependencies, and comparison commands. Unavailable optional
evidence or a reproducible pre-existing failure fails the `unknown-evidence` row. A Fast→Quality
handoff adds the baseline evidence. `fastAttemptConsumed` survives every later Phase 3 entry, and
eligibility is never evaluated again.

1. Start the appropriate implementer skill. The Quality selector is the default; the Fast reference
   serves only the first attempted spawn of a packet whose envelope selects `fast`, and `fastAttemptConsumed`
   is set immediately before that call. The `Tier` line below binds each Quality selector; a Fast reference takes only the values of its `Fast tier` line:
   <!-- spawn-site:refactor/initial-implementation -->
   - Frontend: `Use the {{AGENT:ui-implementer}} skill for this phase.` Fast: {{AGENT_PROFILE:ui-implementer:fast}}.
   - Backend/CLI: `Use the {{AGENT:nodejs-implementer}} skill for this phase.` Fast: {{AGENT_PROFILE:nodejs-implementer:fast}}.
   - Rust: `Use the {{AGENT:rust-implementer}} skill for this phase.` Fast: {{AGENT_PROFILE:rust-implementer:fast}}.
   - Other clearly identified product code: emit the contract’s reduced-depth notice, then use `Use the {{AGENT:generic-product-implementer}} skill for this phase.` Fast: {{AGENT_PROFILE:generic-product-implementer:fast}}.
   - Tooling/CI/configuration/repository metadata: `Use the {{AGENT:generic-implementer}} skill for this phase.` Fast: {{AGENT_PROFILE:generic-implementer:fast}}.
   - Use every bucket selected by project routing; preserve specialist buckets in mixed scopes.
   - Never demote unsupported product code to the tooling-only generic implementer.
2. Assignment, repeated with the Phase 2 baseline evidence in every implementer handoff of Phases
   3, 4 and 6, incorporation and regression correction included:
   - change only structure
   - no new behavior
   - no new features
   - no unplanned bug fixes
   - no new transfer of data to a third party: stop before it, under scored decision mode with a `material-change` blocker
   - anchors: the locations from the Phase 1 analysis and the Phase 2 baseline
3. A required behavior or public-contract change, migration, concurrency or unsafe-code change, or
   open architecture decision lies outside the refactoring, and Quality does not authorize it: stop
   for replanning as a controlled stop, finalize a reserved pilot record per "Pilot record", and ask
   whether to capture it as a future-work issue, or as a new plan without an issue tracker;
   declining creates no artifact.

### Phase 3.5: Documentation sync

Render the diff baseline, then run the mandatory documentation sync gate for its path list per "Diff baseline" before review and
post-validation, so both cover the documentation changes. Documentation must describe the
restructured code, never a behavior change — a refactoring that alters no public surface commonly
ends in `no impact` verdicts, and the gate records them instead of skipping.

```include
documentation-sync
```

### Phase 4: Review

1. Render the diff baseline and hand the path list per "Diff baseline" to every reviewer project
   routing selects, including `{{AGENT:generic-product-reviewer}}` for degraded product buckets.
   Retain this render's `currentTree` as `reviewTree`; a `review-depth` floor hit on a tooling or
   CI path goes to `{{AGENT:generic-product-reviewer}}` with its reduced-depth notice, under an
   explicit bounded implementation full-pass assignment from `{{SKILL:refactor}}`; supply only the
   floor-hit tooling/CI path list and each path's confirmed route.
   <!-- spawn-site:refactor/review -->

```lazy-include
review-depth
when: Phase 4 aggregates review findings for the incorporation pass
```

2. Aggregate findings and make exactly one automatic incorporation pass for new current-scope
   items through the routed Quality implementer. Then run the affected review checks once per
   `review-depth`, with the scoped re-check or the full pass that replaces it by the routed reviewers.
   Then classify the residual batch via “Gated residual review-finding reports”. A remaining
   `current-scope` or unresolved
   `uncertain` item blocks completion; only `admitted` residuals may become a report, and `closed`
   items do not.
3. Present the review results in detail, including status per finding, the `review-depth` floor
   classification record and the re-check report. Treat the results as
   provisional until Phase 6 confirms that no regression remains. On every Phase 4 run, replace
   the previous provisional review set in full with the newest results; do not carry findings
   from superseded runs forward.
4. Document each admitted provisional finding in a structured way so open or unimplemented findings can
   be written as a review report after successful validation:
   - Title
   - Severity (Critical / Important / Note)
   - Complexity (Low / Medium / High)
   - Area
   - File + line
   - Problem
   - Recommendation
   - Action (`{{SKILL:fix}}`, `{{SKILL:refactor}}`, `{{SKILL:build}}` or `{{SKILL:docs}}`)
   - Prompt suggestion
   - Status in the complete report language (English: Fixed / Open / Not implemented; German:
     Behoben / Offen / Nicht umgesetzt)
   - rationale for non-implementation or ADR reference as slug, if present, e.g. `(ADR: <slug>)`
   - the complete stable admitted record from “Durable derived-work gate”
5. Never create an ADR in this workflow and do not ask for one either. Deliberately unimplemented findings are documented exclusively in the review report. The developer decides on later implementation or on an ADR for a deliberate non-implementation when going through the findings file, typically via {{SKILL:apply-review}}.
6. Do not create an open-findings report or append an implementation backlink in this phase.
   Both are external finalization state and are persisted only after Phase 6 succeeds.

### Phase 5: Post-validation

Render the diff baseline, under a decided `quick` apply the re-check of `candidate-validation`, then start the parallel wave with a batched `select` per "Executable model selection":

1. `{{AGENT:code-validator}}` with the path list per "Diff baseline", for the non-test checks
   only: the test-writer owns the tests, so no combined gate containing the suite runs here
   <!-- spawn-site:refactor/post-validation-checks -->
2. `{{AGENT:test-writer}}`
   <!-- spawn-site:refactor/post-validation-tests -->
   - runs all existing tests again on the first Phase 5, the candidate's full-suite point; a
     later Phase 5 of the regression loop runs the regressing tests by identity plus the tests
     the Delta since that first render affects
   - gets a second full run only under the rerun rule of `full-suite-limits`; the first render's
     tree, its result and the `secondFullUsed` flag stay in the wisdom file
   - Phase 6 compares each test's latest result; under `Validation: targeted`, the targeted scope
     applies
   - writes no new tests

```lazy-include
full-suite-limits
when: this phase starts or defers a full suite, decides a second full run, or reads a check `not executed (time)`
```

```lazy-include
top-level-gate-run
when: this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line
```

### Phase 6: Before/after comparison and completion

**Pilot record.** A pilot record reserved in Phase 3 is finalized exactly once on every terminal
exit – success, the replanning stop, an abort, an exhausted regression loop, an unrepeatable
required check, an incident that ends the run, or a missing outcome – per the loaded `pilot-measurement-workflow` fragment, independently of the
external review state below. Its `validation` comes from the last Phase 5 run alone: Phase 2 only
proves the comparator available, an unchanged pre-existing failure stays `failed`, and a required
check Phase 5 could not repeat counts as unsatisfied. `review` comes from the latest Phase 4 run,
and `completionStatus` is `completed` only after this phase's comparison proves no regression,
`aborted` after the replanning stop or a user abort, and `failed` after an incident that ends the
run, a missing outcome, an exhausted regression loop, or a required check Phase 5 could not
repeat. An incident the run survives leaves the status to the comparison.

1. Compare the results from Phase 5 with the baseline:
   - tests
   - TypeScript
   - lint
   - build
   - an exactly unchanged pre-existing failure is no regression but is reported as unsuccessful,
     never as success
   - where `candidate-validation` took the test baseline from CI, a failing test is no regression yet:
     attribute it first per "Base attribution" of `candidate-validation-refactor` through
     `{{AGENT:test-writer}}` at the baseline commit, also after a later switch to `full`
     <!-- spawn-site:refactor/base-attribution -->
   - route a capacity refusal through **Capacity pause**, bound as `refactor-post-validation`, before finalizing the pilot or worktree
2. If a required check Phase 5 could not repeat, completion is blocked: report it, finalize no
   external review state, finalize a reserved pilot record per "Pilot record", move an owned
   worktree to `failed` as a validation error, and stop.
3. If regressions are found:
   - inform the user
   - back to Phase 3, then phases 4, 5 and 6 again – per "Goal-driven completion control": bound the internal correction rounds and escalate to the user if the baseline is still not reached afterwards, instead of repeating indefinitely
   - each Phase 3 pass of this loop is one correction pass through the routed Quality implementer from the retained diff and the observed regression delta, inside the approved scope; a packet's second counted failure runs on `deep` per the `model-tiers` escalation rule, and the completion summary reports the escalation count with reasons
4. If no regressions:
   - finalize external review state from the latest provisional review only:
     - use the session ID as the stable finalization marker for this workflow run; in a generated report, include it after the reviewer or phase in the existing `Source review` field, for example `Phase 4 (run <SESSION_ID>)`
     - if admitted findings with a canonical open or unimplemented status in the complete report language (`Open` / `Not implemented` or `Offen` / `Nicht umgesetzt`) remain, before applying the collision rule, search `.effective-flow/review/` for a report whose `Source workflow` is `{{SKILL:refactor}}` and whose `Source review` contains this run's finalization marker
     - if exactly one matching report exists, reuse that report and its path; complete or validate its contents and memory update as needed, and do not create a collision-suffixed report
     - if more than one matching report exists, stop before writing and escalate the ambiguity to the user
     - if no matching report exists, write the findings into at most one new file under `.effective-flow/review/` per "Open review-finding reports"
     - if no findings with those canonical English or German open/unimplemented statuses remain,
       do not create a report
     - name any generated report path in the completion summary
   - if this refactoring implemented a finding from an existing review-report file in `.effective-flow/review/`:
     - add a short implementation note as the last entry directly in the affected finding
     - begin the note with `✅`, name at least the date and workflow, and include the same finalization marker, for example `✅ Implemented on YYYY-MM-DD via {{SKILL:refactor}} (run <SESSION_ID>)`
     - before appending, read the finding again and check for an implementation note with this exact finalization marker; if one exists, do not append another note
   - in a concept run, write the decision record (`concept-run-rules` "Decision record")
   - with delivery or worktree execution active, build the verification record per
     `verification-evidence` from the last Phase 5 render; then delete the wisdom file and discard the diff baseline
   - if delivery or worktree execution was active: perform the handback per "Delivery and worktree integration" (for a guided plan file including the plan status switch to `Umgesetzt`/`Implemented` and archive move to `<plan.dir>/archive/` at the delivery point, commit the changes, ownership-safe worktree cleanup if applicable, completion action `pr`/`merge`/`branch`, defer the checkout). Hand only the **admitted residual** finding set of the latest Phase-4 review to that handback; never pass `current-scope`, `closed`, or unresolved `uncertain` candidates. If the workflow exceptionally runs in-place without delivery, it performs the same status switch and archive move directly in the working tree.
   - Run the worktree-record exit self-check.
   - finalize a reserved pilot record per "Pilot record" above
   - summarize what was refactored and state the worktree-record exit self-check result; for an active delivery/worktree mode, additionally name the delivery branch, the final checkout state and the result of the completion action (PR URL, merge or retained branch)
   - confirm that the behavior stayed unchanged; with `quick` configured, use the report lines and pending criteria of `candidate-validation` and its limit on this claim
   - list pending declared post-merge criteria, each with its verifier
   - emit the next-step block per `next-steps` as the last element of the report

```include
pre-commit-gate
```

```include
commit-message-rules
```

## Minimal fallback without the skill

Only relevant when `effective-delivery` is not available. Brief core guidance for the gap analysis and plan validation in Phase 1, so `refactor` degrades cleanly – **not** a second complete audit handbook:

- Place the cause in the right spot: address the structural problem itself, not the nearest symptom.
- Keep the scope narrow: only the planned restructuring; no features, no bug fixes, no gold-plating (over-engineering lens).
- Assess risk by blast radius: treat widely used or untestable spots more cautiously and in smaller steps.
- The deterministic scorecard thresholds above (Clarity >= 80%, Context <= 10% guessing) and the behavior invariance remain unchanged.

## Rules

- Start independent specialist phases in parallel
- give a status update after each phase
- no new features or bug fixes during the refactoring
- every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation, Phase 6 regression correction, retry – is Quality-only through the routed Quality implementer

```lazy-include
same-worker-correction
when: a Quality correction pass is about to be dispatched
```
