# Switch to one portable build

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Approval view

- **Intent:** the repository builds, tests, releases and locally installs only the portable build. The native Claude Code and Codex builds and the protected macOS validation are removed in one pull request into `develop`. Basis: work package 1 of the approved concept `docs/concept/2026-12-26-remove-the-native-builds.md`.
- **Non-goals:** dropping Claude Code or Codex support, removing built-in subagents, qualifying Fast for Codex (issue #1090), new eval recordings, changes to model tiers or T3 delegation, a fallback build.
- **Decision, worker limits:** the frontmatter for tools, color and sandbox mode is removed. Each worker contract states its limits in its text; tests check them against one roster.
- **Decision, local install:** a local copy carries a marker file that names its own location. The default DALO install recognizes it only at that location and can then replace the copy. The local commands still replace any content of that directory unchecked.
- **Decision, long checks (all users):** the portable build becomes qualified in Claude Code outside T3 Code by maintainer decision, without a prior test run.
- **Decision, old records:** stored native pilot records stay readable and can be completed; new native ones are refused. A planned-build record that requests protected validation is refused with a named error.
- **Decision, evals:** `build-context` requires one portable lifecycle lane each for Claude Code and Codex, without Fast, instead of the native lanes. Planned-build delegation stays disabled.
- **Decision, ADRs:** one new ADR covers the single build and the removed protected lane. The removed tests, cases and assertions are recorded as an owner exception in the test and release policy.
- **Release:** the change is a non-breaking feature; the changelog names the removed builds and the changed long checks.
- **Risks:** a very large diff; loosened validation rules in the planned-build helper; wrong edits where "native" means the harness itself; stale eval evidence, which stays visible debt.
- **Precondition:** the running measurement for issue #1086 installs the native Claude build. Implementation starts only after its runs are finished or its plan is rewritten for the portable build.

## Requirement

Work package 1 "Switch to one portable build" of the concept `docs/concept/2026-12-26-remove-the-native-builds.md`, approved by the user on 2026-12-26: remove the native Claude Code and Codex builds and the protected macOS validation, and make the portable build the only one for build, tests, release and local installation, in one delivery into `develop`.

**Why Feature:** the change removes shipped operations, changes what the local install commands do, and changes long-check behavior for users of Claude Code outside T3 Code. A refactoring would promise unchanged behavior.

**Verified code context** (base `8031a2bc`, `origin/develop`; line numbers are hints, symbols decide):

- `build.mjs` renders three targets in several loops. The native ones produce sidecars, Fast and tier variants and `native-agent-inventory.json`.
- The release workflow packs all of `dist/`, so the archive becomes portable-only without a change to the packing step. Delivery already publishes only the portable skill.
- `src/scripts/build-run-core.mjs` is the only shipped consumer of the two protected-validation modules. No helper in them is used elsewhere.
- Pilot records store an installation kind. The enum belongs to the pilot protocol, whose digest binds open generations. New records enter through `startWorkflow` and `startGateObservation` only.
- `long-check-host-qualification.json` holds five rows, three of them native. Claude Code outside T3 Code has only a native row.
- `evals/build-context/results` does not exist: there is no recorded evidence to migrate for that suite.
- The required status checks for `develop` are `Format, test and build` and `Shellcheck`.
- No requirement in `docs/system/specs/` becomes wrong, so the plan carries no requirement deltas.

## Outcome checkpoint

**Primary source:** concept `docs/concept/2026-12-26-remove-the-native-builds.md`, work package 1, in `sebastian-software/effective-flow`, planned against `origin/develop` at `8031a2bc`.
**Original outcome:** one portable build for build, tests, release and local installation, with Claude Code, Codex and T3 Code still supported and ordinary planned-build validation unchanged.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Fresh baseline: one delivery, readers removed before the files they use.
**Continuation decision:** None.

## Architecture decisions

- **The portable output keeps its path `dist/portable/effective-flow/`.** Release, delivery, evals and smoke tests already use it.
- **Provider values stay for both harnesses.** `AGENT_PROFILE_MAPPINGS`, `MODEL_TIER_MAPPINGS`, `PANEL_MODEL_ALLOWLIST` and `T3_MODEL_PINS` keep their Claude and Codex entries, because the portable text and the model selection contract carry both.
- **`{{BUILD_TARGET}}` stays for one reader.** `src/shared/focus-session-contract.md` is bound to an accepted host test by `test/fixtures/focus-digests.sha256`; any change to that source requires a new acceptance or switches the feature off. The file therefore stays byte-identical and the placeholder always renders `portable`. All other readers state the portable case directly, and the build rejects the placeholder anywhere else.
- **Only the portable target exists in helpers.** The model selection contract keeps its `target` field with `portable` as the only valid value. The `native` input is removed, together with its description in `src/shared/model-selection.md`. `INSTALL_KINDS` of the long-check helper shrinks to `portable`, so the build rejects a native row.
- **The pilot protocol stays byte-identical.** Its enum still lists `native`, and the policy row in `execution-profiles.md` keeps its wording. The two admission points refuse a native kind with the existing code `INVALID_PAYLOAD`, which does not suspend a generation. Readers, completion and removal keep accepting native records.
- **Protected validation is refused by name.** `create`, stored requests and stored receipts that carry `remoteValidation` fail with a dedicated error code and a message that the protected remote validation is no longer supported. The check runs before the closed-schema check, which would only report an unknown field.
- **Worker limits live in the contract text.** The `claude:` and `codex:` frontmatter blocks go, and the build rejects a leftover one. Before removal, every worker text is compared with its old tool list and sandbox mode: a worker without write rights must say that it changes no files and runs no command that writes. It never says "runs no commands", because Codex reads files through the shell. `code-validator` gets its own sentence: it edits no files itself, but its checks may produce files. Where the two harnesses differ today, the text follows what the worker's task needs: reviewers are read-only, `code-documenter` writes documentation.
- **One roster for the tests.** `test/support/worker-capabilities.mjs` lists for each worker whether it edits files and whether it may run writing commands, resolved for both harnesses as above. Tests that derived these rights from frontmatter use it, and one test requires it to match the files in `src/agents/` exactly.
- **The local ownership proof sits inside the copy.** Copy mode places a regular marker file with a format version and the absolute path of the skill directory into the copy. The proof counts only when the recorded path equals the directory's own path, so a copy taken elsewhere proves nothing. A manager that later replaces the directory also removes the marker. Edits a user makes inside the installer's own copy are lost on replacement, as today. Link mode needs none: the link points into this checkout's `dist/`.
- **Copies are swapped in complete.** The copy and its marker are built in a sibling directory and then renamed into place, so an interruption never leaves a portable copy without its marker.
- **A linked ownership manifest is refused everywhere.** Today only the check for the skill directory refuses it; the sidecar cleanup follows the link. Both cleanup paths now warn, delete nothing and do not fall back to the historical names.
- **The lifecycle lane replaces the native lane.** It is a new auxiliary record kind in the existing verifier. It reuses the checks for question, reply, resume, single finalization, original runner, chronology and isolation, and drops everything about Fast, sidecars and native identity.
- **One new ADR, not four.** `docs/adr/one-portable-build.md` records the single build and the removed protected lane, and carries the rules for Fast on the portable build forward. The long-check decision goes into `top-level-gate-runs.md` and the test removal into `pragmatic-test-release-policy.md`, the owners of those rules.
- **Two kinds of commits.** Behavior changes come first and remove every reader; the then unused files are deleted in a separate commit. Each commit builds, and the review can follow the behavior.

## Affected files

| File                                                                                                                                                                                                                                                                     | Description                                                                                                                                                |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build.mjs`, `build-lib.mjs`                                                                                                                                                                                                                                             | Render and guard only the portable target; remove sidecars, variants, inventories and native-only guards; limit `{{BUILD_TARGET}}` to its one bound reader |
| `src/agents/*.md`                                                                                                                                                                                                                                                        | Remove the `claude:` and `codex:` blocks; add missing limits to the text                                                                                   |
| `src/scripts/model-selection-core.mjs`, `src/shared/model-selection.md`                                                                                                                                                                                                  | Remove native role selection                                                                                                                               |
| `src/scripts/pilot-measurement-core.mjs`                                                                                                                                                                                                                                 | Refuse new native workflow runs and observations                                                                                                           |
| `src/scripts/long-check-host-qualification.json`, `src/scripts/effective-flow-state-command-run-core.mjs`                                                                                                                                                                | Remove native rows, add the portable Claude Code row, narrow the installation kind                                                                         |
| `src/scripts/build-run-core.mjs`, `src/scripts/build-run.mjs`                                                                                                                                                                                                            | Remove the three remote validation operations and their receipt parts; refuse old requests by name                                                         |
| `src/scripts/protected-validation-core.mjs`, `src/scripts/protected-validation-protocol.mjs`, `src/shared/protected-validation.md`                                                                                                                                       | Delete                                                                                                                                                     |
| `src/shared/build-delegated-run.md`, `src/shared/build-run-contract.md`, `src/shared/validation-environment-continuation.md`                                                                                                                                             | Remove protected validation text and both load pointers                                                                                                    |
| `src/shared/execution-profiles.md`, `setup-execution-profiles.md`, `pilot-measurement.md`, `pilot-measurement-workflow.md`, `top-level-gate-run.md`, `config-migration.md`, `subagent-progress.md`, `t3-delegation-transport.md`, `model-tiers.md`, `src/tools/setup.md` | Describe only the portable installation; keep the protocol-bound row                                                                                       |
| `local-common.sh`, `install-skill.sh`, `local-link.sh`                                                                                                                                                                                                                   | Install the portable build, clean old sidecars, write and recognize the marker                                                                             |
| `scripts/protected-*.mjs` (six files), `scripts/native-agent-inventory.mjs`, `scripts/compare-native-agent-baseline.mjs`                                                                                                                                                 | Delete                                                                                                                                                     |
| `scripts/distribution-smoke.mjs`, `scripts/stage-delivery.mjs`, `scripts/workflow-contract-tests.mjs`, `scripts/shard-weights.json`                                                                                                                                      | Check only the portable layout; remove entries for deleted files                                                                                           |
| `.github/workflows/protected-macos-validation.yml`, `.github/workflows/ci.yml`                                                                                                                                                                                           | Delete the workflow; remove `actions: read` and its comment from CI                                                                                        |
| `evals/build-context/**`, `evals/_scaffold/run-policy.mjs`                                                                                                                                                                                                               | Remove native lanes, protected host and provisional release; add the portable lifecycle lane                                                               |
| `test/support/native-profile-config.mjs`                                                                                                                                                                                                                                 | Rename to `profile-config.mjs`; it parses the mappings that stay, and seven remaining tests import it                                                      |
| `test/**`                                                                                                                                                                                                                                                                | Delete tests of removed parts, adapt the rest, add the new cases (see Approach)                                                                            |
| `docs/adr/one-portable-build.md`                                                                                                                                                                                                                                         | New ADR                                                                                                                                                    |
| `docs/adr/native-execution-profile-representation.md`, `per-spawn-model-tiers.md`, `risk-aware-model-tiering-pilot-policy.md`, `t3-delegate-task-transport.md`, `top-level-gate-runs.md`, `same-worker-correction.md`, `pragmatic-test-release-policy.md`                | Mark as superseded or amend                                                                                                                                |
| `docs/system/index.md`, `docs/system/architecture.md`                                                                                                                                                                                                                    | One build, new ADR entry                                                                                                                                   |
| `AGENTS.md`, `README.md.src`, `README.md`, `docs/developer-guide/*.md`, `docs/user-guide/*.md`, `evals/build-context/README.md`                                                                                                                                          | Describe the portable build only; remove protected validation                                                                                              |
| `docs/plan/2026-10-20-small-parent-context-orchestration.md`, `docs/plan/2026-09-21-field-pilot-review-and-adoption-decision.md`, `docs/plan/2026-11-27-issue-837-run-issue-buddy-phase-4-through-flat-t3-planning-leaves.md`                                            | Replace native lanes, native code targets and the native baseline criterion                                                                                |

## Implementation details

### Approach

1. **Check the preconditions.**
   - The measurement for issue #1086 is finished, or its plan is rewritten for the portable build and measured after this delivery. No measurement run spans the switch.
   - The user confirms that no protected validation run is open. The pilot's open generation needs no action.
   - Rebase on the current `origin/develop` and repeat the searches from the validation plan, because parallel work may have added new readers.
2. **Remove the protected macOS validation.** Do the points on the planned-build helper, the shared text and the eval host first, then delete the unused files.
   - Delete the shared fragment, both shipped helpers, the six repository scripts, the workflow and these tests: `protected-macos-workflow`, `protected-validation`, `protected-validation-host`, `protected-validation-operator`, `protected-validation-runner`, `build-run-protected-validation`, `build-context-provisional-host`, `build-context-provisional-release`.
   - Remove the helper entries from `RUNTIME_SCRIPT_FILES`, `scripts/distribution-smoke.mjs`, `test/execution-profile-contract.test.mjs`, the shard weights and the contract-test mapping.
   - In the planned-build helper, remove the three `validation-*` operations, the remote functions, the optional receipt fields and the error mapping for them. Keep `LIMITABLE_GATES`, `PREREQUISITE`, the disclosure of limited evidence and the recovery through `completionBasis` and `currentPlan`.
   - Add the named refusal for `remoteValidation` in `create`, stored requests and stored receipts, with one test each.
   - Remove the protected parts of the tests `build-run`, `build-run-evidence-completion`, `validation-environment-fallback-contract` and `build-validation-budget-contract`. Every other assertion in them stays as it is.
   - Remove the protected host and the provisional release from `evals/build-context` in this step, because its coordinator imports them.
   - Remove `actions: read` from `ci.yml`. The release workflow keeps its own permission.
3. **Move worker limits into the contracts.**
   - Create the roster from the current frontmatter first, so it records today's rights and each resolved difference between the harnesses.
   - Add missing limit sentences, then remove the `claude:` and `codex:` blocks and add the build check against a leftover block.
   - Switch the tests `worker-git-history-contract`, `worker-edit-path-contract`, `delegation-mandate-contract`, `execution-profile-rendering`, `subagent-progress-contract` and `workflow-contracts` to the roster or to the contract text. The rule that no worker delegates stays covered through the leaf contract in every built worker.
4. **Reduce the build to one target.**
   - Remove the native constants, render branches, inventories, inventory parsers, sidecar parsers and Codex variants from `build.mjs` and `build-lib.mjs`.
   - Keep the portable guards: worker references, provider names, Fast tier lines, foreign tool parameters, tier lines in worker bodies and the version stamp. Keep the check of the pilot's Quality mapping.
   - Rewrite all readers of `{{BUILD_TARGET}}` except `focus-session-contract.md` and add the build check against other uses.
   - Compare the seven digests in `test/fixtures/focus-digests.sha256` after every change to shared text. The four sources must match. If a built focus file changes through an included fragment, first try to avoid it; otherwise document the difference as nonbehavioral on the focus host acceptance page and update the digest file, as the guard allows.
   - Adjust `contextBudget` values to the measured line counts of the build report.
   - Delete `scripts/native-agent-inventory.mjs`, `scripts/compare-native-agent-baseline.mjs` and the tests `native-agent-inventory`, `native-sidecar-config`, `compare-native-agent-baseline` and `codex-native-profiles`. Before deleting each test file, move any assertion that also protects portable output into the matching portable test. Rename `test/support/native-profile-config.mjs` and update its importers and shard weight.
   - Reduce tests that loop over three targets to the portable one without dropping their assertions.
5. **Adjust the shipped helpers and texts.**
   - Model selection: remove the `native` input, the generated role names and the related messages.
   - Pilot: refuse a native kind at the two admission points. Move general pilot test cases to `portable`. One fixture helper writes valid stored native records: an open run, an open packet, a native Fast packet and an open observation. The shipped helper gets no test bypass. Add tests that a stored native run can still be read, completed, listed and removed, and that the protocol digest is unchanged.
   - Long checks: remove the three native rows and add the row for host `claude-code`, family `claude`, kind `portable` with outcome `qualified`. Write the dated section in `top-level-gate-runs.md` in the same step, because the build resolves the reference to it; the section also amends decision 11 there, which refers to the native row. The entry names the released version current at that time.
   - Rewrite the passages listed under "Affected files". Leave every "native" that means the harness's own subagents, a harness without T3 Code, or its session history.
6. **Switch the local installation.**
   - Both local commands check that the built portable skill is complete before they replace anything, then install it for Claude Code and for Codex as a copy or a link.
   - Copy mode builds the copy with its marker beside the target and renames it into place. The build output never contains the marker.
   - Both modes remove old sidecars: the files named in a valid ownership manifest, or without a manifest only the fixed historical names. Files the user created stay. A manifest that is a link is refused with a warning in both cleanup paths.
   - The DALO path accepts three proofs for a slot: a link into this checkout's `dist/`, the old native manifest together with a native directory, or a marker with the matching path in a directory whose `SKILL.md` names `effective-flow`. Everything else stays untouched, including a copy placed by another manager.
   - Rewrite the report texts and the script comments.
7. **Rework the `build-context` suite.**
   - Delete the native registration probe and the native worker parser. Remove their entries from the instrument list.
   - Keep the files whose "native" means the Codex sandbox or the harness's own transcripts.
   - Remove native targets from the coordinator, transcript and evidence modules.
   - Add the lifecycle record kind and require exactly one valid record each for Claude Code and Codex. Strict verification fails while they are missing; report mode shows them as debt.
   - Rewrite the affected cases in `build-context-eval` and `build-context-evidence-contract` for the lane, and delete the cases that only test native registration.
   - Do not record any run and do not enable the delegation.
8. **Update distribution checks.** The smoke suite accepts only `portable/` in the build output and the archive, and fails when a native directory, sidecar or inventory appears. The checks of the portable layout, runtime helpers, licenses and version stay.
9. **Update the documentation.**
   - Write the new ADR and mark the native representation ADR as superseded by it.
   - Add dated notes to the affected ADRs. The policy note names every deleted test file and, for each remaining test file, the removed cases or assertions and the removed part they protected. It records the owner decision and extends the sentence that otherwise forbids test removal.
   - Update the system state, `AGENTS.md`, the guides, the README source and the eval README. Regenerate `README.md` with the project's README tooling.
   - Correct the three open plans. Leave archived plans, old concepts, reviews and changelog entries unchanged.
10. **Validate once at the end** in CI order, then deliver one pull request into `develop`. Its title uses the type `feat` without a breaking marker. The pull request body and the squash commit body name the removed builds, the removed validation and the changed long checks.

### Edge cases

- **Interrupted local install:** the completeness check and the staged copy come before the first deletion. A repeated run removes a leftover staging directory and finishes the installation.
- **Incomplete build output or failed copy:** the command stops and the previous installation stays untouched.
- **Old link into `dist/claude` or `dist/codex`:** the link is dangling after a rebuild. Both the local commands and the DALO path still replace it.
- **Copy replaced by another manager:** the marker is gone with the old directory, so the DALO path leaves the new content alone.
- **Marker is a link, a directory, unreadable, or names another path:** it proves nothing, and the slot stays untouched.
- **Link install over an earlier copy:** the copy is removed together with its marker.
- **Native sidecars whose DALO target did not link:** they stay, as today.
- **Open pilot generation with native entries:** it stays usable; no suspension and no new protocol version.
- **Planned-build run stopped before the change:** a record without `remoteValidation` resumes as before. A record with it stops with the named refusal.
- **Run admitted only by a host file of the protected validation:** it cannot be detected afterwards. The precondition in step 1 covers it.
- **Old installation without the new Claude Code row:** its helper and table are installed together, so versions never mix within one installation.

## Acceptance criteria

- [ ] `node build.mjs` succeeds and `dist/` contains only `portable/`; the distribution suite fails when a native directory, sidecar or inventory is added.
- [ ] The release archive layout check and the delivery layout check accept exactly the portable skill.
- [ ] The search from the validation plan finds references to native builds or protected validation only in the exceptions listed there.
- [ ] Every worker file has no `claude:` or `codex:` block, the build rejects a leftover one, and a test proves for each worker without write rights that its text states the limit.
- [ ] `create`, a stored request and a stored receipt with `remoteValidation` are each refused with the dedicated error code.
- [ ] The remaining tests for planned-build validation, limited evidence and completion recovery pass, and their expectations are unchanged in the diff.
- [ ] New native workflow runs and gate observations are refused, stored native records can be read and completed, and the pilot protocol digest equals the one on the base.
- [ ] The long-check table has no native row, and the eligibility call returns `eligible` for an interactive top-level run in Claude Code outside T3 Code with a portable installation.
- [ ] Tests for the install scripts prove, for copy and link: installation for both harnesses, removal of recorded and historical sidecars, preserved user files, the switch from a local copy back to DALO, an untouched copy of another manager, a refused marker from another path, a refused linked manifest in both cleanup paths, and an untouched previous installation after an incomplete build or a failed copy.
- [ ] Strict verification of `build-context` requires one portable lifecycle record each for Claude Code and Codex and no native record; planned-build delegation is still disabled.
- [ ] The new ADR exists, the affected ADRs, system state, guides, README and the three open plans match the change, and the policy note names every deleted test file, removed case and removed assertion.
- [ ] The four focus sources are unchanged and the focus digest guard passes with both T3 rows still enabled.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in this order on the final candidate, and the pull request's required checks are green.
- [ ] Before the merge, the maintainer installs the candidate locally as a copy and as a link: one session each in Claude Code and Codex shows the expected version and completes one bundled worker, and `./install-skill.sh` returns to the DALO release.
- [ ] Post-merge (maintainer): on the released build, one real run in Claude Code outside T3 Code hands a long check to the top-level session and finishes it; otherwise the entry is fixed or set to unproven.

## Validation plan

- **During the work:** `pnpm test:workflow-contracts <paths>` and the test files next to each changed module.
- **Reference search:** `git grep` over all tracked files for `dist/claude`, `dist/codex`, `native-agent-inventory`, `BUILD_TARGET`, `protected-validation`, `protected-macos`, `remoteValidation`, `validation-await-admission`, `provisional-release`, `sidecar`, `installKind`, `"native"`, `'native'`, `native Claude`, `native Codex`, `native build`, `native target` and `native install`. Allowed hits are:
  - `docs/plan/archive/`, older concepts, reviews, the changelog, this plan and its concept;
  - history notes in ADRs and the policy note;
  - the pilot protocol, its policy row and the readers of native pilot records;
  - the named refusal of `remoteValidation` and its tests;
  - cleanup of old installations in the install scripts and their tests;
  - checks that reject native output, and the installation kind `portable`;
  - checksum files called sidecars, dated evidence documents, and "native" for the harness itself.
- **Manual reading:** every remaining "native" in `src/` is read once and must mean the harness, its subagents or its history.
- **Protocol check:** compare the pilot protocol digest of base and candidate.
- **Full suite:** once on the final candidate, through the project runner and in CI order. It may take about an hour under load, so the top-level session runs it.
- **README:** the generated README check of the project.
- **Shell scripts:** Shellcheck runs in CI.
- **Local installation:** the manual check from the acceptance criteria, done only while no measurement uses the installed skill.
- **Eval suites:** `pnpm eval all verify` in report mode shows stale evidence as debt and no integrity error. No recording is made.

## Assumptions and open points

- Nobody installs native builds from the release archive. The documentation calls it a verification artifact, so the change is treated as non-breaking.
- The published pull request #1088 for the measurement plan stays with its own thread. This change does not edit that plan; step 1 only checks its state.
- Test classification comes from reading the sources, not from running them. Further tests that fail only because a native output is missing are adapted under the same rule: portable assertions stay.
- Issue #1090 is independent of this change.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        1 |         2 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

All findings come from an independent check against `origin/develop` and are incorporated.

- **Testability, critical:** a planned edit would have broken the digest binding of the focus contract. The file now stays unchanged and the placeholder stays for it alone.
- **Architecture, important:** "runs no commands" would stop Codex reviewers from reading files. The limit now concerns writing only.
- **Security, important:** a marker without a location could claim copied foreign content. It now records its own path.
- **Error cases, important:** an interrupted copy could remain without a marker. Copies are now swapped in complete.
- **Error cases, important:** the sidecar cleanup follows a linked manifest today. Refusing it is now an explicit change with tests.
- **Testability, important:** a shared test module was listed for deletion although seven remaining tests need it. It is renamed.
- **Testability, important:** pilot tests could no longer create native records. A fixture helper writes them.
- **Scope, important:** the policy exception covered only whole test files. It now covers removed cases and assertions.
- **Testability, note:** the reference search missed common phrasings and legitimate hits. Terms and exceptions are extended.
- **Maintainability, note:** deleting files before their readers would leave commits that do not build. The order is reversed.
- **Maintainability, note:** the long-check row needs its ADR section in the same step. Both are now in step 5.

## Open points

- No open points.

## Build completion

**Result:** The build renders only `dist/portable/`. The native builds, their sidecars and inventories, and the protected macOS validation are removed. Local installs copy or link the portable skill for Claude Code and Codex.

**Implementation details beyond the plan:**

- The refusal code for old planned-build records is `REMOTE_VALIDATION_UNSUPPORTED`.
- The marker file is `.effective-flow-local-copy`; copies are staged in `.effective-flow.staging/`. If the swap for the second harness fails, the first one is rolled back. A verified DALO run removes a leftover staging directory, but keeps it when it holds an earlier installation.
- A manifest that is unreadable or no regular file is refused like a linked one.
- With one build left, the transport reason `no-t3-pins` and the `PROFILE_UNAVAILABLE` code of the model selection helper cannot occur any more and are removed.
- The eval coordinator takes the lane before the launch (`lane: "lifecycle"`). It refuses the Claude Code lane by name, because the transcript adapter cannot recognize that continuation yet. The Codex lane is blocked by encrypted assignments. The suite README lists all blockers; the delegation stays disabled.
- Baseline receipts of the suite could never be verified before; they now use the identity form the verifier needs.

**Validation:** The full suite ran once in CI order on the implementation before the review corrections: format check, 9,369 tests (9,356 passed, 13 skipped, none failed), build and distribution suite. The later corrections were checked with the format check, the build, the distribution suite and 1,644 affected tests (4 skipped, none failed). Shellcheck and the full suite on the final state run in CI.

**Pending, maintainer:**

- Before the merge: install the candidate locally as a copy and as a link, one session each in Claude Code and Codex, then return to the DALO release. `install-skill.sh` uses the fixed DALO source id `effective-flow`. Where another DALO source already provides the skill, return through that source instead.
- Post-merge: on the released build, one real run in Claude Code outside T3 Code hands a long check to the top-level session and finishes it; otherwise the entry is fixed or set to unproven.

## Review findings

**Date:** 2026-12-26
**Reviewer:** Node.js reviewer (four areas), acceptance reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    38 |
| Open / Not implemented |     0 |
