# Establish the 2.0 integration branch and migration gate

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Keep the 2.0 work isolated from 1.x while giving every package one integration target and a reusable check for repository structure activation. This is work package 0 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 10. The planning source is concept PR #949 at `28eafcd0`, merged into `develop` as `85653f7f`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 0.
**Original outcome:** Keep the 2.0 work isolated from 1.x while giving every package one integration target and a reusable check for repository structure activation.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: None.
**Continuation decision:** None.

## Architecture decisions

- This package itself is delivered into `develop` and shipped in an ordinary 1.x feature release, so the installed skill knows the `**Base branch:**` field before packages 1 to 11 run. The gate stays inactive in that release.
- After this package is merged, create and verify `origin/effective-flow/2.0-integration` from `origin/develop`.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.
- The gate resolver is a read-only evidence seam: it computes one outcome from repository data and declared evidence providers. Package 0 ships no producer of activation evidence. Package 10 adds the setup proof and package 11 adds the activation record as providers of the same seam.
- Every non-current outcome blocks normal tools before side effects. Outcomes differ only in their code and recovery hint. No user-facing opt-out exists.
- With no integration target, base-branch resolution is unchanged: `delivery.baseBranch`, else the existing `origin/HEAD` / `origin/main` derivation.
- The per-run integration target lives in a new optional plan header field `**Base branch:**` (German `**Basisbranch:**`), for example `origin/effective-flow/2.0-integration`. Plan publication, autopilot, issue buddy and build read it and pass it to `base-branch-resolve` as the configured value; the plan field takes precedence over `delivery.baseBranch`. A plan without the field resolves exactly as today.
- The gate is wired into every entry now and held inactive by a build-time constant in `build.mjs`: while inactive the resolver computes and records the outcome but never blocks. The constant is no configuration key, environment variable or argument, so users get no opt-out; package 11 flips it. Fixtures exercise the active path directly.
- The integration branch gets no separate forge protection. Integration PRs rely on the shipped default `mergeGate.requireAllChecks: true`, so `merge-gate` waits for every reported check. Accepted trade-off: a manual merge outside `merge-gate` and a direct push are not prevented by the forge; only the maintainer merges into the integration branch, and the final PR into `develop` runs under `develop`'s own protection.

## Affected files

| File                                                                                                                                                               | Description                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/SKILL.md`, `build.mjs`                                                                                                                                        | One eager router line that calls the gate resolver; outcome handling behind a `lazy-include`. Build-time constant holding the gate inactive. Build-time guard that every exposed entry and every internal entry reachable from it carries the preflight decision. Updated `contextBudget` values from the build report. |
| `src/shared/plan-contract.md`, `src/scripts/plan-lint-core.mjs`                                                                                                    | Add the optional bilingual `**Base branch:**` / `**Basisbranch:**` header field and lint it as a valid `origin/<branch>` value.                                                                                                                                                                                         |
| New `src/scripts/<gate>.mjs` and `<gate>-core.mjs`, `build.mjs` `RUNTIME_SCRIPT_FILES`                                                                             | Thin JSON CLI over the importable resolver core; listed in `RUNTIME_SCRIPT_FILES`, since an unlisted script is never shipped.                                                                                                                                                                                           |
| `src/shared/config-migration.md`, `src/scripts/config-resolve-core.mjs`                                                                                            | Read the structure key and repository identity through the existing configuration path.                                                                                                                                                                                                                                 |
| `src/shared/base-branch-resolution.md`, `src/scripts/effective-flow-mechanics-core.mjs` (`base-branch-resolve`)                                                    | Accept the per-run integration target with its precedence over `delivery.baseBranch`.                                                                                                                                                                                                                                   |
| `src/shared/plan-publication.md`, `src/scripts/plan-publication-core.mjs`, `src/scripts/issue-buddy-core.mjs`, autopilot and build tool sources, `src/tools/pr.md` | Carry the resolved start ref and PR target together through publication, autopilot, issue buddy, build and delegated delivery.                                                                                                                                                                                          |
| `src/scripts/effective-flow-state-worktree-core.mjs`                                                                                                               | Worktree setup from the resolved start ref; exclude the resolved integration target from the cleanup `branch:` candidates.                                                                                                                                                                                              |
| `docs/developer-guide/configuration.md`, `docs/adr/effective-flow-project-setup.md`                                                                                | Specify the structure key, the integration target mechanism, the integration merge method and the release boundary.                                                                                                                                                                                                     |
| `.github/workflows/ci.yml`, `.github/workflows/release.yml`                                                                                                        | Verify CI coverage for PRs targeting the integration branch; keep the release trigger on `develop` only.                                                                                                                                                                                                                |
| `test/*.test.mjs` (resolver, base-branch, cleanup, generated-contract and workflow-trigger tests)                                                                  | Fixtures and guards named under Acceptance criteria.                                                                                                                                                                                                                                                                    |

## Implementation details

### Approach

1. Create `effective-flow/2.0-integration` from the `origin/develop` commit at implementation start (PR #949 is merged). Adopt an existing ref only when it descends from `origin/develop`, never from `main`, and carries no commits that did not arrive through a reviewed PR. Read the plan's `**Base branch:**` field as the per-run integration target, pass it to `src/shared/base-branch-resolution.md` ahead of `delivery.baseBranch`, and carry its resolved start ref and PR target together through plan publication, autopilot, issue buddy, worktree setup and delegated delivery. Packages 1 to 11 carry `**Base branch:** origin/effective-flow/2.0-integration`.
2. Name the structure key and its value type in the project-setup ADR configuration table (proposed `structure.version`, a positive integer). Define the resolver as an evidence seam with these inputs: checkout root, visibility, configuration values and the declared evidence providers. Its outcomes are `current`, `migration-required` (missing or old structure), `unsupported` (malformed or future state) and `evidence-unavailable`, each with a distinct error code and recovery hint. A version value alone is never proof of activation and yields `migration-required`. The resolver treats repository files as data and fails closed on parse errors. Only setup, version and cleanup are allowed under every outcome; packages 10 and 11 add the migration entry and the setup-proof admissions (concept, its review, foundation) to that allowlist through the same interface.
3. Interactive and unattended runs both stop before any side effect on a non-current outcome. An interactive run names the code and the recovery hint. An unattended run emits the machine-readable `migration-required` (or the other code) and ends.
4. Add fixtures for standard and hidden configuration, two linked worktrees and local delivery. The `current` fixture uses a test-only evidence provider. An existing product without Flow history yields `migration-required`.
5. Guard every generated entry, including internal workflows reached from exposed ones, so an alias or delegation cannot bypass the decision. Keep evidence resolution lazy and shared. While the build-time constant holds the gate inactive, every entry computes the outcome and proceeds; fixtures run the active path.
6. Synchronize the integration branch with `develop` by a merge, never a rebase, through a PR into the integration branch with CI, after each `develop` release and at least weekly, by the maintainer. Package PRs into the integration branch reference issues with `Refs #N`, since `close-develop-issues.yml` only runs on `develop`. Record the integration merge method in the ADR change of this package; issue closure and changelog shape are decided in package 11's final PR.

### Edge cases

- A local `effective-flow/2.0-integration` without own commits is an ancestor of `origin/develop`; cleanup must not offer it for deletion.
- Malformed, future or unreadable structure metadata blocks with its own code and never proceeds.
- Evidence that cannot be read (for example an unreadable merged receipt in package 11) yields `evidence-unavailable` and blocks.

### Dependencies and handoff

- Prerequisite packages: None.
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope; PR #949 merged unchanged at that revision.
- Dependent packages consume: the integration-target carrier, the resolver seam with its outcome enum, error codes and provider slots, and the per-outcome allowlist.

## Acceptance criteria

- [ ] A plan with `**Base branch:** origin/effective-flow/2.0-integration` resolves its start ref and PR target to the integration branch in publication, autopilot, issue buddy and build fixtures; a plan without the field resolves `delivery.baseBranch` as before; plan-lint rejects a malformed value.
- [ ] An end-to-end package run creates its delivery branch from the verified integration ref and opens its draft PR against the integration target, recorded as manual pilot evidence with the PR URL. An ordinary configured run still starts from and targets `develop`.
- [ ] Resolver fixtures: a legacy-structure fixture yields `migration-required` before any write; a fixture with only a version value and no evidence yields `migration-required`; a malformed or future fixture yields `unsupported`; an unreadable-evidence fixture yields `evidence-unavailable`; the test-provider fixture yields `current` and proceeds. Each non-current outcome blocks with its distinct code.
- [ ] Setup, version and cleanup run under every outcome; every other tool stops under a non-current outcome.
- [ ] A build-time guard fails when an exposed entry, or an internal entry reachable from one, lacks the preflight decision.
- [ ] No configuration key, environment variable or argument changes the gate's activation; only the build-time constant does.
- [ ] With the gate inactive, the candidate build passes `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution`, and a run in this unmigrated repository proceeds.
- [ ] A cleanup fixture shows that the resolved integration target is never a `branch:` candidate.
- [ ] A workflow-trigger test shows `ci.yml` runs on a PR targeting the integration branch and `release.yml` triggers only on `develop`.

## Validation plan

- Resolver, base-branch, cleanup and generated-contract fixtures as named under Acceptance criteria. Verify that the integration branch descends from `origin/develop` and never from `main`.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Record the end-to-end package run (first acceptance criterion) as manual pilot evidence with its PR URL.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Deep plan review checked contradictions, gate semantics, base-branch flow, cleanup interaction, branch security, file coverage, acceptance evidence and prompt cost against the merged concept and `origin/develop`. Nine findings were incorporated directly; the three decision points were decided by the user and incorporated.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        2 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    3 |

### Findings

- **Architecture · Critical.** No carrier for the per-run integration target: `base-branch-resolution` reads only `delivery.baseBranch`, and nothing states where the target comes from, its precedence, or how it reaches autopilot, issue buddy and delivery. Decided: optional plan header field `**Base branch:**` with precedence over `delivery.baseBranch`; contract, lint, consumers and a criterion added.
- **Architecture · Critical.** "Inactive" gate behavior was undefined and conflicted with blocking acceptance; this repository stays on legacy structure until package 11. Decided: entries wired now, held inactive by a build-time constant with no user opt-out; criteria added.
- **Architecture · Important.** "Active current structure" had no evidence contract. Incorporated: named key, evidence seam with outcome enum, codes and provider slots; a version value alone is no proof.
- **Security · Important.** Branch protection, required checks and the meaning of "verify existing ref" were unaddressed for a long-lived branch that later reaches `develop`. Ref verification incorporated in Approach step 1. Decided: no separate forge protection; integration PRs rely on the default `mergeGate.requireAllChecks: true`, with the bypass by manual merges recorded as an accepted trade-off.
- **Error cases · Important.** Cleanup offers local orphans under `refs/heads/effective-flow/` and excludes only the base and return branch, so it could offer the integration branch. Incorporated: exclusion, edge case and fixture.
- **Error cases · Important.** Fail-closed behavior and the interactive/unattended split were unspecified. Incorporated in Architecture decisions and Approach step 3.
- **Testability · Important.** Acceptance criteria did not cover entry coverage, tool exceptions or unavailable evidence, and one was not measurable. Incorporated: rewritten criteria and manual pilot evidence.
- **Scope · Important.** Affected files missed the base-branch resolver, publication, issue buddy, autopilot, `pr.md`, the worktree core, the new CLI/core pair with its `RUNTIME_SCRIPT_FILES` entry, and tests. Incorporated.
- **Scope · Note.** Merge method and issue references for package PRs were unstated. Incorporated in Approach step 6.
- **Maintainability · Note.** The develop sync procedure was vague. Incorporated in Approach step 6.
- **Maintainability · Note.** Trigger and validation wording was ambiguous ("after the concept is accepted", "source-only develop", "shipped consumer default"). Incorporated.
- **Maintainability · Note.** The entry wiring had no prompt-cost bound. Incorporated: one eager router line, outcome handling lazy, `contextBudget` updates.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Scope · Important.** The development gate and the production rollout need separate acceptance. The production gate activates with the upgrade in package 11.
- **Integration (independent review).** Use the base-resolution pair end to end and verify that the development gate never blocks package work. The plan incorporates this finding.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-10
**Workflow:** `effective-flow build` (Quality profile), worktree delivery to `develop`.

### Requirement

Work package 0: the `**Base branch:**` plan header as the per-run integration target, and the structure migration gate wired into every tool but held inactive by a build-time constant. By user decision this package itself ships into `develop` as an ordinary 1.x feature release; the integration branch is created only after the merge.

### Architecture decisions

- The plan header `**Base branch:** origin/<branch>` takes precedence over `delivery.baseBranch` for runs on that plan (`base-branch-resolve` input `planBaseBranch`, reported in `data.source`). A malformed value stops the run. Plan-lint and the resolver share one validator, which also rejects `@{` and `HEAD` parts.
- Amended criterion 1 (user decision): Issue Buddy keeps its pass-wide base and refuses a plan whose header names another base (`BASE_BRANCH_MISMATCH`) instead of resolving it. Build, apply and autopilot plan-source runs resolve the header.
- The gate resolver `structure-gate.mjs preflight` (`{cwd, tool}`) decides `current`, `migration-required`, `unsupported` or `evidence-unavailable`, each non-current outcome with its own code. Evidence comes from provider slots (`setup-proof`, `activation-record`); none ships yet, so the gate cannot be activated by data. Provider reads are bounded by a timeout that maps to unreadable.
- Activation only through `STRUCTURE_GATE_ACTIVE` in `build.mjs` (currently `false`), written into the generated `scripts/structure-gate-activation.json`; no configuration key, argument or environment variable changes it.
- Deviation from the plan (user decision): `focus` is admitted under every outcome beside setup, version and cleanup, and carries no gate line, so its digest-bound T3 acceptance record stays valid. The build guard names it as its one documented exception.
- A read-only Claude allow rule for `structure-gate.mjs preflight` is part of setup's allowlist (106 rules), so the gate line causes no permission prompt.
- Allowlist entries are validated against the guarded entry set; an internal tool reached from an admitted tool must be admitted for the same outcomes.

### Affected files

- Gate: `src/scripts/structure-gate{,-core}.mjs`, `src/shared/structure-gate.md`, `src/SKILL.md`, the `{{STRUCTURE_GATE}}` line in every `src/tools/*.md` except `focus.md`, `build.mjs`, `build-lib.mjs`, `src/scripts/config-resolve-core.mjs`, `scripts/distribution-smoke.mjs`.
- Base branch: `src/scripts/{plan-lint,effective-flow-mechanics,plan-publication,effective-flow-state-worktree}-core.mjs`, `src/shared/{plan-contract,plan-lint,base-branch-resolution,plan-publication,worktree-integration}.md`, `src/tools/{plan,issue-buddy}.md`.
- Allow rule: `src/scripts/claude-settings-core.mjs`, `src/shared/setup-allowlist.md`, helper comments in `effective-flow-state-harness-core.mjs` and `setup-status-core.mjs`.
- Docs: `AGENTS.md`, `docs/adr/effective-flow-project-setup.md` ("2.0 integration branch"), `docs/developer-guide/{build-system,configuration,release-and-installation}.md`, `docs/user-guide/{tools-setup,tools-understand,worktree-and-delivery}.md`.
- Tests: new `test/structure-gate.test.mjs`; extended mechanics, plan-lint, plan-publication, state, harness, setup-status, helper-call-shape, execution-profile and workflow-contract tests.

### Implementation details

- Cleanup never offers a branch that an open plan in `plan.dir` names as its Base branch.
- `contextBudget` lines were raised by at most two lines where the gate line required it; `focus` is unchanged.

### Test results

- Full gate (Phase 5): `pnpm agent:check`, `pnpm test` (8302 tests, 0 failures, 98 platform skips), `node build.mjs`, `pnpm test:distribution` passed.
- Final full gate after the review corrections (Phase 7, condition: `build.mjs` changed): 8308 tests, 0 failures, 98 platform skips; build and distribution passed.
- `pnpm eval <suite> verify`: all five suites pass integrity; freshness debt is expected because the router and the tool sources changed.

### Pending post-merge criteria

- Pending: "An end-to-end package run creates its delivery branch from the verified integration ref and opens its draft PR against the integration target, recorded as manual pilot evidence with the PR URL. An ordinary configured run still starts from and targets `develop`." Verifier: the first package run after `origin/effective-flow/2.0-integration` is created from `origin/develop`.

## Review findings

**Date:** 2026-12-10
**Reviewer:** nodejs-reviewer, acceptance-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     9 |
| Open / Not implemented |     0 |

Three further findings were closed without admission: the cleanup exclusion depends on a plan file carrying the header (only a recreatable local ref without own commits is at risk), delegated runs repeat the preflight (modest cost while inactive), and `release.yml` dispatch from another ref predates this package.
