# Recover orphaned pilot gate observations without discarding the generation

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

A model-tiering pilot gate observation that its merge-gate run never finalizes stays open
forever. While any observation is open, `busyCause` is `open-observations`: `activate` reports
`not-ready`, and `aggregate` and `assertEvidenceHealthy` fail with `INCOMPLETE_EVIDENCE`. The only
exit today is `begin-review` followed by `discard-generation`, which throws away every baseline
record and finalized observation.

The diagnosis report
`.effective-flow/investigation/investigation-2026-12-04-verwaiste-gate-beobachtungen-blockieren-die-pilot-aktivierung.md`
shows this blocked a real baseline generation. It held 29 open observations: 27 permanent orphans
from releases up to 1.81, one orphan from 1.85 (a gate run whose PR was merged manually), and one
live suspension. A further orphan source remains: `SUSPENDED deferred-gate` (#887) is specified
ambiguously and can leave an observation open with no handle in the wisdom file.

Goal:

1. The helper can list open gate observations and remove a proven orphan without discarding the
   generation.
2. `effective-flow cleanup` offers that removal with explicit confirmation, and points
   still-referenced observations to their suspended merge-gate session.
3. A `SUSPENDED deferred-gate` keeps and restores its observation exactly like
   `SUSPENDED host-pr-watch`.

Classified as Feature: a new helper capability, a new cleanup class and a specified suspension
behavior.

User decisions (2026-12-04):

- **Outcome:** a removed orphan leaves the evidence entirely (reservation and handle deleted,
  ordinal kept as a gap). It is not recorded as `failed`, and no new outcome is introduced.
- **Proof:** age over 24 hours, plus no wisdom file referencing the `observationId`, plus the
  user's confirmation.
- **Referenced observations:** an observation a wisdom file still names is resolved through its
  merge-gate session (stop or resume), never removed by cleanup.
- **Scope:** the deferred-gate ambiguity is settled in this same change.

## Outcome checkpoint

**Primary source:** investigation report above; user request in this session (2026-12-04)
**Original outcome:** an orphaned gate observation can be closed without discarding the
generation, so a baseline generation whose minima are met becomes activatable
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** manual removal of 27 handle-less orphans (backup under
`.effective-flow/backups/pilot-orphan-observations-20261204/`) and a regular finalization of one
orphan; this plan replaces manual intervention with a supported path
**Continuation decision:** none

## Architecture decisions

- **No protocol change.**
  - `pilot-measurement-protocol.mjs` `enums.observationOutcomes` and every other digest input
    stay unchanged, so `PILOT_MEASUREMENT_PROTOCOL_DIGEST` and version 1.3.0 stay valid and
    running generations are unaffected.
  - Neither the operation list nor the stored shapes are digest inputs.
- **Removal, not a new outcome.**
  - The orphan's reservation file and its handle file are deleted.
  - The observation ordinal stays consumed. `evidenceInventory` tolerates gaps and rejects only
    duplicates and ordinals at or above `nextObservationOrdinal`.
  - Aggregates count only observed endings, and removed orphans skew toward failed, blocked or
    manually merged endings. This survivorship limitation is documented in the developer guide,
    the user guide and the cleanup confirmation.
- **Two new helper operations in `pilot-measurement-core.mjs`:**
  - `list-observations` (read-only);
  - `abandon-observation` (write).
  - Both follow the digest-and-confirmation pattern of `list-reservations` and
    `abandon-reservation`.
- **Locks and temp files keep their existing names.**
  - `WRITE_OPERATIONS` and `LIFECYCLE_LOCK_OPERATIONS` do not change.
  - `abandon-observation` takes every lock and temp name under the existing `reconcile-record`
    name, exactly like `abandonReservation`, so every 1.3.0 helper sharing the state still accepts
    them.
  - `abandon-observation` does not run inside `guardedObservationMutation`, because a refused or
    confirmed cleanup must never persist an `evidence-gap` suspension.
- **Staleness proof without breaking anonymity.**
  - Neither records nor handles gain a time or owner field, because the 1.3.0 stored shapes are
    fixed.
  - Age is the reservation file's modification time, measured against the injected clock
    (`deps.nowMs`) and clamped to 0 for a future mtime. An open reservation is never rewritten;
    finalization replaces it.
- **Wisdom-file scan rules.**
  - The scan is generation-independent and read-only. It covers only regular files directly under
    `<RUNTIME_STATE_ROOT>/.effective-flow/` that match the exact grammar
    `.wisdom-accumulation-<SESSION_ID>.tmp.md` (as `merge-gate-delegated-run.md` defines it).
  - It does not follow links (reuse `readRegular`) and is capped at the same size limit as other
    runtime reads. Matching happens in memory against the literal `observationId`.
  - The result is only `referenced: true | false | unknown`. No file name, session id or count is
    stored or output.
  - Any unreadable, oversized or non-regular match makes every item `unknown`, so the scan fails
    closed.
- **Referenced observations resolve through their session.**
  - Cleanup reports a referenced observation as "still named by a merge-gate wisdom file". It
    points to the possibly-suspended merge-gate sessions its presence-marker class already lists,
    without linking any of them to the observation.
  - Stopping or resuming that session finalizes the observation under the existing caller rule:
    an ending that deletes a wisdom file holding a handle finalizes it first.
  - Discarding the generation stays the last resort.
- **Deferred-gate equals host-pr-watch for observations.**
  - On every host that may return it, `SUSPENDED deferred-gate` finalizes nothing and writes or
    replaces the single observation handle in the wisdom file. The handle carries
    `generationId`, `observationId` and the three counters.
  - The `Deferred gate result:` re-dispatch restores it and reserves nothing. A later suspension
    of either kind replaces the handle and never appends a second one.
  - A return that finalizes after a restore removes the handle, so a later re-dispatch cannot
    restore an already finalized observation. This includes `BLOCKED-USER`.
  - "Suspended observation" in `pilot-measurement.md` is the single owning statement. The other
    sites point to it.

## Affected files

| File                                                                       | Description                                                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/scripts/pilot-measurement-core.mjs`                                   | Add `list-observations` and `abandon-observation` to `PILOT_MEASUREMENT_OPERATIONS` and the dispatch switch; implement listing, wisdom scan, proof check and removal; refresh the comments at the `busyCause` (~1969–1973), `inventory` (~3151–3155) and `list-reservations` (~4906) sites |
| `src/scripts/pilot-measurement.mjs`                                        | Accepts the two operations through the existing operation list                                                                                                                                                                                                                             |
| `src/shared/cleanup-pilot-reservations.md`                                 | Second item kind "open gate observation": inventory, dry-run rows, referenced-item guidance, confirmation, `abandon-observation` call and outcome mapping; replace the "never offered … clears only by discard" sentence                                                                   |
| `src/tools/cleanup.md`                                                     | Description, `catalogHint`, scope bullet, write-boundary list, dry run, summary and rules mention open gate observations; recompute `contextBudget`                                                                                                                                        |
| `src/shared/pilot-measurement.md`                                          | "Suspended observation" covers `SUSPENDED deferred-gate`, handle replacement and handle removal on finalization; Phase 0 resume rule names the `Deferred gate result:` re-dispatch                                                                                                         |
| `src/shared/merge-gate-delegated-run.md`                                   | Four sites: the return rules (~133–141), the identifier rule (~648–649), the wisdom-deletion exception (~657) and Phase 6 finalization (~1550–1554); plus the `pilot-measurement` lazy-include load point (~662–665) if the deferred-gate re-dispatch does not pass it                     |
| `src/shared/deferred-gate-continuation.md`                                 | One pointer that the re-dispatch restores the observation per "Suspended observation"                                                                                                                                                                                                      |
| `src/shared/setup-execution-profiles.md`                                   | Block 10: an orphaned observation is removable through `effective-flow cleanup`; discard stays the last resort                                                                                                                                                                             |
| `src/shared/setup-targeted-change.md`                                      | Only if its `begin-review`/`discard-generation` mapping wording changes                                                                                                                                                                                                                    |
| `src/shared/pilot-measurement-workflow.md`                                 | Cleanup sentences (~96–97, ~348–357) cover observations                                                                                                                                                                                                                                    |
| `test/pilot-measurement-orphans.test.mjs`                                  | Helper tests for list and abandon (see Acceptance criteria)                                                                                                                                                                                                                                |
| `test/pilot-measurement-cli.test.mjs`                                      | CLI round trip for both operations                                                                                                                                                                                                                                                         |
| `test/pilot-measurement-adoption.test.mjs`                                 | `busyCause` returns to null and `activate` succeeds after removing the last orphan                                                                                                                                                                                                         |
| `test/cleanup-pilot-reservations.test.mjs`                                 | Replace the "never offered" assertion (~90–93); assert the observation flow, referenced guidance and survivorship wording                                                                                                                                                                  |
| `test/workflow-contracts.test.mjs`                                         | Update the block-10 sentence assertion (~2562–2576); add deferred-gate handle assertions for all four delegated-run sites and "Suspended observation" (next to ~28664–28696, ~30279–30312)                                                                                                 |
| `docs/developer-guide/model-tiering-pilot-protocol.md`                     | Operation overview (~77), busy definition (~149–170), "Orphaned reservations" (~172–206), observation limitation (~251–263), caller entries (~389–398), line ~450, failure table (~577–604), survivorship note                                                                             |
| `docs/user-guide/model-tiering-pilot.md`, `docs/user-guide/tools-setup.md` | Replace "never offered" with the new cleanup behavior and the survivorship note                                                                                                                                                                                                            |
| `docs/adr/risk-aware-model-tiering-pilot-policy.md`                        | Amend the "clears only by discarding the generation" sentence (~131–138)                                                                                                                                                                                                                   |
| `docs/developer-guide/architecture.md`                                     | Same sentence near the incomplete-record exits (~1095–1099)                                                                                                                                                                                                                                |

## Implementation details

### Approach

1. **`list-observations`.**
   - Input: exactly `runtimeStateRoot`, `repositoryIdentity`, optional `generationId`. Generation
     discovery is the same as for `list-reservations`: `INVALID_STATE` for several generations, an
     empty list for an absent one, and only `protocolCurrent: true` generations.
   - The read uses the repository guard with `mutation: false`.
   - Per open reservation, the item carries:
     - `itemId`: canonical digest of kind, generation and observation id;
     - `mode`, `cohort`, `ordinal`;
     - `ageMs` and `stale` (over the existing 24-hour `RESERVATION_STALE_AFTER_MS`);
     - `referenced` (`true`, `false` or `unknown`);
     - `handle` (`present`, `consumed`, `missing` or `invalid`);
     - `eligible`: `stale && referenced === false`, with `invalid` handles never eligible;
     - `recordDigest`.
   - A malformed handle yields `invalid` for that item and does not fail the listing.
   - Output also carries `generationState`, `protocolCurrent` and `staleAfterHours: 24`. No raw
     `observationId` is needed by cleanup, which uses `itemId`.
2. **`abandon-observation`.**
   - Input: common keys plus `itemId`, `recordDigest`, `confirmation: true`.
   - Generation state must be baseline, active or suspended. A generation in review returns
     `INVALID_STATE`, because the review binding digests the inventory.
   - Under the `reconcile-record` lifecycle lock:
     - re-find the item and require an unchanged `recordDigest` (else `STALE_REVIEW`);
     - re-run both proofs: age over 24 hours and `referenced === false` (else `INVALID_STATE`).
   - Then remove the files in a fixed order:
     1. the handle file, if present: unlink with errors surfaced, never through the
        error-swallowing `removeObservationHandle`;
     2. the reservation file;
     3. `syncDirectory` on both directories.
   - Result: `{status: 'abandoned', itemId}`. A missing item returns `NOT_FOUND`. Finalized
     observations are never items.
3. **Crash safety by order.** A crash after the handle is removed leaves a reservation without a
   handle. That is the legacy shape, which the next listing shows and the next
   `abandon-observation` completes under the same proofs. No tombstone or temporary is needed.
4. **Cleanup.**
   - Extend `cleanup-pilot-reservations` with the observation kind.
   - The dry run shows age, referenced state and eligibility per item. It never shows `itemId`,
     `recordDigest`, an observation id or a wisdom file name.
   - When the scan is `unknown`, the dry run says that one unreadable wisdom file blocks every
     removal.
   - Referenced items are kept, with guidance to stop or resume the possibly-suspended merge-gate
     sessions the presence-marker class lists.
   - Only eligible items are offered, one `ask` per candidate (Abandon / Keep). The question warns
     that a run still working without a suspension cannot be ruled out, and that removal drops the
     observation from the aggregates.
   - Execution maps `NOT_FOUND`, `INVALID_STATE` and `STALE_REVIEW` to "kept". `LOCKED` is retried
     like the reservation calls.
   - The summary counts removed, referenced and kept observations.
5. **Deferred-gate.**
   - Apply the decision to "Suspended observation", the Phase 0 resume rule and the four
     delegated-run sites.
   - Verify which path the `Deferred gate result:` re-dispatch takes through the
     before-Phase-1 `pilot-measurement` load. Either state that the re-dispatch passes it, or
     widen that `when:` condition.
6. **Docs and comments.** Update every listed sentence, and add the survivorship note to the
   developer guide, the user guide and the cleanup confirmation.
7. **Budgets.** Run `node build.mjs` and set every touched tool's `contextBudget` from its
   `Always-loaded core (lines/budget)` report.

### Edge cases

- **Live T3 suspension older than 24 hours.** It is referenced, so it is never eligible. Cleanup
  points to the session.
- **Live run older than 24 hours that never suspended.** It reads as eligible. The confirmation
  warns about this, the user decides, and its later finalize returns a control-neutral
  `NOT_FOUND`.
- **Unreadable, oversized or linked wisdom file.** Every item becomes `unknown`, and nothing is
  eligible.
- **Concurrent finalize between list and abandon.** `STALE_REVIEW` keeps the item.
- **Reservation without a handle** (legacy, or after an interrupted removal). It is eligible under
  the same proofs, and only the reservation is removed.
- **Consumed handle beside an open reservation.** It is eligible, and both files are removed in the
  fixed order.
- **Invalid handle.** It is listed as `invalid` and never eligible.
- **Generation in review, or a non-current protocol.** Removal is refused, and the listing is empty
  for a non-current protocol.
- **Mtime moved by a backup restore or copy.** It can only make a file look younger, which fails
  safe.
- **Deferred-gate legs and `BLOCKED-USER`.** A repeated or mixed suspension replaces the handle. A
  finalizing return after a restore removes it.

## Acceptance criteria

- [ ] `list-observations` returns the specified item fields for every open observation of a
      protocol-current generation. Covered by tests in `test/pilot-measurement-orphans.test.mjs` and
      `test/pilot-measurement-cli.test.mjs`, which also assert:
  - no wisdom file name or path in the output;
  - `invalid` for a malformed handle without failing the listing;
  - an empty list for a non-current protocol.
- [ ] `abandon-observation` removes an eligible observation's handle and reservation, including a
      legacy reservation without a handle and one with a consumed handle. Each case has a test.
- [ ] `abandon-observation` refuses each of these cases with the named code, each covered by a
      test:
  - fresh: `INVALID_STATE`;
  - referenced: `INVALID_STATE`;
  - unknown scan (unreadable or linked wisdom file): `INVALID_STATE`;
  - review state: `INVALID_STATE`;
  - changed record: `STALE_REVIEW`;
  - unknown id: `NOT_FOUND`;
  - held lock: `LOCKED`.
- [ ] Tests set reservation mtimes with `utimes` in step with the injected clock.
- [ ] A simulated crash after handle removal leaves an inventory the helper accepts, and a second
      `abandon-observation` completes. Covered by a test.
- [ ] After the last orphan is removed, `inventory` reports `busyCause: null` and `activate`
      succeeds on a baseline whose minima are met. Covered by a test in
      `test/pilot-measurement-adoption.test.mjs`.
- [ ] `PILOT_MEASUREMENT_PROTOCOL_DIGEST` and version 1.3.0 are unchanged, and the existing digest
      constants in the test files pass without edits.
- [ ] Cleanup offers only eligible observations, with one confirmation each carrying the
      liveness and survivorship warning. It shows guidance for referenced items and never shows ids
      or file names. Asserted in `test/cleanup-pilot-reservations.test.mjs`.
- [ ] `pilot-measurement.md` and the four `merge-gate-delegated-run.md` sites state that
      `SUSPENDED deferred-gate` keeps or replaces the single handle, that its re-dispatch reserves
      nothing, and that a finalizing return removes the handle. Asserted in
      `test/workflow-contracts.test.mjs`.
- [ ] None of the listed sites still claims that an orphan clears only by discarding (core
      comments ~1973, ~3154, ~4906; `cleanup-pilot-reservations.md`; `setup-execution-profiles.md`;
      the developer guide, user guides, ADR and architecture guide named above).
  - Checked by reviewing each site.
  - `docs/plan/archive/` is excluded.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.

## Validation plan

- Run `pnpm test:preflight` in the worker environment before the suite.
- Targeted runs during implementation:
  - `node --test test/pilot-measurement-orphans.test.mjs test/pilot-measurement-cli.test.mjs test/pilot-measurement-adoption.test.mjs test/cleanup-pilot-reservations.test.mjs`;
  - the relevant `test/workflow-contracts.test.mjs` cases.
- Full CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs` (check the `contextBudget`
  report), `pnpm test:distribution`.
- `pnpm eval merge-gate verify` reports the evidence debt the merge-gate prose change creates. It
  is reported, not re-recorded, in this change.
- Manual check after release: in this repository, `list-observations` on generation
  `c-eOHFC803tS1HuzLiH0Qavz74-3RqsZ` lists only genuinely open observations, and `inventory` shows
  `busyCause: null` once they close.

## Assumptions and open points

- Assumption: the reservation file's modification time equals its creation time. Verified locally:
  birth time equals mtime on all 29 reservation files. Verified in code: no path rewrites an open
  reservation.
- Assumption: a suspension writes the `observationId` literally into the wisdom file. The
  implementer verifies the written form in "Suspended observation" and matches it exactly.
- Deliberately excluded: a `LOCKED` retry for `finalize-gate-observation` in merge-gate
  (hypothesis H4, unverified) and the missed T3 wake for PR #920. Both are separate topics.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    3 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    3 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- **Error cases, Important:** the removal order contradicted itself and was not recoverable when
  the reservation went first. Incorporated: handle first with surfaced errors, then the
  reservation, then directory sync. An interrupted removal leaves the legacy shape that the next
  run completes.
- **Architecture, Important:** the wisdom-reference proof shuts out unresumed suspensions.
  Decided by the user: such observations resolve through their merge-gate session, and cleanup
  shows guidance without linking.
- **Architecture, Important:** the delegated-run Phase 6 site was missing. Incorporated as the
  fourth site, with a contract assertion.
- **Testability, Important:** the edge cases had no tests. Incorporated into Acceptance criteria,
  including the clock-aligned mtimes.
- **Maintainability, Note:** the grep criterion missed phrasings and hit the archive. Replaced by
  a site list that excludes `docs/plan/archive/`.
- **Architecture, Note:** "as needed" lock sets risked a compatibility break. Fixed: no set
  changes, and everything runs under `reconcile-record`.
- **Error cases, Note:** reading handles could fail the listing. Fixed: the guard runs with
  `mutation: false`, and an `invalid` handle state is added.
- **Security, Note:** the wisdom-scan boundary was underspecified. Specified: filename grammar,
  no-follow regular files, size cap, in-memory matching, no output of names or counts, and
  `unknown` fails closed.
- **Error cases, Note:** a live run that never suspended can be removed. Accepted under the user's
  proof decision, and the confirmation warns about it.
- **Scope, Note:** survivorship bias was documented for developers only. Now also in the user
  guide and the confirmation.
- **Error cases, Note:** deferred-gate legs and `BLOCKED-USER` were unspecified. Specified: the
  handle is replaced, never appended, and is removed on a finalizing return.
- **Architecture, Note:** the restore load point for the deferred-gate re-dispatch was unnamed.
  Added as a verification step with two allowed resolutions.

## Open points

- No open points.

## Build completion

**Workflow:** `effective-flow build` (inline Quality route; planned-build delegation was not
qualified)
**Date:** 2026-12-04

### Requirement

Implemented as planned. `cleanup` can list open pilot gate observations with age and reference
state and remove one after a staleness proof and explicit user confirmation, without discarding the
generation. The `SUSPENDED deferred-gate` return keeps its observation and handle like the other
suspensions.

### Architecture decisions

All plan decisions were implemented: removal instead of a new outcome, no protocol change, orphan
proof by reservation age plus a wisdom-file scan plus confirmation, and referenced observations
resolved through their merge-gate session. Deviations made during implementation and review:

- The reservation directory is synced before the reservation file is unlinked, after the handle
  file is removed and its directory synced.
- The wisdom scan reads every `.wisdom-accumulation-*.tmp.md` below `.effective-flow/`, as
  `merge-gate` accepts a free-form session id; a narrower session-id grammar would skip a live file.
- `eligible` is false while the generation is under review, matching the refusal of
  `abandon-observation` outside baseline, active and suspended.
- The presence-marker `release` exception in the delegated merge-gate run names
  `SUSPENDED deferred-gate`.

### Affected files

- `src/scripts/pilot-measurement-core.mjs` — `list-observations`, `abandon-observation`.
- `src/shared/cleanup-pilot-reservations.md`, `src/tools/cleanup.md` — the cleanup path.
- `src/shared/pilot-measurement.md`, `src/shared/pilot-measurement-workflow.md`,
  `src/shared/merge-gate-delegated-run.md`, `src/shared/deferred-gate-continuation.md`,
  `src/shared/setup-execution-profiles.md` — orphan wording, deferred-gate handle rules.
- `docs/adr/risk-aware-model-tiering-pilot-policy.md`, `docs/developer-guide/architecture.md`,
  `docs/developer-guide/model-tiering-pilot-protocol.md`, `docs/user-guide/model-tiering-pilot.md`,
  `docs/user-guide/tools-setup.md`, `docs/user-guide/tools-deliver.md`.
- `test/pilot-measurement-orphans.test.mjs` (new), `test/pilot-measurement-cli.test.mjs`,
  `test/pilot-measurement-adoption.test.mjs`, `test/cleanup-pilot-reservations.test.mjs`,
  `test/runtime-state-safety-contract.test.mjs`, `test/workflow-contracts.test.mjs`,
  `test/merge-gate-conflict-validation-contract.test.mjs`.

### Implementation details

See the plan's Implementation details; every step is implemented, with the deviations above.

### Test results

- Full run before the review corrections: `pnpm agent:check`, `pnpm test:shard 1..6/6`,
  `node build.mjs` and `pnpm test:distribution` passed with zero failures. The merge-gate eval
  verification reported evidence debt and no integrity blocker.
- After the corrections, targeted: 21 affected test files (1923 tests, 1859 passed, 0 failed, 64
  skipped), plus `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution`, all passed.

### Review result

One full review, one incorporation pass, then a scoped re-check combined with a full pass over the
floor-hit files. All findings were fixed; none is open.

## Review findings

**Date:** 2026-12-04
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     6 |
| Open / Not implemented |     0 |
