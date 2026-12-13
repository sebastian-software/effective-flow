# Admission wait for every execution-environment run, split out in retro timing

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1003

## Requirement

Issue #1003 (open, label `enhancement`, no comments) names two gaps:

- Effective Flow records admission wait only for full suites.
- The retro timing helper cannot tell capacity waiting from command run time.

Today the agent computes a full suite's admission wait from its own call start and the run start the execution environment reports (`src/shared/full-suite-limits.md`, "Evidence"). Focused tests, builds and format runs report no admission figure. `src/scripts/session-timing-core.mjs` counts a whole Bash call as `shell`, and a background run's queueing disappears into `awaitingAsync`. As a result, a retro cannot see how much time went into waiting for capacity. The issue cites 219 min of admission wait across 501 runs in 24 h. Shell time was the largest subagent segment in that day's retro.

The goal:

1. Report admission wait for every execution-environment run. Prefer the environment's own record, and keep the caller-computed rule as the fallback.
2. Let the retro timing helper split admission wait out of shell time when environment records are available, for foreground calls and for background runs (full suites), and show it in the retro.
3. Keep all skill wording environment-neutral. Runner-specific commands and field names belong in host instructions.

Feature is the right workflow. The change adds a new optional helper input, a new segment category, a bounded new retro read, and a broader reporting rule. Without admission data, existing behavior stays as it is.

Decisions made during planning, by the user:

- **Records as input, not output parsing.** The helper learns about admission from environment records passed in as optional, content-free input. It does not parse tool output.
- **Records file.** A command named by the host instructions writes the session's records in a neutral form to a file. The helper reads that file directly, so no record enters the model's context and nobody retypes a timestamp.
- **Matching rule.** Only runs started from the session's own checkout and the worktrees beneath it count. A foreground call matches only if its last run ends within 2 s of the call's result.
- **Background runs are in scope.** Their admission is carved out of the `awaitingAsync` span in this slice.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` #1003. The issue body and its three acceptance criteria define the outcome.
**Original outcome:**

- A retro of a session with capacity waiting shows that wait separately from run time.
- Full-suite evidence keeps its current format, and other runs gain an optional admission figure.
- Contract tests cover a session with and without environment-provided admission data.

**Last evaluated attempt:** None. Fresh baseline. The first judgment pass found attribution, input-size and background gaps in the draft, and this revision resolves them.
**No-progress count:** 0
**Cumulative approach:** Two parts. First, broaden the existing full-suite evidence rule to every execution-environment run. Second, add an optional, timestamp-only admission records file to the existing timing helper, plus one segment category. No new script, no service, no persisted state.
**Continuation decision:** None.

## Architecture decisions

1. **Neutral record form.** The admission records file is JSON Lines. Its first line is a header holding exactly one key, `coveredFrom`: the ISO-8601 time from which the file holds every matching run. Each later line holds exactly three keys:
   - `requestedAt`: an ISO-8601 timestamp.
   - `admittedAt`: an ISO-8601 timestamp, or `null` for a run refused after its admission wait expired (a capacity refusal).
   - `endedAt`: an ISO-8601 timestamp for the run's end, or the time of the refusal.

   A row that starts before `coveredFrom` carries the coverage code `admission-not-covered`, because missing records there do not mean no wait. The skill defines this form. The host instructions map the runner's own fields onto it, so no runner name or field appears under `src/`.

2. **The host owns sourcing and filtering. The helper owns matching.** When the host instructions name a command that writes such a file, the retro orchestrator runs that command once. The orchestrator passes only the primary checkout from trusted host context, and an output path in the directory the host instructions name for it, so the execution environment can write there. It does not pass a time span: the span exists only in the helper's output, and the helper ignores records outside each row's span. The command writes a file holding only the runs started from that checkout or a worktree beneath it, over a lookback window the host chooses, stated in the header. The checkout and the output path follow the fragment's existing rule: a value holding a single quote or a control character is never interpolated, and admission is then treated like a failed command. The orchestrator never reads the file itself. It passes the literal absolute path to the helper as `admissionFile`, and the helper accepts only a regular file that is not a symlink. The orchestrator omits the key when no such host command exists, and also for a `claude-file` export or any source without a trusted checkout. If the host describes the command but it fails, the orchestrator passes `"admissionFile": null`.
3. **Foreground matching is strict.** A record belongs to a foreground Bash call when three conditions hold:
   - Its `[requestedAt, endedAt]` lies inside the call's `[start − 2 s, end + 2 s]`. When it lies inside the spans of several calls, in the same row or in different rows, it goes to the single candidate whose `tool_result` lies within 2 s of the record's `endedAt`. It stays unmatched when no candidate or more than one candidate fits.
   - The call's latest-ending matched record ends within 2 s of the call's `tool_result`.
   - The call's matched records form one sequential chain: each `requestedAt` is at or after the previous record's `endedAt`, within the 2 s slack. A record that overlaps another matched record's run phase cannot be a link of the same chain, so it is unmatched. When two records conflict, the chain keeps the one that ends last.

   If the run-end condition fails, all of that call's candidate records are unmatched. A foreign run that overlaps the call's own chain is rejected by the sequential condition. Several matched records in one call (a chained command) contribute the union of their wait intervals.

4. **Background matching uses the launch window.** A record belongs to a background launch call (`run_in_background`) when its `requestedAt` lies within that call's `[start − 2 s, start + 2 s]` window and within that window of no other launch. The helper cannot link a notification to its launch without reading content, so `endedAt` is not checked for background runs. The own-checkout filter from decision 2 is the guard against foreign runs. In a chained background command, only the first run can match. Later links fall outside the window and count as `admission-unmatched`, an accepted residual of this slice.
5. **The wait interval is `[requestedAt, admittedAt]`,** or `[requestedAt, endedAt]` for a refusal. In a foreground call it is carved out of `shell`. For a background run it is clipped to the row's `awaitingAsync` intervals and reclassifies only that time. User waits, agent waits, gaps, model time and tool time keep their category, so `activeSeconds` never grows.
6. **`awaitingAdmission` is a new segment.** For foreground waits, precedence goes `shell` (run time), `otherTool`, `model`, `awaitingAdmission`, `awaitingAsync`, `awaitingUser`, `awaitingAgent`, `gap`. An instant where anything else is happening keeps that category. Background waits do not enter this order (decision 5).
   - `toolShare` includes `awaitingAdmission`, because it is active tool time.
   - `busy` gains `awaitingAdmission`, and `busy.shell` counts run sub-intervals only, so no second is counted twice.
   - `toolCalls[]` gains `admissionSeconds`. `topCalls[].seconds` and `atLimit` keep measuring the whole call, because the host timeout counts from the call start.
7. **Coverage codes stay visible but quiet.**
   - `admission-unmatched` counts dropped records.
   - `admission-refused` counts matched refusals.
   - `admission-not-recorded` appears only for `"admissionFile": null`.
   - `admission-not-covered` marks a row that starts before the header's `coveredFrom`.
   - `admission-invalid` appears when the file cannot be read, lacks the header or holds an invalid line. In that case the helper ignores the whole file and never uses part of it.

   With the key omitted, no admission code appears, so hosts without an execution environment see no noise.

8. **Errors follow the existing contract.** A malformed request (a non-string `admissionFile`, or a path that is not a literal absolute path) is `INVALID_INPUT` with exit 2, with a distinct message. Invalid file content is not a request error (decision 7). The file is capped at 8 MiB and 50,000 lines. That is far above the observed 501 runs a day, and independent of the 64 KiB stdin bound.
9. **Retro authority gains one bounded read.** `src/tools/retro.md` allows exactly one further command: the host-described record command. It runs at most once, read-only, and writes only its output file in the host-named directory. That file is the run's single allowed temporary write: it is not reused or cited, and the orchestrator removes it after the helper call. The "writes nothing" paragraph of `retro.md` and the fragment's "adds no source, write, persisted state" sentence both name this exception.
10. **Reporting has one owner.** The "Evidence" paragraph of `src/shared/full-suite-limits.md` already owns admission measurement, and it is eager in `code-validator`. It now covers every execution-environment run:
    - Take admission from the environment's own record when the environment provides one.
    - Otherwise use the caller-computed rule.
    - Otherwise, for runs other than full suites, report nothing.

    Full suites keep `admission wait <duration>; run time <duration>` and their `admission wait unknown` fallback. Other runs may add `admission wait <duration>`, never an estimate. The durations-only rule for forge-bound text applies to every run.

## Affected files

| File                                                                                       | Description                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/session-timing-core.mjs`                                                      | Validate `admissionFile`, read it through the existing line reader with the caps from decision 8, and match per decisions 3–5. Add `awaitingAdmission` to `SEGMENT_CATEGORIES`, `PRECEDENCE`, `busy` and `toolShare`, and add `toolCalls[].admissionSeconds` and the four coverage codes.                                                                                       |
| `src/scripts/session-timing.mjs`                                                           | Update the header comment for the new input. Verify that the request passes through unchanged.                                                                                                                                                                                                                                                                                  |
| `src/shared/retro-session-timing.md`                                                       | Update all four sections. "Admit and call the helper" gets the host-described record command, the `admissionFile` key and its three states. "Content-free contract" gets the three timestamps. "Read the rows" gets `awaitingAdmission` and the four codes. "Hand off and present" gets an "awaiting admission" column next to shell. Also amend the "adds no source" sentence. |
| `src/tools/retro.md`                                                                       | Add the bounded authority exemption from decision 9 next to the existing `session-timing.mjs` exemption. Update `contextBudget` from the build report.                                                                                                                                                                                                                          |
| `src/shared/full-suite-limits.md`                                                          | Broaden the "Evidence" paragraph and the scope sentence (decision 10), keeping every currently pinned phrase verbatim.                                                                                                                                                                                                                                                          |
| `src/shared/verification-evidence.md`                                                      | Producer mapping: a check that is not a full suite may end its `scope` with `admission wait <duration>` from `full-suite-limits`.                                                                                                                                                                                                                                               |
| `src/agents/code-validator.md`                                                             | Result list: alongside "each full suite's admission wait and run time", add "and any other command's admission wait when known".                                                                                                                                                                                                                                                |
| `test/session-timing.test.mjs`                                                             | Add the named tests listed under Acceptance criteria. Update the pinned key lists in "rows expose only the documented keys", and extend the canary test to the records file.                                                                                                                                                                                                    |
| `test/fixtures/session-timing/`                                                            | Add a records fixture next to `main.jsonl`, plus one transcript fixture with a background launch and its notification, and one with overlapping foreground calls, if `main.jsonl` lacks them.                                                                                                                                                                                   |
| `test/full-suite-limits-contract.test.mjs`                                                 | Pin the environment-record preference and the optional `admission wait <duration>` for runs other than full suites. Existing pins stay.                                                                                                                                                                                                                                         |
| `test/retro-contracts.test.mjs`                                                            | Extend "retro permits exactly one script…" to the bounded record-command exemption. Pin that only the timing fragment states the `admissionFile` input, the neutral record form and the new column.                                                                                                                                                                             |
| `docs/developer-guide/session-retrospectives.md`                                           | Document the record form, the matching rules, the segment and the coverage codes.                                                                                                                                                                                                                                                                                               |
| `scripts/compare-native-agent-baseline.mjs`, `test/compare-native-agent-baseline.test.mjs` | Update the `code-validator` delta only if the agent text change requires it.                                                                                                                                                                                                                                                                                                    |

## Implementation details

### Approach

1. **Input.** Accept optional `admissionFile` in `measure`: a literal absolute path string, or `null`. Read the file only after the transcripts are measured. Validate every line against decision 1. Any failure marks the whole file `admission-invalid`.
2. **Matching.** After all requested rows are built, collect every Bash call across rows with start, end and background flag. Assign records per decisions 3 and 4. A record that matches nothing, or matches more than one candidate, is unmatched.
3. **Segments.** Turn matched wait intervals into `awaitingAdmission` intervals. For foreground calls, split the call's interval. For background runs, intersect the interval with the row's `awaitingAsync` intervals and reclassify only that intersection (decision 5). Keep the invariant that segments are disjoint and sum to the wall span.
4. **Summary and coverage.** Update `busy`, `toolCalls`, `toolShare` and the four codes per decisions 6 and 7.
5. **Retro.** Update the fragment and `retro.md` per decisions 2 and 9. The orchestrator passes the host command only the primary checkout and the output path, and reports the record command's failure only through `"admissionFile": null`.
6. **Evidence rule.** Update `full-suite-limits`, `verification-evidence` and `code-validator` per decision 10 with the fewest added words. All three are eager somewhere.
7. **Docs.** Update the developer guide.

### Edge cases

- **A foreign run inside a long foreground call** overlaps the call's own run, so the sequential-chain condition rejects it. Two cases remain accepted residuals: a foreign run that passed the own-checkout filter and fits exactly into a gap of the chain, and a foreign run that replaces a missing own run at the end of the call.
- **Overlapping Bash calls,** including calls in different rows: a record contained in more than one span goes to the single candidate whose `tool_result` lies within 2 s of its `endedAt`. It is unmatched when no candidate or several fit.
- **Clock skew or second-precision records** are absorbed by the 2 s slack. Larger skew leaves records unmatched and counted.
- **A chained foreground command:** the union of all matched runs' waits counts, and the last run must end within 2 s of the result.
- **Two background launches within 2 s of each other:** records in the shared window are unmatched.
- **A background run whose notification never arrived** (open at read time): its wait reclassifies only time that is already `awaitingAsync`. Time booked as `gap` stays `gap`.
- **A refusal:** `admittedAt: null`. The interval up to `endedAt` is admission wait, and the run counts under `admission-refused`.
- **A full suite with neither a reported run start nor an environment record:** unchanged, `run time <call duration>; admission wait unknown`.

## Acceptance criteria

- [ ] `test/session-timing.test.mjs` contains one named, passing test per rule:
  - foreground split, with the segments still summing to the wall span;
  - the chained-command union;
  - the run-end condition rejecting a call's records;
  - a record in two overlapping calls, including calls in two rows, counted as unmatched;
  - the background launch-window match reclassifying only `awaitingAsync`, with an overlapping user wait left unchanged;
  - a row starting before `coveredFrom`: `admission-not-covered`;
  - a file without the header line: `admission-invalid`;
  - two background launches in one window;
  - a background record up to 2 s before the launch start still matching;
  - a foreign record overlapping the chain's run phase counted as unmatched;
  - a record inside calls of two rows going to the call whose result ends within 2 s, and staying unmatched when both fit;
  - an `admissionFile` that is a symlink or not a regular file: `admission-invalid`;
  - a refusal record;
  - precedence while another call runs;
  - `busy.shell` excluding admission time;
  - `toolCalls[].admissionSeconds`;
  - omitted key: no admission codes, results otherwise unchanged;
  - `null`: `admission-not-recorded`;
  - an invalid line and an over-cap file: `admission-invalid`, no partial use;
  - a malformed `admissionFile` value: `INVALID_INPUT`, exit 2;
  - the key-set and canary tests, with no content leak.
- [ ] `src/shared/retro-session-timing.md` defines the record form, the three `admissionFile` states, `awaitingAdmission`, the four coverage codes and the "awaiting admission" column. `src/tools/retro.md` carries the bounded exemption. `test/retro-contracts.test.mjs` pins both.
- [ ] `src/shared/full-suite-limits.md` keeps every phrase `test/full-suite-limits-contract.test.mjs` pins today, and adds the environment-record preference and the optional figure for runs other than full suites. A new test there pins both.
- [ ] No changed file under `src/` names a runner-specific command or field for admission records. A review check over the diff confirms this.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in CI order. The `retro` `contextBudget` matches the build report.
- [ ] Post-merge (maintainer): once the host instructions name the record command (external runner issue #55), run a retro of a T3 session with a known capacity wait, foreground and background. It shows "awaiting admission" separately from shell.

## Validation plan

- Targeted rounds: `pnpm test:workflow-contracts src/scripts/session-timing-core.mjs src/shared/retro-session-timing.md src/tools/retro.md src/shared/full-suite-limits.md src/shared/verification-evidence.md src/agents/code-validator.md`. Use `node --test test/session-timing.test.mjs` for anything the selector does not map.
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Manual check: write a small records file whose entries bracket one known foreground Bash call and one background launch of the current session, run the helper with `admissionFile`, and confirm both splits.

## Assumptions and open points

- The external runner issue (dal12/t3-project#55, not readable with this repository's credentials) will provide, per run, the request time, the admission time (or the refusal), the end time and the working directory. The host instructions will then name a command that writes the neutral form for a time span and checkout. Both are outside this repository. Only the post-merge criterion depends on them, and everything else is testable with fixtures.
- The 2 s tolerance is an assumption: about one second of timestamp precision plus process-start latency. Unmatched counts in real retros show whether it needs adjusting.
- Residual misattribution can only come from a run that passed the own-checkout filter and also meets the timing and chain conditions. Two cases follow from filtering by checkout. Sessions started from the same primary checkout share it and its `.effective-flow/.worktrees`, so the filter does not separate them. Worktrees outside the checkout tree are left out, so their waits are missing. Both are accepted for this slice. The helper cannot learn a session's working directories without reading content. The retro's coverage wording for `admission-unmatched` and the developer guide name both limits.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         6 |    1 |
| Security        |        0 |         2 |    2 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        1 |         2 |    3 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         1 |    1 |

### Findings

Three independent judgment passes ran: one on the draft, one on the revision, and the deep interactive review. Every finding is incorporated or documented. Counts above cover both passes.

Pass 1, on the draft:

- **Error cases, Critical.** The inline record cap (5000) exceeded the helper's 64 KiB stdin bound. Incorporated: records now come from a file with caps of 8 MiB and 50,000 lines (decision 8).
- **Architecture, Critical.** Filtering by every registered worktree let other threads' waits attach to this session's calls. Incorporated: the host filters by own checkout, and the helper requires run-end proximity (decisions 2 and 3, user decision).
- **Scope, Important.** Background full suites stayed unmatched, which contradicted the stated rationale. Incorporated: launch-window matching (decision 4, user decision).
- **Security, Important.** The retro's read-only authority did not allow the record read. Incorporated: a bounded exemption in `retro.md` (decision 9).
- **Data protection, Important.** The model would have read runner records into context and retyped the timestamps. Incorporated: the helper reads a host-written file, and the orchestrator never reads it (decision 2).
- **Maintainability, Important.** A new error code would have needed an exit-code change. Incorporated: `INVALID_INPUT` is reused (decision 8).
- **Testability, Important.** Several rules lacked a named test, and `test-writer` had no result line to change. Incorporated: one named test per rule, and `test-writer` is removed from Affected files.
- **Error cases, Note.** Refusals, and an empty input that looked like "no waits", went unmarked. Incorporated: refusal records and `admission-refused`, plus explicit `null` and omitted states (decisions 1 and 7).
- **Error cases, Note.** Matching had no tolerance. Incorporated: 2 s slack.
- **Architecture, Note.** `busy.shell` could have counted admission time twice. Incorporated: run sub-intervals only (decision 6).
- **Scope, Note.** `admission-not-recorded` would have appeared on every host. Incorporated: it appears only for `null` (decision 7).

Pass 2, on the revision:

- **Architecture, Important.** The orchestrator has no session span to pass, and exports have no checkout. Incorporated: it passes the checkout only, the helper filters by row span, and the key is omitted for exports (decision 2).
- **Architecture, Important.** Foreign runs inside a call could join the union. Incorporated: the sequential-chain condition (decision 3).
- **Architecture, Important.** Overlapping calls across rows dropped records needlessly. Incorporated: a tie-break by `tool_result` proximity (decision 3).
- **Security, Note.** The own-checkout filter cannot separate sessions sharing a checkout, and it misses worktrees outside the checkout tree. Not incorporated as a design change, because a session's working directories are not visible content-free. Documented as an accepted residual under Assumptions, and named in the coverage wording.
- **Error cases, Note.** The background window was one-sided, and chained background runs went unstated. Incorporated: a symmetric window and a named residual (decision 4).
- **Security, Note.** Interpolation into the host command and the output file location were unstated. Incorporated: the no-interpolation rule, an output path, and a regular non-symlink file check (decision 2). The output location was revised in pass 3.

Pass 3, deep interactive review:

- **Architecture, Important.** The rule for which time a background admission wait replaces contradicted itself, and the precedence order would also have turned user waits into active time. User decision: clip it to `awaitingAsync` only (decisions 5 and 6).
- **Architecture, Important.** Approach step 5 still passed a time span. Incorporated: the checkout and the output path only.
- **Error cases, Important.** A records file that did not reach back far enough read as "no wait". User decision: a `coveredFrom` header and `admission-not-covered` (decisions 1 and 7).
- **Security, Important.** The authority exemption covered the command but not the file it writes. Incorporated: the single temporary write, removed after use, is named in `retro.md` and in the fragment (decision 9).
- **Error cases, Important.** The session scratch area may be invisible to the execution environment. User decision: the host instructions name the output directory (decision 2).
- **Maintainability, Note.** The overlapping-calls edge case contradicted the tie-break, and decision 3 said "two conditions" above three bullets. Incorporated.

## Open points

- No open points.

## Build completion

- **Requirement:** retro timing reports the execution environment's admission wait per run, separately from shell time, for foreground and background runs, and every full-suite or execution-environment run records its admission wait.
- **Architecture decisions:** implemented as planned (decisions 1–10). Review corrections added:
  - A record that fits both a foreground call and a background launch goes to the single foreground call whose tool result lies within 2 s of the record's `endedAt`; otherwise it stays unmatched.
  - Whitespace-only lines in the records file are skipped but count against the line cap.
  - The record command and its output directory come only from the current run's trusted host instructions.
  - The output path is a fresh name of at least 16 random hex characters that the run chooses itself.
  - An unsafe checkout fails the reference check; an unsafe output path passes `null` and runs nothing.
  - The file is removed only when it was a path the command was given, and that removal is part of the one exemption.
- **Affected files:**
  - `src/scripts/session-timing-core.mjs`, `src/scripts/session-timing.mjs`
  - `src/shared/retro-session-timing.md`, `src/tools/retro.md` (`contextBudget` 261)
  - `src/shared/full-suite-limits.md`, `src/shared/verification-evidence.md`, `src/agents/code-validator.md`
  - `scripts/compare-native-agent-baseline.mjs`
  - `docs/developer-guide/session-retrospectives.md`
  - `test/session-timing.test.mjs`, `test/retro-contracts.test.mjs`, `test/full-suite-limits-contract.test.mjs`
  - `test/fixtures/session-timing/admission/` (`main-records.jsonl`, `invalid-canary.jsonl`)
- **Implementation details:**
  - The helper accepts `admissionFile` (absent, `null`, or a literal absolute `.jsonl` path; `INVALID_INPUT` on `claude-file`).
  - It reads the records file under 8 MiB / 50,000-line caps as a regular non-symlink file.
  - It matches foreground runs by containment, tool-result tie-break, run-end and chain rules, and background runs by launch start.
  - It adds the `awaitingAdmission` segment and `admissionSeconds`.
  - It reports the coverage codes `admission-not-recorded`, `admission-invalid`, `admission-unmatched`, `admission-refused` and `admission-not-covered`.
  - `full-suite-limits` Evidence covers every execution-environment run and prefers the environment's record.
- **Test results:**
  - **Phase 5 full-suite point** (the change before review corrections), run as a top-level gate after four attempts that never reached the tests:
    - `pnpm agent:check`: passed.
    - `pnpm test`: 8612 tests, 8514 passed, 0 failed, 98 skipped.
    - `node build.mjs`: passed.
    - `pnpm test:distribution`: passed.
  - **Later corrections, verified targeted:**
    - `node --test test/session-timing.test.mjs test/retro-contracts.test.mjs test/full-suite-limits-contract.test.mjs`: 117/117.
    - `pnpm agent:check` and `node build.mjs`: passed.
    - `pnpm test:workflow-contracts`: maps none of the changed non-test paths (no coverage).
- **Pending post-merge criteria:**
  - Pending (maintainer): once the host instructions name the record command (external runner issue #55), run a retro of a T3 session with a known capacity wait, foreground and background. It shows "awaiting admission" separately from shell.
- **Review result:** 19 findings in total, all fixed: 4 Important and 15 Notes, all of low complexity.
  - 5 came from the first review.
  - 14 came from full passes on the retro command boundary after corrections.
  - No findings remain open.

## Review findings

**Date:** 2026-12-13
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    19 |
| Open / Not implemented |     0 |
