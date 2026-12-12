# Issue 1004: Reject a relayed iterate round that implements without approval

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #1004

## Requirement

A delegated `merge-gate` run hands review findings and CI repairs to an `iterate` round. A round started with `Run state: relayed` must return `BLOCKED-USER iterate-approval` before any externally visible action. Phase 2.5 names those actions: "no push, no comment". Thread replies and resolutions count among them (`src/tools/iterate.md`, Phase 0 step 10 and "Phase 2.5: Approval"). Only the follow-up round may implement. It is started with `Run state: non-interactive` and an `Approved outcomes:` line (`src/shared/merge-gate-delegation-contract.md`, run-state rule).

The issue reports what happened in three consecutive gate runs on one pull request. Each time, the relayed round implemented, committed and pushed, then returned `DONE`, and the user was never asked. The gate accepted the return, because nothing on the caller side checks where the approval came from. The receiver checks identifier keys, the closed outcome vocabulary and head movement. It does not check whether an approval round came first (`src/shared/merge-gate-configured-reviewer.md`, "Returned outcome record").

In one run the child reported that it had read only part of the built `iterate.md`. An earlier occurrence is already documented: a bare nested subagent "never read `tools/iterate.md` and pushed without approval" (`docs/plan/archive/2026-10-16-per-spawn-model-tiers-and-lean-orchestrator.md`).

Goal: an unapproved action by a relayed round can no longer pass silently. That covers pushed commits, stated outcomes, deferred validation, and thread replies or resolutions. The gate detects each one deterministically. It then records nothing from that round as approved, merges nothing in that run and names the violation. The approval rule also becomes hard to miss for a delegated round, while staying stated in one place.

This is a Bugfix: a defect in an existing guard path. The fix is a small helper operation, prose at a few sites and tests, with no new feature surface.

Decisions (user, this run):

- **Head moved, no commit returned:** the round is reported with unattributed head movement. It is not stopped as an approval violation, because the gate cannot prove that the round pushed.
- **Regression:** deterministic unit tests and prose contract tests only, no eval scenario. The relayed `BLOCKED-USER` round trip stays a manual check, as `evals/iterate/README.md` already decides.
- **Retro:** an `approval-missing` stop is a T1 retrospective signal. The delegating caller also honors it from the delegated run's fact line, so the signal reaches the delegated case the issue describes.
- **Thread changes:** after a relayed round, the gate reads the review threads once more. A delegated thread that the round newly resolved or newly replied to triggers `approval-missing`, even when the round stated `unassessed` or nothing.
- **Non-assessment words:** before the call, the gate maps every outcome word it already reads as a non-assessment to `unassessed`, using the same rule as the receiver.

## Outcome checkpoint

**Primary source:** issue #1004 in `sebastian-software/effective-flow`.
**Original outcome:** this applies to a relayed iterate round, dispatched or inline, that has no consumed approval. Returning commits, outcomes or deferred commands, or changing a delegated thread, is then a protocol error for the merge-gate run. The run records no outcome from that round as approved, merges nothing, reverts nothing and reports what the round did. Approved rounds and valid `BLOCKED-USER iterate-approval` returns behave as today.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** planning baseline from issue #1004, base `origin/develop` at `7e530f03`.
**Continuation decision:** none.

## Architecture decisions

- **Deterministic guard in the envelope helper.** Add a third operation, `check-return`, to `src/scripts/delegation-envelope-core.mjs` beside `build` and `validate`. Expose it through `src/scripts/delegation-envelope.mjs`.
  - The `build` snapshot already holds the sent `Run state`, and the message file lives until iterate has "returned for good", after any keyword-less resume or line request. This holds for dispatched and inline rounds alike.
  - `repair-attempt-core.mjs` `record` sees heads, returned commits and gate-mapped outcomes, but not the run state. Putting the check there would couple repair accounting to the approval protocol.
  - A pure operation can be unit-tested without Git or a forge.
  - Update the two module comments it contradicts: "the sender half … and nothing more", and the note that no check branches on the run state.
- **Input.** `{cwd, path, digest, keyword, outcomes, returned, deferredCommands, threadChanges, before, after}`.
  - `keyword` is `DONE`, `ABORT` or `BLOCKED-USER`, with an optional `blockedId`. The gate passes a return that stays keyword-less after its one resume as `ABORT`, because the contract already handles it as a whole-run `ABORT`.
  - `outcomes` maps each identifier to its stated value or values.
  - `returned` is `[{identifier, shas}]`, the shape `record` already uses.
  - `deferredCommands` is a boolean.
  - `threadChanges` lists the delegated thread IDs that the gate found newly resolved or newly replied to.
  - `before` and `after` are full SHAs.
  - Outcome values are not validated against the vocabulary, so an unknown value stays the receiver's mismatch case.
- **Snapshot trust.** `check-return` runs the full `validate` path first: the digest over the message file, then `validateStructure` of the snapshot against that message text.
  - The snapshot `.json` is not covered by the digest and sits where the child can reach it. Only this check ties its `Run state` to what was actually sent.
  - `validateEnvelope` returns a summary today, so it is refactored to hand the verified snapshot on.
  - `Run state` and the minted set are read only after validation succeeds.
- **Minted identifiers only.** The helper derives the minted set from the verified snapshot: the manifest identifiers from `manifestLines` (read with `manifestIdentifierOf`), plus the `freeText` and `correction` identifiers from the `Authorized scope` control value.
  - An outcome or commit entry under any other identifier is inert, exactly as the existing receiver rule treats it. Such an entry can come from a quoted third-party review body.
  - Inert entries are reported under the receiver's caps (`MAX_INERT_LISTED`, `MAX_INERT_IDENTIFIER`) with an `inertCount`, and never trigger a verdict.
- **Rule.** The gate calls `check-return` on every return of every round, and the helper alone decides whether the round was relayed. A snapshot whose `Run state` is not `relayed` returns `ok`. A relayed snapshot cannot carry `Approved outcomes:`, because `requireSnapshot` already rejects that combination. For a relayed snapshot:
  - **`approval-missing`** when any of these holds:
    - a minted identifier has a returned commit;
    - the return carries `Deferred commands:`;
    - `threadChanges` is not empty;
    - the keyword is not `BLOCKED-USER` and a minted identifier has a stated outcome other than `unassessed`. Conflicting values for one identifier count.

    A compliant relayed round ends `DONE` only on an empty selection, with every identifier `unassessed`. It never has deferred validation, because validation follows implementation.

  - **`BLOCKED-USER` returns:** a valid `BLOCKED-USER iterate-approval` lists every classified item with its _proposed_ outcome. Proposed outcomes are not stated outcomes, so for this keyword the outcome trigger does not apply, whatever its id. A `BLOCKED-USER` with another id is already a protocol error.
  - **`unattributed-movement`** when no `approval-missing` fact holds but `after` differs from `before`. This implements the user's decision on a head that moved with no commit returned. The gate runs no base merge while a foreground round runs, so any movement inside the round is someone else's. The name avoids `uncertain`, which already names a `record` round status and an iterate triage state.
  - Otherwise **`ok`**.
  - The result names each triggering fact in `reasons`.
- **Fail closed.** A missing or unreadable snapshot, a digest mismatch, or a snapshot that does not match the message text exits non-zero with a structured error code. The gate then stops with that code, merges nothing and claims no violation it could not prove.
- **How the gate gathers the input.**
  - **Which returns:** every return, from dispatched and inline rounds alike, each deferred-gate leg and a `BLOCKED-USER` return included.
  - **Order:** after any keyword-less resume and line request. Before the `ABORT: waiting for capacity` branch, which ends the run and deletes the message files. Before `record`, and before outcomes are received under "Returned outcome record". The message file is deleted only after the check.
  - **`after`:** for `DONE` and `ABORT`, `check-return` takes the fresh `pr-status-read` of `merge-gate-repair-checkpoints` step 3, and `record` reuses that same read. For a relayed `BLOCKED-USER`, which has no `after` today, the gate takes one fresh head read. If that read fails, the gate passes `after` equal to `before`, claims no movement, and reports the failed read.
  - **`outcomes` and `returned`:** the same merged view the receiver rule uses, meaning the final return plus the line-request answer's gap-fillers. `deferredCommands` comes from the final return only.
  - **Normalization:** before the call, the gate maps each non-assessment word the receiver already reads as `unassessed` to `unassessed`. This follows the user's decision.
  - **Relayed `BLOCKED-USER`:** the gate parses any `Returned commits:` or `Deferred commands:` line present in the final return, without a line request, and passes it on.
  - **`threadChanges`:** for a round whose dispatch carried `Run state: relayed`, the gate takes one fresh `review-threads-read` after the return. It compares that read with the read it took right before dispatch, for the delegated thread IDs only. A thread counts as changed when it is newly resolved, carries a new `<!-- effective-flow-iterate -->` reply, or, in hidden mode, is newly `recorded`. The comment set is the evidence that needs no marker and no ledger: a thread also counts as changed when it holds a comment ID absent from the pre-dispatch read and either authored by the authenticated login from `viewer-read` or carrying no establishable author (an absent `login`, which the normalized record keeps with `authorType: unknown`). This catches a hidden-mode reply that is posted but neither resolved nor recorded, because the helper stamps no marker there and the child may skip the ledger. It also matches the unresolved, unrecorded case that `pr-write-recovery` leaves for a reply whose author it cannot establish, so an unknown author is never read as someone else's. When the viewer login cannot be established, any new comment ID on a delegated thread counts as changed, so the check fails closed rather than missing a reply. A failed read fails closed like a snapshot error, because a thread change cannot be ruled out.
- **What the gate does on `approval-missing`.**
  - **Round:** it ends unsuccessfully, like the `BLOCKED-USER` protocol error beside it. The run stops at that site with stop reason `approval-missing`, merges nothing, and returns `ABORT: approval-missing` to its caller, like a whole-run abort. This end also wins over the `Relayed answer: none` ending of a `BLOCKED-USER` return.
  - **`record`:** it still runs, so attribution and post-checks of the commits work as today.
    - Every item's outcome goes in as `unassessed`.
    - The minted identifiers' `Returned commits:` entries are left out. Those commits then come back as foreign: they are still post-checked, the round is `uncertain` in `record`'s sense, and no reviewer or CI attempt is counted.
    - Nothing counts as approved.
    - If `record` also reports a stop of its own, both are reported, and `approval-missing` decides the run end.
  - **Report:** it names:
    - the commits from the attributed range and the returned list, including any returned commit that was never pushed;
    - each identifier with a stated outcome, with its thread or review URL;
    - each changed thread;
    - that the gate reverted nothing.
  - **The user decides:** revert the round, or accept it by running the gate again on the new head. The gate never reverts, force-pushes or reopens threads itself.
  - **Not a "Repair stop":** those reasons come from `repair-attempt-core` and stay in stored state, so this stop is kept separate.
- **On `unattributed-movement`:** the run continues as today, since `record` already handles foreign commits. The report adds one line naming the unattributed movement. After a `BLOCKED-USER` return, that line goes into the relayed question's evidence.
- **One owning statement, one reminder.** The relayed-approval contract keeps its one statement in `iterate.md` (Phase 0 step 10 and Phase 2.5).
  - **The reminder:** one pointer sentence directly below the H1 intro of `iterate.md`, before `## Goal`. The observed failure is a partial read, so the reminder must sit at the very top. It reads: a `Run state: relayed` round makes no code change, commit, push, reply or resolution; at Phase 2.5 it returns `BLOCKED-USER iterate-approval`.
  - **What stays out of it:** the empty-selection `DONE` and the Phase 1.5 question stay in their owning steps, and wisdom-file and runtime-state writes are not affected.
  - **No dispatch reminder:** the merge-gate dispatch gains no reminder line. Its control-line set is closed, and a copy there would state the contract twice. The deterministic guard covers a child that still misses the rule.
- **Retro signal.** `approval-missing` joins the closed T1 list in `src/shared/next-steps.md`. It takes precedence over the rule that a round ended by `BLOCKED-USER iterate-approval` never counts. The delegated run's Phase-6 report carries an `approval-missing` fact line. The caller section of `src/tools/merge-gate.md` honors that line as T1 beside its existing T4 rule, so the delegated case offers the retrospective too.

## Affected files

| File                                           | Description                                                                                                                                                                                                                                                                                                                                                                                          |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/delegation-envelope-core.mjs`     | Add `check-return` to `DELEGATION_ENVELOPE_OPERATIONS`. Refactor `validateEnvelope` so it hands the verified snapshot on. Add input validation, the minted-identifier filter with capped inert listing, the rule, the verdicts `ok`, `unattributed-movement` and `approval-missing` with `reasons`, and fail-closed error codes. Update the two module comments named above.                         |
| `src/scripts/delegation-envelope.mjs`          | Accept `check-return` in the usage line and the dispatch.                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/merge-gate-delegation-contract.md` | Add the call on every return, and gather the input as decided above: `after` reuse, merged outcomes, normalization, keyword-less as `ABORT`, `BLOCKED-USER` line parsing, the fresh head and thread reads, and the order before the capacity-wait branch. State the consequences of each verdict once, here, beside the `BLOCKED-USER` protocol-error rule. Delete the message file after the check. |
| `src/shared/merge-gate-repair-checkpoints.md`  | Step 3: its `after` read feeds `check-return`. Under `approval-missing`, `record` gets `unassessed` outcomes and no minted `Returned commits:` entries.                                                                                                                                                                                                                                              |
| `src/shared/merge-gate-delegated-run.md`       | Add the `approval-missing` run end, the `ABORT: approval-missing` return, its precedence over `Relayed answer: none`, the Phase-6 report wording and the `approval-missing` fact line. Add the `unattributed-movement` line and the unread-head line.                                                                                                                                                |
| `src/tools/merge-gate.md`                      | Caller section: honor the `approval-missing` fact line as T1 beside T4. Update `contextBudget` from the build report.                                                                                                                                                                                                                                                                                |
| `src/shared/next-steps.md`                     | Add `approval-missing` to the closed T1 signals, with its precedence over the `BLOCKED-USER` rule.                                                                                                                                                                                                                                                                                                   |
| `src/tools/iterate.md`                         | Add the pointer sentence below the H1 intro, before `## Goal`. Update `contextBudget` from the build report.                                                                                                                                                                                                                                                                                         |
| Any other tool whose always-loaded core grows  | Update `contextBudget` only where `node build.mjs` reports a changed count.                                                                                                                                                                                                                                                                                                                          |
| `test/delegation-envelope.test.mjs`            | Unit tests for `check-return` (see Validation plan).                                                                                                                                                                                                                                                                                                                                                 |
| `test/workflow-contracts.test.mjs`             | Prose contract tests, each naming its invariant (see Validation plan).                                                                                                                                                                                                                                                                                                                               |
| `docs/developer-guide/architecture.md`         | One sentence beside the existing relayed-run note: the gate checks every round's return with `check-return`.                                                                                                                                                                                                                                                                                         |
| `docs/developer-guide/build-system.md`         | Update the helper description: the CLI accepts `build`, `validate` and `check-return`, and `check-return` is the gate's receiver-side check.                                                                                                                                                                                                                                                         |

## Implementation details

### Approach

1. **Implement `check-return`** in `delegation-envelope-core.mjs`.
   - Refactor `validateEnvelope` so it returns the verified snapshot, and run it, `validateStructure` included.
   - Validate the shape of each input, as listed under Architecture decisions.
   - Derive the minted set. Filter and cap the inert entries.
   - Apply the rule and return `{verdict, reasons, inert, inertCount}`.
   - Export the verdicts and error codes as constants, as the module does for its existing operations.
   - Update the two module comments.
2. **Wire the CLI:** usage text and dispatch. No new runtime file is needed, so `RUNTIME_SCRIPT_FILES` is unchanged.
3. **Edit `merge-gate-delegation-contract.md` and `merge-gate-repair-checkpoints.md`:** input gathering, order, verdict handling and message-file deletion, as decided above.
4. **Edit `merge-gate-delegated-run.md`:** run end, return, precedence, report wording and fact line.
5. **Edit `next-steps.md` and the caller section of `merge-gate.md`:** the T1 signal and the caller's fact-line rule.
6. **Edit `iterate.md`:** add the pointer sentence before `## Goal`. Run `node build.mjs` and set every `contextBudget` it reports as changed, to the reported count plus up to ten lines.
7. **Add the tests and the two developer-guide sentences.**

### Edge cases

- **CI repair round:** a free-text round without per-item outcomes. Under `Run state: relayed` it is still bound by the approval gate, whose digest covers the failing check names. A returned commit or `Deferred commands:` without approval is `approval-missing`. Head movement alone is `unattributed-movement`.
- **Reply-only round that states `rejected`:** `approval-missing` from the stated outcome.
- **Silent reply or resolution with `unassessed` or no outcome:** `approval-missing` from `threadChanges`.
- **Third-party push during the round, no returned commit:** `unattributed-movement`. The movement is reported as unattributed, and the run continues as today.
- **Third-party reply on a delegated thread:** it carries no `<!-- effective-flow-iterate -->` marker, so it is no thread change. A third party resolving a delegated thread during the round cannot be told apart from the child and counts as a change. The report names the thread, and the user can accept it by running the gate again.
- **Valid relayed return:** `ok`, and the existing path continues. This covers `BLOCKED-USER iterate-approval` with proposed outcomes and an unchanged head, and `DONE` on an empty selection with every identifier `unassessed`.
- **Non-assessment word other than `unassessed`:** normalized by the gate before the call, so `ok`.
- **Approval round:** a `Run state: non-interactive` snapshot is `ok` whatever was implemented. The existing per-outcome checks stay in charge.
- **Keyword-less return after the resume:** passed as `ABORT`. It is still checked for returned commits and thread changes.
- **Phase-0 refusal, or capacity `ABORT`** with no commits, no stated outcomes and no thread change: `ok`, or `unattributed-movement` if the head moved anyway. The existing handling applies.
- **Capacity `ABORT` after a local commit:** the return still lists `Returned commits:`. The check runs before the capacity-wait branch, so the round is `approval-missing` and the run stops with that reason instead of waiting.
- **`Relayed answer: none` with a `BLOCKED-USER` that triggers `approval-missing`:** the `approval-missing` end and return apply.
- **Quoted review text in the return:** an outcome or commit entry under an identifier the run did not mint is inert, capped and reported, never a violation.
- **Head read after `BLOCKED-USER` fails:** no movement is claimed, and the report names the failed read.
- **Thread read after a relayed round fails:** fail closed. The gate stops with the read's error code and merges nothing.
- **Tampered snapshot**, for example rewritten to `Run state: non-interactive`: it no longer matches the digest-checked message text, so the check fails closed.
- **Deferred gate legs:** a relayed return with `Deferred commands:` is `approval-missing` at once, before any further leg starts.
- **Inline round:** checked like a dispatched round. Its snapshot exists before the round and is deleted only after the return.
- **Snapshot missing, unreadable or digest mismatch:** fail closed with the helper's error code. The gate stops and merges nothing.

## Acceptance criteria

- [ ] `node src/scripts/delegation-envelope.mjs check-return` returns `approval-missing` for a relayed snapshot in each of these cases, and each result names its triggering facts:
  - a returned commit under a minted identifier, for any keyword, `BLOCKED-USER` included;
  - for a keyword other than `BLOCKED-USER`, any outcome other than `unassessed` under a minted identifier, including `rejected` with no commit and conflicting values for one identifier;
  - `deferredCommands: true`, for any keyword;
  - a non-empty `threadChanges`, for any keyword.
- [ ] It returns `unattributed-movement` for a relayed snapshot whose `after` differs from `before` when no `approval-missing` fact holds.
- [ ] It returns `ok` for each of these:
  - a relayed `BLOCKED-USER` with proposed outcomes, an unchanged head and no thread change;
  - a relayed `DONE` with every identifier `unassessed`;
  - a relayed return whose only outcome or commit entries sit under identifiers the run did not mint. These are listed as inert, within the caps and with `inertCount`;
  - a `Run state: non-interactive` snapshot with implemented outcomes.
- [ ] It fails with a non-zero exit and a structured error code, and never returns a verdict, for a missing snapshot, an unreadable one, a digest mismatch, or a snapshot that does not match the message text.
- [ ] `src/shared/merge-gate-delegation-contract.md` calls `check-return` on every return of every round. That covers dispatched and inline rounds, each deferred-gate leg and `BLOCKED-USER`, and keyword-less returns passed as `ABORT`.
  - The call comes before the capacity-wait branch and before outcomes are received.
  - The input is the merged outcomes, normalized, plus the step-3 `after` and the fresh thread read.
  - The contract states once that `approval-missing`:
    - ends the round unsuccessfully;
    - passes every outcome to `record` as `unassessed` and leaves out the minted `Returned commits:` entries, so no reviewer or CI attempt is counted;
    - stops the run and returns `ABORT: approval-missing`, also under `Relayed answer: none`;
    - merges nothing and reverts nothing.
- [ ] `src/shared/merge-gate-delegated-run.md` reports an `approval-missing` end with the unapproved commits, the identifiers with stated outcomes and their thread or review URLs, the changed threads, "nothing reverted" and the user's two options. It also carries the `approval-missing` fact line. It reports `unattributed-movement` as such, and a failed head read as unread.
- [ ] `src/shared/next-steps.md` lists `approval-missing` among the T1 signals, ahead of the rule that a `BLOCKED-USER iterate-approval` round never counts. The caller section of `src/tools/merge-gate.md` honors the `approval-missing` fact line as T1.
- [ ] `src/tools/iterate.md` carries the relayed-approval pointer between the H1 intro and `## Goal`. The full rule still has exactly one owning statement, in Phase 0 step 10 and Phase 2.5.
- [ ] Each new unit test and prose contract test fails when its guarded behavior or prose is removed.
- [ ] The CI order passes on the candidate: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- **Unit tests** in `test/delegation-envelope.test.mjs`:
  - every `approval-missing`, `unattributed-movement` and `ok` case above;
  - `BLOCKED-USER` with a minted returned commit;
  - inert entries under identifiers the run did not mint, with their caps and `inertCount`;
  - the fail-closed inputs, a tampered snapshot included;
  - the CLI usage text.
- **Prose contract tests** in `test/workflow-contracts.test.mjs`, each naming its invariant (AGENTS.md rule 5):
  - the contract calls `check-return` on every return before outcome receipt;
  - the call comes before the capacity-wait branch;
  - `record` gets the `unassessed` mapping with minted `Returned commits:` left out;
  - `approval-missing` returns `ABORT: approval-missing`, merges nothing and reverts nothing;
  - the fresh head read after `BLOCKED-USER`;
  - the thread read after a relayed round;
  - the `unattributed-movement` report line;
  - the T1 entry in `next-steps.md` and the caller's fact-line rule;
  - the iterate pointer sits before `## Goal`.
- **Rounds that are not final:** `pnpm test:workflow-contracts <changed paths>`, plus `node --test test/delegation-envelope.test.mjs`.
- **Full-suite point**, in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- **Budgets:** take the `contextBudget` updates from the `node build.mjs` "Always-loaded core (lines/budget)" report.
- **Evals:** run `pnpm eval <suite> verify` for every suite whose seeds or load sets the change touches. That is at least `iterate`, `merge-gate`, `next-steps` and `build-context`; check `focus`. The evidence debt they report is expected. Recording happens by hand in a fresh session and is not part of this change. The relayed `BLOCKED-USER` round trip stays the manual check the iterate README names.

## Assumptions and open points

- The three observed unapproved rounds and the partial read come from one session and cannot be reproduced from source. The guard does not depend on their cause.
- In an inline round, the agent that ran the round also runs `check-return`. The guard is deterministic there but not independent of the round's own agent. The dispatched case, which the issue reports, gets the independent check.
- A failed head read after a `BLOCKED-USER` return claims no movement and is reported. This follows the rule to claim no violation the gate cannot prove, and keeps a valid relayed question working. It was settled in this run as a consequence of the user's decision on unattributed movement.
- Out of scope, because the issue leaves them as an open question for a separate issue: the stray-branch push, the skipped formatting and the missing `Returned commits:` line seen in the same rounds.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    3 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    3 |

Deep interactive plan review on 2026-12-12 (`plan-review`, effective-delivery judgment delegate). It raised 6 Important and 11 Note findings. Three needed decisions, and the user decided them in this pass: thread changes are read and stop the run, the caller honors the T1 fact line, and the gate normalizes non-assessment words. Every other finding was incorporated directly. Nothing critical or blocking remains.

### Findings

- **Security, Important:** the Approach skipped `validateStructure`, which is what catches a tampered snapshot. Incorporated: `check-return` runs the full `validate` path, and `validateEnvelope` is refactored to hand on the verified snapshot.
- **Error cases, Important:** `returned` had two shapes, and a flat SHA list would defeat the minted filter. Incorporated: `returned` is `[{identifier, shas}]` everywhere.
- **Error cases, Important:** a `BLOCKED-USER` return carries no parsed `Returned commits:`, so its trigger had no data. Incorporated: for a relayed `BLOCKED-USER`, the gate parses any such line present, without a line request.
- **Error cases, Important:** a keyword-less return would make the helper fail with `INVALID_PAYLOAD`. Incorporated: it is passed as `ABORT`, and the outcome exemption holds for every `BLOCKED-USER` id.
- **Security, Important:** the plan did not say which `after`, outcomes and commits the check receives. Incorporated: the step-3 read is reused for `after`, outcomes and commits are the merged view including the line-request answer, and `deferredCommands` comes from the final return.
- **Scope, Important:** a silent thread reply or resolution passed. Decided by the user: the gate reads the threads after a relayed round, and a change triggers `approval-missing`.
- **Scope, Note:** T1 did not reach the delegated case. Decided by the user: the caller honors the `approval-missing` fact line.
- **Error cases, Note:** `Relayed answer: none` was not covered. Incorporated: `approval-missing` decides the end.
- **Error cases, Note:** non-canonical non-assessment words caused false stops. Decided by the user: the gate normalizes them before the call.
- **Error cases, Note:** comparing against gate merges could hide a reset. Incorporated: movement is decided by `after` differing from `before`, since the gate merges nothing while a round runs.
- **Maintainability, Note:** two places still said "every relayed return". Incorporated: "every return".
- **Security, Note:** the inert listing had no bound. Incorporated: the receiver's caps plus `inertCount`.
- **Testability, Note:** eval debt was under-reported. Incorporated: the Validation plan names `iterate`, `merge-gate`, `next-steps` and `build-context`, and checks `focus`.
- **Testability, Note:** the prose tests covered less than the acceptance criteria. Incorporated: one invariant-named test per criterion.
- **Maintainability, Note:** a pipe broke an Affected-files row. Incorporated: the cell is reworded.
- **Maintainability, Note:** "never edits" and "with its thread" were ambiguous. Incorporated: "makes no code change, commit, push, reply or resolution", and "thread or review URL".
- **Architecture, Note:** an inline round gets no independent check. Incorporated: stated under Assumptions.

### Review history (2026-12-12, plan)

Result at that time: Approved

This was the internal plan review of the planning run, after a gap analysis with 13 findings. One was Critical: an unapproved reply-only round passed. All 13 were incorporated or decided by the user.

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    2 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    2 |

#### Findings

- **Error cases, Important:** a valid `BLOCKED-USER` with proposed outcomes would have tripped `approval-missing`. Incorporated: proposed outcomes do not count, and T1 precedence is set.
- **Security, Important:** entries under identifiers the run did not mint could raise a false violation. Incorporated: minted-identifier filter.
- **Correctness, Important:** `unassessed` outcomes to `record` still counted CI attempts. Incorporated: minted `Returned commits:` entries are left out.
- **Security, Note:** the snapshot is not digest-covered. Incorporated: full `validate` path.
- **Error cases, Note:** the capacity-wait branch preceded the check. Incorporated: the check runs first.
- **Error cases, Note:** a failed head read after `BLOCKED-USER` was unspecified. Incorporated: no movement is claimed.
- **Maintainability, Note:** the verdict name `uncertain` was taken. Incorporated: `unattributed-movement`.
- **Scope, Note:** `build-system.md` was missing. Incorporated.
- **Maintainability, Note:** the pointer overstated the rule. Incorporated.
- **Architecture, Note:** the gate decided relayedness itself, and its return was unnamed. Incorporated: the check runs on every return, and the gate returns `ABORT: approval-missing`.

## Open points

- No open points.
