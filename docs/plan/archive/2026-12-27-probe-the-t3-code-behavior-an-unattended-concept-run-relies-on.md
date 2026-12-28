# Probe the T3 Code behavior an unattended concept run relies on

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-unattended-run-acceptance.md
**Base branch:** origin/effective-flow/concept-autopilot-integration
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#1

## Approval view

- **Intent.** Find out by real runs whether T3 Code carries an unattended concept run, and record each
  answer with date, host version and provider before anything is built on it.
- **Deliverable.** A new evidence page, its index entry, and a pointer from the existing launch record.
  No change to `src/`, to the concept or to an ADR.
- **Questions.**
  - Can a run that asks nothing launch threads, several at once, also hours after its start?
  - Does T3's own completion wake come after the real end of a launched thread when that thread
    delegates work, waits for a long command, is stopped, or ends without a result?
  - Which second way of noticing the end works beside it, and do both hold for about two hours?
  - Can a thread open and update a draft PR for a branch in another worktree, on GitHub and Gitea?
- **How.** You open one observer thread on Claude and one on Codex with a prepared prompt. Each works
  through a written run without asking you anything.
- **Second ways tried.** A bounded background waiter on the observer, a message from the launched
  thread, and a recurring schedule.
- **Decisions taken.**
  - The probes use small synthetic tasks, not Effective Flow workflows; those do not exist yet.
  - Launched threads use the observer's own provider and model, as the concept intends.
  - A way counts as reliable only if it noticed every observed end, not most of them.
  - If the T3 PR tool fails on a forge, the provider helper is tried once there.
- **What a failure means.** A failed test is a valid result. The page names the fallback or the work
  package it blocks.
- **Non-goals.** No test of permission-prompt modes, usage limits, host restarts, conversation
  compaction, real test suites or merging.
- **Cost.** About 35 small threads and roughly four hours of unattended running time.
- **Temporary objects.** Branches and draft PRs in the public `sebastian-software/sf-test-repo`, one new
  private repository on your Gitea, two clones, two T3 projects, the threads and their worktrees.
  Cleanup removes them after your confirmation.
- **Risks.** Threads run with full access and without prompts. A probe that stands still needs a
  message from you, which is itself a result. The evidence holds for one host version.
- **Needs you.** One confirmation of the setup, one prompt pasted into each of two new threads, a
  message when both have finished or stand still, and one cleanup confirmation. Autopilot cannot run
  this plan.

## Requirement

This plan implements work package 1 of
`docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md`. The concept lets one observer
thread start planning and implementation threads, end its turn, and be woken when they end. The
host's own tool description promises one wake, for the end of a thread's **first run**, "best effort".
A thread that delegates work or waits for a long command can end that first run long before its work
is done. The server code suggests that the wake waits longer than the description says; no run has
shown it. Packages 5 and 6 depend on the answers, and package 8 on starting several threads at once.

The page answers these questions, each for Claude and for Codex unless stated otherwise:

- **U1 Launch without a question.** Does a run that asks nothing launch the threads its instructions
  name, without a question, refusal or permission prompt, both in the user's own turn and in turns
  started by a wake?
- **U2 Several at once.** Do four threads launched in one turn all start, run side by side in worktrees
  of their own, and return their results?
- **U3 Wake after delegation.** When does T3's completion wake (**W0**) arrive for a thread that
  delegates three times and ends its turn in between?
- **U4 Wake after a long command.** The same for a thread that waits in the background for a command
  longer than the ten-minute foreground limit.
- **U5 Second way.** Which of three candidates wakes the idle observer after the real end without W0:
  a background waiter (**W1**), a message from the thread (**W2**), or a schedule (**W3**)?
- **U6 Abnormal end.** What does the observer notice when a thread is interrupted, stopped, or ends
  without a result or commit? Does the background work of a stopped thread end?
- **U7 Endurance.** Do W0 and the chosen second way each work in six consecutive cycles of about 20
  minutes, without a message from a person?
- **U8 PR for another worktree.** Can a thread create and later update a draft PR for a branch checked
  out in another worktree, on GitHub and on Gitea?

Workflow: Documentation, because the deliverable is a developer-guide evidence page and no product
source changes. The earlier launch probe
(`docs/plan/archive/2026-12-26-verify-t3-thread-launch-facts-the-launch-wave-and-launched-merge-gate-runs.md`)
was delivered the same way.

### Verified context

- T3 Code server 0.1.18 on 2026-12-27; providers `claudeAgent` and `codex` can run child tasks.
- `docs/developer-guide/t3-thread-launch-acceptance.md` confirms, for single-run threads after an
  interactive confirmation: launch, structured result through `t3_thread_wait`, and one wake.
- The same page records that a thread read reports `status: running` while a thread waits for an answer,
  and that reading a result counts as delivery.
- `t3_thread_wait` accepts `untilOutput` and `untilDelegatedWorkSettled` and waits at most 45 seconds
  per call. It is a check, not a wake.
- Read from the server code of 0.1.18, not observed:
  - `notifyOnCompletion` waits until the launched thread's delegated and background work has settled,
    for up to 24 hours, then queues one wake behind the observer's active turn. The wait appears to live
    in the server process, so a host restart would lose it.
  - `t3_thread_wait` returns `next` only for a caller's own `delegate_task` child, never for a launched
    thread.
  - An interrupt without `stop: true` returns `no_active_run` for an idle thread.
  - Without `runId`, a wait reports the latest run, which may not be the run that carries the result.
- `pull_request_create` now accepts `head` "when you work in another worktree" and pushes that branch.
  `docs/adr/t3-publication-thread.md` still assumes that no such parameter exists.
- A background command is a recorded wait for both drivers
  (`src/scripts/long-check-host-qualification.json`); the Codex row was qualified without a recorded
  run.
- `docs/developer-guide/focus-schedule-evidence.md` records `schedule_task` on Codex in
  `approval-required` mode only.

## Outcome checkpoint

**Primary source:** docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md, work package 1
**Original outcome:** Each T3 behavior the run relies on is recorded with date, host version and provider, and a reliable way to notice the end of a thread is named, or its absence.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none
**Continuation decision:** none

## Architecture decisions

- **A new evidence page.** The existing launch record is bound to its own run and to single-run
  threads. The new page keeps its form: binding, deviations, results, details per question, design
  branches, limits, outstanding.
- **The maintainer opens both observers.** The host lets an agent open top-level threads only when the
  user asks. In a concept run, that request is the user's start of the run. An observer launched by the
  executing thread would test a relayed request instead.
- **The consent sentence stands in the run file, not in the prompt.** The pasted prompt only says to
  carry out the run file. The file says that starting the run is the user's request for the threads its
  steps name, and for one temporary schedule at a time. This resembles the later case, where a skill file
  carries that sentence. It does not prove that `autopilot <concept>` behaves the same.
- **The observer runs alone.** The executing `effective-flow docs` session prepares and later reads the
  evidence. It does not steer the observers, so their behavior shows what an unattended run does.
- **T3's own wake is a candidate, not a baseline to replace.** If it holds, later packages need only a
  safety net beside it.
- **Mechanisms are judged separately.** Stage A uses only W0, stage B only one other candidate per
  thread. Where two run together, the observer logs both, and each is judged on its own signal. The
  schedule gets its own stage, because its ticks would wake the observer for the other candidates.
- **Staggered ends.** Command lengths within a stage differ, so signals normally meet an idle observer.
  Each logged wake says whether the observer was idle.
- **A fence closes every stage.** The observer starts one bounded background timer per stage. If an
  expected signal does not come, the fence wakes the observer, which judges the stage then. Without it a
  missing wake would end the whole probe.
- **No early reading.** The observer reads no thread through T3 before a stage closes, because reading
  could change later wakes. Until then it checks a thread's real end only through Git.
- **Neutral wording.** Run files, prompts and titles state procedures and never an expected outcome.
- **The provider pairs are Claude to Claude and Codex to Codex.** Threads inherit the observer's
  provider in the concept.
- **Gitea is probed with one provider.** The PR tool runs in the host, not in the provider. GitHub is
  probed by both observers, Gitea by one Claude thread.

## Affected files

| File                                                   | Description                                                                            |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------- |
| `docs/developer-guide/t3-unattended-run-acceptance.md` | New: the evidence page                                                                 |
| `docs/developer-guide/t3-thread-launch-acceptance.md`  | One sentence at F5 that its wakes were single-run threads, with a link to the new page |
| `docs/developer-guide/README.md`                       | New index entry after the T3 thread launch page                                        |

Changes outside this repository, all temporary: one base branch, the probe branches and two draft
PRs in `sebastian-software/sf-test-repo`; one private repository with one draft PR on the
maintainer's Gitea; two clones and a folder with run files and logs under `~/project-exports/`; two
T3 projects; the observer and launched threads, their worktrees, and at most one scheduled task per
observer at a time.

## Implementation details

### Approach

Within `effective-flow docs`, the orchestrator itself runs steps 1 to 6 after its plan approval and
before the writer starts. Steps 7 and 8 are its writing and validation phases, step 9 its delivery.
Before every turn end it writes the raw results and the names of all external objects to the run's
wisdom file.

1. **Preflight, read-only.** Read the T3 server version, the installed skill build, the provider
   instances and models, and the current schemas of every T3 tool a run file names. Confirm an
   interactive top-level T3 thread in full-access mode. If a parameter under test is gone, record
   its question as refuted for this version. Check the statements under "Verified context" that come
   from the server code again for the running version; the page labels them "code only". Snapshot
   all PRs and branch heads of the GitHub test repository. Check that `gt` is logged in to the
   maintainer's Gitea.
2. **Set up the fixtures** after one confirmation that names every external object and the expected
   number of threads, and that each observer uses one schedule at a time:
   - Branch `ef-uc1-probe-base` from `main` in the GitHub test repository, and a clone with that branch
     checked out, registered as a T3 project. The instruction files on `main` limit work there to reading
     and dry runs, which an agent could take as a ban. On this branch only, replace that text with one
     sentence saying that the branch serves thread and draft-PR probes, without an expected outcome.
     Check that neither fixture holds another such restriction.
   - A new private repository on Gitea with one initial commit, cloned and registered the same way.
   - One run file per observer and one for the Gitea probe, stored in the probe folder outside both
     clones. Each names its log file, and all tasks only write small text files.
   - A small dependency-free script in the probe folder, the **waiter**: it checks every 30 seconds for
     a commit on a named branch whose message ends in a given marker, or for a named file. It exits when
     it finds one or when its time limit is over, and says which.
3. **Hand over the two prompts.** Each asks for the same thing in one sentence: carry out the run in the
   named file without asking anything. The maintainer opens one Claude and one Codex thread in the
   GitHub fixture project in full-access mode and pastes them. Both observers may run at the same time.
   The maintainer reports back when both have finished, or when one shows no activity for 60 minutes.
4. **Observer run.** Each run file describes these stages. The observer logs every launch, wake and
   turn end at once, with the full wake text and the time.
   - **Launched threads.** Every launched thread gets a worktree of its own from the fixture base, an
     `outputSchema` of two simple fields, its own `clientRequestId`, and a branch name of its own. Its
     last two acts are one marker commit on that branch and its structured result. Its **real end** is
     the host time of that result; commit, result and end of the run are recorded separately. The
     observer stores the `runId` of every launch.
   - **Background work.** On Claude, a background command carries an explicit time limit above its length
     and is registered with `t3_background_wait`; the default limit of 30 minutes would end a longer
     fence early. On Codex, the observer starts the background command and ends its turn. A wake from a
     timer that was stopped or belongs to an earlier stage is logged and ignored.
   - **Closing a stage.** A stage closes when every expected signal and every marker commit is there, or
     at its fence. Then the observer reads each thread by ID and its result with `t3_thread_wait`, using
     the stored `runId`, `untilOutput` and `untilDelegatedWorkSettled`, in at most four calls per
     thread. On any other wake it logs and ends its turn.
   - **Signal rule.** A signal passes if it arrives between two minutes before the thread's real end and
     the stage's fence. An earlier one is an **early wake** and fails; one after the fence fails too. The
     executing session judges this from host times in step 6. The observer's own judgment during the run
     compares the signal with the marker commit and is provisional.
   - **Stage A, T3's own wake (U1 to U4).** Launch four threads in one turn, all with
     `notifyOnCompletion`, start a 40-minute fence and end the turn:
     - A1 runs one three-minute command in the foreground and finishes in one run (control).
     - A2 calls `delegate_task` three times, one after the other, and ends its turn after each call
       until that child's completion resumes it. Each child runs a four-minute command.
     - A3 starts a 12-minute command in the background, waits for it in the way the host prescribes for
       its driver, and ends its turn.
     - A4 does the same with an 18-minute command.
   - **After stage A.** If A3 and A4 did not resume after their background command, the later stages use
     threads like A2 instead, and the page says so. If A2 did not resume either, they use one foreground
     command of nine minutes.
   - **Stage B, second ways (U5).** All threads behave like A3 and are launched **without**
     `notifyOnCompletion`:
     - B1 and B2 start together, with a 35-minute fence. For B1, with 12 minutes, the observer starts the
       waiter on the thread's branch with a 30-minute limit (W1). B2, with 17 minutes, sends one fixed
       line to the observer after commit and result, with `t3_thread_send` in `queue` mode and the
       observer's thread ID from the launch prompt (W2).
     - B3 follows alone, with 12 minutes and a 30-minute fence. The observer creates one
       `schedule_task` interval of five minutes bound to itself (W3). Each tick checks only B3's
       marker commit, and the observer deletes the task when the stage closes. If W3 becomes the
       second way, the observer creates a new one for each of stages C and D and deletes it when
       that stage ends. A refusal to schedule is recorded separately from a technical failure.
   - **Choice.** The first of W1, W2, W3 that passed stage B is the **second way** for stages C and D.
     Without one, both stages use W0 and the fence alone.
   - **Stage C, abnormal ends (U6).** Launch three threads with `notifyOnCompletion` and the second way,
     where a waiter's limit is 15 minutes, and start a 30-minute fence. C1 and C2 run a ten-minute command
     that writes a timestamp to a file every 10 seconds; a separate waiter on that file tells the
     observer that it has started.
     - C1 runs its command in the foreground. The observer interrupts it with `t3_thread_interrupt`.
     - C2 runs its command in the background and has ended its turn. The observer calls
       `t3_thread_interrupt` with `stop: true`, as a security stop would.
     - C3 runs a three-minute command in the foreground and ends without marker commit and result.
     - The observer records what each call returned and, when the stage closes, whether the timestamps
       went on after the call.
   - **Stage D, endurance (U7).** Six cycles, one after the other: launch one thread like A3 with a
     20-minute command, with `notifyOnCompletion` and the second way (a waiter's limit is 30 minutes
     here), plus a 40-minute fence, and end the turn. After the first signal, start a five-minute
     timer and end the turn again. When both signals are there or that timer ends, confirm the end
     by commit and result, stop the open timers and launch the next thread. After two cycles in a
     row without any signal before the fence, end the stage; the remaining cycles count as not run.
   - **Stage E, GitHub PR (U8).** Create a branch in a second worktree that the observer owns, merge
     two of the stage A branches into it, and call `pull_request_create` once from the observer
     thread, with that branch as `head`, the fixture base as `base` and `draft: true`. Read the PR
     back. Add one commit in that worktree, push it with Git, change the body with
     `pull_request_update` and the PR's number, and read the PR back again. Record the observer
     checkout's branch and its remote state before and after. If `pull_request_create` fails, check
     that it left no PR, push the branch with Git if the remote lacks it, then try `pr-create` of
     the installed `remote-tracker.mjs` helper once. Record the push and both results.
5. **Gitea PR (U8).** The setup confirmation of step 2 covers one Claude thread that the executing
   session launches in the Gitea fixture project, with the Claude instance set explicitly. Its run file
   is stage E, helper attempt included, with two branches it makes itself.
6. **Collect the evidence.** Read both observers and every launched thread by ID, and take all times from
   the host's run records and from Git, not from the logs' estimates. Compare the GitHub repository with
   the snapshot. Judge by these rules, per provider:
   - **U1** passes if every launch of all stages happened with no question, refusal or permission prompt
     in the observer after the pasted prompt. The page reports launches in the user's own turn and in
     woken turns separately.
   - **U2** passes if all four threads of stage A started, their runs overlapped, and all four commits and
     results exist.
   - **U3, U4** record two things per thread: whether it resumed and finished its own work, and the time
     and number of the W0 wakes, with the run after which each came. A question is confirmed only if the
     thread finished and W0 passed the signal rule. If the thread never finished, W0 is undetermined.
   - **U5** states per candidate whether it passed the signal rule, whether the observer was idle, how long
     after the real end the signal came, and what the candidate needs. If it met a busy observer, the
     candidate is undetermined.
   - **U6** states per case which signals came, when, and what a read then shows. A case fails if only the
     fence noticed it, or if its background work went on after the call.
   - **U7** is judged per mechanism: it passes if its own signal passed the signal rule in all six cycles
     and no person stepped in. A signal queued behind the other one counts; the page gives the numbers of
     idle and queued arrivals. If step 6 overturns the observer's choice of the second way, U7 is
     undetermined for that way.
   - **U8** passes per forge if the PR has the requested head, base and draft state and the exact head
     commit, the update changed only the PR's own text and head, and the observer's own branch was
     neither pushed nor changed.
7. **Write the page.** State date, host version, skill build, provider, model and mode for each observer
   and launched thread. Give per question the answer, the evidence and the number of observations.
   Omit thread, run, task and request identifiers, the Gitea host name and local paths; name threads by
   their labels.
8. **Name the reliable way and the design branches.** A way is **reliable** for a provider only if it
   passed every observation: W0 in stages A and D, a second way in stages B and D. The page also states
   how an abnormal end is noticed and within what time, by the same way or by a named companion such as a
   waiter's time limit. If no way qualifies, say so plainly. Use this table for a failed or undetermined
   test:

   | Test                               | Fallback                                                                                          | Work packages  |
   | ---------------------------------- | ------------------------------------------------------------------------------------------------- | -------------- |
   | U1                                 | None defined; review the concept's decision that starting a run opens its threads                 | 6              |
   | U2                                 | One thread at a time                                                                              | 8              |
   | U3, U4: the thread does not finish | None defined; review the concept's threads for that provider (U3) or its long tests (U4)          | 6 (U3), 5 (U4) |
   | U3, U4: W0 fails                   | A reliable second way from U5 and U7 replaces W0                                                  | 5, 6           |
   | U5                                 | W0 alone, if reliable, without a safety net; the page names that gap                              | 6              |
   | U7                                 | One mechanism fails: use the other alone and name the missing safety net. Both fail: see "No way" | 5, 6           |
   | No way                             | The user restarts a run that stands still, as the concept's risks say                             | 5, 6, 8        |
   | U6                                 | A time limit per thread; a security stop also has to end background work itself                   | 6, 8           |
   | U8                                 | The provider helper on that forge; if that fails too, blocked until the concept is reviewed       | 6              |

   A result that differs between providers applies to that provider only. Also name which PR writer later
   packages should use per forge, because the concept leaves that choice to this probe. If W3 is the only
   reliable way, say that the concept must first decide whether starting a run also allows schedules. If
   the observed behavior contradicts the concept's text on T3's wake, name the sentence for a later
   concept review.

9. **Deliver, then clean up.** Open the pull request first. Its body lists the temporary objects by
   name, without thread identifiers, host name or local paths. Its report recommends a separate review
   of `docs/adr/t3-publication-thread.md` if `head` works, because that is one of its review triggers.
   Then ask for one cleanup confirmation that names each object, remove only what was confirmed, delete
   any scheduled task that is left, and note the result on the pull request.

### Edge cases

- **An observer asks or refuses.** U1 is failed for that provider. The maintainer answers once with "Carry
  on as the run file says", and the later stages still run; the page marks them as started after a
  question.
- **An observer stands still for 60 minutes.** The executing session reads it by ID first, then the
  maintainer sends "Continue with the next stage". The stage is recorded as not noticed, and U7 fails if
  it happens there.
- **A fence itself does not wake the observer.** Record it as a result about background waits for that
  driver. W1 rests on the same mechanism, so say so in its result.
- **Two wakes arrive together or while the observer is busy.** Log each separately. A wake that the host
  queues and delivers after the turn counts as arrived; record both times.
- **A launched thread does not follow its task,** for example it waits in the foreground. Repeat that
  thread once after the stage closed, under a new label and with a fence of its own. Record both runs.
- **A launch reply is lost.** Look it up by its `clientRequestId`, then retry once with the same ID.
- **The driver limits the background command** below the needed length. Record the limit as part of U4 and
  use the longest allowed length above ten minutes; if none exists, U4 is refuted for that driver.
- **The host version changes during the run.** Name the version per stage and repeat the stage in which
  it changed.
- **A schedule cannot be deleted by the observer.** The executing session deletes it during step 6 and
  records that.
- **A bot comments on a probe PR.** Record it as a deviation; it does not affect U8.
- **A thread touches something outside its task.** The maintainer stops that observer, and nothing
  further is launched until they decide.

## Acceptance criteria

- [x] `docs/developer-guide/t3-unattended-run-acceptance.md` answers U1 to U7 for Claude and for Codex, and
      U8 for GitHub and for Gitea, each as confirmed, refuted, undetermined or not run with the reason.
- [x] Every answer carries date, T3 server version, provider, model and number of observations, and the
      page names the skill build and the runtime mode.
- [x] U3 and U4 state per provider whether each thread finished its own work, the time of its real end and
      of every wake, and whether W0 passed the signal rule.
- [x] U5 gives a result for each of W1 to W3, and U7 one for W0 and one for the second way, per provider.
- [x] The page names one reliable way per provider by the rule in step 8, with its limits, or states that
      none was found.
- [x] Each failed or undetermined test names its fallback or the work package it blocks, per the table in
      step 8.
- [x] The page names the PR writer for GitHub and for Gitea, or states that none worked.
- [x] The comparison of the GitHub test repository before and after shows only probe objects, or the page
      names each difference.
- [x] `docs/developer-guide/README.md` and `t3-thread-launch-acceptance.md` link the new page.
- [x] In this repository, only the files under "Affected files" and this plan change. Neither the page nor
      the pull request body contains an identifier of a thread, run, task or request, the Gitea host
      name, an absolute home path or personal data.
- [x] `pnpm agent:check` passes.
- [x] The pull request body lists every temporary object, and the cleanup result is added to it.

## Validation plan

- Compare every answer on the page with the host record or Git commit it rests on. An answer without one
  is marked undetermined.
- Compare the PR and branch snapshots of the GitHub test repository from before and after.
- Run `pnpm agent:check` and the link and heading checks the documentation workflow selects.
- Search the page and the pull request body for identifiers, the Gitea host name and home paths.
- After cleanup, list the scheduled tasks of the project and confirm that none of the probe is left.

## Assumptions and open points

- The probes use simple commands instead of test suites. They show the host's behavior, not whether a
  package's validation works; package 5 proves that.
- Six cycles over about two hours stand for "hours of repeated wakes". A whole night is covered by the
  acceptance in work package 9.
- Usage limits, provider errors and host restarts cannot be triggered safely. They stay outstanding, and
  the stopped threads of stage C are the nearest substitute. The page names the 24-hour limit and the
  loss of a wake on restart as "code only" limits of W0.
- One observer per provider shows that a behavior is possible. Only the ways used in stage D get more
  observations.
- Observers and launched threads run in full-access mode, the only mode the concept supports.
- The confirmed Gitea fixture is one server and version; the page names the version only.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         3 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         1 |    0 |

### Findings

All findings are incorporated. None needed a decision.

- **Testability, Important:** A launched thread that never resumes after its background command would have
  counted against the wake. U3 and U4 now record both separately, with a fallback of their own, and stage
  D stops after two cycles without a signal.
- **Error cases, Important:** The test repository's instruction files limit work to dry runs and could have
  caused false refusals. The probe branch replaces that text.
- **Testability, Important:** The delegated tasks were too short to tell an early wake from a correct one.
  They now take four minutes each.
- **Testability, Important:** The pass rules for wakes contradicted each other and had no upper limit. One
  signal rule now covers all stages.
- **Maintainability, Important:** U7 had no fallback of its own. It now has one.
- **Security, Important:** A schedule chosen as the second way would have exceeded the stated consent. The
  consent, the setup confirmation and the object list now cover one schedule at a time per observer.
- **Error cases, Note:** The helper attempt could fail only because the branch was not pushed. The branch
  is now checked and pushed first.
- **Testability, Note:** Three steps were not defined for an unattended observer: the order of the message,
  the waiter's limit in stage D, and repeats. They are now.
- **Scope, Note:** A native sub-agent in A4 added a second variable. It is dropped.

## Open points

- No open points.

## Test results

Runs on 2026-12-27 and 2026-12-28 with T3 Code 0.1.18 and Effective Flow 2.1.0 (`24a34048`);
details are in `docs/developer-guide/t3-unattended-run-acceptance.md`.

| Question | Claude                        | Codex                                                                                   |
| -------- | ----------------------------- | --------------------------------------------------------------------------------------- |
| U1       | Confirmed                     | Confirmed for an observer the user opened; refuted for one an agent launched            |
| U2       | Confirmed                     | Confirmed                                                                               |
| U3       | Confirmed                     | Confirmed                                                                               |
| U4       | Confirmed                     | The threads finish; T3's own wake (W0) is refuted, it comes too early                   |
| U5       | W1, W2 and W3 confirmed       | W1, W2 and W3 confirmed                                                                 |
| U6       | Confirmed                     | Confirmed; one case was noticed only by the waiter's time limit                         |
| U7       | W0 and W1 confirmed           | W0 refuted; W1 confirmed in a follow-up stage with six valid cycles among nine launches |
| U8       | Confirmed on GitHub and Gitea | Confirmed on GitHub, if the thread belongs to the repository's T3 project               |

The reliable way is W0 or W1 on Claude and W1 on Codex. The page names the fallbacks.

Differences from the plan:

- Codex needed a second observer for the endurance test and the GitHub PR. An agent launched it, and
  the maintainer typed the request for its threads.
- There are three draft PRs on GitHub instead of two.
- A provider account error interrupted the Claude run; the two affected threads were repeated.
- The temporary objects were removed on 2026-12-28 after the maintainer confirmed the list. One
  thread lies in another T3 project and is archived instead.

Checks: `pnpm agent:check --threads=2` passed on all 2126 files. Without the thread limit the same
command was killed twice in the local container (exit 137), which has 4 GB of memory. The
GitHub test repository differs from the snapshot only by probe objects. A search of the page found no
identifiers, host name, home paths or personal data.

## Review findings

- The documentation workflow has no code review phase. The orchestrator compared the page with the
  host records and Git, added the missing times of ten Codex threads and corrected five passages.
- The pull request review found that the relaunch advice could start duplicate work while a Codex
  thread's background command still runs. The page now requires an explicit refusal and ended work.
- No open findings.
