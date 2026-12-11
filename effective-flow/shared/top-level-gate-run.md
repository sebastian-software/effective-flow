## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Top-level gate run

**Owned lines:** `Deferred gate: top-level`.

This fragment is an explicit in-run rule of the delegation mandate: it binds to the run that loads
it the eligibility check, re-derivation, start, await and release of a gate a leaf deferred, and
nothing else. Interpreting a failure stays with a fresh validator ("Classify"). Where the run is not
eligible, send no line. The leaf follows its ordinary foreground limits.

**Helper call shape.** Write every call of the five JSON helpers as exactly one simple command:

```text
node <skill-root>/scripts/<helper>.mjs <argv> <<< '<json>'
```

with exactly this `<argv>` per helper: `effective-flow-state.mjs <group> <operation>` or `effective-flow-state.mjs merge-gate run-record <operation>`,
`config-resolve.mjs resolve`, `config-resolve.mjs no-ci-policy`, `config-resolve.mjs conflict-validation` or `config-resolve.mjs review-fix-validation`,
`conflict-validation.mjs <operation>`, `overview.mjs <operation>`, and `remote-tracker.mjs <operation>`, or `<operation> --apply` for a mutation.

- Resolve `<skill-root>` from the currently loaded Effective Flow skill, in the form it was
  reached (a symlinked install path included, never resolved through `realpath`), and spell it out
  literally as an absolute path. Never use a shell variable, `$PWD`, `~`, command substitution,
  `cd … &&`, an `echo … |` or `printf … |` pipe, a heredoc, a loop or function, a compound
  command joined by `;`, `&&` or `||`, a trailing `echo "exit=$?"` or any other trailing command,
  or `| grep` or any other pipe on the output. Read the exit status and the envelope from the tool
  result itself.
- Every JSON value is literal too: `cwd`, where sent, is the literal absolute path its owning
  contract names (`RUNTIME_STATE_ROOT` for `effective-flow-state.mjs`), never `$PWD`. Write a `'`
  inside the JSON as `'\''`.
- The Claude Code allow rule matches only this literal shape, so any other shape prompts for
  permission on every call. The rule binds every harness, since it is also the auditable shape.

Every record call is `node <skill-root>/scripts/effective-flow-state.mjs command-run register <<< '<json>'`,
likewise for each operation, with exactly the `<json>` of its line below. `<SESSION_ID>` is the
session id of this run's wisdom file, and `<snapshot>` is
`{"head":"<sha>","indexTree":"<tree sha>","statusDigest":"<sha256>"}`.

```text
eligibility {"host":"<host>","harnessFamily":"<claude|codex>","installKind":"<native|portable>","delegationState":"<top-level|delegated-orchestrator|transport-child>","callerGrant":<true|false>,"sessionMode":"<interactive|non-interactive|headless>","forPr":<true|false>,"prAuthorTrusted":<true|false|null>,"headRepoIsBase":<true|false|null>,"acceptanceRun":<true|false>}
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
   For `harnessFamily`, use the `model-selection` harness of the spawn tool this run holds. The
   target of this build is `portable`, and `installKind` is `portable` exactly when that
   is `portable`, else `native`. Add the delegation state (`top-level`, `delegated-orchestrator`, or `transport-child`).
   A delegated orchestrator sets `callerGrant: true` only for an ordinary or acceptance-run grant
   accepted per `deferred-gate-continuation` and takes `sessionMode: interactive` from the eligible
   top-level session that issued it. Otherwise take `sessionMode` from this run's own harness session.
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
   Hold the row's `authority` value. Report an `eligible` verdict with reason `acceptance-run` to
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
   `deferred-gate-continuation`.

If at the interactive top level, an eligibility call without the opt-in returned row-candidate and the user's own invoking message carried the line Long-gate acceptance run: Ask the user: **Run this gate as the long-gate acceptance run of the candidate row <host>/<harnessFamily>/<installKind>? It runs once in the background of this session.** Answer with "Yes" or enter feedback as free text.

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
decide. Keep the token in this run's context only.

### Start and await

Select the top-level long-command form in `waiting`. If it hands back as not run, start and attach
nothing, and apply "Result". Otherwise start the entry as one host background command
`( cd -- '<cwd>' && <command 1> && <command 2> ) > '<logPath>' 2>&1`, with `<cwd>` the recorded
execution root as `cd`'s own argument, the commands in order and `<logPath>` the absolute path
`register` returned, using the host's maximum background timeout within the bound and sizing of
`full-suite-limits`.

**Load on demand:** Read `shared/waiting.md`, when a top-level gate entry is ready to start and needs its host's long-command form.

**Load on demand:** Read `shared/full-suite-limits.md`, when a top-level gate entry is ready to start, or its result is `TIMEOUT` or an unconfirmed termination.

**Wake disambiguation.** A wake that is not the record's task completion, such as a T3 pull-request
watch wake or a user message, touches nothing in the execution root: answer it, re-register the
wait, and leave the workflow suspended. A user message asking to stop triggers "Release".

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

On a nonzero exit, hand `effective-flow-code-validator`, freshly started, the line
`Validation scope: classify-only` with the commands, `cwd`, log path, exit code, completion
snapshot, the digest recipe above and the site's attribution inputs; its result feeds the site's existing correction loop.
Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).
Model selection site: `top-level-gate-run/classify` (`shared/model-selection.md`).

### Site bindings

- **`build`:** base attribution stays a targeted leaf run. In `validation-budget`, `phase5Tree` is
  the tree of the start snapshot, and a valid full run is an accepted top-level run.
- **`fix`:** in Phase 4, `verificationTree` is the tree of the start snapshot. A valid full run
  requires an accepted top-level run for every deferred entry, and deferred `DONE` stays
  provisional. Bind each reserved slot's tree per Phase 4 of `fix`. Re-derive
  commands within the assigned scope and reject a whole-suite command or combined gate containing
  one when the site assigned targeted scope. Match the suite to the exact command and directory
  retained before dispatch. Across entries and separate groups, bind at most one suite launch
  to the reserved slot and start snapshot. Preserve the launch and accepted results on wake.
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

### Release

On abort, a stop request or a stop of the owning run, stop the host task through the host's own
stop, clear a T3 wait registration (`waiting: false`) and `release` the record. After a hard
interrupt that ended the turn, the next turn of the same session first runs `list` and offers to
release its own `active` records. A record is `orphaned` only when it is `active`, the host reports
its task as not running or unknown, and the owning session's wisdom file is absent; nothing restarts
automatically, and `cleanup` prunes ended records after confirmation.

**Forge text.** No record id, token, absolute path or log text appears in any forge-bound text:
verification evidence, outcome records, summaries, pull-request bodies and comments.
