# Merge gate coordination

## Status

Active. Direct coordination between merge-gate runs is not pursued, because no evaluated host
qualified: T3 Code on 2026-11-29, Claude Code and Codex Desktop on 2026-11-30.
[Issue #668](https://github.com/sebastian-software/effective-flow/issues/668) was closed as not
planned on 2026-12-26.

## Decision

Keep the existing overlap notice as the only behavior. Reopen the question only when a host might
meet the requirements below. Even then, enable direct coordination only as a typed, opt-in
exchange between two verified interactive merge-gate runs on a qualified host. Each run must obtain
explicit local confirmation of its exact outgoing payload. The existing presence record supplies overlap
discovery only. The [Focus messaging exception](focus-cross-session-messages.md) has its own policy.

Before enabling a transport, prove all of the following on the exact host and adapter candidate:

- Bind both active runs to host-authenticated identities and verify their repository, base branch,
  current PR heads, and changed-path overlap immediately before sending.
- Admit one versioned, pair-bound proposal and one accept or decline reply as structured data.
  Validate identity, role, expiry, and replay independently of user instructions. Acknowledge the
  exact payload at the verified receiving run.
- Preserve the receiving gate's state and authority when confirmation is absent, including when the
  top-level caller owns confirmation for a delegated gate. Resume within one nonrenewable deadline
  independently of the gate's current PR watch.
- Demonstrate two overlapping PRs with confirmed ordering on the real host. Verify the first merge
  from the forge, then refresh and validate the second PR against the updated base under the
  existing conflict and merge policies.

## T3 Code qualification record

The T3 Code tool contracts available in the Codex session on 2026-11-29 expose
`t3_thread_send` with a thread ID, free-text message, and turn routing mode. Its result reports
routing such as steered or queued. These contracts provide no authenticated binding to a specific
interactive merge-gate run, separate typed receive path, or acknowledgement that the bound run
validated the payload. A thread ID and routing result alone cannot establish those properties.
The earlier Focus messaging experiment supplies no evidence for this exchange.

`watch_pull_request` wakes the thread on events for the watched PR. Its contract does not establish
a separate wait for the peer's verified merge or the coordination deadline while preserving the
current watch. The typed caller-to-delegate resume path also remains unproven. The available
contracts fail the prerequisites for a two-run acceptance test, so no messages were sent and no
test PRs were opened. Native Claude Code is recorded below. Standalone Codex was outside this
qualification.

## Claude Code qualification record

This is a contract-based evaluation of native Claude Code in the Claude desktop app, Claude Code
2.1.330, on 2026-11-30, against the prerequisites above.

- **Identity:** the host exposes the session's own stable reference (the `local_…` host session ID)
  to the process environment. A run could register itself in its presence record, so no target
  would be chosen from a listing. The host also exposes whether the session is attended, which
  separates interactive runs from unattended ones.
- **Receive:** cross-session messages arrive wrapped as `<cross-session-message from="…">`, with
  the sender set by the host. The receiver can match the sender against the peer's registered
  reference. The body is still free text and arrives as a conversation turn, not on a separate
  typed channel. A helper would have to validate the envelope, and the text remains untrusted data
  under the [input trust boundary](input-trust-boundary.md).
- **Delivery:** a send reports that the message reached the session, not that the bound run
  validated it. A session in a different permission mode holds cross-session messages for its
  user's approval and may let them expire. For Claude Desktop sessions, nothing reports back
  unless the tool result says a notice follows. Only the peer's accept or decline reply could
  serve as acknowledgement.
- **Wait (failing prerequisite):** the session's PR monitor is bound to the session's own pull
  request. It wakes on CI failures, merge conflicts and review comments, so the session cannot
  watch a peer's merge without repointing it. The one-shot idle notice reports that a peer session
  went idle, not that its PR merged. A background timer can cover the deadline only. Any other
  wait for the peer's verified merge would poll the forge, which the original coordination plan
  ruled out.
  Confirmation in a turn started by a peer message and the caller-to-delegate resume path were
  not exercised.
- **Result:** the prerequisites for the two-run acceptance test are not met. No messages were sent
  and no test PRs were opened. Claude Code CLI sessions in a terminal, outside the desktop app,
  and standalone Codex were outside this qualification.

## Codex Desktop qualification record

Qualification of the native Codex Desktop tool contracts exposed on 2026-11-30 was unsuccessful.
`send_message_to_thread` places a free-text follow-up in the target chat after direct human
authorization. The contract lacks a host-authenticated binding from that chat to an active
merge-gate run, a separate typed receive path, and acknowledgement that the receiving run validated
the exact payload.

`wait_threads` can wait for a chat to complete or need attention. Its contract lacks an independent
wait for the peer PR's verified merge or the coordination deadline while preserving the current
PR's check wait. The typed caller-to-delegate confirmation and resume path remains unproven.

The assessment ended at contract review, before live messaging or test PR creation. This result
applies to the Codex Desktop tools reviewed on that date.

No adapter is enabled. The existing notice remains the full behavior for unqualified hosts, and the
normal validation and merge guards apply in every case.

A run's own pull-request wait on T3 Code, including the bounded background wake used where the
host rejects the watch, is separate from this coordination: see
[T3 background pull-request wake](t3-background-pr-wake.md).
