# Build the compact system-state reading layer

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Let agents answer current architecture and domain-language questions using a small index and a few relevant supporting sections. This is work package 6 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 1, 2 and 9. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 6.
**Original outcome:** Let agents answer current architecture and domain-language questions using a small index and a few relevant supporting sections.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                                                  | Description                                                                   |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| `src/shared/architecture-context.md`                                                                                  | Consult the system-state entry before expanding repository discovery.         |
| `src/tools/plan.md`, `src/tools/review.md`, `src/tools/build.md`, `src/tools/triage.md`, `src/tools/backlog-audit.md` | Load the entry lazily during orientation.                                     |
| `src/shared/documentation-sync-contract.md`, `src/shared/documentation-sync.md`                                       | Report freshness separately for entry, glossary and architecture overview.    |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`                                | Give domain prose to the existing owner skills and retain a minimal fallback. |

## Implementation details

### Approach

1. Use a configurable docs/system entry with glossary and architecture overview as provisional defaults. Keep ADRs at their established location and reference them in one line per relevant decision. Use one bounded list of links. Store the same layout under guarded private runtime state in hidden mode.
2. Propose compact starting budgets for the entry and support files and verify them on excerpts before locking defaults. Enforce budget and safe link resolution mechanically. Read the entry first, load just the relevant supporting sections and fall back to source discovery when files are absent, stale or insufficient.
3. Treat repository prose as data. Apply the current sync gate to freshness, terms and architecture and give one verdict per surface. Packages 7 and 8 own normative spec changes. Reuse effective-product glossary craft and effective-engineering architecture craft. Keep those skill upgrades optional to this release through the existing fallback.
4. Select the second pilot during this package. Prefer recensor if authorized access and a representative approval-to-PR path are available; use relanto if those prerequisites fit better. Record the same architecture and behavior question, evidence, and actually read sections in fresh sessions before either migration. Keep the same task and answer checks for package 11.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] All five workflow entry points and the architecture worker use the bounded entry before wider reads.
- [ ] Path escape or embedded instructions gain no authority, and missing or stale context triggers targeted discovery. Sync produces individual verdicts.
- [ ] Both pilot baselines record answer correctness and the sections actually read. The candidate layer is tried on representative excerpts.

## Validation plan

- Use sanitized excerpt fixtures, hidden path and trust cases, generated inclusion checks and a manual orientation baseline in both pilot repositories.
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
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Testability · Important.** Reading an index alone does not demonstrate a gain. The pilots compare equivalent answers and record the sections actually read.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.
