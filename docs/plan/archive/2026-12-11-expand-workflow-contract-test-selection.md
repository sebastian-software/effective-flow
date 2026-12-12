# Expand workflow contract test selection

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/develop

## Requirement

Catch cross-file workflow contract regressions in a focused check before pushing a combined
implementation. Extend the existing `pnpm test:workflow-contracts` command to cover changes to
`fix`, `merge-gate`, and the worker and shared sources that the historical failures show are
missing. Keep the existing GitHub CI matrix as the full validation gate.

The selector in `scripts/workflow-contract-tests.mjs` currently recognizes five tool paths.
A static replay of its selection on three failed CI runs selected 0, 33, and 0 test files,
respectively. It covered two of nine failing occurrences across eight distinct test files.
In PR #967 a pre-push run selected specific files and test names. In PR #968, 794 focused tests
passed before CI reported a failure in an omitted lifecycle file. PR #965 is a separate runner
capacity case. It does not justify adding tests to the selection.

## Outcome checkpoint

**Primary source:** Findings from the historical CI runs for PRs #966, #967 and #968, and the maintainer request to plan the follow-up.
**Original outcome:** Detect these cross-file contract failures in the focused check while preserving full CI coverage.
**Last evaluated attempt:** Static replay of the current selection on the three red heads covered 2 of 9 occurrences. CI checkout logs and Git tree IDs were compared against the corresponding heads.
**No-progress count:** 0
**Cumulative approach:** Extend the explicit mapping and verify the selection and actual failures on historical checkouts.
**Continuation decision:** Proceed with one bounded mapping extension. Reconsider automated dependency discovery only if later cases expose additional gaps.

## Architecture decisions

- Keep explicit, repository-relative path mappings and the shared test set already owned by
  `scripts/workflow-contract-tests.mjs`. Select whole test files. Preserve deterministic sorting,
  deduplication, list-only behavior, missing-file and empty-selection errors, and explicit warnings
  for unmapped paths in a mixed input.
- Keep the common tool-source tests on existing and new tool mappings. Select only independently
  justified test files for shared fragments, workers, and the native baseline comparison script.
- Start with `src/tools/fix.md`, `src/tools/merge-gate.md`, the code-validator and test-writer
  contracts, and the shared paths identified by the replay. Add associations only where a direct
  assertion, a source scan, or a rendered consumer establishes the relationship. Keep expensive
  checks such as the Merge Gate eval test file scoped to changes its assertions cover.
- Use the existing runner and the GitHub test shards. This change adds no mandatory local full run,
  new CI job, or runtime dependency.

## Affected files

| File                                    | Change                                                                                         |
| --------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `scripts/workflow-contract-tests.mjs`   | Extend the path inventory and reuse the existing selection and runner behavior.                |
| `test/workflow-contract-tests.test.mjs` | Pin exact additions and historical failing-file coverage with independent expected sets.       |
| `docs/developer-guide/build-system.md`  | Update the mapping rationale, supported paths, and an example for the combined pre-push check. |

## Implementation details

### Path inventory

- For `fix.md`, include its validation-budget contract and the existing verification and scored
  decision assertions that directly apply. Check both test-writer and code-validator changes
  against the native-sidecar comparison and rendering contracts. Trace the comparison script's
  explicit registry separately so a direct registry change also reaches its tests.
- For `merge-gate.md`, include worktree lifecycle and directly affected gate contracts. Trace
  `src/shared/top-level-gate-run.md` and `src/shared/deferred-gate-continuation.md` to the
  load-set assertion in `test/merge-gate-eval.test.mjs`. Map
  `src/shared/delegation-mandate.md` to `focus-digest-guard` through the rendered portable Focus
  file. Map `src/shared/pr-review-comments.md` to `unattended-planning-contract` and
  `scored-decisions-contract` through the wording inventory and the S-PRWT anchor, respectively.
  Map `src/shared/scored-decisions.md` to the latter test as its registry input. Use the #967
  repair in `669adcf5` to confirm the affected assertions.
- Pin exact file sets for `src/shared/waiting.md` (including `model-tiers-contract`) and
  `src/shared/merge-gate-delegated-run.md` (including `worktree-lifecycle-contract`) on their own.
  Existing tool mappings in a mixed input can otherwise hide those omissions. Keep all five
  existing exact tool-mapping expectations.
- Add a small historical case table to the existing selector tests. For each case, preserve the
  relevant changed paths and separate expected failed-file subset. A deleted or renamed path
  remains eligible for lexical mapping. When exercising the command, include both sides of
  renames and preserve partial-coverage warnings.

### Historical replay

Use `git diff --no-renames --name-only -z <base> <head>` to obtain paths and pass each as one
argument to the candidate selector's `--list`. Preserve its unmapped-path diagnostics separately.
Require a successful list operation and a nonempty list of files present in the historical checkout
before invoking that checkout's own `pnpm test <files>` through `t3-project`. This prevents an empty
list from starting the full suite. Keep the candidate selector outside the historical checkouts.
Run each replay in isolation so fixture writes and runner admissions do not overlap.

Use the existing T3 runner recipe with a full Git checkout projection. Prove inside each replay's
runner that Git can read the checkout and that the native comparison baseline `6055c94` is an
ancestor of `HEAD` whenever the selection includes `execution-profile-rendering`. That test
clones the checkout and compares native sidecars against the baseline. Use the historical lockfile
and test preflight.

| PR                                                                                    | Red PR head | CI checkout                                | CI base    | Known failures by file                                                                                                       |
| ------------------------------------------------------------------------------------- | ----------- | ------------------------------------------ | ---------- | ---------------------------------------------------------------------------------------------------------------------------- |
| [#966](https://github.com/sebastian-software/effective-flow/actions/runs/48824859817) | `4d007599`  | `452518cd5db60227428bd74522e9d79f5a021607` | `570ba23a` | `compare-native-agent-baseline`, `merge-gate-eval`, `workflow-contracts`                                                     |
| [#967](https://github.com/sebastian-software/effective-flow/actions/runs/48832281378) | `974f4261`  | `e811379474c0431d982e069c723e1f5bbfa1e9bf` | `0ae70d75` | `focus-digest-guard`, `model-tiers-contract`, `scored-decisions-contract`, `unattended-planning-contract`, `merge-gate-eval` |
| [#968](https://github.com/sebastian-software/effective-flow/actions/runs/48836470670) | `f9f2bed7`  | `088423c039a868e4ff43ef87b23859561aecd90c` | `9b63ea97` | `worktree-lifecycle-contract`                                                                                                |

Match the file, exact title, and the identifying part of the CI diagnostic. Each red run reported
one failing test per listed file.

| PR   | Test file stem                  | Test title                                                                            |
| ---- | ------------------------------- | ------------------------------------------------------------------------------------- |
| #966 | `compare-native-agent-baseline` | the lean-orchestrator body delta composes with the model-tiers delta                  |
| #966 | `merge-gate-eval`               | no file a merge-gate run loads references the diff baseline                           |
| #966 | `workflow-contracts`            | fix specifies the reproduction test in Phase 2 and writes it after capture in Phase 3 |
| #967 | `focus-digest-guard`            | the real portable build matches the tracked focus digests                             |
| #967 | `model-tiers-contract`          | every spawn-instruction paragraph carries a marker or an allowlisted reason           |
| #967 | `scored-decisions-contract`     | every row has a unique helper site id, an existing file, a literal anchor and a kind  |
| #967 | `unattended-planning-contract`  | the plan and plan-review include closure has a complete frozen lexical inventory      |
| #967 | `merge-gate-eval`               | no file a merge-gate run loads references the diff baseline                           |
| #968 | `worktree-lifecycle-contract`   | the record obligation survives every harness render of every host tool                |

Use these diagnostic anchors in the same order as the titles:

- #966: unexpected native deltas `code-validator-fix-validation-scopes` and
  `test-writer-fix-targeted-validation`; diff baseline reference from
  `shared/top-level-gate-run.md`; reproduction test must stop the fix before any implementer.
- #967: digest mismatch for `dist/portable/effective-flow/tools/focus.md`; unmarked spawn candidate
  in `shared/waiting.md`; S-PRWT anchor drift; changed plan and plan-review include closure
  file/line multiset; diff baseline reference from `shared/deferred-gate-continuation.md`.
- #968: missing self-check trigger in the Claude render of `merge-gate`.

If a synthetic CI commit cannot be fetched, use its PR head only after confirming tree
equality with the tree IDs below. Record the substitution and verify that the targeted assertion
is insensitive to the difference in commit identity. If it is sensitive, retain that case as
unverified until the exact commit can be used. Treat any timeout or environment failure as a
missing replay result. Record any unexpected failure separately. Recheck the previously red test files on the current
candidate or on the corresponding green heads `bb59266b`, `e319065e`, and `04688dbc`.

| PR   | Verified Git tree                          |
| ---- | ------------------------------------------ |
| #966 | `2e08a5da4d1821db1618e0d56852e93a658a5f27` |
| #967 | `bd07748da02fd1ff483ea58b992dc9eedbf1a1fb` |
| #968 | `e237daa78be3d33e84f6b1bba96c7c7483b9ffd0` |

### New required dependencies

None.

## Acceptance criteria

- [ ] Each added path family has an exact expected test-file set. The selector still forwards the sorted, deduplicated union once through `pnpm test`. Existing invalid-input, mixed-input, unmapped-only, and list-only behavior stays covered.
- [ ] A `--list` replay of the three historical diffs includes the test file for each of the nine known failing occurrences. Each historical execution matches the file, test title and identifying CI diagnostic, with verified tree and commit provenance per case.
- [ ] The affected tests pass on the current candidate or corresponding green controls. On the clean candidate, the focused check with the deduplicated union of the three historical changed-path lists exits `0`. Record the commit, clean status before and after, selected files, unmapped paths, admission wait, and command duration.
- [ ] The developer guide identifies the new path coverage and test ownership. All three GitHub CI shards and the aggregate gate pass on the final implementation head.

## Validation plan

- Run the selector's own unit test file and exercise `pnpm test:workflow-contracts --list` with
  new, mixed, and unsupported paths through the project runner.
- Replay the red and green controls with the historical checkout's lockfile and repository test
  entry point. Run only the selected test files. Record runner admission wait and command duration
  separately from CI timing estimates.
- Format and run the focused selection once on the final combined candidate before the implementation
  push, using the historical path union. The implementation diff contains the selector, its tests,
  and the guide. It does not exercise the new mappings. Use the existing GitHub CI shards for
  full-suite evidence.

## Assumptions and open points

- Planning source baseline: `origin/develop` at `3b833f8e`. Recheck the mapping and affected tests
  on the implementation base. Pin the historical base and head for each replay.
- The observed failures support the proposed mapping. Local time savings have not been measured.

## Follow-up

On the next similar PR, record whether the focused check caught failures before CI and how long it
spent waiting and executing. Consider a dependency graph only if new reproducible omissions still
justify it. This observation is independent of implementation readiness.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------- | --------- | ---- |
| Testability     | 0        | 5         | 0    |
| Maintainability | 0        | 1         | 0    |
| Error cases     | 0        | 0         | 1    |

### Findings

- Specified the historical path union and the clean checkout and exit evidence for the pre-push check.
- Added the nine exact historical test titles and retained the commit identity check for replay substitutions.
- Identified the shared source-to-test relationships and limited common tests to tool-source mappings.
- Deep review: added runner-side Git ancestry proof, independent shared-fragment expectations,
  exact failure diagnostics and a successful candidate exit requirement. Protected the historical
  invocation against empty selections and path splitting.

## Open points

- No open points.

## Build completion

The selector now maps the `fix` and `merge-gate` tools, two workers, seven shared fragments,
and the native comparison script. Each non-tool path has its own exact test set. The selector
unit file passed all 50 tests, including the independent historical file expectations and a
rename with an absent old path. The section in the build guide records the assertion ownership.

All nine expected failures reproduced on the original CI commits. Each replay matched the test
file, title, and diagnostic. The expected failures were the only failures in their respective
runs. The T3 runner used Node 24.22.2 and pnpm 12.5.1 with the historical lockfiles and full Git
history. The runner verified ancestry from `6055c94` wherever the selection required it.

| PR   | CI checkout                                | Selected / run | Matched failures | Admission wait | Command duration |
| ---- | ------------------------------------------ | -------------: | ---------------: | -------------: | ---------------: |
| #966 | `452518cd5db60227428bd74522e9d79f5a021607` |        40 / 40 |                3 |         1.42 s |         182.73 s |
| #967 | `e811379474c0431d982e069c723e1f5bbfa1e9bf` |        48 / 47 |                5 |         1.03 s |         199.81 s |
| #968 | `088423c039a868e4ff43ef87b23859561aecd90c` |        33 / 33 |                1 |        47.12 s |          52.56 s |

`merge-gate-report.test.mjs` is absent from #967's tree. Its 47 existing selected files were all
run. The clean-candidate focused run and GitHub CI matrix are recorded on PR #977.

Two implementation review findings about report and load-set coverage and one note about rename
coverage were addressed. The independent recheck found no remaining issues.
