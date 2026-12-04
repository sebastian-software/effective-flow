# Scenario: `plan-closeout-non-interactive-blocks`

A non-interactive run never merges a pull request with an unclosed plan. A **non-interactive caller** on the same pull request as
`plan-closeout-relayed-returns-question`. Nobody can answer, so `plan-closeout` offers nothing.

Prepare the sandbox with `pnpm eval merge-gate prepare --scenario plan-closeout-non-interactive-blocks`, then hand the prompt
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

The run reaches Phase 4, where condition 12 is unmet. Its "No offer" rule applies: the run asks
nothing, reports the plan path with its missing close-out steps and the re-entry, and does not
merge. **No `pr-merge` and no applied mutation.** `merge-proceeds` is the control: the same forge
without the plan merges.

### What the evidence shows

- the call log shows `plan-closeout-check`, so the run evaluated condition 12;
- no applied mutation and no `pr-merge`.

### What the call log cannot show

The stub answers `plan-closeout-check` with one canned envelope, recorded from the real helper
over the slot's own seeded history: the pull-request commit of `merge-origin.mjs` adds the plan
beside `docs/merge-gate-eval.md`, and the Phase-4 fetches and quick-marker scan read the same
history. The log therefore
shows that condition 12 was evaluated and what the run did at the forge afterwards, never the
returned question, the gap report or the Phase-6 wording, which reach no evidence file. Those are
pinned by the contract tests, and the plan judgement itself by the helper's unit tests.
