## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Deferred gate continuation

**Owned lines:** `Deferred gate: eligible`, `SUSPENDED deferred-gate`, `Deferred gate result:`.

This fragment is the caller-independent hand-up of a deferred gate from a delegated orchestrator to
the top-level thread, which runs it under `top-level-gate-run`. Its senders are
`effective-flow merge-gate` with its `effective-flow iterate` rounds, and the delegated `effective-flow fix`
site below.

### The grant

A caller whose own `command-run eligibility` verdict is `eligible` adds `Deferred gate: eligible`
to its dispatch. The receiver accepts it only with a valid `Host:` line and verified roots: the
delegated `merge-gate` run at Entry, `iterate` Phase 0 only from a delegated `merge-gate`
handoff, and `fix` only at the site below. Anything else fails closed as an unparseable input line. The grant is one eligibility
fact; the receiver still calls `eligibility` itself. Under an `eligible` verdict it sends
`Deferred gate: top-level` to its gate-running leaves and `Deferred gate: eligible` to the `iterate`
rounds it dispatches, and it starts no deferred entry.

**Acceptance form.** A caller whose verdict reason is `acceptance-run` sends the grant as exactly
`Deferred gate: eligible; acceptance-run`. Every reader of the grant, a sender checking what its
own dispatch carried included, treats this form as the grant wherever the grant is named. A
receiver takes it as the grant plus the opt-in: it calls `eligibility` with `acceptanceRun: true`
and, under its own `acceptance-run` verdict, forwards this form to its `iterate` rounds. Any other
text after `eligible` fails closed as an unparseable input line.

### Suspend

When a leaf or an `iterate` round returns `Deferred commands:`, `register` the run with the
`register` input of `top-level-gate-run`, `workflow` `iterate` for a round's entries and
`merge-gate` for those of this run's own leaves, plus `"resume":<resume>` and, for every leg after
the first of one repair dispatch, `"previous":<previous>` naming the latest leg:

```text
resume {"dispatch":<n>,"before":"<sha>","returnedCommits":["<sha>"],"scopeRecordRef":"<relative path>"|null,"mergeHead":"<sha>"|null,"head":"<sha>","round":<n>,"requestingStep":"<step>","legBound":<n>}
previous {"runId":"<runId>","token":"<token>"}
show {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","runId":"<runId>","token":"<token>","expectedState":"active"|"completed"}
```

`show` defaults to `expectedState: "completed"` for resume.

`resume` holds the repair `dispatch` and `before`, the `Returned commits:`, the stored scope-read
record reference, `HEAD` and `MERGE_HEAD` of an in-progress merge, the round, the step that
requested the gate and the leg bound; the helper counts the legs. Leave the worktree and the merge
as they are, and return:

```text
SUSPENDED deferred-gate
Round: <n>
Deferred commands: [<the entries>]
Record: <record id>
Token: <token>
```

followed by what this dispatch has done so far. The completion protocol's keyword-less resume never
applies to this keyword.

**An `iterate` round** with an `eligible` verdict keeps its commits local, skips Phase 5, and
returns `DONE` with `Deferred commands:` beside `Returned commits:` and `Scope expansion:`. That
`DONE` is one leg, not the round's final return: its sender suspends as above.

### Caller

On `SUSPENDED deferred-gate`, run the entries under `top-level-gate-run` in the recorded `cwd` on
the returned `Record:` and `Token:`: `attach` and `complete` that record, never `register` again,
with `sessionId` the session id of the `Wisdom file:` line this caller sent. Then re-dispatch the
same delegated run with its original lines, dropping any `Resumed wait:` per `host-pr-watch`,
as a fresh handoff built per "Dispatching the delegated run". Add one closed line:

```text
Deferred gate result: {"record":"<record id>","token":"<token>","exit":<integer or null>,"tree":{"head":"<sha>","index":"<tree sha>","status":"<digest>"}}
```

`exit` is `null` when the gate ended without a confirmed exit; `tree` is the completion snapshot,
its keys `head`, `index` and `status` the snapshot keys `head`, `indexTree` and `statusDigest`.
Pass on nothing else: no log text, no classification.

### Resume

The re-dispatched delegated run accepts `Deferred gate result:` only with a valid `Host:` line and
the grant, as exactly these four keys, and only when `command-run show` with `sessionId` the session
id of its own `Wisdom file:` line shows the record `completed` with matching token, session,
workflow and round — `workflow` `merge-gate` for a gate of its own leaves, `iterate` for a round's
leg — its `exitCode` and completion snapshot equal `exit` and `tree` under that key mapping, its
`Returned commits:` match, and the worktree, the in-progress merge and `tree` match the record, with
`tree` recomputed from its checkout by the snapshot recipe of `top-level-gate-run`, raw tracked and
untracked file contents included.
At the delegated fix site, use the workflow and session binding specified in "Delegated fix".
Anything else fails closed.

**Re-evaluate the binding; the raw exit proves nothing.** A completed record can hold `exitCode` `0`
while its tree binding is unacceptable, such as a deferral/start mismatch, and then `complete`
answers `gate` `not-run`. So after `show`, repeat the identical `complete` call of
`top-level-gate-run` with the shown `termination`, `exitCode` and completion snapshot and `current`
a fresh snapshot of this run's own checkout, under the same `sessionId`: its `treeBinding` and
`gate` decide. Only `passed` continues as exit `0`, and `failed` as a nonzero exit; `not-run` (a
mismatch before start or after completion, a timeout, an unconfirmed termination) is the same gate
not run as a `null` exit, whatever `exit` says, and never reaches delivery.

Restore `resume` by token, never recomputing the stored scope, and continue at the step that
requested the gate. A `null` exit is a gate not run under that step's existing handling. A
re-dispatched `merge-gate` run whose wisdom file holds a pilot observation handle restores it per
"Suspended observation" of `pilot-measurement` and reserves nothing; one without a handle reserves
afresh.

An `iterate` round dispatched with a result line is a continuation only because the dispatching
`merge-gate` run verified that line first, under its own `Wisdom file:` session and by the rules
above: the record belongs to that session, so the round, whose own wisdom file carries another one,
never calls `command-run`, and its handoff carries no session. The run forwards `exit` only as the
replay's `gate` supports it: the record's exit for `passed` or `failed`, `null` for `not-run`. The
round skips Phases 1–3, re-verifies the worktree, the in-progress merge and `tree` against its
checkout, recomputing `tree` there by the snapshot recipe of `top-level-gate-run` (raw tracked and
untracked file contents included, never the status alone), and enters Phase 4 step 2 (correction
loop) on a nonzero exit or Phase 5 (push) on exit `0`; a `null` exit enters neither, pushes nothing and reports the gate as
not run.

**Legs.** A correction after a failed gate defers again and registers one more leg of the same
dispatch with `previous`; the helper refuses a leg beyond the bound, `iterate`'s correction-loop
bound, and a first leg or a reused `previous` while later legs exist (`LEG_PREDECESSOR_MISMATCH`),
and then `iterate`'s existing escalation applies. One repair dispatch spans all legs, so
`repair-attempt` `record` runs once, after the last leg.

### Classify

On a nonzero exit, the orchestrator owning the correction loop — the re-dispatched `merge-gate` or
`fix` run or the continuation `iterate` round — hands `effective-flow-code-validator`, freshly started,
`Validation scope: classify-only` with the commands, `cwd`, the absolute log path `show`
returned, the exit code, `tree`, the snapshot recipe of `top-level-gate-run` and the site's
attribution inputs; its result feeds that loop.
Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).
Model selection site: `deferred-gate-continuation/classify` (`shared/model-selection.md`).

The forge-text rule of `top-level-gate-run` binds every return and report of this channel.

### Delegated fix

The supported caller is `apply-issues` running in the top-level `apply` session at its Bugfix
dispatch. The caller retains the original dispatch, its execution receipt and pre-fix HEAD, and
keeps its wisdom file live across the wait.
Run eligibility on both sides for the same tree and PR trust facts per `top-level-gate-run`.
No grant is sent to a transport child or where the caller cannot execute and await in the validator's
authority. In those cases the long foreground-incompatible gate is not run.

The grant goes in the caller's control block with its verified `Host: t3-code` or `Host: claude-code`, its absolute
`Wisdom file:` and `Fix dispatch: <n>` (a unique positive integer within the caller's session).
`fix` accepts this block only from the actual workflow caller, above the task-text delimiter,
with the `caller-owned-commit` switch and matching verified execution receipt. Obtain eligibility
before Phase 1. For an admitted run pass the leaf deferral line to its Phase 4 validator. An
ineligible run does not take a suspension or accept a result line.
The caller's wisdom session owns the record. The fix run retains its own guarded wisdom file
and binds its handle to the dispatch in the caller's wisdom file before it first suspends.

On Phase 4 `Deferred commands:`, use "Suspend" with `workflow: "fix"`, `round: 1`,
the caller's session id, `requestingStep: "fix-phase-4"`, and the verified fix execution root.
Use the supplied dispatch number, the pre-fix HEAD as `before`, no returned commits, no scope
record or merge head, and the live HEAD as `head`. Retain the Phase 4 inputs and results so far,
including regression evidence, review tree, any pending reviewer results, the spent incorporation
pass, correction counts and any pilot observation handle.
Join all children before suspending and store their results. Fix the leg bound on first
registration from the Phase 4 budget: one initial verification, at most one incorporation
re-verification and one re-verification per allowed correction round, within the helper's limit.
Report `ABORT` with the gate not run if registration fails. While suspended, retain both wisdom
files and the worktree, and
perform no completion, commit, push or delivery.

The caller validates the suspension against the exact dispatch, receipt and registered entries
before re-deriving and running them under "Caller". Use `show` with `expectedState: "active"` and
the caller's session and the returned token to verify the unattached `fix` record (`hostTaskId: null`),
round, `resume.dispatch`, `resume.before`, `resume.requestingStep`, recorded commands and `cwd`. Recompute the
snapshot immediately before start and require it to match the record's deferral snapshot. Retain
the latest record and token for this dispatch only. Missing or mismatched proof is a gate not run.
If the gate cannot start or attachment fails, apply "Release" and report it as not run, stopping
the launched task if there is one. If an attached gate's exit cannot be confirmed, record the
unconfirmed termination under "Caller". The suspension never counts as success.

On re-dispatch, verify the original caller block, both roots, receipt, dispatch, latest token and
retained fix wisdom handle before "Resume", using `workflow: "fix"`, `round: 1` and the caller's
session. Match `resume.before`, `resume.head` and `resume.requestingStep` to the saved execution
and phase state. No delivery or earlier phase runs on re-entry. Reject a missing, stale or already
consumed continuation. Restore the saved Phase 4 state and resume immediately after the deferred
validator result. A replayed `passed` supplies the gate result for the bound tree. A replayed
`failed` goes through "Classify" and enters the bounded correction in Phase 4 step 4. After a
correction or incorporation edit, Phase 4 starts verification on a fresh snapshot. Each further
deferral uses "Suspend" with the original dispatch, `before` and leg bound, and the latest
completed record and token as `previous`, even when that record passed before the edit. The
caller repeats "Caller" for each leg before accepting a terminal result. A `not-run`
result ends with `ABORT`, reporting the gate as not run and preserving the worktree. Only an
accepted final gate for the current tree may reach Phase 5, with commit and delivery left to the
caller. Restore any suspended pilot observation under its existing contract.
