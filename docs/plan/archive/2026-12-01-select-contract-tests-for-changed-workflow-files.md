# Select contract tests for changed workflow files

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Give contributors a reproducible targeted test run for changes to shipped workflow Markdown. In PR #864, local runs passed while CI caught existing contract failures on `2ee7d86a` (apply completion and iterate spawn recognition) and `e0d06bc5` (refactor baseline and pilot finalization). The selected files missed those assertions. Reuse the repository's existing test entry point, including its preflight. Full CI remains the acceptance gate.

## Outcome checkpoint

- **Primary source:** Effective Flow repository, retrospective of PR #864 and the subsequent request for a local plan.
- **Original outcome:** Select relevant contract test files from changed workflow paths, starting with apply, iterate, and refactor.
- **Last evaluated attempt:** None for this feature.
- **No-progress count:** 0.
- **Cumulative approach:** The retrospective identified four existing assertions missed by targeted runs. Selection and historical replay remain to be implemented.
- **Continuation decision:** Start with the workflows implicated in PR #864.

## Architecture decisions

- The inspected source is `origin/develop` at `e5927771`. Implement from an up-to-date `develop` basis and recheck the mapping against changes to the supported workflows and their contract tests.

- Keep one repository-local path-to-test mapping in the selector. Map exact repository-relative paths and select whole test files so changes in test titles do not silently remove coverage.
- Take explicit changed paths as arguments. The caller chooses its diff scope and includes relevant staged, unstaged, added, deleted, or renamed workflow paths. The selector applies the mapping automatically. This avoids inferring a base branch or silently excluding local edits.
- Keep the existing `test:contracts` command and CI shard definitions. Add a dedicated development command that prints the selection and forwards it once to `pnpm test`, using argv without shell interpolation. Provide a list-only option.
- Report unsupported paths explicitly. With a mixed input, run mapped files and report partial coverage. With no mapped files or no input, run nothing and return a nonzero status with guidance to use the full suite. Never turn an empty selection into a successful test run.

## Affected files

| File                                    | Description                                                                          |
| --------------------------------------- | ------------------------------------------------------------------------------------ |
| `package.json`                          | Add a dedicated `test:workflow-contracts` entry.                                     |
| `scripts/workflow-contract-tests.mjs`   | Own the mapping, argument parsing, selection and invocation.                         |
| `test/workflow-contract-tests.test.mjs` | Cover selection, reporting and exit behavior without launching the full suite.       |
| `docs/developer-guide/build-system.md`  | Document when to use the command, how to supply paths and how to extend the mapping. |

## Implementation details

1. Inventory direct assertions for each of the five supported workflow files. Record why each selected test file applies. Start with `test/workflow-contracts.test.mjs`, `test/model-tiers-contract.test.mjs` and `test/capacity-refusal-retry-contract.test.mjs`. Include the execution-location assertions for apply and apply-review, the subagent-progress assertions for iterate and apply-review, and the quick-validation assertions for iterate.
2. Include the refactor baseline and pilot-finalization assertions in `test/execution-profile-workflow-contract.test.mjs` and the refactor capacity assertions in `test/capacity-refusal-retry-contract.test.mjs`. Include any other files with direct assertions for the supported workflows. Assert the exact expected selection per supported path, including the files that caught the four historical failures.
3. Validate inputs as repository-relative paths. Return a deterministic, deduplicated union, show the selected files, propagate execution failures and reject a mapped test file that is missing before launching the runner. Test the list-only path and exit behavior with an injected runner or a small fixture.
4. In the developer guide, show an explicit-path command and a list-only example. Explain how to include both sides of a rename, how to extend the mapping, and that partial selection remains partial verification. For T3 environments, run the command through the configured project runtime.

## Acceptance criteria

- [ ] The dedicated command lists and runs the expected deduplicated test files for each of the five mapped workflows through `pnpm test`, reports unsupported input and fails on an empty selection, a missing mapped file or a failing test.
- [ ] Historical replay with the selected test lists detects the two apply/iterate failures on `2ee7d86a` and the two refactor failures on `e0d06bc5`. The same selections pass on `869b33c8`.
- [ ] The contributor guide documents the command and its limits, and existing full CI remains in place.

## Validation plan

- Run selector unit tests and run the real command in list-only and execution modes against a mapped path and a mixed selection. Verify error messages and exit codes for empty, unmapped and missing-test inputs.
- Derive the historical test lists from the new selector and use the historical checkout's own `pnpm test <files>` entry point on each archived commit. Keep the candidate selector outside those checkouts. Compare the exact historical failure names and repeat on `869b33c8`.
- Run the repository's format check, full unit suite, build and distribution checks in CI order. Use the project runtime for local runs where required.

## Assumptions and open points

- Initial coverage is deliberately limited to the five workflow files listed above. Shared fragments, other workflows and generated output may require the full suite until mapped.
- Historical commits must be readable for replay. If an object is missing, fetch the exact historical reference where available and report any replay that could not be established.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

- **Scope — Important (incorporated).** Require an inventory of direct assertions, a rationale per mapping and exact selection tests for all five supported paths.
- **Maintainability — Note (incorporated).** Record the inspected commit and require the implementation to check for drift against current `develop`.

## Open points

- No open points.

## Build completion

- Added `pnpm test:workflow-contracts` for the five planned workflow paths. The implementation uses
  explicit paths, shows the sorted test selection, and runs the existing capability preflight
  through `pnpm test`.
- Independent review found four all-source contract suites missing from the inventory. All four
  were added to the common selection and its exact-selection tests.
- Historical replay found both apply and iterate failures on `2ee7d86a` and both refactor failures
  on `e0d06bc5`. The union and the additional review checks passed on `869b33c8`.
- Format, build, and offline distribution checks passed. The unsharded local run reported 7,583
  passed and zero failed tests with a nonzero process exit. All three CI-equivalent shards then
  exited zero with 7,583 passed, 88 skipped, and zero failed tests in total.
