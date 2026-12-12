# Suspend delegated merge-gate PR waits on T3 Code

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #971

## Requirement

[Issue #971](https://github.com/sebastian-software/effective-flow/issues/971) reports that a delegated merge-gate run received `Host: t3-code` and `Wait transport: host-watch`, but its timing record showed six shell sleep/wait calls totaling about 600 seconds and two `t3_background_wait` calls. The record does not identify the wait site or prove which controls the run used. At `origin/develop` (`570ba23aba9c`), Phase 3 presents a blocking bot wait before its T3 exception. Phase 2 already presents the T3 checks read before the other-host waiter.

Make the host decision explicit at each delegated PR wait so the child returns control to its caller. This is a bugfix to shipped workflow instructions and their regression coverage.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow#971`.
**Original outcome:** A delegated T3 run hands a pending PR wait back to its caller and preserves the existing suspension and report-and-stop conditions.
**Last evaluated attempt:** None. The issue's timing report predates this plan.
**No-progress count:** 0
**Cumulative approach:** Source paths traced at `570ba23aba9c`. Contract and run-level verification remain pending.
**Continuation decision:** None.

## Architecture decisions

- Keep `src/shared/host-pr-watch.md` authoritative for transport, pending sets, wait records, suspension and report-and-stop. Put the T3 branch first at each decision site and refer to that contract.
- Keep wait ownership with the caller. A delegated `background-wake` run may capture the existing nonblocking snapshot before suspension. The owning thread starts or awaits the actual wake.
- Keep the change in the workflow source and its regression checks. Issue-autoclose observation, completion of active workers or validations, and the planned merge-gate split in PR #968 have separate scopes.

## Affected files

| File                                           | Planned change                                                                                                                                                    |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-configured-reviewer.md` | Put T3 routing before the bot wait in Phase 3 step 4 and at the stale-verdict re-trigger in step 5.                                                               |
| `src/shared/merge-gate-delegated-run.md`       | Make the Phase 2 routing explicit for a delegated run and check the Phase 4 return for missing CI evidence. Verify the run-entry controls here and in the caller. |
| `src/shared/host-pr-watch.md`                  | State the delegated PR wait boundary in the T3 section, including the snapshot-only exception and existing no-wake behavior.                                      |
| `test/workflow-contracts.test.mjs`             | Add a focused regression around the existing T3 PR wait contract tests.                                                                                           |

## Implementation details

### Approach

1. Trace forwarded host and transport controls from the caller in `src/tools/merge-gate.md` through the child entry and resume in `merge-gate-delegated-run.md`. Trace the checks and bot wait consumers, including the Phase 4 missing-CI return and the stale-verdict re-trigger. Recheck these anchors if PR #968 moves them before implementation.
2. At the checks and bot decisions, use the canonical T3 path predicate before describing any other-host waiter. That predicate covers both a delegated run with `Host: t3-code` and an inline run identified by its running environment. Keep checks Early Entry order. Keep the bot order of reading every configured bot, posting any stale-verdict re-trigger and evaluating the combined pending set before a reviewer delegation.
3. Apply the existing terminal behavior when a T3 PR wait is due. With `host-watch`, return `SUSPENDED host-pr-watch` after recording the wait, or report and stop when the no-wake rule applies. With `background-wake`, preserve the nonblocking `pr-wake-wait` snapshot and suspension receipt. The delegated child uses no shell sleep, polling, `pr-checks-wait`, blocking `pr-wake-wait` or `t3_background_wait` for these PR waits.
4. For Phase 4 condition 11, use the per-job, per-instance evidence rather than the top-level reason alone to identify every missing and reported pending instance. Keep the existing condition and final-failure precedence. For this one wait, extend the required-policy read only within condition 11. Under `host-watch`, allow the wait if at least one reported pending instance is verified to qualify for a wake, or at least one missing instance has an unambiguous required-policy match for the current repository, PR, head and base. Match the required context name and provider app identity against the expected check for the detected workflow, pull-request event and head, using a reliable binding between those identities. A name match or a required context unrelated to the expected CI is insufficient. Report and stop if neither reported nor missing instances have a verified wake path. For an unreported checks list, keep the existing handling.
5. Mark the existing `checks` wait record with the condition 11 continuation and retain the expected instances, head and round. In both delegated and inline runs, the first accepted wake, including an unrelated qualifying PR event or a matching background timeout, spends this wait. Apply fresh entry and changed-head handling first. At the same head, the marked continuation takes precedence over ordinary checks resume, retry and unchanged/neutral re-suspension. Evaluate one fresh Phase 4 batch in the same round. A still-missing result stops with that reason. If evidence has registered and is now pending, follow the usual counted Phase 2 round. A changed head restarts Phase 2 under the existing round rules. Describe the one-wait limit in the caller's message for this record and keep the ordinary wait message.
6. Audit other reachable waits from the delegated run and record each one's disposition in the implementation report. Include called workflow steps where relevant. Check whether each waits on PR state or joins active work or observes issue autoclose. Route any additional PR-state wait through the same contract. If a distinct transport or state change is required, bring that evidence back to this plan before expanding the fix.
7. Add a scoped contract test that checks order within the relevant steps and links each entry to the canonical T3 behavior. Verify that it fails against the old bot routing and when a tested entry bypasses the route. Exercise the existing exception paths so the test cannot be satisfied by removing all waits or banning the permitted snapshot.

### Edge cases

- An unreported checks list uses the existing Phase 2 outcome. Early Entry still precedes checks suspension where available.
- The existing no-wake rules and the verified missing-required-context override still apply. An outstanding bot re-trigger keeps its existing treatment.
- A terminated run and a resumed run retain their existing wait-record and transport rules. The non-T3 checks and bot waits keep their existing bounded behavior.

## Acceptance criteria

- [ ] The focused workflow contract regression passes for both bot entries, Phase 2 checks and the Phase 4 return. It fails if the T3 branch is lost, moved behind an executable blocking wait or bypassed by one of those entries. It covers inline T3 without a `Host:` line, sole and multiple missing instances, mixed missing and pending instances, ambiguous same-name matches, the one same-round wait, the fresh still-missing stop, the registered-pending transition and the changed-head restart.
- [ ] In a controlled T3 run at the candidate revision, a delegated Claude Agent reaches a pending configured reviewer at Phase 3 step 4. Capture positive evidence of that decision and the actual `Host: t3-code` and `Wait transport: host-watch` dispatch. Correlate the child's wait record and typed return with the caller's receipt. A complete child-attributed trace from dispatch through return shows zero PR-wait calls to shell sleep/wait, `pr-checks-wait`, `pr-wake-wait` or `t3_background_wait`. The no-wake contract still reports and stops. A `background-wake` contract check preserves the snapshot and owner-only start/await.
- [ ] The wait-site audit accounts for every delegated PR wait in scope, and the repository's formatting, unit, build and distribution checks pass.
- [ ] Post-merge (maintainer): Repeat the Phase 3 step 4 host-watch measurement on the next qualifying run at the shipped revision, with the same dispatch, wait record, caller receipt and complete child-attributed zero-call evidence.

## Validation plan

- Run the focused regression with `pnpm test test/workflow-contracts.test.mjs`. Verify failure on the old bot step and with one bypass in each protected entry. Run the repository checks in order through `t3-project`: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Use the controlled test PR procedure in `docs/developer-guide/t3-acceptance-runs.md`. Settle the reported checks and make the configured reviewer pending with its check still unreported. After the caller receives the suspension, use a controlled review submission as the wake event.
- Before scoring the run, preflight an authorized host activity source for the exact native Claude child. Check that known tool events appear with child attribution, that the dispatch and typed return correlate with the caller, and that coverage is complete between them. Retain the revision, dispatch controls, wait kind, correlated event times, command classes, counts and outcome without transcript content. If no source establishes coverage or the run falls back inline, runtime acceptance stays pending. The maintainer obtains the exact-child evidence from the T3 Code environment operator before recording acceptance. Apply this preflight to the candidate and shipped runs.
- Check eval archive integrity and freshness with `pnpm eval merge-gate verify --mode report` and follow `docs/adr/pragmatic-test-release-policy.md` for any evidence debt. The existing Early Bot scenario expects `pr-checks-wait` and keeps that assertion.

## Assumptions and open points

- The issue's timing report does not establish a historical root cause. The proposed change addresses the verified instruction order and tests the observable waiting behavior.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        1 |         1 |    0 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Critical, error cases.** Resolved by recording the distinct Condition 11 wait and specifying its wake eligibility and fresh Phase 4 continuation.
- **Important, architecture.** Resolved by using the existing T3 predicate for both delegated and inline runs.
- **Important, testability.** Resolved by requiring positive branch evidence and a complete child-attributed tool trace through the typed return.

### Deep review

- **Important, error cases.** Resolved with the selected wake rule for missing and mixed CI instances. It requires a verified wake path and rejects ambiguous context matches.
- **Important, architecture.** Resolved by giving the condition 11 continuation precedence on the first accepted wake and distinguishing its caller timing.
- **Important, testability.** Resolved by preflighting complete native-child evidence and keeping acceptance pending if attribution or coverage cannot be established.
- **Note, testability.** Resolved by naming the controlled reviewer fixture and the review submission that wakes it.

## Open points

- No open points.
