# Proportionate check runs and long-command handling for workers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

The session analysis of 2026-12-11 covered ten days of real sessions. In that time, worker subagents spent about 28 h in `t3-project` calls that ran project checks:

- full test suites, at around 400 s each;
- formatter and lint runs, at around 550 s each;
- `cargo test`, `python3 -m unittest`, `pnpm agent:check` and `node build.mjs`.

Fourteen of these calls were killed at the 10-minute foreground Bash limit. Each such kill costs ten minutes and leaves no usable result.

By delegated role, the time splits as follows:

| Role                 | Hours |
| -------------------- | ----: |
| `fix` delegated runs |   6.6 |
| implementers         |   5.1 |
| validators           |   4.6 |
| test writers         |   3.1 |
| main threads         |   5.3 |
| `build` runs         |   1.9 |

`build` already has a proportionate budget: one full-suite point per run, targeted runs elsewhere, and at most one second full run (`src/shared/build-delegated-run.md:226-237`, `:263-265`, `:420-442`; locked by `test/build-validation-budget-contract.test.mjs`). `fix` has no such budget.

Whole-suite commands that are expected to outlast the foreground limit are already deferred to the top-level orchestrator by default. This happens at every site that loads `top-level-gate-run` (`src/tools/fix.md:322`, `src/tools/refactor.md:257`, `:388`). However, the eligibility verdict (`src/shared/top-level-gate-run.md:54-58`) admits only the host row "T3 Code / Claude driver / portable". The other four rows in `src/scripts/long-check-host-qualification.json` are `unproven`. Some contexts also stay ineligible by design: non-interactive and headless sessions, transport children, delegated orchestrators other than `merge-gate`, and untrusted PR heads (`effective-flow-state-command-run-core.mjs:610-641`; ADR decisions 1 and 7).

Goal: `fix` gets a full-suite budget modelled on `build`. The four unproven host rows are treated as qualified, by user decision, without waiting for recorded acceptance runs; defects are fixed afterwards. As a result, long whole-suite commands in **interactive top-level sessions** defer to the orchestrator on every host row the qualification table knows (`t3-code` and `claude-code`). Native Codex outside T3 Code is not in that table and is not covered.

Host-side causes are tracked in dal12/t3-project#50: preflight repetition, hang detection at 600 s (exactly the Bash limit), and caching or warm containers.

## Outcome checkpoint

**Primary source:** user request in the session analysis of 2026-12-11 (effective-flow repository, `develop`)
**Original outcome:** fewer full-suite runs per `fix` run, and no whole-suite command killed at the foreground limit in interactive top-level sessions on the four promoted host rows; acceptance strength unchanged
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** a `fix` budget modelled on `build`; promote the unproven long-check host rows by maintainer decision
**Continuation decision:** user decisions of 2026-12-11: promote the rows without acceptance runs and fix defects afterwards; `acceptance` points at an ADR amendment heading; limit the outcome to interactive top-level sessions; hand host-side causes to dal12/t3-project#50

## Architecture decisions

- **`fix` gets its own budget section.** `build`'s text is tied to its phase names and state ids, so the section models `build` rather than extracting from it. The rules:
  - Phase 2 reproduction runs the existing tests nearest the symptom, by file or identity, and never the full suite. Running by test identity starts in Phase 3 step 1, when the failing test exists (`fix.md:183-186`).
  - The test writer runs targeted.
  - Phase 4 verification is the one full-suite point. Its tree is recorded as `verificationTree`.
  - The Phase 4 incorporation pass (`fix.md:333-337`) is validated targeted, over the delta since `verificationTree`.
  - A second full run is allowed only under `build`'s closed conditions (a) and (b) (`build-delegated-run.md:431-441`), applied to `verificationTree`.
  - Under `Validation: targeted` (`fix.md:185-186`), no full run happens and the budget does not apply, as in `build` (`build-delegated-run.md:234-237`).
- **Budget state lives in `fix`'s wisdom file** (`fix.md:44-49`, `:125`, `:374`), as `verificationTree` and `secondFullUsed`. A missing or unreadable state means no valid full run, and an unknown slot counts as used.
- **A top-level gate binding for `fix`.** `top-level-gate-run.md:159-170` binds only `build`. A `fix` binding is added: `verificationTree` is the tree of the start snapshot, and a valid full run is an accepted top-level run. A deferred `DONE` stays a provisional pass (`:84`).
- **`refactor` stays as it is.** Its Phase 2 baseline, its Phase 5 post-validation and its Phase 6 regression loop (`refactor.md:417-419`) are the safety proof of a refactoring.
- **The pre-commit gate stays a separate safeguard** (`src/shared/pre-commit-gate.md:11`).
- **Promoting the host rows by decision.**
  - The four `unproven` rows become `qualified`. The row schema stays exactly `host, harnessFamily, installKind, outcome, authority, acceptance` (`effective-flow-state-command-run-core.mjs:196-203`, `:536-538`).
  - Each promoted row's `acceptance` (`{doc, anchor, releasedVersion}`) points at the anchor `promotion-by-maintainer-decision` of a new ADR amendment heading "Promotion by maintainer decision" in `docs/adr/top-level-gate-runs.md`. The existing anchor check (`:578-593`, `build.mjs:1318-1326`) then passes.
  - `releasedVersion` is the manifest version current at the time of the commit (1.88.0 at planning time). The build guard requires a version that is not newer than the manifest. The amendment defines this value as "version current at promotion, no tested build" and states that no acceptance run was recorded. If a defect cannot be fixed quickly, the row can be set back to `unproven`.
  - The existing passages describing the old rule are edited, not just supplemented: ADR decision 12 and the consequences text (`top-level-gate-runs.md:89-90`, `:115-128`), `docs/developer-guide/t3-acceptance-runs.md:149-153` and `:194-201`, and `docs/developer-guide/architecture.md:193-194`.

## Affected files

| File                                                                                 | Description                                                                                                       |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------- |
| `src/tools/fix.md`                                                                   | budget section, state in the wisdom file, targeted validation of the incorporation pass; `contextBudget` adjusted |
| `src/shared/top-level-gate-run.md`                                                   | `fix` binding (`:159-170`)                                                                                        |
| `src/agents/code-validator.md`, `src/agents/test-writer.md`                          | honour `fix`'s targeted scopes, reusing the existing `Validation: targeted` wording                               |
| `src/scripts/long-check-host-qualification.json`                                     | promote four rows; `acceptance` points at the ADR amendment anchor                                                |
| `docs/adr/top-level-gate-runs.md`                                                    | amendment heading, plus edited decision 12 and consequences                                                       |
| `docs/developer-guide/t3-acceptance-runs.md`, `docs/developer-guide/architecture.md` | edit the passages that describe the old rule                                                                      |
| `AGENTS.md`, `docs/developer-guide/build-system.md`                                  | latency principle handover                                                                                        |
| `test/fix-validation-budget-contract.test.mjs` (new)                                 | locks the `fix` budget                                                                                            |
| `test/command-run-state.test.mjs` (`:755-784`) and other qualification tests         | promoted rows; pins the anchor `promotion-by-maintainer-decision`                                                 |

## Implementation details

### Approach

1. **Baseline.** Record from the sources the full-suite points a `fix` run can reach today.
2. **Budget section** in `fix.md`, with the wisdom-file state and the targeted incorporation-pass validation.
3. **`fix` binding** in `top-level-gate-run.md`.
4. **Contract test**, modelled on `test/build-validation-budget-contract.test.mjs`.
5. **ADR amendment** with its heading and anchor, plus edits to the old-rule passages in the ADR and the two guides. Then promote the rows and update the qualification tests.
6. **CI order.** Re-record the `build-context` eval scenarios if their loaded sources changed.

### Edge cases

- **The project has no targeted test selection.** Targeted runs fall back to the full suite. These fallback runs count against the budget, and the run reports the fallback once.
- **A promoted row is defective** (for example, a lost background completion on T3 Code with the Codex driver). Fix it forward, or set the row back to `unproven` with a note.
- **The deferred top-level run times out.** The existing rule applies: an environment or timeout signature is not re-run (`build-delegated-run.md:427`).
- **A non-interactive or delegated `fix` run.** It remains outside eligibility. Its leaves report long commands as not run. The polling plan covers the delegated `fix` hand-up.

### New required dependencies

None.

## Acceptance criteria

- [ ] Per the sources, a `fix` run performs at most two full-suite runs: verification plus at most one conditional second run under conditions (a)/(b). Reproduction and test-writer runs never run the full suite. A contract test asserts this, including the `Validation: targeted` exemption.
- [ ] All five rows are `qualified`. The four promoted rows carry an `acceptance` entry that resolves to the anchor `promotion-by-maintainer-decision`, and `node build.mjs` passes its anchor and version check.
- [ ] The ADR, `t3-acceptance-runs.md` and `architecture.md` no longer describe the old promotion rule.
- [ ] The AGENTS.md latency principle 9 (check runs) is added in this plan's PR and marked active in `docs/developer-guide/build-system.md`, or recorded as already landed if that section does not exist yet.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer): at least one interactive top-level `fix` run per promoted row completes with a deferred whole-suite gate. After each run, `command-run list` shows no `active` record of that run, `t3-project` holds no active run, and no whole-suite command was killed at the foreground limit.

## Validation plan

- The new contract test and the updated qualification tests.
- `pnpm eval build-context verify --mode report`.
- The post-merge runs per row.

## Assumptions and open points

- The 10-minute limit is a host value. Sources keep calling it "the foreground limit".
- Promoting rows without acceptance runs is a risk the user accepted.
- It is unknown how much of the 6.6 h of `fix` time ran in ineligible contexts. The user chose to limit the outcome to interactive top-level sessions instead of measuring first.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        2 |         4 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         4 |    2 |
| Maintainability |        0 |         1 |    2 |

### Findings

- Round 1: decided by the user, promote the rows and hand host-side causes to t3-project. Incorporated: `refactor` and pre-commit excluded, an own `fix` budget instead of extraction, and log evidence per role.
- Round 2: decided by the user, `acceptance` points at the ADR amendment heading. The coverage wording names the four rows.
- Deep review, Scope, Important: ineligible contexts stay excluded. Decided by the user: limit the outcome to interactive top-level sessions.
- Deep review, Important: reproduction cannot run a test that does not exist yet; the second-run condition was vague; state location was unknown; the targeted-mode exemption was missing; there was no `fix` binding in `top-level-gate-run`; `releasedVersion` was unspecified; old-rule passages in three docs were missing; the post-merge criterion was ambiguous; the principle-handover order was unclear. All incorporated.
- Deep review, Note: "native Codex" corrected to T3 Code with the Codex driver.
- Revision review: moving the host-side follow-up preserves the approved scope and acceptance criteria. No findings.

## Follow-up

- After [dal12/t3-project#50](https://git.dal12.de/dal12/t3-project/issues/50) lands, check whether its changes to preflight repetition, timeout handling, caching, or warm containers warrant adjusting the `fix` budget or host qualifications.

## Open points

- No open points.

## Build completion

- Implemented the `fix` validation budget, the deferred gate binding, the four host promotions, and latency principle 9.
- Independent review findings were addressed. Contract tests and the related native worker comparison passed.
- `pnpm agent:check`, `node build.mjs`, and `pnpm test:distribution` passed. The local `pnpm test` hit the runner deadline. Its two reported failures passed on a targeted recheck. Full-suite verification remains with the pull request CI.
- The `build-context` report found no integrity blockers and no archived recordings. The four interactive host checks remain due after merge.
