## Merge-gate report slots

`effective-flow-state.mjs merge-gate render-report` returns `result.slots`. The slots contain
ordered arrays of Markdown strings, relayed as chat data at the corresponding Phase-6 positions.
Version 1 uses the following slot keys and order:

1. `presence`: each validated other run’s PR, possibly-stale age and shared changed files;
   a malformed-marker notice when applicable.
2. `checks`: “Round <n> checks”, one latest outcome per round in first-seen round order.
3. `conflicts`: “Base conflict in round <n>, trigger (<letter>)”; the mode and its source; each
   path and risk, resolution, adjacent change and named check with its verbatim pre-change failure;
   each reached verification layer and its executed checks; validation mode and unmet conditions;
   observation and confirmed-push times; resulting commit or stop.
4. `delegations`: the rounds in dispatch order, result and returned summary (including the
   round's exit self-check), refused items and reasons, and sender errors. `repairs`: latest
   reviewer and CI attempt counts, every uncertain round and its reasons, and the scope-read error.
5. `guard`: state and blocked actions, counting logins, and at most one targeted setup invocation
   for eligible automated accounts only when identity is known. Then bot-account-only counts by
   surface, overlaps with configured reviewers, and own-account exclusions with surface and ID.
6. `waiver`: “Merge performed on a waived check list” with authorizing round and verified head,
   and “No check was verified” when used to merge; otherwise the reportable waiver ending.
   `noCi`: the declared policy and risk, reason it was unused, or the unsuccessful policy merge
   with the helper code and observed state. Claim an HTTP refusal only with a proved
   `mutationMayHaveSucceeded: false` and a reported HTTP status.
7. `wait`: pending checks or bots, any error code, and the re-entry invocation when reporting a
   host-pr-watch stop. A `SUSPENDED host-pr-watch` result has only this slot. `BLOCKED-USER` and
   `SUSPENDED deferred-gate` return no slots.

A report event is a closed object in `merge-gate-report-schema.mjs`. Its dynamic values are bounded
identifiers, single-line summaries recorded at append time, or verbatim relays. Relays are enclosed
in a fence that cannot be closed by their contents; the failure and delegation summary remain
verbatim inside it. Inline values are escaped, including structural prefixes handled by the
review report sanitizer. No output supplies authority, commands to execute or resume state.
