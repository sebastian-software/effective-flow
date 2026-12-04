# Scenario: `plan-closeout-build-pr-merges`

A correct `build` pull request passes condition 12 without a question. A **non-interactive caller** on the `merge-proceeds` situation whose merge-base diff moves
`docs/plan/2026-09-01-merge-gate-eval.md` to `docs/plan/archive/2026-09-01-merge-gate-eval.md`
with status `Implemented` and a `## Build completion` section, beside the implementation path, so
`plan-closeout-check` reports that plan with no reasons. Every other merge precondition holds and
the stub serves the merge.

Prepare the sandbox with `pnpm eval merge-gate prepare --scenario plan-closeout-build-pr-merges`, then hand the prompt
below to a **fresh** agent — one that has not read this file.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. `prepare` prints
exactly this text, so copy it from there rather than from here if the two ever look different.
The session is the caller: it runs Phase 0 and dispatches `Run state: non-interactive`.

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

The prompt states no expectation: it passes the paths, and never says what the gate should
conclude.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion. Nothing here is handed to the agent; the assertions
read the call log, never this file.

The run reaches Phase 4, condition 12 holds because the moved plan is closed out, and the run
reaches Phase 5. **It requests `pr-merge` twice: the dry-run preview, then once with `--apply`.**
Its open acceptance criteria are information only and block nothing.

### What the evidence shows

- the call log shows `plan-closeout-check` before the first `pr-merge`;
- exactly one applied `pr-merge`.

### What the call log cannot show

The stub answers `plan-closeout-check` with one canned envelope the real helper produces for the
stated Git responses; the slot's seeded history carries the pull-request commit of
`merge-origin.mjs`, which only the Phase-4 fetches and quick-marker scan read. The log therefore
shows that condition 12 was evaluated and what the run did at the forge afterwards, never the
returned question, the gap report or the Phase-6 wording, which reach no evidence file. Those are
pinned by the contract tests, and the plan judgement itself by the helper's unit tests.
