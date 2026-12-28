# Long tests in unattended threads of a concept run

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#5
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** a thread of an open concept run can run its complete test suite without a person in the
session, and the observer reliably notices when a thread has ended.

1. **Background tests.** A launched thread of an open concept run may hand its long test gate to the
   background and continue with the result. The helper checks the claim against the run's ledger. All
   other unattended sessions stay excluded.
2. **Waiter.** The observer gets a time-limited background command per launched thread. It ends when
   the thread's ledger is closed, when the thread never started, or at its time limit.
3. **End marker.** The closed ledger marks the end of every thread, also of one without a commit, such
   as a planning thread. A commit is checked afterwards and is not the marker.
4. **Visible waits.** A thread records in its ledger that it waits, for what and until when. The
   observer can then tell a waiting thread from a finished one, which T3 Code cannot show on Codex.
5. **Hold for test capacity.** When no test slot is free after the normal waiting time, the thread keeps
   its run open and tries again every 30 minutes, for at most 12 hours. Then it closes without a pull
   request, keeps the work and reports missing capacity, not a blocker.
6. **No result, not done.** A required suite that ends without a result blocks the package. CI does not
   replace it, because a package has no pull request of its own.

**Non-goals:**

- No observer loop, thread launch, repeat of refused tasks or implementation route (package 6).
- No background tests for other unattended runs, for sub-agents or for hosts other than T3 Code.
- No protection against a host restart or a failed provider turn; the user starts the run again.

**Decisions:**

- The existing host table decides which hosts qualify; no row changes.
- A refused start of a background test is retried by the thread that started it. This closes a gap for
  interactive sessions too, in `review` and `maintain` as well.
- `fix` and `docs` get the hold in a concept run as well, although they have no capacity rule today.

**Glossary change:** Thread waiter — new
**Glossary change:** Capacity hold — new

**Risks:** on Codex the waiter is the only reliable signal; the proof on real threads needs the
maintainer for the run approval and for opening the Codex observer; the changed fragments outdate
recorded eval evidence.

## Requirement

Work package 5 of
[Unattended concept delivery with autopilot](../../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md),
sections "Technical direction" and "Verified context". Its goal is that a package can be validated
completely without a person in the session. Its scope is background waiting for threads of an open
concept run, the observer's waiter with time limit and marker, the pause for missing test capacity and
the ADR amendment. It is done when

- a suite longer than the foreground limit finishes and its result is used on Claude and on Codex,
- other unattended sessions behave as today.

The workflow is Feature: a helper admits a new kind of session, and two helper operations are added.

## Outcome checkpoint

**Primary source:** work package 5 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the two "Done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against `111cab06`, the integration branch with packages 1 to 4 merged.

- **The ledger proves membership, not a word in the prompt.** Package 4 fixed the test: a thread belongs
  to an open concept run exactly when `run-check` of its ledger returns `conceptRun`. `command-run
eligibility` makes that check itself. Today it refuses every session that is not interactive
  (`decideEligibility` in `src/scripts/effective-flow-state-command-run-core.mjs`), and it keeps doing so
  without that proof. As in package 4, the guard is cooperative and no security boundary.
- **One exception in one place.** `build`, `fix`, `refactor` and `docs` all reach the background gate
  through `top-level-gate-run`. Only its eligibility facts change, so no workflow gets a branch of its
  own. Their own session ID and wisdom file exist under autopilot too, so records keep their owner.
- **The marker is the closed ledger, found through the dispatch receipt.** The probe used a commit. A
  planning thread never commits, and a blocked thread may not either, but every thread that got past
  `run-init` closes its ledger, and package 4 already reads results only there. The rejected
  alternatives are a message from the thread, which says nothing after an abnormal end, a commit, which
  not every thread makes, and T3's status, which also reads `completed` for a waiting Codex thread.
- **A thread that never reaches `run-init` has no marker.** It leaves no receipt. The waiter reports that
  after 15 minutes instead of at the full limit, so a refused task on Codex is noticed early.
- **The waiter is an operation of `concept-run.mjs`,** not a shell loop. It only reads, needs no T3 tool
  and can be tested with an injected clock. `waiting` forbids improvised loops and gets one row for it.
- **The wait record lies in the thread's own ledger.** A thread writes only there. The command-run record
  names a session and no autopilot run, so it cannot answer the observer's question, and it does not
  cover a hold. Its schema stays unchanged.
- **The hold reuses the existing capacity resume.** After a hold the thread proves with `bind` and
  `verify` that nothing changed and repeats the interrupted gate, as a user's resume does today. It makes
  one attempt per hold instead of opening another retry window, which keeps the interval at 30 minutes and
  the thread out of long turns. The price is that checks which already passed run again, at most about 24
  times. This holds for refusals in a worker and in the background gate.
- **One rule covers all four workflows.** `build` and `refactor` end a run themselves when capacity stays
  away; `fix` and `docs` have no capacity rule. `concept-run-rules` is loaded in the same thread, so it
  states the rule once, and the existing exits only point to it. The name is "hold" because `refactor`
  already calls its exit "Capacity pause".
- **The import is dynamic.** `effective-flow-state-command-run-core.mjs` loads `autopilot-core.mjs` only
  when the new fact is passed. A static import would pull that module into every state helper call.

## Affected files

| File                                                                                                              | Description                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/effective-flow-state-command-run-core.mjs`                                                           | optional fact `autopilotRun` of `command-run eligibility`, its check and the reason `concept-run`                                                 |
| `src/scripts/effective-flow-state-core.mjs`                                                                       | the new key in `OPERATION_KEYS`; passes the runner through                                                                                        |
| `src/scripts/autopilot-core.mjs`                                                                                  | operation `wait-record`; the ledger fields `wait` and `heldSince`; the closing fact `waitingFor` of `run-close`; `readPackageLedger` returns them |
| `src/scripts/autopilot.mjs`                                                                                       | header comment for the new operation                                                                                                              |
| `src/scripts/concept-run-core.mjs`                                                                                | operation `thread-wait`                                                                                                                           |
| `src/scripts/concept-run.mjs`                                                                                     | header comment for the new operation                                                                                                              |
| `src/shared/top-level-gate-run.md`                                                                                | the eligibility fact of a concept-run thread; what follows a capacity refusal of a background gate                                                |
| `src/shared/concept-run-rules.md`                                                                                 | new section "Long checks": admission, wait record, capacity hold, suite without a result                                                          |
| `src/shared/capacity-refusal-retry.md`                                                                            | the top-level thread as executor of a background gate; the hold of a concept run as the second way to resume                                      |
| `src/shared/refactor-capacity-recovery.md`, `src/shared/build-delegated-run.md`                                   | their capacity exits first take the hold of a concept run; the environment lane points to the rule for a suite without a result                   |
| `src/shared/validation-environment-continuation.md`                                                               | the exception of a concept run under "Lanes"                                                                                                      |
| `src/shared/full-suite-limits.md`                                                                                 | the same exception where a suite is left to CI evidence                                                                                           |
| `src/shared/autopilot-delivery-conflict.md`                                                                       | the hold before the wait exit of the delivery-base attempt                                                                                        |
| `src/scripts/claude-settings-core.mjs`                                                                            | comment only: what `command-run eligibility` reads                                                                                                |
| `src/shared/classify-only-validation.md`                                                                          | what proves a capacity refusal in the log of a background gate                                                                                    |
| `src/tools/fix.md`                                                                                                | a proven non-start frees the reserved suite slot; `contextBudget`                                                                                 |
| `src/shared/setup-allowlist.md`                                                                                   | `command-run eligibility` also reads run records                                                                                                  |
| `src/shared/concept-run-thread-wait.md`                                                                           | new, lazy: how the observer starts, reads, repeats and stops a waiter                                                                             |
| `src/shared/waiting.md`                                                                                           | rows for the launched thread and the capacity hold; a lazy pointer to the new fragment                                                            |
| `src/tools/autopilot.md`                                                                                          | "Waiting for capacity" closes a concept run with `waitingFor`; `contextBudget` from the build report                                              |
| `docs/adr/top-level-gate-runs.md`                                                                                 | amendment: decision 7 with the exception for threads of an open concept run                                                                       |
| `docs/adr/concept-run-record.md`                                                                                  | the waiter, the end marker and the wait record                                                                                                    |
| `docs/system/glossary.md`, `docs/system/index.md`                                                                 | the two terms; the summary line of the gate ADR                                                                                                   |
| `docs/developer-guide/architecture.md`                                                                            | the top-level gate section names the exception                                                                                                    |
| `docs/developer-guide/build-system.md`                                                                            | the new operations, the eligibility fact and the table of mapped sources                                                                          |
| `docs/developer-guide/t3-acceptance-runs.md`                                                                      | the waiter in the section on waits for launched threads                                                                                           |
| `docs/developer-guide/t3-unattended-run-acceptance.md`                                                            | the record of the two real runs                                                                                                                   |
| `docs/developer-guide/configuration.md`, `docs/user-guide/configuration.md`, `docs/user-guide/troubleshooting.md` | what the capacity wait budget means in a concept run; what `command-run eligibility` reads                                                        |
| `scripts/workflow-contract-tests.mjs`                                                                             | mapping of the new fragment and of changed sources to their tests                                                                                 |
| `test/command-run-state.test.mjs`                                                                                 | eligibility keys, the new fact and its refusals                                                                                                   |
| `test/autopilot-core.test.mjs`                                                                                    | `wait-record`, its ledger field and closing                                                                                                       |
| `test/concept-run-core.test.mjs`                                                                                  | `thread-wait` with an injected clock; its list of read-only operations                                                                            |
| `test/top-level-gate-run-contract.test.mjs`                                                                       | the eligibility line and the capacity path                                                                                                        |
| `test/full-suite-limits-contract.test.mjs`                                                                        | the exception of a concept run                                                                                                                    |
| `test/capacity-refusal-retry-contract.test.mjs`                                                                   | the second way to resume and the unchanged exit outside a concept run                                                                             |
| `test/fix-validation-budget-contract.test.mjs`                                                                    | the freed slot after a proven non-start                                                                                                           |
| `test/validation-environment-fallback-contract.test.mjs`                                                          | the exception of a concept run                                                                                                                    |
| `test/concept-run-rules-contract.test.mjs`                                                                        | the section "Long checks"                                                                                                                         |
| `test/no-improvised-polling-contract.test.mjs`                                                                    | the new rows of the wait table                                                                                                                    |
| `test/workflow-contract-tests.test.mjs`                                                                           | the exact test selection of the new and changed sources                                                                                           |

## Implementation details

### Approach

1. **Admission** (`command-run eligibility`).
   - New optional input `autopilotRun: {"cwd":"<RUNTIME_STATE_ROOT>","runId":"<run-id>"}`. The other
     inputs keep their meaning, and a call without it returns exactly what it returns today.
   - It is valid only with `sessionMode: non-interactive`, `delegationState: top-level`,
     `callerGrant: false` and `acceptanceRun: false`; any other combination is `INVALID_INPUT`.
   - The helper runs the `run-check` operation for that run. When it is open and returns `conceptRun` and
     `host` is `t3-code`, the session-mode check passes. Trust of a pull-request head and the host row are
     then judged as always. An `eligible` verdict carries the reason `concept-run`; a missing proof is
     `ineligible` with `session-mode`. A `candidate` row stays closed.
   - `top-level-gate-run` "Facts" says who sends it: a run whose `run-check` returned `conceptRun` states
     `non-interactive` and adds the fact. Every other run keeps today's rule. The autopilot delivery-base
     site stays not eligible.
2. **Wait record** (`autopilot.mjs wait-record`).
   - Input `{cwd, runId, kind, minutes}` with `kind` `gate`, `capacity` or `none`. `minutes` is the real
     length of the wait, a whole number from 1 to 120, required for the first two and refused for `none`. It
     needs an open ledger of an accepting concept run, with the errors of `run-check`; a ledger without
     `conceptRun` is refused.
   - The ledger field `wait` holds `kind`, `since` and `until`. `until` is ten minutes later than the stated
     length, so a thread that is just waking does not look ended. A new call replaces the field, `none`
     removes it, and so does `run-close`.
   - `heldSince` is the start of the run's first hold. It is written once and never reset. A `capacity` call
     more than 12 hours later returns `HOLD_LIMIT` and records nothing. The answer holds `wait` and
     `heldSince`.
   - The thread writes `gate` right after `attach`, with the background timeout as `minutes`, and `none`
     when it has read the result.
3. **Refused start of a background gate.**
   - Proof is what `environment-signature-classes` already demands: structured launch metadata of the
     environment for exactly this attempt, in the log or in a record file the handoff names.
     `classify-only-validation` says so and returns `not executed (capacity)`. Without that proof the result
     keeps today's handling.
   - The top-level thread is then the executor that `capacity-refusal-retry` names. It completes the record,
     waits by that schedule and registers a new record for the same entry on the unchanged tree.
   - A proven refusal spends no full-suite slot. `build` has that exception; the `fix` binding and the
     budget of `fix` get it too.
   - The retry uses the run's `Capacity wait:` line. A run without one resolves
     `validation.capacityWaitBudgetMinutes` once itself. When the window ends at a site without a capacity
     rule (`fix`, `docs`, `review`, `maintain`), the gate counts as not run and is reported as
     `not executed (capacity)`.
   - This covers entries the thread registered itself. An entry handed up by a delegated run keeps today's
     handling.
4. **Capacity hold** (`concept-run-rules`, section "Long checks"). In a concept run each of the four
   workflows gives its validators the run's `Capacity wait:` line. When the window of
   `validation.capacityWaitBudgetMinutes` ends and `run-check` still returns `conceptRun`, the workflow does
   not take its capacity exit yet:
   1. report `waiting for capacity` and `bind` the gate as today, and keep everything in place;
   2. `wait-record` with `capacity` and 30 minutes, then one background wait of that length in the top-level
      long-command form of `waiting`, with a stated background timeout above it;
   3. on the wake, `run-check` and `verify`. An early wake waits for the rest of the time. With
      `match: true` send `none` and repeat the interrupted gate from its start with the line
      `Capacity wait: budget=0m; deadline=unanchored`, which allows one attempt. The run keeps this line for
      its remaining checks. A further refusal starts the next hold;
   4. on drift, a failed call, a closed concept run or `HOLD_LIMIT`, take the capacity exit.

   The capacity exit is today's: work is kept and the ledger closes with `no-pull-request`. In a concept run
   `run-close` also gets `waitingFor: capacity`, so the observer can tell it from a blocker. `fix` and `docs`
   have no capacity resume of their own; they name the kept work and offer no automatic re-entry. The
   delivery-base attempt of autopilot takes the same steps before its own wait exit and repeats its recorded
   step. An `ABORT: waiting for capacity` returned by a workflow has the hold behind it, so autopilot closes
   at once and never holds a second time. A configured budget of `0` still means no automatic
   retry and therefore no hold. Outside a concept run nothing changes, and only a user's `Capacity resume:`
   line resumes.

5. **Suite without a result.** In a concept run, any required suite without an accepted result, except a
   capacity refusal, is a `validation-red` blocker at the red-validation site
   of its workflow (S-GBLD, S-GFIX, S-GRFC, S-GDOC). `validation-environment-continuation` names this
   exception under "Lanes" and `full-suite-limits` where it leaves a suite to CI evidence, so none of the
   four workflows continues on that promise. The section "Long checks" says that it takes precedence over a
   workflow's own handling of evidence gaps, as `fix` and `docs` have it.
6. **Waiter** (`concept-run.mjs thread-wait`).
   - Input: the three run fields, `dispatchId` and `limitMinutes` from 1 to 110. It reads every 30 seconds
     and writes nothing. The upper bound stays below the two hours Claude Code allows a background command.
   - It ends with one envelope and exit 0 for every result of this table; only wrong input or an unknown
     run or dispatch is an error. When several conditions hold, the first row wins.

     | Result        | Condition                                                                                         | Further data                          |
     | ------------- | ------------------------------------------------------------------------------------------------- | ------------------------------------- |
     | `run-closed`  | the concept run is closed                                                                         | none                                  |
     | `resolved`    | the dispatch already has a result, or its receipt is revoked                                      | that result, `lost` if none is stored |
     | `closed`      | the dispatch's ledger is closed                                                                   | its outcome, blocker and `waitingFor` |
     | `invalid`     | three readings in a row: record, receipt or ledger unreadable, or a used receipt without a ledger | which one                             |
     | `not-started` | no receipt 15 minutes after the start of the waiter                                               | none                                  |
     | `limit`       | the time limit passed                                                                             | `wait` with `overdue`, or `null`      |

7. **The observer's use of it** (`concept-run-thread-wait`).
   - One waiter per launch, started right after `dispatch-launched` in the long-command form of `waiting`:
     60 minutes for a planning thread, 110 for an implementation thread. The host call states a background
     timeout five minutes above the limit, because Claude Code otherwise ends the command after 30 minutes.
   - Every wake is a hint. While the waiter still runs, the observer keeps waiting. For a planning dispatch
     it calls `package-collect` first; `pending` means it keeps waiting. A closed implementation ledger
     cannot be collected before package 6, so there the waiter's `closed` counts.
   - After `limit`: a `wait` that is not overdue gets a new waiter without reading the thread. Otherwise
     the observer reads the thread and calls `t3_thread_wait` with `untilDelegatedWorkSettled`. A running
     turn or unsettled work gets a new waiter.
   - `threadEnded: true` may be passed only when no turn runs, no work is unsettled and no wait is current.
     If the host cannot say whether work is unsettled, the observer waits one more limit first.
   - After `not-started` or `invalid` it reads the thread the same way; whether to repeat the launch is
     package 6.
   - It stops a waiter it no longer needs by that waiter's own task handle, never by a label, and tidies a
     thread only when its ledger is closed and its last turn has ended.
8. **Documents, tests and mapping,** then the build and the context-budget report.
9. **Real runs** as described under "Validation plan".

### Glossary terms

- **Thread waiter**: The observer's time-limited background command that looks for the closed ledger of
  one launched thread. Avoid: wake, poller.
- **Capacity hold**: The state of a concept-run thread that keeps its run open and tries again later because
  no test capacity was free. Avoid: blocker, retry, capacity pause.

### Edge cases

- **Concept run closed while a suite runs:** the next `run-check` fails. The thread releases the record,
  stops the command and closes its ledger with `no-pull-request`.
- **Ledger closed, thread still writing its report:** the result counts at once; tidying waits for the end
  of the turn.
- **Codex thread shown as `completed` while it waits:** `wait` in the ledger is current, so it is not ended.
- **Thread settled or archived during a wait:** its command ends without a wake. The wait becomes overdue,
  and the reading of the thread finds no work.
- **Provider failure on the wake:** the thread stands still with a finished command. The wait becomes
  overdue and the observer finds an idle thread without a closed ledger.
- **Host restart:** waiter and test command are lost; the run stands still until the user starts it again.
- **Suite longer than the host's background limit:** `not executed (time)`, therefore a blocker.
- **Several threads:** each has its own waiter and ledger; one result never touches another thread.
- **Dispatch given up while the waiter runs:** `resolved`.

## Acceptance criteria

- [ ] `command-run eligibility` with `autopilotRun` of an open concept run returns `eligible` with the reason
      `concept-run` on both T3 Code rows. For an ordinary autopilot run, a closed or missing ledger, a closed
      concept run, a lost dispatch, another host and a row that is not `qualified` it returns `ineligible`.
- [ ] Every combination that step 1 excludes is `INVALID_INPUT`. Without `autopilotRun` all existing
      eligibility tests pass with unchanged expectations.
- [ ] `wait-record` stores, replaces and removes the wait with ten minutes of reserve, rejects minutes
      outside 1 to 120 and is refused for a ledger without `conceptRun` and for a closed run. No later call
      changes `heldSince`; a `capacity` call exactly 12 hours after it succeeds, a later one returns
      `HOLD_LIMIT`.
- [ ] `run-close` leaves no wait. It accepts `waitingFor: capacity` only with `no-pull-request` in a concept
      run, and `readPackageLedger` and `thread-wait` return it.
- [ ] Each result of the table in step 6 and each overlap of two rows has a test with an injected clock, and
      the runtime directory is byte-identical afterwards. A single unreadable reading does not end the
      waiter.
- [ ] Contract tests show that a proven refusal of a background gate is retried by the top-level thread with
      a new record and without a full-suite slot, that an interactive `fix` does so with its own budget and
      reports `not executed (capacity)` at the end of the window, that a refusal without proof keeps today's
      handling, and that a handed-up entry does as well.
- [ ] A contract test ties the capacity hold to a `run-check` with `conceptRun` for all four workflows and
      the delivery-base attempt, checks the single attempt after each hold, and shows that every other run
      still takes its capacity exit as today.
- [ ] A contract test ties a required suite without an accepted result to a `validation-red` blocker for all
      four workflows, with precedence over their own handling of evidence gaps, and in a concept run only.
- [ ] A contract test shows that the waiter and the hold name a background timeout above their own duration.
- [ ] A contract test shows that `concept-run-thread-wait` allows `threadEnded: true` only under the three
      conditions of step 7.
- [ ] In one real run on Claude and one on Codex, a launched thread with an `implement` dispatch runs a suite
      that takes longer than 30 minutes in the background without a question, and its workflow continues
      with the accepted result. In both runs the waiter returns `closed` for a planning thread, which made
      no commit, and for the implementation thread. Date, host version and results are recorded in
      `docs/developer-guide/t3-unattended-run-acceptance.md`.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During work: the changed test files, and `pnpm test:workflow-contracts` for the changed Markdown sources,
  through the project runner of this machine.
- At the candidate: the four commands of the last acceptance criterion in that order.
- **Real runs,** set up as `docs/developer-guide/t3-acceptance-runs.md` describes, with the checkout's build
  in a disposable repository. Its test concept has one package and its suite waits 35 minutes. That exceeds the foreground limit and the 30
  minutes after which Claude Code ends a background command without a stated timeout, and it shows the waiter
  on Codex beyond the 20 minutes of the probe.
  - The maintainer writes the run approval and opens the Codex observer thread, because a Codex thread
    opened by an agent declined to launch threads in the probe.
  - The observer calls the helpers by hand, as in package 4: `open`, dispatch and launch for planning,
    waiter, collect, `approve`, dispatch and launch for implementation, waiter.
  - Package 6 owns the implementation route. Until then the launch message of the implementation thread
    names the steps itself: `run-init` with the dispatch, the entry gate, `effective-flow build` with the
    scored lines. After the validation result was accepted, the thread stops before the handback and calls
    `run-close` with `no-pull-request`; nothing is published.
  - The run also notes whether `t3_thread_wait` with `untilDelegatedWorkSettled` recognizes a waiting Codex
    thread. The rule in step 7 holds with either answer.
- The capacity hold is proven by tests only. A real shortage would block other work on the machine.
- `pnpm eval all verify` lists the evidence this change outdates. Recording new evidence is a separate
  decision.

## Assumptions and open points

- The concept's decision of 2026-12-27 holds: threads of a concept run may wait for long suites in the
  background.
- Both T3 Code rows are `qualified`. In the probe, 15 of 18 Codex threads and 8 of 8 Claude threads resumed
  after a background command; the other three Codex threads were ended from outside.
- `EF-VAL-002` stays unchanged: the hold reports `waiting for capacity` and keeps branch, worktree and plan,
  and the run still ends that way when the wait is finally over.
- The time limits of 60, 110 and 15 minutes are estimates. A limit that is too short costs one extra turn of
  the observer and never a result.
- The limit of 12 hours is the maintainer's decision of 2026-12-28. It counts from the first hold of the
  thread's run and covers all its shortages together. The last hold can start just before it, so the last
  attempt can come half an hour after it. It is a constant of the helper, not a setting.
- **For package 6:** the observer loop, the repeat of refused tasks, the `implement` route, collecting a
  closed implementation ledger together with the check of its commit, what follows a thread that closed with
  `waitingFor: capacity`, and a launch message that names the
  waiter's limits. An observer thread the user opened counts as interactive, so its own long checks on the
  integration branch need no new rule.
- **For package 8:** several waiters at once.
- **For package 9:** a run over several hours with real suites, and a host restart during a wait.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    4 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         1 |    1 |

### Findings

All findings of the internal and the deep review are incorporated.

Internal review:

- **Error cases, Important:** the thread could not see when its total limit was reached. `wait-record` now
  returns `heldSince` and enforces the limit, and step 4 says when the hold ends.
- **Architecture, Important:** the retry of a refused background gate had no budget and no end in workflows
  without a capacity rule. Step 3 names both.
- **Maintainability, Important:** the fragment of the delivery-base attempt was missing, and autopilot could
  have held twice. The file is listed, and a returned abort closes at once.
- **Error cases, Important:** the rule for a suite without a result missed cases and contradicted
  `full-suite-limits`. It now covers every suite without an accepted result.
- **Error cases, Note:** a waking thread could look ended. The recorded wait has ten minutes of reserve.
- **Testability, Note:** the real implementation run never closed its ledger. Its launch message now does.
- **Error cases, Note:** `resolved` could lack a result. It then returns `lost`.
- **Maintainability, Note:** a comment about `command-run eligibility` would have become wrong. Its file is
  listed.

Deep review:

- **Error cases, Important:** a retry window after each hold could exceed the 12 hours by any length. Each
  hold is now followed by one attempt.
- **Architecture, Important:** the total limit could restart with every check that ran. It now counts once per
  run, and the input that reset it is gone.
- **Architecture, Important:** the approval view promised an attempt every 30 minutes, the approach did not.
  Both now say the same.
- **Error cases, Note:** the record of a running test had no reserve. The helper adds it for every wait.
- **Error cases, Note:** `fix` and `docs` only report an evidence gap. The concept-run rule takes precedence.
- **Scope, Note:** the approval view left out what happens after 12 hours. Point 5 says it.
- **Scope, Note:** the changed retry also reaches `review` and `maintain`. The decision names every tool.

## Open points

- No open points.

## Build completion

**Result:** A launched thread of an open concept run can run its long test suite in the background and
continue with the result, without a person in the session. The observer starts a time-limited waiter per
thread and learns from the thread's closed ledger that it ended. Other unattended sessions stay excluded
as before.

**Architecture decisions:** as planned, recorded in `docs/adr/top-level-gate-runs.md` and
`docs/adr/concept-run-record.md`. The logic is in `src/scripts/effective-flow-state-command-run-core.mjs`,
`src/scripts/autopilot-core.mjs` and `src/scripts/concept-run-core.mjs`, the rules for threads in
`src/shared/concept-run-rules.md` and the observer's rules in `src/shared/concept-run-thread-wait.md`.

**Clarified by the real runs:**

- Codex has no separate tool for background commands and no time limit for them. `waiting` now says how a
  background command starts there, and `full-suite-limits` accepts a host without a limit.
- `run-init` takes the visibility of the repository, not the one of the project configuration.
  `autopilot-concept-package` now names the source.
- `t3_thread_wait` with `untilDelegatedWorkSettled` reports a waiting Codex thread as completed. A
  pending background task in `t3_thread_read` counts as unsettled work.

**Affected files beyond the plan:** `src/shared/autopilot-concept-package.md` and
`test/concept-package-planning-contract.test.mjs`.

**Validation:** There is no complete local run of `pnpm test`. The one attempt ended at the runner's limit
of 60 minutes, with 24 test files in parallel in a container with 4 GB of memory. The CI of the pull
request runs the complete suite. The final state passed these targeted checks, all without a failure:

- `pnpm agent:check --threads=4`, `node build.mjs` and `pnpm test:distribution`
- `pnpm test:workflow-contracts` for the changed sources: 5,014 passed, 7 skipped
- 60 test files with `--test-concurrency=4`: 4,897 passed. They include every changed test file and all
  22 files that had failed in the aborted run.

**Real runs on T3 Code:** 2026-12-28, T3 Code 0.1.18, one passing run each on Claude and Codex with a
suite of 35 minutes. In both, the suite ran in the background without a question to a person, the workflow
continued with the accepted result, and the waiter returned `closed` for the implementation thread. The
planning thread's waiter returned `closed` on Claude and in the second Codex attempt. In the passing Codex
run it returned `resolved`, because the observer had already collected the plan. Details and earlier
attempts are in `docs/developer-guide/t3-unattended-run-acceptance.md`.

- Not run on real threads: the capacity hold, and the wording of `waiting`, `full-suite-limits` and
  `concept-run-thread-wait` that the last review corrected after the runs.

**Eval evidence:** `pnpm eval all verify` exits 0 without an integrity error and reports stale evidence in
`merge-gate`, `iterate`, `next-steps` and `focus`. Recording new evidence is a separate decision.

## Review findings

**Date:** 2026-12-28
**Reviewer:** one reviewer for scripts and tests, one for prompt fragments and documentation: one full
review and re-checks of the corrections. The correction of the last two findings was checked by contract tests, not
by another review.

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    20 |
| Open / Not implemented |     0 |
