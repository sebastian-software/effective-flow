# Recheck approved requirement deltas at merge

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Every affected merge proves that the pull request's approved requirement deltas still fit the actual target tip, also when Git merges the text cleanly. A merge is affected when the pull request changes a spec hash or a plan with requirement deltas; other merges keep today's head guard. The merge gate refuses a stale or unapproved spec change, merges only over a route that binds the target base, and local delivery checks the same old tip it moves. This plan is package 8b.

**Decisions:**

- A new merge-gate Phase 4 condition beside condition 12, without a `Merge anyway` override: every plan the pull request changes, active or archived, that carries requirement deltas must be archived, and its `plan-approval verify` with `commit` at the candidate, against that plan's own plan pull request (looked up in any state), must be `approved` with a digest that covers the delta payload. The gate skips unchanged archived plans whose archival commit the target tip already contains.
- Every spec hash change needs a covering approved delta, and every such delta must be realized in the candidate. A failed apply in 8a can leave an archived plan with unrealized deltas. The check uses the candidate contents and ignores the PR body's status line.
- The merge check reuses 8a's spec comparison against the exact target tip and candidate commit. This checks `Base:` and unused IDs at the same target tip the merge uses.
- A forge route counts as qualified when the forge enforces an up-to-date head: on GitHub required checks with the strict policy, from an active ruleset (`strict_required_status_checks_policy`) or classic branch protection (`required_status_checks.strict`), as a new output field of the existing `pr-required-policy-read`; on Forgejo exactly one protection rule matching the base with `block_on_outdated_branch: true`. The rebase merge method is unqualified for affected pull requests. The gate merges with the head guard.
- A head that does not contain the target tip takes the existing `BEHIND`/Phase-2 base-merge path; an unqualified or unreadable route hands back the validated pull request with `unqualified-merge-route` without merging.
- Local delivery runs the check before each `local-merge --apply` against that call's expected old tip, and on the base-moved merge-commit path at the new merge commit; a lost compare-and-swap there still stops unchanged.
- iterate and deliver rerun the check before each push or handoff; the merge-conflict resolver never resolves a spec conflict by judgment and routes it to stale-delta repair.
- In hidden mode the condition holds without a helper call; 8c replays after merge.

**Non-goals:**

- No delta format, approval binding or archival apply (8a).
- No hidden-mode pending storage or replay (8c).
- No CI recipe of our own; GitHub repositories without required checks have no qualified forge route.
- No protection against merges through the forge web interface; they are documented as outside the guarantee.

**Risks:**

- A ruleset read can misjudge a route; an unqualified or unreadable route hands back instead of merging.
- New Phase 4 text costs prompt lines; it sits behind a lazy pointer into 8a's `requirement-deltas` fragment.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is the merge-time part of work package 8 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. The 2026-12-14 plan review split package 8 into 8a ([delta format and apply](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)), 8b (this plan) and 8c (hidden-mode replay). Use the feature workflow because this changes public merge behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Split out of package 8 on 2026-12-14 and reconciled with merged package 8a. Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- The current forge merge binds the head only (`--match-head-commit` in `src/scripts/remote-tracker-github-core.mjs`); the target base is bound by the qualified route plus the head-contains-tip check, never by a second merge API.
- Each plan's approval is verified against its own plan pull request, found by a new `pr-list` mode that matches the plan marker in any state; a missing or ambiguous plan PR is `blocked`. Receipt-only verification is not used, so any machine can run the gate.
- The merge gate stays the only consumer of `pr-merge-completion`; the new condition is evaluated in its Phase 4 batch at the same verified head as conditions 1 to 12.
- Reuse 8a's `compareSpecSets` with the combined approved deltas and package 7's `capability-specs canonical` at the pinned target and candidate OIDs. The comparison already checks `Base:` and unused IDs. The `precheck` command fetches the plan's base branch independently, and the `verify` command takes one plan from a checkout. The merge check composes their shared logic with commit-bound plan inputs.
- The candidate commit is the verified head on the forge route (it contains the target tip, so merge and squash give its tree), and `targetOid` (fast-forward) or `mergeOid` (merge commit) in local delivery. `git merge-tree --write-tree` is not used: its tree is no commit `canonical` can read, and the real candidate already exists.
- The target tip is the `origin/<baseRef>` that the Phase 4 batch's ancestry fetch produced after `pr-status-read`. The same commit serves the head-contains-tip check, the precheck and the report; a later forge-side move is left to the strict policy.
- `merge-check` runs rooted in `RUNTIME_STATE_ROOT`. It reads plans and specs from Git objects and delegates forge evidence reads to `plan-approval verify` with `runtimeRoot`. In hidden mode, where `verify` refuses `commit`, the condition holds without a helper call and the report says so (8c).
- The contract extends 8a's `src/shared/requirement-deltas.md`; merge-gate and deliver carry only lazy pointers.

## Affected files

| File                                                                                        | Description                                                                                                                  |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegated-run.md`, `src/tools/merge-gate.md`                         | New Phase 4 condition, hand-back on an unqualified route, report lines.                                                      |
| `src/scripts/requirement-deltas.mjs`, `src/scripts/requirement-deltas-core.mjs`             | `merge-check` CLI and core: commit-bound plans, approval per plan, exact spec comparison.                                    |
| `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs` | Route qualification read: strict up-to-date policy (ruleset and classic protection), `block_on_outdated_branch`.             |
| `src/scripts/remote-tracker-core.mjs`, `src/shared/remote-tracker-operations.md`            | `pr-required-policy-read` dispatch and new strictness field; Forgejo no longer `unavailable`; `pr-list` mode by plan marker. |
| `src/shared/deliver-local-merge.md`, `src/scripts/delivery-selection-core.mjs`              | Delta check before each `--apply` against its expected old tip and at the base-moved merge commit.                           |
| `src/tools/iterate.md`, `src/tools/deliver.md`                                              | Recheck before push or handoff (lazy pointer).                                                                               |
| `src/agents/merge-conflict-resolver.md`                                                     | Spec conflicts are reported for stale-delta repair, never resolved.                                                          |
| `src/shared/requirement-deltas.md`                                                          | Merge-time contract section.                                                                                                 |
| `contextBudget` lines of the touched `src/tools/*.md`                                       | Updated from the `node build.mjs` report.                                                                                    |
| `docs/adr/`                                                                                 | ADR "Merging requirement deltas in the delivery branch" (concept ADR candidate).                                             |
| `test/requirement-deltas-core.test.mjs`, remote-tracker and delivery-selection tests        | Merge check, route qualification, CAS-bound check, evidence bound to one (head, target tip) pair.                            |

## Implementation details

### Approach

1. **Merge check.** `requirement-deltas merge-check` takes the head, the target tip and the candidate commit. It enumerates every plan the head changes against the merge base, active or archived, reusing `plan-closeout-check`'s merge-base diff, and skips plans whose archival commit the target tip contains if their archived contents match. A plan with a requirement-deltas section that is not archived fails. For each remaining archived plan, read the plan blob at the candidate commit, look up its own plan pull request using the original top-level plan path and run `plan-approval verify` with `commit` at the candidate and the archived path. Collect the approved deltas, reject overlapping IDs and compare the canonical spec sets at the pinned target tip and candidate once. Require `exact: true`, including for archived plans whose delta application was blocked. Return the affected IDs and repair for uncovered, diverged or unrealized changes.
2. **Phase 4 condition.** The merge gate runs the check at its verified head and the batch's target tip. The condition applies only to affected pull requests. Any failure is an unmet condition with its code and repair path and has no `Merge anyway`. The pull request body is not read.
3. **Route qualification.** Add the strict up-to-date policy of active rulesets and classic branch protection as a new output field of `pr-required-policy-read`, keeping its current fields; read Forgejo's protection rules and require exactly one rule matching the base with `block_on_outdated_branch: true`. Qualified: the forge enforces it and the merge method is not `rebase` (GitHub's rebase replays only non-merge commits, so the merged tree can differ from the checked head). Only affected pull requests require a qualified route. A head that does not contain the target tip takes the existing `BEHIND`/Phase-2 base-merge path, on Forgejo too. An unqualified, ambiguous or unreadable policy hands back with the validated state and `unqualified-merge-route`.
4. **Local delivery.** `deliver-local-merge` runs the merge check before each `local-merge --apply` against that call's `expectedOid` and candidate. The base-moved merge-commit path reruns it with the new first parent at `mergeOid`. A `BASE_CAS_LOST` on that path stops unchanged, as today.
5. **Rechecks.** iterate reruns the check at each round end before push and hand-back; deliver reruns it before the PR handoff (forge route) and before each `--apply` (local route). The check is read-only and needs no stored state. The merge gate already rereads head and base in each round.
6. **Conflicts.** The merge-conflict resolver lists a conflicted spec file as unresolvable and names stale-delta repair (rebase the delta, renew approval).
7. **ADR.** Write "Merging requirement deltas in the delivery branch" with the route and recheck decisions.

### Edge cases

- Two pull requests change different scenarios of one requirement and Git merges both cleanly: the second fails the merge check because 8a's comparison finds that its `Base:` no longer matches the pinned target.
- Independent requirements in two pull requests both stay mergeable.
- The target moves after validation while the head stays unchanged: old evidence never completes a merge; the strict policy refuses and the gate rechecks at the new tip.
- A changed plan with deltas fails if it stays unarchived. An archived plan whose approved delta is still unrealized also fails, even when the candidate changes no spec hashes.
- A pull request carries deltas from several plans: each unproven plan's approval is checked against its own plan PR; overlapping IDs among unproven plans fail as contradictory.
- An integration or sync pull request carries plans already checked at an earlier merge: unchanged archived plans whose archival commit the target contains are skipped, so chained same-ID deltas across branches stay mergeable.
- A pull request without spec or delta changes is unaffected: no route qualification, today's head guard.
- `delivery.mergeMethod: rebase` on an affected pull request: unqualified, hand back.
- A forge whose rules cannot be read, or a Forgejo base matched by several rules: unqualified, hand back.
- Hidden mode: the condition holds without a helper call and the report says so.

### Dependencies and handoff

- Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md).
- Start from `origin/effective-flow/2.0-integration` at or after 8a (PR #1039, `e03dfb68`). Keep the Phase 4 batch and condition 12, `BASE_CAS_LOST` in `delivery-selection-core.mjs`, and `pr-required-policy-read` as integration points.
- 8c's merge-gate replay runs after this plan's condition passed and the merge completed.

## Acceptance criteria

- [ ] Temporary Git history: a clean Git merge of changes to different scenarios of the same requirement makes the second pull request fail `merge-check`; changes to independent requirements both pass (`test/requirement-deltas-core.test.mjs`).
- [ ] A spec hash change without a covering approved delta, an archived plan whose approval does not verify at the head, an unarchived changed plan with deltas, and a plan without a findable plan PR each fail the merge check with their own code; a plan approved on its own plan PR passes from any machine, and a plan already contained in the target is skipped.
- [ ] An archived, approved plan with an unrealized delta fails even if the spec hashes are unchanged. The comparison uses the supplied target tip even when the plan's named base ref has moved. The working tree may hold a different plan blob from the candidate.
- [ ] A target move after validation with an unchanged head cannot complete the merge with the old evidence: a unit test shows Phase-4 evidence bound to one (head, target tip) pair is not reused after the tip changes, and the end-to-end run shows the forge refusing.
- [ ] Route qualification reports qualified for a GitHub ruleset or classic protection with required checks and strict up-to-date policy and for exactly one matching Forgejo rule with `block_on_outdated_branch`, and unqualified otherwise, including the rebase merge method; an unaffected pull request needs no qualified route; a head behind the tip takes the Phase-2 base-merge path; an unqualified route hands back without merging (remote-tracker tests plus the end-to-end run).
- [ ] Local delivery runs the check before each `--apply` against its expected old tip and reruns it at the base-moved merge commit; a lost compare-and-swap on that path stops unchanged.
- [ ] The merge-conflict resolver never resolves a conflicted spec file.

## Validation plan

- Unit tests with temporary Git history: concurrent same-ID and different-ID changes, moving base, clean merges, unarchived plan with deltas, base-moved merge commit and lost compare-and-swap.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change (`merge-gate`, `iterate`).
- Before the PR merges, run the merge gate end to end with a build of the PR head against a forge test repository with a qualifying ruleset and one without, following `docs/developer-guide/t3-acceptance-runs.md`. In the qualifying repository, validate, push to the target, then run Phase 5: the forge refuses, nothing merges, and the gate re-evaluates. Record the result on the PR.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.
- Merges through the forge web interface stay outside the guarantee and are documented as such.
- The `git merge-tree` minimum-Git risk is not added by this plan; `merge-proof-local` already carries it.

## Plan review

**Result:** Approved

### Summary

Deep review (plan-review, 2026-12-14) against the code on `origin/effective-flow/2.0-integration` and the uncommitted 8a revision. Eleven findings incorporated directly; five decided with the user.

Follow-up against merged 8a (PR #1039): its comparison checks base preconditions at pinned commits and exposes unrealized deltas through `exact`. The updated approval view and Approach 1 reflect both points.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    2 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    3 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

- **Security · Important.** `plan-approval verify` named no approval source; forge evidence counts only on the plan's own marker pull request, so a multi-plan or non-plan delivery PR could never pass. Decided: verify each plan against its own plan PR, looked up in any state (Architecture decisions, Approach 1).
- **Architecture · Important.** The `merge-tree --write-tree` recomputation yields a tree that `capability-specs canonical` cannot read, and is redundant once the head contains the tip. Incorporated: spec set read at the actual candidate commit (Architecture decisions, Approach 1).
- **Architecture · Important.** The plan left the `Base:` precondition implicit. Incorporated: 8a's comparison checks it against the pinned target tip (Approach 1).
- **Scope · Important.** "Affected merge" was undefined, so route qualification could gate every merge. Decided: only PRs that change a spec hash or a plan with deltas are affected (Intent, Approach 2–3).
- **Error cases · Important.** A stale head would have been reported as `unqualified-merge-route` instead of taking the existing `BEHIND` base-merge path. Incorporated (Approach 3).
- **Error cases · Important.** "A lost compare-and-swap reruns it" contradicted the existing stop rule. Incorporated: check before each `--apply` and at the base-moved merge commit; a lost compare-and-swap stops unchanged (Approach 4, acceptance criterion 5).
- **Security · Important.** Changed plans with deltas must be archived and their deltas realized. Incorporated after the 8a merge: use the comparison's `exact` result for archived plans and refuse unarchived plans. The PR-body status line is informational (Approach 1–2).
- **Scope · Important.** Integration and sync PRs with chained same-ID deltas across plans would always be refused. Decided: skip unchanged archived plans whose archival commit the target contains (Approach 1, edge cases).
- **Architecture · Note.** GitHub qualification named rulesets only; affected files missed `remote-tracker-core.mjs` and `remote-tracker-operations.md`. Incorporated.
- **Error cases · Note.** The source of the target tip was unstated. Incorporated (Architecture decisions).
- **Testability · Note.** The target-move criterion had no test. Incorporated: unit test plus end-to-end step.
- **Maintainability · Note.** "Since the last check" had no stored state. Incorporated: recheck before each push or handoff, stateless (Approach 5).
- **Maintainability · Note.** `contextBudget` updates and the `iterate` eval suite were missing. Incorporated.
- **Error cases · Note.** Hidden mode and the execution root were unstated. Incorporated (Architecture decisions).
- **Scope · Note.** The Forgejo route and the no-CI non-goal were underspecified. Incorporated: exactly one matching rule; non-goal is GitHub-specific.
- **Architecture · Note.** The rebase merge method can yield a tree other than the head's. Decided: `rebase` is unqualified for affected PRs (Approach 3).

### Review history (2026-12-14, plan)

Result at that time: Approved

#### Summary

Split out of package 8's plan review on 2026-12-14, which judged this scope and fixed its decisions. No separate deep review of this file yet.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Architecture · Important.** "Qualified merge route" was not operational. Decided: read the forge's branch rules, hand back otherwise (Approach 3).
- **Security · Important.** Merge checks were framed as consistency only. Incorporated: re-verify approval at the candidate head; uncovered spec changes block (Approach 1–2).
- **Error cases · Note.** Clean-merge recomputation named no mechanism. Incorporated: `git merge-tree --write-tree` (Approach 1).

## Open points

- No open points.
