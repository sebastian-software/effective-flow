# Unattended concept run in one session without T3 Code

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#10
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** `autopilot <concept-file>` also works in Claude Code and Codex without T3 Code. The session in which
the user starts it takes the packages one after another to one draft PR, with the same run record, rules and report.

1. **One session does everything.** It leads the run, plans each package and implements it. A separate read-only
   reviewer still compares each plan with the concept before the session approves it.
2. **One package at a time.** Each stage works in a worktree the run creates. Worktrees of finished packages are
   removed at the end; blocked packages and interrupted attempts with work of their own keep theirs.
3. **Start check.** A session that visibly asks for permissions or is restricted is refused. When the session cannot
   tell its mode, the run starts and names the mode it needs.
4. **Restart.** The same command continues, also in a new session. Finished packages stay; an interrupted stage starts
   again. Another session takes over when the old one has provably ended; otherwise the start asks the user once.
5. **Long conversations.** After the host compacts the conversation, the session reads the run record and its notes
   again and goes on with the current stage.
6. **Long tests.** Claude Code runs them in the background. Codex has no reliable wake there, so a worker waits for
   them. Without test capacity Codex pauses the package until the next start instead of waiting on.
7. **No change on T3 Code.** Its existing tests keep their expectations. A session inside T3 Code never falls back to
   the new way.

**Non-goals:** parallel packages without T3 Code; headless sessions such as `claude -p` and `codex exec`; moving an open
run to another host, also between Claude Code and Codex; changes to scoring, scope, publication or the report; exchanging the installed skill.

**Acceptance:** two real runs with three packages each, one with Claude Code on GitHub and one with Codex on Gitea, each
interrupted once. They use separate configuration folders, so the installed build stays untouched. Before the code, the
user starts one short probe session per program. For the runs the user names the test repositories, signs in once per
program, approves both test concepts, starts and interrupts both runs, and compacts the conversation once on Claude Code.

**Package 9** runs at the same time and may fix the same files. The first step compares this plan with the shared
branch; no acceptance run here starts while a run of package 9 is active.

Glossary change: Local run — new

**Risks:** the conversation can still become too long for one stage; a run stops at a permission prompt when the mode
was unknown; the session approves plans it wrote; one Codex run and one Claude run do not cover every combination.

## Requirement

Work package 10 of [Unattended concept delivery with
autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md). Its goal: the same command works on
hosts without T3 threads. Scope: one package after another in the starting session, with the same run record, rules
and report, and the handling of long conversations. It is done when

- a concept with three packages reaches a draft PR on each host, and
- an interrupted run continues there.

Packages 6, 7 and 8 ([sequential run](archive/2026-12-28-sequential-unattended-concept-run-on-t3-code.md),
[decision report](archive/2026-12-28-decision-report-and-revision-of-single-decisions-in-a-concept-run.md),
[parallel packages](archive/2026-12-29-independent-packages-of-a-concept-run-in-parallel.md)) supply the record, the
observer instructions, the report and the limits this plan reuses. Package 8 left one point: the limit of packages has
to depend on the host.

The workflow is Feature: an existing command gains two hosts and a new way to run a package stage.

## Outcome checkpoint

**Primary source:** work package 10 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the two "done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

A **local run** is a concept run whose observer is a native Claude Code or Codex session. The term goes into the
glossary, because rules and documents need a short name for it.

- **Both stages run in the starting session** (user, 2026-12-30). This follows the concept's decided runtime, and Claude
  Code can wait for long suites only at the top level. Rejected: planning in a sub-agent (two different flows, and it
  needs nested sub-agents) and both stages in sub-agents (suites over ten minutes would block on Claude Code).
- **The session ID takes the place of the thread ID.** `CLAUDE_CODE_SESSION_ID` and `CODEX_THREAD_ID` are read by the
  helper, never typed by the model. The record keeps its fields; `observer.host` gains `claude-code` and `codex`. The
  dispatch of a local stage records the observer's own ID as its thread.
- **T3 Code is recognized first and never falls through.** Runtime information, T3 tools or `T3CODE_THREAD_ID` mean T3
  Code. A missing or failing T3 tool there stays a refusal, as today.
- **The existing dispatch, ledgers and collection stay.** A local stage uses its one-time dispatch, opens its autopilot
  ledger, closes it and is collected like a thread. Only the launch and the wait differ. That keeps one state machine
  and one report.
- **The helper decides the limit by host.** A local run has at most one open dispatch and one package in progress; T3
  Code keeps three. Text alone could not enforce that after a compaction.
- **One new next step, `continue-stage`.** For an open dispatch of a local run `run-next` returns it instead of `wait`,
  because nobody else works on the stage.
- **The operating system proves the end of an old session.** The concept claim already holds the session's process ID
  and start time. On T3 Code it proves nothing, because threads share processes; for a local session it is the only
  evidence. A process that is provably gone permits the takeover; everything else needs the user's statement.
- **A run-created worktree per dispatch,** below the configured worktree directory, with a lifecycle record. The
  implementing workflow treats it as `harness-managed`: it neither removes nor claims it. Planning gets a branch per
  dispatch, because a repeated stage on the same base would otherwise meet the branch its old worktree still holds.
- **Permission mode** (user, 2026-12-30): restricted refuses, unknown starts with a notice.
- **Acceptance build in separate configuration folders** (user, 2026-12-30), and **two runs** (user, 2026-12-30).

## Affected files

| File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Description                                                                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shared/wisdom-accumulation.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                       | The fixed name of the observer's notes in a local run                                                                                                  |
| `src/shared/autopilot-concept-local.md` (new)                                                                                                                                                                                                                                                                                                                                                                                                                                             | Everything only a local run needs: session facts, running a stage, continuing it, notes, takeover, tidying                                             |
| `src/shared/autopilot-concept-run.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Preamble (a local observer runs the stages itself), host decision at the start, refusal table, pointers from "Launch" and "Wait", row `continue-stage` |
| `src/shared/autopilot-concept-package.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Entry of a stage by the observer itself, with the checkout named instead of taken from the session                                                     |
| `src/shared/autopilot-concept-restart.md`, `src/shared/autopilot-concept-end.md`, `src/shared/autopilot-concept-integration.md`, `src/shared/autopilot-concept-security-stop.md`                                                                                                                                                                                                                                                                                                          | Local evidence for an end, removal of finished worktrees, ending the own stage where the text ends threads                                             |
| `src/shared/concept-run-rules.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                         | Consent, implementation checkout, capacity hold and observer approval name the local run                                                               |
| `src/shared/worktree-integration.md`, `src/shared/scored-decisions.md`, `src/shared/caller-owned-commit.md`, `src/shared/build-run-contract.md`                                                                                                                                                                                                                                                                                                                                           | The line `Execution root:` of a local stage as the workflow's checkout; outer ownership of a reused checkout                                           |
| `src/shared/waiting.md`, `src/shared/full-suite-limits.md`, `src/shared/top-level-gate-run.md`, `src/agents/code-validator.md`                                                                                                                                                                                                                                                                                                                                                            | Capacity hold on native Claude Code, long command of a Codex worker in a concept run, facts of a local stage                                           |
| `src/shared/cleanup-concept-runs.md`, `src/shared/overview-card.md`, `src/shared/next-steps.md`                                                                                                                                                                                                                                                                                                                                                                                           | Local evidence and worktrees; the command is offered on three hosts                                                                                    |
| `src/tools/autopilot.md`                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Description, pointer, `Execution root:` line of a local stage, `contextBudget`                                                                         |
| `src/tools/build.md`, `src/tools/fix.md`, `src/tools/refactor.md`, `src/tools/docs.md`                                                                                                                                                                                                                                                                                                                                                                                                    | Only where the shared rule for that line is not enough; `contextBudget` where a loaded fragment grows                                                  |
| `src/scripts/concept-run-core.mjs`, `src/scripts/concept-run.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                         | Hosts, `session-identity`, limit by host, `continue-stage`, process evidence for takeover, collection, continuation and pruning                        |
| `src/scripts/concept-integration-core.mjs`, `src/scripts/concept-integration.mjs`                                                                                                                                                                                                                                                                                                                                                                                                         | `stage-checkout` and `release-stage-checkouts`                                                                                                         |
| `src/scripts/effective-flow-state-planning-claim-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                | Check whether a recorded process is an ancestor of the helper                                                                                          |
| `src/scripts/effective-flow-state-command-run-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                   | The reason `concept-run` also admits host `claude-code`                                                                                                |
| `src/scripts/autopilot-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                          | `run-check` names the checkout of a local stage, and only of a local one                                                                               |
| `src/scripts/concept-run-approval-core.mjs`, `src/scripts/concept-run-approval.mjs`, `src/scripts/concept-delivery-core.mjs`, `src/scripts/concept-delivery.mjs`                                                                                                                                                                                                                                                                                                                          | The observer writes `approve` and `order-append` use the same identity check                                                                           |
| `src/scripts/overview-core.mjs`                                                                                                                                                                                                                                                                                                                                                                                                                                                           | The new action, and no "watch this thread" for a local session                                                                                         |
| `test/concept-run-*.test.mjs`, `test/concept-integration-core.test.mjs`, `test/concept-delivery-core.test.mjs`, `test/concept-package-planning-contract.test.mjs`, `test/autopilot-core.test.mjs`, `test/command-run-state.test.mjs`, `test/overview-*.test.mjs`, `test/concept-approval-contract.test.mjs`, `test/cleanup-concept-runs-contract.test.mjs`, `test/no-improvised-polling-contract.test.mjs`, `test/top-level-gate-run-contract.test.mjs`, `test/support/concept-run-*.mjs` | Local cases beside the T3 cases                                                                                                                        |
| `docs/adr/concept-run-record.md`, `docs/adr/automation-tool-category.md`, `docs/adr/top-level-gate-runs.md`, `docs/adr/human-intent-approval.md`                                                                                                                                                                                                                                                                                                                                          | One amendment each: local observer and its evidence, hosts, eligibility, the same session plans and approves                                           |
| `docs/system/architecture.md`, `docs/system/glossary.md`                                                                                                                                                                                                                                                                                                                                                                                                                                  | Flow "Concept run"; new term Local run, wording of Package dispatch                                                                                    |
| `docs/user-guide/tools-automation.md`, `docs/user-guide/tool-flow.md`, `docs/user-guide/tools-understand.md`, `docs/user-guide/tools-setup.md`, `docs/user-guide/glossary.md`                                                                                                                                                                                                                                                                                                             | Hosts, needed permission mode, restart, differences to T3 Code                                                                                         |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/architecture.md`                                                                                                                                                                                                                                                                                                                                                                                                            | New operations and the local run                                                                                                                       |
| `docs/developer-guide/concept-run-cli-acceptance.md` (new)                                                                                                                                                                                                                                                                                                                                                                                                                                | Setup, runs and evidence of the acceptance on both hosts                                                                                               |

**Shared with package 9.** Fixes from its acceptance can touch every `autopilot-concept-*` fragment,
`concept-run-thread-wait.md`, `concept-run-rules.md`, `concept-run-core.mjs`, `concept-integration-core.mjs`, their
tests, `docs/adr/concept-run-record.md` and the user guide. This package puts its text into the new fragment where it
can, changes the shared ones only at the decision points, and does not touch `concept-run-thread-wait.md`,
`autopilot-concept-parallel.md`, `docs/developer-guide/t3-acceptance-runs.md` or
`docs/developer-guide/t3-unattended-run-acceptance.md`.

## Implementation details

### Approach

1. **Compare with the shared branch.** Fetch `origin/effective-flow/concept-autopilot-integration` and compare this plan
   with every commit after `2e5f97a0`. Fixes of package 9 take precedence. A change that contradicts a decision above
   goes back to the user before any code.

2. **Verify the host facts** in a native session of each program, before code depends on them. This starts no concept
   run and writes only below a temporary directory. Record program version and result in the new acceptance guide:
   - the ID variable is set in shell calls, stays the same after a resume and a compaction and differs in a new session;
   - one process holds one conversation, and it is an ancestor of every helper call, also in the needed permission mode
     and from a subshell; on Claude Code compare it with `CLAUDE_PID`;
   - what the session can tell about its permission mode, and which signal marks a headless session (`claude -p`,
     `codex exec`);
   - on Claude Code, a background command wakes the session after it ended its turn;
   - on Codex, a worker that keeps continuing its shell call gets the result of a command of more than ten minutes;
   - how a compaction happens during a stage: on Claude Code by the user's command while the session waits for a
     background command, on Codex automatically through a low `model_auto_compact_token_limit` in the test configuration.

   The user starts these two sessions in a terminal outside T3 Code, without inherited `T3CODE_*`, `CLAUDE*` or `CODEX*`
   variables; otherwise a probe would read the values of the session that started it. A refuted fact that a
   decision above relies on goes back to the user.

3. **Session identity and start check.** For `claude-code` and `codex` one shared function derives the identity from the
   environment. The four helpers the observer writes with use it: `concept-run`, `concept-integration`,
   `concept-run-approval` (`approve`) and `concept-delivery` (`order-append`). This holds for the start operations,
   `takeover`, every write of the observer and, in a local run, `run-next`: a session that is not the observer gets
   `NOT_OBSERVER` instead of a next step, because the stage and the notes now belong to another session. The function
   takes the host from the run record; for a T3 run nothing changes. The helpers refuse when
   `T3CODE_THREAD_ID` is set, when the host's variable is missing, or when a given `threadId` differs. The read-only
   operation `session-identity` returns ID and process for the first call and after a compaction. `start-check`, `open` and `continue` accept
   `claude-code` and `codex` with `runtimeMode` `full-access`, `restricted` or `unknown`:
   - `restricted` is the blocker `runtime-mode-unsupported`;
   - `unknown` is the notice `runtime-mode-unknown`, reported once with the mode to set;
   - T3 Code still accepts `full-access` only.

   `full-access` means, on Claude Code, that the session context states that permission prompts are bypassed; on Codex,
   approval policy `never` with full access to the file system and network. Any other stated mode is `restricted`. A
   headless session, recognized by the signal of step 2, is the blocker `session-headless`; without a reliable signal it
   gets the notice for an unknown mode. The checks that need T3 tools apply to T3 Code only.

4. **Limit by host.** The two limits of package 8 become one for a local observer, in `run-next` and in
   `package-dispatch`. A package that waits for test capacity does not count, as today, so the independence check still
   applies when such a package is overtaken.

5. **Checkout of a stage.** Integration `stage-checkout` takes the dispatch of a local run that is still unused and
   creates its worktree at the dispatch's `baseCommit`:
   - stage `plan` on a new branch named after package and dispatch, which `plan-start-branch` and its deletion rule do
     not know; stage `implement` on the package branch of `commit-plan`, which gets a new number for each repetition;
   - a path derived from the dispatch ID through the existing path helpers, and a lifecycle record of the run;
   - a repeated call after a crash returns the same checkout; a foreign directory or a branch in use is refused.

6. **Run a stage.** The new fragment replaces "Launch": `package-dispatch`, `stage-checkout`, `dispatch-launched` with
   the own ID, a note, then `autopilot-concept-package` inline. That fragment gets an entry for this case. It
   - names run, package and dispatch directly, because there is no control line from a message;
   - uses the checkout wherever it says "the thread's checkout", for the configuration call as well;
   - for `implement`, runs `worktree.setup` in the checkout directly after `run-init`, because T3 Code did this for its
     threads and no workflow sets up a reused checkout. The ledger exists by then, so a refusal for capacity takes the
     hold or exit of step 9 and any other failure is a `post-branch-failure` blocker;
   - adds the line `Execution root: <checkout>` to the call of `build`, `fix`, `refactor` or `docs`. The four
     workflows then take that checkout for their receipt, configuration and plan path, although the session stands in
     another one. When the run's observer is local, and only then, `run-check` returns a field `localStage` with the
     checkout the ledger recorded at `run-init`. That field alone makes the line mandatory: it counts only when it names
     exactly this registered worktree beside the scored lines, and a missing, repeated or differing line stops before
     any write, so no workflow falls back to the session's checkout. A T3 stage has neither field nor line. The use
     beside `Commit: caller-owned` stays separate;
   - keeps every check, ledger call and gate unchanged, and returns to the loop instead of ending the session.

   After the ledger is closed the observer calls `package-collect` and `run-next`. It reads the stage result only from
   there, and it does not repeat the stage's report in the chat.

7. **Continue a stage.** `continue-stage` names package, stage, dispatch, checkout, the ledger's run ID and whether the
   dispatch was used:
   - unused, with no session or this one recorded: go on with `stage-checkout`, which repeats safely; `dispatch-launched`
     follows only when no session is recorded. `package-dispatch` is not called again, because it refuses a dispatch
     that names a session;
   - unused, with an earlier session recorded: `package-collect` with `threadEnded: true`, then `run-next`;
   - used, and this session was working on it before a compaction: go on with the workflow at the noted step;
   - used, and the user started anew or the notes do not show the step: `package-collect` with `threadEnded: true`, then
     `run-next`. The stage starts again, at most three times as today; its old worktree stays.

   When `package-collect` answers `pending` with `claim-recent`, the session waits once with `sleep 60` and repeats the
   same call. Today only `concept-run-thread-wait` says so, which a local run does not load.

   Before that collection the session settles its own running gate ("Gate first" of `autopilot-concept-restart`). For a
   local run the helper lets it through although the ledger still holds a current wait, when the dispatch names the
   calling session or a session in the record's `takeovers`: such a wait ended with its session. The same rule applies
   where `continue` and `run-prune` settle old dispatches. On T3 Code `WAIT_CURRENT` stays.

8. **Long conversations.** The name of the observer's wisdom file is derived from the concept run ID in a local run, and
   `continue-stage` returns its path, so a compacted summary cannot lose it. The file gets a fixed first part: the skill path, the
   fragments to read again, run ID, package, stage, dispatch, checkout, ledger run ID, workflow and current step, the
   session ID of the inner workflow's own notes, and the handles of a running gate or worker. The session updates it at
   each stage start, at each phase of the inner workflow and before each wait. After a compaction it calls
   `session-identity`, and `run-list` when it no longer knows the run. Only when it is still the run's observer does it
   read the notes, then the named fragments and the inner notes, and list the running gates of both session IDs;
   otherwise it stops. What still runs is awaited as "Loop" says; only then follows `run-next`. The run never triggers a compaction itself.

9. **Long tests and capacity.**
   - Claude Code: `command-run eligibility` admits a stage of an open concept run on `claude-code` as it does on T3 Code;
     that host row is already qualified. The capacity hold runs there as a background command.
   - Codex: no host row is added, so workers run the suite themselves. Today the wait table forbids that for a long
     command. It gets one exception, switched on by one handoff line that only a stage or the observer of a local Codex run
     sends to its validating worker: the worker continues the same shell call until the command ends, as one foreground
     call, with the timeout bound of `full-suite-limits`. An ended turn or a lost shell session is `not executed (time)`
     and is never replayed. The statement in "Foreground waits" that a shell session proves no completion gets the same
     exception. This rests on the last fact of step 2. If it is refuted, suites that do not
     fit block their package there, and the user decides before the implementation goes on.
   - Codex has no hold: when the capacity wait ends, the stage takes the existing capacity exit, the package is `paused`,
     and the run goes on with the others. Work and worktree stay, as EF-VAL-002 demands.
   - The observer's own gates on the integration checkout follow the same two ways.

10. **Restart and takeover.**
    - `open`, `takeover` and `run-resume` store the current session process in the claim. The helper looks for it among
      its own ancestors, recognized as step 2 establishes, and stores none when it does not find it. `run-resume` has to
      do so because a resumed session keeps its ID but gets a new process.
    - Every other call of the observer checks that the stored process is an ancestor of the helper. When it is not, the
      stored process becomes unknown. A wrong assumption about the process tree then leads to a question, never to a
      second observer.
    - `takeover` of a local run judges the old session itself. Only a recorded process that is provably gone permits it
      without a question. A missing process is such proof only when the helper finds its own session process: a shell in
      an isolated process view sees no foreign process at all.
    - Otherwise it refuses with `OBSERVER_UNPROVEN` and names the liveness and the process. This includes a cleared
      conversation in the same process and a reused process ID. The start then asks once whether the old session has
      ended, and only the user's answer permits `sessionGone: true`. This is part of the start, like the question about
      a lost T3 thread.
    - Open dispatches of a session that ended are collected as ended. `close` of a local run first settles the open
      dispatch of the calling session, because the claim with the process data goes with it.
    - An open run stays on its host: `takeover` from another one refuses with `HOST_MISMATCH` and names it. A closed run
      without open dispatches continues on any host.

11. **End.** Integration `release-stage-checkouts` handles the worktrees of the run before `close`, and "Stop the pass"
    does not call it:
    - packages that are `done`: removed when the head is contained in the pushed branch and nothing else is in the
      worktree. In a planning worktree the untracked plan file is admitted when its hash equals the collected plan and
      the pushed branch holds the plan commit; it is deleted with the worktree;
    - superseded planning branches are deleted with their worktree, package branches stay as on T3 Code;
    - every other worktree stays. Its lifecycle record becomes `aborted` with the reason, and the final message names
      its path and how to remove it. `cleanup` only reports these with the same command; the leftover record is expected.

    Where the shared text ends all threads (security stop, merged or closed PR), a local run ends its own stage and
    collects it. After a security stop every worktree stays.

12. **PR.** "Explicit head" of `pr-thread-bound-writer` already falls back to `remote-tracker.mjs pr-create` without a
    host writer. The local run uses that step directly; no text changes there.

13. **Overview, cleanup and next steps.** `overview` shows the local run and offers "start again" instead of a thread to
    watch. `cleanup` uses the process evidence of step 10 for the observer and its dispatches and reports kept worktrees
    as step 11 says. `next-steps` and the overview card offer `autopilot <concept-file>` on T3 Code,
    native Claude Code and native Codex.

14. **Rules and documents.** `concept-run-rules` says that starting is also the consent to run the stages in the starting
    session, and that in a local run the same session writes and approves a plan on the separate reviewer's verdict.
    Amend the four ADRs, the system files and the guides listed above.

15. **Checks and candidate.** Targeted tests per round, then one full run in CI's order. Open the package PR as a draft.

16. **Acceptance** as in the validation plan, on the build of that draft. Record the evidence in the new guide; a finding
    is fixed on the same branch, and the affected run is repeated.

### Component structure

- `concept-run-core.mjs` owns hosts, limits, session evidence and the next step.
- `concept-integration-core.mjs` owns worktrees and branches, now also those of a stage.
- `autopilot-concept-local.md` is loaded only when the start or a restart recognizes a local run. The T3 path loads
  nothing new.

### State management

The run record keeps its schema version. New are two values of `observer.host`; a run of an earlier build stays readable.
An earlier build reads a local run as invalid and leaves it alone. Claim fields do not change.

### Edge cases

- **A Claude Code or Codex session inside T3 Code whose T3 tools fail:** refused, never run locally.
- **Two sessions start the same concept:** the claim lets one through. The other gets the question of step 10 and stops
  without an answer.
- **The user resumes the old session after another one took over:** `run-next` and every write are refused with
  `NOT_OBSERVER`, so it neither gets the stage of the new session nor works in its worktree.
- **The session ends between `dispatch-launched` and `run-init`:** the dispatch is unused but names a session; step 7
  covers it.
- **The machine restarts:** the recorded process is gone or has another start time; the next start takes over.
- **No start time, for example on macOS:** a missing process counts as gone under the condition of step 10, a present
  one leads to the question.
- **An interrupted planning stage is repeated on the same base:** it gets its own branch and worktree.
- **The user types during a run:** the message is answered, then the session continues with `run-next`.
- **A permission prompt appears after all:** the run stands still until the user answers; nothing is lost.
- **A usage limit or a failed provider turn:** the user starts the command again in the same or a new session.
- **A concept with one package or with only blocked ones:** as on T3 Code.
- **A gate still runs from a session that was ended:** its result is not used. The repeated stage works in a new worktree.

## Acceptance criteria

- [x] `start-check` accepts native Claude Code and Codex sessions, refuses a restricted or headless one and one inside T3
      Code, and returns the notice `runtime-mode-unknown` for an unknown mode. A later write with another session ID or
      inside T3 Code is refused as well, in all four helpers. Unit tests cover each case.
- [x] A test with real Git repositories drives a local run with three packages, one of them dependent, through the shipped
      helpers to one integration branch and one report, with never more than one open dispatch.
- [x] Tests show that an interrupted local run continues in the same session and in a new one, repeats only the interrupted
      stage, and leaves finished packages and commits added by a person unchanged. One case ends the session between
      `dispatch-launched` and `run-init`.
- [x] Tests show that a second session takes over only after a proven end or the user's statement, and that a run is not
      moved between hosts while it is open. A replaced and resumed session gets no `continue-stage`, and an isolated
      process view leads to the question.
- [x] A contract test shows that each of the four workflows works in the stage's checkout when the session stands in the
      main checkout, and creates no worktree or branch of its own. A missing line or a foreign path stops it, and a T3
      stage without the line works as today.
- [x] `stage-checkout` and `release-stage-checkouts` survive a repeated call at every step, and no worktree with changes or
      unpushed commits is removed. A planning stage repeated on an unchanged base works; tests cover this.
- [x] Every existing T3 case of the concept-run, integration, command-run, overview and cleanup tests passes with unchanged
      expectations. Changed expectations are limited to sentences that named T3 Code as the only host.
- [x] A contract test names the host decision and proves that a T3 session cannot reach the local fragment.
- [x] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass on the candidate.
- [x] Run L1 (Claude Code, GitHub) and run L2 (Codex, Gitea) each end in one draft PR with all three packages and the
      complete report, after one interruption, without a question between the start and the final message of each session,
      and without repeating a finished package.
- [x] In each run the conversation is compacted at least once during a stage that already used its dispatch, and the same
      dispatch finishes. In each run one suite of over ten minutes gives an accepted result.
- [x] The evidence of the host facts and of both runs is recorded in `docs/developer-guide/concept-run-cli-acceptance.md`.

## Validation plan

**Automated.** New cases in the existing test files with the shared fixtures, whose host becomes a parameter. The session
process and the environment are injected. Targeted runs use `pnpm test:workflow-contracts <paths>` or the affected test
files; one full run follows at the candidate. Project commands run through the machine's project runner.

**Real runs,** after the automated checks and before the PR is marked ready:

| Run | Host        | Forge  | Setup                                                                                                                                 | Expected                                                                                      |
| --- | ----------- | ------ | ------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| L1  | Claude Code | GitHub | Three packages, 2 after 1; suite of over ten minutes; the conversation is compacted during a stage; the session is ended in package 2 | A new session takes over, finishes package 2 and 3, one draft PR; package 1 unchanged         |
| L2  | Codex       | Gitea  | The same concept and suite; compacted during a stage; interrupted in package 2 and resumed in the same session                        | The same session continues, one draft PR, package 1 unchanged; long suite awaited by a worker |

Preparation:

- **Build.** Build the branch and copy the portable skill into separate configuration folders. Claude Code reads its
  folder from `CLAUDE_CONFIG_DIR`. Codex also finds user skills below the home directory, so it gets a separate `HOME`;
  otherwise the installed build would be a second candidate. Forge and Git configuration are passed through by their own
  variables. Before the start, `effective-flow version` in each session must show the new build. The installed skill and
  its folders are not written.
- **Shell.** Each run starts in a terminal outside T3 Code without inherited `T3CODE_*`, `CLAUDE*` or `CODEX*` variables;
  only the folder variables above are set. The guide records this and how the conversation was compacted.
- **Compaction.** Codex may refuse its own command while a turn runs, and interrupting the turn would be a second
  interruption. Its test configuration therefore lowers `model_auto_compact_token_limit`.
- **Repositories.** Disposable private repositories, one per forge, without external effects and with a suite that needs
  no packages. The user names or approves them before anything is created or pushed.
- **Time.** No run starts while an acceptance run of package 9 or another concept run is active on this machine.

**Steps that need the user personally:** before the code, start the two probe sessions of step 2; later sign in to
Claude Code and Codex in the new folders; name or approve the test
repositories; approve each test concept for an unattended run (`review <concept-file>`); start each run in a terminal
with the needed permission mode; on Claude Code compact the conversation once with its own command while a stage waits
for the long suite, unless it happened by itself; end or interrupt each session in package 2 and start the command again; look at both
draft PRs. Nobody merges them, and no agent writes approval syntax on a forge. Removing repositories and folders afterwards also needs the user's agreement.

## Assumptions and open points

- **Verified in the code:** the host is checked in four places of `concept-run-core.mjs` only. A closed ledger is collected
  without evidence of an ended thread, and a dispatch may name the observer's own ID. An implementation may work directly
  on its package branch. No guard refuses a linked worktree below the configured worktree directory.
- **Assumed until step 2:** the behavior of both programs listed there. `CLAUDE_CODE_SESSION_ID` was seen in this
  environment, `CODEX_THREAD_ID` only in an earlier plan.
- **Known limits:** without T3 Code a session cannot see what another session does, only whether its process lives. An idle
  old session therefore has to be closed or continued. The evidence stays cooperative and is no security boundary.
- **Eval evidence:** editing `next-steps.md` and `waiting.md` can outdate recorded behavioural evidence. It is reported as
  visible debt per the test and release policy, not recorded again here.
- **Installed build:** exchanging it is not part of this plan. Should the separate folders fail, exchanging needs the user's
  agreement and a moment without any active Effective Flow run.
- No capability requirement changes: no capability spec describes concept runs, and EF-VAL-002 keeps holding.

## Plan review

**Result:** Approved

The internal review of 2026-12-30 and the deep review of 2026-12-31 checked the plan against the code at `2e5f97a0`.
All findings were incorporated; none needed a decision.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         4 |    1 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

Deep review, 2026-12-31:

- **Error cases, Important:** a replaced session that the user resumes could have received the new session's stage and
  worked in its worktree. `run-next` now refuses it in a local run.
- **Error cases, Important:** a dispatch that named a session but was never used could not be continued as described,
  because the helper refuses it. The case is split and tested.
- **Architecture, Important:** a workflow could not tell a local stage from a T3 stage, so a missing `Execution root:`
  line was ambiguous. `run-check` now marks local stages only.
- **Security, Important:** the observer writes of two further helpers were outside the identity check. All four helpers
  use one function.
- **Testability, Important:** the user's probe sessions were missing in the list of personal steps, and the planned
  compaction may be refused by Codex during a turn. Both are corrected.
- **Error cases, Note:** in an isolated process view every foreign process looks ended. It is no proof there.
- **Maintainability, Note:** the short wait on `claim-recent` had no rule in a local run. Added.

Internal review, 2026-12-30:

- **Security, Important:** the checkout named to an implementing workflow was not tied to the dispatch. The ledger's
  checkout now decides, and any other path stops.
- **Architecture, Important:** only one read-only call checked the session's identity. Every write of the observer now
  derives it from the environment.
- **Error cases, Important:** the exception for long suites on Codex contradicted two other rules and could not be
  recognized by a worker. One handoff line switches it on, and both rules are named.
- **Error cases, Important:** after a compaction nothing said where the notes are. Their name now follows from the run.
- **Testability, Important:** no criterion proved a long conversation, and inherited variables could falsify the runs.
  Both runs now need a compaction, and all sessions start in a clean shell.
- **Scope, Note:** the approval view was wider than the body for kept worktrees and rule changes. Aligned.
- **Testability, Note:** a takeover between Claude Code and Codex was allowed but not tested. It is refused now, the smaller
  way.
- **Maintainability, Note:** `cleanup` cannot remove kept worktrees by its existing rules. It reports them.

## Open points

- No open points.

## Build completion

**Result:** `autopilot <concept-file>` also runs in native Claude Code and Codex. The session in which it starts takes one
package after another to one draft pull request, with the same record, rules and report as on T3 Code. All acceptance
criteria are met, including one real run per host.

**State of package 9:** its fixes were merged into the integration branch as `62f620e3` and into this branch as `de008af2`
before the acceptance. Four files conflicted, all by additions in the same place. Two sentences of the local fragment
follow from the new rules: "A wait ended from outside" does not apply, and a weakness beside the path is named in the
notes and the final message, because a local stage has no thread report.

**Architecture decisions:** as planned. `src/scripts/concept-run-core.mjs` owns hosts, limits, session evidence and the next
step, `src/scripts/concept-integration-core.mjs` the worktrees and branches of a stage, and
`src/shared/autopilot-concept-local.md` the instructions, which only a local run loads.

**Additions to the plan, approved by the maintainer:** `run-list` returns `ownProcess`, `run-resume` and `takeover` take
`oldObserver` and `sessionGone`, and the notes carry a `Process:` line. They cover one conversation open in two processes.

**Known limits:**

- On macOS a second living process of the same conversation is not detected.
- A worktree removal killed midway is reported as kept.
- Codex runs interactive sessions in a shared background server. A new Codex conversation therefore usually has to ask
  whether the old session ended, and a check can go on after Codex was left.

**Validation:**

- The complete suite passed on `de008af2`: 10,818 tests, 10,793 passed, 25 skipped, none failed, as three shards one
  after another. Format check, build and `pnpm test:distribution` passed, and so did all eight CI checks.
- Three shards at once in one container failed in part and ran into the time limit. The same shards passed on their own, so
  that run does not count.

**Real runs:** 2027-01-02, build of `de008af2`. L1 and L2 passed on the first attempt, each with a compaction, one
interruption in package 2 and no question after the start. An agent operated both programs at the maintainer's request.
Evidence, deviations and observations are in `docs/developer-guide/concept-run-cli-acceptance.md`.

**Eval evidence:** `pnpm eval all verify` reported no integrity error before the merge. Evidence of the suites is outdated;
nothing was recorded again, as the plan says.

## Review findings

**Date:** 2026-12-31
**Reviewer:** `nodejs-reviewer`, with a re-check of the corrections

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    30 |
| Open / Not implemented |     0 |

The first pass found 0 Critical, 6 Important and 16 Note, the re-check 8 more points.
