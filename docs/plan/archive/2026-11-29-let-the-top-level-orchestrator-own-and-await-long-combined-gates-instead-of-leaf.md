# Let the top-level orchestrator own and await long combined gates instead of leaf workers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Leaf workers today run a repository's mandated combined gate (for this repository the CI order
`pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`; `pnpm test` alone
takes 15–65 min under load) inside their own model turn. On Codex the exec session's yield
continuation counts as the same foreground call (`docs/developer-guide/architecture.md:159-161`), so
the leaf rule of `src/shared/delegation-mandate.md:7` (#852, refs #841) prescribes that long turn
instead of preventing it. In merge-gate #850 this cost two finished conflict resolutions: the Codex
token expired mid-turn, the worker's verdict was lost, an already green suite was never collected,
and the t3-project run `5b9daebd…` stayed `active` with its reservation held until the parent
released it by hand (local investigation report
`.effective-flow/investigation/investigation-2026-11-29-long-suite-still-runs-inside-the-polling-leaf-turn-the-leaf-foreground-rule-does.md`).

Goal, broad variant: wherever a workflow's leaf would run a combined gate, and the run's top-level
thread can reliably await a background command, the leaf leaves that gate unstarted and returns it
as a structured deferred entry; the **top-level thread** re-derives it, starts it, records it as an
owned run, awaits it through the host, verifies the tree, and routes the result back into the
workflow's existing pass/correction paths. Where no qualified wait exists, behavior stays exactly as
today.

This reverses the #841 decision "No workflow runs a handed-back command" (archived plan
`docs/plan/archive/2026-11-27-issue-841-leaf-workers-await-every-command-they-started-before-returning-done-or-abort.md`,
option "Orchestrator runs it", score 2). It is new orchestration capability with a new runtime
record and helper operations, so the recommendation is **Feature**.

Decisions confirmed by the user in this run:

1. Owner: the top-level thread. Of the delegated orchestrators, only merge-gate's delegated run
   (and the `iterate` rounds it dispatches) hands the pending gate up; other delegated orchestrators
   (T3 transport children) keep today's behavior. The hand-up grammar and `resume` schema are
   written caller-independent so a later channel can reuse them.
2. Hosts without a qualified wait: unchanged behavior (the leaf runs the gate in its own turn).
3. Criterion: every repository-mandated combined or top-level gate and every command in a detected
   `data.testCommands` is deferred; targeted checks never are.
4. The owned run gets a runtime record under `.effective-flow/` with a `cleanup` path.
5. Merge-gate's delegated run hands up through a new `SUSPENDED deferred-gate` return.
6. Qualification is keyed by host × harness family; T3+Codex gets its own candidate row.
7. Non-interactive and headless **sessions** are never eligible (session mode, not a tool's
   forwarded run state).
8. `review` adopts the change.
9. The top-level thread re-derives every command and runs it with at most the leaf's authority.
   Deferral requires a trusted head: the PR author passes the shipped author-trust rule and the head
   repository is the base repository (no fork).
10. All adopting sites ship in one delivery (not staged).
11. Merge-gate's `Host:` line gains the value `claude-code`, so the native Claude Code row also
    covers merge-gate's delegated path.
12. Behavioural proof of the active path happens in the post-release acceptance runs; this
    delivery proves routing with deterministic unit and contract tests.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow `origin/develop` `2ea9a352`; investigation report above; thread "Autopilot-Fehler in Issue 816 analysieren"
**Original outcome:** The mechanism ships dormant (every host row `unproven`) with all adopting sites wired and routing proven by unit and contract tests; once a row is qualified by a post-release acceptance run, no combined gate runs inside a leaf turn on that host for top-level sites and merge-gate's delegated path, and every top-level gate run has an owner record, a collected result and a release path; unqualified hosts and other delegated orchestrators behave as today. The #850 host combination (T3 with Codex as top-level driver) is covered only if its own row qualifies
**Last evaluated attempt:** None
**No-progress count:** 0
**Cumulative approach:** Fresh baseline; builds on #852 (leaf await rule), #669 (`quick` conflict validation), #884/#885 (quick reachability), and the `SUSPENDED host-pr-watch` channel of merge-gate
**Continuation decision:** None

## Architecture decisions

- **The delegation mandate is not edited.** Its leaf sentence already says a command the leaf does
  not run "stays unstarted and is named in its result as not run"; a deferred gate is exactly such a
  command. The deferral is a handoff-switched rule in the gate-running worker contracts. This avoids
  the 16-line cap, the "no `unless`" pin (`test/delegation-mandate-contract.test.mjs:698-703`) and
  the ordered mandate deltas in `scripts/compare-native-agent-baseline.mjs:298-306`.
- **Explicit in-run binding.** The mandate's lean bullet lets an orchestrator keep work that "a
  tool's explicit in-run rule binds … to the run". `top-level-gate-run.md` states that it is such a
  rule for re-deriving, starting, awaiting and releasing a deferred gate, and nothing else (no
  interpretation of failures). The ADR records this as the superseding answer to the #841
  objection.
- **Handoff-switched, never inferred by the leaf.** A leaf defers only when its handoff carries the
  exact line `Deferred gate: top-level`. Without it, behavior is today's. The orchestrator adds the
  line whenever the site is eligible, **regardless of validation mode**, so a leaf that escalates on
  its own (a resolver classifying a path high-risk under candidate `quick`, a validator falling back
  to `full` because remaining subcommands cannot run separately,
  `src/agents/code-validator.md:87-94`) still defers.
- **No orchestrator-run gate inside a delegated orchestrator.** Under a `Deferred gate:` line,
  `iterate` Phase 4 always routes the full gate through `code-validator` instead of starting "the
  project-wide quality gate" itself (`src/tools/iterate.md:1009-1014`).
- **What is deferred.** A gate-running leaf defers exactly: the command it would run as the
  repository-mandated combined or top-level gate under its existing reading of project instructions
  and CI (`src/agents/code-validator.md:62-67`); a whole-suite command a `test-writer` is told to run
  ("run all existing tests"); and, where the site ran `conflict-validation.mjs detect`, every
  `data.testCommands` entry its mode would execute. An ordered mandated sequence (such as this
  repository's CI order) is deferred **as a whole, in order**, as one entry; the leaf runs no member
  of it. Every other assigned check, and every targeted run (including build's base attribution of
  pending test identities, `src/shared/build-delegated-run.md:260-270`), still runs in the leaf. The
  leaf names the source of each entry.
- **Overlapping entries run once.** For one tree binding, `top-level-gate-run` merges entries from
  parallel leaves (refactor and maintain start `code-validator` and `test-writer` together,
  `src/tools/refactor.md:232-240,357-362`, `src/tools/maintain.md:180-183`): an entry whose commands
  an ordered entry already contains runs once as part of that superset, and its result maps to every
  contributing leaf.
- **The leaf's entry is a proposal, never an instruction.** Before starting, the top-level thread
  re-derives each entry itself — the mandated sequence from the project instructions and CI files
  of the bound tree, `data.testCommands` from its own `detect` result — and runs only an exact
  match, only with `cwd` equal to the recorded execution root, and within the row's `authority`
  mapping. A mismatch is reported and the gate counts as not run. A site sends the deferral line for
  a PR only when the head is trusted: the PR author passes `trustedAuthor`
  (`src/scripts/issue-intake-core.mjs:17-26`) and the head repository equals the base repository.
- **Authority mapping is part of qualification.** Each row carries an enumerated `authority` value
  (for example `same-sandbox-profile`) naming how the top-level run is kept within the leaf's
  authority on that host × harness (same sandbox profile as the leaf's role, no network beyond the
  leaf's, no credential environment beyond the leaf's). `top-level-gate-run.md` states the mapping
  per value; the acceptance run proves it.
- **Eligibility: environment facts from the run, table lookup by the helper.** A top-level run
  determines host and harness family from its running environment, a delegated merge-gate run or
  `iterate` round from its caller's `Host:` line — the host-identity rule of
  `src/shared/host-pr-watch.md:12-21`. It adds its delegation state (top-level, delegated
  orchestrator with a caller grant, transport child) and its session mode. New operation
  `command-run eligibility` checks only that these inputs are consistent and looks them up in the
  new `src/scripts/long-check-host-qualification.json`, keyed by host × harness family × install
  kind like `src/scripts/fast-harness-qualification.json`; it proves nothing about the environment.
  A transport child and any non-interactive or headless session are always `ineligible`. A delegated
  orchestrator is `ineligible` unless its caller, after its own `eligible` verdict, dispatched it with
  the closed line `Deferred gate: eligible`. Candidate rows: `t3-code`/`claude`,
  `claude-code`/`claude` (native), `t3-code`/`codex`; everything else is absent and therefore
  ineligible.
- **Host line extension.** Merge-gate's closed `Host:` line accepts `t3-code` and the new
  `claude-code`; `SUSPENDED deferred-gate` is allowed under both, while `SUSPENDED host-pr-watch`
  stays `t3-code`-only (`src/tools/merge-gate.md:137-144,282-283`,
  `src/shared/merge-gate-delegated-run.md:21`).
- **Per-host start and wait.** The harness-neutral text names, per row: on T3 Code the host's
  background command with `t3_background_wait` (Claude driver) or T3's notification run after the
  background command ends (Codex driver); on native Claude Code the background command's completion
  notification. The Claude-only parameter token and its timeout appear only in the `claude`
  rendering (`{{BUILD_TARGET}}`) and the developer guide, never in Codex or portable output
  (`build-lib.mjs:4962-4967`); that rendering uses the host's maximum background timeout (currently
  7 200 000 ms).
- **Three lazy fragments, each with one owner role.**
  - `src/shared/top-level-gate-run.md` (orchestrator side): in-run binding, eligibility call,
    re-derivation, overlap merge, record, start, await, wake disambiguation, tree snapshots,
    classify-only handoff, release, fallback. Adopting sites point to it with a `lazy-include` whose
    `when:` is "a worker handoff is about to carry, or a worker result carries, a `Deferred gate:` or
    `Deferred commands:` line"; each site's result-receiving step is bound to the same pointer before
    it accepts a `DONE`.
  - `src/shared/deferred-gate-return.md` (worker side): deferred set, ordered sequences, remaining
    checks, `Deferred commands:` line; included by `code-validator`, `merge-conflict-resolver` and
    `test-writer` with `when:` "the handoff carries `Deferred gate: top-level`".
  - `src/shared/deferred-gate-continuation.md` (hand-up side, caller-independent): the
    `Deferred gate: eligible` grant, `SUSPENDED deferred-gate`, `Deferred gate result:` grammar,
    record verification, `resume` restore and the leg bound; loaded at merge-gate Entry and `iterate`
    Phase 0 only when one of its lines is present.
- **Structured result line.** Beside the role's normal result, in the style of
  `src/shared/delegated-scope-return.md:12-13`:
  `Deferred commands: [{"commands":["pnpm agent:check","pnpm test",…],"cwd":"<abs root>","kind":"combined-gate"|"suite-command"|"test-command","source":"<instruction or CI path>"}]`.
  The keyword protocol is unchanged; a `DONE` carrying deferred commands is a **provisional pass**,
  accepted only through `top-level-gate-run`, never as a passed gate
  (`src/shared/completion-protocol.md:5,10`).
- **Tree binding in three snapshots.** The orchestrator records `HEAD`, the index tree and a
  working-tree status digest at deferral, immediately before start, and at completion. A change
  between deferral and start, or after completion before acceptance, is a mismatch: recorded,
  reported, the gate counts as not run. Changes between start and completion are the gate's own
  output and are reported as validation-generated changes under the existing `code-validator` rule
  (`src/agents/code-validator.md:130-135`).
- **Process lifecycle stays with `effective-delivery`.** Terminal states (`PASSED`, `FAILED`,
  `TIMEOUT`, unconfirmed termination), concurrency and cleanup follow that skill; a host-killed run
  is `TIMEOUT` when the host confirms the stop, otherwise unconfirmed termination. The fragment
  keeps only the `code-validator` minimal fallback (`src/agents/code-validator.md:119-124`).
  Skill-ownership manifest and guide record the delegation.
- **Failure classification stays with `code-validator`, in the orchestrator that owns the
  correction loop.** On a nonzero exit, that orchestrator (the top-level thread for top-level sites;
  the re-dispatched merge-gate run or the continuation `iterate` round for handed-up gates) hands
  the log path, exit code, tree binding and the site's attribution inputs to a fresh
  `code-validator` in **classify-only** scope: it reads the log, applies the site's attribution
  (`base-ci-then-local` in build, expected-failure lines), never reruns the gate, and returns the
  normal result that feeds the existing correction loop. The top-level thread of a handed-up gate
  passes on only exit, record and tree. Failures whose identity the log does not expose count as
  real (`src/shared/build-failure-attribution.md`). Classify-only is its own lazy-include in
  `code-validator.md` (a declared baseline delta). Spawn sites: one marker
  `<!-- spawn-site:top-level-gate-run/classify -->` and one marker
  `<!-- spawn-site:deferred-gate-continuation/classify -->`, each with its `src/shared/model-tiers.md`
  row.
- **Owned-run record.** New helper group `command-run` in `effective-flow-state.mjs`
  (`eligibility`, `register`, `attach`, `complete`, `release`, `list`, `prune`), modeled on
  `src/scripts/effective-flow-state-presence-core.mjs`: one JSON file per run under
  `<RUNTIME_STATE_ROOT>/.effective-flow/command-runs/<RUN_ID>.json` with token, session id,
  workflow, round, commands, cwd, the three tree snapshots, host task id, log path under
  `.effective-flow/command-runs/logs/`, started/completed time, exit code, state (`active`,
  `completed`, `released`, `orphaned`). No-clobber register, token-matched writes, size cap,
  `possiblyStale` by age without deciding by age. For a handed-up gate the record also carries a
  bounded `resume` object: the repair `dispatch` and `before`, `Returned commits:`, the stored
  scope-read record reference, the in-progress merge's `HEAD`/`MERGE_HEAD`, the round, the step that
  requested the gate, `legsUsed` and the leg bound. Entry restores it by token and never recomputes
  stored scope (`src/shared/merge-gate-delegated-run.md:1167-1178`).
- **Gate logs stay local and bounded.** Logs live only under the runtime root, never leave it, are
  capped (truncated head and tail beyond a fixed byte limit), and `cleanup` reports their size.
- **Release and orphan proof.** On abort, a stop request or a stop of the owning run, the
  orchestrator stops the host task through the host's own stop, clears a T3 wait registration
  (`waiting: false`), and sets `released`. After a hard interrupt that ended the turn, the next turn
  of the same session first lists its own `active` records and offers release. A record is
  `orphaned` only when it is `active`, the host reports its task as not running or unknown, and the
  owning session's wisdom file is absent (the presence-core proof,
  `effective-flow-state-presence-core.mjs:19-25`). `cleanup` lists records and, after confirmation,
  prunes completed, released or orphaned ones with their logs; it never kills a process. Each
  acceptance run checks that abort, interrupt and host timeout leave no active project-runner run
  behind; where the runner keeps one (t3-project), the guide names its own recovery command.
- **Verification evidence keeps its outcomes.** An observed top-level run maps to `passed` or
  `failed` with provenance `executed`; an unrun gate to `skipped`/`not-run`. The orchestrator becomes
  a permitted source in `src/shared/verification-evidence.md:28-35` and
  `src/scripts/verification-evidence-core.mjs`. No record id, token, absolute path or log text
  appears in any forge-bound text: verification evidence, merge-gate's Phase-6 outcome record,
  `iterate` summaries, PR bodies and comments.
- **Merge-gate hand-up via `SUSPENDED deferred-gate`.** The caller sends `Deferred gate: eligible`
  in its dispatch after its own `eligible` verdict; Entry accepts it only with a valid `Host:` line
  and roots. The delegated run then sends `Deferred gate: top-level` to its resolver and validator
  and `Deferred gate: eligible` to the `iterate` rounds it dispatches. It returns
  `SUSPENDED deferred-gate`, followed by `Round: <n>`, the deferred entry, the record token and what
  this dispatch has done so far, with the merge still in progress in its worktree; the channel is
  modeled on `SUSPENDED host-pr-watch` and the completion protocol's resume never applies to it. The
  caller runs the gate and re-dispatches with the closed Entry line
  `Deferred gate result: {"record","token","exit","tree"}`; Entry stays fail-closed for anything
  else (`src/shared/merge-gate-delegated-run.md:14-31`). Entry verifies the record (`completed`,
  token and session match, same round), the worktree and the in-progress merge, restores `resume`,
  and continues at the step that requested the gate.
- **Iterate legs.** An `iterate` round with `Deferred gate: eligible` sends `Deferred gate: top-level`
  to its validator, keeps its commits local, and returns `DONE` with `Deferred commands:` and
  `Returned commits:`; the delegated run suspends as above. After re-dispatch it starts a
  continuation `iterate` round carrying the verified `Deferred gate result:` line. `iterate` accepts
  `Deferred gate: eligible` and `Deferred gate result:` only from a delegated merge-gate handoff
  with a valid `Host:` line, and the result line only with a `completed` record whose token, session,
  workflow, round and returned commits match; otherwise Phase 0 fails closed. The continuation skips
  Phases 1–3, re-verifies the binding and enters Phase 4 step 2 (correction loop) or Phase 5 (push)
  (`src/tools/iterate.md:271,1039-1041`). A correction after a failed gate defers again and adds a
  leg; the `command-run` core increments `legsUsed` and refuses a leg beyond the bound (the value of
  `iterate`'s correction-loop bound), after which `iterate`'s existing escalation applies. One repair
  dispatch spans all legs; `repair-attempt` `record` runs once, after the last leg, with `after` from
  a fresh `pr-status-read` as today (`src/shared/merge-gate-delegated-run.md:1174-1196`).
- **Autopilot.** Autopilot's chain runs inline in its own session (`src/tools/autopilot.md:167-171`);
  its delivery-conflict steps adopt the fragment when that session is an interactive top-level
  session, regardless of autopilot's own unattended run state. Transport children it starts keep
  today's behavior.
- **Build.** `build` runs `build-delegated-run` inline in the caller (`src/tools/build.md` "Current
  route: inline Quality only"), so its sites are top-level, also when `apply-plan` drives it in the
  same thread. `validation-budget` maps `phase5Tree` to the start snapshot's tree and "valid full
  run" to an accepted top-level run.
- **Release behavior.** Every row ships `unproven`; all adopting sites ship dormant in one delivery.
  Each row carries `acceptance: {doc, anchor, releasedVersion}`; a row may be `qualified` only when
  the doc and anchor exist, `releasedVersion` is not newer than the current version, and `authority`
  is set. Rows flip in a follow-up commit after a recorded acceptance run on a released build, never
  during a run of the build under test (`docs/developer-guide/t3-acceptance-runs.md:75-78`). Tests
  reach the active path only through an overlay injected as a core-function parameter that the
  shipped CLI never exposes (no environment variable, no path read).

## Affected files

| File                                                                                                             | Description                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/top-level-gate-run.md`                                                                               | New lazy fragment, orchestrator side (see Architecture decisions)                                                                                                                         |
| `src/shared/deferred-gate-return.md`                                                                             | New lazy fragment, worker side                                                                                                                                                            |
| `src/shared/deferred-gate-continuation.md`                                                                       | New lazy fragment, caller-independent hand-up grammar and `resume`                                                                                                                        |
| `src/scripts/long-check-host-qualification.json`                                                                 | New table: three candidate rows, `unproven`, `authority`, `acceptance`                                                                                                                    |
| `src/scripts/effective-flow-state-command-run-core.mjs`                                                          | New core for the `command-run` group incl. `eligibility`, overlap merge, leg bound                                                                                                        |
| `src/scripts/effective-flow-state-core.mjs`                                                                      | Register group, operations, allowlist rows                                                                                                                                                |
| `build.mjs` / `build-lib.mjs`                                                                                    | Add the core and the JSON to `RUNTIME_SCRIPT_FILES`; validate the table                                                                                                                   |
| `src/scripts/verification-evidence-core.mjs`, `src/shared/verification-evidence.md`                              | Orchestrator as permitted source; outcome mapping                                                                                                                                         |
| `src/scripts/repair-attempt-core.mjs`                                                                            | One record per multi-leg dispatch                                                                                                                                                         |
| `src/agents/code-validator.md`                                                                                   | Lazy includes: `deferred-gate-return`; classify-only scope                                                                                                                                |
| `src/agents/merge-conflict-resolver.md`                                                                          | Lazy include; deferral satisfies "honor it in full" under the line                                                                                                                        |
| `src/agents/test-writer.md`                                                                                      | Lazy include for "run all existing tests" assignments                                                                                                                                     |
| `src/shared/model-tiers.md`                                                                                      | Rows for the two classify-only spawn sites                                                                                                                                                |
| `src/shared/build-delegated-run.md`                                                                              | Phase 5 full run and Phase 7 second full run adopt; `validation-budget` mapping                                                                                                           |
| `src/tools/refactor.md`, `src/tools/maintain.md`, `src/tools/docs.md`, `src/tools/fix.md`, `src/tools/review.md` | Their full-gate validation steps adopt the fragment                                                                                                                                       |
| `src/tools/iterate.md`, `src/shared/iterate-review-fix-validation.md`                                            | Phase 4 adopts; Phase 0 closed set gains the two lines; full gate always via `code-validator` under a line                                                                                |
| `src/tools/merge-gate.md`                                                                                        | `Host:` value `claude-code`; return contract `SUSPENDED deferred-gate`; dispatch list gains `Deferred gate: eligible` and `Deferred gate result:`; caller runs the gate and re-dispatches |
| `src/shared/merge-gate-conflict-resolution.md`                                                                   | Resolver and validator handoffs carry the line when eligible; one gate run per round                                                                                                      |
| `src/shared/merge-gate-delegated-run.md`, `src/shared/merge-gate-delegation-contract.md`                         | Entry lines, suspend return, `iterate` legs                                                                                                                                               |
| `src/shared/autopilot-delivery-conflict.md`                                                                      | Steps 7–8 adopt the fragment                                                                                                                                                              |
| `src/tools/cleanup.md`                                                                                           | List and prune `command-run` records, report log sizes                                                                                                                                    |
| `src/tools/*.md` touched                                                                                         | Update `contextBudget` from the build report                                                                                                                                              |
| `scripts/compare-native-agent-baseline.mjs`, `test/compare-native-agent-baseline.test.mjs`                       | Declared body deltas for the worker includes and the classify-only include                                                                                                                |
| `docs/adr/top-level-gate-runs.md`                                                                                | New ADR superseding the #841 decision                                                                                                                                                     |
| `docs/developer-guide/architecture.md`                                                                           | Rationale; keep the anchors pinned by `test/workflow-contracts.test.mjs:20274-20296`                                                                                                      |
| `docs/developer-guide/t3-acceptance-runs.md`                                                                     | Align the hand-back section; acceptance procedure per row incl. the release check                                                                                                         |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`                           | New fragments delegate to `effective-delivery`                                                                                                                                            |
| `docs/developer-guide/build-system.md`                                                                           | Runtime scripts, qualification table guard                                                                                                                                                |
| `docs/user-guide/` (cleanup, merge-gate pages)                                                                   | Owned gate runs and their cleanup                                                                                                                                                         |
| `test/command-run-state.test.mjs`                                                                                | New unit tests for the core                                                                                                                                                               |
| `test/top-level-gate-run-contract.test.mjs`                                                                      | New contract tests                                                                                                                                                                        |

## Implementation details

### Approach

1. Write the ADR (context, the twelve decisions, superseded #841 option, consequences).
2. Implement the `command-run` core with unit tests, including `eligibility`, overlap merge and the
   leg bound.
3. Add the qualification table, its build validation and the `RUNTIME_SCRIPT_FILES` entries.
4. Write `deferred-gate-return.md`; wire it and the classify-only include into the workers; update
   the baseline deltas.
5. Write `top-level-gate-run.md` with the `claude` rendering of start and timeout, and
   `deferred-gate-continuation.md`.
6. Extend the `verification-evidence` and `repair-attempt` cores.
7. Adopt at each site: merge-gate (`Host:` value, dispatch list, Entry, suspend channel, conflict
   resolution), iterate (Phase 0, Phase 4, legs), build, refactor, maintain, docs, fix, review,
   autopilot delivery conflict. Add the model-tier rows.
8. Extend `cleanup.md`; update docs, skill-ownership and `contextBudget` lines.
9. Validate once: `git diff 68a7eda6 -- src/shared/delegation-mandate.md` is empty.
10. After release, run the acceptance run per candidate row and flip qualified rows in a follow-up.

### Edge cases

- Wake disambiguation: while awaiting, a wake that is not the record's task completion (a T3 PR
  watch wake, a user message) does not touch the execution root; it answers or re-registers the
  wait and leaves the workflow suspended. A user message asking to stop triggers release.
- Hard interrupt ends the turn: the next turn offers release of its own `active` records first.
- Host loses the task or no wake arrives: the record stays `active`; the next turn or `cleanup`
  reports it with its log path and the orphan proof; no automatic restart.
- Host kills the run at its timeout: `TIMEOUT` or unconfirmed termination per `effective-delivery`;
  the gate counts as not executed; the site's existing environment/timeout handling applies.
- Tree changed outside the run window: mismatch, gate not run for that tree.
- Re-derived command differs from the leaf's entry: reported, gate not run, leaf result not
  accepted as a pass.
- Untrusted head (author fails `trustedAuthor`, or a fork): no deferral line; behavior as today.
- `quick` effective mode: `data.testCommands` excluded and covered by CI as today; a leaf
  escalation to `full` still defers because the line is sent regardless of mode.
- Protected native macOS validation: unchanged; its admission/request/receipt chain wins.
- Environment signature on the top-level run: classified by the classify-only validator with
  today's classes; `validation-environment-continuation` still applies.
- No mandated combined gate: nothing deferred, no `Deferred commands:` line.
- Parallel leaves with overlapping entries: one run of the superset, result mapped to each leaf.
- Leg bound reached: no further deferral; `iterate`'s existing escalation applies.
- Worktree removed or merge aborted while a run is active: release first, then the existing
  lifecycle transition.

## Acceptance criteria

- [ ] `command-run` unit tests prove no-clobber register, `NOT_OWNER` on token mismatch, size cap,
      idempotent `complete`, `release`, staleness flag, `orphaned` only with the full proof,
      `prune` only completed/released/orphaned, the log cap, overlap merge to one run, the leg bound,
      and `eligibility` verdicts for every row, for a delegated caller with and without
      `Deferred gate: eligible`, a transport child and a non-interactive session.
- [ ] Unit tests prove tree-snapshot handling: a change before start or after completion is a
      mismatch; a change during the run is reported as generated and accepted.
- [ ] Unit tests prove the trust rule: a failing `trustedAuthor` or a fork head yields no deferral
      line.
- [ ] Unit or contract tests prove that `iterate` Phase 0 and merge-gate Entry reject
      `Deferred gate: eligible` without a valid `Host:` line, and `Deferred gate result:` without a
      matching `completed` record.
- [ ] Unit tests on `repair-attempt-core` prove that a one-, two- and three-leg dispatch records
      exactly one repair attempt whose range contains the pushed commits.
- [ ] The build fails when a shipped row is `qualified` without a resolvable `acceptance` entry or
      without `authority`; a contract test proves the shipped CLI reads no overlay source.
- [ ] A contract test proves: every adopting site and its result-receiving step carry the
      lazy-include with the exact `when:`; the three workers carry their includes; each line token is
      owned by exactly one fragment; no Codex or portable output names the Claude-only parameter;
      with every row `unproven` no rendered handoff can carry a `Deferred gate:` line without the
      `eligibility` call; no forge-bound template or report rule of an adopting site admits a record
      id, token, absolute path or log text.
- [ ] Eager text changes are limited to: one pointer line per adopting step, `contextBudget` lines,
      merge-gate's `Host:` value, return-contract entry and two dispatch-list lines, `iterate`'s two
      Phase 0 closed-set lines, and `cleanup.md`'s record step.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- Unit tests: `test/command-run-state.test.mjs`; tree snapshots; trust rule; `repair-attempt` legs;
  `verification-evidence` orchestrator source and mapping; qualification-table guard.
- Contract tests: `test/top-level-gate-run-contract.test.mjs` as in the acceptance criteria.
- One-time check in this delivery: `git diff 68a7eda6 -- src/shared/delegation-mandate.md` is empty.
- Existing suites stay green: `test/delegation-mandate-contract.test.mjs`,
  `test/compare-native-agent-baseline.test.mjs` (with the new deltas),
  `test/model-tiers-contract.test.mjs`, `test/workflow-contracts.test.mjs`,
  `test/conflict-validation.test.mjs`, `test/build-lib.test.mjs`.
- Behavioural evals: evidence debt for `merge-gate`, `iterate`, `build-context` and `focus` is
  reported, not blocking, per `docs/adr/pragmatic-test-release-policy.md`; no new eval scenario
  exercises the active path.
- Post-release acceptance (separate follow-up completion condition): one run per candidate row
  proving the active path (leaf returns `Deferred commands:`, top-level thread runs it once, merge-gate
  runs the combined gate once per round) and the release check (abort, interrupt, host timeout leave
  no active runner run), recorded under `docs/developer-guide/` and referenced by the row's
  `acceptance` entry.

## Assumptions and open points

- Assumption: the planned-build delegated runner stays dormant; it gets no hand-up channel.
- Assumption: a T3 transport child never awaits on its own behalf
  (`src/shared/t3-delegation-transport.md:16-17,83-84`) and keeps today's behavior (decision 1).
- Assumption: the node:test spec reporter exposes test identities in the log, so classify-only
  attribution works for this repository; other runners fall back to "failure is real".
- Assumption: a T3 thread driven by Codex receives a notification run when a background command
  ends (observation in `docs/developer-guide/focus-schedule-evidence.md:166`); its row stays
  `unproven` until an acceptance run confirms it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         5 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         2 |    2 |
| Testability     |        0 |         3 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    0 |

Deep interactive review (`plan-review`, 2026-11-29). All findings are incorporated or decided; no
critical finding and no blocking open point remains.

### Findings

- Architecture, Important — the native Claude Code row could never cover merge-gate's delegated path (`Host:` accepted only `t3-code`): decided, `Host:` gains `claude-code` (decision 11).
- Architecture, Important — decision 1 scope for other delegated orchestrators: decided, merge-gate's delegated run only, with caller-independent grammar (decision 1).
- Architecture, Important — `iterate` could start the project-wide gate itself: incorporated, the full gate always goes through `code-validator` under a line.
- Architecture, Important — no line for `iterate` as a second-level delegated orchestrator: incorporated, `Deferred gate: eligible` with `Host:` check in Phase 0.
- Architecture, Important — autopilot was both adopting site and delegated orchestrator: incorporated, adopts by session mode; its transport children keep today's behavior.
- Architecture, Note — classify-only spawn sites unlisted: incorporated, two named markers and a separate lazy include.
- Security, Important — per-commit author trust was not implementable: decided, PR author plus no fork (decision 9).
- Data protection, Note — gate logs had no cap or retention: incorporated.
- Error cases, Important — overlapping entries from parallel leaves ran the suite twice: incorporated, superset merge.
- Error cases, Important — leg bound had no persisted counter: incorporated, `legsUsed` and bound in the record, enforced by the core.
- Error cases, Note — build base attribution misdescribed as a deferred record: incorporated, it stays a targeted leaf run.
- Error cases, Note — hard interrupt left no release chance: incorporated, next turn offers release.
- Testability, Important — eval reach of the active path: decided, post-release acceptance plus deterministic routing tests (decision 12).
- Testability, Important — "recorded acceptance evidence" was not machine-checkable: incorporated, `acceptance` entry with guard.
- Testability, Important — eager-text criterion contradicted required edits: incorporated, permitted deltas listed.
- Testability, Note — Codex start/await mechanism unnamed: incorporated, per-host start and wait.
- Maintainability, Important — a permanent byte-identity pin on the mandate: incorporated, one-time diff check.

### Review history (2026-11-29, plan)

Result at that time: Revision required

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    1 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Internal review after the batch round (gap analysis, internal review and full re-review of the security change): eligibility of the delegated merge-gate run, suspend/resume state, fragment split, overlay bypass, authority mechanism, head trust, forge-text paths, classification routing and leg bound were incorporated; decision-1 scope and eval reach were left open and are decided in the current pass.

## Open points

- No open points.

## Build completion

**Date:** 2026-11-29
**Workflow:** effective-flow build (inline Quality route; delivery continues plan PR #887)

### Requirement

Implemented as approved: leaf workers defer a mandated combined gate under the handoff line
`Deferred gate: top-level`; the top-level thread re-derives, records, runs, awaits and routes it;
merge-gate's delegated run hands the gate up through `SUSPENDED deferred-gate`; every host row ships
`unproven`, so behavior is unchanged until a post-release acceptance run qualifies a row.

### Architecture decisions and deviations

- Implemented as planned, with these deviations:
  - The adopting sites' `when:` trigger is "this site is about to start a gate-running worker in
    any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a
    worker result carries a `Deferred commands:` line". The planned text depended on a decision
    only the loaded fragment makes, so the mechanism could never have activated.
  - The autopilot delivery-conflict site is not eligible until it has a session id with a liveness
    marker: autopilot keeps no wisdom file, so its record would have no owner proof.
  - Added `command-run show` (token-checked read for the continuation's record verification); the
    allowlist has 93 rules.
  - Added the lazy fragments `classify-only-validation.md` (lazy-include target for the validator's
    classify-only scope) and `cleanup-command-runs.md` (cleanup detail).
  - The build has no per-target rendering block, so the Claude-only background parameter and its
    7 200 000 ms maximum appear only in the developer guide; shipped text says "the host's maximum
    background timeout".
  - `CI-repair` instructions refuse lines starting with `Host:`, `Deferred gate:` or
    `Deferred gate result:` (delegation envelope).
- ADR: `docs/adr/top-level-gate-runs.md`.

### Affected files

New: `src/shared/{top-level-gate-run,deferred-gate-return,deferred-gate-continuation,classify-only-validation,cleanup-command-runs}.md`,
`src/scripts/effective-flow-state-command-run-core.mjs`, `src/scripts/long-check-host-qualification.json`,
`test/command-run-state.test.mjs`, `test/top-level-gate-run-contract.test.mjs`, `docs/adr/top-level-gate-runs.md`.
Changed: the adopting tools and fragments listed in the plan, the three worker contracts,
`model-tiers.md`, `setup-allowlist.md`, `verification-evidence.md`, the state, settings,
verification-evidence, repair-attempt and delegation-envelope cores, `build.mjs`, `build-lib.mjs`,
`scripts/{compare-native-agent-baseline,distribution-smoke}.mjs`, the developer and user guides, and
the affected tests.

### Implementation details

- `command-run` helper group: `eligibility`, `register`, `attach`, `complete`, `release`, `list`,
  `show`, `prune`; legs counted from stored records per dispatch; absolute log path under the runtime
  root; trust facts (`prAuthorTrusted`, `headRepoIsBase`) enter the eligibility verdict.
- Qualification table: five rows (`t3-code`/`claude`, `claude-code`/`claude`, `t3-code`/`codex`),
  all `unproven`, `authority: same-sandbox-profile`; the build refuses a `qualified` row without a
  resolvable `acceptance` entry and any shipped overlay.

### Test results

- Phase 5 full `pnpm test` (run by the top-level thread through t3-project): 7405 tests, 6 failures.
  Two were new and repaired; the five load-timing identities passed targeted on the candidate, and
  one of them also fails on the base (`pre-existing`).
- Phase 7 second full run (condition (b): `build.mjs`, `build-lib.mjs` in the Delta): 7419 tests,
  0 failures. `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` passed.
- Behavioural eval evidence debt is expected for the `merge-gate`, `iterate` and `build-context`
  suites; not run.

## Review findings

**Date:** 2026-11-29
**Reviewer:** effective-flow-nodejs-reviewer (two slices, two re-check passes, one floor full pass)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    33 |
| Open / Not implemented |     0 |

One note (eager text beyond the permitted list in `merge-gate.md` and `cleanup.md`) was closed
without change as part of the return-contract entry and the record step.
