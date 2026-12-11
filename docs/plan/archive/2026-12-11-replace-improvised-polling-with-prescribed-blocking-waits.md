# Replace improvised polling with prescribed blocking waits

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

The session analysis of 2026-12-11 covered ten days of real sessions. In that time, subagents spent about 6 h in improvised loops such as `until [ -s <task output> ]; do sleep 10; done` and `until grep -q … <log>; do sleep 5; done`. Fifteen of these loops ran into the 10-minute Bash limit.

About 90 % of the loop time came from delegated `fix` runs. These are delegated orchestrators that started background commands, typically long gates, and then polled the output files. Leaf workers were not involved, because the leaf rule already forbids background commands (`src/shared/delegation-mandate.md:7`).

Two prescribed foreground waits can also outlast the limit:

- `remote-tracker pr-checks-wait` has a default deadline of 20 minutes (`src/scripts/remote-tracker-shared-core.mjs:487`, bound computed at `:501-532`).
- The bot wait defaults to `mergeGate.botWaitMinutes = 10` (`src/shared/config-merge-gate-keys.md:25`).

Claude Code's Bash tool also stops a call after 120 s by default unless the call passes `timeout` (maximum 600000 ms). The sources never state this.

The sources do forbid prompt-driven polling (`src/shared/pr-review-comments.md:239-246`, `src/shared/host-pr-watch.md:28`, `src/shared/top-level-gate-run.md:126-136`). For delegated orchestrators, though, they only say "in the foreground or awaits each one's result" (`delegation-mandate.md:9`) and "needs a blocking form" (`src/shared/same-worker-correction.md:28`). They neither forbid background shell commands for that position nor name the blocking form per host. A delegated `fix` run also has no sanctioned way to get a gate longer than the foreground limit run: the deferred-gate hand-up has `merge-gate` as its only sender (`src/shared/deferred-gate-continuation.md:5-6`).

Goal:

- Every wait has one named, bounded mechanism, chosen by what is waited for, by the caller's position and by the host.
- No prescribed **foreground** wait can outlast the foreground limit.
- A delegated orchestrator never starts a background command it would have to poll.
- Delegated `fix` hands long gates up through the existing deferred-gate mechanism.

## Outcome checkpoint

**Primary source:** user request in the session analysis of 2026-12-11 (effective-flow repository, `develop`)
**Original outcome:** no improvised polling loops; no prescribed foreground wait killed at the foreground limit
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** one owning wait fragment with a wait-kind × position × host table, opt-in chunked `pr-checks-wait`, a capped single bot wait, a delegated-`fix` deferred-gate hand-up, and a loop-shape scan guard
**Continuation decisions:** user decisions of 2026-12-11: the bot wait stays a single capped wait; chunking is opt-in through `sliceMinutes`; delegated `fix` becomes a sender of the deferred-gate hand-up

## Architecture decisions

- **One owning fragment.** A new `src/shared/waiting.md` owns the mechanism table, under a unique anchor heading. The await table at `top-level-gate-run.md:126-136` moves into `waiting.md`, and the other fragments point to it at their decision point.
- **The table keys on wait kind, caller position and host.**
  - _Helper waits_ (`pr-checks-wait`, the bot wait): run in the foreground at every position, sliced or capped below the foreground limit.
  - _Long commands_ (whole-suite gates): top-level only. On native Claude Code they run as a background command with a completion notification. On T3 Code with the Claude driver they use `t3_background_wait`. On T3 Code with the Codex driver they end the turn. On native Codex they use the host's background mechanism, which must be verified against the Codex documentation; until then the row falls back to deferral to the user.
  - _Child results_: a delegated orchestrator uses foreground native sub-agent calls only. The T3 delegation transport is unavailable to delegated orchestrators (`src/shared/t3-delegation-transport.md:16-17`, `:86-88`).
  - _Leaf_: foreground only. A long command stays unstarted and is reported as not run (unchanged).
- **The foreground limit is stated once.** `waiting.md` names the Claude Code values: Bash maximum 600000 ms, default 120000 ms. Every prescribed foreground wait passes `timeout: 600000`. The slice for `pr-checks-wait` is 8 minutes, and the bot-wait cap is 9 minutes (`sleep 540`). For Codex the values stay provisional until verified.
- **Delegated orchestrators start no background commands.** A delegated `fix` run whose gate would outlast the limit becomes a sender of the deferred-gate hand-up (`deferred-gate-continuation.md`), alongside `merge-gate`. The top level then runs the gate through `top-level-gate-run`.
- **Chunked `pr-checks-wait` is opt-in.**
  - A first call that passes `sliceMinutes` ends at the slice with `resume: true` and a cursor. It does not set `timedOut`.
  - `timedOut: true` keeps its meaning: the overall deadline is reached (`merge-gate-delegated-run.md:1074-1078`).
  - Calls without `sliceMinutes` behave exactly as today.
  - The cursor carries an absolute wall-clock overall deadline, capped at now plus `MAX_TIMEOUT_MS`. It is bound to `number`, `repository` and `requiredOnly`; a mismatch fails with `INVALID_PAYLOAD`. When both are given, the cursor wins over `timeoutMinutes`.
  - The GitHub watch's `timeoutMs` (`remote-tracker-github-core.mjs:878-893`) becomes the minimum of the slice and the remaining overall time. `isChecksWaitTimeout` with its mapping (`remote-tracker-core.mjs:2576-2578`) and the Forgejo `boundedWaitRunner` (`:5772-5797`) must tell a slice end apart from the overall deadline.
  - `pr-review-comments.md:242-243` gets an explicit carve-out for the cursor-resume repetition. The phrase "consumes no tokens while CI runs" (`merge-gate-delegated-run.md:1066`) is dropped.
- **The bot wait stays a single wait, capped at 9 minutes.** The existing rules against chaining stay (`iterate.md:719-721`, `merge-gate-configured-reviewer.md:355-362`). A configured value above the cap is clamped, and the clamp is reported once per top-level `merge-gate` or `iterate` invocation.
- **Scan guard.** A contract test scans code spans and fenced blocks in `src/**/*.md` for loop shapes (`until …; do … sleep`, `while … sleep`). Prose does not match. Today no source contains a loop shape, so the guard prevents regressions only. The loops observed at run time are measured by the post-merge criterion.

## Affected files

| File                                                                                                      | Description                                                                                         |
| --------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `src/shared/waiting.md` (new)                                                                             | table with anchor heading, foreground-limit values, timeout handling, ban on improvised loops       |
| `src/shared/top-level-gate-run.md`                                                                        | the await table moves out to `waiting.md`; the domain rules stay                                    |
| `src/shared/delegation-mandate.md`                                                                        | `:9`: no background commands for delegated orchestrators; blocking forms from `waiting.md`          |
| `src/shared/same-worker-correction.md`                                                                    | `:28` points to the named form                                                                      |
| `src/shared/deferred-gate-continuation.md`, `src/tools/fix.md`                                            | delegated `fix` as a hand-up sender                                                                 |
| `src/shared/host-pr-watch.md`, `src/shared/pr-review-comments.md`                                         | pointers; carve-out for cursor resume (`:242-243`)                                                  |
| `src/shared/capacity-refusal-retry.md`                                                                    | `:34` uses the `waiting.md` limit                                                                   |
| `src/shared/merge-gate-delegated-run.md`                                                                  | `pr-checks-wait` with `sliceMinutes` and cursor resume (`:1065`); drop `:1066` phrase               |
| `src/tools/iterate.md`, `src/shared/merge-gate-configured-reviewer.md`                                    | bot wait capped at 9 minutes, `timeout: 600000`, clamp reporting                                    |
| `src/shared/config-merge-gate-keys.md`, `src/shared/setup-advanced-settings.md` (`:122`)                  | document the cap                                                                                    |
| `src/scripts/remote-tracker-core.mjs`, `remote-tracker-shared-core.mjs`, `remote-tracker-github-core.mjs` | `sliceMinutes`, `resume` plus cursor, slice-vs-deadline distinction in the GitHub and Forgejo paths |
| `src/shared/remote-tracker-operations.md` (`:70`), `docs/user-guide/remote-tracker.md`                    | new fields                                                                                          |
| `AGENTS.md`, `docs/developer-guide/build-system.md`                                                       | latency principle handover                                                                          |
| tools gaining a `waiting.md` include                                                                      | `contextBudget` adjusted                                                                            |
| `test/no-improvised-polling-contract.test.mjs` (new)                                                      | loop-shape scan, plus a check for a second copy of the table                                        |
| `test/remote-tracker-polling-cli.test.mjs`                                                                | slice, resume, overall timeout, call without `sliceMinutes`, cursor mismatch                        |
| `test/workflow-contracts.test.mjs`, `test/delegation-mandate-contract.test.mjs`                           | moved anchors                                                                                       |

## Implementation details

### Approach

The work ships in two increments.

1. **Increment 1: helper only.** Add `sliceMinutes`, the cursor, `resume`, the slice/deadline distinction, and tests. Callers without the field keep today's behaviour.
2. **Increment 2: prose, hand-up and guard.**
   1. Inventory every wait site, including `capacity-refusal-retry.md:34`.
   2. Write `waiting.md` and move the await table into it.
   3. Repoint the wait sites.
   4. Add the delegated-orchestrator ban and the delegated-`fix` hand-up.
   5. Switch merge-gate to `sliceMinutes`.
   6. Cap the bot wait.
   7. Add the scan guard and adjust `contextBudget`.
3. **CI order in each increment.** After increment 2, re-record the merge-gate eval scenarios whose instruments changed, listed by name in the PR.

### Edge cases

- **A top-level caller on a host without a background mechanism.** Helper waits are sliced. Long commands are reported to the user as not run.
- **A child result gets lost.** This is why delegated orchestrators use foreground child calls only.
- **The configured bot wait is shorter than the cap.** It is used unchanged.
- **The overall deadline is reached.** The helper returns `timedOut: true`, and the existing merge-gate handling applies.
- **The system clock jumps between chunked calls.** The absolute deadline shifts by the jump. This is documented. Each call stays bounded on the monotonic clock.
- **The deferred-gate hand-up from delegated `fix` has no top level that can await** (a non-interactive session). The existing deferred-gate rules apply, and the gate is reported as not run.

### New required dependencies

None.

## Acceptance criteria

- [ ] `waiting.md` is the single owner of the table. A contract test fails if its anchor heading or table appears elsewhere.
- [ ] No source allows a delegated orchestrator to start a background command. Every delegated-orchestrator wait names a `waiting.md` form, and delegated `fix` is a documented deferred-gate sender.
- [ ] A `pr-checks-wait` call with `sliceMinutes` ends at the slice with `resume: true`. Resuming reaches the same overall deadline. A call without `sliceMinutes` behaves as today. A cursor mismatch fails with `INVALID_PAYLOAD`. Unit tests cover each case on GitHub and Forgejo.
- [ ] The bot wait is one `sleep` of at most 540 s with `timeout: 600000`, and the clamp is reported once per top-level invocation.
- [ ] The scan guard passes on the changed tree and fails on an injected loop shape.
- [ ] The AGENTS.md latency principle 8 (waiting) is added in increment 2's PR, not earlier, and marked active in `docs/developer-guide/build-system.md`, or recorded as already landed if that section does not exist yet.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer): across at least five real `fix` and merge-gate runs, `retro` session timing shows zero `sleep`/`until` loop commands and zero helper waits at the foreground limit.

## Validation plan

- Unit tests for the chunked wait.
- The contract tests listed above.
- `pnpm eval merge-gate verify --mode report`, with the named scenarios re-recorded.
- The post-merge `retro` comparison.

## Assumptions and open points

- Verified from logs: the loops came from delegated orchestrators, mainly delegated `fix` runs.
- The native Codex background mechanism and foreground limit are verified against current Codex documentation during implementation. Until then, the row falls back as described.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         0 |    3 |
| Scope           |        1 |         2 |    2 |
| Maintainability |        0 |         2 |    2 |

### Findings

- Round 1: the T3 delegate wait was removed; a native-Codex row was added; `resume` was separated from `timedOut`; bot-wait slicing was rejected by user decision; the scan was limited to code shapes; loop writers were evidenced from logs.
- Round 2: the handover line was tied to increment 2.
- Deep review, Scope/Logic, Critical: the chunking was self-contradictory. Decided by the user: opt-in through `sliceMinutes`.
- Deep review, Scope, Important: the ban removed delegated `fix` long gates. Decided by the user: delegated `fix` becomes a deferred-gate sender.
- Deep review, Important: the foreground limit was undefined, and the 120 s default applied. Incorporated: values stated once, `timeout: 600000`, 8-minute slice and 9-minute cap.
- Deep review, Important: the table needed a wait-kind column, and the await table had to move. Incorporated.
- Deep review, Important: the goal wording contradicted the background waits; the cursor loop needed a carve-out; the token phrase should go. Incorporated.
- Deep review, Important: code paths and cursor binding were missing. Incorporated.
- Deep review, Notes: the allowlist was dropped, because no loop shapes exist today; clamp reporting per invocation; `capacity-refusal-retry` was included; eval scenarios are named in the PR.

## Open points

- No open points.

## Build completion

Implemented on PR #967. The wait contract covers blocking mechanisms by host and caller,
bounded check slices with a shared deadline, one capped bot wait, and the hand-up of eligible
long validation gates from delegated `fix` runs. The polling guard rejects the loop shapes
that caused foreground timeouts.

All eight [GitHub checks](https://github.com/sebastian-software/effective-flow/actions/runs/48834840852)
passed on implementation commit `6acfbbfb`, including all three unit-test shards, formatting,
the build, and the distribution checks. A local run passed 791 workflow, remote-tracker
reference, and eval fixture tests. Independent reviews identified deadline, process cleanup,
and continuation issues that were addressed before CI passed.

Manual Merge Gate eval recording was moved to #975 under acceptance epic #903. The live
`apply` to `fix` suspension and replay remains part of post-merge host acceptance under the
[top-level gate ADR](../../adr/top-level-gate-runs.md#promotion-by-maintainer-decision).

### Pending post-merge measurement

- [ ] Post-merge (maintainer): across at least five real `fix` and merge-gate runs, `retro` session timing shows zero `sleep`/`until` loop commands and zero helper waits at the foreground limit.
