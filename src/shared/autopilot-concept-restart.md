## Restart of a concept run

A start that finds a run of this concept. Take the newest run of `run-list` that no other continues
(`continuedBy: null`). Make every read and refusal of its row before the first write.

**Gate first.** While a worker or gate of this session has not returned, for a gate after the check of
`top-level-gate-run` "Wake disambiguation", the run already works: "Loop" of
`autopilot-concept-run` says what is allowed, and nothing of this restart until the gate is over or the worker
returned. Its reset would take the tree away from the running check.

**Host.** `run-list` names the `host` of a local run and none for one of T3 Code. An open run stays on its host: on
another one refuse, before any write, and name the host whose session continues it. A closed run continues on
any host unless `continue` answers `HOST_MISMATCH`, which names the host its open dispatches need. For a local
run on its own host `autopilot-concept-local` "Restart" says who proves an end and which stage goes on.

**Pull request.** With a recorded number, for an unfinished opening that of its `previousRunId`, read it with
`remote-tracker.mjs pr-read`. Merged or closed: stop and say so; the concept's further work needs a new concept
or plan. An open run ends first, whatever its row: with another observer `takeover`, under "Another observer"
below, then the exit of `pull-request-not-open` in `autopilot-concept-integration` "Push". An unfinished opening
holds only its claim: after that `takeover` just run `close`. A security stop is still named as "After a security
stop" says. Unreadable: stop.

**A thread's end** is judged by `concept-run-thread-wait` "Reading the thread", for the old observer as for
package threads. A thread T3 reports as not existing has ended; a failed read proves nothing. A dispatch with
`threadId: null`, of an open or a closed run, first goes through "Finding a thread without an ID" there. When it asks
the user, the start waits for the answer in this chat and then takes the same row again with it.

**The first matching row from the top decides**, whichever other row fits as well. For the second row compare
the run's `contentSha256` with `sha256sum` of the concept file.

| Situation                                                  | Steps                                                                                                                                                                                                                                                                                                                      | Refusal                                                                                                                                                                |
| ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open with `securityStop: true`                             | With another observer first `takeover`. "After a security stop", then steps 2 to 5 of `autopilot-concept-security-stop`, then run `continue`                                                                                                                                                                               | as for another observer                                                                                                                                                |
| Open, `contentSha256` differs from the newly approved file | Every thread of an open dispatch has ended, one without a `threadId` as "A thread's end" says. With another observer first `takeover`. run `dispatch-launched` for a thread found by title, then collect these dispatches with `threadEnded: true`. integration `rollback` and `release`, run `close`, then run `continue` | A thread still works: name it. One is used and not found: "Finding a thread without an ID"                                                                             |
| Unfinished opening                                         | With another observer first `takeover`. With a `previousRunId` run `continue` with it, which finishes the same opening; without one run `open`                                                                                                                                                                             | as for another observer                                                                                                                                                |
| Open, this thread is the observer                          | run `run-resume`, then "Open dispatches"                                                                                                                                                                                                                                                                                   | —                                                                                                                                                                      |
| Open, another observer                                     | Read that observer's thread. run `takeover` with `{oldObserver: {threadId, runningTurn, unsettledWork}}`, `run-resume`, then "Open dispatches"                                                                                                                                                                             | As "Another observer" says. `OBSERVER_ACTIVE`, `OBSERVER_CHANGED`                                                                                                      |
| Closed                                                     | run `continue`, which decides whether anything is left; with `securityStop: true` first "After a security stop"                                                                                                                                                                                                            | `DISPATCH_OPEN`: name the thread that works; for `thread-unknown` ask the user as "Finding a thread without an ID" says. `FINISHED_PACKAGE_CHANGED`: name the packages |

Only `NOTHING_TO_CONTINUE` ends the start: name the pull request and write nothing. A run whose packages are all
finished still continues when its final check was never reported. `CONTINUE_REQUIRED` from `open` names the run
to `continue`.

After the row, steps 2 to 5 of "Open" in `autopilot-concept-run`, and only then its loop. Step 2 drops what a
crash left unpushed, and every later step repeats safely. `concept-claimed` is the only blocker of
`start-check` this table lifts.

**Another observer** refuses the takeover only by its own running turn or unsettled work, or when its read failed: name
it. Once it ended, take
the run over at once, also while a package thread works, however many: each stays, and this start waits for it
from now on with a waiter of its own. An unended run without an observer never goes on. `liveness` of `concept-claimed` and an open run or
dispatch prove nothing about the observer; never leave the run with one that ended.

**`run-resume`** belongs to a start by the user alone, never to a wake. It releases paused, waiting and
blocked packages and resets the repeat limits.

**`continue`** takes the input of `start-check` without `deliveryBase`, plus `previousRunId`, `pullRequestState` as
just read (`open`, `closed`, `merged` or `unavailable`; leave it out without a pull request) and
`endedDispatches`, one entry per open dispatch whose thread provably ended: its ID, or an object of "Finding a
thread without an ID" for a thread found by title or stated as gone by the user. It keeps branch, pull request
and finished packages; every other package starts at `open`, under the newly approved text. The report names a
finished package whose text changed. Without a pull request the run goes on on the same branch without
a number.

### Open dispatches

`run-resume` returns them. Handle each on its own: a thread that works keeps no other from being collected and
no further package from starting. For each: `package-collect` first. `pending` goes through "Reading the thread": a thread
that works keeps its running waiter and gets a new one only when none runs; one that provably ended is
collected with `threadEnded: true`, under the exception of "Wait" for one that declined, and dispatched anew by
the loop. One without a `threadId` follows "Wait" in
`autopilot-concept-run`. Never launch a second thread while the first may still work.

### After a security stop

Only this start by the user goes on. Before the first write name the stop and, from `run-read`
`securityStop.localOnly` and the `localOnly` of every entry in `securityFindings`, only its local report path and
finding ID. The packages behind them run again like blocked ones. `SECURITY_STOP_FOUND` from `continue` means that
settling an old thread brought such a finding to light: name it in the same way, from `details.localOnly` and
`details.furtherFindings`, then repeat the same call, which now goes on.

```lazy-include
concept-run-thread-wait
when: an old observer or a thread of an open dispatch has to be judged on T3 Code
```
