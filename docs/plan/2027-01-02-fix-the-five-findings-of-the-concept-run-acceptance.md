# Fix the five findings of the concept run acceptance

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** A correctable slip in a gate call or a plan no longer costs a whole work package, a wait that was ended from outside is noticed and continued, and the squash rules no longer lead to a refused first call.

**Changes**

1. **Entry gate without `checkout`:** the entry gate section names the field, and a gate call refused as `INVALID_INPUT` may be corrected and repeated once. Every other failed gate call stays as it is today.
2. **Scored decision in the wrong section:** planning reads its own decision block with the existing helper before it finishes and corrects it. A plan whose block cannot be read is no longer recorded as finished.
3. **Plan status line outside the header:** counts as unclear. None of the 400 plans in the repository is affected.
4. **Wait ended from outside:** the waiter ends when the recorded wait is over, and the observer recognises a settled or archived package thread although its recorded wait still runs. It sends that thread one fixed neutral message, so that the thread continues and repeats an interrupted check once. It looks every 60 minutes instead of 110. This recognition is built only for a provider on which the trial proves it.
5. **Squash title with `(#N)`:** the texts name the exact title per route, and the helper names the cause of its refusal.

**Non-goals:** no change to who approves a plan, to the three attempts per package stage, to the format of decisions, or to the squash subject that lands in the history; no heartbeat for background commands.

**Decisions**

- All five fixes go into one pull request against the shared branch of the concept, one commit per finding.
- Finding 4 relies on what T3 Code shows about a thread. A short trial on T3 Code proves that first, on Codex and on Claude, with two throwaway threads.
- The observer may send a package thread a message in this one case (maintainer's decision).
- The waiter of an implementation thread ends after 60 minutes, as for planning threads (maintainer's decision).

**Risks**

- Finding 4 loosens a rule that prevents double work. Only a settled or archived thread without a running turn and without a listed background task qualifies.
- Package 10 (pull request #1139) changes some of the same files. Whichever lands second resolves the conflicts.
- If the trial fails or does not run for a provider, finding 4 is fixed there only in part and stays listed as open.
- The change to `merge-gate` texts makes recorded behavioural evidence outdated.

## Requirement

The acceptance runs of work package 9 left four open findings, documented in `docs/developer-guide/t3-unattended-run-acceptance.md` "Open findings", and a fifth one that appeared twice while merging pull requests #1140 and #1138. All five are defects in existing behaviour, so the workflow is Bugfix.

| #   | Observed                                                                                                                                           | Verified cause                                                                                                                                                                                                                                                      |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A package was lost because the implementation thread called the entry gate without `checkout` (`INVALID_INPUT`).                                   | `src/shared/autopilot-intent-gates.md` "Entry gate" step 2 names `gate` and `headOid` only. "Gate call" in the same file names `checkout`, but makes every failed call a stop. The helper writes nothing when it refuses the input, so a corrected call would pass. |
| 2   | A package was lost because its scored decision stood under `## Assumptions` instead of `## Assumptions and open points` (`MACHINE_BLOCK_INVALID`). | The only reader is `extractDecisions` in `src/scripts/autopilot-core.mjs`, and it runs first at implementation. `plan-lint` does not look at the block, and `package-plan-record` does not either.                                                                  |
| 3   | A plan status line outside the header area is accepted.                                                                                            | `classifyStatus` in `src/scripts/plan-lint-core.mjs` takes exactly one line anywhere outside code fences. `src/shared/plan-status.md` says "in their header", but its rule does not.                                                                                |
| 4   | After package threads were settled by hand, the run would have noticed the killed background commands only after about two hours or more.          | `thread-wait` ends at its own limit (60 or 110 minutes), not when the recorded wait is over. At the limit a wait that still runs gets a new waiter without a look at the thread. "Reading the thread" puts a current wait before everything T3 shows.               |
| 5   | `forge-squash-merge` was called twice with the title plus ` (#N)` and refused with `forge-policy`, `mergeState: clean`.                            | `src/shared/requirement-deltas.md` asks for the title as condition 9 checked it. `src/shared/merge-gate-delegated-run.md` Phase 5 describes the pinned subject with ` (#N)` right after the qualified route. The refusal does not name the cause.                   |

## Outcome checkpoint

**Primary source:** `docs/developer-guide/t3-unattended-run-acceptance.md`, "Open findings", and the merges of pull requests #1138 and #1140.
**Original outcome:** The five findings are fixed with tests, finding 4 for every provider whose trial proved the recognition, and no safety rule of concept runs or of merging is weakened beyond what the approval view states.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** None yet.
**Continuation decision:** None.

## Architecture decisions

- **One correction for malformed gate input, no general retry.** `INVALID_INPUT` is the code for a malformed call; the helper refuses it before any write. Errors about state, approval or the forge keep their meaning and stay final.
- **Use the existing reader for the decision block.** `decision-extract` already checks markers, section and every record, and it only reads. Calling it at the end of planning covers more than a new lint field, and no second parser appears. `plan-lint` cannot import it, because `autopilot-core` already imports `plan-lint-core`.
- **The header ends at the first heading of level 2 or deeper,** as `readHeaderValue` already defines it for the Base branch and Concept package fields. The status rule uses the same boundary.
- **A settled or archived thread is positive evidence that its background command is gone.** In all recorded cases settling or archiving ended the command at the same moment. So far this is recorded for Codex only; the trial covers Claude. An empty `pendingBackgroundTasks` is required in addition, but is never enough alone, because its reliability is not proven.
- **Continue the thread instead of launching it anew.** A message keeps unfinished work and the attempt, and it worked on three of three Codex threads in run R5. A new launch would lose both, and it would need a looser `WAIT_CURRENT` protection, which stays untouched.
- **The settling must be newer than the wait.** A thread that was settled, continued and then recorded a new wait may still look settled. The ledger holds the start of the wait, so the two times are compared.
- **No heartbeat or process check.** The command-run record names a session and no autopilot run, and it covers no capacity hold (`docs/adr/concept-run-record.md`).
- **The squash helper keeps comparing with the exact title.** The comparison protects against a title that changed after condition 9 checked it.

## Affected files

| File                                                                                                                          | Description                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/autopilot-intent-gates.md`                                                                                        | Finding 1: name `checkout` at the entry gate; one corrected repeat after `INVALID_INPUT`                                                                                     |
| `src/shared/autopilot-concept-package.md`                                                                                     | Finding 1: name the field where the implementation stage points to the gate; finding 2: the new refusal of `package-plan-record`; finding 4: waiter limit in the launch text |
| `src/shared/unattended-planning.md`, `src/shared/scored-decisions.md`                                                         | Finding 2: read the decision block in "Completion" step 1; allow `decision-extract` as a read-only check in planning                                                         |
| `src/scripts/autopilot-core.mjs`                                                                                              | Finding 2: `package-plan-record` refuses an unreadable block                                                                                                                 |
| `src/scripts/plan-lint-core.mjs`, `src/shared/plan-status.md`, `src/shared/plan-lint.md`                                      | Finding 3: header boundary and its new `statusReason`                                                                                                                        |
| `src/scripts/concept-run-core.mjs`                                                                                            | Finding 4: `thread-wait` ends when the recorded wait is over; `package-collect` returns the wait with `pending`; the limit in the launch message                             |
| `src/shared/concept-run-thread-wait.md`, `src/shared/autopilot-concept-run.md`                                                | Finding 4: recognise and continue a wait that was ended from outside; waiter limit of 60 minutes                                                                             |
| `src/shared/concept-run-rules.md`, `src/shared/top-level-gate-run.md`, `src/shared/full-suite-limits.md`                      | Finding 4: the package thread's rule after the message, with one repeat of the interrupted gate in the same slot                                                             |
| `src/scripts/requirement-deltas-forge-squash-github-core.mjs`, `src/scripts/requirement-deltas-forge-squash-forgejo-core.mjs` | Finding 5: name the cause of a title mismatch                                                                                                                                |
| `src/shared/requirement-deltas.md`, `src/shared/merge-gate-delegated-run.md`                                                  | Finding 5: exact subject per route                                                                                                                                           |
| `docs/adr/concept-run-record.md`                                                                                              | Finding 4: dated amendment                                                                                                                                                   |
| `docs/developer-guide/t3-unattended-run-acceptance.md`                                                                        | Trial result; "Open findings" names the fixes                                                                                                                                |
| `docs/developer-guide/t3-acceptance-runs.md`                                                                                  | Finding 4: when the waiter ends, and the limits in the run descriptions that rely on 110 minutes                                                                             |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/plan-conventions.md`                                            | Only where they describe the changed behaviour                                                                                                                               |
| `test/`                                                                                                                       | Tests listed in the validation plan                                                                                                                                          |

## Implementation details

### Approach

1. **Trial for finding 4, before any text or code for it.** One throwaway Codex thread and one throwaway Claude thread each start a background command of ten minutes and end their turn. Each thread is then settled. Record per provider: the fields that `t3_thread_list` and `t3_thread_read` return before and after, the time it gives for settling and for archiving, whether the command ended, and whether a message makes the thread continue and clears the settled state, and what the woken thread sees of its old task (an exit code, an unknown session, or no longer running). Archive is tried once on each provider. The threads start only with the maintainer's agreement.
   - If T3 Code does not show a settled thread reliably on a provider, gives no usable time, or the trial does not run there, the recognition is not built for that case. The helper part of finding 4 remains, and the guide keeps the finding open for that provider.
2. **Finding 1.** "Entry gate" step 2 names `checkout` with the same condition as "Gate call": every source except a plan pull request, outside hidden mode. The paragraph on failed calls in "Gate call", which covers both gates, gets its second exception beside `DECISIONS_NOT_RECORDED`: after `INVALID_INPUT` the caller reads the field rules again, corrects the call and repeats it once. A second refusal is the stop of today.
3. **Finding 2.** In "Completion" step 1, in scored decision mode, call `decision-extract` with the absolute plan path after the last edit of that step: after the final lint and, in the `plan` entry, again after every correction of the publication scan, which may reword text inside the block. A refusal is corrected in the plan within one correction round: the block moves or its form is repaired, while labels, scores and choices stay. Formatting, lint, scan and extraction then run again. A plan whose run applied decisions but has no block counts as refused too. What remains refused ends planning with a named `ABORT`.
   - `unattended-planning.md` ("call only `decision-classify`") and `scored-decisions.md` (the parent extracts) allow this call as a read-only check. Planning still writes no decision into the ledger.
   - As a backstop `package-plan-record` reads the block as well and answers `PLAN_REFUSED` with the blocker `decision-block-invalid` and the reader's message, before it writes.
4. **Finding 3.** `classifyStatus` still counts every status line outside fences, so that `duplicate` keeps its meaning. A single line behind the header boundary returns `unclear` with the reason `outside-header`. The boundary is one shared function with `readHeaderValue`.
5. **Finding 4, helper.** `thread-wait` ends with `limit` and `overdue: true` at the first reading that shows a wait as over which an earlier reading of the same waiter saw as current. This covers a wait recorded after the waiter started, which is the normal case. A renewed or cleared wait resets it. A wait that is already over at the first reading runs to the limit as today; otherwise a thread in a long turn would return at once again and again.
6. **Finding 4, observer.** At every `limit`, and for every open dispatch of a restarted command, the observer reads the thread in T3 Code before it starts a new waiter. Its wait was ended from outside when all of these hold: the ledger is open and holds a current wait, the thread was settled or archived after the wait began, no turn runs, and `pendingBackgroundTasks` is empty. This is a stated exception to step 1 of "Reading the thread" and to the `limit` row of the result table. Then:
   - The observer sends the thread one message through `t3_thread_send` with a fixed text: its background command was ended from outside, it checks its state and goes on. The text holds no instruction beyond that, and nothing from the plan or the ledger.
   - One wait never gets a second message, also after a restart. The package thread is the lasting proof: before sending, the observer reads its messages, and if the fixed text is already there after the start of the wait, or the messages cannot be read, it sends nothing. The observer's own wisdom file is no proof, because a restarted session gets a new one. A new waiter follows in every case.
   - So that a restarted observer knows the wait, `package-collect` adds the ledger's `wait` with `overdue` to its `pending` answer. `WAIT_CURRENT` stays unchanged.
   - A thread that has not continued stays protected by its recorded wait. Once that is over, the ordinary rules for an ended thread apply.
   - The rule in `autopilot-concept-run.md` "Never argue with a thread or send it a message" names this one exception.
   - **The package thread gets a fixed rule for this message.** Today's rules for a message wake would wait for the dead task again or end in a blocker, because they forbid a rerun of the full suite. New rule: after this message the thread checks its background task first. When the host confirms that it no longer runs and left no result, the thread releases the command record, sends `wait-record` with `none`, and repeats the gate once from its start. The repeat takes the place of the interrupted launch in the same full-suite slot. A second loss follows today's path. A capacity hold already has its rule: it waits out the rest of the 30 minutes.
   - `limitMinutes` becomes 60 for both stages, with a background timeout of 65 minutes. The helper's upper limit of 110 stays. The sentence in the launch message and in `autopilot-concept-package.md` that names both limits becomes "up to 60 minutes".
7. **Finding 5.** Phase 5 of the merge gate and the two sentences in `requirement-deltas` state the subject per operation: `forge-squash-merge` takes the title verbatim, nothing added and nothing removed; `pr-merge` and `pending-merge` take the pinned subject with it. Both adapters add `cause: "subject-differs-from-title"` to a refusal that has this cause.
8. Keep the text of eagerly loaded fragments and tools line-neutral where possible, because their context budgets are nearly used up; otherwise raise `contextBudget` in the affected `src/tools/*.md` within its rule.
9. Update the guides, the ADR and the developer documentation, then run the checks.

### Edge cases

- **A plan-pull-request source** still passes no `checkout`; passing one stays `INVALID_INPUT`, and the single repeat covers this slip as well.
- **A gate stop already recorded** is never reopened by a corrected call.
- **The plan has no decisions:** `decision-extract` returns `absent`, and nothing changes.
- **Duplicate status lines,** one in the header and one below, stay `duplicate`.
- **A status line under the title but before the first `##`** stays valid, also with other fields around it.
- **The observer thread itself was settled:** its waiters are gone too, so nothing wakes it. The next start of the command checks all open threads at once.
- **Settling as a wish to stop:** the run cannot tell it from tidying up and continues the thread. Whoever wants to end a run stops it in the observer's thread. The guide says so.
- **A settled thread that closed its ledger** is an ordinary finished thread. The ledger is read first.
- **The refusal of `forge-squash-merge`** still ends the merge part of that gate run. The named cause improves the report; the corrected wording prevents the call.
- **A healthy capacity hold or gate** never reaches `overdue`, because the recorded end lies ten minutes behind the command's own limit.

## Acceptance criteria

- [ ] A gate call (entry or pre-delivery) that was refused with `INVALID_INPUT` can be corrected and repeated once without a blocker, and the entry gate section names `checkout`; every other failed gate call except `DECISIONS_NOT_RECORDED`, and a second refusal, still stops.
- [ ] A scored decision in the wrong section is reported and corrected before planning ends, and `package-plan-record` refuses such a plan without writing the ledger.
- [ ] `plan-lint` returns `unclear` with `outside-header` for a single status line behind the header, and returns `outside-header` for no plan in `docs/plan` and `docs/plan/archive`.
- [ ] `thread-wait` returns `limit` with `overdue: true` at the first reading after the recorded end of a wait that an earlier reading saw as current, also when the wait was recorded after the waiter started.
- [ ] The observer rules say how a settled or archived package thread with a current wait is recognised and continued with at most one message per wait, only for providers whose trial proved it, and the guide records the trial result for Codex and Claude; a provider without that proof stays listed there as open.
- [ ] The rules of the package thread say that, after this message, an interrupted gate without a result is repeated once in the same full-suite slot and is no blocker, and that a second loss follows today's path.
- [ ] `package-collect` returns the recorded wait with `pending`, and still refuses `threadEnded: true` during a current wait with `WAIT_CURRENT`.
- [ ] Every current text states a waiter limit of 60 minutes for both stages; recorded results of earlier runs stay as they are.
- [ ] Every text states one subject for `forge-squash-merge`, the exact title, and its refusal for a different title names the cause on GitHub and Gitea.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- `test/autopilot-core.test.mjs`: the gate accepts a corrected call after a missing `checkout`, with an unchanged ledger in between; `package-plan-record` refuses a misplaced and a malformed block with an unchanged ledger, and accepts a valid and an absent one.
- `test/approved-plan-implementation-contract.test.mjs`: the sentence on failed gate calls with its exceptions, and `checkout` in the "Entry gate" section.
- `test/plan-lint.test.mjs`: status line before and behind the first level-2 and level-3 heading, duplicate, fenced; one test asserts that no plan of the repository returns `outside-header`.
- `test/concept-run-core.test.mjs`: with the injected clock, a wait that is recorded after the waiter started and ends during it, one that was already over at the first reading, one that is renewed or cleared, and no wait. In the existing case "limit with no wait, a current wait or an overdue wait" only the overdue row changes, because it now ends earlier. `package-collect` returns the wait with `pending`. The launch message names 60 minutes, and the test for the upper limit of 110 stays.
- `test/concept-package-planning-contract.test.mjs`: the launch sentence, the `limitMinutes` form, and the package thread's rule after the message.
- `test/scored-decisions-contract.test.mjs`: the sentences on who calls `decision-extract`; in "Completion" its place after the last edit, the one correction round, the missing block and the `ABORT`.
- `test/no-improvised-polling-contract.test.mjs`: the rule for a thread that was settled from outside with its conditions and the single message, the changed step for `overdue: false`, and the limits and background timeouts.
- `test/pr-delivery-git-core.test.mjs` (GitHub) and `test/requirement-deltas-forge-squash-gitea.test.mjs`: a title with ` (#N)` is refused with the cause, and nothing is sent.
- `test/workflow-contracts.test.mjs`: the sentences on the subject per route.
- Manual: the trial of step 1.
- `pnpm eval all verify` reports which recorded evidence became outdated; the result goes into the pull request.

## Assumptions and open points

- Verified code state: build commit `742b8e4d`. The tip `7f8753b7` of the shared branch adds only documentation to it.
- Verified: both ledgers of the lost packages hold the errors named above.
- Assumption: package 10 (#1139) may land before or after this plan. This plan does not wait for it.
- Assumption: the plan stays one pull request, because each fix is small and separate commits keep them reviewable.
- Not covered: the delegated gate worker that ended early once. It was seen once and has no known cause.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    3 |

### Findings

- Error cases, Important: a thread that was settled, continued and waits again could be taken for a lost one. Incorporated: the settling must be newer than the wait.
- Testability, Important: criterion 1 contradicted the existing repair of `DECISIONS_NOT_RECORDED` and named only the entry gate. Incorporated.
- Architecture, Important: the approval view promised the recognition although it can fall away for a provider. Incorporated in the changes, the risks, the outcome and the criteria.
- Testability, Note: some criteria had no named test or assertion. Incorporated in the validation plan.
- Scope, Note: `t3-acceptance-runs.md` was missing. Incorporated in the affected files.
- Maintainability, Note: context budgets are nearly used up. Incorporated as step 8.
- Error cases, Note: the refusal of a plan dropped the reader's message. Incorporated in step 3.
- Maintainability, Note: "without ` (#N)`" was ambiguous for a title that ends that way. Incorporated in step 7.
- The maintainer's two decisions on finding 4 are incorporated in the architecture decisions, step 6, the edge cases and the criteria. The re-check of these parts found:
  - Error cases, Important: without its own rule the woken package thread would end in a blocker. Incorporated in step 6 and the criteria.
  - Architecture, Important: the wisdom file does not survive a restart. Incorporated: the package thread's messages are the proof.
  - Architecture, Important: a restarted observer cannot read the start of the wait. Incorporated through `package-collect`.
  - Scope, Important: places and tests that state 110 minutes were missing. Incorporated.
  - Testability, Note: the trial did not record what the woken thread sees of its task. Incorporated in step 1.
  - Maintainability, Note: the sentence on the changed `thread-wait` test was imprecise. Incorporated.

## Open points

- No open points.
