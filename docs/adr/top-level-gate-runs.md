# Top-level gate runs

**Status:** Active

Supersedes the #841 decision "No workflow runs a handed-back command" (archived plan
`docs/plan/archive/2026-11-27-issue-841-leaf-workers-await-every-command-they-started-before-returning-done-or-abort.md`,
option "Orchestrator runs it", scored 2 there).

## Context

Leaf workers ran a repository's mandated combined gate inside their own model turn. For this
repository that is the CI order `pnpm agent:check`, `pnpm test`, `node build.mjs`,
`pnpm test:distribution`, and `pnpm test` alone takes 15 to 65 minutes under load. The leaf rule of
#852 (a leaf starts no background command it would have to wait for and runs every command in the
foreground) did not shorten that turn: on Codex the continuation of an exec session after its yield
time counts as the same foreground call, so the rule prescribed the long turn instead of preventing
it.

The #850 incident in `merge-gate` showed the cost. The Codex token expired in the middle of the
turn, the worker's verdict was lost with two finished conflict resolutions, an already green suite
was never collected, and the project runner's run stayed `active` with its reservation held until
the parent released it by hand.

#841 had considered the alternative of letting the orchestrator run a command the leaf handed back
and rejected it ("Orchestrator runs it", score 2). Its objections were a new duty for the lean
orchestrator, conflict with the delegation mandate, a broken leaf-only scope, eager length, and a
delegated orchestrator that hits the same foreground limit anyway. This ADR answers each of them
with a bounded in-run rule, a handoff-switched leaf contract, lazy fragments, and a hand-up
channel for the one delegated orchestrator that matters.

## Decision

Where a workflow's leaf would run a combined gate, and the run's top-level thread can reliably
await a background command, the leaf leaves that gate unstarted and returns it as a structured
`Deferred commands:` entry. The top-level thread re-derives the entry, starts it, records it as an
owned run, awaits it through the host, verifies the tree and routes the result into the workflow's
existing pass and correction paths. Where no qualified wait exists, behavior is exactly as before.

The delegation mandate is not edited. Its leaf sentence already lets a command a leaf does not run
stay unstarted and be named in its result; a deferred gate is such a command. The new
`src/shared/top-level-gate-run.md` states that it is a tool's explicit in-run rule in the sense of
the mandate's lean bullet, and it binds only the eligibility check, re-derivation, start, await and
release of a deferred gate. It never interprets a failure.

The user confirmed thirteen decisions:

1. **Owner:** the top-level thread. Of the delegated orchestrators only `merge-gate`'s delegated
   run, and the `iterate` rounds it dispatches, hand the pending gate up; other delegated
   orchestrators, T3 transport children included, keep today's behavior. The hand-up grammar and the
   `resume` schema are caller-independent so a later channel can reuse them.
2. **Hosts without a qualified wait:** unchanged behavior; the leaf runs the gate in its own turn.
3. **Criterion:** every repository-mandated combined or top-level gate and every command of a
   detected `data.testCommands` is deferred; targeted checks never are.
4. **Owned run record:** a runtime record under `.effective-flow/command-runs/` with a `cleanup`
   path.
5. **Merge-gate hand-up:** the delegated run returns a new `SUSPENDED deferred-gate`.
6. **Qualification key:** host by harness family (by install kind in the table); T3 Code with Codex
   gets its own host row.
7. **Sessions:** non-interactive and headless top-level sessions are ineligible. A delegated
   orchestrator with an accepted caller grant uses the issuing top-level session's interactive
   mode as specified in the [shared eligibility rules](../../src/shared/top-level-gate-run.md#eligibility-and-the-line).
   (amended 2026-12-28, see [below](#threads-of-a-concept-run-2026-12-28)): a top-level thread of an
   open concept run is the one non-interactive session that is eligible.
   (amended 2026-12-31, see [below](#local-concept-runs-2026-12-31)): the stages of a local concept
   run on native Claude Code are eligible on the same proof.
8. **`review`** adopts the change.
9. **Authority and trust:** the top-level thread re-derives every command and runs it with at most
   the leaf's authority. Deferral requires a trusted head: the pull request author passes the
   shipped author-trust rule and the head repository is the base repository (no fork).
10. **One delivery:** all adopting sites ship together, not staged.
11. **Host line** (amended 2026-12-26, see [below](#portable-claude-code-row-2026-12-26)):
    merge-gate's `Host:` line gains the value `claude-code`, so the native Claude
    Code row also covers merge-gate's delegated path. `SUSPENDED deferred-gate` is allowed under both
    values; `SUSPENDED host-pr-watch` stays `t3-code` only.
12. **Proof:** deterministic unit and contract tests prove routing; behavioral proof normally
    comes from post-release acceptance runs. The later maintainer decision below promotes four
    existing rows without recorded acceptance, with post-merge runs still required.
13. **Candidate row and opt-in:** a row has a fourth outcome `candidate`: a commit nominated it for
    acceptance, and only an opted-in acceptance run is admitted. The opt-in is the closed boolean
    fact `acceptanceRun` of `command-run eligibility`, not a table, path or overlay key. A
    `candidate` row yields `eligible` with reason `acceptance-run` under the opt-in and
    `ineligible` with reason `row-candidate` without it; `qualified` stays eligible with no reason,
    and `unproven` and `unqualified` stay ineligible even with the opt-in. Every other check
    (session mode, transport child, caller grant, trusted head) still runs first. Only an
    interactive top-level orchestrator sets the opt-in: the user's invoking message carries the
    exact line `Long-gate acceptance run`, a `row-candidate` verdict followed, and the user
    confirmed one question, asked at most once per run. A delegated orchestrator receives it only
    through the grant form `Deferred gate: eligible; acceptance-run`. The run exercises the real
    eligibility path of the released build, with no qualification overlay and no separate
    acceptance build.

Mechanics that follow from these decisions:

- **Handoff-switched leaf contract.** A leaf defers only when its handoff carries the exact line
  `Deferred gate: top-level`, and the orchestrator adds it whatever the validation mode, so a leaf
  that escalates to a full gate on its own still defers. The worker side is
  `src/shared/deferred-gate-return.md`, loaded by `code-validator`, `merge-conflict-resolver` and
  `test-writer` only under that line.
- **A proposal, never an instruction.** The orchestrator re-derives each entry from the bound
  tree's project instructions and CI files, its own `detect` result or its own handoff, and runs
  only an exact match with `cwd` equal to the recorded execution root, within the row's `authority`
  mapping.
- **Eligibility is a table lookup.** `command-run eligibility` checks that the facts are consistent
  and looks the host by harness family by install kind row up in
  `src/scripts/long-check-host-qualification.json`; it proves nothing about the environment. A
  delegated orchestrator is eligible only with its caller's `Deferred gate: eligible`.
- **Three tree snapshots** (deferral, immediately before start, completion) bind the run to one
  tree; a change outside the run window means the gate counts as not run. A snapshot's digest
  covers the raw, unfiltered contents of tracked and untracked files, not only the porcelain status
  or the diff, because an edit to an already-modified or untracked file, or an eol change Git
  normalizes, leaves both unchanged.
- **Failure classification stays with `code-validator`**, in the orchestrator that owns the
  correction loop, under the new `Validation scope: classify-only` scope that reads a log and runs
  nothing.
- **Process lifecycle stays with `effective-delivery`** (terminal states, concurrency, cleanup).
- **Verification evidence keeps its outcomes:** an observed run is `passed` or `failed` with
  provenance `executed`, an unrun gate `skipped`/`not-run`. No record id, token, absolute path or
  log text enters any forge-bound text.

## Consequences

- An `unproven` row never admits, so no handoff of an ordinary
  run carries a `Deferred gate:` line there and every site behaves as before. A `candidate` row
  admits only a confirmed acceptance-run opt-in; any user of the released build can give it, each
  time explicitly, and every other admission check still binds. The first `candidate` row was
  T3 Code with a Claude driver and the portable install; it became `qualified` after its recorded
  acceptance run on release 1.87.0. Every other row is qualified by a maintainer decision below.
  A row may become `qualified` only with an `authority` value and an `acceptance` entry (`doc`, `anchor`,
  `releasedVersion`) whose document and heading exist and whose version is not newer than the
  build; a `candidate` row also needs an `authority` value and `acceptance: null`. The build checks
  both. The `candidate` flip precedes the acceptance run and ships with the mechanism; the
  `qualified` or `unqualified` flip normally follows a recorded run on a released build, never
  during a run of the build under test; the promotion below is an explicit exception. A row recorded `unqualified` returns to
  `candidate` only by a later commit. The procedure is in
  [`t3-acceptance-runs.md`](../developer-guide/t3-acceptance-runs.md#long-gate-acceptance-per-host-row).
- A new runtime record type exists: one JSON file per owned run below
  `.effective-flow/command-runs/` with its capped log below `.effective-flow/command-runs/logs/`,
  managed by the `command-run` operations of the runtime-state helper (`eligibility`, `register`,
  `attach`, `complete`, `release`, `show`, `list`, `prune`). `cleanup` lists and prunes ended records; it
  never stops a process.
- The `command-run` operations enter the Claude Code allowlist (96 rules in all), except `prune`,
  which removes other runs' records and never gets a rule.
- The delegated `merge-gate` run gains a second suspend channel and a resume state, so its Entry
  stays fail-closed for any line outside the closed set.
- Behavioral eval evidence for `merge-gate`, `iterate`, `build-context` and `focus` becomes
  stale where their loaded sources changed. That is reported as debt, not blocking, under
  [the pragmatic test and release policy](pragmatic-test-release-policy.md); no eval scenario
  exercises the active path.
- No per-target rendering block exists in the sources for a Claude-only parameter, so the Claude
  parameter `run_in_background` and its timeout live only in the developer guide
  ([architecture](../developer-guide/architecture.md#delegation-mandate)). The shipped
  fragments name the host's background command and its maximum background timeout, and the build's
  harness leak guard keeps the Claude parameter out of the portable output.
- The lower bound of a full-suite timeout lives once, in
  [`full-suite-limits`](../../src/shared/full-suite-limits.md). It binds background and top-level
  full-suite launches only; a leaf without a qualified top-level wait keeps its ordinary foreground
  limits, and the Claude parameter still lives only in the developer guide.
- Deviation: the autopilot delivery-conflict site is not eligible and sends no `Deferred gate:` line
  until autopilot holds a session id with a liveness marker; it keeps no wisdom file, so its record
  would carry no session id and the orphan proof would be vacuous.
- Out of scope: the planned-build delegated runner (dormant, no hand-up channel), transport
  children, and any host not listed in the table.

## Promotion by maintainer decision

On 2026-12-11 the user approved qualifying the four previously unproven rows without recorded
acceptance runs: T3 Code with the Claude driver and native install, native Claude Code, and T3 Code
with the Codex driver and native or portable install. Their `acceptance` entries point to this
decision; `releasedVersion: 1.89.0` is the manifest version current at promotion, not a tested
build. The earlier T3 Code Claude portable acceptance evidence remains unchanged.

After merge, maintainers must complete at least one interactive top-level `fix` run per promoted
row with a deferred whole-suite gate. For each run, verify that `command-run list` has no active
record for it, `t3-project` has no active run, and no whole-suite command was killed at the
foreground limit. Fix defects forward, or return a defective row to `unproven` with a note if a
quick fix is not possible. Qualification does not relax the existing session, trust, authority,
transport or candidate-run restrictions; native Codex outside T3 Code is not a table row.

Since 2026-12-26 the three native rows named here no longer exist; see
[Portable Claude Code row](#portable-claude-code-row-2026-12-26).

## Portable Claude Code row (2026-12-26)

The native builds are removed, and the portable build is the only one. The table therefore loses its
three native rows, `INSTALL_KINDS` of the helper allows only `portable`, and the build rejects a
native row. The two portable T3 Code rows, their evidence and the post-merge run still required for
the Codex one stay as they were; the runs required for the native rows lapse with those rows.

Claude Code outside T3 Code had only a native row, so removing it alone would have ended top-level
long checks there. On 2026-12-26 the maintainer decided to qualify host `claude-code`, family
`claude`, installation kind `portable`, with the authority the native row had. No acceptance run
preceded this decision, and none is claimed: its `acceptance` entry points to this section, and
`releasedVersion: 2.1.0` is the manifest version current at the decision, not a tested build.

After the merge, the maintainer checks the row on the released build: one real interactive run in
Claude Code outside T3 Code hands a long check to the top-level session and finishes it. If that
fails, the row is fixed or set to `unproven`, and leaves run their gates in their own turn again.

This amends decision 11: the row that also covers merge-gate's delegated path under
`Host: claude-code` is now the portable one. The `Host:` values and the `SUSPENDED` rules of that
decision are unchanged, and the qualification still relaxes no session, trust, authority or
transport rule. Codex outside T3 Code still has no row.

## Threads of a concept run (2026-12-28)

This amends decision 7. A launched top-level thread of an open
[concept run](concept-run-record.md) on T3 Code may hand its long gate to the background, although
no person is in its session. Its suite must complete there: a package has no pull request of its own
whose CI could run it.

The thread proves membership instead of claiming it. It names its run in the fact `autopilotRun`, and
`command-run eligibility` runs `run-check` on that run's ledger; only an open ledger of an open
concept run returns `conceptRun` and passes the session-mode check (reason `concept-run`). The host
row, the trust of a pull-request head, the transport rule and the caller grant are judged as before,
and a `candidate` row stays closed. Every other unattended session stays `ineligible`. The guard is
cooperative and no security boundary.

The observer of a concept run is an interactive top-level session with its own session ID and wisdom
file, so the deviation for the autopilot delivery-conflict site does not apply to it. Its two checks
on the integration checkout, after a package integration and after the merge of the delivery base,
may run in the background ([`top-level-gate-run`](../../src/shared/top-level-gate-run.md)).

A refused start of a background gate is retried by the top-level thread that started it, which is
then the executor of the
[capacity retry](../../src/shared/capacity-refusal-retry.md) with a new record on the unchanged tree.
This applies to interactive sessions too, and to entries the thread registered itself; an entry a
delegated run handed up keeps the previous handling.

## Local concept runs (2026-12-31)

This extends the section above to a [local run](concept-run-record.md#amendment-2026-12-31-local-runs-without-threads),
whose one session leads the run and runs every package stage.

`command-run eligibility` admits a stage of an open concept run on host `claude-code` as it does on
`t3-code`, with the same proof through `run-check` and `autopilotRun`; the run record's observer must be
on the stated host. The `claude-code` row is already qualified. A capacity hold runs there as a
background command of the session.

Codex outside T3 Code still gets no row: it has no verified completion wake. A stage or the observer of a
local Codex run therefore sends its validating worker, and the conflict resolver of the delivery-base
attempt, the handoff line `Long command: to its end`. The
worker continues the same shell session until the command ends, as one foreground call under the timeout
bound of [`full-suite-limits`](../../src/shared/full-suite-limits.md). This is the one exception to the
rule that a leaf leaves a long command unstarted, and to the statement that a shell session proves no
completion ([`waiting`](../../src/shared/waiting.md)). An ended turn or a lost shell session is
`not executed (time)` and is never replayed. Codex has no capacity hold: the package is `paused`, and the
run goes on with the others.
