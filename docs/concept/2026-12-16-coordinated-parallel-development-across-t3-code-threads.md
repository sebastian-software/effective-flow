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
  always runs. The inbox collects answers, per-plan publication and intent approval. A dependent
  plan is planned early but offered for approval only after its prerequisite has merged.
- **Autonomy.** Implementation threads run autopilot to a draft PR and a non-interactive
  merge-gate under `no-merge`, which only reports blockers. Ready for review and every merge-gate
  question move to the inbox. A confirmed merge runs in its own thread, authorized for that PR.
- **Authority.** A thread starts only after the developer confirms its launch wave in an
  interactive `coordinate`. A launch prompt carries authority only through a closed set of
  control lines that this confirmed call writes.
- **Schedule.** An optional T3 schedule only reports the inbox in its own thread. It starts no
  thread and never publishes, approves, answers, merges or starts an implementation.
- **Boundaries.** At most three coordinated threads run by default. Overlapping plans run one
  after another unless the developer releases them. Stalled or failed threads become decisions.
- **One project.** A portfolio covers exactly one T3 Code project and targets `delivery.baseBranch`
  (`develop`). An acceptance run in another project counts only when T3's origin field ties it to
  a thread of this portfolio. Hidden-mode repositories get the read-only view only.
- **Privacy.** `coordinate` never lists threads. It reads only threads named in the coordination
  record, by ID. The bans in `focus` and `retro` stay unchanged.
- **Risks.** Some host facts are still unverified, coordinated threads can still stop at tool
  permission prompts, and parallel plans can pick colliding requirement IDs.
- **Scope.** The next minor release after 2.1.0. Runs outside coordination behave as in 2.1. The
  concept, plan, publication, unattended-planning, approval, overview and merge-gate contracts
  are amended.
- **Expected checks.** Unit tests for the derivation, readiness and claims. A guard that the
  scheduled step decides and launches nothing. A T3 acceptance run with three dependent packages
  on GitHub and Gitea that measures interaction rounds and lead time.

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

**Success measure.** The acceptance run with three dependent packages measures two values:

- **Developer interaction rounds per package**, counting inbox rounds, launch-wave confirmations
  and any prompt inside a thread. Target: at most four rounds from concept approval to merge
  (launch, answers, publication and approval, merge) for a package whose revision raises no new
  open points. A launch wave that covers several packages counts once for each of them. A
  permission prompt inside a thread counts as one miss for that thread's package.
- **Lead time** from concept approval to the last ready PR. The baseline is a manual run of an
  equivalent three-package fixture concept in the same test repository, driven by hand in
  separate interactive threads and recorded before the acceptance run, with the same host
  version and model pins. Target: shorter than that baseline.

The 30-of-110-minute figure comes from interactive `build` runs. It motivates the work but is not
the baseline for the coordinated plan-to-autopilot path.

### Verified context

Checked against `develop` at the 2.1.0 release on 2026-12-26.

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
  republication. Scheduled plan publication is deferred (`docs/adr/plan-only-unattended-publication.md`).
  No setting pre-decides the deep-review question.
- Unattended `plan` (`src/shared/unattended-planning.md`) requires an issue, always delegates the
  deep review, refuses revision and writes no branch or forge object. Planning claims
  (`docs/adr/parallel-issue-planning.md`) are create-only and keyed by target and issue. Issue
  state sync (`docs/adr/file-only-plans-issue-state-sync.md`) mirrors plans that name an issue;
  coordinated plans name none.
- Requirement deltas (`src/shared/requirement-deltas.md`) bind a change to a requirement's hash
  at the target base. An ID that a prerequisite only adds is unknown at that base, and a merged
  prerequisite makes the hash stale.
- `autopilot` (`src/tools/autopilot.md`) takes one plan or plan PR to a draft PR and never asks,
  marks the PR ready or merges. It assumes the plan was deep-reviewed before approval. The 2.0
  concept deferred a queue of approved plans in dependency order (Option 6b) as "a later
  addition". A scheduled Issue Buddy pass with `Scheduled implementation: approved-plan-prs`
  (`docs/adr/automation-tool-category.md`) can already start `autopilot --plan-pr` on an approved
  plan PR.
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
  status check only through a listing.
- `schedule_task` facts are recorded in `docs/developer-guide/focus-schedule-evidence.md`; under
  an approval-required mode every tick needs an approval.
- Still unverified: `delegatedFrom` and `workflowRun` across projects, `outputSchema` results,
  status and last activity from a read by ID, and `notifyOnCompletion`. The developer guide still
  states that `t3_thread_launch` records no origin. `t3_thread_send` has no authenticated binding
  to a run (`docs/adr/merge-gate-coordination.md`, status Proposed).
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
  each launch (package, role, T3 project, thread, request ID, time) and each developer decision
  that must outlive a call. Decisions are typed, bound to the digest they answer (plan view,
  overlap match set, thread), timestamped and written only by an interactive `coordinate`;
- T3 thread facts, read by ID for threads named in the record: status, last update, linked PRs,
  structured results.

The record holds no conversation and no derived state, so everything else is derived again on
each call. Entries from another T3 project of the same repository are foreign: they are neither
read nor counted toward the cap. Packages planned or implemented outside coordination still
appear, matched through the plan back-reference or the existing handoff prose. This includes
autopilot runs that a scheduled Issue Buddy pass starts on an approved plan PR; they count toward
the cap while they run.

### Two entry points, one derivation

- **`overview <concept>` portfolio mode (read-only).** It shows the portfolio as one table plus
  three lists: waiting for the developer, blocked, and running. It suggests one next step,
  usually `coordinate`. On every host it works from files and the forge; on T3 Code it adds the
  facts of threads the coordination record names. Portfolio mode has its own read budgets, sized
  for a portfolio of about a dozen packages. `overview`'s other modes keep their current reads.
- **`coordinate <concept>` (acting).** It derives the same portfolio, then:
  - **Inbox.** It presents everything that waits for the developer in one bundled round. That
    covers open plan questions, per-plan publication with each plan's findings and audience, plan
    intent approvals with their approval views and overlap advisories, merge-gate blockers,
    PRs ready for review or merge, and stalled, failed or host-waiting threads with their
    options. Each approval offer runs its own checkpoint in sequence, on the plan PR head checked
    out in a worktree owned by the run. A single offer can end early, for example when an overlap
    is new.
  - **Apply.** It records decisions in the coordination record and approvals as receipts, which
    makes `coordinate` a new approval offer site. It publishes confirmed plans.
  - **Launch.** It runs a fresh overlap check on the forge, then lists the launch wave: every
    ready planning package within the cap, continuation threads with the answers, implementation
    threads for approved plans and a merge thread for each confirmed merge. The developer
    confirms the wave once; that confirmation is the user's request for these threads that the
    host rule requires. Without it, nothing starts.

### Coordinated threads

A confirmed launch inherits the caller's runtime mode and carries a closed set of control lines:
the package reference, `no-merge`, an answer block bound to the plan's bytes hash and open-point
IDs, and an authorization for exactly one object. Nothing else in a launch prompt carries
authority.

- **Planning thread.** It runs `plan` for one package in its own worktree on `delivery.baseBranch`,
  under a new coordinated envelope that carries the package reference instead of an issue. It
  asks nothing, always runs the deep plan review and publishes nothing. Every decision-requiring
  question becomes an open point in the plan. The thread ends at "waiting for answers" or
  "waiting for publication and approval".
- **Continuation thread.** It works on the plan's branch and applies the answer block only if the
  plan still matches the bound hash. It revises the plan, runs the plan review again and
  republishes through the existing republication arm when the plan is already published. A
  continuation also refreshes a dependent plan's delta bases after its prerequisite has merged.
- **Implementation thread.** It runs `autopilot --plan-pr <N>` to a draft PR, then a
  non-interactive merge-gate under `no-merge`. That run asks nothing and only reports blockers;
  it never marks the draft ready. `coordinate` reads the report and the PR state and shows
  blockers and the ready-for-review decision in the inbox.
- **Merge thread.** For a PR the developer confirmed in the inbox, it runs merge-gate with a
  launch-carried completion authority bound to exactly that PR. It marks the draft ready when the
  developer confirmed that too, handles the remaining gate rounds and merges. The CI waits happen
  there, not in the developer's session. This authority source is new to merge-gate.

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
runs. Launching and matching stay inside that project. Portfolios of different projects are never
mixed, for example Effective Flow with an unrelated product repository.

The one exception is an acceptance run that has to happen in another project, such as an
Effective Flow acceptance against a separate test repository. A coordinated thread of this
project starts it for one package, and the run counts as part of that package. The coordinator
admits such a thread only when T3's origin field (`delegatedFrom`) names a thread in its own
record. It then adds the admitted thread to the record and reads it by ID. It never lists the
other project and never follows a link found in thread content. Until the origin field is
verified, acceptance runs appear only through the package's PR.

### Interaction model

The developer interacts in only three places: the concept approval (unchanged), the bundled inbox
and launch-wave confirmation of the interactive `coordinate`, and optionally the thread links the
inbox shows for context. A coordinated thread that stops at a host permission prompt appears as
"needs you in this thread", separate from a stalled thread, which has had no update past the
configured threshold.

The scheduled step derives the portfolio and reports the inbox, including what could start, as
the result of its own T3 scheduled task. It starts no thread. Launches, publication, approvals,
answers and merges wait for the next interactive call, which also runs the overlap check against
the forge.

## Scope

### In scope (first version)

The developer chose the full scope for the next minor release after 2.1.0, with acceptance per
work package.

- `overview` portfolio mode for one concept on every host, with thread facts on T3 Code.
- A new exposed tool `coordinate` in the "Deliver changes" group with the bundled inbox, per-plan
  publication and approval, launch-wave confirmation, answers through continuation threads,
  merge threads, launches within the cap, and recommendations instead of launches outside
  T3 Code.
- Machine-readable package dependencies in the concept roadmap and a plan back-reference to its
  concept package.
- A coordinated envelope for `plan` without an issue, with a revision mode for continuations.
- The coordination record and package claims.
- Launch authority through closed control lines, written only after a confirmed launch wave.
- Non-interactive merge-gate reports from implementation threads, and a PR-bound completion
  authority for merge threads.
- A configurable cap, default 3, that respects the runner capacity budget.
- Serialization of packages with a reported overlap, with a recorded release decision.
- Detection of host-waiting, stalled and failed threads, shown as inbox decisions.
- An optional T3 schedule that reports the inbox.
- Strict binding to one T3 Code project, with acceptance runs admitted through T3's origin field.
- GitHub and Gitea for every forge-facing part.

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
- **Skipping the deep plan review:** autopilot and the 2.0 approval rest on it.
- **Stopping, interrupting or killing threads:** the coordinator reports a stalled thread and
  offers a decision; it never ends a run itself.
- **Portfolios across projects:** a portfolio covers exactly one T3 Code project. Other projects
  appear only as acceptance runs that T3's origin field ties to this portfolio.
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
  `src/scripts/`, built for Claude Code, Codex and the portable target.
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
- **T3 Code part:** `t3_thread_launch` with worktree, base branch and a deterministic
  `clientRequestId`, `t3_thread_read` by ID, `link_pull_request` and `schedule_task`, following
  the launch pattern of `src/shared/pr-publication-thread.md`. A launched thread cannot exceed the
  caller's runtime mode, so `coordinate` checks the caller's mode and refuses to launch below the
  required one. Because the only documented `clientRequestId` status check is a listing, a lost
  launch is recovered by retrying it with the same request ID. `notifyOnCompletion` is a
  candidate for waking the developer's session when a thread ends, once verified. Host detection
  follows the existing rule: runtime context only, never tool visibility. Every other host gets
  the recommendation path, which names the existing interactive handoff of each ready package.
- **Claims and launches:** the existing planning claim gains a key for a concept package
  (`concept:<artifactId>#<N>`), so a hand-run plan of the package is protected too. A launch
  reserves the claim and the record entry, starts the thread with a deterministic request ID, then
  completes the entry with the thread ID.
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

- **Unverified host facts:** reading a thread by ID must yield status and last activity, and
  `delegatedFrom`, `workflowRun`, `outputSchema` and `notifyOnCompletion` must behave as their
  schemas suggest. Work package 0 verifies them. Each dependent design has a fallback: no
  cross-project acceptance read without `delegatedFrom`, and no wake-up without
  `notifyOnCompletion`, so the developer calls `coordinate` again.
- **Untested launch wave:** the host rule is met by a confirmation the developer gives, and the
  publication thread already works this way for one thread. That one confirmation covers several
  threads, on Claude and on Codex, is unproven. Work package 0 tests it; the fallback is one
  confirmation per thread, which misses the interaction target.
- **Merge behavior in launched threads:** a repository with `mergeGate.completion: merge` lets
  every merge-gate run merge, so there `no-merge` is all that keeps an implementation thread from
  merging. A repository with `ask`, `report` or no value gives a merge thread no authority at all.
  No non-interactive run can mark a draft ready. Work package 0 tests the current behavior. If
  `no-merge` does not hold in a launched thread, implementation threads stop after autopilot and
  the gate runs only in merge threads.
- **Host permission prompts:** launched threads inherit the caller's runtime mode. Under an
  approval-required mode, every thread stops at tool prompts. `coordinate` refuses to launch below
  the required mode and shows host waiting as its own inbox item.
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
- **Size of the release:** the full scope touches many 2.x contracts. Each work package carries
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
  - acceptance runs in another project admitted through T3's origin field (it crosses the project
    boundary);
  - amend in place: `docs/adr/human-intent-approval.md` for `coordinate` as an offer site,
    `docs/adr/overview-session-awareness.md` for portfolio mode and its read budgets, and
    `docs/adr/t3-publication-thread.md` or its successor for launches beyond the publication
    thread.

## Roadmap and work packages

The packages target the next minor release after 2.1.0, delivered on `develop`; each plan names
its base branch. Dependencies are written as package numbers.

0. **Verify the remaining T3 host facts and the launch and merge behavior.**
   - Goal: every T3 mechanism and every existing launch and merge behavior the concept relies on is
     verified before anything is built on it.
   - Scope: reading a thread by ID (status, last activity, linked PRs), `delegatedFrom` and
     `workflowRun` across projects, `outputSchema` results and `notifyOnCompletion` of
     `t3_thread_launch`. Facts already recorded for the publication thread and `schedule_task`
     are cited, not probed again. Record the results in the form of
     `docs/developer-guide/t3-delegation-transport-acceptance.md` and share them with the host
     probe of `docs/concept/2026-12-18-cross-family-review-panel-member.md`. Two tests run in a
     disposable repository with `mergeGate.completion: merge`:
     - Launch wave: one confirmation starts three threads, once from Claude and once from Codex.
     - Merge behavior: a launched thread runs merge-gate with `no-merge` on a PR that is otherwise
       ready to merge; a second one runs it without that limit on another such PR. A third runs it
       non-interactively on a draft.
   - Done when: each fact is recorded as confirmed or refuted with the date and host version, and
     the outdated "records no origin" statement is corrected or confirmed. For the launch wave, the
     record states per provider whether all three threads started without a further question. For
     the merge behavior, it states whether the `no-merge` thread left its PR open, whether the
     second thread merged only its own PR, and every question or permission prompt that stopped a
     thread. A failed test selects the fallback under Risks and open questions before work
     packages 5 and 6 are planned.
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
     into a leaf module; the schema and read of the coordination record; `overview <concept>`
     portfolio mode with its own read budgets, PR facts on GitHub and Gitea and thread facts read
     by ID on T3 Code; local facts only in hidden mode; the amendment of the overview
     session-awareness ADR.
   - Done when: a concept with packages in every state, including packages handled outside
     coordination, yields the right table and lists on T3 Code and on a host without T3, against
     a GitHub and a Gitea remote.
   - Dependencies: 0, 1.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: shared portfolio derivation and the read-only overview portfolio mode; read the concept's sections A portfolio, derived on every call and Readiness and order"`
3. **Coordination record writes and package claims.**
   - Goal: launches happen once, and developer decisions survive between calls.
   - Scope: guarded, create-only writes of launches and typed, digest-bound decisions with the T3
     project; the concept-package key of the planning claim, including prune; the two-step launch
     with retry by request ID; `cleanup` classes for orphaned package claims, stale record entries
     and run-owned offer worktrees; the ADR on coordination without a coordinator thread.
   - Done when: two concurrent launches of one package start one thread, a failed launch leaves
     no unrecoverable entry, a decision bound to a changed digest no longer applies, and cleanup
     handles each orphaned item with a confirmation per item.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 3 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordination record writes and planning claims keyed by concept package; read the concept's sections A portfolio, derived on every call and Technical direction"`
4. **Coordinated planning envelope and launch authority.**
   - Goal: a package can be planned and revised without any question in its thread.
   - Scope: the coordinated envelope for `plan` with a package reference instead of an issue,
     sharing the unattended-planning core; always the deep review, no publication, open questions
     written into the plan; the revision mode with a hash-bound answer block and republication;
     the closed control lines; the ADRs on the envelope and on launch authority, including
     launch-wave confirmation.
   - Done when: a planning run asks nothing and ends with open points or a settled plan, a stale
     answer block is refused, and a launch prompt without valid control lines authorizes nothing.
   - Dependencies: 1, 3.
   - Handoff: `effective-flow plan "Work package 4 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated planning envelope without an issue, revision mode and closed launch control lines; read the concept's section Coordinated threads"`
5. **`coordinate`: inbox, approvals and planning launches.**
   - Goal: the developer handles every planning decision of a concept in one place.
   - Scope: the exposed tool and its catalog entry in "Deliver changes"; the inbox with answers,
     per-plan publication and sequential approval offers on plan PR heads; recorded overlap
     releases; the launch-wave confirmation; planning and continuation launches within the cap,
     including the delta refresh after a prerequisite merges; runtime-mode refusal; refusal in
     hidden mode; host-waiting and stalled detection; the `coordination` setup block; the
     recommendation path on other hosts; the amendment of the human-intent-approval ADR.
   - Done when: a concept with three dependent packages reaches approved plans with one inbox round
     per step, no thread starts without a confirmed wave, every launch stays within the cap, and a
     host without T3 receives correct invocations.
   - Dependencies: 0, 2, 3, 4.
   - Handoff: `effective-flow plan "Work package 5 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: the coordinate tool with bundled inbox, launch-wave confirmation, approvals and planning launches; read the concept's sections Two entry points, one derivation and Interaction model"`
6. **Implementation and merge threads.**
   - Goal: approved plans become ready PRs in parallel, and merges need only one confirmation each.
   - Scope: implementation threads with autopilot and a non-interactive merge-gate under
     `no-merge`; blockers and the ready-for-review decision read into the inbox; merge threads
     with a launch-carried completion authority bound to one PR, as an amendment of merge-gate;
     dependent packages released after their prerequisite merges; GitHub and Gitea; the ADR on
     the PR-bound completion authority.
   - Done when: two independent approved plans run in parallel to a merge-gate report, a blocker
     and the ready-for-review decision reach the inbox, a merge thread merges only its confirmed
     PR on GitHub and on Gitea, and no implementation thread marks ready or merges.
   - Dependencies: 0, 5.
   - Handoff: `effective-flow plan "Work package 6 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: implementation threads with non-interactive merge-gate reports and merge threads with a PR-bound completion authority; read the concept's section Coordinated threads"`
7. **Scheduled inbox report.**
   - Goal: the inbox reports itself while the developer is away.
   - Scope: a `schedule_task` setup for the non-deciding step; the inbox report, including what
     could start, as the scheduled task's result; a guard that the step launches, publishes,
     approves, answers, merges and implements nothing.
   - Done when: a scheduled run reports the inbox, starts no thread, and the guard holds against a
     crafted scheduled prompt.
   - Dependencies: 5.
   - Handoff: `effective-flow plan "Work package 7 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: scheduled inbox report without launches; read the concept's sections Interaction model and Non-goals"`
8. **Acceptance runs in another project.**
   - Goal: an acceptance run in a separate project shows up under its package.
   - Scope: admitting threads through `delegatedFrom` into the record, reading them by ID, and the
     fallback to the package's PR; the ADR on the cross-project exception.
   - Done when: an acceptance thread started from a package thread appears under that package, a
     thread with a planted link but no origin stays invisible, and no listing of the other project
     happens.
   - Dependencies: 0, 6.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: acceptance runs in another project admitted through the T3 origin field; read the concept's section One project at a time"`
9. **Coordinated acceptance and release.**
   - Goal: the whole flow is proven on a real concept before release.
   - Scope: the recorded manual baseline on a three-package fixture concept; a T3 acceptance run
     with an equivalent concept of three dependent packages on a GitHub and a Gitea test
     repository, measuring interaction rounds and lead time against the targets, and runner load
     for the cap default; the next minor release through release-please.
   - Done when: the baseline is recorded first, the run takes all three packages through confirmed
     merges on both forges, records lead time to the last ready PR and interaction rounds through
     merge against the targets, and the release ships.
   - Dependencies: 0, 1, 2, 3, 4, 5, 6, 7, 8.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated acceptance run on GitHub and Gitea and the next minor release; read the concept's Problem and motivation success measure"`

## Concept review

**Result:** Approved

The result records the second deep concept review of 2026-12-26, run against `develop` at the
2.1.0 release. The first review of 2026-12-16 and its decisions remain part of the concept above;
this round checked every verified-context claim against the current tree and found 16 points. Five
needed a decision; the rest were incorporated.

| Area                  | Critical | Important | Note | Outcome                                                    |
| --------------------- | -------- | --------- | ---- | ---------------------------------------------------------- |
| Product fit           | 0        | 2         | 0    | decided (tool group), rest incorporated                    |
| Scope                 | 0        | 0         | 2    | incorporated                                               |
| Technical feasibility | 1        | 4         | 1    | decided (merge-gate in threads, base branch), incorporated |
| Data and security     | 1        | 1         | 0    | decided (launch consent), rest incorporated                |
| Risks                 | 0        | 1         | 0    | incorporated                                               |
| Roadmap               | 1        | 0         | 2    | incorporated                                               |

Findings:

- **Critical – release target already shipped:** 2.1.0 was released on 2026-12-25 without this
  concept. Incorporated: the concept targets the next minor release after 2.1.0, and work
  package 9 releases it through release-please without naming a version.
- **Critical – launches without the user's request:** the host rule allows a new thread only on
  the user's request, and an unattended run cannot consent (`t3-publication-thread` ADR). Decided:
  the interactive `coordinate` asks once per launch wave; the schedule only reports the inbox and
  starts no thread.
- **Critical – merge thread without an authority source:** merge-gate accepts merge authority only
  from configuration, its gated answer or a relayed answer in the same session. A configured
  `merge` covers every PR, and any other value covers none in a launched thread. Incorporated: a
  launch-carried, PR-bound completion authority is a merge-gate amendment in scope, in work
  package 6 and as an ADR candidate.
- **Important – untested launch and merge behavior:** one confirmation for several threads and
  `no-merge` in a launched thread were assumed. Decided: work package 0 tests both, and work
  packages 5 and 6 depend on the result.
- **Important – merge-gate in implementation threads:** `BLOCKED-USER` exists only for a relayed
  run in the same session. Decided: a non-interactive merge-gate under `no-merge` only reports
  blockers; ready for review and every question move to the inbox and the merge thread.
- **Important – branch model out of date:** `develop` is the integration branch; the 2.0
  integration branch was a one-time migration. Decided: packages target `delivery.baseBranch`.
- **Important – tool group:** the Automation group never asks and never merges. Decided:
  `coordinate` joins "Deliver changes" and emits no Automation control lines.
- **Important – host facts partly verified:** the publication thread already proves launch,
  runtime-mode inheritance and request-ID retry, and `schedule_task` facts are recorded.
  Incorporated: work package 0 covers only the open facts; recovery retries by request ID instead
  of listing.
- **Important – existing building blocks:** `foundation` consumes concept facts, Issue Buddy can
  schedule autopilot on approved plan PRs, and issue state sync needs an issue. Incorporated in the
  verified context, the derivation and work package 1.
- **Important – GitHub and Gitea:** both forges are first-class. Incorporated: forge-facing parts,
  work packages 2, 6 and 9 and the expected checks cover both.
- **Important – lead-time baseline:** running the same packages twice was not specified.
  Incorporated: a recorded manual baseline on an equivalent fixture concept, and launch-wave
  confirmations count as interaction rounds.
- **Note – hidden mode:** incorporated as a non-goal: `coordinate` refuses, `overview` shows local
  facts.
- **Note – overlap advisory reach:** incorporated: it sees published plans and the invoking
  session's drafts, not sibling drafts.
- **Note – control-line wording:** incorporated: scheduled launches no longer exist.
- **Note – cleanup coverage:** incorporated: work package 3 covers stale record entries and
  run-owned offer worktrees.
- **Note – duplicate host probe:** incorporated: work package 0 shares its facts with the
  cross-family review panel concept.

## Open points

- No open points.
