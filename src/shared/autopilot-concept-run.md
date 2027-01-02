## Observer of a concept run

`{{SKILL:autopilot}} <concept-file>` makes this thread the **observer**: it leads one concept run until its
draft pull request holds every package that could be finished. It launches one thread per package and
stage, several at a time, approves plans, integrates one package at a time, pushes and reports. This fragment
replaces Phases 1 and 3 to 6 of `{{SKILL:autopilot}}`; no `run-init` and no ledger of its own.

In a **local run**, whose observer is a native Claude Code or Codex session, this session runs every stage
itself, one at a time. `autopilot-concept-local` then takes the place of every step about threads.

The observer reads no diff, writes no product code and never answers a question of a package thread.
Integration checks and conflict resolution go to workers, and its own writes are only those named here. The
user gave the authority for its launches and pushes by starting this command (`concept-run-rules` "Consent by
starting"): it is the explicit request for new top-level threads that T3 Code requires, so never wait for a
second one. Never ask, never force push, never mark the pull request ready and never merge.

**Calls.** `concept-run.mjs` (**run**) and `concept-integration.mjs` (**integration**) take
`{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<RUNTIME_STATE_ROOT>","conceptRunId":"<id>"}` plus the fields
named here. Every write of run and every integration operation but `branch-check` also takes
`"threadId":"<own thread>"`; `run-next` needs none, `run-read` and `thread-wait` refuse it. `language` is the resolved
git language, in `report-render` the forge language. An operation repeats safely: when its answer is
lost, call it again. `WORKTREE_MISSING` needs integration `open` first. `COMMIT_REFUSED` or `MERGE_REFUSED` of
any operation while `integration.setup` in `run-read` is `pending`: a Git hook may need the setup, so run
"Validate" step 1 of `autopilot-concept-integration` once and repeat the call. `NOT_OBSERVER` means that another
thread took the run over: stop, write nothing more.

### Start

Everything up to "Open" only reads. Each refusal names what is missing and the command that fixes it.

1. **Preflight** steps 1, 4 and 5 of Phase 1. Also retain `concept.dir`. The argument is one existing file
   directly below `<concept.dir>/`.
2. **Host.** Decide it once, T3 Code first. It is T3 Code when the runtime information names it, a T3 tool is
   offered, or `T3CODE_THREAD_ID` is set; a T3 tool that is missing or fails there refuses, and such a session
   never becomes a local run. Otherwise native Claude Code or Codex makes a local run, and
   `autopilot-concept-local` "Start" replaces the rest of this step and step 3. Any other host refuses.

   **Thread.** Take the own thread ID from `orchestrator_capabilities` (the field that identifies the parent of
   new delegates) and read that thread with `t3_thread_read`: its project and runtime mode. On Codex read
   its first item too (`afterPosition: -1`, `limit: 1`); it shows who created the thread. An agent or an
   unclear answer refuses: Codex declines launches in a thread no person opened.

3. **Project.** `t3_project_read` of that project names its workspace. Its `realpath`-resolved
   `git rev-parse --git-common-dir` equals that of `RUNTIME_STATE_ROOT`.
4. **Settings.** `remote-tracker.mjs repository-resolve` gives provider and the lower-case
   `<host>/<owner>/<name>`; `effective-flow-mechanics.mjs base-branch-resolve` with `{cwd, configured}` gives
   the delivery base `<remote>/<branch>`, without a fetch.
5. **Branch.** integration `branch-check` with `{runtimeRoot, cwd, concept: <file name without .md>, branchPrefix}`.
   `state: "foreign"` refuses.
6. **Content.** `plan-publication.mjs scan` with `{cwd, runState: "unattended", conceptFile}`. An entry in
   `data.blocking` refuses with its IDs, never with the value.
7. **Check.** run `start-check` with
   `{runtimeRoot, cwd: <SOURCE_ROOT>, artifactDir: <concept.dir>, file, visibility: <data.visibility of step 1>, repository, provider, integrationBranch: <from step 5>, deliveryBase, host: {"kind":"t3-code","threadId":"<own thread>","runtimeMode":"<read mode>"}}`,
   and run `run-list` with `{runtimeRoot, cwd, concept}`.

| Refusal                                                      | The message names                                                                           |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------- |
| `run-approval-missing`, `concept-changed`                    | `{{SKILL:review}} <concept-file>`, which offers the approval for an unattended run          |
| Any other concept or package problem                         | the problem and `{{SKILL:review}} <concept-file>`                                           |
| `hidden-mode`, `visibility-invalid`, `delivery-base-invalid` | the setting and `{{SKILL:setup}}`                                                           |
| Another host, `host-*`, `runtime-mode-unsupported`           | start it on T3 Code in a new thread with `full-access`, or natively in Claude Code or Codex |
| In a local run also the codes of its "Start"                 | what `autopilot-concept-local` says, which precedes this table                              |
| Thread not opened by a person, project of another repository | open a thread in this repository's T3 project and run `{{SKILL:autopilot}} <concept-file>`  |
| `foreign`                                                    | the branch, which the user renames or deletes                                               |
| `concept-claimed`                                            | "Restart" decides                                                                           |
| Every other code                                             | the code with its reason                                                                    |

```lazy-include
autopilot-concept-local
when: step 2 found a native Claude Code or Codex session without any sign of T3 Code
```

A listed run with an entry in `runs`, `concept-claimed` or a run ID in the check's answer is no first
start:

```lazy-include
autopilot-concept-restart
when: `run-list` returned a run of this concept, or `start-check` returned `concept-claimed` or a `conceptRunId`; its table replaces the `open` call of run
```

The notice `no-verified-merge-route` (Gitea) is reported once, now: a pull request with requirement changes
has to be merged by hand.

**Open.** In this order:

1. run `open` with the input of `start-check`. Retain `conceptRunId`. `START_BLOCKED` and `CONCEPT_CLAIMED` refuse
   as above; the claim lets one of two starts through and names the other thread. `CONTINUE_REQUIRED` names the
   run "Restart" continues.
2. integration `open`. It creates or attaches the branch `<branch>` and the **integration checkout**
   `data.checkout`, and drops commits that were never pushed. `BRANCH_IN_USE` names the checkout to free.
3. When `run-next` returns `pull-request`, take that step before any push: finished packages of an earlier run
   need their pull request first.
4. With entries in `publishedPlans`, integration `remove-plans`.
5. integration `commit-concept` with `{file}`, then "Push", unless neither call committed anything and `open` returned
   `pushedHead` equal to `headOid`. The first dispatch needs the remote branch.

**Wisdom file.** Create the session's own before its first waiter or push, on a restart so before "Open
dispatches". It carries only the task handle of each waiter with its dispatch ID, that of every worker that can outlive a
compaction, a step whose worker was lost, the liveness of a gate, the `Capacity wait:` line and the dispatch ID of each question asked and not
yet answered.

```lazy-include
wisdom-accumulation
when: the first waiter or push of this session is due, or `open` returned in a local run
```

```lazy-include
autopilot-concept-integration
when: the first push of this session is due, an operation answered `COMMIT_REFUSED` or `MERGE_REFUSED` with the setup still `pending`, the recorded pull request is not open, or `run-next` returns `integrate`, `final-check`, or `pull-request` with `reason: "plans-only"`
```

### Loop

After the start, every wake, every compaction and every finished step call run `run-next` and carry out the
one action it returns. Only its answer counts: never this conversation, a message of a thread or a T3
status. While threads work, end the turn only at `wait`; several launches directly after one another are
normal.

| `action`               | What the observer does                                                                  |
| ---------------------- | --------------------------------------------------------------------------------------- |
| `collect`              | `package-collect` of the named dispatch, as "Wait" says                                 |
| `plan`                 | integration `sync`, then "Launch" with stage `plan` and its `remoteOid` as `baseCommit` |
| `wait`                 | "Wait"                                                                                  |
| `approve`              | "Approve a plan"                                                                        |
| `check-independence`   | `autopilot-concept-parallel` "Check independence"                                       |
| `recheck-plan`         | `autopilot-concept-parallel` "Check a plan again"                                       |
| `implement`            | "Implement a plan"                                                                      |
| `continue-stage`       | `autopilot-concept-local` "Continue a stage"; only a local run returns it               |
| `integrate`            | `autopilot-concept-integration` "Integrate a package"                                   |
| `pull-request`         | "Pull request"                                                                          |
| `final-check`          | `autopilot-concept-end` "Final check"                                                   |
| `paused`               | `autopilot-concept-end` "Pause"                                                         |
| `end`                  | `autopilot-concept-end` "End"                                                           |
| `finish-security-stop` | `autopilot-concept-security-stop`                                                       |

**While a worker or gate of the observer has not returned** (a validator, reviewer or other leaf, or an `active`
gate of this session in `command-run list`), a wake or compaction only collects: `package-collect`, the reads its
result asks for, and new waiters are allowed, with no `run-next` and no second worker. Everything else needs the
integration checkout, builds on a state that may still be rolled back, or repeats the running step. `security`
goes to `autopilot-concept-security-stop` at once, which stops both. Otherwise await the worker as `waiting` "Child
result" says, and end the turn only where its completion wakes this thread; for a gate `top-level-gate-run`
"Wake disambiguation" applies. The suspended step goes on with the result.

**A lost worker,** one the host no longer runs and whose result never came, gave no result, never a red or failed
one. A validator, resolver or reviewer of a merge: `rollback`, then `run-next`, without `package-rework` or
`base-record`; during "Open", its steps 4 and 5 instead of `run-next`. Any other is repeated once, a plan reviewer as its "Malformed" says; a second loss there is its failed
answer. Note the step in the wisdom file until it has a result or the user starts anew: a second loss at the
same merge is "Stop the pass".

```lazy-include
autopilot-concept-parallel
when: `run-next` returned `check-independence` or `recheck-plan`
```

```lazy-include
autopilot-concept-end
when: `run-next` returned `final-check`, `paused` or `end`, or a step here says "Stop the pass"
```

```lazy-include
autopilot-concept-security-stop
when: `run-next` returned `finish-security-stop`, `package-collect` returned `security`, or a worker of the observer reports a finding that is security-relevant or unclear
```

A failure no step here names, such as an unreachable forge, remote or T3 or `RUN_STALLED` of `run-next`, ends
the pass: "Stop the pass". The run stays open at its last recorded step.

### Launch

A local run launches nothing: `autopilot-concept-local` "Run a stage" replaces this section and "Wait" up to
"Refused for a thread".

1. For `plan` integration `plan-start-branch` with `{package, baseCommit}`: its `branch` is a local branch at exactly
   that commit, whatever is pushed meanwhile. The helper deletes it.
2. run `package-dispatch` with `{package, stage, baseCommit}`. It records the intent and returns `dispatchId` and
   `message`. `BASE_NOT_CURRENT`: `sync`, then step 1 once more. `THREAD_LIMIT`, `PACKAGE_LIMIT`,
   `PACKAGE_MUST_WAIT`, `INDEPENDENCE_UNKNOWN` or `RECHECK_REQUIRED`: launch nothing; `run-next`.
3. `t3_thread_launch` with the observer's project, `clientRequestId: <dispatchId>`, title
   `<concept> #<N> <stage>`, `interactionMode: "default"`, no model and no runtime mode, so that the thread
   inherits both, and `workspaceStrategy` `{"type":"worktree","baseRef":"<start branch>","startFromOrigin":false}`,
   with the branch of step 1 for `plan` and the package branch for `implement`.

   The thread's message is `{{SKILL:autopilot}}`, one space and the returned `message`, whose two lines stay unchanged.
   Add nothing else.

4. run `dispatch-launched` with `{dispatchId, launchedThreadId}`.
5. Start this thread's waiter of `concept-run-thread-wait` through `waiting`, then call `run-next`.

```lazy-include
waiting
when: a launched package thread needs its waiter, a gate of the observer is about to start, or a worker of the observer has not returned
```

A lost answer or a launch error changes nothing in the record: `wait` then lists the dispatch with
`threadId: null`.

### Wait

`concept-run-thread-wait` owns collecting, reading and tidying a thread. Go through every entry of
`openDispatches` on its own; one that cannot be judged keeps no other from being collected. By its `threadId`:

- **`null`:** first `package-collect`. `pending`, or `DISPATCH_INVALID` with `receipt-invalid`, goes through
  "Finding a thread without an ID" there. Found: continue with step 4 of "Launch". No match and the reason
  `not-started`: repeat step 3 with the entry's `message` and the same `clientRequestId`, never with a new
  one. No match and any other reason: never launch; ask the question of that section, unless the wisdom file shows it was asked. While another
  thread works, wait for that one; otherwise "Stop the pass" with the question as its cause. The user's
  answer in this thread counts as a new start: "Restart" with that answer.
  The start branch comes from the entry's `baseCommit`: for `plan` the same `plan-start-branch` call, for
  `implement` the one
  `git for-each-ref --points-at <baseCommit> --format='%(refname:short)' 'refs/heads/<branch>-package-<N>-*'` prints.
- **Set:** while its waiter still runs, go on to the next entry. Otherwise call `package-collect`; `pending`
  without a running waiter goes through "A wait ended from outside" and "Reading the thread" and gets a new
  waiter when the thread still works.

End the turn when nothing was collected and every entry, except one that waits for the user's answer, has a
running waiter.

After a collected result call `run-next`; the helper decides repeats. A thread without a closed ledger whose
end "Reading the thread" proves is collected with `threadEnded: true`, whatever ended it; add `reason`
only when its last message **declines the task**. One exception: the thread declined and `package-collect` says
`ledger-open`; then first "A recorded thread that declined" in "Finding a thread without an ID". A
collected package is dispatched anew, at most three dispatches per package and stage. Never argue with a
thread or send it a message; the only exception is the fixed text of "A wait ended from outside".

**Refused for a thread.** A push and every step of "Pull request" can be refused because of a thread:

- `SECURITY_STOP`, `FINDING_UNCOLLECTED`: `run-next`, which returns the step that settles it.
- `THREAD_STATE_UNREADABLE` names the `package` and `dispatchId` of a started thread whose state cannot be read:
  "Reading the thread". A proven end is collected with `threadEnded: true`, then `run-next`; otherwise "Stop the
  pass".

### Approve a plan

From the action's `plan` (`checkout`, `path`, `sha256`, `verdict`, `reason`):

1. The SHA-256 of the file is `sha256`; otherwise run `package-reject` with kind `plan-changed`: nobody reviewed the
   new text.
2. `plan-publication.mjs scan` with `{cwd: <checkout>, runState: "unattended", planFile: <path>}`. An entry in
   `data.blocking` is `package-reject` with kind `plan-content` and the IDs as reason.
3. `concept-run-approval.mjs approve` with
   `{"role":"observer","runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<checkout>","conceptRunId":"<id>","threadId":"<own thread>","package":<N>,"artifactDir":"<plan.dir>","file":"<path>","verdict":"<verdict>","reason":"<reason>"}`.
   `APPROVAL_REFUSED` is `package-reject` with kind `approval-refused` and the refusal's `blocker` as reason, except
   `delta-target-unreadable`: "Stop the pass". The thread already ran the check against the concept; never
   repeat it.

`package-reject` takes `{package, reason, kind}`, `reason` at most 300 characters. The helper decides by the code
whether the package is blocked (`rejected`) or tried again because another one was delivered meanwhile
(`revise`, `rework`); then `run-next`.

### Implement a plan

integration `commit-plan` with `{package}`, then by `result`:

- `committed`, `existing`: "Launch" with stage `implement`, `commit` as `baseCommit` and `branch` as package
  branch.
- `rework`, `blocked`: already recorded; `run-next`. A plan that changed is `plan-changed` here as well.
- `TARGET_UNREADABLE`: "Stop the pass".

### Pull request

The run has one draft pull request: head `<branch>`, base the delivery base. `reason: "plans-only"` first
needs integration `commit-plans` and "Push". Its `result: "none"` leaves no plan to publish: skip this step
and call `run-next`, which goes on to the end. `reason: "no-plan"` needs neither; it brings the report of an
existing pull request up to date.

The body holds two blocks that never depend on each other: the report between its markers, which only the
observer writes, and above it the block of changed decisions, which only `{{SKILL:iterate}}` writes. `report-apply`
keeps that block and every other text outside the report, and the report leaves room for it. When
`report-render` or `pull-request-intent` is "Refused for a thread", nothing is written.

1. **Find.** The recorded number, else `remote-tracker.mjs pr-list` with `{cwd, state: "open", head: "<branch>"}`
   and an exact match of head, base and `sameRepository`. Read its body with `pr-read`. A failed lookup is
   "Stop the pass", never a reason to create one. A recorded pull request that is no longer open takes the
   exit of `pull-request-not-open` in `autopilot-concept-integration`.
2. **Render.** integration `report-render` with `{provider, language}`. Then `report-apply` with the body read (`""`
   for a new one) and `report`.
   - `dropped` names what was shortened for length, in this order: `clear-decisions`, `plan-summaries`,
     `commits`, `notes`, `close-decisions`, `details`. The ID of every decision always stays.
   - `report-apply` answers `REPORT_TOO_LARGE`: render again with its `details.outsideLength`.
     `report-render` answers it: the text outside the markers leaves no room. Leave the body alone, go to step
     5 with `reportEdited: true` and name it in the final message.
   - `unchanged`: go to step 5.
   - `edited`: somebody changed the report. Leave it alone and go to step 5 with `reportEdited: true`.
3. **Announce.** run `pull-request-intent` with `{reportSha256}` of the rendered report, before every write to
   the forge.
4. **Write.** New: "Explicit head" of `pr-thread-bound-writer`, with a title from the concept's title as
   Conventional Commit in the git language, the body and `draft: true`. Existing:
   `remote-tracker.mjs pr-update-body --apply` with the `body-hash` of the body read; a changed body starts
   again at step 1. Then read the body back: `report-apply` with it answers `unchanged`.
5. **Record.** run `pull-request-record` at once, with `{pullRequest, packages, plans, reportSha256}` from the
   rendered report, before anything else and always before the next `order-append`. `reportEdited: true`
   replaces `reportSha256`; without a rendered report the refusal's `details` give `packages` and `plans`.

The body names no plan as its source: such a marker makes `{{SKILL:iterate}}` and `{{SKILL:merge-gate}}` treat the
pull request as one plan's. A text the content check stops is already left out of the report and named in
`omitted`. When no writer succeeds, "Stop the pass": the pushed branch stays, and the message gives the cause.

```lazy-include
pr-thread-bound-writer
when: the run has no pull request yet and is about to create it; read only "Explicit head"
```

```lazy-include
remote-tracker-input-files
when: a report is too long or quote-heavy for a literal here-string
```
