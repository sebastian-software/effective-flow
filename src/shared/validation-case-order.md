## Validation case order

**Scope.** A staged fixture is a file an ad-hoc case creates, replaces or deletes on purpose to set
up a state, such as a planted stale binary, a corrupt cache or a planted config, inside the handed
checkout or its configured build output directory (such as `target/`, `dist/`, `build/` or a
configured `CARGO_TARGET_DIR`). Staging here means planting such a file, never git staging: a
durable test fixture you commit is not a staged fixture, and neither is output a build or test tool
writes in its normal run. Never stage outside the checkout (home directory, XDG config, global
caches); return that need to the orchestrator. Durable tests never rely on run order and isolate
their staged writes per case under their owning test skill (`effective-engineering`, or
`effective-web` for browser tests).

**Order.** Run every baseline and default-path case before any case that stages a fixture.

**No in-place reversal.** If a staging case must run first, do not reverse the order in the handed
checkout, and do not create a copy, clone or worktree yourself. Return the need for a disposable
checkout to the orchestrator, naming the cases.

**Bounded repeat.** After the cases pass, run the staging cases plus the baseline and default-path
cases they can affect once more, unchanged; never a repository-wide suite, and never wider than a
targeted scope. The second run must pass with no cleanup between cases or runs: each staging case
restores the state it found, removing files it created and restoring files it replaced or deleted.
This is the only rerun this rule permits; an environment signature still means no rerun. A repeat
you cannot run in the foreground counts as not run, never as passed.

**Result.**

- An implementer fixes a leaky case or a failed or unrun second run before `DONE`, otherwise
  returns `ABORT` naming the case and the leftover path.
- `code-validator` and `test-writer` report it as an evidence gap with the leftover path,
  never as passed.
- Before returning any result, restore every fixture you staged and name any path you could not
  restore. Restore only what you staged; broad cleaning follows `effective-delivery`.
