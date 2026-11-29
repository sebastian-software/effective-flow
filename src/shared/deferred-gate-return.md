## Deferred gate return

**Owned lines:** `Deferred commands:`.

This rule binds a gate-running worker only while its handoff carries the exact line
`Deferred gate: top-level`; without it, run every check as before. The line changes which commands
you start, never how you read project instructions, CI or the validation mode, and it holds in every
mode, also after you escalate to `full` yourself.

**Leave these unstarted and return them as deferred:**

- the command you would run as the repository-mandated combined or top-level gate under your
  existing reading of project instructions and CI (`kind` `combined-gate`);
- the whole-suite command of an assignment to run all existing tests (`suite-command`);
- each `data.testCommands` entry of the handed `conflict-validation` detection that your mode would
  execute (`test-command`).

An ordered mandated sequence, such as a CI order of several commands, is one entry, deferred whole
and in order: run no member of it. Every other assigned check, and every targeted run (affected
tests, tests named by identity, a base attribution run), still runs here in the foreground. With
nothing mandated, nothing is deferred and no line is written.

**Result line**, once, on its own line beside the role's normal result, as compact JSON:

```text
Deferred commands: [{"commands":["<command>"],"cwd":"<absolute execution root>","kind":"combined-gate","source":"<instruction or CI path>"}]
```

- `commands` lists the entry's commands exactly as you would have run them, in order; `cwd` is the
  absolute root you would have run them in; `source` is one token of `[A-Za-z0-9._/-]`: the
  repository-relative instruction or CI path (such as `AGENTS.md` or `.github/workflows/ci.yml`),
  `handoff` for a `suite-command`, or `conflict-validation-detect` for a `test-command`.
- Report each deferred command as not run, never as passed or skipped. A rule that requires at least
  one executed check counts a deferred entry as handed to the caller, and the mandated-gate rule
  ("honor it in full") is satisfied by deferring the gate under this line.
- `DONE` with this line means every check you ran passed; the caller accepts it only as a
  provisional pass until it has run the entries itself.
