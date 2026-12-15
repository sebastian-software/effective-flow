# Recheck approved requirement deltas at merge

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Every affected merge proves that the pull request's approved requirement deltas still fit the actual target tip, also when Git merges the text cleanly. The merge gate refuses a stale or unapproved spec change, merges only over a route that binds the target base, and local delivery checks the same old tip it moves. This plan is package 8b.

**Decisions:**

- A new merge-gate Phase 4 condition beside condition 12: for every archived plan in the pull request, `plan-approval verify` with `commit` at the candidate head must be `approved` with a digest that covers the delta payload.
- A pull request that changes any spec hash without a plan covering it, or that carries a `Requirement deltas: blocked` line, is refused.
- The expected outcome is recomputed with `git merge-tree --write-tree <target tip> <head>`: its spec set must equal the target spec set plus the approved deltas.
- A forge route counts as qualified when the forge enforces an up-to-date head: on GitHub an active ruleset with required checks and the strict up-to-date policy (extending the existing rules read), on Forgejo `block_on_outdated_branch`. The gate also checks that the head contains the target tip and merges with the head guard.
- An unqualified route hands back the validated pull request and the blocker without merging.
- Local delivery reuses the expected-old-tip `update-ref` (`BASE_CAS_LOST`) and runs the delta check against the same old OID.
- iterate and deliver recheck after a changed head or base; the merge-conflict resolver never resolves a spec conflict by judgment and routes it to stale-delta repair.

**Non-goals:**

- No delta format, approval binding or archival apply (8a).
- No hidden-mode pending storage or replay (8c).
- No CI recipe of our own; repositories without CI have no qualified forge route.
- No protection against merges through the forge web interface; they are documented as outside the guarantee.

**Risks:**

- A ruleset read can misjudge a route; an unqualified or unreadable route hands back instead of merging.
- `git merge-tree --write-tree` needs a minimum Git version; an older Git hands back with that reason.
- New Phase 4 text costs prompt lines; it sits behind a lazy pointer into 8a's `requirement-deltas` fragment.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is the merge-time part of work package 8 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. The 2026-12-14 plan review split package 8 into 8a ([delta format and apply](2026-12-08-enforce-approved-requirement-deltas-through-merge.md)), 8b (this plan) and 8c ([hidden-mode replay](2026-12-14-replay-hidden-mode-requirement-deltas-after-merge.md)) and fixed the decisions above. Use the feature workflow because this changes public merge behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, split out of package 8 on 2026-12-14. Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- The current forge merge binds the head only (`--match-head-commit` in `src/scripts/remote-tracker-github-core.mjs`); the target base is bound by the qualified route plus the head-contains-tip check, never by a second merge API.
- The merge gate stays the only consumer of `pr-merge-completion`; the new condition is evaluated in its Phase 4 batch at the same verified head as conditions 1 to 12.
- Spec comparison reuses 8a's `requirement-deltas verify` and package 7's `capability-specs canonical` with `oid`; no second parser.
- The contract extends 8a's `src/shared/requirement-deltas.md`; merge-gate and deliver carry only lazy pointers.

## Affected files

| File                                                                                        | Description                                                                                         |
| ------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegated-run.md`, `src/tools/merge-gate.md`                         | New Phase 4 condition, hand-back on an unqualified route, report lines.                             |
| `src/scripts/requirement-deltas-core.mjs`                                                   | `merge-check`: approval per archived plan at the head, uncovered hash changes, merge-tree spec set. |
| `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs` | Route qualification read: strict up-to-date policy, `block_on_outdated_branch`.                     |
| `src/shared/deliver-local-merge.md`, `src/scripts/delivery-selection-core.mjs`              | Delta check against the expected old tip of the `update-ref` transaction.                           |
| `src/tools/iterate.md`, `src/tools/deliver.md`                                              | Recheck after a changed head or base (lazy pointer).                                                |
| `src/agents/merge-conflict-resolver.md`                                                     | Spec conflicts are reported for stale-delta repair, never resolved.                                 |
| `src/shared/requirement-deltas.md`                                                          | Merge-time contract section.                                                                        |
| `docs/adr/`                                                                                 | ADR "Merging requirement deltas in the delivery branch" (concept ADR candidate).                    |
| `test/requirement-deltas-core.test.mjs`, remote-tracker and delivery-selection tests        | Merge check, route qualification, CAS-bound check.                                                  |

## Implementation details

### Approach

1. **Merge check.** `requirement-deltas merge-check` takes the head and target tip. For each plan archived in the head's diff against the merge base it runs `plan-approval verify` with `commit` at the head. It lists spec hash changes no approved delta covers and compares the spec set of `git merge-tree --write-tree <target tip> <head>` with the target spec set plus the approved deltas.
2. **Phase 4 condition.** The merge gate runs the check at its verified head and target tip. Any failure is an unmet condition with its code and repair path; a `Requirement deltas: blocked` line in the pull request body is one.
3. **Route qualification.** Extend the GitHub rules read to the strict up-to-date policy of active rulesets and branch protection; read Forgejo's `block_on_outdated_branch`. Qualified: the forge enforces it and the head contains the target tip. Otherwise the gate hands back with the validated state and `unqualified-merge-route`.
4. **Local delivery.** `deliver-local-merge` runs the merge check against the old OID of its expected-old-tip `update-ref`; a lost compare-and-swap (`BASE_CAS_LOST`) reruns it.
5. **Rechecks.** iterate and deliver rerun the check when the head or base changed since the last check; the merge gate already rereads both in each round.
6. **Conflicts.** The merge-conflict resolver lists a conflicted spec file as unresolvable and names stale-delta repair (rebase the delta, renew approval).
7. **ADR.** Write "Merging requirement deltas in the delivery branch" with the route and recheck decisions.

### Edge cases

- Two pull requests change different scenarios of one requirement and Git merges both cleanly: the second fails the merge check because its `Base:` no longer matches the target.
- Independent requirements in two pull requests both stay mergeable.
- The target moves after validation while the head stays unchanged: old evidence never completes a merge; the gate rechecks at the new tip.
- A pull request carries deltas from several plans: each plan's approval is checked; overlapping IDs across plans fail as contradictory.
- A forge whose rules cannot be read: unqualified, hand back.

### Dependencies and handoff

- Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md)
- Verify on the integration target before starting: 8a's delta record, payload v1, `requirement-deltas verify` and the blocked line; the merge gate's Phase 4 batch and condition 12; `BASE_CAS_LOST` in `delivery-selection-core.mjs`.
- 8c's merge-gate replay runs after this plan's condition passed and the merge completed.

## Acceptance criteria

- [ ] Temporary Git history: a clean Git merge of changes to different scenarios of the same requirement makes the second pull request fail `merge-check`; changes to independent requirements both pass (`test/requirement-deltas-core.test.mjs`).
- [ ] A spec hash change without a covering approved delta, an archived plan whose approval does not verify at the head, and a `Requirement deltas: blocked` line each fail the merge check with their own code.
- [ ] A target move after validation with an unchanged head cannot complete the merge with the old evidence.
- [ ] Route qualification reports qualified for a GitHub ruleset with required checks and strict up-to-date policy and for Forgejo `block_on_outdated_branch`, and unqualified otherwise; an unqualified route hands back without merging (remote-tracker tests plus the end-to-end run).
- [ ] Local delivery runs the check against the expected old tip; a lost compare-and-swap reruns it.
- [ ] The merge-conflict resolver never resolves a conflicted spec file.

## Validation plan

- Unit tests with temporary Git history: concurrent same-ID and different-ID changes, moving base, clean merges, lost compare-and-swap.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change (`merge-gate`).
- Before the PR merges, run the merge gate end to end with a build of the PR head against a forge test repository with a qualifying ruleset and one without, following `docs/developer-guide/t3-acceptance-runs.md`. Record the result on the PR.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.
- Merges through the forge web interface stay outside the guarantee and are documented as such.

## Plan review

**Result:** Approved

### Summary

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

### Findings

- **Architecture · Important.** "Qualified merge route" was not operational. Decided: read the forge's branch rules, hand back otherwise (Approach 3).
- **Security · Important.** Merge checks were framed as consistency only. Incorporated: re-verify approval at the candidate head; uncovered spec changes block (Approach 1–2).
- **Error cases · Note.** Clean-merge recomputation named no mechanism. Incorporated: `git merge-tree --write-tree` (Approach 1).

## Open points

- No open points.
