## Pilot reservations in cleanup

An open pilot workflow reservation below `.effective-flow/model-tiering-pilot/` that its run never
finalized, because the session crashed or the run was aborted, keeps activation `busy` and
aggregation closed. Only its own run holds the capability for `reconcile-record`; cleanup closes it
through the pilot helper's `abandon-reservation` instead, which finalizes it as `abandoned` and
touches no product file and no other record. Cleanup never judges orphanhood itself: a reservation
is abandoned only under the proof `process-dead` (its session process and its recorded parent
processes are provably gone on this host, which needs Linux `/proc` and the same host binding) or
after its staleness (older than 24 hours) is explicitly confirmed, and the helper checks both, and
that the record is unchanged, again under its lock. "Process gone" means the reserving session and
its recorded ancestors (up to two parent processes) are all gone. Only the session itself reads
`alive`; with it gone and a recorded parent still running, such as the terminal or supervisor it
ran under or the session above a wrapper, liveness is `unknown`, so after a crash the record
usually shows `unknown` and the 24-hour path applies. A wrapped call (contrary to the
direct-invocation rule) can still read `dead` while the session runs when the ancestor chain ends at
a pid-namespace boundary or at init, or when more wrapper levels than the two recorded parents lie
between the helper and the session. A stale reservation may
still belong to a live long run, which then records nothing more. An open `merge-gate` gate
observation carries no owner proof; it is offered only under "Open gate observations" below.

Call `node <skill-root>/scripts/pilot-measurement.mjs <operation>` with one JSON object on stdin
and accept only its single JSON envelope on stdout. `runtimeStateRoot` is `RUNTIME_STATE_ROOT` and
`repositoryIdentity` the repository identity of the execution-location receipt. Report only the
operation, the error code and the closed outcome, never `itemId`, `recordDigest` or another
payload value. `LOCKED` changed nothing: re-send the identical payload at most twice more, after
about two and then about five seconds, then keep the item.

- **Inventory (Phase 1 step 4):** call `list-reservations` with exactly `runtimeStateRoot` and
  `repositoryIdentity`. `generationStatus: "absent"`, `protocolCurrent: false` (an earlier
  protocol's generation, whose exit stays review and discard) or an error lists nothing. Each item
  of `reservations` carries `itemId`, `state`, `workflow`, `ageMs`, `stale`, `liveness` (`dead`,
  `alive` or `unknown`, the latter for a gone session whose recorded parent still runs, another
  host, boot or pid namespace, an unresolved owner or an unreadable process table), `proof` and
  `recordDigest`. An item with `proof: "process-dead"` is
  a candidate with that proof, one with `stale: true` and no proof a candidate only for explicit
  stale confirmation; every other item is kept with its `liveness`. A `state: "pending-drain"`
  item (`proof: "already-abandoned"`) is an abandonment interrupted before it drained the run's
  timing receipts, which close admission for every later run; it is a candidate with that proof.
- **Dry run (Phase 4 step 7):** list each item by workflow, age, `liveness` and `stale`, with
  "process gone", "stale, may still be running" or "abandoned, receipts left" for a candidate and
  its reason for a kept one; a `pending-drain` item has no age or liveness and shows "none".
- **Confirmation (Phase 5):** ask once per candidate, never for all at once.

```ask
when: a pilot reservation is listed as a candidate; ask once per item
header: Pilot run
question: Abandon the open pilot record of a <workflow> run, age <age>, liveness <liveness>, under <process gone, confirmed staleness: the run may still be live and then records nothing more, or an earlier abandonment that left timing receipts>?
options:
  - label: Abandon
    description: Check it again and finalize it as abandoned only while its proof or staleness still holds; product files stay unchanged
  - label: Keep
    description: Leave it open; it keeps activation busy until a later cleanup run
```

- **Execution (Phase 5):** for each confirmed item call `abandon-reservation` with exactly
  `runtimeStateRoot`, `repositoryIdentity`, `generationId` (from the listing), `itemId`,
  `recordDigest`, `confirmation: true` and either the item's `"proof"` (`"process-dead"` or
  `"already-abandoned"`) or `"confirmStale": true`. `abandoned` (with `basis`) finalized it;
  `INVALID_STATE` (the proof or staleness no longer holds), `STALE_REVIEW` (the record changed),
  `NOT_FOUND` (already closed) and every other error keep it. After `WRITE_FAILED` or another
  error the record may already be abandoned with receipts left; the next cleanup run lists it as
  `pending-drain`.

### Open gate observations

A gate observation its `merge-gate` run never finalized keeps activation `busy` and aggregation
closed. `abandon-observation` removes it entirely: its reservation and capability file go, its
ordinal stays a gap, and no outcome is recorded. Cleanup offers it only when the helper lists it
`eligible` (older than 24 hours, named by no wisdom file, a valid or missing capability file, a
generation not under review), and the helper checks both proofs and the unchanged record again
under its lock. A removed observation is missing from the aggregates, which then count only
observed endings, while orphans skew toward failed, blocked or manually merged gate runs.
Discarding the generation stays the last resort.

- **Inventory (Phase 1 step 4):** call `list-observations` with exactly `runtimeStateRoot` and
  `repositoryIdentity`; the generation rules of `list-reservations` apply. Each item of
  `observations` carries `itemId`, `mode`, `cohort`, `ordinal`, `ageMs`, `stale`, `referenced`
  (`true`, `false`, or `unknown` when a wisdom file could not be read), `handle` (`present`,
  `consumed`, `missing` or `invalid`), `eligible` and `recordDigest`. Only an `eligible: true` item
  is a candidate. A `referenced: true` item is kept: it is still named by a merge-gate wisdom file,
  so stopping or resuming the possibly suspended merge-gate sessions the presence-marker class lists
  finalizes it; never link a session to an observation. Every other item is kept with its reason.
- **Dry run (Phase 4 step 7):** list each item by mode, age, referenced state and eligibility, with
  "orphaned" for a candidate, "still named by a merge-gate wisdom file" plus that guidance, "younger
  than 24 hours", "capability file invalid" or "generation under review". With any
  `referenced: "unknown"` item, say once that one unreadable wisdom file blocks every observation
  removal. Never show `itemId`, `recordDigest`, an observation id or a wisdom file name.
- **Confirmation (Phase 5):** ask once per candidate, never for all at once.

```ask
when: an open gate observation is listed as eligible; ask once per item
header: Observation
question: Remove the open <mode> gate observation, age <age>? A merge-gate run still working without a suspension cannot be ruled out, and the removed observation is missing from the pilot aggregates, which then count only observed endings.
options:
  - label: Abandon
    description: Check it again and remove it only while it is older than 24 hours and named by no wisdom file; product files stay unchanged
  - label: Keep
    description: Leave it open; it keeps activation busy until its run finalizes it or a later cleanup run removes it
```

- **Execution (Phase 5):** for each confirmed item call `abandon-observation` with exactly
  `runtimeStateRoot`, `repositoryIdentity`, `generationId` (from the listing), `itemId`,
  `recordDigest` and `confirmation: true`. `abandoned` removed it; `INVALID_STATE` (a proof no
  longer holds, or the generation is under review), `STALE_REVIEW` (the record changed),
  `NOT_FOUND` (already finalized or removed) and every other error keep it. An interrupted removal
  leaves the observation without its capability file; the next cleanup run lists it again.
- **Summary:** count removed observations, referenced ones kept for their session, and other kept
  ones.
