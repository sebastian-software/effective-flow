# Replay hidden-mode requirement deltas after merge

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** In hidden mode the capability specs live only on this machine, so approved requirement deltas cannot travel in the pull request. They wait in guarded local storage and are applied exactly once after a confirmed merge, by pull request or locally; a rejected pull request leaves the local specs unchanged. This plan is package 8c.

**Decisions:**

- Save the approved delta and delivery identity in guarded runtime state before exposing a delivery. A failed record write blocks that delivery. Bind the record to the verified PR or local completion result when available.
- The merge gate replays a pull request's pending deltas once after its own successful merge, verified against the proven delivered base.
- Before a hidden merge, the merge gate and the local merge precheck the pending deltas against the local specs; a stale delta stops the merge with its repair path.
- For a PR with pending deltas, automatic merge requires a forge route that atomically guards the checked target branch and head. Otherwise the gate hands back for manual merge and reconciles the delta after verifying the actual target.
- Hidden-mode PRs need a local delivery receipt for automatic merge, including a positive no-delta receipt for a verified delivery without deltas. Without matching evidence the gate hands back for manual review.
- Deliveries without a pull request are confirmed locally: a local merge replays right after it, a kept branch once its head is in the base, in-place work at its commit.
- The merge gate in effective `merge` mode reconciles confirmed bypassed merges in the same repository. In effective `report` mode it reports those records. `cleanup` shows the proposed action and asks before changing records or specs.
- A closed, unmerged pull request suspends its pending deltas. Confirmed `cleanup` removes them from the active queue and keeps the approved snapshot recoverable if the PR reopens or merges.
- A delta that no longer fits the local specs after the merge is never forced in: it stays pending, is reported with a repair path and needs a new plan delta.
- Confirmed repair plans can supersede an explicitly identified stale local record after successful replay. All other overlapping records continue to block.
- Delta IDs, requirement names, spec text and local delta status stay out of commit messages, branch names, PR text, appendices and forge comments.

**Non-goals:**

- No delta format, approval binding or standard-mode apply (8a).
- No standard-mode merge recheck or route qualification (8b); only the hidden-mode precheck against local specs.
- No automatic replay at every tool start.

**Risks:**

- A replay that runs twice would corrupt the local specs; the pending record's key makes replay idempotent.
- Merges outside the merge gate leave deltas pending until someone runs the gate or `cleanup`; both report them.
- An unqualified forge route requires manual merge. A merge to a different target leaves the delta pending for reconciliation.
- A replay interrupted between two spec files has no Git history to fall back on; a journal in the record lets the next run finish it.
- Local storage can be lost with the machine; the plan file still holds the approved deltas for a manual repair.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is the hidden-mode part of work package 8 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. The 2026-12-14 plan review split package 8 into 8a ([delta format and apply](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)), 8b ([merged implementation PR #1042](https://github.com/sebastian-software/effective-flow/pull/1042)) and 8c (this plan). Use the feature workflow because this adds public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** Independent 8c implementation on merged 8a. The local runtime, edit preparation and focused tests passed 60 targeted tests and the scoped format check. The runtime has no workflow callers yet.
**No-progress count:** 0
**Cumulative approach:** Reuse the local hidden runtime on the integration branch containing the 8b squash merge. Wire delivery evidence, CLI, distribution and workflow call sites on that combined tree.
**Continuation decision:** Continue 8c from `origin/effective-flow/2.0-integration` at or after `bf465394`. Re-run local-runtime tests after updating the branch, then exercise the combined workflows.

## Architecture decisions

- Use the integration target established in package 0. Verify that the refreshed base includes 8b's squash merge `44b653bf` before implementation.
- Hidden-mode autopilot archives after the verified push (`src/shared/autopilot-hidden-mode.md`, "Deferred archival"). Record the approved delta at its pre-delivery gate before entering `pr`. The deferred archive move and a failed PR bind cannot undo that record.
- Pending records use the runtime-state guard and write primitives of `runtime-state-guard.mjs`; no new storage mechanism.
- In merged 8a, `precheckDeltas` can read hidden specs, while CLI `apply` and `verify` return `pending`. Keep that behavior for existing callers. Extract the edit preparation shared with standard `apply` and reuse the canonical records and comparison for replay. Read the local before snapshot from the resolved hidden system layout under `RUNTIME_STATE_ROOT`, then compare it with the actual local result after writes. Include the capability index and retirement records where changed, along with structural diagnostics and exact realization. Replay works from the verified stored payload, including any rendering metadata needed from the parsed plan.
- Hidden specs are in no commit, so the forge proves only that and where the pull request merged. The precheck always compares `Base:` hashes with the local spec files.
- For a pull request, confirm the verified repository, PR number, merged head and target branch. A normal descendant head can carry the recorded delivery through `iterate` or conflict repair. A rewritten or unverifiable lineage needs explicit local reconciliation before replay. Check the original delivery against the PR head even when the forge uses squash or rebase.
- Reuse 8b's original-object proof for Git ancestry, including its shallow and graft checks. Resolve and compare the exact commit OIDs before accepting an advanced delivery head or a local target.
- The forge route must enforce the checked target branch in the same mutation as the checked head. A qualified route needs provider-specific proof. A normal branch-policy check, expected head and fresh target read together leave a retargeting window. Treat existing routes as unqualified until there is proof.
- Each file write is guarded against concurrent edits. The journal tracks recovery across files and allows temporary partial writes after interruption.
- Pending state and no-delta receipts belong to the verified runtime root that recorded the delivery. Linked worktrees of the same checkout share that root. Hidden-mode Merge Gate in a separate clone or after loss of local state hands back when it cannot prove the current delivery. Keep all evidence local.
- The contract extends 8a's `src/shared/requirement-deltas.md`; merge gate and cleanup carry only lazy pointers.

## Affected files

| File                                                                                                                                           | Description                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/requirement-deltas-hidden-core.mjs`, `src/scripts/requirement-deltas-core.mjs`, `src/scripts/requirement-deltas.mjs`, `build.mjs` | Preserve the local 8c runtime and 8b's merge-check dispatch. Add pending operations and ship the hidden runtime in every distribution.                          |
| `src/scripts/remote-tracker-core.mjs`, `src/scripts/delivery-selection-core.mjs`                                                               | Reuse verified forge reads and local ref evidence. Keep the existing guarded mutation entry points.                                                             |
| `src/shared/plan-archival.md` (hidden arm), `src/shared/autopilot-hidden-mode.md`, `src/tools/autopilot.md`                                    | Record before handback or the Autopilot push and bind after verified delivery. Preserve the deferred Autopilot archive move.                                    |
| `src/shared/worktree-integration.md` and the in-place commit call sites in the plan-backed workflows                                           | Bind delivery evidence and replay after successful local completion, including in-place work that skips handback. Filter private diagnostics before PR handoff. |
| `src/shared/deliver-local-merge.md`, `src/tools/deliver.md`                                                                                    | Precheck before and replay after a verified local merge; hand over or bind records of the delivered branch.                                                     |
| `src/tools/merge-gate.md`, `src/tools/pr.md`                                                                                                   | Resolve replay authority at the already-merged entry and keep private diagnostics out of the final PR payload.                                                  |
| `src/shared/merge-gate-delegated-run.md`                                                                                                       | Phase 4: fill 8b's hidden-mode branch with the local precheck. Replay after verified merge success and report locally.                                          |
| `src/tools/cleanup.md`                                                                                                                         | Report and reconcile pending records through its dry run and confirmation.                                                                                      |
| `src/shared/requirement-deltas.md`                                                                                                             | Hidden-mode section: storage, replay, discard, no-trace rule.                                                                                                   |
| `docs/user-guide/worktree-and-delivery.md`, `docs/user-guide/tools-quality.md`, `docs/developer-guide/build-system.md`                         | Hidden-mode pending deltas, replay, repair; helper operations.                                                                                                  |
| Hidden-runtime tests and the affected workflow contract tests                                                                                  | Pending lifecycle, interrupted and concurrent replay, stale-after-merge, discard and integration.                                                               |
| Touched tool `contextBudget` lines                                                                                                             | Measure from the build report once the workflow hooks are integrated.                                                                                           |

## Implementation details

### Approach

1. **Record and bind.** Capture the approved snapshot before normal hidden archival moves it or before `pr` in Autopilot. Require `plan-approval verify` to return `approved` and compare its digest with the digest computed from the exact snapshot supplying the payload and render metadata. The delivery record is keyed by `<artifactId>@<digest>` and binds this payload and its hash to the verified repository, route and target. For a PR, attach the branch and final verified candidate head after the local commit or base repair, before the push or PR creation. For in-place completion, persist the pending snapshot and candidate identity before the delivery commit, then bind the actual verified commit. Invalid approval or a failed record write stops delivery before its route's external action. A plan with no delta still supplies the approved snapshot for the positive no-delta delivery receipt. After verified delivery, `pending-bind` adds the PR number and observed head or the local completion proof. An unbound record remains discoverable by its recorded delivery identity after a push, PR creation or binding failure. A later delivery of the same key may replace an unbound attempt only after the outcome of that attempt is resolved. A freshly confirmed closed, unmerged PR allows another binding for the same key. Retain the old binding for reconciliation if it reopens or merges. The first proven replay completes the key across its bindings. Any remaining open binding is reported as a duplicate delivery.
2. **Precheck and replay.** In hidden mode the merge gate's Phase 4 and both local merge routes check the stored pending payload against local specs with 8a's strict `deltaPreconditions`. A failed precheck, an unreadable record or an earlier merged but unreplayed record on the same ID blocks the merge and reports the code and repair locally. A verified no-delta receipt can satisfy the hidden PR condition when the lookup finds no competing pending record. In Phase 5, hand back with `unqualified-merge-route` before any forge merge call for a PR with pending deltas when the route lacks the atomic head and target-branch guards. Name the manual merge and reconciliation path in the local report. On a qualified route or local apply, one bounded operation owns the lock across the fresh precheck, merge, confirmation and replay. Previews and interactive waits run outside the lock. The fresh forge read must match the checked PR head and target, and the eventual mutation must enforce them atomically. Record an unresolved merge attempt durably until verified. After a timeout, reread the PR before retrying or replaying, and keep overlapping deliveries blocked while the outcome is uncertain. Reconciliation and record mutations use the same exclusive lock for `.effective-flow/requirement-deltas/`:
   - In Hidden Mode an empty lookup is an unknown delivery. For a PR without deltas, record a positive no-delta receipt before publishing it, using the same snapshot and delivery checks. A planless delivery needs an explicit no-normative-change verdict from the existing verification and documentation sync checks. Bind the receipt to the verified source repository, source ref, target, head and PR when known. A stale or missing receipt hands back for manual review. Binding a changed head requires a fresh check for the changed delivery. Recheck the receipt and competing pending records under the same runtime lock at the Phase-5 merge boundary.
   - Reject malformed or foreign records and records whose approved payload no longer matches its stored hash. Read records and journals only through the runtime guard. Revalidate path containment and the intended hidden layout before any spec write.
   - If a journal exists, check every target before resuming. Finish files still at their before digest and skip those at their after digest. A file at neither digest stops as `diverged` before any further writes.
   - For a fresh replay, check preconditions against the local specs and journal the complete edit set before writing. Keep the canonical before state needed to verify a resumed replay. Record each target's before and after digest, including absent files, and its new content.
   - Apply each guarded write against its expected snapshot. Verify the actual result against the checked before state and approved deltas, then delete the record. Retain the journal until verification passes, including after an interruption between the final write and deletion. Keep a compact terminal receipt for the same key and delivery identities so a retried record or bind cannot recreate a completed operation.
   - Until a journal finishes, block another replay that would touch any of its target files, including the capability index, even for different IDs. If a target diverges or final verification fails, report the affected files and keep the journal. Under confirmed cleanup, roll forward files verified to hold their before state, or restore journaled before content for files still holding the recorded output. Leave intervening edits intact and keep the record blocked until the operator reconciles them and a fresh verification passes.
3. **Deliveries without a pull request.** The record's `route` selects the confirmation, and replay then follows step 2 from the lock on:
   - **Local merge:** before applying 8b's expected-old-tip update, record the actual target ref, its expected old OID and the checked candidate. Confirm the outcome by rereading the ref, including after an ambiguous error. Reconcile `already-integrated` before removing delivery artifacts. A partial selection needs proof that it contains the recorded delivery before it can consume the pending delta.
   - **Kept branch:** bound with branch and head. It stays pending until a later pull request or local merge rebinds it, or `cleanup` finds the head in the recorded base.
   - **In place:** the workflow's actual commit hook binds the commit that serves as the delivery event, then replays. Uncommitted in-place output leaves the record unbound and reported. For an in-place commit made later or a manual squash, cleanup shows the record, verified target ref and candidate commit and requires the operator to confirm that this commit contains the complete recorded delivery. An unrelated commit on the target or a partial selection alone is insufficient.
4. **Manual and bypassed merges.** The merge gate and `cleanup` list pending records and use read-only `pr-read` directly against the verified forge because hidden mode pins the tracker to `local`. Use the actual target of the completed merge. Replay requires that target to match the recorded target, verified delivery lineage and a fresh local precheck. An unexpected or unverifiable target keeps the record pending. Resolve the effective completion mode before any delta mutation, including the already-merged entry without an issue receipt. Effective `merge` mode admits reconciliation under step 2 within the verified repository. A report resulting from configuration, invocation, an answer or fallback performs only read-only delta reporting. A closed, unmerged binding suspends replay for that PR and blocks no other record. Reopening or merging it makes the binding active in a fresh read. Before confirmed discard, recheck every relevant PR binding and the previewed record version under the lock. A reopened, merged or unreadable PR, or a changed record, invalidates the discard preview. On confirmed discard of a closed binding, suppress the pending record and retain its verified snapshot privately. A later fresh read proving that the binding reopened or merged can reactivate it, including when the PR changed just after the final discard read.
5. **Stale after merge.** A failed fresh precheck keeps the record and reports the code and repair path. An approved repair plan against the current local specs can be explicitly linked locally to the stale record it replaces. The merge check exempts only that linked predecessor and only for the repaired IDs, after confirming the old merge and that the old record has performed no partial writes. Replay marks the predecessor superseded only after the replacement verifies. Until then the old record continues to block unrelated attempts on the same IDs. `cleanup` offers confirmed discard of the superseded record.
6. **No trace.** Keep delta IDs, names, spec text and status lines in local reports and chat. Filter hidden-mode diagnostics at handback, including 8a's blocked and `unplaced` lines. Verify the final PR payload after all machine lines and appendices are attached, and cover generated branch names, commit messages and forge comments as well.

### Edge cases

- The merge gate merged but the local replay failed midway: the journal lets the next run finish the record; until then the specs are reported as partially applied.
- Two sessions replay at once: the lock admits one; the other reports the records as busy and changes nothing.
- The pull request was retargeted or merged into another branch: the record stays pending with `unexpected-base`.
- The pull request was never created or bound: the record stays unbound and is reported with its plan path. Find candidate records by verified forge and source repository, source ref and existing PR bindings before comparing head and target. A matching unbound attempt requires an exact head and fresh PR read to recover the bind. A retargeted or ambiguous attempt blocks automatic merge. Apply the same lookup when `pr` reuses an existing pull request.
- Two pending records touch the same ID: use proven delivery order. Forge records use `mergedAt` when it distinguishes the attempts. If evidence leaves the order uncertain, keep overlapping records pending for reconciliation. A merged stale record stops later records on the same ID, subject to the explicit repair route.
- The pull request was merged by squash or rebase: verify delivery identity at the PR head, using the forge's merge result and target branch to confirm delivery.
- No forge access at `cleanup`: records stay pending and are reported as unverified.
- A kept branch was squashed by hand: the record stays pending until the operator confirms the complete delivery against the target commit in `cleanup`.

### Dependencies and handoff

1. **Update the working branch.** Preserve the revised plan, the 8c changes in `requirement-deltas-core.mjs` and the untracked hidden core and test files before incorporating the refreshed integration branch. The observed tip is `bf465394`, which contains 8b as squash commit `44b653bf` from PR #1042. Its [GitHub acceptance](https://github.com/sebastian-software/effective-flow/pull/1042) covers guarded handback, moved-target refusal and an unaffected control. Reconcile the shared 8a/8b core and re-run the focused tests on the updated branch before adding hooks.
2. **Finish the runtime boundary.** Adapt the existing `recordHiddenDeltas`, `bindHiddenDeltas`, `listHiddenDeltas`, `processHiddenDelivery` and cleanup exports to the existing JSON CLI. Dispatch above the hidden and standard cores so the existing core does not import the hidden core that depends on it. Keep 8a's plan digest and 8b's `merge-check` contract. Register the hidden runtime in `RUNTIME_SCRIPT_FILES` and test the old and new operations through the same bundled CLI. Resolve pending deliveries and no-delta receipts from verified repository and route evidence. Keep forge reads and local ref mutations at the adapter boundary. Preserve the current local approval and overlap-offer contracts.
3. **Wire delivery and local merge.** Record the approved snapshot before publication or local completion and bind observed delivery evidence afterwards. For `local-merge` and `local-merge-direct`, keep the verified delivery tip for lineage and bind the actual `localBranch`, `expectedOid` and `targetOid` for the apply attempt. An explicit `delivery.returnBranch` can differ from the plan's origin base, so the verified local route supplies that target. PRs still require the plan target to match. A changed candidate needs a new precheck before the expected-old-tip update. Reconcile `already-integrated` before cleanup. Preserve the structured mutation result through confirmation: a proven compare-and-swap refusal leaves the record pending and the specs unchanged. With `mutationMayHaveSucceeded: true` or an otherwise uncertain result, observe the bound attempt again before replay or another mutation. Test both outcomes on both local routes.
4. **Wire Merge Gate and cleanup.** Replace the Phase-4 condition-13 hidden deferral with the local pending check and feed its result into Phase 5 before preview or mutation. With pending deltas, the current GitHub and Forgejo routes hand back for manual merge. With unknown evidence, the hidden route hands back for manual review. With a matching no-delta receipt preserve the applicable existing merge checks. In standard mode the existing routes still require `affected: false` and `forgeSystemState: absent`. For post-merge reconciliation, require fresh repository and lineage evidence and a provider record binding the merge commit to the target branch at merge time. For GitHub, verify the PR's [`MergedEvent`](https://docs.github.com/en/graphql/reference/pulls#mergedevent) using its commit and `mergeRefName`, and exercise this proof on the live fixture. A current PR base is insufficient proof. On a provider without equivalent verified evidence, leave the record pending and report the gap. Use the same evidence boundary for cleanup previews and confirmed actions. Keep private diagnostics out of the final assembled publication payload.
5. **Validate the combined result.** Exercise both modes and each entry point on the combined head, then run the checks and live hidden-mode acceptance below. The earlier 60 targeted tests verify the standalone runtime and 8a regression cases. 8c acceptance also requires real workflow calls, packaging and the hidden-mode forge cases below.

## Acceptance criteria

- [x] A hidden-mode delivery writes one pending record before publication and leaves the hidden specs unchanged. Normal handback and Autopilot bind it after PR creation. Failed record creation prevents delivery, and interruption between PR creation and binding preserves a recoverable record.
- [x] Normal archival before the final local commit and Autopilot's deferred archive both preserve the approved snapshot. The final candidate head is bound before the first push, including when a delivery-base repair changes the earlier head.
- [x] Replay after a confirmed merge applies the deltas and deletes the pending record. Retrying record, bind or replay for the completed key changes nothing.
- [x] With `delivery.completion: merge` a completed local merge replays the record in the same run and a stopped merge leaves it pending; a kept branch replays only once its head is in the base; in-place work replays at its commit.
- [x] A closed, unmerged pull request leaves the local specs unchanged and its record marked `closed`. Confirmed cleanup suppresses it, and verified reopening and merging reactivate it for one replay.
- [x] A merge that bypassed the merge gate is reported by the next gate run and by `cleanup`, and replayed after the merge is confirmed.
- [x] An unqualified forge route hands back a ready hidden-mode PR with pending deltas without issuing a forge merge call. The record stays pending and the specs stay unchanged. After manual merge into the recorded target, a fresh verification permits one replay.
- [x] A qualified executor double rejects a change to the checked target branch or head at the merge boundary. A fresh read before the merge call alone never qualifies a route.
- [x] A stale pending delta stops the merge gate and the local merge before anything is merged. Of two hidden plans changing the same requirement, the second stops after the first was replayed.
- [x] A verified no-delta receipt for the exact current delivery allows the applicable existing merge path. In a separate clone, after local state loss, or with a stale head or conflicting pending record, the gate hands back without preview or mutation. Retargeting an unbound PR keeps its pending attempt discoverable and blocks the automatic merge. Cover a reused PR whose receipt becomes stale before Phase 5.
- [x] Replay interrupted after the first of two spec files, and between apply and record deletion, completes on retry; a file changed in between stops as `diverged`; a concurrent second replay changes nothing.
- [x] Two concurrent hidden merges with overlapping deltas under the same runtime root cannot both pass on the same spec state. In both local merge routes, a failed compare-and-swap leaves the record pending and the specs unchanged.
- [x] An ambiguous successful merge blocks a second overlapping merge until the first is confirmed and replayed. An interrupted journal also blocks a different ID that would write the same file.
- [x] A merge into a base other than the recorded one, a payload that fails its hash and an unreachable forge each leave the specs unchanged and the record pending with its own code.
- [x] A PR read showing the expected current base without proof of that target at merge time leaves the record pending in both Merge Gate and cleanup, even when the expected current base contains the merge commit.
- [x] An already-merged pull request without an issue receipt replays its record through the merge gate; `cleanup` replays or discards only after confirmation.
- [x] Effective report mode lists records without mutating them, including the already-merged entry. An older PR binding stays discoverable after reopening. Cover reopening before the final discard read and after that read, including recovery of the verified snapshot from a suppressed record.
- [x] A delta that turned stale after the merge stays pending with its code and repair path; nothing is applied.
- [x] An explicitly linked, approved repair can replace its stale predecessor after successful replay. An unrelated record, a partially applied predecessor or ambiguous merge order still blocks overlapping writes.
- [x] The final publication payload and the other forge surfaces contain no hidden delta ID, name, spec text or status line, including for blocked and `unplaced` results.

## Validation plan

- Unit tests for the pending lifecycle with temporary Git history and a stub forge state: merged, closed, unknown, retried, interrupted at each write, concurrent.
- A pair test that records and replays a real approved 8a plan. Reuse 8a's internal parser and approval digest for the same file snapshot. The public `parse` envelope contains summaries and records, so the test exercises the internal payload, base hashes and rendering metadata through `pending-record`. Cover a changed snapshot between approval lookup and recording, and rendering an added capability in each supported marker language.
- On the combined head, verify 8b's standard-mode merge check and route qualification, the hidden-mode Phase-4 branch, and both local completion paths. Include a direct local merge with an explicit return branch different from the plan base. Recheck the combined head against the 8b revision that actually lands before delivering 8c.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change on the combined head, including `merge-gate` and `iterate` for changes to `worktree-integration`.
- Before the PR merges, run a hidden-mode delivery and merge gate end to end with a build of the PR head on a forge test repository. Use a ready fixture for the unqualified-route handback. Hidden drafts retain their manual ready transition. Confirm one replay after a manual merge into the recorded target. Exercise a retargeted merge, a rejected PR and a local merge, and record the results on the PR.

## Validation results

- The combined branch contains the merged 8b commit `44b653bf`. Formatting, the full unit suite, the build and offline distribution passed under `t3-project`. The full suite passed 9,245 tests and skipped 98. A subsequent focused test passed both qualified-executor cases for a moved head and target.
- [GitHub #34](https://github.com/sebastian-software/sf-test-repo/pull/34) was ready. The shipped guard refused the automatic merge. After a manual squash into the recorded branch, the historical merge event allowed one replay. Replaying again left the specs unchanged.
- [GitHub #35](https://github.com/sebastian-software/sf-test-repo/pull/35) was retargeted while unbound. The gate found the record and rejected the unexpected target. After the fixture was merged into the alternate branch, both gate replay and cleanup still refused it and the specs stayed unchanged.
- [GitHub #36](https://github.com/sebastian-software/sf-test-repo/pull/36) was closed and suppressed with confirmed cleanup. The specs stayed unchanged until the PR was reopened and merged into the recorded branch. Then the recovered snapshot replayed once.
- [GitHub #37](https://github.com/sebastian-software/sf-test-repo/pull/37) was refused in an independent clone with no receipt. The checkout with an exact no-delta receipt used the existing forge merge route. The specs stayed byte-identical.
- The packaged direct local route updated an alternate local target by compare-and-swap and replayed the delta in the same operation. The local manifest route, loss-of-response recovery and Autopilot handoff were covered by automated runtime and workflow-contract tests. The GitHub scenarios exercised the packaged CLI and the relevant publication and gate boundaries.
- Strict behavioral verification reported stale or absent archived evidence for `merge-gate`, `iterate`, `next-steps`, `build-context` and `focus`.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.

## Plan review

**Result:** Approved

### Summary

Deep review on 2026-12-15 against merged 8b, the current integration branch and the existing 8c runtime. The user decided that automatic Hidden-Mode PR merges require positive local delivery evidence. The approval view records that decision.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         2 |    0 |
| Security        |        1 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Security · Critical.** An empty local store cannot distinguish a delta-free delivery from a delivery recorded in another clone or lost. Decided: require a verified no-delta receipt for the exact delivery, and hand back on unknown evidence.
- **Architecture · Critical.** Retargeting can hide an unbound pending attempt if target identity filters the search. Incorporated: identify attempts by repository, source and PR binding first, verify the target afterwards, and recheck under the pending-state lock before a merge.
- **Architecture · Important.** Normal archival precedes the final candidate and Autopilot moves the plan after its push. Incorporated: capture the approved snapshot separately and bind the final verified candidate before exposure.
- **Architecture · Important.** Adding hidden dispatch to the standard delta core would create an import cycle. Incorporated: dispatch above both cores through the shared CLI and cover its packaged commands.
- **Security · Important.** A replaced, grafted or incomplete Git history cannot establish delivery lineage. Incorporated: reuse 8b's original-object proof.
- **Error cases · Important.** The PR can reopen after the last discard read. Incorporated: keep the suppressed snapshot recoverable and reactivate it on fresh verified evidence.
- **Testability · Note.** Hidden drafts do not get an automatic ready offer in 8b. Incorporated: use a ready forge fixture for the route handback acceptance.

### Review history (2026-12-15, plan)

Result at that time: Approved

#### Summary

Technical revision on 2026-12-15 against the merged 8b implementation (`44b653bf`), its integration successor (`bf465394`) and the local 8c runtime. The approval view is unchanged.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Architecture · Important.** The current local core compares every route with the plan base. Incorporated: preserve strict PR target matching and bind the actual verified local target, expected old OID, candidate OID and delivery tip for local completion.
- **Error cases · Important.** A lost compare-and-swap can have an uncertain outcome. Incorporated: retain the structured mutation result, distinguish a proven refusal from an unresolved attempt and test both local routes.
- **Security · Important.** The current PR base cannot establish the target at merge time. Incorporated: bind the merge commit to historical provider evidence and leave it pending on missing or conflicting evidence.

### Review history (2026-12-15, plan-review)

Result at that time: Approved

#### Summary

Deep review on 2026-12-15 against merged 8a (`e03dfb68`) and the reviewed 8b plan (`4ae55f93`). The forge merge decision is incorporated. The independent runtime work can proceed from merged 8a, with final merge integration on 8b.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        1 |         3 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Error cases · Critical.** Autopilot could publish before recording the delta, and a failed archive or bind could look like a delivery without deltas. Incorporated: persist the approved payload and recoverable delivery identity before the external action, while keeping Autopilot's archive move deferred.
- **Architecture · Critical.** PR identity and merged state alone cannot prove which code landed, and the expected-head guard leaves a retargeting window. Decided: verify delivery lineage and hand back unless the forge can atomically guard both the checked head and target branch. After a manual merge, verify the actual target before replay.
- **Security · Important.** Separate approval and parse reads can join a receipt to a newer plan. Incorporated: compare the digest of the parsed snapshot, including the canonical payload, with the verified approval digest. Keep rendering metadata from the same read.
- **Architecture · Important.** Binding only after a local merge loses evidence on an ambiguous result, and in-place delivery skips the normal handback. Incorporated: record the candidate before the ref update, reconcile before cleanup, and attach in-place replay to the actual commit.
- **Error cases · Important.** Losing the result of a merge could let a second overlapping merge use the same local spec state. Incorporated: serialize the apply operation and persist the unresolved attempt before the mutation.
- **Error cases · Important.** Different requirement IDs can share a journal target, and a stale record could block its own repair. Incorporated: block by journal file as well as by overlapping ID, define recovery for divergence, and link an approved stale-record replacement explicitly.
- **Error cases · Important.** Duplicate records and reopened or rebound PRs could lose evidence or repeat replay. Incorporated: keep terminal receipts and prior PR bindings, and check the fresh PR state and record version before discard.
- **Data protection · Important.** 8a appends blocked and `unplaced` lines to PR bodies. Incorporated: filter the private lines at handback and verify the assembled publication payload.
- **Scope · Important.** The configuration alone did not cover entry paths or overrides that resolve to report mode. Incorporated: use the effective mode even for an already-merged PR without an issue receipt.
- **Testability · Note.** The public parse envelope omitted replay inputs and validation named only one affected eval suite. Incorporated: test the approved snapshot and delivery contract directly and derive suite coverage on the combined head.

### Review history (2026-12-14, plan-review)

Result at that time: Approved

#### Summary

Deep review on 2026-12-14 against the code at `3d0989f0`, the concept's Aspect 4, the 8b plan (PR #1037) and the unpublished 8a revision.

Follow-up on 2026-12-15 against merged 8a (`e03dfb68`) and the reviewed 8b plan (`4ae55f93`). The handoff now distinguishes independent implementation from merge integration and uses the shipped 8a contracts.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        1 |         4 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Error cases · Critical.** Replay is bound to a pull request, but hidden mode does not force `delivery.completion`, whose default is `merge`. A local merge, a kept branch and in-place work have no pull request, so their deltas would never apply. Decided: local confirmation per route (Approach 3).
- **Architecture · Important.** 8b's merge condition reads plans and specs from the pull request, where hidden mode has none. Code whose delta is already stale would merge, against the concept's rule that a failed precondition blocks delivery. Decided: precheck before the merge, stop when stale (Approach 2).
- **Error cases · Important.** Discarding on a closed pull request loses the deltas when it is reopened and merged. Decided: keep the record as `closed` until a confirmed discard (Approach 4).
- **Architecture · Important.** The record needed a pull-request number, but `build`, `fix`, `refactor` and `docs` archive before one exists. Incorporated: write unbound, bind later (Approach 1).
- **Error cases · Important.** "All-or-nothing" had no mechanism: `atomicWrite` covers one file and hidden specs have no Git history. A crash before record deletion would also read as stale. Incorporated: journal and already-applied check (Approach 2).
- **Error cases · Important.** Gate and `cleanup` could replay concurrently. Incorporated: one lock (Approach 2).
- **Architecture · Important.** "Verified against the delivered base" proved nothing about specs that are in no commit, and a retargeted pull request would have counted as delivered. Incorporated: confirmation facts (Architecture decisions).
- **Architecture · Important.** An already-merged pull request enters the merge gate through a closed allowlist that forbids replay, and `merge-gate.md` was not listed. Incorporated (Approach 4, Affected files).
- **Security · Important.** Replay trusted the stored payload without checking it or its approval. Incorporated: approval at recording, payload hash at replay (Approach 1-2).
- **Scope · Important.** `cleanup` would have replayed and discarded without its dry run and confirmation, and its forge access follows the tracker, which hidden mode pins to `local`. Incorporated (Approach 4).
- **Error cases · Important.** A stale record stayed pending forever after its repair. Incorporated: confirmed discard once superseded (Approach 5).
- **Data protection · Important.** The no-trace rule omitted commit messages, branch names, comments and 8a's blocked line. Incorporated (Approach 6).
- **Testability · Note.** Interrupted and concurrent replay had no criterion. Incorporated.
- **Maintainability · Note.** User and developer guides were missing from the affected files. Incorporated.

### Review history (2026-12-14, split from package 8)

- **Error cases · Important.** Hidden mode had no merge confirmation, trigger, storage or idempotency key. Decided: the merge gate replays after its own merge; bypassed merges are reported and reconciled (Approach 1–4).
- **Data protection · Important.** The no-trace rule did not cover delta IDs and spec text. Incorporated (Approach 5).

## Open points

- No open points.
