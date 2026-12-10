# Record attributable plan intent approval

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Requirement

Make human approval short and verifiable on the confirming machine and on a separate runner, while keeping technical edits possible. This is work package 1 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 3. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 1.
**Original outcome:** Make human approval short and verifiable on the confirming machine and on a separate runner, while keeping technical edits possible.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [0](2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                        | Description                                                                                                                                                                   |
| ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/plan-contract.md`, `src/tools/plan.md`                                          | Define the approval view, prompt and display record.                                                                                                                          |
| `src/tools/plan-review.md`, `src/shared/plan-publication.md`                                | Revalidate the view after review and bind approval to the published plan.                                                                                                     |
| `src/scripts/plan-lint-core.mjs`, `src/scripts/plan-publication-core.mjs`                   | Reuse trusted path and published plan evidence. Add a shared approval helper.                                                                                                 |
| `src/scripts/remote-tracker-github-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs` | Read attributed reviews and dedicated confirmations through capability-checked adapters. Extend the neutral read contract in `src/scripts/remote-tracker-core.mjs` as needed. |

## Implementation details

### Approach

1. Define a short leading view with intent, affected requirement IDs, non-goals, decisions and risks. Start with a 40-line budget including the delta summaries. Oversized material invites plan splitting. Use one canonical versioned serialization for the view and normative delta payload. Define an explicit empty payload for the stage before package 8.
2. Bind the digest to repository and plan identity in the evidence record. Reuse trusted runtime-state storage for an interactive receipt written only after explicit user confirmation. Display the approval line as a summary; callers verify the underlying evidence. Scope technical edits outside the digest through the coverage check.
3. Recover the publish commit and plan blob from the same verified PR. Admit an approving native review for that commit or an explicit authenticated approval comment naming that commit and digest. Verify current human write authority, exact reference and unchanged, unretracted evidence. Carry provider-backed author type and edit evidence through the neutral read instead of treating a creation timestamp as proof. Reject absent edit or actor evidence. A provider with missing evidence returns a named blocker. Reuse source-trust permission helpers rather than trusting body text or display names.
4. Return one shared decision to plan, review and package 2, including plan identity, digest and decision source. Have package 8 extend the canonical payload with complete scenarios and preconditions before the feature ships.

### Dependencies and handoff

- Prerequisite packages: [0](2026-12-08-establish-the-2-0-integration-branch-and-migration-gate.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] A trusted local confirmation verifies and user-visible approval text by itself fails.
- [ ] The solo PR author can explicitly confirm on the forge; a separate runner verifies it without a local receipt. An ordinary, deleted, revoked or unauthorized comment fails. Rewriting an earlier ordinary comment into a valid-looking confirmation also fails.
- [ ] Changing a scenario or precondition invalidates the digest in the structured-delta fixture. Changing an implementation note or test technique preserves an otherwise valid approval.

## Validation plan

- Use digest golden vectors, forged and altered evidence fixtures, and a provider acceptance exercise with a private test repository in the pilot.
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
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Security · Important.** The approval display is copyable and is insufficient evidence. The verifier binds the published plan, trusted event, actor and repository.

### Independent review

- **Security.** Forge confirmation needs neutral, provider-backed evidence of an unedited event and current human write authority. The plan incorporates this finding.

## Open points

- No open points.
