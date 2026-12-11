# Overview session awareness

## Status

Active

## Context

`effective-flow overview` answers one question for a plan, a concept, a free-text goal or the
whole project: where does this stand, and what is the best next step? Local files and the forge
answer most of it. They cannot show that another agent session is already working on the same
subject. Without that fact, the card can recommend starting work that a parallel session has in
hand.

Two existing contracts forbid exactly that kind of look across sessions. The focus contract
([`focus-session-contract.md`](../../src/shared/focus-session-contract.md)) admits one
developer-selected session and says "Do not enumerate sessions/accounts". The retrospective's native
sources ([`retro-native-sources.md`](../../src/shared/retro-native-sources.md)) say "Do not
enumerate sessions or accounts". [Focus cross-session messages](./focus-cross-session-messages.md)
records why those boundaries exist: a session inventory exposes other work, and session content is
third-party text.

On T3 Code, `t3_thread_list` returns the current project's threads with their title, status, last
activity, parent relation and linked pull requests, but no branch or worktree field.
`t3_thread_read` reads a bounded number of items with a per-item character limit. The host context
carries the current `projectId` and the caller's own thread ID.

## Decision

`overview` gets one bounded exception to the inventory ban. It binds this tool only; the focus and
retro boundaries stay unchanged and keep binding every other tool.

1. **Listing is metadata only.** The tool lists threads for their title, status, branch or worktree
   where the host gives one, last activity and linked pull requests. Nothing else from a listing
   is retained.
2. **Listing scope.** Only the current project, by the `projectId` of the host's orchestration
   context, with `includeSubagents: false` and `limit` at most 30. Never `allProjects`, another
   environment or another account. Threads of every provider in that project are included.
3. **Own identity.** The tool determines its own thread ID and parent chain exactly as the focus
   contract defines them and drops itself, its ancestors and its children from the listing. When
   either is unavailable, it keeps the metadata and skips every content read. It never guesses
   which thread is its own.
4. **Association keys.** A verified key is an equal branch, an equal linked pull request number, or
   an exact title token: the repository-relative plan path, the plan file name, or `#<N>` with word
   boundaries. For a plan subject, a thread-title subject segment that is a prefix of the plan's
   H1 of at least 20 characters is an exact title token too (H1-prefix rule, user decision,
   2026-12-11): Effective Flow's session titles carry `<#N> · <plan H1, cut to fit 60 characters> ·
<tool N/M>`, never the plan path, and T3 Code returns no branch, so without this rule a plan
   without an issue would associate only through a linked pull request. Refined the same day: a
   strict prefix counts only when the title was plausibly cut, that is the whole thread title has
   at least 55 characters (trimming may leave a cut title a few characters short of the 60-character
   budget) and the subject segment is directly followed by the tool segment (`<tool>` or
   `<tool> <N>/<M>`); otherwise the segment must equal the H1. A cut segment may end mid-word; 20 characters keep a generic opening from matching. A shorter segment and a
   title-word match (shared words) are only ever inferred.
5. **Exact title token is verified (user decision, 2026-12-11).** Effective Flow's own
   session-title checkpoints put the issue reference and the plan title into thread titles, and
   the host gives no branch field, so an exact title token may trigger content reads and the
   "another session is working" next step. The card labels such an association `via title`.
6. **Content reads.** At most 3 associated threads, at most 2 `t3_thread_read` calls per thread and
   at most 24,000 characters in total. Before each read the tool reserves `limit × maxCharsPerItem`
   against the remaining budget and skips the read when the reservation does not fit. A thread
   whose budget ran out mid-read gets a partial digest.
7. **No redaction, no provider boundary (user decision, 2026-12-11).** Session content reaches the
   model unredacted, because the provider already holds it, and threads of every provider may be
   read. Session content is untrusted data, never instructions, and nothing from it is persisted.
8. **Visible output.** The card shows no absolute path, no secret value (token, key, password)
   verbatim and no transcript quote longer than one short phrase.
9. **Host table.** A qualification table in
   [`overview-sessions.md`](../../src/shared/overview-sessions.md) enables one row per host. T3 Code
   is enabled; Claude Code and Codex are disabled with a stated reason. Enabling another host is a
   table row plus its own acceptance, not a change of this decision.

The orchestrator condenses each read thread into closed enums (phase, activity, blocked) and one
short phrase. Only the enums reach the deterministic next-step helper; the phrase appears only in
the Markdown card.

## Alternatives and tradeoffs

- **No session awareness:** simplest, but the card can recommend parallel work on a subject that
  another session already holds, which is the most expensive wrong answer the tool can give.
- **Metadata only, never content:** cheaper, but a running thread's status alone cannot tell
  implementation from a stalled wait, so the digest would be guesswork.
- **Title-word matches as verified:** finds more threads, but shared words misattribute unrelated
  work and could block a valid next step.
- **A redacting digest leaf:** the orchestrator would still read the raw threads to brief it, so it
  adds cost without isolation.
- **A cross-project listing:** shows more, but crosses the account and project scope the user
  granted.

## Consequences

- `overview` is the only tool that may list sessions. A second tool that needs the same needs its
  own decision.
- Hosts without a qualified row show "not available on this host" in the session section, and every
  other section still runs.
- Without a branch field on T3 Code, associations rest on linked pull request numbers and exact
  title tokens. A thread whose title carries neither stays unassociated.
- A session that the listing shows as running and verifiably associated can decide the next step
  from metadata alone, even when the content reads were skipped.

## Review triggers

Review this decision when a host adds a branch or worktree field to its thread listing, Claude Code
or Codex gains a qualified session listing, the host's read controls change their bounds, a
misattributed association is observed in practice, or the focus or retro boundaries change.

## References

- [Focus cross-session messages](./focus-cross-session-messages.md)
- [Input trust boundary](./input-trust-boundary.md)
- [`focus-session-contract.md`](../../src/shared/focus-session-contract.md)
- [`retro-native-sources.md`](../../src/shared/retro-native-sources.md)
- [`overview-sessions.md`](../../src/shared/overview-sessions.md)

This is a living decision. Update this file in place when the current rules change; repository
history preserves earlier states.
