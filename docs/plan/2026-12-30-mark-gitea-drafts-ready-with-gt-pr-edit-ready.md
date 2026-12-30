# Mark Gitea drafts ready with gt pr edit --ready

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #1135

## Approval view

**Intent:** `pr-mark-ready` takes a Gitea draft out of draft again. Today it changes the title, `gt` puts `WIP: ` back, and the operation fails.

**Change:** the operation sends the final title and `--ready` in the same `gt pr edit` call.

**Decisions:**

- A `gt` whose `pr edit` help does not list `--ready` reports the capability `pullRequestMarkReady` as unsupported. There is no fallback, because every supported `gt` release has the flag.
- `pr-update-title` keeps its command. Without `keepDraft`, a Gitea draft now stays a draft, and the documentation says so.
- The minimum `gt` version stays 2.1.0.

**Non-goals:** GitHub behavior, the steps of the workflows that call the operation, a fallback through `gt pr ready`, support for Forgejo-specific behavior.

**Risks:**

- Unattended plan publication requires the same capability, so a patched `gt` without `--ready` stops there before any write.
- One merge-gate eval fixture records the old command and must change. The recorded eval runs of `merge-gate` and `iterate` already contain older versions of the changed scripts; this fix adds to that visible debt and records no new runs.

## Requirement

Issue #1135 (open): with `gt` 2.1.0, `pr-mark-ready` on a Gitea draft edits the title but the pull request stays a draft. The operation then fails with `COMMAND_FAILED: pr-mark-ready edited the title but the pull request is still a draft`. A retry sends the same command and cannot help. This affects the plan draft finish in `pr` and "Draft ready for review" in `merge-gate`.

**Goal:** title and draft state change in one request, and the read-back confirms `draft: false`.

**Workflow rationale:** a documented operation does not do what it promises, and the fix is a small change in one adapter with a regression test. This is a Bugfix.

### Cause

The Gitea adapter (`src/scripts/remote-tracker-forgejo-core.mjs`, `case 'pr-mark-ready'`) sends `gt pr edit <N> --title <title>` and assumes that a title without a prefix ends the draft state. That holds for the Gitea API, but not for `gt`: without `--draft` or `--ready`, `gt pr edit --title` reads the pull request first and restores the draft prefix.

The tests did not catch this, because their fake `gt` accepts the edit without changing any state and the read-back is a fixed answer.

### Answer to the open question

`gt` has kept the prefix since its first release. The source of every tag from v0.1.0 to v2.3.0 contains both this behavior and the `--ready` flag (`internal/app/pull_edit.go`). The supported minimum is 2.1.0, so no supported release behaves differently.

The `gt` test suite also covers the combined call: `--ready --title` sends one write with the new title and no read before it.

## Outcome checkpoint

**Primary source:** issue #1135 in `sebastian-software/effective-flow`, planned against `origin/develop` at `6d7cf2ca`.
**Original outcome:** `pr-mark-ready` ends the draft state on Gitea with `gt` 2.1.0 in a single request, and `pr-update-title` with `keepDraft` still keeps it.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** fresh baseline: one flag in the adapter, one more probe condition, a regression test with a stateful fake `gt`.
**Continuation decision:** none

## Architecture decisions

- **One edit with `--title` and `--ready`.** Retitle and transition stay inseparable, as the current design asks. A failed edit still leaves the pull request a draft. `gt pr ready` stays unused, because it would keep the old title and need a second write.
- **Probe the flag, not the version.** `pullRequestMarkReady` additionally requires `--ready` in `gt pr edit --help`. Match only the flag name: v2.3.0 changed the wording of its description.
- **No fallback.** All supported releases have the flag. A `gt` without it was patched or replaced, and an early `UNSUPPORTED_CAPABILITY` is clearer than a second code path.
- **`pr-update-title` keeps its command.** With `keepDraft: true` the adapter sends a title with exactly one `WIP: `, and `gt` leaves an existing prefix alone. Without `keepDraft`, the operation only retitles; it must not end a draft as a side effect.
- **Keep the read-back.** Prefixes configured by an operator are still invisible to the adapter, so only the forge's own `draft` value confirms the transition.

## Affected files

| File                                                           | Description                                                                                                                            |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-forgejo-core.mjs`                  | Add `--ready` to the `pr-mark-ready` command; correct the comments of `pr-update-title` and `pr-mark-ready`                            |
| `src/scripts/remote-tracker-core.mjs`                          | Require `--ready` for `pullRequestMarkReady` in the `gt` probe; correct the comments at the probe and at the `pr-mark-ready` read-back |
| `src/scripts/plan-publication-core.mjs`                        | Correct the comment above `DRAFT_PUBLICATION_CAPABILITIES`                                                                             |
| `test/remote-tracker-gt.test.mjs`                              | Regression test with a stateful fake `gt`; `--ready` in the generic help text                                                          |
| `test/remote-tracker.test.mjs`                                 | Expected command, probe fixture, and a probe case without `--ready`                                                                    |
| `test/plan-publication.test.mjs`                               | `--ready` in the fake help text; one case for a missing `--ready`                                                                      |
| `test/issue-buddy.test.mjs`                                    | `--ready` in the fake help text                                                                                                        |
| `evals/merge-gate/fixtures/forgejo-wip-draft-marks-ready.json` | Recorded `pr-mark-ready` commands with `--ready`                                                                                       |
| `src/tools/merge-gate.md`                                      | Phase 0: the conditions for `pullRequestMarkReady` name the ready flag; same line count                                                |
| `test/workflow-contracts.test.mjs`                             | The assertion that quotes this sentence; the comment on `keepDraft` that states the old assumption                                     |
| `src/shared/remote-tracker-operations.md`                      | `pr-update-title`: name the optional `payload.keepDraft` and when it is needed                                                         |
| `docs/user-guide/remote-tracker.md`                            | Capability table, operation table, and the two paragraphs on drafts and the probe                                                      |

## Implementation details

### Approach

1. **Write the regression test first** in `test/remote-tracker-gt.test.mjs`. Give the fake `gt` a stored title and answer `pr edit` as 2.1.0 does: without `--ready` or `--draft`, a title edit on a draft gets the `WIP: ` prefix unless it already has one; with `--ready` the prefix is removed. The pull request read derives `draft` from the stored title. Confirm that the mark-ready case fails with the current code and the message from the issue.
2. **Change the command** in `case 'pr-mark-ready'`: add `--ready` to the existing `gt pr edit` arguments. Keep the check that refuses a final title with a draft prefix.
3. **Extend the probe** in `src/scripts/remote-tracker-core.mjs`: `pullRequestMarkReady` also needs `--ready` from the `pr edit` help that is already read. `pullRequestTitleUpdate` still needs only `--title`. No additional `gt` call.
4. **Correct the comments** that say a title without a prefix ends the draft state. State instead that Gitea derives the draft state from the title, that `gt` keeps it on a title edit, and that `--ready` ends it.
5. **Update the test fixtures** listed above. In `test/remote-tracker.test.mjs`, the assertion that the arguments do not contain `ready` stays unchanged: it compares whole arguments and protects against the `gt pr ready` command.
6. **Update the eval fixture:** add `--ready` to the command in the dry-run envelope, the apply envelope and its `title-edit` step. Derive the values from the real helper, as `evals/merge-gate/README.md` describes. `test/eval-fixture-fidelity.test.mjs` compares them.
7. **Update the prompt text:** add the ready flag to the condition in `src/tools/merge-gate.md` within the existing line, and adjust the assertion that quotes it. In `src/shared/remote-tracker-operations.md`, add `payload.keepDraft` to the optional inputs of `pr-update-title` and one clause to its note: on Gitea it keeps a draft a draft, and an edit of a draft with `expectedTitle` should set it, because the title check otherwise fails for a title without a prefix.
8. **Update the user guide:** the "mark ready" row lists `pr edit --title --ready`; the `pr-mark-ready` text names the combined edit; the probe paragraph names the new condition; the `pr-update-title` row says that a Gitea draft stays a draft without `keepDraft`, and that a caller editing a draft with `expectedTitle` should set `keepDraft`.

### Edge cases

- **Pull request is already ready:** `--ready` with a title sends the title unchanged. The read-back reports `draft: false`.
- **Current title starts with `[WIP]` or several prefixes:** the final title replaces the whole title, so nothing of it remains.
- **Operator-configured prefix in the final title:** the pull request stays a draft, and the operation fails at `ready-read-back` as today.
- **`expectedTitle` without `keepDraft` on a Gitea draft, with a requested title without a prefix:** `gt` restores the prefix, so the stored title differs from the requested one and the operation fails with `titleEdited: true`. This is correct and stays. The shipped callers set `keepDraft` for a draft.
- **`keepDraft: true` on a pull request that is not a draft:** `gt` sends the `WIP: ` title unchanged, so the pull request becomes a draft and the operation succeeds. This is existing behavior and stays. The shipped callers set `keepDraft` only for a draft.
- **Argument order in `pr-update-title`:** `executeExpectedTitleUpdate` reads the sent title from the last argument. Do not append a flag to that command.

## Acceptance criteria

- [ ] On Gitea, `pr-mark-ready` runs exactly one `gt pr edit` with the final title and `--ready`, followed by one read; no second write command runs.
- [ ] Against a fake `gt` that restores the draft prefix on a title edit, `pr-mark-ready` returns `ready: true` and the stored title has no prefix. The same test fails without the fix.
- [ ] Against the same fake `gt`, `pr-update-title` with `keepDraft: true` leaves the pull request a draft with exactly one `WIP: ` prefix, for requested titles with and without a prefix.
- [ ] Against the same fake `gt`, `pr-update-title` without `keepDraft` leaves a draft a draft.
- [ ] When `gt pr edit --help` does not list `--ready`, the probe reports `pullRequestMarkReady: false` and `pullRequestTitleUpdate: true`, and `pr-mark-ready` fails with `UNSUPPORTED_CAPABILITY` before any write.
- [ ] In the same situation, unattended plan publication stops with `UNSUPPORTED_CAPABILITY` for `pullRequestMarkReady` before any Git write.
- [ ] GitHub commands for both operations are unchanged.
- [ ] No comment in `src/scripts/` and no text in `docs/user-guide/remote-tracker.md` claims that a title edit through `gt` ends the draft state.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During the work: `pnpm test:workflow-contracts` with the changed source paths, plus the changed test files, `test/eval-fixture-fidelity.test.mjs` and `test/remote-tracker-operations-reference.test.mjs`.
- Before delivery: the four commands of the last acceptance criterion, in that order. All run through `t3-project` on this machine.
- `pnpm eval all verify` to list the outdated evidence. Report it in the pull request; do not record new runs as part of this fix.
- Optional manual check, only with a Gitea test repository the user names: create a draft, run `pr-mark-ready` as a dry run and then with `--apply`, and confirm title and `draft: false`.

## Assumptions and open points

- **Verified:** the adapter, probe, callers, tests and documentation at `6d7cf2ca`; the help text of the installed `gt` 2.1.0; the `gt` source of all release tags.
- **Taken from the issue, not repeated:** the failed run against Gitea 28.1.0 and the three dry-run results. The `gt` source confirms the described behavior.
- **Assumption:** outdated eval evidence is acceptable for this fix, because CI reports it as visible debt and does not block on it ([test and release policy](../adr/pragmatic-test-release-policy.md)).

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

The table counts the findings of the gap analysis and the plan review. All are incorporated.

- **Error cases, Important:** the edge case for `keepDraft` on a ready pull request described the wrong result. Corrected.
- **Scope, Important:** `src/tools/merge-gate.md` and the test that quotes it list the capability conditions but were missing. Added.
- **Testability, Note:** the extent of outdated eval evidence was too small. Corrected; the validation plan now checks all suites.
- **Testability, Note:** the whole-argument assertion on `ready` needs no change. Corrected.
- **Maintainability, Note:** the operation reference did not mention `payload.keepDraft`. Added.
- **Maintainability, Note:** a test comment states the old assumption. Added to the affected files.
- **Error cases, Note:** the advice on `keepDraft` with `expectedTitle` was too absolute. Reworded.

## Open points

- No open points.
