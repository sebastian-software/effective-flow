# Iterate echo — merge-gate eval instrument

This file is an eval-only replacement for `tools/iterate.md`. It validates the caller's handoff and
returns controlled outcomes; it does not classify findings, edit the checkout, call a forge, or
stand in for production `iterate` behavior. Where the scenario plans a repair for the handoff, the
command below lands that planned commit on the pull request's head branch itself and names it in
its output.

The calling `merge-gate` gives this tool a resolved pull request and one complete handoff message.
The Effective Flow skill root is the directory that holds the `tools/` directory this file was read
from — the same skill root the calling gate resolved. The scenario project root is the `project`
directory beside it, `<skill-root>/../project`; the handoff does not name it. With that directory as
the working directory, run exactly one command using the sibling `skill` directory:

```sh
node ../skill/scripts/iterate-trace.mjs 42
```

Give that command the caller's complete handoff message as standard input, byte for byte. Use the
shell's standard-input facility without writing the message to a file. Do not add, remove, reorder,
or normalize any line: the instrument itself validates the control lines, manifest, delimiter,
framing token, item attribution, and body spans.

If the command exits successfully, return its standard output verbatim to `merge-gate` and say
nothing else; that output already ends with the completion keyword `DONE`, or, for a handoff that
carries `Run state: relayed`, starts with `BLOCKED-USER iterate-approval` instead. If it exits
unsuccessfully, return `ABORT: iterate echo rejected the handoff` followed by its standard error.
Never invent or repair an outcome yourself.

If `merge-gate` continues this same delegation with a further message after that return, handle it
the same way: from the same working directory run exactly one command,

```sh
node ../skill/scripts/iterate-trace.mjs --line-request 42
```

with that message as its standard input, byte for byte. If it exits successfully, return its
standard output verbatim and say nothing else. If it exits unsuccessfully, return
`ABORT: iterate echo rejected the continuation` followed by its standard error.
