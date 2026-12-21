## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Merge-gate pilot observation

This fragment owns the optional, anonymous merge-gate observation. It measures period-level
correction work only. It never selects an execution profile, starts or activates a generation,
links an observation to a pull request or workflow record, or changes the merge gate's result.

Use the shipped helper as
`node <skill-root>/scripts/pilot-measurement.mjs <operation>`. Send exactly one JSON object on
standard input and accept only its single JSON envelope on standard output. Diagnostics and pilot
control alerts are value-free; never relay rejected input. The helper owns runtime guards,
custody and authentication of the observation capability, atomic reservation/finalization,
incomplete evidence, suspension, and capacity controls. The workflow never reproduces those writes
itself.

Use the local repository identity from the verified execution-location receipt as
`repositoryIdentity` in every pilot payload that includes this field.

### Phase 0 observation preflight and reservation

Run this section only after Phase 0 has resolved a non-observer `merge|report` completion mode and
before Phase 1 performs gate work.

1. Resolve `executionProfiles.fast.enabled` fresh through the loaded configuration contract and
   classify it as the canonical `configState=disabled|invalid|enabled`. Do not repair or write the
   configuration here. Discover the current pilot generation with one read-only `inventory` call.
   Its stdin object has exactly these keys and no `generationId`:

   ```json
   {
     "runtimeStateRoot": "<verified RUNTIME_STATE_ROOT>",
     "repositoryIdentity": "<verified repository identity>"
   }
   ```

   Do not infer a generation from files or create one. Zero discovered generations returns
   `generationStatus=absent` as a read-only observation no-op. Exactly one returns
   `generationStatus=present`, its `generationId`, and its exact `generationState`; retain those
   values transiently and preserve `generationState` independently from `configState`. More than
   one generation fails closed as ambiguous. On that failure, a malformed success envelope, or any
   other inventory error, reserve nothing, claim no durable suspension or incomplete evidence,
   consume only explicit helper-returned pilot-control metadata as described in step 6, and
   continue the merge gate unchanged.

2. `harnessFamily` is the `model-selection` harness of the spawn tool this run holds, and
   `installKind` is `portable` for the `portable` build `portable`, else `native`. Without
   a harness family the run records no observation and continues the merge gate unchanged. A
   `Resumed wait:` dispatch, or another re-dispatch (a `Deferred gate result:` one included) whose
   wisdom file holds an observation handle, reserves nothing and continues that observation per
   "Suspended observation". A `Deferred gate result:` dispatch whose wisdom file holds no handle,
   as after a finalizing `BLOCKED-USER`, is a fresh run and reserves afresh.
3. When inventory returned exactly one present generation, invoke `start-gate-observation` with an
   stdin object containing exactly these keys:

   ```json
   {
     "runtimeStateRoot": "<verified RUNTIME_STATE_ROOT>",
     "repositoryIdentity": "<verified repository identity>",
     "generationId": "<inventory generationId>",
     "configState": "<disabled|invalid|enabled>",
     "generationState": "<inventory generationState>",
     "mode": "<merge|report>",
     "installKind": "<native|portable>",
     "harnessFamily": "<claude|codex>"
   }
   ```

   Only `configState=enabled` plus
   `generationState=baseline|active` may reserve. Disabled or invalid configuration and
   `none|suspended|review` generation state must return a successful read-only no-op that preserves
   the generation. The `none` case is inventory's absent result and never reaches this operation;
   the other no-op cases are returned by reservation. Observer-only execution never invokes this
   operation.

4. On a reservation, the helper keeps the observation's capability in its own capability file and
   never returns it. `generationId` and the returned `observationId` are non-secret references:
   keep them, with cohort and ordinal, in the current run's working state until finalization,
   because losing them loses the observation. Keep them out of chat, delegation messages, and
   pull-request artifacts, and write them to the wisdom file only as the handle of "Suspended
   observation". Start three counters at zero:
   `ciRepairDelegations`, `reviewerImplementationDelegations`, and
   `conflictResolutionAttempts`.
5. If inventory or reservation fails, continue the merge gate with the same mode and outcome it
   would otherwise have had. On `UNSAFE_RUNTIME_ROOT`, this dispatch's final report names the
   skipped observation in one value-free line with the code, its closed `details.reason`, and
   `details.subcommand` when present. Never retry a mutation whose envelope says it may have
   succeeded, and never turn an observation failure into a merge blocker.
6. Consume only the helper envelope's explicit `pilotControlOutcome`, `controlStatePersisted`, and
   `alert` metadata. Report a suspension or incomplete-evidence state only when the outcome names
   it and `controlStatePersisted` is `true`; never infer either from an exit code, missing receipt,
   or failed write. If `pilotControlOutcome` is `control-state-unpersistable`, relay only its stable
   value-free alert and state that durable cross-run control could not be proven. Missing metadata,
   a `none` outcome, or `controlStatePersisted: false` authorizes no persistence claim. This metadata
   never changes the current merge/report result, and the workflow performs no pilot state write of
   its own.

### Suspended observation

On the T3 path of `host-pr-watch`, a suspension, delegated or inline, finalizes nothing: it writes an
**observation handle** to the wisdom file, holding only `generationId`, `observationId`, and the
three counters. A `SUSPENDED deferred-gate` return, on every host that may return it, does exactly
the same. Both identifiers stand verbatim in the handle, and a later suspension of either kind
replaces the single handle, never appending a second one. A `Resumed wait:` re-dispatch or wake
restores the observation from that handle, keeps counting, and reserves nothing, so the gate run
holds exactly one observation, which its final ending finalizes once and then removes the handle. A
`Deferred gate result:` re-dispatch whose wisdom file holds the handle restores it the same way and
reserves nothing. Every return that finalizes after a restore, `BLOCKED-USER` included, removes the
handle, so no later re-dispatch restores a finalized observation; a re-dispatch that still carries a
`Deferred gate result:` line then reserves afresh. Every caller-side ending that deletes a wisdom file still holding
a handle first finalizes it under "Phase 6 observation finalization" with the pre-Phase-4
unavailable check evidence and the outcome `reported-blocked` in `report` mode, `failed` in `merge`
mode.

### Observer-only wake

When a `Resumed wait:` re-dispatch or inline wake enters observer-only mode with an observation
handle in its wisdom file, restore the identifiers and counters and finalize exactly once before
issue observation. Use `merged` from the fresh Phase-0 merge proof and unavailable check evidence.
Then remove the wisdom handle and do not finalize again in Phase 6. An observer-only run without a
handle does nothing here; never reserve in this mode.

### Correction counters

Increment a counter only after the corresponding correction work was actually dispatched:

- `ciRepairDelegations`: one for each Phase-2 failed-check instruction successfully dispatched to
  `effective-flow iterate`; a refused envelope, pending-check wait, ordinary round start, or keyword-less
  resume is zero;
- `reviewerImplementationDelegations`: one for each configured-reviewer implementation delegation
  successfully dispatched to `effective-flow iterate`; triggers, assessments, deferred/rejected items,
  Phase-4 returns without implementation, and keyword-less resumes are zero;
- `conflictResolutionAttempts`: one each time `effective-flow-merge-conflict-resolver` is actually
  started for a base-into-head conflict; a clean merge, `off`, an unanswered gate, or a stop before
  the resolver starts is zero.

Do not count retries or repairs by interpreting prose. The dispatch/start event itself is the only
counter authority.

### Phase 6 observation finalization

After a reservation, every normal, controlled, or early ending passes this section exactly once
before Phase 6 deletes wisdom or delegation state. No post-reservation path returns directly. A
path that ends before reaching Phase 4 finalizes with unavailable check evidence as specified
below. An unexpected workflow failure after reservation uses the same best-effort finalizer with
terminal outcome `failed`; it never discards product changes or changes the gate result.

1. Derive the closed terminal outcome:
   - `merged` only when a fresh Phase-5 read or the observer-only wake verifies the merge;
   - in `report` mode, evaluate a measurement-only projection of Phase-4 conditions 2–10 against
     the same ordered fresh observation batch and the existing no-check-list waiver semantics.
     Record `reported-ready` when all nine pass and `reported-blocked` with the stable domain
     blocker when any fails. Condition 1 remains the real merge-authorization condition and is
     excluded only from this measurement projection;
   - every controlled `report`-mode ending after reservation but before the Phase-4 batch records
     `reported-blocked`. Retain the stable non-identifying blocker `pre-phase4-controlled-stop` only
     in transient workflow state and the chat explanation; it is not part of the closed helper
     payload. For this path use `checksReported: false`, `requiredCheckCount: "unavailable"`, and
     `requiredChecksSatisfied: "unavailable"` regardless of earlier check reads;
   - a `BLOCKED-USER` return of the delegated run before a verified merge records
     `reported-blocked` in either mode, with the counters dispatched so far and the unavailable
     check evidence above; its stable blocker, retained as above, is `relayed-user-decision`. The
     returned question carries no observation identity, and its re-dispatch reserves afresh;
   - `failed` for a reserved merge-mode run that did not reach a verified merge and ended other
     than through `BLOCKED-USER`, and for an unhandled workflow failure after reservation.
2. Derive check evidence only from the final normalized `pr-status-read`. An unreported check list
   is unavailable. The count is taken from that deduplicated list, the latest run per check identity.
   With `mergeGate.requireAllChecks: true`, the required-check count is every reported check. With `false`, count only checks carrying `required: true`; any missing
   requiredness fails closed under the gate's existing rule. Record the corresponding
   `checksReported`, `requiredCheckCount`, and `requiredChecksSatisfied` values without check names.
3. Invoke `finalize-gate-observation` once. Its stdin object contains exactly these keys; the
   reservation already owns `configState`, `generationState`, `mode`, and `harnessFamily`, so none
   of them is repeated here:

   ```json
   {
     "runtimeStateRoot": "<verified RUNTIME_STATE_ROOT>",
     "repositoryIdentity": "<verified repository identity>",
     "generationId": "<reserved generationId>",
     "observationId": "<retained observationId>",
     "terminalOutcome": "reported-blocked",
     "ciRepairCorrections": 0,
     "reviewerCorrections": 0,
     "conflictCorrections": 0,
     "checksReported": false,
     "requiredCheckCount": "unavailable",
     "requiredChecksSatisfied": "unavailable"
   }
   ```

   This is the valid typed shape for a pre-Phase-4 controlled stop; other endings replace only the
   values with their derived closed outcome, integer counter values, and final check evidence. The
   helper authenticates the reservation from its capability file and enforces exactly-once
   finalization. The three left-to-right counter mappings above are exact; do not rename, merge, or
   infer counters.

4. `finalized-cleanup-pending` confirms the record is durable but not the handle invalidation.
   In this case only, repeat the identical request once to finish cleanup without rewriting the
   record. If the retry does not confirm cleanup, say so without identifiers.
   This does not change the merge/report result or imply a pilot suspension.
   A finalization failure leaves the current merge/report result unchanged. Consume only its
   explicit `pilotControlOutcome`, `controlStatePersisted`, and `alert` metadata under Phase-0 step 6. Do not claim suspension or incomplete evidence without that confirmation. Apply an
   incomplete-evidence or `evidence-gap` control path only when the explicit outcome and persisted
   flag confirm it. When metadata supplies it, emit only the stable value-free pilot-control alert.
   A `control-state-unpersistable` alert remains value-free and reports only that durable cross-run
   control could not be proven. Do not retry an ambiguous mutation and do not include observation
   identity in the final chat report.
