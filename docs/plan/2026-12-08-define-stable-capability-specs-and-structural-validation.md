# Define stable capability specs and structural validation

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Define a small language-neutral requirement identity and a deterministic shape for high-value normative behavior. This is work package 7 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 1, 4 and 8. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 7.
**Original outcome:** Define a small language-neutral requirement identity and a deterministic shape for high-value normative behavior.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [6](2026-12-08-build-the-compact-system-state-reading-layer.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                   | Description                                                                  |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| `src/shared/plan-lint.md`, `src/scripts/plan-lint-core.mjs`                            | Integrate scoped spec validation without penalizing unrelated current plans. |
| `src/shared/documentation-sync-contract.md`, the reading-layer contract from package 6 | Register the spec surface and discovery path.                                |
| `build.mjs`, `docs/developer-guide/build-system.md`                                    | Ship the dependency-free CLI/core and its format contract in all targets.    |

## Implementation details

### Approach

1. Define files by coherent capability and stable language-neutral requirement IDs, unique across the repository. Treat names as display text and require explicit WHEN and THEN blocks for each normative requirement. Allow a valid empty spec set and localized prose with fixed parse markers.
2. Define canonical serialization for identity, display name, normative text and ordered scenarios. Package 8 uses exactly that representation for preconditions and approval. Reject duplicate IDs, malformed or missing scenarios, invalid headers, unsafe paths and budget overflow. Ignore examples in code fences.
3. Start with behavior that carries a real external or domain commitment. Record scenario-to-test references only where they identify existing evidence, keeping them optional and outside the requirement identity. Give content judgment to the domain skill and structural checks to the helper.
4. Run the helper from plan-lint for relevant content and before delivery on the effective spec set. Integrate with entry discovery and publish format examples and diagnostic codes for later delta and migration plans.

### Dependencies and handoff

- Prerequisite packages: [6](2026-12-08-build-the-compact-system-state-reading-layer.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] Well-formed localized files and an empty collection pass. Broken scenarios, duplicate IDs across files, unsafe paths and overflow report actionable structural errors.
- [ ] Independent renaming preserves the ID, and the canonical hash changes when normative names or scenarios change.
- [ ] A candidate with unrelated file changes can be checked without treating nonspec Markdown as normative.

## Validation plan

- Use parser and canonicalization golden fixtures with English and German wording, examples in fences, duplicate paths and requirements, and budget boundaries.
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
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Architecture · Important.** The structured spec representation must be shared with delta preconditions and support an empty normative baseline.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.
