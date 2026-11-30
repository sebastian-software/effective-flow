# Balance the unit-test shards with weights measured under CI load

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Requirement

The three CI unit-test shards run for very different lengths. In run
[46328034177](https://github.com/sebastian-software/effective-flow/actions/runs/46328034177)
(`develop` push, commit `1ff5637b`), the spec reporter's final `ℹ duration_ms` line was 311.9 s for
shard 1/3, 435.5 s for 2/3 and 321.2 s for 3/3: 1068.6 s in total. The required gate
`Format, test and build` waits for the slowest shard, so shard 2 adds about two minutes to every
CI run. Goal: all three shards run for roughly the same time.

Verified causes, checked against `origin/develop` at `32f208f3`:

1. **Stale table (likely the main cause).** `scripts/shard-weights.json` dates from #767
   (`4f30d231`, 26 Nov). Sixty commits have landed since. Ten discovered test files have no entry
   and get `DEFAULT_WEIGHT_SECONDS` (5 s): `await-ci-gate-core`, `build-run-harness-branch`,
   `effective-flow-state-worktree-path`, `issue-buddy-flat-planning`,
   `merge-gate-helper-calls-contract`, `path-trust-core`, `plan-contract-format`,
   `remote-tracker-operations-reference`, `worker-git-history-contract` and
   `worktree-reuse-facts-core` (all `test/<name>.test.mjs`). Several of them run git and build
   fixtures. `build-run-harness-branch` is a split-off of the 60–120 s `build-run*` family and
   lands in shard 2.
2. **Weights measured in isolation (contributing, not proven).** `--measure` times each file
   alone, one after another (`measureFiles` in `scripts/shard-tests-core.mjs`). CI runs four files
   at once per shard on a 4-vCPU runner. A replay of the current assignment gives every shard
   about 204 s simulated. The ratio of real to simulated time is 1.53 for shard 1, 1.58 for shard
   3 and 2.14 for shard 2. Shards 1 and 3 fit a uniform slowdown, which would not change the
   assignment. Only shard 2, which holds the unweighted `build-run-harness-branch`, stands out.

User decisions (clarification round, plan review and deep review):

- **Scope: weights only.** Refresh `scripts/shard-weights.json` from per-file durations measured
  in the real CI shards at `--test-concurrency=4`. `scripts/shard-tests*.mjs`,
  `.github/workflows/ci.yml`, `package.json` and the merge-gate shard detection stay unchanged.
- **No missing-weight guard.** A new test file without an entry keeps the 5 s default.
- **Target:** the longest shard runs for at most 390 s, and the longest and shortest shards differ
  by at most 15 % of the longest.
- **A partial improvement still merges.** If the target is missed after the bounded second round,
  the table still merges when the longest shard runs for at most 414 s (5 % better than 435.5 s)
  and the three shards together run for at most 1175 s (1068.6 s × 1.10). Rebalancing moves time
  between shards; the total guard only stops more load overall. The miss is reported, and a
  cost-model plan is recommended as the next step.
- **The simulated spread in step 5 is recorded only.** It has no consequence; CI decides.

Why this boundary matters: `src/scripts/conflict-validation-core.mjs` pins the blob hashes of
`scripts/shard-tests.mjs`, `scripts/shard-tests-core.mjs` and `scripts/test-capabilities.mjs` in
`SHARD_RUNNER_BLOBS`. It also accepts only the exact five-step shard job with the run line
`pnpm test:shard ${{ matrix.shard }}/3 --test-concurrency=<k>`. `scripts/shard-weights.json` is
only required to exist (`shardCoverageSupported`). Changing the table alone therefore keeps merge
gate's sharded conflict validation (#890) working.

**Workflow rationale:** Refactoring. Test set, test semantics, required checks and product
behaviour stay the same; only the runtime split between the shards changes.

## Outcome checkpoint

**Primary source:** user request in this repository (effective-flow, `develop`), citing CI run 46328034177.

**Original outcome:** the longest `Unit tests (i/3)` shard runs for at most 390 s, and the shards differ by at most 15 % of the longest. The test set, the required checks and the merge-gate shard detection stay unchanged. If that target is missed after the second round, a longest shard of at most 414 s with a total of at most 1175 s counts as a partial result.

**Last evaluated attempt:** none.

**No-progress count:** 0

**Cumulative approach:** follows #752 (suite speed-up) and #767 (runtime-balanced shards, first table); #775 measured that table on a CI runner, but in isolation.

**Continuation decision:** none.

## Architecture decisions

- **One metric for shard time.** A shard's duration is the final `ℹ duration_ms` line of the spec
  reporter in the `Unit tests (i/3)` job log. In run 46328034177 it matches the step time within
  about 1 s. Every threshold in this plan refers to that metric.
- **The weight is the time a file occupies its slot under real shard load.** The simulation in
  `simulateDuration` treats a weight as the time a file holds one of the `k` slots. A duration
  measured inside a real shard at `--test-concurrency=4` includes CPU contention. Measuring alone
  does not. This changes the meaning of the table, not the code that reads it.
- **Measure on a temporary branch, never on `develop`.** A draft PR titled
  `[measurement, do not merge] …` follows the #775 pattern. Its PR body says `Refs #767`, never a
  closing keyword. It stays open until the plan reaches one of its end states (see Acceptance
  criteria), then it is closed unmerged and its branch is deleted.
- **A separate workflow file on the measurement branch.** `.github/workflows/shard-timing.yml`
  triggers on `pull_request`, because for a same-repository PR GitHub runs the workflow files of
  the PR's merge ref. `workflow_dispatch` cannot work: the default branch `main` has no source
  tree. The file holds a matrix job `Shard timing (i/3)` with `permissions: contents: read` and
  reuses the pinned action SHAs of `ci.yml`. That keeps the SHA-pinning scan in
  `test/workflow-contracts.test.mjs` (around line 13047) green. `ci.yml` stays untouched, because a
  job added there would break that file's job-order and `needs` assertions (around lines
  12814–12818). No gate or `needs` changes.
- **Read per-file durations from the test runner.** The Node 24 `test:summary` event comes once per
  test file under process isolation, and once more as a final cumulative summary whose `file` is
  `undefined`. A small custom reporter `.mjs` is written to `$RUNNER_TEMP` with a heredoc, so the
  measurement branch adds no file under `scripts/`. It is passed through the existing
  `--test-reporter=<module>` allowlist of `scripts/shard-tests.mjs`. It is the only reporter: the
  allowlist rejects a second one and forwards no `--test-reporter-destination`, so spec output is
  gone in these jobs. The reporter therefore prints every line with the prefix `SHARD-TIMING ` as
  one JSON object:
  - `{"kind":"file","file":<path>,"seconds":<duration>}` per test file. The path is
    `path.relative(GITHUB_WORKSPACE, file)` in POSIX form, matching the table keys;
  - `{"kind":"shard","seconds":<duration>}` for the cumulative summary;
  - `{"kind":"fail","file":<path>,"name":<test name>}` per `test:fail`, for diagnosis.
- **Smooth runner noise.** The measurement covers two attempts of the same workflow run, the
  first run and one "re-run all jobs". Each file's weight is the mean of its values, rounded to
  0.1 s as `roundSeconds` does. A file needs at least one value. Values from a shard job that
  failed are discarded, and only that job is re-run. A second measurement round replaces all
  values from the first round.
- **No change to the cost model or the guard.** The user decided this. If the refresh misses the
  target, the next step is a separate cost-model plan, not a quiet widening of this one.

## Affected files

| File | Description |
|---|---|
| `scripts/shard-weights.json` | Replaced by the measured table: one entry for every file `discoverTestFiles` found at the measurement base commit and that still exists at the PR head. This includes the ten files without weights today. The table keeps the sorted form of `serializeWeights`. |
| `docs/developer-guide/build-system.md` | The paragraph on the table (around lines 55–63) explains that weights are slot durations under real shard load. It replaces the `--measure` recommendation with the measurement procedure, inlining the reporter source and the workflow outline (about 20 lines) so the next refresh can be reproduced from `develop`. It states that `--measure` and the comments in `scripts/shard-tests-core.mjs` (line 36, usage text at line 55) still describe isolated timing, and that those files stay unchanged because `SHARD_RUNNER_BLOBS` pins them. It reports the measured spread of loaded to isolated times (step 3) without a causal claim. |
| Measurement branch only (not merged): `.github/workflows/shard-timing.yml` | The temporary matrix job with the reporter heredoc. |

`scripts/shard-tests.mjs`, `scripts/shard-tests-core.mjs`, `package.json`,
`.github/workflows/ci.yml`, `src/scripts/conflict-validation-core.mjs` and every test stay
unchanged on `develop`. The commit type is `test:` (precedent #767), so no release is cut for an
unshipped change.

## Implementation details

### Approach

1. **Probe the reporter as the measurement's first run.** No local host execution is needed: the
   first attempt of the measurement workflow is the probe. It confirms three things. Each file
   emits a `test:summary` with `file` and `duration_ms`. The cumulative summary can be told apart.
   An absolute reporter path in `--test-reporter=` resolves. The reporter also records, with
   `performance.now()`, the span from the first event it gets for a file to that file's
   `test:summary`. If that span differs from `duration_ms` by more than 1 s or more than 5 % for any
   file, use the span as the value. If per-file `test:summary` events do not arrive at all, stop
   and report. The Node 24 documentation makes this unlikely. Write the result in the measurement
   PR.
2. **Measurement branch.** Round 1 branches from current `origin/develop`. Round 2 branches from
   the implementation branch head. Record the base commit either way. Add
   `.github/workflows/shard-timing.yml` as described in the architecture decisions, using the same
   checkout, pnpm, Node 24 and install steps as `unit-tests`, and running
   `pnpm test:shard <i>/3 --test-concurrency=4 --test-reporter=<absolute reporter path>`. After the
   first attempt, re-run all jobs once. Read each attempt with
   `gh run view <id> --attempt <n> --log`. Filter the lines by job name and the `SHARD-TIMING `
   prefix, strip the timestamp, and note which shard each file ran in.
3. **Build the table and record the spread.** Merge the `file` values from all three shards and
   both attempts into one map, using the mean from the architecture decisions. A discovered file
   without any value means a reporter or run gap: re-run, never estimate. Write the table in the
   exact `serializeWeights` form: sorted keys, two-space JSON, trailing newline. Also record the
   ratio of loaded to isolated time per file, with the median and range. Leave out the ten files
   without a weight and every file changed since `4f30d231`, since their old values do not compare.
4. **Calibration check (recorded only).** Replay the measured weights over the assignment the
   measurement actually ran, using the shard per file from step 2. Compare each shard's simulated
   duration with that shard's `kind: shard` value. A gap of more than ±10 % marks the slot model as
   inaccurate. The plan continues, but the cost-model follow-up is then recommended whatever step 7
   shows.
5. **Simulated prediction (recorded only).** Run
   `node scripts/shard-tests.mjs --list i/3 --test-concurrency=4` for i = 1..3. No file from the
   measurement base may carry `(default weight)`. Record the spread of the simulated durations in
   the PR; it has no consequence.
6. **Implementation PR.** Round 1 opens one PR against `develop` with the new table and the
   `build-system.md` paragraph, rebased onto current `develop`. Round 2 updates the same PR. The PR
   names every test file that landed after the measurement base and so carries the 5 s default.
7. **Check balance in CI.** Judge only the CI run of the implementation PR's final head commit,
   using the shard-time metric. If it misses the target and this was round 1, run round 2 (steps
   2–6). Expect shard 1, with `host-driver.test.mjs`, to drift most. After round 2, apply the end
   state rules in the acceptance criteria. After a merge, post the first `develop` push run's three
   shard times as a comment on the merged PR. In every end state, close the measurement PR unmerged
   and delete its branch.

### Component structure

Not relevant: no code structure changes on `develop`.

### State management

Not relevant.

### API integration

Not relevant.

### Styling approach

Not relevant.

### Accessibility

Not relevant.

### Edge cases

- **Shard 1 and `host-driver.test.mjs` are measured beside unusually light neighbours.** Today
  shard 1 holds only 424.5 s of summed weight. `host-driver.test.mjs` takes 179.2 s alone and runs
  its Python cases at concurrency 2. Its other 55 files sum to about 245 s over three slots. After
  rebalancing, shard 1 takes about 70–90 % more load, and `host-driver.test.mjs` is likely to slow
  down. That makes shard 1 the most likely new longest shard and the main reason for round 2. The
  calibration in step 4 does not catch this, because it checks only the old assignment.
- **`host-driver.test.mjs` sets a floor.** Its time under load may by itself set a lower bound for
  one shard above the 390 s target. Perfect balance with three shards is then impossible, and the
  partial-improvement rule decides.
- **Tests land on `develop` during the measurement.** Files added after the measurement base have
  no weight and get the 5 s default (user decision). The implementation PR names them. An entry
  whose file no longer exists already fails `test/shard-tests.test.mjs` and must be removed.
- **A failing or flaky shard job during measurement.** Its `kind: fail` lines name the cause. Its
  values are discarded, and only that job is re-run.
- **Merge-gate detection.** Changing only `scripts/shard-weights.json` leaves `SHARD_RUNNER_BLOBS`
  and the run-line check unaffected. The implementation PR must not touch any of the three pinned
  scripts.

## Acceptance criteria

The plan is complete when exactly one of the end states T, P or A below is reached and recorded,
and the measurement PR is closed unmerged with its branch deleted.

- [ ] **Always:** the implementation PR changes only `scripts/shard-weights.json` and
  `docs/developer-guide/build-system.md`. The table has a measured entry for every file that
  `discoverTestFiles` found at the measurement base and that still exists at the PR head.
  `test/shard-tests.test.mjs` passes unchanged. `--list` shows `(default weight)` only for files
  the PR body names as added after that base. The PR body records the measurement run IDs with
  their attempt numbers, the calibration result from step 4, the ratio spread from step 3 and the
  simulated spread from step 5.
- [ ] **End state T (target met, merged):** in the CI run of the final head commit, the longest
  shard time is at most 390 s, and the longest and shortest differ by at most 15 % of the longest.
- [ ] **End state P (partial, merged after round 2):** T was missed in both rounds. In the CI run of
  the final head commit, the longest shard time is at most 414 s, and the three shard times sum to
  at most 1175 s. The PR body records the miss and recommends a cost-model plan.
- [ ] **End state A (not merged after round 2):** neither T nor P holds. The implementation PR is
  closed unmerged, with a final comment that records the measured shard times and recommends a
  cost-model plan.

## Validation plan

- Locally through `t3-project`: `pnpm agent:check` and `node --test test/shard-tests.test.mjs
  test/conflict-validation.test.mjs test/workflow-contracts.test.mjs`. The full suite runs in the
  PR's CI: the change touches no distribution source, so AGENTS.md does not require the full local
  CI order.
- `node scripts/shard-tests.mjs --list i/3 --test-concurrency=4` for i = 1..3 (step 5).
- CI: the three shard times of the final head commit's run decide the end state. The first
  `develop` push run after a merge is posted as a comment on the merged PR. It documents the result
  but is not a gate.
- Merge-gate shard detection stays intact: `test/conflict-validation.test.mjs` passes, and the
  implementation PR changes none of the pinned scripts.

## Assumptions and open points

- GitHub runner noise of about ±5–10 % per run is assumed. The 15 % spread target, the 414 s
  partial threshold and the 10 % total guard leave room for it; two attempts per file smooth it.
- A file's duration in its old shard is only a first estimate for its new shard. It holds badly for
  `host-driver.test.mjs` (see the edge cases). Round 2, measured from the new assignment, covers
  that.
- Deliberately out of scope (user decisions): cost-model change in `shard-tests-core.mjs`, CI
  artefacts and a calibration command, a guard for missing weights, more shards.

## Plan review

**Result:** Approved

### Summary

| Area | Critical | Important | Note |
|---|---:|---:|---:|
| Architecture | 0 | 1 | 1 |
| Security | 0 | 0 | 1 |
| Data protection | 0 | 0 | 1 |
| Error cases | 1 | 4 | 5 |
| Testability | 0 | 4 | 3 |
| Scope | 0 | 0 | 2 |
| Maintainability | 0 | 1 | 2 |

### Findings

Round 1, internal review (all incorporated):

- Testability, Important: nothing checked that measured weights explain the measured runs. Added the step 4 calibration check.
- Error cases, Important: the "no default weight" criterion could not hold if `develop` gains test files during the measurement. Limited to the measurement base; later files are named.
- Error cases, Important: no end state for a missed target. Added the partial-improvement rule by user decision.
- Architecture, Important: contention is not similar for shard 1 with `host-driver.test.mjs`. Assumption corrected, and the second-round trigger adjusted.
- Maintainability, Important: the refresh procedure relied on unmerged code. `build-system.md` now inlines it.
- Error cases, Note: cause 2 was overstated. Reworded, and the doc sentence rests on the measured spread.
- Testability, Note: `test:summary` semantics needed a probe. Added in step 1.
- Architecture, Note: a job in `ci.yml` would break workflow-contract assertions. Moved to a separate workflow file.
- Security, Note: measurement-job permissions were unstated. Set to `contents: read`.
- Error cases, Note: the rules for single-run values and missing files contradicted each other. Resolved.
- Scope, Note: the measurement PR was closed too early, and round 2 had no merge rule. Fixed.
- Testability, Note: the targets were loose. Set to 390 s with a 15 % spread by user decision.
- Scope, Note: the full local `pnpm test` was unneeded. Focused tests locally, full suite in CI.

Round 2, deep review (all incorporated):

- Error cases, Critical: the per-shard regression clause contradicted rebalancing and compared shards by index. Replaced by user decision with a 1175 s total guard.
- Testability, Important: "measurable improvement" was undefined beside runner noise. Set by user decision to a longest shard of at most 414 s.
- Testability, Important: step 4 lacked the real shard time once spec output is replaced. The reporter now emits a `kind: shard` line.
- Error cases, Important: round 2 would have re-measured the old assignment. Round 2 now branches from the implementation head, updates the same PR, and only the final head's CI run is judged.
- Error cases, Important: the trigger, attempt-specific log reads and log-line parsing were unspecified. Added `on: pull_request`, `--attempt`, and the `SHARD-TIMING ` prefix.
- Testability, Important: the acceptance criteria lacked a single completion condition and the not-merged end state. Defined end states T, P and A.
- Testability, Note: the consequence of a simulated-spread miss was unclear. Recorded only, by user decision.
- Error cases, Note: the probe fallback and its threshold were vague, and a local host probe was not allowed. The probe is now the first CI attempt, with a 1 s / 5 % rule and an abort path.
- Data protection, Note: reporter paths were absolute. Normalised to repository-relative POSIX form.
- Maintainability, Note: AC 1 contradicted the removal of deleted files. Limited to base files still present.
- Error cases, Note: the ratio evidence mixed code drift with contention. New and changed files are excluded, and the sentence is non-causal.
- Error cases, Note: failing or flaky measurement jobs had no rule. Added `kind: fail` lines and a discard-and-rerun rule.
- Maintainability, Note: the shard-time metric and commit type were imprecise. One metric is named, and the type is `test:`.

## Open points

- No open points.
