# Concept run record

## Status

Active

## Context

An unattended concept run implements the work packages of one approved concept file
([concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md)). It outlives
compaction, restarts and usage limits, and it spans several threads. Two leading sessions for one
concept would plan and implement the same packages twice. A launched thread starts with an empty
context and knows only what its first message says, and a replaced thread can still be started again
beside its successor.

The `coordinate`
[concept](../concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md) rejects a
coordinator thread that holds state: each call derives the state anew, and the developer approves
each plan. A concept run has nobody to approve plans while it runs, so one session has to lead it.

## Decision

**One observer per concept, and its state lives in a file.** The observer is the thread that opened
the run. It holds a create-only claim for the concept, and it alone writes the concept run record
below the main checkout's private runtime directory. A second thread is refused with the holder's
identity, and the same thread gets its open run back. The claim is keyed by the repository identity
the helper derives itself, so two callers cannot meet different claims through different spellings.
The observer is identified by its thread, not by its process: a T3 thread can lose its process
between two wakes. Liveness is therefore only reported, never a reason to hand over the run.

**The record is the source of truth, not the conversation.** It holds the fixed concept copy's
identity, the integration branch and, per work package, its state, dispatches, collected plan,
blocker and knowledge notes. The observer reads it after every wake, and it reads a package's result
from that thread's ledger, never from a message.

**A package is handed out with a one-time dispatch.** The run ID and package number are readable by
any later thread, so they grant nothing. A launched thread enters with one line that names run,
package and dispatch, and it may act only when the record matches that line and its checkout stands
at the dispatch's base commit. Starting consumes the dispatch with a create-only receipt. The
observer gives up a dispatch by creating the same receipt, so a late thread and the observer cannot
both win. Once a thread has ended, a damaged receipt or ledger also counts as a lost dispatch. The
damaged receipt stays in place, so that dispatch can never start again.

**Two ledgers per package, one decision budget.** Planning and implementation run in separate
threads with separate autopilot ledgers, because the existing gates need a finished plan as their
source. The limit of 20 decisions stays one per package: the planning ledger takes no copy of the
plan's decisions, and `decision-extract` writes them into the implementation ledger, where they use
up its budget.

The run rules stay with [`concept-run-rules`](../../src/shared/concept-run-rules.md), and the
helper's operations are described in the
[build system guide](../developer-guide/build-system.md).

## Consequences

- A vanished observer blocks its concept. Takeover, a new start and the cleanup of runs are not
  built yet.
- The thread identity and the host mode are stated by the caller, so these guards are cooperative:
  they keep cooperating workflows apart and are no security boundary.
- The record is local to one machine.
- Unlike `coordinate`, a concept run keeps decisions and package states that cannot be derived again
  from plans and pull requests. `coordinate` stays as its concept describes it.

## Review triggers

Review this living decision when a run can be taken over or spans machines, when a host offers a
verifiable thread identity, or when `coordinate` is built.

## References

- [Unattended run state](unattended-run-state.md) – unattended planning of a work package.
- [Human intent approval](human-intent-approval.md) – run approval and observer approval.
