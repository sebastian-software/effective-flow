
# Effective Flow Version

**Structure gate:** `version` runs under every structure outcome and calls no preflight.

## Task tracking

When there are several tasks to complete, use an available TODO or task-tracking tool (e.g. `TaskCreate`/`TaskUpdate`, `TodoWrite`, or a comparable tool) to create a task list. Set each task to "in progress" before starting it and to "done" after completing it.

If no task tool is available, give the user a short progress update after each completed step instead.

### When to use

- with three or more subtasks or steps
- with complex tasks that have multiple phases
- when the user names several tasks at once

### When not to use

- with a single, trivial task
- when the task is done in fewer than three simple steps

Only the active overview owner emits user-facing progress; a delegated leaf returns to its parent.
An orchestrator considering longer delegated work or receiving trusted progress context reads
`shared/subagent-progress.md` on demand, including when this tool has no goal-completion include.
Returning orchestrators relay material changes through their own immediate-parent context;
same-session calls integrate into the existing overview without inventing a recipient.

Output the following Effective Flow version:

**1.89.0 (08119fe7)**

## Version maintenance

The displayed version comes from `.release-please-manifest.json`. Versions and `CHANGELOG.md` are maintained via release-please; do not change the version manually in feature or fix commits. Use meaningful Conventional Commit messages so that release-please generates the next release PR and changelog correctly.
