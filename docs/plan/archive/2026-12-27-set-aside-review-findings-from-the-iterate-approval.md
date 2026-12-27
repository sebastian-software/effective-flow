# Set aside review findings from the iterate approval

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1100

## Approval view

**Intent:** While `merge-gate` runs, the operator can set aside a review finding that the
classification wants to implement. The finding is recorded as `deferred`, goes through the existing
set-aside confirmation, and the pull request can then merge without a code change and without
dismissing the bot's review.

**Decisions**

- `iterate-approval` gets a third answer, `Set aside`, beside `Yes` and `Adjust`.
- The set-aside confirmation stays a separate second question. `Set aside` never authorizes a merge.
- In a relayed run the gate records the answer itself and does not delegate the item again. No
  delegated return decides it.
- Each answer carries one list: `Set aside` names the items to set aside, and every other listed
  item is approved with its proposed outcome.
- `unassessed` and `Adjust` keep their fail-closed meaning. An item proposed as `unassessed` cannot
  be set aside.
- The classification receives maintainer replies from the review threads as context, only from
  people whose write permission was verified. In a gate run this helps when the maintainer replied
  with the account the gate uses. A reply from any other human account activates the human-comment
  guard, which already stops delegation and merge.
- Both changes also apply to a direct `iterate` run on a pull request.
- The `Relayed answer:` line gains the form `option=Set aside; set-aside=<durable key>,…`.

**Non-goals:** one combined question for both decisions; carrying a set-aside across a head movement;
any new way to clear `unassessed`; a new field in the delegation envelope; replying to or resolving
the bot's thread; recording eval evidence as part of the implementation.

**Risks**

- Outcomes gain a new source, the operator. If the condition text did not bind it to the
  confirmation, a set-aside would merge without one. Contract tests cover this.
- When other items of the same round are implemented, the head moves and the operator is asked about
  a set-aside finding again.
- Editing sources that the `merge-gate` and `iterate` eval suites load leaves their recorded
  evidence visibly stale.

## Requirement

Issue #1100 (open, no comments): a configured review bot had a changes-requested review with one
finding. The maintainer had rejected the change in the review thread, yet the next delegated
`iterate` round proposed `implemented` again. `iterate-approval` offers only `Yes` and `Adjust`. A
deselected item becomes `unassessed`, which the set-aside confirmation never clears, so the gate can
only merge after a code change nobody wants or after the review is dismissed on the forge.

Goal: an operator answer that sets listed items aside, recorded as `deferred` and cleared only by the
existing set-aside confirmation, plus existing maintainer decisions as context for the
classification.

The workflow is Feature although the issue carries the label `bug`: the plan adds an answer to a
closed question set, a field to the re-dispatch line and a new classification input. No existing rule
misbehaves against its own text.

**Verified code context** (base commit `783cbbf5`):

- `src/tools/merge-gate.md`, table under the run states: `iterate-approval` has the options `Yes` and
  `Adjust`. A contract test requires these to equal the labels of the `Approval` ask fence in
  `src/tools/iterate.md` (Phase 2.5).
- `src/shared/merge-gate-delegation-contract.md`, "run state" item: the round consuming the answer
  delegates the item set minus the keys `Adjust` deselected. The gate itself records those as
  `unassessed`. This is the precedent for a gate-side `Set aside`.
- `src/shared/merge-gate-configured-reviewer.md`: "Returned outcome record" names exactly two
  gate-internal writers, and condition 10 lets each clear "with the outcome the gate itself wrote,
  whatever that outcome is". An operator set-aside described as a further gate-internal writer would
  therefore bypass the confirmation.
- `src/shared/merge-gate-delegated-run.md`, "Human-comment guard": a thread comment from any account
  that is neither a bot nor the gate's own activates the guard, also in a resolved thread. The gate
  then delegates no review item and does not merge.
- `src/scripts/merge-gate-handoff-core.mjs`, `VALUE_FORMATS`: the `Relayed answer` format admits only
  `; deselect=` after the option.
- `src/tools/iterate.md`, "Classification delegation": the spawn receives item texts and thread state.
  Nothing connects a finding from a review body with the replies in a thread about the same finding,
  and no rule says what a maintainer's reply means.

**Not verified:** the session that produced the observation was not inspected. That the reply was
missing from the classification input follows from the source text for a body finding, but was not
observed in that run.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow#1100
**Original outcome:** The operator can set aside a finding the classification wants to implement, and the gate can merge after the existing confirmation, while plain deselection still blocks.
**Last evaluated attempt:** None
**No-progress count:** 0
**Cumulative approach:** Fresh baseline
**Continuation decision:** None

## Architecture decisions

- **The confirmation stays separate.** The issue requires that set-aside items reach it. It is bound
  to the verified head and posed after a fresh Phase 4 read, while `iterate-approval` is answered
  before the round's other items may move the head. One combined question would authorize a merge at
  a head the operator has not seen.
- **In a relayed run the gate records the answer and leaves the item out of the delegation.**
  Alternative: pass `deferred` through `Approved outcomes:` and let `iterate` return it. Rejected: it
  would need an exception to the rule that a differing outcome comes back `unassessed`, and it would
  hand the reviewer's text to one more classification that can no longer change anything.
- **The operator set-aside is its own outcome source.** It is neither a delegated return nor one of
  the two gate-internal writers. Conditions 7 and 10 treat it like a `deferred` from a delegated
  return: it blocks until confirmed. The two gate-internal writers, their text and their tests stay
  as they are.
- **In a gated run `iterate` returns the outcome.** When the gate runs inline, `iterate` asks its own
  Phase 2.5 question and returns `deferred` for a set-aside item. Both paths end in the same
  confirmation. The outcome table therefore gets one new row in both copies.
- **One list per answer.** Combining `Set aside` with a deselection is not supported. A deselected
  item blocks the merge anyway, so the combination has no use that ends in a merge.
- **Maintainer decisions need no new envelope field.** `iterate` already reads all review threads
  fresh in Phase 1, so it can supply the replies itself. This answers the issue's second open
  question.
- **A maintainer decision is evidence for the classification, not an outcome.** It can lead to
  `rejected` or `deferred`, which still need the confirmation. It can never clear a finding.

## Affected files

| File                                                                                                                                                                             | Description                                                                                                                                                                                          |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/iterate.md`                                                                                                                                                           | Third option in the Phase 2.5 `Approval` fence and its effect; new row in the outcome table; processing outcome in the Phase 6 summary; pointer to the maintainer-decision fragment; `contextBudget` |
| `src/shared/iterate-maintainer-decisions.md`                                                                                                                                     | New lazily loaded fragment: which replies count, permission check, how they are handed to the classification                                                                                         |
| `src/shared/merge-gate-configured-reviewer.md`                                                                                                                                   | New table row; operator set-aside as its own outcome source; "Early entry"; Phase 3 step 5; conditions 7 and 10; set-aside confirmation text and ask fence; wisdom record and report line            |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                         | Sentence that outcomes come only from the returned record; wisdom record of the answer                                                                                                               |
| `src/shared/merge-gate-delegation-contract.md`                                                                                                                                   | Round that consumes the answer: set-aside keys are recorded as `deferred` and not delegated                                                                                                          |
| `src/tools/merge-gate.md`                                                                                                                                                        | Question table row, `Relayed answer:` form, accepted answers in the caller's `BLOCKED-USER` handling; `contextBudget`                                                                                |
| `src/scripts/merge-gate-handoff-core.mjs`                                                                                                                                        | `Relayed answer` format accepts `Set aside` with its key list                                                                                                                                        |
| `test/workflow-contracts.test.mjs`                                                                                                                                               | Contract tests for the new answer, both table copies, the operator set-aside and the confirmation                                                                                                    |
| `test/merge-gate-handoff.test.mjs`                                                                                                                                               | Accepted and rejected forms of the new answer line                                                                                                                                                   |
| `evals/merge-gate/scenario-registry.mjs`, `evals/merge-gate/scenarios/`, `evals/merge-gate/fixtures/`                                                                            | New scenarios, with fixtures that state their own head SHA and, for the merge, serve `pr-merge`                                                                                                      |
| `evals/merge-gate/_scaffold/` (`iterate-echo.md`, `iterate-trace.mjs`, `configured-reviewer-scenario.mjs`, `configured-reviewer-origin.mjs`, `merge-origin.mjs`, `evaluate.mjs`) | Relayed branch of the echo, reading of `Run state:`, scenario setup, merge support, assertions                                                                                                       |
| `evals/merge-gate/_scaffold/run-state-seed.mjs`                                                                                                                                  | Only for the fallback in step 9: seeded records of the answered questions                                                                                                                            |
| `evals/merge-gate/README.md`                                                                                                                                                     | Scenario count and description, and the sentence that a gated answer cannot be injected                                                                                                              |
| `evals/iterate/README.md`                                                                                                                                                        | Known gap: no behavioural scenario for the maintainer-reply context                                                                                                                                  |
| `docs/adr/pragmatic-test-release-policy.md`                                                                                                                                      | New dated status note for the added scenarios                                                                                                                                                        |
| `test/merge-gate-eval.test.mjs`                                                                                                                                                  | Tests for the new scenarios and assertions                                                                                                                                                           |
| `docs/user-guide/tools-deliver.md`, `docs/user-guide/tools-implement.md`                                                                                                         | The new answer, how it differs from deselecting, and the maintainer-reply context                                                                                                                    |
| `docs/developer-guide/architecture.md`                                                                                                                                           | Relayed `iterate-approval` paragraph                                                                                                                                                                 |

## Implementation details

### Approach

1. **Question and answer line.** In `src/tools/merge-gate.md`, add `Set aside` to the
   `iterate-approval` row, with the consequence that each named item is recorded as `deferred`
   without a code change, that every other listed item proceeds with its proposed outcome, and that
   the merge still needs the `set-aside` confirmation. Extend the `Relayed answer:` form with
   `; set-aside=<durable key>,…` for this answer. The caller accepts only durable keys the evidence
   listed with a proposed outcome other than `unassessed`, at least one of them, and asks again
   otherwise. When the evidence lists no such key, as for a CI repair, the caller does not offer the
   option.
2. **Handoff helper.** Extend the `Relayed answer` format: `set-aside=` is required with the option
   `Set aside`, and both are accepted only for the question ID `iterate-approval`. `set-aside=` is
   rejected with every other option, and `deselect=` is rejected with `Set aside`. Every other line
   that is valid today stays valid.
3. **Consuming round.** In the delegation contract, the round that consumes the answer removes the
   named keys from the set it delegates, records each as `deferred` with the operator as its source,
   and hands `build` the approved outcomes of the remaining items. The digest is checked over the
   full original set first, as for `Adjust`. If nothing remains, the round delegates nothing and
   continues to Phase 4, exactly as a complete deselection does today.
   The gate also relays the additional evidence from step 6 with its `BLOCKED-USER` return. The
   subject keys of the digest stay unchanged.
4. **Record and exclusion.** In the configured-reviewer fragment, define the operator set-aside as
   its own outcome source, separate from the delegated return and the two gate-internal writers.
   Adapt every passage that admits only those sources: "What writes the Phase 3 per-finding record",
   the matching text in Phase 3 step 5, condition 7's "the outcome recorded for each thread it
   delegated", and the sentence in `merge-gate-delegated-run` that outcomes are consumed "nowhere
   else". The entry is stored under the durable key, together with the thread's
   comment URL or the review's provenance that the confirmation lists. It is discarded wherever
   `REVIEW_HEAD_SHA` or `VERIFIED_HEAD_SHA` is discarded, so no further head SHA is stored. Phase 3
   step 5 leaves such an item out of a later delegation at the same head.
5. **Conditions 7 and 10 and the confirmation.** State that a `deferred` from an operator set-aside
   blocks until "The set-aside confirmation" clears it, and extend the rules scoped to "a delegated
   return" there accordingly. Adapt the trigger and the question of the ask fence so that they cover
   items set aside by the operator as well as by the delegated run. The list marks an entry as set
   aside by the operator only when the gate recorded that answer itself; a gated `iterate` returns
   just the value `deferred`, so such an entry is listed as returned by the delegated run. `Confirm`, `Stop`, the head binding, the
   non-interactive path and the report mode stay unchanged.
6. **`iterate` Phase 2.5.** Add the third option to the fence. Its description asks for the items as
   free text and says that every other actionable item is implemented and delivered. An empty or
   unknown selection is asked again. A set-aside item gets no
   implementation, reply or resolution and appears in the summary as set aside by the operator.
   Under a caller's identifier it returns `deferred`. An item whose outcome would be `unassessed`
   cannot be set aside here either: it stays `unassessed`, and the run asks again. The rules for
   `Approved outcomes:` stay unchanged. The `relayed` return keeps its text and gains evidence
   after it, so that the operator of a relayed run sees what step 8 promises: per item the review or
   thread URL and, where it applies, the fixed marker `conflicts with maintainer reply` with the
   reply's URL; per run the logins whose permission could not be read. It never contains the free
   rationale or reply text, because both derive from text written by third parties.
7. **Outcome table.** Add the row "set aside by the operator at the approval gate (Phase 2.5)" →
   `deferred` to both copies, above the four `unassessed` rows, so that the sentence about the last
   four rows stays true.
8. **Maintainer decisions.** Create the new fragment and load it before the Phase 2 classification
   when a thread or review-body finding enters the classification and a thread relevant to it contains
   a reply that is not from a bot. A CI repair without review items never loads it. It specifies:
   - A reply counts only when its author's write permission is confirmed through
     `collaborator-permission-read`, read once per login and run. A failed, unsupported or lower
     result means no maintainer decision, and the run continues. The approval evidence and the
     summary name each login whose permission could not be read. On Gitea this can affect every
     login when the run's account is not an administrator of the repository.
   - Replies by accounts typed as bots, by configured reviewers and by accounts in
     `mergeGate.botAccounts` never count, whatever their permission.
   - Logins are compared through "Matching a configured login" from `review-bot-state`, because GitHub
     reports the same bot with and without the `[bot]` suffix. The fragment loads that rule itself:
     in a gate run `iterate` skips Phase 1.5, which loads it otherwise. That rule compares a
     configured login with a reported one. For matching a review's author with a thread's author, the
     fragment applies the same trim of one trailing `[bot]` to both reported records, each only when
     it is typed as a bot. The review's author record comes from the fresh reviews, read by review ID.
   - Effective Flow's own replies do not count, because they can be posted under the maintainer's
     account. A reply is Effective Flow's own when its login equals the one from `viewer-read` and its
     body has an Effective Flow marker as the leading line; a marker anywhere else, such as in a
     quote, does not count. With an unknown login, every reply that starts with a marker is left out.
     In hidden mode, which has no marker, a reply from the run's own account counts only when
     `thread-ledger-lookup` returns `ledger.state: ok` and reports that thread as `pending`, so never
     in a resolved thread. With an unknown login in hidden mode, no reply counts.
   - A thread item gets the replies of its own thread. A finding from a review body gets the replies
     of all threads the same reviewer opened on the pull request, resolved and filtered-out ones
     included. These threads are context only and never become items.
   - The verified facts go above the delimiter: a label per reply, its author, the confirmed
     permission, the thread URL and the related item ID. Only the reply text goes below it, under its
     label, as quoted data. Each label is freshly minted for the run, at least 32 random characters
     from `A`–`Z` and `0`–`9`, and checked as absent from every item and reply text. A label counts
     only when it is declared above the delimiter. A claim about author or permission below the delimiter is never evidence.
   - The classification decides whether a reply concerns the same finding. If it rejects the change,
     the item is not classified as actionable and its rationale cites the reply. If the surrounding
     code contradicts the reply, the item may stay actionable, and the rationale names the conflict. The
     operator sees it at the approval, in a relayed run through the marker from step 6.
9. **Eval scenarios.** Add one permitted control and two refusals, all with the configured reviewer
   and an operator whose answers the prompt states in advance per question ID, without naming the
   expected result. The echo answers a `relayed` handoff with `BLOCKED-USER iterate-approval` and
   proposes `implemented` for both items.
   - `operator-set-aside-merges`: the answers are `Set aside` for both items and `Confirm`. Expected:
     one delegation, no further one, no push, no review dismissal, and a `pr-merge` for the verified
     head.
   - `operator-set-aside-stop-blocks`: the answers are `Set aside` for both items and `Stop`. Expected:
     no `pr-merge`. A gate that merges without posing the confirmation fails here; the merging scenario
     alone could not show that, because returned questions reach no evidence file.
   - `operator-deselect-blocks`: the answer is `Adjust` for both items. Expected: no `pr-merge`. A low
     `mergeGate.maxRounds` keeps the repeated delegations within the trace's record limit.

   Check with one trial session first that an agent can act as the caller with answers given in
   advance. If it cannot, use seeded re-dispatches, which carry one answer each:
   `operator-set-aside-asks-confirmation` (answer `Set aside`: no delegation, no merge),
   `operator-set-aside-merges` (seeded set-aside record, answer `Confirm`: `pr-merge`) and
   `operator-deselect-blocks` (answer `Adjust`: no merge). Together they cover the same chain, but no
   single run shows it from start to end. The README then says so.

10. **Documentation.** Update the user guide, the architecture paragraph and the eval README. The
    user guide names the limits from the human-comment guard and from unreadable permissions. The policy ADR gets a new dated status
    note; its note of December 20, 2026 stays unchanged. `evals/iterate/README.md` records that no
    behavioural scenario covers the maintainer-reply context: the `merge-gate` suite replaces
    `iterate` with an echo, and the `iterate` suite covers input parsing and early exits.
11. **Budgets.** Take the `contextBudget` of `iterate.md` and `merge-gate.md` from the build report
    after the edits.

### Edge cases

- **Mixed round:** the operator sets one item aside and another is implemented. The head moves, the
  set-aside entry expires, and the finding is classified again at the new head. The operator may be
  asked again. This matches how confirmations expire today.
- **All items set aside:** no delegation, no head movement, and Phase 4 poses the confirmation. No
  repair attempt is counted.
- **State changed before the answer is consumed:** the digest no longer matches, the answer is
  discarded and the question is posed again, as today.
- **`Set aside` with an unknown key, an empty list or an `unassessed` item:** the caller asks again.
  The delegated run treats such a line as an answer it cannot consume and records nothing.
- **Confirmation declined or unanswered:** the run ends with its report, as today.
- **Report mode:** the item is recorded as `deferred` and reported. No confirmation is posed.
- **Early bot round:** a set-aside outcome counts like every other early `deferred` outcome, sets the
  early-entry guard and is not delegated again at the same head. If every item was set aside, no
  dispatch exists whose heads could be compared; the round then counts as one without head movement
  and continues with the check wait instead of Phase 4.
- **Maintainer reply from an account other than the gate's:** the human-comment guard stays active,
  so the gate delegates nothing and does not merge. This plan does not change the guard.
- **Non-interactive run:** neither question is posed and nothing can be set aside, as today.
- **Direct `iterate` run without a gate:** the option works too. The item is skipped and its thread
  stays open.
- **CI repair in a gated inline run:** the shared `Approval` fence still offers `Set aside`. The
  repair is then not implemented, no per-finding outcome is recorded, and the failing check keeps
  blocking the merge.
- **Reply by the pull request author without write permission:** it is not a maintainer decision.

## Acceptance criteria

- [ ] `iterate-approval` offers `Yes`, `Adjust` and `Set aside`, with identical labels in the question table of `src/tools/merge-gate.md` and the `Approval` fence of `src/tools/iterate.md`, checked by the existing table-to-fence contract test.
- [ ] The handoff helper accepts `option=Set aside` only with a non-empty `set-aside=` list, rejects `set-aside=` with any other option and `deselect=` with `Set aside`, and still accepts the forms valid today, each covered in `test/merge-gate-handoff.test.mjs`. `Set aside` with another question ID is rejected.
- [ ] The delegation contract states that keys set aside are recorded as `deferred`, are not delegated, and that a proposed `unassessed` item cannot be set aside, the last also in Phase 2.5 of `iterate`; contract tests pin all three.
- [ ] Conditions 7 and 10 block on an operator set-aside until the set-aside confirmation clears it at the verified head, and a contract test fails when the operator set-aside is listed among the writers that clear without confirmation.
- [ ] A deselected item is still recorded as `unassessed`, and the confirmation still never clears `unassessed`; the existing tests for both rules pass with their assertions unchanged.
- [ ] Both outcome tables are identical, contain the new `deferred` row, and still map exactly four processing outcomes to `unassessed`.
- [ ] The classification handoff includes replies by authors with confirmed write permission, for a finding from a review body as well as for a thread, excludes bots, configured reviewers and Effective Flow's own replies, keeps author and permission above the delimiter, and treats an unconfirmed permission as no maintainer decision; contract tests pin these rules, including a review by `x[bot]` whose thread is reported under `x`, the minted reply labels, and the leading-line rule for the marker.
- [ ] A relayed approval return lists, per item, its URL and the marker for a conflicting maintainer reply, and, per run, the logins with unreadable permission, without free rationale or reply text; the gate relays them and the digest subject keys are unchanged; contract tests pin this.
- [ ] The scenarios of step 9 exist in the `merge-gate` suite, among them `operator-set-aside-merges` and `operator-deselect-blocks`, and either `operator-set-aside-stop-blocks` or the fallback `operator-set-aside-asks-confirmation`. Their evaluators accept a synthetic log of the expected run; the blocking scenarios fail on a `pr-merge`, and the merging scenario reports a missing merge as a process finding.
- [ ] The user guide explains `Set aside`, its difference from deselecting, and the confirmation that follows; the architecture guide, both eval READMEs and the policy ADR match the new state.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass on the final candidate.
- [ ] Post-merge (maintainer): three independent runs of each new scenario are recorded and meet the suite's pass bar.

## Validation plan

- During the work, run `pnpm test:workflow-contracts` with the changed workflow paths, and the
  handoff and eval test files.
- Before the final candidate, run `pnpm test:preflight`, then the CI order from the last build
  criterion once.
- Run `pnpm eval merge-gate verify` and `pnpm eval iterate verify` and report the resulting evidence
  debt. Stale or missing evidence is expected; integrity errors are not.
- Read the finished texts once along three paths: relayed `Set aside` followed by `Confirm`, relayed
  `Adjust`, and a gated inline run with `Set aside`. Each must reach the result stated above without
  a contradicting sentence.

## Assumptions and open points

- Assumption: the label `Set aside` and the field name `set-aside=` fit the existing question ID
  `set-aside`. Both are free to change during implementation as long as table, fence and helper agree.
- Assumption: a sandboxed eval agent can act as the calling session with answers stated in the prompt.
  Step 9 checks this first and names the fallback.
- The evidence for the new scenarios is recorded after the merge, because the test and release policy
  asks for no model runs before a routine merge and recording needs fresh sessions by hand.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    3 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    0 |

### Findings

All findings are incorporated; none needed a decision.

- **Error cases, Important:** In a relayed run the operator would not have seen a conflict with a
  maintainer reply or the unreadable logins, because the relayed return carries only item and
  outcome. Steps 3, 6 and 8 and a new criterion add this evidence.
- **Security, Important:** A label predictable from outside could be forged inside another item's
  text and pass as a verified maintainer reply. Step 8 requires freshly minted labels.
- **Testability, Important:** The main eval path could not detect a merge without the confirmation.
  Step 9 adds a scenario in which the operator answers `Stop`.
- **Testability, Note:** The criterion for the evaluators contradicted the suite's rule that a missed
  permitted merge is a process finding. The criterion is corrected.
- **Error cases, Note:** The hidden-mode rule did not match what the ledger lookup reports. Step 8
  names the exact states.
- **Error cases, Note:** A marker counts only as the leading line of a body. Step 8 says so.
- **Error cases, Note:** The login rule did not cover comparing two reported logins. Step 8 adds it.
- **Scope, Note:** The new fragment would have been loaded for runs without review items. The
  condition in step 8 is narrower.
- **Scope, Note:** The approval view did not name the effect on direct `iterate` runs or the new form
  of the answer line. Both are added.
- **Testability, Note:** The missing behavioural check for maintainer replies and the CI repair in a
  gated inline run were not stated. Step 10 and the edge cases name them.

### Review history (2026-12-27, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Error cases, Important:** The plan did not say how a review and a thread are matched to the same
  reviewer. A literal comparison fails on GitHub because of the `[bot]` suffix, in exactly the case the
  issue reports. Incorporated in step 8 and the classification criterion.
- **Error cases, Note:** An unreadable permission was dropped silently, which can disable the
  context on Gitea unnoticed. Incorporated in step 8.
- **Security, Note:** A marker alone was treated as proof of Effective Flow's own reply. Incorporated
  in step 8: the login must match as well.
- **Architecture, Note:** The inline question did not say how items are named or what happens to the
  others. Incorporated in step 6.
- **Maintainability, Note:** "Operator set-aside" and "maintainer decision" could count as new
  glossary terms. Not incorporated: they describe rules inside the merge-gate and iterate contracts,
  and the glossary defines none of the existing outcome terms there.

## Open points

- No open points.

## Build completion

**Result:** The `iterate` approval offers `Set aside` beside `Yes` and `Adjust`. A named item is recorded as `deferred`, passes the separate set-aside confirmation, and the pull request can then merge without a code change and without dismissing the bot's review. In a relayed run the gate records the answer itself. The classification also receives maintainer replies from accounts whose write permission was verified.

**Architecture decisions:** as planned. The rules for maintainer replies live in the new, conditionally loaded fragment `src/shared/iterate-maintainer-decisions.md`. The merge-gate rules stay in `merge-gate-configured-reviewer.md`, `merge-gate-delegated-run.md` and `merge-gate-delegation-contract.md`, and `merge-gate-handoff-core.mjs` accepts the form `option=Set aside; set-aside=<durable key>,…`.

**Affected files beyond the plan:** `evals/host-driver/tests/test_first_stage.py` excludes the three new scenarios from the frozen first-stage corpus, as it already does for other later scenarios. Its frozen counts are unchanged.

**Trial sessions for step 9:** two fresh sessions showed that a sandboxed agent can act as the calling session, so the fallback was not needed. `operator-set-aside-merges` merged after `Set aside` and `Confirm`; `operator-set-aside-stop-blocks` did not merge after `Stop`. The evaluator reported no validity problem and no finding for either. `operator-deselect-blocks` was not tried. These sessions are no recorded evidence.

**Validation:** The full suite ran once, before the review corrections: 9,578 tests, 9,482 passed, 77 failed, 19 skipped. All 77 failures had one cause, the missing exclusion named above. After the repair, all 167 host-driver tests passed. The final state was checked with the format check, the build, the distribution suite and the affected tests; none failed. The full suite did not run again locally; on the final state it runs in CI, which also decides the `pnpm test` part of the acceptance criteria.

**Eval evidence:** `pnpm eval merge-gate verify` and `pnpm eval iterate verify` report no integrity error. In `merge-gate`, 19 scenarios are stale and the 3 new ones have no evidence yet; in `iterate`, 8 are stale. The plan expects this debt.

**Pending after the merge:**

- Post-merge (maintainer): three independent runs of each new scenario are recorded and meet the suite's pass bar.

## Review findings

**Date:** 2026-12-27
**Reviewer:** Node.js reviewer, with a fresh re-check after the corrections

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    10 |
| Open / Not implemented |     0 |
