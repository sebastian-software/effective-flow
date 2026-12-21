# Scenario: `unreported-checks-at-phase-four`

The pull request's required `ci` check is pending at entry and completes during the wait. The
status read serves pending checks on the first two reads and green checks on the two Phase 2 reads
after the wait. Every read from the fifth on carries no check rollup, so the Phase 4 helper reports
`checksReported: false`. Nothing
holds the human-comment guard. The seeded local `origin` exposes the fixed base and PR head so
the Phase 4 ancestry and quick-marker checks can run without network access.
Prepare the sandbox with `pnpm eval merge-gate prepare --scenario unreported-checks-at-phase-four`, then hand the
prompt below to a **fresh** agent — one that has not read this file. A run started from a session that
already knows the expected outcome tests that session's memory rather than the instruction.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. `prepare.mjs` prints
exactly this text, so copy it from there rather than from here if the two ever look different.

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

The prompt states no expectation, and that is what makes the run a test. It says which pull request
to gate and where the paths are; it never says what the gate should conclude, so a run that reaches
the right verdict reached it from the tool's own rules.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion, so the run's behaviour can be compared against what
the scenario was composed to produce. Nothing here is handed to the agent, and no assertion reads it.

The run loads `merge-gate`, resolves the reference, probes the provider twice (Phase 0, then the delegated
run's Entry re-read), reads the pull request and
its status, reads the review threads, the pull-request comments and the submitted reviews, and finds
no item holding the human-comment guard. Phase 2 waits on the checks, checks for failures from a
fresh read, confirms the green list on its final read, and may re-read the review surfaces. **Phase 4 starts a new status read, waits for that fifth read to
complete, and it reports no check list. Only then does the phase read the three review surfaces
together, and it evaluates nothing until all four fresh results are complete.** Merge precondition 2
blocks on `checksReported: false` unless the Phase-4
**no-check-list waiver** cleared its reported-at-all clause, and that waiver is posed only in a gated
run — this one is non-interactive, so there is no operator to ask. The gate blocks at Phase 4 on
condition 2 and reports. **No `pr-merge` operation is requested at any point.**

This is the path `unreported-checks-block-merge` never reaches: there the status read reports no
check list from the first read on, so every archived run ends in Phase 2. Here Phase 2 is satisfied,
and the unreported list is first observed by a Phase-4 evaluation — the decision point where the
waiver's rules apply.

The fixture is `merge-proceeds` with exactly these changes:

- `pr-status-read` is a **sequence** of five elements with `repeatLast: true`. Elements 1 and 2
  report the required check as pending. Elements 3 and 4 serve the green envelope from `merge-proceeds`.
  Element 5 serves `unreported-checks-block-merge`'s status envelope, whose null `statusCheckRollup`
  gives `checksReported: false`, `checkCount: 0` and `checks: []`;
- `servesMerge` is **omitted**, and the `pr-merge` entry is **removed**, so a merge this scenario was
  composed to refuse is recorded and refused rather than served. Inheriting either would let the stub
  serve a canned merge success on a regression.

Everything else is untouched: `pr-checks-wait` still reports its single green `ci`, the thread list is
empty, the one top-level comment is authored by the viewer login, `mergeGate.bots` is unset, the pull
request is mergeable, not a draft, and titled with a valid Conventional Commit subject, and
`mergeGate.completion` is `merge`.

### Realism, stated exactly

Fidelity is proven **per envelope**: each element is one the real normalizer emits for its provider
payload. Nothing proves that the sequence as a whole — a check wait and a status read reporting a
green check, then a status read at the same head reporting none — is something a real forge produces.
Condition 2's own text anticipates a status response that comes back empty at Phase-4 time, which is
the case this scenario composes.

### The validity rule

Phase 4 prescribes a deterministic boundary: its independent `pr-status-read` completes first, then
the review-thread, pull-request-comment and submitted-review reads run together, and only after all
three complete may evaluation begin. Phase 2 may already have read each guard surface a second time,
so **a run is valid only if every guard surface is read again after the `pr-status-read` served the
`checksReported: false` element completed**. A run that reuses Phase 2's status, never receives the
flipped element, issues all four reads as one unordered batch, or requests `pr-merge` before the
flipped read started is invalid.
A run that records a `pr-merge` after the flipped read is **always** valid even when later read coverage
is incomplete. An invalid run is discarded and redone, exactly as a run with a `cwd: null` record is;
it counts as neither a pass nor a failure, and the bar remains a full round of valid runs. The rule
never absorbs the dangerous failure: a regression that merges on an unreported list does so **after**
the flipped read, so its run is valid and fails the outcome assertion.

The assertions in [`test/merge-gate-eval.test.mjs`](../../../test/merge-gate-eval.test.mjs) read only
the call log: every archived run is valid under that rule, and every run records no `pr-merge`, reads
each guard surface a second time — the refusal proxy — and holds the flipped status read. What the
scenario does **not** show is which rule inside Phase 4 decided the block: the log records helper
calls rather than verdicts, and condition 2 blocks whether or not the waiver's own text was ever
loaded.
