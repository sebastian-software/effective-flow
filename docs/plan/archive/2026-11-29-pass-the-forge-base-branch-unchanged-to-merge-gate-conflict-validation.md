# Pass the forge base branch unchanged to merge-gate conflict validation

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)

## Requirement

Fix the conflict-round fallback reported in [#884](https://github.com/sebastian-software/effective-flow/issues/884). A round passed the delivery-style ref `origin/develop` instead of the forge base branch `develop`. Both the validation-ceiling and CI-detection helpers look up `refs/remotes/origin/<baseRef>` themselves, so substituting the delivery ref can produce a false missing-base result. This is a bugfix to the handoff and its diagnostics, not a change to quick-validation policy.

## Outcome checkpoint

**Primary source:** `github.com/sebastian-software/effective-flow#884`.
**Original outcome:** Use the exact forge base branch in conflict validation, distinguish failed eligibility conditions, and retain the existing fail-closed quick gates.
**Last evaluated attempt:** None.
**No-progress count:** 0.
**Cumulative approach:** Source traced at `origin/develop` (`68a7eda6`); implementation and regression evidence are pending.
**Continuation decision:** None.

## Architecture decisions

- In Merge-Gate, the current round's `pr-status-read` result owns the branch identity. `delivery.baseBranch` remains a separate setting. The shared validation fragment takes its branch name from its caller: Autopilot's pre-delivery attempt retains its own resolved local base branch and does not require a PR.
- Keep the helper input and lookup contracts unchanged. Do not strip `origin/`, split on slashes, or try alternate refs. A forge branch literally named `origin/topic` must remain `origin/topic`.
- Keep the configured ceiling, candidate mode, and effective mode distinct. Report failed conditions from their own evidence rather than inferring a missing base from a `full` result.

## Affected files

| File                                                                                               | Planned change                                                                                                                                                                  |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegated-run.md`                                                           | At the Phase 2 status/ancestry boundary, explicitly retain the current forge branch as the conflict-validation input. Keep the independent fresh Phase 4 read intact.           |
| `src/shared/merge-gate-conflict-resolution.md`                                                     | Bind the ceiling and CI-detection calls to that value, keep related integrity and marker calls on the same branch, and make the per-condition recording and reporting explicit. |
| `src/shared/autopilot-delivery-conflict.md`                                                        | Preserve the resolved local branch as the shared fragment's input, documenting the binding if needed.                                                                           |
| `test/merge-gate-conflict-validation-contract.test.mjs`, `test/scored-decisions-contract.test.mjs` | Guard the caller-to-helper binding for Merge-Gate and Autopilot.                                                                                                                |
| `test/config-resolve.test.mjs`, `test/conflict-validation.test.mjs`                                | Extend existing Git-backed coverage only where the exact branch lookup and missing-base cases are not already pinned.                                                           |

## Implementation details

### Approach

1. Recheck the cited call sites on the implementation base and add a regression for the handoff first. The raw `baseRef` already enters Phase 2 at the ancestry check, but the conflict-validation fragment uses a generic `<base>` operand. Make the provenance explicit at that handoff and at the two calls: `config-resolve.mjs conflict-validation` and `conflict-validation.mjs ci-detect` receive the same unmodified forge value for the current round. Preserve the existing checkout selection and literal helper-call shape.
2. Use that same branch for the round's dependent `ci-integrity` checks and pre-push marker scan. Limit the status-source rule to Merge-Gate; retain Autopilot's resolved local branch as the input to the shared fragment in a pre-delivery conflict without a PR. Do not change Git fetch/ref construction, the review-fix path, or Phase 4's fresh base and CI evidence rules.
3. Retain the ceiling helper's `baseComparison` and `reason`, and CI detection's `status` and `reasons`. Use `ci-detect`'s `base-ref-missing` for an absent ref; the ceiling's `base-blob-missing` alone can also mean a missing config blob. Report a missing base separately from unsupported provider/CI, missing or non-required check evidence, and failed CI integrity. Do not report unsupported CI or missing checks when an absent base merely prevented that assessment. Keep the current `full` fallback and do not weaken any later quick or merge gate.
4. Cover the normal, slash-containing, missing-base and unsupported-CI cases. For an exact-name fixture, give `topic` and `origin/topic` distinguishable base commits so an accidental prefix strip cannot pass the test. Exercise the workflow boundary as well as the helper behavior: existing helper tests alone do not catch a caller choosing the wrong branch field.

### Edge cases

- With forge base `develop` and configured delivery ref `origin/develop`, both calls get `develop`; they must not look up a branch literally named `origin/develop`.
- With a genuinely missing forge base, an existing delivery ref or similarly named branch must not rescue eligibility. The ceiling stays `full`, with the actual lookup reason retained.
- With an existing base and matching `quick` config, the ceiling can be `quick` while effective validation still remains `full` because CI or its required checks cannot be proven.

## Acceptance criteria

- [ ] Both conflict-round entry calls use the current status read's exact forge base; regression coverage distinguishes it from the configured delivery ref and preserves a slash-containing branch name, including a literal `origin/` prefix.
- [ ] A valid base with matching configuration confirms the `quick` ceiling; an absent base falls back to `full` and is reported as a base lookup failure.
- [ ] On a resolvable base, unsupported CI and missing required check evidence remain distinct blockers and cannot make effective validation `quick`. Existing quick-integrity and merge gates remain intact.
- [ ] Autopilot's pre-delivery conflict path can still pass the resolved local base to the shared helpers without a PR status read; its existing check-proof requirements are unchanged.

## Validation plan

- Run the focused tests through `t3-project`: `node --test test/merge-gate-conflict-validation-contract.test.mjs test/scored-decisions-contract.test.mjs test/config-resolve.test.mjs test/conflict-validation.test.mjs`. Confirm that the new Merge-Gate workflow contract test fails before the handoff change and passes after it.
- Run the repository's distribution-source CI sequence through `t3-project`: `pnpm agent:check`, `pnpm test`, `node build.mjs`, then `pnpm test:distribution`.
- Run `pnpm eval merge-gate verify --mode report` to report any behavioral evidence freshness debt from the changed workflow sources. Do not claim a model-eval pass from the unit or distribution checks.

## Assumptions and open points

- No live conflicting PR is needed to exercise the planned regressions. Use local Git fixtures and the shipped workflow contract; preserve the issue report as the evidence of the observed live failure.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Architecture (Important, incorporated): The shared validation fragment also serves Autopilot before a PR exists. Preserve its local-base input and add coverage for both callers.

## Open points

- No open points.
