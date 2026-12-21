# Document the explicit base for Autopilot plan pull requests

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** user-guide
**Target path:** docs/user-guide/tools-automation.md
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

- Show how to target a non-default branch when publishing a plan for Autopilot.
- Document the `**Base branch:** origin/<branch>` header and that the draft PR must target the same branch.
- Explain that `autopilot --plan-pr <N>` continues the existing draft and stops on a conflicting base.
- Limit the change to explanatory prose in the Autopilot user guide.

## Requirement

The Autopilot guide shows how to continue a draft plan PR but omits the plan header that selects an alternate base. Add the missing guidance to the existing plan-PR usage section. The Documentation workflow fits the single guide change.

## Outcome checkpoint

**Primary source:** [Effective Flow 2.0 pilot acceptance](../2026-12-08-ship-resumable-flow-upgrade-and-release-effective-flow-2-0.md#implementation-details)
**Original outcome:** Show users how to continue a plan PR on an explicitly selected non-default base.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** The plan-PR continuation contract verifies the plan header against the draft PR base. The existing guide already documents draft continuation. Add only the missing branch selection guidance.
**Continuation decision:** None.

## Affected files

| File                                  | Description                                                                         |
| ------------------------------------- | ----------------------------------------------------------------------------------- |
| `docs/user-guide/tools-automation.md` | Explain the plan header and the matching draft PR target next to the plan-PR usage. |

## Implementation details

1. Confirm the behavior in the plan PR steps of [the continuation contract](../../../src/shared/autopilot-issue-source.md).
2. Add a short paragraph near the `--plan-pr` example. Show the literal header `**Base branch:** origin/<branch>` and explain that both the plan and the already-open draft must select the same branch.
3. Link the existing guide section [Naming the base branch](../../user-guide/tools-deliver.md#naming-the-base-branch) for details. Keep the existing distinction between issue, local-plan, and plan-PR inputs.

## Acceptance criteria

- [ ] The user guide shows the exact header syntax, identifies the matching PR target, and explains that a mismatch stops continuation.
- [ ] The guidance says that the run continues the existing draft PR. Existing usage and defaults stay accurate.
- [ ] The documentation diff is confined to the target guide, apart from the plan lifecycle changes.

## Validation plan

- Compare the final wording with the plan-PR base verification contract.
- Verify that the guide link resolves and run the project's Markdown format check.

## Assumptions and open points

- The documented branch selection already exists. The work introduces no requirement delta and uses no issue-linked tracker updates.

## Plan review

**Result:** Approved

### Summary

The plan names the existing implementation contract and a single guide target. Its acceptance criteria distinguish documentation accuracy from the pilot delivery evidence.

### Findings

- No findings.

## Open points

- No open points.

## Test results

- `pnpm agent:check` passed through the project runner.
- Verified the branch guidance against the plan-PR continuation contract and checked the guide link.

## Review findings

- Corrected three relative links after moving this plan into the archive.
