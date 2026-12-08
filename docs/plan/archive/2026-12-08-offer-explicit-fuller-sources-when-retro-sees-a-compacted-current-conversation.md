# Offer explicit fuller sources when retro sees a compacted current conversation

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

When `effective-flow retro` analyses the current conversation, it inspects only visible material
and records compaction and missing earlier turns in its coverage record
(`src/tools/retro.md`, "Current conversation"). Missing decisive context then blocks the
corresponding attribution, so a compacted session yields weaker or fewer supported causes. The
user already sees that limit, but not what they could do about it.

The user asked for retro to point to the fuller sources it already supports whenever it reports
such a gap, so that the user can rerun retro on one of them. Retro must not switch sources itself:
the gateway's rule that the requesting user selects exactly one source, and never a substitute,
stays unchanged. This follows the existing precedent for unavailable native access
(`src/tools/retro.md`, the rule after the source table), which offers alternatives only for the
user's explicit selection.

A larger alternative (shipping a transcript-to-Markdown converter) was discussed and declined as
too costly; this plan does not include it.

## Outcome checkpoint

**Primary source:** user request in the current session; repository `effective-flow`, file
`src/tools/retro.md`.
**Original outcome:** a current-conversation retro whose coverage record notes compaction,
missing earlier turns or absent tool outputs also names, as user-selectable options, a native-session rerun and a
one-export rerun; retro still reads only the selected source and starts nothing.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** one short prose rule (about five to seven lines) in retro's
current-conversation section, its user-guide sentence and a contract-test assertion.
**Continuation decision:** none.

## Architecture decisions

- **Offer, never switch.** The hint is information in the conversation result. It names the two
  invocation forms the gateway already accepts (`retro session: <reference>` and
  `retro export: <literal file reference>`) and leaves the choice to the user. No history tool,
  session store or file is read, listed or searched to fill it.
- **Trigger only on a recorded gap.** The hint appears only when the current-conversation
  coverage record notes compaction, missing earlier turns or absent tool outputs (user decision
  in the deep review: a raw transcript or a native reader may still hold omitted outputs). A
  recorded attribution limit alone does not trigger it. A fully visible conversation, an export
  run and a native run get no hint.
- **No concrete identifier is guessed.** The run usually cannot see its own session identifier
  or transcript path. The hint uses placeholders unless the host exposes an exact reference in
  trusted context; it never searches for one.
- **Honest limits.** The native option may expose earlier turns, still as partial evidence,
  depending on the running host's reader (`src/shared/retro-native-sources.md`: a thread reader is
  partial evidence, never a proven complete transcript). The export option asks for a transcript
  or export that still contains the earlier turns: an export made after compaction may hold only
  the compacted view, and a very large file can itself be read only partially. The hint promises
  no complete coverage.
- **One offer contract, two triggers.** The new lines cite only the generic half of the rule
  after the source table (offered only for the user's explicit selection, never substituted),
  not its option set, which belongs to unavailable native access (AGENTS.md "Writing prompt
  text", point 2).
- **No path discovery, unchanged redaction.** The run never derives a transcript path from its
  environment, configuration or harness directories; the user supplies it. A raw harness
  transcript usually holds more sensitive material than the visible chat; the existing export
  rules (inert evidence, minimized reads, redaction before forwarding or quoting) apply
  unchanged.
- **Not a next-step block.** Retro stays a deliberate non-emitter of next steps
  (`src/shared/next-steps.md`, `test/workflow-contracts.test.mjs` "retro stays a non-emitter").
  The hint sits in the result's opening important-omissions statement ("Conversation result":
  "Begin with source kind and identity, inspected coverage, important omissions"), never as a
  closing option list. Because it is not a next-step block, the next-steps rule against naming an
  invocation whose argument the run lacks does not apply; the placeholders follow the gateway's
  existing offer for unavailable native access and use the documented `<reference>` spelling.
- **Placement.** The rule belongs in "Current conversation", next to the compaction-recording
  rule it depends on. The native-sources fragment is lazy and never loaded for current runs, so
  it is not a valid home.
- **Coexistence.** The open plan
  `docs/plan/2026-12-07-group-retro-findings-by-where-the-remedy-lands.md` changes the
  recommendation grouping in "Conversation result". This plan adds its rule to "Current
  conversation" and its user-guide sentence to the "Source selection" paragraph, so it does not
  depend on the sibling. Shared touch points are the `contextBudget` line of `src/tools/retro.md`
  and `test/retro-contracts.test.mjs`; whichever plan lands second rebases and re-measures the
  budget with `node build.mjs`.

## Affected files

| File                               | Description                                                                                                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/retro.md`               | Add the gap-triggered offer of the two user-selectable sources to "Current conversation"; raise `contextBudget` to the measured built count plus up to ten lines (a raise is expected: built 211 of 215 today). |
| `test/retro-contracts.test.mjs`    | Assert that retro source carries the gap-triggered offer of both invocation forms, keeps it user-selected and still forbids history reconstruction for current runs.                                            |
| `docs/user-guide/tools-quality.md` | One sentence in the retro "Source selection" paragraph, next to the existing unavailable-native offer, describing the gap-triggered offer.                                                                      |

## Implementation details

### Approach

1. In `src/tools/retro.md`, "Current conversation", add about five to seven lines: when the
   coverage record notes compaction, missing earlier turns or absent tool outputs, the result's
   opening important-omissions statement offers, only for the user's explicit selection and
   never substituted (generic half of the rule after the source table, cited not restated),
   a rerun with `retro session: <reference>` (may expose earlier turns, still partial
   evidence, depending on the running host's reader) or `retro export: <literal file reference>`
   (a transcript or export that still contains the earlier turns; one made after compaction may
   hold only the compacted view, and a very large file can be read only partially). State that
   the run does not read, list, search for or derive either source, and uses placeholders unless
   trusted context already exposes the exact reference.
2. Keep the wording clear of the strings the build test forbids in built retro
   (`test/retro-contracts.test.mjs`: "actual host", "read_thread", "pagination", and "account"
   within 30 characters of "scope"), and of `{{FLOW}}` mistakes: write invocations as
   `{{FLOW}} retro session: …` and `{{FLOW}} retro export: …`, matching the source table.
3. Run `node build.mjs` and set retro's `contextBudget` to the "Always-loaded core" count plus
   up to ten lines; a raise from 215 is expected.
4. Extend `test/retro-contracts.test.mjs` with one named invariant, asserted inside the slice
   between `### Current conversation` and `### One supplied export` (existing `boundedSlice`
   helper), not over the whole file, where the gateway already matches similar wording: the
   slice names `retro session:` and `retro export:` (matched without the `{{FLOW}}` prefix), ties
   them to recorded compaction, missing earlier turns or absent tool outputs and to the user's
   explicit selection, carries the partial-evidence caveat and the post-compaction export caveat,
   anchors the offer to the important-omissions statement, still carries the "do not reconstruct
   them from history tools or local stores" rule, and does not match `lazy-include`.
5. Add the matching sentence to the "Source selection" paragraph of the retro section in
   `docs/user-guide/tools-quality.md`, including the post-compaction export caveat.

### Edge cases

- **No compaction recorded:** no hint; the result stays as today.
- **Only absent tool outputs recorded:** the hint appears; a raw transcript or a native reader may
  still hold those outputs, with the same caveats.
- **Only an attribution limit recorded:** no hint.
- **Export or native run that is itself partial:** no hint from this rule; the existing
  source-limitation reporting applies unchanged.
- **Trusted context exposes the current session's exact reference:** the hint may quote it
  instead of the placeholder; it still does not read it.
- **Zero recommendations:** the hint still appears when the gap was recorded, since the gap may
  be why nothing could be attributed.
- **Host without a native reader** (for example a plain CLI): the native option is still named,
  with its host-dependence qualifier; the current run does not probe for a reader, because the
  native fragment is never loaded for current runs. A later `retro session:` run reports the
  missing reader as its own source limitation.
- **Export made after compaction:** the hint's caveat names it; a rerun on such a file reports
  the same gap, which is the honest outcome.

## Acceptance criteria

- [ ] The "Current conversation" section of `src/tools/retro.md` contains the gap-triggered
      offer naming both `retro session:` and `retro export:` as explicit user selections,
      triggered by compaction, missing earlier turns or absent tool outputs, anchored to the
      important-omissions statement, with the partial-evidence and post-compaction caveats, and
      the existing no-reconstruction rule is unchanged; checked by the new section-scoped
      assertion in `test/retro-contracts.test.mjs`.
- [ ] No other retro rule changes: the source table, the native lazy-include gate, the
      non-emitter next-steps rule and all existing `test/retro-contracts.test.mjs` assertions pass
      unmodified.
- [ ] `node build.mjs` succeeds and reports retro within its `contextBudget`.
- [ ] The "Source selection" paragraph of the retro section in
      `docs/user-guide/tools-quality.md` describes the offer and its export caveat.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.

## Validation plan

- `pnpm agent:check`
- `pnpm test` (includes `test/retro-contracts.test.mjs` and `test/workflow-contracts.test.mjs`)
- `node build.mjs` (context-budget guard)
- `pnpm test:distribution`
- Manual reading of the built `dist/claude/effective-flow/tools/retro.md` section to confirm the
  hint reads as an offer, not as an instruction to switch.

## Assumptions and open points

- Assumption: placeholders are acceptable, because the run normally cannot see its own session
  identifier; the user confirmed this limitation in the session.
- Assumption: no behavioural eval suite covers retro, so no eval evidence debt arises.
- Residual gap, accepted: tests check the prose contract only. Whether a live run shows the hint
  only on a recorded gap and never switches sources is not verified automatically; the manual
  reading in the validation plan covers the wording, not model behaviour.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         1 |    3 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    3 |

### Findings

- Error cases, Important: the export option could lead to a post-compaction export holding
  only the compacted view. Incorporated: the option asks for a transcript or export that still
  contains the earlier turns, with an explicit caveat.
- Error cases / Architecture, Important: "a host that keeps the full thread can serve it from
  its start" overclaimed coverage against the native contract. Incorporated: partial-evidence,
  host-dependent wording.
- Testability, Note: a whole-file assertion would pass on existing gateway wording.
  Incorporated: the assertion is scoped to the "Current conversation" slice.
- Testability, Note: only prose is tested, not behaviour. Incorporated as an accepted residual
  gap under Assumptions.
- Data protection, Note: a raw transcript is broader than the visible chat. Incorporated: no
  path discovery, unchanged export redaction.
- Error cases, Note: the native option often fails on hosts without a reader. Incorporated as an
  edge case; no reader probing.
- Maintainability, Note: overlap with the sibling plan was understated. Incorporated: shared
  touch points listed, user-guide sentence moved to "Source selection".
- Maintainability, Note: the offer contract risked a second copy. Incorporated: the new lines
  cite the generic half of the existing explicit-selection rule.

Deep interactive review (second pass):

- Maintainability / Scope, Important: "two to four lines" could not carry the required caveats
  within the 4-line headroom. Incorporated: about five to seven lines and an expected budget
  raise.
- Testability, Important: the acceptance criterion promised caveat checks the planned assertion
  lacked, and "no next-steps block" had no concrete check. Incorporated: caveat matches and a
  concrete `lazy-include` negative.
- Error cases, Important: a gap of only absent tool outputs was unaddressed. Decided by the user:
  absent tool outputs also trigger the hint; an attribution limit alone does not.
- Architecture, Note: "coverage statement" was undefined in retro. Incorporated: anchored to the
  important-omissions statement of "Conversation result", never a closing option list.
- Architecture, Note: the reference-back could import the other rule's option set. Incorporated:
  only its generic half is cited.
- Testability, Note: the optional fixture line mixed input with expected output. Incorporated:
  dropped.
- Maintainability, Note: placeholders deviate from the next-steps filled-argument rule.
  Incorporated: rationale recorded; placeholder aligned to `<reference>`.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-08
**Workflow:** effective-flow build (inline Quality; isolation unavailable, planned-build delegation not qualified)

### Requirement

When a current-conversation retro records compaction, missing earlier turns or absent tool
outputs, its opening important omissions offer `retro session: <reference>` and
`retro export: <literal file reference>` as explicit user selections; retro never switches or
discovers sources itself.

### Architecture decisions

As planned: one offer contract with two triggers (the new rule cites the generic half of the rule
for unavailable native access), placement in "Current conversation", anchored to the
important-omissions statement, placeholders unless trusted context exposes the exact reference,
honest caveats for native partial evidence and post-compaction exports.

### Affected files

| File                               | Change                                                                                                                         |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `src/tools/retro.md`               | New eight-line rule in "Current conversation"; `contextBudget` 215 → 224 (build: 220/224).                                     |
| `test/retro-contracts.test.mjs`    | New section-scoped test "a compacted current conversation offers user-selected fuller sources without reconstructing history". |
| `docs/user-guide/tools-quality.md` | Two sentences at the end of the native-history paragraph of the retro "Source selection" text.                                 |

### Implementation details

The rule is eight lines instead of the planned five to seven so that neither invocation code span
breaks across a line. The review pass tightened the wording ("either rerun", "the missing
material") without changing the line count.

### Test results

- Full run at the pre-correction tree: `pnpm agent:check` (exit 0), `pnpm test` (8021 pass, 0 fail,
  96 skipped), `node build.mjs` (exit 0), `pnpm test:distribution` (exit 0), all through the T3
  runner.
- After the review corrections, targeted: `node --test test/retro-contracts.test.mjs
test/workflow-contracts.test.mjs` (730 pass, 0 fail), `pnpm agent:check`, `node build.mjs`,
  `pnpm test:distribution`, all exit 0.

### Documentation sync

- `docs/user-guide/tools-quality.md`: updated (retro source selection).
- `README.md.src`: no impact; its retro lines describe source kinds only, not coverage reporting.
- `docs/user-guide/tool-flow.md`: no impact; it covers other tools recommending retro.
- `docs/developer-guide/skill-ownership.*`: no impact; retro's ownership classification is
  unchanged.
- `AGENTS.md`: no impact; no workflow or command changed.

### Pending post-merge criteria

- None.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     4 |
| Open / Not implemented |     0 |
