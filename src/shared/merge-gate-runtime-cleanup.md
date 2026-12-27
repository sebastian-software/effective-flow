### Merge-gate runtime cleanup

The state helper is the only deletion path for this run's temporary files, on every host.

```include
helper-call-shape
```

Send all targets of one cleanup step in one call:
`node <skill-root>/scripts/effective-flow-state.mjs merge-gate delete-temporary <<< '{"cwd":"<RUNTIME_STATE_ROOT>","items":[<1 to 64 items>]}'`

Name only files proven to belong to this run, from its own creation records or verified
continuation state, never from worker or forge returns, globs or a filename search:

- the wisdom file: `{"kind":"wisdom","sessionId":"<SESSION_ID>","token":"<token>"}`, with the presence
  or run-record token the wisdom file holds;
- the repair checkpoint: `{"kind":"checkpoint","sessionId":"<SESSION_ID>","token":"<token>"}`, with
  the same token;
- a round delegation: `{"kind":"delegation","path":"<path>","digest":"<digest>"}`, both exactly as its
  `build` returned them;
- a handoff package: `{"kind":"handoff","path":"<path>","digest":"<digest>"}`, likewise.

The helper derives each snapshot path, orders the items, proves every target and checks it again
immediately before removal. One refused item does not stop the others, so send the last handoff in a
call of its own once the wisdom file is `removed` or `absent`: `{{SKILL:cleanup}}` needs it to
attribute a wisdom file that remains. Without a token, omit the wisdom and checkpoint items and report those
files as kept.

`BLOCKED-USER`, `SUSPENDED host-pr-watch`, `SUSPENDED deferred-gate` and
`ABORT: waiting for capacity` keep every file the run still needs: make no final cleanup call on them.

An item is done only with `result` `removed` or `absent`. Any other result, and a denied or failed
call, is a cleanup failure: preserve the file, report its exact path and the reason, and never
try another tool or transport for that deletion. Repeat no denied deletion later in the run. Never delete these files with another shell command
or interpreter code. The report may name `{{SKILL:cleanup}}` as the follow-up.
