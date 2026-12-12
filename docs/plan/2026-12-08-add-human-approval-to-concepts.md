# Add human approval to concepts

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Make a concept easy to approve from a short view and make its confirmation usable by foundation. This is work package 3 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3 and 5. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 3.
**Original outcome:** Make a concept easy to approve from a short view and make its confirmation usable by foundation.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                      | Description                                                                               |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `src/shared/concept-contract.md`                          | Add bilingual approval view and evidence display rules.                                   |
| `src/tools/concept.md`, `src/tools/concept-review.md`     | Offer confirmation on completed views without expanding the concept-only write boundary.  |
| `src/tools/review.md`, the approval helper from package 1 | Use the same identity and verification interface for concept review and a later consumer. |

## Implementation details

### Approach

1. Reuse the package 1 verifier with a distinct concept identity and a view-only digest. Use the same budget convention unless a consumer needs less. The view names user outcome, boundaries, decisions, risks and expected checks.
2. Keep concept confirmation and the agent result separate. Write only the concept in the checkout, with a guarded interactive receipt outside tracked files where needed. A view change invalidates prior evidence. A rejected or deferred confirmation leaves the concept review status independent.
3. Define the read contract for foundation in package 10. Confirm only a person can authorize the current view, and require the consumer to check that proposed founding documents stay within it.
4. Use the approval view in the 2.0 concept as an early readability fixture. Compare the decisions reconstructed from that view with the full document.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] An elaborated concept without human confirmation and a human-confirmed draft are distinguishable.
- [ ] A changed view rejects the old receipt, a valid view verifies in a later reader, and a review edits one concept file only.
- [ ] The usability fixture records any material decision missed by reading the short view.

## Validation plan

- Check the bilingual rendering, stale and missing evidence, one-file write scope, and the approval-view reading exercise.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it.
- Before this package's PR merges, run its main workflow path end to end with a build of the PR head on real artifacts, following `docs/developer-guide/t3-acceptance-runs.md` where T3 Code is involved, and record the result on the PR. Paths that write to a forge use a test repository. Only a criterion that needs the merged state stays open, marked post-merge with its verifier.
- Where the output of one helper is the input of another, test the pair with the first helper's real output, including its most common case, not only with a hand-written fixture.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Scope · Important.** An elaborated concept and human approval answer separate questions. The foundation consumer verifies both.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.
