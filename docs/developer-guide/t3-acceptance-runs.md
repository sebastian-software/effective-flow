# T3 acceptance runs

This guide is for maintainers who run manual Effective Flow acceptance runs on T3 Code, such as the
three `merge-gate` PR-watch runs that issue #635 required: an interactive run with running checks,
a run with a pending configured bot, and a non-interactive run whose wake arrives after the turn
ended. It records how to set such a run up, so the executing thread is intended, announced and
linked, and so reported durations are true. A later follow-up run (run 3 on
sebastian-software/sf-test-repo#14) ran in a separate top-level thread that was launched without
announcement and not linked from the parent thread; only its title was set.

## When a run needs its own thread

A run needs its own top-level thread when it must end its turn and be woken later by
`watch_pull_request` (a non-interactive `merge-gate` run, or an inline run that watches), by a
background wake of `pr-wake-wait` where the watch is rejected, or by a
delegate completion (see [classification wait timeout and resume](t3-delegation-transport-acceptance.md#classification-wait-timeout-and-resume)).
It also needs its own thread when it must start without the observer thread's watch or approval state.

Two other mechanisms cannot replace a top-level run:

- `delegate_task` children never watch, even if the brief says to babysit.
- A native sub-agent (Claude `Agent`) cannot end its turn and be woken later by a PR watch.

`t3_thread_launch` is the way to get such a thread. It still creates a top-level thread without a
parent relationship. The tool now accepts `delegatedFrom` and `workflowRun`, but as of T3 Code 0.1.18
no read returned them; the launching thread's ID appears only as the sender of the launched thread's
first message, visible through the thread read
([record](t3-thread-launch-acceptance.md#replacement-for-the-origin-field)). Every other acceptance step stays in the
current thread or in a delegated child.

The host rule allows `t3_thread_launch` only when the user asks for a new thread. A maintainer's
request for an acceptance run that this guide marks as needing its own thread counts as that
request, even without the words "new thread".

## Before launching

Print one visible line in the parent thread before launching. It names the run, why it needs a
top-level thread, and the thread title. This line is required even when the maintainer did not ask
for a new thread.

The title follows `<tool> run <n> (<mode>) <owner/repo>#<number>`, for example
`merge-gate run 3 (non-interactive) sebastian-software/sf-test-repo#14`.

## Launch prompt

The launch prompt contains:

- the parent thread's `link`, verbatim;
- the skill build under test, as version and commit;
- the run state and any no-answers instruction (for a non-interactive run);
- the test issue or PR;
- where the evidence goes (the issue or PR);
- the request that the launched thread report its own `link` and its result.

The launched thread must not launch further threads for the same run.

## Linking both ways

Right after the launch, the parent thread prints the launched thread's `link` verbatim; a thread is
named by its `link` in replies, never by title or id alone. The launched thread's prompt carries the
parent's `link`, so each thread names the other. The recorded evidence names both threads.

## Waiting and timing

Wait with `t3_thread_wait`. A return with `timedOut: true` states no elapsed time: in the
sf-test-repo#14 session two waits that requested 600000 ms each returned `timedOut: true` after
about 45 seconds, and the agent reported "ten minutes" and "over 20 minutes" although about 1.5 minutes had passed.

Report every duration from host timestamps only: thread `createdAt` and `updatedAt`, run
`startedAt` and `completedAt`, PR check completion times and wake times. Never derive a duration
from a requested timeout or an estimate.

### Waits for work started during a run

This section covers tests, builds and other work that the thread or its native sub-agents start
during a run. Launched T3 threads keep `t3_thread_wait` (the observer of a concept run is the
exception below), and PR waits keep the rules in "When a run
needs its own thread"; `Monitor` and background waits are not PR waits, with one exception: where
the host rejects `watch_pull_request`, or a `merge-gate` wait takes the no-wake switch because only
non-required checks or bots are pending, the owning thread's bounded `pr-wake-wait` background wake
is the sanctioned PR wake. A further exception applies to the no-wake stop, not to background
waits: on a build and driver the qualification record admits, a `merge-gate` wait of case N1 or N2
suspends under the ordinary host watch and starts no background wake
([ADR](../adr/t3-background-pr-wake.md)).

The observer of a concept run does not rely on `t3_thread_wait` for its package threads. Right after
`dispatch-launched` it starts one thread waiter per launch in the background, `concept-run.mjs
thread-wait`, with a limit of 60 minutes for planning and implementation threads alike and, where
the host takes one, a background timeout five minutes above it. The waiter ends on the thread's
closed ledger, on a thread that never started, at the limit, or earlier when a recorded wait that it
saw as current runs out; every wake is only a hint.
[`concept-run-thread-wait`](../../src/shared/concept-run-thread-wait.md) owns how its results are
read, when the thread itself is read and when `threadEnded: true` may be passed.

Settling or archiving a working package thread ends its background command. The observer notices this
at the next `limit`, or at a new start of the command, and sends the thread one fixed message, so
that it continues. It cannot tell settling as a wish to stop from tidying up. Whoever wants to end a
run stops it in the observer's thread.

A native sub-agent brief that the maintainer or the owning thread writes by hand carries the rule
below. Shipped worker briefs follow their `src/` contracts; a gap there goes to a separate `src/`
issue, never into an edit of the build under test during a run. The rule covers sub-agent briefs,
not the launch prompt.

The rule has three cases. The first applies to sub-agents and the owning thread alike. The second
and third apply to the owning thread only; a sub-agent's own `Monitor` or background command counts
as a wait it may not start:

- a bounded command whose result is needed in the same turn runs directly in the foreground, and
  the tool returns its result. Bounded means expected to finish within the foreground tool timeout.
  Claude Bash defaults to 120000 ms, so a longer bounded command passes an explicit `timeout`, at
  most 600000 ms. Longer work goes to the owning thread's background wait or is handed back;
- a managed background command runs through Claude Bash `run_in_background`, and `Monitor` is only
  for a run that has to react to a stream of events, not for one completion;
- the T3 thread that owns the task and can resume from it loads `t3_background_wait` with
  `ToolSearch` by that unqualified name, whatever prefix the host adds to it, passes the returned
  task ID in `taskIds`, ends its turn and resumes on the task's completion notification. Only work
  that ends on its own is registered, never a dev server or a watcher. The helper's bounded
  `pr-wake-wait` command is such work and the only PR wait registered this way, by the owning thread
  only, after a rejected watch or for a wait that took the no-wake switch. A wait that is no longer
  needed is cleared by passing the same `taskIds` with `waiting: false`; the call does not stop the
  task, which is stopped separately.

A native sub-agent is not reliably woken by background work it started, so it starts no background
work it would have to wait for. It runs bounded work in the foreground, or hands back to the owning
thread a command it has not started, together with what to check. The owning thread starts that
command, registers it and waits, so it is the only waiter and a sub-agent never waits next to it.

The shipped workflows apply that hand-back as a mechanism, not only as a brief rule: a gate-running
worker whose handoff carries `Deferred gate: top-level` returns the combined gate as a
`Deferred commands:` entry, and the top-level thread re-derives, starts, records and awaits it
(`src/shared/top-level-gate-run.md`; rationale in the
[architecture guide](architecture.md#delegation-mandate) and
[`top-level-gate-runs.md`](../adr/top-level-gate-runs.md)). The mechanism is active only on a host
row of `src/scripts/long-check-host-qualification.json` that is `qualified` (or a `candidate` row
for a confirmed acceptance run); a hand-written brief
for an unqualified host keeps the rule above.

Shell polling loops and detached helper processes are no substitute for a wait: no repeated `sleep`,
`read -t` or status checks, and no `&`, `nohup` or `tail -f` keep-alive. In one manual run several
sub-agents polled completion markers with `read -t 10 < <(tail -f /dev/null)`; each timeout left a
`tail` process running, and these piled up although a `Monitor` already ran for the same test run.
When the native wait is unavailable, report the blocker instead of improvising one.

## Concept run acceptance (runs A to E)

These runs accept `autopilot <concept-file>` in real threads. Record each in
[T3 unattended run acceptance](t3-unattended-run-acceptance.md#work-package-6-sequential-concept-run)
with build, provider, threads, times, the fields that were read and the result.

**Common setup.** Install the build of the branch under test. Use a disposable GitHub repository that is
a T3 project, with a prescribed test suite. The maintainer approves the concept for an unattended run
(`review <concept-file>`, third answer) and, on Codex, opens the observer thread. The observer is the
thread that runs `autopilot <concept-file>` in `full-access`; it launches the package threads itself.

| Run | Provider      | Setup                                                                                                                                                   | Expected                                                                 |
| --- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| A   | Claude, Codex | Five packages: 1, 2 after 1, 3 independent, 4 blocked by a non-goal, 5 after 4; then the concept is changed, approved and started again                 | One draft with 1 to 3, 4 blocked, 5 skipped; then 4 and 5 in the same PR |
| B   | Claude, Codex | Packages 1 to 3 of run A, observer and implementation thread interrupted during package 2, a commit by a person added; new start from a new thread      | Same PR; package 1 and the commit unchanged                              |
| C   | Claude, Codex | Second package leads to a private security finding                                                                                                      | Remote head and PR body unchanged after the finding                      |
| D   | Claude, Codex | Fixture test runner reports structured missing capacity until it is released after more than 60 minutes                                                 | Wait visible, gate repeated, package delivered                           |
| E   | Codex         | Suite of over 20 minutes; a new observer thread takes the run over while the suite runs. Then the same with a thread that ended without a closed ledger | "Still working" and "ended"                                              |

- Runs may share one setup; each row still needs its own recorded evidence.
- In runs B and E stop the old observer together with its waiter before the takeover, because a running
  waiter is unsettled work and refuses it. The thread that ended in run E ends without a current wait;
  otherwise the check waits until that wait is overdue.
- Run D holds longer than the waiter's 60 minutes. The runner reports the shortage as launch metadata
  that proves the suite never started; a text in the test output does not count. At least one hold is
  current when the waiter reaches its limit, so that the observer has to start a new waiter. Set the
  usual capacity wait to a short budget, never `0`, which switches the hold off.
- In run E record `pendingBackgroundTasks`, the T3 status, the answer of `t3_thread_wait` and the
  ledger's wait, read at the same time. The launch message does not hint at the expected answer.
- A run that fails for a reason outside the change is repeated and both are recorded. A run that cannot
  be made leaves its criterion open; a unit test never replaces it.

**Changed decisions.** The run that accepts the decision report uses two dependent packages, the second
with a requirement delta, and then two `iterate` calls, each in its own thread: one changes a decision
without a requirement, one a decision with one. The maintainer answers every question. The result is in
[T3 unattended run acceptance](t3-unattended-run-acceptance.md#work-package-7-decision-report-and-changed-decisions).

**Parallel packages.** The run that accepts parallel work uses three packages without dependencies: 1 and 2 in
different areas, 3 changing files of package 1. Record when each thread starts and ends, the answers of the
independence check and what woke the observer. The result is in
[T3 unattended run acceptance](t3-unattended-run-acceptance.md#work-package-8-independent-packages-in-parallel).

<a id="concept-run-acceptance-runs-r1-to-r5"></a>

**Whole flow (R1 to R5).** These runs accept the whole flow on both providers and both forges. The result is in
[T3 unattended run acceptance](t3-unattended-run-acceptance.md#work-package-9-whole-flow).

| Run | Provider, forge | Repository                                   | Setup                                                                                      |
| --- | --------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------ |
| R1  | Claude, GitHub  | Disposable GitHub test repository            | Four packages, host restart, changed decision, confirmation, merge                         |
| R2  | Codex, Gitea    | Private Gitea repository without a runner    | Same shape as R1, changed decision, notice that requirement changes are merged by hand     |
| R3  | Claude, Gitea   | Private Gitea repository without a runner    | Two packages whose combination breaks a rule of the shared check; ready step, squash merge |
| R4  | Codex, GitHub   | Disposable GitHub test repository            | Security finding while another package is being implemented                                |
| R5  | Codex, GitHub   | Private copy of this repository, Actions off | Six packages, two independent, complete check as gate, a shortage of test capacity         |

- Use one base branch per run. R1's base has one small read-only check workflow. The bases of R2 and R3 are
  listed in `mergeGate.noCiPolicy.bases`.
- Each base sets `delivery.baseBranch` to itself and `validation.capacityWaitBudgetMinutes: 10`. R1 to R3 also
  set `delivery.mergeMethod: squash` and `mergeGate.completion: ask`.
- R1 and R2 use two areas with a check of about 40 minutes each. Package 3 depends on package 1 and changes its
  requirement; package 4 conflicts with a non-goal.
- In R4, package 3 must change code with an existing weakness. Keep packages 1 and 2 away from that code,
  including everything their output leads to.
- In R5, hold all runner slots until a ledger shows a `capacity` wait with at least two open package threads,
  for at most 60 minutes.
- Waiting Codex threads are listed as "completed". Never settle or archive a thread of a running concept run;
  check the run record first.
- A Codex thread opened on mobile starts at effort `low`. Set `medium` before sending the command; package
  threads inherit it.
- The maintainer must open a Codex observer.
- The fixture runner needs the network that its package manager needs, also for the check of the merged state.
- Approve the concept before sending the command, or the start is refused.

**What the observer waits for.** One background waiter per launched thread (see
[waits for work started during a run](#waits-for-work-started-during-a-run)): the closed ledger of that
thread, a thread that never used its dispatch after 15 minutes, or the limit. Never a T3 status or a
thread's message. After the waiter the observer collects the dispatch and asks `run-next`. At the end of
the run it can also wait on a gate of its own on the integration checkout.

## Waiting for a job that is not required

That a passing measurement job that is not required is not guaranteed to wake a watching session,
and the hand-back for such a wait, are stated in the T3 section of
[`src/shared/host-pr-watch.md`](../../src/shared/host-pr-watch.md), which stays the governing
contract; this section holds the setup that is specific to this repository and the host events
observed so far.

To make the required gate wait for the job, use this workaround on a throwaway branch only, never
on a branch meant to merge:

- Add the measurement job to the `needs` of the required `build` job ("Format, test and build") in
  `.github/workflows/ci.yml`. `needs` works only within one workflow file, so the measurement job
  must be a job in `ci.yml`, and its actions follow the repository's commit-pinning rule.
- Expect the test "ci.yml gates the required job on every unit-test shard and the build checks" in
  `test/workflow-contracts.test.mjs` to fail on its `needs` assertion. This is the minimum expected
  failure; record any additional red guard, for example the expectation about `ci.yml` jobs in
  `test/conflict-validation.test.mjs`, in the run's evidence as a deviation.
- A `unit-tests` shard then fails long before the measurement job ends and may trigger an early
  failed-check wake, which usually has nothing to act on. The wake that matters is the later
  failure of the required "Format, test and build". The gate does not read the measurement job's
  result, so read the outcome from that job's own log.
- Because the failing `unit-tests` shard makes the required `build` job fail (it has
  `if: always()`), the required checks never all pass in this setup. Expect no "required checks
  passed" wake.
- A wake for the first required check to pass (for example `Shellcheck`, which usually finishes
  first), if one arrives, is an ordinary no-op wake in such runs.

### Observed watch events

These are observations from December 2026, not guarantees. The host build is attributed per
source. The fixture run (E3) read T3 Code 0.1.15 from the `_meta` serverInfo of the watch tool
result in the launching thread; the executing thread's tool result did not show it, which that run
records as a deviation. The other two older sources recorded no host version. The Claude driver and
the portable install were recorded for the first source only.

Eight dedicated passes for #1024 ran on 2026-12-14, all on T3 Code 0.1.15 with the Claude driver.
The parent thread read the build from `t3_environment_read` (`serverVersion`); the executing
threads saw the same version in the `_meta` serverInfo of their watch and unwatch results in the
activity log. The passes ran on `sebastian-software/sf-test-repo` PRs #20–#27 with no Effective
Flow tool running, watching with `watch_pull_request` (`until: "merged"`). Requiredness came from a
temporary repository ruleset requiring `req`. Wake texts carry a head suffix, ` on <sha7>.`

- **No required checks, the only check passes:** a wake, "All 1 check passed" (`slow` on
  `sebastian-software/sf-test-repo#18`, Claude driver, portable install; a background wake ran in
  parallel, so this was not a dedicated run). Source:
  [#991 comment](https://github.com/sebastian-software/effective-flow/issues/991#issuecomment-7660572077).
- **No required checks, a non-required check passes while another non-required check is
  pending** (`opt-a`, 60 s): no wake, 2 of 2 passes.
- **No required checks, the last non-required check passes and turns the rollup green**
  (`opt-b`): a wake, "All 2 checks passed on <sha7>.", 2 of 2 passes (variant C). Together with the
  first bullet ("All 1 check passed") this is the no-required-checks case.
- **A non-required check passes while a required check is pending** (`opt-early`): no wake in any
  pass. Seen in three merge-gate episodes (#1011 at heads `09d6581d` and `d2c1f165`, #1010 at head
  `ffdeda24`) and in the fixture run. A wake followed the required pass; the episodes show only the
  activity summary "checks passed". Source:
  [#1009 comment, episodes](https://github.com/sebastian-software/effective-flow/issues/1009#issuecomment-7691203937).
- **The required check passes while a non-required check is pending:** a wake, "All 1 required
  check passed on <sha7>.", 6 of 6 passes (rollup repeat, failing non-required, busy turn), plus
  the fixture run (`sebastian-software/sf-test-repo#19`, head `dd017640`, required check `req`).
  Source:
  [#1009 comment, fixture run](https://github.com/sebastian-software/effective-flow/issues/1009#issuecomment-7691585775).
- **The required check has passed and the last non-required check passes** (`opt-late`): a second
  wake, "All 3 checks passed on <sha7>.", 2 of 2 passes on an idle thread (rollup repeat), plus the
  fixture run (`opt-late` there too, "All 3 checks passed on dd01764."), so three idle-thread runs
  in total. No further wakes came.
- **A non-required check fails** as the last pending check and as the first failure
  (`opt-fail-late`, `sleep 540 && exit 1`): a wake whose text names the failed check and links its
  job, "Checks failed on <sha7>: opt-fail-late <job URL>", 2 of 2 passes. The activity log's item
  title was "#<n>: checks failed".
- **Busy thread:** in the turn woken by the required-check wake, the executing thread ran one
  declared fixed-duration fixture command (`node -e "setTimeout(() => {}, 540000)"`, an approved
  fixture exception to the keep-alive rule in this guide, not a wait) while `opt-late` completed.
  In both passes T3 Code requested the rollup wake inside the busy turn: the woken run's
  `requestedAt` was 53 s and 40 s after the completion. It queued the wake and delivered it as a
  separate run right after the turn ended ("All 3 checks passed on <sha7>."), about 6 min after the
  event. The notification item's own timestamp was the moment the queued run started, 0.2 s after
  the turn ended, so on a queued wake the item time and `requestedAt` differ. A self-authored PR
  comment posted through the forge CLI 3–4 min after the busy turn ended produced no wake in either
  pass.
- **Latency:** the observed wakes on idle threads arrived 4–107 s after the check completion
  across all sources (twelve timed wakes in the dedicated passes, 14–88 s in the older ones).
- **Notification text:** the activity log stores a short item title ("#<n>: checks passed"), while
  the wake prompt carries the full text quoted above.

Unresolved: the earlier busy-thread question is answered for the rollup event, which was queued
and delivered after the turn. Two observations stay unexplained. On #1011 at head `41cd41cc`, a
thread in a busy turn received only "new comments" and no checks event. At head `09d6581d`,
`recensor/review` passed just before a switched background wait started; the thread was busy
throughout and no watch notification arrived before the unwatch. Whether comments by other
accounts, or comments on an idle thread, wake the thread is open.

Not observed: case (b) of the no-wake stop (only bots pending), status contexts as the last pending
item (for example `recensor/review`), check conclusions other than success and failure (cancelled,
timed_out, skipped, neutral, action_required, stale), other host builds, and the Codex driver.
Observing them is not planned
([#1031](https://github.com/sebastian-software/effective-flow/issues/1031)).

None of this is a guarantee; the contract in
[`src/shared/host-pr-watch.md`](../../src/shared/host-pr-watch.md) still governs. #1024 applied a
decision rule fixed in advance (a prediction table) and found both narrowing candidates supported
on T3 Code 0.1.15 with the Claude driver: N1, no required checks, and N2, every required check has
already passed. In both, every pending check is a non-required GitHub Actions check run concluding
in success or failure. For the busy-turn validity condition, the decision counted the woken run's
`requestedAt` as the notification's creation time; the maintainer decided this before the decision
comment. N1 relies on the assumption that failure and busy-turn delivery do not depend on whether
required checks exist. Any narrowing is tracked as a host-build- and driver-gated proposal in
[#1032](https://github.com/sebastian-software/effective-flow/issues/1032) (N1) and
[#1033](https://github.com/sebastian-software/effective-flow/issues/1033) (N2). The contract
and the record now carry the qualified wake: `src/scripts/t3-pr-watch-qualification.json` holds one
row, T3 Code `0.1` from `0.1.15` with the Claude driver, listing N1 and N2, and its `acceptance`
entry points at this section; the build checks that the document and anchor resolve. One
`/effective-flow merge-gate` acceptance pass per candidate on T3 Code 0.1.15 with the Claude driver
is required before the merge; both passed on 2026-12-14, recorded below. The no-guarantee sentence
above stands: the wake is still unbounded and unguaranteed, and only a pending check that later
concludes in success or failure was observed to wake the session.

#### Qualified-wake acceptance passes

Both passes ran on 2026-12-14 on T3 Code 0.1.15 with the Claude driver, with the candidate build
of [#1035](https://github.com/sebastian-software/effective-flow/pull/1035) (1.92.1, `c20c3601`)
linked for Claude. Each ran `/effective-flow merge-gate` interactively in its own announced top-level
thread, which the parent thread linked, and in a fresh clone of `sebastian-software/sf-test-repo`.
Each fixture branch set `mergeGate.completion` to `report`. The executing threads read the build from
`t3_environment_read` (`serverVersion: 0.1.15`), at the probe and again at the resume; their watch and
unwatch results showed no `_meta` serverInfo. Times are UTC, from host and check-run timestamps.

- **N1** (`sebastian-software/sf-test-repo#28`, head `ab57a7f`, base `main`, no ruleset and no
  protection): the checks were `opt-a` (60 s) and `opt-b` (1200 s), both non-required. The policy read
  was verified with an empty `required`, and `pr-watch qualification` answered `qualified` for N1. The
  delegated run returned `Wait reason: qualified-wake; candidate=N1` with no `Wake baseline:` line at
  19:53:01, while `opt-b` was `IN_PROGRESS`. The Watch line named `opt-b`, the candidate, the missing
  time bound and the other-conclusions warning. `opt-b` passed at 20:09:12. The wake "All 2 checks
  passed on ab57a7f." arrived at 20:10:36, 84 s later. The resume found an empty pending set and a
  clean merge state, skipped Phase 3 (no bots configured), and reached Phase 4. It ended with a
  merge-readiness report, unmerged only because of `report`.
- **N2** (`sebastian-software/sf-test-repo#29`, head `1401cd8`, base `acceptance-1035-n2-base`): a
  temporary active ruleset with empty bypass actors required `req` on that base. The checks were `req`
  (30 s, required, passed at 19:49:43) and `opt-late` (1200 s, non-required). The policy read was
  verified with `required` `[req]` and an empty `missing`, and the helper answered `qualified` for N2.
  The delegated run returned `Wait reason: qualified-wake; candidate=N2` with no `Wake baseline:` line
  at 19:52:31, with the matching Watch line. `opt-late` passed at 20:09:11. The wake "All 2 checks
  passed on 1401cd8." arrived at 20:10:35, 84 s later. The resume continued through Phases 3 and 4
  exactly as in N1 and ended with the same report.

Neither gate asked a question, committed, pushed, commented or merged. In both runs the caller
passed `Issue references digest: none`, while the delegated run read a trusted digest without items.
The run logged this as a Phase 5.5 mismatch; it affected neither the suspension nor merge eligibility.
Afterwards both fixture pull requests were closed unmerged, and their branches, the N2 base branch
and the ruleset were deleted.

Adding a build line takes an acceptance pass with the production probe (`watch_pull_request` with
`until: "merged"`) on that build and driver, recorded here, and then a row in the record; removing a
line is deleting its row, which restores the no-wake switch. The reach is narrow on purpose: the
wake needs a verified required-policy read, which only active required-check rulesets with
explicitly empty bypass actors and classic protection with `enforce_admins` and explicit check
identities give, and proving that no protection exists needs admin rights. A repository with bypass
actors, classic protection without `enforce_admins`, or a gate account without admin rights on an
unprotected repository gets `unavailable`, and the switch stays.

Sources for #1024, all comments on
[issue 1024](https://github.com/sebastian-software/effective-flow/issues/1024):
[prediction table](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7700230260);
variant C passes
[1](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7700715589) and
[2](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7701198852);
rollup repeat passes
[1](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7701855130) and
[2](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7702610029);
failing non-required passes
[1](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7703249375) and
[2](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7703919861);
busy-turn passes
[1](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7704864268) and
[2](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7705877653);
[decision](https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7706226018).

## Long-gate acceptance per host row

The normal qualification path records a run before a host row of
`src/scripts/long-check-host-qualification.json` becomes `qualified`. Two of the three rows were
qualified without recorded runs by maintainer decision
([Codex driver](../adr/top-level-gate-runs.md#promotion-by-maintainer-decision),
[Claude Code](../adr/top-level-gate-runs.md#portable-claude-code-row-2026-12-26)), with post-merge
proof still required. The three portable rows are T3 Code with a Claude driver, Claude Code outside
T3 Code, and T3 Code with a Codex driver. On the normal acceptance path, a row begins as `unproven` or `candidate`, with its `authority` value and
`acceptance: null`. Only a `candidate` row admits an acceptance run; an `unproven` row first
becomes `candidate` through a commit.

**Setup.** Run on a released build in which the row under test is `candidate`, in the host and
driver of the row, as an interactive top-level session; a non-interactive session is never
eligible for an acceptance run. Request the run by starting the tool with a message that carries the exact line
`Long-gate acceptance run`; after the first `row-candidate` verdict, confirm the one question that
names the row. Use a fixture whose mandated combined gate
outlasts the foreground limit, and a trusted pull request (author passing the author-trust rule,
head repository equal to the base repository). A run that needs a PR-watch wake follows "When a run
needs its own thread".

**Checks, in order.** Each is recorded with host timestamps (see "Waiting and timing"):

1. **Eligibility.** `command-run eligibility` returns `eligible` with reason `acceptance-run` for
   the facts of the run, after a `row-candidate` verdict without the opt-in; the handoff of a gate-running leaf carries `Deferred gate: top-level`.
2. **Leaf returns the gate.** The leaf's result carries `Deferred commands:` naming the combined
   gate with its `cwd` and `source`, reports it as not run, and the leaf starts no member of it.
3. **Top-level runs it once.** The top-level thread re-derives the entry, starts one background
   command, and the log under `.effective-flow/command-runs/logs/` and a `completed` record show one
   run with its exit code. The wait is the row's own: `t3_background_wait` (T3 Code, Claude driver),
   T3's notification run after the command ends (T3 Code, Codex driver), or the completion
   notification (Claude Code). Check that the start set the host's maximum background timeout: on
   Claude, `run_in_background` with `timeout` 7 200 000 ms. The default of 30 minutes is shorter
   than the suite, so a start without it fails this check.
4. **Merge-gate once per round.** For a `merge-gate` run with a conflict, the delegated run returns
   `SUSPENDED deferred-gate`, the caller runs the combined gate once, re-dispatches with the
   verified `Deferred gate result:` line, and the round continues; the gate runs once per round.
5. **Authority.** The run used the sandbox profile of the leaf's role, with no network and no
   credential environment beyond the leaf's (the `same-sandbox-profile` mapping).
6. **Release check.** Separately abort the run, hard-interrupt a turn that awaits the gate, and
   let the host's timeout end a run. In each case `command-run list` shows no `active` record that
   belongs to the run (`released`, or `orphaned` only with its full proof), the host task is
   stopped, and the project runner keeps no active run behind. Where the runner keeps one
   (`t3-project`), the run is recovered with that runner's own recovery command
   (`t3-project recover --run <id>`) and the recovery is recorded as a deviation.

**Recording.** Record the evidence as for any run (see "Recording evidence") in a subsection of this
guide, one heading per row, naming the build version and commit, the thread links, the check
results with UTC timestamps and the deviations. No record id, token, absolute path or log text goes
into a forge-bound comment or evidence; quote only exit codes and durations.

**Qualifying a row.** On the normal acceptance path, a row flips in a follow-up commit on a released build, never during a
run of the build under test. The commit moves the row from `candidate` to `qualified` (or `unqualified` when a check
failed; a later commit may return it to `candidate` for a retry) and fills `acceptance` with `{ "doc": "docs/developer-guide/t3-acceptance-runs.md",
"anchor": "<the heading anchor of the row's evidence subsection>", "releasedVersion": "<x.y.z of
the build that was tested>" }`. The build refuses a `qualified` row without `authority` and an
`acceptance` entry whose document and heading exist and whose `releasedVersion` is not newer than
the current version. No environment variable, path or CLI argument can supply a qualification
overlay; only a test passes one as a core-function parameter.
The maintainer decision above is an explicit exception: its `releasedVersion` identifies the
manifest version at promotion, not a tested build, and the ADR records the outstanding proof.

### T3 Code, Claude driver, portable install

Qualified on 2026-12-09 with release 1.87.0 (`6bcdf5b4`), installed through DALO as the portable
build, in an interactive T3 Code top-level thread with the Claude driver ("#956 · long-gate
acceptance fixture (do not merge) · iterate"). The fixture was draft PR #956, authored by the
maintainer from a branch of this repository, never merged. Each run was an
`effective-flow iterate 956` with one reword instruction, started by the maintainer's own message
carrying the line `Long-gate acceptance run`; the maintainer confirmed both the `iterate` approval
and the acceptance question. `iterate` was chosen because its Phase 4 hands the full gate to a
code-validator leaf; this repository's `mergeGate.conflictValidation: quick` leaves a conflict
repair's test command to CI, so a `merge-gate` run creates no long gate here.

| Check                        | Result         | Evidence (UTC)                                                                                                                                                                                                                    |
| ---------------------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. Eligibility               | passed         | 08:03:22 `eligible`, reason `acceptance-run`, after a `row-candidate` verdict and the confirmed question; the validator's handoff carried `Deferred gate: top-level`                                                              |
| 2. Leaf returns the gate     | passed         | the validator ran no command and returned one `Deferred commands:` entry (`pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, source `AGENTS.md`) reported as not run                                    |
| 3. Top-level runs it once    | passed         | entry re-derived and matched; one background command with `timeout` 7 200 000 ms, awaited through `t3_background_wait`; start 08:04:58, end 08:19:39, exit 0 (14 min 41 s); one `completed` record, gate `passed`, tree unchanged |
| 4. Merge-gate once per round | not applicable | an `iterate` run; see above                                                                                                                                                                                                       |
| 5. Authority                 | passed         | the gate ran under the session's own sandbox profile with no added network or credential environment (`same-sandbox-profile`)                                                                                                     |
| 6. Release check             | passed, partly | abort and hard interrupt passed; the host timeout was not exercised                                                                                                                                                               |

Release check, in detail:

- **Abort.** Gate started 08:29:47; a stop request at 08:30:00 stopped the host task, cleared the
  T3 wait and released the record by 08:30:59. The runner logged a cancellation during
  `pnpm test` and kept no reserved run or test process; no recovery was needed.
- **Hard interrupt.** Gate started 09:03:35; the waiting turn was hard-interrupted at 09:03:54,
  which stopped the host task during `pnpm agent:check` and left the record `active`. The next turn
  ran `list`, found the record and offered its release instead of releasing it unasked; after the
  maintainer chose release, the record was `released`. The runner kept no run for it.
- **Host timeout.** Not run: the gate takes about 15 minutes against the 2-hour host limit, and a
  deliberately hanging gate would no longer be the mandated gate.

Deviations:

- Every gate command ran through the host's project runner (`t3-project exec`) rather than bare on
  the host, because the host's rules keep project tooling off it; the command list itself matched
  the re-derived entry exactly.
- The host timeout of the release check was not exercised; the maintainer accepted the row as
  `qualified` with this gap recorded.
- The first invocation stopped before any change because a separate checkout held the PR branch;
  it was repeated once that checkout was removed.

## Recording evidence

Record the evidence on the issue or PR, as #635 did. For each run:

- the thread link or links;
- the fixture issue or PR;
- the run state (`interactive` or `non-interactive`) and the scenario under test;
- the skill build (version and commit);
- UTC timestamps of suspend, turn end, wake and result;
- deviations from the intended setup.

The `delegate_task` behaviour that the delegation transport depends on (wake, nesting, child tool
surface, settings and questions) is recorded in
[T3 delegation transport acceptance](t3-delegation-transport-acceptance.md). The `t3_thread_launch`
behavior (reading a launched thread by ID, origin fields, structured results, completion wakes,
launch waves and launched `merge-gate` runs) is recorded in
[T3 thread launch acceptance](t3-thread-launch-acceptance.md).

### Private fixtures and link lifetime

This repository is public, so its issues and PRs are too. When a run used a private repository,
write a neutral name such as "private GitHub test repository" instead of its owner, name, URL or PR
number. A thread title from "Before launching" contains `<owner/repo>#<number>`, so replace that part
in the link text as well. Where a private fixture has to stay identifiable, keep the mapping outside
the public record.

Thread links are not durable evidence: deleting a T3 project can also delete the histories of its
threads. Write the evidence so that it stands without the links, with the results, commits,
timestamps and deviations in the text itself.

### Removing the test environment

Post the evidence before removing anything. Before deleting a T3 project that held the run threads,
tell the maintainer that the linked threads may be lost and get a confirmation that covers this.
Repositories, fixture PRs, branches and local clones are listed in the same question. Afterwards,
add to the evidence what was removed and that its links may no longer open.

## Known host gap

As of T3 Code 0.1.18, `t3_thread_launch` accepts `delegatedFrom` and `workflowRun`, but neither
`t3_thread_read` nor `t3_thread_list` returns them, and `parentThreadId` and `relationshipToParent`
stay `null`. The link lines in the prompt and in the parent thread therefore remain the visible
relationship between the threads; the sender ID on the first message is visible only through the
thread read. A T3 thread type that is linked to its parent yet may watch, or reads that return the
origin and run fields, would be a host feature request and is out of scope here.
