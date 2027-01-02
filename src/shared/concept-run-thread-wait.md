## Thread waiter of a concept run

The observer starts one waiter per launched package thread, right after `dispatch-launched`, in the
top-level long-command form of `waiting`; several run at once. A lost handle gets a new waiter: two of one thread are harmless. Where the host registers a
wait, the registration names every waiter that still runs. A waiter only reads, and every end is one
envelope with exit 0:

```sh
node <skill-root>/scripts/concept-run.mjs thread-wait <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<checkout>","conceptRunId":"<conceptRunId>","dispatchId":"<dispatchId>","limitMinutes":60}'
```

`limitMinutes` is 60 for both stages. State a background timeout five minutes above it, 65 minutes.

Every wake is only a hint. While a waiter still runs, keep waiting for its thread. Read a result only from the
waiter's envelope and the helpers, never from the thread's message. A thread that waits for test capacity
keeps its place: it has not ended, and nothing is launched in its stead.

| `result`      | Meaning                                                                                         | Next step                                                                                                     |
| ------------- | ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `security`    | The ledger, open or closed, holds a private security finding.                                   | `package-collect` at once: it records the stop of the whole run.                                              |
| `run-closed`  | The concept run is closed.                                                                      | Start no further waiter.                                                                                      |
| `resolved`    | The dispatch already has a result, or was given up (`lost`).                                    | Use its `dispatchResult`.                                                                                     |
| `closed`      | The thread's ledger is closed: outcome, blocker and `waitingFor`.                               | `package-collect`: its answer is the result.                                                                  |
| `invalid`     | Record, receipt or ledger stayed unreadable, or the ledger is gone.                             | "Reading the thread".                                                                                         |
| `not-started` | No receipt 15 minutes after the waiter started.                                                 | "Reading the thread".                                                                                         |
| `limit`       | The limit passed or the recorded wait ran out (`overdue: true`); `wait` is that wait or `null`. | `wait` with `overdue: false`: "A wait ended from outside", then a new waiter. Otherwise "Reading the thread". |

### Collecting

Call `package-collect` first after every wake, for a planning and an implementation dispatch alike, but
never after `resolved` or `run-closed` or once this dispatch was collected. Its `result` counts:

- `security` comes before every other result and is already recorded: start nothing further. With
  `pending` beside it the thread has not ended; collect it again once it has.
- `pending`: keep waiting while the waiter runs and follow the table once it ended. The reason
  `claim-recent` instead means that the ended thread's claim is under a minute old: repeat the same
  call after one foreground `sleep 60` (`waiting` "Foreground waits"), also when a waiter says `resolved`
  meanwhile, and always before the next `run-next`, which would only name the same dispatch again. The reason
  `thread-unknown` means that a thread nobody named used the dispatch: "Finding a thread without an ID", never
  the same call again and no waiter.
- `paused`: the thread ran out of test capacity (`waitingFor: "capacity"`), which is no blocker.
- Every other result is final for this dispatch; `run-next` names the next step.

After a nonzero exit of the waiter check the input and start one new waiter; if that fails too, report the
helper's error and start no further waiter for this dispatch until the cause is fixed.

### Reading the thread

A closed ledger is the only proof of a result. Whether a thread without one still works is read in
this order:

1. **Ledger.** A current wait in it means unsettled work; "A wait ended from outside" below is checked first.
2. **`t3_thread_read`.** A non-empty `pendingBackgroundTasks` is unsettled work, whatever the thread's
   status or `t3_thread_wait` says.
3. **`t3_thread_wait`** with `untilDelegatedWorkSettled`; it can prove only that work is still unsettled,
   never that a Codex thread has none.

T3's status alone proves nothing: a waiting Codex thread also reads `completed`. A running turn or
unsettled work gets a new waiter. A thread whose last message declines the task may not hold the dispatch:
"A recorded thread that declined" below comes before its end is stated.

Pass `threadEnded: true` to `package-collect` only when all three hold: no turn runs, no work is
unsettled, and the ledger has no current wait. When the host cannot say whether work is unsettled,
wait one more limit first. `WAIT_CURRENT` is the helper's refusal while the ledger holds a current
wait: the thread still works and gets a new waiter.

### A wait ended from outside

This is the one exception to step 1 of "Reading the thread". Check it at every `limit`, and for every open
dispatch of a restarted command, before the new waiter starts. It is proven only for Codex and Claude threads;
any other provider's thread just gets its new waiter. The wait was ended from outside when all of these hold:

- The ledger is open and holds a current wait: `package-collect` says `pending` with `ledger-open` and a `wait`
  with `overdue: false`.
- `t3_thread_read` succeeds, no turn runs and `pendingBackgroundTasks` is empty or absent.
- The thread was settled or archived after the wait began: `settledAt` in `t3_thread_read`, or the `archivedAt` that
  only `t3_thread_list` with `archived: true` shows, is later than `wait.since`. A missing time proves nothing.

Then read the thread's own messages since `wait.since`: one wait never gets a second message, also after a
restart. When the fixed text below is already there, or the messages cannot be read, the observer sends nothing.
Otherwise send exactly this text with `t3_thread_send`; an archived thread refuses it, so `unarchive` it first
with `t3_thread_organize`:

```text
Your background command was ended from outside. Check its state and go on.
```

A new waiter follows in every case, also after a failed send. The recorded wait keeps protecting a thread that
did not go on; once it is over, "Reading the thread" applies unchanged.

### Finding a thread without an ID

A dispatch with `threadId: null` may have a working thread whose launch answer was lost. `clientRequestId`
finds it only from the provider session that launched it, so search by title:

1. **Search.** `t3_thread_list` in the observer's project (`projectId`, or `allProjects: true` when that project is
   unknown) with `titleContains: "<concept> #<N> <stage>"`, the title every launch sets, once without and once with
   `archived: true`, every page. A failed or incomplete search proves nothing.
2. **Judge every match** by "Reading the thread"; all must have ended before an end is stated. The dispatch's
   own thread is the one whose worktree is the `checkout` that `package-collect` returns with `pending`; without
   that value the one whose first message holds the `<dispatchId>`. An older dispatch has the same title.
3. **Found.** Open run: run `dispatch-launched` with its ID, before any collecting. Closed run or cleanup: once
   all matches have ended, its `endedDispatches` entry is `{"dispatchId":"<id>","threadId":"<thread>"}`.
4. **No match** counts as an end only while no thread used the dispatch. In an open run `package-collect` without
   `threadEnded` must have said `pending` with the reason `not-started` after the search. In `endedDispatches` pass
   the plain dispatch ID: `continue` and `run-prune` check this themselves and refuse a used one with
   `DISPATCH_OPEN` and the reason `thread-unknown`.
5. **Used and not found:** nothing is collected, launched, settled or removed without the user's answer in this
   chat. Name the title and dispatch ID and ask: "Find this thread in T3 Code, end it and reply here with its
   ID, or reply that the thread no longer exists." Neither answer is ever an argument of the command.
   - **An ID:** check it as in step 2 and go on with step 3.
   - **It no longer exists:** state `threadGone: true`, in an open run to `package-collect` in place of
     `threadEnded`, otherwise as the entry `{"dispatchId":"<id>","threadGone":true}`. Only the user's own
     statement allows it, never a search without a match or a guess. When T3 reports the ID the user named as
     not existing, ask for that statement too. A current wait in the ledger still has to run out first.

**A recorded thread that declined.** When the last message of a dispatch's thread declines the task and
`package-collect` without `threadEnded` says `ledger-open`, compare that thread's worktree with the returned
`checkout`, once per declining thread:

- **The same:** it holds the dispatch itself; its end is stated the ordinary way.
- **Another, or unreadable:** a second thread may hold the dispatch. run `dispatch-launched` with
  `{dispatchId, declinedThreadId: <the declining thread>}`, which takes that thread out of the record, then go
  through steps 1 to 5, where it is no match; never record the declining thread again.

A closed run and cleanup have no `package-collect`: there steps 1 and 2 decide, and every match must have ended.

### Stopping and tidying

Stop a waiter that is no longer needed by its own task handle, never by a label, and
clear its T3 wait registration (`waiting: false`). Tidy a thread only
when its ledger is closed and its last turn has ended.

**Ending all threads.** A security stop, and a pull request that was merged or closed, end every thread of
`openDispatches`:

1. Interrupt all of them first: `t3_thread_interrupt` with `stop: true` and the neutral reason `The run ended.` An
   entry without a `threadId` first goes through "Finding a thread without an ID" for its thread, after those
   whose ID is known. Stop their waiters.
2. Then, one after another, prove the end by "Reading the thread" and collect the thread as ended, as that
   section says. That frees ledger and claim.

A thread whose end cannot be proven or that is not found stays open in the record: name it and ask nothing. The next start
does, or `{{SKILL:cleanup}}` when the pull request was merged or closed, since no start continues that run. Keep every worktree.
