# Sequential unattended concept run on T3 Code

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#6
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** `autopilot <concept-file>` on T3 Code takes an approved concept through its work packages, one
after another, to one draft PR. An interrupted run continues with the same command.

1. **Observer.** The thread in which the user starts the run opens one planning and one implementation
   thread per package. Its next step always comes from the run record, never from its memory.
2. **One integration branch, one draft PR.** Each package is implemented on its own branch without a PR. Only
   the observer changes the integration branch, never by force push. It merges the delivery base once, at the
   end; a conflict of that base with the pushed branch brings the end forward. The PR opens after the first
   finished package.
3. **Plans travel in a package branch.** The observer approves a plan and commits it to a local branch, from
   which the implementation thread starts. The integration branch receives it with the finished package.
4. **Done means delivered.** A package is done only when the pushed integration branch contains its commit.
5. **Blocked packages** keep their worktree, their dependents are skipped, the others continue. Without a
   finished package the draft contains the plans and the report; otherwise the report summarizes a blocked plan.
6. **Security stop.** A private security finding ends the run. Nothing further is pushed.
7. **Restart.** Finished packages and commits added by the user stay. A package is handed out again only
   when its old thread has provably ended. A changed concept needs a new approval and restarts all unfinished
   packages. A merged or closed PR is not continued.
8. **Missing test capacity** pauses a package; it is no blocker. The next start repeats the implementation, or
   only the integration when the implementation was finished.
9. **Approval for a run.** `concept` and `review <concept>` offer to approve the whole file for a run.
10. **Display and cleanup** of concept runs in `overview` and `cleanup`.

**Non-goals:** parallel packages; the complete decision report and changes by decision ID; Claude Code or
Codex without T3 Code; marking the PR ready or merging it; continuing after the PR was merged or closed.

**Decisions:** a refused, lost or never started task is repeated at most twice per package and stage; a plan
is redone at most once after a material change, a package once after a failed integration.

**Acceptance** runs in real threads on Claude and Codex. It also proves the two points package 5 left open:
waiting for test capacity, and recognizing a Codex thread whose suite still runs.

**Glossary change:** Integration branch — new
**Glossary change:** Package integration — new

**Risks:** the run works for hours with full access and publishes code no person has read; on Codex a lost
waiter stops it until the user restarts it; the change is large and outdates recorded eval evidence.

## Requirement

Work package 6 of [Unattended concept delivery with
autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md), sections "Solution sketch",
"Technical direction" and "Verified context". Its goal is the first usable version: a concept with several
packages reaches one draft PR, one package after another. It is done when

- a run with dependent packages and one blocked package ends in the right draft PR on Claude and on Codex,
- an interrupted run continues without repeating or overwriting work,
- a private security finding pushes nothing further.

Packages 1 to 5 are merged. They supply the run approval receipt, the observer approval, the combined
requirement check, the run record, the planning thread and long tests. This package connects them. It also
takes over what the plans of packages
[2](archive/2026-12-27-approval-kinds-and-rules-of-an-unattended-concept-run.md),
[3](archive/2026-12-27-combined-requirement-changes-and-final-confirmation-of-a-concept-run.md),
[4](archive/2026-12-27-run-record-and-unattended-package-planning-of-a-concept-run.md) and
[5](archive/2026-12-28-long-tests-in-unattended-threads-of-a-concept-run.md) hand to it.

The workflow is Feature: a new source, new helper operations and a new way to complete a package.

## Outcome checkpoint

**Primary source:** work package 6 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the three "Done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against `ced3cdc1`, the integration branch with packages 1 to 5 merged.

- **The record decides the next step.** A read operation derives it from the record: ready package, stage,
  running dispatch, skipped packages, or end. The observer asks it after every wake, start and compaction. The
  rejected alternative, prose that lets the observer work it out, fails exactly after a compacted conversation.
- **Git work on the integration branch lives in a helper of its own,** `concept-integration.mjs`. It is
  deterministic, must survive a crash between two steps and must be testable against real repositories.
  `concept-run-core.mjs` keeps the record; the new core calls it for every state change. Forge calls stay
  outside both.
- **The plan reaches the implementation thread as a commit on a local package branch.** `run-init` needs a
  clean checkout, while the planning checkout holds the plan untracked. The observer therefore commits the
  plan on top of the current integration head, unpushed, and the thread starts there. Archival is then the
  ordinary `git mv`. Committing open plans to the integration branch was rejected: an open plan with
  requirement deltas fails the merge check with `delta-plan-unarchived`, so one blocked package would block
  every later push and the merge of the whole PR. It would also start CI for every plan.
- **Two states instead of one: `implemented`, then `done`.** `implemented` means that the thread's ledger is
  closed with a verified branch and head. `done` needs proof that the remote integration branch contains that
  head. A crash between them is repaired by repeating the integration, not the implementation.
- **A package completes as a branch.** `worktree-integration` can already do that. Scored runs fix the
  completion to a draft PR today; a thread of a concept run gets `branch` as its fixed answer instead. The
  delivery record and the pre-delivery approval check stay, because the observer relies on both.
- **The observer calls `pull_request_create` with an explicit `head`.** The probe proved this on GitHub and
  Gitea when the thread belongs to the repository's T3 project. The provider helper stays the fallback.
- **A takeover is an operation of the record.** A new thread may take over an open run only with evidence that
  the old observer has no running turn and no unsettled work. The record then names the new thread, and every
  write by the old one is refused with `NOT_OBSERVER`. The guard is cooperative, as in package 4.
- **A closed run is continued by a new run.** `close` stays final. The new run takes over finished packages,
  notes, branch and PR number, and names the run before it. Observer approvals are bound to a run ID, so every
  unfinished package starts at `open` and is planned again. Reopening would mix two contents of a concept in
  one record.
- **The comparison with the delivery base moves into the new helper.** `delivery-base-check` and
  `delivery-base-record` need an autopilot ledger, which the observer does not have. The helper records the one
  attempt in the run record; the contract for resolving, verifying and reviewing a conflict is reused.
- **No capability requirement changes.** `EF-VAL-002` already demands that a capacity shortage is reported as
  waiting and keeps the work. The plan therefore has no requirement deltas.
- **One integration branch and one PR per concept** departs from one PR per plan and gets its own ADR.

## Affected files

| File                                                                                                                                                                                                                                                                                               | Description                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/autopilot.md`                                                                                                                                                                                                                                                                           | Concept file as a source; pointers to the new fragments; `contextBudget`                                                                 |
| `src/shared/autopilot-concept-run.md` (new)                                                                                                                                                                                                                                                        | Observer: start, loop, repeats, blockers, security stop, restart, end                                                                    |
| `src/shared/autopilot-concept-integration.md` (new)                                                                                                                                                                                                                                                | Observer: plan commit, integration, push, PR, report, final check                                                                        |
| `src/shared/{autopilot-concept-package,unattended-planning-package}.md`                                                                                                                                                                                                                            | Stage `implement`: steps of the implementation thread; the refusal goes; reason of a rework as planning input                            |
| `src/shared/{concept-run-rules,concept-run-thread-wait,waiting,top-level-gate-run}.md`                                                                                                                                                                                                             | Completion as a branch, collecting an implementation, Codex rule, consent to threads and push; background gate for the observer          |
| `src/shared/{scored-decisions,autopilot-blockers,autopilot-intent-gates,autopilot-delivery-conflict,worktree-integration}.md`                                                                                                                                                                      | Fixed answer `branch` in a concept run; observer as caller of the one conflict attempt                                                   |
| `src/shared/{concept-delivery,pr-thread-bound-writer,harness-branch-reuse}.md`                                                                                                                                                                                                                     | Call points of the observer, no further run after a merge; `pull_request_create` with `head`; package branch from the integration branch |
| `src/shared/{plan-approval,next-steps}.md`, `src/tools/{concept,plan-review}.md`                                                                                                                                                                                                                   | Third answer for the run approval; offer to start `autopilot <concept-file>`                                                             |
| `src/shared/{overview-card,cleanup-autopilot-ledgers}.md`, `src/shared/cleanup-concept-runs.md` (new), `src/tools/{overview,cleanup}.md`                                                                                                                                                           | Display and cleanup of concept runs                                                                                                      |
| `src/scripts/concept-integration.mjs`, `-core.mjs` (new)                                                                                                                                                                                                                                           | Git work on the integration branch                                                                                                       |
| `src/scripts/concept-run.mjs`, `-core.mjs`                                                                                                                                                                                                                                                         | States, next step, results, takeover, continuation, list and prune                                                                       |
| `src/scripts/autopilot-core.mjs`, `autopilot.mjs`                                                                                                                                                                                                                                                  | Package result and close outcome; ledger facts for the observer; basic report                                                            |
| `src/scripts/{plan-publication-core,overview-core}.mjs`                                                                                                                                                                                                                                            | Content scan of a concept and of a report; concept-run items                                                                             |
| `src/shared/model-tiers.md`, `build.mjs`, `build-lib.mjs`                                                                                                                                                                                                                                          | New spawn sites; shipped scripts                                                                                                         |
| `scripts/{distribution-smoke,workflow-contract-tests}.mjs`                                                                                                                                                                                                                                         | Lists of shipped scripts and mapped tests                                                                                                |
| `test/concept-integration-core.test.mjs`, `test/concept-run-observer-contract.test.mjs` (new)                                                                                                                                                                                                      | New suites                                                                                                                               |
| `test/{concept-run-core,concept-delivery-core,autopilot-core,overview-core,scored-decisions-contract,concept-package-planning-contract,concept-run-rules-contract,concept-approval-contract,workflow-contract-tests,execution-profile-contract}.test.mjs`, `test/support/concept-run-fixtures.mjs` | Extended suites; the pinned refusals of a concept file and of the stage `implement` turn into positive tests                             |
| `docs/adr/one-integration-branch-per-concept.md` (new)                                                                                                                                                                                                                                             | Decision on one branch and one PR                                                                                                        |
| `docs/adr/{concept-run-record,t3-publication-thread,automation-tool-category,human-intent-approval,merging-requirement-deltas-in-the-delivery-branch}.md`                                                                                                                                          | Amendments; "no workflow opens a run yet" goes                                                                                           |
| `docs/system/glossary.md`                                                                                                                                                                                                                                                                          | The two terms of the approval view; "Observer" after a takeover                                                                          |
| `docs/developer-guide/{build-system,t3-acceptance-runs,t3-unattended-run-acceptance}.md`                                                                                                                                                                                                           | Helpers, observer waits, acceptance records                                                                                              |
| `docs/user-guide/{tools-automation,tools-understand,tools-setup,tool-flow,configuration,troubleshooting}.md`, `README.md.src`, `README.md`                                                                                                                                                         | Use, limits and repair of a concept run                                                                                                  |

## Implementation details

### Approach

The steps build on each other. Each ends with its targeted tests green; the first five change no behavior a
user can reach.

1. **Extend the run record** (`concept-run-core.mjs`).
   - Package states gain `implemented` and `paused`. Skipped is derived from the dependencies and never
     stored. A successful new plan clears the old blocker. Failed or lost dispatches are counted per package
     and stage.
   - `run-next` returns exactly one next action with its package: plan, approve the plan, implement,
     integrate, bring the PR up to date, wait for a named dispatch, final check, paused, or end; plus the
     skipped packages with the package that blocks them and the packages that wait for a paused one. "Approve"
     comes when a collected plan has no valid observer approval, "PR" when a `done` package is missing from
     the last recorded PR report. Among ready packages the lowest number goes first. A package is ready when
     everything it depends on is `done`.
   - An `implemented` package whose integration lacked test capacity keeps its state and gets a waiting mark,
     which `run-next` skips.
   - After a recorded security stop `run-next` returns only "finish the security stop".
   - `run-resume` is called only for a start by the user, never on a wake. It moves `paused` to `planned` and
     `blocked` to `open`, clears waiting marks and resets the counters.
   - `package-dispatch` for `implement` accepts as base the plan commit from step 3: its only parent is the
     current integration head, and it changes only the collected plan.
   - `package-collect` accepts a closed implementation ledger. It checks that the reported branch and head
     exist, that the head descends from the dispatch base with at least one further commit, that the checkout
     is clean and that the plan is archived in that head. Then it stores branch, head and notes, as the only
     writer of notes, and sets `implemented`. Any mismatch blocks the package with its reason.
   - When an `implement` dispatch is collected as lost, the same call closes the dead thread's open ledger
     with an outcome of its own and releases its implementation claim. It also releases a claim whose thread
     died in `run-init` before it wrote a ledger. A repeated call gives the same result. Without this, every
     further dispatch of that plan stops at `IMPLEMENTATION_CLAIMED`. It is the one case in which the observer
     writes to a package ledger.
   - `dispatch-check` also returns the plan path and hash for `implement`; the thread has no other source for
     them.
   - A package can carry one bounded rework reason. `package-context` returns it to the planning thread,
     together with the notes of all finished packages, and `dispatch-check` to the implementation thread, as
     quoted data.
   - `takeover`, `continue`, `pull-request-record`, `run-list` and `run-prune` are added. All writes keep the
     order claim before record, and a repeated call after a crash finishes the same change instead of failing.
   - Package ledgers and all runs that a run continues are kept until the PR is merged or closed, also after
     `close`. The report of a continued run needs them.
2. **Record the package result** (`autopilot-core.mjs`).
   - A new operation records branch, head and up to 20 knowledge notes of at most 500 characters. It runs after
     the pre-delivery approval check and only for a run with `conceptRun`. The new close outcome
     `package-implemented` requires it.
   - The ledger read for the observer also returns branch, head, notes, decisions, `waitingFor` and, for a
     security blocker, the local reference. The fallback text no longer says "planning run" for both stages.
   - Every read of a ledger, open or closed, reports a security stop when any of its blockers is `security`,
     not only the last one. `thread-wait` and `package-collect` return it before every other result, also for
     a thread that died before it closed its ledger.
   - Notes and decision texts are data from another thread. They pass the content scan before they reach the
     report and never act as instructions.
3. **Build `concept-integration.mjs`.** All operations take the run ID, check that the caller is the recorded
   observer and work only in one integration worktree owned by the run. Its lifecycle record uses the run ID
   as session, so a takeover can go on with it, and `continue` first releases the worktree of the earlier run.
   That worktree uses the existing location rules, lifecycle record and removal, and `worktree.setup` runs
   before its first validation, also after a restart.
   - `open`: creates `<branchPrefix>/concept/<concept-slug>` from the freshly fetched delivery base, or
     attaches to the run's existing branch and returns it to the last pushed head, so that no commit left by a
     crash or a security stop is published later. An existing branch of that name that belongs to no run of
     this concept is refused.
   - `sync`: fetches and takes over commits added on the remote. When local and remote diverged, it merges;
     it never resets, rebases or force pushes.
   - `commit-concept`: commits the approved bytes whenever the file on the branch is missing or differs.
   - `commit-plan`: takes the plan from the planning checkout by the collected path and hash and commits it
     alone on the local package branch, only with a valid observer approval. When the integration head changed
     since that approval, `approve` runs again; a refusal sends the package back to `open` as its one rework.
     Every implementation dispatch gets a new plan commit on the current head; earlier package branches stay.
     The planning worktree stays until its package is `done`.
   - `commit-order`: commits exactly the delivery order file that `order-append` wrote.
   - `integrate`: adds a package head by fast-forward or by a merge commit. A conflict aborts cleanly and is
     returned as a result. A head already contained locally is a success without a commit. When the
     remote branch already contains it, `mark-done` follows directly, without a check or a push.
   - `push`: pushes without force, then reads the remote back. It refuses a closed run and a run with a
     recorded security stop, and it needs the passed publication check of `concept-delivery` that the observer
     hands over: for the current base commit, and for the local head or a merge of exactly that head. After
     it, `mark-done` checks that the remote branch contains the package head. It also refuses merge commits
     that nobody validated: the record holds the exact head that passed the complete validation, and when the
     unpushed commits contain a merge, the local head must be that one, plus at most the commit of the order
     file. A draft with plans only is the one push without that evidence: it is admitted only when no package
     is `done` and the changes since the merge base with the delivery base are nothing but the concept file
     and approved open plans.
   - `rollback`: returns the local branch to the last pushed head after a failed, refused or paused
     integration. It drops only commits that were never pushed; the package branch keeps them.
   - `commit-plans`: commits the approved open plans for a draft with plans only. A continued run removes them
     again and pushes that before its first dispatch.
   - `base-check` and `base-record`: each comparison with the delivery base and its result, and whether the one
     conflict attempt of the run is used. An attempt that only lacked test capacity does not count as used.
   - `release`: removes the worktree at the end and on a pause, so `iterate` can check out the branch.
4. **Add the implementation route for package threads** (`autopilot-concept-package.md`).
   - The thread checks its dispatch, opens its ledger with the returned plan path and hash, and runs the plan's
     recommended workflow through `apply-plan` in the T3 worktree it was started in.
   - `autopilot` accepts the control line only alone today. Beside it, exactly the observer's fixed text is
     now allowed; it is no instruction and grants nothing. Any other text stays a usage error.
   - The plan commit puts the start one commit ahead of the base branch, which S-LOC and `worktree-integration`
     treat as a blocker today. In a concept run exactly the commit that `package-dispatch` accepted as base is
     admitted; the thread keeps the branch T3 created. Every other commit ahead stays a blocker.
   - In a concept run the fixed answer of `scored-decisions` to the completion question (S-CMP) and to the one
     of the environment lane (S-DCH) is `branch` for `build`, `fix`, `refactor` and `docs`. No PR, no
     comparison with the delivery base and no push happen there. The architecture check and the PR appendix
     are skipped as well; the pre-delivery approval check follows the delivery record directly.
   - After archival and the pre-delivery check the thread records its result and closes the ledger. With missing
     capacity it closes as package 5 defines.
   - A blocked implementation thread ends like a planning thread of a concept run: no push, no draft of its own,
     closed with `no-pull-request`. `package-implemented` is refused for a ledger with a blocker.
5. **Prepare the observer's report and PR text.** A helper renders a basic report from the record and the
   ledgers: points marked "needs your decision" first, then per package its state, plan summary, commits,
   observer approval with reason, extensions, deviations and blocker, then skipped packages and the final
   check. A text with a content finding is left out and the omission is named. The report links each archived
   plan for the scored decisions. IDs across packages and the shortening of long reports belong to package 7;
   until then a report over the forge limit drops plan summaries first and says so.
6. **Write the observer's start** (`autopilot-concept-run.md`).
   - `autopilot <concept-file>` selects this route. Before any write it runs `start-check` and the content scan
     of the concept, and it checks that the host is T3 Code in `full-access`, that `t3_project_read` names a
     workspace of this repository, that visibility is not hidden, and, on Codex, that a person opened the
     thread. The first item of `t3_thread_read` shows who created it; an unclear answer counts as "not opened
     by the user". Each refusal names what is missing and the command that fixes it.
   - A missing run approval is reported with `review <concept-file>`; `autopilot` never asks for it.
   - On Gitea the start names that a PR with requirement changes has to be merged by hand.
   - A foreign branch with the name of the integration branch is refused before the run opens.
   - Then it opens, continues or takes over the run, creates the integration branch, commits the concept and
     pushes. The first dispatch needs that remote branch.
7. **Write the observer's loop.** It repeats `run-next` and carries out the one action it returns.
   - **Launch.** `package-dispatch`, then `t3_thread_launch` with a worktree at the
     dispatch base, which is the remote integration branch for planning and the local package branch for
     implementation, the observer's own model and runtime mode, and the dispatch ID as
     `clientRequestId`. The message is the `autopilot` invocation with its `Concept run package:` line and one
     fixed sentence: the user started this concept run and asked for its threads. It states the waiter's
     limit and no further settings. Then `dispatch-launched` and one `thread-wait` in the background. After
     a crash in between, the thread is found by its `clientRequestId` instead of being launched again.
   - **Plan ready.** `package-collect`, the plan check that already exists, content scan, `approve` in the
     planning checkout, `commit-plan`. A plan whose hash differs from the collected one blocks the package
     with `plan-changed`, before `approve` and before `commit-plan`. A scan finding or a refused approval
     blocks the package.
   - **Implementation ready.** `package-collect`, content scan of the archived plan, which now also holds the
     completion report, `sync`, `integrate`, `order-append` of `concept-delivery` and
     `commit-order` for a plan with requirement changes, publication check against the freshly fetched target,
     `push`, `mark-done`, then the PR.
   - **Every push that needs the publication evidence,** also one without a package, follows "Publication
     recheck" of `requirement-deltas`: fetch the delivery base, check the clean combination of base and
     branch, change neither. The observer runs the check and passes the result to `push`. What a refusal
     causes depends on its code:
     - `target-moved`: fetch and check again.
     - Forge or target unreadable: `rollback`, the package stays `implemented`, the run stays open and reports
       it.
     - `pull-request-not-open`: the run ends and says so.
     - Every other code: `rollback`, and the package is blocked with that code.
   - **The base conflicts with the pushed branch itself:** every further package would fail for the same
     reason. `base-record` stores this for the whole run, and `run-next` then returns only the steps of the
     end, with the one conflict attempt. The finished package stays `implemented` and is integrated when the
     attempt succeeds. Packages not started are named in the report and run at the next start.
   - The observer reads no diffs and writes no product code. It never answers a question of a package thread.
8. **Define repeats and rework.**
   - **Refused task:** repeated only when the thread's last message declines the task and neither a turn nor
     unsettled work is left. It is collected as `lost`, then dispatched anew. The same limit covers threads that
     never started or ended without a closed ledger: three dispatches per package and stage, then the package is
     blocked with the last reason.
   - **Material change** found by `build`: the package returns to `open` with the reason as rework input and
     gets one new plan, a new approval and a new ledger. A second one blocks it. A change outside the concept
     follows the extension rule.
   - **Failed integration:** after a merge commit a validation worker checks the combined state. A conflict or
     a red result leads to `rollback`, and the package returns to `planned` with the reason and is implemented
     once more from the current branch. A second failure blocks it. When this check cannot start for lack of
     capacity, `rollback` follows, the package stays `implemented` with a waiting mark, and the next start
     repeats the integration. Independent packages continue. For the observer this replaces the rule to keep
     an unfinished merge.
   - **Capacity:** a ledger closed with `waitingFor: capacity` sets the package to `paused`. The run does not
     hand it out again by itself; it continues with independent packages, then reports "paused" and stays
     open. The next start hands it out again. The kept branch and worktree are named.
   - **Package that earlier ones already completed:** no route of its own. The planning thread writes the short
     Documentation plan it writes today, and `docs` delivers it; the archived plan is the package's commit.
9. **Settle the reading of a Codex thread** (`concept-run-thread-wait.md`, `package-collect`).
   - The rule keeps its order: a closed ledger is the only proof of a result. A thread with a non-empty
     `pendingBackgroundTasks` has unsettled work, whatever its status or `t3_thread_wait` says. A current wait
     in the ledger means the same.
   - The helper enforces its half: `package-collect` refuses `threadEnded: true` with `WAIT_CURRENT` while the
     ledger holds a wait that is not overdue. The other half needs T3 and stays in the text.
   - The wording is final only after the acceptance runs. When they show a field that behaves differently, the
     text changes and the affected run is repeated.
10. **Write the PR step.**
    - After the first `done` package the observer creates the draft with the integration branch as `head`, the
      delivery base as base and the report as body. It records the number at once, and before the next
      `order-append`. Later it replaces only the report between its two markers, and only when that part still
      matches the last one written; text outside is kept, and an edited report is left alone and named in the
      final message.
    - After a crash the PR is looked up by `head` before a new one is created. The draft names no plan as its
      source, because `iterate` and `merge-gate` treat such a marker as one plan's PR.
    - When no package is done at the end of a run but approved plans exist, the draft holds the plans and the
      report. Without a plan there is no PR.
11. **Write the security stop.** Any `security` blocker, and any remaining finding that is security-relevant
    or unclear, stops the run at once. The stop is recorded before anything else, so that `push` and every new
    dispatch are refused. An open dispatch is then collected with proof that its thread ended, which frees its
    ledger and claim. After `rollback` and the release of the integration worktree the run closes. The other
    running thread, if any, is interrupted and its worktree kept. The PR stays untouched. A read-only leaf
    answers whether the affected code is already in the draft: yes, no or unclear. The final message names
    only the local report location and that answer. Neither the run record's public projection nor any PR text
    mentions the finding.
12. **Write restart and takeover.**
    - Same thread, open run: `run-resume`, then the open dispatches as below, then `run-next`.
    - Other thread, open run: read the recorded observer thread. A running turn or unsettled work refuses the
      start and names that thread. A thread that T3 reports as not existing counts as ended, a failed read
      does not. Otherwise `takeover` and `run-resume`. Then read each open dispatch: collect a closed ledger,
      start a new waiter for a thread that still works, repeat only one that has provably ended.
    - Open run with a recorded security stop: finish the stop, then `continue`.
    - Open run whose fixed copy differs from the newly approved concept: collect its threads after they ended,
      close it and go on with `continue`. A thread that still works refuses the start.
    - Closed run with an open PR: `continue`. Every unfinished package starts at `open`. After a changed
      concept the new run approval is required, and `commit-concept` updates the file. The new content applies
      only to unfinished packages, and the report lists finished packages whose text differs. A concept that
      removes or renumbers a finished package is refused.
    - Closed run without a PR, for example after a security stop: `continue` on the same branch without a
      number. When it has finished packages, the PR is created before the first push.
    - `continue` first settles any open dispatch of the earlier run in the same way and refuses while its
      thread works.
    - Closed run without an unfinished package: name the PR and write nothing.
    - PR merged or closed: stop before any write and say so.
    - After a security stop only a new start by the user continues. It names the stop and its local report
      first; the package that caused it then runs again like a blocked one.
13. **Write the end of a run.** The integration branch is compared with the delivery base through
    `base-check`, with at most one conflict attempt and a complete validation after a merge. The observer is
    an interactive session with its own session ID and wisdom file, so `top-level-gate-run` gets a binding for
    its two checks, after a package integration and after the merge of the delivery base. An ordinary
    autopilot run stays excluded. When capacity is missing, the merge is rolled back and the run pauses. A
    read-only leaf checks every "Done when" statement against the branch; gaps go into the report and change
    nothing. Then: last PR update, release of the integration worktree, `close`, tidying of threads whose end
    is proven, and the final message. It names the PR, the marked points, blocked, skipped and paused
    packages, the kept worktrees and the final confirmation in `merge-gate`. A paused run stays open and only
    releases the worktree.
14. **Offer the run approval.** After formatting, `concept` and `review <concept>` offer three answers:
    approve the view; approve the view and the whole file for an unattended run; not now. The second writes
    both receipts. It is offered only for an elaborated concept without open points whose packages parse. An
    unattended run never writes it. `next-steps` then offers `autopilot <concept-file>`.
15. **Add display and cleanup.** `overview` shows a concept run with its packages, next step, PR and age.
    `cleanup` offers a closed run only when its PR is merged or closed, or when it has none. An abandoned open
    run needs its own confirmation and proof that observer and package threads have ended. The run directory,
    the package ledgers and the kept worktrees of one run are listed together. A worktree with uncommitted or
    unpushed work is named and kept; an untracked plan that equals the collected one does not count as such.
16. **Update the documentation,** the ADRs and the glossary as listed under Affected files. The glossary entry
    "Observer" then also covers a session that took a run over.
17. **Run the acceptance in real threads** (Validation plan) and record it.

### State management

- The run record in the private runtime directory is the only state. Only the observer writes it.
- A package moves `open` → `planning` → `planned` → `implementing` → `implemented` → `done`. `blocked` can be
  reached from every state before `done`. Rework leads from `implementing` or `planned` to `open` and from
  `implemented` to `planned`; missing capacity leads from `implementing` to `paused`. Only `run-resume` leaves
  `blocked` and `paused`.
- Every step that leaves the machine follows the same order: record the intent, act, read back, record the
  result. A restart repeats the read before it repeats the action.
- Runs of packages 4 and 5 exist only as test data. A record without the new fields still reads.

### Glossary terms

- **Integration branch:** the one branch of a concept run that receives all finished packages and carries its
  draft PR. Only the observer changes it. Avoid: source branch, package branch.
- **Package integration:** the step that brings the verified commit of one work package onto the integration
  branch and proves that the remote branch contains it. Avoid: merge.

### Edge cases

- **The user pushes to the PR branch during a run:** `sync` merges the commits before the next integration. A
  conflict stops the integration of that package; the user's commits stay as they are.
- **The user force pushes or deletes the branch:** the run stops with the reason and overwrites nothing. A
  finished package whose head the remote branch no longer contains is named and not repeated silently.
- **The push is rejected because the remote moved:** `sync` and one new attempt, including validation of the
  merged state. A second rejection pauses the run.
- **The plan changes after its collection:** the package is blocked with `plan-changed`; nobody reviewed the
  new text.
- **`pull_request_create` fails or its answer is lost:** look up the PR by `head`, then use the provider helper.
  Without a PR the pushed branch stays, and the final message gives the exact cause.
- **The forge or T3 is unreachable:** the run stays open with its last recorded step; the user starts it again.
- **The waiter is lost, for example through a host restart:** nothing wakes the observer on Codex. A new start
  or any message to the thread runs `run-next` and starts a new waiter.
- **Two starts at the same time:** the claim lets one through; the other names the active observer.
- **All packages are blocked before a plan is approved:** no PR; the run closes with the reasons.
- **A package's plan needs a person,** for example for an acceptance run: the package is blocked, its dependents
  are skipped.
- **The delivery base moves during the run:** each push check uses its current state, and it is merged once,
  at the end. A remaining conflict is named in the PR and the final message; the integration branch stays
  without the base.
- **A security blocker arrives while a push runs:** the push may complete; the next one is refused, and the
  answer about the affected code uses the remote head read after it.
- **The concept file changes during the run:** the run keeps its fixed copy. The next start checks the new file.

### New required dependencies

None.

## Acceptance criteria

- [ ] `autopilot <concept-file>` refuses an unfit concept, a missing run approval, another host, a restricted
      runtime mode, hidden mode, a T3 project of another repository and a Codex thread opened by an agent. Each
      refusal comes before any write to the record, Git or the forge.
- [ ] A run creates one integration branch from the delivery base, with the unchanged concept file as its first
      commit when the base lacks it or holds another version.
- [ ] `run-next` returns the same action for the same record in every session, and a dependent package becomes
      ready only when all its dependencies are `done`.
- [ ] A package thread implements its approved plan through the recommended workflow, ends with a branch and
      at least one commit, and neither pushes nor opens a PR, also when it is blocked. This holds for `build`,
      `fix`, `refactor` and `docs`.
- [ ] `done` is refused while the remote integration branch does not contain the package head.
- [ ] No operation force pushes, rebases or resets away a commit that is on the remote branch.
- [ ] The draft PR opens after the first finished package, is updated after later ones and exists once per run,
      also after a crash directly after its creation.
- [ ] A blocked package leaves no code on the integration branch, keeps its worktree and skips exactly its
      direct and indirect dependents.
- [ ] A blocked package whose plan has requirement changes hinders neither later pushes nor the final
      confirmation and the merge check of the PR.
- [ ] A refused publication check, a failed integration, a crash during one and a security stop never lead to
      a later push of the dropped commits.
- [ ] Missing capacity in a package thread or in the observer's own validation pauses that package without
      losing its finished implementation. Independent packages continue, then the run reports "paused", and
      only a new start by the user continues it. While it is paused, the PR branch can be checked out
      elsewhere.
- [ ] With approved plans but no finished package the draft holds plans and report; without a plan there is
      none.
- [ ] A security blocker stops the run also when a later blocker follows it or the thread died before closing.
- [ ] After a security stop every push, dispatch and PR update of that run is refused, and no public text
      mentions the finding or the stop.
- [ ] A new start repeats no finished package, keeps commits added by others, and dispatches a package again
      only when its old thread has provably ended.
- [ ] A takeover is refused while the old observer still works. Afterwards the old observer can write nothing.
- [ ] A changed concept needs a new run approval and changes only unfinished packages.
- [ ] A delivery base that moved without a conflict refuses no push and causes no extra merge or validation.
- [ ] An unreachable forge blocks no package, and a package that the remote branch already contains is never
      blocked.
- [ ] A merge commit whose combined state has no passed complete validation is never pushed, also after a
      crash between merge and validation.
- [ ] When the delivery base conflicts with the pushed branch itself, no further package is dispatched before
      the attempt at the end.
- [ ] An implementation whose thread ended without a closed ledger is dispatched again with the same plan and
      starts.
- [ ] Only the accepted plan commit may lie ahead of the base in an implementation checkout; any other blocks.
- [ ] A refused, lost or never started task is repeated at most twice per package and stage.
- [ ] `package-collect` refuses `threadEnded: true` while the ledger holds a current wait.
- [ ] `concept` and `review <concept>` write both receipts only on the explicit third answer.
- [ ] `overview` shows a concept run and its next step. `cleanup` removes one only under the stated conditions.
- [ ] Outside a concept run, `autopilot` with an issue or plan, `build`, `fix`, `refactor`, `docs` and `pr`
      behave as before.
- [ ] GitHub and Gitea are both covered by tests with a simulated forge, including draft creation, lookup by
      `head`, body update and the notice on requirement changes.
- [ ] On Claude and on Codex, a real run with two dependent packages, one independent, one blocked and one
      skipped package ends in the right draft PR. After a changed and newly approved concept, a new start
      completes the last two in the same PR.
- [ ] On Claude and on Codex, a real run that was interrupted during an implementation continues in the same PR.
- [ ] On Claude and on Codex, a real run with a private security finding after the first delivered package
      leaves the remote branch and the PR unchanged.
- [ ] On Claude and on Codex, a real package thread waits for test capacity, resumes after a slot becomes free
      and delivers the package. The observer does not report it as finished, lost or blocked meanwhile.
- [ ] On Codex, the observer reads a thread with a running background suite, which T3 reports as `completed`,
      and concludes from `pendingBackgroundTasks` that it still works. In the opposite case, a thread that
      really ended without a closed ledger, it concludes that the thread ended.
- [ ] The rule in `concept-run-thread-wait` has the wording that these runs followed. A later change of its
      meaning is covered by a repeated run.

## Validation plan

- **Record and next step:** unit tests of every state change, of claim and ledger release for every point at
  which a thread can die, of `run-next` over chains, branches and blocked packages, of the repeat limits, and
  of each write interrupted at every step and then repeated.
- **Integration:** tests against real temporary repositories with a bare remote: fast-forward, merge commit,
  conflict, foreign commits, rejected push, forced remote, rollback, a moved delivery base with and without a
  conflict, repeated calls, a blocked plan with requirement changes beside a finished one, and a refused push
  after a security stop.
- **Implementation route:** contract tests that each workflow gets `branch` only in a concept run, and ledger
  tests of the result record, the close outcome and a result that does not match Git.
- **Forge:** simulated GitHub and Gitea for PR creation, lookup, body update with a changed body, and the
  order of PR number and `order-append`.
- **Security:** a test that a marker text placed in a private finding appears in no record projection, report,
  PR body or final message.
- **Existing behavior:** the existing suites for autopilot, scored decisions, delivery, overview and cleanup.
- **Complete check** in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm
test:distribution`, after `pnpm test:preflight` in the same environment. `pnpm eval all verify` lists the
  outdated eval evidence, which the completion report names.

**Acceptance in real threads.** The runs follow
[`t3-acceptance-runs.md`](../developer-guide/t3-acceptance-runs.md) and use the build of this branch and a
disposable GitHub repository that is a T3 project. The maintainer writes the run approval and opens the Codex
observer. Each run is recorded in
[`t3-unattended-run-acceptance.md`](../developer-guide/t3-unattended-run-acceptance.md) with build, provider,
threads, times, the fields that were read and the result.

| Run | Provider      | Setup                                                                                                                                                   | Expected                                                                 |
| --- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A   | Claude, Codex | Five packages: 1, 2 after 1, 3 independent, 4 blocked by a non-goal, 5 after 4; then the concept is changed, approved and started again                 | One draft with 1 to 3, 4 blocked, 5 skipped; then 4 and 5 in the same PR |
| B   | Claude, Codex | Packages 1 to 3 of run A, observer and implementation thread interrupted during package 2, a commit by a person added; new start from a new thread      | Same PR; package 1 and the commit unchanged                              |
| C   | Claude, Codex | Second package leads to a private security finding                                                                                                      | Remote head and PR body unchanged after the finding                      |
| D   | Claude, Codex | Fixture test runner reports structured missing capacity until it is released after more than 110 minutes                                                | Wait visible, gate repeated, package delivered                           |
| E   | Codex         | Suite of over 20 minutes; a new observer thread takes the run over while the suite runs. Then the same with a thread that ended without a closed ledger | "Still working" and "ended", as in the criteria                          |

- Runs may be combined where one setup serves several rows; each row still needs its own recorded evidence.
- In runs B and E the old observer is stopped together with its waiter before the takeover, because a running
  waiter is unsettled work and refuses it. The thread that ended in run E ended without a current wait;
  otherwise the check waits until that wait is overdue.
- Run D holds longer than the 110 minutes of the waiter for an implementation thread. The runner reports the
  shortage as launch metadata that proves the suite never started. A text in the test output does not count as
  a refusal. At least one hold must be current when the waiter reaches its limit, so that the observer has to
  start a new waiter for a waiting thread. The fixture sets the usual capacity wait to a short budget, never
  to `0`, because that switches the hold off.
- In run E the takeover makes the observer read the thread; with a running waiter the rule would not lead
  there. It reads `pendingBackgroundTasks`, the T3 status, the answer of `t3_thread_wait` and the ledger's
  wait at the same time. All four go into the record. The launch message does not hint at the expected answer.
- A run that fails for a reason outside this change is repeated and both are recorded. A run that cannot be made
  leaves its criterion open; it is never replaced by a unit test.

## Assumptions and open points

- The concept decisions of 2026-12-27 and 2026-12-28 hold, among them observer approval, one PR per concept and
  background tests in package threads.
- `pull_request_create` with `head` and `t3_thread_launch` with a worktree at a named base behave as in the
  probe of package 1. The first acceptance run shows a change at once.
- The delivery base is merged once, at the end, as in the concept. The maintainer confirmed this on 2026-12-28.
- The package stays one plan without a fixed stop, decided by the maintainer on 2026-12-28. A reviewer had
  advised a cut after step 5; the implementing run can still commit after each step.
- The limits of three dispatches, one new plan and one rework are estimates. A limit that is too low costs a
  blocked package that the next start runs again, and never a wrong result.
- An unfinished package starts anew, from a new plan or, after a pause, from its approved one. Its old branch
  is kept for inspection. The concept only protects finished packages from repetition.
- A plan with decisions of the sites S-CRD or S-CRC goes on only in a new concept run. An ordinary `autopilot
<plan>` keeps refusing it, and the report says so. This settles that hand-over of package 4.
- A draft with plans only can contain open plans with requirement changes. The merge check refuses it as
  intended, because nothing is implemented; the report says so.
- Package 3 names a further run from a fresh branch after a merge. The concept rules that out, so the sentence
  in `concept-delivery` is corrected.
- A long run over several hours, a restart of the host during a wait, real runs on Gitea and the final
  confirmation up to the merge belong to package 9.
- **For package 7:** decision IDs across packages, every decision in the report, the rule for long texts and
  `iterate` by ID.
- **For package 8:** several running packages, whose waiters and integrations have to be ordered; `run-next`
  returns one action today.

## Plan review

**Result:** Approved

### Summary

Deep review of 2026-12-28 against the concept and the code at `ced3cdc1`. All findings are worked in or decided.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    1 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- **Architecture, Important:** an early merge of a moved delivery base had no effect, because the existing
  check already uses the clean combination. The maintainer dropped it; the base is merged once, at the end.
- **Error cases, Important:** every refused push check blocked the package, also after a forge failure. The
  consequence now depends on the code.
- **Architecture, Important:** the stop after a base conflict existed only as text. The run record now holds it.
- **Error cases, Important:** a crash after the push could block a delivered package. The remote branch is now
  read first.
- **Security, Important:** an open run with a recorded security stop had no way to continue. A new start now
  finishes the stop.
- **Error cases, Important:** a plan changed after its collection could have been approved unread. It now
  blocks the package.
- **Architecture, Important:** the push demanded evidence it could not obtain. The observer now hands it over.
- **Architecture, Important:** the integration worktree could not be taken over or released by another
  session. Its record now belongs to the run.
- **Scope, Note:** the plan is large. The maintainer keeps it as one plan without a fixed stop.
- **Notes:** skipped checks of package threads, push of removed plans, steps missing in the approval view, and
  the release of the worktree after a security stop are now stated.

### Review history (2026-12-28, plan)

Result at that time: Approved

#### Summary

Two independent passes of 2026-12-28 checked the plan against the concept and the code at `ced3cdc1`. All
findings are worked in.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         4 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        2 |         9 |    1 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    5 |

#### Findings

The counts cover both passes. The findings that shaped the plan most:

- **Architecture, Critical:** the plan commit lies ahead of the base branch, which stops every implementation
  at its start. Exactly that accepted commit is now admitted (step 4).
- **Error cases, Critical:** a dead implementation thread keeps its claim, so a repeat could never start.
  Collecting it as lost now releases claim and ledger (step 1).
- **Error cases, Critical:** a crash between merge and validation could push an unvalidated state. The push
  now needs the recorded validated head (step 3).
- **Security, Important:** commits left by a security stop could have reached the PR with the next run. The
  branch is now returned to the pushed head (step 3).
- **Data protection, Important:** the archived plan with its completion report was published without a content
  scan. It is now scanned before the integration (step 7).
- **Testability, Important:** run E would never have led the observer to the rule it has to prove. A takeover
  during the suite now does.

## Open points

- No open points.

## Build completion

**Result:** `autopilot <concept-file>` on T3 Code takes an approved concept through its work packages, one
after another, to one draft pull request, and an interrupted run continues with the same command. The code,
the instructions, the documentation and the automated tests are complete. **The feature has not been tried
in real threads.**

**Open acceptance criteria.** Runs A to E have not been made, on Claude or on Codex. The maintainer decided
on 2026-12-28 to merge this package into the concept's integration branch first and to make the runs
afterwards. Corrections they show to be necessary go into a follow-up pull request. These criteria are not
met, and no unit test replaces them:

- a run with dependent, blocked and skipped packages ends in the right draft (run A);
- an interrupted run continues in the same pull request (run B);
- a private security finding leaves the remote branch and the pull request unchanged (run C);
- a package thread waits for test capacity and then delivers (run D);
- on Codex, the observer tells a thread that still works from one that ended (run E);
- the rule in `concept-run-thread-wait` has the wording that these runs followed.

Run A should pass on both providers before work package 7 is implemented. The table in
`docs/developer-guide/t3-unattended-run-acceptance.md` still says "not run yet" for every run.

**Architecture decisions:** as planned, recorded in `docs/adr/one-integration-branch-per-concept.md` and
`docs/adr/concept-run-record.md`. The run record and its next step are in `src/scripts/concept-run-core.mjs`,
the Git work and the report in `src/scripts/concept-integration-core.mjs`. The observer follows
`src/shared/autopilot-concept-run.md` and the four fragments beside it.

**Deviations from the plan:**

- `note-add` is removed. Only the collection of a package writes notes.
- The helpers have more operations than the plan names, among them `package-wait`, `package-rework`,
  `pull-request-intent`, `security-stop`, `final-check-record`, `base-merge` and `remove-plans`.
- The pull request body is updated through the provider helper with its hash guard, not through T3's tool.
- The archived plan is scanned after the integration and before the push.
- Package worktrees belong to T3, so `cleanup` never removes them.
- After a run was pruned, its leftover integration branch refuses a new start until the user deletes or
  renames it.
- When the observer never learned the ID of a package thread, it searches by title. If the thread cannot be
  found, only the user's reply with its ID, or the statement that it no longer exists, lets the run go on.

**Validation:** There is no valid complete local run of `pnpm test`. The one local run had 10,131 of 10,154
tests passed, 19 skipped and 4 failed because the container reached its memory limit; the four passed alone
afterwards. Later corrections were checked only with targeted runs, all without a failure:

- `pnpm agent:check --threads=2`, `node build.mjs`, `pnpm test:distribution` and the README check
- `pnpm test:workflow-contracts` for the 93 changed files: 4,599 passed, 7 skipped
- the 21 changed test files: 1,134 passed

The CI of the pull request ran the complete suite on commit `6ffbdc8e`, which holds the whole
implementation, and all eight checks passed.

**Eval evidence:** `pnpm eval all verify` exits 0 without an integrity error. It reports stale evidence in
`merge-gate`, `iterate`, `next-steps` and `focus`, and missing evidence for three `merge-gate` and ten
`build-context` scenarios. Recording new evidence is a separate decision.

## Review findings

**Date:** 2026-12-28
**Reviewer:** one reviewer for scripts and tests, one for prompt fragments and documentation: one full
review, a full pass after the first correction and re-checks of each later one. The last re-check found
nothing new.

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    46 |
| Open / Not implemented |     0 |

One optional suggestion, to split the two large helper cores, was closed without a change.
