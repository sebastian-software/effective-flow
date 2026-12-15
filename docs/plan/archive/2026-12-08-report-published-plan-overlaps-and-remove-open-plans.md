# Report published plan overlaps and remove open-plans

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

- Show overlapping requirements and capabilities in agent plan review and beside the human approval view.
- Search the delivery target and verifiable open plan PRs through bounded forge reads at the interactive call sites. Display eligible unpublished drafts only in the invoking session. State the sources searched and any limits.
- Show a newly found overlap before recording the decision, and confirm the delta preconditions again. Keep the advisory outside the digest and renew approval when the agreed intent or a precondition changes.
- Remove `open-plans` from the 2.0 distribution. Use `overview` for project orientation and direct plan lookup for local discovery.
- Keep publication and delta validation in their existing workflows. Partial forge results may hide overlaps and must be marked incomplete.

## Requirement

Implement work package 9, [Living system state and lightweight approval, Aspect 7](../concept/2026-12-08-living-system-state-and-lightweight-approval.md#aspect-7-many-parallel-changes-openspec), from concept PR #949 at `28eafcd0`. A person considering a plan can see parallel work before approving intent, including a plan present only in an open plan PR. The workflow adds public behavior and removes a public tool, so use the Feature route on the 2.0 integration branch.

On 2026-12-15 the clean worktree and local integration ref both pointed to `e03dfb68` (#1039, package 8a). It supplies the structured delta payload, capability index, approval precheck, and archival verification. The merge-time recheck and hidden replay are separate packages (8b and 8c) and are outside this plan. Re-read the affected contracts on the refreshed integration base before implementation.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 9, on `origin/effective-flow/2.0-integration`.
**Original outcome:** Expose actionable overlap during approval while preserving the privacy of unpublished drafts.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline revised against the shipped package 8a interfaces and the current publication and approval paths.
**Continuation decision:** None.

## Architecture decisions

- Use one read-only inventory and comparison contract for agent review and human approval. Keep the advisory outside `viewText`, the canonical payload, digest, receipts, publication, and merge decisions. Keep existing pre-offer and archival checks authoritative in their own paths.
- Use the resolved delivery target and immutable Git objects for published data. Use the existing forge adapter and publication marker semantics. Keep the one-plan publication decision separate from inventory across paths.
- Keep the advisory ephemeral. Only the invocation checkout may supply unpublished candidates. Keep local draft metadata out of persisted review findings, PR content, and receipts. Any resulting change to the plan's intent is written as an independent decision.
- Use stable requirement IDs and capability slugs. Keep output deterministic, bounded, and limited to plan references and overlap keys.

## Affected files

| File                                                                                                                                                                              | Description                                                                                                                  |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/plan.md`, `src/tools/review.md`, `src/tools/plan-review.md`, `src/shared/plan-approval.md`                                                                             | Acquire and show the advisory in standard agent review, optional or explicit deep review, and the shared human offer.        |
| `src/scripts/remote-tracker-core.mjs`, its GitHub and Forgejo adapters, `src/shared/plan-publication.md`                                                                          | Reuse the marker parser and publication proof. Add a bounded inventory read with explicit head and pagination evidence.      |
| `src/scripts/requirement-deltas-parse-core.mjs`, `src/scripts/plan-approval-core.mjs`, `src/scripts/capability-specs-core.mjs`                                                    | Reuse the text-to-delta parser and pinned spec index. Use a single shipped read-only CLI and core for the new advisory.      |
| `src/tools/open-plans.md`, `src/SKILL.md`, `build.mjs`, `src/shared/next-steps.md`                                                                                                | Remove the standalone tool, route and title exception. Migrate references to `overview` or to direct local discovery.        |
| `src/shared/apply-source-detection.md`, `plan-reference-routing.md`, `plan-archival.md`, `plan-lint.md`, `plan-numbering.md`, `session-title-checkpoints.md`, `src/tools/plan.md` | Update remaining live guidance. All unqualified shared filenames in this row belong to `src/shared/`.                        |
| `site/index.html`, `docs/user-guide/`, `docs/developer-guide/`, `test/`, `scripts/distribution-smoke.mjs`, `evals/next-steps/`                                                    | Update live guidance, shipping and workflow assertions, eval fixtures, and required evidence. Preserve historical artifacts. |

## Implementation details

### Approach

1. **Inventory the target and current checkout.** Use the existing base-branch selection rule, including the plan header. Resolve the advertised commit separately and pin it for the scan. List regular, direct child plan Markdown files at that commit and read blobs without switching checkouts. Disable Git object replacement and promisor lazy fetch for evidence reads, following `pr-delivery-git-core.mjs`. Missing objects limit coverage. In standard mode, also read safe files directly under the configured plan directory of the invocation checkout, including its unstaged drafts. Accept the canonical open status in either language. Exclude archives, the subject artifact, symlinks, and nested paths. Never enumerate other worktrees or treat the common runtime root as an additional local checkout. In hidden mode there is no shared plan inventory. Report local-only scope and include only drafts whose visibility in the invocation context is proven. If the hidden store is shared with another checkout, use only the selected artifact from that store.
2. **Admit verifiable open plan PRs.** Add a bounded inventory read to the forge adapter. Reuse the repository and marker normalization behind `pr-list`, with explicit draft, repository, base, and validated head SHA evidence. Keep existing publication callers and the `planMarker: true` filter stable. Inventory reports whether it exhausted the target's open PR pages, and returns verified rows plus safe counts and reason codes for pagination limits and plausible candidates with missing or malformed evidence. Apply a shared time, candidate, and byte budget across local files, Git and forge. Charge work before reading or buffering it. Retain verified results with a limit reason when a source exhausts its budget. For a candidate, require the publication shape: an open draft in the same repository on the same base, a safe marker under the configured plan directory, and a nonempty merge-base diff against the pinned target that adds or modifies the marked plan and at most deletes its corresponding archive entry. Reuse primitives from `pr-delivery-git-core.mjs`. Its current `planOnlyEvidence` verdict alone allows a wider range of diffs and resolves a moving base ref. Exclude foreign, wrong-base and implementation PRs. Use the advertised immutable head SHA. Check the admitted ref before and after the object fetch, then read the marked regular blob at that SHA. Before admitting the result, reconfirm the head, target, open and draft state, repository, and parsed marker in one bounded forge record with the body omitted from output. The cached presence of the old commit cannot substitute for the second check. A head or metadata change, or a failed verification, leaves coverage incomplete. Do not query PR comments or expose bodies.
3. **Compare parsed footprints.** Reuse `normativePayloadFromText` and package 8a's delta semantics. An `add` names its capability. Resolve existing IDs for `modify`, `remove`, and `rename` through the canonical spec index pinned to the target used for the scan. Show exact shared IDs even if a capability cannot be resolved, and show same-capability intersections for different IDs. A malformed delta or unknown, withheld, or unresolved capability yields limited coverage for that candidate. Legacy plans without deltas have no comparable footprint and appear in a coverage count rather than being described as scanned for conflicts.
4. **Report and preserve privacy.** Group by repository, target, and plan path. Collapse identical copies, retaining their verified locations. Compare divergent copies independently and label the sources. A draft copy may add context locally but cannot mask a published hit. Return sorted plan references and matched keys as quoted data. Use the established quoted-data preamble, sanitize display text, and build links only from verified repository and PR identities. Report evaluated sources, the pinned target when available, skipped counts, and named limits or failures. State limited coverage whenever only a subset could be checked. Forge unavailable with the target readable yields target-plus-local coverage. A local-only result names why published sources were unavailable or inapplicable. Show eligible local draft references only in the current session. A resulting intent change may be persisted in general terms without copying private references.
5. **Wire review and approval.** In interactive `plan`, the Phase 6 orchestrator acquires the advisory before the standard agent review, with or without the optional deep review. For a deep review, reuse that input while its scan inputs still hold. The top-level `review <plan>` path acquires the advisory for explicit deep review. Pass only bounded, verified published facts to delegated judgment. Keep unpublished metadata in the calling session and use its findings there. The inner `plan-review` and judgment leaves issue no tracker calls. Give only the named interactive orchestrator call sites permission to read forge inventory and obtain base and head objects through the verified runtime repository. Fetch with no destination refspec and an empty `--refmap=`, so configured fetch mappings cannot update remote-tracking refs. Leave `FETCH_HEAD`, the index, and the working tree untouched. This acquisition grants no forge write. Unattended and hidden reviews keep their existing boundaries and identify any local or already-pinned coverage without a network scan.
6. **Recheck at the human decision.** In the shared offer, acquire the live advisory beside `viewText`, using the successful pre-offer delta check's target OID when present. On an affirmative response, refresh the advisory before the final offer and delta checks. Show any newly found overlap and explicitly reconfirm the pending decision even when its digest is unchanged. Deduplicate prompts by digest and displayed match set. An advisory-only update keeps existing approvals valid. A changed intent requires revision, a fresh eligibility check and approval of the fresh view. Bind the final check to the current plan bytes, resolved base branch and checked target OID. If the check succeeds at a different OID than the advisory used, repeat the advisory and final check once at the new OID. Use the same single retry budget across the offer. If the base keeps moving or a receipt would depend on changed plan bytes or a changed branch, end the offer without writing and tell the person how to retry. A stale precondition blocks both the receipt and the forge `approve-intent` hint in that invocation. An advisory read that fails independently of precheck reports limited scope, while the existing delta gate remains authoritative.
7. **Retire `open-plans`.** Update source and live callers before deleting the tool file so it cannot survive as an internal output. Preserve `overview` across all targets. Use it where the user needs orientation and a next step. Point directly to the plan directory or resolver for exact discovery. This removal ships with the deliberate 2.0 major release, without a forwarding alias.

### Standard workflow fit

| Acceptance coverage                            | Outcome                                                                                                                                                                                               |
| ---------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Published plans, matching IDs and capabilities | Gap. Reuse the plan PR proof in [the maintainer contract](../../src/shared/plan-publication.md#discovery-and-verification), with bounded discovery across paths and structured comparisons.           |
| Source coverage and privacy                    | Gap. Add an advisory-only source envelope and keep private draft references in the invoking session.                                                                                                  |
| Recheck and approval                           | Gap. Reuse the [approval offer](../../src/shared/plan-approval.md#offer) and add a pending-decision recheck outside digest and receipt computation.                                                   |
| Tool removal and orientation                   | Covered for orientation by [the overview workflow](../user-guide/tools-understand.md#effective-flow-overview). Removing the retired invocation and migrating caller guidance are the release changes. |

### Dependencies and handoff

- [Package 8a](archive/2026-12-08-enforce-approved-requirement-deltas-through-merge.md) supplies the only prerequisite interfaces. Packages 8b and 8c deliver their respective enforcement paths independently.
- Follow the [integration branch ADR](../adr/effective-flow-project-setup.md#20-integration-branch). Verify the pinned base, publication marker shape and package 8a interface names before editing. Review the plan again if those contracts changed materially.

## Acceptance criteria

- [ ] With an open plan on the target and an open plan only on a verified PR head, both agent review and the human offer show the other plans and exact shared IDs. A third plan touching only the same capability is identified separately. Copies of the same plan are not counted twice, and conflicting versions are labeled.
- [ ] With deep review declined, the standard review still shows the advisory. A distinctive eligible draft reference appears only in the calling session and is absent from stored findings, publication content, and receipts. Foreign and wrong-base PRs, unrelated PRs, unsafe paths, archives, and another checkout's draft stay excluded. The scan distinguishes target-plus-local and local-only fallback. Malformed deltas, withheld IDs, changing PR heads or eligibility, missing objects, and exhausted read or output budgets stay visible as limited coverage.
- [ ] An overlap published while an offer is pending is shown and explicitly reconfirmed before receipt write. An advisory-only change preserves the canonical view, payload, digest and existing approval. A stale delta blocks the receipt and forge approval hint. Changed intent requires a fresh approval. Delta and receipt verification do not query overlap inventory, and concept approval stays independent.
- [ ] None of the three shipped targets accepts or advertises `open-plans` as a tool. Every target still exposes `overview`, and the updated guides, next-step slots and eval contracts give a valid route for each former use.

## Validation plan

- Exercise inventory and comparison with temporary Git history and forge fixtures. Cover both forge adapters where the read contract changes, explicit truncation and failures, unsafe paths, a changed head SHA, private and shared-root cases, and duplicate or divergent copies. Feed actual normalized forge and delta parser output into the advisory, including the common `modify` without `Capability:`. Cover a ref moving during fetch with the old object already cached, a configured `remote.origin.fetch` whose refs must stay unchanged, a PR retargeted or closed at the same head, local replace refs and partial clones, and an offer racing with target or plan-base changes. Include a successful precheck at a new target OID that adds an overlap and forces a rescan, and a continuously moving base that exhausts the retry.
- Verify both call sites and retain digest golden vectors in `test/plan-approval-core.test.mjs`. Check the live routing, next-step, runtime-file and distribution assertions. Run mapped workflow tests in intermediate rounds. At the final point use `pnpm agent:check`, `pnpm test`, `node build.mjs`, and `pnpm test:distribution` in the T3 project runtime. Verify affected behavioral eval evidence under repo policy.
- Before merge, run agent review and the approval offer from the PR-head build against a test repository with a base plan, a PR-only plan, and two distinguishable drafts with matching deltas, one in the invocation checkout and one elsewhere. Verify the session display, stored review findings, publication content and receipts for both drafts. Decline deep review for the default-path check. Also exercise explicit `review <plan>` with the recognizable private draft. Add an overlap while the approval question is pending, then verify the advisory-only case and the case where the target advanced and made the delta stale. Record the evidence on the implementation PR per [T3 acceptance runs](../developer-guide/t3-acceptance-runs.md) when using T3 Code.

## Assumptions and open points

- This repository has yet to adopt the 2.0 system-state files. The plan describes the future behavior and uses test-repository specs for verification. It does not assign requirement IDs ahead of the migration baseline.
- Exact inventory limits are implementation constants. The acceptance requirement is that hitting a limit is visible and verified results stay usable.

## Plan review

**Result:** Approved

### Summary

The deep interactive review checked the approval sequence, evidence provenance, source limits and private draft visibility. Its findings are incorporated below. No implementation decision remains open.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         3 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    0 |

### Findings

- **Architecture · Important.** Evidence reads now disable object replacement and lazy fetching. Candidate admission proves the narrower plan-only diff against a pinned base.
- **Data protection · Important.** The approval view states session-only draft visibility and bounded forge reads. The live test covers the explicit review path.
- **Error cases · Important.** A new overlap during the pending offer is shown and explicitly reconfirmed before a receipt.
- **Error cases · Important.** The final check and advisory have to use the same target OID. Repeated movement ends the offer, and a stale delta also suppresses the forge approval hint.
- **Error cases · Important.** Candidate admission rechecks complete forge eligibility, including changes with an unchanged head.
- **Maintainability · Important.** A shared budget caps source work before reads and buffering, preserving verified results at the limit.

### Review history (2026-12-15, plan)

Result at that time: Approved

#### Summary

The plan review checked source admission, privacy, the approval checkpoint, and acceptance evidence. The findings below are incorporated in the plan.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Architecture · Important.** Base selection and object acquisition now have separate contracts. The fetch ignores configured ref mappings.
- **Data protection · Important.** The live acceptance run verifies the visibility of both a current-checkout draft and a draft in a different checkout.
- **Error cases · Important.** The final offer check follows the advisory refresh and guards the receipt against changes to the plan, base, or precondition.
- **Error cases · Important.** Candidate admission rechecks the head after obtaining objects, including when a previous head is already cached.
- **Scope · Note.** The public website catalog is included in the retirement.

### Review history (2026-12-15, plan)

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

- **Scope · Important.** Overlap is an advisory view of accessible published plans and local drafts. Runtime delta checks remain authoritative.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.

## Build completion

### Requirement

Package 9 adds overlap advisories to agent plan review and human approval and retires the standalone plan inventory in 2.0.

### Architecture decisions

- A bounded read-only inventory compares delta footprints from the pinned delivery target, verified open plan PRs, and eligible drafts in the invoking checkout. Draft details stay in that session.
- The approval digest remains independent of the advisory. A new match during an offer prompts reconfirmation. The final approval checkpoint verifies the plan and target before recording a decision.
- Overview handles project orientation. Exact local plan lookup uses the configured plan directory or the existing resolver.

### Implementation details

- `src/scripts/plan-overlap*.mjs` implements the shared inventory, using existing Git proof, forge normalization, and requirement delta parsing.
- The `plan` and `review` workflows share the advisory and approval checkpoint contracts. Distribution guards, the public catalog, guides, and Next Steps expectations reflect the old tool's retirement.
- Regression tests cover Git and forge evidence, draft isolation, receipt staleness and bounded results, including the final pagination and Gitlink corrections.

### Test results

- The full suite ran before the review corrections. Its one host-driver fixture failure was repaired and passed on exact rerun. Later changes passed targeted checks.
- The independent correction run passed 215 focused tests. The tracker contract run passed with 2,620 passing tests and 74 skips. The last two corrections passed 69 focused regressions.
- The final format check, build for all three targets, and offline distribution smoke passed. The five behavioral eval package reports passed their integrity checks with freshness and coverage debt still reported.
- Pending before merge: run the approved live acceptance scenario on a build of the implementation PR head in a test repository and attach the evidence to that PR.

## Review findings

**Date:** 2026-12-15
**Reviewer:** Node.js and workflow review

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     8 |
| Open / Not implemented |     0 |

The correction review confirmed the original six findings. The two subsequent findings were verified with focused pagination and Git evidence regressions.
