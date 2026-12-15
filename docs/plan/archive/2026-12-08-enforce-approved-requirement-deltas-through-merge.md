# Enforce approved requirement deltas through merge

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** A plan states its normative changes as requirement deltas against the capability specs. Approval binds them, archival applies them through one helper, and every workflow blocks a spec change that no approved delta covers. This plan is package 8a; the merge-time recheck (8b) and hidden-mode replay (8c) follow as separate plans.

**Decisions:**

- Deltas live in the plan file in a `## Requirement deltas` section, one block per operation (`add`, `modify`, `remove`, `rename`) with the requirement in spec file form. The approval digest covers them as `normative-payload/v1`; a plan without deltas keeps the empty v0 payload, so existing approvals stay valid.
- A new helper pair `requirement-deltas.mjs` / `requirement-deltas-core.mjs` owns parse, precheck, apply and verify. `canonicalJson` moves to a neutral module so no import cycle arises.
- The approval offer runs the delta precheck against the fetched target base. A stale or unreadable target blocks the offer with a repair path; `verify` and publish make no target read.
- Archival applies approved deltas to the spec files. If apply or archival fails, the handback still commits and opens the pull request, which carries the blocker; 8b's merge condition refuses it.
- Planless workflows (`fix`, `refactor`, `docs`, `maintain`): any spec hash change without an approved delta blocks deterministically; a behavior change without a spec edit stays with the documentation sync gate's judgment and routes to `plan`.
- The contract sits in one lazily loaded fragment, `src/shared/requirement-deltas.md`; the documentation sync gate's "package 8" notice points to it.

**Non-goals:**

- No merge-time recheck, merge-tree recomputation, forge route qualification or local compare-and-swap (8b).
- No hidden-mode pending storage or replay (8c).
- No move of a requirement between capability files; a delta that would need one is rejected.
- No real spec baseline for any repository (package 11).

**Risks:**

- A payload change could invalidate existing approvals; v0 stays for delta-free plans and golden vectors guard both.
- Rendering spec text from records could drift from hand-written files; apply is verified by recomputing hashes with `capability-specs canonical`.
- Until 8b lands, a merge outside the merge gate can still land a pull request whose delta apply failed; the blocker line names it.

## Requirement

Ship code and its approved normative changes together and reject stale edits even when Git can merge the text. This is work package 8 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 3, 4 and 8. The planning source is concept PR #949 at `28eafcd0`; the concept is unchanged since. Packages 1, 2 and 7 are merged into the integration target (package 7 as `3d0989f0`, PR #1034). This revision narrows the plan to package 8a after the 2026-12-14 plan review split the package. Use the feature workflow because this adds public workflow behavior and a new runtime helper.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 8.
**Original outcome:** Ship code and its approved normative changes together and reject stale edits even when Git can merge the text.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-14 and split into 8a (this plan), 8b and 8c. Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [7](2026-12-08-define-stable-capability-specs-and-structural-validation.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- The digest stays derivable from the plan text alone (`plan-approval-core.mjs` computes it from plan text or a commit blob), so deltas are plan text, not a sidecar file.
- One helper pair owns delta semantics. plan-lint calls only its structural parse plus `capability-specs check`; it never imports apply or verify.
- `canonicalJson` moves from `plan-approval-core.mjs` to a neutral module (`canonical-json-core.mjs`); `plan-approval-core.mjs` and `capability-specs-core.mjs` import it from there. This breaks the cycle plan-lint-core → capability-specs-core → plan-approval-core → plan-lint-core.
- The pre-offer hook becomes asynchronous and runs only on the offer path of `plan-approval view`, with the payload, the checkout root and the plan's `**Base branch:**`. `approvalViewFromText` stays synchronous for verify and publish.
- Archival keeps its rule that a failure never aborts the handback (`plan-archival.md`); a delta failure is reported and enforced at merge, not by stranding finished work.
- Helper output that quotes spec or plan text uses package 6's quoted-data envelope and preamble.

## Affected files

| File                                                                                                                          | Description                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/requirement-deltas.mjs`, `src/scripts/requirement-deltas-core.mjs` (new)                                         | `parse`, `precheck`, `apply`, `verify`; delta records, failure codes, quoted-data envelope.                                |
| `src/scripts/canonical-json-core.mjs` (new), `src/scripts/plan-approval-core.mjs`, `src/scripts/capability-specs-core.mjs`    | Neutral `canonicalJson`; payload v1 from the plan's deltas; asynchronous pre-offer precheck on the `view` offer path only. |
| `src/scripts/plan-lint-core.mjs`                                                                                              | Structural delta parse and spec check for plans that carry deltas.                                                         |
| `src/shared/requirement-deltas.md` (new)                                                                                      | The one contract: section form, operations, preconditions, apply, failure codes, repair paths.                             |
| `src/shared/plan-contract.md`, `src/tools/plan.md`, `src/tools/plan-review.md`                                                | Writing the delta section, one approval-view line per delta, delta coverage check in plan review (lazy pointers).          |
| `src/shared/plan-archival.md`                                                                                                 | Apply approved deltas before the archive move; on failure continue the handback and record the blocker line.               |
| `src/shared/documentation-sync-contract.md`                                                                                   | Capability spec surface: a covered hash change is `updated`, an uncovered one `blocked` with a route to `plan`.            |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `test/execution-profile-contract.test.mjs`                                     | Ship the new scripts: `RUNTIME_SCRIPT_FILES`, the smoke script list, the `EXPECTED_RUNTIME_SCRIPTS` pin.                   |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/skill-ownership.md`, user guides for planning                   | Helper, delta form, failure codes; `effective-product` owns requirement wording inside deltas.                             |
| `test/requirement-deltas-core.test.mjs`, `test/requirement-deltas.test.mjs`, `test/plan-approval-core.test.mjs` (new/updated) | Parser, preconditions, apply, verify, CLI envelope; payload v1 golden vectors and unchanged v0 vectors.                    |

## Implementation details

### Approach

1. **Section form.** `## Requirement deltas` holds one `### <operation> <ID>` block per delta. `add` names `Capability: <capability-slug>`; `modify`, `remove` and `rename` name `Base: <sha256>`, the approved canonical hash at the target. `add`, `modify` and `rename` carry exactly one fenced `markdown` block holding the complete requirement in spec file form (`## <ID>: <name>`, normative text, scenarios). `rename` keeps the ID and changes the name; the whole requirement is rechecked. The section is ordinary plan text, so the digest covers it.
2. **Payload v1.** `normative-payload/v1` is the ordered list of `{operation, id, capability, base, record}` with `record` the `capability-requirement/v1` record from package 7's parser. A plan without the section keeps `normative-payload/v0`. Update the golden vectors for v1 and keep the v0 vectors unchanged.
3. **Parse.** Reject a repeated ID, contradictory operations on one ID, an `add` whose ID is used or listed in any `## Retired` section, a `modify`/`remove`/`rename` against an unknown ID or one in `withheld[]`, a record whose ID differs from its block heading, and a delta that would move a requirement to another capability file.
4. **Precheck.** Read the target base with `capability-specs canonical` and `oid` at the fetched tip of `**Base branch:**`. Every `Base:` must equal the target hash, every `add` ID must be unused there, and the target's structural failures are reported as inherited, never as the delta's own. The approval offer calls precheck after a fetch; a stale base or an unreadable target blocks the offer with a code and the repair path "rebase the delta on the current target and renew approval".
5. **Apply.** At archival, in the execution root, render each delta into its spec file: replace the requirement block, append a removed ID to `## Retired`, create the capability file for a first `add` and its `## Capabilities` entry line. Then `verify`: `capability-specs canonical` at the candidate must yield exactly the delta records for the touched IDs and unchanged hashes for all others. Re-applying to a candidate that already carries the result is a no-op; any other divergence fails.
6. **Failure at archival.** Archival and the handback follow `plan-archival.md`: the run still commits and opens the pull request. The pull request body and the completion report carry `Requirement deltas: blocked — <code>` with the repair path. 8b's merge condition refuses such a pull request.
7. **Sync gate.** On the capability spec surface, a hash change equal to an approved delta of the run's plan is `updated`; any other hash change is `blocked` with "needs an approved requirement delta; run `/effective-flow plan`". This covers planless workflows without per-tool edits. A behavior change in code without a spec edit stays with the gate's staleness judgment and the material-change gate.
8. **Plan and plan review.** `plan` writes the section when the plan changes normative behavior; the approval view carries one summary line per delta (`plan-contract`). `plan-review` checks that every normative change the plan describes has a delta and that each delta parses and prechecks.
9. **Contract placement.** `src/shared/requirement-deltas.md` states the contract once and is reached through lazy pointers at plan writing, plan review, the approval offer, archival and the sync gate. Replace the "(package 8)" notice in `documentation-sync-contract.md` with a pointer to it. Run the skill-ownership check.

### Edge cases

- Two plans carry deltas for the same ID: the second precheck fails once the first is merged; before that, 8b's merge recheck decides.
- A delta whose base requirement is withheld at the target (requirement-scoped diagnostic): blocked with that diagnostic named; fix the spec first.
- A plan edited after approval: the digest changes and approval is renewed, as for any plan edit (package 1).
- Inherited structural debt in the target spec set: reported beside the precheck, never a delta failure.
- Hidden mode: deltas parse and precheck against the hidden spec set; apply and replay belong to 8c, so a hidden-mode plan with deltas is reported as pending, never applied by 8a.

### Follow-up packages

- **8b, merge-time recheck:** [Recheck approved requirement deltas at merge](../2026-12-14-recheck-approved-requirement-deltas-at-merge.md).
- **8c, hidden-mode replay:** [Replay hidden-mode requirement deltas after merge](../2026-12-14-replay-hidden-mode-requirement-deltas-after-merge.md).

### Dependencies and handoff

- Prerequisite packages: [1](2026-12-08-record-attributable-plan-intent-approval.md), [2](2026-12-08-continue-approved-plans-through-autopilot.md), [7](2026-12-08-define-stable-capability-specs-and-structural-validation.md)
- Verify prerequisite interfaces on the integration target before starting: `canonicalPayload`, `PRE_OFFER_CHECKS` and the digest call sites in `plan-approval-core.mjs` and `plan-publication-core.mjs`; `capability-specs check`/`canonical` with `oid`.
- Interfaces for 8b, 8c and package 9: the delta record and payload v1, `requirement-deltas verify`, the `Requirement deltas: blocked` line.

## Acceptance criteria

- [ ] `test/requirement-deltas-core.test.mjs` covers each operation and rejects a repeated ID, contradictory operations, an `add` with a used or retired ID, a `modify`/`remove`/`rename` against an unknown or withheld ID, a heading/record ID mismatch and a cross-file move, each with its own failure code.
- [ ] `test/plan-approval-core.test.mjs`: a plan with deltas yields payload v1 and new golden vectors; editing one scenario inside a delta changes the digest; the existing v0 golden vectors and the digests of delta-free plans are unchanged.
- [ ] The approval offer is blocked with its code and repair path when a `Base:` hash differs from the fetched target or the target is unreadable; `plan-approval verify` and publish make no target read (test with a counting runner).
- [ ] Apply on a fixture spec set produces spec files whose `capability-specs canonical` hashes equal the delta records; `remove` appends to `## Retired`; a first `add` creates the file and its entry line; re-apply is a no-op; a diverging candidate fails `verify`.
- [ ] A failed apply leaves the handback intact: the commit and pull request exist and the pull request body names `Requirement deltas: blocked — <code>`.
- [ ] The sync gate reports a covered hash change as `updated` and an uncovered one, also in a `fix` run, as `blocked` with the route to `plan`.
- [ ] Both new scripts and `canonical-json-core.mjs` ship in all three targets; the distribution smoke list and the runtime script pin include them.

## Validation plan

- Unit and golden tests above; a pair test that feeds real `requirement-deltas parse` output into `plan-approval` and real `capability-specs canonical` output into `precheck` and `verify`, including the most common case (one `modify`).
- Temporary Git history for precheck: target moved after approval, unreadable target, retired ID at the target.
- Run the applicable source checks through the repository's T3 project runtime in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Verify the behavioral eval suites whose loaded sources change.
- Before the PR merges, run the main path end to end with a build of the PR head on a fixture repository with a two-file spec set: `plan` writes a `modify` delta, the approval view lists it, `build` archives and applies it and the sync gate reports `updated`; a second run with a stale `Base:` is blocked at the offer. Record the result on the PR.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.
- Package 9 depends only on this plan's interfaces; 8b and 8c build on them.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         5 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         4 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         2 |    1 |

### Findings

- **Architecture · Critical.** The delta data contract was undefined. Decided: a `## Requirement deltas` section in spec file form, payload v1, v0 kept for delta-free plans (Approach 1–2).
- **Architecture · Important.** The synchronous pre-offer hook gets no payload or target. Incorporated: asynchronous precheck on the `view` offer path only (Architecture decisions, Approach 4).
- **Maintainability · Important.** No owning module; a parser in plan-lint would create an import cycle. Incorporated: new helper pair and neutral `canonical-json-core.mjs`.
- **Error cases · Important.** Blocking delivery contradicted the archival rule. Decided: the handback continues, the pull request carries the blocker, the merge is refused (Approach 6).
- **Architecture · Important.** "Qualified merge route" was not operational. Decided for 8b: read branch rules (GitHub ruleset with strict up-to-date policy, Forgejo `block_on_outdated_branch`), hand back otherwise.
- **Security · Important.** Merge checks were framed as consistency only. Moved to 8b: re-verify approval at the candidate head; a plan-less spec change blocks.
- **Error cases · Important.** Hidden mode had no merge confirmation. Decided for 8c: the merge gate replays after its own merge; bypassed merges stay pending and are reported.
- **Scope · Important.** Three separately testable units in one package. Decided: split into 8a (this plan), 8b and 8c.
- **Architecture · Important.** Affected files incomplete. Incorporated for 8a; 8b/8c files listed in their scope.
- **Error cases · Important.** Package 7 edge cases missing (retired IDs, withheld requirements, file moves, first add). Incorporated in Approach 3 and 5.
- **Error cases · Important.** Planless discovery had no detector. Decided: deterministic hash rule in the sync gate plus its existing judgment (Approach 7).
- **Testability · Important.** Criteria named no checks; real artifacts do not exist. Incorporated: criteria with test files, fixture repository for the end-to-end run.
- **Maintainability · Important.** No owning fragment for large prompt sources. Incorporated: one lazy `requirement-deltas` fragment.
- **Architecture · Important.** No approval view and generic architecture decisions. Incorporated.
- **Error cases · Note.** Clean-merge recomputation named no mechanism. Moved to 8b: `git merge-tree --write-tree`.
- **Maintainability · Note.** Prerequisite links pointed outside the archive. Corrected.

### Review history (2026-12-08, plan)

- **Architecture · Important.** The existing forge merge command binds the head. Final validation also needs the actual target tip, so the plan requires a qualified merge route.
- **Independent review, architecture.** Check delta freshness before approval and qualify the exact target-tip protection before enabling remote merge.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-14
**Workflow:** `/effective-flow build`, started through `/effective-flow autopilot` (run stopped at the material-change gate after the review incorporation; the user then chose report-only for a local merge and the build continued interactively)

### Requirement

Package 8a as approved: requirement deltas in the plan file, bound by the approval digest, prechecked at the approval offer, applied at archival through one helper, and enforced by the documentation sync gate.

### Architecture decisions

- The pure half (section parse, payload v1, failure codes and repairs, preconditions, quoted-data preamble) lives in `requirement-deltas-parse-core.mjs`; plan-lint and plan-approval import only that module. The operations core imports plan-lint and plan-approval statically, so the graph has no cycle and plan-lint never loads apply or verify.
- `canonicalJson` moved to `canonical-json-core.mjs`.
- The precheck is injected by `plan-approval.mjs` into `view` only; `receipt-write`, `verify` and publication stay synchronous and make no target read. Hidden mode is decided from the resolved layout, never from a caller flag.
- `apply` and `verify` require the run's approved digest and refuse a plan whose deltas changed after approval (`delta-approval-mismatch`).
- `verify` checks each delta's precondition on the base side, so a stale base is `delta-base-stale` even when Git merged the text.
- Apply renders each requirement from its record and keeps the spec file's existing `Tests:` paragraphs and fenced examples; a group it cannot place is reported as `unplaced`.
- Blocked and unplaced lines take one route: `pr` writes them into the description; a `branch` or local `merge` completion reports them and never stops (user decision, 2026-12-14). The merge-time check (8b) re-runs `verify` and never reads the line.

### Affected files

`src/scripts/requirement-deltas.mjs`, `requirement-deltas-core.mjs`, `requirement-deltas-parse-core.mjs`, `canonical-json-core.mjs` (new); `plan-approval-core.mjs`, `plan-approval.mjs`, `plan-lint-core.mjs`, `capability-specs-core.mjs`; `src/shared/requirement-deltas.md` (new), `plan-contract.md`, `plan-approval.md`, `plan-archival.md`, `documentation-sync-contract.md`, `worktree-integration.md`; `src/tools/plan.md`, `plan-review.md`, `pr.md`; `build.mjs`, `scripts/distribution-smoke.mjs`; `AGENTS.md`, `docs/developer-guide/build-system.md`, `docs/developer-guide/skill-ownership.md`, `docs/developer-guide/skill-ownership.json`, `docs/user-guide/tools-understand.md`; tests `requirement-deltas-core`, `requirement-deltas` (new), `plan-approval-core`, `plan-lint`, `plan-publication-git`, `system-state-contract`, `execution-profile-contract`.

### Implementation details

New failure codes beyond the plan's list: `delta-base-branch-missing`, `delta-origin-missing`, `delta-render-diverged`, `delta-approval-mismatch`. The bilingual mapping gains `## Anforderungsdeltas` / `## Requirement deltas`. plan-lint reports the structural parse and `specCheck` only.

### Test results

- Phase 5: `pnpm agent:check`, `node build.mjs`, `pnpm test:distribution`, targeted workflow-contract tests and `pnpm eval <suite> verify` for all five suites passed (no integrity blockers; freshness debt only). Full `pnpm test`: 9023 tests, 0 failures.
- Phase 7: `pnpm agent:check`, `node build.mjs`, `pnpm test:distribution` and the five eval verifications passed; second full `pnpm test` on the final tree: 9034 tests, 8936 passed, 0 failures, 98 skipped.
- Pending before merge: the end-to-end run on a fixture repository from the validation plan.

## Review findings

**Date:** 2026-12-14
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    29 |
| Open / Not implemented |     0 |
