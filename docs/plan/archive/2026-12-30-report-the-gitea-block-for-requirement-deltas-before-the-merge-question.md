# Report the Gitea block for requirement deltas before the merge question

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1134

## Approval view

**Intent:** On Gitea, `merge-gate` learns in Phase 0 that a pull request carries affected requirement
deltas, so it runs as `report` and names the manual merge instead of asking for a merge permission
it cannot use.

**Affected requirement IDs:** none. No capability spec states this behavior.

**Non-goals:**

- Allowing Gitea merges with approved deltas on weaker evidence. That changes a deliberate guarantee
  and needs its own issue.
- An early check for Hidden Mode deltas on Gitea.
- Any change to condition 13's authority, the squash precheck, the merge itself or GitHub.

**Decisions:**

- `forge-squash-eligibility` answers `unsupported` with `affected-deltas-unqualified-provider`, the
  reason the later precheck already uses.
- The early check reads the archived delta plans with the same code as the precheck. It answers only
  on positive proof; everything else keeps today's result.
- It runs before the "no System-State", merge-method and server-version answers, so none of them
  hides the block. With deltas, an unreadable version therefore gives `report` instead of today's
  question.
- The Phase 0 line says that the delivery stays unverified after a manual merge, and gives no squash
  advice for this reason.
- When a pull request on Gitea carries delta plans, every `merge-gate` report names the provider
  block as the cause of the blocked merge and offers no plan approval as a way to merge. A refused
  push or base sync still names its approval repair.

**Risks:**

- Phase 0 on Gitea fetches the pull request head, up to the existing 60-second fetch limit.
- The edits make recorded `merge-gate` and `iterate` eval evidence stale.

## Requirement

On Gitea, no verified merge route exists for approved requirement deltas, because Gitea supplies no
historical proof of the merge target. That limit is deliberate. Today the user learns about it only
at condition 13: Phase 0 answers `qualified`, the user grants `Merge`, and the whole delegated run
ends in `affected-deltas-unqualified-provider`. The report also lists `plan-approval-missing`,
although an approval could not unblock the merge.

The gate should detect the block in Phase 0 and use the fallback that already exists there: run as
`report`, pose no completion question and name the manual merge.

The recommended workflow is Feature: the user-visible behavior of the gate changes, and no existing
contract is violated today.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` issue #1134, open, read on 2026-12-30.
**Original outcome:** The five acceptance criteria of the issue. GitHub behavior, the authority of
condition 13 and the missing verified Gitea route for approved deltas stay unchanged.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Fresh baseline. One read-only check in the existing eligibility operation,
plus prompt text, documentation and tests.
**Continuation decision:** None.

## Architecture decisions

- **Extend `forge-squash-eligibility`; add no operation and no input field.** Phase 0 already calls it
  and already handles `unsupported`. `test/merge-gate-helper-calls-contract.test.mjs` pins the call,
  which stays as it is.
- **Reuse the precheck's plan reading.** `squashHeadPlans` in `requirement-deltas-merge-core.mjs`
  already lists the archived delta plans between the merge base and the head. A second parser could
  disagree with condition 13.
- **Answer only on positive proof.** Only a well-formed archived delta plan at the head yields the
  new reason. An unarchived, deleted, colliding or malformed plan, a `plan.dir` mismatch, an
  unreadable head and any thrown error leave the previous answer in place.
- **Ignore plans the target already holds, in any version.** After a squash-merged parent pull
  request, reading from the merge base still shows the parent's plan, although the target tip already
  contains it. The precheck does not answer that case with the provider block, and the pull request
  can still become mergeable. The cost is a miss when a pull request edits an already archived delta
  plan; condition 13 still blocks it.
- **Limit the reporting rule to `merge-gate`.** `iterate` and `deliver` use the same fragment for their
  recheck before a push. There a missing approval is a real blocker with a real repair, on Gitea too.
  The same holds when such a stop happens inside a gate run.
- **Check before the `absent`, merge-method and version answers.** With no System-State at the target, a pull
  request that introduces it together with deltas is blocked at condition 13 too. With another merge
  method, today's advice to set `delivery.mergeMethod: squash` would lead straight to this block.
- **Select by adapter, not by name.** The check runs only for the adapter without historical target
  proof (`forge.schema === 2`), the same test the precheck uses.

## Affected files

| File                                                            | Description                                                                                                                           |
| --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/requirement-deltas-merge-core.mjs`                 | Export a read-only function that returns the affected archived delta plans of a head against a target tip, built on `squashHeadPlans` |
| `src/scripts/requirement-deltas-forge-squash-core.mjs`          | Call it in `eligibility`; update the comment above the function, which says it computes no deltas                                     |
| `src/scripts/requirement-deltas.mjs`                            | Add the new reason to the usage header of `forge-squash-eligibility`                                                                  |
| `src/tools/merge-gate.md`                                       | Phase 0 step 3: add the reason-specific text to the degrade line; adjust `contextBudget` only if the built file needs it              |
| `src/shared/requirement-deltas.md`                              | "Forge merge gate" and "Qualified forge squash": reporting rule for `merge-gate` on Gitea                                             |
| `src/shared/merge-gate-delegated-run.md`                        | Phase 6 item for condition 13: the same reporting rule                                                                                |
| `docs/adr/merging-requirement-deltas-in-the-delivery-branch.md` | Update the paragraph on `forge-squash-eligibility`                                                                                    |
| `docs/user-guide/tools-deliver.md`                              | Update the paragraph on the `report` fallback, which says nothing changes without System-State                                        |
| `test/requirement-deltas-forge-squash-gitea.test.mjs`           | Eligibility cases with real delta plans                                                                                               |
| `test/workflow-contracts.test.mjs`                              | Contract tests for the Phase 0 text and the reporting rule                                                                            |

## Implementation details

### Approach

1. **Plan reading.** In `requirement-deltas-merge-core.mjs`, export a function that takes the
   checkout, the target tip, the head and the plan directory. It pins the runner as `mergeCheck` does
   (`originalObjectRunner`, `strictCommitReads`), verifies the plan directory at the target tip and
   at the head with `assertPinnedPlanDirectory`, calls `squashHeadPlans` and drops every plan whose
   archive path exists at the target tip in any version. It returns the remaining `plans` and reads
   no approval.
2. **Eligibility.** In `eligibility`, keep the whole pull request read instead of only its target.
   After System-State at the tip is proven `present` or `absent`, and before the `absent` answer, run
   the check when all of these hold: the adapter has schema 2, the layout is not hidden and the
   object format is `sha1`.
   - Take the plan directory from `config.values['plan.dir']`, or `docs/plan` when it is unset.
   - Continue only when the head passes `isForgeOid` and the plan directory passes `validPath`. The
     adapter returns the head unvalidated, and `git.require` passes it to `git fetch` as an argument.
   - Fetch the head with the existing `git.require(tip, head)`.
   - Return `unsupported` with `affected-deltas-unqualified-provider` when at least one plan remains.
   - Catch every error of this block, its fetch included, and continue with the existing order of
     answers. It must never turn into `ELIGIBILITY_UNPROVEN`.
3. **Phase 0 text.** Extend the `unsupported` sentence in `merge-gate.md` step 3: for
   `affected-deltas-unqualified-provider`, the line also says that this forge has no verified merge
   route for requirement deltas and that their delivery stays unverified after the manual merge.
   It does not suggest `delivery.mergeMethod: squash` for this reason. The rest of the degrade,
   including `no-merge` for the delegated run, already applies.
4. **Reporting rule.** State it once in `requirement-deltas.md` and refer to it from the Phase 6
   item. It applies to every `merge-gate` report on provider `forgejo`, from Phase 2 repair and loop
   exit as well as from condition 13, when the precheck answers `affected-deltas-unqualified-provider`
   or the merge-time check returns non-empty `plans`. `affected: true` alone does not trigger it:
   every failure sets that field, an unreadable target included. With empty or missing `plans`, code,
   failures and repair are reported as today. When the rule applies:
   - The provider block, `affected-deltas-unqualified-provider`, is the reported reason why the merge
     is blocked.
   - Every `delta-approval-mismatch` failure is left out of that reason with its repair, whatever its
     blocker, also when it is the top-level `code` and `repair`. `plan-approval-missing` is one of
     these blockers.
   - Where a missing or mismatched approval stopped a push or base sync of this run, a delegated
     `iterate` round included, the report keeps that failure and its repair as the reason for that
     stop. It says that the approval unblocks only the branch update, not the merge.
   - Content failures, such as an unrealized or stale delta, stay with the helper's repair text
     verbatim, even where that text mentions renewing an approval.
   - Name the rule as an exception where the fragment demands the opposite today: "Report the
     supplied code, failures and repair", "Include any blocking check's own code and repair" and "A
     failed affected-delta check requires its stated repair before any merge". The same goes for the
     two sentences that hand back or report a route refusal as `unqualified-merge-route`, here and in
     the Phase 6 item. That reason stays for every other case, and the sentence that
     `test/workflow-contracts.test.mjs` pins stays in place.
   - The rule changes only the report. Which pushes and base syncs are allowed stays unchanged, and
     so do the sentence that a missing approval requires its repair before a base sync and
     "Publication recheck".
5. **Documentation.** Update the ADR paragraph, the user guide and the two code comments: the new
   reason, that it is answered regardless of System-State at the target, and that an inconclusive
   check changes nothing. State the reason as Gitea-only, outside the sentence that extends the
   fallback to GitHub.
6. **Tests** as listed in the validation plan.

### Edge cases

- **A new head adds deltas after Phase 0:** condition 13 blocks as today.
- **A new head removes the deltas after Phase 0:** the run stays `report`; a new gate run asks again.
- **Plan-only pull request with an unarchived delta plan:** no early answer; condition 13 decides.
- **Pull request from a fork:** if the head cannot be fetched by object ID, no early answer.
- **One valid and one malformed delta plan:** the valid one is enough for the early answer. The
  precheck decides the same way.
- **Old Gitea or unreadable version:** with affected deltas the new reason is returned first, because
  the block does not depend on the version. Without deltas the version answers stay as they are.
- **Hidden Mode on Gitea:** unchanged. Its deltas are in no commit, so this check cannot see them.
- **Configured `mergeGate.completion: merge`:** the existing degrade already covers it.
- **`mergeGate.completion: report` or `no-merge`:** eligibility is not called; the reporting rule
  still applies at condition 13.

## Acceptance criteria

- [ ] On Gitea, for a head with a well-formed archived delta plan the target lacks,
      `forge-squash-eligibility` returns `unsupported` with `affected-deltas-unqualified-provider`.
      This holds in each of these cases: System-State present or absent at the target,
      `delivery.mergeMethod` set to `squash` or `merge`, a second malformed delta plan at the head, a
      Gitea version below 1.16, and an unreadable version.
- [ ] For that reason, the Phase 0 text resolves `report`, poses no completion question, names the
      manual merge and says that the requirement delivery stays unverified afterwards.
- [ ] On Gitea without delta plans, every existing eligibility test passes unchanged.
- [ ] On GitHub, a head with an archived delta plan still returns `qualified`, and eligibility does
      not read that head.
- [ ] Eligibility gives the same answer as without the check in each of these cases: a failed head
      fetch, a head that is no full object ID (which starts no fetch), a `plan.dir` mismatch, a head
      whose only delta plans are malformed or unarchived, and a plan the target already holds.
- [ ] On Gitea, the `merge-gate` reporting rule names `affected-deltas-unqualified-provider` as the
      reason for the blocked merge and leaves out every `delta-approval-mismatch` failure and its
      repair there, in Phase 2 as well as at condition 13. It keeps content failures with the helper's
      repair text. It applies only to the precheck's provider block or to non-empty `plans`, never to
      `affected: true` alone.
- [ ] A push or base sync refused for a missing or mismatched approval is still reported with that
      repair, and "Publication recheck" keeps requiring the approval on every provider.
- [ ] The user guide and the ADR name the new `report` cause as Gitea-only and say that it does not
      depend on System-State at the target.
- [ ] Eligibility writes no attempt, state or working-tree file in any of these cases.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- Extend `giteaFixture` with files for the feature commit, so tests use real archived delta plans
  instead of the stubbed `checkForgeSquashIntegration`. The plan-text helper in
  `test/requirement-deltas-core.test.mjs` is local to that file, so the Gitea tests need their own
  plan text.
- Add eligibility cases for each acceptance criterion above. The fixture asserts that no `fetch`
  happens, and the new block would swallow that assertion. The failed-fetch case therefore needs its
  own runner that records the call and returns a failure, and a pull request head set to a valid object
  ID that is missing locally, so that the fetch starts. The case with an invalid head records that no
  fetch was started.
- Run the new positive case against the precheck with the real shared checker as well, and assert
  that both give the same reason. The fixture always injects a stub, so remove
  `checkForgeSquashIntegration` from its `deps` for this case.
- Extend the contract tests "merge gate resolves report before the completion question…" and "no
  forge route delivers affected deltas…" with the new sentences.
- In earlier rounds run `pnpm test:workflow-contracts <paths>` and the Gitea test file; run the full
  CI order at the candidate's full-suite point.
- Run `pnpm eval all verify` and report the evidence that became stale. Recording new evidence is not
  part of this plan.

## Assumptions and open points

- Verified at `origin/develop` commit `6d7cf2ca`: the order of answers in `eligibility`, the block in
  `checkAt`, the plan reading in `mergePlans` and `squashHeadPlans`, and the Phase 0 and Phase 6 text.
- Assumption: `plan-approval-missing` in the reported run came from the separate `merge-check` on the
  forge route. That is the only path in the code that produces it; the original run was not available.
- Assumption: the time for one head fetch in Phase 0 is acceptable, because the gate fetches that head
  later anyway.
- Hidden Mode on Gitea has the same late discovery through `hidden-deltas-unqualified-provider`. The
  issue does not ask for it. Revisit it if a Hidden Mode user reports it.
- The issue's open question about weaker evidence stays undecided here on purpose. Take it up in a
  separate issue if manual merges become a burden.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

- Error cases, Important: the reporting rule also hid an approval repair that still applies when a
  push or base sync was refused. Incorporated: the rule covers only the reason for the blocked merge.
- Scope, Important: the approval view left out that the check precedes the version answers and that
  the Phase 0 text changes. Incorporated in the decisions of the view.
- Maintainability, Note: the rule would have contradicted the two `unqualified-merge-route`
  sentences. Incorporated: both are named as exceptions.
- Maintainability, Note: the ADR and the user guide would have claimed the new reason for GitHub too.
  Incorporated: the text states it as Gitea-only.

### Review history (2026-12-30, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- Error cases, Important: the reporting rule was triggered by `affected: true`, which every failure
  sets, so it could hide a repair that applies. Incorporated: it now needs the provider block or
  non-empty `plans`.
- Scope, Important: the rule covered only condition 13, although Phase 2 reports the same block.
  Incorporated: it covers every `merge-gate` report and changes no permission.
- Testability, Note: the failed-fetch test would not have started a fetch, and the fixture stubs the
  shared checker. Incorporated in the validation plan.
- Maintainability, Note: the risks named `build-context` evidence, but none is recorded.
  Incorporated.

## Open points

- No open points.

## Build completion

**Requirement:** On Gitea, `merge-gate` learns in Phase 0 that a pull request carries requirement
deltas, runs as `report` and names the manual merge.

**Architecture decisions:** Implemented as planned. `affectedHeadPlans` reads the archived delta
plans with the precheck's own code; `forge-squash-eligibility` answers `unsupported` with
`affected-deltas-unqualified-provider` only on positive proof. GitHub, condition 13 and the merge
itself are unchanged.

**Affected files:** the ten files of the plan's table. The `contextBudget` of `merge-gate` rose from
1132 to 1133, because the built file grew by one line.

**Implementation details:**

- The check runs only for the adapter without historical target proof, outside Hidden Mode and with
  `sha1` objects. Every error leaves the earlier answer in place.
- The reporting rule stands once, in "Gitea delta report" in `src/shared/requirement-deltas.md`. The
  other places refer to it.

**Test results:**

- `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` pass on the final state. The
  format check ran with one thread, because the container stopped it for memory otherwise.
- The full suite ran once, before the review corrections, as three shards at the same time in one
  container. 15 test files outside this change failed because the container could start no further
  processes. The same 15 files and all requirement-delta tests then passed on the final state at the
  suite's normal concurrency: 1494 passed, none failed.
- The contract tests of the three changed workflow files pass: 2133 passed, 13 skipped.
- No single full-suite run passed locally. Pull request CI supplies that evidence.
- `pnpm eval all verify` reports no integrity error. Stale scenarios: `merge-gate` 19, `iterate` 8,
  `next-steps` 21, `focus` 15. Without evidence: `merge-gate` 5, `build-context` 10. How many of
  them this change made stale was not measured.

**Pending post-merge criteria:** none.

**Review result:** no open findings and no external review report.

## Review findings

**Date:** 2026-12-30
**Reviewer:** nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     3 |
| Open / Not implemented |     0 |
