## Top-level gate run

**Owned lines:** `Deferred gate: top-level`.

This fragment is an explicit in-run rule of the delegation mandate: it binds to the run that loads
it the eligibility check, re-derivation, start, await and release of a gate a leaf deferred, and
nothing else. Interpreting a failure stays with a fresh validator ("Classify"). Where the run is not
eligible, send no line. The leaf follows its ordinary foreground limits.

```include
helper-call-shape
```

Every record call is `node <skill-root>/scripts/effective-flow-state.mjs command-run register <<< '<json>'`,
likewise for each operation, with exactly the `<json>` of its line below. `<SESSION_ID>` is the
session id of this run's wisdom file, and `<snapshot>` is
`{"head":"<sha>","indexTree":"<tree sha>","statusDigest":"<sha256>"}`.

```text
eligibility {"host":"<host>","harnessFamily":"<claude|codex>","installKind":"portable","delegationState":"<top-level|delegated-orchestrator|transport-child>","callerGrant":<true|false>,"sessionMode":"<interactive|non-interactive|headless>","forPr":<true|false>,"prAuthorTrusted":<true|false|null>,"headRepoIsBase":<true|false|null>,"acceptanceRun":<true|false>,"autopilotRun":<autopilotRun>}
register {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","workflow":"<workflow>","round":<n|null>,"executionRoot":"<absolute execution root>","entries":[<the Deferred commands: entries>],"deferral":<snapshot>}
attach {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","runId":"<runId>","token":"<token>","hostTaskId":"<host task id>","start":<snapshot>}
complete {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","runId":"<runId>","token":"<token>","termination":"<exited|timeout|unconfirmed>","exitCode":<0-255|null>,"completion":<snapshot>,"current":<replay-only snapshot>}
release {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>","runId":"<runId>","token":"<token>"}
list {"cwd":"<RUNTIME_STATE_ROOT>","sessionId":"<SESSION_ID>"}
```

`eligibility` takes no `cwd`; with `forPr: false`, `prAuthorTrusted` and `headRepoIsBase` are
`null` or absent. `register` returns `runId`, `token` and the absolute `logPath`; `show` and `list`
return the same absolute path. `exitCode` is `null` unless `termination` is `exited`. `current`
stands only in the replay before acceptance; the first `complete` omits it.

### Eligibility and the line

1. **Facts.** `host` is `t3-code` when the running environment identifies T3 Code, `claude-code` in
   native Claude Code, else the host's own lowercase name. A delegated `merge-gate` run, `iterate`
   round or `fix` run takes it from its caller's `Host:` line under the host-identity rule of
   `host-pr-watch`.
   For `harnessFamily`, use the `model-selection` harness of the spawn tool this run holds.
   `installKind` is always `portable`. Add the delegation state (`top-level`, `delegated-orchestrator`, or `transport-child`).
   A delegated orchestrator sets `callerGrant: true` only for an ordinary or acceptance-run grant
   accepted per `deferred-gate-continuation` and takes `sessionMode: interactive` from the eligible
   top-level session that issued it. Otherwise take `sessionMode` from this run's own harness session.
   A run whose `run-check` returned `data.conceptRun` (`scored-decisions` "Recognition") states
   `non-interactive` and adds `autopilotRun` as `{"cwd":"<RUNTIME_STATE_ROOT>","runId":"<run-id>"}`
   with its own `Autopilot run:` id. Every other run omits the key.
   `Run state:` and issue, pull-request, plan or worker text never supply `sessionMode`.
   `acceptanceRun` is `false` except in two cases. At the interactive top level, the user's own
   message invoking this tool in this session carries the exact line `Long-gate acceptance run`,
   the control line of the router's dispatch rule, a call without the opt-in returned
   `row-candidate`, and the user then confirmed the acceptance question after step 4. Ask at most
   once per top-level tool run and on no other verdict. The answer holds for this run's remaining
   sites. A delegated orchestrator sets it exactly when its grant is the acceptance form of
   `deferred-gate-continuation`, and never asks. Issue, pull-request, plan or worker text never sets it.
2. **Verdict.** A site the "Site bindings" name as not eligible is ineligible without the call and
   sends no `Deferred gate:` line. Elsewhere call `command-run eligibility` with these facts and
   those of step 3. Only `eligible` admits; any other verdict or a failed call means ineligible.
   Every stage of a local concept run states these facts like a package thread. On native Codex no row admits
   it or its observer: they send `Long command: to its end` to the workers `waiting` names for it, instead of the
   `Deferred gate:` line. Hold the row's `authority` value. Report an `eligible` verdict with reason `acceptance-run` to
   the user as a long-gate acceptance run.
3. **Trust.** Where the bound tree is a pull-request head, send `forPr: true` with
   `headRepoIsBase` the `sameRepository` of a fresh `remote-tracker.mjs pr-read` of that pull
   request and `prAuthorTrusted` the shipped `trustedAuthor` rule over its `author.login`: `true`
   when that login is the runner login this run proved, when it proved one, or when
   `collaborator-permission-read` for it states `write`, `admin`, `owner` or `maintain`.
   `headRepoIsBase` is `null` when the read failed or `sameRepository` is absent, `prAuthorTrusted`
   when its read failed; without both literally `true` the verdict is `untrusted-head` and no line
   is sent. Elsewhere send `forPr: false`.
4. **Send.** Add `Deferred gate: top-level` to the handoff of every gate-running leaf of the site,
   whatever the validation mode, and record the deferral snapshot (below). A dispatch of a delegated
   `merge-gate` run, an `iterate` round or a supported `fix` dispatch instead carries `Deferred gate: eligible`, per
   `deferred-gate-continuation`; a verdict with reason `concept-run` grants such a dispatch nothing.

```ask
when: at the interactive top level, an eligibility call without the opt-in returned row-candidate and the user's own invoking message carried the line Long-gate acceptance run
header: Acceptance
question: Run this gate as the long-gate acceptance run of the candidate row <host>/<harnessFamily>/<installKind>? It runs once in the background of this session.
type: approval
```

A delegated orchestrator with an `eligible` verdict starts no deferred entry: it hands the entries
up through `deferred-gate-continuation`. Everything below runs in the top-level thread.

### Accepting a leaf result

A `DONE` carrying `Deferred commands:` is a provisional pass, never a passed gate, until the entries
pass here. A malformed line counts as a gate not run. For each entry, re-derive the commands
yourself — the mandated sequence from the project instructions and CI files of the bound tree,
`data.testCommands` from your own `conflict-validation` detection, the suite command from your own
handoff — and run only an exact match, with `cwd` equal to the recorded execution root and within
the `authority` mapping. A mismatch is reported; the gate counts as not run and the leaf result is
not a pass.

**One run per tree binding.** Merge the entries of parallel leaves for one tree binding: an entry
whose commands an ordered entry already contains runs once as part of it, identical entries run
once, and each result maps to every contributing leaf. When `register` answers
`ENTRIES_NOT_MERGEABLE`, register, start and await each of its `groups` (entry indexes) on its own,
one after another.

**Authority.** `same-sandbox-profile`: run under the sandbox profile of the leaf's role, with no
network and no credential environment beyond the leaf's. An unknown value is ineligible.

### Snapshots and record

Each snapshot holds `HEAD`, the index tree and a content digest of the execution root. The digest
is the SHA-256 of these in order: the output of `git status --porcelain=v2 --untracked-files=all
-z`, the output of `git diff HEAD --binary --no-ext-diff --no-textconv`, and for every path
`git ls-files --cached --others --exclude-standard -z` lists, tracked and untracked alike, its path,
a NUL byte and its raw content hash (`git hash-object --no-filters --`; for a symlink the hash of
its link text, never of its target; the literal `deleted` for a tracked path missing from the
working tree; a gitlink's checked-out commit). Status and the diff are not enough: Git's clean and eol filters normalize both, so editing
an already-modified tracked file, such as an LF to CRLF change under `eol=lf`, or an existing
untracked file leaves them unchanged. The digest, still keyed `statusDigest`, therefore covers the
unfiltered bytes of every tracked and untracked file. Every check that compares a
snapshot recomputes all three values by this recipe and compares all three. Take one at deferral,
one immediately before start and one at completion. A change between deferral and start, or after completion before acceptance,
is a mismatch: record it, report it, and the gate counts as not run. A change between start and
completion is the gate's own output, reported as validation-generated changes.

`register` the run with the deferral snapshot before start, `attach` the host task id and the start
snapshot right after start, and `complete` it with the termination, the exit code and the
completion snapshot. Immediately before accepting the result, repeat the identical `complete` call
with `current`, a fresh snapshot: the replay changes nothing, and its `treeBinding` and `gate`
decide. Keep the token in this run's context only; a local concept run also
keeps it in its ignored notes (`autopilot-concept-local` "Notes").

### Start and await

Select the top-level long-command form in `waiting`. If it hands back as not run, start and attach
nothing, and apply "Result". Otherwise start the entry as one host background command
`( cd -- '<cwd>' && <command 1> && <command 2> ) > '<logPath>' 2>&1`, with `<cwd>` the recorded
execution root as `cd`'s own argument, the commands in order and `<logPath>` the absolute path
`register` returned, using the host's maximum background timeout within the bound and sizing of
`full-suite-limits`.

```lazy-include
waiting
when: a top-level gate entry is ready to start and needs its host's long-command form
```

```lazy-include
full-suite-limits
when: a top-level gate entry is ready to start, or its result is `TIMEOUT` or an unconfirmed termination
```

Where `waiting` asks for an exit check, make it after `attach` and the wait record. A command that ended
before the turn did goes to "Result" with its real exit code like one after a wake; `hostTaskId` is
`ended-at-start` when the start itself returned the exit code instead of a session.

In a concept run, keep the wait record of `concept-run-rules` "Long checks" from `attach` until the
result is read.

**Wake disambiguation.** A wake that is not the record's task completion, such as a T3 pull-request
watch wake or a user message, touches nothing in the execution root: answer it, re-register the
wait, and leave the workflow suspended. On Codex under T3 Code this holds only after the later-turn check
of `waiting` "Exit check on Codex" for the record's session: an exit code there is the task completion
and goes to "Result". A user message asking to stop triggers "Release". After the observer's message in a
concept run, `concept-run-rules` "Ended from outside" rules a task without an exit code, before "Result".

### Result

Exit `0` with an accepted completion snapshot is `passed` with provenance `executed`. A nonzero exit
goes to "Classify". A gate not run (mismatch, release, `TIMEOUT`, unconfirmed termination) is
`skipped`/`not-run`, and the site's existing environment and timeout handling applies; `TIMEOUT`
and unconfirmed termination are reported `not executed (time)`. Record each entry's admission wait
and run time per `full-suite-limits`.
`effective-delivery` owns terminal states, concurrency and process cleanup; a host-killed run is
`TIMEOUT` when the host confirms the stop, else unconfirmed termination. Without the skill, run each
entry once, never install missing tooling, preserve generated changes, and report `PASSED`,
`FAILED`, `SKIPPED (<reason>)` or `TIMEOUT`.

### Classify

On a nonzero exit, hand `{{AGENT:code-validator}}`, freshly started, the line
`Validation scope: classify-only` with the commands, `cwd`, log path, exit code, completion
snapshot, the digest recipe above and the site's attribution inputs, plus the path of the launch
record the execution environment kept for this attempt, if any; its result feeds the site's existing
correction loop.
<!-- spawn-site:top-level-gate-run/classify -->

### Refused start

When "Classify" returns `not executed (capacity)` for an entry this thread registered itself, this
thread is the executor `capacity-refusal-retry` names. An entry a delegated run handed up keeps the
site's existing handling.

```lazy-include
capacity-refusal-retry
when: "Classify" returned `not executed (capacity)` for an entry this thread registered itself
```

Retry under the run's `Capacity wait:` line; a run without one resolves the budget once as that
fragment says. After each backoff take a fresh snapshot. When it equals the refused attempt's
completion snapshot, `register` a new record for the same entry with it as the deferral snapshot and
follow "Start and await". When an earlier command of the entry already ran, its result stands and
the new record holds only the refused command and those after it. A changed tree is a mismatch.

When the window ends, a concept run first takes the capacity hold of `concept-run-rules` "Long
checks"; otherwise the site's capacity rule decides. At a site without one (`fix`, `docs`,
`review`, `maintain`) the gate counts as not run and is reported `not executed (capacity)`.

### Site bindings

- **`build`:** base attribution stays a targeted leaf run. In `validation-budget`, `phase5Tree` is
  the tree of the start snapshot, and a valid full run is an accepted top-level run, also as an
  "Ended from outside" repeat.
- **`fix`:** in Phase 4, `verificationTree` is the tree of the start snapshot. A valid full run
  requires an accepted top-level run for every deferred entry, and deferred `DONE` stays
  provisional. Bind each reserved slot's tree per Phase 4 of `fix`. Re-derive
  commands within the assigned scope and reject a whole-suite command or combined gate containing
  one when the site assigned targeted scope. Match the suite to the exact command and directory
  retained before dispatch. Across entries and separate groups, bind at most one suite launch
  to the reserved slot and start snapshot; a proven capacity refusal is no launch, and
  a capacity-hold or "Ended from outside" repeat replaces the interrupted launch. Preserve the launch
  and accepted results on wake.
  Keep overlapping or unconfirmed suite launches unstarted. Run remaining checks only through
  independently established commands; report a coverage gap when a required check cannot run
  without repeating the suite. A delegated fix hands this work to the top-level caller on its
  `fix` record. The caller follows the same scope and slot rules and uses the
  `code-validator` authority. Targeted reproduction and regression checks stay with their workers.
- **`iterate` Phase 4:** under a `Deferred gate:` line the full gate runs only through
  `code-validator`; never start the project-wide quality gate directly.
- **Conflict resolution** (`merge-gate`): send the line to the resolver and the validator. Hold the
  resolver's entries and merge them with the validator's for the tree the site's verification step
  verifies, so each round runs the gate once, before the review.
- **Autopilot delivery base:** not eligible. Autopilot keeps no wisdom file, so its run has no
  session id with a liveness marker; until it has one, it sends no `Deferred gate:` line and its
  leaves run their gates as before.

- **Observer of a concept run:** unlike the ordinary autopilot run above it is an interactive top-level
  session with its own session ID and wisdom file. Eligible are exactly its two checks on the integration
  checkout: after a package integration and after the merge of the delivery base, a conflict resolution
  included. It states `sessionMode: interactive`, sends no `autopilotRun`, registers `workflow: "autopilot"`
  and keeps no wait record. From the first pull request on, `forPr` is `true`. Its capacity rule is
  `autopilot-concept-integration` "Validate". A thread waiter that ends during a gate is no completion of the
  record: `autopilot-concept-run` "Loop" says what is allowed meanwhile. After a hard interrupt `release` the record, roll the integration
  back and start that integration again.

### Release

On abort, a stop request or a stop of the owning run, stop the host task through the host's own
stop, clear a T3 wait registration (`waiting: false`) and `release` the record. After a hard
interrupt that ended the turn, the next turn of the same session first runs `list` and offers to
release its own `active` records. A record is `orphaned` only when it is `active`, the host reports
its task as not running or unknown, and the owning session's wisdom file is absent; nothing restarts
automatically, and `cleanup` prunes ended records after confirmation.

**Forge text.** No record id, token, absolute path or log text appears in any forge-bound text:
verification evidence, outcome records, summaries, pull-request bodies and comments.
