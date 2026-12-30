# Leave the full test suite to pull request CI in build, fix and refactor

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1132

## Approval view

**Intent:** `build`, `fix` and `refactor` get an opt-in `quick` mode. The run checks locally with format check, build, the other non-suite checks and the tests affected by the change. The full test suite runs only in the pull request's CI. The report says so and never calls the suite passed.

**When `quick` applies:** only with the opt-in on the base branch, delivery through a pull request, GitHub, a detected CI test job that is a required check, and no change to CI workflows, test scripts or the parts of root manifests that define the tests. A change to dependencies alone in `package.json` keeps `quick`, except with sharded CI. In every other case, a repository without CI included, the run stays on `full`. When `quick` is configured, the report names the first reason.

**Decisions**

- One shared setting `validation.candidateMode` (`full` or `quick`, default `full`) for all three workflows.
- `quick` also applies when `effective-flow apply` implements issues through these workflows. `apply` then opens the pull request and reports the suite as left to its CI.
- Under `quick`, `refactor` takes its test baseline from a passed CI run of the base branch. Without that evidence it stays on `full`.
- This repository's sharded CI counts as a detected test job, with its aggregate job as the required check.
- The merge gate stays unchanged. The forge's required check blocks a merge without a green test job.
- `refactor` runs a failing affected test once on the unchanged baseline commit, in a separate worktree, before it counts as a regression. If that run gives no clear answer, `refactor` stops with a report.
- After `quick`, a run is not merged locally. A later request for that stops the run and keeps the branch.
- Two new read-only GitHub queries read the required checks of the base branch and the check results of one commit.
- `setup` asks for the setting and may propose it. Nothing is switched on automatically.
- `pnpm test` in this repository runs at most four test files at a time.

**Non-goals**

- No change to `iterate`, `maintain`, `apply-review` or `review`, and no change to the existing `quick` settings.
- No `quick` on Gitea; the fallback to `full` is documented.
- No store of earlier local test results (#674).

**Risks**

- A failure outside the affected tests shows up only after the push and costs another CI round.
- Editing workflow sources makes recorded eval evidence stale.
- Until an updated skill is installed, the older helper does not know the new `test` script text, so this repository's existing `quick` for conflict commits falls back to `full`.
- An open pull request that has a `quick` conflict commit and then takes over the new `test` script loses that commit's evidence and must be merged by hand.

Glossary change: Candidate validation mode — new

## Requirement

Issue #1132 (open, no comments) asks to stop repeating the full suite locally when the pull request's required CI job runs it anyway. In `build` and `fix` the local run also comes before the review corrections, so it often covers a tree that is not delivered. On 2026-12-30 two parallel local runs reached their container limits (512 processes, 4 GB) and gave no usable result after more than an hour; CI took 8 to 12 minutes.

This is a feature: it adds a setting and changes the validation behavior of three workflows. The planning user settled the issue's two open settings questions, the sharded CI and the merge gate on 2026-12-30.

All code references below were read at `origin/develop` commit `ce0b8bc49fdacddfc2192c5a49cdc558191e3170`.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` issue #1132
**Original outcome:** No repeated full local suite where the pull request's required CI runs it; unchanged behavior without opt-in or evidence; a local full run that fits its container.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none
**Continuation decision:** none

## Architecture decisions

- **One key, `validation.candidateMode`.** It joins `validation.capacityWaitBudgetMinutes` because it governs three workflows and not the merge gate. `config-resolve` gets the operation `candidate-validation` as a third entry of `VALIDATION_CEILINGS`, so the base comparison, the hidden-mode rule and the handling of invalid values are the existing ones. The base is the run's resolved delivery base, not always `delivery.baseBranch`.
- **One owning fragment, `src/shared/candidate-validation.md`.** The three workflows load it lazily and keep only their own points of use. It decides the effective mode, the reason line, the re-checks and the report wording.
- **Reuse detection and integrity.** `ci-detect` and `ci-integrity` stay the only implementation. Callers can already ask for the sharded contract through `conflict: true`; a neutral opt-in input for the same code path is added, and `conflict: true` keeps its meaning. Review-fix rounds keep the unsharded contract.
- **Integrity on uncommitted work.** `build`, `fix` and `refactor` validate before they commit. The tree to compare is the diff baseline's `currentTree`, whose objects live in the private directory `<diff-baseline dir>/objects`. `ci-integrity` therefore gets an optional, validated `objectDirectory`, as `evidence-build` already has. `refactor` decides earlier, before its baseline is captured; there the committed `HEAD` tree is compared and the working tree must be clean, otherwise the run is `full`. Its capture point does not move.
- **Requiredness is read from the base branch.** `pr-status-read` and `pr-required-policy-read` both need a pull request, which does not exist yet. A new read-only forge operation `base-required-checks-read` returns the contexts that active rulesets or classic branch protection require for a branch. It only proves that a context is required; it does not judge bypass rights, exactly like the `required` flag used for review-fix rounds. On Gitea it returns `unsupported-provider`.
- **No commit marker.** `quick` already demands a required check, so the forge blocks a merge without it. A marker would let any later CI or test-script change in the same pull request block the gate for good. A later round that changes those files validates `full` itself.
- **Issue runs of `apply` use `quick` too (user decision).** `apply-issues` runs the three workflows with `Commit: caller-owned`: they work in place and never deliver, so on their own they cannot know that a pull request follows. `apply-issues` therefore announces it with a new control line `Delivery: pull-request <remote base ref>`. The workflow still decides the mode itself; the caller only vouches for the pull request and names its base. `iterate` keeps `Validation: targeted` and never sends the line.
- **Refactor's baseline comes from base-branch CI (user decision).** A passed `push` run of the detected workflow at the baseline commit proves the unchanged tree. This reads forge results for one commit; it stores nothing, so it does not reopen #674. The existing recipe in `build-failure-attribution` stays untouched because it is bound to `build` and to single failures.
- **A separate receipt outcome.** `limited` means "environment" in `build-run-core.mjs` and in its fixed conclusion text. A chosen deferral is not an environment failure, so it gets its own outcome `deferred-ci`, accepted only on the PR lane. When an environment result occurs as well, `limited` wins and the conclusion names both facts.

## Affected files

| File                                                                                                                                                                                                                                                                                                        | Description                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/candidate-validation.md`                                                                                                                                                                                                                                                                        | New: eligibility, reasons, scope, re-checks, baseline evidence, report wording                                                                          |
| `src/shared/build-delegated-run.md`                                                                                                                                                                                                                                                                         | Phase 5 step 1, budget state, Phase 7 final scope, lane and report under `quick`                                                                        |
| `src/tools/fix.md`                                                                                                                                                                                                                                                                                          | Phase 4 validation budget and Phase 5 evidence and summary under `quick`                                                                                |
| `src/tools/refactor.md`                                                                                                                                                                                                                                                                                     | Phase 2 baseline, Phase 5 post-validation and Phase 6 comparison under `quick`                                                                          |
| `src/tools/apply-issues.md`, `src/shared/caller-owned-commit.md`                                                                                                                                                                                                                                            | Control line `Delivery: pull-request`, mode in the `DONE` result, report per issue                                                                      |
| `src/shared/full-suite-limits.md`                                                                                                                                                                                                                                                                           | Full-suite point under `quick`; first slot stays unused until a switch to `full`                                                                        |
| `src/shared/worktree-integration.md`                                                                                                                                                                                                                                                                        | A `quick` candidate is never completed by merge or branch without a full run                                                                            |
| `src/shared/goal-completion.md`                                                                                                                                                                                                                                                                             | Criteria that only the excluded suite can confirm                                                                                                       |
| `src/shared/helper-call-shape.md`                                                                                                                                                                                                                                                                           | Allowed operation `candidate-validation`                                                                                                                |
| `src/shared/model-tiers.md`, `build-lib.mjs`, `docs/developer-guide/subagent-progress-coverage.md`                                                                                                                                                                                                          | The new refactor base-attribution spawn site, also in the closed list of sites reachable from `autopilot`                                               |
| `src/shared/verification-evidence.md`                                                                                                                                                                                                                                                                       | Mapping of a suite left to CI                                                                                                                           |
| `src/shared/build-run-contract.md`                                                                                                                                                                                                                                                                          | Outcome `deferred-ci`, lane rule and conclusion text                                                                                                    |
| `src/shared/pilot-measurement-workflow.md`                                                                                                                                                                                                                                                                  | A final validation whose suite is left to CI maps to `unavailable`, like `limited`, in all three workflows, with or without a build-run receipt         |
| `src/shared/remote-tracker-operations.md`                                                                                                                                                                                                                                                                   | The two new read operations                                                                                                                             |
| `src/shared/setup-advanced-settings.md`, `src/shared/setup-targeted-change.md`, `src/shared/setup-status.md`, `src/tools/setup.md`                                                                                                                                                                          | Block 11 question, Targeted row, status proposal                                                                                                        |
| `src/agents/code-validator.md`, `src/agents/test-writer.md`                                                                                                                                                                                                                                                 | Candidate scope as a third CI-backed quick scope; affected-tests run for refactor                                                                       |
| `src/scripts/config-resolve-core.mjs`, `src/scripts/config-resolve.mjs`                                                                                                                                                                                                                                     | Operation `candidate-validation`                                                                                                                        |
| `src/scripts/conflict-validation-core.mjs`                                                                                                                                                                                                                                                                  | Sharded opt-in input, `objectDirectory`, `push` evidence, accepted `test` script text                                                                   |
| `src/scripts/remote-tracker-core.mjs`, `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs`                                                                                                                                                                          | `base-required-checks-read`, `commit-checks-read`                                                                                                       |
| `src/scripts/build-run-core.mjs`                                                                                                                                                                                                                                                                            | Outcome `deferred-ci` in outcome validation, accepted outcomes, lane replies, completion preparation and the terminal disclosure and supersession rules |
| `src/scripts/setup-status-core.mjs`, `src/scripts/claude-settings-core.mjs`, `src/shared/setup-allowlist.md`                                                                                                                                                                                                | Third proposal with its own sharded CI observation, allowlist entries                                                                                   |
| `package.json`                                                                                                                                                                                                                                                                                              | `test` runs with `--test-concurrency=4`                                                                                                                 |
| `scripts/workflow-contract-tests.mjs`                                                                                                                                                                                                                                                                       | Mapping for the new fragment and changed scripts                                                                                                        |
| `test/candidate-validation-contract.test.mjs`                                                                                                                                                                                                                                                               | New contract tests                                                                                                                                      |
| `test/config-resolve.test.mjs`, `test/conflict-validation.test.mjs`, `test/setup-status-core.test.mjs`, `test/setup-allowlist-contract.test.mjs`, `test/test-capabilities.test.mjs`, `test/build-lib.test.mjs`, `test/model-tiers-contract.test.mjs`, build-run, remote-tracker and validation-budget tests | Extended cases                                                                                                                                          |
| `docs/adr/merge-gate-conflict-validation.md`, `docs/system/index.md`, `docs/system/glossary.md`                                                                                                                                                                                                             | New decision for candidate validation, its summary line, one term                                                                                       |
| `docs/user-guide/configuration.md`, `docs/user-guide/tools-implement.md`, `docs/user-guide/tools-setup.md`, `docs/developer-guide/configuration.md`, `docs/developer-guide/architecture.md`, `docs/developer-guide/build-system.md`                                                                         | Setting, conditions, Gitea fallback, concurrency                                                                                                        |

## Implementation details

### Approach

1. **Limit the local run and measure it first.** Add `--test-concurrency=4` to `scripts.test`. `shardCoverageSupported` compares that script text exactly, so it must accept the old and the new text; otherwise commits already marked `quick` in open pull requests lose their evidence. State in `build-system.md` that hosts with four or fewer cores run more files in parallel than Node's default would. Adjust the test that pins the script. Then run `pnpm test` in a container with 512 processes and 4 GB on a many-core host and record the container command, host cores, peak processes, peak memory, duration and result in `build-system.md`. The peaks come from the container's cgroup files `pids.peak` and `memory.peak`. If a limit is still reached, lower the number and measure again. If the run hangs without reaching a limit, find the waiting test and give its wait a bound; report a cause outside the test code as a follow-up instead of guessing; the container criterion then stays unmet, and the run does not complete until it is met.
2. **Resolver.** Add the key and the operation `candidate-validation` with `tool` and `baseRef`. The result carries `ceiling`, `reason` and `baseComparison` like the two existing operations.
3. **CI helper.** Add the sharded opt-in and `objectDirectory` as decided above. Let `ci-evidence-match` take an expected event, default `pull_request`, with `push` as the only other value.
4. **Forge reads.** `base-required-checks-read` takes `baseRef` and returns availability, reason and the required contexts with their app binding, stated as GitHub Actions, another app, none or unresolved. The forge returns only a numeric app ID; it is compared with the ID the host returns for the app `github-actions`, and a failed read of that ID gives `unresolved`. `commit-checks-read` takes a full commit SHA and returns check entries in the identity shape of `pr-status-read`, including the workflow run ID that shard evidence needs. It collapses superseded reruns with the same rule as `pr-status-read`. Both are bounded and read-only. An unreadable or truncated answer is `unavailable`, never an empty list.
5. **Fragment: decide the mode.** The decision runs once the execution location and lane are known and the base is fetched. The first unmet condition gives `full` and its reason:
   1. the ceiling is `quick`;
   2. delivery is active and its effective completion action is a pull request: an explicit instruction, `delivery.completion: pr`, a Base branch argument or an existing plan pull request. An explicit instruction for a merge or a branch takes precedence over the configuration. In-place work without delivery is `full`, except when a caller-owned run carries a valid `Delivery: pull-request` line, whose base ref is then the run's base. An unset lane is not asked early; it is `full`. In a delegated `build`, only configuration or the existing plan pull request counts, because `record-lane` cannot prove an explicit instruction without a question after the validation;
   3. the run is not under `Validation: targeted`, which keeps its own rules;
   4. the provider is GitHub;
   5. `ci-detect`, with the sharded contract allowed, reports `detected` for the base commit;
   6. every expected instance is a required context of the base branch; for the sharded contract the aggregate job is enough. A context without an app binding counts, one bound to another app or an unresolved one does not;
   7. `ci-integrity` holds between the base commit and the current tree, with `sharded` taken from the detection so that the shard runner files are compared too;
   8. for `refactor` only: the baseline evidence of step 8 holds.

   Without configured `quick` the workflow stops after condition 1, makes no further call and prints no reason line. When `quick` is configured, the report names the reason for `full`.

6. **Fragment: validate under `quick`.** The validator receives the detected test commands as excluded commands and the affected tests of the cumulative change. For the sharded contract that is the root `pnpm test`, and a combined gate containing it is replaced by its other parts. Every other established check runs locally. A changed path the targeted selector does not support is listed as `not covered (targeted)` and left to CI. If the suite cannot be separated from the other checks, the worker reports that and runs neither. It never falls back by itself: the orchestrator switches to `full`, reserves the first full-suite slot and dispatches the run, in `refactor` to the test-writer. This is a further reason for `full`. An environment signature on any remaining check keeps the workflow's present handling. The excluded suite is never put into `Deferred commands:`. An acceptance criterion or validation item that only an excluded command can confirm leaves the completion condition. It is listed word for word as pending in pull request CI and never ticked. For the three workflows, the last `quick` validation stands in for the suite in the pre-commit gate. This rule lives in the new fragment, because `pre-commit-gate` is also loaded by workflows outside this plan.
7. **Fragment: re-check before delivery.** Run integrity again on the tree of every later validation, at the latest on the final tree. When it fails, the run switches to `full` for good. The first full-suite slot is still unused, so the suite runs once on that tree, reserved durably before the dispatch. An unused slot under `quick` is not rerun condition (a). The effective mode, its reason, the detection and the validated tree are kept with the workflow's budget state and survive a resume. In a delegated `build`, the mode decision and the first-slot reservation after a switch are retained under evidence IDs of their own, because an ID can be written only once.
8. **Refactor baseline.** Under a `quick` candidate, Phase 2 runs only the non-test checks locally. The evidence commit is the newest commit of the base branch that the baseline contains. The baseline may differ from it only by the run's own plan file, which covers a run on a plan branch. `commit-checks-read` and `ci-evidence-match` with event `push` must show every expected instance as successful there. A missing, running, failed or ambiguous run means `full` for the baseline and for Phase 5; the run does not wait for CI. In Phase 5 the test-writer runs the affected tests. A failure is not sent back as a regression at once: the test-writer first runs the failing tests once by identity on the unchanged baseline commit. It gets a handoff line of its own and returns `pre-existing`, `new` or `unknown` per test. The run uses a worktree with the existing purpose `base-validation`, including its lifecycle record, conflict stop and cleanup on every exit. `new` is a regression; `unknown` stops the workflow with a report. A failing test whose file or identity does not exist on the baseline commit, or whose file this run changed, is `new` without a baseline run. `unknown` remains for a baseline run that could not execute the test because of its environment or setup. The new spawn site gets its row in the model-tier table and its entry in the `autopilot` site list of `build-lib.mjs`; without the entry the build fails. The same rule holds after a later switch to `full`.

   Under `quick` the excluded suite is no required check for the Phase 2 stop, for the block on an unrepeatable check in Phase 6 or for the pilot record's `completionStatus`. Phase 6 compares the non-test checks with the local baseline and the affected tests with the CI baseline. The summary says that no regression was found in the affected tests and that the full suite is left to pull request CI. It does not confirm unchanged behavior without that limit.

9. **Issue runs of `apply`.** `caller-owned-commit` defines the line `Delivery: pull-request <remote base ref>`. It counts only in the control region and only beside `Commit: caller-owned`. A malformed or second line, or one together with `Validation: targeted`, returns `ABORT: unparseable delivery switch` before any write. `apply-issues` sends it at its Feature, Bugfix and Refactoring sites, with the resolved `plan.base`. The routed workflow applies steps 5 to 8 unchanged, and its `DONE` result adds the effective mode, the reason line and the criteria pending in pull request CI. A `DONE` without a mode is reported as such and never as a passed suite. After `DONE`, only the plan's checkpoint and archival may be added to the validated content before the commit. The deferred suite run that `apply-issues` can grant a bugfix is used only when that run is on `full`. The summary names the mode per issue. When push or pull request creation fails, the existing failure path keeps worktree and branch, and the report says that the suite has not run anywhere. A target pull request that already contains other commits gives `refactor` no CI baseline, so it runs `full` there.
10. **Workflows.** `build` applies the mode in Phase 5 step 1 and Phase 7 step 1, `fix` in Phase 4 step 2, `refactor` in Phases 2, 5 and 6. Correction rounds stay targeted as today. `quick` changes neither reviews nor the correction bounds.
11. **Delivery and records.** Choosing `quick` records the pull request as the run's completion action. If the user later asks for a local merge, the run stops before the worktree is withdrawn, keeps worktree and branch and names a fresh run as the way to a full validation. If the user asks to keep only the branch, or opening the pull request fails, the branch is kept and the report says that the suite has not run anywhere. Delegated `build` records `deferred-ci` for `validation` and `final-validation`, accepted only with a `pr` lane record. Terminal text, verification record, plan completion section and report say `full suite not run locally; left to pull request CI`.
12. **Setup.** Block 11 asks for `validation.candidateMode` and names the trade-off, the base-branch rule and the required-check condition. A Targeted request can set it. `setup status` proposes `quick` where it proposes the existing settings, and also for the sharded contract. The proposal names the pull-request and required-check conditions and is withheld when `delivery.completion` is not `pr`. Nothing is switched on automatically.
13. **Documentation and tests.** Record the decision in the conflict-validation ADR, including why the sharded contract now also serves these workflows, and correct its statement that this repository's own CI stays on `full`. Update guides, glossary, contract-test mapping and `contextBudget` values from the build report.

### State management

- Budget state gains the effective mode and its reason. A resumed run reads the ceiling again. Only when that is `quick`, a missing or unreadable mode record proves neither `quick` nor a free slot: the run stays targeted, starts no unreserved full run, claims nothing about CI and reports the suite as not run. A delegated `build` then records `passed` for the targeted scope with a `reason` that names the missing full run.
- Without configured `quick`, today's rules for a missing record apply unchanged.
- No new store is created.

### API integration

- GitHub: branch rules, branch protection summary, check runs of one commit and the public record of the app `github-actions`, through the existing helper runner.
- Gitea: both new reads return `unsupported-provider`; the workflows then use `full`.

### Edge cases

- No CI, or no detected test job: `full`, as today.
- The base branch moves during the run: detection stays pinned to the base commit read at the start.
- The change edits `package.json` dependencies only: without shards `quick` stays, because `scripts` and `workspaces` are unchanged. With the sharded contract the whole file is compared, so the run is `full`.
- The change edits a test runner file of the sharded contract: integrity fails, so `full`.
- The pull request that introduces the setting: its base lacks the row, so it validates `full`.
- A base other than `develop`, such as an integration branch: every read uses that base; a branch without a required test check gives `full`.
- No affected test is found: the test surface is reported as skipped and left to CI, never as passed.
- `Validation: targeted` item runs of `iterate`: unchanged.
- A caller-owned run without the `Delivery: pull-request` line: `full`, as today.
- Several issues in one `apply` run: each decides its own mode, also when they share one target pull request.

## Acceptance criteria

- [x] With `quick` in effect, `build`, `fix` and `refactor` start no local full suite for baseline or candidate, and report, plan completion and verification record say it was left to pull request CI and never call it passed.
- [x] Without the opt-in, all three workflows behave as before and make no additional forge or CI call.
- [x] With `quick` configured, each unmet condition of step 5, and a suite that cannot be separated, leads to `full` with exactly one reason line that names it.
- [x] A change to a CI workflow, a root manifest's test definition or a test script validates `full`, also when it first appears in a correction round.
- [x] The setting counts only when the same row is on the run's base branch; hidden mode keeps its existing rule.
- [x] `refactor` uses base-branch CI only when every expected instance passed in a `push` run at the evidence commit; otherwise baseline and post-validation run `full`.
- [x] A `refactor` test failure under a CI baseline reaches the implementer only after the same test passed on the baseline commit, or when the test does not exist there in the same form.
- [x] A criterion that only the excluded suite can confirm is reported as pending in pull request CI, is never ticked and does not block completion or the commit.
- [x] This repository's own CI qualifies through the sharded contract, and review-fix rounds keep the unsharded one.
- [x] An issue run of `effective-flow apply` uses `quick` under the same conditions, and its summary names the mode per issue and any suite left to pull request CI.
- [x] A `quick` candidate is never merged locally; a branch kept without a pull request is reported with the suite as not run.
- [x] The merge gate's conditions are unchanged, and an existing `quick` conflict commit keeps its evidence as long as the pull request's `package.json` has not changed since that commit.
- [x] On Gitea the workflows use `full` and name the provider as reason; the user guide states this.
- [x] `setup` offers the setting in Guided, Targeted and `setup status`.
- [x] `pnpm test` in a container limited to 512 processes and 4 GB finishes on a host with at least 24 cores without reaching either limit; the measured peaks are documented.
- [x] Contract tests cover `quick` with complete evidence and each fallback to `full`, for GitHub and Gitea.
- [x] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- Targeted rounds: `pnpm test:workflow-contracts <paths>` plus the new contract test.
- Resolver, CI helper and forge reads: unit tests with an injected runner, including no permission, truncated answer, foreign app binding, missing `push` run and private object directory.
- Build-run: `deferred-ci` accepted on the PR lane and refused on the other lanes; explicit PR instruction without configuration; `limited` and `deferred-ci` in one run.
- Control line: accepted beside `Commit: caller-owned`; ignored outside the control region; refused when malformed, doubled or together with `Validation: targeted`; without it `full`.
- Resume: a lost mode record, and a full run interrupted after a late switch, never start a second or unreserved full run.
- Refactor base attribution: `pre-existing`, `new` and `unknown`, with cleanup on every exit.
- Selector: a change with both supported and unsupported paths stays `quick` and lists the unsupported ones.
- Container measurement of step 1, with limits and host cores recorded.
- Full-suite point: CI's order from `AGENTS.md`.
- `pnpm eval all verify` to list the evidence that became stale; it is reported and not re-recorded in this change.

## Assumptions and open points

- Verified: this repository's ruleset for `develop` requires `Format, test and build` and `Shellcheck`, and CI runs on `push` to `develop`.
- Assumption: a concurrency of 4 fits the container limits; step 1 measures it and lowers it if needed.
- Assumption: the hang came from the limits. Step 1 checks it; it was not reproduced during planning.
- `AGENTS.md` keeps naming `pnpm test` for the full-suite point; its wording changes together with the setting.
- Turning the setting on in this repository is a separate change after the release that contains it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

Deep interactive review of 2026-12-30. All findings are incorporated.

- **Architecture, Important:** The pull-request condition admitted runs that open none. An explicit merge or branch request and in-place work now give `full`. For issue runs of `apply` the user decided that `quick` applies too, which added step 9.
- **Error cases, Important:** Existing `refactor` rules would have stopped or failed a `quick` run. Step 8 now exempts the excluded suite and limits the claim in the summary.
- **Error cases, Important:** A moved or renamed test ended the workflow as `unknown`. It now counts as `new` and is repaired.
- **Error cases, Important:** The rule for a missing record also changed runs without the opt-in. It is now limited to configured `quick`.
- **Architecture, Important:** The new spawn site would have failed the build guard. `build-lib.mjs` and its tests are now listed.
- **Testability, Important:** The container criterion had no measuring method, and its effect on completion was open. The method is named, and the user decided that the measurement must pass before completion.
- **Scope, Important:** The approval view left out five behaviors. They are added.
- **Maintainability, Note:** A change to `pre-commit-gate` would have reached workflows outside the scope. The rule moved to the new fragment.
- **Error cases, Note:** The treatment of rerun checks was missing. It now follows `pr-status-read`.
- **Architecture, Note:** The source for classifying an app binding was missing. It is now named.

### Review history (2026-12-30, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

#### Findings

All findings are incorporated.

- **Error cases, Important:** A worker could switch to `full` without a reserved slot. Now only the orchestrator switches and reserves.
- **Error cases, Important:** A late switch to `full` had no durable record, and a lost record was read as permission for a full run. Both are now defined.
- **Error cases, Important:** A full run at handback was not executable. A later request for a local merge now stops the run and keeps worktree and branch.
- **Architecture, Important:** The refactor check on the baseline commit had no executor. Worker, results, worktree purpose and tier row are now named.
- **Scope, Important:** The approval view was stricter than the body on manifest changes and reason lines. Both now agree.
- **Architecture, Note:** App bindings were not comparable. The forge read now classifies them.
- **Scope, Note:** Setup could propose a setting without effect. The proposal now depends on pull-request delivery.
- **Testability, Note:** Step 1 could end without meeting its criterion. That is now reported as unmet.
- **Maintainability, Note:** One ADR sentence would become wrong. Its correction is part of the documentation step.

## Open points

- No open points.

## Build completion

**Result:** `build`, `fix` and `refactor` have the opt-in `validation.candidateMode: quick`. When every condition holds, the run starts no local full suite, leaves it to the pull request's CI and says so. In every other case it validates `full` and names the first unmet condition. Without the opt-in nothing changes.

**Architecture decisions:** as planned. The rules live in `src/shared/candidate-validation.md` and, for the parts only `refactor` needs, in `src/shared/candidate-validation-refactor.md`. Both load only when the setting is configured. The planning user accepted two additions during the build:

- The build-run receipt has an optional field `fullSuite: "deferred-ci"` beside `limited`, for a run with both an environment result and an excluded suite.
- A resumed run recorded as `quick` switches to `full` when the base branch no longer confirms the setting.

**Refinements from the review:**

- A CI workflow with an explicit `types` filter counts as a detected test job only when the filter contains `opened`, because these workflows usually open a new pull request.
- A finding that `apply-review` runs never uses `quick`.
- When a delegated `build` lost its mode record, an earlier `deferred-ci` receipt stays `deferred-ci`, unless a retained reservation proves a later switch to `full`. The plan had `passed` with the missing full run named.
- A `Delivery:` line without `Commit: caller-owned` stops the run. The plan only said that such a line does not count.

**Affected files:** resolver, CI helper, forge reads, build-run and setup scripts under `src/scripts/`; the two new fragments and the fragments and tools that use them under `src/shared/`, `src/tools/` and `src/agents/`; `build-lib.mjs`, `package.json` and the contract-test selector; tests; guides, glossary and the conflict-validation ADR under `docs/`.

**Validation:** The full chain ran once in CI's order, before the review corrections: format check, 9,801 tests with 9,776 passed, 0 failed and 25 skipped, build and distribution suite. The state after the corrections was checked with the format check, 2,853 mapped contract tests, 1,032 tests of the affected files, the build and the distribution suite; none failed. The full suite did not run again on the final state; it runs in the pull request's CI.

**Container measurement:** 512 processes and 4 GiB on a 24-core host with `--test-concurrency=4`: at most 310 processes and 1.57 GiB for all four commands, no limit reached. The format check needed `--threads=4`: with its default of 24 threads it exceeded 4 GiB and was killed before any test had started.

**Eval evidence:** `pnpm eval all verify` reports no integrity error. All scenarios of `merge-gate`, `iterate`, `next-steps` and `focus` are stale, and `build-context` still has no recorded runs except the current `behavioural-archive-integrity`. How much of this debt comes from this change was not determined. Nothing was recorded again.

**Not tried:** no real `quick` run of `build`, `fix` or `refactor` has taken place. The conditions and helper calls were checked by tests and, read-only, against this repository on GitHub. Gitea was checked by tests only.

## Review findings

**Date:** 2026-12-30
**Reviewer:** Node.js reviewer, two passes (scripts and tests; prompts and guides), each with a pass after the corrections

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    15 |
| Open / Not implemented |     0 |
