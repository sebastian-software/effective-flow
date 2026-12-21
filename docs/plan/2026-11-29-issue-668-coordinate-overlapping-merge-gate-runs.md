# Coordinate overlapping merge-gate runs

**Plan status:** Not implemented
**Source:** [Legacy issue-plan comment](https://github.com/sebastian-software/effective-flow/issues/668#issuecomment-7256508803)
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #668

## Approval view

- Let two overlapping interactive merge gates agree an order on a qualified host.
- Require confirmation of each exchange and fresh forge evidence before continuing.
- Preserve the overlap notice as fallback and keep normal validation and merge authority.
- Stop at the fallback if host qualification fails.

## Requirement

Avoid doing conflict resolution and validation twice against a base that is about to move. Let two interactive `merge-gate` runs agree directly on an order when the host can safely carry and acknowledge their exchange. The current presence notice remains the entire behavior when they can't agree. The presence marker is used to discover overlap, not as a mailbox or as a merge lock. #669 shipped the notice; this feature adds optional coordination without replacing it.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow#668` on GitHub.
**Original outcome:** Let overlapping interactive gates agree who merges first, where the host supports it. No messages without exact confirmation; no change to checks, authority or current fallback.
**Last evaluated attempt:** None. #669 shipped detection and a notice, not an attempt at negotiation.
**No-progress count:** 0.
**Cumulative approach:** Reuse overlap discovery and the existing base-merge path. Still need proof of a safe host adapter and a two-run acceptance case.
**Continuation decision:** None.

## Implementation details

1. **Decide and qualify before enabling.** Add a merge-gate coordination ADR and link it from the session, input-trust, and conflict-validation ADRs. Allow only this typed, opt-in negotiation between verified runs. Focus keeps its own exception and settings. Start with one host candidate (T3 Code); evaluate native Claude Code and Codex independently only when their adapters can meet the same contract. Prove stable self-registration and recipient verification, genuine confirmation in each session, admission of peer data separate from user instructions, delivery/acknowledgement semantics, and a bounded wait independent of the current PR check watcher. The previous Focus send experiment is not qualification. If no host clears the bar, record why in the ADR, leave the notice unchanged, and stop: do not ship an adapter, claim active coordination works, or turn the marker into a mail channel.
2. **Select one pair and one attempt.** At entry or the first eligible round boundary, before dispatching duplicate conflict work, require exactly one active, interactive, distinct peer on the same verified runtime root, forge repository and base branch, with freshly verified heads and a nonempty changed-path intersection. Match the peer's presence record to a host-authenticated stable run reference; use backward-compatible, guarded private state only for the binding and attempt/recovery metadata. Old, ambiguous, unavailable, stale or suspended-for-user targets aren't addressable. Of the pair, the later-started run initiates (PR number breaks a timestamp tie); the lower-numbered PR goes first. Use a single pair/head-bound attempt per run. No queue, global lock, cross-repository/host coordination, or same-PR behavior change.
3. **Exchange one proposal and one answer.** Present the exact outgoing proposal in the sender's run; send only after the developer explicitly confirms it there. The recipient verifies the pair against its own current state and offers the same local confirmation for its exact answer. Do not send on silence or rejection of the local confirmation. For a delegated gate, the top-level orchestrator owns this optional confirmation and send; a coordination-specific typed relay and resume return an unconfirmed attempt to the same gate state and authority. Do not feed non-response into `Relayed answer: none`, which would switch the normal gate to report-only. Qualify the actual caller/delegate lifecycle. The versioned envelope admits only the proposal or accept/decline reply, a short-lived correlation ID, both PR numbers and head OIDs, the agreed base OID, the bounded overlap set and explicit first/second order. Bind expiry, stable peer identity and role to the attempt. Reverify both ends and the exact approved payload immediately before each send; any change invalidates approval. Reject unknown fields, invalid paths or sizes, arbitrary text, mismatched identity/role/head/order, duplicate/replayed/late replies, and injected instructions. Keep host references and protocol state private; no session names, transcript mining, worker access, automatic sends, or forge comments for coordination.
4. **Defer only on an accepted exchange.** A confirmed, matched exchange with a qualified acknowledgement makes only the second gate defer overlapping conflict work, and only if that work has not started. The proposal may include the first gate's one normal base-into-head transition: after acceptance its head may advance to one forge-verifiable merge commit whose first parent is the agreed head and second parent is the agreed base. This covers the first gate's own clean or conflict-resolved base refresh without accepting arbitrary head changes or resetting the attempt. Proceed on fresh forge evidence, not the peer's claim. The first gate needs no coordination wait after acceptance. At the first eligible attempt, persist one deadline from a trusted host clock, capped at `mergeGate.checkWaitMinutes` from that start; a recipient may shorten, never extend it. Prompt, acknowledgement, suspension and resume share that deadline. If coordination defers a gate, charge the actual defer against that round's next check-wait allowance; an exhausted allowance uses the existing timeout decision. The notice-only path keeps its original waits. Do not reset or increase `mergeGate.maxRounds`. Suspend only on a host-proven bounded signal for the peer PR or the deadline; do not repoint the current PR's check watcher, poll, or add a recurring task.
5. **Revalidate before normal processing.** On wake, re-read the peer's state from the forge: a message or wake alone is never proof of merge. If the first PR merged on its agreed or admissibly advanced head and the updated base proves that merge, re-fetch and run the existing base-into-head refresh and validation path under its normal policy; never rebase or force-push. An unconfirmed, absent or declined exchange, unknown delivery, missing capability, expiry, peer close without merge, unexpected head/base change, or uncertain state falls through to the original gate behavior with no second attempt. Re-read the current PR's state before any mutation; retain all expected-head, CI, review, branch-protection and merge-authorization guards.

## Affected files

| Area                     | Files and boundary                                                                                                                                                                                                                                                                                |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Policy and user behavior | New `docs/adr/merge-gate-coordination.md`; cross-references in `docs/adr/merge-gate-conflict-validation.md`, `docs/adr/session-rename-butler.md`, `docs/adr/input-trust-boundary.md`; document opt-in and fallback in `docs/user-guide/tools-deliver.md` at the merge-gate entry.                 |
| Orchestration            | `src/tools/merge-gate.md` and `src/shared/merge-gate-delegated-run.md` own entry, round, resume and cleanup; put the new contract at its decision point, not in workers. Compare `src/shared/host-pr-watch.md` and `src/shared/pr-merge-completion.md`; preserve their existing scope and guards. |
| Runtime                  | `src/scripts/effective-flow-state-presence-core.mjs` and `src/scripts/effective-flow-state.mjs` are the existing presence boundary. Keep receiving/validation and guarded binding in the orchestrator's qualified host path; register any new shipped helper in `build.mjs`.                      |
| Evidence                 | Extend `test/effective-flow-state-presence.test.mjs` and the `merge-gate` workflow contracts as relevant; add targeted scenarios under `evals/merge-gate/` and record the host qualification against the exact candidate.                                                                         |

## Acceptance criteria

- [ ] A recorded ADR admits only the verified, interactive, structured exception. A transport cannot activate without dated real-host evidence for the exact candidate; provider or harness mismatch leaves the unmodified notice path.
- [ ] In a two-run host acceptance case where both overlapping PRs initially need conflict resolution, both developers confirm and see the same order. The first advances through its verifiable base-into-head commit and merges; only then does the second resolve against and validate the refreshed base before its own normal merge. Record the forge heads, rounds and actions; no validation exemption or history rewrite is permitted.
- [ ] With no overlap, multiple peers, no qualified channel, unsupported/legacy markers, an unattended run, non-confirmation, or late/invalid data, record zero unauthorized sends. Without a valid timely acceptance there is no coordination wait or change to the normal gate mode or authority, including on unanswered caller/delegate confirmation. A disappearing peer, timeout, unknown outcome or failed state recheck ends any defer within the existing limits. Resume cannot renew the deadline. A reply confers no merge permission.

### Edge cases

- Cover wrong target, changed heads, replay, concurrent entry, loss/duplication, prompt injection, session resume after the deadline, and failure of a send or cleanup in focused unit/contract tests and behavioral fixtures. Keep the existing passive-notice scenario unchanged. Run the normal repo CI sequence and targeted `merge-gate` behavioral scenarios per the release policy. The all-host negative path needs deterministic evidence; every activated transport also needs its own real-host proof.

## Assumptions and open points

- The first delivery targets one qualified host, not host parity. A negative qualification result is a safe stop, not feature acceptance.
- A different priority policy, persistent queues, hosting-service merge queues and unrelated branch serialization are out of scope.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- No findings in the internal review. The gap analysis led to three changes: admit the one expected first-gate base refresh, keep the normal gate mode when optional confirmation is unanswered, and persist one nonrenewable deadline.
- Scorecard: all seven applicable criteria pass. The documentation-target criterion does not apply to this feature plan.

## Open points

- No open points.
