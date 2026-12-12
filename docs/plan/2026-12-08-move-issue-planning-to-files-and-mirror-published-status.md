# Move issue planning to files and mirror published status

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Use one file-plan lifecycle and mirror it to linked issues once the plan has a published reference. This is work package 4 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 11. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 4.
**Original outcome:** Use one file-plan lifecycle and mirror it to linked issues once the plan has a published reference.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                      | Description                                                                                                  |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| `src/tools/plan.md`, `src/shared/plan-input-gateway.md`, `src/tools/plan-issue.md`        | Route issue references to file planning. Keep issue clarification and real sub-issues in plan-issue.         |
| `src/tools/apply-issues.md`, `src/tools/issue-buddy.md`, `src/shared/plan-publication.md` | Require an approved file plan for issue implementation and publish file plans through the existing PR route. |
| `src/shared/issue-lifecycle.md`, `src/shared/tracker-target.md`, `src/tools/cleanup.md`   | Centralize the one-way state projection and retry entry point.                                               |
| `src/scripts/remote-tracker-core.mjs`, `.github/workflows/close-develop-issues.yml`       | Reuse trusted issue and confirmed merge receipts, coordinating with existing close behavior.                 |

## Implementation details

### Approach

1. Remove the Issue-or-file choice. `plan #N` resolves or creates one local file with canonical issue identity. Retire the issue-body planning mode in `plan-issue`; keep the command for clarification. Direct existing canonical comment reads needed for migration to package 11.
2. Use verified target branch, open plan PR or implementation delivery evidence as the publication signal. If delivery publishes the plan first, link to its plan or archive path on the implementation PR. A local draft makes no plan-status writes. Project published, approved, approval expired, in progress, delivered, merged and discarded states from plan identity, current evidence and verified delivery. Scope a single bot-owned status comment to the linked issue.
3. Reconcile desired state idempotently at lifecycle transitions and from cleanup. Use durable sync evidence for a failed last update, and for discards where the plan file is gone. Close on verified merge into the configured target; coordinate native default-branch closure and the repository existing non-default merge handling to avoid duplicate closure.
4. Keep hidden mode local. Map external status only through verified tracker capability and configured states. Package 5 centralizes general label and marker policy, including shared-label ownership.

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] Issue planning writes no canonical plan comments. The local draft creates no mirror, and publication adds an accessible link. When the implementation PR publishes the plan first, the issue receives exactly one status comment after verified delivery.
- [ ] Approval expiry and discard reconcile the mirror. A failed last update can be retried without duplicate status comments.
- [ ] Verified delivery into a non-default target closes the issue once. Hidden mode sends no tracker writes and external state mapping honors existing capabilities.

## Validation plan

- Cover existing issue deduplication, working-tree plan reuse, PR publication, post-merge observation and GitHub, Forgejo and external adapter paths using fixtures.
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
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Error cases · Important.** Local plans have no stable issue link. Publication starts the mirror and durable receipts permit retry after the last transition.

### Independent review

- **Error cases.** A delivery PR can be the first publication. Include its delivered plan link in the same idempotent mirror. The plan incorporates this finding.

## Open points

- No open points.
