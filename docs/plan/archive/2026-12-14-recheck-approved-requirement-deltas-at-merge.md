# Recheck approved requirement deltas at merge

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Ship approved requirement deltas with the code that implements them. For every affected merge, verify the approved deltas against the exact target tip and candidate, including clean Git merges. A change to a spec hash, a retirement record or a plan carrying deltas on either side is affected. Forge merges also need a safe route whenever a System-State layer is present.

**Decisions:**

- Merge-gate Phase 4 gains a condition beside condition 12 without a `Merge anyway` override. Diff the pinned commits and check active and archived plan blobs on both sides. Unchanged archived plans already proven in the target can be skipped. Deleted delta plans, dropped delta sections, active/archive collisions and missing archives block.
- Reuse 8a's strict delta preconditions at the pinned target and its exact comparison at the candidate. A previously unproven plan must meet its `Base:` and ID preconditions even if the target already contains its result. Uncovered or unrealized changes, unauthorized retirement edits, new structural failures and incomplete spec reads block. All reads resolve the same original Git objects.
- Forge merges require forge-only approval. Match each candidate plan's exact approval digest to a uniquely verified plan PR from the same repository, including after republication. Local merges also accept an exact local approval receipt.
- A forge PR with a System-State layer or a requirement-delta change merges automatically only on a server route that atomically binds the checked head and target and preserves the candidate tree. Up-to-date protection cannot bind an exact target. The current routes hand back such PRs with `unqualified-merge-route`. If the checked pair and its possible forward target commits lack a System-State layer and the pair is unaffected, retain the existing merge path. An incomplete absence check cannot grant that path. Rebase stays unqualified for the guarded route.
- A confirmed behind head enters round-bounded Phase-2 base repair on either forge, including Forgejo PRs with green checks. After an uncertain merge outcome, confirm the PR is still unmerged before base repair.
- Both `deliver local-merge` and direct worktree completion, including `delivery.returnBranch`, check the exact candidate before an update that atomically binds the old target tip. A lost compare-and-swap leaves the target unchanged.
- `iterate` and `deliver` recheck before push or handoff. The conflict resolver sends spec conflicts to stale-delta repair. Hidden-mode replay belongs to 8c.

**Non-goals:**

- No changes to the delta format, approval digest or archival apply (8a).
- No new forge merge API, CI recipe or protection for merges through the forge web interface.
- No hidden-mode pending storage or replay (8c).

**Risks:**

- Without a route that can enforce both commit IDs, a forge PR into a project with System-State requires handback even when its checked pair is unaffected.
- Keep the new Phase-4 contract behind a lazy pointer to limit prompt growth.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is the merge-time part of work package 8 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. The 2026-12-14 plan review split package 8 into 8a ([delta format and apply](2026-12-08-enforce-approved-requirement-deltas-through-merge.md)), 8b (this plan) and 8c (hidden-mode replay). Use the feature workflow because this changes public merge behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Split out of package 8 on 2026-12-14 and reconciled with merged package 8a. Prerequisite packages: [8a](2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](2026-12-08-record-attributable-plan-intent-approval.md), [7](2026-12-08-define-stable-capability-specs-and-structural-validation.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Phase 4 uses the same verified PR head as conditions 1 to 12 and fixes the target tip from its ancestry fetch. The evidence binds that pair. The current forge merge sends an expected head, and up-to-date protection cannot compare the target to an exact OID. Even a target advance that stays in the head's ancestry invalidates evidence for the old pair, and can turn an unaffected pair into a delta-bearing change. Automatic merge on existing adapters requires proof that no System-State layer exists at either pinned commit or any possible forward target in the checked head.
- Reuse `deltaPreconditions` from 8a with `allowRealized: false`, then `compareSpecSets` at the pinned target and candidate. Read both spec sets once via `capability-specs canonical` with `oid`. Reuse commit-bound readers and use the same Git object-resolution boundary for ancestry, plan diff and blobs, the approval evidence commits and spec trees. Disable replacements and reject grafts or equivalent state that could change the ancestry proof.
- The candidate is the verified forge head when it contains the target and the merge method preserves its tree. Local delivery uses the exact fast-forward or merge commit that will land. Use the actual local merge target, including `delivery.returnBranch`, as the source of the expected old OID.
- `merge-check` runs from `RUNTIME_STATE_ROOT`. It reads plan and spec contents from Git objects. Forge approval uses the existing module-only `forgeOnly` verification and never relies on a local receipt. Local delivery may verify a matching receipt without a forge read and may also use verified forge evidence when available. Both routes require the digest of the candidate's archived plan.
- Extend `src/shared/requirement-deltas.md` and load its merge-time procedure through lazy pointers. In hidden mode the condition reports that checking is deferred to 8c and does not call the helper.

## Affected files

| File                                                                                                                 | Description                                                                    |
| -------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/shared/merge-gate-delegated-run.md`, `src/tools/merge-gate.md`                                                  | Phase 4 condition, bounded base repair and Phase 5 route check.                |
| `src/scripts/requirement-deltas.mjs`, `src/scripts/requirement-deltas-core.mjs`                                      | `merge-check` CLI and core, approval per plan and strict spec comparison.      |
| `src/scripts/pr-delivery-git-core.mjs`, `src/scripts/plan-approval-core.mjs`, `src/scripts/system-state-core.mjs`    | Reuse or extend pinned Git reads under consistent object resolution.           |
| `src/scripts/remote-tracker-core.mjs`, `src/shared/remote-tracker-operations.md`                                     | Bounded all-state lookup by plan marker and route qualification.               |
| `src/shared/deliver-local-merge.md`, `src/scripts/delivery-selection-core.mjs`, `src/shared/worktree-integration.md` | Check and compare-and-swap both local merge routes.                            |
| `src/tools/iterate.md`, `src/tools/deliver.md`                                                                       | Recheck before push or handoff.                                                |
| `src/agents/merge-conflict-resolver.md`, `src/shared/requirement-deltas.md`                                          | Route spec conflicts to stale-delta repair and define the merge-time contract. |
| Touched tool `contextBudget` lines                                                                                   | Update from the `node build.mjs` report.                                       |
| `docs/adr/`                                                                                                          | ADR "Merging requirement deltas in the delivery branch".                       |
| `test/requirement-deltas-core.test.mjs`, remote-tracker and delivery-selection tests                                 | Pinned comparison, approval matching, route enforcement and local CAS.         |

## Implementation details

### Approach

1. **Merge check.** Diff the pinned target and candidate trees directly using the low-level Git listing, with plan-only changes, renames and deletions included. Inspect both active and archived plan blobs on both sides, paired by plan ID. Refuse deleted delta plans, a dropped delta section, an active/archive collision or a changed delta plan lacking its archive. Skip an unchanged archive only when the target contains its archival commit. Verify the remaining archived plan digests, gather the approved deltas and reject duplicate IDs. Run strict preconditions at the target, require `exact: true` for the candidate, and reject introduced structural diagnostics and incomplete spec reads. Compare retirement records too. Only an approved `remove` may add its retirement record in the requirement's original file, and existing retirement records must remain in place. Report inherited diagnostics and give each blocking result its code, affected IDs where available, and repair path.
2. **Approval lookup.** For a forge merge, enumerate plan-marker PRs in all states under a read bound. Require the exact original path and the same repository. Use `plan-approval verify` at the candidate commit with the archived path and the `forgeOnly` module option. A PR is eligible only when its attributable evidence proves the exact candidate digest from a commit of that PR. Ignore an older PR proven to cover another revision. Return `blocked` when there is no eligible PR, several eligible PRs, or a read fails before uniqueness can be established. Preserve Forgejo's existing approver-login restriction. For a local merge, accept verification of that exact digest by a local receipt or independently verified forge evidence. Keep Git reads bound to the candidate even when the working tree carries another version of the plan.
3. **Forge gate.** Phase 4 records the evidence for the head and target pair. Phase 5 may consume affected evidence only with a merge route that guarantees an atomic match for both OIDs and preserves the candidate tree. Branch policies and a fresh pre-merge read provide diagnostics and do not supply that guarantee. Existing adapters therefore hand back affected PRs and PRs with System-State in the pinned or candidate ancestry range, including when the initial pair is unaffected. Prove absence using bounded, pinned layout reads and hand back if those reads are incomplete. A future Forgejo route also needs evidence that its server honors the head guard. A confirmed ancestry failure returns to Phase 2 under the existing round limit even with green checks. After a Phase-5 error, a fresh read must confirm that the PR remains unmerged and the head is behind before starting repair. No `Merge anyway` override applies.
4. **Local delivery.** Run the same check before each `local-merge --apply` against that call's `expectedOid` and candidate. The base-moved merge commit uses its new first parent as the expected OID. Direct worktree completion also prepares a fast-forward or merge candidate from the resolved target, validates it and applies it with an expected-old-tip compare-and-swap on the actual branch. Reuse existing checkout, index alignment, ref safety and conflict handling where applicable. Keep the delivery branch and report the repair when a check or compare-and-swap fails.
5. **Rechecks.** `iterate` reruns the check at each round end before push and handback. `deliver` reruns it before the PR handoff and each local apply. Rechecking uses no stored merge evidence across rounds. The PR body's `Requirement deltas:` status lines remain informational.
6. **Conflicts.** Treat a conflicted spec file as unresolvable and route it to stale-delta repair: rebase the delta and renew approval.
7. **ADR.** Write "Merging requirement deltas in the delivery branch" with the route and recheck decisions.

### Edge cases

- A clean Git merge of changes to different scenarios of the same requirement can still fail because its `Base:` hash is stale. Independent requirement IDs can pass after rechecking against the new target.
- A previously unproven delta fails strict preconditions when the target already contains an identical `add`, `modify`, `rename` or `remove` result but its original preconditions no longer hold.
- A target advance to a commit already in the head's history leaves the head up to date. If a candidate reverts a spec edit, the initial pair can compare equal while the advanced target makes the merge affected. The presence of System-State forces handback on current adapters before any merge call. A qualified route rejects the old OID pair.
- An archived plan can carry an unrealized delta when apply failed. It fails the check even if the candidate changes no spec hashes.
- Independent approvals are checked per plan. Unchanged archives whose archival commit is in the target are skipped, so a sync can carry previously proven deltas without reapplying them. Overlapping IDs among unproven plans fail.
- A closed plan PR for an earlier revision can coexist with a republished PR. Only uniquely attributable evidence for the candidate digest qualifies.
- Rebase stays unqualified for affected forge PRs. Hidden mode reports that 8c owns replay.

### Dependencies and handoff

- Prerequisite packages: [8a](2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [1](2026-12-08-record-attributable-plan-intent-approval.md), [7](2026-12-08-define-stable-capability-specs-and-structural-validation.md).
- Start from `origin/effective-flow/2.0-integration` at or after 8a (PR #1039, `e03dfb68`). Keep the Phase 4 batch and condition 12 and reuse the expected-old-tip mechanics from `delivery-selection-core.mjs`. Preserve the existing `pr-required-policy-read` behavior for consumers that need branch-policy diagnostics.
- 8c's merge-gate replay runs after this plan's condition passed and the merge completed.

## Acceptance criteria

- [ ] A clean Git merge with stale `Base:` fails. Independent IDs pass. A previously unproven delta fails if its target preconditions no longer hold, including an identical existing `add`.
- [ ] An archived, approved plan with an unrealized delta, a spec change without a covering approved delta, a deleted delta plan, a dropped delta section and an active/archive collision each fail. An unchanged archive already proven in the target is skipped.
- [ ] A replacement ref cannot change ancestry, plan approval or specs. The comparison uses the supplied target tip even if the plan's named base ref moves, and the approval uses the candidate blob even if the working tree has a different plan version.
- [ ] An unauthorized retirement-only edit, an introduced structural diagnostic and a spec read truncated at its bound each fail.
- [ ] A closed old plan PR and a republished PR select the unique same-repository proof for the current digest. Ambiguous, unreadable, wrong-repository or missing proof blocks. A receipt-only approval fails on the forge route and passes locally for the exact archived digest.
- [ ] A target advance to a commit already in the checked head's history cannot merge on old evidence. Include a spec edit reverted at the head so the initial pair is unaffected. The current GitHub and Forgejo routes hand back without a merge call wherever the pinned range contains System-State, including under strict branch protection. Preserve a control with no System-State in the range. Test a qualified executor double that rejects either a new head or a new target OID. No real forge route can be enabled without corresponding server evidence, including Forgejo head-change refusal.
- [ ] A clean Forgejo PR with green checks and a confirmed behind head enters round-bounded base repair. After a Phase-5 error, a merged or unreadable PR cannot enter that repair.
- [ ] Both local merge routes check the exact candidate against their expected old tip, including base-moved retries and the direct `delivery.returnBranch` case. A lost compare-and-swap leaves the target unchanged and keeps the delivery branch.
- [ ] The merge-conflict resolver never resolves a conflicted spec file.

## Validation plan

- Use temporary Git histories and forge doubles for the commit-pair, object, approval and CAS cases above, including the target advance that leaves the head up to date.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change (`merge-gate`, `iterate`).
- Before the PR merges, run the merge gate end to end using the PR head against a test repository with strict up-to-date protection. Show that the affected PR is handed back under the existing forge route with its target unchanged. Exercise an unaffected repository without System-State as a control. Follow `docs/developer-guide/t3-acceptance-runs.md` and record results on the PR. A later real route qualification requires a server-side acceptance run covering both moved-head and moved-target refusal.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.
- Merges through the forge web interface stay outside the guarantee and are documented as such.
- The `git merge-tree` minimum-Git risk is not added by this plan; `merge-proof-local` already carries it.

## Build completion

The merge-time check binds the approved deltas to the original Git objects of the target and
candidate commits. It pins the plan directory and forge identity for the whole comparison, checks
possible forward targets for System-State or delta-plan changes, and guards both local
compare-and-swap paths. The [merge decision](../../adr/merging-requirement-deltas-in-the-delivery-branch.md)
records the handback and recovery rules.

The local candidate passed format, build and distribution checks and the final targeted
contract run (2,412 passed, 74 skipped). The full suite before that run recorded 9,187 passes,
98 skips and three failures. Two test expectations or fixtures were corrected. The unchanged
process-runner test passed on the targeted rerun, as did both corrected tests. The final targeted
run included the original-object layout read, committed plan-directory and multi-plan forge
identity checks, and the local and forge commit-pair race regressions.

Implementation review identified the forward-target and pinned-input gaps, the unbound iterate
mode and uncertain local-update cases. The review corrections cover all of these paths, including
the original-object layout read used by the conflict resolver. The revised intent approval digest
was `d30217f52e00`.

Pending before merge: run the live forge handback and unaffected control described in the
validation plan and record the results on the PR. The `merge-gate` and `iterate` report-mode
verifiers passed integrity checks and reported missing or stale behavioral evidence. No new
behavioral recording or real forge qualification was completed in this build.

## Plan review

**Result:** Approved

### Summary

Deep review of the pushed 8b plan (`0764acb5`) against merged 8a (`e03dfb68`). Four corrections were incorporated directly. Six design decisions were resolved and incorporated. No implementation-blocking points remained after the plan review. Implementation review then found the target-advance case for an initially unaffected pair. The owner confirmed that repositories with System-State require the atomic route even for such pairs. The approval view and acceptance criteria now include that boundary.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         3 |    0 |
| Security        |        1 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Architecture · Critical.** Up-to-date protection leaves a race when the target advances within the head's history. Require an atomic check of the exact target OID and hand back affected PRs where it is unavailable.
- **Security · Critical.** Forgejo branch protection does not prove that the server honors the head guard. Require proof of both server-side checks for any Forgejo qualification.
- **Scope · Important.** Direct worktree completion could bypass the local delivery check. Apply the same candidate and expected-target check to both local merge paths.
- **Security · Important.** Default approval verification can select a local receipt even with a PR supplied. Require forge-only evidence on the forge route and allow an exact receipt on the local route.
- **Error cases · Important.** A plan may be republished while an older PR has the same marker. Select the unique same-repository PR that proves the candidate revision's digest.
- **Architecture · Important.** A candidate-only read and closeout filtering lose deleted plans, dropped delta sections and plan-only changes. Read both pinned trees and handle those cases and active/archive collisions.
- **Security · Important.** Different replacement-object handling can make readers disagree about a pinned commit. Apply consistent object resolution throughout.
- **Architecture · Important.** The 8a comparator can accept already-realized deltas at the target. For every unproven plan, apply strict preconditions before comparison.
- **Architecture · Important.** Exact live-requirement comparison omits retirement-only edits, incomplete reads and separate structural diagnostics. Add explicit checks and regression cases.
- **Error cases · Important.** Forgejo lacks a behind state for clean green PRs. A confirmed ancestry failure now enters round-bounded repair, and an uncertain merge first requires a fresh unmerged status.

### Review history (2026-12-14, plan-review)

Result at that time: Approved

#### Summary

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

#### Findings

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
