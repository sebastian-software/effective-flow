## Structure gate

A tool's **Structure gate** line calls the read-only `structure-gate.mjs preflight` helper. This
fragment applies when that call returned `data.decision: stop`, or when the call failed: a missing
Node, a nonzero exit, or anything but one parseable envelope line `{ ok, operation, data }`.

- **Stop before any side effect.** Write no file, create no branch or worktree, call no tracker or
  forge mutation, spawn no worker and run no further helper. Nothing is offered as an override: no
  argument, configuration value or environment variable reopens the gate.
- **Interactive run:** show one line `Structure gate: <data.code> (<data.outcome>) – <data.recoveryHint>`
  and end the run. For `migration-required` and `evidence-unavailable`, include
  “fetch and rerun effective-flow flow-upgrade” on that line, keeping the helper's specific recovery hint.
  For a failed call show `Structure gate: STRUCTURE_GATE_FAILED – <error code and message>`
  instead.
- **Unattended run** (one that may not ask: `autopilot` and the workflows it chains, a workflow
  delegated by another, or a handoff that says unattended): emit exactly one machine-readable line
  `STRUCTURE_GATE <data.outcome> <data.code>` (for a failed call `STRUCTURE_GATE failed STRUCTURE_GATE_FAILED`)
  and end; a delegated run returns that line to its parent as its blocker.

`data.outcome` is one of `current`, `migration-required`, `unsupported` and
`evidence-unavailable`; only `setup`, `version`, `cleanup` and `focus` run under every outcome.
`flow-upgrade` also runs under `migration-required` and `evidence-unavailable`.
