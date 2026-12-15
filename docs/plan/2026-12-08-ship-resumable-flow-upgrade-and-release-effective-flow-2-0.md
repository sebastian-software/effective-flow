# Ship resumable flow-upgrade and release Effective Flow 2.0

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Deliver one forward-only upgrade with normal and hidden activation proof, exercise both pilots, and release 2.0 through the repository release process. This is work package 11 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 10 and 12. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 11.
**Original outcome:** Deliver one forward-only upgrade with normal and hidden activation proof, exercise both pilots, and release 2.0 through the repository release process.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [0](2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md), [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [3](2026-12-08-add-human-approval-to-concepts.md), [4](2026-12-08-move-issue-planning-to-files-and-mirror-published-status.md), [5](2026-12-08-centralize-human-facing-labels-and-workflow-markers.md), [6](2026-12-08-build-the-compact-system-state-reading-layer.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md), [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [8b](2026-12-14-recheck-approved-requirement-deltas-at-merge.md), [8c](2026-12-14-replay-hidden-mode-requirement-deltas-after-merge.md), [9](2026-12-08-report-published-plan-overlaps-and-remove-open-plans.md), [10](2026-12-08-initialize-new-projects-from-approved-concepts.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                                                 | Description                                                                                   |
| -------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| `src/SKILL.md`, `build.mjs`, `src/tools/setup.md`                                                                    | Expose flow-upgrade and activate the gate only with the full migration path.                  |
| `src/shared/config-migration.md`, `src/shared/config-migration-edge-cases.md`, `src/scripts/config-resolve-core.mjs` | Resolve migration mode, validate proof and keep hidden state guarded.                         |
| `src/shared/plan-publication.md`, `src/shared/plan-archival.md`, `src/shared/tracker-target.md`                      | Reuse migration-only delivery, plan normalization and post-activation tracker reconciliation. |
| `.github/workflows/release.yml`, `docs/developer-guide/release-and-installation.md`                                  | Use the breaking-change release path and document migration and recovery.                     |

## Implementation details

### Approach

1. Inventory current docs, configuration, local plans and concepts, and canonical open issue-plan comments. Snapshot verified inputs and preserve archives and source comments. Resolve duplicate issue plan identities explicitly. Derive compact reading documents. Separate evidenced current commitments, observed behavior, unconfirmed candidates and planned deltas. Permit an empty spec baseline.
2. Prepare a reviewable candidate and list provenance, unresolved differences, exact confirmations, and proposed historical issue closures individually. Require explicit evidence for importing candidate requirements and closing specific legacy issues. Convert open files and import valid issue plans without carrying old approvals. Leave unresolved or undecided candidates outside the current spec and leave their issues open.
3. Deliver through a migration-specific route under the inactive gate. Validate and bind approval to candidate content. For a standard repo, prove confirmed merge into the configured target using evidence that a fresh checkout can discover. Bind approval to the admitted migration candidate content and retain a discoverable target-side receipt and source reference. Prove the same admitted content on the actual delivery target across the selected merge method, including a squash that rewrites commit IDs. An integration-branch receipt alone is insufficient on develop. For a local-only visible repo verify the local merge with durable evidence; for hidden mode verify the durable local installation after atomic activation. Guard layout and resume safely before confirmation, after confirmation, and after activation.
4. Reconcile migrated tracker roles only after activation; use authorized targets, compare against fresh issue state and retry idempotently. Hidden mode performs no forge writes. Activate the production gate with the complete route and the new setup path.
5. Migrate Effective Flow and the second pilot selected in package 6 with the integration build. Retain the pre-migration orientation baseline and compare it with the post-migration output, then repeat the tracker-read baseline from package 5 on the same exercises. Run intent approval and later autopilot continuation through the same draft PR. Record scope, evidence and unresolved problems before release.
6. Deliver the integration branch to develop in one final breaking-change PR after pilot acceptance and the required CI/eval checks. If squashing, put the breaking change on the resulting Conventional Commit and verify it in the target history. Let release-please manage the release PR, tag and artifacts. Do not hand-edit versions.

### Dependencies and handoff

- Prerequisite packages: [0](2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md), [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [3](2026-12-08-add-human-approval-to-concepts.md), [4](2026-12-08-move-issue-planning-to-files-and-mirror-published-status.md), [5](2026-12-08-centralize-human-facing-labels-and-workflow-markers.md), [6](2026-12-08-build-the-compact-system-state-reading-layer.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md), [8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md), [8b](2026-12-14-recheck-approved-requirement-deltas-at-merge.md), [8c](2026-12-14-replay-hidden-mode-requirement-deltas-after-merge.md), [9](2026-12-08-report-published-plan-overlaps-and-remove-open-plans.md), [10](2026-12-08-initialize-new-projects-from-approved-concepts.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] A fresh visible checkout proves activation without a private ledger, and an unmerged candidate leaves the gate closed. Hidden activation survives restart and interrupted tracker updates can resume.
- [ ] Fixture migrations preserve archives, keep future intent out of current specs and only close explicitly confirmed issues. First-installation existing products have a usable route.
- [ ] Both pilots pass orientation, approval and same-PR continuation with recorded evidence. Production gate and the working upgrade route are ready to ship together.
- [ ] Post-merge (Effective Flow maintainer): A fresh checkout of develop proves the migration after the actual merge method, and release-please proposes 2.0.0.
- [ ] Post-merge (release maintainer): After the release PR merges, verify the published 2.0.0 tag, the release archive and the portable delivery on main.

## Validation plan

- Exercise dry migration fixtures for standard, local, and hidden modes; restart before confirmation and after activation; run the pilot matrix, then required CI/distribution and affected behavioral eval checks.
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

- **Error cases · Important.** An unmerged candidate must not activate the gate, and a fresh checkout needs visible activation evidence. Hidden installation has its own durable completion record.

### Independent review

- **Error cases.** Bind activation to verifiable target content across the final merge and record distinct post-merge release checks. The plan incorporates this finding.

## Open points

- No open points.
