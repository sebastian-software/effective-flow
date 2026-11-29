# Merge gate coordination

## Status

Proposed. Host qualification was unsuccessful on 2026-11-29. See
[issue #668](https://github.com/sebastian-software/effective-flow/issues/668).

## Decision

Keep the existing overlap notice. Enable direct coordination only as a typed, opt-in exchange
between two verified interactive merge-gate runs on a qualified host. Each run must obtain explicit
local confirmation of its exact outgoing payload. The existing presence record supplies overlap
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

## Qualification record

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
test PRs were opened. Native Claude Code and standalone Codex were outside this qualification.

No adapter is enabled. The existing notice remains the full behavior for unqualified hosts, and the
normal validation and merge guards apply in every case.
