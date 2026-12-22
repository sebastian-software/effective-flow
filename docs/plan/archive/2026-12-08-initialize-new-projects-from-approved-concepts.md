# Initialize new projects from approved concepts

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** A genuinely new project gets the 2.0 structure from `setup` and its founding documents from a new `foundation` tool. Foundation turns an elaborated, person-approved concept into the system entry, glossary, architecture overview, concise ADRs, an empty spec set and one first vertical-slice plan whose proposed requirements are `add` deltas. The entry marks the project pre-implementation until that plan's deltas are delivered. An established product that installs Effective Flow for the first time is routed to `flow-upgrade` instead.

**Decisions:**

- Setup classifies a first installation with a read-only helper: no tracked files beyond a fixed bootstrap set (readme, licence, ignore and editor files, agent instructions, concepts, the setup ADR) and no Flow structure means eligible; product files mean established; anything else asks. Only an eligible repository offers "New project", and only that explicit choice writes the proof.
- The proof is two setup-written configuration rows, `structure.version | 2` and `structure.initialization | greenfield`, in the project-setup ADR (the hidden configuration in hidden mode). A shipped `setup-proof` evidence provider proves them, so the gate reports `current` for that repository. No allowlist extension is added.
- An established or ambiguous-then-established repository keeps today's setup without the structure rows and gets one line pointing to `flow-upgrade` (package 11).
- `foundation` requires the concept's `plan-approval verify` state `approved` and the exact `Elaborated` status; `stale`, `absent`, `invalid`, `blocked`, a draft or an unclear status stop with the reason. It checks that its proposals stay inside the approved view.
- Foundation prepares every file first, shows them for inspection, then writes once. An identical existing file is kept, a differing one stops the run with the conflict list, and the first plan is found again by its concept link, so a retry never duplicates ADRs or plans.
- The entry carries a `## State` section naming the first plan. `requirement-deltas apply` removes it in the archival that applies that plan's deltas, so the current spec has no proposed behavior before delivery. In hidden mode apply stays `pending` until 8c.
- `build` no longer writes the one-time initial-state plan: `src/shared/initial-state-documentation.md` is removed, and a repository without plans or system state gets a pointer to `setup` plus `foundation` (new) or `flow-upgrade` (existing).

**Non-goals:**

- No `flow-upgrade` and no production activation of the gate (package 11); acceptance forces the gate active in a test build.
- No merge-time recheck (8b) and no hidden-mode replay (8c); this package only consumes their outcome.
- No capability split heuristics beyond the concept's stated scope; foundation proposes, the person approves the first plan.

**Risks:**

- The proof rows are cooperative evidence like a receipt, not a security boundary; a copied ADR would admit a repository.
- Legacy 1.x repositories lose the initial-state plan before `flow-upgrade` exists.
- Package 5 changes the same setup files; budgets and conflicts are re-measured after each sync.
- End-to-end acceptance waits for 8b (merge of the first delivery) and, for hidden mode, 8c.

## Requirement

Give a genuinely new project a reviewed foundation and first vertical-slice plan while marking proposed behavior as future work. This is work package 10 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 5. The planning source is concept PR #949 at `28eafcd0`. Use the feature workflow because this adds or changes public workflow behavior.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 10.
**Original outcome:** Give a genuinely new project a reviewed foundation and first vertical-slice plan while marking proposed behavior as future work.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline only. Prerequisite packages: [3](2026-12-08-add-human-approval-to-concepts.md), [6](2026-12-08-build-the-compact-system-state-reading-layer.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md), [8](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the current workflow entry points and dependency-free CLI/core layout. Keep unrelated 1.x behavior outside the package scope.

## Affected files

| File                                                                                 | Description                                                                                          |
| ------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `src/tools/setup.md`, `src/scripts/config-resolve-core.mjs`                          | Route explicit new-project setup separately from first-installation migration for existing products. |
| `src/SKILL.md`, `build.mjs`                                                          | Expose and ship the new foundation workflow.                                                         |
| `src/shared/concept-contract.md`, `src/shared/plan-contract.md`                      | Consume approved concept evidence and write a canonical first plan.                                  |
| `docs/developer-guide/configuration.md`, `docs/developer-guide/skill-ownership.json` | Describe setup eligibility and owner boundaries.                                                     |

## Implementation details

### Approach

1. Use `foundation` as the command name. New-project setup requires an explicit selection and evidence of no existing product behavior or Flow structure. Write a durable structure initialization proof through setup only after that classification, and consume it through the package 0 gate. A repository with established behavior goes to flow-upgrade even when it has no old Flow files. Ambiguity prompts a focused choice.
2. Verify the concept is elaborated, its intent evidence is current, and the proposed docs fit the approved scope. Propose the entry, glossary, overview, and concise ADRs using package 6 conventions and the project ADR style. Create a valid empty normative spec collection and put proposed requirements in the first plan as deltas.
3. Replace the initial-state plan generated by `src/shared/initial-state-documentation.md` and update its `build` trigger once foundation is available. Link the first plan to the concept and include clear acceptance checks for the smallest end-to-end usable slice. The entry stays pre-implementation until the approved slice lands through package 8 delivery.
4. Prepare all files before writing, guard scope and conflicting files, and support retry without duplicating ADRs or plans. Keep the appropriate local/privacy mode and surface the proposed artifacts for inspection.

### Dependencies and handoff

- Prerequisite packages: [3](2026-12-08-add-human-approval-to-concepts.md), [6](2026-12-08-build-the-compact-system-state-reading-layer.md), [7](archive/2026-12-08-define-stable-capability-specs-and-structural-validation.md), [8](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md)
- Verify prerequisite interfaces on the integration target before starting. Resolve an archived prerequisite by the same filename under `docs/plan/archive/`. The cited PR revision fixes the planning scope. Before implementation, compare it with the accepted concept if that revision changed.
- Preserve the shared interfaces named here for dependent packages.

## Acceptance criteria

- [ ] With the production gate active, an empty repo follows setup, approved concept, foundation and first plan. Before first delivery the current spec has no proposed behavior.
- [ ] A first-time install on an established product routes to flow-upgrade. An unapproved or stale concept blocks foundation.
- [ ] A failed or repeated foundation attempt preserves existing files and leaves one first plan.

## Validation plan

- Exercise empty, existing, ambiguous and hidden repos with approved, stale and missing concept receipts and initial delta delivery.
- Run the applicable source checks and affected behavioral eval evidence checks through the repository's T3 project runtime. For distribution sources follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Record manual pilot evidence where this package requires it.
- Before this package's PR merges, run its main workflow path end to end with a build of the PR head on real artifacts, following `docs/developer-guide/t3-acceptance-runs.md` where T3 Code is involved, and record the result on the PR. Paths that write to a forge use a test repository. Only a criterion that needs the merged state stays open, marked post-merge with its verifier.
- Where the output of one helper is the input of another, test the pair with the first helper's real output, including its most common case, not only with a hand-written fixture.

## Assumptions and open points

- The plan covers the agreed 2.0 release scope. Branch names, proposed defaults and candidate module placements here are implementation choices subject to the existing checks. Prerequisites are tracked above.

## Plan review

**Result:** Approved

### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Architecture · Important.** Existing products can lack Flow artifacts. The setup route checks for existing behavior, and foundation keeps initial requirements proposed until delivery.

### Independent review

- **Architecture.** Explicit Greenfield initialization writes a durable gate admission proof while leaving behavior proposed. The plan incorporates this finding.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-15
**Workflow:** `/effective-flow apply` → `/effective-flow build` (inline Quality; intent approved by the maintainer, receipt `91a949e6167a`)

### Requirement

Package 10 as approved: `setup` records an explicitly chosen new project with a durable setup proof, and the new `foundation` tool turns an elaborated, approved concept into founding documents and one first plan whose proposed requirements stay `add` deltas until delivery. An established product is routed to `flow-upgrade`.

### Architecture decisions

- The setup proof is the pair `structure.version | 2` and `structure.initialization | greenfield`; the shipped `greenfield-setup` provider fills the `setup-proof` slot of the structure gate, which then reports `current`. No allowlist extension; the gate stays inactive in production until package 11.
- One helper pair `foundation.mjs` / `foundation-core.mjs` owns `classify` (setup), `inspect` (admission, target states, first-plan discovery) and `write` (all or nothing, exclusive creates, restore with `leftover` reporting). Admission requires the greenfield row, the exact `Elaborated` status and a concept approval `verify` of `approved`.
- `write` enforces one first plan from the files it writes (direct plan-directory child, `**Source:** effective-flow foundation`, concept link) and an entry `## State` section that parses and names that plan.
- The pre-implementation state is a `## State` section of the system entry; `requirement-deltas apply` clears it in the same guarded entry edit that applies the named plan's deltas. Hidden mode stays `pending` until 8c.
- Classification widens the bootstrap set (readme, licence, root ignore files, editor and agent-instruction files and folders, concepts, the setup ADR); unclassified root files ask instead of counting as product.
- `build` no longer writes the one-time initial-state plan; it names `setup` + `foundation` or `flow-upgrade` instead.
- The concept status parse moved to the leaf module `concept-facts-core.mjs`.

### Affected files

`src/scripts/foundation.mjs`, `foundation-core.mjs`, `concept-facts-core.mjs` (new); `config-resolve-core.mjs`, `structure-gate-core.mjs`, `system-state-core.mjs`, `system-state-forms-core.mjs`, `requirement-deltas-core.mjs`, `overview-core.mjs`; `src/tools/foundation.md` (new), `setup.md`, `build.md`; `src/shared/setup-new-project.md` (new), `concept-contract.md`, `plan-contract.md`, `system-state.md`, `requirement-deltas.md`, `next-steps.md`, `model-tiers.md`; `src/shared/initial-state-documentation.md` (removed); `build.mjs`, `build-lib.mjs`, `scripts/distribution-smoke.mjs`; `README.md.src`, `README.md`; developer guides `configuration.md`, `build-system.md`, `skill-ownership.json`, `skill-ownership.md`, `subagent-progress-coverage.md`; user guides `README.md`, `getting-started.md`, `tool-flow.md`, `tools-setup.md`, `tools-understand.md`; tests `foundation-core`, `foundation`, `foundation-acceptance` (new) and the updated contract, gate, config, system-state and requirement-delta tests.

### Implementation details

`foundation write` error codes: `FOUNDATION_NOT_ADMITTED`, `FOUNDATION_CONFLICT`, `FOUNDATION_PLAN_EXISTS`, `FOUNDATION_PLAN_INVALID`, `FOUNDATION_ENTRY_STATE_INVALID`, `WRITE_FAILED`. Admission reasons include `not-a-new-project`, `status-draft`, `status-unclear` and `approval-<state>`. `README.md` mirrors the `README.md.src` paragraph byte for byte because `mdtheme` is not available in the project runner; CI's `readme:check` confirms it.

### Test results

- Phase 5 (all checks through the T3 project runner, CI order): `pnpm agent:check` passed; full `pnpm test`: 9274 tests, 9175 passed, 1 failed, 98 skipped. The failure (`GitHub CLI slice budget kills a hanging JSON read and its TERM-resistant descendant`, `test/remote-tracker-polling-cli.test.mjs`) is attributed pre-existing: the file is untouched by this package and passes 29/29 when rerun alone. `node build.mjs` and `pnpm test:distribution` passed.
- Phase 7 (targeted over the corrections since Phase 5): `pnpm agent:check`, 22 affected test files (1986 tests, 0 failures), `node build.mjs` and `pnpm test:distribution` passed; `pnpm eval <suite> verify` for all five suites passed with no integrity blockers (freshness debt only).
- Pending before merge: the end-to-end acceptance run from an empty repository through setup, concept approval, foundation, first-plan approval and the first delivery through the 8b merge check, on a test repository with a build of the PR head; and the hidden-mode case once 8c has landed.

## Review findings

**Date:** 2026-12-15
**Reviewer:** effective-flow-nodejs-reviewer (runtime; prompt and wiring; correction re-check)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    28 |
| Open / Not implemented |     0 |
