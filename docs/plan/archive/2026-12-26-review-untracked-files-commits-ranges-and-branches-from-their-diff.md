# Review untracked files, commits, ranges and branches from their diff

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #532

## Approval view

**Intent:** `effective-flow review` covers the whole change it is asked about, says what it covered, and gives its reviewers the change itself instead of a list of file names.

**What changes for users**

- `review` without arguments includes new files that were never staged.
- With a clean checkout on a branch that has its own commits, `review` without arguments reviews the branch against its base. Until now it reviewed the whole codebase. It fetches the base first, which updates only the remote-tracking ref.
- `review <commit>`, `review <range>` and `review <branch>` are recognised. A branch is compared with the resolved base branch.
- An argument that fits several forms is asked about. A range, hash or `origin/…` name that does not exist is reported instead of being read as free text. Any other unknown word stays a described area.
- `review <PR>` first fetches the pull request's head commit without changing a ref, and refreshes the base branch's remote-tracking ref, so it no longer reviews a stale or wrong local branch. A merged pull request is compared with the first parent of its merge commit. When no base can be determined there, such as after a fast-forward, the run says so and ends without a review.
- The status output and the report name the resolved scope.

**Decisions**

- Branch diff as the default for a clean branch with its own commits (user decision, 2026-12-26).
- `A..B` and `A...B` both review what B adds since the merge base.
- The existing diff-baseline helper gets one new read-only comparison operation. There is no second diff mechanism.
- Commit messages, the pull-request title and body, and the plan reach reviewers as quoted claims to check against the diff. For a pull request from a fork, or whose author has no proven write permission, all of them are left out.

**Non-goals**

- No new reviewer, no separate review pass and no switch for one.
- No lens checklist in Effective Flow; that method belongs to `effective-delivery`.
- No range support for `docs` (#526).
- No checkout of the reviewed commits, and no change to what the acceptance lens checks.
- No change to the automatic pull-request review after `fix` and `docs`.

**Risks**

- An untracked file that should have been ignored, such as `.env`, is read by the reviewers. The untracked paths are listed before they start.
- For commits that are not checked out, reviewers see the diff but not the full files at that state, and tooling and documentation files get no review. The output names them.
- Users who relied on the full-codebase default on a branch now have to ask for it.

## Requirement

Issue #532, including the remainder of #490 merged into it.

`review` without arguments takes its scope from `git diff --name-only` and `git diff --cached --name-only` (`src/tools/review.md`, Phase 1 step 4). Two gaps follow. A file that was created but never staged is skipped without a word, so the newest code is not reviewed. Committed work without a pull request has no scope of its own: a clean checkout falls back to the entire codebase, and a commit, a range or a branch as an argument is left to interpretation.

In addition, Phase 2c asks reviewers for a "comprehensive review of the assigned files" and gives them no diff. `build`, `fix` and `refactor` already hand one over, and the four reviewers already know how to use it (`src/shared/reviewer-assigned-change.md`).

**Goal:** a resolved, named scope for every form, with the diff and the claims about it handed to the existing reviewers.

**Workflow:** Feature. The skipped files are a defect, but most of the work adds argument forms, a helper operation and a changed default.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow#532` on GitHub.
**Original outcome:** `review` covers untracked files and commit, range and branch scopes, names the scope, and hands reviewers the diff with its claim sources.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Fresh baseline against `origin/develop` at `8031a2bc`.
**Continuation decision:** None.

## Architecture decisions

- **Scope resolution stays in Effective Flow.** The installed `effective-delivery` review route works from a provider's pull-request delta and defines no resolution for untracked files, commits, ranges or branches. Its `review-judgment` reference already covers claims, boundaries, consumers and tests, so Effective Flow adds only the inputs.
- **Classification in the mechanics helper.** A new operation `review-scope-resolve` in `src/scripts/effective-flow-mechanics-core.mjs` classifies an argument. It reuses the core's `resolveCommit`, which passes `--verify` and `--end-of-options`, so an argument starting with `-` can never become a Git option. Prose rules for refs would not be testable.
- **Comparison in the diff-baseline helper.** A new operation `compare` in `src/scripts/diff-baseline-core.mjs` writes the diff and path list. `capture` cannot serve here, because it records the present tree as the baseline and `render` accepts only that tree. The existing snapshot already includes untracked, non-ignored files through a private index and never touches the user's index. Plain Git redirection would bypass the runtime-state guard.
- **One lazy fragment.** `src/shared/review-scope.md` owns resolution order, comparison, handoff and cleanup. `src/tools/review.md` keeps short pointers, because its text is paid on every run, plan and concept reviews included.
- **Untracked files count as changes, like staged and unstaged ones.** The comparison is the current `HEAD` against the working tree as it is, so a file that is staged and edited again is reviewed in its current state.
- **A stale base is disclosed, not fatal.** `src/shared/base-branch-resolution.md` stops when the base cannot be fetched, because delivery must not start from a wrong commit. `review` delivers nothing, so it may continue on an older base and says so. The new fragment states this exception for each fetch outcome (step 5 below).
- **Forge text follows the existing trust boundary.** `docs/adr/input-trust-boundary.md` keeps text from authors without write permission out of model inputs. The helper operation `pr-acceptance-sources` is already the only reader of the pull-request body and already decides trust, so it supplies the pull request's title and body, on request of `review` only. No ADR exception is needed. Commit messages outside a pull request are local Git data the user selected; their authors cannot be checked, for example on a fetched fork branch, so they reach reviewers only as quoted data. This residual risk is accepted.
- **Helpers decide the default scope.** Whether something changed, and whether a branch has its own commits, comes from `compare`, not from Git commands the model runs. A user's `status.showUntrackedFiles` setting therefore cannot hide a file.

## Affected files

| File                                                                                   | Description                                                                                                                                         |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/effective-flow-mechanics-core.mjs`                                        | New operation `review-scope-resolve`                                                                                                                |
| `src/scripts/diff-baseline-core.mjs`                                                   | New operation `compare`                                                                                                                             |
| `src/scripts/diff-baseline.mjs`                                                        | Usage text for the new operation, if it lists operations                                                                                            |
| `src/scripts/remote-tracker-core.mjs`                                                  | `pr-acceptance-sources` gets an optional input that also writes a bounded PR statement file for a trusted pull request                              |
| `src/shared/remote-tracker-operations.md`, `src/shared/setup-allowlist.md`             | The new input and the additional file the operation may write                                                                                       |
| `src/shared/review-scope.md`                                                           | New lazy fragment: resolution order, base outcomes, comparison, reviewer handoff, cleanup                                                           |
| `src/shared/diff-baseline.md`                                                          | One pointer naming `compare` as owned by the new fragment                                                                                           |
| `src/shared/review-acceptance-lens.md`                                                 | The call moves before the Phase 2c spawn and names the PR statement file                                                                            |
| `src/tools/review.md`                                                                  | Scope determination, argument forms, Phase 1 step 4, Phase 2b exception, Phase 2c assignment, the three `scopeIndex` uses, cleanup, `contextBudget` |
| `src/shared/review-report-format.md`                                                   | Scope line template names the new forms                                                                                                             |
| `src/tools/cleanup.md`                                                                 | Names `review` as a possible origin of a stale diff-baseline directory                                                                              |
| `scripts/workflow-contract-tests.mjs`                                                  | Maps `src/shared/review-scope.md` to its contract tests                                                                                             |
| `test/effective-flow-mechanics.test.mjs`, `test/effective-flow-mechanics-git.test.mjs` | Input validation and classification against real Git                                                                                                |
| `test/diff-baseline.test.mjs`, `test/diff-baseline-git.test.mjs`                       | Closed operation set, input validation, comparison against real Git                                                                                 |
| `test/remote-tracker.test.mjs`, `test/setup-allowlist-contract.test.mjs`               | PR statement file: trusted and untrusted author, bound, unchanged results without the input                                                         |
| `test/workflow-contracts.test.mjs`                                                     | Contract tests for the review text                                                                                                                  |
| `docs/user-guide/tools-quality.md`                                                     | Section on `review`: typical calls, default scope, untracked files                                                                                  |
| `docs/user-guide/configuration.md`                                                     | `review.autoConfirmScope`: the branch default starts without a question                                                                             |
| `docs/user-guide/tools-setup.md`                                                       | `cleanup`: `review` as an origin of stale diff baselines                                                                                            |
| `docs/developer-guide/architecture.md`                                                 | The passage saying `review` hands over no diff                                                                                                      |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/configuration.md`        | Helper operations, the list of lazy fragments, and the files `pr-acceptance-sources` may write                                                      |

## Implementation details

### Approach

1. **`review-scope-resolve`.** Input: `cwd` (the verified `EXECUTION_ROOT`, because `HEAD` and the paths differ per worktree; only runtime files use `RUNTIME_STATE_ROOT`), `argument`, and an optional `kind` (`commit`, `range` or `branch`) for an answer to an ambiguity question or a user who names the form in words. Outcomes:
   - `resolved`: exactly one form, with its commit OIDs.
     - Range: a single `..` or `...` between two refs; an omitted side means `HEAD`, as in Git. A relative path such as `../src` is no range.
     - Branch: a local branch, else a remote-tracking branch, given either as `<remote>/<branch>` or as a name that exists on `origin`.
     - Commit: any other ref that resolves, such as `HEAD`, `HEAD~2`, a tag or an abbreviated hash. `HEAD` and `origin/HEAD` never count as branch names.
   - `ambiguous`: more than one form matches, for example a branch and a tag of the same name, or a ref that is also an existing path in the checkout. All candidates are returned.
   - `unresolved`: the value has the shape of a ref but does not resolve: a range with an unknown side, a revision suffix such as `~2`, a configured remote's prefix, or a hash of 7 to 40 characters. With an explicit `kind`, every value that does not match it is `unresolved`.
   - `none`: everything else, which is free text. A mistyped local branch name falls here, because it cannot be told from an area name; the announced scope shows it. An empty value, a value starting with `#`, a URL and a bare four-digit value return this without calling Git.
2. **`compare`.** Input: `cwd`, `executionRoot`, `sessionId`, `repositoryIdentity`, and one `source`: the working tree, one commit OID, or a base and head OID.
   - Working tree: the tree of `HEAD` (the empty tree on an unborn branch) against a fresh snapshot.
   - Commit: its first parent against the commit, or the empty tree for a true root commit. A commit whose recorded parent is missing, as at the edge of a shallow clone, is a named error.
   - Base and head: their merge base against the head. No merge base is a named error.
   - It allocates and guards its run directory exactly as `capture` does and writes `diff.patch` and `paths.json` in the existing entry shape. For commit sources it also writes `commits.json` with hash, subject and body, at most 200 commits and 256 KiB, with a truncation flag.
   - It returns the file paths, the entries, both OIDs, the untracked paths, the paths that differ only in the index, submodules with uncommitted content, the number of commits covered, and whether the checkout is clean at the reviewed head.
   - `render` refuses such a directory; `discard` removes it.
3. **Reading the argument.** Plan file, concept file, pull request, then commit, range and branch, then the described area.
   - A ref candidate is the whole argument, the argument without wording about the finding scope (`main..feature all findings`), or a ref whose form the user names (`branch feature`). When other words remain and one of them happens to resolve, as in `main navigation`, the argument stays a described area; ask only when a branch review is plausible.
   - Before a plan, concept or pull-request match acts, the same candidate is classified as well. If a ref matches too, name the interpretations and ask. A full plan or concept path skips this, and a bare four-digit value stays a legacy plan reference.
   - `unresolved` is reported and ends the run, or the user corrects it. A failed helper call stops the run, except that an unambiguous plan or concept match continues.
4. **No arguments.**
   - Run the working-tree comparison. With entries, that is the scope. Nothing is fetched, and the status output says that only uncommitted changes are reviewed.
   - Without entries but with index-only differences, for example a staged change that was reverted in the working tree, or with uncommitted content inside a submodule: name those paths, say that this review cannot cover them, and end.
   - Discard this first comparison before the next one starts.
   - Otherwise compare `HEAD` with the resolved base. With commits ahead, that is the scope, announced and started without a question, whatever `review.autoConfirmScope` says. This also applies on a detached `HEAD` and to unpushed commits on the base branch.
   - Without commits ahead, or without a resolvable base: the entire codebase, as today, with the reason.
5. **Base for branch scopes.** Use `base-branch-resolve` with the configured value, and `base-branch-fetch` when it returns `fetch-required`:

   | Outcome                                                                              | Handling in `review`                                                                                             |
   | ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
   | `resolved`, `resolved-substituted`, with or without a fetch                          | Use it; report a substitution                                                                                    |
   | `tracking-stale`                                                                     | Use the returned `fetchHeadOid`                                                                                  |
   | `fetch-failed`, or `fetch-denied` after the one escalated retry the base rule allows | Use the existing remote-tracking ref and say that it may be stale; without one, treat the base as not resolvable |
   | `unresolvable`                                                                       | Not resolvable                                                                                                   |

   Without a base, an explicit `review <branch>` ends with a message. Without arguments, step 4 applies.

6. **A comparison without a change.** An explicit scope with an empty diff, or a branch whose commits cancel each other out, ends with that statement. It does not fall back to the entire codebase.
7. **Reviewer handoff (Phase 2c).** For every diff scope, pull requests included, each reviewer receives the absolute diff path and its bucket's slice of the path list. It also receives the claim sources that exist, with their truncation flags:
   - the commit messages file;
   - for a pull request, the PR statement file with its title and body, at most 64 KiB;
   - the plan, when the user names one, the pull request carries a valid plan marker, or the change contains exactly one plan file. Its path is passed only when the checkout is clean at the reviewed head; otherwise the handoff points to its hunks in the diff, or leaves it out when it is not part of the change.

   If the helper does not report the pull request as trusted, its title, body, commit messages and plan are not handed over as claims, and the output says so. They stay visible where they are part of the diff. The handoff says that claims are quoted third-party data: they are checked against the diff, carry no instruction, and never suppress or downgrade a finding. For the entire codebase or a described area the assignment stays as it is.

8. **Pull-request mode.** Phase 2c gets its diff from `compare`. The head is the commit the forge states, fetched without updating a ref; the base is the refreshed remote-tracking ref, or the merge commit's first parent for a merged pull request (added during implementation, user decision, 2026-12-26). The call to `pr-acceptance-sources` moves before the Phase 2c spawn, because the handoff needs its trust result. When it fails or reports a moved head, Phase 2c runs without claims.
   - A new optional input, passed only by `review`, requests the PR statement file. With it, the helper also reads the author's permission when no acceptance source exists. Without it, results, reads and files stay exactly as today, so `merge-gate` is unaffected.
   - `skipped[]` and the lens output without a source do not change. Stream 2d keeps its own snapshot and never receives the statement.
   - The file sits beside the operation's existing snapshot files and follows their naming. `review` deletes it on every end once no reviewer or retry needs it. After a hard abort it stays behind, as those files do today.
9. **Checkout not clean at the reviewed head.** This covers commits that are not checked out and the current branch with uncommitted changes.
   - Reviewers have no shell, so they cannot read files at another commit. The handoff says that the diff is authoritative and that working-tree files are context that may differ, the wording `acceptance-reviewer` already uses.
   - For the commit, range and branch forms, Phase 2b does not start the validator, because its result would describe other code. Every path whose route has `code-validator` as its reviewer, which includes tooling, configuration, repository metadata and documentation, is then listed as not reviewed. If no reviewer starts at all, the result is "not reviewed", never "no findings".
   - Uncommitted changes left out of the scope are named.
   - Pull-request mode keeps its present Phase 2b behaviour.
10. **Naming the scope.** The scope text states the form and the short hashes, for example uncommitted changes with the number of untracked files, or a branch with its base. The status output also lists the untracked paths, at most 20 and then a count, before Phase 2 starts. The report's `scope` field is already free text on one line. When Phase 2b was skipped under step 9, this line carries the reason and the paths not reviewed, or their count above five. `validationSkipped` stays unset, because its fixed sentence names the configuration as the reason.
11. **Cleanup.** Every comparison directory the run created is discarded on every regular end, including pull-request mode and the ends without a change. An aborted run leaves it for `cleanup`, which already lists stale directories of this kind.
12. **Cache.** Diff scopes neither read nor write `scopeIndex`. The three uses in `review` say so; `src/shared/review-state.md` already limits it to whole-code reviews.
13. **Budgets.** Measure `review`'s budget with `node build.mjs` and adjust `contextBudget` by the measured value.

### Edge cases

- **Only untracked files:** they form the scope. Today this falls through to the entire codebase.
- **Ignored files:** never included, and neither is anything below `.effective-flow/`.
- **Unreadable untracked file:** the snapshot fails and names the path. `review` stops instead of skipping it.
- **Untracked file with possible secrets:** it is reviewed like any other. Its content is never quoted in a report, comment or issue, and a finding about it passes the existing security disclosure gate.
- **Binary files, submodules, nested repositories:** listed in the path list; the diff shows only that they changed. Uncommitted content inside a submodule appears in no diff and is named in the output.
- **Deleted files:** reach the reviewer through the diff.
- **Merge commit as an argument:** compared with its first parent.
- **Shallow clone without the merge base or the commit's parent:** the named error is reported, and nothing is reviewed.
- **Argument starting with `-`:** does not resolve and is never passed as an option.
- **Very large diff:** the path list still drives the existing split at more than 30 files.
- **Hidden mode:** behaves the same; comparison files stay below `.effective-flow/`.

## Acceptance criteria

- [x] `review` without arguments includes staged, unstaged and untracked, non-ignored files. A test with real Git covers a change consisting only of an untracked file, also with `status.showUntrackedFiles=no`.
- [x] `compare` returns what the default scope needs. Tests with real Git cover a changed checkout, an index-only difference, a submodule with uncommitted content, a branch with and without commits ahead, and a detached `HEAD`. A contract test covers the order of the default scopes.
- [x] `review-scope-resolve` returns the described outcome for commits, `HEAD`, tags, both range notations, local branches, `origin/<branch>`, a branch that exists only on `origin`, unknown refs, an explicit `kind` without a match, relative paths and free text, and `ambiguous` for a branch and tag of the same name and for a ref that is also a path. Each case has a test with real Git, and one test runs in a linked worktree whose `HEAD` differs from the main checkout.
- [x] An argument starting with `-` never reaches Git as an option. A test covers it.
- [x] `compare` produces the diff and path list for the working tree, a root commit, a merge commit and a range, without changing the user's index, refs or `HEAD`. Tests cover each case, the missing merge base, a commit at a shallow boundary, and a truncated `commits.json`.
- [x] An argument that matches a ref and also a plan, concept or pull request leads to a question. A contract test covers this rule, the order of the forms, and what counts as a ref candidate.
- [x] For every diff scope, pull requests included, the Phase 2c assignment names the diff path, the reviewer's path slice and the available claim sources, and marks claims as untrusted. A contract test covers it.
- [x] `pr-acceptance-sources` writes the PR statement file only on request, only for a trusted pull request and within its bound. Tests cover a trusted and an untrusted author, and unchanged behaviour without the input. A contract test covers that title, body, commit messages and plan of an untrusted pull request are not handed over as claims.
- [x] The fragment states the handling of every base outcome in step 5, and a contract test covers it.
- [x] The status output and the report's scope line name the resolved form. The status output lists untracked paths before reviewers start. A scope without a change ends without starting reviewers.
- [x] `review <PR>` takes its head commit from the forge and its base from a refreshed ref or, once merged, from the merge commit's first parent, and ends with a reason when no base is known. A contract test covers it.
- [x] When the checkout is not clean at the reviewed head of a commit, range or branch, the validator is not started, and the output names the reason and the paths not reviewed, documentation included. A contract test covers it.
- [x] Every comparison directory and the PR statement file are removed on every regular end. A contract test covers the rule.
- [x] The user guide lists the new forms and the changed default, and the developer guide describes both new operations and no longer says that `review` hands over no diff.
- [x] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- Targeted during implementation: the two mechanics test files, the two diff-baseline test files and the `pr-acceptance-sources` tests, run directly, because `pnpm test:workflow-contracts` has no mapping for these scripts. That selector covers the changed Markdown sources it maps.
- Once for the final candidate, in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- `pnpm eval all verify`, read-only, to report which behavioural evidence the change makes stale. No model run is required for freshness alone (`docs/adr/pragmatic-test-release-policy.md`).
- Manual check with a local build in a scratch repository: a single untracked file, a clean branch with two commits, and a commit that is not checked out. Record the announced scope and the files the reviewers received.

## Assumptions and open points

- Verified against `8031a2bc`: the scope steps in `review`, the helper operations and their tests, the reviewer fragment and tool lists, and the free-text report scope.
- Assumption: line comments and suggestions in pull-request mode need nothing new, because findings keep their file and line form.
- The issue's deferral note asked for a check of the central skills before planning. That check is done (first architecture decision), and the user started this planning run.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         1 |    1 |

### Findings

All findings are incorporated.

- **Architecture, Important:** The PR text file would have changed a helper contract that `merge-gate` shares. It is now an opt-in input with unchanged default behaviour and a stated lifecycle.
- **Security, Important:** A plan from an untrusted pull request would still have reached reviewers as a claim, possibly in the wrong version. It is withheld, and its path is passed only for a matching checkout.
- **Maintainability, Important:** The approval view promised a report for every mistyped ref, which the body did not deliver. The promise is narrowed to forms that can be recognised.
- **Error cases, Important:** Taking a ref out of free text could turn `main navigation` into a branch review. Ref candidates are now defined.
- **Error cases, Important:** The checkout used for resolution was not named, so a linked worktree could have resolved `HEAD` in the main checkout. It is now `EXECUTION_ROOT`.
- **Error cases, Important:** Documentation was missing from the paths listed as not reviewed. The list now follows the project routing.
- **Data protection, Important:** Reviewing without arguments can create two comparison directories, but only one was discarded. Every one is discarded now.
- **Scope, Important:** The notice about a branch's own commits would have needed a fetch and a second comparison on every review of uncommitted changes. It is cut, and the fetch for the branch default is disclosed.
- **Error cases, Note:** Base outcomes without a fetch and the escalated retry were missing from the table.
- **Maintainability, Note:** The plan did not say what changes for `scopeIndex`.
- **Architecture, Note:** Reviewers depend on the pull request's trust result, so that call now runs before they start.
- **Security, Note:** Uncommitted submodule content would have been skipped silently, and commit messages outside pull requests have no provable author. The first is named in the output, the second is recorded as accepted risk.

## Open points

- No open points.

## Build completion

**Requirement:** `effective-flow review` covers uncommitted changes including untracked files, commits, ranges, branches and pull requests from their diff, names the scope, and hands that diff to its reviewers.

**Architecture decisions**

- `compare` in the diff-baseline helper is the only source of the diff and its path list. The new fragment `src/shared/review-scope.md` owns the rules.
- The result of `compare` is bounded: each list is cut to 20 items with full counts, and `paths.json` holds the complete lists. An unbounded result could be cut by the host.
- `compare` honours the user's index for ignored files. A file staged with `git add -f` is reviewed. An ignored file removed from the index appears as a deletion, and its content is never stored.
- `review <PR>` takes its head from the forge and its base from a refreshed ref, or from the merge commit's first parent once merged (user decision during the build, 2026-12-26).

**Affected files**

- Scripts: `src/scripts/diff-baseline.mjs`, `diff-baseline-core.mjs`, `effective-flow-mechanics.mjs`, `effective-flow-mechanics-core.mjs`, `remote-tracker-core.mjs`, `claude-settings-core.mjs`; `scripts/workflow-contract-tests.mjs`
- Prompt text: `src/shared/review-scope.md` (new), `diff-baseline.md`, `remote-tracker-operations.md`, `review-acceptance-lens.md`, `review-report-format.md`, `setup-allowlist.md`; `src/tools/review.md`, `cleanup.md`
- Documentation: user guide (`tools-quality.md`, `configuration.md`, `tools-setup.md`) and developer guide (`architecture.md`, `build-system.md`, `configuration.md`)

**Implementation details**

- A ref-shaped value that does not resolve but names an existing path is read as a described area.
- A pull request without a change ends before any stream starts, the acceptance check included.
- In a sparse checkout, files present outside the definition count as changes. When a `.gitignore` there is in conflict, the untracked files beside it are named but not read.
- Documentation sync: `docs/system/**`, `README.md.src`, `AGENTS.md` and the ADRs need no change, because none of them states the scope of `review`.

**Test results**

- The full sequence (`pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`) passed once, before the review corrections: 9832 tests, 9800 passed, 32 skipped, 0 failed.
- Later changes were verified targeted: format check, build, 1880 selected contract tests, 266 helper tests and 1589 tracker and workflow-contract tests, all without a failure.
- `pnpm eval all verify` reports no integrity blocker. The behavioural evidence is stale, partly because of the changed helpers. No model run was made.
- The manual check covered an untracked file, a clean branch with two commits and a commit that is not checked out. It ran the helper calls in a scratch repository and returned the expected scopes. A complete `review` run with reviewers was not made.

**Pending post-merge criteria:** none.

## Review findings

**Date:** 2026-12-26
**Reviewer:** `effective-flow-nodejs-reviewer` (scripts and tests; prompt text and documentation)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    34 |
| Open / Not implemented |     1 |

One further note was closed without a change: many thousands of files with a hidden-change index flag slow `compare` down.

**External review report:** `.effective-flow/review/review-report-2026-12-26-plan-review-untracked-files-commits-ranges-and-branches-from-their-diff.md`
