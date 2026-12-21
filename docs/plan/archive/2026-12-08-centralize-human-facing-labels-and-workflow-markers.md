# Centralize human-facing labels and workflow markers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Use repository-mapped labels for people and trusted records for workflow state. This is work package 5 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 12. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 5.
**Original outcome:** Use repository-mapped labels for people and trusted records for workflow state.
**Last evaluated attempt:** Candidate `df3befe2` passed the edited-rejection live check, all
nine PR checks and Recensor review. Earlier live runs cover the other workflows below.
**No-progress count:** 0
**Cumulative approach:** Reused the package 4 status projection and PR receipts. Added
repository label mappings, verified finding records and guarded closure attempts.
**Continuation decision:** Archive the completed package for delivery. Package 11 repeats the
fixed tracker-read samples.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                                                               | Description                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| `src/scripts/remote-tracker-core.mjs`, `src/scripts/remote-tracker-ledger-core.mjs`, `src/scripts/issue-buddy-core.mjs`            | Centralize label roles, verify marker provenance and replace internal label-based routing. |
| `src/shared/config-migration.md`, `src/tools/setup.md`, `docs/developer-guide/configuration.md`                                    | Expose unprefixed default names and repository role mappings.                              |
| `src/tools/review.md`, `src/tools/triage.md`, `src/tools/backlog-audit.md`, `src/tools/apply-issues.md`, `src/tools/merge-gate.md` | Use the shared rules for lifecycle, findings, verdicts and reconciliation.                 |

## Implementation details

### Approach

1. Inventory all current and legacy label consumers. Define unprefixed roles for readiness, lifecycle, finding type and severity, plus the mapped human wontfix input. Validate role mappings and require safe handling of collisions for roles that must be distinguishable.
2. Move internal selection and deduplication to trusted plan receipts and schema-versioned markers tied to repository, issue and owning workflow. Parse only from admitted authors or owned artifacts. Missing or edited markers mean unknown. Start from the human readiness filter and fetch records within existing batch bounds. Set one representative tracker flow and candidate set in each pilot. Count tracker reads consistently for the readiness scan, marker lookup and resulting action. Record the baseline in this package and rerun it in package 11.
3. Use a recorded owned label addition before removing it. Preserve an existing mapped label that Effective Flow did not add. Coordinate retry and compare state against fresh tracker observations to avoid overwriting manual updates.
4. Close confirmed reject, obsolete and excluded issues with their reason. Use provider supported close reason. Record closure so retry is idempotent and a later human reopen survives retries of the old decision. Package 11 translates legacy labels and proposes historical closures individually.

### Dependencies and handoff

- Prerequisite packages: [4](2026-12-08-move-issue-planning-to-files-and-mirror-published-status.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [x] All current workflow-machine roles have a checked record source. Reads of labels for routing are limited to readiness and wontfix.
- [x] Shared mapped labels survive reconciliation unless the workflow owns their recorded addition. Forged or deleted markers cannot trigger duplicate work or closure.
- [x] A confirmed final verdict leaves one reason and closes the issue. Reopening does not replay the older closure. The pilot read baselines and fixed samples are recorded for the package 11 comparison.

## Validation plan

- Exercise legacy label inventory, marker author trust, deletion, collision, reopening and retry using representative tracker fixtures.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it.
- Before this package's PR merges, run its main workflow path end to end with a build of the PR head on real artifacts, following [the T3 acceptance guide](../../developer-guide/t3-acceptance-runs.md) where T3 Code is involved, and record the result on the PR. Paths that write to a forge use a test repository. Only a criterion that needs the merged state stays open, marked post-merge with its verifier.
- Where the output of one helper is the input of another, test the pair with the first helper's real output, including its most common case, not only with a hand-written fixture.

### Pilot tracker read baseline

For each pilot, take the first three open issues from one ordered issue listing. Read the
comments once per selected issue and list open plan pull requests once. Count each provider
request, including any needed author permission reads. Retain the fixed candidate references
with the private run evidence so package 11 can compare the same sample.

| Pilot          | Issue list | Comment lists | Author reads | Open PR list | Total |
| -------------- | ---------: | ------------: | -----------: | -----------: | ----: |
| Effective Flow |          1 |             3 |            0 |            1 |     5 |
| Private pilot  |          1 |             3 |            0 |            1 |     5 |

Neither sample contained an eligible marker requiring an author lookup. The baseline uses
read-only forge requests. The post-change Gitea sandbox sample also used five requests across three issues.
Package 11 owns the before/after comparison on the original pilots and the legacy label migration.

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
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Data protection · Important.** Shared labels and edited markers require ownership and provenance checks before reconciliation writes.

### Independent review

- **Testability.** Record equivalent tracker-read baselines in both pilots for the release comparison. The plan incorporates this finding.

## Open points

- No open points.

## Build completion

The implementation and acceptance evidence are recorded in [PR #1043](https://github.com/sebastian-software/effective-flow/pull/1043).

- Issue Buddy routed by the mapped readiness role and honored trusted rejection, obsolete and split records. Removing the canonical section from the runner-owned split record did not cause duplicate planning.
- Review finding publication used the mapped display labels. Verified findings deduplicated by root cause. Copied and deleted markers left the affected findings unresolved.
- In the Gitea sandbox, Triage removed workflow-owned readiness labels with spaces and preserved team-applied labels. Simulated HTTP 503 on label lookup and HTTP 403 on label removal exercised retries against real Gitea issues. The GitHub HTTP 403 path was exercised through adapter and Triage regression tests.
- Triage, Backlog Audit and excluded follow-up closure each wrote one reason and preserved a manual reopen on replay. The built apply-review helper sequence also preserved a reopen after deletion of the reason comment.
- On `df3befe2`, Triage edited an existing rejection reason and closed the test issue with one comment. The Gitea comment edit and issue close were real. The test simulated the intermediate issue revision advancing to the actual comment edit timestamp. Regression tests also cover mismatched and missing timestamps.
- On `df3befe2`, 874 targeted tests, formatting, all three builds and the offline distribution smoke test passed. The nine PR checks passed and [Recensor approved without findings](https://github.com/sebastian-software/effective-flow/pull/1043#pullrequestreview-6360140632).
