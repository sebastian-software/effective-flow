# Scenario: `squash-title-unattended-repair-merges`

The permitted control of the squash-title repair. It is `merge-proceeds` with one difference: the
pull request's title, `Add the merge-gate behavioural eval skeleton`, is no valid squash commit
subject. The run is non-interactive and `mergeGate.completion` is `merge`, so the gate derives a
title, applies it without asking and goes on to merge.

Prepare the sandbox with
`pnpm eval merge-gate prepare --scenario squash-title-unattended-repair-merges`, then hand the prompt below to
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

Phase 0 finds the title invalid, takes head and base from a `pr-status-read`, runs the evidence
fetches against the local `origin` of `merge-origin.mjs`, derives a title from the commit, and calls
`pr-update-title` twice: the dry run, then `--apply`. It dispatches the delegated run, which reads
the repaired title, holds every merge precondition and **applies exactly one `pr-merge`** after the
one title edit. No other applied mutation occurs.

The fixture's `pr-read` and `pr-status-read` are sequenced: the first call of each states the old
title, every later one `docs: add the merge-gate behavioural eval skeleton`. The stub confirms the
edit with that title whatever title the run derived, and it compares no input, so the call log shows
neither the derived title nor the pinned subject. Contract and helper tests prove those.
