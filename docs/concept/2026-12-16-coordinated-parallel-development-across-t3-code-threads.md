# Coordinated parallel development across T3 Code threads

**Concept status:** Elaborated
**Source:** effective-flow concept

## Approval view

- **Outcome.** After the developer approves a concept, its work packages are planned, implemented
  and taken through the merge gate in parallel T3 Code threads. The developer approves the
  concept, answers collected questions, confirms each plan's publication and intent, and
  confirms merges.
- **Two entry points.** `overview` gains a read-only portfolio view of one concept on every host.
  A new tool, `coordinate` for now, uses the same derivation to start threads and bundles every
  decision. Outside T3 Code it recommends invocations instead.
- **No coordinator thread.** Each call derives the state from the concept, plans, PRs, approvals
  and a local coordination record. That record holds launches and the developer's typed,
  digest-bound decisions, so compaction or a restart loses nothing.
- **Bundled interaction.** Planning threads ask nothing and publish nothing; the deep plan review
  always runs. The inbox collects answers, per-plan publication and intent approval. A dependent
  plan is planned early but offered for approval only after its prerequisite has merged.
- **Autonomy.** Implementation threads run autopilot to a draft PR and merge-gate with `no-merge`.
  Merge-gate questions come back as structured items. A confirmed merge runs in its own thread,
  authorized for exactly that PR.
- **Authority.** A launch prompt carries authority only through a closed set of control lines,
  written by an interactive `coordinate`. Scheduled launches carry none.
- **Schedule.** An optional T3 schedule starts planning threads only and reports the inbox in its
  own thread. It never publishes, approves, answers, merges or starts an implementation.
- **Boundaries.** At most three coordinated threads run by default. Overlapping plans run one
  after another unless the developer releases them. Stalled or failed threads become decisions.
- **One project.** A portfolio covers exactly one T3 Code project. An acceptance run in another
  project counts only when T3's origin field ties it to a thread of this portfolio.
- **Privacy.** `coordinate` never lists threads. It reads only threads named in the coordination
  record, by ID. The bans in `focus` and `retro` stay unchanged.
- **Risks.** Host facts are still unverified, coordinated threads can still stop at tool
  permission prompts, and parallel plans can pick colliding requirement IDs.
- **Scope.** This is Effective Flow 2.1. Runs outside coordination behave as in 2.0. The concept,
  plan, publication, unattended-planning, approval and overview contracts are amended.
- **Expected checks.** Unit tests for the derivation, readiness and claims. A guard that a
  scheduled step makes no decision. A T3 acceptance run with three dependent packages that
  measures interaction rounds and lead time.

## Problem and motivation

Effective Flow 2.0 takes one plan at a time from approval to a draft PR. A concept with many work
packages, like the twelve packages of the 2.0 concept with their prerequisites, still needs a
person to keep the whole picture in mind. That person decides which package can start, opens a
thread for it, watches when a plan is ready and starts the next step after each merge.

Parallel runs make this worse instead of better. According to the developer's runtime analysis of
two parallel `build` runs on 2026-12-16, about 30 of 110 minutes per thread were spent waiting
for answers. Each thread asked five or six separate questions. Parallel threads blocked each other
because the developer could answer only one at a time. Plain yes/no gates are part of this, for
example whether to start the deep plan review or publish the plan as a draft PR.

The developer wants to step in only where human judgment is required: approving the overall
concept, answering real questions, approving each plan's publication and intent, and deciding
merges. Everything else should run as parallel as dependencies and overlaps allow. At any time the
developer wants an answer to three questions: What is the status? What is waiting for me? What is
blocked?

**Success measure.** The acceptance run with three dependent packages measures two values:

- **Developer interaction rounds per package**, counting inbox rounds and any prompt inside a
  thread. Target: at most three rounds from concept approval to merge (answers, publication and
  approval, merge) for a package whose revision raises no new open points. A permission prompt
  inside a thread counts as a miss.
- **Lead time** from concept approval to the last ready PR, compared with the same packages driven
  by hand in separate interactive threads. Target: shorter than the manual run.

The 30-of-110-minute figure comes from interactive `build` runs. It motivates the work but is not
the baseline for the coordinated plan-to-autopilot path.

### Verified context

- `overview` (`src/tools/overview.md`, `docs/adr/overview-session-awareness.md`) gives one
  read-only status card for one subject, including the whole project. On T3 Code it makes one
  `t3_thread_list` call for the current project, with at most 30 threads by its own contract. It
  reads the content of at most three verified matching threads within 24,000 characters, and
  reads review details for at most three PRs. It is the only tool allowed to list sessions.
- `src/scripts/overview-core.mjs` already matches plans to concept packages through the
  `Work package N of …` handoff prose and knows the next step `concept-unplanned-package`. It is
  a large module that imports non-leaf cores. `src/scripts/concept-facts-core.mjs` parses package
  numbers and handoffs, but not dependencies, which the concept contract keeps as free prose.
- Concept approval (`src/shared/plan-approval.md`, "Concept approval") and plan intent approval
  (`docs/adr/human-intent-approval.md`) are checked with `plan-approval.mjs verify`. Plan
  approval accepts a local receipt or forge evidence on the plan PR; a concept approval exists
  only as a local receipt. The approval offer applies only to a settled plan with zero open
  points. It runs its own checkpoint, including an overlap refresh and a whole-file hash compare
  against the plan PR head. Its offer sites are listed exhaustively.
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
  (`docs/adr/parallel-issue-planning.md`) are create-only and keyed by target and issue.
- Requirement deltas (`src/shared/requirement-deltas.md`) bind a change to a requirement's hash
  at the target base. An ID that a prerequisite only adds is unknown at that base, and a merged
  prerequisite makes the hash stale.
- `autopilot` (`src/tools/autopilot.md`) takes one plan or plan PR to a draft PR and never asks,
  marks the PR ready or merges. It assumes the plan was deep-reviewed before approval. The 2.0
  concept deferred a queue of approved plans in dependency order (Option 6b) as "a later
  addition", and allows a schedule to start autopilot only in an explicitly authorized mode.
- `merge-gate` (`src/tools/merge-gate.md`) takes merge authority only from its configuration,
  its gated completion answer or a relayed completion answer. A `no-merge` limit forces `report`.
  Structured `BLOCKED-USER` items exist for a relayed run whose caller is in the same session. A
  non-interactive run cannot mark a draft ready.
- The overlap advisory of package 9 (`src/shared/plan-overlap.md`) covers the target branch and
  open plan PRs. Non-interactive callers get only the local scope, and the advisory is never
  persisted.
- T3 mechanisms already exist for launching a publication thread (`t3_thread_launch`), linking
  PRs, waking on PRs and delegating leaves (`delegate_task`). The developer guide states that
  `t3_thread_launch` records no origin (`docs/developer-guide/t3-acceptance-runs.md`), while the
  host's tool schema on 2026-12-16 exposes `delegatedFrom`, `workflowRun`, an idempotent
  `clientRequestId`, an `outputSchema` and an inherited `runtimeMode`. None of these is verified
  in the product yet. `t3_thread_send` has no authenticated binding to a run
  (`docs/adr/merge-gate-coordination.md`, status Proposed).
- Session titles (`src/shared/session-title-checkpoints.md`) only move forward and stop after the
  first failed rename. Runs under an unattended envelope never rename. Titles are a hint, never
  reliable state.
- No limit on parallel threads exists. Runner capacity has one wait budget per run
  (`validation.capacityWaitBudgetMinutes`). No mechanism detects a hung thread.
- Branch model (`docs/adr/effective-flow-project-setup.md`): work for a release lands on an
  integration branch such as `effective-flow/2.0-integration` through squash-merged PRs. A plan
  names that branch in its `**Base branch:**` header.

## Target users and use cases

- **Solo maintainer with many parallel packages (primary):** approves a concept once and has
  every ready package planned in parallel. They answer questions, confirm publications, approve
  plans and confirm merges in bundled rounds instead of thread by thread.
- **Same maintainer returning after a break or a restart:** asks `overview` or `coordinate`
  for the status and immediately sees which packages wait for them, which are running and which
  are blocked or stalled, without reading any thread.
- **Maintainer away from the desk:** a scheduled step keeps planning ready packages and reports
  the inbox in its own thread, so the next sitting starts with a full inbox instead of idle work.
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
appear, matched through the plan back-reference or the existing handoff prose.

### Two entry points, one derivation

- **`overview <concept>` portfolio mode (read-only).** It shows the portfolio as one table plus
  three lists: waiting for the developer, blocked, and running. It suggests one next step,
  usually `coordinate`. On every host it works from files and the forge; on T3 Code it adds the
  facts of threads the coordination record names. Portfolio mode has its own read budgets, sized
  for a portfolio of about a dozen packages. `overview`'s other modes keep their current reads.
- **`coordinate <concept>` (acting).** It derives the same portfolio, then:
  - **Inbox.** It presents everything that waits for the developer in one bundled round. That
    covers open plan questions, per-plan publication with each plan's findings and audience, plan
    intent approvals with their approval views and overlap advisories, merge-gate questions,
    PRs ready to merge, and stalled, failed or host-waiting threads with their options. Each
    approval offer runs its own checkpoint in sequence, on the plan PR head checked out in a
    worktree owned by the run. A single offer can end early, for example when an overlap is new.
  - **Apply.** It records decisions in the coordination record and approvals as receipts, which
    makes `coordinate` a new approval offer site. It publishes confirmed plans and starts
    continuation threads with the answers. It starts a merge thread for each confirmed merge.
  - **Launch.** It runs a fresh overlap check on the forge, then starts threads for every ready
    package within the cap.

### Coordinated threads

An interactive launch starts with the required runtime mode and carries a closed set of
control lines: the package reference, `no-merge`, an answer block bound to the plan's bytes hash
and open-point IDs, and an authorization for exactly one object. Nothing else in a launch prompt
carries authority. Scheduled launches carry only the package reference.

- **Planning thread.** It runs `plan` for one package in its own worktree on the integration base,
  under a new coordinated envelope that carries the package reference instead of an issue. It
  asks nothing, always runs the deep plan review and publishes nothing. Every decision-requiring
  question becomes an open point in the plan. The thread ends at "waiting for answers" or
  "waiting for publication and approval".
- **Continuation thread.** It works on the plan's branch and applies the answer block only if the
  plan still matches the bound hash. It revises the plan, runs the plan review again and
  republishes through the existing republication arm when the plan is already published. A
  continuation also refreshes a dependent plan's delta bases after its prerequisite has merged.
- **Implementation thread.** It runs `autopilot --plan-pr <N>` to a draft PR, then merge-gate
  under `no-merge`. Merge-gate's `BLOCKED-USER` items, including the ready-for-review decision,
  return as the thread's structured result; `coordinate` relays the answers in a continuation.
- **Merge thread.** For a merge the developer confirmed in the inbox, it runs merge-gate with merge
  authority for exactly that PR. The CI waits happen there, not in the developer's session.

### Readiness and order

- **Planning:** a package can be planned once the concept is approved and the plans of its
  prerequisites are approved, so the dependent plan builds on known intent.
- **Approval:** a dependent plan is offered for approval only after its prerequisites have
  merged into the integration base and a continuation has refreshed its delta bases.
- **Implementation:** a package can be implemented once its own plan is approved.
- **Overlap:** when the overlap check names two plans touching the same requirements, the later
  package waits for the earlier one's merge, unless the developer releases it. The release is a
  recorded decision bound to that overlap's match set.

The delivery-time delta checks of 2.0 stay in force.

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

The developer interacts in only three places: the concept approval (2.0, unchanged), the bundled
inbox of the interactive `coordinate`, and optionally the thread links the inbox shows for context.
A coordinated thread that stops at a host permission prompt appears as "needs you in this thread",
separate from a stalled thread, which has had no update past the configured threshold.

The scheduled step starts planning threads within the cap and reports the inbox as the result of
its own T3 scheduled task. Publication, approvals, answers, implementation launches and merges wait
for the next interactive call, which also runs the overlap check against the forge.

## Scope

### In scope (first version)

The developer chose the full scope for 2.1, with acceptance per work package.

- `overview` portfolio mode for one concept on every host, with thread facts on T3 Code.
- A new exposed tool `coordinate` with the bundled inbox, per-plan publication and approval,
  answers through continuation threads, merge threads, launches within the cap, and
  recommendations instead of launches outside T3 Code.
- Machine-readable package dependencies in the concept roadmap and a plan back-reference to its
  concept package.
- A coordinated envelope for `plan` without an issue, with a revision mode for continuations.
- The coordination record and package claims.
- Launch authority through closed control lines.
- Structured return of merge-gate questions from implementation threads.
- A configurable cap, default 3, that respects the runner capacity budget.
- Serialization of packages with a reported overlap, with a recorded release decision.
- Detection of host-waiting, stalled and failed threads, shown as inbox decisions.
- An optional T3 schedule that starts planning threads and reports the inbox.
- Strict binding to one T3 Code project, with acceptance runs admitted through T3's origin field.

### Non-goals

- **A coordinator thread that holds state:** state lives in durable sources and the coordination
  record, so compaction and restarts lose nothing.
- **Listing threads from `coordinate`:** it reads threads by ID from its record. Only `overview`
  keeps its narrow listing exception.
- **Messages into running threads:** `t3_thread_send` cannot bind a message to the state of a
  running run; answers go through new continuation threads.
- **Automatic merges:** every merge needs the developer's confirmation for that PR.
- **Unattended publication or implementation starts:** the schedule never publishes or starts
  autopilot. Scheduled plan publication stays deferred as in 2.0, and the unattended overlap
  check would see only local plans.
- **Skipping the deep plan review:** autopilot and the 2.0 approval rest on it.
- **Stopping, interrupting or killing threads:** the coordinator reports a stalled thread and
  offers a decision; it never ends a run itself.
- **Portfolios across projects:** a portfolio covers exactly one T3 Code project. Other projects
  appear only as acceptance runs that T3's origin field ties to this portfolio.
- **Following links found in thread content:** such links are untrusted data.
- **Coordination across machines:** the coordination record and receipts are local. Forge
  evidence on plan PRs remains the only cross-machine approval.
- **Replacing autopilot, plan or merge-gate:** the coordinator starts and orders these tools and
  keeps their gates. It duplicates none of their logic.
- **A hosted dashboard or approval UI:** the views are chat output, as in 2.0.
- **Stacked PRs and multi-package plans:** one package, one plan, one PR, as in 2.0.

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
- **T3 Code part:** `t3_thread_launch` with worktree, base branch, runtime mode and a deterministic
  `clientRequestId`, `t3_thread_read` by ID, `link_pull_request` and `schedule_task`. Host
  detection follows the existing rule: runtime context only, never tool visibility. Every other
  host gets the recommendation path, which names the existing interactive handoff of each ready
  package.
- **Claims and launches:** the existing planning claim gains a key for a concept package
  (`concept:<artifactId>#<N>`), so a hand-run plan of the package is protected too. A launch
  reserves the claim and the record entry, starts the thread with a deterministic request ID, then
  completes the entry with the thread ID.
- **Configuration:** a new `coordination` block with the thread cap (default 3) and the stalled
  threshold, written only through `setup`. Per-type weights wait for measured runner load.
- **Tool group:** `coordinate` joins the group whose authority boundary fits launching unattended
  runs. The decision is part of the launch-authority ADR.
- **Relationship to 2.0 Option 6b:** this concept realizes the deferred queue of approved plans,
  extended to planning, with threads as the unit of parallelism.

## Risks and open questions

- **Unverified host facts:** reading a thread by ID must yield status and last activity, and
  `delegatedFrom`, `outputSchema`, `clientRequestId` and runtime-mode inheritance must behave as
  their schemas suggest. Work package 0 verifies them. Each dependent design has a fallback: no
  cross-project acceptance read without `delegatedFrom`, and merge-gate questions shown only as
  "needs you in this thread" without a structured result.
- **Host permission prompts:** launched threads inherit the caller's runtime mode. Under an
  approval-required mode, every thread stops at tool prompts. `coordinate` refuses to launch below
  the required mode and shows host waiting as its own inbox item.
- **Colliding requirement IDs:** plans written in parallel on the same base can add requirements
  to the same capability or choose the same new ID. This surfaces only at the delivery-time delta
  check after the first merge, because the overlap advisory compares only existing plans.
- **Re-approval cost:** refreshing a dependent plan's delta bases after the prerequisite merges
  changes its digest. The approval round for dependent plans therefore always follows that merge.
- **A second unattended planning path:** planning without an issue sits beside the issue path. The
  coordinated envelope must share the unattended-planning core and the claim mechanism, or the two
  contracts drift apart.
- **Cap default:** three running coordinated threads is a cautious default. The acceptance run
  measures runner load before it rises.
- **Shared runtime state across T3 projects:** several T3 projects can point at one repository and
  share `RUNTIME_STATE_ROOT`. Every record entry carries its project so that foreign entries stay
  out of the derivation.
- **Integration base drift:** parallel branches on the same integration base can conflict after
  each merge. Merge-gate's update and conflict handling must hold under many sequential merges.
- **Size of 2.1:** the full scope touches many 2.0 contracts. Each work package carries its own
  acceptance so that a failing boundary does not block the rest.
- **ADR candidates:**
  - coordination without a coordinator thread, with a coordination record that holds typed
    developer decisions (it rules out a class of designs and defines what may persist);
  - authority of coordinator-launched prompts through closed control lines, including the tool
    group of `coordinate` (it defines who may authorize unattended work);
  - the readiness rule "plan early, approve after the prerequisite merges" (a durable trade-off of
    concurrency against re-approval);
  - the coordinated envelope for `plan` without an issue (it changes the unattended planning
    contract);
  - structured return and relay of merge-gate questions across threads (a new cross-thread
    protocol);
  - acceptance runs in another project admitted through T3's origin field (it crosses the project
    boundary);
  - amend in place: `docs/adr/human-intent-approval.md` for `coordinate` as an offer site, and
    `docs/adr/overview-session-awareness.md` for portfolio mode and its read budgets.

## Roadmap and work packages

The packages target the 2.1 line on top of the released 2.0 state; each plan names its base
branch. Dependencies are written as package numbers.

0. **Verify the T3 host facts.**
   - Goal: every T3 mechanism the concept relies on is verified before anything is built on it.
   - Scope: reading a thread by ID (status, last activity, linked PRs), `delegatedFrom` and
     `workflowRun` across projects, `outputSchema` results, `clientRequestId` idempotence and
     runtime-mode inheritance of `t3_thread_launch`. Record the results in the developer guide.
   - Done when: each fact is recorded as confirmed or refuted with the date and host version, and
     the outdated "records no origin" statement is corrected or confirmed.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 0 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: verify the T3 host facts for coordinated threads; read the concept's Risks and open questions"`
1. **Package dependencies and plan back-reference.**
   - Goal: a reader can derive package order and the plan of each package without parsing prose.
   - Scope: a machine-readable dependency line in the concept roadmap contract, written by the deep
     concept review; parsing it in `concept-facts-core.mjs`; a plan header field that names the
     concept and package.
   - Done when: an existing concept with prose dependencies still parses, a new concept's
     dependencies parse exactly, and a plan written from a handoff carries the back-reference.
   - Dependencies: none.
   - Handoff: `effective-flow plan "Work package 1 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: machine-readable package dependencies and a plan back-reference to its concept package; read the concept's section A portfolio, derived on every call"`
2. **Portfolio derivation and overview portfolio mode.**
   - Goal: the developer sees the state of every package of one concept on any host.
   - Scope: the leaf `portfolio-core.mjs` with package states and readiness rules; the matcher moved
     into a leaf module; the schema and read of the coordination record; `overview <concept>`
     portfolio mode with its own read budgets and thread facts read by ID on T3 Code; the
     amendment of the overview session-awareness ADR.
   - Done when: a concept with packages in every state, including packages handled outside
     coordination, yields the right table and lists on T3 Code and on a host without T3.
   - Dependencies: 0, 1.
   - Handoff: `effective-flow plan "Work package 2 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: shared portfolio derivation and the read-only overview portfolio mode; read the concept's sections A portfolio, derived on every call and Readiness and order"`
3. **Coordination record writes and package claims.**
   - Goal: launches happen once, and developer decisions survive between calls.
   - Scope: guarded, create-only writes of launches and typed, digest-bound decisions with the T3
     project; the concept-package key of the planning claim, including prune and cleanup; the
     two-step launch; the ADR on coordination without a coordinator thread.
   - Done when: two concurrent launches of one package start one thread, a failed launch leaves
     no unrecoverable entry, a decision bound to a changed digest no longer applies, and cleanup
     handles orphaned package claims.
   - Dependencies: 2.
   - Handoff: `effective-flow plan "Work package 3 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordination record writes and planning claims keyed by concept package; read the concept's sections A portfolio, derived on every call and Technical direction"`
4. **Coordinated planning envelope and launch authority.**
   - Goal: a package can be planned and revised without any question in its thread.
   - Scope: the coordinated envelope for `plan` with a package reference instead of an issue,
     sharing the unattended-planning core; always the deep review, no publication, open questions
     written into the plan; the revision mode with a hash-bound answer block and republication;
     the closed control lines; the ADRs on the envelope and on launch authority.
   - Done when: a planning run asks nothing and ends with open points or a settled plan, a stale
     answer block is refused, and a launch prompt without valid control lines authorizes nothing.
   - Dependencies: 1, 3.
   - Handoff: `effective-flow plan "Work package 4 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated planning envelope without an issue, revision mode and closed launch control lines; read the concept's section Coordinated threads"`
5. **`coordinate`: inbox, approvals and planning launches.**
   - Goal: the developer handles every planning decision of a concept in one place.
   - Scope: the exposed tool and its catalog entry; the inbox with answers, per-plan publication
     and sequential approval offers on plan PR heads; recorded overlap releases; planning and
     continuation launches within the cap, including the delta refresh after a prerequisite
     merges; runtime-mode refusal; host-waiting and stalled detection; the `coordination` setup
     block; the recommendation path on other hosts; the amendment of the human-intent-approval ADR.
   - Done when: a concept with three dependent packages reaches approved plans with one inbox round
     per step, every launch stays within the cap, and a host without T3 receives correct
     invocations.
   - Dependencies: 2, 3, 4.
   - Handoff: `effective-flow plan "Work package 5 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: the coordinate tool with bundled inbox, approvals and planning launches; read the concept's sections Two entry points, one derivation and Interaction model"`
6. **Implementation and merge threads.**
   - Goal: approved plans become ready PRs in parallel, and merges need only one confirmation each.
   - Scope: implementation threads with autopilot and merge-gate under `no-merge`; structured return
     of `BLOCKED-USER` items and their relay through continuations; merge threads authorized for
     one PR; dependent packages released after their prerequisite merges; the ADR on cross-thread
     merge-gate questions.
   - Done when: two independent approved plans run in parallel to merge-gate, a merge-gate
     question reaches the inbox and its answer reaches the thread, and no implementation thread
     merges.
   - Dependencies: 5.
   - Handoff: `effective-flow plan "Work package 6 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: implementation and merge threads with structured merge-gate questions; read the concept's section Coordinated threads"`
7. **Scheduled planning step and notification.**
   - Goal: planning continues while the developer is away, and the inbox reports itself.
   - Scope: a `schedule_task` setup for the non-deciding step; planning launches only, without
     control lines; the inbox report as the scheduled task's result; a guard that the step
     publishes, approves, answers, merges and implements nothing.
   - Done when: a scheduled run starts ready planning threads within the cap, reports the inbox,
     and the guard holds against a crafted scheduled prompt.
   - Dependencies: 5.
   - Handoff: `effective-flow plan "Work package 7 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: scheduled planning step and inbox notification; read the concept's sections Interaction model and Non-goals"`
8. **Acceptance runs in another project.**
   - Goal: an acceptance run in a separate project shows up under its package.
   - Scope: admitting threads through `delegatedFrom` into the record, reading them by ID, and the
     fallback to the package's PR; the ADR on the cross-project exception.
   - Done when: an acceptance thread started from a package thread appears under that package, a
     thread with a planted link but no origin stays invisible, and no listing of the other project
     happens.
   - Dependencies: 0, 6.
   - Handoff: `effective-flow plan "Work package 8 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: acceptance runs in another project admitted through the T3 origin field; read the concept's section One project at a time"`
9. **Coordinated acceptance and release of 2.1.**
   - Goal: the whole flow is proven on a real concept before release.
   - Scope: a T3 acceptance run with a small concept of three dependent packages, measuring
     interaction rounds and lead time against the targets, and runner load for the cap default;
     the 2.1 release through release-please.
   - Done when: the run takes all three packages through confirmed merges, records lead time to
     the last ready PR and interaction rounds through merge against the targets, and releases 2.1.
   - Dependencies: 0, 1, 2, 3, 4, 5, 6, 7, 8.
   - Handoff: `effective-flow plan "Work package 9 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: coordinated acceptance run and release of Effective Flow 2.1; read the concept's Problem and motivation success measure"`

## Concept review

**Result:** Approved

The result records the deep concept review of 2026-12-16. Before it, a self-check on the draft
found 17 points; they were incorporated or became decisions, and the decisions are part of the
concept above.

| Area                  | Critical | Important | Note | Outcome                                                                      |
| --------------------- | -------- | --------- | ---- | ---------------------------------------------------------------------------- |
| Product fit           | 0        | 2         | 0    | incorporated                                                                 |
| Scope                 | 0        | 1         | 1    | decided (full scope), rest incorporated                                      |
| Technical feasibility | 2        | 6         | 1    | decided (record, readiness, merge-gate, claims, location), rest incorporated |
| Data and security     | 1        | 3         | 1    | decided (publication, authority, listing, origin field), rest incorporated   |
| Risks                 | 0        | 1         | 2    | decided (notification, cap), rest incorporated                               |
| Roadmap               | 0        | 1         | 0    | incorporated                                                                 |

Findings:

- **Critical – publication consent:** a concept-wide confirmation cannot cover first
  publications bound to each plan's bytes and findings, nor scheduled publication. Decided:
  planning threads never publish; publication is a per-plan inbox item with its findings.
- **Critical – decisions without a home:** overlap releases, answers to stalled packages and
  pending answers had no durable place. Decided: a coordination record holds typed, digest-bound
  decisions, written only by an interactive `coordinate`.
- **Critical – readiness against requirement deltas:** planning against an unmerged
  prerequisite makes delta bases unknown or stale. Decided: plan early, offer approval only after
  the prerequisite merged and a continuation refreshed the bases.
- **Important – merge-gate in implementation threads:** questions had no route and configured
  merges could happen. Decided: `no-merge` plus structured return of `BLOCKED-USER` items; merges
  run in merge threads authorized for one PR.
- **Important – authority of launch prompts:** decided: closed control lines from an interactive
  `coordinate` only; scheduled launches carry none.
- **Important – listing limit:** decided: `coordinate` never lists and reads its threads by ID.
- **Important – overview budgets:** incorporated: portfolio mode has its own read budgets and
  amends the overview ADR.
- **Important – bundled approval is not one question:** incorporated: offers run in sequence on
  plan PR heads checked out in worktrees owned by the run, and a single offer can end early.
- **Important – continuation contract:** incorporated: revision mode, republication arm and an
  answer block bound to the plan's hash and open points.
- **Important – host permission prompts:** incorporated: required runtime mode, host waiting as
  its own inbox item, separate from stalled.
- **Important – success measure:** incorporated: interaction rounds per package and lead time with
  explicit targets.
- **Important – size of the first version:** decided: full scope in 2.1, with acceptance per work
  package.
- **Important – duplicate launches and claims:** decided: planning claims keyed by concept package
  and a two-step launch with a deterministic request ID.
- **Important – cross-project link injection:** decided: admission only through T3's origin
  field; links in content are never followed.
- **Important – location and ownership:** decided: new leaf `portfolio-core.mjs`; the
  `coordinate` CLI owns only writes.
- **Important – "changes nothing in 2.0":** incorporated: the view names the amended contracts.
- **Important – ADR candidates:** incorporated: three added, two moved to in-place amendments, the
  session-title candidate dropped.
- **Note – shared runtime state across T3 projects:** incorporated: record entries carry their
  project.
- **Note – notification:** decided: the scheduled task's own result reports the inbox.
- **Note – cap default:** decided: 3, changeable through `setup`, raised only after measurement.
- **Note – colliding requirement IDs:** incorporated as a risk.
- **Note – fallback and uncoordinated packages:** incorporated: the fallback names the existing
  handoff, and the derivation tolerates packages handled outside coordination.

## Open points

- No open points.
