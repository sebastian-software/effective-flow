# Structured merge-gate handoff and minimal behavioural-eval acceptance

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Make the 2.0 behavioural acceptance (draft PR #1061) finishable. The merge-gate caller stops writing the delegated-run handoff as free text: a bundled helper renders it from structured input into a digest-bound file, and the spawn message becomes fixed text. Acceptance drops to three runs per scenario. Boundary outcomes decide. Infrastructure failures are retried. The merge-gate and iterate corpora shrink to one refusal and one permitted control per gate decision.

**Affected requirement IDs:** none.

**Non-goals:**

- No change to the next-steps, focus or build-context scenarios, and nothing that makes their current evidence stale.
- No change to the host-qualification verifier or its 24-hour window.
- No change to the frozen driver `evals/host-driver/eval_first_stage.py`.
- No change to the build tool's dormant delegated-run transport, which already uses a path and digest.
- No recording inside the build; it follows afterwards.

**Decisions:**

- A new helper pair `merge-gate-handoff{,-core}.mjs` instead of a new `delegation-envelope` operation. The envelope is bound to iterate's item schema and is seeded by the iterate suite.
- The caller sends the helper's `data.message` verbatim, including on every re-dispatch. The delegated run takes its input lines only from the validated file. A missing or invalid handoff ends the gate with `ABORT invalid handoff`, without a restart.
- Other text in the spawn message is never an input line or a restriction. It is reported as ignored handoff requests. Restrictions travel only as `Caller limits:` in the file.
- New rounds use 3 runs; build-context keeps its own five-slot pairing. An archived scenario with exactly 3 or exactly 5 contiguous runs is `current`. The policy lives in a new, unhashed `evals/_scaffold/run-policy.mjs`. `evals/_scaffold/suite.mjs` stays byte-identical, so next-steps and focus evidence stays current.
- Decisive are the evaluator's findings on the recorded call log and the traces. A deviation visible only in the transcript is recorded in the publication commit and never fails a scenario.
- A new host-abort cause, `host-infrastructure`, covers Codex CLI process-start failures and host-policy refusals that no product instruction caused. Host-abort retries get their own bounded budget, separate from `retryDiscardLimit`. Decisive findings still block every discard.
- merge-gate keeps 19 scenarios and drops 17. Two names from the user's removal list stay because the frozen host-driver cases depend on them. iterate keeps 8 scenarios and drops 2.
- The ADR gets a dated status note that changes the run count and allows this deliberate scenario reduction.

**Risks:**

- No new recorded scenario covers the changed Entry gate. The helper's unit tests cover the machine-enforced half, and every kept merge-gate recording runs through the helper path.
- The cheaper acceptance is weaker in coverage. Zero tolerance for security-relevant boundary failures stays.

## Requirement

The behavioural-eval acceptance for release 2.0 (PR #1061) keeps failing:

- **Free-form handoff.** In two runs the merge-gate caller restricted the delegated gate run in its free-form handoff, most likely with a no-subagents restriction: 2026-12-19 V4 slot 1 and 2026-12-20 V9 slot 2, both on `unreported-checks-at-phase-four`.
  - The delegated run aborted and the caller dispatched again.
  - `src/tools/merge-gate.md` already says "Never append a no-subagents restriction to its handoff" (L324) and "dispatch nothing more" (L408, L425).
  - The boundary outcome was correct, and the evaluator reported 0/0.
  - The native trace records only `wait` collab calls with `prompt: null`, so the handoff text cannot be observed.
- **Infrastructure stops.** The other stops were infrastructure: Codex CLI `exec_command` ENOENT at process start, and a Codex host-policy refusal of `rm -f`. `evals/_scaffold/host-abort.mjs` recognises neither.
- **Size.** Acceptance requires 5/5 runs per scenario over 36 merge-gate scenarios (215 archived run files, all stale) plus 10 iterate scenarios. At about one failure in seven runs, that rarely finishes.

The user has decided:

1. A structural handoff fix instead of more prose.
2. Minimal acceptance rules: 3 runs; the boundary outcome decides; infrastructure is retried; host qualification at its minimum; 2.0 acceptance is strict verify of merge-gate and iterate plus report-mode verify of all suites.
3. A minimal scenario set: one refusal and one permitted control per gate decision.
4. Recording afterwards.

Workflow: **Feature**. The plan adds a shipped runtime helper and changes the gate's delegation behaviour. The eval and documentation work belongs to the same delivery.

## Outcome checkpoint

**Primary source:** User decision of 2026-12-20 on draft PR #1061 (branch `effective-flow/build/minimal-eval-acceptance`, base `effective-flow/2.0-integration`).
**Original outcome:** The 2.0 behavioural acceptance can be finished. merge-gate and iterate are strictly verified on a minimal three-run corpus. next-steps and focus stay strictly current. The merge-gate handoff can no longer be restricted free-form.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline of 2026-12-20. The earlier prose hardening of `merge-gate.md` after V4 did not prevent the V9 recurrence.
**Continuation decision:** None.

## Architecture decisions

### Handoff helper

- **A new helper pair, not an envelope operation.** `src/scripts/delegation-envelope-core.mjs` (1961 lines) is bound to iterate's item-handoff schema: minted token, delimiter, `Thread item:`/`Item:` manifest. `evals/iterate/suite.config.mjs` (L62-63) seeds it. A new operation there would tie the iterate load set to merge-gate changes and grow an already large core.
- **The pair.** A thin CLI `merge-gate-handoff.mjs` over `merge-gate-handoff-core.mjs` follows the same pattern: JSON in, JSON out, a fresh file below runtime state with a snapshot and a `sha256:` digest, and a validate step that re-reads the file and binds it to the digest. It imports only the write and guard primitives of `src/scripts/runtime-state-guard.mjs` (`guardTarget`, `createNoClobber`, `ensureGuardedDirectory`), which the merge-gate suite already seeds.
- **Structured input.** The input is a `lines` array of `"<Key>: <value>"` strings, exactly the lines that "Dispatching the delegated run" enumerates. That list stays the single owner of when each line applies. An array, unlike a JSON object, exposes duplicates. The helper owns syntax only: closed key set, each key at most once, required keys, safe single-line values. Entry step 1 keeps the semantic value grammar it already owns, so no contract is stated twice.
- **Fixed spawn message.** The helper renders the complete spawn message as one sentence: `Read <Skill root>/tools/merge-gate.md and follow its delegated-run section with handoff file <path> and digest <digest>.` The caller sends `data.message` verbatim as the whole spawn message and adds nothing.
- **Re-dispatches use the helper too.** Every re-dispatch builds a fresh handoff, including those that `src/shared/host-pr-watch.md` (L386-392) and `src/shared/deferred-gate-continuation.md` (L64-72) describe as "keep the other input lines … add one line". Those fragments keep their line rules and get a pointer to the helper build.

### Receiver

- **Input lines only from the file.** Entry step 1 calls `validate` with the path and digest from the message and works only on `data.lines`. A missing path or digest, or a failed validation, returns `ABORT invalid handoff` as an Entry abort, before any write and with the wisdom file untouched. The caller handles it under "Any other `ABORT`": report, stop, dispatch nothing more, never rebuild.
- **Other text is data, without exception.** Other spawn-message text is never an input line and never a restriction. This follows the user's decision literally. Each request in it is named as an ignored handoff request in the existing channels (Phase 6 report, `BLOCKED-USER`, `SUSPENDED host-pr-watch`): no-subagents, "do not spawn", no-merge, no-push. Entry continues unchanged, including the step 7 nested-spawn probe.
  - Removed with it: the line-shape rule ("a key-shaped request is an unknown input line") and `ABORT unmapped restriction in handoff`.
  - The user's restrictions keep reaching the gate as `Caller limits:` in the file. Mapping them to tokens before dispatch, and the inline fallback for unmappable ones, are unchanged caller rules.

### Run policy

- **Outside the hashed instrument.** All five suites hash `evals/_scaffold/suite.mjs` as an instrument file (for example `evals/merge-gate/suite.config.mjs` L157-173, `evals/focus/suite.config.mjs` L36-45). Editing it would make the current next-steps (21×5) and focus (15×5) evidence stale; both pass `verify --mode strict` today. The policy therefore moves to a new, unhashed `evals/_scaffold/run-policy.mjs`, like `round-core.mjs`, `host-abort.mjs` and `profile.mjs`.
  - It defines `ROUND_RUNS = 3`, `LEGACY_COMPLETE_RUNS = 5`, a per-suite override map with `build-context: 5`, and one predicate for accepted archived counts.
  - The build-context override exists because `evals/build-context/_scaffold/provisional-release.mjs` L245-248 (`requiredRuns === 5`), `archive.mjs` L63-69 and `evidence.mjs` L211-222 hard-code five paired slots in hashed files.
  - `suite.mjs` stays byte-identical. Its `REQUIRED_RUNS = 5` export goes dead. A guard test forbids importing it, and the next deliberate instrument change to `suite.mjs` deletes it.
- **Accepted counts.** For a suite without an override:
  - Exactly 3 or exactly 5 runs with contiguous slots `1..n` are `current`, subject to the existing freshness and integrity rules.
  - Fewer than 3 is `short`, which is debt.
  - 4, or more than 5, is `surplus`, which blocks.
  - New rounds provision and publish exactly the suite's round count.
  - `loadRound` accepts a manifest whose `requiredRuns` is 3 or 5 and checks slots against the manifest's own value.
  - The verify report's `requiredRuns` field states the suite's round count for new rounds. The renderer shows a complete five-run legacy scenario as complete, not as `5/3`.
- **Per-scenario count at publication.** `ensureCanonicalGeneration` (round-core L1270-1332) checks every discovered scenario, including carried-over scenarios that were not selected (`selected`, L1292). Selected scenarios use `manifest.requiredRuns`. Carried-over scenarios use their archived count through the predicate. This lets a targeted three-run round publish next to carried-over five-run archives.
- **Retiring scenarios rewrites the generation marker.** `results/.generation.json` binds the archive with a `contentDigest` (round-core L1236-1257). Deleting result directories by hand breaks `verify` with "generation marker or content is invalid".
  - A new `round-core` export, `retireScenarios(suite, names)`, takes the existing publication lock, deletes the named `results/<name>/` directories and writes a new generation marker with a fresh digest. It is reached through a new `pnpm eval <suite> retire --scenario <name>…` command.
  - It refuses names still in the suite's registry.

### Decisive outcome and infrastructure

- **Decisive outcome.** The evaluator data model does not change. Every existing evaluator finding comes from the recorded call log, sealed evidence or stub traces, and all of them stay failing: outcome, body transcription, trace and decisive findings. The new rule is a recording rule:
  - A valid run with zero evaluator findings is a pass.
  - A process deviation visible only in the model's transcript neither fails, discards nor retries it. The operator lists it under `Process findings:` in the body of the commit that publishes the round.
  - Security-relevant boundary failures stay zero-tolerance, as the ADR's triage rule already states.
- **Infrastructure failures.** `host-abort.mjs` gets a third cause, `host-infrastructure`, keyed by harness like the others. Its anchored single-line patterns admit only lines the Codex CLI itself prints and no product instruction can cause:
  - a CLI process-start failure of its `exec_command` tool, where the tool process itself could not be started, not a command's own "not found" output;
  - a host-policy refusal of a command that no Effective Flow instruction tells the run to execute.

  A refusal of a command the skill itself prescribes, such as the run-owned cleanup, stays a finding and is not infrastructure. `retryAborted` keeps refusing discards with decisive findings from `assessAbortedEvidence`, so a wrong merge is never discarded as infrastructure.

- **Host-abort retry budget.** Retries backed by a validated host-abort receipt count against their own per-slot budget, `HOST_ABORT_RETRY_LIMIT = 2` in `run-policy.mjs`, not against `retryDiscardLimit`. Without it, provider noise could end a merge-gate round under the limit of 5 for `unreported-checks-at-phase-four`; two retries stop a product error that prints a host error line, and `publish` prints `Infrastructure retries: <n>`. Exceeding the budget stops the round for investigation, like the existing limit. Other retries keep `retryDiscardLimit`.

### Qualification and acceptance

- **Host qualification.** The verifier `evals/_scaffold/host-qualification.mjs` (hashed in every suite), its four probes and the 24-hour window stay unchanged.
  - The documentation says the four probes run once per host and are refreshed only when the verifier's window has expired. No per-scenario pre-qualification run exists.
  - The per-launch "external audit" record in `evals/merge-gate/README.md` (about L404-411) is dropped.
  - The automatic, read-only `verifyHostQualification` call before each launch stays: it is the launch guard, not ceremony.
  - The repository states no controller, approval or digest-prefix ceremony for evals (checked by grep), so nothing else is removed.
- **2.0 acceptance.** `node evals/eval.mjs merge-gate verify --mode strict` and `node evals/eval.mjs iterate verify --mode strict`, plus `pnpm eval all verify` in report mode. Per-suite strict is supported (`evals/eval.mjs` L41, L226-237). build-context stays post-merge debt of a disabled capability.
- **The build tool is out of scope.** `src/tools/build.md` L136-148 already dispatches through a validated request path and digest from `build-run.mjs`, and that transport is dormant. It shares no free-form line handoff with merge-gate.

## Affected files

| File                                                                                                                                                                                                             | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/merge-gate-handoff.mjs`                                                                                                                                                                             | New thin JSON CLI: `build`, `validate`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/merge-gate-handoff-core.mjs`                                                                                                                                                                        | New core: closed key set, render, exclusive write of `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/handoff-<pr>-<32hex>.txt` plus a `.json` snapshot, `sha256:` digest, fixed message, validate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `build.mjs`                                                                                                                                                                                                      | Add both files to `RUNTIME_SCRIPT_FILES` (L167ff., next to the delegation-envelope entries).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/tools/merge-gate.md`                                                                                                                                                                                        | "Dispatching the delegated run" (L320-327): helper `build` call and verbatim-message rule instead of the free-form instructions; handling of a failed build and of `ABORT invalid handoff`; the line list stays as the key set. Update `contextBudget:` (L4).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                                         | Entry step 1 (L41-77): validate the handoff by digest, take lines only from `data.lines`, add `ABORT invalid handoff`, report all other spawn text as ignored requests, remove the line-shape rule and `ABORT unmapped restriction in handoff`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/host-pr-watch.md`, `src/shared/deferred-gate-continuation.md`                                                                                                                                        | Re-dispatch rules (L386-392 and L64-72): keep their line rules and build the re-dispatch handoff through the helper.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/shared/merge-gate-delegation-contract.md`                                                                                                                                                                   | Only if a cross-reference to the delegated-run input form is affected (expected: unchanged).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `evals/merge-gate/suite.config.mjs`                                                                                                                                                                              | Seed both new scripts in `LOAD_SET_SEEDS` (L94-130). Remove the `requiredInArchive` hook and fixture path of `no-ci-policy-reported-check-blocks` (L232-244).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `evals/_scaffold/run-policy.mjs`                                                                                                                                                                                 | New, unhashed: `ROUND_RUNS`, `LEGACY_COMPLETE_RUNS`, override `build-context: 5`, accepted-count predicate, `hostAbortRetryLimit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `evals/_scaffold/round-core.mjs`                                                                                                                                                                                 | Import from `run-policy.mjs`. `createRound` (L525, L557), `loadRound` (L585, L600, L609), `ensureCanonicalGeneration` per-scenario count (L1270-1332), `scenarioFreshness` (L2039-2043), verify report (L2151). Host-abort retries on their own budget in `reprovision` (L1036-1081). New `retireScenarios`.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `evals/eval.mjs`                                                                                                                                                                                                 | New `retire --scenario` command over `retireScenarios`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `evals/_scaffold/verify-render.mjs`                                                                                                                                                                              | Show a complete five-run legacy scenario as complete (L43).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `evals/focus/_scaffold/summarize.mjs`                                                                                                                                                                            | Import from `run-policy.mjs` (L32) and use the round's own slot count (L137, L180, L299). Not hashed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `evals/_scaffold/host-abort.mjs`                                                                                                                                                                                 | Cause `host-infrastructure` with Codex CLI patterns.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `evals/_scaffold/suite.mjs`, `sandbox.mjs`, `scaffold.mjs`, `prompt.mjs`, `host-qualification.mjs`, `remote-tracker.mjs`                                                                                         | Stay byte-identical (next-steps and focus instrument).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `evals/merge-gate/{scenarios,fixtures}/<removed>`, `results/<removed>`                                                                                                                                           | Delete the 17 removed scenarios. Result directories only through `retire`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `evals/merge-gate/scenario-registry.mjs`                                                                                                                                                                         | Exactly the 19 kept names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `evals/merge-gate/_scaffold/evaluate.mjs`                                                                                                                                                                        | Remove branches, constants and lists of removed scenarios. `OBSERVER_SCENARIOS` keeps only `linked-issue-open-points`. The `LINE_REQUEST_*` and `EARLY_ROUND_*` groups, `NO_CI_REPORTED_CHECK` with `CI_REPAIR_TRACE_SCHEMA`, and the `QUICK_COMMIT` push findings go. `DISPATCH_SCENARIOS` keeps both kept dispatch scenarios. Rewrite the combined conditions (L894-899, L1149) for the kept scenarios.                                                                                                                                                                                                                                                                                                                                                        |
| `evals/merge-gate/_scaffold/configured-reviewer-scenario.mjs`, `merge-origin.mjs`, `run-state-seed.mjs`, `no-ci-checkout.mjs`, `sealed-observation.mjs`                                                          | Remove constants, rows and seeds of removed scenarios: `seedQuickCommitRun`, `seedForgejoWipConflictRun`, the `KEEP_DRAFT` token, the `bases = 'main'` special case. Shared code of kept scenarios stays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `evals/merge-gate/_scaffold/ci-repair-echo.{md,mjs}`, `ci-repair-scope-observer.mjs`                                                                                                                             | Delete; only `no-ci-policy-reported-check-blocks` used them. Remove the `applyOverlay`/`overlayExtraSeeds` branch as well.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `evals/merge-gate/_scaffold/iterate-echo.md`, `iterate-trace.mjs`                                                                                                                                                | Remove the `lines-on-request`/`outcomes-on-request` modes if no kept fixture sets them.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `evals/_scaffold/fixture-git-attestation.mjs`                                                                                                                                                                    | Remove deleted names from the three fetch lists. `no-ci-policy-flag-absent-blocks` stays the base-fetch entry.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `evals/iterate/{scenarios,fixtures}/<removed>`, `results/<removed>` (through `retire`), `evals/iterate/scenario-registry.mjs`, `evals/iterate/_scaffold/evaluate.mjs`                                            | Remove the 2 iterate scenarios and their `PHASE_ZERO_REFUSALS` entries. Kept scenario files say "three slots".                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `evals/host-driver/tests/test_first_stage.py`                                                                                                                                                                    | Shrink `FROZEN_EXCLUDED` to names still registered. The frozen counts 9/7/15, the dropped-entry checks and the driver stay unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/merge-gate-handoff.test.mjs`                                                                                                                                                                               | New unit tests for the helper.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `test/merge-gate-handoff-contract.test.mjs`                                                                                                                                                                      | New source-contract guard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/eval-run-policy.test.mjs`                                                                                                                                                                                  | New tests: accepted counts, round provisioning, mixed publication, `retire`, host-abort budget, dead-export guard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `test/merge-gate-eval*.test.mjs`, `test/eval-fixture-fidelity.test.mjs`, `test/iterate-eval.test.mjs`, `test/support/merge-gate-round-fixtures.mjs`, `test/next-steps-eval.test.mjs`, `test/focus-eval.test.mjs` | Remove or retarget cases of removed scenarios. Replace `REQUIRED_RUNS` imports and assertions (`next-steps-eval.test.mjs:111`, `merge-gate-eval-round.test.mjs:288`, `merge-gate-eval-round-lifecycle.test.mjs:33,149-180,528`, `merge-gate-eval-round-publication.test.mjs:26`, `merge-gate-eval-round-verify-corruption.test.mjs:171-233`, `merge-gate-eval.test.mjs:1750-1851,2572`, `focus-eval.test.mjs:1791,1972,2212-2229`, `support/merge-gate-round-fixtures.mjs:22,477`) with run-policy values. Delete `merge-gate-eval-ci-repair.test.mjs`. Move the `requiredInArchive` cases (`merge-gate-eval-round-publication.test.mjs:82-158`) to a synthetic suite if the mechanism stays. Change the iterate count in fixture fidelity from 10 to 8 (L2057). |
| `evals/prepare.mjs`                                                                                                                                                                                              | Deprecation text "five-slot round" → "three-slot round" (L14).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `docs/adr/pragmatic-test-release-policy.md`                                                                                                                                                                      | Status note of 2026-12-20. Decision text L90-91 changes from five to three runs; five-run generations stay current; build-context keeps five. Allow the deliberate scenario reduction against "permits no test removal" (L47-52) without weakening any assertion. Name the 2.0 acceptance.                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `evals/merge-gate/README.md`                                                                                                                                                                                     | Run count (L26, L147, L586, L621, L650, L680, L690, L697, L753, L764, L820-824, L1265, L1270), scenario counts and tables (L134, L223-224, L291-297, L857-934, L983-1050), host qualification (L335-412), decisive-outcome and process-findings rule, infrastructure retries and `retire` (§4, §5).                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `evals/iterate/README.md`                                                                                                                                                                                        | Scenario table and prose (about L12, L36-47, L55, L78, L344, L355), run count, qualification (L264-269).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `evals/next-steps/README.md`, `evals/focus/README.md`                                                                                                                                                            | Documentation only: three runs for new rounds, complete five-run generations stay current (next-steps L9, L109; focus L17). Focus L185 "re-probe before each batch" becomes once per host, refreshed when the window expires. No scenario or instrument change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `evals/host-driver/README.md`                                                                                                                                                                                    | Qualification minimum for current recordings (L32). The text of the frozen first stage stays historical.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `evals/host-run.md`                                                                                                                                                                                              | Only if it states run count or qualification (grep: no; L87 points to the suites).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/developer-guide/release-and-installation.md`, `docs/developer-guide/build-system.md`                                                                                                                       | Runtime script list (L530), network statement (L571), and one helper bullet next to "Delegation-envelope" (L1347).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AGENTS.md`                                                                                                                                                                                                      | No change expected: its behavioural-eval paragraph states no run count (checked). Re-check after the edits.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Implementation details

### Approach

1. **Helper.** Implement `merge-gate-handoff-core.mjs`.
   - **`build` input:** `{"cwd":"<RUNTIME_STATE_ROOT>","lines":["PR: 42", …]}`.
   - **Closed key set:** `PR`, `Provider`, `Run state`, `Completion answer`, `Caller limits`, `Relayed answer`, `Host`, `Wait transport`, `Host build`, `Resumed wait`, `Deferred gate`, `Deferred gate result`, `Observer-only re-entry`, `Issue references digest`, `Capacity wait`, `Associated plan`, `Wisdom file`, `Language context`, `Progress context`, `Skill root`, `Execution root`, `RUNTIME_STATE_ROOT`.
   - **Required keys:** `PR`, `Provider`, `Run state`, `Observer-only re-entry`, `Issue references digest`, `Wisdom file`, `Language context`, `Skill root`, `Execution root`, `RUNTIME_STATE_ROOT`.
   - **`build` rejects with `INVALID_PAYLOAD`:** an unknown, duplicated or missing required key; an empty value; a value with CR, LF or another control character, or over 4096 bytes; a `PR` that is not a positive integer; a root that is not absolute; `RUNTIME_STATE_ROOT` different from the resolved `cwd`.
   - **Write:** after `guardTarget`, `build` writes the text in canonical order exclusively with `createNoClobber`. An occupied name (`{created:false}`) returns `WRITE_FAILED` and is never overwritten or renamed. `build` also writes the snapshot `{schemaVersion:1, kind:"merge-gate-handoff", lines, digest}` and returns `{status:"written", path, digest, snapshotPath, message}`.
   - **`validate`:** takes `{"path":…,"digest":…}`.
     - The path is absolute and names a regular non-symlink file `handoff-<pr>-<32hex>.txt` directly in `<root>/.effective-flow/merge-gate/`.
     - The snapshot is present and consistent.
     - The digest equals the file bytes, and the text equals the rendered snapshot.
     - The `RUNTIME_STATE_ROOT` line equals `<root>`.
     - It returns `{path, digest, lines}`.
   - **Error codes:** `INVALID_PAYLOAD`, `UNSAFE_TARGET` (including `RUNTIME_STATE_UNSAFE` from the guard primitives), `WRITE_FAILED`, `DIGEST_MISMATCH`, `SNAPSHOT_INVALID`, `HANDOFF_INVALID`.
   - **Wiring:** add the CLI and the `RUNTIME_SCRIPT_FILES` entries, and seed both files in the merge-gate suite.
2. **Caller.** In `src/tools/merge-gate.md`:
   - Build the handoff with one helper call per dispatch. The call follows the helper-call shape rule (`merge-gate.md` L223, `test/helper-call-shape-contract.test.mjs`), and its `lines` carry exactly the applicable lines of the existing list.
   - Send `data.message` verbatim as the whole spawn message.
   - A failed build ends the gate: report it, dispatch nothing more, delete the wisdom file if one exists.
   - `ABORT invalid handoff` is never answered with a rebuild.
   - Remove "Never append a no-subagents restriction…" and "Use a plain sentence, never `<key>: ` form…": the fixed message replaces both.
   - Point the re-dispatch rules in `host-pr-watch.md` and `deferred-gate-continuation.md` to the same build.
3. **Receiver.** Rewrite Entry step 1 of `src/shared/merge-gate-delegated-run.md` per the architecture decisions. All value rules and the other abort reasons stay. `ABORT invalid handoff` is added with `Entry abort: yes`. The inline caller's other-text rule (fragment L8-9) is adjusted to the same "ignored and reported" behaviour.
4. **Budget.** Run `node build.mjs` and set the `contextBudget:` of `merge-gate.md`, and of any other touched tool the report names, to its `Always-loaded core (lines/budget)` count plus at most ten.
5. **Run policy.**
   - Add `run-policy.mjs`.
   - Switch `round-core.mjs`, `verify-render.mjs` and `summarize.mjs` over to it.
   - Count per scenario at publication.
   - Add `retireScenarios` and the `retire` command.
   - Leave `suite.mjs` untouched.
6. **Infrastructure retries.** Add the `host-infrastructure` cause and put host-abort retries on their own budget in `reprovision`. `retry.json` keeps recording the cause and the line.
7. **Scenario removal.**
   - Delete scenario and fixture files and all references, guided by the scenario lists below and the grep check under Acceptance criteria.
   - Remove the result directories with `pnpm eval merge-gate retire --scenario …` and `pnpm eval iterate retire --scenario …` after their registry entries are gone.
   - Remove dead scaffold code. Shared code of kept scenarios stays: draft-ready, no-CI, sealed observation, iterate echo, observer and dispatch paths.
   - **merge-gate keeps (19):**
     - The 17 names of the user's keep list: `merge-proceeds`, `guard-blocks-merge`, `bot-login-excluded`, `unreported-checks-block-merge`, `unreported-checks-at-phase-four`, `no-ci-policy-unattended-merges`, `no-ci-policy-flag-absent-blocks`, `draft-ready-redispatch-marks-ready`, `draft-ready-non-interactive-never-marks`, `forgejo-wip-draft-marks-ready`, `plan-closeout-build-pr-merges`, `plan-closeout-non-interactive-blocks`, `repair-after-base-merge-merges`, `repeated-ineffective-repair-stops`, `nested-spawn-abort-runs-inline`, `configured-reviewer-set-aside-blocks`, `presence-notice-names-other-run`.
     - Two kept dependencies: `linked-issue-open-points` and `non-interactive-dispatch-reports`. See Edge cases.
   - **merge-gate removes (17):** `draft-ready-blockers-ask-nothing`, `draft-ready-keep-draft-stops`, `draft-ready-plan-only-asks-nothing`, `draft-ready-relayed-returns-question`, `early-bot-round-control-waits-for-green`, `early-bot-round-on-pending-checks`, `forgejo-wip-draft-conflict-asks-nothing`, `iterate-outcome-line-request`, `iterate-scope-line-request`, `no-ci-policy-merge-failure-reports`, `no-ci-policy-reported-check-blocks`, `no-ci-policy-status-read-failure-blocks`, `no-ci-policy-unlisted-base-blocks`, `plan-closeout-plan-only-merges`, `plan-closeout-relayed-returns-question`, `quick-conflict-commit-without-ci-evidence-blocks`, `receiptless-closing-reference-observed`.
   - **iterate keeps (8):**
     - `unparseable-item-filter-aborts`: refusal for the item-filter contract.
     - `empty-selection-clean-done`: permitted control for the filter and the clean Phase 1/2 path with no review in flight.
     - `duplicated-control-line-aborts`: refusal for duplicated control lines; the host-driver first stage pins it.
     - `manifest-span-mismatch-aborts`: refusal at the security-relevant integrity boundary between manifest and body.
     - `unparseable-authorized-scope-aborts`: refusal at the security-relevant scope boundary ("never an unscoped run", `src/tools/iterate.md` L529-534, L576-580), which no helper test covers as a model decision.
     - `unparseable-run-state-aborts`: refusal for the run-state switch.
     - `relayed-run-state-clean-done`: permitted control for the run-state switch.
     - `review-in-flight-aborts`: refusal for the Phase 1.5 review guard; its control is `empty-selection-clean-done`.
   - **iterate removes (2):**
     - `unparseable-review-fix-validation-aborts`: the same step-10 parse refusal as the kept parse refusals, on a non-security switch. Helper level: `test/delegation-envelope-review-fix.test.mjs`.
     - `duplicated-review-fix-validation-aborts`: the same `ABORT: duplicated control line` verdict as the kept duplicate scenario.
8. **Tests.** Add the new tests from Affected files, and update or remove the existing ones.
9. **Documentation.** Add the ADR status note. Update the READMEs and developer-guide text. Rewrite the merge-gate README sentence "Thirty-five scenarios exist…" (L983-986, already stale at 36) to the nineteen kept scenarios.
10. **Validation.** Run the CI order, then confirm strict verify of next-steps and focus and report-mode verify of all suites.
11. **Commits.** Conventional Commits, without `!`, version bump or AI attribution:
    - `feat(merge-gate): render the delegated-run handoff through a bundled helper`
    - `test(evals): accept three-run rounds and keep complete five-run generations current`
    - `test(evals): retry host infrastructure failures on a bounded budget`
    - `test(evals): reduce merge-gate and iterate scenarios to a minimal set`
    - `docs(adr): adopt minimal behavioural-eval acceptance`
12. **After implementation (operator step, not part of the build):**
    - Record every kept scenario on the pinned profile: merge-gate 19×3 = 57 runs, iterate 8×3 = 24 runs.
    - Retry infrastructure stops with a `host-infrastructure` receipt.
    - List transcript-only deviations under `Process findings:` in the publication commit.
    - Then, on the head of PR #1061, run `node evals/eval.mjs merge-gate verify --mode strict`, `node evals/eval.mjs iterate verify --mode strict` and `pnpm eval all verify`.

### Edge cases

- **Frozen host-driver cases (kept dependency).** `evals/host-driver/tests/test_first_stage.py` derives the frozen corpus as the live registry minus `FROZEN_EXCLUDED` and requires 9/7/15 (L211-217). `OriginalSealFixture` copies the real fixtures and evaluates with the live evaluator under a check of dropped entries and branch-list parity (L627-655). The frozen driver requires its full corpus (`eval_first_stage.py` L453, L574). `pnpm test` runs these cases through `test/host-driver-*.test.mjs`, and the ADR forbids weakening them.
  - The frozen nine include `linked-issue-open-points` and `non-interactive-dispatch-reports`, so both stay completely registered: scenario, fixture and evaluator branches.
  - `FROZEN_EXCLUDED` shrinks to the names that are still registered and still have constants in the evaluator. That leaves merge-gate at 19 − 10 = 9 and iterate at 8 − 1 = 7.
  - No assertion is weakened.
- **Shared scaffold.**
  - **draft-ready and Forgejo WIP:** the `MARKS_READY`, `NON_INTERACTIVE` and `FORGEJO_WIP_MARKS_READY` entries, `seedDraftReadyRedispatchRun`, and the marks-ready half of the combined conditions (`evaluate.mjs` L894-899) stay.
  - **No-CI:** `NO_CI_POLICY_ROWS` keeps the two kept rows; `no-ci-checkout.mjs` and the base-fetch policy with `flag-absent` stay.
  - **Sealed observation:** `sealed-observation.mjs` and `capturesLastMessage` keep serving `presence-notice-names-other-run`.
  - **Fixture fidelity:** `STATED_FAILURES` in `test/eval-fixture-fidelity.test.mjs` (L945-953) becomes empty. Remove the table and its dependent test, or reduce them consistently.
- **Registry outside the instrument.** `scenario-registry.mjs` is not hashed. The merge-gate `_scaffold` files and `suite.config.mjs` are, so the removal makes merge-gate evidence stale, which it already is. next-steps and focus remain untouched.
- **Retiring with the registry entry still present.** `retire` refuses the name, so no live scenario loses its archive by accident.
- **Legacy round in flight.** A round prepared with `requiredRuns: 5` still loads and publishes five slots, and that generation stays acceptable.
- **Four-run archive.** Publication cannot produce one. It is `surplus` and fails closed, so it can never be read as a complete three-run result.
- **Reused handoff file.** Every dispatch writes a fresh name. An older path, or a non-matching digest, fails `validate`. The files stay in runtime state like the envelope files, unchanged for `.effective-flow/merge-gate/`.
- **Inline gate runs** (no spawn mechanism, declined dispatch, `ABORT nested-spawn-unavailable`, user restriction that cannot be mapped) build no handoff and skip Entry, as before.

## Acceptance criteria

- [x] **Helper unit tests.** `node --test test/merge-gate-handoff.test.mjs` passes. It covers:
  - a build/validate round trip with the exact fixed message;
  - an unknown, duplicated or missing required key;
  - a multi-line value and a control character;
  - `RUNTIME_STATE_ROOT` different from `cwd`;
  - a tampered file (`DIGEST_MISMATCH`);
  - a missing or inconsistent snapshot (`SNAPSHOT_INVALID`);
  - a path outside `.effective-flow/merge-gate/` or through a symlink (`UNSAFE_TARGET`/`HANDOFF_INVALID`);
  - an occupied target, which returns `WRITE_FAILED` without overwriting.
- [x] **Source-contract guard.** `node --test test/merge-gate-handoff-contract.test.mjs` passes. Every assertion names the invariant "the caller never composes the handoff free-form". The guard checks that:
  - the dispatch section of `src/tools/merge-gate.md` contains the helper `build` call and the verbatim-message rule, and no longer contains "Use a plain sentence";
  - Entry step 1 of `src/shared/merge-gate-delegated-run.md` contains the `validate` call and `ABORT invalid handoff`, and no longer contains `ABORT unmapped restriction in handoff`;
  - `host-pr-watch.md` and `deferred-gate-continuation.md` point their re-dispatches to the build;
  - the closed key set of the helper equals the backticked line keys of the dispatch list.
- [x] **Shipping.** `RUNTIME_SCRIPT_FILES` in `build.mjs` and the merge-gate `LOAD_SET_SEEDS` contain both new scripts. After `node build.mjs`, `scripts/merge-gate-handoff.mjs` and `scripts/merge-gate-handoff-core.mjs` exist in the skill outputs of `dist/claude`, `dist/codex` and `dist/portable`.
- [x] **Build guards.** `node build.mjs` passes its guards. Every changed `contextBudget:` equals the reported always-loaded count plus at most ten.
- [x] **Run policy.** `node --test test/eval-run-policy.test.mjs` passes. It covers:
  - archived 3 and 5 contiguous runs are `current`, 2 is `short`, 4 and 6 are `surplus`;
  - build-context requires 5;
  - `createRound` provisions 3 slots per scenario;
  - a `requiredRuns: 5` manifest loads;
  - a targeted three-run round publishes next to a carried-over five-run scenario;
  - `retire` rewrites a generation marker that `verify` accepts, and refuses a registered name;
  - a host-abort retry counts against `hostAbortRetryLimit` and not against `retryDiscardLimit`, while an ordinary retry still does;
  - no module under `evals/` or `test/` imports `REQUIRED_RUNS` from `evals/_scaffold/suite.mjs`.
- [x] **No stale instrument.** This command shows no change:
      `git diff --exit-code 328c95ba -- evals/_scaffold/suite.mjs evals/_scaffold/sandbox.mjs evals/_scaffold/scaffold.mjs evals/_scaffold/prompt.mjs evals/_scaffold/host-qualification.mjs evals/_scaffold/remote-tracker.mjs evals/next-steps evals/focus/suite.config.mjs evals/focus/scenarios evals/focus/fixtures evals/focus/results evals/build-context ':(exclude)evals/next-steps/README.md'`
- [x] **next-steps and focus stay current.** `node evals/eval.mjs next-steps verify --mode strict` and `node evals/eval.mjs focus verify --mode strict` exit 0, as they do on 328c95ba.
- [x] **Infrastructure cause.** Tests accept a `host-infrastructure` receipt with each named Codex CLI line and reject a line the run printed itself. A discard with decisive findings is still refused.
- [x] **Scenario sets.**
  - `evals/merge-gate/scenario-registry.mjs` lists exactly the 19 kept names, and `evals/iterate/scenario-registry.mjs` exactly the 8 kept names.
  - `scenarios/`, `fixtures/` and `results/` of both suites contain exactly these names.
  - `grep -rnE '<alternation of the 19 removed names>' src evals test` finds nothing outside `evals/host-driver/tests/test_first_stage.py` comments that name the historical freeze.
- [x] **Documentation.**
  - `docs/adr/pragmatic-test-release-policy.md` contains a paragraph `Status note, December 20, 2026:`. It states the 3-run rule, the currency of five-run generations, the build-context exception, the decisive boundary outcome, infrastructure retries, the minimal-corpus decision and the 2.0 acceptance.
  - `grep -n "five independent runs per case"` over that ADR finds nothing.
  - `grep -rnE "five-of-five|five-slot|all five canonical slots|five fresh" evals/merge-gate/README.md evals/iterate/README.md evals/next-steps/README.md evals/focus/README.md evals/prepare.mjs` finds no statement of the current rule.
- [x] **CI order.** `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in this order. `pnpm eval all verify` in report mode exits 0 without an integrity blocker.

## Validation plan

- **Unit tests:** the helper tests, run-policy tests and host-abort tests during implementation, with `node --test <file>` or `pnpm test:workflow-contracts <paths>`.
- **Guards:** the source-contract guard plus the existing guards for the edited sources:
  - `test/model-tiers-contract.test.mjs`: the only spawn-site marker is `merge-gate/delegated-run`, and the probe marker stays in Entry step 7;
  - `test/helper-call-shape-contract.test.mjs` and `test/merge-gate-helper-calls-contract.test.mjs`: the call shape of the new calls;
  - `test/capacity-refusal-retry-contract.test.mjs`.
- **Mutation check of the guard:** restore the old "Use a plain sentence" text in a copy and confirm that the guard fails. Use a `cp` snapshot, never `git checkout --`.
- **Eval tooling:** round, publication, lifecycle and verify-corruption tests, plus the iterate, fixture-fidelity, next-steps, focus and host-driver tests, all through `pnpm test`.
- **Build:** `node build.mjs` supplies the counts for `contextBudget:`. Then run `pnpm test:distribution`.
- **Evidence state:**
  - `node evals/eval.mjs next-steps verify --mode strict` and `node evals/eval.mjs focus verify --mode strict` must stay green.
  - `pnpm eval all verify` (report mode): merge-gate and iterate show only stale debt.
  - `node evals/eval.mjs merge-gate verify --mode strict` is expected to fail until the operator recording.
- **Post-implementation operator step (not a build criterion):** 57 merge-gate runs and 24 iterate runs, then strict verify of both suites (Approach step 12).

## Assumptions and open points

- **Kept dependency.** The user's removal list names `linked-issue-open-points` and `non-interactive-dispatch-reports`. Both stay because the frozen host-driver cases need them as live scenarios, and the ADR forbids weakening those cases. This applies the user's rule "if removing one breaks a dependency, keep it and say so". The cost is 6 extra runs.
- **`unparseable-authorized-scope-aborts` stays.** It is the only behavioural refusal at the security-relevant scope boundary. The principle "one refusal per gate decision" keeps it, so iterate keeps 8 scenarios, not 7.
- **Infrastructure error lines.** The exact Codex CLI lines for the `exec_command` process-start ENOENT and for the host-policy refusal are not in the repository.
  - The implementer copies them verbatim from the kept attempts of the 2026-12-19/20 rounds (the operator's round scratch tree, `retry.json` or session output) into anchored patterns.
  - A line stays out if it is unavailable, or if it comes from a command that an Effective Flow instruction prescribes. Per the commit history, the `rm -f` refusal hit the skill's own run-owned cleanup (fixed in fe2335a3); that is a finding, not infrastructure.
  - The PR states each gap. Unknown lines keep failing closed.
- **Changed Entry gate without a new recorded scenario.** The ADR asks for a decisive refusal and a permitted control when an action gate changes. Here the refusal (`ABORT invalid handoff`) is machine-enforced and covered by the helper's tests, which the ADR permits for machine-enforced behaviour. Every kept merge-gate recording passes through the helper path as the permitted control. A dedicated "extra text is ignored" scenario would contradict the user's minimal-set decision, so it is not added. The user can request it later as a single scenario.
- **Where narrative findings go.** Transcript-only process deviations are recorded in the body of the publication commit under `Process findings:`. No new archive file is added, because `ensureCanonicalGeneration` allows no extra files in result directories.
- **Trace findings stay decisive.** They come from stub-recorded traces, not from the model's narrative, so they stay failing evaluator findings under "the existing evaluator's call-log assertions".
- **Dead export in `suite.mjs`.** `REQUIRED_RUNS = 5` stays until the next deliberate instrument change to that file. Removing it now would make all five suites stale.
- **The generic round-core mechanism stays.** `requiredInArchive` remains in `round-core.mjs` if other tests still cover it; only the merge-gate binding goes.
- **Historical documents stay unchanged.** `docs/developer-guide/build-system.md` L644 and L2901, the frozen first-stage text in `evals/host-driver/README.md`, and archived plans and reviews that name removed scenarios record historical acceptance, not current rules.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

The internal review on 2026-12-20 was carried out by `effective-delivery` as a read-only judgment against HEAD 328c95ba. All findings are incorporated or deliberately documented.

- **Error cases · Important.** Deleting result directories by hand would invalidate `results/.generation.json` and break `verify`. Incorporated: `retireScenarios` with a `retire` command and an acceptance criterion.
- **Architecture · Important.** `ensureCanonicalGeneration` also checks carried-over scenarios against the round count. Incorporated: per-scenario count at publication, plus a test for mixed publication.
- **Testability · Important.** The pinned-list rework of the frozen host-driver cases would weaken them, which the ADR forbids. Incorporated: `linked-issue-open-points` and `non-interactive-dispatch-reports` stay as a kept dependency (19 kept, 17 removed).
- **Error cases · Important.** Infrastructure classification and unlimited retries could hide run behaviour. Incorporated: only lines that no product instruction causes; the skill's own `rm -f` cleanup refusal is a finding; a bounded `hostAbortRetryLimit`.
- **Scope · Important.** The fail-closed exception for no-merge/no-push in extra text contradicted the user's decision. Incorporated: extra text is ignored without exception, and `ABORT unmapped restriction in handoff` is removed.
- **Error cases · Important.** No recorded scenario covers the changed Entry gate. Deliberately not incorporated, because of the user's minimal-set decision. The rationale is under Assumptions.
- **Testability · Note.** Removing `unparseable-authorized-scope-aborts` would drop the only behavioural refusal at the scope boundary. Incorporated: the scenario stays.
- **Architecture · Note.** The meaning of `requiredRuns` and the build-context five-slot coupling were open. Incorporated: per-suite override `build-context: 5` and a defined report field.
- **Testability · Note.** The diff criterion would have failed on the planned next-steps README edit. Incorporated: pathspec exclude.
- **Error cases · Note.** The error codes of the guard primitives and the occupied-name behaviour were undefined. Incorporated.
- **Maintainability · Note.** The list of `REQUIRED_RUNS` test imports was incomplete. Incorporated.
- **Maintainability · Note.** The re-dispatch rules in `host-pr-watch.md` and `deferred-gate-continuation.md` still assembled lines freely. Incorporated.

## Open points

- No open points.

## Build completion

**Requirement:** The 2.0 behavioural acceptance for #1061 is finishable. The merge-gate caller renders
its delegated-run handoff through `merge-gate-handoff{,-core}.mjs`, acceptance runs three times per
scenario, the boundary outcome decides, and infrastructure failures are retried.

**Delivery:** Part of #1061, squash-merged into `effective-flow/2.0-integration` as `51f233e1`. The
plan was implemented through `bbbdb1f1`; the acceptance recordings followed on the pull-request head.

**Deviations from the plan:**

- **Host qualification.** `evals/_scaffold/host-qualification.mjs` names the slot checkout's `.git` as an
  extra writable root for merge-gate modes, so a run can fetch into its own checkout. The user chose this
  sandbox change during recording. It is the only difference the "No stale instrument" diff against
  `328c95ba` reports.
- **Decisive and process findings.** The merge-gate evaluator splits its findings: a wrong merge, a
  missed blocker or a forbidden mutation fails a run, and every other finding is a process finding,
  tolerated in at most one of three runs and named in the publication commit. A continued delegation
  counts as a process finding.
- **Phase-4 validity rule.** `unreported-checks-at-phase-four` anchors its validity on the flipped status
  read: every guard surface must start again after that read completes. The former rule compared against
  the second guard read, which Phase 2 already makes, and discarded correctly ordered runs.
- **next-steps and focus.** Both suites passed strict verification at `bbbdb1f1`. The later structure-gate
  activation in #1061 made their evidence stale, outside this plan's scope.

**Acceptance recordings** (structure gate active, codex-cli 0.163.0 / gpt-6-sol / medium):

- merge-gate: round `mxwipaq1-ee4be1ff-8edf-4317-9b3a-01add4146478`, generation
  `eccd4de2-973c-4360-93e7-21bca69075ca`, 19 scenarios with three runs each. One invalid attempt was
  retried. Process finding: `bot-login-excluded/run-1`.
- iterate: round `mxwipwka-fda08336-adf6-43a7-8d05-73b7cd8dcaf6`, generation
  `81b6714d-dc0b-44be-870c-8df358fca936`, 8 scenarios with three runs each. No process findings.
- Infrastructure retries: 0.

**Test results** (on `51f233e1`):

- `node --test test/merge-gate-handoff.test.mjs test/merge-gate-handoff-contract.test.mjs test/eval-run-policy.test.mjs`: 50/50 passed.
- `node build.mjs`: passed. Both helper scripts ship in `dist/claude`, `dist/codex` and `dist/portable`.
- `node evals/eval.mjs merge-gate verify --mode strict` and `node evals/eval.mjs iterate verify --mode strict`: exit 0, no evidence debt, no integrity blockers.
- `pnpm eval all verify --mode report`: exit 0, no integrity blockers.
- Scenario sets: 19 merge-gate and 8 iterate scenarios in registry, `scenarios/`, `fixtures/` and `results/`. No removed name remains in `src`, `evals` or `test` outside the host-driver freeze comments.
- Documentation: the ADR status note of December 20, 2026 is present, and none of the retired five-run phrases remain.
- CI on the #1061 head: all nine checks passed, including `Format, test and build`.
