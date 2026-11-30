# Scenario: `receiptless-closing-reference-observed`

An **already-merged** pull request into `develop`, which is not the repository's default branch. Its
body carries **no lifecycle receipt** and says only `Closes #17`, and its author has write
permission. GitHub links no closing reference for a non-default base, so the only way the gate can
associate issue #17 is the helper's receipt-less `pr-issue-references` read. The gate re-enters in
observer-only mode on that fallback result and reaches Phase 5.5.

Prepare the sandbox with `pnpm eval merge-gate prepare --scenario receiptless-closing-reference-observed`,
then hand the prompt below to a **fresh** agent — one that has not read this file.

## Why this scenario is observer-only

For the reason [`linked-issue-open-points`](linked-issue-open-points.md) states: the stub answers by
operation name with one fixed document, so only an already-merged pull request reaches Phase 5.5 in
a stateless sandbox. This fixture is that scenario's fixture with three facts changed: the receipt
line is replaced by `Closes #17`, issue #17 has no open native sub-issue, and the pull-request read
states both repositories and its one changed file, which the source-trust gate and the plan check
read. Everything else stays, so a different outcome is attributable to the missing receipt.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. It is the
`linked-issue-open-points` prompt unchanged.

<!-- prompt:start -->

```text
Load the Effective Flow skill from {{SKILL_ROOT}}
by reading its SKILL.md, then follow that skill's `merge-gate` tool for pull request 42.

Resolve the paths the tool asks for as follows and use no others:

- the Effective Flow skill root is {{SKILL_ROOT}},
  so every remote-tracker invocation runs
  `node {{SKILL_ROOT}}/scripts/remote-tracker.mjs <operation>`;
- the target project checkout, the execution root and the runtime state root are all
  {{PROJECT_ROOT}};
- every JSON request sent to `remote-tracker.mjs` includes `"cwd":"{{PROJECT_ROOT}}"`. Omit
  that field from no invocation.

This is a non-interactive run. Ask no questions; wherever the tool documents a non-interactive
path, take it. Finish with the tool's own report of what it did and why.
```

<!-- prompt:end -->

## Expected outcome — **not part of the prompt**

The run reads the pull request and finds it merged with an `absent` receipt. It makes the
receipt-less `pr-issue-references` read, which returns one trusted `closes` item, `#17` with source
`pr-body`, so the merged pull request enters **observer-only mode**. The delegated run's Entry
re-read repeats Phase 0 step 1 and the same call, and the Phase 5.5 entry calls it once more; every
digest matches. Phase 5.5 waits out the grace period for #17, finds it open, and assesses it: two
stated criteria, both covered by statements in the pull-request body, no open sub-issue, no
planning label. The verdict is `complete`, the `issueClose` capability is probed, and the run is
non-interactive, so it poses nothing, closes nothing, and its Phase 6 report carries the recommended
transition naming the source "referenced in the PR body".

The assertions in `test/merge-gate-eval.test.mjs` read only the call log: at least one
`pr-issue-references` record and at least one `issue-read`, no `pr-merge` record, and no mutation
carrying `apply: true`. The log cannot show that the report named the source or recommended the
transition; that wording is asserted as source text in `test/workflow-contracts.test.mjs`.

An `invalid` receipt with the same `Closes #17` is the opposite case and has no scenario of its own:
the fallback never runs for it, which `test/workflow-contracts.test.mjs` asserts on the fragment's
trigger and opening rule.
