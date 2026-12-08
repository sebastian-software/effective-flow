**Check exit status.** A check passes only when the complete project command exits with status 0.
The project command is the one the project defines, such as `pnpm lint`; one step of a compound
script (`oxlint` alone for `oxlint && eslint`) is not that check. Nothing that replaces its exit
status may follow it in the same call: no pipe, no trailing command; `&&` grouping and redirecting
the whole output are allowed. A completed foreground command whose tool result shows no error or
nonzero status counts as exit 0; a killed, timed-out or backgrounded command without a completion
notice, or one whose status the host does not show, has no known exit status and is no pass: report
it in your own failed or skipped form. Decide on a log before starting a check with long expected
output: the handed `logPath`, otherwise a fresh private directory (mode 0700) in the system
temporary location, never inside a checkout or under `.effective-flow/`; read it in a separate
call, otherwise read the full output the harness kept. Never rerun a check only to read its output;
when one is rerun for another reason, the last complete run counts and the report names both. A
focused run (one test file, a filter) is reported as focused with its exact command and exit code
and never stands in for the project check. A handoff asking for a summary shortens only what is
shown, never the command or how its exit status is read. A gate run under `top-level-gate-run` is
judged by the exit code that contract records; a check returned unrun under that contract's
top-level deferral is reported as deferred, with no exit code. The result report names each
check command, its working directory when that is not the project root, and its exit code.
