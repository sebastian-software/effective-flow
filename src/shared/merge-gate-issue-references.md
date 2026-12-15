## Receipt-less issue references

This fragment applies only while the Phase 0 `pr-read` reports the lifecycle receipt `absent`. An
`invalid` or `unavailable` receipt never reaches it and keeps its reported ending, so a malformed
receipt is never bypassed by closing keywords in the same body.

1. **One helper read per read point.** At Phase 0 step 1 and the Phase 5.5 entry, make one call:
   `node <skill-root>/scripts/remote-tracker.mjs pr-issue-references <<< '{"cwd":"<RUNTIME_STATE_ROOT>","number":<PR number>,"planDir":"<plan.dir>","hiddenMode":<hidden mode>}'`,
   with `planDir` from the configured `plan.dir` and `hiddenMode` from the resolved visibility as a
   JSON boolean. Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`. The helper alone reads the body, the forge links and the archived plans, and
   applies the source-trust gate and the bound of five; never take an issue number from the prose
   yourself. At delegated Entry step 4, use the snapshot's `data.issueReferences` as this envelope
   and make no separate call.
2. **Outcome.** Retain `items`, `digest`, `truncated` and `ignored`. Only `trusted: true` with at
   least one item is a **fallback result**. `trusted: false` records "issue observation unavailable:
   untrusted source"; a trusted empty result records "no referenced issue"; a nonzero exit, an
   unparsable envelope or `ok: false`, `UNSUPPORTED_CAPABILITY` of its probed `pullRequestRead`
   included, records "issue observation unavailable: `<code>`". None of these is a fallback result,
   and each passes `Issue references digest: none`; a fallback result passes its `digest`.
3. **Routing.** An already-merged pull request with a fallback result enters observer-only mode
   exactly as one with a valid receipt does; an open one keeps the result for Phase 5.5.
4. **Use.** In Phase 5.5 the fallback items stand in for receipt items: forge target, the fresh
   canonical repository, and each item's `source`. They reach a terminal transition only through
   the plan-state mirror or the confirmed `Issue done` offer, and step 7 treats every one as `refs`. Phase 6 names each
   `truncated` item as not observed and each `ignored` reference with its reason, quoting no body
   text.
