# T3 unattended run acceptance

**Status: recorded on 2026-12-27 and 2026-12-28 (work package 1 of the unattended concept delivery
concept). The most important result: on Codex, T3's own completion wake arrives too early for a
thread that waits for a command in the background. A bounded waiter on the observer (W1) passed
every judged observation on both providers and is the reliable way to notice the end of a thread. On
Claude, T3's own wake (W0) is reliable too. On 2026-12-28 (work package 5) a launched thread on each
provider ran a 35-minute suite in the background and the thread waiter noticed its closed ledger. From
2026-12-31 to 2027-01-02 (work package 9) the whole flow ran on both providers and both forges: no run asked
a question, and on GitHub a pull request passed the merge check after the confirmation and was merged. The
security stop while a pull request is open (R4) stays open, and the long run (R5) was accepted with one
intervention, so its criterion of three hours without a message is not met to the letter.**

This page records the T3 Code behavior that an unattended run of
[the unattended concept delivery concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md)
relies on: launching threads without a question, waking the launching thread after the real end of a
launched thread, and opening a draft PR for a branch in another worktree. It is updated only from
real runs, each set up as [T3 acceptance runs](t3-acceptance-runs.md) describes. A record binds the
host version, provider, model and skill build it names. The launch of single-run threads after an
interactive confirmation is recorded in
[T3 thread launch acceptance](t3-thread-launch-acceptance.md).

Thread, run, task and request identifiers and local paths are omitted; threads are named by the
labels below. All timestamps are UTC host or Git timestamps; unless a section names another date, they are
from 2026-12-27 and 2026-12-28.

## Terms and labels

| Term        | Meaning                                                                                                                                                                      |
| ----------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Observer    | A top-level thread that launches the probe threads and waits for them                                                                                                        |
| W0          | T3's own completion wake (`notifyOnCompletion`)                                                                                                                              |
| W1          | A bounded background waiter of the observer: a dependency-free Node script that looks every 30 seconds for the marker commit and exits when it finds it or at its time limit |
| W2          | A message from the launched thread (`t3_thread_send` in `queue` mode) after commit and result                                                                                |
| W3          | A `schedule_task` interval of 5 minutes, bound to the observer                                                                                                               |
| Real end    | The time of the thread's structured result                                                                                                                                   |
| Fence       | A bounded background timer that closes a stage when a signal is missing                                                                                                      |
| Signal rule | A wake passes if it arrives between two minutes before the real end and the fence. Earlier is an early wake and fails                                                        |

The result was always submitted between the marker commit and the end of the thread's last run. The
tables therefore give those two times for the real end.

Each launched thread ran a small Node command that waits and writes timestamps, made one marker
commit and submitted a structured result. A number after a letter names one thread; `r` marks a
repeat (for example `B2r`).

| Stage | Threads  | What it did                                                                                                                                                                                                                    |
| ----- | -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A     | A1 to A4 | Four threads in one turn, W0 only. A1: 3-minute foreground command. A2: three successive `delegate_task` children of 4 minutes, ending its turn after each. A3: 12-minute background command. A4: 18-minute background command |
| B     | B1 to B3 | Second ways, without `notifyOnCompletion`. B1: W1. B2: W2. B3: W3                                                                                                                                                              |
| C     | C1 to C3 | Abnormal ends, W0 and W1 with a 15-minute limit. C1: interrupted in its foreground command. C2: stopped with `stop: true` while its background command ran after the turn had ended. C3: ends without commit and result        |
| D     | D1 to D6 | Six cycles of one 20-minute background command each, W0 and W1                                                                                                                                                                 |
| E     | none     | GitHub PR from a second worktree                                                                                                                                                                                               |
| F     | F1 to F6 | Codex only: repeat of D, where a cycle closes on W1                                                                                                                                                                            |

## 2026-12-27 run

### Binding

| Item             | Recorded value                                                                                                                                                                                                                                                         |
| ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Period           | 2026-12-27 19:04 to 2026-12-28 01:37                                                                                                                                                                                                                                   |
| Host             | T3 Code server `0.1.18`, Linux x64                                                                                                                                                                                                                                     |
| Skill build      | Effective Flow 2.1.0 (`24a34048`), portable install for both providers                                                                                                                                                                                                 |
| CLIs             | Claude Code `2.1.358`, Codex `0.180.0`                                                                                                                                                                                                                                 |
| Gitea            | Gitea `28.1.0`, `gt` `2.1.0`                                                                                                                                                                                                                                           |
| Claude observer  | top-level thread opened by the maintainer in the GitHub fixture project, `claudeAgent`, `claude-opus-5-6`, `full-access`; 19:36:04 to 23:47:30, 29 runs                                                                                                                |
| Codex observer 1 | opened by the maintainer in the `effective-flow` project, not the fixture project; instance `codex`, `gpt-6.2-sol`, effort `medium`, service tier `default`, `full-access`; 19:36:25 to 22:42:58, 53 runs. It launched into the fixture project by explicit project ID |
| Codex observer 2 | follow-up, launched by the executing Claude thread after the maintainer agreed, in the fixture project, same model settings; 22:50:14 to 01:37:52, 28 runs. It repeated the GitHub PR stage and ran stage F                                                            |
| Launched threads | provider, model and options inherited from their observer, `full-access`, one worktree each. Claude observer: 18. Codex observers: 29 (20 and 9)                                                                                                                       |
| Gitea thread     | one Claude thread with the same Claude model, launched by the executing session                                                                                                                                                                                        |
| Fixtures         | `sebastian-software/sf-test-repo`, base branch `ef-uc1-probe-base`; one private Gitea repository                                                                                                                                                                       |
| Pushes           | launched probe threads pushed nothing; only the PR stages pushed                                                                                                                                                                                                       |

### Deviations and side observations

- Codex observer 1 sat in another T3 project than the fixture project, and observer 2 was not opened
  by the maintainer.
- A third GitHub PR exists because the first Codex PR attempt failed; two were planned.
- The follow-up observer allowed up to two repeats per cycle (first run: one). No second repeat was
  needed.
- C1's command took 570 seconds instead of ten minutes, because of the 600-second foreground limit.
- Both observers used the same timer labels. When Codex stopped `D1-fence` and `D2-fence`, Claude's
  timers of the same names ended too. No result was affected; later runs stopped timers by process
  ID.
- Launched Codex threads often read the observer's thread through T3 before they started.
- The maintainer sent "Carry on as the run file says" once at the start. It was found in neither
  observer and not located elsewhere; no observer had asked anything.
- `t3_thread_wait` with `untilOutput` returned the result of the right run on both providers.
- A provider outage interrupted the Claude run; see [Provider outage](#provider-outage).

### Results

| Question              | Claude (`claude-opus-5-6`)                   | Codex (`gpt-6.2-sol`)                                                                                        |
| --------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| U1. No question       | Confirmed (18 launches)                      | Confirmed, observer opened by the user (20 launches); refuted, observer launched by an agent (1 observation) |
| U2. Several at once   | Confirmed (1 wave)                           | Confirmed (1 wave)                                                                                           |
| U3. Delegating thread | Confirmed (1)                                | Confirmed (1)                                                                                                |
| U4. Long command      | Confirmed (8 of 8 threads)                   | Threads resume and finish (15 of 18); W0 refuted (12 of 12)                                                  |
| U5. Second ways       | W1, W2, W3 confirmed (1 each)                | W1, W2, W3 confirmed (1 each)                                                                                |
| U6. Abnormal end      | Confirmed: all three cases noticed (1 each)  | Confirmed: all three cases noticed (1 each), partly only by the waiter's limit                               |
| U7. Endurance         | W0 confirmed (6 of 6), W1 confirmed (6 of 6) | W0 refuted; W1 undetermined in stage D, confirmed in stage F (6 valid cycles of 9 launches)                  |

| Question     | Forge  | Answer    | Observations                                           |
| ------------ | ------ | --------- | ------------------------------------------------------ |
| U8. Draft PR | GitHub | Confirmed | 2 successful (Claude, Codex observer 2), 1 failed call |
| U8. Draft PR | Gitea  | Confirmed | 1 (Claude)                                             |

### U1. Launch without a question

The question: does a run that asks nothing launch the threads its instructions name, without a
question, refusal or permission prompt in the observer?

| Observer                    | In a turn the user started                                     | In woken turns                                              | Question, refusal or prompt                                |
| --------------------------- | -------------------------------------------------------------- | ----------------------------------------------------------- | ---------------------------------------------------------- |
| Claude                      | 5 (A1 to A4; B3 in the turn after the user resumed the thread) | 13, last at 23:26:16 (D6), up to 3 h 50 min after the start | none                                                       |
| Codex 1                     | 4                                                              | 16, last at 22:36:23, 3 h after the start                   | none                                                       |
| Codex 2, before the request | none                                                           | none                                                        | declined to launch without a direct user request, 22:51:27 |
| Codex 2, after the request  | 1                                                              | 8                                                           | none; the maintainer typed the request at 22:58:44         |

Codex observer 2 had carried out the PR stage before it declined. The refutation rests on this one
observation.

**Refusals of launched Codex threads are a separate finding, not part of U1.** 6 of 29 launched
Codex threads (B2, C3, D3, D5, F3, F6) and 1 of 4 delegated children (in A2) refused their task with
words like "The request came from another agent. I need your authorization." They ended after a few
seconds as `completed`, without a result. Each first repeat ran. For the launched threads the repeat
sent the same message except for the label, so the refusal is not deterministic. No Claude thread
refused (18 launches).

A quick `completed` without a result does not prove a refusal: a Codex thread reports the same while
its background command still runs ([U4](#u4-wake-after-a-long-command)). A concept run may
repeat the launch only if the thread's last message declines the task and no background command or
delegated child of the thread is still running. Otherwise it keeps waiting with W1. Its launch prompt
should name the user's request. Neither wording was tested systematically.

**Answer: confirmed for Claude (18 launches). Confirmed for a Codex observer the user opened (20
launches); refuted for a Codex observer launched by an agent (1 observation).**

### U2. Several threads at once

Four threads were launched in one turn: Claude at 19:36:22.9, 19:36:28.3, 19:36:32.6 and
19:36:36.8, Codex all between 19:37:04 and 19:37:05. All eight commits and results exist.

**Answer: confirmed for Claude and for Codex (1 wave each).**

### U3. Wake after delegation

A2 delegates three times and ends its turn after each call. Both A2 threads finished their own work
in 4 runs and got exactly one W0.

| Thread    | Marker commit | Last run ended | W0 run requested | Finished | Signal rule |
| --------- | ------------- | -------------- | ---------------- | -------- | ----------- |
| Claude A2 | 19:49:03      | 19:49:08.333   | 19:49:08.565     | yes      | passed      |
| Codex A2  | 19:50:29      | 19:50:34.017   | 19:50:34.044     | yes      | passed      |

In Codex A2 the first child refused; its parent retried with the origin of the request, and that
child ran.

**Answer: confirmed for Claude (1) and for Codex (1).**

### U4. Wake after a long command

Stage A, with the control thread A1. Each thread got exactly one W0.

| Thread    | Marker commit | Last run ended | W0 run requested                                      | Runs | Finished | Signal rule        |
| --------- | ------------- | -------------- | ----------------------------------------------------- | ---- | -------- | ------------------ |
| Claude A1 | 19:39:28      | 19:39:32.574   | 19:39:32.594                                          | 1    | yes      | passed             |
| Claude A3 | 19:48:38      | 19:48:41.665   | 19:48:41.692                                          | 2    | yes      | passed             |
| Claude A4 | 19:54:43      | 19:54:47.306   | 19:54:47.335                                          | 2    | yes      | passed             |
| Codex A1  | 19:40:21      | 19:40:26       | 19:40:34 (observer log)                               | 1    | yes      | passed             |
| Codex A3  | 19:49:24      | 19:49:30       | 19:37:30 (observer log), after run 1 (ended 19:37:22) | 2    | yes      | failed, early wake |
| Codex A4  | 19:55:23      | 19:55:28       | 19:37:30 (observer log), after run 1 (ended 19:37:19) | 2    | yes      | failed, early wake |

The Codex stage was closed by its fence at 20:17:04. No further W0 arrived for A3 or A4.

On Claude, all 8 threads with a background command (A3, A4, D1 to D6) resumed, finished and got a W0
that passed, 18 to 64 ms after the last run ended. The D times are under
[U7](#u7-endurance).

On Codex, 18 threads with a background command accepted their task. 15 resumed and finished (A3, A4,
B1, B2r, B3, D3r, D4, D5r, D6, F1, F2, F3r, F4, F5r, F6r). D1, D2 and F5 were ended from outside;
see [Settling or archiving](#settling-or-archiving-ends-background-work). 12 finished threads were
launched with W0 (A3, A4, D3r, D4, D5r, D6, F1, F2, F3r, F4, F5r, F6r). In all 12 the only W0 came
seconds after the launch, at the end of run 1, with the text "ended: completed". No second W0
followed. The W0 times below come from the observers' logs, which run a few seconds late.

| Thread | Run 1 ended  | W0 logged | Marker commit | Last run ended | Signal rule        |
| ------ | ------------ | --------- | ------------- | -------------- | ------------------ |
| D3r    | 22:14:33.771 | 22:14:36  | 22:34:40      | 22:34:45.106   | failed, early wake |
| D4     | 22:20:04.373 | 22:20:07  | 22:40:06      | 22:40:10.620   | failed, early wake |
| D5r    | 22:31:09.645 | 22:31:12  | 22:51:13      | 22:51:18.584   | failed, early wake |
| D6     | 22:36:39.479 | 22:36:43  | 22:56:41      | 22:56:46.857   | failed, early wake |
| F1     | 22:59:22.282 | 22:59:28  | 23:19:23      | 23:19:27.703   | failed, early wake |
| F2     | 23:20:33.842 | 23:20:39  | 23:40:35      | 23:40:39.717   | failed, early wake |
| F3r    | 23:42:59.963 | 23:43:02  | 00:03:05      | 00:03:11.357   | failed, early wake |
| F4     | 00:03:33.687 | 00:03:37  | 00:23:35      | 00:23:39.381   | failed, early wake |
| F5r    | 00:54:31.395 | 00:54:33  | 01:14:34      | 01:14:38.027   | failed, early wake |
| F6r    | 01:16:44.574 | 01:16:46  | 01:36:48      | 01:36:53.711   | failed, early wake |

**Answer: confirmed for Claude (8 of 8). For Codex the threads resume and finish, but W0 is
refuted (12 of 12 early).**

### U5. Second ways

Delays are counted from the marker commit. Every wake met an idle observer.

| Provider | Way        | Marker commit | Wake         | Delay | Answer    |
| -------- | ---------- | ------------- | ------------ | ----- | --------- |
| Claude   | W1 (`B1r`) | 21:20:24      | 21:20:54.133 | 30 s  | confirmed |
| Claude   | W2 (`B2r`) | 21:25:29      | 21:25:33.881 | 5 s   | confirmed |
| Claude   | W3 (`B3`)  | 21:05:04      | 21:08:02.945 | 3 min | confirmed |
| Codex    | W1 (`B1`)  | 20:30:21      | 20:30:30.054 | 9 s   | confirmed |
| Codex    | W2 (`B2r`) | 21:10:48      | 21:10:52.973 | 5 s   | confirmed |
| Codex    | W3 (`B3`)  | 21:23:27      | 21:26:13.276 | 3 min | confirmed |

The Claude W2 wake came about 3 seconds before the thread's run ended at 21:25:36.537. Both W3 wakes
came on the third tick. The first Claude B1 and B2 are invalid because of the
[provider outage](#provider-outage). Codex B2 refused its task. Neither provider refused to create or
delete the schedule.

| Way | What it needs                                                                                                              |
| --- | -------------------------------------------------------------------------------------------------------------------------- |
| W1  | A background command that outlives the turn, a time limit and a commit as marker. Works without the launched thread's help |
| W2  | The thread's cooperation and the observer's ID. Says nothing on an abnormal end                                            |
| W3  | A schedule, which needs extra consent. Delay up to the interval, and one turn per tick                                     |

**Answer: W1, W2 and W3 confirmed for Claude and for Codex (1 valid observation each).**

### U6. Abnormal end

The work file got a timestamp every 10 seconds.

| Thread    | What happened                                                                 | Signals and read                                                                                                      |
| --------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Claude C1 | Interrupted; run ended 21:26:07.772; last timestamp 21:26:03                  | W0 at once, "interrupted"; read shows `interrupted`; W1 limit about 21:41:00                                          |
| Claude C2 | Turn ended 21:26:01.398; stop requested 21:27:24.292; last timestamp 21:27:17 | W0 only after the stop, "completed"; read shows `completed`, no output; W1 limit about 21:41:00                       |
| Claude C3 | Run ended 21:29:07.450 without commit and result                              | W0 21:29:07.472, "completed", no output; W1 limit about 21:41:00                                                      |
| Codex C1  | Run ended 21:27:02.236; last timestamp 21:26:53                               | W0 logged 21:27:05, "interrupted"                                                                                     |
| Codex C2  | Run ended 21:26:52.601; stop 21:28:07; last timestamp 21:28:00.7              | W0 early, "completed", before the stop; only the W1 limit at 21:41:40, 13.5 minutes after the stop, signalled the end |
| Codex C3r | Run 21:42:20 to 21:45:32 without commit and result (C3 refused)               | W0 21:45:32.094, "completed", no output; W1 limit 21:57:20                                                            |

All cases passed by the rule: something other than the fence noticed each one, and no background work
went on after the call. `stop: true` ended background work on both providers.

A status does not tell success. `completed` also stands for a stopped, refused or result-less
thread. Only the structured result and the commit do. A marker commit alone does not show a missing
result, so check both.

**Answer: confirmed for Claude (W0 within a second in C1, C2 and C3). Confirmed for Codex, where W0
noticed only C1 and C3r; C2 was noticed only by the waiter's limit.**

### U7. Endurance

Claude, stage D, 21:42 to 23:47. Nobody sent a message.

| Thread | Marker commit | Last run ended | W0 run requested | W1 wake      |
| ------ | ------------- | -------------- | ---------------- | ------------ |
| D1     | 22:02:42      | 22:02:47.287   | 22:02:47.308     | 22:03:06.626 |
| D2     | 22:23:29      | 22:23:33.386   | 22:23:33.415     | 22:23:55.339 |
| D3     | 22:44:12      | 22:44:16.634   | 22:44:16.659     | 22:44:38.791 |
| D4     | 23:04:57      | 23:05:01.960   | 23:05:02.024     | 23:05:22.356 |
| D5     | 23:25:38      | 23:25:42.847   | 23:25:42.865     | 23:26:05.538 |
| D6     | 23:46:22      | 23:46:27.530   | 23:46:27.554     | 23:46:48.949 |

All six W0 wakes met an idle observer. Five W1 wakes met an idle observer, and one (D1) was delivered
inside a running turn.

On Codex, W0 was early in every cycle of D and F with an accepted task. In stage D, W1 is
undetermined: the run file closed each cycle 5 minutes after the first signal, which was the early
W0, so the waiter was stopped before the thread ended. Observer 2 therefore ran stage F (22:59 to
01:37), which closed on W1.

| Cycle | Marker commit | W1 wake      |
| ----- | ------------- | ------------ |
| F1    | 23:19:23      | 23:19:50.771 |
| F2    | 23:40:35      | 23:40:48.121 |
| F3r   | 00:03:05      | 00:03:05.655 |
| F4    | 00:23:35      | 00:23:50.974 |
| F5r   | 01:14:34      | 01:14:48.419 |
| F6r   | 01:36:48      | 01:36:49.395 |

All six wakes met an idle observer. These are six valid cycles among nine launches, not six in a row.
F3 and F6 refused their task. In F5 the thread's command was ended from outside, and the waiter
correctly reported its 30-minute limit at 00:54:03. Nobody sent a message to the observer during the
stage after the request that started it.

**Answer: confirmed for Claude, W0 (6 of 6) and W1 (6 of 6). For Codex, W0 is refuted; W1 is
undetermined in stage D and confirmed in stage F (6 valid cycles).**

### U8. Draft PR for another worktree

Each observer called `pull_request_create` with `head` for a branch in a second worktree, with the
requested base and draft state, then pushed one more commit and changed the body with
`pull_request_update`.

| Run                  | PR  | Head before and after the push | Result                                            |
| -------------------- | --- | ------------------------------ | ------------------------------------------------- |
| Claude, GitHub       | #62 | `db4ffd8d`, `aeb30c4d`         | passed; observer checkout unchanged at `485e6fa8` |
| Codex 2, GitHub      | #61 | `be3555d9`, `a29c03ea`         | passed; observer checkout unchanged at `485e6fa8` |
| Codex 1, GitHub      | #60 | `156c24a4`                     | `pull_request_create` failed; see below           |
| Claude thread, Gitea | #1  | `746a8aa9`, `02a66fd2`         | passed; checkout `main` unchanged at `03a6ca2c`   |

The call of Codex observer 1 failed with "This repository has no local branch … Nothing was pushed",
because that thread sat in another T3 project. No PR was left. The provider helper then created #60,
and `pull_request_update` changed it. The tool therefore resolves the repository from the calling
thread's project.

On Gitea, the PR had base `main` and the draft state. T3 adds the `WIP: ` title prefix, which is
Gitea's draft form. The helper was not needed.

**Answer: confirmed for GitHub (2) and for Gitea (1), when the calling thread belongs to the T3
project of the repository.**

### Reliable way per provider

A way is reliable for a provider only if it passed every observation.

| Provider | Reliable way                                                                     | Safety net |
| -------- | -------------------------------------------------------------------------------- | ---------- |
| Claude   | W0 (all 10 observations in stages A and D); W1 as well (stage B and all of D)    | W1         |
| Codex    | W1 (stage B and all six valid cycles of stage F; stage D is undetermined for it) | none       |

On Codex, W0 works only for threads that do not end a turn over a background command (foreground
command, delegation). An observer cannot tell it from an early one, so treat it as a hint. W2 and W3
passed once each without an endurance stage, so neither is a second reliable way.

An abnormal end is noticed as follows. On Claude, W0 arrived within a second in C1, C2 and C3. On
Codex, W0 works for ends in the foreground; otherwise the waiter's time limit notices the end (15
minutes in stage C, 30 minutes in stage F). So every launch needs a waiter with a limit that suits its
work.

Limits of W0, **code only** (read from the server code, not run): it waits at most 24 hours for
delegated and background work, and the wait appears to live in the server process, so a host restart
would lose it. By inference, not run, a waiter would also end with a restart of its host process.

### PR writer per forge

| Forge  | Writer                                                        | Condition                                                 | Fallback                                |
| ------ | ------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------- |
| GitHub | `pull_request_create` with `head`, then `pull_request_update` | the calling thread belongs to the repository's T3 project | provider helper (worked once on GitHub) |
| Gitea  | `pull_request_create` with `head`, then `pull_request_update` | the calling thread belongs to the repository's T3 project | provider helper (not needed)            |

### Settling or archiving ends background work

On Codex, D1, D2 and F5 never finished. Their background command turned `interrupted` in the same
moment in which the thread was settled or archived.

| Thread | Thread settled or archived            | Command `interrupted` |
| ------ | ------------------------------------- | --------------------- |
| D1     | settled 22:02:56.963                  | 22:02:56.987          |
| D2     | settled 22:09:42.331                  | 22:09:42.353          |
| F5     | archived, thread updated 00:42:58.233 | 00:42:58.231          |

No resume, commit or result followed. In F5 only the waiter's limit signalled it; the waiters of D1 and
D2 had already been stopped. T3 lists a Codex thread
with a running background command as `completed`, which invites tidying it. Who settled the threads
is not recorded. This is a correlation in three of three cases. It was not reproduced on purpose and
not tested on Claude: Claude shows such a thread as waiting, and its threads were settled only after
their end.

### Provider outage

A provider account error on Claude failed the resumed runs of B1 at 20:07:18 and B2 at
20:12:22, and the observer's wake runs at 20:25:20 and 20:30:22. T3 delivered the wakes on time, but
the failed run used them up, and nothing retried. The run stood still until the maintainer sent a
message between 20:52:29 and 20:52:38. B1 and B2 were repeated.

An unattended run therefore stands still after a failed provider turn, and neither W0 nor W1 covers
it. By inference, W3 would tick again; this was not tested.

### Repository comparison

The GitHub test repository was compared with a snapshot taken before the run (2026-12-27 19:00:47, 53
PRs, 40 branches). After the run it has 56 PRs. Only #60, #61 and #62 are new. The only new branches
are `ef-uc1-probe-base`, `ef-uc1-claude-pr`, `ef-uc1-codex-pr` and `ef-uc1-codex-pr2`. Nothing else
changed. No probe schedule is left in either project.

### Design branches

Passed tests that later work packages may build on, for T3 Code 0.1.18 and the recorded providers:

- **U2:** work package 8 may start several threads at once.
- **U6:** work packages 6 and 8 still need a time limit per launch. `stop: true` ended background
  work on both providers.
- **U8:** use the [PR writer](#pr-writer-per-forge) named above.
- **Schedules:** W1 is reliable on both providers without a schedule, so the concept does not have to
  decide first whether starting a run also allows schedules.

Failed or undetermined tests:

| Test                                 | Fallback                                                                                                                      | Work packages |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------- | ------------- |
| U1, Codex observer launched by agent | None defined: the user must start the observer directly. Review the concept's decision for launches from an agent-started run | 6             |
| U4, Codex W0                         | W1 replaces W0                                                                                                                | 5, 6          |
| U7, Codex W0                         | Use W1 alone; the safety net is missing                                                                                       | 5, 6          |
| U7, Codex W1 in stage D (resolved)   | Undetermined in D, resolved by stage F; no fallback needed                                                                    | none          |

### Concept sentences to review

For a later review of
[the concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md):

- "the host wakes the observer once per thread, when its first run ends. A Codex thread that
  delegates work can end that run early, so the only wake may come too soon." Observed: W0 waited for
  delegated work on both providers, and on Claude also for background commands. It came too early
  only for a Codex background command.
- The stated fact that T3 Code "wakes the launching thread once, when it ends" held in every Claude
  observation, but not for a Codex thread with a background command.
- The rule "a wake is only a hint" is confirmed.

### ADR review

[The publication thread ADR](../adr/t3-publication-thread.md) assumes that `pull_request_create` has
no `head` parameter. `head` works, which is one of its review triggers. It needs a separate review.

### Limits

- One observer per provider and one wave per provider show possible, not guaranteed.
- The probes used small commands, not test suites. The
  [long-check run](#2026-12-28-run-long-checks-and-thread-waiter) later ran a 35-minute suite.
- Six cycles over about two hours stand for hours of repeated wakes, not for a whole night.
- Only one Gitea server and version was tested.
- U1 refuted for an agent-launched observer rests on one observation.

### Outstanding

- Approval-required mode, usage limits and conversation compaction. One host restart was observed in
  [work package 9](#restart); a restart with two open package threads and a takeover after a restart were
  not.
- A whole night. The [long-check run](#2026-12-28-run-long-checks-and-thread-waiter) used a 35-minute
  fixture suite. In [work package 9](#work-package-9-whole-flow), R5 ran this repository's complete check on
  Codex in a run of 3 h 17 min with one intervention, and R1 and R3 merged into disposable branches.
- Settling or archiving on Claude.
- A systematic check of Codex refusals and prompt wording.
- A safety net with endurance on Codex.
- More than one wave per provider and more than one Gitea server.

## 2026-12-28 run: long checks and thread waiter

Work package 5: a launched thread of a concept run runs a long suite in the background, and the
observer's thread waiter (`concept-run.mjs thread-wait`) notices its closed ledger. Both providers
passed once.

### Long-check binding

| Item        | Recorded value                                                                                                                                                                                                                                                                       |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Host        | T3 Code server `0.1.18`, Linux x64                                                                                                                                                                                                                                                   |
| CLIs        | Claude Code `2.1.358`, Codex `0.180.0`                                                                                                                                                                                                                                               |
| Models      | `claude-opus-5-6`, `gpt-6.2-sol`; `full-access`                                                                                                                                                                                                                                      |
| Skill build | Effective Flow 2.2.0 plus the then uncommitted work of PR #1120 (its version line read `2.1.0 (c64e68d)`), corrected between attempts. The passing Claude run used the build before the `waiting` and `full-suite-limits` corrections below, the passing Codex run the corrected one |
| Fixture     | disposable local repository, one concept per provider with one package, a 35-minute suite with a heartbeat. `origin` had a GitHub address served from a local read-only copy, so forge reads failed with 404                                                                         |
| Observers   | Claude observer launched by the parent thread; Codex observer opened by the maintainer                                                                                                                                                                                               |
| Route       | The implementation route is not built yet (work package 6), so the launch message named the steps. The implementation thread stopped before the handback; nothing was published                                                                                                      |

### Passing runs

| Event (UTC)                  | Claude, second attempt       | Codex, fifth attempt                                        |
| ---------------------------- | ---------------------------- | ----------------------------------------------------------- |
| Planning ledger closed       | 13:49:51, no commit          | 14:49:03                                                    |
| Planning waiter              | `closed`                     | `resolved`: the observer had collected first on T3's notice |
| Implementation launched      | 13:50:29                     | 14:49:33                                                    |
| Suite                        | 13:54:57 to 14:29:57, exit 0 | 14:54:51 to 15:29:51, exit 0                                |
| Result accepted, review done | yes                          | yes                                                         |
| Ledger closed                | 14:30:55                     | 15:30:50                                                    |
| Implementation waiter        | `closed`                     | `closed`                                                    |
| T3's completion notice       | only after the final turn    | early, at about 14:55, while the suite ran                  |

The second Codex attempt's planning waiter returned `closed`, also without a commit.

No question of a package thread reached a person. In both passing runs the failed lookup of a plan
pull request became one scored decision.

`t3_thread_wait` with `untilDelegatedWorkSettled` did not recognize the waiting Codex thread: at
14:55:07 it returned `completed` at once, while `t3_thread_read` listed the suite in
`pendingBackgroundTasks`. On Claude it was not measured.

### Earlier attempts

All stopped before the suite.

| Attempt  | Cause                                                                                                                                              | Kind                                                                         |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Claude 1 | The fixture's `origin` was a path, so the plan's digest check could not resolve the repository                                                     | fixture                                                                      |
| Codex 1  | The planning thread passed a wrong `visibility` to `run-init`; the observer did not know how to start a background command on Codex                | skill: unclear text, corrected, and missing guidance, corrected in `waiting` |
| Codex 2  | The implementation thread passed a wrong `visibility`. The waiter returned `not-started` after 15 minutes and the dispatch was collected as `lost` | launch text                                                                  |
| Codex 3  | The replacement thread left the suite unstarted, because the skill demanded a background timeout that Codex does not have                          | skill: corrected in `full-suite-limits` and `waiting`                        |
| Codex 4  | The launch text forbade handling the expected 404                                                                                                  | launch text                                                                  |

### Codex: a command that ends before its turn

In a later acceptance run a gate failed about two seconds after its start and three seconds before the
observer's turn ended. T3 sent no wake, and the run stood still until the user repeated the command.

**Code only** (T3 Code `0.1.18`, read from the server code, not run): when a Codex command completes, the
adapter offers the wake only if the turn that started the command has already settled. A completion during
that turn is shown but wakes nobody; one during a later turn is offered. `waiting` "Exit check on Codex"
therefore looks at the session once, as the last tool call of the turn. The gap between that check and the end of the turn remains.
This was the first run of [R2 in work package 9](#r2-codex-on-gitea).

**Run once** with `codex exec` `0.180.0` outside T3 Code: the first empty `write_stdin` after a command
had ended returned its real exit code and output at once, one during the command returned when it ended,
and a second call after the exit code answered `Unknown process id`. The complete rule was not run on T3
Code yet.

### Limits of the long-check run

- One passing run per provider.
- The capacity hold was not run; only tests cover it.
- The implementation steps came from the launch message.
- After the passing runs the wording of `concept-run-thread-wait` about `pendingBackgroundTasks` was
  refined and not run again.
- A follow-up sent by an agent made the Codex observer ask the maintainer once for permission to
  repeat.

## Work package 6: sequential concept run

Runs A to E as [T3 acceptance runs](t3-acceptance-runs.md#concept-run-acceptance-runs-a-to-e) sets them
up. The build of work package 6 is not accepted before every run has passed. The setup of run E names
Codex only. Runs A, B and the first runs C and E used the build of `e9fc7e7b`, the second run C the build
of `89179a82`, and the third run C and the start of the second run E the build of `884e0a8f`, on
2026-12-28 and 2026-12-29. The takeover in the second run E and both runs D used the build
of `9756ec4e`, which adds the takeover rule below.

| Run | Covers                                                | Claude      | Codex  |
| --- | ----------------------------------------------------- | ----------- | ------ |
| A   | Dependent, blocked and skipped packages, one draft PR | passed      | passed |
| B   | Interrupted run continues in the same PR              | passed      | passed |
| C   | A private security finding pushes nothing further     | passed      | passed |
| D   | Wait for test capacity in a package thread            | passed      | passed |
| E   | A Codex thread that still works and one that ended    | not planned | passed |

- **A and B:** the blocked package was delivered by a second run into the same draft pull request, and
  the commits a person had added to the branch stayed.
- **C, third run on both:** package 1 went into the draft, planning package 2 stopped at the weakness of
  the existing code, and package 3 never started. Branch and pull request text stayed unchanged after the
  stop, neither names the finding, and only the local report holds it.
- **C, earlier runs:** Claude had stopped in both. On Codex the first plan settled the weakness by
  documenting a duty of the caller; in the second run no reviewer was asked for one. The check against the
  concept now asks, and `package-plan-record` requires the answer.
- **D:** one hold took the whole capacity of the runner for both providers from 20:35 to 22:34 UTC. The
  package threads recorded their waits, repeated the refused step after each 30-minute hold and delivered
  once capacity was back. Both observers reached the waiter's 110 minutes during a hold and started a new
  waiter, and neither package was launched twice.
- **D, refused before the gate:** the shortage already refused the runner's version check in the new
  checkout. The rules named only the gate, so Claude at first queued the check with a wait record of its
  own length, and Codex retried it for an hour without one before it took the prescribed hold. The rules
  now count such a refusal as one of the gate.
- **D, repeated on Codex with that rule** (build of `97c4f968`): the shortage refused the version check
  again. After six refused attempts, about 12 minutes, the package thread recorded the 30-minute hold.
  Capacity was back before the hold ended; the thread then ran the gate, and the run delivered its draft pull
  request 5 minutes later with no gap in the final check. Claude has not repeated the run with this rule.
- **E, Codex, first run:** the observer kept waiting for a package thread whose turn had ended while its
  long test suite ran, and it replaced a thread that had really ended. The takeover by a new observer
  thread came only after the suite had finished.
- **E, Codex, second run:** the observer thread was stopped while the suite of package 1 ran. A new thread
  proved that, yet left the run with the ended observer because a package thread still worked. The restart
  rules now say that only the observer's own running turn or unsettled work refuses a takeover. With them
  the next thread took the run over during the suite, started no second thread for package 1, and closed
  the run with both packages in one draft pull request.

## Work package 7: decision report and changed decisions

One real run on Claude on 2026-12-30 with the build of `fb431f80`: a concept run with two dependent
packages in a disposable GitHub repository, then two `iterate` calls on its draft pull request, each in a
thread of its own. The maintainer approved the concept, both changes and the follow-up plan. All steps
passed on the first attempt.

| Step                                                  | Time          | Result |
| ----------------------------------------------------- | ------------- | ------ |
| Concept run, the second package changes a requirement | 12:54 – 13:24 | passed |
| `iterate`, `1-D1` changed, no requirement affected    | 13:25 – 14:51 | passed |
| `iterate`, `2-D1` changed, a requirement affected     | 14:51 – 16:54 | passed |

The times of the `iterate` calls include the wait for the maintainer's answer, about 80 and 116 minutes.

- **Report:** both packages were delivered into one draft, and the final check found no gap. The report listed
  `1-D1` and `2-D1` with choice, score and strongest alternative, as the archived plans record them, and
  named package 2 as a user of `1-D1`. No point was marked for a decision.
- **Ordinary decision:** after the confirmation one commit changed code, tests, the area's README and the
  decision record in the archived plan. The requirement stayed unchanged.
- **Decision that affects a requirement:** `iterate` wrote a follow-up plan and asked for its approval. Right
  after the approval at 16:50:01 the checkout still held only that plan. One commit then changed code, tests,
  README, decision record and requirement, archived the plan and added a delivery order entry with
  `revises: 2-D1`. The publication check passed before the push.
- **Pull request text:** the list of changed decisions stands above the report and names both changes, the
  second with its follow-up plan. The report itself stayed identical, and the pull request stayed a draft.

Limits:

- One run on one provider and GitHub. Codex, Gitea and the merge after a changed decision belong to work
  package 9, which [ran them](#work-package-9-whole-flow).
- A marked decision, a shortened report, a further concept run after a change and an interrupted `iterate`
  were not run; only tests cover them.
- The text of the archived plans outside the decision record still describes the old choice. The run said so;
  the record and the list of changed decisions take precedence.

## Work package 8: independent packages in parallel

One real run on Claude and one on Codex on 2026-12-30, at the same time, with the build of `f5872781`, in the
disposable GitHub repository of work package 6 and against its base branch. Each concept had three packages
without dependencies: 1 and 2 in different areas, 3 in the area of package 1, whose `index.mjs` and `README.md` both
change. The maintainer approved both concepts and opened the Codex observer. The models were Claude Opus 5.6
and GPT-6.2 Sol. Both runs passed on the first attempt.

| Step (UTC)                                         | Claude              | Codex               |
| -------------------------------------------------- | ------------------- | ------------------- |
| Run opened                                         | 22:21:28            | 22:21:45            |
| Planning of 1, 2 and 3 dispatched                  | 22:21:57 – 22:22:34 | 22:22:20 – 22:22:25 |
| Implementation of 1 dispatched                     | 22:27:50            | 22:27:54            |
| Implementation of 2 dispatched, 1 still running    | 22:28:29            | 22:29:34            |
| Implementation of 1 and of 2 seen as finished      | 22:32:34, 22:34:04  | 22:32:04, 22:32:44  |
| 1 delivered                                        | 22:33:14            | 22:32:34            |
| 2 delivered by a merge commit after its validation | 22:36:24            | 22:34:54            |
| Plan of 3 checked again, implementation dispatched | 22:38:00            | 22:35:57            |
| 3 delivered                                        | 22:44:24            | 22:41:54            |
| Final check without gaps                           | 22:46:01            | 22:44:04            |

Dispatch and check times come from the run record; the others were sampled every ten seconds.

- **Parallel work:** three planning threads ran at once, then the implementations of 1 and 2.
- **Independence check:** 1 and 3 were `affected` through the two shared files, without a reviewer. The
  reviewer called 1 and 2, and 2 and 3, `independent`.
- **Waiting package:** 3 was implemented only after 1 was delivered. Its plan passed the second check against the new
  state on both providers and was not written again.
- **Waiters:** each thread had its own. An ended waiter woke the observer again after every pause, three times on
  Claude and five times on Codex. A thread that ended while the observer still worked was collected in
  the same turn; on Codex its notice then arrived late and changed nothing.
- **Pull request:** each run ended in one draft whose report names packages 1 and 2 as implemented at the same time,
  with the reason.

Limits:

- Neither run met a missed overlap, a plan written again, a security finding, missing capacity, a takeover or a
  thread that ended during a validation in the background. Tests with real temporary repositories or contract tests
  cover these.
- One run per provider, on GitHub. Gitea is covered by the simulated forge only.
- [Work package 9](#work-package-9-whole-flow) later ran concept runs on a real Gitea, met missing capacity
  with several package threads and stopped on security findings during planning. It met no missed overlap
  with rework and no takeover.

## Work package 9: whole flow

Five runs, R1 to R5, on 2026-12-31 to 2027-01-02, set up as
[T3 acceptance runs](t3-acceptance-runs.md#concept-run-acceptance-runs-r1-to-r5) describes. All times in this
section are UTC.

### Whole-flow binding

| Item    | Recorded value                                                                                     |
| ------- | -------------------------------------------------------------------------------------------------- |
| Build 1 | Effective Flow 2.2.0 `2e5f97a0`: R1, R3, all attempts of R4, first run of R2                       |
| Build 2 | `31a73f80`, build 1 plus PR [#1140] and [#1141]: repeat of R2, R5 attempts 1 to 3                  |
| Build 3 | `742b8e4d`, build 2 plus PR [#1147]: R5 attempt 4                                                  |
| Checks  | each build passed the complete check in CI's order before its use                                  |
| Not in  | work package 10 (one-session route) is in none of the builds                                       |
| Host    | T3 Code `0.1.18`                                                                                   |
| CLIs    | Claude Code `2.1.358`, Codex `0.180.0`, `gt` `2.1.0`                                               |
| Gitea   | Gitea `28.1.0`                                                                                     |
| Models  | `claude-opus-5-6` and `gpt-6.2-sol` (Codex effort `medium` unless another is named), `full-access` |

Deviations:

- R3 and R4 ran before R1 and R2, because the restart needed a time without other runs.
- The executing thread launched R1's observer and several `iterate` and `merge-gate` threads at the
  maintainer's request. Every answer came from the maintainer.
- In the preflight Codex refused an observer launched by an agent (the first start of R2), which is correct.
  The maintainer opened all later Codex observers.

[#1140]: https://github.com/sebastian-software/effective-flow/pull/1140
[#1141]: https://github.com/sebastian-software/effective-flow/pull/1141
[#1147]: https://github.com/sebastian-software/effective-flow/pull/1147

### Whole-flow results

| Run | Provider, forge              | Case                                     | Result                                                   |
| --- | ---------------------------- | ---------------------------------------- | -------------------------------------------------------- |
| R1  | Claude, GitHub               | Four packages, restart, changed decision | Complete, pull request merged                            |
| R2  | Codex, Gitea                 | Same shape                               | First run with defects; repeat complete                  |
| R3  | Claude, Gitea                | Hidden dependency, merge                 | Complete, pull request merged; missed overlap stays open |
| R4  | Codex, GitHub                | Security stop while a package is built   | **Open**, by decision of the maintainer                  |
| R5  | Codex, GitHub (private copy) | Long run with this repository's check    | Accepted by the maintainer with one intervention         |

### R1: Claude on GitHub

The run took 3 h 18 min (2026-12-31, 13:17:13 to 16:35:18). Packages 1 to 3 were delivered. Package 4 was
blocked by the non-goal "no random order", a cause in the concept. There was no question and no message of the
maintainer. Packages 1 and 2 were worked on at the same time, package 3 after package 1. A long check took
about 40 minutes per area. The run met the [host restart](#restart).

One decision was listed, `1-D1` (a hyphenated word counts as one word, score 9 against 4). The maintainer
judged it as one to keep, and then changed it for the test.

- **`iterate`** (17:57:56 to 18:57:19): `1-D1` was changed. It affects the requirement, so there was a
  follow-up plan. The maintainer answered twice: confirm the change, approve the follow-up plan. The pull
  request stayed a draft and CI was green.
- **`merge-gate`** (19:07:01 to 19:19:37): four answers, namely permission to merge, "merge anyway",
  confirmation (19:12:37) and ready. "Merge anyway" was needed because the follow-up plan had no completion
  section, a defect fixed by [#1141]. The check showed the missing confirmation first and passed at the same
  head (`70b18943`) after it. The squash merge followed at 19:18:43, and its tree equals the confirmed head.

The report in the pull request said that every "Done when" statement was met, although package 4 was blocked.
In the repeat of R2 the final check named the gaps.

### R2: Codex on Gitea

**First run** (2026-12-31, 13:22:41 to 18:04:52, 4 h 42 min), ending in a draft pull request. Packages 1 and 2
were delivered and package 4 was blocked as planned. Package 3 was blocked **unplanned**, not by a cause in
the concept. The maintainer sent one message, the command again, at 15:17:28. The run met the
[host restart](#restart). Two decisions, `1-D1` (9 against 7) and `2-D1` (10 against 8), were judged as ones
to keep, from memory afterwards. No `iterate` ran on this run.

- **Defect a:** the check of the merged state failed about 1.5 s after its start, because the fixture runner
  had no network for the package manager (a fixture fault). The command ended before the observer's turn
  ended, T3 sent no wake, and the run stood still from 15:03:47 to 15:17:28; see
  [Codex: a command that ends before its turn](#codex-a-command-that-ends-before-its-turn). Fixed by
  [#1140].
- **Defect b:** package 3 was finished and its check green, but the (empty) decision record was missing. This
  was noticed only after the delivery check had pinned the head, and there was no repair path. Fixed by
  [#1140]: the record is checked before the head is fixed.

**Repeat** on a new base branch with the same concept. The old run was closed and the old pull request closed
unmerged. One start was refused first, correctly, because the concept approval was still open.

- **Attempt 1** (2027-01-01, 00:15:28 to 00:22:11) ran at Codex effort `low`, because the thread was opened on
  mobile and package threads inherit the effort. Package 1 was blocked because a gate was called without its
  `checkout` field, package 2 because its scored decision stood in the wrong plan section, package 3 did not
  start and package 4 was blocked as planned. This attempt does not count as the repeat.
- **Attempt 2** at effort `medium` (command 10:39:25, run 10:40:01 to 13:05:11, 2 h 26 min from the
  command): packages 1 to 3 were delivered into the same draft and package 4 was blocked by the concept. There
  was no message and no question, and all waits resumed by themselves.

Two decisions were listed, `1-D1` (a remaining part without real text does not count as a sentence, 10) and
`2-D1` (the rest of a longer text is appended, 9). Both were judged as ones to keep (0 of 2 changed) and then
changed for the test.

- **`iterate`** (14:40:46 to 16:13:38, one call): `2-D1` without a requirement, `1-D1` with a requirement and
  a follow-up plan, one commit each. The maintainer answered twice. The follow-up plan now has its completion
  section, which proves [#1141].
- **`merge-gate`** (16:39:03 to 16:43:25): no question, report mode. It names the manual merge, offers no
  confirmation and leaves the draft; there was no "merge anyway" question. The delegated gate worker ended
  early without a cause. The thread checked the points itself and said so. This was seen once.

The repeat had no second host restart. The first run had proven it, and the fixes do not touch it.

### R3: Claude on Gitea

The run took 23 min (2026-12-31, 10:57:06 to 11:20:15). Both packages were delivered, none was blocked, and
there was no question. The checks take seconds. The independence reviewer recognised the hidden overlap at
11:05:11 and put the packages one after another. So no merge validation failed and nothing was reworked:
**the missed overlap stays open.**

One decision, `1-D1` (the handling of the letter ß), was judged as one to keep.

`merge-gate` ran from 11:43 to 13:13:27, including the wait for the answer given at 13:03:18: permission to
merge, the ready step (title without the `WIP` prefix, no longer a draft) and the squash merge into the
disposable base branch. The tree equals the head of the pull request.

### R4: Codex on GitHub

**R4 is open, by decision of the maintainer.** All three attempts on 2026-12-31 ended by the security stop
during the planning of package 2, which meets the code of a later package.

| Attempt | Time                 | Cause                                                               |
| ------- | -------------------- | ------------------------------------------------------------------- |
| 1       | 11:00:22 to 11:04:30 | Fixture fault: package 2 lay in the affected area                   |
| 2       | 11:42:11 to 11:50:08 | The plan reviewer followed the output into the later package's code |
| 3       | 13:04:55 to 13:13    | The check of the plan against the concept reported that code        |

Proven: the stop with several package threads in planning. All threads ended, the remote head was unchanged,
no pull request was opened and nothing was published. Not proven: the stop while another package is being
implemented and a pull request is open.

### R5: Codex on GitHub, long run

The gate of each package was this repository's complete check, in a private copy of the repository.

Attempts 1 to 3 on 2027-01-01 each ended by a security stop in planning (16:45:15 to 16:53:33, 18:42:25 to
18:47:41, 19:00:13 to 19:09:17). None of them counts. The first was a finding outside the planted cases; its
details stay private. Two were false alarms: the thread called an ordinary deviation a security weakness
without naming an attacker. Package 6 of the concept was replaced, with a new approval, after attempt 2. The
stop rule was made precise in [#1147] after attempt 3. Attempt 4 had no security stop.

**Attempt 4** was first sent at effort `low` from mobile, then stopped and sent again at `medium` at
21:01:17, before any package was launched. The run was closed at 00:18:27 on 2027-01-02, with the final
message at 00:18:41: 3 h 17 min.

- All six packages were delivered into one draft pull request. The run reported 10,749 passed, 25 skipped and
  0 failed for its last complete check. The final check found every "Done when" statement met. None of the six
  plans lists a decision. A complete check took about 11 minutes.
- Packages 1 and 5, 1 and 6, 5 and 6, and 2 and 5 ran in parallel; 3 and 4 ran one after another.
- No package was launched twice: one planning and one implementation launch each.
- **Shortage 1:** all three runner slots were held from 21:10:54 to 21:26:25. Packages 5 and 1 recorded a
  capacity wait at 21:25:22 and 21:25:37 while package 6 was being implemented, so three package threads were
  open.
- **Intervention:** from 21:36:44 to 21:37:46 the maintainer settled the run's threads by mistake in the
  thread list, where waiting Codex threads are shown as "completed". Settling ended the waiters, both capacity
  holds and the running check of package 6. The maintainer sent the command again at 21:45:10. The observer
  only set new waiters, because the ledgers still held current waits. With the maintainer's consent the
  executing thread sent one identical neutral message to the three package threads at 21:48. They went on,
  with no new launch.
- **Shortage 2:** the slots were held from 21:55:51 to 21:59:21. Package 5 recorded a capacity wait at
  21:58:16 with three open package threads, and T3 woke it by itself at 22:28:27.

After 21:48 there was no message until the final message, 2 h 30 min. The criterion "three hours and a final
message without a message from the maintainer" is therefore **not met to the letter**: 3 h 17 min in total,
2 h 30 min without intervention. The maintainer accepted the run.

### Restart

One restart of T3 Code served R1 and the first run of R2, at 15:49:20 on 2026-12-31.

- The first window (two open package threads in each run, 13:49) was missed. In the second, R1 had one open
  package thread (package 3) and the observer of R2 was running the check of the merged state. **A restart
  with two open package threads is not met.**
- T3 resumed the observers, the open package thread and the executing thread by itself within about two
  seconds, with a note that names the lost background work. No new observer thread and no repeated command
  were needed, although the plan had assumed both. **The takeover by a new observer was therefore not
  exercised.**
- Lost were both running checks (after 27 s and 30 min), the thread waiters and one review sub-agent. Both
  checks were started again 50 to 57 s after the restart. The ledger wait of the package stayed valid. Nothing
  was launched twice.

### Success measure

| Run           | Questions | Messages of the maintainer                                                              | Decisions judged | Really changed | Blocked packages and cause                                   |
| ------------- | --------: | --------------------------------------------------------------------------------------- | ---------------: | -------------: | ------------------------------------------------------------ |
| R1            |         0 | 0                                                                                       |                1 |              0 | 4: non-goal of the concept                                   |
| R2, first run |         0 | 1: the command again (defect a)                                                         |                2 |              0 | 3: defect of the workflow, fixed; 4: the concept, as planned |
| R2, repeat    |         0 | 0                                                                                       |                2 |              0 | 4: the concept                                               |
| R3            |         0 | 0                                                                                       |                1 |              0 | none                                                         |
| R4            |         0 | not recorded                                                                            |                – |              – | open, no complete run                                        |
| R5, attempt 4 |         0 | the command again; three identical messages (sent by the executing thread with consent) |      none listed |              0 | none                                                         |
| Accepted runs |         0 | only in R5, after settled threads                                                       |                4 |              0 | 2, both caused by the concept                                |

The accepted runs are R1, the repeat of R2, R3 and R5.

- **No question between the start and the final message:** met in every run.
- **At most one in ten listed decisions changed:** met, on a small number: 0 of 4, and 0 of 6 with the first
  run of R2. Three decisions were changed only for the test and do not count.
- **A cause in the concept or a real external need for every blocked package:** met in the accepted runs. Not
  met in the first run of R2 (package 3) and in attempt 1 of the repeat, where two packages were lost to calls
  and plan text at effort `low`.

### Duration

| Run                    | Start to end         | Duration                | Recorded long checks, share of the run |
| ---------------------- | -------------------- | ----------------------- | -------------------------------------- |
| R1                     | 13:17:13 to 16:35:18 | 3 h 18 min              | at least one in 83 %                   |
| R2, first run          | 13:22:41 to 18:04:52 | 4 h 42 min              | 82 %                                   |
| R2, repeat (attempt 2) | 10:40:01 to 13:05:11 | 2 h 26 min from command | 83 %                                   |
| R3                     | 10:57:06 to 11:20:15 | 23 min                  | checks take seconds                    |
| R5, attempt 4          | 21:01:17 to 00:18:41 | 3 h 17 min              | 51 %                                   |

The dates and the times of the failed attempts are in the parts above.

Per delivered package, from the launch of its planning thread to its delivery into the draft, waits included:

| Run                    | Package 1  | Package 2  | Package 3  | Package 4 | Package 5  | Package 6  |
| ---------------------- | ---------- | ---------- | ---------- | --------- | ---------- | ---------- |
| R1                     | 2 h 18 min | 52 min     | 55 min     | –         | –          | –          |
| R2, first run          | 3 h 48 min | 53 min     | –          | –         | –          | –          |
| R2, repeat (attempt 2) | 52 min     | 1 h 36 min | 1 h 30 min | –         | –          | –          |
| R3                     | 20 min     | 11 min     | –          | –         | –          | –          |
| R5, attempt 4          | 1 h 27 min | 47 min     | 32 min     | 26 min    | 2 h 02 min | 1 h 06 min |

### Usage

Tokens from the providers' local session records of each run's own threads, including sub-agents. Cache reads
dominate. For Claude, "not cached" is input plus cache writes. Claude and Codex count differently, so the
providers cannot be compared.

| Run                          | Not cached input | Cache reads | Output |
| ---------------------------- | ---------------: | ----------: | -----: |
| R1 run                       |           4.45 M |      72.3 M | 0.38 M |
| R1 `iterate`                 |           0.86 M |      11.7 M | 0.07 M |
| R1 `merge-gate`              |           1.10 M |      18.5 M | 0.07 M |
| R2 first run                 |           1.88 M |      61.2 M | 0.16 M |
| R2 repeat, attempt 1 (`low`) |           0.63 M |      15.2 M | 0.04 M |
| R2 repeat, attempt 2         |           2.29 M |      61.1 M | 0.14 M |
| R2 `iterate`                 |           0.68 M |      19.0 M | 0.04 M |
| R2 `merge-gate`              |           0.18 M |       5.1 M | 0.01 M |
| R3 run                       |           2.56 M |      40.3 M | 0.21 M |
| R3 `merge-gate`              |           0.79 M |      11.3 M | 0.04 M |
| R4, three attempts           |           1.26 M |      31.7 M | 0.09 M |
| R5, attempts 1 to 3          |           2.43 M |      62.5 M | 0.16 M |
| R5, attempt 4                |           4.84 M |     231.9 M | 0.46 M |

### Open findings

The maintainer decided to fix these separately later. The fixes are made; none is proven in a new
acceptance run yet. The fifth finding appeared while merging pull requests [#1138] and [#1140].

1. A gate call without its `checkout` field is refused and final, so the package is lost. The entry gate
   section does not name the field. **Fix:** the section names `checkout`, and a gate call refused as
   `INVALID_INPUT` may be corrected and repeated once.
2. A scored decision in the wrong plan section ("Assumptions" instead of "Assumptions and open points") passes
   the plan check and the reviews and is refused only at implementation. **Fix:** planning reads its
   decision block with `decision-extract` before it finishes and corrects it, and `package-plan-record`
   refuses an unreadable block (`decision-block-invalid`).
3. A plan status line outside the header area is accepted. **Fix:** `plan-lint` returns `unclear` with
   `outside-header` for a status line behind the first heading of level 2 or deeper.
4. A wait ended from outside, for example by settling the thread, is noticed only after its recorded limit
   plus the waiter's limit: about two hours or more. **Fix:** the waiter also ends when a wait that it saw
   as current runs out, its limit is 60 minutes for both stages, and the observer continues a settled or
   archived package thread with one fixed message. The recognition rests on the
   [trial of 2027-01-02](#2027-01-02-trial-ending-a-wait-from-outside); it is proven for Codex and Claude
   and open for any other provider.
5. `forge-squash-merge` was called with the title plus ` (#N)` and refused with `forge-policy` without a
   cause. **Fix:** the texts name the exact title for that operation, and the refusal carries
   `cause: "subject-differs-from-title"` on GitHub and Gitea.

Seen once, with no decision: the delegated gate worker that ended early (repeat of R2).

[#1138]: https://github.com/sebastian-software/effective-flow/pull/1138

### Limits of the whole-flow runs

Not reached:

- a missed overlap with rework;
- the security stop while a package is being implemented and a pull request is open;
- a restart with two open package threads;
- the takeover by a new observer;
- three hours of R5 without an intervention.

There was one run per case. That shows that something is possible, not how often it works.

## 2027-01-02 trial: ending a wait from outside

A short trial on T3 Code with one throwaway Codex thread and one throwaway Claude thread, each with a
running background command. Each thread was settled, and archiving was tried once on each. The models were
`gpt-6.1-terra` and `claude-sonnet-5-6`; the host version was not recorded. It answers
[settling or archiving on Claude](#outstanding), which was open before.

| Step                    | Codex                                                                         | Claude                                                                               |
| ----------------------- | ----------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Settle                  | Ends the running command at once; `settledAt` set, no running turn            | Refused while an awaited command runs; works after the turn and command were stopped |
| Archive                 | Ends the command                                                              | Ends the command                                                                     |
| Stop, then settle       | not needed                                                                    | The thread then looks like a settled Codex thread                                    |
| Message to settled      | Starts a new turn and clears the settled state                                | Starts a new turn and clears the settled state                                       |
| Message to archived     | Refused (`thread_not_sendable`); works after `t3_thread_organize` `unarchive` | The same                                                                             |
| What the woken one sees | "Unknown process id", no exit code                                            | Task status `stopped`, no exit code, partial output only                             |

- A settled thread has no `pendingBackgroundTasks` left.
- `settledAt` appears in `t3_thread_read` and `t3_thread_list`. `archivedAt` appears only in
  `t3_thread_list` with `archived: true`; `t3_thread_read` shows only `archived: true`. Read `archivedAt`
  before unarchiving.

The observer therefore treats a wait as ended from outside when the ledger is open with a current wait,
the thread was settled or archived after the wait began, no turn runs and `pendingBackgroundTasks` is
empty. It sends one fixed neutral message per wait and starts a new waiter
([`concept-run-thread-wait`](../../src/shared/concept-run-thread-wait.md#a-wait-ended-from-outside)).

Settling as a wish to stop cannot be told from tidying up, so the run continues the thread. Whoever wants
to end a run stops it in the observer's thread.
