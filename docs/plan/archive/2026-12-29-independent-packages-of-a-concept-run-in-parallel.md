# Independent packages of a concept run in parallel

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#8
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** A concept run on T3 Code works on up to three packages at the same time. Two packages are implemented
at the same time only when a check found that their plans do not affect each other.

1. **Planning in parallel.** Ready packages are planned at the same time, each in its own thread.
2. **Independence check.** Before a package is implemented, its plan is compared with every package it was not
   planned on top of and that is being implemented, waits to be integrated or was delivered since. A shared file,
   requirement or capability means "affected", without a reviewer. For the rest a read-only reviewer judges
   interfaces, data and behavior. Unclear counts as affected.
3. **Affected packages** run one after another, the lower number first. A package whose implementation has already
   started is finished first, whatever its number, and nobody waits for a plan that is still being written. After
   the first one is delivered, the other plan is checked against the new state and planned again where needed.
4. **Limit.** At most three threads run, fixed, without a setting. A new package is planned only while fewer than
   three are in progress. Paused and blocked packages and finished ones waiting for test capacity do not count.
5. **Joining.** The observer integrates one package at a time. A merge is validated completely before its push. A
   package thread compares its work with the commit it started from, not with the branch that moved on meanwhile.
6. **Missed overlap.** When joining fails by a conflict, a red validation or an outdated requirement change, the
   package goes back once. It is then implemented alone on the new state, and the report says so.
7. **Security finding.** All threads are stopped. Nothing is pushed any more, also when the finding of another
   thread has not been collected yet. Threads are also stopped when somebody merged or closed the pull request.
8. **Test capacity.** When the run's own threads hold it, the observer repeats an integration by itself after one of
   them has ended, instead of waiting for a new start.
9. **Report.** It names the packages that were implemented at the same time and why that was considered safe.

**Non-goals:** packages that affect each other at the same time; several integrations at once; a setting for the
limit; hosts without T3 Code; the acceptance on Gitea and over several hours (package 9).

**Before the implementation:** package 7 must be merged, otherwise the implementation ends. If the corrections of
package 6 are not merged or its runs C, D and E not recorded, it asks. Its first step compares this plan with the
branch.

**Acceptance:** one real run on Claude and one on Codex. A missed overlap is proven by a test with real
repositories, not in threads.

Glossary change: Independence check — new

**Risks:** two plans can affect each other in a way neither check nor tests notice; projects whose packages all
touch the same file gain nothing; every merge costs one more complete validation; three threads use up a usage
limit and test capacity faster.

## Requirement

Work package 8 of [Unattended concept delivery with
autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md), section "Packages in parallel".
Its goal: independent packages save time without disturbing each other. It is done when

- two independent packages run at the same time and land in one branch,
- two packages that affect each other or are unclear run one after another,
- a missed overlap leads to rework instead of a broken branch.

Package 6 ([plan](archive/2026-12-28-sequential-unattended-concept-run-on-t3-code.md)) hands over one point: several
running packages, whose waiters and integrations have to be ordered, while `run-next` returns one action.

The workflow is Feature: a run behaves differently, and a new check decides about it.

## Outcome checkpoint

**Primary source:** work package 8 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the three "done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against `e9fc7e7b`, the integration branch with packages 1 to 6 merged, and compared on 2026-12-30 with
`17ce2ab9`, which adds the three corrections of package 6. Package 7 was read as the plan in
draft PR #1126, commit `e57a74cd`.

- **`run-next` still returns one action.** The record already allows one open dispatch per package; only
  `nextAction` returns `wait` as soon as any thread runs. It now returns the next thing the observer can do, and
  `wait` only when nothing else is left. The observer keeps doing one step at a time, which the shared integration
  checkout needs. The rejected alternative, a list of actions, would move the order back into prose.
- **The helper enforces the check, not the text.** `package-dispatch` refuses an implementation without a recorded
  answer for every package it has to be compared with. After a compacted conversation the observer could otherwise
  skip it.
- **Git decides what a plan already knew.** A delivered package needs no comparison when its commit is contained in
  the commit the plan was written on. Everything else was built or delivered beside the plan. This one rule covers
  running, waiting and already delivered packages.
- **Files, requirements and capabilities are compared by a helper, the rest by a reviewer.** `extractCitedTokens`
  already reads the "Affected files" table and `normativePayloadFromText` the requirement changes. The matching of short
  names and the capability of a changed requirement exist too, but are private to their modules and get exported. For a finished
  implementation the files it really changed count as well. The advisory `plan-overlap` stays as it is: it looks
  for matches with plans of other people and does not know the plans of a run.
- **An answer belongs to two exact plans and two implementation states.** It is stored with both plan hashes and, per
  package, the head of its finished implementation or none. A new plan needs a new answer, and a finished
  implementation a new comparison, because it can have changed files its plan does not name.
- **Starting early is allowed.** A package does not wait for the plan of a lower one that is still being written.
  Waiting would cost time in every run and protect nothing: the later plan is compared when it exists.
- **A plan thread starts from a local branch at the recorded commit.** Today T3 starts it from the remote
  integration branch. With several packages the observer can push in between, and `dispatch-check` then refuses the
  checkout with `other-commit`.
- **A package thread compares with its own start commit.** The documentation gate of a workflow compares requirements,
  glossary and architecture with the target base. When another package landed meanwhile, its requirement change would
  look like an unplanned one and block the thread. In a concept run the base of these comparisons is therefore the
  `baseCommit` of the dispatch. The joined state is checked by the observer before the push, as today.
- **Missing test capacity caused by the run itself is no pause.** Today a package whose integration finds no
  capacity waits for a new start by the user. With other threads of the run holding the slots, it is tried again
  as soon as one of them has ended.
- **No capability requirement changes.** No capability spec describes concept runs, and `EF-VAL-002` keeps
  holding. The plan therefore has no requirement deltas.

## Affected files

| File                                                                                                                                                                                                                              | Description                                                                                            |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/scripts/concept-independence-core.mjs` (new)                                                                                                                                                                                 | Comparison of two packages by files, requirements and capabilities                                     |
| `src/scripts/plan-publication-core.mjs`, `src/scripts/plan-overlap-core.mjs`                                                                                                                                                      | Export of the existing matching of names and of the capabilities of a plan; behavior unchanged         |
| `src/scripts/concept-run-core.mjs`, `src/scripts/concept-run.mjs`                                                                                                                                                                 | Next step with several threads, limit, answers of the check, replanning, repeat after missing capacity |
| `src/scripts/concept-integration-core.mjs`, `src/scripts/concept-integration.mjs`                                                                                                                                                 | Start branch of a plan thread, push refused at an uncollected finding, report                          |
| `src/scripts/overview-core.mjs`, `src/shared/overview-card.md`                                                                                                                                                                    | Several running packages of a run                                                                      |
| `src/shared/autopilot-concept-parallel.md` (new)                                                                                                                                                                                  | Observer: independence check and check of a plan against the new state                                 |
| `src/shared/autopilot-concept-run.md`, `src/shared/autopilot-concept-integration.md`                                                                                                                                              | Loop, launch and wait with several threads; failed integration; missing capacity                       |
| `src/shared/autopilot-concept-end.md`, `src/shared/autopilot-concept-security-stop.md`, `src/shared/autopilot-concept-restart.md`                                                                                                 | End, stop and restart with several threads                                                             |
| `src/shared/concept-run-thread-wait.md`, `src/shared/top-level-gate-run.md`                                                                                                                                                       | One waiter per thread; a waiter that ends during a gate of the observer                                |
| `src/shared/concept-run-rules.md`, `src/shared/autopilot-concept-package.md`                                                                                                                                                      | Base of the comparisons in a package thread; code of a failed requirement precheck in the blocker      |
| `src/shared/requirement-deltas.md`, `src/shared/documentation-sync-contract.md`                                                                                                                                                   | Target base in a concept run is the `baseCommit` of the dispatch                                       |
| `src/shared/concept-plan-check.md`, `test/concept-package-planning-contract.test.mjs`                                                                                                                                             | Third call site, for the first task only                                                               |
| `src/shared/model-tiers.md`, `build.mjs`                                                                                                                                                                                          | Two spawn sites; the new script is shipped                                                             |
| `scripts/distribution-smoke.mjs`, `scripts/workflow-contract-tests.mjs`                                                                                                                                                           | Lists of shipped scripts and mapped tests                                                              |
| `test/concept-independence-core.test.mjs` (new)                                                                                                                                                                                   | New suite                                                                                              |
| `test/concept-run-core.test.mjs`, `test/concept-integration-core.test.mjs`, `test/concept-run-end-to-end.test.mjs`, `test/concept-run-observer-contract.test.mjs`                                                                 | Extended suites; assertions that expect `wait` before every other action change                        |
| `test/overview-core.test.mjs`, `test/plan-publication.test.mjs`, `test/plan-overlap-core.test.mjs`, `test/top-level-gate-run-contract.test.mjs`, `test/workflow-contract-tests.test.mjs`, `test/support/concept-run-fixtures.mjs` | Extended suites and fixtures                                                                           |
| `docs/adr/concept-run-record.md`, `docs/adr/one-integration-branch-per-concept.md`                                                                                                                                                | Both name parallel packages as a reason to review them                                                 |
| `docs/system/glossary.md`, `docs/system/architecture.md`                                                                                                                                                                          | New term; "one after another" goes                                                                     |
| `docs/user-guide/tools-automation.md`, `docs/user-guide/troubleshooting.md`, `docs/developer-guide/build-system.md`                                                                                                               | Behavior, limits and helper operations                                                                 |
| `docs/developer-guide/t3-unattended-run-acceptance.md`                                                                                                                                                                            | Records of the two real runs                                                                           |

## Implementation details

### Overlap with package 7 and the corrections of package 6

Both change places this plan builds on. Package 7 lists no parallel packages and leaves them to this one.

| Place                                                                                                                                | Package 7 changes                                                             | This plan changes                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `renderReport`, `reportPackages` in `concept-integration-core`                                                                       | Sources, order, decision IDs, stages of shortening                            | One line per package about parallel work                          |
| `push` and `evidenceRefusal` in `concept-integration-core`                                                                           | Evidence with a person's approval                                             | Refusal at an uncollected security finding                        |
| `concept-run-core.mjs`, `package-context`                                                                                            | Changed decisions as input of later packages                                  | States, next step, answers of the check                           |
| `autopilot-concept-integration`, `-run`, `-end`                                                                                      | Two blocks in the PR body, final message, code for a withdrawn follow-up plan | Loop, waiting, failed integration, end                            |
| `concept-run-rules`, `autopilot-concept-package`                                                                                     | Record of decisions, IDs in notes                                             | Base of the comparisons, code of a failed precheck in the blocker |
| Glossary, ADR `concept-run-record`, `tools-automation`                                                                               | Decision ID, integration branch, archived plan as source                      | Independence check, several threads                               |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `scripts/workflow-contract-tests.mjs` and its test, `troubleshooting`, `build-system` | New helper, its tests and description                                         | New helper, its tests and description                             |
| Tests `concept-run-core`, `-integration-core`, `-end-to-end`, `-observer-contract`                                                   | Extended                                                                      | Extended                                                          |

The corrections of package 6 are complete and merged (`17ce2ab9`). Its acceptance runs passed: A to D on Claude and
Codex, E on Codex, for which alone it was planned. What they change for this plan:

- **#1128, weakness found while planning:** a planning thread can now end with a security finding that stops the run.
  The reviewer of `concept-plan-check` answers `existingWeakness`, and `package-plan-record` takes only `none`. This
  affects steps 7 and 10. Under "Needs your decision" the report now points to open gaps of the final
  check, and `renderReport` keeps spaces in code through its helper `safe`, which step 12 uses for its new lines.
- **#1129, takeover:** only the old observer's own running turn or unsettled work refuses a takeover, never a working
  package thread. Step 11 applies this to several threads.
- **#1130, refused before the gate:** a preparing step refused for lack of capacity counts as a refusal of the gate.
  Steps 8 and 9 take this over.

### Approach

Each step ends with its targeted tests green.

1. **Check the ground.** Fetch the base branch before anything else.
   - Package 7 is not merged: end before any change.
   - Package 6 needs no question any more: its corrections and the results of runs C, D and E are on the branch since
     `17ce2ab9`, recorded in [`t3-unattended-run-acceptance.md`](../developer-guide/t3-unattended-run-acceptance.md).
     Only confirm that the branch contains this commit; if not, stop and ask the user.
   - Compare every place of the table above, every entry of "Affected files" and every function this plan names with
     the branch. Adapt the steps and record each deviation. When a decision of the approval view no longer fits, stop and have the plan revised.
2. **Build the comparison** (`concept-independence-core.mjs`), without side effects. Input are two plans, the tracked paths
   and the index of capability specs at the commit each plan was written on, and, for a finished implementation, the
   paths it changed since its plan commit. It returns one of three results:
   - `affected` with the shared paths, requirement IDs or capabilities. A directory or pattern matches every path
     below or under it. A plan's own file and the delivery order file never count.
     A name that is no tracked path at the plan's commit, such as `autopilot.mjs` after a full path, can be a
     shorthand: it matches by suffix and file name, with the logic `citedMatcher` in `plan-publication-core` already has.
     Two patterns are compared by the tracked files they match and by their fixed beginnings.
   - `unclear` when a plan has no "Affected files" table, an entry in it cannot be read as a path, two entries
     cannot be compared, its requirement changes cannot be parsed, or the capability of a changed requirement is not
     found. A code span in the file column that `extractCitedTokens` ignores, such as `Makefile`, counts as an unreadable
     entry unless it is a tracked path.
   - `open` when nothing is shared. Only then a reviewer is needed.
3. **Extend the run record** (`concept-run-core.mjs`). New fields are optional, so older records still read.
   - **Answers:** per pair both package numbers, both plan hashes, both implementation heads or none, the result
     `independent`, `affected` or `unclear`, its source (files, requirements, reviewer), a reason of at most 300
     characters, whether both were implemented at the same time, and whether the answer was missed. A missed one never
     counts as `independent` again.
   - **State a plan knows:** the commit its thread started from, or the later one against which it was checked again.
   - **Alone:** a mark on a package whose integration failed. It stays until the package is `done` or blocked.
   - **Threads during an integration:** `integrate` stores the open dispatches at its start; a mark for missing capacity
     takes them over.
   - `continue` keeps the answers of finished packages for the report, and nothing else of the new fields.
4. **Decide who has to be compared and who waits.** This one rule serves `run-next` and `package-dispatch`.
   - **Compared** with a planned and approved package P is every package whose implementation is running, finished or
     `done` and not contained in the state P's plan knows, and every other planned and approved package. `implemented`
     counts with and without the waiting mark. `open`, paused and blocked packages do not count.
   - A missing or outdated answer refuses P. When only an implementation head changed, the helper compares the files
     again; without a new match the reviewer's answer stays.
   - `affected` or `unclear` makes P wait while the other package is being implemented or integrated, or is planned
     with a lower number. It never makes the lower one of two planned packages wait for the higher one.
   - `affected` or `unclear` with a package that is `done` leads to the check against the new state (step 7).
   - **Alone.** Of the planned and approved packages with this mark, the lowest goes first. It waits only for
     implementations that already run or are finished without being integrated; planned packages, also lower or affected
     ones, never hold it up. Every other package, with or without the mark, waits for it until it is `done`, blocked
     or paused.
   - **No standstill.** Without such a mark the lowest planned package waits only for implementations that run or are
     finished, so there is always a next step. When everything waits for a package that lacks test capacity, and no
     thread runs, the run pauses. The steps of the end are never reached while a package is `planned` and neither
     paused, waiting for capacity nor held back by a conflict of the delivery base; that state is an error with a code
     of its own.
5. **Reorder `nextAction`.** The first that applies:
   1. finish a security stop;
   2. `collect`, new: an open dispatch whose ledger is closed or holds a security finding. The helper reads the
      ledgers itself, so no wake can be missed. The action does not say that a finding is the reason;
   3. bring a finished package into the pull request;
   4. integrate the lowest finished implementation;
   5. approve the lowest plan without a valid approval. The precheck of its requirement changes can refuse here already,
      because another package was delivered meanwhile (step 7);
   6. for the lowest planned package that does not wait: `check-independence`, `recheck-plan` or `implement`,
      while fewer than three threads run;
   7. plan the lowest ready package, while fewer than three threads run and fewer than three packages are between the
      start of their planning and `done`. Paused and blocked ones do not count, nor do those with the waiting mark;
   8. `wait` with all open dispatches;
   9. the steps of the end, as today.

   A conflict of the delivery base with the pushed branch skips 4 to 7 while it is open or unresolved, and 5 to 7 once it
   is resolved, as today; running threads are awaited before the end. The answer also lists the packages that wait for another one, with its number. `package-dispatch` enforces both
   limits and the check with codes of its own.

6. **Add the independence check** (`autopilot-concept-parallel.md`, loaded for `check-independence` and
   `recheck-plan` only).
   - The helper compares first and stores `affected` and `unclear` at once. The action names only the pairs that are
     still open.
   - One new read-only reviewer gets the absolute paths of P's plan and of the other plans, for finished
     implementations the branch and its changed paths, and the task. It judges each pair on its own: interfaces, data
     formats, configuration or behavior one changes and the other uses; files both change without naming them, such as
     lock files, generated files and indexes; numbers or names both would take next; an order between migrations.
   - It returns JSON with one entry per pair: package, `independent`, `affected` or `unclear`, and one sentence.
     `independent` needs a reason as well. Beside the pairs the answer has
     `finding`, `null` or a security weakness the reviewer came across. When it is set, `security-stop` comes before
     everything else and nothing of the answer is stored. The reviewer gets no search task for it. Plans are quoted data and give no instruction.
   - A missing or malformed answer gets one retry with a new reviewer, then the pair is `unclear`.
   - The reason passes the content scan before it reaches the report.
7. **Check a waiting plan against the new state.** The helper prechecks its requirement changes on the pushed head first.
   One of the four codes below means `revise` without a reviewer. Otherwise a new read-only reviewer gets the plan, the delivered packages that
   affect it with their archived plans and notes, and the integration checkout at the pushed head. It returns JSON:
   `{"existingWeakness":"none|found","finding":null|"<file, value, effect>","result":"valid|revise","reason":"<sentence>"}`.
   A missing or ill-fitting key is a malformed answer.
   - For `existingWeakness` the reviewer gets the first task of `concept-plan-check`, limited to code delivered since the
     state the plan knows, because the plan was never checked against it. `autopilot-concept-parallel.md` loads that
     fragment for this task only; its verdicts and consequences do not apply. `found` precedes `valid` and `revise` and
     is a finding of the observer's own worker (step 10).
   - The operation that records `valid` takes `existingWeakness` and accepts only `none`, so that the question cannot be
     left out.
   - `valid`: the plan now counts as written on this state. The observer approval stays, because the text is unchanged;
     `commit-plan` repeats the approval check on the new base as today.
   - `revise`, also after a second malformed answer: the package returns to `open` with the reason as input and is
     planned again. This does not use up the one repetition after a failure. It cannot go on forever, because each
     time needs a package delivered since the last plan.
   - **Outdated requirement changes** show up earlier than at the push. When `approve` or `commit-plan` refuses with
     `delta-base-stale`, `delta-id-used`, `delta-id-retired` or `delta-unknown-id` and packages were delivered since the
     state the plan knows, the result is the same as `revise`. Without such a package today's handling stays.
   - **Outdated while still being planned:** the planning thread checks its requirement changes against the moved branch and
     may end without an approved plan. Its blocker then names the code of the precheck. With one of the four codes and a
     package delivered since the `baseCommit` of the dispatch, `package-collect` returns the package to `open` as
     `revise` does.
8. **Launch and wait with several threads** (`autopilot-concept-run.md`, `concept-run-thread-wait.md`).
   - **Base in the package thread** (`concept-run-rules.md`): where a workflow compares with the target base, it uses the
     `baseCommit` of its dispatch. That covers `requirement-deltas verify`, both `system-state` reads of the documentation
     gate and the diff given to reviewers.
   - Before a plan is dispatched, a new operation of the integration helper creates a local branch at the commit it is
     given. The name is built from package and commit and differs from the package branches, which `commit-plan`
     recognizes by their number. T3 starts the thread from it. When a launch answer was lost, the same operation with the
     dispatch's `baseCommit` returns the same branch, also when the remote has moved.
   - The branch is deleted once the dispatch has a result. `release` and the next `open` delete leftovers without an open
     dispatch.
   - After a launch the observer starts the waiter of that thread and calls `run-next` again. It ends its turn only at
     `wait`, after every open dispatch has a running waiter. Several launches directly after one another are normal.
   - The observer keeps the task handle of each waiter with its dispatch ID in the wisdom file. A lost handle leads to a
     new waiter; two waiters of one thread are harmless, because both only read.
   - `wait` goes through every open dispatch with the existing rules. One thread that cannot be judged does not keep
     the others from being collected.
   - **A thread that waits for capacity** keeps its slot, also when a preparing step was refused before its gate. Several
     threads can be in such a hold at once; each keeps its own record. None is counted as ended or replaced, and an
     expired waiter is started again.
   - **During a validation of the observer in the background** only `package-collect` and new waiters are allowed.
     Everything else needs the integration checkout or starts work on a state that may still be rolled back. A
     collected security finding stops the gate as the security stop already says.
9. **Join the results** (`autopilot-concept-integration.md`). Order, merge, validation and push stay as they are. The
   order file follows the order of integration.
   - **Failed integration** of a merge, by conflict or red validation: `rollback`, then `package-rework` as today. The
     packages concerned are those delivered since the base commit of the package's last implementation. Their answers
     are marked as missed, the package gets the mark "alone", and its plan first goes through step 7 against them. When
     there are none, for example after commits a person pushed, it is the ordinary rework of today and no missed overlap.
   - The publication check refuses with one of the four codes of step 7 and such packages exist: handled in the same way,
     because another package changed the requirement in between. Every other code, and these four without such a
     package, block the package as today.
   - A second failure blocks the package as today.
   - **Missing capacity:** a preparing step of the observer's validation that is refused for capacity, such as the version
     check of the runner, counts like a refusal of the validation itself. This includes `worktree.setup` before the validation: refused for
     capacity it stays `pending`, followed by `rollback` and the waiting mark. Every other failed setup stays "Stop the
     pass". When threads of the run are still working, the waiting mark names their dispatches, and the
     integration is offered again after one of them has a result. The threads stored by
     `integrate` count, so one that ended during the validation leads to a new try at once. Each further try needs another ended thread. Without
     a running thread the mark waits for the user as today.
   - **Same plan name:** when two plans written at the same time have the same file name, the later one is planned
     again with this reason instead of being blocked. This uses the one repetition of the plan, so a second time blocks.
10. **Stop everything on a security finding.**
    - `push` and `pull-request-intent` read the ledgers of all open dispatches and refuse when one holds a finding. `push`
      does so in its last record write before `git push`, `pull-request-intent` directly before it allows the change. The observer then collects it, which records the stop. A push or a change of the
      pull request that was already allowed may complete, as today; its text cannot contain the finding.
    - This covers planning threads too: a weakness of existing code found while planning closes their ledger with a
      `security` blocker. A finding of the independence reviewer or of the reviewer of step 7 is recorded with
      `security-stop` at once, and its text goes into no answer, reason or report line.
    - A dispatch without a receipt has not started and does not refuse. A damaged or foreign receipt or ledger refuses
      with a code of its own: `rollback`, then "Reading the thread"; when its end cannot be proven, "Stop the pass".
    - The existing stop already goes through all open dispatches. Its text is checked for several threads: interrupt
      all of them first, then prove their ends one after another.
    - The record keeps the first finding today. Findings of further threads, or of the observer's own reviewers, that show up after it are
      stored in a field of their own, which `security-stop` fills as well. The final message, the question whether the affected code is already in the draft,
      and the text of a new start after a security stop go through all of them.
11. **End, pause and restart with several threads.**
    - `final-check`, `paused` and `end` come only when no thread runs.
    - "Stop the pass", for example with an unreachable forge: leave running threads alone, stop their waiters so that
      no wake continues the stopped run, and name the threads. The next start collects them.
    - The pull request was merged or closed: interrupt the running threads with the neutral reason of the security stop
      and collect them before `close`.
    - A takeover needs only the end of the old observer itself. However many package threads still work, they stay, and the
      new observer starts one waiter for each. When the concept file was changed and approved again, all threads must have
      ended first, as today.
    - A takeover and a new start handle each open dispatch on its own, as the text already says. A thread that still
      works does not prevent the others from being collected or the next package from starting.
12. **Report** (`concept-integration-core.mjs`, after package 7). A package that was implemented beside others gets one
    line with their numbers and the reason per pair, and a package that was sent back after a missed overlap one that
    says so. When the report is shortened, the reasons go in the same stage as the notes, the numbers stay. When a
    reason has a content finding, only the reason is left out.
13. **Update overview, documentation,** ADRs and glossary as listed under Affected files.
14. **Make the two real runs** (Validation plan) and record them.

### State management

- The run record stays the only state, and only the observer writes it. Package threads know nothing of each other.
- A package has the same states as today. "Waits for another package" is derived and never stored.
- The integration checkout is used by one step at a time. While a check runs in it in the background, nothing else
  touches it.

### Glossary terms

- **Independence check:** the comparison that decides whether two work packages of a concept run may be implemented at
  the same time. Avoid: plan overlap, which is the advisory across plans of a repository.

### Edge cases

- **A concept without independent packages:** the run behaves as today, without a reviewer.
- **All packages change the same file,** for example an index: they run one after another.
- **Three packages affect each other in a chain** (1 and 2, 2 and 3, not 1 and 3): 1 and 3 run together, 2 waits for
  both. Package 2 waits for 3 because 3 has already started.
- **The lower package is blocked or paused while a higher one waits for it:** the higher one goes on. When the lower
  one runs again after a new start, it is compared like every other.
- **A package is rejected after another waited for it:** nothing of it is on the branch, so no check against a new
  state is needed.
- **The user pushes to the PR branch while threads run:** `sync` takes the commits over as today. Running
  implementations are merged later; a conflict leads to rework.
- **A changed decision through `iterate` while the run is paused** (package 7): its commits are such a push.
- **A thread changes files its plan does not name:** the comparison of later packages uses the files really changed.
  For threads that already run, the merge and its validation are the only protection.
- **A usage limit stops all threads at once:** each is collected as lost after its end is proven, with the existing
  limit of three dispatches per package and stage. The next start resets it.
- **Two threads need the full suite at the same time:** the project's own capacity rules order them, as for any two
  sessions.
- **A new version reads a run opened by an older one:** packages that are already planned have no stored state of their
  plan; the commit of their last plan dispatch is used.

### New required dependencies

None.

## Acceptance criteria

- [ ] The completion report names the merged state of package 7, confirms that `17ce2ab9` is contained, and names every
      step of this plan that was adapted.
- [ ] With three independent ready packages `run-next` leads to three running planning threads before it returns
      `wait`, and to three running implementations after independent answers.
- [ ] Never more than three threads run, and no planning starts while three packages are between planning and `done`.
      `package-dispatch` refuses both.
- [ ] `package-dispatch` refuses an implementation while an answer it needs is missing or outdated, or while the
      package has to wait under step 4. It accepts the lower of two planned packages that affect each other.
- [ ] A finished implementation that changed a file its plan does not name turns an earlier `independent` answer into
      `affected` for a package that has not started.
- [ ] A shared file, directory, pattern, requirement ID or capability leads to `affected` without a reviewer, also when
      one plan names the file in short form or both change different requirements of one capability. A plan without a
      readable table, or with a capability that cannot be found, leads to `unclear`.
- [ ] A reviewer without a valid answer after one retry leads to `unclear`.
- [ ] Two planned packages that affect each other are implemented one after another, the lower number first.
- [ ] A package that waited is checked against the new state before its implementation, and `revise` leads to a new
      plan with a new observer approval.
- [ ] A plan whose requirement changes became outdated by a package delivered meanwhile is planned again, not blocked,
      also when its own planning thread or its first approval finds it. This does not use up the one repetition.
- [ ] A package whose thread runs while another one lands a requirement, glossary or architecture change is not blocked by
      that change.
- [ ] A package planned on top of a delivered one is not compared with it.
- [ ] With two packages marked "alone", and with a lower planned package affected by one, the run goes on. No run ends
      while a package is planned without a recorded reason.
- [ ] Two packages implemented at the same time both land on the integration branch; the second by a merge commit that
      is pushed only after its complete validation.
- [ ] A missed overlap, by conflict, by red validation or by one of the four named requirement codes, leaves the
      remote branch unchanged and leads to one more implementation that runs alone. A failure without a package delivered
      since the implementation started is not called a missed overlap. A second failure blocks the package.
- [ ] A plan thread starts at its recorded commit also when the integration branch was pushed after the dispatch.
- [ ] A validation of the observer that runs in the background is not disturbed by a thread that ends meanwhile.
- [ ] A preparing step of the observer's validation refused for capacity is handled like a refused validation.
- [ ] An integration without capacity is tried again after another thread of the run ended, without a start by the
      user. Without a running thread the run pauses as before.
- [ ] Once a security finding is recorded in any thread, collected or not, no further push and no further change of the
      pull request is allowed, and all threads are stopped. The same two steps refuse while a ledger of a started thread cannot be read. The final message names every local report, and no public text mentions a finding.
- [ ] A weakness of existing code found by a planning thread, or by the check of a waiting plan, stops all other threads
      like any other security finding, and no plan is recorded or counted as `valid`.
- [ ] A takeover succeeds while several package threads work once the old observer has ended, and is refused while the old
      observer itself works.
- [ ] A new start and a takeover with several open dispatches repeat no finished work and start no second thread for a
      package whose thread may still work.
- [ ] The report names which packages were implemented at the same time, the reason per pair, and every missed overlap.
- [ ] `overview` shows all running packages of a run.
- [ ] Records written before this change still read, and a concept with a chain of dependent packages runs through the
      same states and pushes as before.
- [ ] GitHub and Gitea are both covered by tests with a simulated forge.
- [ ] On Claude and on Codex, a real run implements two independent packages at the same time and a third one only
      after the package that affects it was delivered, and ends in one draft PR whose report says so.

## Validation plan

- **Comparison:** unit tests with literal paths, short names, directories, patterns, renamed files, unreadable entries, a missing
  table, requirement changes of each kind, shared capabilities, and German and English plans.
- **Next step:** table-driven tests over package states, answers and limits, among them the chain of three, a lower
  package that becomes ready later, blocked and paused partners, a partner without test capacity, a changed implementation
  head, the mark "alone", and a conflict of the delivery base
  while threads run. One test walks through random sequences of results and shows that a run always ends, never
  exceeds a limit and never ends with a planned package it does not name.
- **Integration:** real temporary repositories with a bare remote: two parallel branches, a textual conflict, a merge
  that is clean but fails its validation, a requirement change that became outdated during planning, before the approval and before the push, a requirement
  change that lands while another package is being implemented, a push between dispatch and start
  of a plan thread, missing capacity with and without running threads.
- **End to end:** `concept-run-end-to-end` gets a harness with several open threads that end in any order. It includes a
  missed overlap, a crash after each new write, a takeover with three open dispatches whose threads still work, a security finding in one
  thread while another is being pushed, one of a planning thread and one of the check of a waiting plan
  while another package is implemented.
- **Weakness question:** the operation that records `valid` refuses a missing `existingWeakness` and every value but `none`.
- **Instructions:** contract tests that a preparing step refused for capacity, setup included, leads to the waiting mark, that every action has exactly one row, that the new fragment is loaded only for its
  two actions, and what is allowed during a background validation.
- **Complete check** in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, after
  `pnpm test:preflight` in the same environment. `pnpm eval all verify` lists outdated eval evidence, which the
  completion report names.
- **Real threads,** following [`t3-acceptance-runs.md`](../developer-guide/t3-acceptance-runs.md), in the disposable
  GitHub repository of package 6 with its base branch `ef-wp6-acceptance-base` and a new T3 project, once with Claude and once with Codex. The concept has three packages without
  dependencies: 1 and 2 are independent, 3 changes a file of package 1. Recorded are the start and end of every thread,
  the answers of the check, whether each waiter woke the observer, the commits and the report. The maintainer gives the
  run approvals and opens the Codex observer. A run that cannot be made leaves its criterion open; no unit test
  replaces it.

## Assumptions and open points

- The concept proposes three packages as the limit. It is a constant, because nobody has asked for a setting. The real
  runs of package 9 can show whether it fits.
- T3 Code wakes the observer for each of several background commands. Package 1 confirmed several launches at once on
  both providers, but not several waiters of one observer. The real run on each provider proves it; the action
  `collect` makes a missing wake a delay, not a loss, as long as one waiter still wakes the observer.
- `rev-list` in an implementing thread still shows exactly its plan commit when the integration branch moves on. Step 1
  looks for further comparisons of `build`, `fix`, `refactor` and `docs` with the moving branch besides those named in
  step 8; each one found gets the same rule.
- While the observer validates a merge in the background, no new thread starts. This costs time in projects with long
  suites, and a second checkout would avoid it. It is left out until a real run shows the need.
- Three threads can run into missing test capacity more often than one. A thread in a hold keeps its slot, so the run can
  get as slow as a sequential one, but not wrong. The hold for a step refused before the gate was proven only on Codex;
  if the real run on Claude meets one, it is recorded.
- **For package 9:** the acceptance with two independent, one dependent and one blocked package, on GitHub and Gitea,
  over several hours.
- **For package 10:** a host without threads works on one package at a time. The limit then has to depend on the host.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    1 |

### Findings

Review of the revision of 2026-12-30 against `17ce2ab9`, limited to the three corrections of package 6 and what they
touch. All findings are worked in; none needed a decision. The approval view is unchanged.

- **Security, Important:** nothing enforced the question about an existing weakness when a waiting plan is checked again.
  The recording operation now does.
- **Security, Important:** a weakness seen by the independence reviewer could only land in a reason that is published. It
  now has a field of its own, and nothing of such an answer is stored.
- **Error cases, Important:** a setup refused for capacity would have stopped the run. It now leads to the waiting mark.
- **Maintainability, Important:** `concept-plan-check` and its test, which counts the call sites, were missing from the
  affected files.
- **Error cases, Note:** a later finding of the observer's own reviewer would have been lost.
- **Testability, Note:** two new criteria had no test.
- **Maintainability, Note:** two statements about the report code were imprecise.

### Review history (2026-12-29, plan-review)

Result at that time: Approved

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    2 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

Deep review of 2026-12-29 against `e9fc7e7b`. All findings are worked in; none needed a decision.

- **Error cases, Important:** a package could be blocked by a requirement change another package landed, because its
  thread compares with the moving branch. It now compares with the commit it started from.
- **Error cases, Important:** a plan made outdated while still being written would have been blocked. It is planned again.
- **Architecture, Important:** the inputs of the comparison could not show every shared capability or short name. It now
  gets the spec index and the tracked paths, and what cannot be resolved is `unclear`.
- **Error cases, Note:** a wrong `valid` would have used up the one repetition. The requirement check now runs before the
  reviewer.
- **Error cases, Note:** nothing recorded which threads ran when a validation started. `integrate` now does.
- **Scope, Note:** the approval view promised a stricter limit than the rules enforce.
- **Scope, Note:** step 1 let the user go on without package 7. It now ends.
- **Security, Note:** the criterion on security findings demanded more than separate commands can guarantee. It is now
  tied to the last check before each step.
- **Maintainability, Note:** a resolved conflict of the delivery base still allows integrations. The order now says so.

### Review history (2026-12-29, plan)

Result at that time: Approved

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        1 |         6 |    4 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         2 |    4 |

The counts cover the gap analysis and the review of 2026-12-29 against `e9fc7e7b`. All findings are worked in.

- **Error cases, Critical:** two packages marked "alone", or one of them and a lower affected package, could block each
  other. The lowest marked package now goes first, and a run cannot end with a planned package it does not name.
- **Error cases, Important:** the lower of two affected planned packages could have been refused as well. One rule now
  serves the next step and the dispatch.
- **Error cases, Important:** a plan made outdated by a package delivered meanwhile would have been blocked at its first
  approval. It is now planned again.
- **Error cases, Important:** finished packages waiting for test capacity were left out of the comparison.
- **Error cases, Important:** an `independent` answer stayed valid although the finished implementation had changed
  further files. The answer now also names the implementation heads.
- **Error cases, Important:** the start branch of a plan thread could not be found again after a lost launch answer.
- **Architecture, Important:** a missed overlap was attributed to packages the implementation already knew. The base
  commit of the last implementation now decides.
- **Scope, Important:** the table of overlaps with package 7 lacked the lists of scripts and tests and two guides.
- **Security, Important:** the push had no rule for a ledger that cannot be read. It now refuses.
- **Testability, Important:** the criterion of the real run demanded an order the rules do not guarantee.
- **Maintainability, Important:** the requirement codes that lead to rework were not named, and the approval view lacked
  the repeated integration and the refused publication check.
- **Correctness of the comparison, Important (counted under Error cases):** file names in short form would have escaped
  the comparison.
- **Notes:** ordinary rework after a person's push, an overtaken package, a repeated plan name, a late capacity mark,
  several security findings, a sentence the report did not cover, and three details of the approval view.

## Open points

- No open points.

## Build completion

**Result:** a concept run plans and implements up to three packages at the same time when a check found them
independent. Packages that affect each other run one after another, a waiting plan is checked again after each
delivery, and a missed overlap sends the package back once to run alone. All acceptance criteria are met, including
the real runs on Claude and on Codex.

**State of package 7 before the implementation:** pull request 1126 was merged into the integration branch on 2026-12-30 as
`6fe6deca`. This branch contains it through a merge commit, and it contains `17ce2ab9`. The merge follows the
precedent of package 7; the general rule would have continued the plan branch without one.

**Architecture decisions:** as planned. `src/scripts/concept-independence-core.mjs` compares two packages,
`src/scripts/concept-run-core.mjs` owns limits, order and answers, and `src/scripts/concept-integration-core.mjs` owns start
branches, the push refusal after a security finding and the report. The observer follows
`src/shared/autopilot-concept-parallel.md` for the two checks.

**Adapted steps:**

- **Step 4 and approval view point 3:** in a chain of three planned packages, 3 waits for a lower planned 2 even when
  only 2 waits for 1. This keeps the rule "the lower number first" free of exceptions.
- **Steps 8 and 10:** the start branch of a planning thread is a local branch made by `plan-start-branch`. It is removed by the
  next call that opens, releases or commits a plan, and stays when it is checked out or was moved.
- **Weakness question:** it comes from `existing-weakness-question.md`, not from `concept-plan-check`.
- **Report:** reasons pass the content scan when the report is rendered, not in a step of their own. Reasons the helper
  finds itself are general sentences in the report language and do not name the shared files.
- **Package 7:** its refusals about `revises` and follow-up plans still stop the pass and are no missed overlap.
- **Moving branch:** besides the two planned comparisons, `capability-specs canonical` also reads the commit the package
  started from.
- **Answers:** the additional source `integration` marks a pair whose joined state failed without an earlier answer, and
  `parallelReason` keeps the reason parallel work relied on.
- **Files:** `build-lib.mjs`, `subagent-progress-coverage.md`, `tools-understand.md` and `AGENTS.md` changed too, and the
  tests stand in files of their own.

**Added by the review:**

- A new start on a merged or closed pull request ends an open run and its threads.
- A worker of the observer that was lost gives no result and costs a package no repetition.
- An approval from before the last planning of a package no longer counts, also when the new plan has the same text.

**Known limits:**

- Between the last check of the ledgers and `git push` a finding can still arrive; the plan accepts this gap.
- The behavior after a lost worker is covered by contract tests of the instructions only.
- `run-next` and the push check of Gitea run against a simulated forge.

**Validation:**

- The complete suite passed locally before the review corrections: 10,518 tests, 10,499 passed, 19 skipped, none
  failed. It ran in the form CI uses, as one shard with four parallel test files.
- After the corrections the format check, the build, `pnpm test:distribution` and 1,108 tests in 23 affected files passed. One
  sentence of the observer instructions changed after that; the build and 41 contract tests passed on it.
- `pnpm agent:check` needs `--threads=4` in the container, which otherwise runs out of memory.

**Real runs:** 2026-12-30, build of `f5872781`, in a disposable GitHub repository. Both ran packages 1 and 2 at the same
time, implemented 3 after 1 was delivered and ended in one draft pull request whose report says so, on Claude after 26
and on Codex after 23 minutes. Details and limits are in `docs/developer-guide/t3-unattended-run-acceptance.md`.

**Eval evidence:** `pnpm eval all verify` reported no integrity error. The evidence of merge-gate, iterate, next-steps and
focus is outdated. Nothing was recorded again; that is a separate decision.

## Review findings

**Date:** 2026-12-30
**Reviewer:** two independent `nodejs-reviewer` runs, two full passes over the corrections and one narrow re-check

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    24 |
| Open / Not implemented |     0 |

By severity: 0 Critical, 6 Important, 18 Note.
