# Reduce the local full test suite runtime on the T3 host

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Requirement

Since #980 the full local suite runs once per candidate, so its duration decides when a task is done. On the T3 host `pnpm test` takes about 11.5 minutes alone and 16–25 minutes beside other runs. Reduce that time without removing a test, weakening an assertion or raising a deadline.

Measurements on 2026-12-12 (commit `7e530f03`, T3 host with 6 cores and 12 threads, 8,589 tests, all passing) show that the suite is bound by its amount of work, not by its parallelism:

| Full run                                    |  Wall | CPU time |
| ------------------------------------------- | ----: | -------: |
| Baseline, 11 files at a time (Node default) | 726 s |  5,035 s |
| 16 files at a time                          | 753 s |  5,442 s |
| `fsync` and `fdatasync` turned into no-ops  | 729 s |  5,094 s |

- **Git processes are the largest cost.** The suite starts 449,461 of them, about 1,600 s of CPU time (inferred: total minus the sampled processes). Starting processes scales badly on this host: in a separate probe one `git` start took 2.8 ms alone and 5.3 ms with 11 loops in parallel, and those 11 loops kept only about 5 cores busy.
- **About three quarters of those processes belong to the repeated runtime-state and repository guards** (`rev-parse`, `check-ignore`, `ls-files -- .effective-flow/`, `worktree list`). Several ask one question per process where one process can answer all of them.
- **Full builds are second.** At least 168 runs of `node build.mjs` cost about 1,170 s of CPU time. One build takes 4.5 s alone, almost all of it CPU time on one core. About 1.15 s of it is spent in `runtimeMutationOnLine`, which applies its expensive patterns before it checks whether the line names a runtime-state path at all.

This plan reduces both. The guards are shipped code, so real Effective Flow runs also start fewer processes.

**Workflow rationale:** Refactoring. Guard verdicts, error codes, build output and test semantics stay the same; only the work needed to reach them shrinks.

## Outcome checkpoint

**Primary source:** user request in this repository (`develop`), following the question about the archived plan `docs/plan/archive/2026-11-25-speed-up-the-unit-test-suite-without-removing-tests.md`.

**Original outcome:** the full local suite on the T3 host finishes faster, with an unchanged test set, no weakened assertion and unchanged deadlines.

**Last evaluated attempt:** none.

**No-progress count:** 0

**Accepted size of the gain:** about 10 % (user decision, 2026-12-12).

**Cumulative approach:** less work per guard check and per build. #752 and its follow-ups shortened CI through sharding and did not change the local run.

**Continuation decision:** none.

## Architecture decisions

- **Reduce work instead of adding parallelism.** More parallel files and a file system without `fsync` were measured and bring nothing.
- **Batch the questions of one guard pass; never cache a verdict across passes.** Every mutation keeps its own fresh guard immediately before it. Reusing an earlier verdict would widen the window between check and write.
- **Pass the probed paths as arguments, not over standard input.** Each guard uses one `check-ignore --no-index` call without `-q` and compares the output lines with the paths it asked for. The existing `guardTargets` uses standard input, but the shipped runner in `src/scripts/diff-baseline-core.mjs` does not forward it: Git would read an empty list, and every guarded write of that helper would be refused.
- **A combined call never turns a refusal into a pass.** The result decides in this order:
  - A thrown error, an `error` in the result or a missing exit status (spawn error, timeout) refuses at once.
  - Any other failure exit refuses at once too, with the code and reason of today's first call in that group. One exception: if the pilot guard's `check-ignore` fails, today's separate calls run once more to choose between `not-ignored` and `git-failed`. The guard refuses even if they all pass.
  - For `check-ignore`, exit 1 means that no probed path is ignored, and the refusal names the first one. Exit 0 with at least one line, where every line equals a probed path, gives each path its own verdict.
  - A successful exit with anything else, such as no output, a quoted name or the wrong number of `rev-parse` lines, is unexpected output. Only then do today's separate calls decide fully.
- **The classification exists once.** `runtime-state-guard.mjs` exports two pure helpers: one that compares `check-ignore` output with the probed paths, and one that splits `rev-parse` output by the expected number of lines and trims each line as today. Each guard keeps its own runner and its own error codes.
- **Only the three modules with the highest counts change:** the shared guard, `build-run-core.mjs` and `pilot-measurement-core.mjs`. Two smaller checks in them stay as they are: `observationHandleGuard` and `unpublishedSourceGuard`. `src/scripts/issue-buddy-core.mjs` repeats the same pattern and is the next candidate, but not part of this plan.
- **Builds are made cheaper, not shared between tests.** Many tests build a changed copy of the sources or prove that a build does not drift, so a shared result would weaken them. Which of the 168 builds could safely share a result needs its own analysis and is a possible follow-up.
- **Both parts ship in one pull request** with separate commits for the build and for the guards (user decision, 2026-12-12), so each part can be reverted alone.
- **`pnpm test` and the shard runner stay unchanged.** `src/scripts/conflict-validation-core.mjs` recognizes the exact script text and the blob hashes of the runner files. Starting heavy files first, using the existing CI weights, would save only about 5 s according to a simulation with the measured durations.

## Affected files

| File                                                                                                                                                                                                                                                                                                                                   | Description                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `build-lib.mjs`                                                                                                                                                                                                                                                                                                                        | `runtimeMutationOnLine` returns before its expensive patterns when a line names no runtime-state path; further repeated work in the build guards is removed in profile order               |
| `build.mjs`                                                                                                                                                                                                                                                                                                                            | only if the profile shows repeated reads or repeated include resolution there                                                                                                              |
| `src/scripts/runtime-state-guard.mjs`                                                                                                                                                                                                                                                                                                  | the two shared helpers; `guardTarget` asks its ignore questions in one call; `atomicWrite` guards its temporary file and its target in one pass; `resolveRuntimeRoot` uses one `rev-parse` |
| `src/scripts/build-run-core.mjs`                                                                                                                                                                                                                                                                                                       | `runtimeGuard` and `executionGuard` batch their `rev-parse` and `check-ignore` questions                                                                                                   |
| `src/scripts/pilot-measurement-core.mjs`                                                                                                                                                                                                                                                                                               | `repositoryGuard` batches its `rev-parse` and `check-ignore` questions and keeps its distinct refusal reasons                                                                              |
| `test/runtime-state-guard.test.mjs`, `test/pilot-measurement-git.test.mjs`, `test/build-run.test.mjs`, `test/build-lib.test.mjs`                                                                                                                                                                                                       | equivalence, failure-path and process-count tests                                                                                                                                          |
| `test/support/state-helper-fixtures.mjs`, `test/effective-flow-state.test.mjs`, `test/issue-buddy.test.mjs`                                                                                                                                                                                                                            | fakes of the shared guard answer the combined calls                                                                                                                                        |
| `test/diff-baseline.test.mjs`, `test/pilot-measurement.test.mjs`, `test/pilot-measurement-orphans.test.mjs`, `test/pilot-measurement-timing.test.mjs`, `test/pilot-measurement-contract.test.mjs`, `test/remote-tracker-input-file.test.mjs`, `test/effective-flow-state-ledger.test.mjs`, `test/effective-flow-state-memory.test.mjs` | intercept, match or count individual Git calls; recognize the combined call                                                                                                                |
| `docs/developer-guide/build-system.md`                                                                                                                                                                                                                                                                                                 | short section with the local cost profile, the measuring method and the approaches measured as ineffective                                                                                 |

## Implementation details

### Approach

1. **Record the baseline** on the base commit, through `t3-project`:
   - five builds alone, as CPU time per build. `EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT` isolates the output and `EFFECTIVE_FLOW_BUILD_GIT_HASH` pins the version stamp;
   - one full-suite run that counts Git processes: `GIT_TRACE2_EVENT` names a log file under `/tmp`, and the number of its `"event":"start"` lines is the result. The count does not depend on load.
2. **Make the build guards cheaper.** In `runtimeMutationOnLine`, check for a runtime-state path before any other pattern. This alone lowered a build from about 4.5 s to about 3.8 s in a prototype. Then keep the result per line text within one build, because three guards evaluate the same lines. Keep the three walks themselves separate. Profile again and continue with the next largest repeated work only while the change stays small.
3. **Batch the shared guard** in `guardTarget`, `atomicWrite` and `resolveRuntimeRoot`, with the two helpers.
4. **Batch the private guards** in `build-run-core.mjs` and `pilot-measurement-core.mjs`. Keep the `ls-files` and `worktree list` calls, which answer questions no other command covers.
5. **Adapt and add tests.** A test that intercepts a certain Git call must also assert that its interception fired. Otherwise `test/pilot-measurement-timing.test.mjs`, which synchronizes two starts on one `check-ignore` call, would keep passing without proving anything.
6. **Measure again:** the five builds, one counting run, and one timing run that records wall time, the container's CPU time (`usage_usec` from `/sys/fs/cgroup/cpu.stat`) and the host load. Then write the result and the method to `docs/developer-guide/build-system.md`.

Steps 2 and 3–4 are independent and belong in separate commits. The comments in `runtime-state-guard.mjs` that describe the single calls change with step 3.

Git processes of one successful pass:

| Guard                                  | Today | Target | Remaining calls                                                        |
| -------------------------------------- | ----: | -----: | ---------------------------------------------------------------------- |
| `guardTarget`                          |     3 |      2 | `ls-files`, `check-ignore`                                             |
| `atomicWrite` (two guard passes)       |     6 |      2 | `ls-files`, `check-ignore`                                             |
| `resolveRuntimeRoot`                   |     3 |      1 | `rev-parse`                                                            |
| `runtimeGuard` without / with a target | 7 / 8 |      4 | `rev-parse`, `worktree list`, `ls-files`, `check-ignore`               |
| `executionGuard`                       |     5 |      3 | `rev-parse` including `HEAD`, `branch --show-current`, `worktree list` |
| pilot `repositoryGuard`                |     5 |      3 | `rev-parse`, `ls-files`, `check-ignore`                                |

**Measurement runs.** The user approved exactly three extra full-suite runs (2026-12-12): one counting run before the change, one counting run and one timing run after it. They are separate from the workflow's own validation, and the top-level orchestrator starts them one after another. Each one is a single container call that sets its variables, runs the suite and prints its results before the container ends. This wrapper is an approved exception to the runner rule that full suites run as a plain `pnpm test`; it sets `--weight 8` itself and so keeps the suite's normal admission weight. The timing run is compared with the 726 s and 5,035 s recorded above and is indicative only, because it is a single sample.

### Edge cases

- A path contains a line break: `rev-parse` returns the wrong number of lines, and `check-ignore` returns one quoted line that matches no probed path. In both cases the separate calls decide.
- `.effective-flow` is a symlink: the pilot guard's combined `check-ignore` fails because a probed path lies beyond it. The separate calls then choose the reason, which stays `not-ignored`.
- A target lies outside the runtime-state directory: it is not passed to Git, because that would fail the whole call. The guard evaluates the fixed probes, the containment and the target in today's order, so the same refusal wins.
- The directory is a bare repository, no repository, or a linked worktree where the main checkout is required: the same refusal as today.
- Only one of the probed paths is ignored: refused, naming the first path that is not ignored in today's order. Exit 0 alone proves nothing here, because one ignored path is enough for it.
- `.effective-flow` itself is probed while it does not exist: each guard keeps the spelling it uses today, with or without the trailing slash.
- Git itself fails in `check-ignore`: reported as a Git failure, not as "not ignored".

## Acceptance criteria

- [ ] The build output of all three targets is byte-identical before and after the change to `build-lib.mjs` and `build.mjs`, with the version stamp pinned to the same value.
- [ ] The runtime-state, migration and memory-state build guards report the same violations in the same order as before, for the real sources and for the negative fixtures in `test/build-lib.test.mjs`.
- [ ] The median CPU time of five builds run alone is at least 10 % lower than the baseline from step 1. The goal is 25 %.
- [ ] The helpers that use the shared guard through their own runner, `diff-baseline` included, still write their guarded files.
- [ ] The full suite starts at least 80,000 fewer Git processes than the baseline from step 1 (449,461 at `7e530f03`). The goal is 100,000.
- [ ] For each changed guard in the three modules, tests cover every refusal it knows with an unchanged error code and reason, every result class of the combined calls including the symlinked `.effective-flow`, a combined call that fails once while the separate calls would succeed (refused), and the target number of Git processes from the table above.
- [ ] No guard verdict is reused: a test changes the ignore rules between two mutations of one operation or process and the second one is refused.
- [ ] The full suite passes with no test removed and no test newly skipped. Existing assertions change only where they name the form or number of Git calls; assertions on verdicts, error codes, reasons and effects stay as they are. No timeout, deadline or budget value in `test/`, `scripts/host-driver-tests.mjs` or `evals/host-driver/` changes.
- [ ] `package.json`, `scripts/shard-tests.mjs`, `scripts/shard-tests-core.mjs` and `scripts/test-capabilities.mjs` are unchanged.
- [ ] `docs/developer-guide/build-system.md` names the measured before and after values, including the suite's CPU and wall time with the host load during the timing run, the measuring method and the approaches measured as ineffective.

## Validation plan

- Targeted during the work, as direct `node --test` calls on the named files: `test/build-lib.test.mjs` for step 2; `test/runtime-state-guard.test.mjs`, `test/remote-tracker-input-file.test.mjs`, `test/issue-buddy.test.mjs`, and the `test/effective-flow-state*.test.mjs` and `test/diff-baseline*.test.mjs` files for step 3; the `test/build-run*.test.mjs` and `test/pilot-measurement*.test.mjs` files plus `test/execution-profile-workflow-contract.test.mjs` for step 4. `pnpm test:workflow-contracts` maps only a small part of the changed files.
- At the full-suite point, in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, all through `t3-project`.
- Byte comparison of the three built targets against a build of the base commit.
- The measurements of steps 1 and 6 in the same environment.

## Assumptions and open points

- If a measured gate (build CPU time or Git process count) is missed, the result is documented and put to the user. It is not retried without a decision.
- Expected effect: 100,000 to 125,000 fewer Git processes (about 360–440 s of CPU time) and 180–270 s less CPU time in builds, together about 11–14 % of the suite. That points to roughly 10.5 minutes alone instead of 11.5–12.
- The suite's CPU time (at least 10 % lower) and wall time (at least 5 % lower) are goals, not completion gates (user decision, 2026-12-12). Load-independent values are the gates: Git process count and CPU time per build.
- The share of time lost to other runs on the host remains. It depends on the runner's admission weights, which live outside this repository.
- Changing files under `src/scripts/` or `build-lib.mjs` can make recorded behavioural eval evidence stale. CI reports that as freshness debt; recording new evidence is not part of this plan.
- Out of scope: test removals or merges, shared fixtures across test files, sharing build results between tests, reuse of passed runs (#674), and the host runner's configuration.

## Plan review

**Result:** Approved

All findings of this pass are incorporated. The table counts them as reported.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         1 |    0 |

### Findings

- **Scope, Important:** the gain is about 10 %, and build and guard changes carry different risk. The user accepted one pull request with separate commits.
- **Scope, Important:** eight extra full-suite runs exceeded the workflow's limits. The user approved exactly three.
- **Architecture, Important:** the failure handling reran separate calls in all three modules without need. Failures now refuse at once; only the pilot guard's `check-ignore` still needs the rerun to choose its reason.
- **Maintainability, Important:** the same security-relevant classification would have been written three times. It now lives in two shared helpers.
- **Testability, Important:** two hard gates sat at the lower end of their own estimates. They now have a margin, the former values are goals, and the plan says what happens on a miss.
- **Architecture, Note:** `atomicWrite` guards twice in direct succession. One pass now covers both paths.
- **Error cases, Note:** timeouts and unexpected output were not defined by their result. The decision order now defines them.
- **Testability, Note:** fakes in `test/issue-buddy.test.mjs` would only have passed through the fallback. The file is now listed and part of the targeted run.
- **Scope, Note:** two smaller checks in the changed modules were not mentioned. They are now excluded by name.

### Review history (2026-12-12, plan)

Result at that time: Approved

All findings of this pass are incorporated. The table counts them as reported.

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         1 |    3 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Architecture, Critical:** batching the shared guard over standard input would have made every guarded write of `diff-baseline` fail, because its runner does not forward standard input. Paths are now passed as arguments.
- **Security, Important:** the failure path could have turned a one-time Git failure into a pass. A failed combined call now always refuses; the separate calls only choose the reason.
- **Scope, Important:** the list of affected test files was incomplete and named one wrong file. Corrected.
- **Testability, Important:** a hard run-time criterion could have stopped the implementation because of other load on the host. Run time is now a documented goal (user decision, 2026-12-12).
- **Testability, Note:** the measuring method was not executable from the plan alone. Step 1 now names the call, the data sources and the weight.
- **Maintainability, Note:** the target call counts did not name the remaining calls. Added to the table.
- **Testability, Note:** the plain validation run cannot supply CPU time. It no longer counts as a measurement.
- **Testability, Note:** the targeted run for step 3 missed one affected test file. Added.
- **Scope, Note:** "unchanged assertions" contradicted the planned test changes. The acceptance criterion now limits which assertions may change.
- **Error cases, Note:** the line-break edge case described the wrong symptom for `check-ignore`. Corrected.

## Open points

- No open points.
