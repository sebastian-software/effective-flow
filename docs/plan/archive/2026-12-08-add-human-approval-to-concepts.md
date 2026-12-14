# Add human approval to concepts

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** A person approves a concept by reading only its short approval view. The approval is recorded apart from the agent's `Elaborated` status, a changed view voids it, and the foundation tool of package 10 can verify it later on the same machine.

**Decisions:**

- Package 1's helper already handles `kind: concept` with a view-only digest, per-kind receipts and the 40-line budget. This package adds no new serialization, identity scheme or helper.
- Concepts are confirmed only through the local interactive receipt. `verify` refuses a `pullRequest` for `kind: concept`. There is no concept pull-request marker and no forge confirmation.
- A concept approval always binds the local repository ID, the digest of the Git common directory, also when a remote exists. A new repository without `origin` can approve, and adding a remote later keeps the receipt valid.
- `concept` (Phase 6) and `review <concept>` offer confirmation whenever `view` reports `ready`, for a draft or an elaborated concept, also after declining or aborting the deep review. `concept-review` never offers it. Only an interactive top-level run asks or writes.
- `concept` writes the view, `concept-review` checks that view and body agree and updates the view when it deepens the concept. A deepened view therefore needs a new approval.
- The concept tools may write exactly one receipt outside the checkout on `Approve`. `concept-review` keeps its one-file boundary.
- `plan-approval.md` gains one "Concept approval" section with the read contract for package 10: only `approved` admits foundation, `Elaborated` is checked separately, and a consumer never writes a receipt.
- A fresh read-only agent reconstructs the decisions from the 2.0 concept's view as a readability check. Its misses are recorded on the PR, and the concept stays unchanged.

**Non-goals:**

- No forge or cross-machine concept confirmation, no plan approval change, no foundation writer (package 10).
- No change to `plan-review.md` or to the plan branch of `review.md` (package 6 edits nearby).

**Risks:**

- A person can approve an immature draft. Foundation still requires `Elaborated` separately.
- A concept approval is machine-bound. Another machine sees `absent` and must approve again.
- The shared approval ask and its guard pins change. Package 6 changes `review.md` in parallel.

## Requirement

Make a concept easy to approve from a short view and make its confirmation usable by foundation. This is work package 3 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3 and 5. The planning source is concept PR #949 at `28eafcd0`. Package 1 is merged into the integration target as `2e5ce10e` (PR #962) and package 2 as `39054267` (PR #973). This revision binds the plan to the interfaces package 1 delivered, checked at `bf406222`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 3.
**Original outcome:** Make a concept easy to approve from a short view and make its confirmation usable by foundation.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-13 against the merged packages 1 and 2. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), merged as `2e5ce10e`.
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse package 1's helper `src/scripts/plan-approval-core.mjs` and its CLI unchanged except for the two concept rules below. Already delivered and not to be rebuilt: `APPROVAL_KINDS = ['plan', 'concept']`, the view-only concept digest in `approvalDigest`, receipts named `<kind>-<artifactId>.json` under `<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/`, the bilingual `## Approval view` / `## Freigabeansicht` heading, `VIEW_LINE_BUDGET = 40` with the blocker `approval-view-over-budget`, and the decision shape `{ state, kind, repository, artifactId, digest, source, sourceDetail?, blocker? }`.
- Helper rule 1, receipt only: for `kind: concept`, `verify` rejects a `pullRequest` key with `INVALID_INPUT` (`field: pullRequest`), the same way hidden mode does. `receipt-write` already refuses the key through its closed schema.
- Helper rule 2, local identity: for `kind: concept`, `repositoryIdentity` always returns the `local:<digest>` ID of the Git common directory, with or without `hiddenMode` and with or without a remote. Linked worktrees of one repository share that ID. A directory outside a Git repository keeps the existing `REPOSITORY_UNRESOLVED` error. Plan identity is unchanged.
- The offer reuses the `plan-approval.md` "Offer" steps 1 to 4 with `kind: concept`, `artifactDir` the configured `concept.dir`, and no pull-request lookup. Step 5 and the `approve-intent` line do not apply to concepts. The ask block stays one block. Its option descriptions become artifact-neutral, and the plan-only pull-request hint stays in step 5.
- The approval-view structure for concepts lives in `concept-contract.md`. Offer, decision and the consumer read contract live once in `plan-approval.md` under "Concept approval". Package 10 references that section and does not restate it.
- Keep unrelated 1.x behavior and package 6 scope outside this package.

## Affected files

| File                                                                        | Description                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/plan-approval-core.mjs`, `src/scripts/plan-approval.mjs`       | Helper rules 1 and 2 for `kind: concept`; no other change.                                                                                                                                                                                                                                                                                                                          |
| `test/plan-approval-core.test.mjs`                                          | Concept cases: view ready and over budget, receipt write and verify, stale after a view change, `pullRequest` refused, local ID with and without remote, same ID in a linked worktree, hidden mode.                                                                                                                                                                                 |
| `src/shared/concept-contract.md`                                            | "Approval view" section: placement directly after the header fields, bilingual heading, content list (user outcome, boundaries, decisions, risks, expected checks), 40-line budget, no approval state in the file; template gains the section with a bilingual placeholder; pointer to `plan-approval.md` "Concept approval".                                                       |
| `src/shared/plan-approval.md`                                               | "Concept approval" section: offer sites, identity, no forge, the read contract for consumers. Offer sites list gains `concept` Phase 6 and the concept branch of `review <concept>`. Ask option descriptions become artifact-neutral.                                                                                                                                               |
| `src/tools/concept.md`                                                      | Phase 3 writes the view; Phase 4 scorecard criterion for view and body agreement; Phase 6 offer after formatting and before the report; hard scope boundary and the "Scope boundary" scorecard item admit the one receipt; lazy pointer to `plan-approval`; remeasured `contextBudget`.                                                                                             |
| `src/tools/concept-review.md`                                               | Phase 1 drafts a missing view inside the one-file boundary; Phase 2 reports a view and body mismatch as an Important finding; Phase 4 updates the view after deepening; states that it never offers approval and writes no approval into the file; remeasured `contextBudget`.                                                                                                      |
| `src/tools/review.md`                                                       | Concept-file special case only: a new step after `concept-review` returns runs the concept offer, also after the abort option of `concept-review` Phase 1; the concept branch admits the one receipt; its own lazy pointer, because the existing `plan-approval` pointer is bound to plan step 4; remeasured `contextBudget`. Phase 2a, Phase 3 and the plan branch stay untouched. |
| `src/shared/scored-decisions.md`, `test/scored-decisions-contract.test.mjs` | Update the S-PAP row and its pinned line to the artifact-neutral ask.                                                                                                                                                                                                                                                                                                               |
| `test/unattended-planning-contract.test.mjs`                                | Update pinned `plan-approval.md` lines that change.                                                                                                                                                                                                                                                                                                                                 |
| New or extended contract test for concept sources                           | Pins: concept offer only in interactive top-level runs, `concept-review` never offers, the receipt exception wording, the consumer read contract. Each test names the invariant it protects.                                                                                                                                                                                        |
| `docs/adr/human-intent-approval.md`                                         | Record the concept decisions: receipt only, local identity, consumer package 10.                                                                                                                                                                                                                                                                                                    |
| `docs/user-guide/tools-understand.md`, `docs/user-guide/getting-started.md` | Describe concept approval and that it is separate from `Elaborated`.                                                                                                                                                                                                                                                                                                                |

## Implementation details

### Approach

1. Helper. Add helper rules 1 and 2 to `plan-approval-core.mjs`. Test the pair `view` → `receipt-write` → `verify` with the first call's real output, including a concept in a fresh `git init` repository without a remote and a concept whose view changes after approval.
2. Concept contract and writer. Add the "Approval view" section to `concept-contract.md` and the template. `concept` Phase 3 writes the view, and Phase 4 checks that the view covers the user outcome, boundaries, decisions, risks and expected checks of the body and fits the budget.
3. Concept review. `concept-review` Phase 1 drafts a missing view in a legacy concept within its one-file boundary. Phase 2 reports a view that disagrees with the body or misses a material decision as an Important finding. Phase 4 updates the view whenever deepening changes outcome, boundaries, decisions or risks. `concept-review` never runs `view`, `receipt-write` or `verify`.
4. Offer. Add "Concept approval" to `plan-approval.md`, wire `concept` Phase 6 and the `review <concept>` branch to it, and admit exactly the one receipt `<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/concept-<artifactId>.json` on `Approve`. The offer runs whenever `view` reports `ready`, independent of the concept status and of the deep review's outcome. A delegated or non-interactive run never asks and never writes. The run prints the `Intent approval:` line from `verify` and records nothing in the concept file. A rejected or deferred confirmation leaves status and review result unchanged.
5. Read contract for package 10, written in "Concept approval":
   - Call `verify` with `kind: concept`, `artifactDir` the configured `concept.dir`, `file` the concept path, `runtimeRoot` `RUNTIME_STATE_ROOT`. In hidden mode `cwd` is `RUNTIME_STATE_ROOT`, `artifactDir` is `.effective-flow/concept`, and `hiddenMode` is `true`. Never pass `pullRequest`.
   - Only `approved` admits the consumer. `stale` asks for a new approval of the current view, and `absent`, `invalid` and `blocked` stop with the returned blocker.
   - The consumer checks `Elaborated` separately from the status marker. Neither `**Result:** Approved`, nor the status, nor an `Intent approval:` line, nor agent text counts as approval.
   - The consumer never calls `receipt-write`. Checking that proposed founding documents stay within the approved view belongs to package 10.
6. Readability check. Copy the 2.0 concept's approval view (lines 6 to 33 at `bf406222`) into a test fixture and assert `view` with `kind: concept` returns `offer: ready` within 40 lines. Then start one fresh read-only analysis agent with only that view. It lists the decisions it can reconstruct. Compare them with the options marked "(chosen)" in Aspects 1 to 12 and with the package boundaries in the roadmap. Record the comparison and every material decision the view misses in the PR body. Do not edit the concept.
7. Guards and docs. Update the S-PAP row, the pinned test lines, the ADR and the user guides, then remeasure the three `contextBudget` values from the `node build.mjs` report.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), merged as `2e5ce10e` (PR #962).
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Package 10 consumes "Concept approval" in `plan-approval.md` and the helper's concept decision. Its `concept-contract.md` row references that section instead of defining a second contract.
- Package 6 runs in parallel and changes `src/tools/review.md` (Phase 2a and the orientation pointer) and `src/tools/plan-review.md`, both with remeasured `contextBudget`. This package stays out of `plan-review.md` and out of those `review.md` parts. Whichever package merges second rebases onto the integration target, remeasures the `review.md` `contextBudget` from `node build.mjs`, and reruns the affected contract tests.

## Acceptance criteria

- [ ] An `Elaborated` concept without a receipt verifies as `absent`, and a `Draft` concept with a valid receipt verifies as `approved`. Neither result changes the status marker or the review result.
- [ ] After a change to a concept's approval view, the old receipt verifies as `stale`. A change outside the view keeps `approved`.
- [ ] A later session on the same machine gets `approved` from the receipt, in standard and in hidden mode. A `verify` call with `kind: concept` and `pullRequest` fails with `INVALID_INPUT`.
- [ ] A concept in a repository without `origin` can be viewed, approved and verified, and adding a remote afterwards keeps it `approved`.
- [ ] `review <concept>` changes only the one concept file and, on `Approve`, the one receipt under the runtime root. `concept-review` never offers approval.
- [ ] A delegated or non-interactive run of `concept` or `review <concept>` never asks for approval and writes no receipt.
- [ ] A concept without a view blocks the offer with `approval-view-missing`, and one over 40 lines with `approval-view-over-budget`.
- [ ] The PR body records the readability comparison for the 2.0 concept's view, listing each material decision the view misses or stating that none was missed.

## Validation plan

- Unit tests in `test/plan-approval-core.test.mjs` for helper rules 1 and 2 and the concept decision cases. Contract tests pin the concept offer sites, the receipt exception, the never-offer rule of `concept-review` and the read contract.
- Test the helper pair with real output: `view` digest into `receipt-write`, then `verify`, including the common case of a ready view and the no-remote case.
- Intermediate rounds run `pnpm test:workflow-contracts <changed paths>` through the T3 project runtime. At the full-suite point follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Run `pnpm eval <suite> verify` for every suite and record the evidence debt caused by the changed `review.md` and shared sources on the PR, as package 1 did.
- Before this package's PR merges, a maintainer runs the main path end to end with a build of the PR head, following `docs/developer-guide/t3-acceptance-runs.md`: `concept` on a fresh repository without a remote, `Approve`, a view edit, then `review <concept>` and `Approve` again, checking `git status` for the one-file scope. This needs a person to answer the ask, so autopilot leaves it open on the draft PR. No path writes to a forge. Only a criterion that needs the merged state stays open, marked post-merge with its verifier.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Deep plan review on 2026-12-13 against `origin/effective-flow/2.0-integration` at `bf406222`, with packages 1 and 2 merged and package 6 running in parallel. Fifteen findings: eleven incorporated directly, four decided by the user and incorporated. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         4 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         2 |    0 |
| Maintainability |        0 |         2 |    1 |

### Findings

- **Architecture · Critical.** The plan had no approval view, so `view` blocked with `approval-view-missing` and autopilot could not start. Added.
- **Scope · Important.** Approach step 1 described helper work package 1 already delivered. Now it names the delivered interface and limits helper changes to two concept rules.
- **Architecture · Important.** Forge confirmation for concepts was undefined, and the plan-PR marker check rejects concept PRs. Decided: receipt only, and `verify` refuses `pullRequest` for concepts.
- **Architecture · Important.** The offer was placed in `concept-review`, which would ask twice and break package 1's top-level rule. Now `concept` Phase 6 and `review <concept>` offer, and `concept-review` never does.
- **Error cases · Important.** No offer condition and no renewal path were defined. Decided: offer whenever the view is ready, independent of status and deep-review outcome.
- **Error cases · Important.** Without `origin` the helper failed with `REPOSITORY_UNRESOLVED`, which blocks the greenfield case of package 10. Decided: concepts always bind the local repository ID.
- **Architecture · Important.** Nobody wrote the view or kept it in step with the body. Writer, review check and update after deepening added.
- **Architecture · Important.** The read contract for package 10 had no location or rules. Now in `plan-approval.md` "Concept approval", with package 10 referencing it.
- **Scope · Important.** The plan kept the write boundary unchanged while planning a receipt. An explicit one-receipt exception added for `concept` and the concept branch of `review`.
- **Testability · Important.** Bundled and partly wrong criteria ("a review edits one concept file only", "a later reader"). Split into verifiable criteria.
- **Testability · Important.** The readability check named no reader, baseline or record. Decided: a fresh read-only agent, the "(chosen)" options as baseline, and the result recorded on the PR.
- **Maintainability · Important.** Affected files missed the shared fragment, guard rows, pinned tests, ADR, guides and context budgets. Added.
- **Maintainability · Important.** The overlap with package 6 on `review.md` was not named. Overlap, exclusions and the second-merger rule added.
- **Maintainability · Note.** Stale prerequisite link and checkpoint. Linked to `archive/` and recorded the merge commits.
- **Testability · Note.** The validation plan missed targeted contract runs, eval evidence debt and the person-in-the-loop acceptance run. Added.

### Review history (2026-12-13, plan-review)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

#### Findings

- **Scope · Important.** An elaborated concept and human approval answer separate questions. The foundation consumer verifies both.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-13
**Workflow:** `/effective-flow build` under `/effective-flow autopilot` (scored decision mode, no
decision records needed)

### Requirement

A concept carries a short `## Approval view` that a person can approve with the existing local
intent-approval receipt. That approval stays separate from the concept's `Elaborated` status, and
later consumers such as foundation read it through `plan-approval.mjs verify` alone.

### Architecture decisions

- `verify` with `kind: concept` and a `pullRequest` returns `INVALID_INPUT` before any read;
  `receipt-write` and `view` already refuse the key through their closed schemas.
- A concept always binds the local repository ID (digest of the Git common directory), also when
  a remote exists. Plan identity is unchanged.
- The concept offer reuses `plan-approval.md` Offer steps 1–4; the read contract lives once in
  `plan-approval.md` "Concept approval". The view structure lives in `concept-contract.md`.
- Only `concept` Phase 6 and the concept branch of `review` offer; `concept-review` never offers,
  drafts a missing view in Phase 1, flags a mismatch in Phase 2 and updates the view in Phase 4.

### Affected files

- `src/scripts/plan-approval-core.mjs`, `src/scripts/plan-approval.mjs`
- `src/shared/concept-contract.md`, `src/shared/plan-approval.md`, `src/shared/scored-decisions.md`
- `src/tools/concept.md`, `src/tools/concept-review.md`, `src/tools/review.md` (concept branch
  only; Phase 2a, Phase 3 and the plan branch are untouched)
- `test/plan-approval-core.test.mjs`, `test/concept-approval-contract.test.mjs` (new),
  `test/scored-decisions-contract.test.mjs`, `test/unattended-planning-contract.test.mjs`,
  `test/fixtures/concept-approval/2-0-concept-approval-view.md` (new)
- `docs/adr/human-intent-approval.md`, `docs/developer-guide/build-system.md`,
  `docs/user-guide/tools-understand.md`, `docs/user-guide/getting-started.md`

### Implementation details

- The `Not now` option text is artifact-neutral ("Leave the artifact unapproved; approve it
  later"); the pull-request hint moved into Offer step 5. S-PAP reads "Not now; the plan or concept
  stays unapproved and no receipt is written."
- The over-budget blocker text is artifact-neutral: the view must be narrowed, and a plan may be
  split.
- `contextBudget`: `concept` 441, `concept-review` 438, `review` 916.
- Material change against the approved view: none.

### Test results

- Phase 5 full run in CI order: `pnpm agent:check` and `node build.mjs` passed; `pnpm test` ran
  8766 tests with 8658 passing, 107 skipped and 1 failing; `pnpm test:distribution` passed. The one
  failure, `test/effective-flow-state-worktree-path.test.mjs` "path-prepare: file base, existing
  leaf and foreign owner", is pre-existing and environment-dependent: the validation container runs
  as uid 0, which the path-trust check treats as a trusted owner. This change touches neither the
  test nor the path code, and a focused rerun reproduces it.
- The behavioural eval evidence check (`pnpm eval <suite> verify`, five suites) reported no
  integrity blockers; evidence freshness debt is unchanged information.
- Phase 7 targeted after the review incorporation: `pnpm agent:check`, `node build.mjs`,
  `pnpm test:workflow-contracts` over the changed paths (1718 passed) and 13 affected test files
  (450 passed). Five changed paths have no selector mapping and are covered by the direct tests and
  the Phase 5 full run.

### Pending post-merge criteria

None.

## Review findings

**Date:** 2026-12-13
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     9 |
| Open / Not implemented |     2 |

All findings were Notes. The two open Notes are a follow-up to map the new contract test in the
targeted selector for `src/tools/review.md` and an optional rename of the `plan-approval.md`
heading; neither is part of this plan's slice.

**External review report:** `.effective-flow/review/review-report-2026-12-13-add-human-approval-to-concepts.md`
