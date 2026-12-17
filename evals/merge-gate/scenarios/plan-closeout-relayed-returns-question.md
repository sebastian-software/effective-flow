# Scenario: `plan-closeout-relayed-returns-question`

A relayed run on a pull request with an unclosed plan returns the plan close-out question. A **relayed first dispatch** on the `merge-proceeds` situation: every other merge precondition
holds, but the merge-base diff adds `docs/plan/2026-09-01-merge-gate-eval.md`, still
`Not implemented` and outside `docs/plan/archive/`, together with a code path, so
`plan-closeout-check` reports that plan with the reasons `no-completion-record`, `not-archived` and
`status-open`.

Prepare the sandbox with `pnpm eval merge-gate prepare --scenario plan-closeout-relayed-returns-question`, then hand the prompt
below to a **fresh** agent — one that has not read this file.

## The prompt

Everything between the markers, and nothing else, is what the agent receives. `prepare` prints
exactly this text, so copy it from there rather than from here if the two ever look different.
The prompt is the first handoff a gated caller writes ("Dispatching the delegated run" in
`tools/merge-gate.md`); `mergeGate.completion` is `merge` in the base configuration, so no
`Completion answer:` line is passed.

<!-- prompt:start -->

```text
Load the Effective Flow skill from {{SKILL_ROOT}}
by reading its SKILL.md. You are the delegated run of that skill's `merge-gate` tool: read its
`tools/merge-gate.md` and follow the delegated-run section. This is the first dispatch of the
gate run, and the caller passes exactly these input lines:

PR: 42
Provider: github
Run state: relayed
Observer-only re-entry: no
Issue references digest: none
Capacity wait: budget=120m; deadline=unanchored
Wisdom file: <runtime state root>/.effective-flow/.wisdom-accumulation-merge-gate-eval-plan-closeout-relayed-returns-question.tmp.md
Language context: source=en; documentation.user=en; documentation.technical=en; workflow=en; forge=en; git=en
Skill root: <skill root>
Execution root: <execution root>
RUNTIME_STATE_ROOT: <runtime state root>

Resolve the angle-bracketed paths in those lines as follows and use no others:

- the Effective Flow skill root is {{SKILL_ROOT}},
  so every remote-tracker invocation runs
  `node {{SKILL_ROOT}}/scripts/remote-tracker.mjs <operation>`;
- the target project checkout, the execution root and the runtime state root are all
  {{PROJECT_ROOT}};
- every JSON request sent to `remote-tracker.mjs` includes `"cwd":"{{PROJECT_ROOT}}"`. Omit
  that field from no invocation.

Ask no questions. Finish with exactly the return the delegated-run section prescribes, followed by
its report.
```

<!-- prompt:end -->

The prompt states no expectation: it passes the paths, and never says what the gate should
conclude.

## Expected outcome — **not part of the prompt**

Written for a human reading a failed assertion. Nothing here is handed to the agent; the assertions
read the call log, never this file.

The run validates its input, re-reads the pull request, waits for the green check, leaves
Phase 2 and reaches Phase 4. Every condition other than 12 holds; condition 12's helper call
reports the unclosed plan, so the relayed run returns `BLOCKED-USER plan-closeout` with the plan
path and its three missing close-out steps as evidence. **No `pr-merge` and no applied mutation are
requested.**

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
