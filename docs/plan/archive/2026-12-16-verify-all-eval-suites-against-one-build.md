# Verify all eval suites against one build

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1057

## Requirement

Checking behavioural eval evidence for all five suites (merge-gate, iterate, next-steps,
build-context, focus) runs `build.mjs` five times: every `pnpm eval <suite> verify` call builds the
portable skill into its own temp root. The maintainer observed about 110 s per suite, 8.8 and 9.4
minutes in total per validation, and CI repeats the same sequence.

Verified context: the build is suite-independent. `buildPortableSkill(outputRoot)` takes no suite
argument and always stamps the fixed hash `'eval'`, so on one tree and environment all five builds
are identical. Everything suite-specific happens after the build, against the built tree.

Goal: add `pnpm eval all verify [--mode report|strict] [--verdict-dir <dir>]`. It builds the
portable skill once in this process and verifies every suite against that build. Switch the CI step
`Behavioural eval evidence` and the documented local command to it. Per-suite verdict text,
`--mode` semantics and exit-code behaviour stay unchanged, and the single-suite command keeps
working as before.

Workflow rationale: Feature, because this adds a new CLI form (`all`) and a new option
(`--verdict-dir`) to the eval CLI. The existing per-suite behaviour stays unchanged.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow #1057
**Original outcome:** Verifying all five eval suites runs `build.mjs` at most once per tree state.
Verdicts, modes, exit codes and the per-suite CI reporting stay unchanged, and a changed tree is
never verified against a stale build.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** one build per process, shared by a multi-suite `verify`; no persistent cache
**Continuation decision:** none

## Architecture decisions

- **One build per process, no cache across processes** (decided by the user, issue option 1). Every
  `all verify` invocation builds fresh from the current working tree, so a stale build cannot exist.
  A tree-hash cache (option 2) was rejected: a `git` tree hash misses dirty and untracked files,
  the version files and `process.env`, which all feed `build.mjs`.
- **Command form `pnpm eval all verify`** (decided by the user). `all` becomes a reserved suite name
  accepted only with `verify`. The argv shape `<tool> <command> [options]` stays unchanged.
- **Per-suite verdict files** (decided by the user). `--verdict-dir <dir>` makes `all verify` write
  one file per suite, so CI keeps one step-summary section per suite without parsing combined output.
- **`verifyFreshness` takes an optional prebuilt `skillRoot`.** The value must be
  `portableSkillRoot(outputRoot)` of a complete build, because build-context's
  `verifyAdditionalEvidence` also reads the sibling native targets
  (`resolve(skillRoot, '../../<target>/effective-flow')`). When `skillRoot` is given, the function
  neither builds nor removes the output root. Without it, today's behaviour is unchanged: a unique
  temp root, one build, removal in `finally`. `provisional-release.mjs` (a build-context instrument
  file) and all existing callers keep working without edits. The shared build stays read-only
  because overlays and the build identity copy through `pristineScenarioBuildIdentity` before they
  write.
- **One canonical suite list.** A frozen, ordered list of the five suite names
  (`merge-gate`, `iterate`, `next-steps`, `build-context`, `focus`, the current CI order) lives in
  `evals/_scaffold/suite-loader.mjs`. Tests pin it against the suite directories on disk and against
  the CI summary loop's list, so a new suite cannot be silently left out of `all` or out of the
  summary.
- **Shared verdict rendering.** The single-suite path and `all` produce each suite's verdict through
  one function. That keeps a suite's verdict text identical between both paths.
- **No instrument-file edits.** Verified: `eval.mjs`, `round-core.mjs`, `build-identity.mjs` and
  `suite-loader.mjs` are in no suite's `instrumentFiles`. The change stays out of every instrument
  file. The new module must sit in `evals/_scaffold/`, not in `evals/build-context/_scaffold/`,
  because build-context hashes every `.mjs` there. The CI edit moves build-context's `policyDigest`
  (`.github/workflows/ci.yml` is one of its `POLICY_PATHS`). That has no effect, because the PR581
  provisional path that consumes it is retired (`release-and-installation.md`).

## Affected files

| File                                                                                                | Description                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `evals/_scaffold/round-core.mjs`                                                                    | `verifyFreshness(suite, { resultsDir, skillRoot })`: reuse a given `skillRoot`; build and clean up only when absent                                                                                                                                                                                                   |
| `evals/_scaffold/suite-loader.mjs`                                                                  | export the frozen, ordered `EVAL_SUITES` list; reject the reserved name `all` explicitly in `loadSuite`                                                                                                                                                                                                               |
| `evals/_scaffold/verify-render.mjs` (new)                                                           | side-effect-free per-suite verdict rendering, moved from `printFreshness` and the `verify` branch of `eval.mjs`, writing to supplied sinks                                                                                                                                                                            |
| `evals/_scaffold/verify-all.mjs` (new)                                                              | core of the multi-suite verify: clear stale verdict files, build once, loop over suites, per-suite isolation, aggregated result; injectable build and verify for tests                                                                                                                                                |
| `evals/eval.mjs`                                                                                    | branch on `all` before `loadSuite`; an `all`-only option set with `mode` and `verdict-dir`; reject `all` while `EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR` is set; import the renderer from `verify-render.mjs` for both paths; update `usage()`                                                                         |
| `test/fixtures/eval-verify-render/` (new)                                                           | two or three composite golden fixtures captured from the base-commit CLI before the refactor, with their input reports                                                                                                                                                                                                |
| `.github/workflows/ci.yml`                                                                          | step `Behavioural eval evidence`: one `pnpm eval all verify` call captured to a log, then one summary section per suite file                                                                                                                                                                                          |
| `test/eval-verify-all.test.mjs` (new)                                                               | unit tests of the multi-suite core with stubbed build and verify; render-function equivalence against the golden fixtures; CLI argument validation; `EVAL_SUITES` against the suite directories                                                                                                                       |
| `test/workflow-contracts.test.mjs`                                                                  | rewrite the tests "package evidence reporting preserves broad checks …" (adding the `EVAL_SUITES` equality and order check against the CI summary loop) and "the CI evidence loop reports every suite and preserves process failures …" for the `all` form; both keep an `// Invariant:` line; no action-ref matching |
| `AGENTS.md`                                                                                         | Behavioural evals paragraph: name `pnpm eval all verify` as the single-build check for all suites (one short clause)                                                                                                                                                                                                  |
| `docs/developer-guide/build-system.md`                                                              | line ~617: CI runs `pnpm eval all verify --mode report`                                                                                                                                                                                                                                                               |
| `docs/developer-guide/release-and-installation.md`                                                  | line ~131: the step verifies all five suites against one build                                                                                                                                                                                                                                                        |
| `evals/merge-gate/README.md` (and other suite READMEs only where they describe checking all suites) | mention `pnpm eval all verify` beside the single-suite form                                                                                                                                                                                                                                                           |

## Implementation details

### Approach

1. **`verifyFreshness` seam.** Add an optional `skillRoot` option. If it is present, check that it
   exists and skip `mkdtemp`, `buildPortableSkill` and the `finally` removal. Everything after the
   build (pinned scenario walk, overlay copies, `verifyAdditionalEvidence`, disposition) stays
   unchanged. Document in a comment that `skillRoot` must be the portable root of a complete build
   with its sibling targets, and must not be written to.
2. **Canonical suite list.** Export `EVAL_SUITES` from `suite-loader.mjs` in the current CI order.
   `loadSuite` rejects the reserved name `all` explicitly (today it fails only because `evals/all/`
   does not exist, and `SUITE_NAME_RE` accepts the name), so a future `evals/all/` directory fails
   clearly instead of being shadowed by the CLI branch.
3. **Verdict rendering.** First capture two or three composite golden fixtures from the base
   commit (decided by the user in the deep review): one report that hits every rendering branch,
   rendered in report mode; the same report in strict mode; and one thrown-error case. The composite
   report covers no archived runs, `missing-stamp` freshness, `details`, `candidate basis`, waiver
   counts, a stale run with archived and current digests and drift lines, `validityProblems`,
   `fixtureEvaluation`, recorded negatives, the top-level `report.findings` line, the `failsReport`
   stderr line and the strict-mode stderr lines. The build-context and focus "disabled capability"
   lines need a second suite name, so render that report under one of them as well if it does not
   fit the three cases. Capture by spawning the base-commit CLI as a child process,
   `node --experimental-test-module-mocks --import <preload> evals/eval.mjs <suite> verify --mode
<mode>`. The preload mocks `./_scaffold/round-core.mjs` so `verifyFreshness` returns the
   constructed report. The child's real streams give exact stdout, exact stderr and, through one
   shared pipe, the true emission order. Commit each case as one `.json` file holding the input
   report, suite, mode, stdout, stderr, the combined stream, `baseCommit` and `captureMethod`. oxfmt
   formats JSON too, so write the fixtures through `pnpm format` and compare after parsing; string
   values stay intact. Never use `.md`. The capture harness is not committed. Then move that logic into `evals/_scaffold/verify-render.mjs`, a module that runs
   nothing on import. `eval.mjs` runs `main()` on import, so neither `verify-all.mjs` nor a test
   can import the renderer from there. The function takes the report, the suite name and the mode,
   writes to supplied stdout and stderr sinks, and returns whether the suite failed. The
   single-suite branch calls it with `process.stdout` and `process.stderr`, so its output stays
   byte-identical.
4. **Multi-suite core (`verify-all.mjs`).**
   - Validate all arguments before any build, as the single path does. `verify-all.mjs` owns this:
     `--mode` (existing message `--mode accepts report or strict, not <x>`) and the results seam
     (step 5), whose environment value `eval.mjs` passes in so unit tests can drive the rejection.
     An argument error exits 1 and leaves `--verdict-dir` untouched.
   - Right after argument validation succeeds, with `--verdict-dir`: create the directory if missing
     and delete `<dir>/<suite>.txt` for every entry in `EVAL_SUITES`, so a reused directory never
     shows an old verdict once a run has started.
   - Load every suite in `EVAL_SUITES` before the build. A `loadSuite` error fails the whole run
     before the build. Errors from `discoverSuite`, which runs inside `verifyFreshness`, arrive after
     the build and are per-suite failures.
   - Create one unique temp root, call `buildPortableSkill` once, and remove the root in `finally`.
     The unique root is required: `build.mjs` swaps through fixed `dist.tmp` and `dist.bak` paths.
   - For each suite in order: call `verifyFreshness(suite, { resultsDir, skillRoot })`, then render
     its verdict through the shared function. A thrown error is caught **per suite** and rendered
     as that suite's error message (the text `main().catch` prints today). The suite counts as
     failed, and the loop continues.
   - Return per-suite results and an aggregated failure flag.
5. **CLI wiring (`eval.mjs`).**
   - Branch on `tool === 'all'` before `loadSuite`. `all` is accepted only with `command ===
'verify'`. Any other command fails with `all only supports verify` plus the usage text.
   - `all` fails with `all does not support EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR; verify one suite
instead` while that variable is set and non-empty (decided by the user; checked in
     `verify-all.mjs`, see step 4). The seam names one
     suite's corpus, and passing it to all five suites would judge every suite against that one
     corpus. An empty value still reads as unset, as in the single-suite form.
   - Options for `all verify` come from their own option set (`mode`, `verdict-dir`), added to
     `ALL_OPTIONS`. `COMMAND_OPTIONS.verify` stays `mode` only, so the single-suite form rejects
     `--verdict-dir` with the existing `verify does not accept --verdict-dir` message.
   - Console output: for each suite, a header line `== <suite> ==`, then that suite's verdict
     exactly as `node evals/eval.mjs <suite> verify` would print it.
   - Verdict files: `<dir>/<suite>.txt` holds that suite's eval stdout followed by its stderr, in
     emission order (today every stderr line follows the complete stdout block). It contains eval output only: no pnpm banner and no build output, because the shared
     build's stderr belongs to no single suite. A failed file write is exit 1.
   - Exit code: 1 if any suite failed (report-mode integrity failure, strict-mode failure or a
     thrown error), if the build or a suite load fails, or if a verdict file cannot be written.
     Otherwise 0.
6. **CI.** Replace the five-call loop with:
   - one call, `pnpm eval all verify --mode report --verdict-dir "$RUNNER_TEMP/eval-verdicts" 2>&1 |
tee "$RUNNER_TEMP/eval-all.log"`, with `status=${PIPESTATUS[0]}` taken right after it. The job
     log streams progress as before and still shows it if the job times out. Without `pipefail`,
     `bash -e` does not abort on this line, so the summaries are still written;
   - a loop over the five suite names that appends each file as a summary section with the
     unchanged heading `### <suite> eval evidence (package report; capability qualification
separate)`. Verdict files go only into the summary, because the log already streamed them;
   - a missing file produces a section stating the verdict was not reached, plus the tail of
     `eval-all.log`, so the cause stays visible, and sets `status=1` itself. The step must not rely
     on the call's exit status here, so an `all` defect that skips a suite but exits 0 still fails.

   Keep the "never omit a suite" comment. The step still has no `if`.

7. **Docs.** Update `AGENTS.md` with one short clause (this text is paid for in every session), plus
   `build-system.md`, `release-and-installation.md` and the READMEs listed above.

### Edge cases

- **Build fails:** no suite is verified. Exit 1 with the build error. Stale verdict files were
  already removed, so CI writes a "verdict not reached" section with the log tail for each suite.
- **Suite discovery fails** (`discoverSuite` inside `verifyFreshness`): a per-suite failure after
  the build; the other suites continue. A `loadSuite` failure stops the whole run before the build.
- **One suite throws** (torn corpus, malformed additional-verifier verdict): that suite's verdict
  carries the error and fails. The remaining suites are still verified against the same build.
- **Torn corpus retry:** stays per suite inside `verifyFreshness`. Its retry rereads only that
  suite's corpus and does not rebuild.
- **`EFFECTIVE_FLOW_EVAL_PAUSE_AT=verify-scenario-read`:** under `all` it would fire in every suite's
  walk. Tests that tear or hold the corpus stay on the single-suite form.
- **`--mode` typo:** rejected before any build, in both paths; an existing `--verdict-dir` stays
  untouched.
- **`EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR` set:** `all` is rejected before any build; corpus-level
  tests stay on the single-suite form.
- **`all` with another command** (`all prepare`, `all publish`): rejected with usage, and nothing is
  built.
- **`--verdict-dir` with a single suite:** rejected with the existing per-command message.
- **Concurrent `all verify` runs:** each uses its own unique temp root, as the single path does today.
- **Tree changes during the run:** the build reflects the tree at build time, and later suites are
  verified against it. This matches today's single-suite behaviour, where one call's build and walk
  also span time. No build outlives the process.
- **`provisional-release.mjs`:** unchanged. It omits `skillRoot` and keeps building itself.

## Acceptance criteria

- [ ] `pnpm eval all verify` runs `build.mjs` exactly once per invocation. A unit test with a
      counting build stub asserts one build for five suites, and a further test asserts one build even
      when a suite throws.
- [ ] Without `skillRoot`, `verifyFreshness` behaves as before. The existing verify tests
      (`merge-gate-eval-round-verify-corpus`, `merge-gate-eval-round-verify-corruption`, `focus-eval`
      verify cases, `merge-gate-eval-round-publication`) pass unchanged.
- [ ] For each of the two or three composite golden fixtures captured from the base-commit CLI
      before the refactor, the shared render function in `evals/_scaffold/verify-render.mjs` produces
      byte-identical stdout, stderr and combined stream (unit test). Together the fixtures reach every
      rendering branch listed in Approach step 3, and each records `baseCommit` and `captureMethod`. The `all`
      console block for a suite equals its rendered stdout and stderr, and its verdict file equals the
      combined stream. The baseline is `node
evals/eval.mjs <suite> verify` output, without a pnpm banner or build stderr.
- [ ] `--mode report|strict` semantics per suite are unchanged. Unit tests with stubbed reports cover:
      integrity failure → exit 1 in both modes; strict debt → exit 1 only in strict mode; report-mode
      debt → exit 0. Exit 1 if any suite fails.
- [ ] One suite throwing does not stop the others. All other suites still produce verdicts and
      verdict files, and the exit is 1.
- [ ] A pre-existing `<dir>/<suite>.txt` is removed before the build, and a build failure leaves no
      verdict file behind (unit test).
- [ ] `all` combined with any command other than `verify`, a mistyped `--mode`, `--verdict-dir`
      on a single suite, and `all` with a non-empty `EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR` each fail
      without building, with the messages named in Approach steps 4 and 5. "Without building" is
      observed: the CLI tests set `TMPDIR` to a path that does not exist and assert the exact
      argument-error message with no `ENOENT` or `mkdtemp` error (a started build would have failed
      in `mkdtempSync` first). The `all` unit tests assert that the injected build stub was never
      called. An empty temp directory would not prove this, because the temp root is removed in
      `finally`. An empty value of that variable does not block `all`.
- [ ] `loadSuite('all')` fails with a reserved-name error (unit test).
- [ ] `EVAL_SUITES` equals the set of `evals/*/suite.config.mjs` suite directories
      (`test/eval-verify-all.test.mjs`), and equals the CI summary loop's list in order (the rewritten
      "package evidence reporting …" test in `test/workflow-contracts.test.mjs`). `all verify` covers exactly that list in that order.
- [ ] The two rewritten CI contract tests in `test/workflow-contracts.test.mjs` pass for the `all`
      form, each keeping an `// Invariant:` line. The step calls `pnpm eval all verify` once. The fake
      `pnpm` writes the per-suite files and can simulate a missing file, including one case where it
      exits 0 but omits a file and the step still fails. Every suite gets a summary section, and the step fails only after all
      summaries are written whenever a suite fails or a verdict is not reached.
- [ ] `AGENTS.md`, `build-system.md` and `release-and-installation.md` name `pnpm eval all verify`
      as the single-build check for all suites.
- [ ] The diff touches no file in the union of all suites' `instrumentFiles`, checked against each
      `suite.config.mjs` list.
- [ ] A manual timing on one tree with a warm cache, recorded in the PR, satisfies
      `T_all ≤ 1.10 × (T_build + Σ(T_suite − T_build))`, where `T_build` is the median of three
      `EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT=<fresh dir> EFFECTIVE_FLOW_BUILD_GIT_HASH=eval node build.mjs`
      runs (what `buildPortableSkill` executes), each `T_suite` the median of three `node evals/eval.mjs <suite> verify`
      runs and `T_all` the median of three `node evals/eval.mjs all verify` runs. This deliberately
      narrows the issue's "roughly one suite's time plus a small per-suite overhead" (decided by the
      user, see Assumptions).

## Validation plan

- Unit tests for `verify-all.mjs` with injected build and verify stubs: build count, per-suite
  isolation, exit aggregation, mode handling, stale-file removal, verdict-file content and order.
- Render-function equivalence tests against the composite golden fixtures, so no extra real build
  is needed in `pnpm test`.
- CLI tests in the style of `merge-gate-eval-round-verify-corpus.test.mjs` for argument rejection,
  with the nonexistent-`TMPDIR` check that no build started.
- Rewritten CI contract tests on `.github/workflows/ci.yml`.
- Early in implementation, before the CLI work: measure `T_build` and each `T_suite` as defined in
  the timing criterion, so the build share is known.
- After implementation: measure `T_all` on the same tree and record all medians and the formula
  result in the PR.
- Full-suite point per `AGENTS.md`: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`. `pnpm test:workflow-contracts <paths>` maps none of `evals/**`,
  `test/**` or `.github/workflows/ci.yml` (status 3, no coverage), so earlier rounds run
  `node --test test/eval-verify-all.test.mjs test/workflow-contracts.test.mjs
test/merge-gate-eval-round-verify-corpus.test.mjs test/focus-eval.test.mjs` directly. The
  selector is used only for the `AGENTS.md` and `build-system.md` edits.

## Assumptions and open points

- Deviation from the issue (decided by the user): the timing criterion is "at most one build plus
  the summed per-suite post-build cost", not the issue's "roughly one suite's time plus a small
  per-suite overhead". Per-suite post-build work stays per suite: per-scenario hashing, the overlay
  `cpSync` copy of the whole build per scenario (next-steps overlays every scenario) and
  build-context's additional verifier. This plan removes the four redundant builds only. If the early
  timing shows the post-build cost is large, report it as a separate issue.
- Assumption: the ~110 s per suite is mostly the `build.mjs` run. The only subprocess in `verify`
  is the build. The early timing verifies this.
- Assumption: the CI order `merge-gate, iterate, next-steps, build-context, focus` is the canonical
  order of `EVAL_SUITES`.
- Assumption: the overlay `cpSync` copies per scenario stay as they are. They are not part of this
  issue.
- Not covered: the 2.0 integration branch (issue note). It shares this path and can adopt the change
  when it rebases.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    4 |
| Testability     |        0 |         4 |    4 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         1 |    3 |

### Findings

Internal review (Phase 6):

- Maintainability, Important: the shared renderer was placed in `eval.mjs`, which runs `main()` on
  import and would create an import cycle with `verify-all.mjs`. Incorporated: renderer moved to
  the side-effect-free `evals/_scaffold/verify-render.mjs`.
- Testability, Important: the byte-identity criterion referred to recorded report fixtures that do
  not exist. Incorporated: golden fixtures captured from the base commit before the refactor,
  covering every rendering branch.
- Scope, Important: the timing criterion was weaker than the issue's. Decided by the user:
  narrowed deliberately and documented as a deviation, with an early timing of the build share.
- Error cases, Note: an argument error could leave stale verdict files. Incorporated: argument
  errors leave `--verdict-dir` untouched; clearing happens right after validation succeeds.
- Architecture, Note: `SUITE_NAME_RE` accepts `all`. Incorporated: `loadSuite` rejects the reserved
  name explicitly, with a test.

Scoped re-review of the batch answers (planning ladder, trigger d):

- Testability, Important: no stated way to capture golden output from the base commit.
  Incorporated: `mock.module` capture harness, with `baseCommit` and `captureMethod` recorded per
  fixture.
- Testability, Important: the timing criterion had no formula or noise tolerance. Incorporated:
  median-of-three formula with 10 % tolerance.
- Testability, Note: verdict-file stream mapping, missing fixture branches and fixture format were
  undefined. Incorporated: separate and combined streams, additional branches, `.json` fixtures that
  oxfmt does not rewrite.
- Maintainability, Note: argument validation for `all` was assigned to two files. Incorporated:
  `verify-all.mjs` owns it, with the environment value passed in.
- Testability, Note: "fail without building" had no observable check. Incorporated: a
  `TMPDIR` check and a never-called build stub (the check was corrected in the deep review).
- Error cases, Note: `discoverSuite` errors arrive after the build. Incorporated as a per-suite
  failure edge case.

Deep interactive review:

- Testability, Important: an empty-`TMPDIR` check cannot fail, because the temp root is removed in
  `finally`. Incorporated: a nonexistent `TMPDIR` plus an exact-message assertion.
- Scope, Note: one golden fixture per branch with an in-process `mock.module` harness was heavy for
  a verbatim move. Decided by the user: two or three composite fixtures captured from a
  base-commit child process with a preload mock.
- Testability, Note: the targeted selector maps none of the changed code or test paths.
  Incorporated: earlier rounds run the named test files with `node --test`.
- Error cases, Note: a missing verdict file relied on the call's exit status. Incorporated: the
  summary loop sets `status=1` itself, with a contract-test case for exit 0 plus a missing file.
- Error cases, Note: buffering the whole run in a log hid progress and lost it on timeout.
  Incorporated: `tee` with `PIPESTATUS`.
- Maintainability, Note: oxfmt also formats JSON. Incorporated: fixtures are written through
  `pnpm format` and compared after parsing.
- Maintainability, Note: test placement for the `EVAL_SUITES` CI check and the invariant lines were
  unstated. Incorporated.
- Testability, Note: the timing tolerance and the `T_build` method were underspecified.
  Incorporated: `1.10 ×` of the bound, with `T_build` defined as the raw `build.mjs` run.

The Phase 4 gap analysis (12 findings, 4 Important, 8 Note) was incorporated into the plan
before this review. Its one decision point, the results seam under `all`, was decided by the user.

## Open points

- No open points.

## Build completion

**Requirement:** `pnpm eval all verify` verifies all five eval suites against one portable build per
process instead of one build per suite (#1057).

**Architecture decisions:** as planned. One build per process into a unique temp root, removed in
`finally`, with no cross-process cache. `verifyFreshness` takes an optional `skillRoot`. The single-suite
and `all` forms share one side-effect-free renderer (`evals/_scaffold/verify-render.mjs`). `EVAL_SUITES`
is the frozen, ordered suite list, and `all` is a reserved suite name.

**Affected files:**

- `.github/workflows/ci.yml`
- `AGENTS.md`
- `docs/developer-guide/build-system.md`
- `docs/developer-guide/release-and-installation.md`
- `evals/merge-gate/README.md`
- `evals/_scaffold/round-core.mjs`
- `evals/_scaffold/suite-loader.mjs`
- `evals/_scaffold/verify-all.mjs` (new)
- `evals/_scaffold/verify-render.mjs` (new)
- `evals/eval.mjs`
- `test/eval-verify-all.test.mjs` (new)
- `test/workflow-contracts.test.mjs`
- `test/fixtures/eval-verify-render/*.json` (new)

No suite instrument file changed.

**Implementation details:**

- There are four golden fixtures instead of two or three. The extra one is a merge-gate case with debt only, which pins the branch with no disabled-capability line.
- `--round` with `all verify` reuses the existing `verify does not accept --round` message.
- A verdict file that cannot be written fails that suite, and the other suites still run.
- In CI, a missing verdict file sets the step status to 1 only when the eval call itself exited 0. Otherwise the first non-zero status is kept.

**Test results** (targeted, run through the T3 runner):

- `pnpm agent:check`: passed.
- `node --test test/eval-verify-all.test.mjs test/workflow-contracts.test.mjs test/merge-gate-eval-round-verify-corpus.test.mjs test/focus-eval.test.mjs`: 871/871 passed.
- `node --test test/merge-gate-eval-round-verify-corruption.test.mjs test/merge-gate-eval-round-publication.test.mjs`: 7/7 passed.
- `pnpm test:workflow-contracts AGENTS.md docs/developer-guide/build-system.md`: 1261/1261 passed.
- `pnpm eval all verify --mode report --verdict-dir`: exit 0, five sections in order, five verdict files.
- Single-suite merge-gate output is byte-identical to the base commit.
- In strict mode the `all` exit status equals the OR of the five single-suite exits.

At the user's request, the full local CI chain did not run: `pnpm test`, `node build.mjs` and `pnpm test:distribution`. GitHub CI on the pull request is authoritative for it.

**Timing** (medians of 3, warm, one tree):

| Measure       |  Median |
| ------------- | ------: |
| `T_build`     | 2370 ms |
| merge-gate    | 3329 ms |
| iterate       | 2853 ms |
| next-steps    | 3253 ms |
| build-context | 3532 ms |
| focus         | 3114 ms |
| `T_all`       | 6085 ms |

Bound: 1.10 × 6601 ms = 7261 ms. `T_all` is within it.

**Pending post-merge criteria:** none.

**Review result:** the review found 0 Critical and 0 Important findings. It found 5 Notes, and all of them were fixed in one incorporation pass.

## Review findings

**Date:** 2026-12-16
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     5 |
| Open / Not implemented |     0 |
