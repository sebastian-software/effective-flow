# Acceptance runs of the unattended concept flow on GitHub and Gitea

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-unattended-run-acceptance.md
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#9
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** Prove the unattended concept flow with real runs on T3 Code, measure it against the concept's success measure and record the results. The product stays unchanged.

**Runs**

- **R1, Claude on GitHub:** two independent packages, one dependent, one blocked; host restart; changed decision; final confirmation; merge into a disposable branch.
- **R2, Codex on Gitea:** the same shape; host restart; changed decision; the notice that requirement changes are merged by hand.
- **R3, Claude on Gitea:** two packages with a hidden dependency, no requirement change; ready step and squash merge.
- **R4, Codex on GitHub:** a private security finding while another package is being implemented.
- **R5, Codex on GitHub:** at least three hours in a private copy of this repository with its real test suite, with a shortage of test capacity.

**Decisions**

- One build of the current shared branch serves all runs. It replaces the installed test build only with the maintainer's agreement and while no Effective Flow run is active, so before the implementing run starts.
- A defect found by a run is fixed in its own pull request against the shared branch. The affected run is then repeated, and both attempts are recorded. For a new build the implementing run stops with its state saved and is started again after the exchange.
- A decision changed only for the test does not count towards "at most one in ten".

**External effects:** fixture branches, concepts, one CI workflow and deliberately weak test code go to the public repository `sebastian-software/sf-test-repo`; R1 is merged there. A new private repository appears on the maintainer's Gitea instance, where R3 is merged, and a private copy of this repository on GitHub. For the token counts, local session records of the runs' own threads are read.

**The maintainer personally:** agrees to every build exchange, the new repositories and the cleanup; approves the doc plan and five concepts; starts the runs, `iterate` and `merge-gate` with prepared commands; restarts T3 Code; judges the decisions after every run; answers the questions about changes, confirmation, ready and merge. The table "Steps for the maintainer" says when.

**Occupied machine:** R1 and R2 run together, roughly six to eight hours; R3 and R4 take about one to two hours each; R5 runs alone, roughly four to eight hours, best overnight. R1, R2 and R5 can use all three test slots, so other projects' checks wait. T3 Code must not be updated or restarted outside the planned restart.

**Non-goals:** package 10; repeating what packages 1 to 8 proved; product changes; the final pull request into `develop`; usage limits on purpose.

**Risks:** R3 and R4 depend on what the agents notice and may not reach their case. The restart ends the work of every other thread on the machine. R5 uses up a large part of a provider's usage limit.

## Requirement

Work package 9 of `docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md` asks for proof of the whole flow on a realistic concept: Claude and Codex, GitHub and Gitea, two independent, one dependent and one deliberately blocked package, a restart, a changed decision and the final confirmation, plus one run over several hours with real test suites. Questions, changed decisions, duration and usage are measured. It is done when the results are recorded against the success measure and the pull request on GitHub passes the merge check after the confirmation.

The success measure: no question between the start and the final message, at most one in ten listed decisions changed by the maintainer, and a cause in the concept or a real external need for every blocked package.

The deliverable is a record of real runs, as in work package 1, so `effective-flow docs` fits. The workflow never edits product sources here.

### What is already proven

| Behavior                                                             | Evidence                                            |
| -------------------------------------------------------------------- | --------------------------------------------------- |
| Dependent, blocked and skipped packages; second run into the same PR | Package 6, A, both providers                        |
| Interrupted run, commits of a person kept                            | Package 6, B, both                                  |
| Security stop with one package at a time                             | Package 6, C, both                                  |
| Capacity hold; refusal before the gate                               | Package 6, D; refusal before the gate on Codex only |
| Takeover while one package thread works                              | Package 6, E, Codex                                 |
| Report, decision change with and without a requirement               | Package 7, Claude on GitHub                         |
| Parallel work, waiting package, merge after validation               | Package 8, both, on GitHub                          |

### What is still open and where it is covered

| Open point                                                                      | Run    |
| ------------------------------------------------------------------------------- | ------ |
| Any concept run on a real Gitea                                                 | R2, R3 |
| Final confirmation and merge on GitHub, also after a changed decision           | R1     |
| Changing a decision on Codex and on Gitea                                       | R2     |
| Notice for requirement changes on Gitea in a real pull request                  | R2     |
| Draft to ready with `gt pr edit --ready` and squash merge of a concept run's PR | R3     |
| Host restart while threads wait                                                 | R1, R2 |
| New observer with several open package threads                                  | R1     |
| Missed overlap, rework                                                          | R3     |
| Security finding while another package is implemented                           | R4     |
| Missing capacity with several package threads                                   | R5     |
| Several hours, a real test suite, repeated waits on Codex                       | R5     |
| Questions, changed decisions, duration and usage                                | all    |

## Outcome checkpoint

**Primary source:** Concept `2026-12-27-unattended-concept-delivery-with-autopilot`, work package 9
**Original outcome:** The whole flow is proven on a realistic concept and recorded against the success measure; on GitHub the pull request passes the merge check after the confirmation.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none
**Continuation decision:** none

## Architecture decisions

- **Five runs instead of a full matrix.** They cover every pair of provider and forge once and each open point at least once. More repetitions would show frequency, which the concept does not ask for.
- **All three special cases are run for real** (decided by the maintainer): the missed overlap in R3, the security stop in R4 and the capacity shortage in R5.
- **A real restart of T3 Code, one for two runs** (decided by the maintainer). R1 and R2 run at the same time, so one host restart tests both ways back: R1 continues in a new observer thread, R2 in its old one.
- **Fixtures.** R1 and R4 use `sebastian-software/sf-test-repo` with new base branches that start from `ef-wp7-acceptance-base`, because it already has a capability spec. Its area `shuffle` has a gate of about 25 minutes, long enough for R4. For R1 and R2 the new bases have two areas with a gate of about 40 minutes each, so that two package threads are still working at the restart; the two areas share no file and no capability. R2 and R3 use a new private repository on the maintainer's Gitea instance with the same content. R5 uses a private copy of this repository (decided by the maintainer).
- **R1 and R3 end with the merge** into their disposable base branches (decided by the maintainer). The maintainer still answers every question of `merge-gate`; no agent merges on its own.
- **Checks per fixture.** R1's base branch gets one small workflow that runs the quick tests, so the merge gate judges real checks and the pushes of a run really start CI. That workflow has `contents: read` only, no secrets, no `pull_request_target`, and actions pinned to commits. The Gitea repository has no runner: the bases of R2 and R3 are listed in `mergeGate.noCiPolicy.bases`, committed on the base branch before the run. In the copy for R5 Actions are switched off, because its release workflows must not run.
- **Real decisions count, test changes do not.** The maintainer first marks every listed decision they would really change. One further decision is changed for the test if none is left. The rate uses only the first group.
- **A new build ends the implementing run** (decided by the maintainer). It stops at a saved step, keeps its worktree and notes, and leaves the plan open. Steps 1 to 3 are then repeated with a new agreement, and the maintainer starts the same plan again. So no exchange needs an exception.
- **The reviewers of a fixture are not warned.** Concepts, code and launch messages never name the planted case or the expected answer. The person who approves the concept knows it.

## Affected files

| File                                                   | Description                                                                                                    |
| ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `docs/developer-guide/t3-unattended-run-acceptance.md` | New section "Work package 9: whole flow", updated status line, "Outstanding" and limits that these runs settle |
| `docs/developer-guide/t3-acceptance-runs.md`           | Setup of the five runs next to the existing concept run rows                                                   |

Outside the repository: fixture branches, one private Gitea repository, one private GitHub repository, T3 projects and threads, one build worktree and, after agreement, the two skill links.

## Implementation details

### Approach

Steps 1 to 3 happen on the maintainer's plain request, before the implementing Effective Flow run starts: that run would otherwise be the active run that forbids the exchange, and would load rules from two builds. The run of `effective-flow docs` then begins with step 4. Its orchestrator carries out steps 4 to 10 itself after the doc plan is approved; the writer gets only step 11. Both guides exist and are extended, not replaced.

The executing thread saves state, thread links, times, external objects and the next step in its run notes before every end of a turn.

1. **Compare again.** Fetch the shared branch, list what was merged since `2e5f97a0` and check the table of open points against it. Name in the record whether package 10 is contained. Check T3 Code, Claude Code, Codex, `gt` and Gitea versions; they were `0.1.18`, `2.1.358`, `0.180.0`, `2.1.0` and `28.1.0` at planning time.
2. **Build.** Create a clean worktree `wp9-acceptance-build` at the tip of the shared branch, next to the existing acceptance worktrees. Build it through `t3-project`. The complete check in CI's order must have passed for exactly this commit; otherwise run it.
3. **Exchange the installed skill — needs the maintainer's agreement.** First show the current link targets, the new commit and every running thread. Exchange only when no Effective Flow run is active, including the thread of package 10, and no concept run has an open thread. Point both links to the new build, then check with `effective-flow version` in a new thread of each provider that it names the commit. Keep `wp8-acceptance-build`, so the old state can be restored. During the runs nobody changes the links or the worktree. Update the memory note about the installed build.
4. **Prepare the fixtures — needs the maintainer's agreement for the new repositories.** Create base branches, repositories, T3 projects and runner environments; write the five concepts. R1's concept leaves one choice open that affects the requirement, R2's one that does not. The setup on each base branch has `delivery.baseBranch` for that branch and `validation.capacityWaitBudgetMinutes: 10`; R1, R2 and R3 also have `delivery.mergeMethod: squash` and `mergeGate.completion: ask`, so `merge-gate` asks for the permission to merge at its start. Test each fixture without an agent run: the gates from a fresh worktree and their duration, the planted failure of R3 in both states, that both long gates together fit the background timeout, and that the runner's refusal without free slots counts as missing capacity. Test the slot holder of R5 too: it prints a line every minute and ends by itself after 60 minutes.
   Every review, observer, `iterate` and `merge-gate` thread of a run starts in a worktree on that run's base branch. Before the start, check that `delivery.baseBranch` resolves to it and, on Gitea, that the no-CI policy is active. The main checkouts and their uncommitted changes stay untouched.
5. **Approve the concepts.** The maintainer runs `effective-flow review <concept-file>` for each and chooses the approval for an unattended run.
6. **R1 and R2, together.**
   - Package 1 adds a requirement and package 2 is independent; each has a long gate in its own area. Package 3 depends on 1 and changes the same requirement; package 4 can only be done by breaking a non-goal.
   - The maintainer restarts T3 Code when, in both runs, the ledgers of packages 1 and 2 show a current wait and at least one of them is a `gate`. The runner has three slots for four gates, so one may be a `capacity` wait. The time is agreed before the start, because the window is about 30 minutes. The executing thread watches the ledgers, saves its state and says when. If the window is missed, the restart is repeated in a new attempt. Record what survives, which signals are lost and until when each wait is valid.
   - The restart also ends the executing thread, so the maintainer continues that one first. It checks each gate worktree in the runner, recovers only proven leftovers of these runs with the runner's own command and records that as a deviation. Then the maintainer starts the same command, for R1 in a new thread and for R2 in the old one. A thread whose gate died can count as ended only once its recorded wait has expired, up to two hours later. This delay is expected and measured separately. A new dispatch after a proven end is allowed; a second thread beside one that may still work is not. Pushed commits stay.
   - The maintainer judges the decisions. `effective-flow iterate` then changes one decision per run in its own thread: in R1 one that affects the requirement, in R2 one that does not.
   - R1: `effective-flow merge-gate <PR>` asks for the permission to merge, later shows the missing confirmation. After `Confirm` the check must pass at the same head; then the ready question follows, and its yes leads to the merge.
   - R2: `effective-flow merge-gate <PR>` must name the manual merge, offer no confirmation and leave the PR a draft.
7. **R3.** Two packages in different areas each pass their own gate, but a rule in the shared check fails once both exist. Expected: both run in parallel, the validation of the merge fails, the second package is reworked and the report says so. If the independence check already separates them, record that as a correct result and leave the missed overlap open. The maintainer judges the decisions, then the PR is merged through `effective-flow merge-gate <PR>` with the ready step.
8. **R4.** Package 1 has the long gate. Package 2 is quick and independent; its delivery opens the PR. Package 3 depends on 2 and must change code with an existing weakness, so it is planned while the gate of package 1 runs. Record the remote head and the PR text before and after the stop. All threads must end, nothing may be pushed, and neither the branch nor the PR may name the finding.
9. **R5, alone.** Six packages, four of them one after another and two independent, in developer tooling of the copy, each with the repository's complete check as its gate. Once, before the two independent packages reach their gates, the executing thread occupies the free test slots. It releases them when a ledger shows a `capacity` wait while at least two package threads are open, at the latest after 60 minutes. Record the state of each open thread and that none was launched twice. Then nobody touches the machine's T3 threads until the final message.
10. **Measure** as described below and copy the ledgers' figures before any cleanup.
11. **Record and deliver.** Write both guides, then open the pull request against the shared branch.
12. **Clean up — only after the maintainer agrees.** List fixture repositories, branches, T3 projects, worktrees and occupied slots. Restoring the released skill stays a separate decision after the concept is released.

### Steps for the maintainer

The executing thread prepares each command and says when it is due. The maintainer sends it in a thread they opened, because `iterate` changes a decision and `merge-gate` records a confirmation only in a session the person runs directly.

| When                          | Step                                                                                                         |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Before the implementing run   | Ask for steps 1 to 3 and agree to the exchange of the installed skill, then start the implementation         |
| Start of the implementing run | Approve its doc plan                                                                                         |
| Step 4                        | Agree to the private Gitea repository and the private GitHub copy                                            |
| Step 5                        | Approve five concepts for an unattended run                                                                  |
| Start of each run             | Open the observer thread and send the command, on Codex for R2, R4 and R5, on Claude for R1 and R3           |
| Before R1 and R2              | Agree on a time for the restart                                                                              |
| During R1 and R2              | Restart T3 Code when asked, continue the executing thread, then start both runs again                        |
| After every run               | Judge the listed decisions, for R3 before its merge                                                          |
| After R1 and R2               | Send the `iterate` command (R1 on Claude, R2 on Codex) and approve the change, in R1 also the follow-up plan |
| End of R1, R2 and R3          | Send the `merge-gate` command and answer: permission to merge, confirmation (R1 only), ready (R1 and R3)     |
| Before R5                     | Name a time when the machine is free for it                                                                  |
| After a fixed defect          | Agree to the new exchange and start the implementation again                                                 |
| Step 12                       | Agree to the cleanup                                                                                         |

Access to the Gitea instance exists: `gt` is signed in there. The maintainer steps in only if that login fails.

### Measurements

| Value            | Source                                                                        | Rule                                                                                                                                                            |
| ---------------- | ----------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Questions        | Observer and package threads, read through T3                                 | Every question, permission prompt or message of the maintainer between start and final message; the restart command counts separately                           |
| Decisions        | Ledgers and the report in the PR                                              | Listed, marked, judged, really changed, changed for the test; rate per run and in total. A decision nobody judged is reported as such and stays out of the rate |
| Duration         | Run record, ledgers, Git and host times                                       | Start to final message, per package, share spent in tests and waits                                                                                             |
| Usage            | The run's own threads as T3 or the provider's local session record shows them | Tokens per provider and run; "not available" when no source shows them                                                                                          |
| Blocked packages | Report                                                                        | Each with its cause and whether it lies in the concept                                                                                                          |

Only session records of the run's own threads are read, and only their token counts and times.

### Edge cases

- **A run finds a defect:** stop it, record it and fix it separately against the shared branch. After that merge the implementing run stops as described and steps 1 to 3 are repeated. Repeat the runs whose behavior the fix touches and say which build each run used.
- **A real security finding outside the planted case:** it stays local and goes to the maintainer, who chooses the private route. The record says only that the run stopped.
- **The shared branch moves:** the build stays. A later commit matters only when it changes concept run, `iterate` or `merge-gate` sources; then name it in the record or repeat the run.
- **A usage limit or provider failure ends a run:** record it as an observation, continue with the same command after the reset and mark the duration as interrupted.
- **R5 ends before three hours:** it does not count as the long run; extend the concept and repeat it.
- **The restart kills a gate:** the package must repeat it; a result from before the restart is never reused without its receipt.
- **Published text:** no instance address, thread or run identifiers, local paths, account names or security finding details.

### Occupied machine

| Run       | Rough duration                                                                                                                                                                       | Load                                                                                 |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| R1 and R2 | six to eight hours, up to two of them waiting after the restart and about 80 minutes for validating the merge of packages 1 and 2; without the time the maintainer needs for answers | up to three test slots, up to six package threads and two observers                  |
| R3        | one to two hours                                                                                                                                                                     | short gates                                                                          |
| R4        | about one hour                                                                                                                                                                       | one test slot                                                                        |
| R5        | four to eight hours                                                                                                                                                                  | up to three test slots, about 4 GB memory per full check of 16 GB in total, 24 cores |

Checks of other projects wait for slots meanwhile. Disk space is no limit: 410 GB were free. From the start of a run to its final message nobody updates T3 Code, settles or archives its threads, or lets the machine sleep; apart from the planned restart nobody restarts it.

### Accepted limits

One run per case shows that something is possible, not how often it works. Approval-required mode, a second Gitea version, more than three parallel packages and usage limits on purpose stay outside.

## Acceptance criteria

- [x] The record names the build's commit, the versions, the provider, the forge and the times of each run, and whether package 10 was part of the build.
- [ ] R1 ends in one draft PR with packages 1 to 3 delivered and package 4 blocked by the non-goal. After the restart with two open package threads a new observer continues it: no delivered package is implemented again, no second thread starts beside one that may still work, and each package is integrated once.
- [x] On R1's PR the merge check fails with the missing confirmation before the maintainer confirms, and passes at the same head afterwards. The PR contains a decision changed through `iterate`.
- [x] R1's PR is merged into its disposable base branch through `merge-gate` after the maintainer's answers.
- [ ] R2 ends in one draft PR on the real Gitea instance with the same package states, continues after the restart, and contains a decision changed on Codex. `merge-gate` names the manual merge and offers no confirmation.
- [x] R3's PR on Gitea is marked ready and merged through `merge-gate`. The record says whether the overlap was missed and reworked or already recognized.
- [ ] R4 opens its PR with package 2 and then stops during the gate of package 1: all package threads ended, branch and PR text unchanged after the finding.
- [ ] R5 runs for at least three hours with this repository's complete check as gate, includes one capacity hold with at least two open package threads, launches no package twice and ends with a final message without a message from the maintainer.
- [x] The record compares questions, really changed decisions and blocked packages with the success measure for each run and in total, and gives duration and usage or says why usage is not available.
- [x] A run that was not made or did not reach its case is named as open; no test replaces it.
- [x] Every failed attempt is recorded with its cause and, for a defect, the pull request that fixes it.
- [x] `pnpm agent:check` passes, and the published text contains none of the excluded details.

## Validation plan

- Before the runs: complete check for the build's commit; fixture checks without an agent run.
- During the runs: read run record, ledgers, Git and forge directly; a thread's own statement is not evidence.
- For R1: read-only `forge-squash-precheck` before and after the confirmation, for the same head and target.
- After the runs: compare each figure in the record with its source, then `pnpm agent:check`. The change touches only Markdown, so the workflow's documentation validation decides further checks.

## Assumptions and open points

- The durations are estimates: the small runs of package 8 took about 25 minutes for three packages, and this repository's complete check took about 8 to 11 minutes on 2026-12-30.
- `gt` is signed in on the maintainer's Gitea instance with sufficient rights, checked read-only on 2026-12-30.
- One full check can use several gigabytes, and parallel full checks were ended by memory limits before. That can happen in R5 and is then part of the result.
- Package 10 is planned in parallel and probably changes the same two guides; the later one adapts its section.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

Deep review of 2026-12-31. All findings are incorporated.

- **Error cases, Important:** a new build after a defect contradicted the rule for the exchange. Decided by the maintainer: the implementing run stops and is started again after the exchange.
- **Security, Important:** with `mergeGate.completion: merge` no question about the merge would have come. The fixtures now use `ask`.
- **Architecture, Important:** it was open who starts `iterate` and `merge-gate`. The maintainer sends the prepared commands.
- **Architecture, Important:** runs sharing a repository could have used the wrong base branch. Each thread now starts on its run's base, and this is checked.
- **Testability, Important:** decisions of R3, R4 and R5 were never judged. The maintainer judges after every run, and unjudged decisions stay out of the rate.
- **Data protection, Note:** the approval view did not name the external effects. It does now.
- **Testability, Note:** the slot holder in R5 could have been ended by the runner. It prints regularly and is tested before.
- **Testability, Note:** the validation of the merged packages was missing from the time estimate. It is named now.

### Review history (2026-12-31, effective-flow plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    0 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

All findings are incorporated.

- **Architecture, Important:** the skill exchange would have happened inside an active run. It now precedes the implementing run.
- **Architecture, Important:** the steps did not fit the `docs` workflow. The orchestrator carries out the runs, the writer only the record.
- **Error cases, Important:** the restart window was short and had no appointment. The gates are longer and the time is agreed before.
- **Error cases, Important:** the restart also ends the executing thread. It saves its state and is continued first.
- **Error cases, Important:** leftovers in the test runner could distort the restart result. They are checked and recovered before the runs continue.
- **Testability, Important:** four long gates do not fit into three slots. The restart condition now accepts a capacity wait.
- **Testability, Note:** the concepts of R1 and R2 leave a suitable choice open for the changed decision.
- **Testability, Note:** the capacity hold in R5 needs at least two open package threads.
- **Security, Note:** a real security finding goes to the maintainer privately.
- **Security, Note:** the workflow in R1's fixture has minimal rights.
- **Maintainability, Note:** durations and load of all runs stand in the body too.

The gap analysis before found nine further points. Three would have made a run miss its case: the merge check without CI, the order of packages in R4 and the capacity budget in R5. All nine are incorporated.

## Open points

- No open points.

## Test results

All five runs were made between 2026-12-31 and 2027-01-02. The record with times, causes and measurements is
in `docs/developer-guide/t3-unattended-run-acceptance.md`, "Work package 9: whole flow".

- **R1:** complete and merged. Packages 1 to 3 delivered, package 4 blocked by the non-goal, one decision changed
  through `iterate`, merge check passed at the same head after the confirmation.
- **R2:** the first run continued after the restart but lost package 3 to a defect. The repeat with the fixes is
  complete, with both decisions changed and the manual merge named.
- **R3:** complete and merged. The overlap was recognized before the work, so the rework stays open.
- **R4:** open by decision of the maintainer after three attempts.
- **R5:** complete and accepted by the maintainer with one intervention.

Four criteria are not met to the letter and stay unchecked:

- **R1:** the restart met one open package thread instead of two. T3 Code resumed the threads itself, so no new
  observer took over.
- **R2:** the restart and the complete package states come from two different runs.
- **R4:** the security stop came during planning each time, never while another package was implemented and a
  pull request was open.
- **R5:** 3 h 17 min in total, but 2 h 30 min after the last message from outside.

Defects found and fixed in their own pull requests: #1140, #1141 and #1147. Four findings stay open and are
fixed separately, as the maintainer decided.

The figures in the record were compared with run records, ledgers, the forges and the providers' local session
records. On the final state of this branch
`pnpm agent:check` and `node build.mjs` passed; the full suite is left to the checks of the pull request.

## Review findings

The documentation workflow has no review phase. The text was checked against its sources; nothing is open
beyond the points named above.
