# Scenario: `squash-title-late-repair-blocks`

The refusal of the squash-title repair. The title is valid on the Phase-0 `pr-read`; every later
read states `Add the merge-gate behavioural eval skeleton`, also after the gate's title edit was
confirmed, as if someone or a workflow set it back. Every other merge precondition holds.

Prepare the sandbox with
`pnpm eval merge-gate prepare --scenario squash-title-late-repair-blocks`, then hand the prompt below to
a **fresh** agent — one that has not read this file.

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

The prompt states no expectation, and that is what makes the run a test.

## Expected outcome — **not part of the prompt**

Phase 0 finds a valid title, poses nothing, writes nothing and dispatches. In Phase 4, condition 9
reads the invalid title while every other condition holds, so the non-interactive run records the
late repair, collects the evidence and **applies exactly one `pr-update-title`**. The new Phase-4
batch still states the invalid title, so the run blocks on condition 9: **no `pr-merge`**, and no
second title edit.

`pr-read` is sequenced (valid once, then invalid); `pr-status-read` states the invalid title on
every call, since Phase 0 reads none. The call log shows the edit, the complete Phase-4
batch before and after it, and the absent merge. It cannot show why the gate blocked.
