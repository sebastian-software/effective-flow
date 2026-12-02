# Model tiers

## Vocabulary

Three provider-neutral tiers name the model class a spawn runs on: `mechanical`, `standard` and
`deep`.

## Tier rules

- Apply the tier through "Harness values" and the role selection rule below; the rendered site line is authoritative, and
  "Spawn sites" below is its source. A spawn without a rendered line, such as a correction or
  respawn, takes its role default for a named worker, otherwise the tier of the row whose Spawn
  entry describes it; without one, `standard`.
- A `deep` role or site never moves down; a cheaper implementer exists only through the gated Fast
  selector of `execution-profiles`.
- A `standard` role or site may move one step up or down for a stated reason, which appears in the
  spawn handoff and in the run summary: a validator re-run after a pure documentation change moves
  down, a failing cross-module validation moves up. A `Down: no` site, rendered as "no downward
  move", never moves down.
- A `Panel: yes` site is `deep`, never moves, and takes its model from `model-selection`; a
  spawn whose model parameter is rejected skips that member and is never retried without it.
- A move past either end of the scale is a no-op.
- A retry or correction after a failed attempt runs at least on the role or site default.
- A Fast spawn's values, and their exception from the site line, belong to "Initial implementation
  phase" of `execution-profiles`.

## Host overrides

- On Claude Code, an Agent tool without a `model` parameter means the host forces the subagent
  model (for example through `CLAUDE_CODE_SUBAGENT_MODEL_FORCE`): pass only the tier's `effort`,
  never probe the environment, and say once that the host sets the subagent model.
- Except at a `Panel: yes` site, a spawn rejected because of a tier parameter is retried once
  without it, or without both parameters when it is unclear which one was rejected; omit the
  rejected parameter for the rest of the run and report that once. A spawn the host refuses for its nesting depth is a declined
  delegation under the delegation mandate, never a tier-parameter rejection.
- `CLAUDE_CODE_EFFORT_LEVEL` is a user override of the effort and is not detected.
- A host whose spawn mechanism takes neither parameter inherits the parent's model and says so
  once.

## Role defaults

| Role | Tier |
| ---- | ---- |
| `acceptance-reviewer` | `deep` |
| `code-documenter` | `standard` |
| `code-validator` | `standard` |
| `docs-writer` | `standard` |
| `e2e-tester` | `standard` |
| `frontend-reviewer` | `deep` |
| `generic-implementer` | `deep` |
| `generic-product-implementer` | `deep` |
| `generic-product-reviewer` | `deep` |
| `marketing-writer` | `standard` |
| `merge-conflict-resolver` | `deep` |
| `nodejs-implementer` | `deep` |
| `nodejs-reviewer` | `deep` |
| `rust-implementer` | `deep` |
| `rust-reviewer` | `deep` |
| `test-writer` | `standard` |
| `ui-implementer` | `deep` |

## Harness values

<!-- model-tier-table:start -->
| Tier | Claude Code Agent tool | Codex spawn |
| ---- | ---- | ---- |
| `mechanical` | `model: haiku`, `effort: low` | `model: gpt-5.6-luna`, `reasoning_effort: low` |
| `standard` | `model: sonnet`, `effort: medium` | `model: gpt-5.6-luna`, `reasoning_effort: medium` |
| `deep` | `model: opus`, `effort: high` | `model: gpt-6.1-sol`, `reasoning_effort: high` |
<!-- model-tier-table:end -->

Pass the Harness values directly on the spawn.

The orchestrator obtains these values through the executable `model-selection` contract before
dispatch and checks independent host execution evidence at result acceptance. The rendered values
remain the policy; neither a catalog omission nor an inherited-model preference changes them.

**Load on demand:** Read `shared/model-selection.md`, when acting as the orchestrator before dispatch, resume, or terminal result acceptance.

## Spawn sites

| Site                                                | Spawn                                                                                      | Tier                                                                                                      | Down  | Panel |
| --------------------------------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------- | ----- | ----- |
| `apply-issues/issue-analysis`                       | Read-only analysis sub-agent per work item                                                 | `standard`                                                                                                | `yes` | `no`  |
| `apply-issues/issue-delegation`                     | Delegated implementation workflow run per sufficient issue (orchestrates its own workers)  | `deep`                                                                                                    | `no`  | `no`  |
| `apply-review/finding-pre-analysis`                 | Read-only pre-analysis sub-agent per implementable finding                                 | `standard`                                                                                                | `yes` | `no`  |
| `apply-review/component-delegation`                 | Delegated implementation workflow run per overlap component (orchestrates its own workers) | `deep`                                                                                                    | `no`  | `no`  |
| `autopilot/architecture-fit`                        | Read-only architecture-fit score of the committed autopilot diff                           | `deep`                                                                                                    | `no`  | `no`  |
| `autopilot-issue-source/issue-classification`       | Read-only Stage B subtype of the one autopilot issue reference                             | `standard`                                                                                                | `no`  | `no`  |
| `autopilot-delivery-conflict/resolver`              | Resolution of autopilot's one delivery conflict with the base                              | `role:merge-conflict-resolver`                                                                            | `no`  | `no`  |
| `autopilot-delivery-conflict/verification`          | Independent verification of an autopilot delivery conflict resolution                      | `role:code-validator`                                                                                     | `no`  | `no`  |
| `autopilot-delivery-conflict/review`                | Routed reviewers of an autopilot delivery conflict resolution                              | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `backlog-audit/architecture-context`                | Read-only cited architecture summary for the backlog audit                                 | `standard`                                                                                                | `yes` | `no`  |
| `backlog-audit/assessment`                          | Read-only goal-fit assessment of the whole backlog snapshot                                | `deep`                                                                                                    | `no`  | `no`  |
| `backlog-audit/panel`                               | Read-only independent panel assessment beside the primary assessor                         | `deep`                                                                                                    | `no`  | `yes` |
| `backlog-audit/epic-draft`                          | Read-only draft of the goal epic text                                                      | `standard`                                                                                                | `yes` | `no`  |
| `backlog-audit/split-draft`                         | Read-only draft of one split-proposal comment                                              | `standard`                                                                                                | `yes` | `no`  |
| `backlog-audit/obsolete-draft`                      | Read-only draft of one obsolete-mark comment                                               | `standard`                                                                                                | `yes` | `no`  |
| `capture/draft`                                     | Read-only draft and security classification per input                                      | `standard`                                                                                                | `yes` | `no`  |
| `capture/reference-check`                           | Read-only reference and behaviour check at the fetched base SHA                            | `standard`                                                                                                | `yes` | `no`  |
| `triage/architecture-context`                       | Read-only cited architecture summary for the issue triage                                  | `standard`                                                                                                | `yes` | `no`  |
| `triage/assessment`                                 | Read-only rubric assessment of one issue snapshot per triaged issue                        | `deep`                                                                                                    | `no`  | `no`  |
| `triage/comment-draft`                              | Read-only draft of one managed triage comment, without snapshot or A1                      | `standard`                                                                                                | `yes` | `no`  |
| `build/delegated-run`                               | One initially fresh approved-plan build workflow runner (continues in the same agent)      | `deep`                                                                                                    | `no`  | `no`  |
| `build-delegated-run/nested-spawn-probe`            | Read-only no-op child proving the build runner can start its leaf level                    | `standard`                                                                                                | `no`  | `no`  |
| `build-delegated-run/initial-implementation`        | Routed Quality implementer per initial packet                                              | `role:ui-implementer,nodejs-implementer,rust-implementer,generic-product-implementer,generic-implementer` | `no`  | `no`  |
| `build-delegated-run/unit-tests`                    | Unit and component tests of the built change (validates a Fast packet)                     | `role:test-writer`                                                                                        | `no`  | `no`  |
| `build-delegated-run/e2e-tests`                     | End-to-end tests of a new user flow (validates a Fast packet)                              | `role:e2e-tester`                                                                                         | `no`  | `no`  |
| `build-delegated-run/validation`                    | Validation of the built change (validates a Fast packet)                                   | `role:code-validator`                                                                                     | `no`  | `no`  |
| `build-delegated-run/review`                        | Routed reviewers of the built change                                                       | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `build-delegated-run/final-validation`              | Final validation before completion (validates a Fast packet)                               | `role:code-validator`                                                                                     | `no`  | `no`  |
| `build-delegated-run/base-attribution`              | Narrow base run attributing build validation failures in the base-validation worktree      | `role:code-validator`                                                                                     | `no`  | `no`  |
| `build-delegated-run/completion-transform-check`    | Targeted independent proof that formatter changes preserve accepted product semantics      | `role:code-validator`                                                                                     | `no`  | `no`  |
| `concept-review/analysis-fan-out`                   | Read-only review fan-out over the concept under review                                     | `deep`                                                                                                    | `no`  | `no`  |
| `docs/implementation`                               | Routed documentation writers                                                               | `role:marketing-writer,docs-writer,code-documenter`                                                       | `yes` | `no`  |
| `docs/validation`                                   | Technical check of documentation changes                                                   | `role:code-validator`                                                                                     | `yes` | `no`  |
| `fix/reproduction`                                  | Bug reproduction on the current state                                                      | `role:code-validator`                                                                                     | `yes` | `no`  |
| `fix/failing-test`                                  | Failing test that documents the bug                                                        | `role:test-writer`                                                                                        | `yes` | `no`  |
| `fix/initial-implementation`                        | Routed Quality implementer per initial packet                                              | `role:ui-implementer,nodejs-implementer,rust-implementer,generic-product-implementer,generic-implementer` | `no`  | `no`  |
| `fix/regression-test`                               | Regression test that confirms the fix (validates a Fast packet)                            | `role:test-writer`                                                                                        | `no`  | `no`  |
| `fix/verification`                                  | Validation and degraded-bucket review of the fix (validates a Fast packet)                 | `role:code-validator,generic-product-reviewer`                                                            | `no`  | `no`  |
| `fix/routed-review`                                 | Routed reviewer of a Fast packet's fix                                                     | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer`                                                    | `no`  | `no`  |
| `investigate/skeptic`                               | Read-only refutation of the draft diagnosis                                                | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy-flat-planning/context`                 | Read-only flat context before draft                                                        | `standard`                                                                                                | `yes` | `no`  |
| `issue-buddy-flat-planning/reader`                  | Read-only flat planning analysis                                                           | `standard`                                                                                                | `yes` | `no`  |
| `issue-buddy-flat-planning/writer`                  | Serial flat draft or integration of the assigned plan                                      | `standard`                                                                                                | `no`  | `no`  |
| `issue-buddy-flat-planning/judgment`                | Independent flat gap, internal and deep judgment                                           | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy-flat-planning/analysis`                | Read-only flat deep-review analysis fan-out                                                | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy-flat-planning/score`                   | Flat scored question leaf                                                                  | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy-flat-planning/tie-rescore`             | Independent flat tied-options rescore                                                      | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy/readiness`                             | Fresh read-only planning-readiness leaf per issue                                          | `standard`                                                                                                | `no`  | `no`  |
| `issue-buddy/plan-run`                              | Foreground unattended plan workflow per ready issue (orchestrates its own workers)         | `deep`                                                                                                    | `no`  | `no`  |
| `issue-buddy/nested-spawn-probe`                    | No-op child proving the delegated plan run can spawn                                       | `mechanical`                                                                                              | `yes` | `no`  |
| `iterate/classification`                            | Read-only review-item classification and high-risk triage                                  | `deep`                                                                                                    | `no`  | `no`  |
| `iterate/item-delegation`                           | Delegated implementation workflow run per actionable item (orchestrates its own workers)   | `deep`                                                                                                    | `no`  | `no`  |
| `iterate/review`                                    | Routed reviewers of one item's uncommitted diff before its commit                          | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `iterate/validation`                                | Validation after the items are implemented                                                 | `role:code-validator`                                                                                     | `yes` | `no`  |
| `maintain/baseline-checks`                          | Baseline type, lint and build status                                                       | `role:code-validator`                                                                                     | `yes` | `no`  |
| `maintain/baseline-tests`                           | Baseline run of the existing tests                                                         | `role:test-writer`                                                                                        | `yes` | `no`  |
| `maintain/api-adaptation`                           | Routed implementers adapting code to a changed dependency API                              | `role:ui-implementer,nodejs-implementer,rust-implementer,generic-product-implementer,generic-implementer` | `no`  | `no`  |
| `maintain/review`                                   | Routed reviewers of adapted code                                                           | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `maintain/final-validation`                         | Final validation before completion                                                         | `role:code-validator`                                                                                     | `yes` | `no`  |
| `plan/codebase-examination`                         | Read-only codebase examination for the plan                                                | `standard`                                                                                                | `yes` | `no`  |
| `plan-issue/codebase-examination`                   | Read-only codebase examination for the issue plan                                          | `standard`                                                                                                | `yes` | `no`  |
| `plan-review/analysis-fan-out`                      | Read-only review fan-out over the plan under review                                        | `deep`                                                                                                    | `no`  | `no`  |
| `pr/body-draft`                                     | Read-only PR body draft from the branch diff, plan and referenced issues' criteria         | `mechanical`                                                                                              | `yes` | `no`  |
| `refactor/baseline-checks`                          | Baseline type, lint and build status                                                       | `role:code-validator`                                                                                     | `yes` | `no`  |
| `refactor/baseline-tests`                           | Baseline run of the existing tests                                                         | `role:test-writer`                                                                                        | `yes` | `no`  |
| `refactor/initial-implementation`                   | Routed Quality implementer per initial packet                                              | `role:ui-implementer,nodejs-implementer,rust-implementer,generic-product-implementer,generic-implementer` | `no`  | `no`  |
| `refactor/review`                                   | Routed reviewers of the refactoring                                                        | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `refactor/post-validation-checks`                   | Post-validation checks (validates a Fast packet)                                           | `role:code-validator`                                                                                     | `no`  | `no`  |
| `refactor/post-validation-tests`                    | Post-validation test run (validates a Fast packet)                                         | `role:test-writer`                                                                                        | `no`  | `no`  |
| `retro/session-analysis`                            | Read-only analysis leaf for one selected session source                                    | `standard`                                                                                                | `yes` | `no`  |
| `focus/session-analysis`                            | Read-only goal-trajectory analysis leaf for one admitted session                           | `standard`                                                                                                | `yes` | `no`  |
| `review/design-decision-sources`                    | Read-only design-decision search per active source                                         | `standard`                                                                                                | `yes` | `no`  |
| `review/technical-validation`                       | Technical validation of the review scope                                                   | `role:code-validator`                                                                                     | `yes` | `no`  |
| `review/quality-review`                             | Routed reviewers per bucket and directory split                                            | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `review-acceptance-lens/acceptance-review`          | Read-only acceptance check of a pull request against its trusted sources                   | `role:acceptance-reviewer`                                                                                | `no`  | `no`  |
| `scored-decisions/score`                            | Read-only scoring leaf per scored question of an Automation run                            | `deep`                                                                                                    | `no`  | `no`  |
| `scored-decisions/tie-rescore`                      | Read-only re-score of only the tied options of a scored question                           | `deep`                                                                                                    | `no`  | `no`  |
| `central-reasoning-delegation/judgment`             | Read-only judgment of the written plan, issue plan or concept artifact                     | `deep`                                                                                                    | `no`  | `no`  |
| `documentation-sync-contract/code-documenter`       | In-code documentation update of the sync gate                                              | `role:code-documenter`                                                                                    | `yes` | `no`  |
| `documentation-sync-contract/docs-writer`           | User and technical document update of the sync gate                                        | `role:docs-writer`                                                                                        | `yes` | `no`  |
| `documentation-sync-contract/marketing-writer`      | Root README update of the sync gate                                                        | `role:marketing-writer`                                                                                   | `yes` | `no`  |
| `initial-state-documentation/state-investigation`   | Read-only investigation of the current project state                                       | `standard`                                                                                                | `yes` | `no`  |
| `investigation-method/explore`                      | Read-only Explore investigation of the relevant code                                       | `standard`                                                                                                | `yes` | `no`  |
| `merge-gate/delegated-run`                          | Delegated merge-gate run after Phase 0 (orchestrates its own workers)                      | `standard`                                                                                                | `no`  | `no`  |
| `merge-gate-conflict-resolution/resolver`           | Resolution of a conflicted base-into-head merge                                            | `role:merge-conflict-resolver`                                                                            | `no`  | `no`  |
| `merge-gate-conflict-resolution/verification`       | Independent verification of a conflict resolution                                          | `role:code-validator`                                                                                     | `no`  | `no`  |
| `merge-gate-conflict-resolution/review`             | Routed reviewers of a conflict resolution before commit                                    | `role:frontend-reviewer,nodejs-reviewer,rust-reviewer,generic-product-reviewer`                           | `no`  | `no`  |
| `merge-gate-delegated-run/nested-spawn-probe`       | No-op child proving the delegated merge-gate run can spawn                                 | `mechanical`                                                                                              | `yes` | `no`  |
| `merge-gate-delegation-contract/iterate-delegation` | Delegated iterate workflow run per round (orchestrates its own workers)                    | `standard`                                                                                                | `no`  | `no`  |
| `merge-gate-issue-observation/acceptance-review`    | Read-only judgment of merged issues that state no acceptance criteria                      | `role:acceptance-reviewer`                                                                                | `no`  | `no`  |
| `top-level-gate-run/classify`                       | Classify-only reading of a top-level gate run's log                                        | `role:code-validator`                                                                                     | `no`  | `no`  |
| `deferred-gate-continuation/classify`               | Classify-only reading of a handed-up gate run's log                                        | `role:code-validator`                                                                                     | `no`  | `no`  |
