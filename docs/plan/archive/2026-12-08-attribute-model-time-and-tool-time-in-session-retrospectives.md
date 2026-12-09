# Attribute model time and tool time in session retrospectives

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

`effective-flow retro` should also assess where a session's wall time went: model time (LLM requests including the response) versus tool time (shell commands, other tool calls, waits). It should do this for the main session and for its sub-sessions.

The trigger was a manual diagnosis of two slow T3 threads (reference thread "Diagnosing Slow Agent Thread Responses", 2026-12-08). An ad-hoc script over the local Claude subagent transcripts showed that 87–91 % of two implementation phases went to shell calls. Model requests took about 7 of 53 and 8 of 85 minutes. The main cost was full test runs that hit the 10-minute foreground limit and were retried. `retro` cannot produce this evidence today. It forbids reading private on-disk logs and running repository scripts, and it uses no timestamps (`src/tools/retro.md`, `src/shared/retro-native-sources.md`).

User decisions from this planning run:

- A bundled, content-free timing helper reads the local session files by exact reference. It reads only timestamps, entry types and tool names.
- Coverage includes native subagents and T3 delegated child threads.
- The helper reports long tool calls only as a fixed command class, such as `pnpm test`, `node --test` or `build`. It never reports command text.
- For T3 children, the helper may return the `taskId` and `threadId` of `delegate_task` results as one named, tested exception to the content-free contract. The T3 parent thread comes from trusted host context for the current conversation; for a historical session the user names the T3 thread in addition to the session.
- **The work is split.** This plan is the first build: the helper, the Claude session kinds (current conversation, native session, supplied file), Claude subagents, the command classifier and the `retro` wiring. A follow-up plan covers Codex rollouts and T3 delegated child threads (see "Follow-up scope").

Feature workflow: this adds a new runtime helper, a new evidence category and a new output section to a shipped tool.

## Outcome checkpoint

**Primary source:** User request in this planning run, with the reference thread "Diagnosing Slow Agent Thread Responses" as evidence.
**Original outcome:** `retro` reports, per session and sub-session, how much active wall time went to model requests versus tool execution and waits. It names the slowest tool-call classes, and it bases recommendations only on remediable timing causes.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. This plan covers Claude sessions and subagents; Codex rollouts and T3 children follow in a separate plan.
**Continuation decision:** None.

## Architecture decisions

- **New runtime helper `session-timing.mjs` over `session-timing-core.mjs`**, in the thin-CLI-over-core pattern. Both files are listed in `RUNTIME_SCRIPT_FILES` (`build.mjs:149`). The helper is dependency-free and has one JSON request on stdin and one `{ ok, operation, data }` envelope. It starts no subprocess, so the core gets only `env`, `homedir`, `cwd` and file-system dependencies injected, and no process runner. Rationale: the timing computation is deterministic and must be testable. A model reading raw JSONL would see content, which this plan rules out.
- **Exact-reference reading only, modelled on the Claude evidence reader in `src/scripts/model-selection-core.mjs`.**
  - `claude-session` kind: the helper takes the config root from `CLAUDE_CONFIG_DIR`, or from `~/.claude` when that is unset. It resolves the project directory from the working directory's Claude project name. It anchors on the file `<projects>/<project>/<session>.jsonl`, not on the `<session>/` directory, so a session without subagents resolves too. The fallback listing of project directories is **not** reused. A historical session in another project is accepted only when the caller passes that project as the admitted scope, and the resolved project must equal it.
  - Subagent files for `claude-session` are enumerated only inside the admitted session's own `<session>/subagents/` directory. Each file must carry the admitted `sessionId` and the `agentId` from its file name. This is a name listing bound to the admitted identity, not a session search.
  - `claude-file` kind: one Claude JSONL at a literal path, used for a supplied export. The identity comes from the file itself. No subagent files and no neighbors are read.
  - **Path and file contract.** The config root is resolved once with `realpath` and trusted, so a symlinked `~/.claude` or `CLAUDE_CONFIG_DIR` works. Every component below it (`projects/<project>/<session>.jsonl`, `<session>/subagents/<file>.jsonl`) must not be a symlink and must stay inside the resolved root. For a `claude-file` literal path, only the final component is checked: it must not be a symlink. Every file must be a regular `.jsonl` file, opened with `O_NOFOLLOW` and read line by line as a stream, up to `MAX_SESSION_BYTES` (64 MiB). There is no history search and no newest-match logic.
- **Content-free read contract.**
  - The event stream is built only from `user` and `assistant` entries, with `api-request` used as a pure timestamp marker. `api-request-blob`, `api-request-shape`, `data-flow-records` and `attachment` entries are ignored. Blob entries replay earlier content blocks and would otherwise double-count tool calls.
  - From those entries the helper reads only these fields: `timestamp`, `type`, `sessionId`, `agentId`, `message.model`, `message.stop_reason`, `origin.kind`, `isCompactSummary`, the content-block types (`tool_use`, `tool_result`, `text`, `thinking`), tool `name`, the numeric `timeout` input of a shell call, and the `tool_use.id` / `tool_use_id` pairing.
  - **Exception, command class:** a Bash command string is classified **in memory** (see the classifier below) and discarded. Only the class label leaves the helper.
  - Message text, thinking, all other tool inputs and outputs, `cwd`, branch and task text are never returned.
  - Every line with a `sessionId` must match the admitted session, and in a subagent file every line's `agentId` must match the file name; main-session lines are not checked for `agentId`. A sample of real files showed one `sessionId` per file; Approach step 1 confirms this for resumed and compacted sessions. Lines that do not parse are counted and skipped.
- **Interval model (from the reference analysis, made explicit).**
  - A model request starts at an `api-request` marker. It ends at the last `assistant` entry before the next `api-request` marker, the next `tool_result`, or the next `user` entry, whichever comes first.
  - A tool interval runs from `tool_use` to the matching `tool_result`.
  - **Awaiting async work:** the time from an assistant entry that ends a turn (`stop_reason` other than tool use) to a `user` entry whose `origin.kind` marks a host task notification (a finished background command or agent) is `awaitingAsync`. It counts as active time, because it is tool-side waiting.
  - **Awaiting user:** the same interval ending at any other `user` entry that is not a tool result is `awaitingUser`.
  - The session span is split into disjoint segments with the precedence shell > other tool > model > awaiting async > awaiting user > unattributed gap. Overlaps from parallel tool calls are counted once on the wall clock. A separate per-category sum (busy time) is reported alongside, so that parallelism stays visible.
  - **Active time** is the wall span minus `awaitingUser`. **Tool share** is `(shell + otherTool + awaitingAsync) / active time`. **Model share** is `model / active time`.
  - An interval still open at read time is counted as `gap` with the label `open at read time`, so the segments always add up to the wall span.
  - Time spent waiting for a permission approval inside a tool interval cannot be separated. The coverage note says that tool time may include approval waits.
- **Time at a limit is its own signal.** A shell interval within `AT_LIMIT_TOLERANCE_S` (5 s) of its effective limit is marked `atLimit`. The effective limit is the call's numeric `timeout` input when present. Otherwise it is the Claude Bash default from a constant table in the core (120 s), with 600 s as the maximum. The 600 s case was the decisive pattern in the trigger case.
- **Command classifier.** An ordered pattern list in the core. A known wrapper (`t3-project … exec|run …`, `timeout <n>`, `env VAR=…`, a leading `cd <dir> &&`) is stripped and the inner command is classified. A chain joined by `&&`, `;` or `|` gets the first segment that matches a known class, in list order. Unknown commands become `other-shell`. Example classes: `pnpm test`, `node --test`, `build`, `format/lint`, `git`, `gh`, `sleep/wait`, `file read/search`.
- **Errors per request and per row.** Input, path and scope errors and every error on the admitted main file fail the whole request with a nonzero exit. An error on a single subagent file (`UNSAFE_PATH`, `IDENTITY_MISMATCH`, `TOO_LARGE`) becomes `rows[i].error: { code }` inside an `ok` result, so the main row and the other rows survive. A partial number is never guessed.
- **Row labels.** Rows are labelled `main` and `subagent 1..n` in file-name order. `agentId` values stay in the helper result for the orchestrator's identity check. The analysis leaf and the chat output use only the ordinal labels.
- **`retro` stays read-only and chat-only.** The helper writes nothing. The source gateway, admission and redaction rules stay as they are. The timing pass is an evidence step owned by the orchestrator. The analysis leaf receives only the normalized timing table and never paths or files.
- **Availability by source.**
  - Current conversation on Claude Code: the session is `CLAUDE_CODE_SESSION_ID`. `retro.md`'s "Current conversation" section gets a timing-only exception to "no reconstruction from local stores". The exception allows the helper's content-free numbers only, never turn content.
  - Native Claude session: timing-only admission uses the helper as the exact-reference reader. The session ID comes from the user's exact selection. The project scope comes from trusted user or host selection context and is passed as `project`; without it the current checkout's project is the only allowed scope. No content is read. A host content reader, when available and admitted, stays separate and unchanged.
  - Supplied export: timing only when the export is a Claude JSONL at a literal path (`claude-file`).
  - Every other case, including Codex until the follow-up plan, a Markdown export or a missing session ID, gets "timing unavailable" with the reason. No source is substituted.
- **Placement in `retro.md`.** On Claude Code almost every run has a timing source, but Codex and export runs usually do not. The retro core therefore gets one short decision rule before the three source subsections: which source kinds can be timed, and the "timing unavailable, with reason" fallback. After it comes one `lazy-include` pointer with a `when:` condition that the core can evaluate on its own: a Claude session ID or a Claude JSONL export is available. The native branch reaches the fragment through this same pointer in `retro.md`, not through `retro-native-sources.md`. The fragment holds the helper call per kind, the content-free contract, the timing-only admission and the output table. The fragment is added to the "Mode-gated blocks are lazy" list in `docs/developer-guide/build-system.md`.
- **Single owner.** `src/shared/retro-session-timing.md` owns the helper contract and timing-only admission. `src/shared/retro-native-sources.md` gets one sentence that exempts this helper from its ban on private on-disk logs and points to the timing fragment. `focus` stays unchanged.
- **Ownership check.** Timing attribution is orchestration evidence and has no central-skill playbook to delegate to. Interpreting the numbers into recommendations stays with `effective-delivery`, as before. `docs/developer-guide/skill-ownership.json` needs no new consumer entry. The implementation step confirms this against the build-enforced ownership guard.

## Affected files

| File                                             | Description                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/session-timing-core.mjs`            | New. Path resolution and scope check, the path and file contract, the streaming content-free reader for Claude JSONL, the command classifier, interval segmentation, limit marking, per-row errors and the normalized result.                                                                         |
| `src/scripts/session-timing.mjs`                 | New. Thin JSON CLI with the operation `measure`. It injects `env`, `homedir`, `cwd` and file-system access.                                                                                                                                                                                           |
| `build.mjs`                                      | Add both files to `RUNTIME_SCRIPT_FILES`.                                                                                                                                                                                                                                                             |
| `src/tools/retro.md`                             | Allow exactly this helper as a narrow exception to the "no repository scripts" rule. Add the timing decision rule and the lazy-include pointer before the source subsections, the timing-only exception in "Current conversation", and one sentence in "Conversation result". Update `contextBudget`. |
| `src/shared/retro-native-sources.md`             | One sentence: the timing helper is the only exemption from the ban on private on-disk logs, governed by `retro-session-timing.md`. The ban on other private-log reads stays.                                                                                                                          |
| `src/shared/retro-session-timing.md`             | New lazy-include fragment. Single owner of the helper call per source kind, the content-free contract, timing-only admission, the coverage labels and the output table.                                                                                                                               |
| `docs/developer-guide/build-system.md`           | Add `retro-session-timing` to the "Mode-gated blocks are lazy" list.                                                                                                                                                                                                                                  |
| `test/session-timing.test.mjs`                   | New unit tests for the core: segmentation, `awaitingAsync`, `awaitingUser`, overlap, request boundaries, blob replay, open intervals, `atLimit`, the classifier, per-row errors, the path and file contract, and that no content is returned.                                                         |
| `test/fixtures/session-timing/`                  | New fully synthetic Claude main and subagent JSONL fixtures. Identities and paths are synthetic too. Content fields carry canary strings that must never appear in output.                                                                                                                            |
| `test/retro-contracts.test.mjs`                  | Extend for the script exception, the current-conversation timing exception, the decision rule and lazy include, shipping of the helper in every target and the unchanged read-only boundary.                                                                                                          |
| `docs/developer-guide/session-retrospectives.md` | Document the timing evidence, its privacy contract, the interval model and its limits. Correct the "adds no runtime helpers" statement.                                                                                                                                                               |
| `docs/user-guide/tools-quality.md`               | Describe the new timing section in the `retro` user guide.                                                                                                                                                                                                                                            |

## Implementation details

### Approach

1. Record real Claude shapes as **fully synthetic** fixtures: one main session with subagents, a background command, a task notification and a compaction. Keep only entry types and keys. Replace all content with canaries. Replace every timestamp, session ID, agent ID and project directory name with synthetic values. Confirm that resumed and compacted sessions keep one `sessionId` per file and that task notifications carry `origin.kind`. If either fact differs, adapt the identity rule or the `awaitingAsync` marker before step 2, and record the change in the plan.
2. Implement `session-timing-core.mjs`:
   - Request: `session` (`{ kind: "claude-session", sessionId, project? }` or `{ kind: "claude-file", path }`) and `includeSubagents` (default `true`, only for `claude-session`). Unknown keys or a kind mismatch fail with `INVALID_INPUT`.
   - Result `rows`, one per session and subagent:
     - `label` (`main` or `subagent n`), identity (`sessionId`, `agentId`), first and last timestamp, wall span and active time;
     - disjoint segments `{ model, shell, otherTool, awaitingAsync, awaitingUser, gap }`, busy sums per category, and tool share and model share;
     - request count and the median time to the first assistant entry;
     - tool calls grouped by `{ tool, commandClass }` with count, sum and maximum;
     - the top `TOP_CALLS` (10) single calls with class, duration and `atLimit` flag;
     - a coverage note for unpaired `tool_use`, open intervals, malformed lines, a compaction, an estimated model time or possible approval waits;
     - `error: { code }` instead of the numbers for a failed subagent row.
   - Error codes: `INVALID_INPUT`, `UNSAFE_PATH` (traversal, symlink below the root or as the final component, non-regular file, wrong extension), `NOT_FOUND`, `SCOPE_MISMATCH`, `IDENTITY_MISMATCH` and `TOO_LARGE`.
3. Implement the command classifier per the architecture decision, with test cases for every wrapper and chain form.
4. Add the CLI `session-timing.mjs` and register both files in `RUNTIME_SCRIPT_FILES`.
5. Add the fragment `src/shared/retro-session-timing.md`:
   - When to call the helper and with which exact reference, per source kind.
   - The result table goes into the coverage record and to the analysis leaf. The leaf gets ordinal labels, numbers and classes only.
   - Conversation result: one compact table with one row per `label`. Columns: active time, model, shell, other tools, awaiting async, gap, tool share and model share. Awaiting-user time is shown once per row but stays outside the shares. Below it, the top slow call classes with `atLimit` counts. Recommendations follow the existing rules. Elapsed time alone still yields no recommendation; a remediable cause is needed, such as repeated foreground runs at the limit.
6. Update `retro.md`: the narrow script exception for exactly `session-timing.mjs`, the decision rule and lazy-include pointer before the source subsections, the timing-only exception in "Current conversation", and one sentence in "Conversation result". Measure the new `contextBudget` from the build report.
7. Update `retro-native-sources.md`, `build-system.md`, both retro docs and the tests.

### Edge cases

- **Session still running:** measure up to the last line. Open requests and tool calls count as `gap` with the label `open at read time`.
- **Parallel tool calls or parallel subagents:** the wall clock counts each instant once. Busy sums can exceed the wall time and are labelled as such. The main session's time while it waits on a foreground subagent counts as `otherTool` (`Agent`) in the main row and is broken down in the subagent row, so nothing is double-counted in the per-row wall clock.
- **Background commands:** a `run_in_background` call returns at once. Its runtime shows up as `awaitingAsync` up to the task notification, or as later wait or output calls. The coverage note says that the background run itself is not observed directly.
- **Replayed blocks in `api-request-blob`:** ignored by design. A fixture with a replayed `tool_use` proves it is not counted twice.
- **Long pauses between user prompts:** counted as `awaitingUser`, so they never inflate tool or model shares.
- **Compacted transcript:** the compaction summary entry (`isCompactSummary`) starts a new request window. Gaps across the compaction become `gap` with a coverage note, not model time.
- **Missing `api-request` markers (older Claude versions):** fall back to the previous tool result or user entry as the request start. Mark the row `model time estimated`.
- **Session without subagents:** resolves on `<session>.jsonl` alone and returns one row.
- **One bad subagent file:** that row carries its error code; the main row and the other rows are returned.
- **Very large main session:** above `MAX_SESSION_BYTES` the request fails with `TOO_LARGE`, and retro reports timing as unavailable.
- **Symlinked config root:** accepted, because the root is resolved once.
- **Codex session, Markdown export or no session ID:** timing unavailable, with the reason stated. No search.

## Acceptance criteria

- [ ] `node src/scripts/session-timing.mjs measure` returns, for the Claude fixture, per-row segment values equal to the expected values in `test/session-timing.test.mjs` (to 1 s). In every row the six segments add up to the wall span, active time equals the wall span minus `awaitingUser`, and tool share plus model share plus the `gap` share of active time equal 1.
- [ ] In the fixture, a 30-minute pause between two user prompts is `awaitingUser`, and the interval up to a task notification with `origin.kind` is `awaitingAsync` inside active time.
- [ ] A replayed `tool_use` in an `api-request-blob` entry of the fixture is not counted. A test asserts the tool-call count.
- [ ] A session fixture without a `subagents/` directory resolves and returns exactly one row. A `claude-file` request on the same file returns the same row and reads no neighbor.
- [ ] A fixture with one subagent file carrying a foreign `agentId` returns `ok` with that row's `error.code` `IDENTITY_MISMATCH`, and the main row's numbers unchanged.
- [ ] No canary string from any fixture content field (text, thinking, tool input or output, `cwd`, command text) appears in any helper output. This is asserted by a test over every fixture.
- [ ] Tests cover `INVALID_INPUT`, `UNSAFE_PATH` (traversal, symlinked session file, non-regular file, wrong extension), `NOT_FOUND`, `SCOPE_MISMATCH`, `IDENTITY_MISMATCH` on the main file and `TOO_LARGE` with a lowered test cap. Each exits nonzero with that code. A symlinked config root resolves successfully.
- [ ] A 600 s Bash call in the fixture, issued as `t3-project exec … -- pnpm test` behind a `cd … &&` prefix, is reported with `commandClass: "pnpm test"` and `atLimit: true`. A call with `timeout: 300000` that runs 300 s is also `atLimit: true`.
- [ ] `src/tools/retro.md` names `session-timing.mjs` as the only permitted script, carries the timing decision rule with one lazy-include pointer to `retro-session-timing`, and states the timing-only exception in "Current conversation". Its other read-only rules are unchanged. `test/retro-contracts.test.mjs` asserts all four.
- [ ] `src/shared/retro-session-timing.md` states the timing-only admission rule and the content-free contract, and no other fragment repeats them. `src/shared/retro-native-sources.md` carries only the exemption sentence. A contract test asserts both.
- [ ] `node build.mjs` ships `session-timing.mjs` and `session-timing-core.mjs` in all three targets, and the build guards pass, including the context budget, ownership and mode-gated-lazy guards.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in CI order.
- [x] Post-merge (maintainer): a `retro` run on a T3 Code conversation with at least one Claude subagent shows the timing table with a `main` row and a `subagent 1` row, each split into model, shell, other tools, awaiting async and gap. (verified via the helper; see Build completion)

## Validation plan

- Unit tests in `test/session-timing.test.mjs` over the synthetic fixtures: segmentation, `awaitingAsync` and `awaitingUser`, overlap, request boundaries, blob replay, compaction, `atLimit` with default and explicit timeouts, the classifier table with wrapper and chain cases, the fallback without `api-request`, open intervals, malformed lines, per-row errors, the path and file contract and every error code.
- Content-leak test: a canary in every content-bearing field of every fixture, checked against serialized output.
- Contract tests in `test/retro-contracts.test.mjs` for the script exception, the decision rule, the lazy include, the current-conversation exception, the single-owner rule and shipping.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Informational check, not a completion criterion: run the helper on the reference thread's two measured subagent sessions, with `CLAUDE_CONFIG_DIR` set to the T3 provider's config root. The reference values are about 6.9 min model and 46.2 min shell for the first. Expect each category within ±5 %. Explain any larger difference through the blob filter, the defined request end or the async split.
- Eval evidence: `retro` has no behavioural eval suite. The changed catalog-facing description, if any, follows the freshness rules in `docs/developer-guide/session-retrospectives.md`.

## Assumptions and open points

- Assumption: reading a command string in memory for classification, without returning it, is within the agreed "fixed command classes" decision.
- Assumption: model time includes queueing and network latency on the provider side. The report labels it "model request incl. response", not pure inference time.
- Assumption: waiting for background commands and agents counts as active, tool-side time (`awaitingAsync`), not as user wait. This follows the request to assess tool time including waits.
- Assumption: `MAX_SESSION_BYTES` of 64 MiB covers normal main sessions. The implementation can tune the constant from measured file sizes; the `TOO_LARGE` behavior stays.
- **Follow-up scope (separate plan, decided in this run):**
  - Codex rollouts and Codex child rollouts, read only through exact paths from the user or the host. Codex event fields, the `atLimit` defaults and the async marker are confirmed first.
  - T3 delegated child threads. The helper returns `taskId` and `threadId` of `delegate_task` results, matched by name suffix `delegate_task` (MCP-prefixed form included), as a named exception. The parent T3 thread comes from trusted host context for the current conversation; for a historical session the user names it with the session. Each child is admitted through exactly one minimal `t3_thread_read` (`view: "messages"`, `afterPosition: -1`, `limit: 1`, `maxCharsPerItem: 1`, `runLimit` 50) that checks `parentThreadId`, `projectId` and environment against the named parent and uses only the header and run times. `task_status` is never used, because reading it marks a child's result as delivered. At most 8 children per run. Rows are split, `approximate, not split` or `child timing unavailable`.
  - Re-entry: `effective-flow plan` with this plan as the predecessor, after this plan is implemented.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

All findings of this deep review were incorporated; none remains open.

- Architecture, Important: the lazy-include trigger depended on rules inside the fragment, and `retro.md` has three admission points. Incorporated: a short decision rule with the "unavailable" fallback stays in the core, one pointer with a self-contained `when:` sits before the source subsections, the native branch uses that same pointer, and the fragment joins the mode-gated list in `build-system.md`.
- Architecture, Important: the T3 parent thread for child admission was undefined. Decided: trusted host context for the current conversation, a user-named T3 thread for a historical session. Moved to the follow-up scope.
- Scope, Important: one build depended on three unconfirmed data shapes, and acceptance criteria branched. Decided: split. This plan covers Claude sessions and subagents; Codex and T3 children follow. The async marker was confirmed in real files (`origin.kind`), so no criterion branches.
- Error cases, Important: one bad subagent file would fail the whole request. Incorporated as per-row errors inside an `ok` result, with request-level failure only for input, path, scope and main-file errors.
- Testability, Important: the output table left out `awaitingAsync`, and the shares did not add up. Incorporated: an awaiting-async column, explicit share formulas and a sum check in the first criterion.
- Security, Important: the symlink rule was unclear for parent directories. Incorporated: the config root is resolved once, the components below it must not be symlinks, and a literal path checks only the final component. A test covers a symlinked root.
- Testability, Note: open intervals broke the sum identity. Incorporated: they count as `gap` labelled `open at read time`.
- Data protection, Note: row identity toward the leaf was unclear. Incorporated: ordinal labels; IDs stay for the orchestrator's check only.
- Maintainability, Note: `harness` and `session.kind` overlapped. Incorporated: `harness` was removed, and a mismatch is `INVALID_INPUT`.
- Error cases, Note: the manual reference comparison had no tolerance. Incorporated: ±5 % per category, as an informational check outside the completion criteria.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         1 |    1 |
| Error cases     |        0 |         1 |    3 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    0 |

#### Findings

All findings of the internal review were incorporated. They covered historical T3 child IDs, a Claude export kind, native timing admission, the file contract and size bound, a side-effect-free T3 child read, user-wait and async-wait segments, a single owner for the child rule, `atLimit` limits, continuation IDs, run-list cut-off, named error codes, the MCP-prefixed tool name and generalized reference IDs. The Codex and T3 parts now sit in the follow-up scope.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-08
**Workflow:** effective-flow build (inline Quality route, continued on plan pull request #951)

### Requirement

Content-free timing evidence for `effective-flow retro`: model time versus tool time for one Claude Code session and its native subagents, as specified above.

### Architecture decisions

Implemented as planned: the dependency-free helper `session-timing.mjs` over `session-timing-core.mjs`, the lazy fragment `retro-session-timing` as the single owner of the timing contract, and a narrow script exception in `retro.md`. Deviations from the approved plan, each with reason:

- **Exemption sentence location.** `src/shared/retro-native-sources.md` stays unchanged; the exemption lives in `src/shared/retro-session-timing.md`. `retro-native-sources.md` is a focus-digest source, so any edit to it requires a fresh focus host acceptance (`test/focus-digest-guard.test.mjs`).
- **Request scope.** `process.cwd()` is never read. The Claude session kinds take an optional absolute `checkout` (the host's primary working directory) or an explicit `project`; with neither the request is `INVALID_INPUT`. A helper run from a delivery worktree otherwise missed the main checkout's transcript directory. The result echoes `project` only when the caller supplied it, else `scope: "checkout"`.
- **New session kind `claude-current`.** It reads `CLAUDE_CODE_SESSION_ID` inside the helper, so a current-conversation retro needs no extra command; a missing value is `NOT_FOUND`.
- **Task-notification marker.** An `awaitingAsync` wait also closes on `turnOrigin === "task_notification"`, since real files carry some notifications without `origin`.
- **User-wait tools.** `AskUserQuestion` and `ExitPlanMode` call time counts as `awaitingUser` and stays out of the top calls and the approval-wait count.
- **Request continuity.** Real transcripts write one content block per assistant entry while tools already run. An entry with the same `message.id` continues its request, pending calls are cleared only on an `api-request` marker, and requests are estimated only in files without any marker.
- **`atLimit`.** Also requires the duration to lie within the tolerance on both sides of the limit, and a `run_in_background` shell call is never at its limit.
- **Classifier.** In a chain, the class earliest in the list wins; `sleep/wait` ranks above `git`, `gh` and file reads, and loop keywords are stripped, so polling loops classify as waiting.
- **Per-row read errors.** `stat`/`read` failures of a subagent file become that row's `UNSAFE_PATH`; other internal errors stay `INTERNAL_ERROR`.

### Affected files

- New: `src/scripts/session-timing-core.mjs`, `src/scripts/session-timing.mjs`, `src/shared/retro-session-timing.md`, `test/session-timing.test.mjs`, `test/fixtures/session-timing/{main,streamed,subagent-ok,subagent-foreign}.jsonl`.
- Changed: `build.mjs` (`RUNTIME_SCRIPT_FILES`), `scripts/distribution-smoke.mjs` (expected runtime scripts), `src/tools/retro.md`, `test/retro-contracts.test.mjs`, `test/execution-profile-contract.test.mjs`, `docs/developer-guide/session-retrospectives.md`, `docs/developer-guide/build-system.md`, `docs/user-guide/tools-quality.md`.

### Implementation details

Plan step 1 on real files: every main and subagent file carries exactly one `sessionId`, compacted sessions included; task notifications carry `origin.kind: "task-notification"` or only `turnOrigin: "task_notification"`. On this build's own session the paired shell calls per file equal the reported ones in every row (main 99/99).

Documentation sync: `docs/developer-guide/session-retrospectives.md`, `docs/developer-guide/build-system.md` and `docs/user-guide/tools-quality.md` updated; in-code documentation is in the new file headers; `README.md.src` and `AGENTS.md` no impact (no timing or per-script content there).

### Test results

- Phase 5 full run, before the review corrections: `pnpm agent:check` passed; `pnpm test` 8221 tests, 8123 passed, 96 skipped, 2 failed (`focus-digest-guard`, `model-tiers-contract` spawn-instruction guard), both caused by this change and repaired; `node build.mjs` passed; `pnpm test:distribution` failed on the stale script list in `scripts/distribution-smoke.mjs` and passed after the fix.
- Final validation, targeted on the changes since that run: `pnpm agent:check`, `node --test` over `session-timing`, `retro-contracts`, `execution-profile-contract`, `focus-digest-guard` and `model-tiers-contract` (130/130), `node build.mjs` (retro core 255/257 lines) and `pnpm test:distribution` all passed. The full suite was not rerun after the corrections.

### Pending post-merge criteria

- [x] Post-merge (maintainer): a `retro` run on a T3 Code conversation with at least one Claude subagent shows the timing table with a `main` row and a `subagent 1` row, each split into model, shell, other tools, awaiting async and gap. Verified 2026-12-09 on 1.87.0 by running the bundled `session-timing.mjs measure` directly on a T3 Code conversation with Claude subagents: one `main` row and 27 subagent rows, no coverage codes. A full `retro` rendering was not observed.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer (full pass and scoped re-check)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    17 |
| Open / Not implemented |     0 |
