# Enforce approved requirement deltas through merge

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is work package 8 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                          | Description                                                                               |
| --------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/shared/plan-archival.md`, `src/shared/build-run-contract.md`                             | Make successful archive and exact delta application a precondition for affected delivery. |
| `src/tools/iterate.md`, `src/tools/deliver.md`, `src/shared/merge-gate-delegated-run.md`      | Enforce the same condition after PR edits and before merge.                               |
| `src/shared/autopilot-hidden-mode.md` on develop, `src/shared/documentation-sync-contract.md` | Persist pending local deltas and keep normative writes on the approved path.              |
| `src/scripts/plan-lint-core.mjs`, the approval, spec helpers from packages 1, 7               | Parse deltas, bind scenarios in approval, and verify base and applied result.             |

## Implementation details

### Approach

1. Define add, modify, remove and rename payloads. Add requires an unused ID; other operations require the approved canonical base hash. Renames retain the ID and check the whole requirement. Reject repeated or contradictory operations, or a difference between the approved payload and the actual spec patch. Extend the package 1 approval path to check the delta precondition against a verified target before offering human approval. A stale or inaccessible target blocks the offer with a repair path.
2. Preflight before any write, apply code, archive and approved specs as one delivery candidate, and stop affected delivery on archival or spec staging failure. Use the approved delta path when a normally planless tool discovers a normative change. Existing behavior repair within the current spec can report an explicit absence of normative changes.
3. Check the target tip and candidate together for every affected merge. Recompute the exact expected outcome against the actual target tip, including clean Git merges. Tie evidence to the exact candidate and base; use an expected-old-tip ref transaction for local delivery. For a forge, qualify a protected merge check or merge queue that validates the candidate against the actual target state used for the merge. The current head-only merge guard does not bind the target base. Qualify each enabled route during implementation using the target-move fixture. Record unsupported routes and check that the pilot uses a qualified route. On an unqualified forge route, hand back the validated draft and the blocker without merging. Recheck any changed head or base. Cover iterate and direct delivery handoffs.
4. Keep hidden deltas and delivery evidence in guarded local storage. Verify against the proven delivered base and replay once after confirmed merge. If the merge or local precondition cannot be verified, keep the state pending with a repair path. Rebase and reapprove any stale delta before delivery.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] A clean Git merge of changes to different scenarios of the same requirement detects the stale second delta. Independent requirements remain mergeable.
- [ ] A failed archive or missing/altered delta blocks delivery. A post-delivery scope change blocks until approved and revalidated.
- [ ] A stale or unreadable target prevents the approval offer. A target move after validation with an unchanged PR head cannot complete using old evidence. Hidden replay is idempotent and a rejected PR leaves the local spec unchanged.

## Validation plan

- Use temporary Git history with concurrent same-ID and different-ID changes, moving base, clean conflicts, archive refusal, iterate edits and hidden retry.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it.
- Before this package's PR merges, run its main workflow path end to end with a build of the PR head on real artifacts, following `docs/developer-guide/t3-acceptance-runs.md` where T3 Code is involved, and record the result on the PR. Paths that write to a forge use a test repository. Only a criterion that needs the merged state stays open, marked post-merge with its verifier.
- Where the output of one helper is the input of another, test the pair with the first helper's real output, including its most common case, not only with a hand-written fixture.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Architecture · Important.** The existing forge merge command binds the head. Final validation also needs the actual target tip, so the plan requires a qualified merge route.

### Independent review

- **Architecture.** Check delta freshness before approval and qualify the exact target-tip protection before enabling remote merge. The plan incorporates this finding.

## Open points

- No open points.
