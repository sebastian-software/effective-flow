# Report published plan overlaps and remove open-plans

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Expose actionable overlap during approval while preserving the privacy of unpublished drafts. This is work package 9 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 7. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 9.
**Original outcome:** Expose actionable overlap during approval while preserving the privacy of unpublished drafts.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                      | Description                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| `src/tools/plan-review.md`, `src/tools/plan.md`                           | Show overlap beside the approval view and record scan scope.                                |
| `src/shared/plan-publication.md`, `src/scripts/plan-publication-core.mjs` | Discover admitted plan PR sources using existing publication evidence.                      |
| `src/tools/open-plans.md`, `build.mjs`, `src/shared/next-steps.md`        | Remove the standalone tool and its references from generated artifacts and recommendations. |

## Implementation details

### Approach

1. Read admitted open plans on the delivery target and verified open plan PR heads. Include local drafts only when already visible in the current planning checkout. Deduplicate by verified plan identity and prefer the confirmed source when copies agree. Distinguish conflicting copies and incomplete scans.
2. Compute same-ID and same-capability intersections from validated deltas. Report identities, visible locations and affected IDs. Provide a bounded scan with a local-only or incomplete reason. Decline to claim global absence if sources are unavailable.
3. Keep the overlap note outside the approval digest. Recheck a newly discovered overlap and route substantive intent or precondition changes through renewed approval. Keep package 8 checks authoritative even when the report cannot access the forge.
4. Remove the tool from catalog, build, router, next-step recommendations and live guides. `overview` (PR #964, synchronized from `develop` with 1.90.0) stays in 2.0: recommendations and guides that named `open-plans` name `overview` instead, whose project mode shows the open-plan count and the best next step. Replace any scripts or eval fixtures relying on it with the relevant local discovery or plan review expectation. Historical artifacts retain their references.

### Dependencies and handoff

- Prerequisite packages: [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] Published plans on two branches with a shared requirement are named alongside the approval view.
- [ ] An unpublished plan in another checkout is invisible; an unavailable forge yields a stated limited scan. An advisory-only update keeps approval.
- [ ] No shipped catalog, invocation, next-step recommendation or guide advertises open-plans.
- [ ] `overview` remains exposed in every target and takes over the next-step slots that named open-plans.

## Validation plan

- Exercise base/PR duplicates, missing forge access, local visibility and digest stability. Build all distribution targets and check router and next-step eval impact.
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

- **Scope · Important.** Overlap is an advisory view of accessible published plans and local drafts. Runtime delta checks remain authoritative.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.
