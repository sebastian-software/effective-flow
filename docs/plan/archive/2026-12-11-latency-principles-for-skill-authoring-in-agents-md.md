# Latency principles for skill authoring in AGENTS.md

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/build-system.md

## Requirement

`AGENTS.md` "Writing prompt text" already states that length is paid on every run, and the `contextBudget` guard enforces this. Nothing comparable exists for latency.

The session analysis of 2026-12-11 covered ten days of real runs and found:

- About 5 s per model round trip. Time to first token rose by only about 0.15 s per additional 100k context tokens.
- About 5,600 separate helper calls, costing about 8 h of model time on flow control.
- About 28 h of worker check runs, including 14 kills at the foreground limit.
- About 6 h of improvised polling loops.

None of these patterns is named as a cost in the authoring guidance. A future source change can slow runs down again without anyone noticing.

The goal is a short set of latency principles where every contributor and agent reads them, with the mechanics and measurements kept in the developer guide. The user decided against a new counting guard. The principles are enforced where the mechanisms live: in the guards and contract tests of the four sibling plans of 2026-12-11. The new principles become AGENTS.md points 6–9 at fixed slots. Gate-thread size is mainly a cost topic, not a latency one, so it is documented only in `build-system.md`.

## Outcome checkpoint

**Primary source:** user request in the session analysis of 2026-12-11 (effective-flow repository, `develop`)
**Original outcome:** latency principles in AGENTS.md and their mechanics in build-system.md, each backed by the guard of its owning plan
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** AGENTS.md points 6–9 at fixed slots, mechanics and status list in `build-system.md`, enforcement by the sibling plans' guards, measurement via `retro` session timing (Claude Code)
**Continuation decision:** user decisions of 2026-12-11: principles plus documentation without a counting guard; fixed points 6–9; gate-thread size only in build-system.md

## Architecture decisions

- **AGENTS.md gets principles, build-system.md gets mechanics.** Every AGENTS.md line is paid in every session.
- **Fixed slots.** Each principle has a fixed point number in plan order. Its bold name is the stable ID across plans. The PR that lands a principle inserts it at its slot, whatever order the plans land in. 6. **Round trips:** Each model round trip costs about 5 s, so a step's reads go through one composite helper operation. Lands with increment 1 of the composite-operations plan. 7. **Run-constant values:** Select once per spawn wave and use the result verbatim; never re-derive from memory. Lands with increment 3 of the composite-operations plan. 8. **Waiting:** Every wait names its `src/shared/waiting.md` form; foreground waits stay below the foreground limit, and delegated orchestrators start no background commands. Lands with increment 2 of the polling plan. 9. **Check runs:** Whole-suite checks in `build` and `fix` follow their full-suite budget; a whole-suite command expected to outlast the foreground limit defers to the top-level orchestrator (`top-level-gate-run`). Lands with the check-runs plan.
- **Scope sentence.** The first landing PR rewrites `AGENTS.md:80` to "Points 1–4 and 6–9 govern prompt text under `src/` and this file; point 5 governs `test/*.test.mjs`."
- **Gate-thread size** is not an AGENTS.md principle. It is documented in `build-system.md` as a context-cost note under point 1. The split plan writes it.
- **Measurement.** `src/scripts/session-timing-core.mjs` reads Claude Code sessions only (`:1-2`) and has no class for helper calls (`:206-235`), which count as `other-shell`. The guide names the comparable metrics: model-request count and time, `sleep/wait`, and `pnpm test`, build and format/lint time. It records aggregates only, with no repository names, paths or session IDs.

## Affected files

| File                                   | Description                                                                                                                                                                                                                                             |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/developer-guide/build-system.md` | extend "Writing prompt text" (`:2119-2150`) in place: measured aggregate costs, a status list of points 6–9 (pending with owning plan / active with fragment and guard), the gate-thread cost note, the AGENTS.md byte baseline and the `retro` metrics |
| `AGENTS.md`                            | only principles whose owning plans have already landed, plus the scope sentence on first landing                                                                                                                                                        |

## Implementation details

### Approach

1. **Delivery order.** This plan lands before any sibling's landing PR. If a sibling lands first, that PR creates the status entry in `build-system.md` instead.
2. **Extend the existing section** "Writing prompt text" in `build-system.md` in place, without replacing it and without a new slug. AGENTS.md is an explicitly named existing file for the docs workflow. Write the status list with each pending entry naming only its owning plan. A principle's fragment and guard are added when it becomes active. Record the current AGENTS.md byte size as the baseline.
3. **Principle lines** go into AGENTS.md through the sibling PRs at their fixed slots. This plan's PR adds only the principles whose plans have already landed.
4. **Byte check** in every landing PR: `wc -c AGENTS.md` must not exceed the recorded baseline plus 800 bytes.

### Edge cases

- **A sibling plan is abandoned.** Its principle stays pending and never reaches AGENTS.md. A later review removes it or reassigns it, and the slot stays reserved or the following points are renumbered once.
- **The implemented mechanism differs from the principle's wording.** The mechanism wins, and the principle is reworded in its landing PR.

## Acceptance criteria

- [ ] `build-system.md` "Writing prompt text" documents the measured aggregate costs, the status list of points 6–9, the gate-thread cost note slot, the AGENTS.md byte baseline and the comparable `retro` metrics (Claude Code only).
- [ ] AGENTS.md contains exactly the principles whose owning plans have landed, at their fixed slots, with the correct scope sentence.
- [ ] No AGENTS.md principle points at a file that does not exist on its branch. This is checked in each landing PR's review.
- [ ] Verified present: each of the four sibling plans carries the criterion that adds its principle in its landing PR, or the cost note for the split plan.
- [ ] `pnpm agent:check` passes.
- [ ] Completion: this plan is Implemented when its PR merges. Activating each principle belongs to that sibling plan's criterion.

## Validation plan

- `pnpm agent:check` for formatting.
- `wc -c AGENTS.md` against the recorded baseline.
- Link check in review.

## Assumptions and open points

- Enforcement is left to the sibling plans' guards, as the user decided.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         3 |    2 |
| Maintainability |        0 |         1 |    2 |

### Findings

- Round 1: decided by the user, principles plus docs without a counting guard. Principles land with their owning plans; wording and data protection corrected.
- Round 2: "four" sibling plans; byte measurement with `wc -c`; handover criterion verified.
- Deep review, Important: numbering collided with the existing points 1–5. Decided by the user: fixed points 6–9.
- Deep review, Important: principle 5 is about cost, not latency. Decided by the user: documented only in build-system.md.
- Deep review, Important: the cumulative byte cap had no baseline (baseline added); pending entries required guards that do not exist yet (they now name the plan only); principle 4 could be read as allowing background awaits (reworded to the top-level orchestrator); completion was undefined (defined). All incorporated.
- Deep review, Notes: in-place extension for the docs workflow; principle 1 measured per round trip; `retro` metrics limited to Claude Code; line reference corrected.

## Open points

- No open points.

## Test results

- `pnpm agent:check` (runner environment `effective-flow-node24-catalog-d03e`): exit 0.
- `wc -c AGENTS.md`: 19217, equal to the recorded baseline; `git diff --quiet origin/develop -- AGENTS.md`: exit 0 (unchanged).
- Link and reference check of the new "Latency" part: `src/scripts/session-timing-core.mjs` exists; the metric names `model`, `sleep/wait`, `pnpm test`, `build`, `format/lint` and `other-shell` match its `SEGMENT_CATEGORIES`, `COMMAND_CLASSES` and `OTHER_SHELL_CLASS`; the four sibling plan names are code text, not links.
- Verified present: the four sibling plans carry their handover criterion (composite operations: principles 6 and 7; polling: principle 8; check runs: principle 9; split: gate-thread cost note in `build-system.md`).
- `pnpm test` and the build were not run: the change touches no source under `src/`.

## Review findings

- No findings. `AGENTS.md` stays unchanged because no owning plan has landed yet; the scope sentence is rewritten by the first landing PR.
