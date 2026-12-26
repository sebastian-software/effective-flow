# Session rename on Claude Code

## Status

Active

## Context

The Codex tab embedded in the ChatGPT Desktop app applies its title through an app-native
current-task operation that needs no task id. Codex CLI has no automatic path in this scope. Claude
Code had none either, for one specific reason: the host's rename tool refused the caller —
`Refusing to rename the current session from within itself.` — and all three session tools
(`set_session_title`, `get_session`, `list_sessions`) excluded the caller's own session, so a run
could not even read its own title back by any route. A second session was structurally required to
carry out the rename, and this record described one: a rename butler, discovered by a fixed marker
title, holding a standing mandate its user had pasted, receiving a `{sessionId, title}` payload over
a cross-session message and replying with the title it observed afterwards.

**That premise has lapsed.** Verified live on 2026-09-08 on Claude Code desktop:

- `get_session` accepts the literal `"self"` and returns the calling session's own `sessionId` and
  `title`.
- `set_session_title` accepts `"self"`. The rename applies immediately and a following
  `get_session("self")` reads the new title back. The tool contract now opens with "Rename a CCD
  session — another session, or this one."

The butler existed for the refusal and for the unreadable title. Neither holds any more.

The butler path was also not merely obsolete. It carried a live defect: a **forked** session sent the
butler its **parent's** session id, so the parent was renamed while the fork kept the title it had
inherited. The failure was invisible. The butler read back the session it had been handed, replied
with the title it had just applied, and the requester's liveness comparison scored that reply as
success and stayed silent. A mechanism whose only success signal is a report about a session the
requester never verifies cannot notice that it renamed the wrong one.

## Decision

**A Claude Code run renames its own session.** It calls `set_session_title` with the literal `"self"`
and the title it has already derived, once, as soon as the subject is fixed. No session id is
resolved, sent, or received on that path, and no second session takes part. The shape is the ChatGPT
Desktop one: a single semantic call, no id, no receipt file, no runtime state, no write-safety
contract, and degradation to the visible `**Suggested session title:**` line on any non-success
outcome. Two hosts, one shape.

Capability is established by attempting the call, never by probing. A refusal, an error, or a tool
the host does not carry at all ends at the suggestion line. A tool that is merely **not loaded yet**
is not that case: a host may defer its session tools until they are loaded by name, so loading the
operation is part of making the call, and only a refusal or an error from the call itself is a
failure. A run never concludes from a tool's absence from its initial tool list that the host cannot
rename. The ban on probing governs ordinary runs, and `setup` is its one exception — the same
carve-out the ChatGPT Desktop path already carries. Only after the user accepts its visible
capability check does `setup` call the operation once, with its own fixed probe title
`Effective Flow setup check`,

**The butler is retired, not kept as a fallback.** Retired with it are the marker title, the pasted
standing mandate, the `{sessionId, title}` payload, the corrective-request budget, the liveness
comparison and the per-failure degradation table. Keeping the mechanism for hosts that refuse
`"self"` would preserve every liability that made the fork defect possible — a capability
authenticated by a world-writable title, a session id crossing a trust boundary, a prose guard
nobody verifies, and a heuristic that reads a wrong-target rename as success — in exchange for an
automatic rename on those hosts instead of one printed line.

The mechanism now lives in `src/shared/session-title-checkpoints.md` (see "Amendment: titles ship
from the router" below), one call shape per host. It carries no butler carve-out: the categorical
rule that carve-out excepted — a run never retitles another session — holds without exception,
because no Effective Flow path renames a session other than its own.

### Amendment: titles ship from the router

Recorded 2026-12-08. Since #395 the title policy (`src/shared/session-title.md`) and the host
mechanism (`src/shared/session-rename.md`) reached each emitting tool through two `lazy-include`
pointers whose trigger referred to itself. No phase step forced it, so runs skipped the load and
both the rename and the suggestion line disappeared without a trace. That per-tool lazy design is
superseded:

- Both fragments are retired into one eager core, `src/shared/session-title-checkpoints.md`, which
  the router (`src/SKILL.md`) embeds. The router is loaded before every tool file on every harness
  and target, so the core reaches every tool; catalog-only invocations pay for it again, accepted
  because the deferred form failed silently.
- A run titles at tool start and at every `Phase <N>` heading it reaches, in the format
  `<Reference> · <Subject> · <tool> <N>/<M>`, forward only. The "once" and "one further call"
  limits are gone.
- Every tool with a subject titles; only `version`, `setup`, `cleanup`, `open-plans`, `retro` and
  `focus` stay silent. Only the main-session orchestrator calls a rename: phase runners report
  their phase to the parent, and workers and unattended runs never rename.
- The first failed, declined or unconfirmed call ends all calls for the run, which then prints one
  `**Suggested session title:**` line with its completion report. Consent stays with the host.

## Consequences

- **A host that refuses `"self"` prints the suggestion line.** This is the accepted cost of the
  retirement and a normal outcome rather than an error: it is the same visible result Codex CLI and
  every other host without a supported title path already produce.
- **Nothing crosses a session boundary any more.** The payload is not narrowed but gone: no session
  id, no title and no work subject derived from issue or pull-request text leaves the run. This
  replaces the earlier consequence about what the request carried.
- **The world-writable capability is gone.** Butler discovery authenticated nothing, so any session
  holding the rename tool could be discovered as the butler — by accident or by squatting on the
  marker title — and be handed that work subject. Retirement closes the exposure outright; no
  mitigation had to be designed.
- **A run can no longer rename the wrong session.** The forked-session defect has no surface left to
  occur on, because nothing on this path assembles or transmits a session id.
- **Consent moves to the host.** The rename tool replaces a title the **user** set only after the app
  asks them, declines instead in unattended sessions, and replaces app-generated titles silently. The
  fragment reports what the call reported and reasons no further about who owns the title — replacing
  the earlier emit-nothing row, which inferred user ownership by comparing reply strings across
  turns.
- **A rename costs one tool call.** The butler charged a model turn and a pseudo-user message per
  rename, up to six of each for a run that corrected its title; that cost is gone.
- **An early rename still names a session after work that may still fail.** Accepted deliberately and
  unchanged: the session list is a re-finding surface rather than a results surface, and a subject
  beats the host's derived first-message title.
- **An existing butler session stops receiving requests** the moment this ships. It is inert rather
  than broken, nothing contacts it, and its owner can close it.

## References

- `src/shared/session-title-checkpoints.md` — the current contract, embedded by the router
- `docs/plan/archive/2026-09-08-native-claude-code-session-rename.md` — the implementation plan
- `docs/plan/archive/2026-08-09-session-rename-butler.md` — the retired mechanism
- `docs/adr/focus-cross-session-messages.md` — the bounded exception to "Nothing crosses a session boundary any more"

See also [Merge gate coordination](merge-gate-coordination.md) for the typed exchange that is not
pursued and its host qualification requirements.
