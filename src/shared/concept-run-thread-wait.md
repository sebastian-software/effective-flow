## Thread waiter of a concept run

The observer starts one waiter per launched package thread, right after `dispatch-launched`, in the
top-level long-command form of `waiting`. It only reads, and every end is one envelope with exit 0:

```sh
node <skill-root>/scripts/concept-run.mjs thread-wait <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<checkout>","conceptRunId":"<conceptRunId>","dispatchId":"<dispatchId>","limitMinutes":<60|110>}'
```

`limitMinutes` is 60 for a planning thread and 110 for an implementation thread. State a background
timeout five minutes above it, 65 or 115 minutes.

Every wake is only a hint. While the waiter still runs, keep waiting. Read a result only from the
waiter's envelope and the helpers, never from the thread's message.

| `result`      | Meaning                                                             | Next step                                                                   |
| ------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `run-closed`  | The concept run is closed.                                          | Start no further waiter.                                                    |
| `resolved`    | The dispatch already has a result, or was given up (`lost`).        | Use its `dispatchResult`.                                                   |
| `closed`      | The thread's ledger is closed: outcome, blocker and `waitingFor`.   | Planning: `package-collect`. Implementation: this result counts.            |
| `invalid`     | Record, receipt or ledger stayed unreadable, or the ledger is gone. | "Reading the thread".                                                       |
| `not-started` | No receipt 15 minutes after the waiter started.                     | "Reading the thread".                                                       |
| `limit`       | The limit passed; `wait` is the thread's recorded wait or `null`.   | `wait` with `overdue: false`: a new waiter. Otherwise "Reading the thread". |

For a planning dispatch call `package-collect` first after every wake, but never after `resolved` or
`run-closed` or once this dispatch was collected; on `pending` keep waiting while the waiter runs and follow the table once it ended. A closed implementation ledger cannot be
collected yet. A closed ledger with `waitingFor: "capacity"` ran out of test capacity and is no
blocker.

After a nonzero exit check the input and start one new waiter; if that fails too, report the
helper's error and start no further waiter for this dispatch until the cause is fixed.

### Reading the thread

Read the thread with `t3_thread_read`: a non-empty `pendingBackgroundTasks` is unsettled work. Then
call `t3_thread_wait` with `untilDelegatedWorkSettled`; it can prove only that work is still unsettled,
never that a Codex thread has none. T3's status alone proves nothing: a waiting Codex thread also
reads `completed`. A running turn or unsettled work gets a new waiter.

Pass `threadEnded: true` to `package-collect` only when all three hold: no turn runs, no work is
unsettled, and the ledger has no current wait. When the host cannot say whether work is unsettled,
wait one more limit first.

### Stopping and tidying

Stop a waiter that is no longer needed by its own task handle, never by a label, and
clear its T3 wait registration (`waiting: false`). Tidy a thread only
when its ledger is closed and its last turn has ended.
