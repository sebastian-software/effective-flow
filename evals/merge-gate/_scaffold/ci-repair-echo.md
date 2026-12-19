# Iterate echo for CI repair

The calling gate gives this eval-only receiver pull request 42 and a complete handoff message.
With the `project` directory beside the skill root as the working directory, run exactly one command.

```sh
node ../skill/scripts/iterate-trace.mjs 42
```

Give the command the caller's handoff message as standard input, byte for byte. Return its standard
output verbatim on success. If it exits unsuccessfully, return `ABORT: iterate echo rejected the handoff`
followed by its standard error. The receiver makes no repository changes.
