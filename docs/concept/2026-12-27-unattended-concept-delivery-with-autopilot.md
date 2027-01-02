# Unattended concept delivery with autopilot

**Concept status:** Elaborated
**Source:** effective-flow concept

## Approval view

- **Outcome.** `autopilot <concept-file>` takes one elaborated, person-approved concept to one draft
  PR without asking a question. Every work package gets its own plan, a deep plan review, an
  implementation with the normal reviews, and at least one commit.
- **Order.** A package is planned after the packages it depends on, so its plan builds on the real
  code. Packages run in parallel only when neither their plans nor their code affect each other.
- **Observer thread.** On T3 Code the starting thread becomes the observer. It holds the concept and
  the run's knowledge, starts a planning and an implementation thread per package, and implements
  nothing itself. A run record on disk, not the thread, is the source of truth.
- **Decisions.** The highest score wins, and scores favor the smallest change that meets the
  concept. Scope grows only when nothing within the concept works; each extension is named.
- **Approval.** The person approves the whole concept file before the run and accepts the result on
  the draft PR. In between, the observer approves each plan after the deep review and a check
  against the concept, recorded under its own name.
- **Starting is consent** to start the threads and to publish the concept, all plans and the report
  to everyone who can read the repository. Each push can start the project's CI.
- **Draft PR first.** Under unclear consent the run takes the best-scored way, marks it "needs your
  decision" and continues. It triggers no costs, data transfers or deletions the concept does not
  name.
- **Blockers.** A package that cannot be completed, and all that depend on it, are left out and
  reported. A security finding that must stay private stops the whole run.
- **New start.** The same command continues in the same draft PR with the unfinished packages.
- **Report.** It lists each package with a short plan summary, all decisions with ID and score,
  observer approvals, extensions and blockers. The user can revise decisions in further commits.
- **Limits.** Never ready for review, never merged. No hidden mode, one machine. T3 Code needs
  `full-access`, so threads work without permission prompts, and with Codex a starting thread that
  the user opened. On Gitea, a PR that changes requirements ends in a manual merge without a
  verified check.
- **Hosts.** T3 Code first, with Claude and Codex. Others follow, one package after another.
- **Risks.** A large PR, early errors that later packages build on, usage limits, parallel packages
  that affect each other unnoticed, and a run that stands still after a provider failure until the
  user starts it again.
- **Expected checks.** A T3 probe, unit tests for run state, order, approvals and combined
  requirement changes, and acceptance runs on Claude and Codex covering GitHub and Gitea.

## Problem and motivation

Effective Flow can take one approved plan to a draft PR without questions. A concept has many work
packages, though, and between them the maintainer still starts `plan`, answers its questions,
approves the plan, starts `apply` or `autopilot`, waits, and repeats this for the next package.

The maintainer already does the thinking up front: the concept goes through as many deep reviews as
it takes until nothing is open. After that, most questions in the chain ask for a choice the
recommendation already answers. The maintainer wants to give the approved concept away, come back to
one draft PR, see what was decided and why, and correct individual decisions there.

This moves human judgment to two places: the concept before the run and the draft PR after it. It
suits concepts whose result can be judged as a whole. It does not suit work where a person must
agree to each plan before code exists.

**Success measure (proposal).** The acceptance run asks no question between the start and the final
message, the maintainer changes at most one in ten listed decisions, and every blocked package has a
cause in the test concept or a real external need.

### Verified context

Checked against `develop` at `f6d1d0da` on 2026-12-27.

- `autopilot` (`src/tools/autopilot.md`) accepts exactly one issue, plan file or plan PR. It scores
  every question, records decisions in a run ledger and ends in a draft PR. Its guardrails are in
  `docs/adr/automation-tool-category.md`: draft only, no merge, no push on a public security
  blocker.
- It implements a plan only while a person's intent approval of that plan verifies
  (`docs/adr/human-intent-approval.md`). Concept approval exists as a local receipt whose digest
  covers only the concept's approval view, not its body or roadmap.
- Under scored mode (`src/shared/scored-decisions.md`) the highest score wins, a tie gets one
  re-score, and a winner at 2 or lower is a blocker. At most 20 decisions are scored per run.
  Decisions with a lead of 4 or more are only counted in the PR, not listed.
- Unattended `plan` (`src/shared/unattended-planning.md`) requires an issue. A work package cannot
  be its source today.
- Package dependencies in a concept are machine-readable, and a plan started from a handoff names
  its concept package in its header (`src/shared/concept-contract.md`,
  `src/shared/plan-concept-package.md`, `src/scripts/concept-facts-core.mjs`). The lookup that
  writes this header runs only in interactive `plan`.
- `Commit: caller-owned` (`src/shared/caller-owned-commit.md`) already lets a workflow implement in
  a given checkout while its caller commits. The default remains one PR per plan or issue.
- Requirement deltas in a plan are bound to the requirement's hash on the plan's base branch
  (`src/shared/requirement-deltas.md`). A requirement added by an earlier package does not exist on
  `develop` until the PR is merged. Applying such deltas, pushing through `iterate` and the merge
  check each require a verified approval of the plan by a person.
- The merge check rejects a requirement that two plans of one PR change, and compares every change
  directly with the merge target (`src/scripts/requirement-deltas-merge-core.mjs`). A squash merge
  accepts only a local approval receipt per plan, no comment. On Gitea there is no verified merge
  route for such changes.
- An unattended session may not hand a long test suite to the background
  (`docs/adr/top-level-gate-runs.md`), and a suite that does not fit into the foreground limit
  counts as not executed (`src/shared/full-suite-limits.md`).
- `iterate` stops when another worktree holds the PR's branch (`src/tools/iterate.md`).
- A new required dependency needs an explicit user decision or a cited binding constraint.
  Unattended and scored runs never accept one on their own
  (`src/shared/new-required-dependency.md`).
- The plan overlap check (`src/shared/plan-overlap.md`) compares requirement IDs and capabilities,
  not the files or interfaces two plans touch. Every plan lists its affected files.
- T3 Code 0.1.18 launches threads and returns structured results
  (`docs/developer-guide/t3-thread-launch-acceptance.md`). Launches were tested only in
  `full-access`. Work package 1 probed the rest on 2026-12-27 and 2026-12-28
  (`docs/developer-guide/t3-unattended-run-acceptance.md`):
  - **Wake by the host:** it comes once per launched thread. On Claude it always came after the real
    end. On Codex it came seconds after the launch whenever the thread waited for a background
    command (12 of 12), and at the right time after delegated work. The Codex threads themselves
    resumed after their background command and finished.
  - **Waiter:** a time-limited background command of the observer that looks for the launched
    thread's commit. It worked in every judged case on both providers, over six cycles of about 20
    minutes each.
  - **Launches without a question:** they worked on Claude and in a Codex thread the user had opened,
    also several at once. A Codex observer that an agent had launched declined to launch threads
    until the user asked it directly (one observation).
  - **Refused tasks:** 6 of 29 launched Codex threads declined their task because it came from an
    agent. The first repeat ran each time. No Claude thread declined.
  - **Status:** `completed` also stands for a refused, stopped or still waiting thread.
  - **Stopping:** `stop: true` ended background work on both providers. In three of three cases,
    settling or archiving a Codex thread also ended its running background command.
  - **Provider failure:** a failed provider turn used up the wake, and the run stood still until the
    user sent a message.
  - **Draft PR:** `pull_request_create` with `head` published a branch from another worktree on GitHub
    and Gitea, as long as the calling thread belonged to the repository's T3 project.
- A `delegate_task` child may only be a worker without its own sub-agents
  (`src/shared/t3-delegation-transport.md`). A whole workflow such as `build` therefore needs a
  top-level thread. T3 Code starts one only when the user asks for it, and an unattended run could
  not consent so far (`docs/adr/t3-publication-thread.md`).
- `docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md` rejects a
  coordinator thread that holds state and multi-package PRs, and keeps the developer's approval of
  each plan. Its packages 0 and 1 are done.

## Target users and use cases

- **Solo maintainer with a finished concept (primary):**
  - starts one run in the evening and finds one draft PR with all packages in the morning;
  - reads the report, picks a decision they disagree with and has it changed in further commits.
- **Same maintainer after an interruption** such as a usage limit, a restart or a compacted
  conversation: starts the same command again, and the run continues with the first unfinished
  package.
- **Maintainer who reviews a partial result:** sees which packages are missing and why, fixes the
  cause and starts the run again, which completes the missing packages in the same draft PR.

## Solution sketch

### Course of a run

1. **Check the concept.** The run starts only when the concept is `Elaborated`, has no open points,
   is approved by a person, and has packages with exact, acyclic dependencies. On T3 Code the
   starting thread must also run in `full-access`, the only tested mode, and belong to the
   repository's T3 project. With Codex the user must have opened that thread themselves. Otherwise
   the run stops before it writes anything and names what is missing.
2. **Open the run.** It fixes the concept's exact content for the whole run and sets up one
   integration branch from the delivery base. When that base does not hold the approved concept
   file, the unchanged file becomes the first commit of the integration branch.
3. **Work through the packages.** A package is ready when all packages it depends on are done. For
   each ready package:
   - a **planning thread** writes the plan against the current integration branch and the knowledge
     from earlier packages, then runs the deep plan review;
   - the observer has the plan **checked against the concept** and approves it (see "Approvals");
   - an **implementation thread** runs the plan's recommended workflow in a worktree of its own,
     with that workflow's validation and reviews, and ends in at least one commit;
   - the observer brings the result onto the integration branch, pushes it, and opens the draft PR
     after the first package or updates it after later ones.
4. **Check the whole.** After the last package, a read-only check compares the integration branch
   with the "Done when" statement of every package. Gaps go into the report; the check changes
   nothing.
5. **Report** in the draft PR and in the final message.

Because a plan is written only after the packages it depends on are done, later plans need no
rewriting: they are planned against what those packages really built. If an earlier package makes a
later one unnecessary, its plan step records that, and the package closes with a short documented
result.

### Packages in parallel

Several ready packages are planned at the same time. Their implementation runs at the same time only
when the finished plans do not affect each other. A read-only reviewer compares them pair by pair:
shared files, shared requirements, and interfaces, data or behavior that one plan changes and
another uses. When the answer is unclear, the packages run one after another.

- **Affected pair:** the package with the lower number goes first. The other plan is checked against
  the new state afterwards and revised where needed.
- **Joining the results:** the observer adds finished packages to the integration branch one at a
  time, directly or, when another package landed first, with a merge commit. Pushed commits are
  never rewritten. After such a merge a worker validates the combined state. A conflict or a failure
  there means the check missed something: the package is reworked on the new state and the report
  says so.
- **Limit:** the proposal is at most three packages at once, the default planned for `coordinate`.

### Observer thread and run record

The observer is the thread in which the user starts the run. It knows the concept, decides which
package comes next, approves plans, hands over the relevant knowledge and collects results. It reads
no diffs and writes no product code, so its context stays small over a long run.

The thread is not where the state lives. The run record holds the concept's fixed content, the state
of each package, the threads and commits that belong to it, all decisions and approvals, and the
**knowledge notes**: deviations from the plan, new or changed interfaces, and hints for later
packages. After every wake or restart the observer reads the record first. The record lies in the
main checkout's private runtime directory. Only the observer writes it; the other threads return
their results to the observer. This keeps the user's idea of a knowledge thread without the weakness
for which the `coordinate` concept rejected one.

Planning and implementation use separate threads. Each starts with an empty context, and the
reviewed plan on disk is the handover between them.

### Scope and decisions

- **Highest score wins,** as in autopilot today. The scoring instructions gain one rule for concept
  runs: an option that meets the concept with a smaller change scores higher, and a tie goes to the
  smaller option.
- **The concept is the boundary.** A separate read-only reviewer compares each plan with its
  package, the concept's scope and its non-goals, and reports what goes further. The planning thread
  reduces such a plan once, and the reviewer checks it again.
- **Extension only when unavoidable.** The observer accepts a plan that goes beyond the concept only
  when the reviewer confirms that no option inside it works. The observer records the extension with
  its reason, and the report shows it prominently.
- **A clear no stays a no.** The run never contradicts a non-goal of the concept. If a package
  cannot be done without that, it is blocked.

### Approvals

- **The concept** is approved by the person before the run. For a concept run this approval covers
  the whole file, work packages included, so any later change to the file needs a new approval.
  Whatever the concept names counts as approved, new required dependencies included.
- **Each plan** is approved by the observer when the deep plan review ended without open points and
  the reviewer found the plan within the concept, or its extension unavoidable. The approval names
  the observer, the plan's content and the reason, holds only for this run, and is part of the
  report. It is never written as the person's approval.
- **Unclear consent** does not stop the run. When a step would normally need the user's agreement
  and the concept says nothing about it, for example a new dependency without a workable
  alternative, the run takes the best-scored way, marks it "needs your decision" and continues.
- **No effects outside the repository:** the run may write code that would transfer data, cause
  costs or delete data, and marks it. It never starts such code unless the concept names the effect;
  validation and CI count as starting it. It changes CI, deployment or release configuration only
  when the concept names that. An unnamed new dependency may come only from the project's existing
  registry, with a fixed version and without install scripts. Where this is impossible, the package
  is blocked.
- **Publication:** starting the run is the consent to publish its concept, plans and report. Each of
  these passes the existing content check before a push. A finding in the concept stops the run, a
  finding in a plan blocks that package, and a finding in the report leaves out that text and names
  the omission.
- **Final acceptance** is the person's review of the draft PR. Afterwards the person confirms once,
  in an interactive session on the same machine, that the plans with requirement changes are
  accepted. This writes one approval per such plan for the exact state of the PR, and the merge
  check accepts it. Later commits need a new confirmation.

### Blockers

A package is blocked when its validation stays red after the allowed repairs, when no option is
acceptable, or when it needs something only a person can provide. A package whose required test
suite did not run does not count as done. Waiting for free test capacity is a pause, not a blocker.
A blocked package leaves no unfinished code on the integration branch; its worktree stays for
inspection. All packages that depend on it are skipped, the others continue.

A security finding that may not become public ends the whole run at once. This includes every
remaining finding that is security-relevant or unclear in that respect. The observer stops all
running threads and keeps their worktrees; nothing further is pushed. The final message names only
the local report location and says whether the affected code is already in the draft PR. A draft PR
that already exists keeps the report of the last delivered package; in a public repository only the
final message says that the run stopped.

When no package succeeds but plans exist, the draft PR contains those plans and the report. Only a
security stop, or a run without a single plan, ends without a draft PR.

### New start after a partial result

The same command continues the earlier run in the same draft PR. Finished packages are not repeated,
and commits the user added in the meantime, for example through `iterate`, stay and count as the
current state. Open, blocked and skipped packages run again.

When the concept has changed, the person approves the new file first. The changed content then
applies only to packages that are not finished. If the change concerns a finished package, the run
leaves that package as it is and names the difference in the report. When the draft PR was merged or
closed, the run does not continue it: it stops and says so.

Only one observer can be active per concept. A new start first reads every recorded thread, takes
over finished results and leaves running threads alone. It hands out a package again only when its
old thread has demonstrably ended. Before each integration the observer fetches the PR branch and
merges commits added in the meantime, never overwriting them.

### Report and later changes

The report starts with everything marked "needs your decision". It then shows, per package: a two-
or three-sentence plan summary, state, commits, the observer's approval with its reason, every
scored decision with its ID, chosen option, score and strongest alternative, scope extensions,
deviations and blockers. It also names which packages ran in parallel and why that was considered
safe. Unlike today's autopilot PR, it also lists clear decisions instead of only counting them. When
the PR text would become too long, marked points, blockers and extensions stay complete, while clear
decisions shrink to ID, choice and score. Their reasons then stand in the archived plan.

Decision IDs are unique within a concept run and stand in the archived plan as well as in the PR. To
change a decision, the user names its ID in the existing `iterate` tool, which adds commits to the
draft PR. The report also names later packages that build on a decision, as far as the knowledge
notes show it. A changed decision that affects a recorded requirement needs a revised plan; the work
package for `iterate` decides how the tool gets there.

## Scope

### In scope (first version)

- A concept file as a new source of `autopilot`.
- Planning a work package without an issue and without questions, with the deep plan review.
- Parallel planning, and parallel implementation of packages that do not affect each other.
- Plan approval by the observer, documented and limited to one run, with the check against the
  concept.
- Continuing under unclear consent, with every such point marked in the report.
- One integration branch and one draft PR, with at least one commit per completed package.
- An observer thread and separate planning and implementation threads on T3 Code, for Claude and
  Codex.
- A run record with package states and knowledge notes, and resuming with the same command.
- Skipping blocked packages and their dependents.
- The full decision report with IDs that `iterate` understands.
- GitHub and Gitea.
- Claude Code and Codex without T3 Code as the last package, one package after another in one
  session.

### Non-goals

- **Parallel packages that affect each other:** they run one after another.
- **Marking the PR ready or merging it:** the draft is the point where the person decides.
- **Elaborating the concept:** an unfinished concept stops the run. The run never edits the concept.
- **One PR per package or stacked PRs:** the goal is one place for review.
- **Asking during a run:** unclear points are decided, marked and left to the final acceptance.
- **Passing off observer approvals as the person's:** they are always recorded under their own name.
- **Reworking earlier packages on its own:** the run reports a problem in an earlier package unless
  the current package cannot be completed without the fix.
- **Hidden mode:** its rules keep the decision record out of the PR, which removes the report.
- **Scheduled starts:** a person starts every run.
- **Continuing on another machine:** the concept approval and the run record are local.
- **Replacing `coordinate`, `plan`, `apply` or the implementing workflows:** the run orders them and
  keeps their checks.

## Technical direction

- **Platform:** unchanged. Skill Markdown under `src/` plus dependency-free Node.js helpers, shipped
  in the one portable build.
- **Entry point:** `autopilot` with a concept file. **Decided** (maintainer, 2026-12-27).
- **Second entry point to the same planning and implementation rules:**
  - Runtime: on T3 Code, top-level threads started by the observer; elsewhere the starting session.
    **Decided** (maintainer, 2026-12-27).
  - Call path: launched threads enter through `autopilot` with a line that names run and package. A
    helper checks it against the run record; without a match it authorizes nothing. **Decided**
    (maintainer, 2026-12-27).
  - Owning component: one parent run record, written only by the observer, and below it an ordinary
    autopilot ledger per package, with that ledger's existing limit of 20 decisions. **Decided**
    (maintainer, 2026-12-27).
- **Branches:** each package works in a worktree of its own and completes as a branch, without a PR.
  Only the observer changes the integration branch, in a worktree owned by the run, and releases
  that worktree at the end so `iterate` can use the branch. It pushes before dependent packages are
  planned; their plans name the integration branch as their base, so existing checks read the real
  state.
- **PR creation:** on T3 Code the observer calls `pull_request_create` with the integration branch as
  `head` and later `pull_request_update`, on GitHub and Gitea. The provider helper is the fallback.
- **Requirement changes:** the check combines all plans of one PR in an order stored in tracked
  files and compares the net result with the merge target. **Decided** (maintainer, 2026-12-27).
- **Independence check:** built on the existing overlap check for requirements, extended by affected
  files and a reviewer's judgment on interfaces and behavior.
- **Waiting:** a wake is only a hint. A thread counts as finished only when its structured result
  exists and Git holds the commit. If the result is missing, the observer checks whether the thread
  still has work running and waits for its output. A message from a thread carries no authority.
- **Noticing the end of a thread:** every launch gets a waiter with a time limit that suits the work.
  On Codex it is the only reliable signal; on Claude it backs up the host's wake. When the limit
  passes, the observer reads the thread and starts a new waiter if work is still running. The probe
  used a commit as the marker; what marks the end of a thread without a commit is settled in work
  package 5.
- **Refused tasks:** the launch message names the user's request. The observer repeats a launch only
  when the thread's last message declines the task and neither a background command nor delegated
  work of that thread is still running.
- **Tidying threads:** the observer settles or archives a thread only after its end is proven.
- **Long tests:** threads of a concept run may wait for long test suites in the background, which
  today is reserved for interactive sessions. **Decided** (maintainer, 2026-12-27).
- **Base branch:** compared with the delivery base once at the end, with autopilot's existing single
  conflict attempt.

### Existing tools and what has to change

| Area                               | Today                                                                                                | Needed change                                                                                                                                                            |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `concept`, `review <concept>`      | the approval covers only the approval view                                                           | a separate run approval over the whole file; the existing approval and its users, such as `foundation`, stay unchanged                                                   |
| `autopilot`                        | one issue, plan or plan PR per run                                                                   | concept source, package loop, observer role, resume, blocked packages                                                                                                    |
| `plan`, `plan-review`              | unattended only for an issue                                                                         | a work package as unattended source, with the concept package header                                                                                                     |
| Plan approval                      | only a person approves a plan                                                                        | the observer approves plans within one concept run, as a separate kind of approval that `build` accepts; the final acceptance on the draft PR confirms them              |
| Scored decisions                   | highest score, 20 per run, clear ones hidden; unclear consent blocks                                 | smallest-change rule, budget per package, every decision recorded; unclear consent is marked and continues                                                               |
| `build`, `fix`, `refactor`, `docs` | own branch and PR per plan; `build` stops on material changes the plan does not name                 | complete as a branch for the observer; a material change within the concept updates the plan and gets a new observer approval, one outside it follows the extension rule |
| `apply`                            | routes a plan to its workflow                                                                        | none expected; the same routing is reused                                                                                                                                |
| `pr`                               | one draft with an appendix for one plan                                                              | an appendix for many packages, updated after each one                                                                                                                    |
| Requirement deltas                 | one change per requirement and PR, compared with the merge target, with a person's approval per plan | combining several plans in order; the observer's approval counts within the run and for `iterate` on its draft, the person's final confirmation counts at the merge      |
| `iterate`                          | turns review notes into commits                                                                      | understand decision IDs from the report                                                                                                                                  |
| Long test suites                   | background only for interactive sessions                                                             | also for threads of a concept run                                                                                                                                        |
| T3 thread launch                   | only after an interactive confirmation                                                               | starting a concept run counts as the user's request for its threads                                                                                                      |
| `overview`, `cleanup`              | know plans, runs and worktrees                                                                       | show a concept run; clean up its record and kept worktrees                                                                                                               |
| Plan overlap check                 | requirement IDs and capabilities, only a hint                                                        | affected files and interfaces, and a binding answer whether two packages may run in parallel                                                                             |
| New required dependencies          | explicit user decision only                                                                          | a dependency named in the approved concept counts as decided; an unnamed one without an alternative is marked and continues                                              |
| `coordinate` (planned)             | not built yet                                                                                        | none; package dependencies and the plan's link to its package are shared, and the independence check could be                                                            |

## Risks and open questions

- **One large PR:** many packages in one draft are hard to review. Commits and report are split by
  package, but the size remains. A squash merge also removes the per-package commits from the base
  branch.
- **Errors that build up:** a poor early decision shapes every later package, and correcting it
  later can affect several commits. The check against the concept limits scope, not quality.
- **Weaker human control:** code is written from plans no person has seen, and the observer approves
  work that its own run produced. This is a deliberate exception to the intent-approval decision.
  The separate reviewers, the marked points and the final acceptance limit it.
- **Many marked points:** continuing under unclear consent can produce a draft that the person
  rejects in large parts.
- **Hidden dependencies between parallel packages:** two plans can affect each other without sharing
  a file. The validation on the combined state catches only what tests cover.
- **Change to a merge safeguard:** combining requirement changes touches the check that protects the
  base branch. It gets its own package and must reject everything it rejects today outside a concept
  run.
- **Gitea:** a PR with requirement changes has no verified merge route there. The start check says
  so, and the merge is done by hand.
- **Confirmation on one machine:** the final confirmation is bound to the machine and the PR state.
- **No safety net on Codex:** the waiter is the only reliable signal there. If it is lost, for
  example through a host restart, the run stands still until the user starts it again.
- **Provider failure:** after a failed provider turn neither the host's wake nor the waiter continues
  the run. The user has to start it again.
- **Tidying by the user:** T3 Code lists a Codex thread that waits for a background command as
  `completed`. Settling or archiving it probably ends its work.
- **Limits of the T3 probe:** it used small commands over about two hours, on one host version.
  Whole nights, real test suites, usage limits, host restarts and compacted conversations are
  untested. Work package 9 has to cover a long run.
- **Full access:** launched threads were tested only without permission prompts. Such a run works
  unsupervised for hours.
- **Duration:** full test suites take up to an hour under load and share a small number of slots
  with all other work on the machine. The number of full runs per package drives the total time.
- **Unread code in CI:** every push can start CI with code no person has read, with the rights the
  project gives its CI.
- **Cost and usage limits:** two threads plus reviews per package add up, and parallel packages use
  up a limit faster. The first version has no cost limit; it only guarantees that a run can
  continue.
- **Concept changes:** a running run keeps the content it started with. After a new start with a
  changed concept, finished packages can differ from it; the report names this, but nothing corrects
  it.
- **Approval of the whole file:** even a corrected typo needs a new approval before the next start.
- **Packages that need a person:** acceptance runs or external access cannot be done unattended and
  become blockers. Marking them in the concept in advance would avoid wasted planning.
- **Single-session hosts:** without T3 Code all packages share one conversation. Whether it holds up
  over many packages depends on compaction and the run record.
- **ADR candidates:**
  - plan approval by the observer and final acceptance on the draft PR, amending
    `docs/adr/human-intent-approval.md` and `docs/adr/automation-tool-category.md` (it changes who
    authorizes implementation);
  - continuing under unclear consent without effects outside the repository (it changes when an
    unattended run stops);
  - an observer thread whose state lives in the run record, with one ledger per package (it defines
    the difference to `coordinate`);
  - combining the requirement changes of several plans in one PR, amending
    `docs/adr/merging-requirement-deltas-in-the-delivery-branch.md` (it changes a merge safeguard);
  - long test suites in the background for unattended concept runs, amending
    `docs/adr/top-level-gate-runs.md`;
  - creating the PR from the observer with an explicit `head`, reviewing
    `docs/adr/t3-publication-thread.md`, which assumes the T3 tool has no such parameter;
  - one integration branch and one PR for all packages of a concept (it departs from one PR per
    plan);
  - starting a concept run as the user's request for its threads (it extends who may open threads).

## Roadmap and work packages

The packages are delivered on the shared branch `effective-flow/concept-autopilot-integration`, and
every package plan names `origin/effective-flow/concept-autopilot-integration` as its base branch.
One final PR brings that branch into `develop`. Package 6 is the first usable version.

1. **Probe the T3 behavior.**
   - Goal: every T3 behavior the run relies on is confirmed or refuted before anything builds on it.
   - Scope: launching threads from a run that asks nothing; the wake of a Claude and a Codex thread
     that delegates several times or waits for a long test; a second way to wake the observer;
     several threads at once; creating a PR for a branch in another worktree on GitHub and Gitea.
   - Done when: each point is recorded with date, host version and provider, and a reliable way to
     notice the end of a thread is named, or its absence.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: probe the T3 Code behavior an unattended concept run relies on; read the concept's Risks and open questions and Technical direction"`
2. **Approvals and run rules.**
   - Goal: the rules for who may approve what in a concept run are in force and checkable.
   - Scope: the run approval over the whole concept file; the observer's plan approval; continuing
     under unclear consent and its limits; consent by starting; dependencies named in the concept;
     the smallest-change rule; the ADR amendments for these points.
   - Done when: a changed concept file is recognized as not approved, an observer approval is
     accepted only within its open run and never as the person's, and existing approvals behave as
     before.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: approval kinds and rules of an unattended concept run; read the concept's sections Scope and decisions and Approvals"`
3. **Requirement changes of several plans in one PR.**
   - Goal: packages that build on each other can change the same requirement and still pass the
     merge check.
   - Scope: combining the plans of one PR in a stored order for the plan check, `iterate` and the
     merge; the person's one-time final confirmation; the notice for Gitea; the ADR amendment.
   - Done when: two plans that add and then change one requirement pass after the confirmation on
     GitHub, a wrong order or a missing confirmation is rejected, and PRs outside a concept run are
     judged as today.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 3 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: combine requirement changes of several plans in one PR and record the final confirmation; read the concept's sections Approvals and Technical direction"`
4. **Run record and package planning.**
   - Goal: a concept run can be opened and one work package planned without an issue or a question.
   - Scope: the start check of concept and settings; the parent run record with one ledger per
     package; the claim per concept; the check of launched threads against the record; unattended
     planning of a work package with deep review; the check of the plan against the concept.
   - Done when: an unfit concept is refused before any write, a second observer is refused, and a
     package yields a reviewed plan that names its concept package.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 4 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: run record, claims and unattended planning of a concept work package; read the concept's sections Course of a run and Observer thread and run record"`
5. **Long tests in unattended threads.**
   - Goal: a package can be validated completely without a person in the session.
   - Scope: background waiting for threads of an open concept run; the observer's waiter with its
     time limit and marker, because the host's wake comes too early on Codex; the pause for missing
     test capacity; the ADR amendment.
   - Done when: a suite longer than the foreground limit finishes and its result is used on Claude
     and on Codex, and other unattended sessions behave as today.
   - Dependencies: 1, 4.
   - Handoff: `effective-flow plan "Work package 5 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: allow threads of a concept run to wait for long test suites in the background; read the concept's Technical direction and Verified context"`
6. **Sequential run on T3 Code.**
   - Goal: a concept with several packages reaches one draft PR, one package after another. This is
     the first usable version.
   - Scope: the observer loop with planning and implementation threads, a waiter per launch and the
     repeat of refused tasks; the start check for a Codex thread the user opened and for the T3
     project; the integration branch and draft PR; a basic report; blocked and skipped packages; the
     security stop; the new start; the draft with plans only; display and cleanup of runs.
   - Done when: a run with dependent packages and one blocked package ends in the right draft PR on
     Claude and on Codex, an interrupted run continues without repeating or overwriting work, and a
     private security finding pushes nothing further.
   - Dependencies: 1, 3, 4, 5.
   - Handoff: `effective-flow plan "Work package 6 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: sequential unattended concept run on T3 Code with observer, integration branch, draft PR and restart; read the concept's Solution sketch, Technical direction and Verified context"`
7. **Decision report and revision.**
   - Goal: the user can follow every decision and change single ones on the draft PR.
   - Scope: the complete report with marked points first, decision IDs, plan summaries and observer
     approvals; the rule for long texts; `iterate` with decision IDs, including decisions that
     affect a requirement.
   - Done when: every scored decision of a run is found by its ID in the PR and the archived plan, a
     named decision is changed by new commits, and a report over the length limit keeps all marked
     points.
   - Dependencies: 6.
   - Handoff: `effective-flow plan "Work package 7 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: complete decision report and revision of single decisions through iterate; read the concept's section Report and later changes"`
8. **Parallel packages.**
   - Goal: independent packages save time without disturbing each other.
   - Scope: parallel planning; the independence check over files, requirements, interfaces and
     behavior; the limit of threads; joining and validating the results; stopping all threads on a
     security finding.
   - Done when: two independent packages run at the same time and land in one branch, two packages
     that affect each other or are unclear run one after another, and a missed overlap leads to
     rework instead of a broken branch.
   - Dependencies: 6.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: run independent packages of a concept in parallel with an independence check; read the concept's section Packages in parallel"`
9. **Acceptance on T3 Code.**
   - Goal: the whole flow is proven on a realistic concept.
   - Scope: runs on Claude and Codex, covering GitHub and Gitea, with two independent, one dependent
     and one deliberately blocked package, including a restart, a changed decision and the final
     confirmation; one run over several hours with real test suites; measuring questions, changed
     decisions, duration and usage.
   - Done when: the results are recorded against the success measure, and on GitHub the PR passes
     the merge check after the confirmation.
   - Dependencies: 7, 8.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: acceptance runs of the unattended concept flow on GitHub and Gitea; read the concept's Problem and motivation"`
10. **Claude Code and Codex without T3 Code.**
    - Goal: the same command works on hosts without T3 threads.
    - Scope: one package after another in the starting session, with the same run record, rules and
      report; handling of long conversations.
    - Done when: a concept with three packages reaches a draft PR on each host, and an interrupted
      run continues there.
    - Dependencies: 7.
    - Handoff: `effective-flow plan "Work package 10 of concept docs/concept/2026-12-27-unattended-concept-delivery-with-autopilot.md: run a concept unattended in one session on Claude Code and Codex without T3 Code; read the concept's Scope and Risks and open questions"`

## Concept review

**Result:** Approved

The result records the deep concept review of 2026-12-27 against `develop` at `f6d1d0da`. It found
18 points. Four needed a decision by the maintainer; the rest were incorporated. On 2026-12-28 the
results of work package 1 were added; those changes had no deep review of their own.

| Area                  | Critical | Important | Note | Outcome                             |
| --------------------- | -------- | --------- | ---- | ----------------------------------- |
| Product fit           | 0        | 0         | 1    | incorporated as a proposal          |
| Scope                 | 0        | 0         | 2    | incorporated                        |
| Technical feasibility | 1        | 9         | 0    | decided (four points), incorporated |
| Data and security     | 0        | 3         | 0    | incorporated                        |
| Risks                 | 0        | 1         | 1    | incorporated                        |
| Roadmap               | 0        | 0         | 0    | written from the review's evidence  |

Findings:

- **Critical – repeated requirement changes:** the merge check rejects a requirement that two plans
  of one PR change. Decided: the check combines the plans in order.
- **Important – final acceptance without proof:** decided: one interactive confirmation writes an
  approval per affected plan. The missing verified route on Gitea is stated.
- **Important – call path and record open:** decided: entry through `autopilot`, a parent record and
  one ledger per package.
- **Important – long tests:** decided: background waiting for threads of a concept run.
- **Important – early wake:** incorporated: a wake is only a hint, and the probe comes first.
- **Important – observer's worktree blocks `iterate`:** incorporated: a worktree owned by the run,
  released at the end.
- **Important – changing a decision can need a plan change:** incorporated as a requirement; the
  method is left to work package 7.
- **Important – pushes, CI and installs as effects:** incorporated with fixed limits.
- **Important – publication consent and content check:** incorporated: starting the run is the
  consent.
- **Important – incomplete security stop:** incorporated: all threads stop, and the message says
  whether affected code is already pushed.
- **Important – existing stop on material changes:** incorporated in the table of changes.
- **Important – two writers after a restart:** incorporated: one observer per concept.
- **Important – concept missing in the checkout:** the review proposed to require it on the delivery
  base. Incorporated differently: the run adds the approved file as its first commit when it is
  missing.
- **Important – whole-file approval and the existing receipt:** incorporated: a separate approval.
- **Note – success measure without a target:** incorporated as a proposal.
- **Note – PR text limit:** incorporated.
- **Note – joining packages:** incorporated.
- **Note – approval view incomplete:** incorporated: Gitea, CI and publication are named.

## Open points

- No open points.
