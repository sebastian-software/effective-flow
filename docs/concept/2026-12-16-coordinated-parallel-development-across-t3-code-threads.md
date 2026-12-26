# Coordinated parallel development across T3 Code threads

**Concept status:** Elaborated
**Source:** effective-flow concept

## Approval view

- **Outcome.** After the developer approves a concept, its work packages are planned, implemented
  and taken through the merge gate in parallel T3 Code threads. The developer approves the
  concept, confirms each launch wave, answers collected questions, confirms each plan's
  publication and intent, and confirms merges.
- **Two entry points.** `overview` gains a read-only portfolio view of one concept on every host.
  A new tool, `coordinate` for now, in the "Deliver changes" group, uses the same derivation to
  start threads and bundles every decision. Outside T3 Code it recommends invocations instead.
- **No coordinator thread.** Each call derives the state from the concept, plans, PRs, approvals
  and a local coordination record. That record holds launches and the developer's typed,
  digest-bound decisions, so compaction or a restart loses nothing.
- **Bundled interaction.** Planning threads ask nothing and publish nothing; the deep plan review
  always runs. The inbox collects answers, per-plan publication and intent approval. Revised plan
  text also reaches the PR only after the developer confirms it. A dependent plan is planned early
  but offered for approval only after its prerequisite has merged.
- **Autonomy.** Implementation threads run autopilot to a draft PR and a non-interactive
  merge-gate under `no-merge`, which only reports blockers. Ready for review and every merge-gate
  question move to the inbox. A confirmed merge runs in its own thread, authorized for that PR.
- **Authority.** A thread starts only after the developer confirms its launch wave in an
  interactive `coordinate`. Launch prompts carry authority only through a closed set of control
  lines, checked against the coordination record. Launching requires `full-access`, so coordinated
  threads run without tool permission prompts.
- **Schedule.** An optional T3 schedule only reports the inbox in its own thread. It starts no
  thread and never publishes, approves, answers, merges or starts an implementation.
- **Boundaries.** At most three coordinated threads run by default. Overlapping plans run one
  after another unless the developer releases them. Stalled or failed threads become decisions.
- **One project.** A portfolio covers exactly one T3 Code project and targets `delivery.baseBranch`
  (`develop`). `coordinate` can start a package's acceptance run in another project, as an entry of
  a confirmed launch wave. Hidden-mode repositories get the read-only view only.
- **Privacy.** `coordinate` never lists threads. It reads only threads named in the coordination
  record, by ID. The bans in `focus` and `retro` stay unchanged.
- **Risks.** The host behavior is proven only for T3 Code 0.1.18 with one test per provider.
  Parallel plans can pick colliding requirement IDs. On Gitea, PRs with requirement deltas need a
  manual merge.
- **Release.** Each work package ships with the next release after its merge, starting after 2.1.0.
  Runs outside coordination behave as in 2.1. The concept, plan, publication, unattended-planning,
  approval, overview and merge-gate contracts are amended.
- **Expected checks.** Unit tests for the derivation, readiness and claims. Observed scheduled
  runs that decide and launch nothing. A T3 acceptance run with two independent packages
  and one dependent package on GitHub and Gitea that measures interaction rounds and lead time.

## Problem and motivation

Effective Flow 2.x takes one plan at a time from approval to a draft PR. A concept with many work
packages, like the twelve packages of the 2.0 concept with their prerequisites, still needs a
person to keep the whole picture in mind. That person decides which package can start, opens a
thread for it, watches when a plan is ready and starts the next step after each merge.

Parallel runs make this worse instead of better. According to the developer's runtime analysis of
two parallel `build` runs on 2026-12-16, about 30 of 110 minutes per thread were spent waiting
for answers. Each thread asked five or six separate questions. Parallel threads blocked each other
because the developer could answer only one at a time. Plain yes/no gates are part of this, for
example whether to start the deep plan review or publish the plan as a draft PR.

The developer wants to step in only where human judgment is required: approving the overall
concept, confirming which threads start, answering real questions, approving each plan's
publication and intent, and deciding merges. Everything else should run as parallel as
dependencies and overlaps allow. At any time the developer wants an answer to three questions:
What is the status? What is waiting for me? What is blocked?

**Success measure.** The acceptance run uses three packages: two independent ones and one that
depends on one of them. It measures two values:

- **Developer interaction rounds per package.** One `coordinate` call, with its inbox and its
  launch-wave confirmation, is one round for every package it moves forward. A prompt inside a
  thread counts as an extra round for that thread's package. Target, for a package whose revision
  raises no new open points: at most four rounds from concept approval to merge for an independent
  package (launch, answers, publication and approval, merge) and at most six for a dependent one
  (launch, answers, publication, refresh after the prerequisite's merge, approval, merge).
- **Lead time** from concept approval to the last ready PR. The baseline is a manual run of an
  equivalent fixture concept with the same package shape in the same test repository, driven by
  hand in separate interactive threads and recorded before the acceptance run, with the same host
  version and model pins. Target: shorter than that baseline.

The 30-of-110-minute figure comes from interactive `build` runs. It motivates the work but is not
the baseline for the coordinated plan-to-autopilot path.

### Verified context

Checked against `develop` after the 2.1.0 release on 2026-12-26, including the results of work
package 0.

- `overview` (`src/tools/overview.md`, `docs/adr/overview-session-awareness.md`) gives one
  read-only status card for one subject, including the whole project. On T3 Code it makes one
  `t3_thread_list` call for the current project, with at most 30 threads by its own contract. It
  reads the content of at most three verified matching threads within 24,000 characters, and
  reads review details for at most three PRs. It is the only tool allowed to list sessions.
- `src/scripts/overview-core.mjs` already matches plans to concept packages through the
  `Work package N of …` handoff prose and knows the next step `concept-unplanned-package`. It is
  a large module that imports non-leaf cores. `src/scripts/concept-facts-core.mjs` parses package
  numbers and handoffs, but not dependencies, which the concept contract keeps as free prose.
  `foundation` consumes the same concept facts, so a roadmap contract change must keep it working.
- Concept approval (`src/shared/plan-approval.md`, "Concept approval") and plan intent approval
  (`docs/adr/human-intent-approval.md`) are checked with `plan-approval.mjs verify`. Plan
  approval accepts a local receipt or forge evidence on the plan PR; a concept approval exists
  only as a local receipt. The approval offer applies only to a settled plan with zero open
  points. It runs its own checkpoint, including an overlap refresh and a whole-file hash compare
  against the plan PR head. Its offer sites are listed exhaustively. In hidden mode, plans never
  reach the forge and approval is receipt-only.
- Receipts live below `RUNTIME_STATE_ROOT`, the main checkout from `git worktree list
--porcelain` (`src/shared/apply-source-detection.md`). T3 worktrees of one repository therefore
  share them on one machine, even across T3 projects that point at the same repository.
- `src/shared/planning-batch.md` defers decision points into one question round per plan run.
  Publication (`src/shared/plan-publication.md`) asks once per plan, names the possible audience
  and is bound to that plan's bytes and content-check findings. Caller consent covers only
  republication, and only when the caller's question named the audience and the findings.
  Publication is skipped unless `delivery.completion` asks for a pull request; the default is
  `merge`. Scheduled plan publication is deferred (`docs/adr/plan-only-unattended-publication.md`).
  No setting pre-decides the deep-review question.
- Unattended `plan` (`src/shared/unattended-planning.md`) requires an issue, always delegates the
  deep review, refuses revision and writes no branch or forge object, so its plan stays untracked in
  the run's worktree. Interactive `plan` takes no claim. Planning claims
  (`docs/adr/parallel-issue-planning.md`) are create-only and keyed by target and issue. Issue
  state sync (`docs/adr/file-only-plans-issue-state-sync.md`) mirrors plans that name an issue;
  coordinated plans name none.
- Requirement deltas (`src/shared/requirement-deltas.md`) bind a change to a requirement's hash
  at the target base. An ID that a prerequisite only adds is unknown at that base, and a merged
  prerequisite makes the hash stale. Gitea has no verified merge route for approved deltas, and on
  GitHub the squash route needs `delivery.mergeMethod: squash`.
- `autopilot` (`src/tools/autopilot.md`) takes one plan or plan PR to a draft PR and never asks,
  marks the PR ready or merges. `--plan-pr` needs `tracker.mode: remote`. It assumes the plan was
  deep-reviewed before approval. The 2.0 concept deferred a queue of approved plans in dependency
  order (Option 6b) as "a later addition". A scheduled Issue Buddy pass with
  `Scheduled implementation: approved-plan-prs` (`docs/adr/automation-tool-category.md`) can already start
  `autopilot --plan-pr` on an approved plan PR.
- The Automation group (`docs/adr/automation-tool-category.md`) has `autopilot` as its only
  member. Its members end in a draft PR, never ask and never merge, and a build guard limits who
  may emit its control lines.
- `merge-gate` (`src/tools/merge-gate.md`) takes merge authority only from its configuration,
  its gated completion answer or a relayed completion answer from a gated caller in the same
  session. A `no-merge` limit forces `report`. Structured `BLOCKED-USER` items exist only for a
  relayed run. A non-interactive run cannot mark a draft ready. Non-interactive and headless
  top-level sessions cannot hand up a deferred full suite (`docs/adr/top-level-gate-runs.md`).
- The overlap advisory of package 9 (`src/shared/plan-overlap.md`) reports exact shared
  requirement IDs and same-capability matches for the target branch, published plan PRs and the
  invoking session's drafts. Non-interactive callers get only the local scope, and the advisory
  is never persisted. Unpublished drafts in other worktrees stay invisible.
- T3 thread launch is in use: the publication thread (`docs/adr/t3-publication-thread.md`,
  `src/shared/pr-publication-thread.md`) launches with an existing worktree, inherits the caller's
  runtime mode, retries once with the same `clientRequestId` and reads the binding by ID. The host
  rule allows `t3_thread_launch` only when the user asks for a new thread; an unattended run
  cannot consent, and a delegated orchestrator never opens a top-level thread
  (`docs/developer-guide/t3-acceptance-runs.md`, `src/shared/t3-delegation-transport.md`). A
  launched thread's runtime mode cannot exceed the caller's. The host documents a `clientRequestId`
  status check only through a listing. The retry after a lost reply is a design contract, not an
  observation.
- `schedule_task` facts are recorded in `docs/developer-guide/focus-schedule-evidence.md` for Codex
  threads in approval-required mode, where every tick needs an approval. Claude and `full-access`
  are not covered.
- Work package 0 recorded the launch facts in `docs/developer-guide/t3-thread-launch-acceptance.md`
  for T3 Code 0.1.18 in `full-access` mode, on Claude and Codex:
  - A thread is read by ID in any T3 project, with status, run times and linked PRs. A waiting
    thread still reads as running; only `pendingRequestCount` shows the wait. `updatedAt` also moves
    without work, and merged PRs disappear from the linked PRs.
  - A launch with `outputSchema` returns its result through `t3_thread_wait`, not through the read.
  - `notifyOnCompletion` wakes the launching thread once. The host describes this as the end of the
    launched thread's first run.
  - One confirmation was enough for three launches, once per provider.
  - A launched merge-gate honored `no-merge`, merged only its own PR without that limit, and left a
    draft unchanged when non-interactive. The checks passed at once, so no run had to wait for CI.
  - `delegatedFrom` is accepted but never returned, so it proves no origin.
- On T3 Code, a merge-gate that waits for CI ends its turn and is woken by the host
  (`src/shared/host-pr-watch.md`). Between turns its thread does not read as running.
- `t3_thread_send` has no authenticated binding to a run, and direct coordination between
  merge-gate runs is not pursued (`docs/adr/merge-gate-coordination.md`).
- Session titles (`src/shared/session-title-checkpoints.md`) only move forward and stop after the
  first failed rename. Runs under an unattended envelope never rename. Titles are a hint, never
  reliable state.
- No limit on parallel threads exists. Runner capacity has one wait budget per run
  (`validation.capacityWaitBudgetMinutes`). No mechanism detects a hung thread.
- Branch model (`docs/adr/effective-flow-project-setup.md`): `develop` is the integration branch
  and `delivery.baseBranch`. Releases ship from it through release-please; the 2.0 integration
  branch was a one-time migration.
- Supported forges (`docs/adr/supported-forges.md`): GitHub and Gitea are both first-class, so
  every forge-facing change is designed and tested for both.

## Target users and use cases

- **Solo maintainer with many parallel packages (primary):** approves a concept once and has
  every ready package planned in parallel. They confirm launch waves, answer questions, confirm
  publications, approve plans and confirm merges in bundled rounds instead of thread by thread.
- **Same maintainer returning after a break or a restart:** asks `overview` or `coordinate`
  for the status and immediately sees which packages wait for them, which are running and which
  are blocked or stalled, without reading any thread.
- **Maintainer away from the desk:** a scheduled step reports the inbox in its own thread, so the
  next sitting starts with a current picture of what waits and what can start.
- **Maintainer on a host without T3 Code:** gets the same portfolio view without thread facts and
  a list of ready-to-paste invocations for everything that could start now.

## Solution sketch

### A portfolio, derived on every call

The portfolio is the set of work packages of one approved concept. For each package, the
derivation decides one state from durable facts. An illustrative sequence runs from waiting for
prerequisites through planning, waiting for answers, waiting for publication and approval,
implementing and the merge gate to merged, with side states for overlap, waiting on the host,
stalled and failed. Work package 2 defines the state model.

The facts come from:

- the concept, its packages, their machine-readable dependencies and its approval;
- plan files with a back-reference to their package, their review results and their approval;
- plan PRs and implementation PRs on the forge;
- package claims, keyed by concept and package;
- the **coordination record**, a small local file per concept below `RUNTIME_STATE_ROOT`. It holds
  each launch (package, role, T3 project, thread, request ID, time, worktree path and branch, and
  the plan's path and hash once known) and each developer decision that must outlive a call.
  Decisions are typed, bound to the digest they answer (plan view, overlap match set, thread),
  timestamped and written only by an interactive `coordinate`;
- T3 thread facts for threads named in the record: status, run times, pending requests and linked
  PRs from a read by ID, and the structured result from `t3_thread_wait`. The forge, not the
  thread, confirms a merge.

A thread's status alone never proves that its role is done:

- **Finished:** the structured result exists. A thread that ended without one and waits for nothing
  has failed.
- **Active:** it runs, or it ended its turn while waiting for a PR. Both count toward the cap.
- **Host-waiting:** it has a pending request.
- **Stalled:** its last run shows no progress past the configured threshold. PR waits are exempt,
  and the default lies above the duration of a full test suite.

An unpublished plan exists only in the worktree of its planning thread. The record names that
worktree, and `coordinate` reads and publishes the plan from there. `cleanup` never removes a
worktree that holds an unpublished plan.

The record holds no conversation and no derived state, so everything else is derived again on
each call. Entries that another T3 project's portfolio wrote for the same repository are foreign:
they are neither read nor counted toward the cap. Packages planned or implemented outside coordination still
appear, matched through the plan back-reference or the existing handoff prose. This includes
autopilot runs that a scheduled Issue Buddy pass starts on an approved plan PR; they count toward
the cap while they run.

### Two entry points, one derivation

- **`overview <concept>` portfolio mode (read-only).** It shows the portfolio as one table plus four
  lists: waiting for the developer, blocked, running and ready to start. It suggests one next step,
  usually `coordinate`. On every host it works from files and the forge; on T3 Code it adds the
  facts of threads the coordination record names. Portfolio mode has its own read budgets, sized for
  a portfolio of about a dozen packages. `overview`'s other modes keep their current reads.
- **`coordinate <concept>` (acting).** It derives the same portfolio, then:
  - **Inbox.** It presents everything that waits for the developer in one bundled round. That
    covers open plan questions, per-plan publication with each plan's findings and audience, plan
    intent approvals with their approval views and overlap advisories, merge-gate blockers,
    PRs ready for review or merge, and stalled, failed or host-waiting threads with their
    options. Each approval offer runs its own checkpoint in sequence, on the plan PR head checked
    out in a worktree owned by the run. A single offer can end early, for example when an overlap
    is new.
  - **Apply.** It records decisions in the coordination record and approvals as receipts, which
    makes `coordinate` a new approval offer site. It publishes confirmed plans and confirmed
    revisions.
  - **Launch.** It runs a fresh overlap check on the forge, then lists the launch wave: every ready
    planning package within the cap, continuation threads with the answers, implementation threads
    for approved plans, a merge thread for each confirmed merge and acceptance threads. The
    developer confirms the wave once; that confirmation is the user's request for these threads that
    the host rule requires. Without it, nothing starts.

Before the first launch, `coordinate` checks the settings the flow needs: `delivery.completion` must
open pull requests and `tracker.mode` must be `remote`. If one is missing, it names it and launches
nothing. When a launched thread ends, the host may wake the session that called `coordinate`. That
turn only shows the inbox; it is no interactive call and records, launches and approves nothing.

### Coordinated threads

A launch needs a caller in `full-access`, the only tested mode; in any other mode `coordinate` only
recommends invocations. A confirmed launch inherits that mode and carries a closed set of control
lines: the package reference, `no-merge`, an answer block bound to the plan's bytes hash and
open-point IDs, and an authorization for exactly one object. Nothing else in a launch prompt carries
authority. The receiving tool checks every line through a helper against the coordination record:
launch entry, role, package, object and confirmed decision must match, otherwise the line authorizes
nothing. Like the approval receipts, this check guards cooperating agents and is no security
boundary.

- **Planning thread.** It runs `plan` for one package in its own worktree on `delivery.baseBranch`,
  under a new coordinated envelope that carries the package reference instead of an issue. It
  asks nothing, always runs the deep plan review and publishes nothing. Every decision-requiring
  question becomes an open point in the plan. The thread ends at "waiting for answers" or
  "waiting for publication and approval".
- **Continuation thread.** It works in the worktree that holds the plan, or on the plan PR's branch
  once the plan is published. It applies the answer block only if the plan still matches the bound
  hash, revises the plan and runs the plan review again. It never publishes: `coordinate`
  republishes the revision in the inbox round in which the developer confirms it. A continuation
  also refreshes a dependent plan's delta bases after its prerequisite has merged.
- **Implementation thread.** It runs `autopilot --plan-pr <N>` to a draft PR, then a
  non-interactive merge-gate under `no-merge`. That run asks nothing and only reports blockers;
  it never marks the draft ready. `coordinate` reads the report and the PR state and shows
  blockers and the ready-for-review decision in the inbox.
- **Merge thread.** For a PR the developer confirmed in the inbox, it runs merge-gate with a
  launch-carried completion authority bound to exactly that PR. It marks the draft ready when the
  developer confirmed that too, handles the remaining gate rounds and merges. The CI waits happen
  there, not in the developer's session. This authority source is new to merge-gate. On Gitea, a
  PR with requirement deltas goes to the inbox as a manual merge instead; `coordinate` says so
  before it starts the package.
- **Acceptance thread.** It runs one package's acceptance, if needed in another project; see "One
  project at a time".

### Readiness and order

- **Planning:** a package can be planned once the concept is approved and the plans of its
  prerequisites are approved, so the dependent plan builds on known intent.
- **Approval:** a dependent plan is offered for approval only after its prerequisites have
  merged into `delivery.baseBranch` and a continuation has refreshed its delta bases.
- **Implementation:** a package can be implemented once its own plan is approved.
- **Overlap:** when the overlap check names two plans touching the same requirements, the later
  package waits for the earlier one's merge, unless the developer releases it. The release is a
  recorded decision bound to that overlap's match set.

The delivery-time delta checks of 2.x stay in force.

### One project at a time

A portfolio is bound to the T3 Code project of the repository in which `coordinate` or `overview`
runs. Planning, implementation and merge threads stay inside that project. Portfolios of different
projects are never mixed, for example Effective Flow with an unrelated product repository.

The one exception is an acceptance run that has to happen in another project, such as an
Effective Flow acceptance against a separate test repository. `coordinate` starts it as an entry of
a confirmed launch wave that names the package and the other project. The thread ID from the launch
reply goes into the record, so the run counts as part of its package and is read by ID like every
other thread. A coordinated thread never starts one itself; it can only report in its structured
result that an acceptance run is due. `coordinate` never lists the other project and never follows a
link found in thread content. Acceptance runs started outside `coordinate` appear only through the
package's PR.

### Interaction model

The developer interacts in only three places: the concept approval (unchanged), the bundled inbox
and launch-wave confirmation of the interactive `coordinate`, and optionally the thread links the
inbox shows for context. A coordinated thread with a pending host request appears as "needs you in
this thread", separate from a stalled thread.

The scheduled step runs the read-only `overview <concept>` in its own T3 scheduled task, which shows
what waits, what runs and what could start. It starts no thread. Launches, publication, approvals,
answers and merges wait for the next interactive call, which also runs the overlap check against
the forge.

## Scope

### In scope (first version)

The developer chose the full scope. Each work package has its own acceptance and ships with the next
release after its merge; until later packages follow, `coordinate` states what it does not cover
yet.

- `overview` portfolio mode for one concept on every host, with thread facts on T3 Code.
- A new exposed tool `coordinate` in the "Deliver changes" group with the bundled inbox, per-plan
  publication and approval, launch-wave confirmation, answers through continuation threads,
  merge threads, launches within the cap, and recommendations instead of launches outside
  T3 Code.
- Machine-readable package dependencies in the concept roadmap and a plan back-reference to its
  concept package.
- A coordinated envelope for `plan` without an issue, with a revision mode for continuations.
- The coordination record and package claims.
- Launch authority through closed control lines, written only after a confirmed launch wave and
  checked against the coordination record.
- Non-interactive merge-gate reports from implementation threads, and a PR-bound completion
  authority for merge threads.
- A configurable cap, default 3, that respects the runner capacity budget.
- Serialization of packages with a reported overlap, with a recorded release decision.
- Detection of host-waiting, stalled and failed threads, shown as inbox decisions.
- An optional T3 schedule that runs the read-only portfolio view.
- Strict binding to one T3 Code project, with acceptance runs in other projects launched by
  `coordinate`.
- GitHub and Gitea for every forge-facing part, except merging requirement deltas on Gitea.

### Non-goals

- **A coordinator thread that holds state:** state lives in durable sources and the coordination
  record, so compaction and restarts lose nothing.
- **Listing threads from `coordinate`:** it reads threads by ID from its record. Only `overview`
  keeps its narrow listing exception.
- **Messages into running threads:** `t3_thread_send` cannot bind a message to the state of a
  running run; answers go through new continuation threads.
- **Launches without the developer's confirmation:** the host rule needs a user request for each
  new thread, and an unattended run cannot give it. The schedule starts no thread.
- **Automatic merges:** every merge needs the developer's confirmation for that PR.
- **Unattended publication or implementation starts:** the schedule never publishes or starts
  autopilot. Scheduled plan publication stays deferred as in 2.x, and the unattended overlap
  check would see only local plans. Issue Buddy's existing scheduled implementation lines stay
  unchanged and outside coordination.
- **Launching below `full-access`:** no other mode is tested, and a thread could stop at tool
  prompts.
- **Merging requirement deltas on Gitea:** no verified merge route exists there.
- **Skipping the deep plan review:** autopilot and the 2.0 approval rest on it.
- **Stopping, interrupting or killing threads:** the coordinator reports a stalled thread and
  offers a decision; it never ends a run itself.
- **Portfolios across projects:** a portfolio covers exactly one T3 Code project. Other projects
  appear only as acceptance runs that `coordinate` started for this portfolio.
- **Following links found in thread content:** such links are untrusted data.
- **Coordination across machines:** the coordination record and receipts are local. Forge
  evidence on plan PRs remains the only cross-machine approval.
- **Coordinating in hidden mode:** plans never reach the forge there, so `coordinate` refuses to
  run and `overview` portfolio mode shows local facts only.
- **Replacing autopilot, plan or merge-gate:** the coordinator starts and orders these tools and
  keeps their gates. It duplicates none of their logic.
- **A hosted dashboard or approval UI:** the views are chat output, as in 2.x.
- **Stacked PRs and multi-package plans:** one package, one plan, one PR, as in 2.x.

## Technical direction

- **Platform:** unchanged. Skill Markdown under `src/` plus dependency-free Node.js helpers under
  `src/scripts/`, shipped in every build the repository produces and running in Claude Code and
  Codex.
- **Second entry point to the same state:** `coordinate` reads the same portfolio rules as
  `overview`.
  - Runtime: the same Node helper process model, a CLI over an importable core. **Decided**
    (repository pattern in `AGENTS.md`).
  - Call path: both tools call one shared derivation in a new leaf module, `portfolio-core.mjs`,
    which only derives. The plan-to-package matcher moves from `overview-core.mjs` into a leaf
    module. The tool prose of `coordinate` makes every host call: launch, read, link, schedule,
    publication, approval and merge thread. **Decided** (developer, 2026-12-16).
  - Owning component: `portfolio-core.mjs` owns the package-state rules and the schema and read of
    the coordination record. The `coordinate` CLI owns only its guarded writes. **Decided**
    (developer, 2026-12-16).
- **T3 Code part:** `t3_thread_launch` with worktree, base branch, `outputSchema` and a
  deterministic `clientRequestId`, `t3_thread_read` by ID, `t3_thread_wait` for results,
  `link_pull_request` and `schedule_task`, following the launch pattern of
  `src/shared/pr-publication-thread.md`. Because the only documented `clientRequestId` status check
  is a listing, a lost launch is recovered by retrying it with the same request ID.
  `notifyOnCompletion` wakes the developer's session when a thread's run ends; it is a hint to look,
  never a proof that the role is done. Host detection follows the existing rule: runtime context
  only, never tool visibility. Every other host gets the recommendation path, which names the
  existing interactive handoff of each ready package.
- **Claims and launches:** the existing planning claim gains a key for a concept package
  (`concept:<artifactId>#<N>`). It protects against a second coordinated launch only, because an
  interactive `plan` takes no claim. A plan written by hand blocks a launch once the derivation
  finds its back-reference. A launch reserves the claim and the record entry, starts the thread with
  a deterministic request ID, then completes the entry with the thread ID.
- **Configuration:** a new `coordination` block with the thread cap (default 3) and the stalled
  threshold, written only through `setup`. Per-type weights wait for measured runner load.
- **Tool group:** `coordinate` joins "Deliver changes". It asks and confirms merges, so it does not
  fit the Automation group, and it emits none of that group's control lines; autopilot emits its
  own. **Decided** (developer, 2026-12-26).
- **Forges:** plan PR reads, PR facts in portfolio mode and merge threads work on GitHub and
  Gitea. Where the T3 PR tools do not cover a Gitea remote, the provider helper is the fallback.
- **Relationship to 2.0 Option 6b:** this concept realizes the deferred queue of approved plans,
  extended to planning, with threads as the unit of parallelism.

## Risks and open questions

- **Limited host evidence:** the launch facts hold for T3 Code 0.1.18 in `full-access`, with one
  launch wave per provider. Later host versions need a new check. Still untested are `no-merge`
  combined with a non-interactive run, launched gates on Gitea, the retry after a lost launch reply
  and a structured result submitted after a CI wait. Work packages 3 and 6 test them. If a wave
  needs more than one confirmation after all, the fallback is one per thread, which misses the
  interaction target. If a result after a CI wait cannot be read, the PR state on the forge decides
  whether the role is done.
- **Merge behavior in launched threads:** a repository with `mergeGate.completion: merge` lets
  every merge-gate run merge, so there `no-merge` is all that keeps an implementation thread from
  merging. It held in both recorded runs. If it fails together with a non-interactive run,
  implementation threads stop after autopilot and the gate runs only in merge threads. A repository
  with `ask`, `report` or no value gives a merge thread no authority without the new authority
  source.
- **Unattended threads with full access:** coordinated threads run without tool prompts, because
  only `full-access` is tested. The launch-wave confirmation is the developer's control over what
  runs that way.
- **Gitea merges:** PRs with requirement deltas have no verified merge route on Gitea. They need a
  manual merge, which stays unverified there.
- **Launch consent per wave:** the confirmation covers the threads the wave lists. A thread
  outside a confirmed wave never starts, and a schedule can only report what could start, so
  planning pauses while the developer is away.
- **Colliding requirement IDs:** plans written in parallel on the same base can add requirements
  to the same capability or choose the same new ID. The overlap advisory sees only published plans
  and the invoking session's drafts, so sibling drafts collide unseen until publication or the
  delivery-time delta check after the first merge.
- **Re-approval cost:** refreshing a dependent plan's delta bases after the prerequisite merges
  changes its digest. The approval round for dependent plans therefore always follows that merge.
- **A second unattended planning path:** planning without an issue sits beside the issue path. The
  coordinated envelope must share the unattended-planning core and the claim mechanism, or the two
  contracts drift apart.
- **Full suites in launched threads:** a non-interactive top-level session cannot hand up a
  deferred full suite, so it runs inside the implementation or merge thread's own turn and can
  take up to an hour under load.
- **Cap default:** three running coordinated threads is a cautious default. The acceptance run
  measures runner load before it rises.
- **Shared runtime state across T3 projects:** several T3 projects can point at one repository and
  share `RUNTIME_STATE_ROOT`. Every record entry carries its project so that foreign entries stay
  out of the derivation.
- **Base branch drift:** parallel branches on `develop` can conflict after each merge.
  Merge-gate's update and conflict handling must hold under many sequential merges.
- **Partial releases:** packages ship one by one, so users see an incomplete `coordinate` for a
  while. The tool names what is missing.
- **Size of the change:** the full scope touches many 2.x contracts. Each work package carries
  its own acceptance so that a failing boundary does not block the rest.
- **ADR candidates:**
  - coordination without a coordinator thread, with a coordination record that holds typed
    developer decisions (it rules out a class of designs and defines what may persist);
  - launch-wave confirmation as the user's request for new threads, and authority of
    coordinator-launched prompts through closed control lines (it defines who may authorize
    unattended work);
  - the readiness rule "plan early, approve after the prerequisite merges" (a durable trade-off of
    concurrency against re-approval);
  - the coordinated envelope for `plan` without an issue (it changes the unattended planning
    contract);
  - a launch-carried, PR-bound completion authority for merge-gate in merge threads (a new
    authority source for merging);
  - acceptance runs in another project launched only by `coordinate` (it crosses the project
    boundary);
  - amend in place: `docs/adr/human-intent-approval.md` for `coordinate` as an offer site,
    `docs/adr/overview-session-awareness.md` for portfolio mode and its read budgets, and
    `docs/adr/t3-publication-thread.md` or its successor for launches beyond the publication
    thread.

## Roadmap and work packages

The packages are delivered on `develop`, and each ships with the next release after its merge; each
plan names its base branch. Dependencies are written as package numbers.

0. **Verify the remaining T3 host facts and the launch and merge behavior.** Done on 2026-12-26.
   - Goal: every T3 mechanism and every existing launch and merge behavior the concept relies on is
     verified before anything is built on it.
   - Scope: reading a thread by ID, `delegatedFrom` and `workflowRun`, structured results,
     completion wakes, one confirmation for three launches, and the merge behavior of launched
     merge-gate runs.
   - Done when: each fact is recorded as confirmed or refuted with the date and host version. Met:
     `docs/developer-guide/t3-thread-launch-acceptance.md`. All were confirmed except
     `delegatedFrom` and `workflowRun`; no part of this concept uses either field.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 0 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: verify the remaining T3 host facts and test the launch wave and the merge behavior of launched threads; read the concept's Verified context and Risks and open questions"`
1. **Package dependencies and plan back-reference.**
   - Goal: a reader can derive package order and the plan of each package without parsing prose.
   - Scope: a machine-readable dependency line in the concept roadmap contract, written by the deep
     concept review; parsing it in `concept-facts-core.mjs` without breaking `foundation`; a plan
     header field that names the concept and package.
   - Done when: an existing concept with prose dependencies still parses, a new concept's
     dependencies parse exactly, `foundation` still initializes from both, and a plan written from
     a handoff carries the back-reference.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: machine-readable package dependencies and a plan back-reference to its concept package; read the concept's section A portfolio, derived on every call"`
2. **Portfolio derivation and overview portfolio mode.**
   - Goal: the developer sees the state of every package of one concept on any host.
   - Scope: the leaf `portfolio-core.mjs` with package states and readiness rules; the matcher moved
     into a leaf module; the schema and read of the coordination record, including worktree and plan
     location; the rules for finished, active, host-waiting and stalled threads;
     `overview <concept>` portfolio mode with its own read budgets, PR facts on GitHub and Gitea and thread
     facts read by ID on T3 Code; local facts only in hidden mode; the amendment of the overview
     session-awareness ADR.
   - Done when: a concept with packages in every state, including packages handled outside
     coordination, yields the right table and lists on T3 Code and on a host without T3, against
     a GitHub and a Gitea remote. A thread that waits for CI counts as active, not as finished.
   - Dependencies: 0, 1.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: shared portfolio derivation and the read-only overview portfolio mode; read the concept's sections A portfolio, derived on every call and Readiness and order"`
3. **Coordination record writes and package claims.**
   - Goal: launches happen once, and developer decisions survive between calls.
   - Scope: guarded, create-only writes of launches and typed, digest-bound decisions with the T3
     project; the concept-package key of the planning claim, including prune; the two-step launch
     with retry by request ID; `cleanup` classes for orphaned package claims, stale record entries
     and run-owned offer worktrees, never a worktree with an unpublished plan; the ADR on
     coordination without a coordinator thread.
   - Done when: two concurrent launches of one package start one thread, a retry after a lost launch
     reply finds the same thread, a failed launch leaves no unrecoverable entry, a decision bound to
     a changed digest no longer applies, and cleanup handles each orphaned item with a confirmation
     per item.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 3 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordination record writes and planning claims keyed by concept package; read the concept's sections A portfolio, derived on every call and Technical direction"`
4. **Coordinated planning envelope and launch authority.**
   - Goal: a package can be planned and revised without any question in its thread.
   - Scope: the coordinated envelope for `plan` with a package reference instead of an issue,
     sharing the unattended-planning core; always the deep review, no publication, open questions
     written into the plan; the revision mode with a hash-bound answer block, in the plan's worktree
     or on its PR branch, without publication; the closed control lines, how a launched run reads
     them and the helper check against the record; the ADRs on the envelope and on launch authority,
     including launch-wave confirmation.
   - Done when: a planning run asks nothing and ends with open points or a settled plan, a stale
     answer block is refused, and neither missing control lines nor well-formed lines without a
     matching record entry authorize anything.
   - Dependencies: 1, 3.
   - Handoff: `effective-flow plan "Work package 4 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated planning envelope without an issue, revision mode and closed launch control lines; read the concept's section Coordinated threads"`
5. **`coordinate`: inbox, approvals and planning launches.**
   - Goal: the developer handles every planning decision of a concept in one place.
   - Scope: the exposed tool and its catalog entry in "Deliver changes"; the inbox with answers,
     per-plan publication and republication and sequential approval offers on plan PR heads;
     recorded overlap releases; the launch-wave confirmation; planning and continuation launches
     within the cap, including the delta refresh after a prerequisite merges; refusal below
     `full-access`, in hidden mode and with missing delivery or tracker settings; the completion
     wake; host-waiting and stalled detection; the `coordination` setup block; the recommendation
     path on other hosts; the amendment of the human-intent-approval ADR.
   - Done when: a concept with two independent packages and one dependent package reaches approved
     plans within the round targets, with the prerequisite implemented and merged outside
     `coordinate`, no revised plan text reaches a PR without a confirmation, no thread starts
     without a confirmed wave, every launch stays within the cap, and a host without T3 receives
     correct invocations.
   - Dependencies: 0, 2, 3, 4.
   - Handoff: `effective-flow plan "Work package 5 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: the coordinate tool with bundled inbox, launch-wave confirmation, approvals and planning launches; read the concept's sections Two entry points, one derivation and Interaction model"`
6. **Implementation and merge threads.**
   - Goal: approved plans become ready PRs in parallel, and merges need only one confirmation each.
   - Scope: implementation threads with autopilot and a non-interactive merge-gate under
     `no-merge`; blockers and the ready-for-review decision read into the inbox; merge threads
     with a launch-carried completion authority bound to one PR, as an amendment of merge-gate;
     dependent packages released after their prerequisite merges; GitHub and Gitea, with the manual
     merge handback for requirement deltas on Gitea; the ADR on the PR-bound completion authority.
   - Done when: two independent approved plans run in parallel to a merge-gate report, a blocker and
     the ready-for-review decision reach the inbox, a merge thread merges only its confirmed PR on
     GitHub and on Gitea, and no implementation thread marks ready or merges. One run waits for
     pending CI and still reports its result. A merge authorization without a matching record entry
     merges nothing. On Gitea, the merge cases use a plan without deltas, and a PR with deltas is
     handed back.
   - Dependencies: 0, 5.
   - Handoff: `effective-flow plan "Work package 6 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: implementation threads with non-interactive merge-gate reports and merge threads with a PR-bound completion authority; read the concept's section Coordinated threads"`
7. **Scheduled portfolio report.**
   - Goal: the developer finds a current picture after being away.
   - Scope: a `schedule_task` setup that runs the read-only `overview <concept>` in its own thread,
     with what waits, what runs and what could start.
   - Done when: one observed scheduled run each on Claude and Codex reports the portfolio, and
     neither starts a thread, publishes, approves, answers or merges.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 7 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: scheduled read-only portfolio report; read the concept's sections Interaction model and Non-goals"`
8. **Acceptance runs in another project.**
   - Goal: an acceptance run in a separate project shows up under its package.
   - Scope: an acceptance role in the launch wave with the other project named, its record entry and
     read by ID, and the display through the package's PR for runs started elsewhere; the ADR on the
     cross-project exception.
   - Done when: an acceptance thread from a confirmed wave appears under its package, a link in
     thread content is never followed, and no listing of the other project happens.
   - Dependencies: 0, 5.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: acceptance runs in another project launched by coordinate; read the concept's section One project at a time"`
9. **Coordinated acceptance.**
   - Goal: the whole flow is proven on a real concept.
   - Scope: the recorded manual baseline on a fixture concept with two independent packages and one
     dependent package; a T3 acceptance run with an equivalent concept on a GitHub and a Gitea test
     repository, measuring interaction rounds and lead time against the targets, and runner load
     for the cap default. The Gitea fixture uses plans without requirement deltas.
   - Done when: the baseline is recorded first, and the run takes all three packages through
     confirmed merges on both forges and records lead time to the last ready PR and interaction
     rounds through merge against the targets.
   - Dependencies: 0, 1, 2, 3, 4, 5, 6.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated acceptance run on GitHub and Gitea; read the concept's Problem and motivation success measure"`

## Concept review

**Result:** Approved

The result records the third deep concept review of 2026-12-26, run against `develop` with the
recorded results of work package 0. The decisions of the two earlier reviews remain part of the
concept unless a finding below changes them. This round found 15 points. Five needed a decision; the
rest were incorporated.

| Area                  | Critical | Important | Note | Outcome                                                  |
| --------------------- | -------- | --------- | ---- | -------------------------------------------------------- |
| Product fit           | 0        | 1         | 0    | decided                                                  |
| Scope                 | 0        | 0         | 1    | incorporated                                             |
| Technical feasibility | 1        | 5         | 2    | decided (acceptance runs), rest incorporated             |
| Data and security     | 0        | 3         | 0    | decided (republication, runtime mode), rest incorporated |
| Risks                 | 0        | 0         | 0    | covered by the findings in the other areas               |
| Roadmap               | 0        | 2         | 0    | decided (release), rest incorporated                     |

Findings:

- **Critical – acceptance runs without proof of origin or launch authority:** `delegatedFrom` is
  never returned, and a coordinated thread starting another thread broke the launch-wave rule.
  Decided: `coordinate` launches acceptance runs as entries of a confirmed wave, so no origin check
  is needed.
- **Important – results of work package 0 missing:** incorporated in the verified context, the
  technical direction, the risks and the roadmap. `workflowRun` and `delegatedFrom` are no longer
  used.
- **Important – thread status misread as progress:** a gate that waits for CI ends its turn, and a
  waiting thread reads as running. Incorporated: separate rules for finished, active, host-waiting
  and stalled threads.
- **Important – unpublished plans without a known location:** incorporated: the record names the
  worktree and the plan, and `cleanup` protects them.
- **Important – revised plans published unseen:** decided: a continuation never publishes;
  `coordinate` republishes after the developer's confirmation.
- **Important – control lines without a check:** incorporated: a helper checks them against the
  coordination record, as a cooperative guard.
- **Important – required runtime mode not named:** decided: `full-access`, stated in the approval
  view.
- **Important – requirement deltas on Gitea:** incorporated: a manual merge handback, and Gitea
  fixtures without deltas.
- **Important – required settings not stated:** incorporated: `coordinate` checks them before the
  first launch.
- **Important – interaction target not reachable:** decided: one `coordinate` call is one round,
  with a target of four for independent and six for dependent packages.
- **Important – acceptance shape against the readiness rule:** incorporated: two independent
  packages and one dependent package, and work package 5 merges the prerequisite outside
  `coordinate`.
- **Important – one release for everything:** decided: packages ship one by one; work package 9 is
  the acceptance and does not wait for work packages 7 and 8.
- **Note – scheduled step duplicates the portfolio view:** incorporated: the schedule runs
  `overview <concept>`.
- **Note – claim promised too much:** incorporated: it covers coordinated launches only.
- **Note – build targets:** incorporated: the text no longer names single builds.

## Open points

- No open points.
