## Classify-only validation

**Owned lines:** `Validation scope: classify-only`.

Under the handoff line `Validation scope: classify-only` you classify a gate the orchestrator already
ran. The handoff names the gate's commands and working directory, its log path, its exit code, its
tree binding (`HEAD`, index tree, working-tree content digest) and the site's attribution inputs,
such as `Failure attribution:` and expected-failure lines. This scope replaces the mode mapping:

- Confirm the checkout matches the tree binding: recompute `HEAD`, the index tree and the content
  digest by the recipe the handoff carries, covering the raw, unfiltered contents of tracked and untracked
  files and never only the status, and compare all three; on a mismatch return `ABORT: tree mismatch`.
- Read the log and run nothing: never rerun the gate, any member of it or any other check.
- Take each command's terminal state from the log and the exit code, classify environment
  signatures with your contract's signature classes, and apply the handed attribution as its own rule states. A
  failure whose identity the log does not expose is real.
- A command is `not executed (capacity)` only when the log, or a launch record file the handoff names,
  holds the structured launch metadata `environment-signature-classes` demands for exactly this
  attempt. Return that without a retry: the top-level thread is the executor. Without this proof the
  command keeps its other classification.
- Return the normal Effective Flow result for those commands, quoting only the decisive diagnostics
  from the log; an unreadable or truncated log is an evidence gap, never a pass.
