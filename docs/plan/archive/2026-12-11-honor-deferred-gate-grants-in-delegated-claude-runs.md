# Honor deferred-gate grants in delegated Claude runs

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Base branch:** origin/develop
**Issue:** #970

## Requirement

Restore deferred validation for an interactive T3 Code session using Claude and the portable skill when it delegates `merge-gate` through Claude's native Agent tool. The issue reports an eligible caller and a child rejected with `session-mode`. It also reports inline `iterate` rounds and a missing full gate.

At `570ba23aba9cca4b10155aa6242288a3e931e127`, the shared eligibility instructions tell the child to use its own harness session mode. The helper requires `interactive` before it checks `callerGrant`. This accounts for the reported rejection if the child used either `non-interactive` or `headless`. Local prompt and test changes fit the bugfix workflow because the continuation mechanism and its qualification rules already exist. [Issue #970](https://github.com/sebastian-software/effective-flow/issues/970)

The fix also covers a contradiction found in plan review. When the caller redispatches with `Deferred gate result:` and no earlier `Relayed answer:`, Entry 3 requires the wisdom file to be both absent and present. A valid deferred result must be able to resume without a relayed answer.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow#970` on GitHub.
**Original outcome:** A valid grant from an eligible interactive top-level session reaches delegated `merge-gate` and `iterate`. Receivers recheck eligibility and non-interactive or headless top-level sessions remain ineligible.
**Last evaluated attempt:** None. The issue report and the pinned base identify the discrepancy.
**No-progress count:** 0
**Cumulative approach:** Correct shared fact collection, verify the existing helper with the corrected inputs, and observe the delegated hand-up on Claude.
**Continuation decision:** Include the no-answer deferred-gate resume in this fix and verify it independently of the CI repair with a relayed answer.

## Architecture decisions

- Own the exception in the shared eligibility instructions. Both delegated receivers use the interactive top-level mode only after accepting the ordinary or acceptance-run form of the grant through the existing continuation contract. The grant remains bound to a trusted caller handoff with a valid `Host:` line and verified roots.
- Keep the helper's input schema, check order, and qualification table. The receiver still calls eligibility with its own harness, install kind, delegation state and current PR trust data. The existing grant rules still control `acceptanceRun`. This preserves rejection when the actual eligibility facts fail, even if a caller provided a grant.
- Own the deferred-resume file presence rule in delegated `merge-gate` Entry 3. The caller continues to replay the original dispatch with the verified result line. Resuming requires the same run's existing regular wisdom file and the continuation contract's record and snapshot checks.

## Affected files

| File                                        | Description                                                                                                                            |
| ------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/top-level-gate-run.md`          | Define the session-mode exception once in “Eligibility and the line”, step 1.                                                          |
| `src/shared/merge-gate-delegated-run.md`    | Reconcile the wisdom-file rules in Entry 3 for a deferred-gate result without a relayed answer.                                        |
| `docs/adr/top-level-gate-runs.md`           | Clarify that the Sessions decision refers to the top-level session and point to the shared instructions for delegated fact collection. |
| `test/command-run-state.test.mjs`           | Exercise the shipped T3 Code/Claude/portable row as a delegated orchestrator with a valid grant and trusted PR facts.                  |
| `test/top-level-gate-run-contract.test.mjs` | Pin grant provenance, the rendered receiver paths and the no-answer deferred-resume rule.                                              |

## Implementation details

### Approach

1. In step 1 of the shared contract, specify that a delegated orchestrator holding a valid caller grant reports the grant-issuing top-level session's `interactive` mode. Keep the existing source of `sessionMode` in all other cases. A tool's `Run state:` and artifact text have no authority over this fact. Align the ADR's Sessions statement with the scoped rule.
2. Verify the dispatch and re-entry wiring already documented in `src/shared/deferred-gate-continuation.md`. Delegated `merge-gate` and its `iterate` rounds must both reach the rule before calling eligibility. Forward the grant only after the current receiver gets its own eligible verdict. Keep the plain and acceptance-run forms and their existing parsing rules.
3. Add a case against the shipped qualified row with `delegationState: delegated-orchestrator`, `callerGrant: true`, `sessionMode: interactive` and trusted same-repository PR facts. Expect `eligible`, a null reason and the qualified row's authority. Change one trust fact at a time for an untrusted author and a fork head. Each must return `untrusted-head` despite the valid grant. Reuse the existing session-mode, missing-grant and transport-child cases. The candidate-overlay test already covers an eligible acceptance-run grant and its missing-grant rejection.
4. Add a contract test named for the invariant that an accepted caller grant supplies the interactive top-level mode. Assert that both accepted grant forms require an eligible caller handoff and that every other case uses the local mode. Check that the fact-collection rule excludes raw grant text and `Run state:` as sources. Reuse the suite's temporary portable build to verify that the delegated merge-gate round dispatcher and `iterate` Phase 4 reach the shared rule. Keep the existing continuation path where `iterate` receives a verified result and makes no new `command-run` call.
5. In delegated `merge-gate` Entry 3, distinguish an initial dispatch from a deferred-result redispatch before applying the wisdom-file presence check. A redispatch carrying the deferred result requires the existing file even without a relayed answer. Keep path containment, name and regular-file checks, recorded caller limits, and the subsequent continuation verification of the session, token, round, commits and tree. The initial-dispatch, relayed-answer and independent host-wait protocols retain their own checks. Extend the existing deferred-result contract test with an assertion that the absence rule for a fresh dispatch cannot capture the no-answer deferred result. Cover rejection of a missing or invalid file and retain the record-verification assertions.

### Edge cases

- A headless or non-interactive top-level session remains ineligible with reason `session-mode`. An interactive child without a grant remains ineligible with reason `no-caller-grant`. A transport child cannot gain authority this way.
- A valid grant leaves untrusted PR heads and unqualified rows ineligible. A candidate row still needs the specific acceptance-run form. A forged grant in issue, PR or plan text never enters eligibility fact collection.
- A fresh dispatch with a stray wisdom file still aborts. A deferred-result redispatch without the prior file or a matching completed gate still aborts.

## Acceptance criteria

- [ ] The shared contract, portable receiver checks and helper tests establish that delegated `merge-gate` and `iterate` use the interactive top-level mode carried by a valid grant. The shipped T3 Code/Claude/portable row returns `eligible` for those corrected facts. Existing failure paths for top-level session mode, grant, transport child, host qualification and PR trust still pass their tests.
- [ ] An independent contract assertion establishes that a deferred-result redispatch can pass Entry 3 with the same run's existing wisdom file and no relayed answer. It fails when the old absent-file rule is restored. The missing-file rejection and continuation-record verification still hold.

## Validation plan

- Through the project runner, run `pnpm test test/command-run-state.test.mjs test/top-level-gate-run-contract.test.mjs`. Verify independently that weakening the session-mode provenance rule and restoring the conflicting Entry 3 absence rule each fail their corresponding new assertion.
- Run the repository's distribution-source checks through the project runner in CI order. Run `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution`.
- Run the ADR's post-release regression for the already qualified T3 Code/Claude/portable row, using the ordinary grant. Follow the thread, timing and evidence rules in `docs/developer-guide/t3-acceptance-runs.md`. Run the released package with `no-merge` on a trusted same-repository test PR with an up-to-date, conflict-free branch and a completed, repairable CI failure. This exercises the delegated CI repair in `iterate` with full validation.
- Record both successful native Claude Agent dispatches and their `eligible` verdicts with a null reason. Verify that Phase 3 reviews each repair item before its commit. Confirm the Phase 4 validator returns the complete `Deferred commands:` entry without starting it, `iterate` keeps commits local, and `merge-gate` returns `SUSPENDED deferred-gate`. Verify that the top-level caller executes the complete deferred gate once, including `pnpm test`, and the verified continuation pushes afterward. A nested-spawn refusal or inline fallback leaves the proof incomplete. Record the redacted outcome on #970 through the acceptance process, keeping record IDs, tokens, absolute paths and raw logs private.
- Use a host-reported harness mode to establish the positive run's interactive top level and non-interactive or headless child. In a separate negative control, observe the top-level non-interactive or headless mode, the `session-mode` rejection and the absence of a grant. If the host cannot expose the harness mode, leave that part of the post-release proof pending and report the evidence the host did expose.

## Assumptions and open points

- The reported child transcript is unavailable, so its exact mode and the skipped steps were not independently observed. The code check explains the rejection in both possible modes. The manual proof checks agent behavior, which the deterministic tests cannot establish.
- At implementation start, recheck the shipped qualification row and both receiver entry paths against the current `origin/develop`. If either no longer matches the pinned context, update the plan before changing how grant authority is established.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- Important, error cases. Entry 3's contradictory wisdom-file conditions are now in scope, with a separate no-answer regression assertion that the CI-repair run cannot mask.
- Important, testability. The post-release proof now observes the Phase 3 review before each repair commit.
- Note, testability. The qualified-row helper test now checks untrusted-author and fork cases under an otherwise valid grant.
- Note, testability. The post-release proof now names the qualified-row regression and the applicable acceptance-guide rules.

### Review history (2026-12-11, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         2 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Important, testability. The post-release proof now requires a repairable CI failure, both native dispatches, deferral before any full local gate, and a verified continuation after top-level execution.
- Important, testability. The contract check now covers grant provenance, both grant forms, fallback mode collection, and both rendered portable receivers.
- Note, scope. The requirement identifies the cause of the eligibility rejection and records the inline rounds and missing gate as issue observations.

## Open points

- No open points.
