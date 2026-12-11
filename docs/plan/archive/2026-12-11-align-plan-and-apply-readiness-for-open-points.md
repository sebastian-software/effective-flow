# Align plan and apply readiness for open points

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #935

## Requirement

Make `plan` and `apply` agree on whether a plan has unresolved decisions that prevent implementation. On `origin/develop` at `3b833f8e`, plan creation directs deferred decisions into `Open points` and completion considers only a narrower blocking count. The apply clarity gate rejects every positive `plan-lint.openPoints` count. This mismatch can send the user into an apply run that immediately stops.

## Outcome checkpoint

**Primary source:** [sebastian-software/effective-flow#935](https://github.com/sebastian-software/effective-flow/issues/935), open at planning time.
**Original outcome:** Match the open-point readiness verdict in both workflows and keep deliberately deferred follow-up visible in the plan.
**Last evaluated attempt:** The workflow fix passed the regression checks and behavioral acceptance.
**No-progress count:** 0.
**Cumulative approach:** The final lint count now governs readiness and publication. File-mode planning and review preserve qualifying deferrals in assumptions.
**Continuation decision:** None.

## Architecture decisions

- Use the final lint count for the open-point part of readiness. A positive count blocks and zero clears that check. Apply still checks the plan's implementation status and clarity criteria. A plan review result of `Revision required` independently blocks the ready recommendation from `plan`.
- Use the existing assumptions section for decisions deliberately deferred until after implementation or a live test. Record when to revisit them. Keep answered decisions in the relevant plan section if they explain the implementation. Drop redundant question text.
- Preserve the parser, empty markers, legacy English heading support, and apply gate behavior. There is no plan migration or new marker.

## Affected files

| File                                    | Description                                                                                                    |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `src/tools/plan.md`                     | Align creation, validation, final report, and next-step selection with lint.                                   |
| `src/shared/planning-batch.md`          | Distinguish answered, explicitly deferred, and still-blocking decisions in file-mode planning.                 |
| `src/tools/plan-review.md`              | Preserve explicit post-implementation deferrals through file-mode normalization, decisions, and completion.    |
| `src/shared/next-steps.md`              | Give the open-points recommendation precedence over plan-aware execution choices.                              |
| `src/shared/plan-publication.md`        | Use the same end state before offering publication in an interactive plan run.                                 |
| `test/plan-lint.test.mjs`               | Extend existing section-count coverage with paired English and German inputs.                                  |
| `test/planning-batch-contract.test.mjs` | Align the source assertions with the final-count rule and retain pending-marker and critical-finding coverage. |

## Implementation details

### Approach

1. Recheck the plan phases, batch callers, next-step rows, and apply clarity gate on the implementation base. In plan creation, route explicit post-implementation decisions to the assumptions section. Keep unresolved preconditions under `Open points`. Preserve the German equivalents.
2. Apply the same rule to the file-mode batch and both entry points to file-mode plan review. Keep an explicitly deferred post-implementation decision with its re-entry note in the assumptions section during review normalization, the decision round, and completion. A bare “Decide later” leaves the prerequisite open. Remove resolved entries from `Open points`, preserving material decisions in the relevant section. Keep unanswered implementation questions and critical or unattended blockers in that section. Preserve pending-marker handling and issue-comment mode semantics.
3. Use the successful final `plan-lint` result for the completion report, next-step choice, and interactive publication gate, whether deep review was declined or completed. Route any positive count or a `Revision required` verdict to clarification before plan-aware execution selection and suppress the interactive offer to publish a draft. A lint failure follows the existing stop path. Keep the existing caller-consent path outside this change.
4. Add paired lint cases that differ only in which section holds the decision. Update the existing Phase 5 and Phase 7 contract assertions and retain coverage for unresolved critical findings and pending markers. Verify the cross-workflow result in a focused manual acceptance run against the built skill. Capture the final plan section, lint count, next-step recommendation, publication offer or its absence, and apply clarity verdict before implementation starts.

## Acceptance criteria

- [x] With all other clarity checks satisfied, a deliberate post-live-test decision from a real plan run survives the embedded and standalone deep reviews with its re-entry note in the assumptions section. Final lint reports zero open points, `plan` can offer `apply`, and the apply clarity gate passes.
- [x] A pre-implementation decision stays under `Open points`. For a positive final count, including an existing entry previously described as non-blocking, the completion report selects clarification and the apply clarity gate blocks. Verify after a completed or declined deep review that the report omits readiness, execution, and draft publication offers even when plan-aware selection would otherwise lead toward implementation.
- [x] The authored instructions route answered decisions out of `Open points` and preserve critical and unattended blockers. The paired section-count fixtures and the cross-workflow acceptance exercise cover English and German.

## Validation plan

- Through the assigned T3 runner, run `pnpm test test/plan-lint.test.mjs test/planning-batch-contract.test.mjs`. Verify zero for the assumptions-only case, a positive count for the blocking case, and the final-count and critical-finding invariants.
- Run the repository's distribution-source checks in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, and `pnpm test:distribution`. Check the build's context budgets for the workflows that include the changed instructions.
- Run the behavioral acceptance cases in fresh sessions with the candidate skill, using complete criteria and no unrelated clarity failures. For the guard regression, use an otherwise-ready revision fixture with the old non-blocking entry retained in `Open points` at final lint. Observe the prior mismatch on the baseline and the clarification verdict from both workflows on the candidate. Keep `delivery.completion` set to `pr` for the publication assertion and stop before any actual publish or implementation. Run `pnpm eval next-steps verify --mode report` to identify any freshness debt from the shared instructions and handle it according to the test and release policy.

## Assumptions and open points

- A live-test decision qualifies for deferral only if implementation and its acceptance criteria are already determinate. A later date alone does not remove a prerequisite.
- A focused manual run is sufficient for the issue's behavioral proof. The paired parser test provides repeatable coverage without expanding the eval instrument.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Architecture (Important). File-mode review could move deferred decisions back into `Open points`. Covered normalization, decision handling, and completion in both review entry points and constrained batch changes to local plans.
- Error cases (Important). A plan-aware recommendation or draft-publication offer could bypass the open-points result. Made the final readiness decision authoritative for both paths.
- Testability (Important). The existing planning-batch contract assertions encode the old rule. Added their update and verification to the plan.
- Testability (Important). A true prerequisite alone would miss the original mismatch. Added a positive-count case with an ostensibly non-blocking entry and required the valid deferral to survive deep review.
- Architecture (Note). Distinguished the plan's implementation status from the plan review verdict in the readiness rules.

## Test results

- The new readiness assertion failed on the baseline as intended. All 113 focused tests passed on the candidate, including the updated unattended question inventory.
- Formatting, all three CI test shards, the build, and the offline distribution checks passed. The shards reported 8,281 passed and 98 skipped. The earlier unsharded local run reached its time limit.
- The English and German live fixtures kept a post-test choice in assumptions through both review routes. Lint reported zero and the apply clarity gate passed. The prerequisite controls kept one open point and blocked apply.
- With both a declined and a completed deep review, the retained positive-count fixture recommended review or plan and blocked apply. Rechecking the same artifacts with `delivery.completion: pr` confirmed that the end-state gate withheld publication before remote discovery. The approved zero-count control reached the availability checks and stopped before remote discovery.
- The `next-steps` evidence report found no integrity blockers and reported existing stale or missing recordings.

## Open points

- No open points.
