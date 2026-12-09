# Book agent resumption waits separately from user waits in session timing

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)

## Requirement

The session timing helper (`src/scripts/session-timing-core.mjs`, shipped in 1.87.0) books every
wait that ends with a user entry as `awaitingUser`, unless the entry is a task notification or a
compaction summary. Two misbookings follow from that:

1. **Agent resumes.** When an orchestrator continues a finished subagent through a message, the
   subagent's idle time before the resume counts as waiting for the user, although no human ever
   writes into a subagent file.
2. **Companion entries.** Claude Code writes a content-free user entry with `isMeta: true` and
   `turnCompanion: true`, and no `origin`, next to some user entries. When the companion comes
   first, it closes the wait, so the marker on the real entry is never consulted. In subagent
   rows companions precede `peer` resumes at the same millisecond. Across this project's 91 main
   session files, 11 task notifications in 10 sessions are preceded by a companion within 1.5 s,
   which books those waits as `awaitingUser` instead of `awaitingAsync`. In the reference session
   below, main-row companions only follow human prompts, so the skip changes no number there.

Observed on 2026-12-09 with the helper on this repository's own build session
(`4ba969a2-dbd5-408b-96c1-f42f5383ad2e`): four subagent rows reported `awaitingUser` (1664 s,
2548 s, 9.285 s and 5.76 s for agents `a66766e371626fcd4`, `a83c8dfdb687240e5`,
`a37907cc6e3e95ca0` and `a04a1b9be67fd23cf`). Every one of those spans ends with an
agent-originated user entry (`origin.kind` `coordinator` or `peer`), and no subagent in that
session calls `AskUserQuestion` or `ExitPlanMode`. Because `activeSeconds` subtracts only `awaitingUser`, the
misbookings also distort both shares of the affected rows, and `retro` reads agent idle time as
user latency.

Goal: book an agent-to-agent resume wait as its own segment, `awaitingAgent`, let companion
entries never close a wait, keep `awaitingUser` for genuine human waits, and record the
verification of the previous plan's pending post-merge criterion.

Bugfix, because the helper's documented meaning of `awaitingUser` ("waiting for the user") is
violated for these spans; the new segment is the smallest correct representation, not new
product scope.

## Outcome checkpoint

**Primary source:** User request in this planning run, following the 1.87.0 acceptance measurement of this session.
**Original outcome:** In every timing row, `awaitingUser` covers only human waits, and agent resume waits appear separately and outside active time.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only.
**Continuation decision:** None.

## Architecture decisions

- **New segment `awaitingAgent`** (user decision). It means waiting for another agent to resume
  this session after its turn ended. Like `awaitingUser`, it is excluded from active time: the
  session does no work then. Booking it as `awaitingAsync` would count idle time as active, and
  booking it as `gap` would hide a known cause.
- **Signal: origin marker plus subagent rule** (user decision). A wait closes as `awaitingAgent`
  when the closing user entry's `origin.kind` is `coordinator` or `peer`, in any row. In a
  subagent row (`state.agentId !== null`), every other non-tool-result user entry after a turn end
  also closes as `awaitingAgent`, because no human writes into a subagent file. Task notifications
  keep precedence (`awaitingAsync`), and a compaction summary still leaves a gap.
- **Companion entries are inert** (user decision: in scope). A user entry with
  `turnCompanion === true` and no `tool_result` block changes no timing state; the next user entry
  classifies the wait. This corrects main-row task-notification waits that a companion preceded,
  which is intended.
- **Subagent rule rests on host behaviour.** It assumes no human writes directly into a subagent
  file; the developer guide states this as the reason for the rule.
- **Content-free reading.** The helper reads only the string value of `origin.kind` and the
  boolean `turnCompanion`. A `peer` origin also carries a message body; the helper never reads,
  copies or returns it. The fragment's content-free contract names every structural marker read.
- **`AskUserQuestion` and `ExitPlanMode` stay `awaitingUser`**, also in a subagent row. They are
  explicit waits on the human through the host, not a resume.
- **The contract stays in its owner.** `src/shared/retro-session-timing.md` remains the single
  owner of the segment meanings, the read markers and the presentation columns; guides only
  summarize.

## Affected files

| File                                                                                           | Description                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/session-timing-core.mjs`                                                          | Add `awaitingAgent` after `awaitingUser` to `SEGMENT_CATEGORIES`, `PRECEDENCE` and the `busy` map; skip companion entries and classify agent resumes in `onUser` of `createTimeline`; subtract it in `summarize` for `activeSeconds`.                                                           |
| `test/session-timing.test.mjs`                                                                 | Extend the marker matrix, add companion and subagent-row cases, update `assertRowInvariants` and every assertion on the full `segments`/`busy` shape.                                                                                                                                           |
| `test/fixtures/session-timing/subagent-ok.jsonl`                                               | Add a companion entry followed by a resume entry with `origin.kind: "peer"` and a canary body after a turn end; update the numbers that depend on it.                                                                                                                                           |
| `test/retro-contracts.test.mjs`                                                                | Update the content-free assertion (today matching "reads only timestamps, entry types and tool names, plus a shell command's numeric timeout") to the extended sentence; keep its invariant comment.                                                                                            |
| `src/shared/retro-session-timing.md`                                                           | "Content-free contract": extend the "reads only" sentence with the structural markers read. "Read the rows": define `awaitingAgent`, update the precedence list and the `activeSeconds` formula. "Hand off and present": show awaiting-agent time beside awaiting-user time outside the shares. |
| `docs/developer-guide/session-retrospectives.md`                                               | "Session timing helper", **Rows** bullet: add the segment, its signal, the companion rule and the active-time rule.                                                                                                                                                                             |
| `docs/user-guide/tools-quality.md`                                                             | "Timing evidence" paragraph: mention that resume waits of subagents are shown separately.                                                                                                                                                                                                       |
| `docs/plan/archive/2026-12-08-attribute-model-time-and-tool-time-in-session-retrospectives.md` | Tick the post-merge criterion in `## Acceptance criteria` and under `## Build completion`, with the verification note below.                                                                                                                                                                    |

## Implementation details

### Approach

1. **Core categories.** In `src/scripts/session-timing-core.mjs`, add `awaitingAgent` directly
   after `awaitingUser` in both `SEGMENT_CATEGORIES` and `PRECEDENCE`, so the comment that calls
   `SEGMENT_CATEGORIES` precedence-ordered stays true, and add it to the `busy` map in
   `summarize`.
2. **Classifier.** Add a helper next to `isTaskNotification`, for example `isAgentResume(entry)`,
   that is true when `entry.origin` is an object whose `kind` is the string `coordinator` or
   `peer`. It reads no other key of `origin`.
3. **Companion skip.** The first statement of `onUser` returns for an entry with
   `turnCompanion === true` that carries no `tool_result` block. A companion changes no request
   close (`state.request.closedAt`), pending call, turn end, completed-response fallback, anchor
   (`state.anchor`) or compaction count; only the wall bounds and the identity check, which run
   before `onUser`, apply to it. Returning later in `onUser` is wrong: the companion would already
   have closed the request and moved the anchor, so a wait after a response without a terminal
   stop reason would become `gap`, and inferred request starts would shift.
4. **Wait closure.** In the same branch (today ending with
   `push('awaitingUser', state.turnEndedAt, ms)`), keep the order compaction summary → task
   notification, then close as `awaitingAgent` when `isAgentResume(entry)` holds or when
   `state.agentId !== null`, else as `awaitingUser`. Use `state.agentId`, not
   `identity.agentId`, so an exported subagent file that adopts its identity (`claude-file`) is
   treated as a subagent row too.
5. **Active time.** In `summarize`, set `activeMs` to wall time minus `awaitingUser` minus
   `awaitingAgent`. `toolShare` and `modelShare` keep their formulas over the new active time.
6. **Tests.** In `test/session-timing.test.mjs`:
   - marker matrix: `origin.kind` `coordinator` and `peer` in a main row give `awaitingAgent`;
     `{kind: 'human'}` and no marker still give `awaitingUser`; `task-notification` still gives
     `awaitingAsync`;
   - companion: a companion followed by a `peer` entry in a main row gives `awaitingAgent`; a
     companion followed by a task notification gives `awaitingAsync`; a companion followed by a
     plain prompt gives `awaitingUser`; a companion that nothing follows leaves the wait open; a
     response without a terminal `stop_reason`, then a companion, then a `peer` entry gives
     `awaitingAgent` from the last assistant entry; a prompt followed by a companion at the same
     millisecond books nothing extra; a companion between a `tool_result` and the next assistant
     entry leaves the model time unchanged;
   - subagent row from the `subagent-ok.jsonl` fixture through `claude-session`: the resume after
     `end_turn` gives `awaitingAgent`; inline subagent cases whose entries carry `agentId` (so
     `claude-file` adopts it) with a pending `AskUserQuestion` and a pending `ExitPlanMode` still
     give `awaitingUser` (a two-row table);
   - `assertRowInvariants`: `activeSeconds` equals wall minus both waits;
   - the serialized result contains no part of the fixture's canary body;
   - update every existing assertion that compares the full `segments` or `busy` object.
7. **Contract and docs.** Update `src/shared/retro-session-timing.md` and the two guides as listed
   under "Affected files". The content-free contract's "reads only" sentence names, beside its
   current items, `origin.kind` (compared against fixed strings), `turnOrigin`, `isCompactSummary`
   and `turnCompanion`, and states that no other field of `origin`, `body` included, is read;
   update `test/retro-contracts.test.mjs` to assert that sentence. The developer guide gives the
   no-human-in-subagent-files assumption as the reason for the subagent rule. In the presentation rule,
   show awaiting-agent time once per row next to the awaiting-user time, outside the shares; the
   table columns stay unchanged otherwise. The fragment is lazy, so `src/tools/retro.md`'s
   `contextBudget` should not change; check the build report.
8. **Archived plan.** In
   `docs/plan/archive/2026-12-08-attribute-model-time-and-tool-time-in-session-retrospectives.md`,
   tick the criterion in `## Acceptance criteria` and append "(verified via the helper; see Build
   completion)". Under `## Build completion`, tick the criterion and replace its trailing
   "Pending." with: "Verified 2026-12-09 on 1.87.0 by running the bundled `session-timing.mjs
measure` directly on a T3 Code conversation with Claude subagents: one `main` row and 27
   subagent rows, no coverage codes. A full `retro` rendering was not observed." Leave the plan
   status and all other content unchanged; the heading `### Pending post-merge criteria` also
   stays as it is (user decision to tick in place).
9. **Real-session check (user decision: frozen copy in the runner).** Copy the main file
   `4ba969a2-dbd5-408b-96c1-f42f5383ad2e.jsonl` and its `subagents/` directory from
   `~/.claude/projects/-home-t3-projects-effective-flow/` into the gitignored
   `.effective-flow/timing-snapshot/projects/-home-t3-projects-effective-flow/` of the working
   checkout. Run the helper's `measure` with `kind: claude-session`, the session ID and project
   `-home-t3-projects-effective-flow` twice through `t3-project exec`, with `CLAUDE_CONFIG_DIR` set
   to the absolute snapshot root: once from the unchanged `origin/develop` sources (baseline) and
   once from the changed sources. Compare the two results row by row, then delete the snapshot.
   Never stage or commit the snapshot; record only the numbers in the build completion.

### Edge cases

- A resume entry in a subagent row that is also a task notification stays `awaitingAsync`.
- A `coordinator` or `peer` entry in the main row (a session continued by another agent) is
  `awaitingAgent`, not `awaitingUser`.
- A first prompt in a subagent file follows no turn end and opens no wait; nothing changes.
- A user entry with tool results never closes a wait, as today.
- A companion entry never closes a wait and changes no request or anchor state; the following
  user entry decides. A companion with no following user entry leaves the wait open at read time
  (`gap`). A companion with a `tool_result` block is handled like any tool-result entry.
- An `origin` that is not an object, or a `kind` that is not one of the two strings, falls back to
  the remaining rules (main row `awaitingUser`, subagent row `awaitingAgent`).
- A turn end without a following user entry stays open at read time (`gap`), as today.

## Acceptance criteria

- [ ] In a main row, a wait closed by a user entry with `origin.kind` `coordinator` or `peer` is booked as `awaitingAgent`; one closed by a plain prompt or `{kind: 'human'}` stays `awaitingUser`; a task notification stays `awaitingAsync` (unit tests).
- [ ] A `turnCompanion` entry without a `tool_result` block changes no timing state: after a companion, a `peer` entry gives `awaitingAgent`, a task notification gives `awaitingAsync`, a plain prompt gives `awaitingUser`, no following entry leaves the wait open, a wait after a response without a terminal stop reason still starts at the last assistant entry, and model time around a mid-turn companion is unchanged (unit tests).
- [ ] In a subagent row, a wait closed by any non-tool-result user entry that is not a task notification is `awaitingAgent`, for a native subagent file and for an exported one that adopts its identity; a pending `AskUserQuestion` and a pending `ExitPlanMode` each stay `awaitingUser` (unit tests).
- [ ] Every row carries `segments.awaitingAgent` and `busy.awaitingAgent`, and `activeSeconds` equals `wallSeconds` minus `awaitingUser` minus `awaitingAgent` (`assertRowInvariants`).
- [ ] No part of a `peer` origin's canary body appears in the serialized helper result (unit test).
- [ ] The "reads only" sentence of the content-free contract in `src/shared/retro-session-timing.md` names, beside its current items, `origin.kind` (compared against fixed strings), `turnOrigin`, `isCompactSummary` and `turnCompanion`, and states that no other `origin` field, `body` included, is read; `test/retro-contracts.test.mjs` asserts it.
- [ ] `src/shared/retro-session-timing.md`, `docs/developer-guide/session-retrospectives.md` and `docs/user-guide/tools-quality.md` describe `awaitingAgent`, its signal, the companion rule and its exclusion from active time.
- [ ] On the frozen copy of session `4ba969a2-dbd5-408b-96c1-f42f5383ad2e` (Approach step 9), for every row the new `awaitingAgent` plus the new `awaitingUser` equals the baseline `awaitingUser` within 0.01 s; every subagent row has `awaitingUser` 0; the rows of agents `a66766e371626fcd4`, `a83c8dfdb687240e5`, `a37907cc6e3e95ca0` and `a04a1b9be67fd23cf` carry their whole baseline `awaitingUser` as `awaitingAgent`; all other segments match the baseline within 0.01 s; the snapshot is deleted afterwards.
- [ ] Both occurrences of the post-merge criterion in the archived 2026-12-08 plan are ticked, with the verification note under `## Build completion` and no remaining "Pending." on that line.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- Targeted: `node --test test/session-timing.test.mjs test/retro-contracts.test.mjs` through
  `t3-project exec`.
- CI order from `AGENTS.md`: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`, all through `t3-project exec`.
- Before merge: the frozen-copy comparison of Approach step 9, baseline and changed helper, both
  through `t3-project exec`.

## Assumptions and open points

- Assumption (verified in the real files, not in host documentation): `origin.kind` values
  `coordinator` and `peer` mark agent-originated user entries, and `turnCompanion: true` marks a
  content-free companion entry. The subagent rule covers any other resume marker inside subagent
  files.
- Assumption (host behaviour, not verified): no human writes directly into a subagent file. If a
  future host allows that, such a wait would be booked as `awaitingAgent`.
- Assumption (not verified): the `t3-project` runner can read the snapshot under
  `.effective-flow/` inside the mounted worktree, which it cannot do for `~/.claude`.
- Verified by repository search during plan review: `awaitingUser` and `awaitingAsync` appear only
  in the core, its test, the timing fragment, the developer guide and plans; no agent, tool,
  contract test or eval suite reads the `segments` or `busy` key set, so the change creates no eval
  evidence debt.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    4 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         1 |    3 |

### Findings

Gap analysis and plan review on 2026-12-09 by one independent read-only delegate using `effective-delivery`. All findings are incorporated.

- **Error cases, Important:** companion entries (`turnCompanion: true`, no `origin`) close a wait before the marked entry, so the marker rule would fail in main rows and task-notification waits are already misbooked there. Incorporated after a user decision to keep it in scope: companion skip in Approach step 3, tests, edge case and acceptance criterion.
- **Data protection, Important:** the fragment's content-free contract did not name the structural markers read beside `origin.body`. Incorporated: contract update in Affected files, Approach step 7 and an acceptance criterion.
- **Maintainability, Note:** `awaitingAgent` must sit at the same position in `SEGMENT_CATEGORIES` and `PRECEDENCE`, or the precedence-order comment becomes false. Incorporated: after `awaitingUser` in both.
- **Testability, Note:** only a fixture covers a native `claude-session` subagent row, and `assertRowInvariants` hard-codes the active-time formula. Incorporated: mandatory fixture resume with a canary body; `assertRowInvariants` named.
- **Testability, Note:** the criterion on the real session covered two of four affected rows and could run before merge. Incorporated: pre-merge criterion over all four rows.
- **Scope, Note:** ticking the archived criterion while keeping "Pending." would contradict itself. Incorporated: replace "Pending." with the note and add a pointer on the acceptance-criteria line.
- **Maintainability, Note:** the no-other-consumer assumption was verified by repository search. Incorporated as a verified fact.

Deep interactive plan review on 2026-12-09 by a second independent read-only delegate using `effective-delivery`. All findings are incorporated.

- **Error cases, Important:** skipping a companion inside the wait-closing branch is too late, because `onUser` has already closed the request, used the fallback and moved the anchor. Incorporated: the skip is the first statement of `onUser`, with the inert-state rule, the reason and a no-terminal-stop-reason test.
- **Maintainability, Important:** `test/retro-contracts.test.mjs` asserts the exact "reads only" sentence, and the contract criterion could be read two ways. Incorporated: the test file is affected, and the criterion names the exact additions.
- **Testability, Important:** the real-session check ran outside the runner on a growing file and named no expected value. Incorporated after a user decision: a frozen copy under `.effective-flow/`, baseline and changed helper through `t3-project exec`, and a per-row equality criterion (Approach step 9).
- **Testability, Note:** the reference session shows no companion before a main-row task notification. Incorporated: the requirement now cites the project-wide count (11 cases in 10 sessions) and states that the reference session's numbers do not change, with tests for the observed orderings.
- **Testability, Note:** inline subagent cases only form a subagent row when their entries carry `agentId`, and `ExitPlanMode` was untested. Incorporated in Approach step 6.
- **Maintainability, Note:** the subagent rule's host assumption was unrecorded. Incorporated under Architecture decisions and Assumptions.
- **Scope, Note:** the ticked criterion stays under `### Pending post-merge criteria`. Incorporated: Approach step 8 states that the heading deliberately stays.

## Open points

- No open points.
