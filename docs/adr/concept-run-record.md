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
the run or took it over. It holds a create-only claim for the concept, and it alone writes the concept
run record below the main checkout's private runtime directory. A second thread is refused with the
holder's identity, and the same thread gets its open run back. The claim is keyed by the repository
identity the helper derives itself, so two callers cannot meet different claims through different
spellings. The observer is identified by its thread, not by its process: a T3 thread can lose its
process between two wakes. Liveness is therefore only reported, never a reason to hand over the run.

**A takeover needs evidence that the old observer ended.** Another thread becomes the observer of an
open run only when the old one has no running turn and no unsettled work. The claim changes before the
record, so a repeated call finishes a takeover that broke off, and every later write by the old thread
is refused with `NOT_OBSERVER`.

**The record is the source of truth, not the conversation.** It holds the fixed concept copy's
identity, the integration branch and the delivery base, the pushed and validated heads, the pull
request and, per work package, its state, dispatches, collected plan and implementation, blocker and
knowledge notes. A read operation derives the one next step from it, and the observer asks after every
wake, start and compaction. Prose that lets the observer work the step out itself was rejected: it
fails exactly after a compacted conversation. A package's result comes from that thread's ledger,
never from a message, and collecting it is the only way a knowledge note enters the record.

**Packages have states that only the record changes.** A package moves from `open` through `planning`,
`planned`, `implementing` and `implemented` to `done`; `done` means delivered to the integration
branch. It can be `blocked`, or `paused` for missing test capacity, and only a new start by the user
releases either. A dispatch is repeated at most twice per package and stage, and a package is reworked
once per stage. A private security finding is recorded on the run and refuses every further dispatch and
publication of it.

**A closed run is continued by a new run, never reopened.** The new run takes over the finished
packages, their notes, the branch and the pull request
([one integration branch per concept](one-integration-branch-per-concept.md)). Its claim names the run it
continues, and a fresh start is refused while such a run waits, so a crash while it opens never repeats
finished packages.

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

**The observer writes to a package ledger in one case.** When the thread of a dispatch provably ended
without closing its ledger, collecting it closes that ledger as `package-lost` and releases its
implementation claim. Without this, every further dispatch of the plan would stop at the held claim.

**Ledgers live as long as the run.** The report of a run, and of every run that continues it, needs the
package ledgers, so `cleanup` keeps them while the run record exists. A run is removed only when its
pull request is merged or closed, or it has none, and its package threads, for an open run its observer
too, provably ended.

**The observer waits for a closed ledger.** Each launched thread gets one time-limited, read-only
background command, the thread waiter (`concept-run.mjs thread-wait`). It finds the thread's ledger
through the dispatch receipt, and the closed ledger is the end marker: every thread that got past
`run-init` closes it, a planning thread without a commit and a blocked thread included. A thread that
never used its dispatch leaves no receipt, which the waiter reports after 15 minutes. Rejected were a
message from the thread, which says nothing after an abnormal end; a commit, which not every thread
makes; T3's status, which also reads `completed` for a waiting Codex thread; and a shell loop, which
cannot be tested with an injected clock.

**A waiting thread says so in its own ledger.** The wait record (`autopilot.mjs wait-record`) names
what the thread waits for, a background gate or test capacity, and until when. It lets the observer
tell a waiting thread from an ended one. The command-run record was rejected for this: it names a
session and no autopilot run, and it covers no hold.

**Missing test capacity holds the thread instead of ending it.** When the capacity wait window ends,
the thread keeps its run open and makes one attempt after each hold of 30 minutes. A further hold
starts at most 12 hours after the first one; then the ledger closes with `no-pull-request` and
`waitingFor: capacity`. A retry window after each hold was rejected, because it could exceed that
limit by any length and would keep the thread in long turns. The price is that checks which already
passed run again after each hold.

The run rules stay with [`concept-run-rules`](../../src/shared/concept-run-rules.md), and the
helper's operations are described in the
[build system guide](../developer-guide/build-system.md).

### Amendment 2026-12-30: decisions after delivery

A person can change a single scored decision of a delivered package on the run's draft pull request.

**The archived plan is the lasting source of a delivered decision, not the run record.** It is tracked,
travels with the pull request and can be read on every machine. The ledger of a package thread stays
the source only while its package is not delivered. The record keeps the run's facts, and `iterate`
never writes it or a ledger. A package result is refused until its archived plan holds exactly the
ledger's decisions with an ID, so this narrows "A package's result comes from that thread's ledger":
the ledger still gates the result, but the plan outlives it.

**The ID follows the order of recording.** `<package>-D<n>` counts the decisions of one package, those
of its plan first. One counter for the whole run was rejected: it needs a shared writer that the
package threads do not have. An ID is binding once its package is done, and a done package is never
repeated.

**The run and `iterate` share the branch, not the record.** While the run holds the branch, `iterate`
stops; while the run is stopped or closed, it adds commits there, which the next `sync` takes over.
This narrows "it alone writes the concept run record" only in what it covers: the single writer
concerns the record, not the branch. A pull request with a delivery order still needs the record of
this machine before `iterate` changes anything. `iterate` keeps a private list of its own unpushed
commits below `.effective-flow/concept-run-commits/`, so a crash leaves no commit of unknown origin.

## Consequences

- A vanished observer blocks its concept until the user starts the run again from a thread; the takeover
  is refused while the old one may still work.
- On a host that loses the observer's background waiter, nothing wakes the observer. A new start or a
  message to its thread goes on from the record.
- The thread identity, the host mode and the evidence of a takeover are stated by the caller, so these
  guards are cooperative: they keep cooperating workflows apart and are no security boundary.
- The record is local to one machine.
- Unlike `coordinate`, a concept run keeps decisions and package states that cannot be derived again
  from plans and pull requests. `coordinate` stays as its concept describes it.

## Review triggers

Review this living decision when a run spans machines, when packages run in parallel, when a host
offers a verifiable thread identity, or when `coordinate` is built.

## References

- [One integration branch per concept](one-integration-branch-per-concept.md) – branch and pull request of a run.
- [Unattended run state](unattended-run-state.md) – unattended planning of a work package.
- [Human intent approval](human-intent-approval.md) – run approval and observer approval.
