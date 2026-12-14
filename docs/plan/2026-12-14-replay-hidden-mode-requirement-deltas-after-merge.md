# Replay hidden-mode requirement deltas after merge

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** In hidden mode the capability specs live only on this machine, so approved requirement deltas cannot travel in the pull request. They wait in guarded local storage and are applied exactly once after a confirmed merge; a rejected pull request leaves the local specs unchanged. This plan is package 8c.

**Decisions:**

- Pending deltas and their delivery evidence (plan artifact ID, approval digest, pull request, head, delivered base) live in guarded runtime state under `.effective-flow/requirement-deltas/`.
- The merge gate replays a pull request's pending deltas once after its own successful merge, verified against the proven delivered base.
- A merge that bypassed the merge gate stays pending; the next merge-gate run for that repository or `cleanup` reports it with a repair path and replays it after confirming the merge on the forge.
- A closed, unmerged pull request discards its pending deltas.
- A delta that no longer fits the local specs after the merge is never forced in: it stays pending, is reported with a repair path and needs a new plan delta.
- Delta IDs and spec text never reach published pull-request text, appendices or commit messages.

**Non-goals:**

- No delta format, approval binding or standard-mode apply (8a).
- No merge-time recheck or route qualification (8b).
- No automatic replay at every tool start.

**Risks:**

- A replay that runs twice would corrupt the local specs; the pending record's key makes replay idempotent.
- Merges outside the merge gate leave deltas pending until someone runs the gate or `cleanup`; both report them.
- Local storage can be lost with the machine; the plan file still holds the approved deltas for a manual repair.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is the hidden-mode part of work package 8 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. The 2026-12-14 plan review split package 8 into 8a ([delta format and apply](2026-12-08-enforce-approved-requirement-deltas-through-merge.md)), 8b ([merge-time recheck](2026-12-14-recheck-approved-requirement-deltas-at-merge.md)) and 8c (this plan) and fixed the decisions above. Use the feature workflow because this adds public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, split out of package 8 on 2026-12-14. Prerequisite packages: [8a](2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [8b](2026-12-14-recheck-approved-requirement-deltas-at-merge.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Today hidden-mode archival runs after the push and closes with `pull-request` (`src/shared/autopilot-hidden-mode.md`, "Deferred archival"); no mechanism confirms a merge. The merge gate, which owns the merge, becomes that confirmation.
- Pending records use the runtime-state guard and write primitives of `runtime-state-guard.mjs`; no new storage mechanism.
- Apply reuses 8a's `requirement-deltas apply` and `verify` against the hidden spec set.
- The contract extends 8a's `src/shared/requirement-deltas.md`; merge gate and cleanup carry only lazy pointers.

## Affected files

| File                                                                 | Description                                                                    |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/scripts/requirement-deltas-core.mjs`, `requirement-deltas.mjs`  | `pending-record`, `pending-list`, `replay`, `discard` with an idempotency key. |
| `src/shared/autopilot-hidden-mode.md`, `src/shared/plan-archival.md` | Record pending deltas at hidden-mode delivery instead of applying them.        |
| `src/shared/merge-gate-delegated-run.md`                             | Replay after the gate's own merge; report pending deltas of bypassed merges.   |
| `src/tools/cleanup.md`                                               | Report and reconcile pending deltas: replay merged, discard closed.            |
| `src/shared/requirement-deltas.md`                                   | Hidden-mode section: storage, replay, discard, no-trace rule.                  |
| `test/requirement-deltas-core.test.mjs`                              | Pending lifecycle, idempotent replay, stale-after-merge, discard.              |

## Implementation details

### Approach

1. **Record.** At hidden-mode delivery, 8a's apply step writes a pending record instead of touching the hidden specs: key `<artifactId>@<digest>`, the delta payload, pull request number, head and delivered base.
2. **Replay after merge.** After the merge gate's merge, it confirms the merge commit and the delivered base, runs 8a's precheck against the local hidden spec set and applies. Success deletes the record; a second replay of the same key is a no-op.
3. **Bypassed merges.** The merge gate start and `cleanup` list pending records, read each pull request's state on the forge, replay merged ones as in step 2 and discard closed, unmerged ones.
4. **Stale after merge.** A precheck failure keeps the record, reports the code and the repair path ("write a new plan delta against the current local specs") and never applies partially.
5. **No trace.** Hidden-mode publication text carries no delta ID, requirement name or spec text.

### Edge cases

- The merge gate merged but the local replay failed midway: apply is all-or-nothing per record; the record stays and the next run retries.
- Two pending records touch the same ID: they replay in merge order; the later one's precheck decides.
- The pull request was merged by squash: the delivered base comes from the merge result the forge reports.
- No forge access at `cleanup`: records stay pending and are reported as unverified.

### Dependencies and handoff

- Prerequisite packages: [8a](2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [8b](2026-12-14-recheck-approved-requirement-deltas-at-merge.md)
- Verify on the integration target before starting: 8a's `apply`/`verify` on the hidden spec set and 8b's merge condition; the hidden-mode "Deferred archival" flow.

## Acceptance criteria

- [ ] A hidden-mode delivery writes one pending record and leaves the hidden specs unchanged (`test/requirement-deltas-core.test.mjs`).
- [ ] Replay after a confirmed merge applies the deltas and deletes the record; a second replay of the same key changes nothing.
- [ ] A closed, unmerged pull request discards its record and leaves the local specs unchanged.
- [ ] A merge that bypassed the merge gate is reported by the next gate run and by `cleanup`, and replayed after the merge is confirmed.
- [ ] A delta that turned stale after the merge stays pending with its code and repair path; nothing is applied.
- [ ] No delta ID, requirement name or spec text appears in hidden-mode pull-request text (test on the publication payload).

## Validation plan

- Unit tests for the pending lifecycle with temporary Git history and a stub forge state: merged, closed, unknown, retried.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change.
- Before the PR merges, run a hidden-mode delivery and merge gate end to end with a build of the PR head on a forge test repository, then a rejected pull request, and record the result on the PR.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.

## Plan review

**Result:** Approved

### Summary

Split out of package 8's plan review on 2026-12-14, which judged this scope and fixed its decisions. No separate deep review of this file yet.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Error cases · Important.** Hidden mode had no merge confirmation, trigger, storage or idempotency key. Decided: the merge gate replays after its own merge; bypassed merges are reported and reconciled (Approach 1–4).
- **Data protection · Important.** The no-trace rule did not cover delta IDs and spec text. Incorporated (Approach 5).

## Open points

- No open points.
