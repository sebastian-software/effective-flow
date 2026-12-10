# Continue approved plans through autopilot

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Carry an approved plan into its draft PR once and enforce the approved intent through implementation and delivery. This is work package 2 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3 and 6. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 2.
**Original outcome:** Carry an approved plan into its draft PR once and enforce the approved intent through implementation and delivery.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                                 | Description                                                                         |
| ---------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `src/tools/autopilot.md`, `src/shared/autopilot-issue-source.md`, `src/shared/autopilot-blockers.md` | Add the verified plan-PR continuation input and report named stop outcomes.         |
| `src/shared/plan-pr-continuation.md`, `src/scripts/autopilot-core.mjs`                               | Reuse PR identity and fetched head proof, and coordinate run ownership.             |
| `src/tools/issue-buddy.md`, `src/shared/issue-buddy-autopilot.md`                                    | Route only explicitly execution-authorized scheduled runs to eligible approved PRs. |
| `src/tools/build.md`, `src/tools/iterate.md`, `src/shared/scored-decisions.md`                       | Guard material changes before scored decisions and again at delivery.               |

## Implementation details

### Approach

1. Resolve an exact plan PR or a saved local plan. Replace the direct `autopilot <issue>` implementation path. It can reuse an existing approved file plan or stop after creating a plan draft for human approval. A planning-only run ends there. Re-read PR identity, draft status, target, head and published plan contents through plan-pr-continuation. Other open PRs covering the issue still block. Recheck approval after deep plan review and immediately before acting on a changed head.
2. Claim the repo, PR and plan across runners before starting. Prefer the existing claim and ledger pattern with forge-backed coordination for shared PRs. Keep local claims for local plans. Refuse concurrent claims, protect the expected head on push, and recover interrupted attempts using verified delivery evidence. Before the first implementation push, retry through the plan-only continuation check. After a push, resume or report completion only from a head attributed to the same run with verified implementation evidence. An unknown code-bearing head requires intervention. Preserve draft status and branch policy.
3. Keep scheduled Issue Buddy read-only by default. Require explicitly scoped authorization for scheduled implementation and for private publication. Process approved continuations ahead of new planning only in that mode. Package 4 finalizes file-only issue intake and tracker mirrors.
4. Carry intent evidence into delegated implementation and delivery. A newly discovered external data transfer, interface or behavioral scope change stops before the material work. Require renewed approval if a later commit or iterate changes intent. Technical changes within scope keep running. Interactive `build <plan>` still takes the named file as consent to its stated intent, with the same stop before a newly discovered material change. Preserve existing deep review, zero-open-point and hidden-mode checks.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] A human-approved plan-only PR becomes an implementation on the same draft branch from a separate runner.
- [ ] Two authorized runners competing for the same PR produce one implementation, and an external push stops unsafe continuation. A dry run and direct issue intake awaiting approval perform no implementation. Retry cases cover interruption before and after the first implementation push.
- [ ] An external data transfer found during implementation stops before execution, while a test-strategy change proceeds. The same scope boundary holds for interactive build. Hidden local plans still work and native merge policy still applies.

## Validation plan

- Exercise concurrent claim, retry after push, stale approval, changed head, private authorization and hidden-mode fixtures. Run the existing autopilot and plan continuation suites.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it.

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
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Error cases · Important.** A second runner or intervening push can change ownership. Shared claims and verification against the current head precede continuation.

### Independent review

- **Error cases.** Cover direct issue intake, the first implementation push, interrupted retries, and the interactive build scope boundary. The plan incorporates this finding.

## Open points

- No open points.
