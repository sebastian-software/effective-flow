# Move the model pins and the Codex panel model to the current catalog

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Approval view

- **Intent:** Effective Flow selects the current models everywhere it names a concrete version: Claude Opus 5.6, Sonnet 5.6 and Fable 5.2; Codex GPT-6.1 Terra, GPT-6.2 Sol and GPT-6.3 Astra.
- **Three values change:** T3 pin `opus` to `claude-opus-5-6`, T3 pin `sonnet` to `claude-sonnet-5-6`, Codex panel model to `gpt-6.3-astra`.
- **Already current, unchanged:** Fable 5.2, GPT-6.1 Terra, GPT-6.2 Sol. Haiku 5.5 and GPT-6 Luna were not named in the request, are the newest of their family in the inspected catalog, and also stay.
- **Decision:** the Codex caller recommendation in the getting-started guide moves from `gpt-5.6`, which the inspected catalog does not list, to `gpt-6.1-terra` at `medium`.
- **Non-goals:** no change to tiers, efforts, tier aliases, the Fast profile, the pilot protocol, eval host profiles or recorded evidence.
- **Risk:** a T3 Code host whose catalog does not list the new Claude IDs loses the T3 delegation transport for those tiers and takes the existing visible no-mechanism path.
- **Risk:** a configured `backlogAudit.panel` member or `--panel` value `gpt-6-astra` is no longer accepted. The audit reports that member as skipped until the user changes it to `gpt-6.3-astra`.
- **Risk:** eval evidence whose load set includes the changed contract becomes stale; it is reported as debt and does not block delivery.

## Requirement

The maintainer asked to check the current model list and named the expected models: for Claude Opus 5.6, Sonnet 5.6 and possibly Fable 5.2; for Codex `gpt-6.1-terra`, `gpt-6.2-sol` and `gpt-6.3-astra`.

The T3 Code catalog, read with `orchestrator_capabilities` on 2026-12-23, lists all six on the enabled Claude and Codex provider instances. Compared with `origin/develop` at `2d0b7388`:

| Use                          | Current value       | Catalog             | Action |
| ---------------------------- | ------------------- | ------------------- | ------ |
| Claude `opus` T3 pin         | `claude-opus-5-5`   | `claude-opus-5-6`   | change |
| Claude `sonnet` T3 pin       | `claude-sonnet-5-5` | `claude-sonnet-5-6` | change |
| Claude `fable` T3 pin        | `claude-fable-5-2`  | `claude-fable-5-2`  | keep   |
| Claude `haiku` T3 pin        | `claude-haiku-5-5`  | `claude-haiku-5-5`  | keep   |
| Codex `standard` and Fast    | `gpt-6.1-terra`     | `gpt-6.1-terra`     | keep   |
| Codex `deep-fast` and `deep` | `gpt-6.2-sol`       | `gpt-6.2-sol`       | keep   |
| Codex `mechanical`           | `gpt-6-luna`        | `gpt-6-luna`        | keep   |
| Codex panel                  | `gpt-6-astra`       | `gpt-6.3-astra`     | change |

The workflow is Feature because the shipped model selection changes for users; nothing is broken today, since the old Claude IDs are still listed.

## Outcome checkpoint

- **Primary source:** maintainer request of 2026-12-23 in `sebastian-software/effective-flow`, target `origin/develop`; no issue.
- **Original outcome:** every operational model version matches the current catalog, with tiers, efforts and pilot identity unchanged.
- **Last evaluated attempt:** none.
- **No-progress count:** 0
- **Cumulative approach:** none yet.
- **Continuation decision:** none.

## Architecture decisions

- **Change only the build-owned values.** `T3_MODEL_PINS` and `PANEL_MODEL_ALLOWLIST` in `build.mjs` are the single sources; the portable contract and the guard name lists derive from them.
- **Keep the Claude tier aliases** (`haiku`, `sonnet`, `opus`, and `fable` for the panel). On a native Claude Code spawn the host resolves the alias to a version, so only the T3 transport needs a versioned ID.
- **Keep the pilot protocol version.** The Quality-mapping identity hashes the `deep-fast` and `deep` tier mappings, and the Fast mapping identity the Fast values. Neither input changes, so no generation is suspended and no harness qualification record changes.
- **Keep one pin per alias, without a fallback to the previous version.** The transport contract already defines what happens when a pin is not advertised: one `search` round, then the no-mechanism path.
- **Recommend `gpt-6.1-terra` at `medium` as the Codex caller.** The guide asks for a balanced default and names `sonnet` for Claude; Terra is the Codex counterpart in the `standard` tier.
- **Record the change in the two owning ADRs.** Both are living decisions. Checking the pins against the catalog is a named review trigger of the T3 transport ADR.

## Affected files

| File                                        | Description                                                                                                |
| ------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `build.mjs`                                 | `opus` and `sonnet` in `T3_MODEL_PINS`; the Codex entry in `PANEL_MODEL_ALLOWLIST`                         |
| `test/execution-profile-rendering.test.mjs` | the mutation that replaces the `opus` pin line, and the pinned-ID-in-prose case                            |
| `test/build-lib.test.mjs`                   | the prose, expected names and longer-ID case of the `findProviderModelNames` pin test                      |
| `test/model-selection.test.mjs`             | T3 transport fixtures (`T3_PINS`, panel allowlist, offers, expected targets) and the re-pinned digest case |
| `test/model-selection-fast.test.mjs`        | the `t3Pins` fixture                                                                                       |
| `docs/adr/per-spawn-model-tiers.md`         | panel paragraph and a dated review note                                                                    |
| `docs/adr/t3-delegate-task-transport.md`    | the pin-evidence paragraph and the matching review trigger                                                 |
| `docs/user-guide/getting-started.md`        | the Codex caller recommendation                                                                            |

## Implementation details

### Approach

1. In `build.mjs`, change the three values named in the approval view. Leave `MODEL_TIER_MAPPINGS`, `AGENT_PROFILE_MAPPINGS` and `CODEX_MODEL_REASONING_EFFORTS` in `build-lib.mjs` untouched; panel models are not validated against the latter.
2. Update the tests that read the real build values: `test/execution-profile-rendering.test.mjs` and `test/build-lib.test.mjs`. In the longer-ID case, use the new pin plus a suffix, so it still proves that only a whole ID counts.
3. Move the T3 transport fixtures in `test/model-selection.test.mjs` and `test/model-selection-fast.test.mjs` to the new IDs. The case "a selection recorded under other pins no longer matches" currently uses `claude-sonnet-5-6` as the differing pin. Give it another differing ID, otherwise the pins are equal and the test fails.
4. Leave observed-model fixtures alone where they only model a transcript of the `opus` or `sonnet` family, including `test/build-context-eval.test.mjs`, whose 5.5 and 5.6 values form a deliberate mismatch pair.
5. In `docs/adr/per-spawn-model-tiers.md`, name `gpt-6.3-astra` in the panel paragraph and add a review note with the implementation date: which values changed, which were checked and kept, and that tiers, efforts and pilot identity are unchanged, and that a configured `gpt-6-astra` panel member must be changed to `gpt-6.3-astra`. Repeat that last point in the pull request description. Do not rewrite earlier status entries or notes.
6. In `docs/adr/t3-delegate-task-transport.md`, update "Pin evidence differs per alias": all four pins were found in the advertised catalog on 2026-12-23. Keep the distinction between "advertised" and "confirmed as an executed target"; the 5.5 run evidence does not carry over to 5.6. Reduce the review trigger to a pin that changes or is not yet checked. In "Inherited options beyond the returned set", add that the pinned Opus no longer offers `fastMode`, so the helper sends no `fastMode` for Claude `deep` and `deep-fast` workers.
7. In `docs/user-guide/getting-started.md`, set the Codex example to `gpt-6.1-terra` and keep `medium`.
8. Search the tracked tree outside `docs/plan/`, `CHANGELOG.md`, eval results and evidence or acceptance records for `claude-opus-5-5`, `claude-sonnet-5-5` and `gpt-6-astra`. Every remaining hit must be a dated observation, an observed-model fixture, a deliberately invalid or differing test value (such as the invalid tier model in `test/build-lib.test.mjs`) or the vendored file name in `evals/build-context/profiles.json`.

### Edge cases

- **Host with an older catalog:** `select` with the T3 transport returns `TRANSPORT_UNAVAILABLE` with `model-not-advertised`; after one `search` round the run takes the no-mechanism path. Existing behavior, unchanged.
- **Selection recorded before an update, verified after it:** the contract digest covers the pins and the panel list, so `verify` returns `INVALID_SELECTION`. This is intended.
- **Different option sets:** the catalog offers `fastMode` for Opus 5.5 but not for Opus 5.6. The helper already sends `fastMode: false` only when the model offers it. So it sends no `fastMode` for Claude `deep` and `deep-fast` transport workers any more, and the ADR's untested case, a parent's `fastMode: true` carrying over, now covers them. Step 6 records this; it needs no code change.
- **Configured old panel model:** `select` returns `TIER_POLICY` for `gpt-6-astra`; the audit records the member as skipped and continues without that second opinion. Keeping both names is rejected, because the list should hold current versions only.
- **Host without GPT-6.3 Astra:** the panel member ends in the existing visible skip.
- **Panel effort:** the panel takes `high` from the `deep` mapping, and the catalog lists `high` for GPT-6.3 Astra.

## Acceptance criteria

- [ ] `T3_MODEL_PINS` is exactly `claude-haiku-5-5`, `claude-sonnet-5-6`, `claude-opus-5-6` and `claude-fable-5-2`, and the built portable model-selection contract carries the same four values as `t3Pins`.
- [ ] `PANEL_MODEL_ALLOWLIST` is `fable` for Claude and `gpt-6.3-astra` for Codex, and all three built model-selection contracts carry it.
- [ ] The diff changes no tier mapping, Fast mapping, pilot protocol or `src/scripts/fast-harness-qualification.json` value, and `node build.mjs` succeeds.
- [ ] The re-pinned digest test uses a Sonnet ID that differs from the fixture pin and still expects `INVALID_SELECTION`.
- [ ] The search in step 8 leaves only the hits that step allows.
- [ ] Both ADRs record the change, and the getting-started guide recommends `gpt-6.1-terra` at `medium` for Codex.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass on the final candidate.

## Validation plan

- During the work, run the four changed test files directly with `node --test` through the project runner.
- At the full-suite point, run CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Read the three generated model-selection contracts and compare `t3Pins` and `panelModels` with the acceptance criteria.
- With the built portable helper, run one `select` with the T3 transport for a `standard` and a `deep` site against a fresh projection of `orchestrator_capabilities`; expect `claude-sonnet-5-6` and `claude-opus-5-6` as targets. Run one `select` for `backlog-audit/panel` with `panelModel: gpt-6.3-astra` against a projection whose inherited instance is a Codex one. This proves that the models are advertised, not that a child ran on them.
- Run `pnpm eval all verify` read-only and list newly stale suites in the pull request as debt. Do not record new eval runs for this change.

## Assumptions and open points

- Verified: the catalog content, the values in `build.mjs`, the affected tests and the ADR passages.
- Assumption: the catalog of the inspected T3 Code installation represents the hosts Effective Flow targets.
- Verified: catalog searches for `haiku` and `luna` show no version newer than Haiku 5.5 and GPT-6 Luna.
- Observed: a native Claude Code 2.1.353 spawn with the alias `opus` reported `claude-opus-5-6` on 2026-12-23. The `sonnet` alias was not probed; this plan does not depend on it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

Gap analysis and plan review ran as one delegated judgment. All findings are incorporated.

- **Error cases, Important:** the effect on a configured `gpt-6-astra` panel member was missing. Added as risk, edge case and documentation step.
- **Error cases, Note:** the `fastMode` effect of the Opus pin was understated. Corrected, with an ADR sentence in step 6.
- **Testability, Note:** the allowed hits of the final search omitted deliberately invalid test values. Added.
- **Testability, Note:** the new panel model had no check against the live catalog. Added to the validation plan.
- **Scope, Note:** the assumption about Haiku and Luna could be verified. Closed by catalog searches.
- **Maintainability, Note:** the reason for changing the digest test was inaccurate. Corrected.

## Open points

- No open points.

## Build completion

Completed on 2026-12-23 with `effective-flow build` on the plan's own pull request.

- **Requirement:** the T3 pins and the Codex panel entry name the current catalog versions.
- **Architecture decisions:** none new. Tier mappings, Fast mapping, efforts, pilot protocol and harness qualification are unchanged.
- **Affected files:** `build.mjs`, the four planned test files, both planned ADRs and the getting-started guide. No deviation from the plan.
- **Implementation details:** `sonnet` is pinned to `claude-sonnet-5-6` and `opus` to `claude-opus-5-6`; the Codex panel entry is `gpt-6.3-astra`. The re-pinned digest case uses `claude-sonnet-5-7` and still expects `INVALID_SELECTION`.
- **Test results:** `pnpm agent:check`, `pnpm test` (9684 passed, 0 failed, 32 skipped), `node build.mjs` and `pnpm test:distribution` exited 0 on the final candidate.
- **Built contracts:** all three carry the new panel list; the portable one carries exactly the four pins.
- **Catalog check:** with a projection of the T3 catalog read on 2026-12-23, the built helper selected `claude-sonnet-5-6` for a `standard` site, `claude-opus-5-6` for a `deep` site and `gpt-6.3-astra` for the panel, and rejected `gpt-6-astra` with `TIER_POLICY`. This proves advertisement, not execution.
- **Remaining old IDs:** only dated observations, observed-model fixtures, deliberately invalid or differing test values, the vendored file name and the ADR's migration note.
- **Eval evidence:** `pnpm eval all verify` reports the same states as on the base commit, so no suite became newly stale. `next-steps`, `focus` and `build-context` already carried debt.
- **Pending post-merge criteria:** none.

## Review findings

**Date:** 2026-12-23
**Reviewer:** `nodejs-reviewer`

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     1 |
| Open / Not implemented |     0 |
