# T3 Code publication thread

## Status

Active

Decided on 2026-12-02 for issue #905. It builds on #768 (the early writer check in `deliver`) and
#782 (the thread-bound writer guard in `pr`).

## Context

On T3 Code the only allowed pull-request writer is the host tool `pull_request_create`. It takes a
title, body, base and draft flag but no head: it publishes the calling thread's pushed branch. The
#768 preflight therefore rejected that writer, and `deliver` stopped before it created its isolated
delivery branch. The #782 guard in `pr` defined what a thread-bound writer would have to prove, but
authorized no call, so a confirmed local change could not finish the isolated delivery workflow on
this host.

T3 Code offers `t3_thread_launch`, which can start a new top-level thread bound to an existing
worktree with the `existing_worktree` workspace strategy. A thread bound to the delivery worktree
has the delivery branch as its pushed branch, so its `pull_request_create` call publishes exactly
that branch.

## Decision

[`src/shared/pr-publication-thread.md`](../../src/shared/pr-publication-thread.md) owns the
contract once; `pr` loads it when the committed `deliver` handoff carries
`Publication transport: host-thread`. It is the one contract that authorizes a `pull_request_create`
call that publishes the calling thread's branch.

- **A dedicated publication thread.** `pr` launches one top-level thread with `t3_thread_launch`,
  bound to the delivery worktree and started idle, with no message. The thread calls
  `pull_request_create` once. It is not a `delegate_task` child, so the child ban in
  [`t3-delegation-transport.md`](../../src/shared/t3-delegation-transport.md) is unchanged and now
  says it binds delegate children only.
- **The parent checks the binding before it instructs.** The parent reads the new thread's worktree
  path and branch and sends the single `t3_thread_send` only when both match the expected worktree
  and head branch. A mismatched binding is therefore prevented, not detected. The parent also runs
  the #782 checks 3 to 6 before the send. The thread repeats checks 1 to 3 immediately before its
  call as defence in depth; the parent's checks are authoritative and the thread's reply is
  untrusted.
- **Placeholder, then one update.** The thread creates the pull request with a fixed placeholder
  title and body. The parent then sets the final title and body with one `pull_request_update` and
  verifies both by read-back. No model copies the final text, and the publication thread never sees
  it.
- **Host reads.** On this transport the existing-pull-request lookup and the read-back use
  `pull_request_list` and `pull_request_read`, not the provider helper's forge operations, which
  T3 Code's instructions route away from `gh`. Host reads expose no head repository, so any open
  pull request on the head branch stops the run; the transport never reuses one. The helper stays
  in use for the provider-free `body-hash`.
- **Read-back and integrity.** After the update the parent requires head branch, base, head SHA,
  draft flag, title and the body hash to match. It then requires that the remote head still equals
  the verified OID, that the delivery worktree is unchanged and clean, that the pull request is open
  and unmerged, and that no second open pull request exists for the head.
- **A writer kind, not a relaxed rule.** `publicationPreflight` keeps rejecting `host-tool`
  writers. A separate `host-thread` writer is admitted when a launcher can bind an existing
  worktree and the host can read pull requests back; it carries `transport: "host-thread"` and is
  exempt from `host-policy-restricted`, because it is the transport the restricted host allows.
- **Consent once per run.** `deliver` asks one scored question before any mutation: publish through
  one new top-level T3 Code thread, or stop. A decline, no answer or a non-interactive run takes the
  existing early stop with the report-only reason `host-thread-not-consented`. No configuration key
  is added. The answer is retained for step 3.3, the handoff and resume, and it is the user's
  request for the new thread that the host requires.
- **Top-level, interactive, visible runs only.** A delegated orchestrator (autopilot, chain or
  `delegate_task` child, native sub-agent) may not open a top-level thread, an unattended run
  cannot consent, and a hidden run would publish placeholder text under a visibility the user
  chose to restrict. All three keep the stop.
- **The delivery worktree outlives the thread.** `deliver` withdraws it only after `pr` returns and
  the publication thread is confirmed idle; otherwise the worktree is kept and the record goes to
  `cleanup-ready`.

The issue's acceptance wording "a pull request against `main`" is restated as "against the
requested base", since this repository forbids pull requests against `main`.

### Amendment 2026-12-27: starting a concept run requests its threads

Starting a concept run
([concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md)) is the user's
request for the run's threads and the consent to them. This narrows "an unattended run cannot
consent" above: in a concept run the consent was given at the start. The sentence stays true for
every other unattended run, and this amendment changes no other limit of the transport.
[`concept-run-rules`](../../src/shared/concept-run-rules.md), "Consent by starting", is its only
full statement. The consent also covers the observer's pushes of the run's integration branch.

The observer of a concept run uses no publication thread. It opens the run's draft from its own
thread with an explicit `head`
([`pr-thread-bound-writer`](../../src/shared/pr-thread-bound-writer.md), "Explicit head"), with the
provider helper as the fallback. This decision is unchanged for `deliver`; whether a `head`
parameter makes the publication thread unnecessary there is open (see the review triggers).

## Alternatives and tradeoffs

- **Rebind the source thread with `t3_worktree_handoff`.** Rejected: it ends the live session and
  fails for a thread that already has a worktree.
- **An upstream `head` parameter for `pull_request_create`.** Rejected as a dependency: it is the
  cleaner fix but outside this repository, and it would leave `deliver` stopped until the host ships
  it. The `host-thread` writer is opt-in by shape, so a host with such a parameter can later be
  classified without this transport.
- **Keep the stop only.** Rejected: it is safe but leaves a confirmed local change unpublishable on
  T3 Code.
- **Have the thread create the final title and body.** Rejected: it needs a byte-exact model copy
  of text the parent already holds. The placeholder keeps the final text out of the thread and the
  parent's read-back is a pure comparison.

## Consequences

- `deliver` finishes on T3 Code for a top-level interactive visible run, at the cost of one extra
  top-level thread the user sees.
- The pull request carries placeholder text from creation until the update. If verification fails,
  the placeholder title or body may stay visible; the report says so.
- `deliver` runs one more consent question under a `host-thread` writer, and resume re-asks it.

### Residual risk

The publication thread is a full agent. It holds every T3 and Git tool, and it loads the delivered
worktree's project instructions; the instruction text tells it to ignore them, but that is prose,
not an access control. A misbehaving thread could create a wrong pull request, push to the head,
edit the worktree, or merge or comment.

The parent's checks bound this. The binding check prevents a wrong worktree. After the thread
returns, the checks detect a moved head, an edited or dirty worktree, an unexpected merge and a
second open pull request. They detect; they cannot undo. A ref that moves after the thread's own
last check, or a thread that ignores its instructions, can create at most one wrong pull request in
those two windows. That pull request is reported as `result: unverified` and never retried. A
publication thread that is not confirmed idle is reported as live, and the user stops it before
`effective-flow cleanup`.

## Review triggers

Review this decision when T3 Code changes `t3_thread_launch`, `pull_request_create`,
`pull_request_read` or `pull_request_update` semantics, adds a head parameter to
`pull_request_create`, when a publication thread is observed acting outside its instruction, or
when a second host needs the transport.

## References

- [Architecture: `deliver` publication path](../developer-guide/architecture.md)
- [`pr-publication-thread.md`](../../src/shared/pr-publication-thread.md)
- [`pr-thread-bound-writer.md`](../../src/shared/pr-thread-bound-writer.md)
- [`deliver-publication-preflight.md`](../../src/shared/deliver-publication-preflight.md)
- [T3 `delegate_task` as a delegation transport](./t3-delegate-task-transport.md)

This is a living decision. Update this file in place when the current transport changes; repository
history preserves earlier states.
