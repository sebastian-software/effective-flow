# Suspend merge-gate for an unreported required check on T3 Code

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #878

## Requirement

With `mergeGate.requireAllChecks: true`, the T3 gate can stop while two optional shards are pending and their required aggregate job has yet to appear. Per-check requiredness only describes checks that GitHub has reported. Use authoritative branch policy and a complete check read to recognize this case and suspend through the existing PR watch. This corrects an existing wait decision.

## Outcome checkpoint

On a candidate-bound T3 run, the two pending shards and the absent required aggregate lead to a checks suspension. The aggregate subsequently completes and the same run resumes without manual invocation. Regression evidence preserves report-and-stop when the required policy is unreadable or every required check has reported.

## Architecture decisions

- Keep the decision in the T3 host-watch contract. Let the GitHub tracker adapter own policy reads, pagination, validation and identity normalization. Read policy only when the existing checks no-wake predicate would otherwise stop. Repeat the decision with fresh data on resume.
- Represent a verified complete policy separately from unavailable evidence. A verified policy can contain zero required contexts. Unsupported providers, incomplete results, denied access and ambiguous identities preserve the existing stop. Use the existing tracker runner and credentials.
- Apply the change to suspension only. Keep merge eligibility, bot ordering, handling of unreported check lists and the existing wake and cleanup lifecycle on their current paths.

## Affected files

| File                                                | Description                                                                                     |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-github-core.mjs`        | Read and normalize GitHub policy and the relevant reported check identities.                    |
| `src/scripts/remote-tracker-core.mjs`               | Expose the bounded, read-only provider operation and explicit unavailability result.            |
| `src/shared/remote-tracker-operations.md`           | Document the read operation, inputs, result variants and unsupported-provider behavior.         |
| `src/shared/host-pr-watch.md`                       | Apply the exception to the checks no-wake rule and update the T3 watch warning.                 |
| `src/shared/merge-gate-delegated-run.md`            | Align the explanation of the unreported-required-check limitation with the new evidence path.   |
| `test/workflow-contracts.test.mjs`                  | Guard the decision, warning, and existing early-review and suspend ordering.                    |
| `test/remote-tracker.test.mjs`                      | Exercise provider response and check-identity cases with fixtures.                              |
| `test/remote-tracker-operations-reference.test.mjs` | Add the input fixture and verify agreement with the operation catalog.                          |
| `evals/merge-gate/`                                 | Cover the two-shard decision and fresh status read on resume where supported by the instrument. |

## Implementation details

### Approach

1. First qualify the evidence path on a representative target using existing GitHub credentials and policy. Record whether all applicable active rules and classic protection are readable, what conclusively proves classic protection absent, and which enforcement or actor exemptions can be resolved. A bare HTTP 404 is ambiguous. If qualification cannot establish completeness, retain unavailable/report-and-stop and leave positive acceptance unproven. Any credential or policy changes need separate authorization. [GitHub branch rules](https://docs.github.com/en/rest/repos/rules#get-rules-for-a-branch), [GitHub branch protection](https://docs.github.com/en/rest/branches/branch-protection#get-status-checks-protection).
2. Use the applicable, enforceable required status-check policy. Preserve exact context and any required app identity and account for supported actor exemptions where they affect requiredness. If a policy source, page or enforcement condition cannot be resolved, return unavailable with a concise reason. Distinguish read failure from verified empty evidence. Do not infer policy from workflow YAML, merge state, or an empty `gh pr checks --required` result.
3. Bind the read to the repository, target branch and head of the current PR. Compare required identities with all reported contexts for that snapshot, including completed contexts. Prove absence only with complete status coverage and compatible provider identities. Preserve the existing status-reader error on a truncated rollup. A head or base change, conflicting evidence and unresolvable same-name sources make the new evidence unavailable. A name from the wrong app cannot satisfy an app-bound requirement.
4. Before a checks suspension whose reported pending entries are all explicitly optional, apply the new exception only when the complete evidence proves a missing required context. Return the existing `SUSPENDED host-pr-watch` result with `Kind: checks`. Keep report-and-stop for verified empty policy, complete coverage of required contexts, and unavailable evidence. Update the caller warning to explain that wake depends on the required check later reporting a qualifying conclusion.

### Edge cases

- Keep the existing paths for unknown per-check requiredness, `checksReported: false`, an empty pending set, `requireAllChecks: false`, and bot waits.
- If the host resumes after the head changes, discard the prior evidence and use the existing fresh-read and head-handling rules.

## Acceptance criteria

- [ ] With `requireAllChecks: true`, two explicitly optional pending shards and a proven absent required aggregate yield `SUSPENDED host-pr-watch` with `Kind: checks`.
- [ ] With the same pending set, unavailable or incomplete evidence, a verified empty policy, or all required contexts already reported each yields report-and-stop.
- [ ] Provider fixtures cover repository and inherited active rules, classic protection, pagination, access failure and app-bound identities. Workflow coverage asserts the two-shard regression, fallback and warning.
- [ ] Fixtures cover an incomplete later policy page, ambiguous classic-protection absence, unresolved exemption evidence, a completed required check, a same-name check from the wrong app, unknown app identity, and base or head changes across reads.
- [ ] The operation is registered as a forge read with an operation-specific allow rule and rejects `--apply`. The gate skips this operation outside the optional-pending no-wake predicate and refreshes evidence whenever it reevaluates that predicate after a wake.
- [ ] Candidate-bound T3 evidence records one watch, the optional shard conclusions, the later required aggregate conclusion, and automatic continuation in the same run with a fresh status read. A run resumed by manual invocation or by an unrelated event does not satisfy this criterion.

## Validation plan

- Run the repository checks in CI order through `t3-project`. Verify the affected merge-gate eval instrument and refresh its evidence as required by the repository acceptance policy.
- Run the controlled T3 acceptance case in a separate thread using the documented T3 acceptance-run procedure and a non-merging completion path. Hold the shards until watch registration and turn end are recorded, then complete them and allow the required job to start. Capture the pinned candidate, evidence of the aggregate's initial absence, the event that woke the run, and the fresh status read. Treat ambiguous wake attribution as inconclusive.

## Assumptions and open points

- Base inspected at `09b62a92fa302858263a5fd2d186a6ccc453eb21`. Current runtime evidence is limited to reported-check flags. The implementation must qualify actual policy access and the host wake before claiming the fix works in production.

## Plan review

**Result:** Approved

### Summary

The independent review found three important gaps. All three are addressed in the plan. Live policy access and host wake remain implementation acceptance checks.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Important (Security), addressed. The qualification gate specifies when policy evidence is unavailable and requires separate authorization for changes to credentials or branch policy.
- Important (Testability), addressed. The regression matrix covers incomplete evidence and mismatched identities. The live case requires attributable wake evidence.
- Important (Scope), addressed. The operation catalog, fixture and read-only invocation contract are in scope.

## Implementation verification

- The targeted regression, provider, workflow, and build-guard checks passed with 1,293 tests. Formatting, the all-target build, and the offline distribution smoke test passed.
- The controlled T3 run on [fixture PR #891](https://github.com/sebastian-software/effective-flow/pull/891) suspended on two optional shards and the absent required aggregate. On November 29, 2026 (CET), the watch registered at 23:05:15 and the turn ended at 23:05:21. The aggregate succeeded at 23:05:47, then T3 resumed at 23:06:29 with only `checks passed`. A fresh read confirmed both required checks on the same head.
- Two unchanged Python host cases timed out during the local full run and passed when rerun individually. Full-suite verification for delivery is delegated to GitHub CI.

## Open points

- No open points.
