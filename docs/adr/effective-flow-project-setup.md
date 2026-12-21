# Effective Flow project setup

## Status

Active

## Context

This ADR holds the tracked Effective Flow configuration for this project. `.effective-flow/` is
a pure runtime directory and completely gitignored.

## Configuration

| Key                               | Value                                 |
| --------------------------------- | ------------------------------------- |
| review.profile                    | focused                               |
| review.autoConfirmScope           | false                                 |
| review.designDecisionSources      | standard                              |
| review.validation                 | full                                  |
| applyReview.defaultCommitStrategy | null                                  |
| applyReview.finalValidation       | full                                  |
| applyReview.stashPolicy           | interactive                           |
| applyReview.worktree.baseDir      | .effective-flow/.worktrees            |
| applyReview.worktree.setup        | auto                                  |
| plan.dir                          | docs/plan                             |
| language.project                  | en                                    |
| language.source                   | en                                    |
| language.documentation.user       | en                                    |
| language.documentation.technical  | en                                    |
| language.workflow                 | en                                    |
| language.forge                    | en                                    |
| language.git                      | en                                    |
| delivery.baseBranch               | origin/develop                        |
| delivery.branchPrefix             | effective-flow                        |
| delivery.completion               | pr                                    |
| delivery.returnBranch             | auto                                  |
| worktree.enabled                  | true                                  |
| worktree.setup                    | auto                                  |
| worktree.baseDir                  | .effective-flow/.worktrees            |
| tracker.mode                      | remote                                |
| tracker.remoteToolOverride        | auto                                  |
| mergeGate.completion              | merge                                 |
| mergeGate.bots                    | recensor                              |
| mergeGate.bots.recensor.trigger   | /recensor review                      |
| mergeGate.bots.recensor.check     | recensor/review                       |
| mergeGate.conflictValidation      | quick                                 |
| executionProfiles.fast.enabled    | true                                  |
| structure.version                 | 2                                     |
| structure.activationTarget        | origin/effective-flow/2.0-integration |

## Branch model

`develop` is the integration branch. All source work happens there, and the `delivery.baseBranch`
row above names it as the base every delivery branch starts from.

`main` is the published delivery artifact, written mechanically by the release workflow. It carries
the portable skill payload and the consumer-facing documentation, and no source tree, build script
or developer guide. Nothing is implemented on it.

`origin/HEAD` and the forge's default branch both point at `main`, so any mechanism that branches
off the repository default — a harness-managed worktree, `gh pr create` without an explicit
`--base` — starts from a tree with no source in it. The divergence between `delivery.baseBranch`
and the repository default is deliberate and permanent.

## 2.0 integration branch

`effective-flow/2.0-integration` branches from `origin/develop` and collects the Effective Flow 2.0
work packages until one final pull request brings it to `develop`. A package plan names it in its
`**Base branch:** origin/effective-flow/2.0-integration` header, which takes precedence over the
`delivery.baseBranch` row above for that plan only. A `fix`, `deliver` or `pr` run without a plan
names it with a `Base branch: origin/effective-flow/2.0-integration` line in the user's own
invocation, which precedes the plan header; every other run without a Base branch argument still
starts from and targets `develop`.

- **Merge method.** Every change reaches the integration branch through a pull request with CI,
  merged by the maintainer; nothing is pushed to it directly, and it is never rebased or
  force-pushed. The branch has no separate forge protection: integration pull requests rely on
  `merge-gate` with the default `mergeGate.requireAllChecks: true`.
- **Issue references.** Package pull requests reference their issues with `Refs #N`, never a
  closing keyword, because `close-develop-issues` runs only for `develop`. Issue closure and the
  changelog shape are decided by the final pull request into `develop`.
- **Synchronizing with `develop`.** After each `develop` release, and at least weekly, the
  maintainer merges `develop` into the integration branch through a merge pull request with CI —
  a merge, never a rebase and never a squash: a squash drops `develop` as a parent, so later syncs
  meet the same changes and conflicts again. The repository normally allows squash merges only, so
  the maintainer enables "Allow merge commits" in the forge settings before merging a sync pull
  request, picks the merge-commit method, and disables the setting again afterwards. Package pull
  requests are squash-merged as usual.
- **Release boundary.** Only `develop` releases. The integration branch never triggers the release
  workflow, so no 2.0 change reaches a 1.x release before the final pull request.
- **Structure version.** This configuration declares structure version 2. The structure gate
  checks the migration proof on the configured activation target. The key `structure.version` takes an integer; see
  [Structure version](../developer-guide/configuration.md#structure-version-structureversion).
