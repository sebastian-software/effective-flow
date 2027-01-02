## Local run of a concept

A **local run** is a concept run whose observer is a native Claude Code or Codex session. This session leads
the run and also runs every package stage itself, one at a time. The run record, the rules, the integration
and the report are those of `autopilot-concept-run`; this fragment says what takes the place of threads.

- `<own thread>` is this session's ID as run `session-identity` returns it. The helpers read it from the
  environment and refuse any other.
- No step launches, waits for, reads, interrupts or tidies a thread. "Finding a thread without an ID",
  "Reading the thread", "A wait ended from outside" and every waiter do not apply.
- While a stage runs, this session writes what that stage writes, in the checkout of the stage only.
- End the turn only while a background command or child of this session is running that will wake it, for the
  question under "Restart" or with the final message. Answer a message the user sends meanwhile and go on.

### Start

This replaces steps 2 and 3 of "Start" and gives the `host` of its step 7.

1. run `session-identity` with `{runtimeRoot, cwd, host}`, `host` being `claude-code` or `codex`.
2. Take `runtimeMode` only from what the context of this session states, never from a guess or a trial:
   - `full-access`: on Claude Code permission prompts are bypassed; on Codex the approval policy is `never`
     with full access to file system and network;
   - `restricted`: any other stated mode;
   - `unknown`: nothing is stated, or a Codex session was started without a person to talk to (`codex exec`), which
     no helper can recognize.
3. `host` is `{"kind":"<claude-code|codex>","threadId":"<own thread>","runtimeMode":"<mode>"}`. The settings,
   the branch, the content and the check follow unchanged.

| Refusal                                    | The message names                                                                                                                        |
| ------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `inside-t3-code`, `INSIDE_T3_CODE`         | a new T3 Code thread with `full-access`, or a terminal outside T3 Code                                                                   |
| `session-id-missing`, `SESSION_ID_MISSING` | the variable the program did not set; start it in its current version                                                                    |
| `session-id-mismatch`                      | nothing yet: repeat the check once with the ID of step 1                                                                                 |
| `session-headless`                         | an interactive session of the program                                                                                                    |
| `runtime-mode-unsupported`                 | the mode to start with: Claude Code `--permission-mode bypassPermissions`, Codex `--ask-for-approval never --sandbox danger-full-access` |

The notice `runtime-mode-unknown` refuses nothing: report it once, name that mode and say that the run stands
still at any permission prompt.

### Run a stage

For `plan` with the `remoteOid` of `sync`, for `implement` with the `commit` of `commit-plan` as `baseCommit`:

1. run `package-dispatch` with `{package, stage, baseCommit}`. It returns no `message`. Its refusals are those
   of "Launch"; `plan-start-branch` is not called.
2. integration `stage-checkout` with `{dispatchId}` returns `checkout`, `branch`, `recordId` and `stage`. The
   branch is there already; create no other. A refusal is "Stop the pass" with its code and path.
3. run `dispatch-launched` with `{dispatchId, launchedThreadId: <own thread>}`.
4. Write the notes ("Notes").
5. Follow `autopilot-concept-package` from "Entry" in this session, with these differences:
   - Run, package and dispatch come from step 1. There is no control line and no observer sentence.
   - Wherever it names the checkout of the thread or `SOURCE_ROOT`, use `checkout`, although this session
     stands elsewhere: preflight step 1 resolves the configuration there again, and `dispatch-check` runs
     there. The integration steps keep the values of "Start".
   - `delegationRoute` is `native`.
   - For `implement`, directly after `run-init` and before "Implementation" step 1, run `worktree.setup` in the
     checkout as step 3 of "Worktree execution" in `worktree-integration` defines it. A setup refused for
     capacity is `concept-run-rules` "Refused before the gate": build the `Capacity wait:` line as Phase 4 of
     `{{SKILL:autopilot}}` does, `bind` with workflow `autopilot`, the concept run ID as `runId` and gate
     `stage-setup`, and give the workflow the line as it then stands. Any other failure is a
     `post-branch-failure` blocker.
   - The call of `{{SKILL:build}}`, `{{SKILL:fix}}`, `{{SKILL:refactor}}` or `{{SKILL:docs}}` also carries
     the line `Execution root: <checkout>` once, beside the scored lines. `scored-decisions` "Execution root
     of a local stage" binds the workflow to it.
   - Every check, ledger call, gate and blocker stays. Its closed ledger ends the stage, never the session;
     "Report" is left out. What it would name of a weakness beside the path, only the report path and finding ID or
     that the report could not be written, goes into the notes and the final message.
6. Once the ledger is closed, run `package-collect` with `{package, dispatchId}`, then `run-next`. Only its answer
   is the result of the stage. An error of "Entry" that left the dispatch unused is "Stop the pass".

`worktree-integration`, gates and holds apply inside the stage as in a thread. In "Loop", "While a worker or gate
of the observer has not returned" therefore also covers those of the stage: they are awaited and the stage goes on,
with no `run-next` before its ledger is closed.

### Notes

The notes are the wisdom file with the concept run ID as `<SESSION_ID>`, the `notesPath` of `continue-stage`. Only
the observer writes them: a workflow inside a stage generates its own session ID and file as always. They
replace the time of creation in "Wisdom file" of "Start": create them right after `open`, and keep them while
the run is open. They begin with exactly these lines, `none` where nothing applies:

```text
Skill: <absolute skill root>
Read again: <every fragment and tool file the current step needs, relative to the skill root>
Run: <conceptRunId>
Process: <pid and start time that `session-identity` returned>
Stage: <N> <plan|implement> <dispatchId>
Checkout: <absolute checkout>
Ledger: <autopilot run id>
Workflow: <plan|build|fix|refactor|docs>
Step: <phase and step just finished>; next: <the one next action>
Inner notes: <session ID and absolute path of the workflow's own wisdom file>
Running: <of a gate its command-run id, session ID, token, start snapshot and host task; of a capacity hold its wait; of a worker its handle>
```

Rewrite them at the start of a stage, directly after `run-init` and after the setup, at the start of each phase of
the workflow, after `register` and `attach` of a gate, after each result of a worker or gate, before every wait, and
after `takeover` and `run-resume`. `Step:` names the phase by its heading in the workflow's source, so that a session
that forgot the conversation can go on there. "Wisdom file" says what else belongs below these lines. A security
finding appears only as report path and finding ID.

`attach`, `complete` and `release` take the token, which no other call returns. After `complete`, `command-run show`
with the input of `release` returns the exit code and the snapshots for the replay.

### After a compaction or a resume

The run never triggers a compaction. After one, and at a message of the user to a session that observes the
run while nothing of it runs, take these steps before any other. The answer to a question under "Restart" goes
on there instead. After "Stop the pass" only the command goes on: note that stop in `Step:`.

1. run `session-identity`, and `run-list` when the run is no longer known. `run-read` must show this session as the
   observer of an open run; otherwise stop and write nothing.
2. Read the notes. A `process` that differs from their `Process:`, both being known, shows that the user resumed the
   conversation in a new start of the program. That is a start by the user, also without the command: go on with `autopilot-concept-restart`
   and "Restart", whose `run-resume` precedes every step of the stage. Otherwise read every file under
   `Read again:`, then the inner notes.
3. Read `command-run list` for the concept run ID and for the session ID of the inner notes. Await what still runs
   there or as a worker, as "Loop" says.
4. `run-next`. For `continue-stage` the next section decides.

**A gate that is over.** An `active` record of these two session IDs is over when this session neither runs its host task
nor has that task's completion: it ended with its program or session. Its result is never used, and it blocks neither `run-next` nor a
restart. `release` it with the token of the notes; without a token leave it. For a gate of the observer then call
integration `rollback`, on a restart after `takeover` or `run-resume`, and `run-next` offers the integration again. In a
stage that goes on, start the gate again with a new record.

### Continue a stage

`continue-stage` names `package`, `stage`, `dispatchId`, `baseCommit`, `used`, `ledgerRunId`, `sessionId`,
`checkout` and `notesPath`. Never call `package-dispatch` for it. The first matching row decides:

| Situation                                                                                                                         | Step                                                                                                                     |
| --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| Not used, `sessionId` is `null` or this session                                                                                   | "Run a stage" from step 2, which repeats safely; step 3 only with `null`                                                 |
| Not used, `sessionId` is another session                                                                                          | "End a stage"                                                                                                            |
| Used, this session worked on it, no start by the user counts it as new ("Restart"), and the notes name this dispatch and its step | Go on at `next:` of the notes, with `checkout` and `ledgerRunId`                                                         |
| Every other used one                                                                                                              | "End a stage". Its worktree stays, and `run-next` starts the stage again, at most three dispatches per package and stage |

**End a stage.** Settle what this session still runs for it: stop a gate (`top-level-gate-run` "Release"), the
background wait of a capacity hold and a worker. Then run `package-collect` with
`{package, dispatchId, threadEnded: true}`, then `run-next`, unless the caller closes the run or names its own next step. For `pending` with `claim-recent` wait once with a
foreground `sleep 60` and repeat the same call; any other `pending` is "Stop the pass" with its reason. `security` is `autopilot-concept-security-stop`, as always.

Where another fragment says "Ending all threads", end the open stage in this way. Where it asks for the
proof of a thread's end, a stage this session is not working on has ended.

### Restart

This replaces "A thread's end", "Another observer" and "Open dispatches" of `autopilot-concept-restart`; its order,
its table and "Gate first" stay.

- **A stage at work.** A stage whose own gate, worker or capacity hold still runs in this session, or that this
  turn is working on, is continued, never restarted, also when the user repeats the command: answer
  that the run works and go on with the stage. The rest of this restart follows once its ledger is closed. For every other open stage the start counts as new.
- **Another observer.** run `takeover` without `oldObserver`: the helper judges the old session by its process.
  It succeeds when that process has provably ended. `OBSERVER_UNPROVEN` proves nothing either way: ask the user
  exactly once, in this chat, whether the session `<observer>` in `<host>` has ended, with the process and
  `liveness` of the refusal, and say that a session that is still open has to be closed or continues the run
  itself. Wait for the answer.
  - **It has ended:** `takeover` with `{oldObserver: {"threadId":"<observer>"}, sessionGone: true}`. Only the
    user's own statement in this chat allows `sessionGone`, never a guess, a process list or the command's text.
  - **Any other answer, or none:** stop. Nothing was written.
  - `OBSERVER_CHANGED`: another start was faster. Stop and name it.
  - After each successful `takeover` read the existing notes and settle "A gate that is over" before you rewrite them.
- **This session in a second process.** `OBSERVER_UNPROVEN` with the own ID as `observer`, from `run-resume`, `run-next`
  or any other call, means that the same conversation is still open in another running process. Ask the same question
  about that process, with the same consequences. When it has ended, run `takeover` with
  `{oldObserver: {"threadId":"<own thread>"}, sessionGone: true}`, then repeat the refused call.
- **Open dispatches.** Judge none here. After steps 2 to 5 of "Open", `run-next` returns each one as `collect` or
  `continue-stage`. A row that needs all of them ended uses "End a stage" for each.
- **`close`** settles the open stage itself. `SECURITY_STOP_FOUND` leads to `autopilot-concept-security-stop`. When its
  step 5 made the call, put the reports in `details.localOnly` and `details.furtherFindings` through its step 4, name
  them in its final message and repeat `close`. `DISPATCH_OPEN` with `claim-recent` waits like "End a stage" and
  repeats.
- **`continue`** names every dispatch a closed run still lists as open in `endedDispatches`, by its ID.

### Long checks

`top-level-gate-run` and `concept-run-rules` "Long checks" name what a stage and the observer do on each host. On
Claude Code a long suite and a capacity hold run in the background of this session. On Codex the worker
that runs a long suite awaits its end, and there is no hold: the package is `paused`, and the run goes on with the
others.

### Release the worktrees

Before every `close` of this run, except after a security stop and for an opening without a run record, and never in
"Stop the pass", call integration `release-stage-checkouts`. It removes the worktrees of finished packages whose work
is on the pushed branch, and returns the others in `kept` with `package`, `stage`, `path`, `branch` and `reason`. After a security
stop every worktree stays. `DISPATCH_UNRESOLVED` names a stage that is still open: "End a stage" first. Name each
kept worktree in the final message with its reason and `git worktree remove <path>`, which the user runs after
checking it.
