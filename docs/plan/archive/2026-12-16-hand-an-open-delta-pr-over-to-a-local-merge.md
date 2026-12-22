# Hand an open delta PR over to a local merge

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration
**Issue:** #1053

## Requirement

A pending hidden delivery with requirement deltas cannot change its route while an earlier PR attempt is still open. `pending-record` refuses every new attempt with `delivery-unresolved` ("The previous delivery is still active") unless each earlier attempt is observed `closed` or `not-delivered`. The only exemption is an open `keep` attempt handed over to `pr` or `local-merge`. When the forge route cannot merge a delta PR (an unproven system state, Forgejo, a forge-policy refusal, or any route other than the qualified GitHub squash), the way out is a local merge. The open PR blocks that switch, so the user must close the PR and lose its review history, or merge by hand outside the workflow. Issue #1053 (open, labels `enhancement`, `priority: low`) reports this from the #1044 hidden-mode acceptance run, where the operator made the switch by hand.

The maintainer decided on this direction for the run:

- Add a narrow, one-way handover from an open, unmerged `pr` attempt to a `local-merge` attempt that integrates exactly the current PR head.
- Drive the handover as a documented helper procedure for the manual handback. No shipped workflow can produce this candidate today: `deliver`'s local path always commits onto a fresh branch cut from the base. The procedure needs the user's explicit confirmation that the handover cannot be undone.
- Leave the PR untouched. The workflow does not close it or comment on it. Instead it fences the PR: a handed-over PR attempt can no longer authorize a forge check or merge, and the local merge re-checks that the PR is still open at the handed-over head.
- Admit a handover after a forge squash only when that squash was definitively refused.
- Make the refusals around this transition name their recovery.
- Add an end-to-end CLI test of the handover through the real local merge and replay.

This is a Feature: it adds a new delivery transition and changes the observable refusal. The target and base branch is `origin/effective-flow/2.0-integration`, not `develop`. The later PR targets that branch.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow#1053, planned against `origin/effective-flow/2.0-integration` at `56a02733`.
**Original outcome:** A pending delta delivery with an open, unmerged PR can switch, after the user confirms it, to a guarded local merge of exactly the current PR head without closing the PR. The workflow never checks or merges the handed-over PR afterwards. The refusals that `recordHiddenDeltas` and the race guard raise for this transition name their recovery.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** One helper change in the hidden-delta core (handover marker and predicate, record validation, fence, race guard, refusal details), one prose section with the operator procedure, and CLI tests on the existing fixtures.
**Continuation decision:** None.

## Architecture decisions

- **Handover lives next to the kept-branch exemption.** The attempt loop in `recordHiddenDeltas` (`src/scripts/requirement-deltas-hidden-core.mjs`, the `handingOffKeptBranch` expression in the loop over `prior.attempts`) gains a second named predicate, `handingOverOpenPullRequest`. No new operation and no new input field are added, so `requirement-deltas-delivery-core.mjs` keeps its allowed field list. Rationale: the handover is the same kind of decision as the kept-branch takeover and must run under the same lock and live observation.
- **Operator procedure, not a workflow integration.** The handover is documented once, in the "Hidden delivery" section of `src/shared/requirement-deltas.md`, as a helper sequence:
  1. Confirm with the user.
  2. Run `pending-record` with route `local-merge` on the existing key.
  3. Run `pending-merge` with a `local-merge-direct` input on the PR branch.
  4. Run `replay`.

  `deliver`, `worktree-integration` and `merge-gate` are not changed to drive it. Rationale: the switch happens in a manual handback after the forge route stops. `deliver`'s local path never merges an already-committed branch, and teaching it to do so is a separate feature.

- **Exact current head; lineage stays with `observe`.** The new `local-merge` delivery's `head` must equal the PR head observed now. The plan does not require that head to equal the head recorded at binding. `observe` already proves that a moved PR head contains the recorded delivery (`containsDelivery`), and it refuses an unbound PR whose head moved. Rationale: PR heads normally move after binding. Equality with the observed head still rules out unreviewed commits.
- **Same repository, target and source branch.** The new delivery must keep the PR attempt's `repository`, `target` and `branch`. Rationale: the local merge integrates the reviewed branch into the reviewed base.
- **Forge squash only after a definitive refusal.** A PR attempt with `forgeSquash: true` qualifies only when the latest durable forge-squash claim for that record and attempt holds a refused forge response. A refused response is the `forge-policy` block with `mutationMayHaveSucceeded: false`. A missing claim, an unresolved claim, or any other claim refuses. Rationale: this keeps the motivating "forge refused the merge" case open, and an unresolved squash that might still land cannot be applied a second time.
- **One-way, recorded handover marker.** Recording a handover stores `handedOver: { number, head }` on the replaced PR attempt, using the observed PR number and head. If the attempt was unbound, it also stores that observation as its `binding`, the same way `recordWithBinding` does. `verifyRecord` validates the marker. The fence and the race guard read it. The handover cannot be undone: while the PR is open, any later attempt must satisfy the same predicate. Rationale: the attempt loop skips replaced attempts, so without the marker a second `pending-record` would escape the rules. One-way keeps the state space small. The user accepts the cost explicitly through the procedure's confirmation.
- **Fence instead of a forge write.** No PR close or comment op is added. A `pr` attempt with `handedOver` may no longer authorize `pending-check`, `pending-merge` or the qualified GitHub squash, whether its record is pending or completed. `replay` by number stays allowed. Rationale: this needs no new forge mutation on GitHub or Forgejo and adds no hidden-mode publication boundary. Replaced PR attempts without the marker keep their current behaviour.
- **Race guard at the local merge.** Before `pending-merge` saves a `mergeAttempt` for a `local-merge` attempt, it observes each handed-over PR attempt of the same record again. It continues only if the PR is `closed`, or `open` at exactly `handedOver.head`, which equals the local attempt's `head`. Rationale: this stops a forge merge after the handover from being applied a second time, and a later PR push from leaving undelivered commits.
- **Refusal keeps its code.** Refusals at the "still active" site stay `delivery-unresolved`, so existing callers and prose keep matching them. They gain separate messages and structured `details`, which stay local. Rationale: the improvement is diagnostic, not a new contract branch.

## Affected files

| File                                             | Description                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/requirement-deltas-hidden-core.mjs` | Changes in five places. `recordHiddenDeltas`: handover predicate, `forgeSquash` claim check, `handedOver` marker, and a check of handed-over attempts while they are open. `verifyRecord`: validates `handedOver`. The "still active" site: separate refusal messages with details. `processHiddenPullRequest` and `runDelivery`: the fence. `runDelivery`: the race guard, before a local `mergeAttempt` is saved. |
| `test/requirement-deltas-hidden-core.test.mjs`   | End-to-end CLI tests on `fixture`, `command` and `githubFixture`. Cover the handover with the real `local-merge-direct` merge and replay, the second-recording check, the squash-claim cases, the fence before and after completion (including the squash `blocked` shape), every race-guard outcome, the refusal details, the marker validation, and the missing kept-branch handover regression tests.            |
| `src/shared/requirement-deltas.md`               | "Hidden delivery": the handover procedure with its confirmation, the fence, `delivery-replaced` as a terminal local handback for merge-gate and iterate, the local report line, and the Forgejo limitation.                                                                                                                                                                                                         |

## Implementation details

### Approach

1. **Handover predicate.** Compute `handingOverOpenPullRequest` in the attempt loop of `recordHiddenDeltas`. Do not skip a replaced attempt that carries `handedOver`. All of these must hold:
   - The earlier attempt has route `pr`.
   - It has no `mergeAttempt`.
   - It has no `forgeSquash`, or its latest durable forge-squash claim for this record and attempt is a refused forge response. Read that claim through the same claim store that `requireSquashReplay` uses.
   - It is observed `open`.
   - The new delivery has route `local-merge`.
   - Repository, target and branch are equal to the earlier attempt's.
   - The new `head` equals the observed PR head.

   Accept the new attempt when the kept-branch predicate or this predicate holds, or when the earlier attempt is `closed` or `not-delivered`. The existing `mergeAttempt` refusal stays first and unconditional.

   When this predicate admits the attempt, write `handedOver: { number, head }` from the observation onto the PR attempt, and fill its `binding` from the same observation if it was `null`. Then mark it replaced, as every earlier attempt is today. `verifyCandidate` still requires the source ref to equal `head` and the target ref to equal `expectedOld`.

2. **Marker validation.** In `verifyRecord`, reject a record with `invalid-record` when an attempt carries `handedOver` and any of these does not hold:
   - The route is `pr`.
   - A binding is present.
   - `handedOver.number` equals the binding's `number`.
   - `handedOver.head` is a valid commit id.
   - The attempt is `replaced`.
   - A later attempt in the record has route `local-merge` and `head` equal to `handedOver.head`.
3. **Refusal details.** Use separate messages at the "still active" site, all with code `delivery-unresolved` and local `details`. The cases are:
   - **Unresolved merge.** An earlier merge attempt is unresolved. `details`: `attemptId`, `route`.
   - **Unresolved squash.** A forge squash may still land. `details`: `attemptId`, `route`, `unmet: forge-squash`. The message names the recovery: wait for the forge, then replay by number or record again.
   - **Merged PR.** The earlier PR is merged. `details`: `attemptId`, `route`, `state`, `number`. The message names the recovery: replay the PR by number.
   - **Still active.** Any other open attempt. `details`: `attemptId`, `route`, the observed `state`, the PR `number` when bound, and, for an open `pr` attempt, `unmet`.

   `unmet` holds the first failing handover condition as one stable token:
   - `route`: the new route is not `local-merge`.
   - `repository`, `target` or `branch`: that field differs.
   - `head`: the new head is not the observed PR head.

   For an open `pr` attempt, the message names both recoveries: the confirmed local handover of exactly the current PR head, or closing the PR and recording again. For a handed-over attempt, it also says that the handover cannot be undone.

   Refusals that `observe` raises before the predicate runs keep their current text: `delivery-lineage` for a force-push or for an unbound PR whose head moved, `delivery-unverified`, and `merge-target-unverified`.

4. **Fence.** For every operation except `replay`, `processHiddenPullRequest` refuses when any matched attempt for the PR number carries `handedOver`. It checks this before the delta and receipt filtering and before `qualifyHiddenSquash`, so records that are still pending and records that are completed get the same answer. The refusal uses code `delivery-replaced` and a message saying that the PR's delivery was handed over to a local merge.

   Through the forge-squash CLI, this error surfaces as the existing `ok: true` result `{status: 'blocked', reason: 'delivery-replaced'}`. `runDelivery` refuses `precheck` and `merge` for a handed-over attempt reached by key in the same way. `replay`, `pending-list` and cleanup stay unchanged. The existing `duplicate` flag in `listHiddenDeltas` already reports an open PR whose record is completed.

5. **Race guard.** In `runDelivery`, run the guard in the `merge` operation for a `local-merge` attempt that is not yet delivered. Before qualification and before the `mergeAttempt` is saved, observe each handed-over PR attempt of the same record:
   - `closed` continues.
   - `open` continues only when the observed head equals `handedOver.head`. A fetched descendant head fails `delivery-conflict`, and the message tells the user to record a fresh handover for the new head. Nothing is mutated.
   - `merged` fails `delivery-conflict`, and the message tells the user to replay the PR by number. Nothing is mutated.
   - Other observation failures propagate unchanged, also with no mutation:
     - an unfetched PR push fails `delivery-unverified`;
     - a force-push fails `delivery-lineage`;
     - a merged PR on Forgejo fails `merge-target-unverified`.

   A record whose local attempt is already delivered skips the guard and replays as today.

6. **Prose.** In `src/shared/requirement-deltas.md` "Hidden delivery", add one paragraph after the kept-branch rule. It states the handover procedure:
   - **Confirm first.** Before recording, state that the handover cannot be undone and that the PR is no longer merged by the workflow, and obtain the user's explicit confirmation.
   - **Record.** Run `pending-record` on the existing key with route `local-merge`, the PR's repository, target and branch, `expectedOld` set to the current target ref, and `head` set to exactly the current PR head.
   - **Merge.** Run `pending-merge` with `localMerge` set to the `local-merge-direct` apply input for that branch.
   - **Replay.** Run `replay`.
   - **Stop on `delivery-replaced`.** `delivery-replaced`, including the squash `reason: delivery-replaced`, ends merge-gate and iterate as a terminal local handback with no repair round and no base-sync push. Its key, attempt and details stay local like every hidden envelope.
   - **Report locally.** Push the base now, and do not merge, sync or repair PR #N on the forge. If the forge does not mark the PR merged after the push, close it.
   - **Forgejo limit.** A Forgejo PR that someone merges on the forge after the handover cannot be verified by the current observation (`merge-target-unverified`). That record needs manual reconciliation.

   Make no other prose changes.

7. **Build check.** Run `node build.mjs`. `requirement-deltas` loads lazily in every tool that includes it, so no `contextBudget` change is expected. If the guard trips anyway, update only the affected tool's line from the "Always-loaded core (lines/budget)" report.

### Edge cases

- **The PR head moved after binding, by descendant pushes.** `observe` proves the lineage, and the handover works with the current head.
- **The local head differs from the current PR head, or contains it.** The `head` refusal applies. Integrate exactly the PR head, or close the PR.
- **The PR attempt has a `mergeAttempt`.** The unresolved-merge refusal applies.
- **The PR attempt has `forgeSquash`.** The handover is admitted only after a refused forge response. If the squash is unresolved, the unresolved-squash refusal applies. If the squash is acknowledged or verified, the PR is merged, so replay it by number.
- **The PR is closed.** The existing path applies, because `closed` already permits a new attempt. No handover marker is written.
- **The PR is merged on the forge before the handover is recorded.** The merged-PR refusal names replay by number.
- **A second `pending-record` after a handover, while the PR is open.** The handed-over attempt is checked again. Only another exact-head `local-merge` on the same repository, target and branch is admitted. A new `pr` attempt is refused with `route`: the handover is one-way.
- **The PR gets a push after the handover, before the local merge.** If the push is fetched and is a descendant, the race guard stops with `delivery-conflict`, and a fresh handover takes the new head. If it is unfetched, the guard stops with `delivery-unverified`. If it is a force-push, the guard stops with `delivery-lineage`.
- **The PR is merged on the forge after the handover, before the local merge.** On GitHub, the race guard stops `pending-merge` without a mutation, and replay by number reconciles. On Forgejo the guard also stops (`merge-target-unverified`), but replay cannot verify the merge either. This is the Forgejo limit documented in the prose.
- **The local merge is confirmed, then the base is pushed.** The forge marks the PR merged, or the user closes it. `replay` by number hits the completed record and runs `confirmCompletedReplay`.
- **The local merge is confirmed and the base is not pushed.** The PR stays open. `pending-list` with `observe: true` reports it as `duplicate`. `pending-check` and `pending-merge` on it fail `delivery-replaced`. The local report line tells the user to push the base and leave the PR alone on the forge.
- **Someone merges the PR on the forge after the local merge, before the push.** This is outside the workflow's reach, because the fence is local. The push is rejected, and the record is already `completed` with the same approved deltas replayed. No delta action is needed. `discard` and `rollback` do not apply to a completed record without a journal. Recovery is Git-only: reset the local base to the forge's base.
- **Delta-free records.** A plan record with `noDelta: true` returns `no-delta` before the merge path. Its local merge uses the existing guarded update, so the race guard never runs. A planless no-change receipt cannot hand over: its key is bound to the `pr` delivery, and a `local-merge` delivery fails `no-delta-stale`. Both are unchanged and out of scope.
- **Replaced PR attempts without `handedOver`, for example after a closed PR was replaced.** Unchanged behaviour.

## Acceptance criteria

- [ ] With a pending delta record whose `pr` attempt is open and unmerged, bound or unbound and without `forgeSquash`, `pending-record` with route `local-merge`, the same repository, target and branch, and exactly the current PR head returns `recorded`. The PR attempt then carries a valid `handedOver` marker and a binding, and is replaced. No forge write happens.
- [ ] A PR attempt with `forgeSquash` is admitted only when its latest forge-squash claim holds a refused response. With an unresolved claim it is refused with `delivery-unresolved` and `details.unmet` `forge-squash`.
- [ ] A non-qualifying handover is refused with `delivery-unresolved`, and `details.unmet` is `route`, `repository`, `target`, `branch` or `head` for the matching mismatch. The message names both recoveries. A PR attempt with a `mergeAttempt` gets the unresolved-merge message, and a merged PR gets the replay-by-number message.
- [ ] After a handover, while the PR is open, a second `pending-record` on the same key is admitted only under the same handover predicate. A new `pr` attempt is refused.
- [ ] `verifyRecord` rejects a record whose `handedOver` marker breaks any of the rules in Approach step 2.
- [ ] After a handover, `pending-check` and `pending-merge` for that PR number fail with `delivery-replaced`, before and after the record completes. The qualified squash precheck and merge return `{status: 'blocked', reason: 'delivery-replaced'}`. No forge merge happens.
- [ ] After a handover, `pending-merge` with a `local-merge-direct` input performs the guarded local merge, replays the deltas, and completes the record. A later `replay` by that PR number, once the PR is merged, returns the completed record's terminal status.
- [ ] Each of these fails before a `mergeAttempt` is saved and leaves the target ref unchanged:
  - The handed-over PR is observed `merged` on GitHub: `pending-merge` fails `delivery-conflict`.
  - The PR is `open` at a fetched descendant head: `pending-merge` fails `delivery-conflict`.
  - The PR is force-pushed: `pending-merge` fails `delivery-lineage`.
- [ ] The existing open `keep` handover to `pr` and to `local-merge` is covered by tests, including the containing-candidate arm.
- [ ] `src/shared/requirement-deltas.md` covers all of the following in "Hidden delivery", and no other prose or ADR changes:
  - the confirmed one-way procedure;
  - the fence;
  - `delivery-replaced` as a terminal local handback for merge-gate and iterate;
  - the local push and close report line;
  - the Forgejo limit.
- [ ] CI order passes on the candidate: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- New tests in `test/requirement-deltas-hidden-core.test.mjs`. Each drives the real CLI through `command(f, runner)` on a real temporary Git repository with `githubFixture`. Each asserts that the fixture saw no forge merge call where none is expected:
  - "an open PR attempt hands over to a local merge of exactly its current head". It runs record, attach `pr`, bind, a fetched descendant push to the PR, record `local-merge`, `pending-merge` with the real `local-merge-direct`, replay, completed status, and `replay` by number.
  - "an unbound open PR attempt is bound by its handover".
  - "a refused forge squash permits the handover and an unresolved one does not".
  - "a handed-over PR still constrains a later recording".
  - "a handed-over PR cannot be checked or merged through the workflow". Covers a pending and a completed record, plus the squash `blocked` shape.
  - "the race guard stops the local merge before mutation". Covers merged, fetched descendant head, and force-push.
  - "a non-qualifying handover names the unmet condition and its recovery". One case per token, plus the `mergeAttempt` and merged-PR cases.
  - "an invalid handover marker is rejected".
  - "a kept branch hands over to a PR" and "a kept branch hands over to a containing local merge".
- Earlier rounds, through `t3-project` in the assigned worktree:
  - `node --test test/requirement-deltas-hidden-core.test.mjs`, plus `test/requirement-deltas.test.mjs` and `test/requirement-deltas-core.test.mjs`;
  - `pnpm test:workflow-contracts src/shared/requirement-deltas.md`, where status 3 with the no-mapped-tests marker means no coverage, not a failure.
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, in CI order.
- Behavioural eval evidence: run `pnpm eval <suite> verify` for the five suites after the prose edit. Report any freshness debt from `src/shared/requirement-deltas.md` per the pragmatic test and release policy. No new eval scenario.

## Assumptions and open points

- Assumption (verified in code at `56a02733`): no forge helper op closes a PR. `pr-comment` exists but is not used, by maintainer decision.
- Assumption (verified): `observe` of a `pr` attempt reads the forge live (`pr-read` by number, else `pr-list` by head). It accepts a descendant PR head only through `containsDelivery`, and it requires the exact head for an unbound PR. Verifying a merged PR needs the GitHub merge event (`historicalMerge`). On Forgejo, `observe` stops with `merge-target-unverified`.
- Assumption (verified): recording an attempt marks every earlier attempt replaced, so a record has at most one unreplaced attempt.
- Assumption (verified): `processHiddenPullRequest` leaves completed records out of its delta matches, so the fence runs before that filtering. The forge-squash CLI turns a `HiddenRequirementDeltasError` into `{status: 'blocked', reason}`.
- Assumption (verified): `deliver`'s local path commits selected changes onto a fresh branch cut from the refreshed base, and never merges an already-committed branch. The handover is therefore an operator procedure.
- Assumption (verified): the forge-squash claim store records the forge response before returning a `forge-policy` block with `mutationMayHaveSucceeded: false`. The implementing run reads the exact refused-response field from that store, the same one `requireSquashReplay` uses.
- Assumption: GitHub marks a PR merged once its exact head is pushed to its base. Forgejo does so only when manual-merge detection is enabled for the repository. The plan does not depend on either, because the report line tells the user to close a PR the forge does not mark.
- Assumption (verified by keyword search, not exhaustively): no existing test covers the kept-branch handover. Real local-merge CLI tests already exist. The untested path is the PR-to-local-merge handover.
- Not in scope:
  - closing or annotating the PR;
  - a reverse handover back to `pr`;
  - a `deliver` completion for an already-committed branch;
  - workflow integration in `deliver`, `worktree-integration` or `merge-gate` beyond the shared prose rule;
  - verifying Forgejo merges;
  - delta-free records;
  - the user guide;
  - the ADR `docs/adr/merging-requirement-deltas-in-the-delivery-branch.md`, which does not describe attempt transitions.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         3 |    2 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Architecture, Critical (decided): no shipped workflow can produce the exact PR branch and head, because `deliver`'s local path commits onto a fresh branch. Decision: the handover is a documented operator procedure in `requirement-deltas.md`, and the `deliver-local-merge.md` change is dropped.
- Architecture, Important (decided): a handover cannot be undone, and `discard` refuses a record with a `local-merge` attempt. Decision: the handover is one-way, needs explicit user confirmation, and says so in the prose and the refusal.
- Error cases, Important (decided): the predicate ignored `forgeSquash` claims. Decision: the handover is admitted only after a definitively refused forge response.
- Error cases, Important (incorporated): the Forgejo statements were wrong. Merged-PR observation needs GitHub, so the race guard and replay are stated per provider, and the Forgejo limit is documented.
- Error cases, Important (incorporated): merge-gate or iterate could still push to a fenced PR. `delivery-replaced` is now a terminal local handback with no repair or base-sync push.
- Testability, Important (incorporated): the squash path reports `{status: 'blocked', reason: 'delivery-replaced'}`, not an error code. The acceptance criteria and the fence now state this.
- Data protection, Note (incorporated): the "public handback" wording is replaced by the local-only envelope rule.
- Error cases, Note (incorporated): race-guard outcomes are stated for a fetched descendant head, an unfetched push and a force-push.
- Scope, Note (incorporated): the deferred `discard` and `rollback` check is settled. Recovery after a forge merge that follows the local merge is Git-only.
- Error cases, Note (incorporated): a merged handed-over PR now gets a replay-by-number message, and the outcome no longer claims recoveries for refusals that `observe` raises.
- Scope, Note (incorporated): delta-free records are stated as unchanged and out of scope.
- Maintainability, Note (incorporated): `verifyRecord` validates the `handedOver` marker, and the race guard reads `handedOver.head`.
- Testability, Note (incorporated): earlier rounds now include `pnpm test:workflow-contracts src/shared/requirement-deltas.md`.

### Review history (2026-12-16, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         3 |    0 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- Architecture, Critical (incorporated): the handover pinned the binding-time PR head, so a PR with later pushes could never be handed over. It now requires the current observed head and leaves lineage to `observe`.
- Architecture, Important (incorporated): later recordings skipped the replaced PR attempt. The `handedOver` marker keeps it constraining while the PR is open.
- Error cases, Important (incorporated): the race guard now also stops on a PR head that moved after the handover.
- Error cases, Important (incorporated): a forge merge between the local merge and the push is now an edge case with a local push warning.
- Error cases, Important (incorporated): an unbound PR attempt gets its binding at the handover, so the race guard can observe it.
- Testability, Important (incorporated): the fence now runs before completed records are filtered out, so `delivery-replaced` holds before and after completion.
- Testability, Important (incorporated): the acceptance criteria and the `unmet` tokens now agree, and the `route` token is unambiguous.
- Architecture, Note (incorporated): the fence is limited to handed-over attempts.
- Maintainability, Note (incorporated): removed the impossible several-unreplaced-attempts case and the redundant "later unreplaced attempt" condition.
- Data protection, Note (incorporated): `delivery-replaced` was documented as a terminal local handback.

## Open points

- No open points.

## Build completion

**Requirement:** An open hidden requirement-delta PR that the forge route cannot merge can be handed over, after explicit confirmation, to a local merge of exactly its current head. Refusals at the former "still active" site now name the unmet condition and both recoveries, and a handed-over PR is fenced from every further workflow check or merge.

### Architecture decisions

- The handover is a one-way transition recorded on the PR attempt as `handedOver: {number, head}`. A handed-over attempt keeps constraining later recordings while its PR is open, and only a fresh exact-head local merge can move the marker.
- A forge-squashed PR qualifies only when its latest durable squash claim holds an explicit refusal. The hidden core reads that store through a new delivery-core adapter, `forgeSquashRefused`, next to `requireSquashReplay`. This adapter is the one deviation from the plan's file list, because the hidden core cannot reach the claim store directly.
- The fence (`delivery-replaced`) runs before delta and receipt filtering and before squash qualification, so it holds for pending and completed records on the by-number path. Keyed operations on a completed record return the terminal `completed` status first, as before.
- After a refused squash, a PR merged on the forge cannot be replayed. The merged-PR messages therefore name manual reconciliation, with `details.reason: 'squash-refused'`, instead of replay by number.

### Affected files

- `src/scripts/requirement-deltas-hidden-core.mjs`: handover predicate (`handoverUnmet`, `squashRefused`), marker validation (`validHandover` in `verifyRecord`), refusal messages and details, fence (`requireNotHandedOver`), race guard (`requireHandedOverPullRequests`), merged recovery advice (`mergedRecovery`).
- `src/scripts/requirement-deltas-delivery-core.mjs`: `forgeSquashRefused` adapter.
- `src/shared/requirement-deltas.md`: one paragraph in "Hidden delivery" with the procedure, the fence, the terminal local handback, the conditional push report line and the manual-reconciliation limits.
- `test/requirement-deltas-hidden-core.test.mjs`: handover, fence, race-guard, refusal-token, marker-validation and kept-branch tests.
- `test/unattended-planning-contract.test.mjs`: one frozen-inventory row for the new confirmation line, using the existing downstream-delivery association.

### Implementation details

- On admission, `recordHiddenDeltas` writes `handedOver` and fills a missing `binding` from the observed PR. Every new refusal keeps the code `delivery-unresolved`, with `details.unmet` as one of `route`, `repository`, `target`, `branch`, `head` or `forge-squash`.
- The race guard re-observes every handed-over PR before a local merge saves its `mergeAttempt`. A closed PR continues, and an open one continues only at exactly the handed-over head that equals the local attempt's head. A merged PR, a moved head or a stale local attempt fails `delivery-conflict`, and errors from `observe` propagate.
- `deliver-local-merge.md`, the user guide and the ADR are unchanged, as the plan's scope requires.

### Test results

- **Full suite** (Phase 5, `pnpm agent:check && pnpm test && node build.mjs && pnpm test:distribution`): `agent:check` passed. `pnpm test` ran 9499 tests with one new failure: the frozen question inventory, which needed a row for the new confirmation line. That stopped the chain before `node build.mjs` and `pnpm test:distribution`.
- **After the correction round, targeted at the current tree:** all exit 0.
  - the inventory test by identity;
  - the requirement-deltas and unattended-planning tests (166);
  - `pnpm test:workflow-contracts` for the changed sources (333);
  - the further contract tests that read the changed sources (980);
  - `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution`.
- **Behavioural eval evidence:** `pnpm eval <suite> verify` for `merge-gate`, `iterate`, `next-steps`, `build-context` and `focus` exited 0 with no integrity blockers. Freshness debt is pre-existing and broad; `merge-gate` and `iterate` likely load the changed fragment.

### Pending post-merge criteria

- None.

### Review result

One routed Node.js review found six Notes and no Critical or Important findings. All six were fixed in one incorporation pass and confirmed resolved by a scoped re-check.

## Review findings

**Date:** 2026-12-16
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     6 |
| Open / Not implemented |     0 |
