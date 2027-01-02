# Build system

`build.mjs` transforms the Markdown sources under `src/` into one portable skill under
`dist/portable/`, the only build target. This document describes invocation,
placeholder syntax, and build guards, and it is canonical for the **mechanics** of three things
[`AGENTS.md`](../../AGENTS.md) only summarizes: the full placeholder and directive syntax, the
step-by-step procedure for adding a tool or agent, and how each point of the prompt-writing rule
maps onto the build. `AGENTS.md` stays canonical for the three **rules** it owns — renaming an
exposed tool ships a deprecated forwarding alias, every `src/tools/*.md` needs a
per-tool `contextBudget` frontmatter line measured from the build report, and prompt text follows
the prompt-writing rule.

## Invocation

```sh
node build.mjs          # builds the portable skill into dist/ (alias: pnpm build)
pnpm test:preflight     # verifies required capabilities in the test environment
pnpm test:contracts     # checks setup allow rules and subagent progress coverage
pnpm test               # runs the unit test suite (node:test)
pnpm format             # formats with oxfmt (Markdown + JS)
pnpm agent:check        # oxfmt --check, CI mode without write access
pnpm audit:skill-ownership -- <local-skills-directory> # optional, advisory upstream audit
pnpm test:distribution  # build/archive/delivery smoke suite
```

The package manager is **pnpm**; the root `package.json` `packageManager` field is the source of
truth for the pinned version. Node.js 22 or newer is required by both the build and the shipped
runtime helper. Correctness rests on three
complementary layers: the `node:test` suite (`pnpm test`) covers pure transforms and isolated
installer behavior, including `install-skill.sh`'s dispatch and the DALO driver in
`local-common.sh`; the build guards (see "Guards") enforce source and rendered-output
completeness during `node build.mjs`; and `pnpm test:distribution` smoke-tests the built portable
layout, archive, and staged delivery tree. `pnpm test:managers` separately
exercises the documented DALO and Skills CLI consumer paths against externally published
releases of those managers. After every source or installer change, use the same order as CI:
`pnpm agent:check`, `pnpm test`, `node build.mjs`, then `pnpm test:distribution`.

For changes to Claude Code setup allow rules or subagent spawn and progress records, run
`pnpm test:contracts` before the full local suite and fix any failures first. It reuses the
normal test preflight and runs the two contract files in full. Run these commands through the
execution environment the checkout requires, if any. The focused check does not replace
`pnpm test` or change the required CI checks.

### Contract tests for changed workflows

`pnpm test:workflow-contracts` is this repository's targeted selector for rounds that are not a
full-suite point. For mapped tool, worker, shared-fragment, runtime-script, script or
documentation changes, supply the changed repository-relative paths explicitly:

```sh
pnpm test:workflow-contracts src/tools/apply.md src/tools/iterate.md
pnpm test:workflow-contracts --list src/tools/refactor.md
```

Run from the repository root. In T3 environments, pass the same command through the configured
`t3-project exec` runtime. `--list` prints one selected test path per line without running tests;
execution prints the same sorted, deduplicated union and invokes `pnpm test <files>` once, preserving
its capability preflight. Test and preflight exit statuses propagate; spawn errors and signals fail.
Call the selector by its own argv, never as `pnpm test <files>`: an execution environment that
weights admission by argv prefix admits `pnpm test` at full-suite weight and queues it for the
full-suite slot.

The caller chooses the diff scope. Include every relevant staged, unstaged, added and deleted
workflow path. For a rename, pass both the old and new paths; source files need not still exist.
Paths must be canonical repository-relative paths with `/` separators, without whitespace, absolute
prefixes, `.` or `..` segments. Options other than `--list` and standalone `--help` are rejected.
There is no inferred base branch or Git diff lookup.

Unmapped paths are reported on stderr. Mixed input still runs the mapped selection and explicitly
reports partial coverage. When no path is mapped, with or without `--list`, the selector launches
nothing, writes no stdout, exits with status 3 and ends stderr with the fixed marker line:

```text
workflow-contract-tests: no mapped tests; unsupported paths are left to the full-suite point
```

The marker line, not the status, is authoritative, because a passed-through test status can be
any value, 3 included. It means no coverage, never a test failure: the round records the test
surface as not covered and runs only its non-test checks. No input at all is a usage error with
status 1. A missing mapped test file also fails before any execution, including with `--list`.
Unmapped paths are left to the candidate's full-suite point; a successful partial run does not
verify them. This development command retains `test:contracts`, all CI shards and the full
acceptance gate.

The following inventory describes the explicit mapping in `scripts/workflow-contract-tests.mjs`.
It includes direct assertions on source text and rendered workflow text, also those reached by
all-source scans. Merely mentioning a workflow in a fixture or building the entire distribution
without asserting on that workflow is not a mapping reason. Test names below omit `test/` and
`.test.mjs`.

The mapping is grouped. Tool paths under `src/tools/` add the common tool set below; every other
key selects only its listed files. Two group scan sets are spelled into the keys of their group,
not added by path prefix: shared-fragment keys list the shared-scan set and runtime-script keys
list the script-scan set. Runtime-script keys add only the tests that import that module or run
its CLI by its repository path; behavior reached only through another module's import is left to
the full-suite point, because the transitive importer closure of a core approaches the whole
suite. One exception: a provider layer that only its facade core imports
(`remote-tracker-{github,forgejo}-core.mjs` under `remote-tracker-core.mjs`) also selects the facade
tests that drive that provider; layers with importers outside the facade, such as
`remote-tracker-shared-core.mjs`, keep the importer rule. A shared-fragment key eagerly included in a
worker body adds `execution-profile-rendering`. Documentation keys add only tests that read that document as repository content.

| Selected for all mapped tool paths | Direct assertion rationale                                                                                                                       |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `automation-emission-guard`        | Scans all tool bodies for forbidden Automation control-line emission.                                                                            |
| `build-lib`                        | Checks retired-goal rendering, runtime removal and retired-brand rules over tool sources; also pins iterate handoff and refactor report prose.   |
| `candidate-validation-contract`    | Checks the candidate-validation pointer sites, the fixed deferral text and the pull-request delivery senders across all tools.                   |
| `concept-run-rules-contract`       | Scans every Markdown file under `src/` for an include of the concept-run rules, and every runtime script for an import of the observer approval. |
| `context-budget`                   | Requires valid budget frontmatter on every tool and checks rendered budgets.                                                                     |
| `delegation-mandate-contract`      | Reconciles eager delegation and judgment include sets across all tools.                                                                          |
| `effective-flow-mechanics`         | Derives branch/report producer enums from every tool's includes.                                                                                 |
| `execution-profile-contract`       | Scans every tool for forbidden opt-in keys and Fast tokens outside adopted phases.                                                               |
| `generated-memory-state-contract`  | Scans generated text for unresolved eager includes; additionally checks iterate/apply-review lock and run-ID prose.                              |
| `helper-call-shape-contract`       | Checks literal helper calls and owning includes in every source.                                                                                 |
| `issue-assessment-contract`        | Keeps issue assessment rubric definitions under their owning fragment.                                                                           |
| `issue-buddy-contract`             | Rejects the Issue Buddy decision-matrix loader in all other sources.                                                                             |
| `memory-state-contract`            | Scans tool bodies for memory-operation coverage and valid operations.                                                                            |
| `model-tiers-contract`             | Scans spawn paragraphs and markers in all tool sources; catches iterate spawn-recognition regressions.                                           |
| `plan-review-result-line-contract` | Enforces exclusive ownership of the plan-review result rule.                                                                                     |
| `planning-batch-contract`          | Rejects planning-batch includes outside its declared hosts.                                                                                      |
| `review-depth-contract`            | Reconciles review-depth loaders and rejects the include in other sources.                                                                        |
| `runtime-dir-migration-contract`   | Scans all tool bodies for migration ownership and coverage.                                                                                      |
| `runtime-state-safety-contract`    | Scans every tool for unsafe runtime-state writes.                                                                                                |
| `session-contracts`                | Checks the router's eager session-title checkpoints and their silent-tool partition.                                                             |
| `setup-status-core`                | Checks workflow reachability for skill ownership and shared handoffs.                                                                            |
| `subagent-progress-contract`       | Reconciles every actual spawn marker with its register and progress coverage; also checks iterate/apply-review relays.                           |
| `top-level-gate-run-contract`      | Checks deferral pointer adoption and literal deferral-line ownership.                                                                            |
| `unattended-planning-contract`     | Keeps unattended publication wording under its owning fragment.                                                                                  |
| `workflow-contracts`               | Broad tool contracts and all-tool scans, including apply completion and apply-plan routing.                                                      |
| `worktree-lifecycle-contract`      | Scans all tool sources for lifecycle/record rules; additionally checks iterate worktree behavior.                                                |

| Workflow path under `src/tools/` | Additional selected files and direct assertion rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apply.md`                       | `capacity-refusal-retry-contract`: completion/capacity refusal forwarding; `execution-location-contract`: execution-root routing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `apply-issues.md`                | `backlog-audit-contract`: issue-workflow boundary; `capacity-refusal-retry-contract`: pause and resume forwarding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `apply-review.md`                | `capacity-refusal-retry-contract`: terminal finding refusal and routing; `execution-location-contract`: component execution-root receipts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `autopilot.md`                   | `approved-plan-implementation-contract`, `autopilot-hidden-mode`, `capacity-refusal-retry-contract`, `capture-contract`, `concept-package-planning-contract`, `concept-run-observer-contract`, `scored-decisions-contract`, `system-state-contract`: the intent gates, hidden mode, the capacity wait, issue capture, the package path, the decision sites and the system-state boundary.                                                                                                                                                                                                                                               |
| `build.md`                       | `build-validation-budget-contract`: validation budget and Phase 7 handoff; `capacity-refusal-retry-contract`: pause and resume forwarding; `execution-profile-rendering`: frontmatter profile-token mutation guard; `scored-decisions-contract`: scored-question closure; `structure-gate`: structure-gate wiring over every tool.                                                                                                                                                                                                                                                                                                      |
| `fix.md`                         | `build-validation-budget-contract`, `fix-validation-budget-contract`: validation budgets; `execution-profile-rendering`, `execution-profile-workflow-contract`: profile selection and rendering; `diff-baseline`: baseline pointers; `execution-location-contract`: execution root; `iterate-quick-validation-contract`: verification forwarding; `model-selection`: worker selection; `same-worker-correction-contract`: correction routing; `scored-decisions-contract`: scored decisions.                                                                                                                                            |
| `iterate.md`                     | `build-validation-budget-contract`: no copied build budget; `capacity-refusal-retry-contract`: parsing and validation order; `delegation-envelope`: input delimiters and approved outcomes; `helper-step-contract`: item commit helper ownership; `iterate-concept-decisions-contract`: the load conditions, exits and interactive limits of a change by decision ID; `iterate-quick-validation-contract`: quick-validation admission, dispatch and outcome; `repair-attempt-contract`: repair scope and commit integrity; `validation-environment-fallback-contract`: unsupported-environment handling.                                |
| `merge-gate.md`                  | `build-validation-budget-contract`: validation budget; `capacity-refusal-retry-contract`: capacity handling; `execution-location-contract`: execution root; `merge-gate-eval`: gate load-set assertions; `merge-gate-helper-calls-contract`: helper calls; `merge-gate-report`: report and record cleanup. The common set also covers worktree lifecycle.                                                                                                                                                                                                                                                                               |
| `plan.md`                        | `build-validation-budget-contract`: no copied build budget; `concept-package-planning-contract`: the package envelope, header lines and check call site; `merge-gate-eval`: scored fence outside the gate load set; `new-required-dependency-contract`, `standard-workflow-fit-contract`: pointer sites; `plan-formatting-contract`: plan formatting step; `scored-decisions-contract`: plan-review handoff and scored-question closure.                                                                                                                                                                                                |
| `refactor.md`                    | `build-validation-budget-contract`: no copied build budget; `capacity-refusal-retry-contract`: baseline/post-validation pause and resume; `diff-baseline`: generated baseline pointers; `execution-location-contract`: delivery root; `execution-profile-rendering`: adopted phase rendering and mutation guards; `execution-profile-workflow-contract`: baseline, validation counts and pilot finalization; `iterate-quick-validation-contract`: caller-owned validation forwarding; `refactor-review-lifecycle-contract`: provisional/final review ordering; `scored-decisions-contract`: scored ask and implementing-tool contracts. |
| `review.md`                      | `build-validation-budget-contract`: no copied build budget; `execution-location-contract`: review execution root; `execution-profile-rendering`: progress reachability in the built load set; `full-suite-limits-contract`: full-suite start site; `helper-step-contract`: review report helper steps.                                                                                                                                                                                                                                                                                                                                  |
| `setup.md`                       | `capacity-refusal-retry-contract`: setup capacity forwarding; `setup-allowlist-contract`: allowlist block; `structure-gate`: always-admitted tool and wiring over every tool.                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

Other mapped paths select only their listed files; they do not receive the common tool set.
The shared-scan set holds the files that scan every `src/shared` fragment and assert on each one:

| Shared-scan set                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/workflows/ci.yml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `shard-tests`, `workflow-contracts`: CI detection on this repository's own workflow, Node version and job contracts.                                                                                                                                                                                                                                                                           |
| `automation-emission-guard`, `candidate-validation-contract`, `concept-run-rules-contract`, `delegation-mandate-contract`, `execution-profile-contract`, `full-suite-limits-contract`, `generated-memory-state-contract`, `helper-call-shape-contract`, `issue-assessment-contract`, `issue-buddy-contract`, `memory-state-contract`, `model-tiers-contract`, `plan-review-result-line-contract`, `planning-batch-contract`, `retro-contracts`, `review-depth-contract`, `runtime-dir-migration-contract`, `runtime-state-safety-contract`, `same-worker-correction-contract`, `subagent-progress-contract`, `top-level-gate-run-contract`, `unattended-planning-contract`, `validation-case-order-contract`, `worker-edit-path-contract`, `workflow-contracts`, `worktree-lifecycle-contract` | Source-directory or generated-output scans over every shared fragment: emission, delegation phrasing, Fast tokens, the full-suite bound, unresolved includes, helper-call shape, ownership of rubric, loader, result-line, batch, review-depth, timing and marker sentences, memory and migration coverage, spawn markers, correction routing, progress coverage, owned protocol lines, edit paths, include carriers and worktree lifecycle, and concept-run rule includes. |

The script-scan set holds `concept-run-rules-contract` (who imports the observer approval, over every runtime script), `effective-flow-mechanics` (visibility scan over every runtime module), `execution-profile-contract` (the shipped `RUNTIME_SCRIPT_FILES` list) and `plan-publication` (the `process-runner` layering scan). `requirement-deltas-merge-core.mjs`, which lists no script-scan set, selects `concept-run-rules-contract` by itself, because that test asserts that its source reads no observer approval.

| Path                                                    | Selected files and direct assertion rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`                                             | `build-lib`, `structure-gate`, `workflow-contracts`: stale-brand scan, this repository's own marker in a structure-gate checkout, and the AGENTS.md line assertions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `README.md.src`                                         | `build-lib`: stale-brand scan of the enumerated README source.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `docs/adr/top-level-gate-runs.md`                       | `build-lib`: stale-brand scan of `docs/adr/`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docs/developer-guide/build-system.md`                  | `build-lib`, `focus-contracts`, `session-contracts`, `workflow-contracts`: stale-brand scan and guide assertions on lazy-block registration, title surfaces, durable follow-up and refusal names.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/developer-guide/skill-ownership.json`             | `build-lib`, `retro-contracts`, `setup-status-core`, `workflow-contracts`: ownership manifest parsing and consumer relationships.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `package.json`                                          | `build-source-repository`, `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `test-capabilities`, `workflow-contracts`: repository stamp, test commands and script declarations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `scripts/shard-tests-core.mjs`                          | `await-ci-gate-core`, `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `shard-tests`: importers and the sharded detection fixtures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `scripts/shard-tests.mjs`                               | `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `shard-tests`: the runner's tests and the sharded detection fixtures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `scripts/shard-weights.json`                            | `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `shard-tests`: weight table checks and the sharded detection fixtures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `scripts/test-capabilities.mjs`                         | `candidate-validation-contract`, `conflict-validation`, `setup-status-core`, `shard-tests`, `test-capabilities`: the guard's tests, default discovery and the sharded detection fixtures.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/agents/code-validator.md`                          | `build-lib`, `build-validation-budget-contract`, `capacity-refusal-retry-contract`, `concept-run-rules-contract`, `delegation-mandate-contract`, `execution-profile-rendering`, `full-suite-limits-contract`, `iterate-quick-validation-contract`, `merge-gate-conflict-validation-contract`, `merge-gate-eval`, `top-level-gate-run-contract`, `validation-environment-fallback-contract`, `worker-capabilities`: rendered worker, worker write limits, leaf-worker delegation, validation and gate contracts, concept-run rule includes. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/agents/test-writer.md`                             | `build-lib`, `build-validation-budget-contract`, `concept-run-rules-contract`, `delegation-mandate-contract`, `execution-profile-rendering`, `full-suite-limits-contract`, `top-level-gate-run-contract`, `validation-environment-fallback-contract`, `worker-capabilities`: rendered worker, worker write limits, leaf-worker delegation and validation contracts, concept-run rule includes. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/build-run-core.mjs`                        | Script-scan set plus `build-context-basis`, `build-context-evidence-contract`, `build-run`, `build-run-archive-retention`, `build-run-evidence-completion`, `build-run-handback-ownership`, `build-run-harness-branch`, `candidate-validation-contract`, `effective-flow-state-git`, `model-tiers-contract`, `validation-environment-fallback-contract`: importers, receipt outcomes and candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/scripts/autopilot.mjs`                             | Script-scan set plus `autopilot-core`: the CLI of the ledger helper.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/scripts/autopilot-core.mjs`                        | Script-scan set plus `approved-plan-implementation-contract`, `autopilot-core`, `autopilot-delivery-base`, `command-run-state`, `concept-decisions-core`, `concept-run-core`, `issue-buddy`, `overview-core`, `planning-claim`, `remote-tracker`, `scored-decisions-contract`, `concept-integration-core`: importers, the eligibility proof through `run-check` and the gate and site contracts; the integration branch helper imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/claude-settings-core.mjs`                  | Script-scan set plus `effective-flow-state-git`, `effective-flow-state-harness`, `merge-gate-run-record`, `overview-contracts`, `remote-tracker`, `setup-allowlist-contract`, `setup-status-core`, `structure-gate`: importers of the allowlist rule tables. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/scripts/concept-decisions.mjs`                     | Script-scan set plus `concept-decisions-core`: the decision helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/scripts/concept-decisions-core.mjs`                | Script-scan set plus `autopilot-core`, `concept-decisions-core`, `concept-delivery-core`, `concept-integration-core`, `concept-run-core`, `concept-run-end-to-end`, `iterate-concept-decisions-contract`: the importers of the helper, its tests, the end-to-end run and the calls the `iterate` prose makes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/concept-delivery.mjs`                      | Script-scan set plus `concept-delivery-core`: the delivery helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/concept-delivery-core.mjs`                 | Script-scan set plus `concept-delivery-core`, `plan-approval-core`, `requirement-deltas`, `requirement-deltas-core`, `concept-integration-core`, `iterate-concept-decisions-contract`: the helper and the merge and approval checks that import it; the integration branch helper imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/concept-facts.mjs`                         | Script-scan set plus `concept-facts-core`: the read-only helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/scripts/concept-facts-core.mjs`                    | Script-scan set plus `concept-facts-core`: the parse, checks, resolution and operations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/scripts/concept-independence-core.mjs`             | Script-scan set plus `concept-independence-core`, `concept-run-core`, `concept-run-parallel`: the comparison's tests and the run record that imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/scripts/concept-integration.mjs`                   | Script-scan set plus `concept-integration-core`, `concept-integration-parallel`: the integration branch helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/scripts/concept-integration-core.mjs`              | Script-scan set plus `concept-integration-core`, `concept-integration-parallel`, `concept-run-end-to-end`, `concept-run-observer-contract`: the helper's tests, the end-to-end run and the calls the observer prose makes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/concept-run-approval.mjs`                  | Script-scan set plus `concept-run-approval-core`: the observer approval helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/scripts/concept-run-approval-core.mjs`             | Script-scan set plus `autopilot-core`, `concept-delivery-core`, `concept-package-planning-contract`, `concept-run-approval-core`, `concept-run-core`, `concept-integration-core`: the intent gate of a concept run, the delivery helper, the approval helper, the run record and the verdicts of the concept check; the integration branch helper imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/concept-run.mjs`                           | Script-scan set plus `concept-run-core`, `concept-run-parallel`: the run record helper's tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/concept-run-core.mjs`                      | Script-scan set plus `autopilot-core`, `command-run-state`, `concept-run-core`, `concept-run-observer-contract`, `concept-integration-core`, `concept-integration-parallel`, `concept-run-end-to-end`, `concept-run-parallel`: the ledger side of a dispatch, the eligibility proof of a concept-run thread and the run record's tests; the integration branch helper and the observer prose depend on it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/config-resolve-core.mjs`                   | Script-scan set plus `backlog-audit-core`, `capacity-wait`, `config-resolve`, `conflict-validation`, `effective-flow-mechanics-git`, `effective-flow-state-harness`, `runtime-state-safety-contract`, `setup-status-core`, `structure-gate`, `tool-name-suggest`, `workflow-contracts`: importers and the resolver source assertion. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/scripts/config-resolve.mjs`                        | Script-scan set plus `candidate-validation-contract`, `config-resolve`, `merge-gate-eval`, `merge-gate-eval-merge-origin`, `workflow-contracts`: the CLI and its operations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/conflict-validation.mjs`                   | Script-scan set plus `candidate-validation-contract`, `conflict-validation`, `merge-gate-eval`, `merge-gate-eval-merge-origin`, `merge-gate-eval-repair`: the CLI and its inputs.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/scripts/conflict-validation-core.mjs`              | Script-scan set plus `autopilot-delivery-base`, `build-validation-budget-contract`, `candidate-validation-contract`, `conflict-validation`, `effective-flow-state-harness`, `full-suite-limits-contract`, `merge-gate-conflict-validation-contract`, `merge-gate-eval`, `setup-status-core`, `workflow-contracts`: importers and CI detection assertions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/scripts/delivery-selection-core.mjs`               | Script-scan set plus `delivery-selection`, `delivery-selection-git`, `effective-flow-state-ledger`, `effective-flow-state-resume`, `plan-publication-git`, `workflow-contracts`: importers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/scripts/effective-flow-state.mjs`                  | Script-scan set plus `command-run-state`, `effective-flow-state`, `effective-flow-state-commit`, `effective-flow-state-git`, `effective-flow-state-ledger`, `effective-flow-state-memory`, `effective-flow-state-presence`, `effective-flow-state-review`, `effective-flow-state-worktree`, `merge-gate-eval`, `merge-gate-run-record`, `planning-claim`: tests that run the CLI by its repository path; shown helper calls in fixtures are no reason.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/scripts/effective-flow-state-command-run-core.mjs` | Script-scan set plus `command-run-state`, `top-level-gate-run-contract`: the command-run operations and the eligibility line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/effective-flow-state-core.mjs`             | Script-scan set plus `build-run-handback-ownership`, `command-run-state`, `effective-flow-state`, `effective-flow-state-commit`, `effective-flow-state-git`, `effective-flow-state-harness`, `effective-flow-state-ledger`, `effective-flow-state-memory`, `effective-flow-state-pr-wake`, `effective-flow-state-presence`, `effective-flow-state-resume`, `effective-flow-state-review`, `effective-flow-state-worktree`, `memory-state-contract`, `merge-gate-report`, `merge-gate-run-record`, `overview-core`, `planning-claim`, `setup-allowlist-contract`, `top-level-gate-run-contract`, `worktree-lifecycle-contract`: importers of the operation table and executor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/effective-flow-state-worktree-core.mjs`    | Script-scan set plus `build-run-handback-ownership`, `delivery-selection`, `effective-flow-state-git`, `effective-flow-state-resume`, `effective-flow-state-worktree`, `worktree-lifecycle-contract`, `concept-integration-core`, `iterate-concept-decisions-contract`: importers; the integration branch helper imports it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/issue-buddy-core.mjs`                      | Script-scan set plus `backlog-audit-contract`, `issue-buddy`, `issue-buddy-contract`, `issue-buddy-git`, `issue-buddy-pass`: importers; `planning-check-core`: the planning-check operations.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/pilot-measurement-core.mjs`                | Script-scan set plus `cleanup-pilot-reservations`, `execution-profile-workflow-contract`, `pilot-measurement`, `pilot-measurement-adoption`, `pilot-measurement-contract`, `pilot-measurement-git`, `pilot-measurement-orphans`, `pilot-measurement-timing`: importers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/scripts/plan-approval.mjs`                         | Script-scan set plus `flow-upgrade-merge`, `plan-approval`, `requirement-deltas`: importers and CLI callers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/plan-approval-core.mjs`                    | Script-scan set plus `autopilot-core`, `concept-run-approval-core`, `concept-run-core`, `flow-upgrade-candidate`, `flow-upgrade-cli`, `flow-upgrade-hidden`, `flow-upgrade-merge`, `flow-upgrade-resume`, `foundation-acceptance`, `foundation-core`, `issue-plan-core`, `issue-state-sync`, `plan-approval`, `plan-approval-core`, `plan-overlap-core`, `plan-publication-git`, `requirement-deltas`, `requirement-deltas-core`, `requirement-deltas-hidden-core`: importers of the core.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/plan-lint-core.mjs`                        | Script-scan set plus `build-lib`, `concept-facts-core`, `new-required-dependency-contract`, `plan-lint`, `planning-batch-contract`, `standard-workflow-fit-contract`: importers and the batch-wording source scan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/scripts/plan-publication-core.mjs`                 | Script-scan set plus `concept-independence-core`, `issue-buddy-pass`, `plan-publication-git`, `concept-integration-core`: importers; the integration branch helper imports it; `planning-check-core`: the refusal of `publish`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/process-runner.mjs`                        | Script-scan set plus `autopilot-core`, `autopilot-delivery-base`, `backlog-audit-core`, `build-context-evidence-contract`, `build-run-handback-ownership`, `candidate-validation-contract`, `capability-specs-core`, `capture-core`, `effective-flow-mechanics-git`, `effective-flow-state-commit`, `effective-flow-state-git`, `effective-flow-state-review`, `effective-flow-state-worktree`, `flow-upgrade-candidate`, `flow-upgrade-hidden`, `flow-upgrade-merge`, `flow-upgrade-record`, `flow-upgrade-resume`, `flow-upgrade-tracker`, `foundation-acceptance`, `foundation-core`, `issue-buddy`, `issue-buddy-flat-planning`, `issue-buddy-git`, `issue-plan-core`, `issue-state-sync`, `merge-gate-handoff`, `overview-core`, `plan-approval`, `plan-approval-core`, `plan-lint`, `plan-overlap-core`, `plan-publication-git`, `pr-delivery-git-core`, `process-runner`, `remote-tracker`, `remote-tracker-input-file`, `remote-tracker-operations-reference`, `repair-attempt-core`, `requirement-deltas`, `requirement-deltas-core`, `requirement-deltas-forge-squash-gitea`, `requirement-deltas-hidden-core`, `runtime-state-guard`, `structure-gate`, `system-state-core`, `triage-core`, `verification-evidence`, `workflow-contracts`: importers of the shared runner. |
| `src/scripts/planning-check-core.mjs`                   | Script-scan set plus `issue-buddy-pass`, `plan-publication-git`, `planning-check-core`: importers and the entry `publish` requires.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/scripts/remote-tracker-core.mjs`                   | Script-scan set plus `backlog-audit-core`, `capture-core`, `effective-flow-state-harness`, `eval-fixture-fidelity`, `iterate-eval`, `merge-gate-eval`, `merge-gate-helper-calls-contract`, `outcome-continuation-exercise`, `overview-contracts`, `plan-publication-git`, `remote-tracker`, `remote-tracker-argv`, `remote-tracker-draft-classify`, `remote-tracker-foreign-reads`, `remote-tracker-operations-reference`, `remote-tracker-polling-cli`, `remote-tracker-snapshots`, `triage-core`, `workflow-contracts`: importers and core source assertions. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/scripts/remote-tracker-forgejo-core.mjs`           | Script-scan set plus `remote-tracker`, `remote-tracker-draft-classify`, `remote-tracker-foreign-reads`, `remote-tracker-operations-reference`, `remote-tracker-polling-cli`, `remote-tracker-snapshots`: facade tests that drive this provider through `remote-tracker-core.mjs`; its only direct importer, `plan-publication`, is already in the set. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/scripts/remote-tracker-github-core.mjs`            | Script-scan set plus `plan-publication-git`: importer; `remote-tracker`, `remote-tracker-draft-classify`, `remote-tracker-foreign-reads`, `remote-tracker-operations-reference`, `remote-tracker-polling-cli`, `remote-tracker-snapshots`: facade tests that drive this provider through `remote-tracker-core.mjs`. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/remote-tracker-shared-core.mjs`            | Script-scan set plus `autopilot-appendix-core`, `next-steps-eval`, `plan-publication-git`, `remote-tracker`: importers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/scripts/setup-status-core.mjs`                     | Script-scan set plus `build-lib`, `setup-status-core`: importers. Also `candidate-validation-contract`: candidate validation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/autopilot-blockers.md`                      | Shared-scan set plus `approved-plan-implementation-contract`, `autopilot-hidden-mode`, `concept-package-planning-contract`, `issue-security-stop-contract`, `scored-decisions-contract`: gate stops, hidden mode, blocker records and the ending of a blocked planning run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/autopilot-concept-end.md`                   | Shared-scan set plus `concept-run-observer-contract`: the observer's final check, end and pause.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/autopilot-concept-integration.md`           | Shared-scan set plus `concept-run-observer-contract`: package integration, validation and push.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/shared/autopilot-concept-package.md`               | Shared-scan set plus `concept-package-planning-contract`: the launched thread's planning path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/autopilot-concept-parallel.md`              | Shared-scan set plus `concept-run-observer-contract`, `issue-security-stop-contract`: the independence check, the check of a waiting plan and its weakness question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/autopilot-concept-restart.md`               | Shared-scan set plus `concept-run-observer-contract`: restart, takeover and continuation.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/shared/autopilot-concept-run.md`                   | Shared-scan set plus `concept-run-observer-contract`: the observer's start and loop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/autopilot-concept-security-stop.md`         | Shared-scan set plus `concept-run-observer-contract`: the steps of a security stop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/autopilot-delivery-conflict.md`             | Shared-scan set plus `autopilot-delivery-base`, `capacity-refusal-retry-contract`, `scored-decisions-contract`, `concept-run-observer-contract`: the delivery-base attempt, its capacity wait and its decision site; the observer's one attempt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/autopilot-intent-gates.md`                  | Shared-scan set plus `approved-plan-implementation-contract`: the gate calls.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/build-delegated-run.md`                     | Shared-scan set plus `build-lib`, `build-report-path-contract`, `build-validation-budget-contract`, `capacity-refusal-retry-contract`, `check-exit-status-contract`, `diff-baseline`, `effective-flow-mechanics`, `execution-location-contract`, `execution-profile-rendering`, `execution-profile-workflow-contract`, `iterate-quick-validation-contract`, `model-selection`, `scored-decisions-contract`, `session-contracts`, `validation-environment-fallback-contract`: build's delegated run as the `build` workflow body: budgets, capacity, exit codes, profiles, baselines, execution root, report path and environment handling.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/build-run-contract.md`                      | Shared-scan set plus `build-validation-budget-contract`, `iterate-quick-validation-contract`: validation-gate rules and verification forwarding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/capacity-refusal-retry.md`                  | Shared-scan set plus `capacity-refusal-retry-contract`: the retry, its executors and the ways to resume.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/caller-owned-commit.md`                     | Shared-scan set plus `iterate-quick-validation-contract`, `iterate-concept-decisions-contract`: caller-owned validation forwarding and the unpublished plan of a caller.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/candidate-validation.md`                    | Shared-scan set, whose `candidate-validation-contract` pins the conditions, scope and report wording.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/shared/candidate-validation-refactor.md`           | Shared-scan set, whose `candidate-validation-contract` pins the CI baseline and base attribution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/classify-only-validation.md`                | Shared-scan set plus `capacity-refusal-retry-contract`: what proves a refused background gate.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/concept-delivery.md`                        | Shared-scan set only: the lazy delivery contract of a concept run.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/concept-plan-check.md`                      | Shared-scan set plus `concept-package-planning-contract`, `issue-security-stop-contract`: the reviewer's verdicts, their consequences and the shared question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/concept-run-rules.md`                       | Shared-scan set plus `capacity-refusal-retry-contract`, `concept-package-planning-contract`, `no-improvised-polling-contract`, `scored-decisions-contract`, `validation-environment-fallback-contract`: the capacity hold and its wait, the concept limit, the two site rows anchored in the run rules and a suite without a result.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/concept-run-thread-wait.md`                 | Shared-scan set plus `no-improvised-polling-contract`, `concept-package-planning-contract`, `concept-run-observer-contract`: how the observer waits for a launched thread; collection of a launched thread.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/config-migration.md`                        | Shared-scan set plus `execution-location-contract`: configuration root resolution.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/deferred-gate-continuation.md`              | Shared-scan set plus `merge-gate-eval`: gate load set and continuation contracts.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/delegation-mandate.md`                      | Shared-scan set plus `execution-profile-rendering`, `focus-digest-guard`, `merge-gate-eval`: worker rendering and delegation, including the rendered portable Focus digest, Merge Gate load set and deferred command return.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/shared/environment-signature-classes.md`           | Shared-scan set plus `build-validation-budget-contract`, `capacity-refusal-retry-contract`, `merge-gate-conflict-validation-contract`: signature classes read by the validation budgets, capacity refusal and conflict validation; `execution-profile-rendering`: eager in the code-validator and merge-conflict-resolver bodies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/existing-weakness-question.md`              | Shared-scan set plus `concept-package-planning-contract`, `issue-security-stop-contract`: the one wording of the weakness question.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/existing-weakness-definition.md`            | Shared-scan set plus `concept-package-planning-contract`, `issue-security-stop-contract`: what counts as a weakness, in a concept run and for a single issue.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/issue-same-weakness.md`                     | Shared-scan set plus `issue-security-stop-contract`: when an issue describes a weakness itself.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/shared/full-suite-limits.md`                       | Shared-scan set plus `build-validation-budget-contract`: the rerun rule and its closed list; `execution-profile-rendering`: eager in the code-validator and test-writer bodies.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/shared/goal-completion.md`                         | Shared-scan set plus `build-lib`, `execution-profile-rendering`: built load set and the progress mutation guard.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/harness-branch-reuse.md`                    | Shared-scan set only: the reuse rules of a harness branch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/host-pr-watch.md`                           | Shared-scan set plus `capture-contract`: host watch wording.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/shared/iterate-concept-decisions.md`               | Shared-scan set plus `iterate-concept-decisions-contract`: the change of a decision by its ID.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/iterate-concept-pull-request.md`            | Shared-scan set plus `iterate-concept-decisions-contract`: the stops, commits and push on a concept pull request.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/issue-buddy-security-stop.md`               | Shared-scan set plus `issue-security-stop-contract`: Issue Buddy's steps after a stop.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/shared/issue-tracker.md`                           | Shared-scan set: no other test reads the fragment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/issue-weakness-check.md`                    | Shared-scan set plus `issue-security-stop-contract`: the check of one finished issue plan.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/material-change-gate.md`                    | Shared-scan set plus `approved-plan-implementation-contract`, `system-state-contract`: digest source, stop rule and no system-state mention.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/shared/merge-gate-configured-reviewer.md`          | Shared-scan set plus `repair-attempt-contract`: configured reviewer and repair scope.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/shared/merge-gate-delegated-run.md`                | Shared-scan set plus `build-validation-budget-contract`, `capacity-refusal-retry-contract`, `iterate-quick-validation-contract`, `merge-gate-conflict-validation-contract`, `merge-gate-eval`, `merge-gate-helper-calls-contract`, `merge-gate-report`, `repair-attempt-contract`, `session-contracts`: delegated gate, validation, report and record cleanup, spawn and title handoff assertions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/model-tiers.md`                             | Shared-scan set plus `backlog-audit-contract`, `build-validation-budget-contract`, `capture-contract`, `execution-profile-rendering`, `scored-decisions-contract`, `setup-status-core`, `triage-contract`: spawn-site register and rendered tier table.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/shared/new-required-dependency.md`                 | Shared-scan set plus `new-required-dependency-contract`: the dependency rule and its pointer sites.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/next-steps.md`                              | Shared-scan set plus `build-lib`, `capture-contract`, `triage-contract`: live next-steps table parsing and rows.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/pilot-measurement-workflow.md`              | Shared-scan set plus `execution-profile-rendering`, `execution-profile-workflow-contract`: profile rendering and pilot finalization.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/plan-approval.md`                           | Shared-scan set plus `concept-approval-contract`, `plan-approval`: concept approval and the settled-plan sentence.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/plan-concept-package.md`                    | Shared-scan set only: the plan's concept-package fragment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/pr-review-comments.md`                      | Shared-scan set plus `merge-gate-eval`, `scored-decisions-contract`: Merge Gate load set and scored decision anchor.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/pr-review-integration.md`                   | Shared-scan set plus `scored-decisions-contract`: scored decision handback.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/pr-thread-bound-writer.md`                  | Shared-scan set plus `concept-run-observer-contract`: the observer's call with an explicit head.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/shared/refactor-capacity-recovery.md`              | Shared-scan set plus `capacity-refusal-retry-contract`: the capacity pause and its concept-run hold.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/review-scope.md`                            | Shared-scan set: no other test reads the fragment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/shared/scored-decisions.md`                        | Shared-scan set plus `new-required-dependency-contract`, `scored-decisions-contract`: decision registry and the no-dependency-mention check.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/shared/setup-advanced-settings.md`                 | Shared-scan set plus `capacity-refusal-retry-contract`, `system-state-contract`: setup capacity forwarding and the system-state setting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/setup-allowlist.md`                         | Shared-scan set plus `setup-allowlist-contract`: allowlist rules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/setup-targeted-change.md`                   | Shared-scan set plus `capacity-refusal-retry-contract`, `system-state-contract`: setup capacity forwarding and the system-state setting.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/top-level-gate-run.md`                      | Shared-scan set plus `capacity-refusal-retry-contract`, `fix-validation-budget-contract`, `merge-gate-eval`, `concept-run-observer-contract`: the retry of a refused start and validation and gate load-set assertions; the observer's binding.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/shared/unattended-planning-package.md`             | Shared-scan set plus `concept-package-planning-contract`: the envelope with a concept package.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/shared/unattended-planning.md`                     | Shared-scan set plus `concept-package-planning-contract`, `issue-security-stop-contract`, `new-required-dependency-contract`, `plan-formatting-contract`, `scored-decisions-contract`, `session-contracts`, `standard-workflow-fit-contract`, `system-state-contract`: the two envelope forms, unattended pointer sites, formatter exclusion, scored envelope, title row and no system-state mention.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `src/shared/unresolved-review-report.md`                | Shared-scan set plus `build-lib`, `execution-location-contract`: bilingual report status and execution root.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/shared/validation-environment-continuation.md`     | Shared-scan set plus `build-validation-budget-contract`, `validation-environment-fallback-contract`: the validation lanes and the concept-run exception.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/shared/verification-evidence.md`                   | Shared-scan set plus `build-validation-budget-contract`: evidence states read by the validation budget.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/shared/waiting.md`                                 | Shared-scan set plus `merge-gate-eval`, `no-improvised-polling-contract`: gate load set and polling rules.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/worktree-integration.md`                    | Shared-scan set plus `execution-location-contract`, `iterate-quick-validation-contract`, `merge-gate-eval`, `scored-decisions-contract`, `validation-environment-fallback-contract`: delivery receipts, verification forwarding, gate load set, handback and delivery-choice wording.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

To extend coverage, inventory direct assertions (including source-directory scans and generated
workflow assertions), update the mapping in `scripts/workflow-contract-tests.mjs`, add an exact
expected selection in `test/workflow-contract-tests.test.mjs`, and update this rationale. A new
shared-fragment or runtime-script key starts from its group's scan set; a new scan over every
file of a group joins that set. Select
whole test files rather than titles. Recheck the inventory when a mapped workflow or its contract
tests change. Historical regression replay should derive each selection with `--list` from the
candidate selector, then use the historical checkout's own `pnpm test <files>` entry point.

For delivery evidence, run the focused check on a clean candidate commit in a checkout that
will not be edited during validation. Record the tested commit SHA, the checkout status before
and after, and the result. Treat results from a mutable draft as preliminary. If the candidate
changes or the runner reports a source change, do not carry the result forward to the new state.
For example, on a clean combined candidate, pass all relevant changed paths together:

```sh
pnpm test:workflow-contracts src/tools/fix.md src/agents/test-writer.md src/shared/waiting.md docs/developer-guide/build-system.md docs/user-guide/configuration.md
```

This example runs the union for the four mapped paths, the guide included, and reports
`docs/user-guide/configuration.md` as unmapped; it is partial coverage, and the unmapped path is
left to the full-suite point. Record the selected files and unmapped paths alongside the result. Run it before
pushing, then retain the full CI shards and aggregate gate for acceptance.

In CI the unit suite runs in the `unit-tests` matrix job as three shards, `Unit tests (1/3)` to
`Unit tests (3/3)`, each running `pnpm test:shard <i>/3 --test-concurrency=4` with its own
preflight. Each shard runs up to four test files concurrently. The flags follow the script without
a `--` separator: pnpm forwards `--` to the script, and the shard runner rejects every argument
outside its allowlist (`--test-concurrency`, `--test-reporter`).

`scripts/shard-tests.mjs` discovers the same files as a bare `node --test` on Node 24 and assigns
them using `scripts/shard-weights.json`. Each weight is the time a file occupies one of four
concurrent slots on a CI runner, in seconds. The script simulates each shard in Node's file order
and assigns the heaviest files first. Use `--list` to see the assignment and simulated durations.
New files use a 5 s default. A table entry for a removed file fails `test/shard-tests.test.mjs`.

To refresh the table, open a temporary draft PR with a separate `pull_request` workflow. Copy the
checkout, Node 24, pnpm and install steps from the unit-test job. Set `permissions: { contents: read }`,
use matrix shards `[1, 2, 3]` with `fail-fast: false`, and pin checkout's `ref` to the source commit
being measured. This keeps the temporary workflow out of the workflow inventory the tests inspect.
Write the following reporter to `$RUNNER_TEMP/shard-timing-reporter.mjs` with a quoted heredoc,
then run `pnpm test:shard ${{ matrix.shard }}/3 --test-concurrency=4 --test-reporter="$RUNNER_TEMP/shard-timing-reporter.mjs"`.

```js
import { posix as path } from 'node:path';

const relativeFile = (file) => file ? path.relative(process.cwd(), file) : null;
const line = (record) => 'SHARD-TIMING ' + JSON.stringify(record) + '\n';

export default async function* shardTiming(events) {
  for await (const { type, data } of events) {
    const file = relativeFile(data.entryFile ?? data.file);

    if (type === 'test:summary' && data.file === undefined) {
      yield line({ kind: 'shard', seconds: data.duration_ms / 1000 });
    } else if (type === 'test:complete' && data.nesting === 0 &&
               typeof data.name === 'string' && path.resolve(data.name) === data.file) {
      // The parent measures the entire file process, including files with no tests.
      yield line({ kind: 'file', file, seconds: data.details.duration_ms / 1000 });
    } else if (type === 'test:fail') {
      yield line({ kind: 'fail', file, name: data.name });
    }
  }
}
```

Run the timing workflow twice. Collect the `kind: file` records from successful jobs and verify
coverage against the three shard listings. Average the two observations per file, round to one
decimal place, and write the sorted JSON table. Use `kind: shard` to check the simulation against
observed shard durations, then use ordinary CI to verify the new assignment. Close the temporary PR
and delete its branch. In the first refresh, the ratio of loaded to isolated timings for 115
comparable files ranged from 0.44× to 4.20×, with a median of 1.19×. The runner's `--measure` mode
still measures files in isolation. Keep the runner scripts unchanged for a weight refresh because
merge-gate recognizes the sharded check using their blob hashes.

The broad checks (format check, build, distribution smoke tests and eval evidence) run in the
`Build checks` job beside the shards. The required job `Format, test and build` declares
`needs: [unit-tests, checks]`, runs under `if: always()` and has one step, the gate, which fails
unless both results are `success` and names the job that failed; a skipped required check would
count as passing, so a failed, skipped or cancelled shard or check turns the required check red
instead. Re-running only `Format, test and build` does not clear a failed job, because its gate
reads the same result again: re-run the failed job, or use "Re-run failed jobs". `always()` is
kept deliberately, because `!cancelled()` would turn a cancelled run's required check into a
passing "skipped". Locally, `pnpm test` still runs the whole suite in one unsharded run.
On POSIX, `HOST_DRIVER_PARTITION` in `scripts/host-driver-tests.mjs` assigns the host-driver
Python modules to four test files; `test/host-driver.test.mjs` takes every module not assigned
elsewhere, so a new module needs no registration. Within a file, cases run one after another, each
in its own process with its own timeout and cancellation signal, while a parallel `node --test`
runs the files concurrently (running two cases at once inside one file did not shorten the slowest
CI shard). The four entries in `scripts/shard-weights.json` split the former single weight in
proportion to measured module seconds; refresh them with the procedure above.

`pnpm test` runs at most four test files at a time (`--test-concurrency=4`). Node's default is one
less than the available cores, so on a many-core host the unbounded suite can exceed a container's
process or memory limit: two parallel local runs reached 512 processes and 4 GB and gave no usable
result (#1132). Four matches the CI shards. The bound is fixed, so a host with four or fewer cores
runs more files in parallel than Node's default would. Measured on a 24-core host:

| Measured       | Value                                                                                   |
| -------------- | --------------------------------------------------------------------------------------- |
| Container      | rootless Podman project container, 512 processes (`pids.max`), 4 GiB (`memory.max`)     |
| Node.js        | 24.22.2                                                                                 |
| Commands       | `pnpm agent:check --threads=4`, `pnpm test`, `node build.mjs`, `pnpm test:distribution` |
| Suite run time | 442 s (`pnpm test`)                                                                     |
| Peak processes | 310 (`pids.peak`)                                                                       |
| Peak memory    | 1,683,480,576 bytes, about 1.57 GiB (`memory.peak`)                                     |
| Limit events   | none in `pids.events` or `memory.events`                                                |
| Result         | 9,801 tests: 9,776 passed, 0 failed, 25 skipped                                         |

All four commands ran in one container through `t3-project exec`, so the peaks cover all of them.
A whole-repository `oxfmt --check` with its default thread count exceeded the 4 GiB there on the 24
cores and passed with the thread limit. The peaks are read from the container's cgroup files right
after the run. To measure again, read `pids.peak`, `pids.events`, `memory.peak` and `memory.events`
in the same container as the commands.

The build first writes into a temporary directory (`dist.tmp/`) and swaps it atomically against
`dist/` only after a fully successful run. If the build fails, the previous `dist/` stays
untouched.

`pnpm test:preflight` probes the actual execution environment before the full test suite: it must
create and clean a temporary fixture, bind an ephemeral loopback TCP listener, and, on macOS,
apply a distinct nested Seatbelt policy that proves a real write is denied. It also proves that Git
can read the checkout (`git rev-parse --is-inside-work-tree` in the repository root, so a missing
binary or a hidden `.git` stops here) and that `os.tmpdir()` offers at least
`MIN_TEMPORARY_FREE_BYTES` of free space (150 MiB; see the historical derivation in
`scripts/test-capabilities.mjs`). This minimum is not a bound on actual use: an unsharded Linux run
with Git visible and `--test-concurrency=4` peaked at a sampled 340.1 MiB.
A failing run names the directory and the free space, and the fix is a `TMPDIR` with more room.
`pnpm test` runs this
guard first, but a passing guard is prerequisite evidence only, not proof that the full suite is
correct. Before pilot readiness, attempt allocation or product writes, run it in the exact worker
sandbox and environment; failure blocks the launch. Preserve failed capability probes as failures.
Do not skip, xfail, relax or substitute a check. On macOS, the nested policy remains a legitimate
full-suite requirement because the suite must exercise a different sandbox policy.

## Test environment prerequisites

The test process needs a readable Git checkout: Git installed and the checkout's Git metadata,
including the common Git directory a linked worktree points to, visible to the process that runs
the tests. Tests that compare against other refs need full history, as CI checks out with
`fetch-depth: 0`. Test and harness code must not let a nested fixture repository inherit `GIT_DIR`
or `GIT_WORK_TREE`; a Git call aimed at a fixture runs without either. Without these prerequisites,
`pnpm test` stops at its preflight with `TEST_ENVIRONMENT_UNSUPPORTED` and the failed check id, and
validation records limited evidence (checks that need no Git, such as format and build, plus the
test files that name or import a changed path, with the full suite left to pull-request CI) instead
of bypassing the preflight with another full-suite run.

When validation runs through an execution environment that can queue or limit commands, the
harness's own command timeout counts from the start of the call and includes any wait for
admission, not only the run. Use the environment's own limit on that wait, and size the harness
timeout so it covers that limit plus the command's run time; a full suite runs in the background
with a timeout sized the same way, never below the lower bound that
[`full-suite-limits`](../../src/shared/full-suite-limits.md) states once for background and
top-level launches. A call the harness interrupts is no validation result. Before
repeating it, follow the execution environment's own documentation, which owns its flags, limits
and recovery.

### Local cost of the full suite

The full suite is bound by its amount of work, not by its parallelism. Its two largest parts are Git
processes, started mostly by the runtime-state and repository guards, and at least 168 runs of
`node build.mjs`. A guard pass therefore asks Git several questions per process, and the build skips
work that cannot change its result. Every mutation still runs its own fresh guard immediately before
it; no verdict is reused across passes.

Reference runs on the T3 host (6 cores, 12 threads, no other full suite running):

| Measure               | Before (`7e530f03`) |   After | Change |
| --------------------- | ------------------: | ------: | -----: |
| Tests                 |               8,589 |   8,616 |    +27 |
| Git processes         |             449,464 | 327,012 |  −27 % |
| Wall time             |               726 s |   562 s |  −23 % |
| CPU time              |             5,035 s | 3,964 s |  −21 % |
| One build, CPU median |              4.83 s |  2.85 s |  −41 % |

Wall and CPU time of the suite are single runs and therefore indicative; the one-minute host load
during the later run had a median of 11.4, mostly from the suite itself. The build row is the median
of five builds per version, alternating in one container on an otherwise idle host. Beside other
runs both versions need about twice as much CPU time.

To measure a change:

- Count Git processes by setting `GIT_TRACE2_EVENT` to a file and counting the lines that contain
  `"event":"start"`. The count does not depend on host load.
- Read the CPU time of the run's container from `usage_usec` in `/sys/fs/cgroup/cpu.stat`.
- CPU time per build varies with host load, so compare versions only interleaved in one run, with
  `EFFECTIVE_FLOW_BUILD_OUTPUT_ROOT` isolating the output and `EFFECTIVE_FLOW_BUILD_GIT_HASH`
  pinning the version stamp.

Approaches measured as ineffective: 16 test files in parallel instead of 11 (753 s wall, 5,442 s
CPU), `fsync` and `fdatasync` as no-ops (729 s, 5,094 s), and starting the heaviest files first
(about 5 s in a simulation).

## Placeholder and directive syntax

The sources use two kinds of placeholders that the build resolves – their expansion is never
written by hand.

**Inline references** sit in the middle of the text (including in the frontmatter `description:`
string) and use the Mustache syntax `{{…}}`:

| Placeholder                    | Meaning                          | Replacement                                                                                                                                                                                                                         |
| ------------------------------ | -------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `{{FLOW}}`                     | Bare skill invocation            | `effective-flow`                                                                                                                                                                                                                    |
| `{{SKILL:X}}`                  | Tool reference                   | `effective-flow X` (exposed) or `` `tools/X.md` `` (internal)                                                                                                                                                                       |
| `{{AGENT:X}}`                  | Base worker reference            | `` `effective-flow-X` ``, the portable contract identifier                                                                                                                                                                          |
| `{{AGENT_PROFILE:X:fast}}`     | Fast implementation reference    | `` `effective-flow-X` at the Fast tier ``                                                                                                                                                                                           |
| `{{BUILD_TARGET}}`             | Rendered consumer target         | Always `portable`; used only in `src/shared/focus-session-contract.md`, whose bytes are digest-guarded, and the build rejects any other use                                                                                         |
| `{{PORTABLE_ROUTE:key}}`       | Portable dispatch wording        | Appends one keyed inline sentence in orchestrator instructions; empty in worker contracts. The build checks the key, its unique source owner and its inline length.                                                                 |
| `{{VERSION}}`                  | Version including git short hash | Manifest version + `git rev-parse --short HEAD`                                                                                                                                                                                     |
| `{{STRUCTURE_GATE}}`           | Structure-gate decision line     | One line of its own before the first section of every tool entry: the tool's `structure-gate.mjs preflight` call with its own name, or the exempt form for a tool admitted under every outcome; see the structure-gate wiring guard |
| `{{TOOL_LIST}}`                | Router tool list                 | The `EXPOSED_TOOLS` names joined with `, ` in catalog order                                                                                                                                                                         |
| `{{TOOL_SYNONYMS}}`            | Router synonym clause            | One dispatch line per `TOOL_SYNONYMS` entry, rendered by `renderToolSynonymClause`; used only in `src/SKILL.md`                                                                                                                     |
| `{{MODEL_TIER_ROLE_DEFAULTS}}` | Role default tiers               | A Role / Tier table built from every `src/agents/*.md` `tier:`; allowed once, in `src/shared/model-tiers.md` only                                                                                                                   |
| `{{MODEL_TIER_TABLE}}`         | Harness values per tier          | The marked table between `<!-- model-tier-table:start -->` and `<!-- model-tier-table:end -->`: Claude and Codex columns keyed by spawn mechanism; allowed once, in `src/shared/model-tiers.md` only                                |

**Inside an inline code span** the internal-tool (`{{SKILL:X}}` of an internal tool), `{{AGENT:X}}` and
`{{AGENT_PROFILE:X:fast}}` references render as the bare name, so a span written as
`` `{{AGENT:X}}` `` keeps exactly its own backtick pair instead of a doubled one, and a longer span
stays one valid span. A code span follows CommonMark: a backtick run closed by the next run of the
same length, never crossing a blank line or a fence; `splitInlineCodeSpans` in `build-lib.mjs` does
the split. The `{{AGENT_PROFILE:X:fast}}` note (" at the Fast tier") is placed after the span. Exposed tools
render the same everywhere, and fenced code blocks keep the backticked rendering. The reference
guard accepts a whitespace-delimited worker identifier inside a longer span as a reference.

A third form is the **spawn-site marker**, a line of its own inside the paragraph or list item of a
spawn instruction in `src/tools` or `src/shared`:

```md
<!-- spawn-site:<tool>/<id> -->
```

`<tool>` is the owning source's name (for a shared fragment, the fragment name) and `<id>` is
kebab-case. The build replaces the whole line, keeping its indentation, with the site's resolved
tier line, which renders both harnesses' values keyed by spawn mechanism. Never hand-write that
line. See [Model tiers](#model-tiers) for the site table and its guards.

For a resolved source body, `renderGeneratedBody` first expands the model-tier directives (spawn-site
markers and the two `{{MODEL_TIER_*}}` placeholders, so a multi-role line's `{{AGENT:X}}` references
still receive their final syntax), then `renderBody` applies the transforms in this order:
`ask` blocks, portable worker-delegation preparation when required, then `{{FLOW}}`,
`{{BUILD_TARGET}}`, `{{PORTABLE_ROUTE:key}}`, `{{SKILL:X}}`, `{{AGENT:X}}`, and `{{AGENT_PROFILE:X:fast}}` references. Eager includes,
lazy-include pointers, and `{{VERSION}}` are resolved before that body enters `renderBody`. This ordering ensures the
interaction syntax is settled before worker and tool references receive their final syntax.
The generic portable route sentence also renders empty in `tools/focus.md`, preserving the
qualified observer's own delegation boundary and output bytes.

`{{TOOL_LIST}}` is not a body placeholder: it appears only in the router's frontmatter
`description` and is resolved once from `EXPOSED_TOOLS` before the per-harness description
transform rewrites the invocation prefix. The frontmatter description is the only catalog a
harness sees before it loads anything, so a hand-written list there silently drifts from the
exposed set and a missing name becomes a tool nobody can discover.

**No legacy aliases.** Names from before the rename – that is, `{{SKILL:sf-…}}` or
`{{AGENT:sf-…}}` with the old `sf-` prefix – are **not** mapped onto their current names. The
reference guard rejects them with a migration message ("drop the `sf-` prefix") instead of
silently rendering a dead `tools/sf-….md` or `sf-…` reference. Always use the current,
prefix-less name in the sources.

**Block directives** sit on their own lines as a code fence with an info string. The fence
interior is preserved verbatim against the Markdown formatter (oxfmt)
(`embeddedLanguageFormatting: off`).

An `include` fence embeds the shared file `src/shared/<name>.md`:

```include
task-tracking
```

An `ask` fence produces a conditional user question (a free-text question):

```ask
header: Approval
question: Plan approved?
type: approval
```

The optional `language` field accepts `en` or `de` and defaults to `en`. It controls only the
wrapper text generated by the build and the synthesized choices for an `approval` question.
The build preserves `header`, `question`, `when`, and source-provided option labels and
descriptions verbatim; it does not infer a language from that text or from a target project's
runtime `language.*` settings. German generated wrapper text therefore requires an explicit
`language: de` in the individual `ask` block.

`type` accepts `options` (the default), `approval`, or `scored`. A **scored** fence is an options
question whose choices the agent rates before asking: it parses like an options fence and renders
exactly one extra line, a localized scoring instruction built by `renderScoringInstruction` from
the exported `ASK_SCORING` constant in `build-lib.mjs`, the single source of the calibration
bands. That line tells the agent to start each scorable option's description with
`n/10 – <short reason>; ` ahead of the original text, to calibrate against fixed bands (1–2 not
recommended up to 9–10 clearly right), to let a 9–10 name its edge over the next-best option unless the two are tied, to
give equal fit equal scores, to keep the options in order, to change labels only for
chat-language translation, and to add neither a "(Recommended)" marker nor a translated equivalent. Scores
are absolute fit for the current context rather than a ranking, are computed at ask time,
appear only in the dialog, and are never persisted. The prose decision phases of `plan-review` and
`concept-review`, which ask outside an `ask` fence, apply the same bands. The renderer
emits it directly after the `Ask the user: **…**` line and before the option bullets. `options` and `approval` fences render byte-identically to their
rendering before `scored` existed.

The optional `unscored:` key, valid only with `type: scored`, exempts escape options such as
"Abort" from scoring. It lists one or more exact option labels separated by `|`, because labels may
contain commas. The instruction line names the exempted labels in quotation marks. Because `|`
separates the list and the quotes delimit each label, an exempted label may contain neither `|`
nor one of the quote characters `"`, `„`, or `“`; the build rejects such a label instead of
rendering a broken instruction. Every listed label must match an option,
and at least two options that are not exempted must stay scorable. Option labels in a scored fence
must be unique, because both the scores and `unscored:` address an option by its label; the build
rejects a duplicate label there.

```ask
header: Revision
question: Revise the resolved plan file in place, start a new plan, or stop?
type: scored
unscored: Abort
options:
  - label: Revise in place
    description: Reuse the reported file and reset its status to the canonical open value
  - label: New plan
    description: Leave the resolved plan untouched and write a new dated plan file
  - label: Abort
    description: End the run without changing any plan file
```

Every non-blank line of an `ask` fence must be an anchored key line (`header`, `question`, `type`,
`when`, `language`, `unscored`), the `options:` line, an option `- label:` line, or the
`description:` line that follows a label as its next non-blank line (blank lines in between are
accepted). The build fails on a duplicate key, any other line, a key after `options:`, an option or
description line outside the options block, a label without a description, an empty label,
description, or `when:`, and an `approval` fence that declares options. The error names the
rendered file and, where known, the fence header; for a fence in a shared fragment that file is the
tool that includes it. A fence that lacks its `header` or `question` reports that first and also
names the first structural error found in the same fence, if there is one. Anchoring every key at the line start means a description
that merely contains `type: approval` cannot change the question type. Only one ordering rule is
enforced — nothing but option lines follows `options:`. By convention `type:` and `unscored:`
follow `question:` directly, while `when:` and `language:` keep the position the fence already
gives them.

Not every choice may be scored. Keep a fence unscored when it is:

- part of the `merge-gate` eval load set, permanently, so the recorded eval evidence does not
  drift;
- a choice with an irreversible option, such as discarding stashed work or deleting state, so no
  score nudges towards data loss;
- a question whose options would be judged from untrusted input, such as the ADR naming question
  in `src/shared/project-adr-convention.md`, where a score reason would open a prompt-injection path
  and push away from the deliberately neutral answer.

A `lazy-include` fence **defers** a mode-gated shared fragment (progressive disclosure, see
below). Instead of inlining it eagerly, the build delivers `src/shared/<name>.md` once per
harness as a loadable file `shared/<name>.md` and replaces the directive with a conditional load
pointer at the decision point. The `when:` line is the load trigger and is rendered in the
pointer as a trailing `, when …` clause:

```lazy-include
worktree-integration
when: the delivery/worktree mode is determined
```

→ becomes: "**Load on demand:** Read `shared/worktree-integration.md`, when the
delivery/worktree mode is determined." A routine run that never reaches the mode never loads the
fragment.

Shared fragments may contain eager includes. The lazy `worktree-integration` fragment carries
three of them: `execution-location`, the single source for execution receipts, rooted operations
and ownership-safe cleanup; `worktree-lifecycle`, the ownership evidence an Effective Flow-created
worktree is removed against; and `base-branch-resolution`, the single rule that turns
`delivery.baseBranch` into a resolved base ref and a resolved local base branch. The internal
`apply-review-commit-mechanics` tool includes `execution-location` as well, and the `pr` tool
includes `base-branch-resolution`, which is why that rule is a fragment rather than prose in one
host: `pr` does not include `worktree-integration`, so a bare cross-reference would point at text
absent from its built output. Rendering each of those direct eager includes places the same
contract in the build. Because `worktree-integration` itself is lazy, every
tool that can create a worktree through it also eagerly carries `worktree-record-obligation`, which
keeps the load, the lifecycle-record write and the exit self-check in the always-loaded core
without pulling in either of the larger fragments.

A shared fragment may equally contain a `lazy-include` fence, and a deferred fragment is not a
leaf: `worktree-integration` defers `pr-review-integration` at its own decision point. Nested
fences resolve to load pointers exactly like top-level ones, so a fragment reached through a
pointer can defer further work rather than paying for it. Because resolving one fragment can
name a fragment no tool references directly, the build walks the fragment set as a worklist —
every newly discovered name is queued, shipped, and revisited, with a `seen` set closing the
cycle the walk would otherwise not terminate on.

`merge-gate-configured-reviewer` is a single-consumer, presence-gated example. `merge-gate`
resolves whether the project setup contains the `mergeGate.bots` row before it parses the value. A
present row therefore loads the fragment even when its value is empty or unreadable; only the
absence of that row leaves it deferred. Extracting that route reduced the measured always-loaded
`merge-gate` core for Claude from 2,892 to 2,263 lines, for Codex from 2,880 to 2,257, and for the
portable target from 2,883 to 2,260. The configured-reviewer
contract remains in one source fragment while the default, row-absent route no longer pays its
context cost.

`merge-gate-delegated-run` is the larger split of the same tool: the eager core keeps Phase 0, the
run states, the closed question-id table, dispatch and the caller loop (1943 to 873 lines), and
the fragment holds the whole gate after Phase 0. It is single-consumer and loads when the run is
the delegated run or the caller runs the gate inline. The other single-consumer `merge-gate`
fragments are now lazily included from inside it, at their own decision points, so none of them
reaches the caller's core.

`judgment-inline-fallback`
holds the inline, skip and reduced-scope records (EN/DE) and their location and lifetime for that
handoff and for the `investigate` skeptic step (`investigate/skeptic`). Both load it when their
spawn is unavailable, declined, aborted or escalated past Retry 1; the handoff also loads it when
the judged artifact already holds a `Record (`/`Vermerk (` line or a `not performed`/`nicht
durchgeführt` open point.

`durable-follow-up-gate` is the single semantic source for admission of work derived from a review,
implementation, investigation, planning, or decomposition run. Common implementation workflows
reach it through `unresolved-review-report`; `apply-review`, `iterate`, and `plan-issue` embed it
because re-entry or mutation always needs the conservative default; `review`, `investigate`, and
PR-review integration load it at their admission decision. Keep admission before ID reservation and
artifact writes, and do not duplicate its materiality or irreversibility tests in consumers.

Each behavioural eval suite under `evals/<tool>/` derives its archived build identity by following
the rendered load pointers from its seeds. Adding a reachable `lazy-include` changes that identity,
even when the pointer is conditional and a scenario skips its branch. A fragment reached through
`iterate` can stale both `iterate` and `merge-gate` evidence. Changing shared `next-steps` affects its
suite and any suite whose seeds reach the fragment.

The unit suite checks archive structure. CI runs one `pnpm eval all verify --mode report
--verdict-dir "$RUNNER_TEMP/eval-verdicts"` for all five suites on ordinary and release PRs. `all`
(reserved, `verify` only) builds the portable skill once per process into a unique temp root,
removed afterwards and never cached across processes, and verifies every suite in `EVAL_SUITES`
against it. Each suite prints under a `== <suite> ==` header with the verdict `pnpm eval <suite>
verify` prints. `--verdict-dir` writes `<dir>/<suite>.txt`, deleting stale files first. The exit
status is 1 when any suite fails, throws or cannot load, a verdict file cannot be written, or the
build fails.
`EFFECTIVE_FLOW_EVAL_VERIFY_RESULTS_DIR` is rejected for `all`; verify one suite for that. The
[release policy](../adr/pragmatic-test-release-policy.md#recording-scope-and-capability-re-entry)
defines when to re-record cases and when a full acceptance is due. A release-please version bump
can preserve evidence through the version-neutral skill digest when only the router's version token
changes and the other identity components match. See
[`evals/merge-gate/README.md`](../../evals/merge-gate/README.md) for what invalidates a round,
[`evals/iterate/README.md`](../../evals/iterate/README.md) for how the `iterate` seeds differ,
[`evals/next-steps/README.md`](../../evals/next-steps/README.md) for the bounded final-report suite,
[`evals/build-context/README.md`](../../evals/build-context/README.md) for planned-build host evidence,
[`evals/focus/README.md`](../../evals/focus/README.md) for the observed focus verdicts,
and `evals/_scaffold/build-identity.mjs` for the derivation itself.

### Outcome continuation evidence

The conditionally loaded [`outcome-continuation`](../../src/shared/outcome-continuation.md)
protocol uses existing shared-fragment discovery and harness rendering; it adds no runtime module
or CLI/configuration schema. Its short entry/return requirements remain in eager `goal-completion`.
The bilingual plan-lint projection recognizes the checkpoint heading without parsing its prose
fields or changing the closed CLI payload/result contract. Measure affected always-loaded cores
before changing budgets; the existing headroom limit still applies.

Feature acceptance requires actual model evidence as well as source wiring and compatibility
checks. Four new `next-steps` cases cover threshold, expansion despite green checks, advancing
continuation, and conflicting source context: five fresh runs per case, **20 new recommendation
runs**, plus independent qualitative reading. That suite proves final recommendation choice and
its read-only boundary; fixtures, unit tests and archive-shape checks do not prove model behavior.

The separate bounded host-driven `evals/next-steps/_scaffold/continuation-exercise.mjs` exercise
must cover source writes and fresh re-entry through local-plan, canonical-comment, lifecycle-comment
and handoff-only carriers. It must retain actual outputs, submitted mutation bodies, source diffs
and real host receipts, including the second no-progress return's reassessment, `unknown`, duplicate
returns, preserved safety blocks, advancing evidence and allowance `2 → 1 → 0`. Its offline adapter
must persist the actual submitted body under production expected-body/hash preconditions; a canned
success cannot supply that proof. Fidelity unit tests validate the adapter, not the agent's
continuation decisions. The host launches fresh contexts; the helper records evidence and never
fabricates output or launches a model. This bounded exercise is test tooling, not a product runtime
or general eval suite. Implementation of a scaffold is not a completed behavioral run.

Targeted behavioral acceptance belongs to this feature. Existing broad-suite freshness remains a
separate pre-release obligation under the suite READMEs above; load-set changes may stale all three
suites. Report each layer and its outstanding evidence separately.

## Guards

The build aborts with an error message if any of these guards is violated:

- **Source-repository guard:** The root `package.json` `repository` must be a plain
  `https://<host>/<owner>/<repo>` URL without a `.git` suffix, credentials, port or extra path. The
  build writes it as `metadata.source-repository` into the router `SKILL.md` frontmatter, where `capture` reads it to map a skill to the repository that owns its remedy.
- **Frontmatter/quoting guard:** `description` (and, for exposed tools, additionally
  `catalogHint`) must be strictly double-quoted. `contextBudget` is the deliberate exception: an
  unquoted integer (see the context-budget guard below).
- **Claude effort guard:** The Claude `effort` of every tier in `MODEL_TIER_MAPPINGS` must be
  exactly `low`, `medium`, `high`, `xhigh`, or `max`; a missing, differently cased, or unknown
  value aborts the build. The spawn-site values render it deterministically next to `model`,
  both derived from the tier (see "Model tiers").
- **Structure-gate wiring guard:** The entries are the exposed tools, the deprecated aliases and
  every tool reachable from them through an alias or a `WORKFLOW_EDGES` edge
  (`structureGateEntries` in `build-lib.mjs`). Each entry's source must carry exactly one
  `{{STRUCTURE_GATE}}` line of its own before its first `## ` heading, and each generated
  `tools/<name>.md` must carry exactly that tool's rendered decision line: the
  `structure-gate.mjs preflight` call with its own name, or the exempt form for a tool the
  allowlist admits under every outcome (`setup`, `version`, `cleanup`). The one exception,
  `STRUCTURE_GATE_LINE_EXCEPTIONS` in `build-lib.mjs`, is `focus`: its source and rendered file are
  digest-bound to its acceptance record, so both must carry no gate line, and the allowlist must
  admit it under every outcome. Every allowlist entry must name an exposed tool. The build also writes `scripts/structure-gate-activation.json` from
  `STRUCTURE_GATE_ACTIVE` and ships `shared/structure-gate.md`
  ([configuration guide](./configuration.md#structure-version-structureversion)).
- **Reference guard:** Every `{{SKILL:X}}` must point to an existing `src/tools/X.md`, every
  `{{AGENT:X}}` and `{{AGENT_PROFILE:X:fast}}` to an existing `src/agents/X.md`. The profile form
  accepts only `fast`, only for an implementation worker selected by the validated routing table,
  and only inside the initial implementation phase of `src/shared/build-delegated-run.md` (between
  `### Phase 2: Implementation` and `### Phase 3: Documentation`), `src/tools/refactor.md`
  (between `### Phase 3: Refactoring` and `### Phase 3.5: Documentation sync`) or
  `src/tools/fix.md` (between `### Phase 3: Fix` and `### Phase 3.5: Documentation sync`); the
  `profilePhaseAuthorizations` map in `build.mjs` holds these three phase bounds. A legacy `sf-`
  prefix (see "No legacy aliases" above) is deliberately rejected with a migration message. The
  same guard also runs during rendering (`transformRefs`), so no accepted placeholder can produce a
  non-existent target. `build` uses the profile form on its five Phase 2 implementer selector
  lines, `refactor` and `fix` on their five Phase 3 implementer selector lines each.
- **Automation emission guard:** Only the source of a tool in the `Automation` `TOOL_GROUPS`
  entry, or a shared fragment that only such tools reach through eager or lazy includes, may emit
  the scored control lines `Decision mode: scored`, `Autopilot run:` and
  `Private publication: autopilot`. Emission is the line form: a line whose text, after
  indentation, blockquote markers and one list marker, starts with the bare control line, inside
  or outside a fence; a line holding only a code span with a control line counts as emission too.
  Recognition prose spells the line inside an inline code span within prose instead, so it never
  starts a line with it. A prose pointer `shared/<name>.md` counts as reaching that fragment. Agents, the router and an unreferenced fragment never emit, and
  while the group is absent no source may. `findAutomationEmissionViolations` (`build-lib.mjs`)
  names each violating source line; rationale in
  [`automation-tool-category.md`](../adr/automation-tool-category.md).
- **Fast qualification-record guard:** `src/scripts/fast-harness-qualification.json` holds one
  record per install kind and harness family (probe outcome, host major.minor, date and
  Fast-mapping identity). `validateFastHarnessQualification` checks its closed schema and that each
  record's `fastMappingIdentity`, the SHA-256 of the sorted-key JSON of that harness's
  `AGENT_PROFILE_MAPPINGS.fast` values, equals the current mapping; a divergence aborts the build
  until a new probe is recorded. The file is copied byte for byte to the `scripts/` directory.
- **Long-check qualification-table guard:** `src/scripts/long-check-host-qualification.json` holds
  one row per host, harness family and install kind, each with an `outcome` (`qualified`,
  `unqualified`, `candidate` or `unproven`), an `authority` value and an `acceptance` entry (`doc`,
  `anchor`, `releasedVersion`) or `null`. `validateLongCheckHostQualification`, exported by
  `effective-flow-state-command-run-core.mjs` and called by `build.mjs`, checks the closed schema
  and refuses a `candidate` row without an `authority` or with a non-null `acceptance`, and a
  `qualified` row without an `authority` or an `acceptance` entry, whose document
  below `docs/` or heading anchor does not resolve in the checkout, or whose `releasedVersion` is
  newer than the build's version. Both files are in `RUNTIME_SCRIPT_FILES` and ship byte for byte. The table is read only through `command-run eligibility`, whose optional fact
  `autopilotRun: {cwd, runId}` admits a non-interactive top-level thread of an open concept run on
  T3 Code or on `claude-code` (a [local run](#runtime-scripts)): valid only with `delegationState: top-level`, `callerGrant: false` and
  `acceptanceRun: false` (otherwise `INVALID_INPUT`), proven by `run-check` of that run (reason
  `concept-run`, else `session-mode`). A test replaces the table with an
  overlay passed as a core-function parameter, and the build fails when any shipped `scripts/`
  directory contains a file whose name mentions an overlay, so the shipped CLI has no overlay
  source (no environment variable, argument or path). Rows ship `unproven` or `candidate`; an
  ordinary run admits only a `qualified` row, and a follow-up commit qualifies a row after an acceptance run
  ([procedure](t3-acceptance-runs.md#long-gate-acceptance-per-host-row)); rationale in
  [`top-level-gate-runs.md`](../adr/top-level-gate-runs.md).
- **T3 PR-watch qualification guard:** `src/scripts/t3-pr-watch-qualification.json` holds one row
  per host, driver and host line (`hostLine` major.minor, `minimumBuild`), the qualified
  `candidates` (`N1`, `N2`), the `assumptions` the qualification rests on and an `acceptance` entry
  (`doc`, `anchor`). `validateT3PrWatchQualification`, exported by
  `effective-flow-state-pr-watch-qualification-core.mjs` and called by `build.mjs`, checks the
  closed schema and that each row's document below `docs/` and heading anchor resolve in the
  checkout; the record carries no released version, because its acceptance observed T3 Code without
  an Effective Flow tool running. Both files are in `RUNTIME_SCRIPT_FILES` and ship byte for byte. The table is read only through `pr-watch qualification`, whose answer names a
  refusal reason; an invalid shipped record answers `record-invalid`, and only a core-function
  parameter replaces it in tests. Rationale in
  [`t3-background-pr-wake.md`](../adr/t3-background-pr-wake.md).
- **Profile-mapping guard:** Every registered base worker resolves a model and
  effort from its `tier:` (the guards below). The centralized Fast mapping is complete for Claude
  and Codex, Claude effort uses the supported vocabulary, and each Codex model/reasoning
  combination is validated. The
  route classification covers every verified project-routing row exactly once and resolves the
  five Fast-capable route IDs to five unique implementation workers. Missing, extra, duplicate,
  unsupported, or colliding entries abort before the atomic swap.
- **Model-tier guards:** `MODEL_TIER_MAPPINGS` must have exactly the tiers `mechanical`,
  `standard`, `deep-fast` and `deep`, each with a Claude and a Codex entry; a Claude model must be `haiku`,
  `sonnet` or `opus`, a Claude effort must pass the effort guard, and each Codex model and
  reasoning-effort pair must be a supported combination. Each agent source needs exactly one
  top-level `tier:` with a known value, and any of the removed per-agent fields `claude.model`,
  `claude.effort`, `codex.model` and `codex.model_reasoning_effort`, and any leftover `claude:` or
  `codex:` block, aborts the build. The
  spawn-site checks (marker syntax, table, reconciliation, surviving marker), the portable
  provider-name guard (which exempts the Fast tier line by its
  name, not by any equality of its values with the `standard` tier) and the pilot Quality-identity
  guard are described under "Model tiers".
- **Portable-only output:** `dist/` holds only `portable/`. The build writes no native skill
  directory, sidecar or inventory, and `pnpm test:distribution` fails when one appears in the build
  output, the release archive or the delivery tree.
- **Central-skill ownership guard (#168):** The dependency-free guard reconciles
  `docs/developer-guide/skill-ownership.json` with the dedicated table in
  `skill-ownership.md`, every token in source `## Recommended skills` fallback chains, and the
  structured relevance-gate owner marker in `src/shared/central-reasoning-delegation.md`.
  Recommended central skills require a relationship for the concrete tool or agent consumer;
  external alternatives require an explicit allowlist entry. Duplicate relationships, invalid
  or missing classifications, unknown schema fields or consumers, stale or extra Markdown rows,
  stale relevance owners, malformed recommendation bullets, and unknown recommendation tokens
  fail with the offending name. The guard performs no network
  request, does not enumerate the upstream catalog, and never compares the optional
  `provenance.observedRevision` value with another repository.
  The Markdown guard reconciles exact skill-row membership. Its grouped consumer,
  classification, and coverage prose remains a human explanation; the JSON manifest is the
  authoritative structured relationship contract.
- **Agent skill-recommendation roster guard (#168):** `assertAgentSkillRecommendationRoster`
  closes the hole that the recommendation-driven checks above leave open: a source without a
  `## Recommended skills` heading produces no chain and therefore no obligation. Every
  `src/agents/*.md` must carry that section or appear in `SKILL_RECOMMENDATION_EXEMPT_AGENTS` in
  `build.mjs` with a one-line reason, so the obligated set is
  `count(src/agents/*.md) − |exemptions|`. The set is two-sided like the next-steps exemptions: an
  exempt agent must carry **no** section, a non-exempt one must, and an exemption naming an agent
  that does not exist fails as stale. An empty roster is rejected rather than passed vacuously.
  The guard deliberately covers agents only — `src/shared/skill-discovery.md` states that a
  missing section is legitimate for a tool, and tools such as `version` or `cleanup` have no
  domain owner to name. `merge-conflict-resolver` is the only current exemption.
- **Unrecommended-relationship guard (#168):** The reverse direction of the ownership check,
  enforced inside `assertSkillOwnershipContract` itself. A declared relationship must be reachable
  from a recommendation; otherwise it is declared, documented, and dead, because skill discovery
  honours only `## Recommended skills` sections. The strictness follows the classification. A
  **`delegate`** consumer is checked **per consumer**: that pair is the whole layered contract, so
  a delegating source that swaps its owner has lost its domain guidance even while a sibling
  consumer keeps the relationship alive — the exact drift a per-relationship check cannot see. A
  **`route-when-relevant`** consumer is checked **per relationship**, because a relevance-gate
  consumer such as `plan` reaches its owner through the structured marker in
  `central-reasoning-delegation.md` instead of a section of its own. Shared-fragment consumers
  (`language-rules`, `chat-language`, `adr-convention`, `commit-message-rules`,
  `dependency-version-policy`, `documentation-sync-contract`, `durable-follow-up-gate`,
  `investigation-method`, `project-adr-convention`, `worktree-integration`) are exempt **by kind**
  in both cases: a fragment expresses its ownership as prose inside the tool that embeds it and
  can never produce a chain. The `recommendationCapableConsumers` argument that carries that
  filter is required, so dropping it fails the build instead of silently disabling the check.
- **Rendered worker-resolution guard (#159):** Every rendered router, tool, shared fragment and
  worker contract is scanned after transformation. Worker references must resolve to
  exact contracts under `dist/portable/effective-flow/workers/`, and no source placeholder may
  remain.
- **Foreign harness tool-parameter guard (#163):** Every rendered Markdown and TOML file is
  scanned before the atomic `dist/` swap. The portable build may contain no harness-owned
  parameter. Violations report the relative file, line, and parameter. The extensible ownership registry and
  pure checker live as `HARNESS_TOOL_PARAMETER_OWNERSHIP` and
  `findForeignHarnessToolParameters` in `build-lib.mjs` and are covered in
  `test/build-lib.test.mjs`.

  | Parameter             | Owning harness |
  | --------------------- | -------------- |
  | `run_in_background`   | Claude         |
  | `yield_time_ms`       | Codex          |
  | `sandbox_permissions` | Codex          |

- **Repository-only reference guard (#497):** `docs/developer-guide/` and the other maintainer
  sources never ship, so shipped text must be self-sufficient. Before the atomic `dist/` swap,
  every rendered Markdown file is scanned outside fenced code blocks.
  A relative link, image, or reference definition must resolve inside the payload
  (URL schemes and `#fragment`-only links are ignored); a root-absolute `/…` link always fails. An inline
  code span (trimmed, one leading `./` and a trailing `:line[:col]` removed) fails when it names a
  repository-only file that does not also resolve inside the payload. That set is a read-only
  filesystem walk, never Git, of `REPOSITORY_ONLY_ROOTS` (`docs/developer-guide/`, `test/`,
  `evals/`, `src/`, `scripts/`, `site/`) and `REPOSITORY_ONLY_ROOT_FILES` (`build.mjs`,
  `build-lib.mjs`, `README.md.src`), skipping `node_modules`, `dist`, `dist.tmp`, and `.git` at any
  depth. Each diagnostic names the rendered file, line, kind, the verbatim reference, and every
  `src/` file:line carrying it verbatim, or `no verbatim source match` for placeholder output. The
  commented `REPOSITORY_ONLY_REFERENCE_ALLOWLIST` in `build.mjs` exempts deliberate names (today
  `docs/developer-guide/README.md`, a target-project path); an entry naming no repository-only file
  fails as stale. The helpers live in `build-lib.mjs` and are covered in `test/build-lib.test.mjs`.

- **Dependency-free runtime guard (#169):** every script named in the `RUNTIME_SCRIPT_FILES`
  allowlist must exist, import only Node.js built-ins or local siblings, and be copied
  byte-for-byte to the portable `scripts/` directory. The scan
  recognizes a static `import`/`export … from`, a side-effect `import`, and a dynamic
  `import()`, each anchored to the start of a statement so prose in a comment cannot be
  misread as one. `RUNTIME_SCRIPT_FILES` is the only list of shipped scripts, and this guide keeps
  no copy of it. Structurally, a subsystem is a thin JSON CLI `<name>.mjs` over a testable
  `<name>-core.mjs`, sometimes with further sibling modules: the runtime-state helper's entry
  `effective-flow-state.mjs` sits over one core per operation group and the shared primitives they
  import, the remote tracker's entry `remote-tracker.mjs` over its core and sibling cores layered so
  none imports its core back, and the pilot measurement helper adds a
  protocol module beside its core. The shared `process-runner.mjs`, the remote tracker's
  `createProcessRunner`, and `runtime-state-guard.mjs`, the runtime-state guard and write
  primitives, belong to no subsystem and carry the same guard. So do two leaf modules the remote
  tracker and `autopilot-core.mjs` share: `pr-delivery-git-core.mjs`, the local Git evidence
  behind `pr-draft-classify` and `merge-proof-local` (plan-only diff, `merge-tree` proof on a
  private object directory, archive-path rule), and `autopilot-appendix-core.mjs`, the appendix
  markers, blocker headings and the reading side of the pull-request appendix. That only CLI entries
  (such as `remote-tracker.mjs`, `plan-publication.mjs` and `effective-flow-mechanics.mjs`) import it and inject the runner into their cores is
  no build guard: the unit test "no core imports the shared process runner" in
  `test/plan-publication.test.mjs` enforces it. The remote-tracker's runtime prompts are
  additionally scanned with the unit-tested `findRemoteTrackerRecipeViolations` detector so direct `gh`/`gt` recipes (and the retired `tea` form), manual origin
  parsing, GraphQL assembly, and runtime flag discovery cannot return.

- **Setup-status ownership projection (#485):** the build derives
  `scripts/setup-status-owners.json` from `docs/developer-guide/skill-ownership.json` and the tool,
  agent and shared sources, writes it beside the runtime scripts, and checks
  the shipped copy. `assertWorkflowEdgeContract` checks the declared `WORKFLOW_EDGES` and
  `WORKFLOW_POINTER_REFERENCES` in `build.mjs` forward (each matches a `{{SKILL:X}}`, lazy-include or
  `tools/X.md` reference in its `from` source or transitive eager/lazy shared include closure) and
  in reverse (every internal-tool reference in that closure is declared), and accepts an edge's optional `mode` only when it is a resolver
  mode of the target (`MODE_TOOLS`); `assertSuccessorSetsReachExposedTools` fails when a
  `SUCCESSOR_SETS` entry other than `setup` is run by no exposed tool in its mode;
  `deriveSetupStatusProjection` fails when the projected `delegate` rows differ from the manifest or
  a `delegate` consumer reaches no exposed tool. The projection runs after spawn-site validation
  and resolves named workers from reached markers and the table's `role:` clauses, including
  shared, conditional and routed sites. Literal-tier sites add no named worker; incidental agent
  tokens, including prohibitions, add no dependency. Unknown reached sites or roles fail closed.
  Reachability and
  the row shape, including shared delivery and plan-publication handoffs, are described in [skill ownership](skill-ownership.md#shipped-ownership-projection).

- **Retired consumer-config guard (#166):** The hand-maintained root `README.md` and every
  Markdown file under `docs/user-guide/` are scanned for the retired
  `.effective-flow/config.json` interface. The path is accepted only in an explicitly allowlisted
  migration section, while the former negation pattern is rejected everywhere. Diagnostics name
  the file, 1-based line, and violation kind. The same pure detector,
  `findRetiredConfigDocViolations`, runs again in `stage-delivery.mjs` after documentation
  transforms, so the exact mechanically staged default-branch payload is checked rather than
  inferred from source files. Unit tests cover allowlist boundaries and diagnostics;
  `pnpm test:distribution` verifies the staged-payload rejection path.
- **ADR ownership-contract guard (#167):** `AGENTS.md`,
  `docs/developer-guide/configuration.md`, `docs/developer-guide/skill-ownership.md`,
  `src/shared/adr-convention.md`, and `src/shared/project-adr-convention.md` are scanned for stale current claims that Effective Flow
  deliberately or intentionally diverges, deviates, or conflicts with `effective-product` – the
  central skill that owns ADR craft – or that this skill requires immutable, numbered ADRs. An
  explicitly historical paragraph is accepted only when it also marks that premise as outdated or
  no longer a conflict. The guard intentionally excludes `docs/plan/archive/` and other
  historical records. The pure detector,
  `findStaleAdrContractClaims`, lives in `build-lib.mjs` and is covered in
  `test/build-lib.test.mjs`.

- **Include-target guard:** Every ` ```include ` fence must point to an existing
  `src/shared/<name>.md`.
- **Runtime-state writer guard (#165):** The pure `findRuntimeStateSafetyViolations` source
  analyzer walks tools and agents in source order, follows eager and lazy shared includes, and
  rejects an operational mutation below `.effective-flow/` unless the canonical
  `runtime-state-safety` fragment was loaded earlier. Read-only lookup is excluded. A marked
  setup-repair-only scope is evaluated only through setup, whose runtime marker additionally
  requires the sentinel, concrete-target, and tracked-state validations to precede the write.
  The analyzer recognizes both filesystem commands and operational prose such as write, persist,
  append, move, store, record, emit, and replace, while stripping clearly descriptive passive
  forms before matching; it does not rely on a writer allowlist.
- **Runtime-directory migration guard (#174):** The pure
  `findRuntimeDirMigrationViolations` analyzer reuses the ordered runtime-mutation traversal and
  rejects any operational mutation below `.effective-flow/` that can be reached before the
  `effective-flow-dir-migration` prerequisite. It follows nested shared writers, so loading the
  fragment late in a parent tool does not hide an earlier indirect write. The migration fragment
  is exempt from requiring itself; it carries no prose copy or marker write of its own, since
  `memory migrate-directory` performs both.
- **Memory-operation coverage guard (#176):** The pure `findMemoryStateContractViolations`
  analyzer walks the same ordered traversal on the source and again on the delivered, resolved
  text. A prose instruction that mutates `.effective-flow/memory.json` without naming a `memory`
  operation (`memory reserve`, `memory set-marker`, `memory migrate-directory`) is a direct write;
  every line naming one must follow the `## Memory operations` contract of `memory-state`, and
  the `effective-flow-dir-migration` prerequisite, loaded eagerly or through a lazy `when:`
  trigger that names memory, so the host reads both before the call.
- **Prose runtime-removal and record-write guard:** The pure `findProseRuntimeRemovalViolations`
  (`build-lib.mjs`) scans the runtime-state sources, and `build.mjs` aborts on a hit. It rejects
  a prose `rm`, `rmdir` or `unlink` whose operand names `.effective-flow/` or a legacy path
  (`.firmo`, `.sf-plugin`, `.sf-memory.json`, `config.json`; `git rm` of tracked remnants is
  exempt), and a line near `worktree-runs` that writes, renames or deletes a record without naming
  `worktree record-init`, `transition`, `remove` or `cleanup apply`. Runtime state and legacy
  paths leave the disk, and records change, only through those helper operations.
- **Lazy-include guards (#99):** (a) No fragment may be embedded in the same file both eagerly
  (` ```include `) **and** lazily (` ```lazy-include `) (otherwise the block would be loaded
  twice). (b) Every lazily referenced fragment must be delivered as `shared/<name>.md` for
  the built skill so that the load pointer resolves in an installed skill. The
  fragment set is the transitive closure, so a fragment named only from inside another deferred
  fragment is delivered and checked just the same. (c) No generated artifact may still contain a
  raw ` ```include ` or ` ```lazy-include ` fence. Nothing in a delivered skill explains either
  directive, so a surviving fence reads as inert prose and the deferred fragment is silently never
  loaded — `assertNoUnresolvedEagerIncludes` and `assertNoUnresolvedLazyIncludes` run on every
  rendered body, tool, agent, router, and shipped fragment alike. The pure check logic
  (`resolveLazyIncludes`, `collectIncludeNames`, `assertNoEagerLazyOverlap`,
  `findUnresolvedLazyIncludes`) lives in `build-lib.mjs` and is covered in
  `test/build-lib.test.mjs`.
- **Documentation-sync consumer guard:** `tools/build.md`, `tools/fix.md`, `tools/refactor.md`, and
  `tools/maintain.md` must each embed the `documentation-sync` fragment **eagerly**. A lazy pointer
  does not satisfy the guard: its `when:` condition could be judged inapplicable, which is exactly
  the skippable documentation phase this gate replaces. Only the eager core is required; its
  `documentation-sync-contract` detail fragment stays lazy and keeps the core out of the context
  budget. The pure `findDocumentationSyncViolations` checker and its
  `assertDocumentationSyncConsumers` wrapper live in `build-lib.mjs` and are covered in
  `test/build-lib.test.mjs`. The core fragment deliberately opens at heading level four: it is
  always embedded inside a consuming tool's `###` phase heading, so an `##` heading would make the
  following phases read as its subsections.
- **Execution-profile policy guard:** `build.mjs` loads `src/shared/execution-profiles.md` as a
  marked policy source and runs the pure `parseExecutionProfileContract` and
  `assertExecutionProfileContract` helpers before rendering. The guard requires exactly one pair
  of start/end markers for each of the ten policy tables and pins their headers, row order, closed
  vocabularies, legal state combinations, first-reason gate, terminal eligibility row, lifecycle
  transitions, fallback/control separation, correction rules, and transfer fields. A missing
  source, missing or duplicate marker, malformed row, duplicate or reordered decision, unknown
  value, or illegal combination aborts the build before any rendered output reaches the atomic
  `dist/` swap. Focused positive and mutation/error coverage lives in
  `test/execution-profile-contract.test.mjs` and `test/build-lib.test.mjs`. The policy remains
  separate from the rendered tier line: `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 are the only phases that lazy-load
  the policy fragment and request Fast, and the build output contains no sidecar, variant or inventory. Every Fast reference of such a phase must
  bind to one spawn-site marker, which must resolve to `deep-fast` alone and is the only site that
  renders the portable Fast tier line (the Fast tier line guard rejects it anywhere else).
- **Pilot-measurement projection guards:** The execution-profile contract is projected into
  `src/scripts/pilot-measurement-protocol.mjs`; `assertPilotMeasurementPolicyProjection` rejects
  drift in that closed policy subset. The same module exports a measurement-only documentation
  projection that deliberately excludes the execution-profile policy projection. The marked block
  in `docs/developer-guide/model-tiering-pilot-protocol.md` must contain exactly one fenced,
  one-line canonical JSON value between the two protocol markers.
  `parsePilotMeasurementDocumentationProjection` and
  `assertPilotMeasurementDocumentationProjection` reject missing or repeated markers, malformed
  fences or JSON, noncanonical serialization, key/order drift, and any value mismatch before
  rendering.
- **Plan-lint projection guards:** `src/scripts/plan-lint-core.mjs` owns the bilingual plan
  mapping and the template placeholders, and `src/shared/plan-contract.md` mirrors both as marked
  tables. `parsePlanContractMarkedTable` requires exactly one start and one end marker per table,
  a valid separator row, and no ragged row or line outside the table.
  `assertPlanContractProjection` compares the mapping table with `PLAN_CONTRACT_MAPPING` row by
  row and cell by cell. `assertPlanPlaceholderProjection` compares the placeholder table with
  `PLAN_PLACEHOLDERS` the same way, then checks it against the English template in `plan.md`
  Phase 3: that phase holds exactly one ` ```markdown ` fence, every bracketed template token
  is in the table and every table token is in the template, and the template's `**Result:**`
  value equals the table's review-result value. Placeholder tokens that an earlier template carried,
  such as the approval-view placeholder before it named glossary changes, move to the separate frozen
  `LEGACY_PLAN_PLACEHOLDERS` list in `plan-lint-core.mjs`. That list stays outside the one-to-one
  table projection and feeds the same bracket-placeholder detection as `PLAN_PLACEHOLDERS`, so
  `classifyPlanText` and `publicationMetadataFromText` still reject an unfilled legacy token in an
  older draft; `assertPlanPlaceholderProjection` fails on a legacy token in the placeholder table or
  in the template. Every failure message starts with `plan-lint projection:`.
- **Next-steps contract guard:** The pure `parseNextStepsTable`/`assertNextStepsContract` pair
  validates the marker-delimited edge table in `src/shared/next-steps.md`: exactly one start and
  end marker, the fixed `Tool | Condition | Then | Or` headers, a valid separator row, at most two
  edges per row, every edge cell a resolvable `{{SKILL:X}}` reference, and two-way coverage
  between the table's `Tool` column and the derived emitting-tool set
  (`count(src/tools/*.md) − |exemptions|`). The per-file fence check in `readSource` enforces the
  other half: a non-exempt `src/tools/*.md` lazily includes `next-steps` exactly once, an exempt
  one zero times. `findNextStepsDocViolations` then reconciles the same parsed edges against the
  table in `docs/user-guide/tool-flow.md`, row by row and column by column, after normalizing each
  side (`{{SKILL:X}}` resolved to its rendered Claude form, surrounding backticks stripped, `—`
  read as empty, cells trimmed) — so the shipped documentation page can never silently drift from
  the runtime contract it mirrors. The retrospective slot of `next-steps` is a contract rule
  outside the table, so the guard's invariant is unchanged: table targets are emitting tools, and
  `retro` and `focus` stay in `NEXT_STEPS_EXEMPT_TOOLS`.
- **Context-budget guard (#99):** The always-loaded core of **every** tool – the built tool file
  without the lazy fragments – stays under its own **individual ratchet**: the measured size plus
  **up to** ten lines of headroom. No tools share an allowance. Each tool declares its budget as
  `contextBudget: <n>`, the last frontmatter line of its own `src/tools/<name>.md`, unquoted. The
  build prints each measured size next to its budget, ordered by limit descending and then tool
  name ascending by code-unit comparison (the order is generated, not maintained), and aborts if a
  tool exceeds its limit, naming the tool, its size, and the limit. That printed size is the number
  to measure a budget against — the guard counts `split('\n').length`, one line more than `wc -l`
  on a newline-terminated file. Three guards keep the declarations honest, so a newly added tool
  cannot ship unmeasured: a tool with no `contextBudget` line fails the build (one build names every
  unbudgeted tool); a malformed line fails it naming the file — repeated, quoted, a block scalar,
  zero, negative, with a leading zero or sign, decimal or exponent, followed by a trailing comment
  or text, or not the last frontmatter line; and a non-tool source — `src/SKILL.md`,
  `src/agents/*.md`, `src/shared/*.md`, the set `CONTEXT_BUDGET_NON_TOOL_SOURCES` in
  `build-lib.mjs` — must not declare a top-level `contextBudget` in its frontmatter. Body text is
  never scanned. Rationale and how to raise a budget: "Context budget" below.
- **Router tool-list placeholder guard:** The `description` in `src/SKILL.md` must carry exactly
  one `{{TOOL_LIST}}` placeholder; any other count aborts the build and reports the number found.
  The list itself is generated from `EXPOSED_TOOLS`, and this guard is what keeps it generated:
  without it the placeholder can be deleted and the names written out by hand again, which is how
  the description had already drifted to advertise 19 of the 20 exposed tools.
- **Router tool-name data and its drift guard:** the build also writes the generated
  `scripts/router-tool-names.json` (`{schemaVersion, tools, aliases}`), built from `EXPOSED_TOOLS`,
  `DEPRECATED_TOOL_ALIASES` and `TOOL_SYNONYMS` (`aliases` holds both kinds);
  `tool-name-suggest.mjs` reads it for the router's case-insensitive
  match and typo suggestion. The distribution smoke check (`scripts/distribution-smoke.mjs`) is its
  drift guard: it compares `tools` with the shipped router's `argument-hint` and `aliases` with
  `TOOL_ALIASES` in `src/scripts/config-resolve-core.mjs`.
- **`catalogHint` guard:** Every tool listed in `TOOL_GROUPS` (exposed) needs a non-empty,
  strictly quoted `catalogHint` field – the line the router catalog shows per tool.
- **`TOOL_GROUPS` completeness guard:** Every exposed tool is in exactly one group; duplicates
  or a tool without a matching source file make the build fail.
- **Deprecated-alias guards:** Every entry in `DEPRECATED_TOOL_ALIASES` must not appear in
  `TOOL_GROUPS`/`EXPOSED_TOOLS` (an alias stays out of the catalog, the `catalogHint` guard, and
  `argument-hint`), its replacement must itself be an exposed tool, and its alias name must have a
  matching `src/tools/<alias>.md` source, since the rendered `{{DEPRECATED_ALIASES}}` router clause
  routes the retired name to that file.
- **Tool-synonym guards:** A synonym in `TOOL_SYNONYMS` is a permanent second name with no tool
  file. The build fails if a `src/tools/<alias>.md` source of that name exists (exposed, internal or
  deprecated) or if the target is not an exposed tool. The resolver divergence guard compares
  `TOOL_ALIASES` in `src/scripts/config-resolve-core.mjs` with `DEPRECATED_TOOL_ALIASES` and
  `TOOL_SYNONYMS` together, in both directions.
- **Version-drift guard:** The version string stamped into the built router
  (`<manifest version> (<git short hash>)`) must equal the build's version.
- **Stale-brand guard:** The retired product brand must not return. `findStaleBrandReferences` in
  `build-lib.mjs` reports every occurrence that is neither all-lowercase — the `firmo-` label
  prefix and slugs stay legal — nor inside the frozen `**Firmo project setup:**` marker, which is
  the one permitted spelling. Scanned are `build.mjs`, `build-lib.mjs`, every `src/` source, and
  the normative documentation enumerated in the guard: `AGENTS.md`, `README.md.src`, `README.md`,
  `docs/readme-theme.md`, `docs/adr/`, `docs/developer-guide/` and `docs/user-guide/`. A file's
  **name** is scanned beside its content, so a brand-carrying file name fails the build on clean
  content alone. Enumerating the documentation rather than walking `docs/` is what keeps the
  deliberate exclusions excluded: `docs/plan/` including its archive and `docs/review/` are
  historical records that legitimately carry the old brand, and shell scripts read the frozen
  capitalized repository environment alias.
  The guard's own block in `build.mjs` states each exclusion with its reason.
- **Doc landing-page guard:** If a README-required doc category
  (`docs/user-guide/`, `docs/developer-guide/`) contains at least one document, a `README.md`
  must be present there as a curated landing page (rule from `src/shared/doc-categories.md`);
  otherwise the build aborts. This way the mandatory technical entry point cannot vanish
  unnoticed. The pure check logic lives as `missingCategoryReadmes` in `build-lib.mjs` and is
  covered in `test/build-lib.test.mjs`.
- **Self-contained-agent-contract guard (#100):** Every agent description and every agent body
  is the complete runtime metadata and instruction basis of the subagent. Workers are launched
  with zero inherited turns when supported, otherwise the smallest supported history, so their
  contract and compact handoff cannot depend on sibling or ambient conversation context. The
  guard therefore aborts the build if an agent source
  (frontmatter **and** body) offloads its meaning onto another agent: history comparisons
  ("original agent", "same depth as the …"), relative-to-sibling scope ("… like the `<X>`
  reviewer/implementer/…"), or a cross-agent shorthand as a contract substitute ("As with
  `{{AGENT:…}}`"). A legitimate downstream handoff reference such as "tell
  `{{AGENT:code-validator}}` what to validate" stays allowed – only the "As with
  `{{AGENT:…}}`" form is blocked.
  The pure check logic lives as `findSelfReferentialContractPhrases` (with the blocklist
  `SELF_CONTAINED_CONTRACT_PATTERNS`) in `build-lib.mjs` and is covered in
  `test/build-lib.test.mjs`.

## Adding a tool or agent

This is the canonical procedure. [`AGENTS.md`](../../AGENTS.md), section "Adding a tool or agent",
keeps a short form of it and stays canonical for the two rules named there — the deprecated
forwarding alias a rename ships, and the `contextBudget` line every tool needs.

1. Create a new source file under `src/tools/<name>.md` or `src/agents/<name>.md`. For an agent,
   declare one top-level `tier:` in its frontmatter: implementers, reviewers and the
   merge-conflict resolver use `deep`, support roles `standard`. Its model and effort
   derive from `MODEL_TIER_MAPPINGS`, so do not add a `claude.model`, `claude.effort`,
   `codex.model` or `codex.model_reasoning_effort` field, and no `claude:` or `codex:` block. State the worker's limits (read only, no delegation) in its contract text and add it to `test/support/worker-capabilities.mjs`. The agent source is the canonical
   assignment — do not duplicate an exhaustive per-agent matrix in documentation.
2. To expose a tool via `/effective-flow`, add the name to exactly one intent group of
   `TOOL_GROUPS` in `build.mjs`; `EXPOSED_TOOLS` is derived from it, and the array/group order
   determines the catalog order in the router. An exposed tool also needs a `catalogHint`
   frontmatter field — strictly double-quoted, a single usage-oriented line.
3. Renaming an exposed tool is not a rename but a deprecated forwarding alias; that rule is
   canonical in [`AGENTS.md`](../../AGENTS.md). Mechanically it means an entry in
   `DEPRECATED_TOOL_ALIASES` in `build.mjs` (old name → new name) plus a matching
   `src/tools/<old-name>.md` source. The alias stays out of `TOOL_GROUPS`, and the generated
   `{{DEPRECATED_ALIASES}}` router clause is what still routes the retired name instead of
   printing the catalog. The deprecated-alias guards above enforce all three halves.
   For a permanent second name that was never a tool name, declare a `TOOL_SYNONYMS` entry instead
   (and the matching `TOOL_ALIASES` entry): it needs no tool file, prints no notice and has no
   removal horizon.
4. Add `contextBudget: <n>` as the last frontmatter line of the new tool source. How that number
   is arrived at — the built line count plus up to ten lines of headroom, read off the
   `Always-loaded core (lines/budget)` report rather than from `wc -l` — is canonical in
   [`AGENTS.md`](../../AGENTS.md); the guards are described under "Guards" above. Every
   `src/tools/*.md` is measured, internal ones included. A new tool fails the build until its own
   file carries a budget, and no second file has to change.
   Every tool source also carries one `{{STRUCTURE_GATE}}` line directly below its `# ` title; the
   structure-gate wiring guard fails an exposed tool, alias or reachable internal tool without it
   (`focus` is the one exception).
5. A new user-invocable tool opts into the next-steps contract deliberately, either way: add a
   ` ```lazy-include ` fence for `next-steps` plus at least one row for the tool's name in
   `src/shared/next-steps.md`'s edge table, or add the tool to the exemption set in `build.mjs`
   with a one-line reason. The build derives the emitting set as
   `count(src/tools/*.md) − |exemptions|` and fails on a non-exempt tool with no fence, a fence
   with no row, or a row for a tool without a fence — there is no silent third option that
   inherits "no recommendation". Any delegation site whose result returns to its caller, rather
   than handing the rest of the run to the receiving tool, carries the literal payload line
   `Next steps: suppressed`, so the caller emits the block once at the end instead of twice.
6. If the new tool delegates to a worker or performs its own analysis or exploration, embed the
   eager `delegation-mandate` include; every new agent embeds it as well. Only workflow/tool
   orchestrators start workers or analysis fan-out. Every agent is a leaf by contract text: the
   delegation mandate is the whole boundary, since built-in subagents offer no tool withholding.
   Worker launches use zero inherited turns when supported, otherwise
   the smallest supported history, plus the compact, self-contained handoff defined in
   [`src/shared/delegation-mandate.md`](../../src/shared/delegation-mandate.md). Every spawn
   instruction the tool writes carries a spawn-site marker and a row in the spawn-site table of
   `src/shared/model-tiers.md` (see "Model tiers"); a new worker role needs no row of its own,
   because a `role:` entry resolves to its `tier:`. Add the agent to the roster
   `test/support/worker-capabilities.mjs` with its rights. A new agent that runs commands that write
   also embeds the eager `worker-git-history` include after `delegation-mandate`;
   `test/worker-git-history-contract.test.mjs` enforces it. A new agent that edits files embeds the
   eager `worker-edit-path` include after `worker-git-history` (after `delegation-mandate` where it
   has none), and no other agent does; `test/worker-edit-path-contract.test.mjs` enforces it. An
   agent that does not edit states its limit in a sentence of its own body, which
   `test/worker-capabilities.test.mjs` requires.
7. If the tool writes into the repository or onto the forge, decide how it behaves in hidden mode
   (`visibility: hidden`, see [`configuration.md`](configuration.md#hidden-mode)). Its artifacts
   must stay under the forced local directories and out of every staged path. Its commit messages,
   branch names, pull-request text, and forge comments must not reference `.effective-flow/` or
   name Effective Flow. Forge comments go through the remote helper with `visibility` passed, so no
   marker is stamped. A step that can only work against a forge or external tracker stops before its
   first tracker access and names hidden mode instead of writing labels or markers.
8. Run `node build.mjs`. The guards described above cover missing sources, missing include
   targets, an agent without a valid `tier:`, a spawn site without its table row, a leftover `claude:` or `codex:` block, a missing or
   unquoted `catalogHint`, missing or duplicate `TOOL_GROUPS` entries, and a tool with a missing or
   malformed `contextBudget` line.

## Runtime scripts

Dependency-free script subsystems ship as consumer runtime code in the skill payload. The
`RUNTIME_SCRIPT_FILES` allowlist in `build.mjs` names every file: two-file subsystems, the
runtime-state helper's family (including `effective-flow-state-command-run-core.mjs`, the
`command-run` operations, with the `long-check-host-qualification.json` table it reads, and
`effective-flow-state-pr-watch-qualification-core.mjs`, the `pr-watch qualification` operation, with
the `t3-pr-watch-qualification.json` record it reads), the remote
tracker's family, the pilot measurement family, and the shared `process-runner.mjs`,
`runtime-state-guard.mjs` and `dated-name-allocation.mjs`, with the `system-state` and
`capability-specs` helpers' pairs among the pairs and the former's two CLI-less modules, `system-state-forms-core.mjs` and
`system-state-links-core.mjs`, among the shared ones; `canonical-json-core.mjs`, the neutral canonical-JSON
module `plan-approval-core.mjs`, `capability-specs-core.mjs` and `requirement-deltas-core.mjs` share, and
`requirement-deltas-parse-core.mjs`, the pure delta parse plan-lint and plan-approval import, belong
to no pair, and the `requirement-deltas` helper's pair is among the pairs. Each entry
point is an I/O boundary over testable core or protocol modules:

- **Config-resolve.** Invoke it as `node <skill-root>/scripts/config-resolve.mjs resolve` with one
  JSON object on standard input: `cwd` (an absolute path in the checkout the calling tool runs
  in), the required `tool` (the calling tool's own name), and `mode`, required only where a
  tool's successor set depends on it (`local` or `pr` for `iterate`, `local` or `remote` for
  `apply-review`); setup may pass `mode: "standard"` to skip locator step 0 when it
  resolves the tracked source of a hidden-to-standard switch. Every tool's first configuration read runs it through the shared
  `config-migration` fragment, and so do `pr` and setup's read path. It executes the config
  locator (steps 0–4, with steps 1 and 2 contained below the checkout root of `cwd` and steps 0
  and 3 below the verified `RUNTIME_STATE_ROOT`), decodes the table encoding, applies the
  hidden-mode forced values, and classifies every retired row as `stop`, `report` or `none` for
  the calling tool; [configuration](configuration.md#resolution-order-and-ownership) describes
  that behavior. It emits one `{ ok, operation, data }` envelope whose `data` carries
  `runtimeStateRoot`, `checkoutRoot`, `visibility`, `source`, `values`, `retired` and
  `diagnostics`, or `{ ok: false, operation, error: { code, message, details, retryable } }`
  with a `CODE: message` line on standard error. Exit 2 is invalid input (`INVALID_INPUT`), exit 3
  an unverifiable runtime-state root or an unsafe step-0 or step-3 file
  (`RUNTIME_ROOT_UNVERIFIED`, `RUNTIME_STATE_UNSAFE`), and exit 1 everything else, a failing Git
  query or a broken gitfile included (`GIT_FAILED`). It runs only read-only Git queries through an
  injected runner without a shell, writes nothing, and makes no network call. A `tool` that no
  successor set names resolves no successor and is reported as `unknown-tool`, while the deprecated
  alias `pr-review` resolves as `merge-gate` and the synonym `migrate` as `maintain`, so such a run
  gets its target's successor set.
  Consumers fail
  closed: a nonzero exit, an unparseable envelope or an unknown envelope shape stops the tool
  before its first configuration-dependent step, and no consumer falls back to reading the
  configuration through prose. The core is the single source of the root verification, the stem
  ranking, `HIDDEN_FORCED_VALUES`, `RETIRED_KEYS`, `SUCCESSOR_SETS` and `DIAGNOSTIC_CODES`; a
  build guard fails when a tool named in `SUCCESSOR_SETS` or the setup exemption has no
  `src/tools/<name>.md`, so a renamed tool cannot silently lose its retired-row stop. Both the
  `merge-gate` and `iterate` eval suites list the pair in their `LOAD_SET_SEEDS`, because their
  runs execute it at the first configuration read and no load pointer names it.
  A second operation, `no-ci-policy`, takes `baseRef` beside `cwd` and `tool: "merge-gate"` (a valid,
  safe branch name, else `INVALID_INPUT`), resolves the working checkout as above, reads the located
  setup document as a blob at `refs/remotes/origin/<baseRef>` in `runtimeStateRoot` (it fetches
  nothing; the merge gate fetches the base first), and compares the `mergeGate.noCiPolicy.*` rows
  of both. The base commit must locate the same setup source (marker, then scan; a step-3 source
  requires the base to locate none and to select the same transitional file), reading each entry's
  mode from its parent tree; a symlink or submodule on a consulted path, or another source, is
  `mismatch`; a missing exact ref `refs/remotes/origin/<baseRef>` or a missing file is `missing`;
  any other Git failure is a `GIT_FAILED` error envelope (exit 1), not a `data.noCiPolicy` outcome, which the merge gate treats
  as an inactive policy; `HEAD` is rejected as `baseRef`. Its `data.noCiPolicy` carries `configured`, `bases`, `unattended`, `invalid`, `baseRef`,
  `baseListed`, `baseComparison` (`equal`, `mismatch`, `missing`, `unreadable`, `hidden-self`,
  `not-applicable`), `active` and `reason`, beside the usual `data` fields. The merge gate, not the
  operation, decides run state, the check list and the head; see the
  [merge-gate no-CI policy ADR](../adr/merge-gate-no-ci-policy.md).
  Two further operations, `conflict-validation` and `review-fix-validation`, take the same `{ cwd,
tool, mode?, baseRef }` input and share one key-parameterized implementation: each has a fixed
  `GUARDED_ROWS` entry for exactly one row (`mergeGate.conflictValidation` and
  `iterate.reviewFixValidation`), applies the same base-blob guard, and reports `data.conflictValidation`
  or `data.reviewFixValidation` with an identical shape; the caller never supplies the key. A third,
  `candidate-validation`, does the same for `validation.candidateMode` (`data.candidateValidation`),
  with the run's resolved delivery base as `baseRef`.
- **Conflict-validation.** Invoke it as `node <skill-root>/scripts/conflict-validation.mjs
<operation>` with one closed-schema JSON object on standard input; the operation is the only
  argument. It prepares merge-gate's CI-backed `quick` validation of a conflict-resolution commit
  and decides nothing itself. `ci-detect` (`{ cwd, baseRef, base?, commit? }`) reads
  `.github/workflows/` and the root manifests of the commit of `refs/remotes/origin/<baseRef>`, or
  of the pinned `commit` (a full commit id, `commit-missing` when absent) instead, never the working
  tree, and reports per workflow its trigger evaluation for `base` (default `baseRef`), each job's
  matched test step with its normalized command (`pnpm run test` is `pnpm test`), the static
  expected instance set, the reasons that exclude a job, and overall `detected`, `undetected` or
  `unparsable`. A job is detected only when its step runs exactly the bare manifest test command
  (`package.json` `test` through npm, pnpm, yarn or `bun run`; `cargo test`, `go test`, `pytest`,
  `make test`) on an unfiltered `pull_request` trigger, without a condition, `continue-on-error`,
  a non-`bash` shell, another working directory, a dynamic matrix or a templated name, and only
  when every earlier step is on an allowlist of steps proven to leave the checked-out tree
  unchanged; anything unknown or not provably tree-neutral is `undetected`, so the conflict falls
  back to `full`. The allowlist is one default `actions/checkout`; `actions/setup-node` (`cache`
  absent, `npm` or `pnpm`); `pnpm/action-setup` without `run_install` or with `run_install: false`;
  `actions/cache` and `actions/cache/restore` whose every `path` is or lies below a known
  package-manager cache directory (`~/.npm`, `~/.pnpm-store`, `~/.cache/pnpm`,
  `~/.local/share/pnpm/store`, `~/.bun/install/cache`); and one
  metacharacter-free `run:` install of the test step's package manager,
  `pnpm install --frozen-lockfile --ignore-scripts --ignore-pnpmfile`, `npm ci --ignore-scripts`
  or `bun install --frozen-lockfile --ignore-scripts`. Each carries only its listed step keys and
  inputs, without expressions or an inherited `env` (`step-before-test`, `action-before-test`,
  `env-before-test`), and the test step only `name`, `id`, `run`, `timeout-minutes`,
  `working-directory` and `shell`, without a step `env` (`test-step-env`, `test-step-key`); why
  this repository's sharded CI needs the sharded contract is recorded under AD4 and AD6 of the
  [conflict-validation ADR](../adr/merge-gate-conflict-validation.md). That contract is accepted
  only with `conflict: true` or the Boolean `sharded: true` (the opt-in of `build`, `fix`,
  `refactor` and their setup proposal), and the result then reports `sharded: true`. A call with
  `sharded: true` also requires `opened` wherever the trigger lists `types`
  (`types-without-opened`), because those workflows open a new pull request. A job
  `container` or `services` entry is never provable (`job-container`, `job-services`).
  `ci-integrity` (`{ cwd, baseRef, commit?, tree }`, `tree` a full commit or tree id or `index`)
  compares, between that base or pinned commit and `tree`, the `mode type oid` entries of
  `.github/workflows/`, `.forgejo/workflows/`, `.gitea/workflows/` and every local reusable
  workflow or composite action (`action.yml` and `action.yaml`) they reference, recursively, and
  of the root manifests that define the test commands and `pnpm-workspace.yaml`, where a differing
  `package.json` still counts as unchanged when both sides parse with the same `scripts` and
  `workspaces` members; the staged tree is read from `git ls-files -s`, never
  through `git write-tree`. Its `status` is `ok`, `changed`, `unprovable` (an unparsable source, an
  unsafe reference, an unmerged index entry) or `missing`. An optional absolute `objectDirectory`
  lets `tree` live in a private object directory such as the diff-baseline one, with the real store
  as alternate. `ci-evidence-match` (`{ detection,
checks, headSha, event? }`, `event` `pull_request` by default or `push`) is pure and rejects a detected `detection` without its full `baseCommit`: evidence holds only when every detected job's complete,
  non-empty instance set appears once each as a completed `CheckRun` of the `github-actions` app
  for the expected `event` from the detected workflow path on `headSha`, concluded exactly
  `SUCCESS`. `quick-marker-scan` (`{ cwd, baseRef, headSha }`)
  reports as `found` and `commits` the commits from the merge base of
  `refs/remotes/origin/<baseRef>` and `headSha` up to `headSha` whose message ends with the trailer
  paragraph line `Effective-Flow-Conflict-Validation: quick`, the durable marker of a
  `quick`-validated conflict commit; a missing ref or head, no merge base, a shallow repository and
  an oversized range are `ok: false`, which the gate treats as found. The gate runs the scan in
  every Phase 4, whatever the conflict-validation ceiling resolves to, and pins
  `ci-detect` and `ci-integrity` to each marked commit. Workflow text is parsed in a declared YAML subset only (block
  mappings and sequences, one-line scalars and flow sequences of scalars, literal block scalars);
  anchors, aliases, tags, flow mappings, folded scalars and several documents make a file
  `unparsable`. Git access is read-only (`show-ref`, `rev-parse`, `ls-tree`, `cat-file -s`, `cat-file blob`,
  `ls-files -s`, and `merge-base` and `log` for the marker scan) with replace objects and lazy fetch
  disabled; the core imports `isSafeBaseRef` and the stripped Git
  environment from `config-resolve-core.mjs`, and the CLI injects that module's runner.
- **Setup-status.** Invoke it as `node <skill-root>/scripts/setup-status.mjs status` with one JSON
  object `{ "cwd": "<directory>" }` on standard input; `setup status` runs it. It imports
  `config-resolve-core.mjs` as a module: one `resolveConfiguration` call with `tool: "setup"` supplies
  the source and diagnostics, and one further call per `SUCCESSOR_SETS` entry classifies the
  retired rows, all through one process runner with the lock-free `gitBaseEnv`. It adds read-only
  ignore predicates per visibility (from a linked worktree it also probes the main checkout and
  reports `runtime-root-not-ignored`), applies the `skills` scopes to the generated
  `setup-status-owners.json` it locates through `import.meta.url`, and compares the installed SemVer
  from that projection with one anonymous `GET` to the published repository's
  `releases/latest` (fixed `User-Agent`, short timeout, capped body). It emits one
  `{ ok, operation, data }` envelope with the sections `configuration`, `retired`, `ignore`,
  `domainOwners` and `version` plus a top-level `setupFixable` and `setupForms` (the distinct
  `setupForm` of every setup-fixable finding: `setup`, `setup hidden` or `targeted`); an invalid
  source (setup Step 2 item 5) and a key a Targeted request refuses never name `targeted`; the
  field schema is the header comment of `setup-status-core.mjs`. Retired-row stops map per
  `(tool, mode)` onto the exposed tools through the projection's mode-aware workflow edges; a
  resolver tool no exposed tool reaches keeps its own name and is listed in `unmappedTools`. A
  resolver failure is a finding inside `data.configuration`, not an envelope failure; only invalid
  input (exit 2) and an internal failure (exit 1) fail the envelope. It writes nothing, and its
  frozen `REMEDIATIONS` map names a setup invocation form or a manual step for every
  `DIAGNOSTIC_CODES`, `CONFIG_RESOLVE_ERROR_CODES`, `ROOT_CHECKS` and `UNSAFE_REASONS` value;
  `test/setup-status-core.test.mjs` fails when the map and those exports diverge and proves
  byte-identical repositories, `.git/` included, after a run.
- **Delegation-envelope.** Invoke it as `node <skill-root>/scripts/delegation-envelope.mjs
<build|validate|check-return>` with one JSON object on standard input whose `cwd` is the verified
  `RUNTIME_STATE_ROOT`; input never travels as command-line arguments. `merge-gate` uses it for
  every delegation to `iterate`. `build` takes the control values, the ordered thread and body
  items, and an optional CI-repair instruction; `reviewId` and `threadId` may be JSON integers or
  strings and are normalized to strings. It mints the item identifiers and the boundary token,
  derives the item filter, and refuses a body carrying the delimiter, a body item whose review
  `url` or `author` is absent (`missing-provenance`, never a synthesized value), an empty body, or
  a protocol-shaped instruction. A present value the manifest cannot carry safely is not a refusal
  but an `UNSAFE_MANIFEST_VALUE` error, and malformed Unicode is `INVALID_PAYLOAD`. It serializes the six control lines (plus the optional, version-neutral `Authorized scope:` line a gate delegation always carries and, beside it, the optional `Review-fix validation: quick-candidate <baseCommit>` line, which a CI-repair instruction never carries), the manifest, the delimiter,
  and the body spans in one canonical order, checks its own output, and writes the message plus a
  manifest snapshot exclusively under `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/`. It
  returns the path, a `sha256:` digest, and the identifier → durable-key map. `validate` recomputes
  that digest before re-checking the structure against the snapshot, so text added to the file
  after `build` fails. `check-return` is the gate's receiver-side check of a returned `iterate`
  round against the validated envelope snapshot. It never scans the region below the delimiter for keywords. Failures come
  back as stable error codes with a nonzero exit code. The canonical envelope shapes, and the
  rationale for the minting order, the absence-check scope, the token and the helper itself, live
  in the lazily loaded `delegation-envelope-examples` fragment.
- **Merge-gate-handoff.** Invoke it as `node <skill-root>/scripts/merge-gate-handoff.mjs
<build|validate>` with one JSON object on standard input; input never travels as command-line
  arguments. `merge-gate` uses it for the delegated gate run: `build` takes the required handoff
  keys (`REQUIRED_HANDOFF_KEYS`) and any optional ones of the closed set, checks each value's
  format, resolves the runtime-state root with a read-only `git` call, writes the handoff file below
  `<RUNTIME_STATE_ROOT>/.effective-flow/merge-gate/` and returns the fixed spawn message naming the
  file and its `sha256:` digest. `validate` re-reads the file and fails on any drift. Other
  spawn-message text is data and never an input line or a restriction. Failures are stable error
  codes with a nonzero exit code.
- **Capacity-wait.** Invoke it as `node <skill-root>/scripts/capacity-wait.mjs
<schedule|bind|verify|forge-line>` with one JSON object on standard input. `schedule` computes the
  next retry delay (1, 2, 5, then 10 minutes, capped before the deadline and at the host's longest
  safe wait) or a stop reason; it never launches or sleeps. `bind` reads a waiting checkout's
  identity (root, branch, HEAD, in-progress merge, index, tracked and untracked content) through
  read-only Git calls and returns the `Capacity resume:` line; `verify` names every drifted field.
  `forge-line` renders the only capacity text a forge may carry. `capacity-wait-core.mjs` owns
  the `Capacity wait: budget=<minutes>m; deadline=<instant|unanchored>` line form, which
  `delegation-envelope` also carries as an optional, version-neutral line that `iterate` Phase 0
  parses fail-closed. `config-resolve` reports `validation.capacityWaitBudgetMinutes` as `minutes`
  (invalid value: an `invalid-value` diagnostic; unset: unreported). The classification is owned by
  `environment-signature-classes`, the retry, wait and resume contract by
  [`capacity-refusal-retry`](../../src/shared/capacity-refusal-retry.md).
- **Repair-attempt.** Invoke it as `node <skill-root>/scripts/repair-attempt.mjs
<scope-read|scope-check|attribute|post-check|record|evaluate|scope-bind|scope-release>` with one
  JSON object on standard input; it emits one `{ ok, operation, data }` envelope. `merge-gate` uses
  it for repair accounting and the authorized scope (the pull request's changed paths plus added
  test files, with the test globs owned here). A scoped `iterate` run binds that scope once in Phase
  0 with `scope-bind`, which writes `<RUNTIME_STATE_ROOT>/.effective-flow/runs/<runId>/iterate-scope.json`
  through the runtime-state guard and refuses a different scope for the same `runId`; `scope-check`
  then reads the scope by `runId` and `stateRoot`, and Phase 6 removes the record with
  `scope-release`. The git-read logic is deterministic and takes its process runner by injection,
  but the core is no longer stateless: it owns that record. The CLI runs the ref-only git reads
  through the injected `process-runner` and never fetches. Reads it cannot complete return
  `undetermined` codes. The operations are listed in the header comment of
  `repair-attempt-core.mjs`; the gate's call sequence is "Repair checkpoints" in
  `merge-gate-delegated-run`, and the report layout is the lazily loaded `merge-gate-repair-report`.
- **Delivery-selection.** `deliver` uses it to bind the selected staged or working-tree states to
  source `HEAD`, apply them to the refreshed base with conflict detection, and reconcile the exact
  resulting diff without emitting file content.
- **Diff-baseline.** Invoke it as `node <skill-root>/scripts/diff-baseline.mjs
<capture|render|compare|discard>` with one JSON object on standard input; it emits one JSON envelope and
  uses nonzero exit codes for structured failures. `build`, `fix` and `refactor` load its contract
  through the lazily loaded `diff-baseline` fragment. `compare` belongs to `review` and is defined in
  its lazily loaded `review-scope` fragment: it allocates a run directory like `capture`, takes a
  `source` of `working-tree`, `commit` (against its first parent) or `range` (base and head
  OIDs; the helper computes the merge base), and writes `diff.patch`, `paths.json` and, for commit
  and range sources, `commits.json`. `paths.json` holds the full lists `entries` (the path list),
  `untrackedPaths`, `indexOnlyPaths`, `dirtySubmodules` and `uncommittedPaths`; the result carries
  each cut to its first 20 items, their totals in `counts`, and `commitsCovered`, `currentHead` and
  `cleanAtReviewedHead` (`null` for the working tree). It reads the repository only; the snapshot of
  a working-tree source stays in the run's private store, and `discard` removes the directory. `capture` exclusively allocates
  `<RUNTIME_STATE_ROOT>/.effective-flow/runs/<RUN_ID>/diff-baseline/` (a same-second `SESSION_ID`
  collision gets a `-2`, `-3`, … suffix) and snapshots every non-ignored working-tree path into a
  tree object. `render` repeats that snapshot with the identical procedure, optionally limited to a
  literal path scope, and atomically replaces `diff.patch` and `paths.json` with the tree-to-tree
  delta and records its `currentTree` in `rendered-trees.json`. Given `sinceTree`, which must equal
  a `currentTree` an earlier render of the same handle recorded (else `INVALID_INPUT`), `render`
  instead writes only `delta.patch`, `delta-paths.json` and its recorded tree and returns only `deltaDiffPath`,
  `deltaPathsPath`, `currentTree` and `deltaEntries`, with the same `scope` handling and without
  touching `diff.patch` or `paths.json`; an equal tree yields an empty delta. `discard` removes
  `diff-baseline/` and its `runs/<RUN_ID>/` parent only when that is left empty. Every snapshot uses a private temporary index and a private object directory inside
  `diff-baseline/`, with the real object store attached read-only as an alternate. Every git call
  carries `GIT_OPTIONAL_LOCKS=0`, so the real index, stash, refs, `HEAD` and object store stay
  untouched and no call takes the real `index.lock`. Snapshots also pin `core.splitIndex=false`
  and an empty private `core.hooksPath`, so no split-index write and no hook reaches the real
  `.git/`. They pin `core.safecrlf=false`, so a line-ending round trip cannot abort the snapshot,
  and every helper git call runs with `LC_ALL=C`, so git's messages stay parseable. Both snapshots
  use the identical procedure, so filter, line-ending and sparse-checkout effects cancel out. The
  skipped-path check ignores only the literal macOS Git shim diagnostics for `DARWIN_USER_TEMP_DIR`
  and an anchored `/tmp/xcrun_db-` cache path with eight alphanumeric characters and `Operation not
permitted`, when Git exits successfully; a true unreadable file or directory still makes
  `capture` or `render` fail closed with its path, and any nonzero status remains a failure. `render` verifies `executionRoot` and
  `baselineTree` against the recorded `baseline.json` and fails closed when its baseline is
  missing instead of capturing again. The helper refuses before any write when `.effective-flow/`
  is tracked, not ignored, or reached through a symlink; directories are created with mode `0700`
  and files with `0600`. Three effects remain outside that boundary. Git may freshen the
  modification time of objects it finds in the real store through the alternate. A
  repository-configured clean or process filter writes to its own store; Git LFS, for example,
  copies snapshot content into the shared LFS store, an accepted side effect that `discard` does
  not remove. A same-user race that swaps a parent directory for a symlink between the chain check and
  a mutation is not excluded.
- **Remote-tracker.** Invoke it as `node <skill-root>/scripts/remote-tracker.mjs <operation>
[--apply]` with one JSON object on standard input. It emits one stable JSON envelope on
  standard output and uses nonzero exit codes for structured failures. The argv is closed: exactly
  `<operation>`, or `<operation> --apply` for a forge mutation, and anything else, `--apply` on a
  read included, is a usage error before standard input is read, so an allow rule's trailing `*`
  admits only the here-string. A long payload may instead use `{"inputFile": …}` for a SHA-256-bound
  file below `.effective-flow/remote-tracker/inputs/`. The CLI verifies the file before dispatch;
  a mutation dry run keeps it, and a consuming call removes it after verification. An abandoned
  dry run leaves its file until it is removed by hand. Mutations are dry runs unless `--apply` is present;
  provider CLIs are always executed as an executable plus argument array, never through a shell.
  The operation reference lives in `src/shared/remote-tracker-operations.md`; adding, removing or
  re-keying an operation requires a matching row, enforced by
  `test/remote-tracker-operations-reference.test.mjs`.
- **Pilot-measurement.** Invoke it as `node <skill-root>/scripts/pilot-measurement.mjs <operation>`
  with one closed-schema JSON object on standard input. The entry point emits one stable JSON
  envelope and uses nonzero exit codes for structured failures. The core owns guarded local
  lifecycle, record, detailed-trace, anonymous gate-observation, incident (`record-incident`),
  reconciliation, aggregation, evaluation, purge, and discard operations under
  `<RUNTIME_STATE_ROOT>/.effective-flow/model-tiering-pilot/`, plus the gate-observation
  capability files under `<RUNTIME_STATE_ROOT>/.effective-flow/pilot-observation-handles/`; the
  protocol module owns the
  immutable version, digest, limits, timing, metrics, gates, and enum registries. Reads never
  authenticate through an identity-bearing field; workflow, packet, and observation mutations use
  operation-scoped capabilities. `begin-baseline`, `begin-review`, `resume`, the reconciliation
  operations, `purge`, and `discard-generation` require explicit digest-bound confirmation;
  `activate` needs none, because the confirmed baseline is the consent, and returns `activated` or
  `not-ready` from its baseline checks. Detailed traces require explicit current-run consent. Besides the
  `merge-gate` observation, `build`, `refactor` and `fix` record their measured runs, call `activate`
  automatically in an enabled baseline generation's preflight, and record incidents through
  `record-incident`, all through `src/shared/pilot-measurement-workflow.md`; setup block 10
  (Guided or Targeted) runs the confirmed `begin-baseline` and `resume` actions through
  `src/shared/setup-execution-profiles.md`. No workflow run calls `begin-baseline` or `resume`. The
  exact developer contract and build-validated projection are in the
  [model-tiering pilot protocol guide](model-tiering-pilot-protocol.md).
- **Build-run.** Invoke it as `node <skill-root>/scripts/build-run.mjs <operation>` with one
  JSON object on standard input. The supported operations are `create`, `validate`, `bind-agent`,
  `authorize-execution`, `transition-execution`, `record-branch`, `prepare-completion`, `seal-delivery`, `handoff`,
  `record-return`, `retain-evidence`, `checkpoint`, `question`, `reply`, `resume`, `receipt`, `terminal`,
  `verify-terminal`, `continuation`, and `verify-continuation`; the operation name is the only argv
  value. The
  dependency-free core owns the versioned schemas, immutable source and request digests,
  execution-root and repository-identity checks, one-operation lock, bounded question/reply
  binding, active execution authorization/transition, completion transformation proof, delivery
  sealing, post-commit handoff, checkout-return proof, gate receipts, terminal verification, and
  the next-workflow projection. It writes only
  under `<RUNTIME_STATE_ROOT>/.effective-flow/build-runs/<run-id>/`, uses 8 KiB UTF-8 for the
  dispatch projection and 16 KiB UTF-8 for each control record, and fails closed on unknown fields,
  unsafe paths, content drift, foreign evidence, stale replies, or incomplete terminal gates.
  Validation gate receipts also take `limited` and `deferred-ci` (full suite left to pull request
  CI), both accepted only on a recorded `pr` lane and disclosed verbatim in the conclusion.
  Snapshots cover both unstaged file/directory replacements: verified regular-file ancestors leave
  old descendants missing; an ordinary stage-0 leaf identified by exact NUL-delimited index records
  can become a missing old leaf when replaced by a directory, with Git-listed new leaves observed
  separately. Present `160000` gitlinks and unsafe ancestors remain refused; conflict-stage regular
  files remain recordable, but ambiguous entries grant no directory-as-missing exception. The
  build-context basis readers keep their own tuple formats, while the drift observer matches actual
  helper checkpoint modes. Strict artifact/runtime checks and exported-file checks remain unchanged, as do full raw snapshot,
  exact manifest and execution-closure comparisons. The [build-run contract](../../src/shared/build-run-contract.md#questions-and-same-agent-continuation)
  owns these reader boundaries.
  The build caller remains the authority for user-channel provenance, approval and gate judgments;
  `build-run-core.mjs` proves identity and evidence but never grants consent or replaces the
  phases-2–7 workflow. `build-run-contract.md` is the caller/runner lifecycle contract and
  `build-delegated-run.md` owns the delegated phases and complete inline fallback. The helper is
  shipped through `RUNTIME_SCRIPT_FILES`; it is not a scheduler or a
  persistent capability store.

  `retain-evidence` is the bounded runtime-only evidence handoff. Its payload carries the common
  run controls, an exact `evidenceId`, and exactly one of `content` or
  `source:{root,path,digest}`. `content` must be nonempty, well-formed UTF-8 text without NUL;
  both forms are limited to 1 MiB of actual bytes. A source is checked against the caller's
  allowed single-file roots and copied byte-for-byte. The helper exclusively creates
  `evidence-<evidenceId>.txt` below the verified runtime run and returns the standard file
  reference, so callers never choose a write path. Committed Git evidence references are limited
  to the same 1 MiB: the helper checks the blob size with `git cat-file -s` before reading it and
  refuses a larger blob with `TOO_LARGE`. For example:

  ```json
  {"runtimeStateRoot":"/repo","repositoryIdentity":"/repo/.git","runId":"run-1","requestDigest":"sha256:<digest>","evidenceId":"final-plan","source":{"root":"/repo","path":"docs/plan/current.md","digest":"sha256:<digest>"}}
  ```

  Caller-supplied text is retained as text only: the returned digest identifies the retained bytes,
  not execution, a gate judgment, or delivery success. Retention is allowed after verified
  handoff only as runtime-only retention and is refused after terminal completion. Before
  `terminal`, a non-Git final plan must be retained from its source and the returned reference
  must be used; a caller attestation cannot replace the plan bytes. The normal nonzero/`ok:false`
  failure contract, runtime guard, operation lock, and exclusive-create collision rules apply.

  Before a caller reads bound artifacts or mutates project state, it follows the helper invocation
  and failure contract in [`build-run-contract.md`](../../src/shared/build-run-contract.md): the
  operation is the sole argv value, the JSON payload is the only stdin content, and a JSON
  `operation` field cannot replace the argv value. A nonzero exit, `ok:false`, missing or malformed
  envelope, including `INVALID_OPERATION`, stops the run without an implicit retry or inline
  fallback. `ABORT` is recorded only when the bound controls are valid.

  `authorize-execution` records an already resolved delivery mode and owning agent before setup;
  `transition-execution` binds the fresh receipt and lifecycle proof before baseline capture or
  worker writes. For a reused harness checkout, `authorize-execution` takes the caller's
  `reuseBase.branchSource`, accepts `existing` as is, re-derives `adopted` or `created` from the reuse
  facts of `worktree-reuse-facts-core.mjs`, refuses a mismatch with `AUTHORITY_MISMATCH` and records
  `branchSource`. Both start at the fresh base OID: an adopted branch behind it is fast-forwarded
  with `merge --ff-only`, a created checkout behind it moves there with `switch --detach` and its
  `creationOid` is that OID. `record-branch` verifies HEAD is still `creationOid` and issues the
  branch receipt once, right before its first commit, taking the checkpoint's `completionBasis` and
  `currentPlan` (optional `retainedFiles`) after the plan's archival. `prepare-completion` binds the existing independent-review and final-validation
  receipts before the approved plan receives its deterministic completion section and status/archive
  transformation. `seal-delivery` proves that staged paths and modes match that basis; changed
  product bytes require the independent marked `code-validator` formatting-only proof or renewed
  affected gates. `handoff` ends product authority after the verified commit, leaving only the
  existing runtime-only delivery/cleanup/pilot/completion outcomes; `record-return` proves an actual
  in-place checkout restore. The original agent handle is retained for the one allowed pilot
  finalization and is never persisted as a transferable capability.

  Completion preparation also retains the exact index. The paired `completionBasis`/`currentPlan`
  references carry the verified plan transformation through
  checkpoint/question/reply/resume, without carrying old gates across product or non-plan index
  changes. `seal-delivery` can preserve an unarchived plan only with the bound refusal evidence
  specified by the [build-run contract](../../src/shared/build-run-contract.md#preserve-acceptance-through-the-actual-completion-order).
  Its caller-observed route uses `retain-evidence`, adds no writer, and requires the terminal
  conclusion to disclose the refusal; byte identity does not prove a historical error occurred.
  An untracked original plan in a separately verified source checkout of the same repository can
  remain unpublished: handoff retains its actual bytes and origin for later verification without
  live-source access. This does not copy a plan into the execution manifest, grant source cleanup,
  or relax product, staged-tree, commit or acceptance checks.

  Optional `retainedFiles` binds a closed record for the three fixed user-file retention roles in
  the same lifecycle contract. Archive obstructions bind only the exact target or its independently
  verified blocking regular-file ancestor; symlink/directory types apply only at the target, binding
  opaque link text or a complete bounded directory inventory. Full raw snapshots/manifests remain
  unchanged; the separate `deliverablesManifest` excludes only exact proven non-product execution
  file/symlink leaves from commit requirements, never an entire path prefix. All plan exceptions bind
  root and path together. The completion pair carries this evidence through user gates
  without relaxing content bindings; live checks reject membership, type, full mode,
  byte/link-text drift and tracking/staging. Retained owned-checkout cleanup additionally binds the
  actual canonical lifecycle record and immutable creation identity through helper-generated
  `retainedOwnership`, rechecked at DONE with accepted cleanup status and released locks. Visible
  retained-item and checkout reports remain mandatory even for a Git-clean empty or ignored-only
  directory; no forced staging, publication or source cleanup is granted. The lifecycle contract owns
  the schemas and bounds.

  Normal archival can privately prove removal of an identical execution plan copy from its
  prepared regular-file manifest and exact matching stage-0 blob/mode. The original path must now
  be absent physically and from the full manifest/index; only its old metadata is excluded from
  gate carry and seal deletion classification. An external relative name alone gives no exemption.
  The [owning contract](../../src/shared/build-run-contract.md#preserve-acceptance-through-the-actual-completion-order)
  defines this derived identity proof; it adds no caller flag/schema, current-path ignore set or
  source-file ownership, and does not project raw snapshots or relax actual gates.

- **Concept facts.** Invoke it as `node <skill-root>/scripts/concept-facts.mjs <operation>` with one
  JSON object on standard input; both operations only read. `packages` takes `cwd`, `conceptDir`
  and `concept` and returns the concept's title, status and work packages with their `problems`
  (the exact-dependency check of the roadmap section contract); the deep concept review runs it
  before it sets `Elaborated`. `resolve` takes `cwd`, `conceptDir` and the requirement `text` and
  returns an `outcome`: `resolved` with the complete Concept package header line, or one of
  `not-a-handoff`, `ambiguous`, `concept-not-found`, `concept-unreadable`, `package-not-found`.
  `plan` writes a resolved line verbatim and never composes it. Exit 2 is `INVALID_INPUT`, 3
  `UNSAFE_PATH`, 1 anything else. `concept-facts-core.mjs` owns the concept parse that `overview` and
  `foundation` share and the confined concept-file reader that `overview` uses, and imports the header validator and formatter from
  `plan-lint-core.mjs`, never the reverse.
- **Plan-lint.** Invoke it as `node <skill-root>/scripts/plan-lint.mjs lint` with one
  closed-schema JSON object on standard input: `cwd` (the verified absolute root, which is
  `RUNTIME_STATE_ROOT` for a hidden-mode plan directory), `planDir` relative to it, and optional
  `files`. It emits one `{ok, operation, data: {files: [...]}}` envelope whose entries carry the
  mechanical plan-file facts — status and its reason, language, open-point count, acceptance-criteria
  presence, leftover placeholders, same-name duplicates between `<plan.dir>/` and its `archive/`,
  and the header values (`conceptPackage` and `conceptPackageError` for the optional Concept
  package header beside `baseBranch`/`baseBranchError`) — and uses exit 2 for `INVALID_PAYLOAD`/`INVALID_CWD`, 3 for `UNSAFE_PATH`,
  and 1 otherwise; a `\0` in any path is `INVALID_PAYLOAD`, a file swapped after the containment
  check is `UNSAFE_PATH`, and a dangling-symlink or non-directory `planDir` is `NOT_FOUND`. Every
  path is contained by realpath inside `cwd` and directly inside `<plan.dir>/` or
  `<plan.dir>/archive/`. Its callers — the clarification gate and `plan`, whose
  Phase 5 check reruns after Phase 7 formatting — fail closed: a nonzero exit, an unparseable
  envelope, `ok: false`, or a missing file entry never reads as a pass. The prose contracts stay normative, and the lazily loaded
  `plan-lint` fragment carries the caller contract. The core owns `PLAN_CONTRACT_MAPPING` and
  `PLAN_PLACEHOLDERS`; the build guards `assertPlanContractProjection` and
  `assertPlanPlaceholderProjection` fail on any drift against the marked mapping and placeholder
  tables in `src/shared/plan-contract.md`, and against the bracketed tokens of the English template
  in `plan.md` Phase 3.
- **Plan-publication.** Invoke it as `node <skill-root>/scripts/plan-publication.mjs <operation>`
  with one closed-schema JSON object on standard input; the operations are `scan`, `branch-name`,
  `assert-changeset`, `assess-base-move`, `publish` and `complete-branch`. Every operation takes an absolute `cwd`;
  `scan` takes a `planFile` or, each alone, a `conceptFile` or a concept run's `report` text;
  `scan` and `branch-name` accept any directory, and the Git operations require the repository
  root. An unknown key is `INVALID_INPUT` before any Git or forge call. It emits
  one JSON envelope and exits nonzero with `ok: false` on failure. `publish` and `complete-branch`
  are the unattended draft-pull-request core: they require `runState: unattended` and a GitHub
  remote, refuse hidden mode, and stay a dry run unless `--apply` is passed. `publish` also requires
  `runtimeRoot`, `passId`, `checkedBlobOid`, `formatted` and `expectedBlobOid`, and before any Git or forge write, on a
  dry run too, reads the Issue Buddy pass record: without a passed weakness check of this issue,
  plan path and blob it fails with `PLANNING_CHECK_MISSING`, after a stop with `PLANNING_STOPPED`,
  both with `details.state: "nothing-pushed"`. `formatted: false` requires `expectedBlobOid` to
  equal `checkedBlobOid`; `complete-branch` takes none of these five. A passing `publish` builds
  the single-file commit in a temporary index, pushes it without force to
  `<branchPrefix>/plan/issue-<N>` so the remote branch is the lock, and opens a draft pull request
  whose body ends with the shipped plan marker line and the non-closing `Refs #<N>`; it then
  reads the pull request back to confirm draft and marker. Callers pass no title, body or commit
  message, only `languageGit` and `languageForge` (`de` or `en`); `publish` and `complete-branch`
  derive the forge text from the verified plan bytes. The title is `docs: plan <plan H1>` (`docs:
Plan …` in German) cut to the 72-UTF-16-code-unit subject limit commitlint counts, never inside a
  surrogate pair; the commit message is that title alone,
  and the body is an implementation-follows sentence naming `#<N>`, `Plan: <path>`, the recommended
  workflow, the requirement summary (bounded to 600 code points) and the review result with its
  open-point count, then the marker line and `Refs #<N>`. A plan whose publication metadata fails
  gets no review paragraph. Each derived field is sanitized before use: only its first 4096 code
  points are read, then rounds repeat to a fixed point (at most five) that remove markup, HTML
  character references in any case and every remaining `&#`, square brackets, runs of three or more
  backticks or tildes, URLs (with a scheme, `//host` or `www.`), references (`#N` and `#` runs,
  `GH-N`), mentions (an `@` run) and the separator of a `BREAKING CHANGE` or `Release-As` footer
  (`:` or `#`). A `www.`, `GH-N` or `@` counts after anything but an ASCII letter or digit, so an
  e-mail address keeps its `@` while `_`, Markdown emphasis, shields none of them. A token
  that survives the rounds, or an empty title, is `PLAN_TEXT_UNUSABLE`; a summary that keeps one is
  dropped from the body instead. The derived text is checked before the base fetch (`publish`) or
  before any pull-request call (`complete-branch`), and every refusal on it carries
  `details.source: "derived"`; one caused by the base-move flag carries `"base-move-flag"`. The
  helper returns none of the text: a dry run reports only each field's length and `sha256`, and a
  `COMMIT_MSG_HOOK_REJECTED` or `PUSH_REJECTED` reports the hook's stderr, which may echo the
  message, only as `stderr: {length, sha256}`. An optional `baseMove` (an unresolved
  `assess-base-move` result whose `republish` is true, moving to exactly `expectedBaseOid`) adds
  one fixed English "Unresolved base move" paragraph between the derived prose and the marker.
  An optional `allowNewerBase: true` (only Issue Buddy's single assessed re-publish passes it)
  accepts a fetched tip that moved past `expectedBaseOid`: it requires `expectedBaseOid` to be an
  ancestor of the tip (`BASE_CHANGED`, `details.reason: "not-ancestor"`), refuses a plan path the
  tip already tracks (`CHANGESET_INVALID`), stops on a same-issue or invalid-identity plan file in
  `expectedBaseOid..tip` (`BASE_CHANGED` with `same-issue-plan` or `plan-identity`), builds the
  commit on `expectedBaseOid`, appends one fixed sentence to the flag (or, without `baseMove`,
  renders a standalone "Unresolved base move" paragraph) and returns
  `furtherBaseMove: {fromBaseOid, toBaseOid, commitCount}`, `null` when the tip did not move.
  Without it, a moved tip is `BASE_CHANGED`.
  `complete-branch` instead adopts an existing pushed plan branch: it asserts its changeset, scans
  the plan blob read back from Git, and opens the draft pull request. `scan` is read-only and also
  serves the interactive content check in `src/shared/plan-publication.md`: it reports findings by
  class, field and line, never by value, in two confidence levels. A high-confidence finding is
  always `blocking`; a lower one is `blocking` on an unattended run and `acknowledgeable` on an
  interactive one. The core also exports the pure `planBranchName` and `parsePlanBranch`.
  `process-runner.mjs` supplies the injected runner; the core spawns nothing itself. The runner
  has two additive options, both off by default, so remote-tracker behavior is unchanged: `stdoutBuffer`
  returns Git blob bytes unchanged, and `processGroup` bounds a call's whole process group (hooks,
  transport helpers, forge CLI calls).
- **Plan-approval.** Invoke it as `node <skill-root>/scripts/plan-approval.mjs <operation>` with one
  closed-schema JSON object on standard input; the operations are `view`, `receipt-write` and
  `verify`. The pair `plan-approval.mjs` and `plan-approval-core.mjs` follows the ordinary CLI/core
  pattern, and both files are in `RUNTIME_SCRIPT_FILES`. `view` extracts the single
  `## Approval view` (`approval-view-missing`, `approval-view-ambiguous` for more than one,
  `approval-view-over-budget` past 40 lines), normalizes it and returns the canonical text and
  digest. `receipt-write` stores the interactive receipt below `RUNTIME_STATE_ROOT`; it fails with
  `RECEIPT_WRITE_FORBIDDEN` (`reason: receipt-write-forbidden`) unless the call states an
  interactive top-level run, with `APPROVAL_NOT_OFFERABLE` for a blocked view and with
  `DIGEST_MISMATCH` for a digest that is not the current one. `verify` returns the shared decision
  from the receipt and, with a pull request, from the forge evidence of the remote-tracker's
  `pr-approval-evidence-read`, which the core reads through `remote-tracker-core.mjs`; it never
  queries the forge itself and reuses the trusted path checks of `plan-lint-core.mjs`. The optional
  `commit` input of `verify` (refused in hidden mode, `COMMIT_NOT_FOUND` for a commit absent from
  the repository) reads the approval view from `<commit>:<file>` instead of the working tree; it is
  the pre-delivery call of `autopilot`'s intent gates. The
  remote-tracker write path rejects the approval syntax with `INVALID_PAYLOAD`
  (`reason: approval-syntax`). The decision contract and the evidence model are in the
  [human intent approval ADR](../adr/human-intent-approval.md); the caller contract is
  `src/shared/plan-approval.md`, loaded lazily by `plan` Phase 7 and the plan-file branch of
  `review`. A `kind: concept` call binds the local repository ID even with a remote, and its `verify`
  refuses `pullRequest` with `INVALID_INPUT`; its offer sites and read contract are the "Concept
  approval" section of that fragment, loaded lazily by `concept` Phase 6 and the concept branch of
  `review`. `publish` of `plan-publication.mjs` reports the plan's `approvalDigest`.
  `kind: run-concept` is the run approval of a whole concept file for an unattended concept run. It
  takes the keys of `concept` and refuses `offer-check`, `pullRequest`, `commit`, `remote` and
  `hiddenMode: true` with `INVALID_INPUT`. Its digest covers the raw file bytes under its own
  serialization version `concept-file/v1`, its receipt is
  `.effective-flow/plan-approvals/run-concept-<artifactId>.json`, and its line is `Run approval:`.
  `view` blocks the offer unless the concept is `Elaborated`, its approval view is ready, it counts
  zero open points and its work packages have no `packageProblems`; `verify` compares the file
  alone, so a changed file is `stale`. `plan-approval` offers it as the third answer of the concept
  approval in `concept` and `review <concept>`.
- **Concept run approval.** Invoke it as
  `node <skill-root>/scripts/concept-run-approval.mjs <operation>` with one closed-schema JSON object
  on standard input. `approve` takes `role`, `runtimeRoot`, `cwd`, `conceptRunId`, `package`,
  `artifactDir`, `file`, `verdict` (`within-concept`, `extension-unavoidable`) and `reason` (at most
  300 characters); any role but `observer` fails with `OBSERVER_APPROVAL_FORBIDDEN` before anything
  is read. It needs an open run and an open plan whose `Concept package` header names the run's
  concept and that package, with zero open points, the review result `Approved` and a ready approval
  view, and writes `.effective-flow/concept-runs/<conceptRunId>/approvals/<package>.json`. `verify`
  (reads only) takes `runtimeRoot`, `cwd`, `conceptRunId`, `package`, `artifactDir`, `file`, `gate`
  (`entry`, `pre-delivery`, `publication`) and, except at `entry`, `commit`. It returns `approved`,
  `absent`, `stale`, `invalid` or `blocked`, always with `approver: observer` and never with a
  `source`, and prints an `Observer approval:` line; `entry` compares the whole plan file and the
  view, `pre-delivery` the view read from `commit`, and `publication` does the same for a closed run
  too and ignores a changed concept. `concept-read` (reads only) takes `runtimeRoot`, `cwd`
  and `conceptRunId` and returns the absolute `path` of the run's fixed concept copy. The run record
  `.effective-flow/concept-runs/<conceptRunId>/run.json` is only read here; the concept run record
  helper below writes it. The
  reader needs `schemaVersion` (`1`), `conceptRunId` (`cr-<UTC time>-<8 hex digits>`), `status`
  (`open`, `closed`), `repository` (the local repository ID) and `concept` with `artifactId`,
  `approvalDigest` (it must follow from `contentSha256`), `approvedAt`, `contentSha256` and
  `contentPath` (relative, inside the run directory); `pullRequest` (a positive integer) is
  optional, and it ignores further fields. `approve` runs the requirement-delta precheck, which the
  CLI injects, against the plan's Base branch. Error codes are
  `INVALID_INPUT` (exit 2), `OBSERVER_APPROVAL_FORBIDDEN` (exit 3) and, with exit 1, `RUN_NOT_OPEN`,
  `RUN_RECORD_INVALID`, `CONCEPT_COPY_INVALID` and `APPROVAL_REFUSED` (its `blocker` names the
  unmet condition, for failing deltas the precheck's own code with its `repair`). The caller
  contract is [`concept-run-rules`](../../src/shared/concept-run-rules.md).
- **Concept run record.** Invoke it as
  `node <skill-root>/scripts/concept-run.mjs <operation>` with one closed-schema JSON object on
  standard input. The pair `concept-run.mjs` and `concept-run-core.mjs` owns the record of a concept
  run; the decisions behind it are in the
  [concept run record ADR](../adr/concept-run-record.md), and each operation's input is listed in the
  CLI's header. Only the recorded observer writes (`NOT_OBSERVER`, exit 3; cooperative), and a
  package thread only consumes its dispatch. The observer's caller contract is the lazy fragments
  `autopilot-concept-{run,integration,restart,end,security-stop,parallel}`, which
  `autopilot <concept-file>` loads; `parallel` holds the two reviewer checks.
  `concept-independence-core.mjs` is their pure comparison of two packages by affected files,
  requirement IDs and capabilities (`affected`, `unclear` or `open`); it has no CLI and is imported by
  `concept-run-core.mjs`.
  - **Local run.** A run whose observer is a native Claude Code or Codex session (`observer.host`
    `claude-code` or `codex`, predicate `isLocalRun`); that session also runs every package stage
    itself, following `autopilot-concept-local`, which only such a run loads. `session-identity`
    (`runtimeRoot`, `cwd`, `host`; reads only) returns `{host, threadId, process}` from the
    environment and refuses with `INSIDE_T3_CODE` or `SESSION_ID_MISSING`. The same identity check
    covers every write of the observer and `run-next`, also in `concept-integration`,
    `concept-run-approval approve` and `concept-delivery order-append`; another session is
    `NOT_OBSERVER`. A start takes `runtimeMode` `full-access`, `restricted` (blocker) or `unknown`
    (notice `runtime-mode-unknown`) and refuses inside T3 Code and in a headless Claude Code session.
    At most one dispatch and one package are in progress. For the open stage `run-next` returns
    `continue-stage` with the package, stage, dispatch, checkout, ledger run and `notesPath`.
    A call with the same session ID while the stored process still lives is `OBSERVER_UNPROVEN`;
    `takeover` with the own ID as `oldObserver` and `sessionGone: true` resolves it, also for an
    opening without a record.
    `takeover` judges the old session by its recorded process, refuses with `OBSERVER_UNPROVEN` until
    that process is provably gone or `sessionGone: true` states what the user said, and with
    `HOST_MISMATCH` from another host; `run-prune` takes `sessionGone` likewise.
  - **Opening.** `start-check` (reads only) returns `ready` or `blocked` with every blocker: the run
    approval and the settings (no hidden mode, a GitHub or Gitea repository, a T3 Code thread in
    `full-access` or a local session as above, a usable delivery base, no claim of another thread). With `forgejo` it adds the
    notice `no-verified-merge-route`, which blocks nothing. `open` creates one claim file per concept,
    the fixed concept copy and, last, the run record; it refuses with `CONTINUE_REQUIRED` while a closed
    run with finished packages or a pull request has no successor. `continue` opens that successor,
    takes over finished packages, branch and pull request, settles open dispatches and finishes its own
    opening after a crash. A private finding this brings to light refuses it once
    (`SECURITY_STOP_FOUND`). `NOTHING_TO_CONTINUE` means that every package is finished and the final
    check reported. `takeover` makes another thread the observer on stated evidence that the old one has no running
    turn and no unsettled work (`OBSERVER_ACTIVE`, `OBSERVER_CHANGED`).
  - **Next step.** `run-next` (reads only, except that a local run's call can forget the process stored
    in the claim) returns one action, the first that applies:
    `finish-security-stop`, `collect` (a dispatch whose ledger closed or holds a finding),
    `continue-stage` (any other open stage of a local run), `pull-request`, `integrate`, `approve`, `check-independence`, `recheck-plan`, `implement`, `plan`,
    `wait` (T3 Code, with `openDispatches`), `final-check`, `paused` or `end`, with the skipped, waiting,
    queued (`{package, waitsFor}`), blocked and not-started packages. On T3 Code at most
    three threads run and three packages are between planning and `done`; a local run has one of each. When every planned package
    waits and nothing can go on, it fails with `RUN_STALLED`. `run-resume`, for a start by the user
    alone, is the only way out of `paused` and `blocked` and resets the repeat limits.
  - **Independence.** `independence-compare` (`package`) compares a planned package with every one it
    lacks a current answer for, stores `affected` and `unclear` answers and returns the `open` pairs
    for a reviewer. `independence-record` (`package`, `answers`, `finding`) stores the reviewer's
    answers; a `finding` other than `null` fails with `FINDING_REPORTED` and stores nothing.
    `recheck-prepare` (`package`, `headOid`) prechecks the requirement changes on the pushed head and
    either records `revise` or `blocked` or returns what a reviewer needs; `recheck-record` (`package`,
    `headOid`, `result` `valid` or `revise`, `reason`, `existingWeakness`, `finding`) records the
    verdict and takes `valid` only with `existingWeakness: "none"`. `RECHECK_NOT_DUE` means that no
    delivered package asks for a new check.
  - **Packages.** States are `open`, `planning`, `planned`, `implementing`, `implemented`, `done`,
    `paused` and `blocked`. `package-dispatch` (stage `plan` or `implement`) records a dispatch at a
    base commit and returns the control line `Concept run package: <conceptRunId>#<N> <dispatchId>` and
    the whole launch `message`, that line with the observer sentence below it; an implementation needs
    the plan commit as its base (`BASE_NOT_PLAN_COMMIT`), and `dispatch-launched` adds the thread ID or, with
    `declinedThreadId`, takes out a thread that declined because another one holds the dispatch.
    `package-collect` reads the thread's ledger through the dispatch receipt, verifies a reported implementation against Git and is the only writer of
    knowledge notes. Its `pending` answer for an open ledger with a wait carries `wait` with `overdue`.
    For a dead thread it closes the open ledger as `package-lost` and releases the
    implementation claim. For a used dispatch without a recorded thread it does so only with
    `threadGone: true`; `threadEnded` alone answers `pending` with the reason `thread-unknown`.
    `package-dispatch` also refuses with `THREAD_LIMIT`, `PACKAGE_LIMIT`, `PACKAGE_MUST_WAIT`,
    `INDEPENDENCE_UNKNOWN` or `RECHECK_REQUIRED`. `package-reject` blocks an unusable plan or
    implementation (`rejected`), or answers `revise` or `rework` when a requirement code that a
    delivery can cause (`delta-base-stale`, `delta-id-used`, `delta-id-retired`, `delta-unknown-id`)
    meets a delivery since the package's state; `package-collect` returns such a planning blocker to
    `open` likewise. `package-rework` returns a package once per stage (a material change or a failed
    integration) and names in `missedOverlap` the packages delivered since the implementation started,
    which then runs alone. `package-wait` marks an implemented package whose validation lacked test
    capacity, with the dispatches that held it; `run-next` offers the integration again once one of them
    has a result. A package and stage is handed out at most three times.
  - **Run facts.** `pull-request-intent` records a report's hash before the forge write,
    `pull-request-record` the one pull request and what its report names, `final-check-record` the
    checked head and its gaps, and `security-stop` the stop, after which dispatch, resume, pull-request
    record and final check are `SECURITY_STOP`. Further findings are kept beside the first
    (`furtherFindings`). `pull-request-intent` also refuses with `FINDING_UNCOLLECTED` or
    `THREAD_STATE_UNREADABLE` while a started thread's ledger holds a finding or cannot be read.
  - **Threads.** `dispatch-check` and `package-context` (read only) serve the launched thread: the
    first checks the dispatch against a clean linked worktree at its base commit and, for an
    implementation, returns the plan path, hash and rework reason; the second returns the fixed concept
    copy, the two plan header lines, the plan paths and notes of the other packages and the rework
    reason. From the archived plans of the integration branch it also returns `changedDecisions`,
    `followUpPlans` and `unreadablePlans`, which take precedence over those notes (`BASE_NOT_FOUND`
    when the branch is not fetched). `thread-wait` (`dispatchId`, `limitMinutes` from 1 to 110; reads only) is the observer's
    background waiter. A recorded wait that it saw as current and that runs out ends it early with
    `limit`. It reads every 30 seconds and exits 0 with `result` `security`, `run-closed`,
    `resolved`, `closed`, `invalid`, `not-started` or `limit`. Its caller contract is
    [`concept-run-thread-wait`](../../src/shared/concept-run-thread-wait.md).
  - **Inventory and end.** `run-read` returns the record, `run-list` every run of the repository with
    its ledgers and worktrees (for `overview` and `cleanup`), and `close` closes the run and releases
    the claim. `run-prune` removes one run's directory, an abandoned open run only with the same
    evidence as a takeover, every run with an open dispatch only with its thread's end in
    `endedDispatches` (`DISPATCH_OPEN`; the same check guards `continue`). An entry is a dispatch ID,
    `{ dispatchId, threadId }` or `{ dispatchId, threadGone: true }`, the user's statement that the thread
    no longer exists, which a dispatch with a recorded thread refuses (`DISPATCH_INVALID`).
    For a dispatch recorded without a thread, the ID alone counts only while its receipt is unused, which then revokes the receipt; a used one with an open ledger is refused as
    `thread-unknown` until one of the two objects is given. A closed ledger needs no entry.
    `run-prune` removes a run only when no open run continues it and its pull request is merged or
    closed or the chain has none; it answers `removed`, `missing` or `retained` with a reason. A private
    finding that settling a dispatch brings to light retains the run once (`security-stop`), and a
    `continue` that broke off before its record retains the run it names
    (`continuation-unfinished`). It removes no ledger and no worktree.
- **Concept integration.** Invoke it as
  `node <skill-root>/scripts/concept-integration.mjs <operation>` with one JSON object on standard
  input. The pair `concept-integration.mjs` and `concept-integration-core.mjs` does the Git work on
  the integration branch `<branchPrefix>/concept/<concept name>` and renders the run's report; it
  calls no forge and changes the record only through `concept-run-core.mjs`. Every operation but
  `branch-check` needs the recorded observer and, except for the two stage operations below, works in
  one worktree the run owns (lifecycle purpose `delivery`, the run ID as session).
  - `branch-check` (before a run exists): the branch is `free`, `own` or `foreign`.
  - `open`, `release`, `setup-record`, `validation-record`: the worktree, its `worktree.setup` and the
    head that passed validation.
  - `sync`, `commit-concept`, `commit-order`, `commit-plans`, `remove-plans`: remote commits and the
    observer's own commits on the branch.
  - `plan-start-branch` (`package`, `baseCommit`; local, without the remote): the branch
    `<integration branch>-plan-<N>-<12 hex>` a planning thread starts from, the same for the same
    commit (`COMMIT_NOT_PUBLISHED`, `START_BRANCH_CONFLICT`). Every later `plan-start-branch`,
    `commit-plan`, `open` and `release` deletes the start branches without an open plan dispatch;
    one that is checked out or moved is kept.
  - `commit-plan`, `integrate`, `push`, `mark-done`, `rollback`: one package, from its plan commit on a
    local package branch `<integration branch>-package-<N>-<k>` to the proven remote. `push` only
    moves the remote branch forward: it proves that the head descends from the remote commit just read
    and lets a lease refuse the push when the branch changed or vanished since. It needs the
    `data` of `requirement-deltas merge-check` as evidence, except for a branch that holds only the
    concept and open plans; `mark-done` is refused while the remote branch lacks the package head.
    `push` also refuses with `FINDING_UNCOLLECTED` or `THREAD_STATE_UNREADABLE`, and `integrate`
    records the dispatches open at its start.
  - `base-check`, `base-merge`, `base-record`: the comparison with the delivery base, its merge and the
    run's one conflict attempt. `resolved` needs a remote branch that contains the base
    commit the attempt merged (`BASE_NOT_MERGED`), whatever newer base the push already saw.
  - `report-render`, `report-apply` (change nothing): the report between its two markers, and a
    pull-request body in which it replaces the last one written. A hand-edited report is `edited` and
    left alone. The report reads each package's decisions from the record in its archived plan at the
    pushed head, from its implementation ledger while it is not integrated, or from the plan's machine
    block, and lists the marked ones first. A report that is too long drops parts in a fixed order
    (`clear-decisions`, `plan-summaries`, `commits`, `notes`, `close-decisions`, `details`), at last to
    package states, plan names and decision IDs; no ID is dropped. It leaves 4,000 characters free for
    the block of changed decisions. `REPORT_TOO_LARGE` from `report-render` means that the text outside
    the markers leaves no room even for the last form. A package implemented beside others gets a line
    with their numbers and the reason per pair (after a later check found otherwise, both the reason
    relied on and the later one), and one with a missed overlap, blocked or not, a line naming the
    others; the reasons go with the `notes` stage, the numbers stay.
  - `stage-checkout` (`dispatchId`; a local run only, `NOT_LOCAL_RUN` on T3 Code): the worktree of
    an unused dispatch at its base commit with a lifecycle record, a planning stage on its own branch
    and an implementation on the package branch. A repeated call returns the same checkout.
  - `release-stage-checkouts` (a local run only; no open dispatch, else `DISPATCH_UNRESOLVED`):
    removes the stage worktrees of finished packages whose work is on the pushed branch and returns
    the others as `kept` with a reason. Run it before `close`, never after a security stop.

  A recorded security stop refuses everything but `mark-done`, `rollback` and `release`. The push needs
  one admitted approval for every plan of the delivery order: the observer's for a package plan, a
  person's for an entry with `revises`.

- **Concept decisions.** Invoke it as
  `node <skill-root>/scripts/concept-decisions.mjs <operation>` with one JSON object on standard input.
  The pair `concept-decisions.mjs` and `concept-decisions-core.mjs` gives the scored decisions of a
  concept run their IDs `<package>-D<n>` and calls no forge. Decisions about a local-only finding are
  neither numbered nor recorded; those about the run's bookkeeping (S-INC, S-PRC) get no ID.
  - `record` (`runtimeRoot`, `cwd`, `runId`, `planPath`): writes the record of an open package ledger
    into the plan's completion section, between two marker lines, in the plan's language. A repeated
    call replaces it. A text with a content finding is replaced by a fixed note.
    `PLAN_DECISIONS_MISSING` means that the ledger lacks decisions of the plan's machine block.
  - `find` (`cwd`, `base`, `head`, `artifactDir`, `id`, optional `concept`; reads only): `found`,
    `unknown-id`, `not-delivered`, `no-record`, `several-records` or `unreadable`, from the archived
    plans the branch adds or changes.
  - `change` (`cwd`, `planPath`, `id`, `choice`, `reason`, optional `followUpPlan`, `check`): adds a
    person's change under the decision; `check: true` validates without writing.
  - `changes-render`, `changes-apply`: build the block of changed decisions for the pull-request body
    and place it outside the report markers. It shrinks to a short form, or is skipped, at the length
    limit.
  - `pull-request-check`: whether the branch belongs to a concept run, by archived plans with a decision
    record, its delivery order or a local run that recorded the pull request, never by the body. A plan
    that only names a concept package, implemented without a run, does not count. A file that cannot be
    decoded counts when its bytes hold a record marker.
  - `files-begin`, `files-wrote`, `files-clean` (`runtimeRoot`, `cwd`, `owner`, `item`, `paths` but for the
    last): the files helpers write for one item of a round, in `.effective-flow/concept-run-items/`. `files-wrote`
    follows only a call that wrote, with the hash that call reported as `sha256` where it reports one. An
    item without a commit is cleaned only where a file still holds what the last call wrote and nobody
    staged another version; every other file stays and is named in `left`.
  - `commit-intent`, `commits-check`, `commits-settle`: the private record of the commits `iterate`
    makes on a concept pull request, in `.effective-flow/concept-run-commits/`. A commit is own when its
    parent and tree were stored before it was made.

  The pre-delivery `intent-gate` of a concept run refuses (`DECISIONS_NOT_RECORDED`) a delivery head
  whose archived plan does not hold exactly the ledger's decisions with an ID. It writes nothing then, so
  one more commit of the plan can repair the record before a head is fixed.
  `autopilot.mjs package-result-record` repeats the check for the verified head. For that record a
  concept-run ledger keeps every option with its score and always the strongest alternative. `build`,
  `fix`, `refactor` and `docs` call `record` under
  [`concept-run-rules`](../../src/shared/concept-run-rules.md), "Decision record". The `iterate` side
  is the two lazy fragments
  [`iterate-concept-pull-request`](../../src/shared/iterate-concept-pull-request.md) and
  [`iterate-concept-decisions`](../../src/shared/iterate-concept-decisions.md). Tests are
  `test/concept-decisions-core.test.mjs`, `test/iterate-concept-decisions-contract.test.mjs` and the
  change in `test/concept-run-end-to-end.test.mjs`.

- **Concept delivery.** Invoke it as
  `node <skill-root>/scripts/concept-delivery.mjs <operation>`
  (`order-append`, `order-append-follow-up`, `requirement-check`, `confirmation-view`,
  `confirmation-write`) with one JSON object on standard input. The pair `concept-delivery.mjs` and
  `concept-delivery-core.mjs` owns the delivery order file
  `<plan.dir>/archive/<concept>.delivery-order.json`, the fold of its plans, the publication evidence
  and the final confirmation in
  `.effective-flow/concept-runs/<conceptRunId>/confirmations/<PR number>.json`. Its caller contract,
  [`concept-delivery`](../../src/shared/concept-delivery.md), is reached through `lazy-include`
  pointers and states the inputs, rules and results. `requirement-deltas-merge-core.mjs` imports the
  core, so the core imports only the pure delta parse among the requirement-delta modules, and the
  CLI injects `prospectiveSquashCheck` of `requirement-deltas-forge-squash-core.mjs`.
  `confirmation-view` also returns `plans[].withdrawals` (author, null for a deleted account, and
  time), `withdrawalsDigest` over them and `storedConfirmation` (the state of an existing record);
  none is part of the confirmation digest or the record. `confirmation-write` takes the shown
  `withdrawalsDigest` as `confirmedWithdrawals` and refuses with `WITHDRAWALS_CHANGED` when the
  withdrawals differ by then. `order-append` takes the observer's `threadId` (`NOT_OBSERVER`
  for another one) and refuses a `commit` that is not in the history of the checkout with
  `COMMIT_NOT_IN_CHECKOUT`.
  `order-append-follow-up` adds the uncommitted follow-up plan of a changed decision with the decision
  ID in `revises`, for the newest run here that recorded the pull request; it needs a person's receipt
  (`PERSON_APPROVAL_REQUIRED`). `requirement-check` (reads only) fails when a planned commit changes a
  requirement or delta section that no approved follow-up plan covers, or adds, changes, deletes or strips
  an open plan with deltas. A spec brought back to exactly the text of its approved plans passes and is
  named in `restored`. An entry with `revises` passes the publication check only with a person's receipt
  and no withdrawal, for a plan `iterate` wrote (`not-a-follow-up-plan`) that the change entry of its
  decision links to and that no run record holds as the plan of a package; such a plan without `revises` is
  `follow-up-plan-without-decision`. Its other refusals are `follow-up-approval-required`, `follow-up-approval-withdrawn` and `pushed-entry-changed`, which the
  observer answers by stopping the pass. An older installed version reads a file with `revises` as
  malformed.
- **Issue plan.** Invoke it as `node <skill-root>/scripts/issue-plan.mjs <operation>` with one
  closed-schema JSON object on standard input (`cwd`, `planDir`, `baseBranch`, `references`,
  optional `runtimeRoot`); the operations are `lookup` and `gate`. Both fetch the target branch, and
  the branch a linked plan's `**Base branch:**` header names, and only read; `plan.base` states the
  branch each plan targets. `lookup` finds the open plan whose header names each issue, on the target first, then
  in the open same-repository plan pull requests. `gate` adds `verify` of the plan-approval core and
  returns `route: true` or one skip reason. A failed Git or forge read is `blocked` with its
  blocker, never an empty result. The core exports the pure `lookupOutcome` and `gateDecision`, and
  `readPlanInventory` with `linkedPlans` for consumers that need every linked plan, whatever its
  status. The caller contract is `src/shared/issue-plan-gate.md`, used by `apply-issues` and
  autopilot's issue source.
- **Issue state sync.** Invoke it as `node <skill-root>/scripts/issue-state-sync.mjs <discover|plan|apply|advance>`
  with one closed-schema JSON object on standard input (`cwd`, `planDir`, `baseBranch`, `entries`,
  optional `runtimeRoot`). `plan` only reads and returns the ordered writes that mirror each issue's
  published plans; `apply` reads again and performs them. `discover` takes no `entries` and lists the
  issues a reconciliation visits, grouped by the branch their plans target, read-only; a truncated
  result continues at its opaque `cursor` and `deliveryCursor`. It reads the merges after a mark kept
  per repository, target branch and plan directory in runtime state under
  `.effective-flow/issue-state-sync/` by `issue-state-sync-mark-core.mjs`, and reports a failed read
  of one candidate as `failures` instead of blocking; a failure tied to a known issue holds no
  mark, while `hold` is kept for a failure before any issue is known. `advance` moves that mark
  after cleanup applied what discovery found, only while the stored mark is still the `from` that
  discovery started from. It derives the stored delivery entries (pure `storedEntries`: a delivery
  with its pull request and commit, kept until it settles, its issue is closed and fully
  delivered, or GitHub reports it `TARGET_NOT_FOUND`, surfaced as the `issue-not-found` skip; a
  carried-out but unsettled one keeps its event on an external tracker or beside a `writable: false`
  result, else its issue alone stays) from
  the per-entry `results` and the discovered `deliveries` it is given, beside the caller's `hold`
  and `unsettled`; it writes runtime state only and is never allow-listed.
  `issue-state-sync-core.mjs` is the pure
  projection (record, labels, closing, rendering, write order), `issue-state-sync-forge-core.mjs`
  gathers its facts and runs the writes through the remote-tracker core,
  `issue-state-sync-discover-core.mjs` is `discover`, and `issue-state-sync-session-core.mjs` holds the
  configuration and reads both share. It verifies approvals with
  the plan-approval core's module-only `forgeOnly` option, so a local receipt never reaches an
  issue. Failed forge reads and writes are reported per issue; only an invalid input or an unusable
  configuration fails the call. The caller contract is `src/shared/issue-state-sync.md`; its
  transition table names the one writer of each event, and every caller loads it lazily. Rationale:
  [plans only in files](../adr/file-only-plans-issue-state-sync.md).
- **System-state.** The reading layer is the compact description of a project's domain language and
  architecture that `plan`, `review`, `build`, `triage`, `backlog-audit` and `plan-review` read at
  orientation. `src/shared/system-state.md` is its single owning contract and is reached only
  through `lazy-include` pointers; it holds the layout (`<system.dir>/index.md`, `glossary.md` and
  `architecture.md`, with ADRs staying in place as one-line summaries in the entry), the file forms,
  the line budgets, the trust rule, the read order, the hidden-mode handoff and the fallback, so none
  of them is repeated here. The architecture overview is a file of this layer, not the `overview`
  tool. Invoke the helper as `node <skill-root>/scripts/system-state.mjs <operation>` with one JSON
  object on standard input; the pair `system-state.mjs` and `system-state-core.mjs` follows the
  ordinary CLI/core pattern. The core delegates the Markdown helpers and form rules to
  `system-state-forms-core.mjs` and link resolution to `system-state-links-core.mjs`, two modules
  without a CLI of their own; all four files are in `RUNTIME_SCRIPT_FILES`. `read` is one composite
  call: it resolves `system.dir` (default `docs/system`, applied in the core because the
  configuration resolver applies no defaults; `.effective-flow/system` forced in hidden mode, where
  reads go through the runtime-state guard against `RUNTIME_STATE_ROOT`), reads the entry, resolves
  its links, and returns the sections named in `sections`; with `oid` it reads the configuration row
  (through `locateConfigurationAtCommit` of `config-resolve-core.mjs`, the resolver's base locator),
  the files and the link targets at that commit. `check` returns the same per-file records plus
  comparable `failures[]` keys, with `baseOid` for the base comparison the documentation sync
  verdicts use. `check` resolves the links of every line, also past the budget, while `read` stays
  budget-limited. The call status is `unsafe-path` (with reason `config-unprovable` when an `oid`
  read cannot prove the configuration's location) or `config-error`; each file gets one of
  `unsafe-path`, `unreadable`, `absent`, `over-budget` or `ok`. Content always comes back in a
  quoted-data envelope whose fixed preamble covers every field carrying layer text, never as bare
  text, with hidden `root: system` paths relative to the hidden system directory and hidden
  `root: adr` paths relative to the hidden ADR directory, named by the envelope's `adrDir`, and a
  non-`ok` status, a truncation or a dropped link leads to targeted discovery, never to a stop.
  Standard-mode layer files are read through their own `O_NOFOLLOW` descriptor with a byte cap;
  for the hidden Markdown reads, `readRuntimeInputFile` in `runtime-state-guard.mjs` gained a `format` option
  (`json` by default, `text` for the decoded text) and a `maxBytes` option checked against the
  opened file (default `MAX_INPUT_BYTES`; the layer passes its byte cap), so its JSON callers are
  unchanged. The numeric line budgets
  are the `LINE_BUDGETS` constants in `system-state-core.mjs`, stated in
  `src/shared/system-state.md` and kept in step by the contract test.
- **Capability specs.** Small spec files below `<system.dir>/specs/` carry high-value normative
  behavior with stable, language-neutral requirement IDs; their location, file form, marker table
  and ID syntax are the "Capability specs" section of `src/shared/system-state.md`, and the budgets,
  codes and canonical form are `src/shared/capability-specs.md`, which that section reaches through
  a `lazy-include` pointer so orientation reads never load it. Invoke the
  helper as `node <skill-root>/scripts/capability-specs.mjs <check|canonical>` with one JSON object
  `{cwd, tool, mode?, oid?}` on standard input; the pair
  `capability-specs.mjs` and `capability-specs-core.mjs` imports the layout resolution
  (`resolveSystemLayout`), the guarded per-file reads (`readWorkingFile`, `readCommitFile`,
  `readHiddenFile`) and the commit reader's tree listing from `system-state-core.mjs`, the fence
  scan from `system-state-forms-core.mjs`, and `canonicalJson` from `plan-approval-core.mjs`, so it
  copies none of them. `check` returns per spec file `status` (`unsafe-path`, `unreadable`,
  `invalid`, `over-budget`, `ok`), `lineCount`, `requirements`, `retired` and `diagnostics[]`, the
  repository-wide `diagnostics[]`, `valid`, and `failures[]` keyed by `[path, code, subject]`, never
  by line number. The closed codes are `spec-unsafe-path`, `spec-unreadable`, `spec-over-budget`,
  `spec-invalid-header`, `spec-invalid-id`, `spec-duplicate-id`, `spec-retired-id-reused`,
  `spec-missing-scenario`, `spec-missing-when`, `spec-missing-then`, `spec-mixed-markers` and
  `spec-unterminated-fence`. `canonical` covers every requirement of the effective spec set: per
  well-formed requirement the `capability-requirement/v1` record and its SHA-256 `hash`, which
  package 8's delta preconditions import as `canonicalRecord` and `requirementHash`, and every other
  one in `withheld[]`. The golden hashes of `test/fixtures/capability-specs/` pin the serialization,
  including the oxfmt round trip of an emphasis-bearing spec. An example: `check` on a set where two
  files define `BILL-001` returns `valid: false` and one failure per file with key
  `["docs/system/specs/<file>.md","spec-duplicate-id","BILL-001"]`.
- **Requirement deltas.** A plan's `## Requirement deltas` section (German `## Anforderungsdeltas`)
  states every normative change to the capability specs; its section form, the operations `add`,
  `modify`, `remove` and `rename`, the failure codes and the sync-gate verdicts are the single
  contract `src/shared/requirement-deltas.md`, reached through `lazy-include` pointers from
  `plan`, `plan-review`, `plan-approval`, `plan-archival`, `documentation-sync-contract` and merge
  and publication workflows; the
  operations, their inputs and outputs are stated there, not here. Module layering:
  `requirement-deltas-parse-core.mjs` holds the pure half (parse, payload, failure codes,
  preconditions) and is the only delta module `plan-lint-core.mjs` and `plan-approval-core.mjs`
  import; the pair `requirement-deltas.mjs` and `requirement-deltas-core.mjs` adds the target reads,
  the writes and the spec-set comparison, importing plan-lint and plan-approval statically.
  `requirement-deltas-merge-core.mjs` implements the pinned merge-time comparison and approval
  checks; the [merge decision](../adr/merging-requirement-deltas-in-the-delivery-branch.md)
  explains its delivery boundaries. Its `merge-check` takes the optional input `publication` (`{}`
  or `{"pullRequest":<number>}`, only with `route: forge`), which is ignored without a changed
  delivery order file; with one, the result carries `authority: "publication"` and permits a push
  only. `requirement-deltas-hidden-core.mjs` owns the private
  pending records and replay journal for hidden deliveries. `requirement-deltas-delivery-core.mjs`
  supplies fresh delivery evidence and invokes the guarded delivery operations.
  `requirement-deltas-forge-squash-core.mjs` is the provider-neutral qualified squash route
  (qualification, attempt claim, verification and `forge-squash-eligibility`). Each provider has an
  adapter: `requirement-deltas-forge-squash-github-core.mjs` (historical target proof from the
  `MergedEvent`) and `requirement-deltas-forge-squash-forgejo-core.mjs` (Gitea, named after the
  tracker provider `forgejo`; it reuses the tracker's transport and verifies by reachability).
  `forge-squash-merge` takes the current title as `mergeSubject`; a `forge-policy` refusal for a
  different subject alone carries `cause: "subject-differs-from-title"`.
  `requirement-deltas-forge-attempt-core.mjs` holds the PR-scoped attempt and verdict across
  sessions: schema 1 records GitHub attempts, schema 2 Gitea attempts. The
  `plan-approval.mjs` entry injects the core's precheck into `view`. `canonical-json-core.mjs` is
  the serialization `plan-approval-core.mjs` and `capability-specs-core.mjs` share. The runtime
  modules are in `RUNTIME_SCRIPT_FILES` and pinned by the distribution smoke suite.
- **Verification evidence.** Invoke it as `node <skill-root>/scripts/verification-evidence.mjs <operation>`
  with one closed-schema JSON object on standard input; the operation is the only argument, and an
  unknown one is rejected before stdin is read. The operations are `evidence-build`,
  `evidence-parse` and `evidence-render`; it emits one JSON envelope and exits nonzero with
  `ok: false` on failure. It is read-only: every Git call carries `GIT_OPTIONAL_LOCKS=0`, runs with
  replace objects and lazy fetch disabled (`--no-replace-objects`, `GIT_NO_REPLACE_OBJECTS=1`,
  `GIT_NO_LAZY_FETCH=1`) and only reads objects, and `evidence-build` may read the verified tree from a private object store
  (`objectDirectory`, such as the diff-baseline one) with the real store as alternate. A record
  binds results to content, not to a commit: its `contentDigest` is the SHA-256 over the sorted
  `git ls-tree -r` entries of the verified tree, excluding the run's own plan file and its archive
  path (`planPaths`, validated against `planDir`, always empty in hidden mode). `evidence-render`
  resolves `<head>^{tree}` itself, accepts no caller tree, and returns `current` with the results
  table only on an equal digest, otherwise `stale` with one notice line. The record is a closed,
  versioned schema, canonical JSON as unpadded base64url, limited to 20 checks, text fields of at most
  80 (`check`), 160 (`scope`) and 160 (`limitation`) characters, and 6144 encoded bytes. Text
  fails closed and is never redacted: a field that spans several lines, carries a control, invisible
  format or private-use character, or breaks one of the ordered forbidden-token rules
  (`FORBIDDEN_TOKEN_RULES`) rejects the record. Those rules cover absolute, home-relative and
  `file:` paths, URLs with credentials, `@` mentions, `Release-As:`, issue-closing keywords,
  breaking-change footers, HTML and comments, `|`, backticks, a leading `#`, AI attribution, review
  finding IDs, and secret-, assignment-, timestamp- and stack-frame-shaped values. In hidden mode a
  normalized copy of the field is also checked for workflow names, `.effective-flow` and the plan
  directory. Relative paths and plain URLs are allowed. A content
  problem is `ok: true` with `data.status: "rejected"` and a structured `data.reason` that never
  carries the offending value; only a malformed call, a Git failure or an unreadable object is an
  `ok: false` envelope (`INVALID_INPUT`, `GIT_FAILED`, `MISSING_OBJECT`, `INTERNAL`). Callers fail
  closed to a gap: an error, a nonzero exit or a `rejected` status never blocks a commit or a pull
  request and never passes on a partial record. The core imports only Node.js built-ins and
  `runtime-state-guard.mjs`; the CLI injects `process-runner.mjs`. The lazily loaded
  `src/shared/verification-evidence.md` fragment owns the handoff line, the trust rule, the
  producer mapping and the rendering placement.
- **Mechanics.** Invoke it as `node <skill-root>/scripts/effective-flow-mechanics.mjs <operation>`
  with one closed-schema JSON object on standard input (at most 64 KiB); the operation is always
  the only argument, so each operation is its own command prefix. The operations are
  `base-branch-resolve`, `base-branch-fetch`, `name-allocate`, `delivery-branch-name`,
  `adr-observe`, `adr-allocate`, `plan-reference-resolve` and `review-scope-resolve`. All of them compute or read, except
  `base-branch-fetch`, which updates remote-tracking refs through a hardened `git fetch` (hooks
  disabled, `--no-tags`, non-interactive environment, 60 s bound on the whole process group) and
  is therefore separately allowlistable. It emits one `{ok, operation, data}` envelope whose
  `data.outcome` names the result, so prose branches on the outcome instead of parsing text, or
  `{ok: false, operation, error: {code, message, details}}` with a `CODE: message` line on standard
  error. Exit 2 is `INVALID_INPUT`, exit 3 `UNSAFE_PATH`, and exit 1 `COMMAND_FAILED` or
  `INTERNAL`; `SIGINT` and `SIGTERM` stop any fetch in flight, write one `INTERRUPTED` envelope and
  exit 130 or 143. The outcomes per operation:
  - `base-branch-resolve`: `resolved`, `resolved-substituted`, `fetch-required` or `unresolvable`;
    with a remote configured it never resolves a local ref.
  - `base-branch-fetch`: `resolved`, `fetch-failed`, `fetch-denied`, `tracking-stale` or
    `unresolvable`; no outcome falls back to a local branch.
  - `name-allocate`: `allocated` or `archive-unusable`, for the families `plan`, `concept`,
    `unattended-plan`, `review-report-plan`, `review-report-workflow`, `review-report-security`,
    `review-report-local` and `investigation`. Plans and concepts take `-2`, `-3`, … on a same-day
    collision, reports and investigations `-1`, `-2`, …; a name in `<plan.dir>/archive/` counts as
    taken for the plan families. It computes the name only and creates nothing.
  - `delivery-branch-name`: `named` or `prefix-discloses`; it slugifies, strips disclosure matches
    in hidden mode, and suffixes from `-2` against local branches, remote-tracking refs and the
    caller's `excludeNames`. It accepts `visibility` only as `standard | hidden`, the
    `VISIBILITY_VALUES` of `remote-tracker-shared-core.mjs` and the resolver's `data.visibility`
    passed verbatim; any other value, a missing one included, is `INVALID_INPUT`.
  - `review-scope-resolve`: `resolved` (with the form `commit`, `range` or `branch` and its commit
    OIDs), `ambiguous` (with `candidates`, for a range candidate ranges), `unresolved` (with a
    `reason`) or `none`, which leaves the argument a described area; an optional `kind` limits it to
    one form.
  - `adr-observe`: `numbered`, `numberless`, `inconclusive`, `none` or `outside-repo-stop`.
  - `adr-allocate`: `allocated`, `reallocated`, `collision-stop`, `symlink-stop`,
    `outside-repo-stop` or `unrecognized`, for new ADRs only.
  - `plan-reference-resolve`: `resolved` (with location, status and an `exact` flag), `ambiguous`,
    `not-found` or `outside-plan-dir` (a path reference outside `<plan.dir>/` and its archive), by
    exact match only; unsafe plan-directory or plan-file state is `UNSAFE_PATH`, while an unusable
    archive answers an archive reference in name or path form with `not-found` and
    `archiveIgnored: true`. An optional `headSha` (a full lower-case object ID, 40 or 64 hex
    characters) applies to the path form only; with any other form it is `INVALID_INPUT`. Only when
    the checkout answers `not-found` does the helper look up the same exact path in that commit
    from local objects only, every Git call under `GIT_NO_LAZY_FETCH=1`: the commit must exist
    locally, the `:(literal)` tree entry must be a regular blob (`100644` or `100755`) whose name
    matches byte for byte, and the blob must not exceed `MAX_PLAN_BYTES` (512 KiB, owned by
    `plan-lint-core.mjs`); anything else is `not-found`. Such a resolution adds `source: "head"`
    and `headSha`; its `archiveIgnored` describes the checkout only. It fetches nothing and
    changes no checkout, index or ref; `merge-gate` fetches the pull-request head before it calls.

  The owning fragments (`base-branch-resolution`, `worktree-integration`, `plan-numbering`,
  `concept-contract`, `unresolved-review-report`, `security-disclosure-gate`, `project-adr-convention`,
  `plan-reference-routing` and their restating tools) keep the judgment and the outcome handling,
  and fail closed: a nonzero exit, an unparseable envelope or `ok: false` stops the run, and no
  host replays the rule by hand. The core imports only the leaf cores that own the rules —
  `plan-lint-core.mjs`, `delivery-selection-core.mjs` and `remote-tracker-shared-core.mjs` — and
  spawns nothing; the CLI injects `process-runner.mjs`. The rationale and the import rule that binds
  later helpers: [Mechanics helpers import owning cores](../adr/mechanics-helpers-import-owning-cores.md).
  The `merge-gate`, `iterate` and `next-steps` eval suites seed the pair, its three imported cores
  and `process-runner.mjs`, because their runs execute it and no load pointer names it.

- **Effective-flow-state.** Invoke it as `node <skill-root>/scripts/effective-flow-state.mjs lock
<operation>` with one JSON object of at most 64 KiB on standard input (larger input is `INPUT_TOO_LARGE`, for every operation), passed through a
  here-string. It replaces the prose that acquired, released and broke three `mkdir` locks below
  `<RUNTIME_STATE_ROOT>/.effective-flow/`. The operation is exactly two argv tokens and any other
  argv is rejected before stdin is read, so an allowlisted prefix cannot be widened by an extra
  argument. The operations are `lock acquire|release|inspect|break`, `memory
reserve|set-marker|migrate-directory`, `commit create`, `review open-report`, `review write-report`, `harness
allow-rules`, `worktree record-init|transition|inspect|resume-check|path-resolve|path-prepare|reuse-facts|remove`, `ledger
init|append|reconcile`, `cleanup plan|apply`, `presence register|refresh|list|release|prune`,
  `merge-gate delete-temporary|prune-temporary` and
  `planning-claim key|acquire|release|list|prune`. The
  allowlisted ones, `lock acquire`, `lock release`, `lock inspect`, `memory
reserve`, `memory set-marker`, `memory migrate-directory`, `commit create`, `review
open-report`, `review write-report`, `worktree record-init`, `worktree transition`, `worktree
inspect`, `worktree resume-check`, `worktree path-resolve`, `worktree path-prepare`, `worktree reuse-facts`, `cleanup plan`, `ledger init`, `ledger append`, `ledger reconcile`,
  `presence register`, `presence refresh`, `presence list`, `presence release`, `merge-gate
delete-temporary`, `planning-claim
key`, `planning-claim acquire`, `planning-claim release` and `planning-claim list`, are non-destructive,
  bounded or read-only (`commit create` writes Git history; see below). The `presence` group
  (`effective-flow-state-presence-core.mjs`) keeps one run-presence marker per merge-gate run below
  `.effective-flow/merge-gate-presence/`: `register` creates the caller's own marker no-clobber and
  returns its `token`, `refresh` and `release` act only on that marker with that token, `list`
  only reads, and `prune`, the cleanup path, removes another run's marker only while that run's
  wisdom file is absent. The `planning-claim` group
  (`effective-flow-state-planning-claim-core.mjs`) keeps one claim per issue being planned below
  `.effective-flow/planning-claims/`: `acquire` creates it no-clobber and returns its `claimId`,
  `release` removes it only with that `claimId`, `list` only reads, and `prune`, the cleanup path,
  removes another run's claim only under a verified orphan proof or confirmed staleness. Its
  optional `family` input on `list` and `prune` (default `issue`) selects `implementation`, the
  per-plan claims of approved-plan `autopilot` runs below `.effective-flow/implementation-claims/`,
  whose prune proofs are `run-ledger-closed` and `process-dead`, since implementation runs outlast
  the two-hour staleness age.
  The `merge-gate` group (`effective-flow-state-merge-gate-temp-core.mjs`, loaded on first use)
  adds `delete-temporary` and `prune-temporary` for the merge gate's temporary files: the wisdom
  file, the repair checkpoint, and the handoff and round-delegation message and snapshot pairs.
  `delete-temporary` is the only deletion path on every host, and allowlisted for Claude Code: a run removes
  only its own files, each under a proof (the run token held by its wisdom file, or the path and
  digest its `build` returned) that guards against wrong targets, not against a local process
  that reads the runtime directory, and every removal is guarded and verified. `prune-temporary` is
  never allowlisted: without items it previews leftovers and changes nothing, with items it removes
  what `cleanup` confirmed, unchanged since the preview and at least 24 hours old; it never removes
  a presence marker or run record, which stay with `presence prune` and `merge-gate run-record
prune`.
  `lock break`, `worktree remove`, `cleanup apply`, `presence prune`, `merge-gate prune-temporary`
  and `planning-claim prune` are
  destructive and
  `harness allow-rules` writes the settings file that holds the rules; none is ever
  allowlisted, and the orchestrator calls `lock break` only after the user confirmed the break in
  the conversation. The lock is named by a closed enum, `memory`,
  `iterate-commit` or `apply-review-commit`, mapped to a fixed path; no caller supplies a path.
  The on-disk protocol is unchanged: a `mkdir` lock directory with `owner.json` (`memory`) or
  `owner` (the commit locks) written exclusively inside it, now JSON with a helper-generated
  token, timestamp, host and `pid: null`. An owner the helper cannot parse under its schema,
  prose-written ones included, is foreign: it blocks `lock acquire`, `lock release` refuses it,
  and only `lock break` against the observed directory identity and owner digest (`ownerSize`
  for an `oversized` owner above 16 MiB) removes it. Release and break rename the lock to a
  unique tombstone sibling, verify it against the last observation and only then delete it with
  raw calls. A leftover tombstone never blocks `lock acquire` but may hold an unverified
  directory; `lock inspect` lists it under `tombstones`, and it is removed by hand only after
  checking that its contents are no live lock's. Acquire, release and break serialize every
  mutation of a lock path through its `<lock>.guard` `mkdir` sibling, held from the final identity
  check through the last path mutation that relies on it; a guard still held after 10 seconds is
  `RUNTIME_STATE_UNSAFE` and is never broken by age.
  `waitSeconds` is an integer from 0 to 30 (default 30), and `runId` is required for the commit
  locks. Expected lock states are outcomes with exit 4 (`LOCK_HELD`, `NOT_OWNER`, `NOT_HELD`,
  `BREAK_MISMATCH`), as is `review write-report`'s `REPORT_WRITE_FAILED`; invalid input
  (`INVALID_INPUT`, `INVALID_ROOT`, `INPUT_TOO_LARGE`) exits 2, an unsafe runtime
  state (`UNSAFE_TARGET`, `RUNTIME_STATE_UNSAFE`, `WRITE_FAILED`) exits 3, and `GIT_FAILED` or
  `INTERNAL_ERROR` exits 1. Every mutation passes `runtime-state-guard.mjs`, which belongs to no
  CLI pair like `process-runner.mjs`: it proves `cwd` is the main checkout's toplevel, keeps the
  target below a symlink-free `.effective-flow/`, requires `git ls-files -- .effective-flow/` to
  list nothing and `git check-ignore --no-index` to report the config file and the target as
  ignored, and exports the guarded write primitives, `resolveRuntimeRoot`, the `git` wrapper with
  `gitBaseEnv` and `RuntimeStateError`. `diff-baseline-core.mjs` imports it too, and the CLI
  injects the shared runner into the core. Unit tests cover the guard and core, and a Git test
  covers the root and ignore predicates.

  The typed memory operations replace every prose write of `memory.json`
  (`effective-flow-state-memory-core.mjs` over the bounded reads of `runtime-file-primitives.mjs`,
  contract in `src/shared/memory-state.md`). Each takes
  the `memory` lock itself and replaces the file atomically. `memory reserve` allocates a finding
  range of 1 to 10000 IDs for a named owner workflow. `memory set-marker` sets one named marker,
  `config-migration-adr` (version `config-to-adr-v1`) or `label-migration-sf`. `memory
migrate-directory` performs the whole `.effective-flow/` directory migration: a no-clobber
  copy of the legacy sources, the memory merge in which absent keys are added and the target
  wins, and the `runtimeMigration.directory` marker; unsupported entries are skipped and
  reported, never followed. Every operation adopts a legacy `<RUNTIME_STATE_ROOT>/.sf-memory.json`
  inside its transaction. Expected states are outcomes with exit 4: `MIGRATION_REQUIRED` (a
  writer ran before the directory migration), `MIGRATION_NOT_NEEDED`, `MIGRATION_INCOMPLETE`
  (`copy-failed` or `target-missing`) and `LEGACY_MEMORY_INVALID`, beside the lock outcomes;
  `INVALID_STATE` and `LEGACY_CHANGED` are errors with exit 3.

  `commit create` (`effective-flow-state-commit-core.mjs`) is the one item commit of `iterate`
  under the `iterate-commit` lock, the only lock it accepts. Before the lock it validates the
  request and refuses a path below `.effective-flow/` or `.git/`. When the run's
  `iterate-scope.json` exists below `cwd` for `owner.runId`, it then checks every listed path
  against that bound scope through the `repair-attempt` core. A path outside it, a head that moved
  before the commit, an unreadable record or a spent read budget (`SCOPE_READ_BUDGET_MS`, 10 s) is
  the outcome `SCOPE_REFUSED` (reason `outside`, `head-moved`, `scope-record-invalid` or
  `scope-read-timeout`) with nothing staged. The check precedes the hook trust check, so
  `HOOKS_UNTRUSTED` implies checked paths; `iterate` gives the call a 420000 ms timeout. Then it
  runs the hook trust check:
  a fork head (`sameRepository: false`), or a hook-relevant configuration that differs between
  `hookBase` (the full SHA of the merge base) and HEAD or between HEAD and the working tree, is the
  outcome `HOOKS_UNTRUSTED`, and the item is committed through the prose fallback in
  `src/shared/iterate-commit-fallback.md`, which prompts. It resolves the hooks directory Git runs
  (`git rev-parse --git-path hooks`) with the commit's environment, follows it physically, fails
  closed when that read fails, and it repeats the check under the lock after acquisition and
  immediately before `git commit`. Under
  the lock it requires an empty index, stages exactly the listed paths, verifies the staged set and
  each blob against `expect`, runs `git commit` with the repository's hooks (bounded by 300 s),
  verifies parent, paths, each committed entry against `expect` and a clean index, unstages only
  its own paths on failure and releases its own lock, never one it no longer owns. It verifies
  ownership before staging, before `git commit` and before every unstage; lost ownership is
  `NOT_OWNER` (`ownership-lost`) with no commit and the index untouched, and a landed commit whose
  release finds the lock gone or foreign is `COMMIT_UNVERIFIED` with its SHA. An envelope in which
  the lock may still be held carries `heldLock` for one retried `lock release`.
  Because the rule admits a commit that runs the repository's hooks without a prompt, the trust
  check is the boundary; it never pushes, amends, resets or rebases.
  `review open-report` (`effective-flow-state-review-core.mjs`) reserves and allocates in one
  call: it guards `.effective-flow/review/`, allocates the `review-report-local`
  path through `dated-name-allocation.mjs` and reserves the report's finding IDs through the
  `memory reserve` transaction, returning that result plus `reportPath`, `reportName` and
  `reportDate`; it writes no report file, and `MIGRATION_REQUIRED` is reported before any
  directory is created. It is the overflow path, loaded from the lazy
  `src/shared/review-write-report-fallback.md`.
  `review write-report` is the primary local persistence step: it validates and sanitises the
  structured findings, renders the report through the pure `review-report-render.mjs` (`en` and
  `de` forms of `review-report-format.md`), reserves one ID per finding as `open-report` does,
  creates the report through `createNoClobber` of `runtime-state-guard.mjs` (never overwrites; a
  path taken in between is re-allocated a bounded number of times) and returns the chat summary as
  `result.summary` besides `reportPath`, `ids` and the reserve result. A failure before the
  reservation reserves nothing; one after it is `REPORT_WRITE_FAILED` with the reserved range and
  no report file. When the `runtimeMigration.directory` marker is missing, the call first runs the
  `memory migrate-directory` transaction itself and reports it as `migration` on the result or
  outcome, in one of four shapes: `{performed: false}` when the marker already existed,
  `{performed: false, raced: true}` when a concurrent run wrote it first, `{performed: true, …}`
  with the migration result, and `{performed: false, failed: true}`; a failed migration reserves
  nothing and writes no report. The same writer, internal to the Issue Buddy helper and not a CLI
  operation, takes the `review-report-security` name family for exactly one finding and returns an
  open finding with the same signature instead of writing a second report.

  The `worktree` and `cleanup` operations (`effective-flow-state-worktree-core.mjs`, contract in
  `src/shared/worktree-lifecycle.md`) own the lifecycle records below `worktree-runs/`, their
  per-record `<RECORD_ID>.lock` locks, removal eligibility and the claim, remove and reconcile
  sequence. `worktree path-resolve` and `path-prepare` (the same module) resolve and prepare the
  one location of a worktree to create: the base from `EFFECTIVE_FLOW_WORKTREE_BASE_DIR`, else the
  ADR key, else the default, the leaf `<base>/<repo>/<SESSION_ID>…`, and the missing parent segments,
  with the errors `WORKTREE_BASE_INVALID` (also a missing or non-directory configured base outside
  `.effective-flow/`, its details naming `key` or `variable`), `WORKTREE_PATH_UNTRUSTED`,
  `WORKTREE_PATH_EXISTS` and `WORKTREE_SANDBOX_DENIED` (a denied write in an existing parent, which
  `path-prepare` probes with a directory it removes, or while creating parents below
  `.effective-flow/`); `reuse-facts` reads the Git facts of a reused harness checkout.
  `worktree record-init`, `transition` and `inspect` create, change and read records;
  `worktree remove` withdraws the listed records of one session. `cleanup plan` is read-only: it
  classifies every record and returns actionable `items` (`worktree:<RECORD_ID>`,
  `invalid-record:<RECORD_ID>`, `legacy:.firmo`, `legacy:.sf-plugin`,
  `config:.effective-flow/config.json`, `branch:<name>`) each with an `itemDigest`, the SHA-256 of
  the item's key-sorted evidence, plus `blocked`, `unrecorded` and `retainedBranches` entries. `cleanup apply` takes the user's
  selected `items` with their digests, recomputes each under its lock and answers
  `PREVIEW_MISMATCH` without writing when one differs; it removes
  worktrees through the lifecycle claim and legacy items (guard classes `legacyRuntimeDirectory`
  and `legacyConfigFile`) bottom-up without following a link. Both destructive operations run
  under a 90 s deadline, so the caller sets a 120000 ms Bash timeout and, in Codex, requests
  sandbox escalation up front (`SANDBOX_DENIED` otherwise). Outside the `branch:` items below,
  `git branch -d` is the only branch deletion; a `branch:` item carries
  `{itemDigest, proof, proofCommit}` in `cleanup apply`, which re-proves it offline and
  compare-and-deletes the ref only on that proof (never `git branch -D`); a call from `apply-review` carrying `integrationRoot` may delete the ref after
  an exact `git patch-id --verbatim` proof of every component commit, and otherwise the item
  is `BRANCH_RETAINED`. The `runtimeMigration.directory` marker records the migrated legacy
  directory as `source`; a legacy directory is certified for removal only by a marker naming it,
  or, for a marker without `source`, by a carry-over proof with no open entry.

  The partial-diff recovery operations (contract in `src/shared/worktree-partial-diff-recovery.md`,
  lazy from `worktree-lifecycle`) split across two modules so `effective-flow-state-worktree-core.mjs`
  never imports them. `effective-flow-state-ledger-core.mjs` owns the delivery ledger of a `deliver`
  run: a versioned exact-key file at `worktree-runs/ledgers/<RECORD_ID>.ledger` (never `.json` or
  `.lock`, so no record or lock scan sees it), an immutable part (selection manifest, group plan,
  helper-computed per-endpoint descriptors, base, visibility, languages) plus an append-only commit
  list, bounded at 256 KiB by a worst-case check at `ledger init`. `effective-flow-state-recovery-core.mjs`
  imports the worktree core's internals and implements `ledger init|append|reconcile`, the
  `worktree resume-check` evaluation, the `adoption: "partial-diff-resume"` transition with its
  stable proof identifiers, and the `release: "partial-diff"` transition (`gone`, `clean` or `ledger`
  route); the state-core dispatch routes those calls there. Only the entry point reads or writes the
  ledger, by record ID through the runtime-state guard, and `worktree remove` and `cleanup apply`
  delete it under the record's lock before the record. `resume-check` and `ledger reconcile` take no
  lock and write nothing. Every Git call in a recorded worktree runs after the own-worktree and
  common-directory proof with `core.fsmonitor=false`, including the reused `delivery-selection-core.mjs`
  functions, which take an injected runner.

  `harness allow-rules` (`effective-flow-state-harness-core.mjs` over `claude-settings-core.mjs`)
  is the only writer of `<RUNTIME_STATE_ROOT>/.claude/settings.local.json`. A `preview` returns
  every rule of `RULE_ENTRIES` in
  [`src/scripts/claude-settings-core.mjs`](../../src/scripts/claude-settings-core.mjs), described
  by family in [`src/shared/setup-allowlist.md`](../../src/shared/setup-allowlist.md), for the
  absolute `<skill-root>` path, what would be added, removed and kept for
  another install, warnings for widened rules, and a digest; an `apply` must present that digest
  and fails with `PREVIEW_MISMATCH` when the file changed. It runs only under Claude Code
  (`UNSUPPORTED_HARNESS` otherwise), rejects with `UNSUPPORTED_PATH` a path it cannot write as a
  rule and a path refused for security (inside the current repository's worktree or the runtime
  root, a foreign-writable chain, a helper mismatch), and refuses a settings file that is not ignored, is tracked or is not valid JSON
  (`SETTINGS_NOT_IGNORED`, `SETTINGS_TRACKED`, `SETTINGS_INVALID`). `setup-status` reports the
  rules as its `allowlist` finding (any partial set, an earlier release's six rules included, is
  `stale`; `absent` means none present) and the `allowlist` setup form; the `setup allowlist` keyword
  and the step the other setup modes offer are described in
  [Configuration](configuration.md#claude-code-allow-rules).

- **Backlog audit.** Invoke it as `node <skill-root>/scripts/backlog-audit.mjs <operation>` with one
  closed-schema JSON object on standard input; `BACKLOG_AUDIT_OPERATIONS` lists the operations
  (permission proof, epic candidates, inventory, bounds, verdict validation with the panel merge,
  write-set build and apply, the external call check, snapshot cleanup); an agent-authored
  whole input (external issues, primary or panel verdicts, drafts, current items) instead arrives as
  `{"inputFile": …}`, a file below `.effective-flow/backlog-audit/inputs/` the helper reads and
  removes. The four hash-bearing results (permission, inventory, merged verdicts, write set) are
  persisted there by the helper itself, which returns the absolute path as hashed `inputFile`; later
  operations take it back by reference (`permissionFile`, `inventoryFile`, `mergedFile`,
  `writeSetFile`), so the agent never re-serialises them, and `snapshot-cleanup` removes them
  run-scoped (`removedInputs`). It emits one `{ ok, operation, data }` envelope and returns no third-party
  issue or comment text: that text reaches assessors only as quoted files in a per-run snapshot
  below `.effective-flow/backlog-audit/snapshots/`. Forge access goes through the remote-tracker
  core; an external tracker is never contacted, its items arrive from the caller, its writes leave
  as an ordered call list, and each call is cleared against the target the caller re-read. Every
  write comes from a hash-bound write set with a closed action vocabulary. The `backlog-audit` source tool owns orchestration and the user gates.
  The runner's permission proof, the per-login permission cache and author trust live in
  `issue-intake-core.mjs`, a shared intake core with no CLI of its own: `backlog-audit-core.mjs`
  imports it and injects its error class, write vocabulary, capability mapping and hashing, while
  input parsing and the tracker session stay with the caller.

- **Issue Buddy.** Invoke it as `node <skill-root>/scripts/issue-buddy.mjs <operation>` with one
  closed-schema JSON object on standard input. The entry point exposes the pass record
  (`pass-open`, `pass-close`), cleanup's inventory and pruning (`pass-list`, `pass-prune`,
  `trusted-prune`), collection, verdict, report, and fingerprint operations; it emits one
  stable JSON envelope and fails closed on invalid input, unsafe runtime state, a held planning
  claim (`ISSUE_CLAIMED`, `CLAIM_ADOPTION_REFUSED`, `LEGACY_PASS_LOCK`), visibility mismatches, or
  inconsistent publication records. The core keeps report v1 compatible and accepts opt-in report v2 metadata
  for repository visibility and preserved plan leftovers. Leftover metadata is filtered before
  judgment limits and recovery. An optional `issue` selector restricts collection and recovery
  authority to one issue and fails with `ISSUE_NOT_OPEN` when that issue is not in the open
  listing. The issue-buddy source tool owns unattended orchestration;
  plan-publication owns inspection and publication of the single plan file.
  Three operations carry the weakness check of an issue plan (`planning-check-core.mjs`; the entry
  is the optional `planningChecks` field of the pass record, holding no finding, issue or plan
  text): `planning-check-record` (the planner or a flat leaf) takes the outcome `none`, `named` or
  `found`, verifies the plan blob and, for `named`, both quotes, and on `found` stores the stop
  before it writes the local security report; `planning-check-read` returns `clear`, `missing` or
  `stopped` with the report path and finding ID or `null`; `planning-check-discard` deletes the plan
  of a stopped issue. After a stop `verdict-record` accepts only `failed` for that issue.

- **Autopilot.** Invoke it as `node <skill-root>/scripts/autopilot.mjs <operation>` with one
  closed-schema JSON object on standard input. `decision-classify` and `decision-extract` are pure:
  they validate 1–10 option scores and classify them (lead > 3 silent, 1–3 documented, 0 tie;
  distinct tie re-scores; floor 2; cap 20) and parse a plan's "Decided by score" machine block.
  `run-init`, `decision-record`, `blocker-record`, `fit-record`, `plan-reviewed`, `delivery-record`,
  `delivery-confirm`, `base-move-record`, `base-move-carry`, `comments-dropped-record`, `delivery-base-record`, `pr-appendix`, `package-plan-record`,
  `implementation-claim-acquire`, `intent-gate`, `awaiting-approval-record` and `run-close` write the run ledger under `.effective-flow/autopilot/<run-id>/` of the primary checkout through the
  runtime-state guard, and `consent-check` reads it for Issue Buddy's per-run private publication;
  it grants only for a ledger whose recorded visibility is `private`. `run-check` (reads only)
  confirms an open ledger as `{runId, status: "open", source}` and otherwise fails with
  `RUN_NOT_OPEN` (exit 2); a plan source carries `reviewedPlanSha256` and `sourceRoot` once
  `plan-reviewed` (`{cwd, runId, sourceRoot}`) hashed the reviewed plan in the invocation checkout
  itself. For a stage of a [local concept run](#runtime-scripts), and only for one, it adds
  `localStage: {checkout}`, the checkout recorded at `run-init`; the implementing workflow then needs
  the matching `Execution root:` line. `fit-record` also accepts `{unavailable: true}` without sources,
  rendered as `Architecture fit: not assessed — scoring unavailable`. `delivery-record` stores the
  archive path (exactly `<dir>/archive/<file>`) or `unarchived: true`, which the appendix source
  line names; `delivery-confirm` stores the verified pushed head and, after a `resolved` delivery
  base, refuses one that is not the merge commit or a descendant of it with `MERGE_NOT_DELIVERED`. `delivery-base-check`
  (`{cwd, runId, headOid, baseRef}`, reads only, fetches nothing) reports whether the fetched
  `origin/<baseRef>` moved past the head's merge base, with `localMergeProof` for a moved base.
  `delivery-base-record` stores at most one record per run on either source (an identical repeat
  is a no-op, a different one `INVALID_STATE`) with result `none`, `resolved`, `unresolved` or
  `unchecked`, and verifies a named checkout with Git: it is on `refs/heads/<branch>` (the record's
  `branch`, set exactly when `checkout` is), a `resolved` tip is exactly one merge commit with
  parents `[headOid, baseOid]`, an `unresolved` branch is still at `headOid` with no merge in
  progress; `pr-appendix` renders it as the "Delivery base" section. `run-close` returns the
  recorded fit, `baseMove` and `deliveryBase` without their timestamps, or `null`. A
  `worktree-location-conflict` blocker (`{cwd, runId, kind}`, no `summary` or `site`) makes
  `pr-appendix` return `withheld` on every repository, and `run-close` then accepts only
  `no-pull-request` or, on an issue source, `plan-pull-request-unchanged`. `plan-copy-restore` (`{cwd, runId, sourceRoot}`) is
  the helper's one project-file write: only after a confirmed delivery whose head carries the
  recorded archive path, with `HEAD:<P>` unchanged since preflight, nothing staged and the working
  copy still at `reviewedPlanSha256`, it moves the reviewed copy aside, re-hashes it, retains it as
  `plan-copy-<16 hex>.md` in the run ledger directory (hard link plus unlink, so the ledger must
  share the checkout's filesystem, else `retain-failed`) and installs `HEAD`'s working-tree bytes
  through an exclusive temp file and a no-clobber hard link. It never touches the index; a plan
  file recreated meanwhile yields `kept`/`working-copy-changed` and survives. A failed retain or
  install puts the reviewed copy back without clobbering and reports `putBack`; success returns
  `retainedCopy`. Otherwise it returns `kept` or `not-applicable`, each with its reason. `pr-appendix` sanitizes every free-text
  field, runs the plan-publication content scan with unattended strictness and leaves local-only
  content out. `appendix-merge` reads only: it takes `{cwd, runId, appendixSha256, body}`, derives
  the appendix path from the run directory, and refuses with `APPENDIX_MISMATCH` unless
  `appendixSha256` equals the digest `pr-appendix` returned and recorded in the ledger and the
  file still has it, and with `APPENDIX_WITHHELD` while a security blocker stands on a repository
  whose recorded visibility is not `private` or a `worktree-location-conflict` blocker stands at
  all; it replaces the one appendix block of a pull-request
  body, or appends it, for `pr`'s `Appendix:` input. A `blocked` or `withheld` render and every
  later `decision-record`, `blocker-record`, `fit-record`, `base-move-record`, `delivery-base-record`, `plan-reviewed` and `delivery-record`
  withdraw the recorded digest; `delivery-confirm` does not. `ledger-list` reads every run ledger for `cleanup`, and `ledger-prune`
  removes a run's ledger and appendix only while its run is closed and produced no pull request or
  the caller's `pr-read` stated it merged or closed (the concept-run retention and outcomes are
  below), and never deletes a retained plan copy (no
  check excludes a concurrent save before the unlink), retaining a run that holds one as
  `retained-plan-copy` with `planCopies`; an open run, an open pull request,
  `unavailable` (forge not readable) and a foreign entry keep it. It acts on a pull-request state
  only when the entry's `pullRequest` equals the ledger's (otherwise `pull-request-mismatch`), and
  retains a closed ledger whose outcome and pull request disagree as `ledger-invalid`.
  Approved-plan implementation (work package 2) adds a `plan-pr` source
  (`{repository, pullRequest, headBranch, creationOid, planPath}`), whose `run-init` reads the plan
  at `creationOid` and stores its `planSha256`, and a per-plan **implementation claim** below
  `.effective-flow/implementation-claims/` (the `implementation` family of the `planning-claim`
  group). `run-init` of a plan pull-request source, or of a plan source naming a `repository`,
  takes it; `implementation-claim-acquire` takes it for the plan-on-base path of an issue run; a
  held claim is `IMPLEMENTATION_CLAIMED` with its holder, before any write, and `run-close`
  releases it for every outcome. `intent-gate` (`entry`, `pre-delivery`) runs `plan-approval
verify` itself on the plan the ledger records (entry: a plan pull request at its creation OID, else the required `checkout`; pre-delivery: `file`, the plan path or its archive path), so no decision passes through the agent, and turns its result into a continue or a gate stop (`GATE_STOP_KINDS`: `intent-not-approved`,
  `moved-head`, `material-change`, `implementation-claimed`); a gate stop withholds the appendix,
  writes nothing to the forge and limits `run-close` to `no-pull-request` or, on a plan
  pull-request source, `plan-pull-request-unchanged`. `awaiting-approval-record` plus the
  `plan-awaiting-approval` outcome close a direct issue run whose published plan awaits approval,
  and `base-move-carry` carries the plan publication's unresolved base move and dropped-comment
  count from the verified classification appendix onto a `plan-pr` ledger (`comments-dropped-record`
  takes an issue source's count only). On a gated run (a `plan-pr` source or a held implementation
  claim) `pr-appendix` withholds a blocker-free appendix before the entry approval and records a
  moved head as the `moved-head` gate stop, `intent-gate` binds its `verify` result to the
  plan and, at pre-delivery on a forge repository, to `deliveryHeadOid`, and `delivery-confirm` and
  a `pull-request` close need the pre-delivery continue. `run-close` of a `plan-pr` source also
  writes the per-repository attempt record `.effective-flow/autopilot-attempts/<hash>.json` under
  an exclusive lock (newest last, per pull request only its last written head, skip entries evicted
  last), a delivered run's pushed head included as `delivered`, and `attempt-record` writes a `preflight-stop` entry for a plan-PR preflight or
  `run-init` that stopped before any run or a failed scheduled-walk step, or a `not-plan-only` entry
  for a walked draft that was not plan-only, never replacing a skip result of the same head;
  `attempt-order` reads it to order scheduled discovery least recently attempted first, to skip a
  head whose last run ended with a non-gate blocker or a material change or that a run delivered,
  and, given each
  candidate's `planPath`, to skip a plan with any implementation claim. It is a local ordering
  hint, never evidence. The calling contract is
  [`scored-decisions`](../../src/shared/scored-decisions.md); its leaves are the spawn sites
  `scored-decisions/score` and `scored-decisions/tie-rescore`. The tool
  [`autopilot`](../../src/tools/autopilot.md) chains Issue Buddy, `plan-review`, the routed
  implementing workflow, `commit` and `pr` as declared `WORKFLOW_EDGES`, and starts one spawn of
  its own, the read-only `deep` leaf `autopilot/architecture-fit`. Its rare branches sit in the
  autopilot-only lazy fragments `autopilot-issue-source` (with the read-only `standard` Stage B
  leaf `autopilot-issue-source/issue-classification`, so autopilot never holds issue text),
  `autopilot-delivery-conflict` (the one delivery-conflict attempt under merge-gate's resolution
  contract, with the spawn sites `autopilot-delivery-conflict/resolver`, `/verification` and
  `/review`), `autopilot-hidden-mode` (plan-source-only hidden runs with a local-only decision
  record, a local blocker close and a deferred plan archival), `autopilot-intent-gates` (the entry
  and pre-delivery calls of `intent-gate`) and `autopilot-blockers`,
  which may emit the scored control lines because only an Automation tool
  reaches them. Two fragments sit outside autopilot: `material-change-gate`, lazily included by
  `build-delegated-run`, which has every implementer report one `Material change:` line and stops
  `build` before an unnamed interface, third-party data transfer or user-visible behavior change
  (`fix` and `refactor`, under scored decision mode, stop only before a new third-party data
  transfer), and
  `issue-buddy-scheduled-implementation`, the lazy tail of `issue-buddy` that starts
  `autopilot --plan-pr <N>` under the operator's `Scheduled implementation:` lines. A receiving tool honours the lines only after the `run-check` of
  `scored-decisions` "Recognition".
  A ledger of a concept run carries `conceptRun` (`{conceptRunId, package}`) and `conceptDispatch`
  (`{dispatchId, checkout}`). `run-init` accepts no `conceptRun` input: it sets both fields from
  `conceptDispatch` (`{conceptRunId, package, dispatchId, checkout}`), which it takes with a
  `concept-package` source (stage `plan`, required) or a `plan` source (stage `implement`, with the
  collected plan), and consumes the dispatch before it writes the ledger. A dispatched implementation
  records `package-result-record` (`{cwd, runId, branch, headOid, notes}`, at most 20 notes of at
  most 500 characters) after `delivery-record`, which the pre-delivery gate of a concept run needs for the
  archived plan, and the pre-delivery continue, whose verified head it
  must name (`HEAD_NOT_VERIFIED`), and closes only with `package-implemented`, which needs that result
  and no blocker, or `no-pull-request`. `package-lost` is written only when the observer gives up an
  ended thread. A `concept-package` source
  (`{repository}`) is the planning run of one work package; it takes no claim. Its launched thread
  follows the lazy fragment
  [`autopilot-concept-package`](../../src/shared/autopilot-concept-package.md), which plans under
  [`unattended-planning-package`](../../src/shared/unattended-planning-package.md), checks the plan
  with [`concept-plan-check`](../../src/shared/concept-plan-check.md) and records it with
  `package-plan-record` (`{cwd, runId, checkout, planPath, planSha256, existingWeakness, verdict, reason}`,
  accepted only with the reviewer's `existingWeakness` `none`, and refused as `PLAN_REFUSED` with
  `decision-block-invalid` when `decision-extract` could not read the plan's decision block). Such a
  source closes only with `package-planned`, which needs the recorded plan and no blocker, or
  `no-pull-request`, and writes nothing to the forge. `run-check` is `RUN_NOT_OPEN` once the concept
  run is closed or unreadable or the dispatch was closed as lost, and `ledger-list` and
  `ledger-prune` retain a ledger as `concept-run-open` while its run record is open or unreadable and
  as `concept-run-kept` while the record of a closed one exists. A malformed value, an `issue` or `plan-pr` source or
  hidden mode is `LEDGER_INVALID`. Only such a ledger makes `run-check` return `conceptRun` and
  `observerApproval`, and `scored-decisions` then loads the lazy fragment
  [`concept-run-rules`](../../src/shared/concept-run-rules.md). Its `intent-gate` needs a forge
  repository and a held claim, verifies the observer approval through `concept-run-approval verify`
  instead of the person's and records `observerApproval`, never `intentApproval`. The run always
  counts as gated, and the appendix shows the `Observer approval:` line.
  `wait-record` (`{cwd, runId, kind, minutes?}`) records what the thread of such a run waits for:
  `kind` `gate` or `capacity` with `minutes` from 1 to 120, or `none` without it. The ledger field
  `wait` (`{kind, since, until}`, `until` ten minutes past the stated length) is replaced by the next
  call and removed by `none` and `run-close`. `heldSince` marks the first capacity hold and is never
  reset; a `capacity` call more than 12 hours after it is `HOLD_LIMIT`. `run-close` takes
  `waitingFor: capacity` only with `no-pull-request` in a concept run; `thread-wait` and
  `package-collect` read these ledger fields. The blocker kind
  `concept-boundary` (a gate stop) and the decision sites `S-CRD` and `S-CRC` (`CONCEPT_RUN_SITES`,
  always with the mark) are refused without `conceptRun`. A decision of any run may carry the mark
  `needsUserDecision`, one sentence: it keeps the strongest alternative, and the appendix lists such
  decisions first under "Needs your decision". A `localOnly` record refuses it.

Unit tests exercise remote-tracker parsing, payloads, provider plans, redaction, capabilities,
compatibility, and stale writes with fake runners and fixtures. Gitea capabilities are derived
once per run from the `gt auth status` account JSON (the active account with an available
credential per host) plus documented `gt ... --help` command/flag surfaces, with one `gt api --help`
probe for `--include`, `--method` and `--input`; the two review-thread writes additionally require
both of their `POST` routes in the instance's `/swagger.v1.json`, read anonymously with `curl` over
HTTPS from the selected account's instance URL because `gt api` refuses URLs outside `/api/v1`,
and one route alone enables neither. Absent commands or routes become `UNSUPPORTED_CAPABILITY` before mutation. GitHub reads
retain ETags for diagnostics, but body writes are reported as non-atomic because GitHub does not
support conditional requests for these unsafe endpoints. Gitea list reads page until an empty
page. Issues are created through `gt api` with resolved label ids, pull requests through
`gt pr create --json number,url`; both results are validated as a reference of this repository and
kind, and a create that may have landed – any stated number or URL, a response without the sent
labels, a 5xx – fails as non-retryable with `mutationMayHaveSucceeded: true`. Every
`gt api --include` outcome is decided by the HTTP status on stderr, with the exit code used only
when no status line was printed. CLI-level tests spawn the real entry points; the build and distribution
checks prove that the installed payload contains every allowlisted script, identical and usable,
that the pilot helper reports its protocol from an isolated distribution, that
`plan-lint lint` and `plan-publication scan` run against a fixture plan, that
`effective-flow-mechanics` allocates a suffixed report name and resolves a plan by slug
(`assertMechanicsSmoke`), that `effective-flow-state` runs a `lock acquire` and
`lock release` cycle and a `memory migrate-directory` and `memory reserve`
(`assertStateLockSmoke`, `assertStateMemorySmoke`), and that
`config-resolve resolve` resolves a fixture project-setup ADR
(`assertConfigResolveSmoke` in `scripts/distribution-smoke.mjs`), and that `setup-status status`
reads its generated projection with the release lookup stubbed offline
(`assertSetupStatusSmoke`); the delivery layout check requires both scripts and the projection
under `effective-flow/scripts/`.

Session titles have no shipped runtime helper. T3 Code, the ChatGPT Desktop Codex tab and Claude
Code each rename the calling session through one host-native call that names no session; all three
follow the instruction-level contract in
[`src/shared/session-title-checkpoints.md`](../../src/shared/session-title-checkpoints.md), which
the router embeds. Codex CLI has no automatic title path in this scope.

## Progressive disclosure beyond the router

The top-level router (`SKILL.md`) loads only the tool catalog, the dispatch rule, the worker
bootstrap and the session-title checkpoints; the full
instruction of a tool arrives only on the call from `tools/<tool>.md`. This progressive
disclosure continues **within** a tool: a large tool no longer inlines every shared fragment
eagerly but moves the **mode-gated** blocks behind a `lazy-include` pointer (see "Placeholder
and directive syntax").

- **Core flow stays inline** – blocks that (almost) every run needs, or that must not be missed:
  `task-tracking`, `skill-discovery`, `completion-protocol`, `pre-commit-gate`, `goal-completion`,
  `apply-clarity-gate`, `delegation-mandate`, `chat-language`, `remote-helper-contract`, and the
  status markers in `plan-status`. `goal-completion` governs every remaining phase rather than one
  decision point, and `apply-clarity-gate` is a safety gate whose failure mode — silently not
  running — is the one nobody notices. Neither is deferred, however tempting their size, except the explicit planned-build execution boundary below.
  `delegation-mandate` is eager for the same reason: a lazy pointer at the delegation decision point
  would let the very host default this fragment corrects skip the pointer's own trigger, so the
  mandate must be present before the model plans the run. `base-branch-resolution` is eager in both
  of its hosts for a narrower reason: `pr` resolves a base on every run, in steps 1, 2 and 4, so
  there is no single decision point at which a pointer could sit. `chat-language` is eager in every
  tool that speaks for both of those reasons at once: every emitted line is its decision point, so no pointer has
  anywhere to sit, and its failure mode is silently not running — a run that never loads it simply
  keeps mirroring the user and nothing reports the configured value was ignored. It carries its
  own lazy pointer to `typography-rules`, which is a genuine branch (only a resolved `de` reaches
  it) and would otherwise triple the eager cost across every host for a rule most runs never need.
  `typography-rules` is eager in all sixteen agents for a third reason: it states how a resolved
  `de`/`en` value is rendered, not how it is resolved, so deferring it behind `language-rules`
  would hide it from exactly the orchestrated agents that are handed a value and never resolve
  one. The fragment is split out of `language-rules` — which still embeds it, so every consumer of
  the resolver keeps the rule — precisely so the locale rule travels with the writer rather than
  with the resolver. `session-title-checkpoints` is eager in the router rather than in any tool for
  the same failure mode: the per-tool lazy pointers it replaced had a self-referential trigger that
  no phase step forced, so runs skipped them and retitled nothing, silently. Every invocation loads
  the router before the tool file, so one eager copy there reaches every tool and every `Phase <N>`
  heading. `worktree-record-obligation` is eager in every worktree-creating tool because
  its failure mode is silently not running: a skipped lazy pointer leaves a worktree without a
  lifecycle record, which `cleanup` can never remove. `apply-issues` creates its worktrees without
  `worktree-integration`, so it points at `worktree-lifecycle` directly and lazily at Phase 4, while
  its core keeps every record write and transition and makes reading the fragment mandatory before
  such a worktree is created. `environment-signature-classes` is eager in the two agents that
  classify a check (`code-validator`, `merge-conflict-resolver`) because the class list must be
  present before a check runs; handoffs only switch the rule on. Its counterpart
  `build-failure-attribution` is lazy, loaded by `code-validator` only when the handoff carries
  `Failure attribution: base-ci-then-local`. `full-suite-limits` is eager in the two workers that
  execute suites (`code-validator`, and `test-writer`, which runs refactor's full suite) for the
  same reason as the class list: the targeted selector, the timeout bound and the
  `not executed (time)` label must be present before a suite starts. Workflow sources and
  `top-level-gate-run` (in "Start and await") reach it lazily, through a pointer at their
  full-suite step, because only that step and a second-run decision need it.
- **Planned-build execution has one explicit boundary.** The built `build` caller's current size and
  budget are in the build report (see "Context budget"). Its intent/source classification, canonical status,
  clarification, configuration/retired-key preflight and approval basis stay eager. Only after those
  guards pass does it read `build-run-contract` and select one fresh `deep` built-in runner or the
  complete inline fallback. The runner loads `build-delegated-run` once; that fragment eagerly owns
  `skill-discovery`, `completion-protocol`, `goal-completion`, `worktree-record-obligation`,
  `delegation-mandate` and `pre-commit-gate` for phases 2–7. Their execution gates move together
  with their owning phases; none is hidden behind its own decision. Existing
  implementation/profile/review/validation markers move with those phases unchanged. The caller,
  probe and completion-transform markers reconcile against `model-tiers`; the probe is `standard`,
  never down, and the completion transform is an independent `code-validator` check. `build-run.mjs`
  and `build-run-core.mjs` are explicitly shipped runtime files. The helper's 8 KiB dispatch and
  16 KiB control bounds measure UTF-8 bytes, while the build reports caller lines; neither is a token
  measurement. The inline fallback reads the exact same complete phases, so it preserves every
  quality gate while recording isolation unavailable.
- **Mode-gated blocks are lazy** – needed only when the branch is reached: `language-rules`,
  `project-routing`, `commit-message-rules`, `doc-categories`, `plan-contract`,
  `review-state`, `review-report-format`, `config-migration`,
  `config-migration-edge-cases`, `worktree-integration`, `worktree-lifecycle`, `worktree-conflict-stop`, `harness-branch-reuse`, `issue-tracker`, `issue-tracker-forge`,
  `issue-lifecycle-receipt`, `retro-session-timing`,
  `review-report-backlinks`, `unresolved-review-report`, `plan-numbering`,
  `plan-reference-routing`, `plan-lint`, `plan-archival`,
  `effective-flow-dir-migration`, `issue-post-merge-observation`, `pr-merge-completion`,
  `merge-gate-checkout-boundary`, `merge-gate-conflict-resolution`, `merge-gate-issue-observation`,
  `merge-gate-issue-tick-offer`, `merge-gate-issue-references`, `merge-gate-issue-judgment`,
  `merge-gate-check-list-waiver`, `merge-gate-provider-settled-threads`,
  `merge-gate-delegation-contract`, `merge-gate-delegated-run`, `merge-gate-plan-closeout`, `merge-gate-review-fix-validation`, `iterate-review-fix-validation`, `merge-gate-repair-report`, `delegated-scope-return`, `judgment-inline-fallback`, `subagent-progress`, `review-bot-state`, `review-bot-state-observation`,
  `delegation-envelope-examples`, `diff-baseline`, `review-scope`, `review-depth`, `planning-batch`, `source-upstream-sync`, `setup-profiles`,
  `setup-hidden-mode`, `setup-guided-core-switches`, `setup-advanced-settings`,
  `setup-targeted-change`, `setup-status`, `setup-rename-probe`, `setup-new-project`, `adr-convention`, `plan-publication`,
  `plan-pr-continuation`, `outcome-continuation`, `standard-workflow-fit`, `new-required-dependency`, `post-merge-criteria`, `focus-follow-up`, `verification-evidence`,
  `full-suite-limits` (in workflow sources; eager in its executing workers, see above),
  `build-failure-attribution`, `validation-case-order` (pointed to by `code-validator`, `test-writer` and the
  `rust`, `nodejs`, `ui`, `generic` and `generic-product` implementers, only when about to stage a fixture
  file in the checkout or its build output), `t3-delegation-transport` (dormant until a spawn site or
  preflight names it, pointed to from `model-selection`).
  The load trigger (`when:`) sits
  at the decision point where the mode/branch is determined.
  `subagent-progress` is orchestrator-only: active overview owners and returning relays reach its
  lazy pointer through the delegation mandate or `goal-completion`; strict/nested receivers and
  task-tracking-only orchestrators use their existing decision points. Leaves receive the compact
  handoff instruction and never load the detailed contract, even when reporting is enabled. The
  pointer remains statically reachable for eval load-set discovery;
  static reachability does not establish runtime eligibility or message delivery. The
  [architecture guide](architecture.md#sparse-subagent-progress) records the actual ordinary-wait
  behavior, measured overhead and accepted tradeoff. The complete source-derived
  role and spawn-site inventory, including unregistered returning and recovery paths, is recorded
  in [Subagent progress coverage](subagent-progress-coverage.md); the source register and the spawn-site
  markers remain authoritative omission detectors.
  `setup-profiles` is a single-consumer fragment whose decision point is setup's already-loaded
  argument classification: only an absent argument or the explicit `profile` token loads it.
  The fragment owns the Profile-mode Chat/Profile questions, transient topology overlays, and the
  external-only connection/context/state interview. Express and Guided runs never pay that context
  cost. `setup-targeted-change` sits at the same decision point with the complementary trigger: a
  non-empty argument that is not exactly one of the seven keyword forms. `setup-status` is the third
  pointer there, loaded only for the exact `status` argument: the read-only diagnosis renders the
  `setup-status.mjs` envelope, carries no `ask` fence and no write instruction, and ends after its
  report. Keeping the argument router
  in `tools/setup.md` classifies keyword modes versus Targeted before any fragment or mutating setup
  step can run; a Targeted request that names no configuration key then stops in the fragment's
  interpretation, still before any mutation. The Targeted fragment holds the whole Targeted
  contract and itself lazily loads the owning fragments per touched key group:
  `setup-guided-core-switches` for core-switch keys, `setup-advanced-settings` for block keys, and
  only the "Writing the hidden local configuration" section of `setup-hidden-mode` for a hidden
  write. Those three are therefore loaded only from `tools/setup.md` and
  `shared/setup-targeted-change.md`, never eagerly. `setup-hidden-mode` is also loaded, for its
  `info/exclude` steps only, when a standard run in a linked worktree finds the runtime-state root
  not ignored (Step 1 item 4) or the allowlist step needs its ignore remedy there.
  `plan-archival` is pointed at from the four tool sources that keep a plan file, and from
  `apply-issues` and `iterate` (for a follow-up plan), rather than from
  inside `worktree-integration`: its decision point is the delivery point of the handback, and
  in-place execution without delivery reaches that point while performing no other step of that
  fragment. `plan-pr-continuation` sits beside it in the same four tools, with a two-armed trigger:
  `worktree-integration`'s resolved base, because it supersedes that fragment's mode, branch-name,
  and `-b` steps before step 3 runs, or the selection of in-place mode without delivery, before any
  archival, where it runs discovery only and stops on a verified plan pull request. `plan-publication` is lazy from `plan`'s Phase 7 and nested in
  `plan-pr-continuation` for a republication. Five of these names are deferred **halves** of a split: `issue-post-merge-observation`
  was separated from `issue-lifecycle`, `pr-merge-completion` from `pr-review-comments`,
  `issue-tracker-forge` from `issue-tracker`, `config-migration-edge-cases` from
  `config-migration`, and `review-bot-state-observation` from `review-bot-state`; the first three
  remaining halves stay eager because their consumers read them on every run, and the
  `config-migration` and `review-bot-state` cores are exceptions the paragraph below records rather
  than further instances of that rule. Cutting a fragment
  along the seam between an always-read part and a one-decision-point part is what lets the second
  half qualify for deferral at all. `merge-gate-checkout-boundary` is the third single-consumer
  `merge-gate` fragment beside `issue-post-merge-observation` and `pr-merge-completion`, and the
  first that is **not** a split half: it holds tool-local text – the parts of
  `worktree-integration` that stay off in the gate, and the lifecycle close of the one checkout it
  provisions. It is deliberately not folded into `worktree-integration`, whose other consumers
  would then each carry one tool's inapplicability list. Its pointer reuses that fragment's
  existing trigger instead of inventing one, which is legitimate because both are meaningful only
  once Phase 2 step 1 provisions a checkout: reusing a trigger decides **when** a pointer fires,
  never **where** the text lives. `merge-gate-conflict-resolution` is the fourth, holding the
  worker-role delegation contract for a conflicted base-into-head merge together with the Phase-2
  step that issues it. It is the first single-consumer fragment assembled from **two**
  non-adjacent regions of one tool, which is legitimate because both are reached from the same
  decision point. That trigger is the conflict itself, observed from `git` in the provisioned
  checkout, and deliberately **not** the resolved `mergeGate.conflictResolution` mode: a pointer
  firing on the mode would have to resolve the mode in order to load the text that resolves it. The
  mode table, the unreadable-value-resolves-to-`off` rule, the `pre-commit-gate` stand-in, and the
  untrusted-head-branch threat model therefore stay in the always-loaded core – the last of those
  because an exposure that is only readable from inside the branch creating it is a discovery
  rather than a configuration decision. `merge-gate-issue-observation` is the fifth, holding the
  body of Phase 5.5 – its seven steps and the transition gate they end in – together with the
  per-issue items Phase 6 reports for what those steps observed, under its closing
  `### Observation report items` heading, for a phase that runs after an already-successful merge
  and is explicitly allowed to degrade. It defers the rarer `Tick & close` gate in turn to
  `merge-gate-issue-tick-offer`, loaded only once step 3 has recorded a tick-eligible issue. Like
  `merge-gate-checkout-boundary` it reuses an existing trigger, `issue-post-merge-observation`'s,
  because the two load at the same moment. Two further lazy fragments keep its rarer paths out of
  the eager text: `merge-gate-issue-references`, loaded by a Phase 0 pointer only when the `pr-read`
  reports the receipt `absent` (the `pr-issue-references` read, its digest and its observer-only
  entry), and `merge-gate-issue-judgment`, loaded from step 3 only when an open forge issue states
  no acceptance criteria (the `pr-acceptance-sources` snapshot and the read-only `acceptance-reviewer`
  spawn at `merge-gate-issue-observation/acceptance-review`). What separates the fifth fragment from the four above is **where the
  cut runs**: the section's heading, its entry condition and its missing-receipt rule stay in the
  always-loaded core, because the entry condition is stated a third time inside the moved region –
  defer all of it and the run would decide whether it may enter the phase from text it has not
  loaded. A fragment that holds a phase body therefore keeps that phase's entry gate outside it,
  which is the general form of the rule the conflict pointer states for a mode. Phase 6's report of
  the lifecycle receipt result stays in the core for the same reason: a merge without a valid
  receipt ends Phase 5.5 before the fragment loads, and still owes that report.
  `merge-gate-check-list-waiver` is the sixth, holding the rule bullets and the `ask` fence of Phase
  4's no-check-list waiver, and it takes the fifth's cut: the section heading with an entry gate
  stating when the question can arise stays in the always-loaded core, together with condition 2's
  clause naming the waiver, Phase 2's unreported-list rule, the wisdom record, and the Phase-6 report
  of a merge on a waived check list. Its trigger – a Phase-4 evaluation's fresh read stating
  `checksReported: false` – is deliberately broader than the `ask` fence's own `when:`, because
  every branch that poses **no** question is decided inside the moved text as well; a pointer firing
  only where the question is posed would leave those runs deciding from text they have not loaded.
  `merge-gate-provider-settled-threads` is the seventh, holding the rule for a forge that can
  neither reply to nor resolve review threads: when a configured bot's thread counts as settled by
  that reviewer's later approval, which read it is evaluated on, its fail-closed cases, and the
  report wording for settled and still-blocking threads. Its trigger is the Phase 0 forge preflight
  reporting **both** `reviewThreadReplies` and `reviewThreadResolution` unsupported, and its pointer
  sits at column 0 after the Phase 0 list. Phase 3 step 5, conditions 6 and 7, and Phase 6 keep
  only a short reference to it in the always-loaded core, so a GitHub run, or any forge that
  supports either thread write, never loads it.
  `source-upstream-sync` is the single-consumer `deliver` fragment for step 1.1's upstream decision
  flow, and it takes the same cut: the `upstream-status` call and the notice for every state that
  poses no question stay in the always-loaded core, and the pointer fires on all three question
  states (`behind`, `behind-overlap`, `diverged`) rather than only on the one that offers a
  fast-forward. Because `deliver` is not reachable from `merge-gate`, the pointer does not widen
  the merge-gate eval identity.
  `deliver-committed-range` is the single-consumer `deliver` fragment for the route that publishes
  session-made commits when the reconciled candidate is empty. Its pointer sits before the manifest
  display and fires when that candidate is empty and the source tree and index are clean, untracked
  paths included; a dirty checkout never loads it. It nests lazy pointers to
  `base-branch-resolution` (range-base derivation) and `remote-helper-contract` (the existing-PR
  lookup), and holds the route's only `ask` fence, which is unscored.
  `deliver-publication-preflight` is the single-consumer `deliver` fragment for the publication-path
  stop on the pull-request path (the local merge path never loads it): the host-tool and host-thread writer shapes, the host-thread consent question, the stop
  report, and the supported alternatives. Its one pointer sits at step 1.1, after the host policy
  is set, and fires when that policy is `restricted` or a `publication-preflight` call (step 1.1,
  step 3.3, or a resume) returns `unsupported`; a supported unrestricted run never loads it.
  `pr-publication-thread` is the single-consumer `pr` fragment for the consented T3 Code
  host-thread transport, lazy from `pr` when the `deliver` handoff carries
  `Publication transport: host-thread`.
  `deliver-partial-diff-resume` (the resume and release entry with its step map) is the single-consumer
  `deliver` fragment lazy from step 1.1, loaded only when `worktree inspect` lists a retained
  `partial-diff` record. `deliver-local-merge` (the local completion path: preflight checks, base update,
  base-moved rule, removal and stops) is the single-consumer `deliver` fragment lazy from step 1.1, loaded
  only when the early base resolution selects the local path or a resumed record's `resume.completion`
  is `local-merge`. `worktree-partial-diff-recovery` (ledger schema, size bound, proofs and call
  shapes) is lazy from `worktree-lifecycle`, so the always-loaded lifecycle contract keeps only the
  state-machine rows and a pointer. `deliver-partial-diff-resume` and `worktree-partial-diff-recovery`
  widen the eval identity of every suite whose tool reaches them; `deliver-local-merge` is lazy from
  `deliver` only, so it widens only the suite that loads `deliver` (`build-context`).
  `config-migration` is the live proof that a fragment may be eager in one file and lazy in another:
  twelve tools that read configuration on every run inline its always-read core, while seven others
  defer the whole fragment behind their own first configuration read. `worktree-lifecycle`,
  `adr-convention` and `review-bot-state` follow the same pattern with one lazy host each:
  `apply-issues`, `apply-review` and `iterate`.

  `tracker-label-roles` is eager in its two lazily loaded hosts, `issue-tracker-forge` and
  `issue-post-merge-observation`, and deliberately not in `config-migration`, which every tool loads.

  `remote-helper-contract` is eager in both `issue-tracker-forge` and `pr-review-comments`. A lazy
  pointer beside the first PR helper invocation proved nondeterministic: a run could invoke the
  helper before loading the pointer and omit the required `cwd`. The invocation, envelope, error and
  working-directory rules therefore stay inline wherever forge helper operations are available.
  PR review publication still retains its later `issue-tracker-forge` pointer because that distinct
  decision point needs the canonical finding `Signature`; PR plumbing does not carry the rest of
  the forge fragment merely to learn how to invoke the helper.

A fragment qualifies for deferral only when it serves **one nameable decision point** and the
pointer states that trigger. Where a fragment is read in nearly every run anyway — review's
configuration schema, for instance — deferring it would move the measured number without saving
anything real, so it stays inline.

Splitting also pays off without any deferral, when the halves have **different consumers**:
`config-migration` kept the config locator and the table encoding every reader needs, while the
`mergeGate.*` key table moved to `config-merge-gate-keys` (included by `setup` and `iterate`,
while `merge-gate` states the keys in its own `## Configuration` section) and the setup-only
language and legacy-`config.json` contracts moved to `config-setup-migration` (included by `setup`
alone). `pr-review-thread-writes` is the same cut on the write side of `pr-review-comments`,
included by `iterate` and `pr-review-integration`. Each half is still eagerly included where it is
needed; the saving is that a consumer no longer inlines the part it never reads.

The fragment is delivered **once per consumer target**, deduplicated, to that skill's `shared/`
directory and rendered there through the same pipeline as a tool body (nested eager includes,
nested load pointers, `{{VERSION}}`, `ask`, portable worker preparation, then references). A
worker reads the file at runtime the same way the router loads `tools/<tool>.md` on demand or
`apply` loads its `apply-*.md` siblings.

Execution-location behavior intentionally remains instruction-level and harness-neutral: Git
metadata verifies the absolute root and checkout identity, while Claude- or Codex-managed
worktree lifecycle stays outside Effective Flow ownership. No runtime helper or configuration
schema is required for the receipt.

## Writing prompt text

The rule for writing prompt text, including its scope, is canonical in
[`AGENTS.md`](../../AGENTS.md), section "Writing prompt text"; this section maps each point onto
the build.

- **Length is paid on every run.** The context-budget guard (see "Guards") measures every tool's
  always-loaded core, and the "**Context budget.**" paragraph below makes each tool's budget a
  ratchet, not room to fill. An eager `src/shared` fragment is charged to every host that includes it, so
  one line added there raises several measurements at once. `AGENTS.md` is paid in every session
  but has no guard, so the rule is all that holds it.
  For `merge-gate`, include the built `shared/merge-gate-delegated-run.md` in the gate thread's
  context cost. Measure its bytes and lines after a build. Moving a section
  behind a branch-specific load saves a read only on paths that skip that branch. A smaller
  initial read also leaves more room for later rounds and reduces the cost of rereads after compaction.
- **State a contract once, in its owning fragment.** Every other source reaches it through an
  ` ```include ` or ` ```lazy-include ` fence (see "Placeholder and directive syntax") or a
  pointer that names the owning file, never through a restated copy. For a playbook a central
  skill owns, the ownership contract in [`skill-ownership.md`](skill-ownership.md), section "The
  layered contract", decides what the source still carries.
- **Keep rare edge cases out of eager text.** Deferral follows "Progressive disclosure beyond the
  router" unchanged: only a mode-gated block that serves one nameable decision point qualifies,
  and its pointer states that trigger as the load trigger (`when:`). A fragment on the "Core flow
  stays inline" list itself stays eager; a genuine branch inside it may move behind a nested
  pointer only under the same one-nameable-decision-point rule, as `chat-language` does with
  `typography-rules`. "Rare" alone never qualifies text for deferral.
- **Prefer one precise sentence to an explanation of its history.** Keep the reason that
  constrains the next edit, such as why a gate runs in its order. Move how the text came to be –
  an earlier issue, an older wording, a migration – to the plan archive, the commit message or an
  ADR.
- **A test that reads source prose must name the invariant it protects.** State the invariant in
  a comment block above the test and name the property in the assertion message; the test "every
  merge-gate lazy pointer names the decision point that loads it" in
  `test/workflow-contracts.test.mjs` and its comment are the model. Anchor the assertion on the
  smallest stable phrase or marker, so rewording stays free while losing the invariant fails. When
  tightening an assertion, mutate the source deliberately and confirm the test fails.

### Latency

Latency is paid in round trips, not in context size. A session analysis over ten days of real
runs measured, in aggregates:

- A model round trip costs about 5 s; time to first token rose only about 0.15 s per additional
  100k context tokens.
- About 5,600 separate helper calls cost about 8 h of model time on flow control.
- Worker check runs took about 28 h, including 14 kills at the foreground limit.
- Improvised polling loops took about 6 h.

**Principle slots.** `AGENTS.md` points 6–9 are reserved in this order. The bold name is the
stable ID across plans. Each is pending until the plan named here lands it.

| Point | Principle               | Owning plan (file name)                                                         | Lands with     | Status |
| ----- | ----------------------- | ------------------------------------------------------------------------------- | -------------- | ------ |
| 6     | **Round trips**         | `2026-12-11-batch-the-fixed-helper-call-sequences-into-composite-operations.md` | increment 1    | active |
| 7     | **Run-constant values** | `2026-12-11-batch-the-fixed-helper-call-sequences-into-composite-operations.md` | increment 3    | active |
| 8     | **Waiting**             | `2026-12-11-replace-improvised-polling-with-prescribed-blocking-waits.md`       | increment 2    | active |
| 9     | **Check runs**          | `2026-12-11-proportionate-check-runs-and-long-command-handling-for-workers.md`  | that plan's PR | active |

Point 9 is owned by `src/tools/fix.md` and `src/shared/top-level-gate-run.md`; its budget is guarded
by `test/fix-validation-budget-contract.test.mjs` and the existing build validation budget contract.

The gist of each: a step's reads go through one composite helper operation (**Round trips**);
a run-constant value is selected once per spawn wave and used verbatim, never re-derived from
memory (**Run-constant values**); every wait uses a prescribed form, foreground waits stay below
the foreground limit, and delegated orchestrators start no background commands (**Waiting**);
whole-suite checks follow their full-suite budget, and one expected to outlast the foreground
limit defers to the top-level orchestrator (**Check runs**).

**Waiting** is owned by [`waiting.md`](../../src/shared/waiting.md) and guarded by
[`no-improvised-polling-contract.test.mjs`](../../test/no-improvised-polling-contract.test.mjs).

- **Landing rule.** The PR that lands a principle inserts it into `AGENTS.md` at its fixed slot,
  whatever order the plans land in, and switches its entry here from pending to active, naming
  its owning fragment and guard. The first landing PR also rewrites the `AGENTS.md` scope
  sentence to "Points 1–4 and 6–9 govern prompt text under `src/` and this file; point 5 governs
  `test/*.test.mjs`." If an owning plan is abandoned, its principle stays pending and never
  reaches `AGENTS.md`; a later review removes or reassigns it, keeping the slot reserved or
  renumbering the following points once. If the implemented mechanism differs from the
  principle's wording, the mechanism wins and the principle is reworded in its landing PR.
- **Enforcement.** It lives in the owning plans' guards and contract tests. There is deliberately
  no counting guard for these principles.
  [Merge-gate](../../src/shared/merge-gate-delegated-run.md) and [iterate](../../src/tools/iterate.md)
  apply **Round trips**. The [helper call contract](../../test/merge-gate-helper-calls-contract.test.mjs)
  verifies both. [Executable model selection](../../src/shared/model-selection.md) and its
  [contract tests](../../test/model-selection.test.mjs) cover **Run-constant values**.
- **Byte baseline.** `AGENTS.md` is 19,217 bytes (`wc -c AGENTS.md` on `develop` at commit
  `08119fe7`). Every landing PR checks `wc -c AGENTS.md` and stays at or below the baseline plus
  800 bytes. Its review also checks that no `AGENTS.md` principle points at a file that does not
  exist on its branch.

**Measuring with `retro`.** The bundled session-timing helper
(`src/scripts/session-timing-core.mjs`) reads Claude Code sessions only and has no command class
for helper calls; they count as `other-shell`. Compare before and after a landing on the `model`
segment (request count and time), the `sleep/wait` class, and the `pnpm test`, `build` and
`format/lint` classes. Record aggregates only, with no repository names, paths or session IDs.

## Worker rendering

Each `src/agents/<name>.md` body is the only worker contract. The renderer writes it to
`workers/effective-flow-<name>.md`; instructions that reference a worker receive a short delegation
protocol telling the harness to load only the selected contract and use built-in general-purpose
subagent dispatch when permitted and available, otherwise the eligible leaf transport in
`shared/t3-delegation-transport.md`. The handoff starts with zero inherited turns when supported,
otherwise the smallest history. The protocol adds a compact, self-contained handoff and reserves
worker starts and analysis fan-out for the workflow/tool orchestrator; the selected worker is
always a leaf. This is orchestration metadata, not a duplicate domain playbook: centrally
discovered skills remain authoritative for their declared domains.

Worker limits live in the contract text. The built-in subagent mechanism offers no per-role tool
list, so the leaf rule comes from the delegation mandate that every worker embeds, and a worker
that must not write states that in a limit sentence of its own body. Agent frontmatter carries
`tier:` only; the build rejects a `claude:` or `codex:` block. Tests read each worker's rights
from the roster `test/support/worker-capabilities.mjs` (checked by
`test/worker-capabilities.test.mjs`) and assert that the contract text states them.

Model and effort derive from each agent's `tier:`: the five Quality implementers (`deep-fast`) use
Claude `opus`/`medium` and Codex `gpt-6.2-sol`/`medium`; reviewers and the merge-conflict resolver
(`deep`) use Claude `opus`/`high` and Codex `gpt-6.2-sol`/`high`; support roles (`standard`) use
Claude `sonnet`/`medium` and Codex `gpt-6.1-terra`/`medium`. The source agent files are the
canonical per-role assignments. Worker contracts carry no model metadata, so a manager cannot
enforce a worker profile natively; instead each spawn site passes the tier's values for the harness
that runs it, and the authorized first implementation spawns add a Fast tier line (see "Model
tiers"). The provider mappings live only in `build.mjs` and are validated before rendering; these
aliases are replaceable build metadata, not part of project configuration.

Fast-capable routes are classified centrally after the project-routing table is parsed. The five
current routes—tooling, frontend JavaScript/TypeScript, Node.js, Rust, and generic product
implementation—resolve to five unique base workers. No `src/agents/*-fast.md` source exists, and
the build writes no Fast worker file: the token `{{AGENT_PROFILE:X:fast}}` renders the routed worker
contract "at the Fast tier", and the one spawn site its phase binds to renders a **Fast tier line**
from `AGENT_PROFILE_MAPPINGS.fast` beside its Quality (`deep-fast`) line. The orchestrator uses
exactly one of them per the packet's selected profile; the harness family and the qualification
decide, at run time, whether Fast is allowed (see the protocol guide). The portable build is
measured. Build guards reject Fast worker identifiers, inventories and unresolved profile tokens,
and provider model names outside build-generated tier text and the Fast tier line (see "Model
tiers"). The token is authorized only in the initial implementation phase of `build`, `refactor`
and `fix`. `build` Phase 2, `refactor` Phase 3 and `fix` Phase 3 each use it for their five
Fast-capable implementers.

Tool references use the harness-neutral notation `effective-flow <tool>`. The router also states
the executable forms `/effective-flow` (Claude Code) and `$effective-flow` (Codex, and T3 Code with
any provider), so both managers install the same bytes instead of selecting by traversal order. It
tells the model to pick the prefix for chat text by the client surface the user types into,
identified only from context signals (never a shell or environment check): `/effective-flow` only
for Claude Code itself with no wrapping host, `$effective-flow` for T3 Code, any other wrapping
host and whenever the signal is unclear.

**Context budget.** The always-loaded core of every tool is measured and enforced during the
build (see "Guards"), each against its own per-tool budget: the `contextBudget: <n>` line that ends
the frontmatter of the tool's own source. The build prints the measured size and budget of every
tool in the `Always-loaded core (lines/budget)` report, ordered by limit descending and then tool
name ascending; read current figures and exact headroom there, not from this guide. The conditional
Profile contract stays in the lazy `setup-profiles` fragment and therefore does not count toward
`setup`'s always-loaded core.

Every budget is a **measured backlog, not a target**. It records what a tool's always-loaded core
costs today; it is not a size anyone argued for. Moving a mode-gated block behind a `lazy-include`
lowers the budgets it touches, so a large number reads as work outstanding and never as room to
fill.

Headroom is a flat ten-line ceiling rather than a percentage, because a percentage hands the
largest tools the most room, which is where unwatched growth is most expensive. Ten lines absorb
the next justified rule or the short pointer a deferral leaves behind without hiding a regression.
It is a ceiling, not a fixed offset: most tools carry less, because a deferral that shrank a tool
was recorded by lowering its budget to the new measurement, not by re-adding the full ten.

The line count is the number of newline-split parts (`split('\n').length`), one more than `wc -l`
reports for a newline-terminated file, so a budget derived from `wc -l` is a line short of what it
looks like. Measure with `node build.mjs` and take the figure from the report.

Six budgets once carried a `+6 (goal-completion)` marker. That raise was the one case where the
line metric and the real context cost pointed in opposite directions: `src/shared/goal-completion.md`
stated its whole progress contract as a single 2 893-character line, which cost one line of budget
and roughly 700 tokens in each of its ten eager consumers. Rewriting it as the invariants it
guarantees dropped the fragment from 4 413 to 3 036 characters while adding six lines, so every
eager consumer grew by exactly six lines and shrank in tokens. Each marker was that measured delta
and nothing more; the four other eager consumers (`merge-gate`, `docs`, `build`, `fix`) already
had enough headroom and were left alone. A later re-measurement folded the deltas into fresh
measurements, so every budget is again a measurement plus its headroom. Raise a budget this way
only when a measurement points the same way.

To raise a budget, edit the `contextBudget` line in that tool's own file to the measured count plus
at most ten. Two branches raising different tools' budgets touch different files and merge without
conflict; two raises of the same tool still conflict, which is intended. Changing the `focus` budget
(in `src/tools/focus.md`) owes no requalification: the binding-drift rule in
[`focus-host-acceptance.md`](focus-host-acceptance.md) treats that one line as binding drift, and the
focus digest guard hashes the file without it. Any other edit to `src/tools/focus.md` still does.

## Model tiers

Every spawn runs on a provider-neutral model tier: `mechanical`, `standard`, `deep-fast` or `deep`. Rationale
and decisions: [Per-spawn model tiers](../adr/per-spawn-model-tiers.md). The mechanics are:

The build also emits `scripts/model-selection-contract.json`, derived from the
same validated mapping, role defaults and spawn sites. The shipped `model-selection.mjs` CLI
resolves dispatch settings from it, enforcing allowed moves and retry floors. Every rendered
spawn marker adds its exact selection-site ID and a pointer to `shared/model-selection.md`.
No second provider mapping or project configuration is introduced.

The contract also carries `panelModels` and a per-site `panel` flag. `PANEL_MODEL_ALLOWLIST` in
`build.mjs` lists, per harness, the models a panel member may use; `validatePanelModelAllowlist`
rejects a repeated or invalid name and a model equal to that harness's `deep` model, and the
provider-name guard treats allowlisted names like mapped ones. `select` requires `panelModel` at a
panel site, rejects it elsewhere, and takes the effort from the `deep` mapping. See the
[scoped exception](../adr/per-spawn-model-tiers.md).

The contract also carries `t3Pins`, the T3 Code catalog ID of each Claude alias, for
the [T3 delegation transport](../adr/t3-delegate-task-transport.md). `T3_MODEL_PINS` in `build.mjs`
is the one source. `validateT3ModelPins` derives the alias set from `MODEL_TIER_MAPPINGS[*].claude.model`
and `PANEL_MODEL_ALLOWLIST.claude`, and rejects a missing pin, a pin no alias uses and a value that is
not one bounded catalog-ID token. `validateContract` requires `t3Pins` on the `portable`
contract, and the pinned IDs join the provider-name guard lists, so shipped prose never names one. `select` takes
`transport: "t3-delegate"` as a separate path, not a harness classification: it resolves the spawn
target from a bounded projection of `orchestrator_capabilities`, returns `TRANSPORT_UNAVAILABLE`
(exit code 3, with a `data.reason`) where the host offers no match, and `verify` on such a
selection always returns `UNVERIFIED`.

`select` emits the role/parameters, normalized expected model/effort and contract digest. `verify`
recomputes that selection and reads a supported independent execution source. The Codex adapter
reads only an explicitly supplied exact Codex rollout file: no session discovery or directory
enumeration. It binds `session_meta.id` and the parent spawn identity, checks every `turn_context`
model/effort, and returns sanitized settings and coverage. Requested values and
inline worker assertions are rejected as execution proof. Missing/unsupported evidence is
`UNVERIFIED`; contradictory settings are `MODEL_MISMATCH`. Only matching evidence is `verified`.
Recheck at terminal result acceptance after resumes; a previous snapshot proves no future turn.
This is a check of host-recorded settings, not provider billing telemetry. Fast keeps its
eligibility and measurement owner.

`fast` returns only the Fast values from the contract's `AGENT_PROFILE_MAPPINGS.fast` copy for a
portable first-implementation site and authorizes nothing; the pilot helper and the eligibility gate
enforce. For a Fast selection `verify` also accepts the `claude-subagent-transcript` adapter: the
orchestrator passes only the `agentId` of the Agent tool result, the helper reads
`CLAUDE_CODE_SESSION_ID` and `CLAUDE_CONFIG_DIR` (the narrow environment exception) and builds
exactly `<projects>/<project>/<session>/subagents/agent-<id>.jsonl`, rejects traversal and symlinks,
requires matching `sessionId` and `agentId`, and extracts from `type: assistant` entries only
`message.model`, `effort` and the host `version`. `<projects>` is `$CLAUDE_CONFIG_DIR/projects` for an
absolute value, `~/.claude/projects` when unset, and otherwise `unverified`. `<project>` is the
working directory's Claude project name (`/` and every other non-alphanumeric character become `-`),
else the single directory in `<projects>` holding the session, found by listing at most 4096 names
without reading any file. The Codex adapter additionally reads the session's `cli_version`. A Fast
`verify` returns `data.modelCompliance` (`verified`, `mismatch`, `unverified`) for every well-formed
request, `unverified` without evidence or handles or without a readable installed qualification
record; an `INVALID_*` error records `unverified`. A Fast
`mismatch` is the one exception to `MODEL_MISMATCH` and keeps the work.

- **One mapping.** `MODEL_TIER_MAPPINGS` in `build.mjs` maps each tier to Claude Code
  `model`/`effort` and Codex `model`/`reasoning_effort` (frozen, next to `AGENT_PROFILE_MAPPINGS`,
  which keeps the Fast values). It is validated against the supported vocabularies before any
  rendering (see "Guards"). The current values are `mechanical` Claude `haiku`/`low` and Codex
  `gpt-6-luna`/`low`, `standard` `sonnet`/`medium` and `gpt-6.1-terra`/`medium`, `deep-fast`
  `opus`/`medium` and `gpt-6.2-sol`/`medium`, `deep` `opus`/`high` and `gpt-6.2-sol`/`high`.
- **Role default.** An agent's `tier:` is the single source of its Claude and Codex model
  and effort. `{{MODEL_TIER_ROLE_DEFAULTS}}` renders the role table into `model-tiers` from the same
  field.
- **Spawn sites.** `src/shared/model-tiers.md` holds the `## Spawn sites` table with the columns
  `Site | Spawn | Tier | Down | Panel`. `Site` is `` `<tool>/<id>` ``, `Spawn` a short description without
  placeholders, `Tier` one of `` `mechanical` ``, `` `standard` ``, `` `deep` `` or
  `` `role:<agent>[,<agent>…]` `` (worker spawns resolve to the agents' `tier:`; a literal
  `` `deep-fast` `` fails, so that tier is reachable only through a role), and `Down` `` `yes` `` or
  `` `no` ``. `no` marks a site that may not move down; a site resolving only to `deep-fast` or
  `deep` must say `no`. A `standard` site with `Down: no` renders "no downward
  move". `Panel` is `` `yes` `` or `` `no` ``; a `yes` site (today `backlog-audit/panel`) must be the
  literal `deep` tier with `Down: no`, and takes its model from the panel allowlist instead of the tier
  mapping. Differing role tiers at one site render one clause per role. At the two Fast-adopting
  initial-implementation sites the marker follows a sentence binding the rendered line to the
  Quality selectors; a Fast spawn's own values are owned by `execution-profiles`.
- **Reconciliation.** Each marker id must be `<owner>/<id>` with the owner equal to the
  containing source, unique across all sources and present in the table, and every table row needs
  its marker. Markers in the router or an agent source fail, as does a marker line with any other
  shape or inside any fenced block. Workers spawn nothing: a marked fragment among an agent's eager
  includes, direct or nested, and a tier line in a rendered worker body fail. No
  `<!-- spawn-site:` marker may survive in a built file, and `model-tiers.md` is the only
  source that may contain the two generated placeholders (once each) or the table markers.
- **Provider names.** The build output may name provider
  models only inside build-generated tier text: an exact rendered line of the marked table and an
  exact two-harness values phrase rendered from `MODEL_TIER_MAPPINGS` inside a spawn-site line, and
  the exact Fast values phrase rendered from `AGENT_PROFILE_MAPPINGS.fast` inside a line named
  `Fast tier:`. The Fast exemption follows that name, never the coincidental equality of the Fast
  values with the `standard` tier, so the mapping can diverge without a guard change. Line-start `model:`/`effort:` keys, Fast stems and inventories
  stay forbidden there.
- **Fast tier line.** At an authorized portable Fast site the renderer writes the Fast tier line
  directly before the site's `Model selection site:` line; a rendered Fast tier line anywhere else,
  or in a worker body, fails the build.
- **Pilot identity.** The pilot protocol module is copied byte for byte and cannot import
  `build.mjs`, so it carries the SHA-256 digest of the canonical `MODEL_TIER_MAPPINGS` `deep-fast`
  and `deep` entries (`PILOT_MEASUREMENT_QUALITY_MAPPING_IDENTITY`). The build fails when it
  differs from the digest it computes, so a change of either tier's values needs a new protocol
  version and migration ([protocol guide](model-tiering-pilot-protocol.md#quality-mapping-identity)).
  Every Fast-capable implementer must declare `tier: deep-fast`, the Quality tier that identity
  binds, and every Fast site must resolve to it.
- **Context budget.** The mandate's tier sentence and lazy pointer add lines to every tool that
  includes it; the spawn-site lines render in place of the marker and count in the built core.
- **`mechanical` eligibility.** A site is `mechanical` only when all five conditions hold. The
  criteria are maintainer-facing: no runtime decision reads them, so `model-tiers` carries only the
  table row.
  - (a) The spawn is read-only and returns a draft or facts only.
  - (b) Its inputs are bounded and named in the brief.
  - (c) The orchestrator checks the output before any effect.
  - (d) The spawn makes no safety, classification, judgment or approval decision and asks the user
    nothing.
  - (e) The orchestrator does not itself read the bulk input the spawn reads, so work actually
    moves. For `pr/body-draft` that bulk is the full diff and the plan content; `--stat`,
    `--name-only` and commit messages stay allowed.
    The criteria `pr` step 9 reads with `issue-acceptance-criteria` are small quoted data the
    brief carries (`src/shared/pr-criteria-coverage.md`), not bulk input.

  `pr/body-draft` (the PR body draft in `pr` step 9) is the first real `mechanical` site; the
  no-op `merge-gate-delegated-run/nested-spawn-probe` is the only other one.

## Optional upstream ownership audit

Maintainers can inspect a supplied local checkout, its `skills/` directory, or a newline-delimited
listing file without changing normal CI:

```sh
pnpm audit:skill-ownership -- /path/to/skills.sebastian-software.com
```

The audit reports upstream skills without declared Effective Flow relationships as review
candidates and also notes declared relationship skills absent from the supplied input. Candidate
findings are advisory: they do not produce a failing status, mutate the manifest, assign a
classification, or run during `build`, `test`, or `agent:check`. A candidate may remain unrelated
indefinitely. Update the relationship manifest only after a human review establishes a concrete
Effective Flow consumer; refresh the informational provenance only when that relationship review
actually occurs.

## Further reading

- [`architecture.md`](architecture.md) – source-to-dist model and repo structure.
- [`plan-conventions.md`](plan-conventions.md) – plan-file schema.
- [`release-and-installation.md`](release-and-installation.md) – version stamp and release.
- [`AGENTS.md`](../../AGENTS.md) – the always-loaded behavior **rules** (the tool-rename alias,
  the per-tool `contextBudget` line, writing prompt text, the leaf boundary of workers, no AI attribution); the build **mechanics** those rules refer to are canonical here.
  Language, delegation, commit, and plan contracts are the shipped fragments under
  [`src/shared/`](../../src/shared/).

### Flat-planning route closure

`PORTABLE_ROUTE` entries in `build-lib.mjs` name explicit shared-fragment dependencies beside their
text. `collectRoutedIncludeNames` adds them to the ordinary include edges, so the closure checks and
the setup-status reachability follow Issue Buddy preflight and plan-run, Autopilot issue-source
preflight and `flat-planning-cleanup` to `shared/issue-buddy-flat-planning.md`. That fragment uses the
helper pair `issue-buddy-flat-planning.mjs` and `issue-buddy-flat-planning-core.mjs`. After the
last writer the helper schedules one weakness check, and a leaf's `write-findings` that reports a
weakness records the stop before it stores anything. A reported finding that is never recorded ends
the schedule as `pass-stop`, which never publishes.

Delegation through the harness's own subagents keeps the existing nested plan-run path; only the
already-fixed `t3-delegate` route selects the flat entry.

## Structure 2 migration integration

`src/tools/flow-upgrade.md` owns the migration orchestration; its lazy delivery and tracker
fragments reuse the existing approval, merge and tracker contracts. The runtime helper modules
under `src/scripts/flow-upgrade*` own inventory, candidate and record checks, activation, ledger
and reconciliation mechanics. Register each shipped runtime file in `RUNTIME_SCRIPT_FILES`; edit
source rather than generated `dist/`. The [user guide](../user-guide/flow-upgrade.md) describes
the operator path.

The gate's activation-record provider reads the target through read-only Git plumbing without
lazy fetch. It verifies the recorded blobs and candidate digest at the target or at the first-parent
commit introducing the record. A missing ref or shallow history can make evidence unavailable.
The visible write prechecks all prior digests; hidden writes use a lock and journal, with the
completion record written last. Migration approval binds the final candidate and individual
decisions; pre-merge freshness verifies the prospective tree. The record is cooperative evidence,
not a security boundary. See the source contracts for limits and failure handling.

Package 11 acceptance, pilots and release are separate from implementation: do not infer their
completion from the presence of these files. The planned gate switch is the final implementation
change; the release sequence is in [release and installation](release-and-installation.md#structure-2-release-sequence).
