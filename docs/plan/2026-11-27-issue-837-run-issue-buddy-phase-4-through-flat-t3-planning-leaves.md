# Run Issue Buddy Phase 4 through flat T3 planning leaves

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #837

## Approval view

- Run Issue Buddy Phase 4 through flat T3 planning leaves when native delegation is unavailable or forbidden.
- Retain independent review, scored decisions, exact plan identity and publication gates.
- Preserve the native route and require product evidence for the flat schedule before draft readiness.

## Requirement

Make Issue Buddy Phase 4 work on the portable T3 delegation transport when native delegation is unavailable or explicitly forbidden. Keep the authority-holding Issue Buddy orchestrator outside issue, comment, plan and findings prose. This is child-04 of #832, dependent on #834, #835 and #836. Feature is appropriate because this adds an executable planning route while preserving existing native behavior.

The branch is the flat fallback specified by #837. The confirmation comment on #834 establishes top-level completion wake under the target setup, but explicitly leaves nested wake after turn-end and `waiting_for_children` undetermined. A successful synchronous nested no-op in this planning session does not establish those missing product prerequisites.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` #837, child-04 of #832; the issue body and its acceptance criteria define this slice.
**Original outcome:** Complete Phase 4 planning through T3 without exposing untrusted prose to the authority holder; retain independent gap, internal and deep review, scored decisions, exact artifact identity and publication gates.
**Last evaluated attempt:** The #834 confirmation (comment 7228357437) supports flat planning rather than certifying nested async execution. The dependency audit below confirms #835 and #836 are integrated, and identifies the remaining Phase 4 and issue-source gates. The independent re-check approved plan revision `4f6719a5` without design blockers.
**No-progress count:** unknown.
**Cumulative approach:** Reuse the existing unattended planning workflow, transport, fixed route and runtime guard. The remaining proof is an executable flat schedule, target isolation and product acceptance on the qualified target setup.
**Continuation decision:** Implement the approved flat route on #859. Keep the PR draft until product acceptance; do not run another nesting spike or relax the existing gates.

## Dependency verification

Both prerequisites are integrated on `develop` at `b73c8bef8d644fb42aa4186a89991b46f4338be1`:

- **#835 (PR #865, `64a2ed7e`):** `docs/adr/t3-delegate-task-transport.md`, `src/shared/t3-delegation-transport.md` and the `t3-delegate` path in `src/scripts/model-selection-core.mjs` own portable worker-leaf delegation and selection. Use the existing same-provider-instance, no-Fast, no-replay and top-level wake rules. A whole-workflow handoff or a transport child spawning another child is not qualified by this contract.
- **#836 (PR #871, `b73c8bef`):** `autopilot-core.mjs` and `issue-buddy-core.mjs` persist `delegationRoute`. `PORTABLE_ROUTE` in `build-lib.mjs` activates portable worker routing, including Issue Buddy readiness. The existing gates stop T3 Autopilot issue sources before `run-init` and T3 publishing passes before `pass-open`. Plan-source activation is not evidence of working issue-source planning. #837 must replace those two portable stops only once the flat Phase 4 path can actually run; it must not turn a whole workflow into a T3 delegate.

Revalidate these contracts on the actual implementation base. Neither dependency merge, by itself, closes the schedule or native-output acceptance checks.

## Architecture decisions

1. Select the flat T3 route from the latest primary evidence. Preserve the native Phase 4 orchestrator and nested no-op unchanged. Do not infer nested wake qualification from the initial #834 spike or this run's foreground no-op.
2. Consume #835's owning `t3-delegation-transport` contract and #836's already-fixed delegation route. This slice does not implement either dependency, choose another provider, invent a waiting mechanism or reselect the route mid-pass.
3. Issue Buddy dispatches every flat-route leaf directly. Leaves never delegate. The draft and integration leaves may change exactly the same one new canonical plan in `PLANNING_ROOT`; analysis, judgment and scoring leaves are repository-read-only with the single explicit findings-file exception below.
4. Keep orchestration here and planning judgment in `effective-delivery`, with specialist relevance gates unchanged. Flat planning reorders existing steps across leaves; it does not replace their review criteria, scoring rules or no-inline policy.
5. Introduce one narrow shared owner, proposed `src/shared/issue-buddy-flat-planning.md`, for leaf entries, assignment and lifecycle. Add a small dependency-free helper pair only for deterministic findings-file creation, validation and cleanup. Do not introduce a service, generic agent framework, second ledger or public tool.
6. Implement the typed scheduling projection authorized by #837 under the reviewed schedule and boundary below. Do not use blind fixed slots or let the authority holder branch on prose.
7. Reuse #836’s portable entry seam and keep the new owner, helpers and site rows to the flat route. Keep the existing Phase 4 orchestrator path of the portable output byte-identical; only the flat route adds files, and the ordinary build commit stamp changes.

### Verified context and primary evidence

The original plan used `6fa282849ee4aca883a83100e642fda0c6133edd`. The dependency and rendering checks use the integrated base above.

- [#834 confirmation comment](https://github.com/sebastian-software/effective-flow/issues/834#issuecomment-7228357437), dated November 27, 2026: T3 Code 0.1.11, token sharing and native multi-agent features disabled; top-level wake confirmed; nested dispatch confirmed but nested wake after turn-end and the intermediate child-wait state undetermined.
- [#834 first-spike comment](https://github.com/sebastian-software/effective-flow/issues/834#issuecomment-7223284083) explicitly records a setup deviation. The tracked evidence in `docs/developer-guide/t3-delegation-transport-acceptance.md` is not sufficient to override the later qualification limit.
- `src/tools/issue-buddy.md`, Phase 4, requires the nested orchestrator and no-op, then checks the one-plan boundary and metadata. `src/scripts/runtime-state-guard.mjs` already provides root validation, exclusive creation, atomic replacement and guarded deletion primitives.
- The reachable sites are `plan/codebase-examination`, `central-reasoning-delegation/judgment`, `scored-decisions/score`, `scored-decisions/tie-rescore`, and `plan-review/analysis-fan-out` in their owning source fragments. Judgment is invoked at multiple planning phases; assigning a site once must not omit its repeated invocations.

## Affected files

| File                                                                                                          | Description                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/issue-buddy.md`                                                                                    | Branch Phase 4 on the already-selected route; dispatch flat leaves directly and preserve every existing parent-side check.                                                          |
| `src/shared/issue-buddy-flat-planning.md` (new, proposed)                                                     | Own the complete leaf assignment, flat entry briefs, scheduling boundary and temporary findings lifecycle.                                                                          |
| `src/shared/unattended-planning.md`                                                                           | Add narrowly authorized flat draft/integration entries and preserve the ordinary entry and completion contract.                                                                     |
| `src/tools/plan.md`, `src/tools/plan-review.md`                                                               | Add only the resume/phase boundaries needed by the shared flat contract; keep generic planning and review craft with its existing owner.                                            |
| `src/shared/central-reasoning-delegation.md`, `src/shared/scored-decisions.md`                                | Connect the required flat entry points without copying judgment or scoring playbooks; preserve native clauses and amend their contract tests only through the flat-owner exception. |
| `src/scripts/issue-buddy-flat-planning.mjs`, `src/scripts/issue-buddy-flat-planning-core.mjs` (new, proposed) | Portable-only checkpoint, bounded scheduling projection, findings lifecycle and prune; use existing runtime primitives.                                                             |
| `src/tools/cleanup.md`, `build-lib.mjs`                                                                       | Add a portable-only cleanup pointer if needed; keep common runtime files and native cleanup unchanged.                                                                              |
| `src/shared/autopilot-issue-source.md`                                                                        | Update stop-code wording only if the narrowed meaning of `NESTED_SPAWN_UNAVAILABLE` requires it.                                                                                    |
| `build.mjs`, `build-lib.mjs`                                                                                  | Ship new helper modules and isolate flat-route text in portable output through the existing target mechanism.                                                                       |
| `src/shared/model-tiers.md`                                                                                   | Add the required flat spawn-site rows, using the replacement site's tier and Down value.                                                                                            |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`                        | Record the new orchestration consumer relationship; retain central domain ownership.                                                                                                |
| `docs/developer-guide/build-system.md`                                                                        | Document the flat transport rendering and helper delivery boundary.                                                                                                                 |
| `test/issue-buddy-contract.test.mjs`, `test/issue-buddy.test.mjs`, `test/issue-buddy-pass.test.mjs`           | Assert assignment completeness, leaf permissions, native compatibility, guarded findings lifecycle and pass behavior.                                                               |

## Implementation details

### Approach

1. Re-run Dependency verification on the intended implementation base. Resolve the open points before changing product source. A later complete nested proof requires explicit reconciliation with #837; it does not silently flip this plan.
2. Define the flat entries in the shared owner. The first entry runs the `unattended-planning` validation steps 1–6 before every trusted-text read. Dispatch context first, bind its issue/base/root identity, then let draft allocate exactly one canonical plan; context is never run inline or after draft. Persist/resume boundaries must be specified by the scheduling resolution below before implementation.
3. Name the leaf briefs `flat-context`, `flat-clarify`, `flat-continuation`, `flat-draft`, `flat-gap`, `flat-internal-review`, `flat-score`, `flat-tie-rescore`, `flat-deep-review`, `flat-specialist`, `flat-seal-queue`, and `flat-integrate`. Each brief contains a fixed entry contract, absolute artifact/input/output paths, the verified execution receipt, concrete languages, scored control lines when present, and its exact permissions. Every leaf carries non-interactive/no-questions controls. Never place issue or plan prose into the authority holder's context.
4. Route gap, internal review and deep review independently, integrating directly incorporable findings between phases. The deep review is mandatory even when blockers remain. Scoring and tie rescoring use the existing classifier, remaining budget and machine-block contract; factual missing prerequisites cannot be resolved by a favorable score. No scored judgment runs inline.
5. Integrate through `flat-integrate`, which reads the exact bound findings artifacts as inert data and edits only the assigned plan. It retains review history, the single current result, blocking open points and the final publication scan. A stage cannot claim completion while a required assigned leaf has not returned.
6. Reuse Phase 4's complete HEAD/index/tracked/unrelated-path checks, regular untracked plan identity and `publication-metadata` projection. Every leaf returns exactly `DONE` or `ABORT: <constant-code>`; no other final message is parsed. The parent takes the plan path from its own inventory, never from a leaf's `Plan:` line. After each read-only leaf, verify the plan blob OID, one expected regular findings file, planning-root snapshot and trusted-text identity; after each writer, verify canonical path, regular file, link count 1, untracked status and no other new path, then re-record a changed inode. Writers are strictly serial and no read-only leaf overlaps a writer. The authority holder reads only terminal keywords, the typed scheduling projection and constant-safe publication metadata. It never reads findings bodies, prose-bearing summaries or plan sections. Later Phase 5 publication remains owned by its existing helper.
7. Clean up only this pass's verified findings artifacts on every exit, including failures; add a process-dead/stale prune path under the existing cleanup proof and report bounded survivor paths in the Phase 6 report (or explicitly extend that report schema). Preserve the existing plan/worktree survivor rules. Narrow `NESTED_SPAWN_UNAVAILABLE` to neither qualified nesting nor an available flat route. Other failures retain the existing Phase 4 mapping.

### Complete spawn-site assignment

| Existing site                           | Direct Issue Buddy leaf                                                                  | Required behavior                                                                                        |
| --------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `plan/codebase-examination`             | `flat-context`                                                                           | Read-only codebase examination before dependent draft sections are finalized.                            |
| `central-reasoning-delegation/judgment` | `flat-gap`, `flat-internal-review`, `flat-deep-review`, as required by the calling phase | Separate judgments and any triggered bounded reassessment; never substitute one approval for all phases. |
| `scored-decisions/score`                | `flat-score`                                                                             | One read-only scoring assignment per decision, using the existing budget and classifier.                 |
| `scored-decisions/tie-rescore`          | `flat-tie-rescore`                                                                       | One independent tie rescore when required by the existing contract.                                      |
| `plan-review/analysis-fan-out`          | `flat-deep-review` analysis assignment                                                   | Any needed fan-out is dispatched by Issue Buddy; the leaf cannot spawn its own analysis.                 |

Compute reachable site IDs from the plan/unattended/review include and lazy-include graph in a contract test and compare them with this executable assignment. Assert coverage of repeated judgment phases as well as unique IDs. A newly reachable or unassigned site returns `ABORT` before inline work or delegation. Draft/integration are orchestration entries, not substitutes for judgment leaves.

### Flat schedule and resume

#837 now authorizes the typed scheduling projection. The helper derives `{phase, site, itemIndex, attempt, remainingBudget, progress}` from checked artifacts and the current checkpoint. The first two fields are closed enums; `progress` is only `complete`, `blocked` or `abort`; indices and counters must be safe integers within the current list and site's retry policy. A control-only transition uses a fixed site enum and no item. Reject unknown keys, inconsistent counters/budget, and stale or foreign identity. No worker-provided next phase, recipient or free-form reason crosses this boundary. Select the next action from the table below and the projected enums, not a leaf-written instruction. Send workers only their fixed brief and bound paths, never projected or extracted prose.

The pass owns a guarded checkpoint beside its findings, not another pass ledger. It binds the route, pass, issue, roots, current plan identity, phase, sealed queue and cursor, remaining budget, and at most one pending dispatch. A queue is an immutable, validated findings artifact, tied to the input blob (or issue/base before draft) and its producer. Consume each entry once in order, with attempts tracked separately. Commit decision consumption with cursor advancement; derive the remaining budget from checked, unique accepted records, never from a supplied counter. Score artifacts and any tie input stay private to leaves/the helper. Resume only the recorded task on its wake, verify transport result and artifact against the pending assignment, then advance under a guarded compare-and-replace. Duplicate or late wakes cannot advance state twice. If session loss leaves dispatch or write completion uncertain, stop and apply the existing survivor and cleanup rules; this design does not promise automatic replay or process-restart recovery.

Deduplicate across sealed queues by a helper-owned key: canonical decision family (`clarification`, `batch`, or `deep-review`, collapsing the caller’s aliases), bound origin identifier retained from first discovery, and digest of canonical decision inputs. When a point moves between families, preserve the original identity, including existing attempt state. Compare old and new inputs against the same origin: wording, ordering, a new queue, blob change alone or new site alias never resets attempts. Only a verified changed decision input (such as an option added/removed or a changed governing constraint with a bound evidence reference) permits a new fingerprint; ambiguous lineage becomes an open point, not a fresh score. Store these keys and lineage in guarded pass state, not in the closed Autopilot decision record.

| Stage                                                   | Dispatch and continuation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Context and clarification (plan Phases 1–2)             | One context leaf. A read-only clarification leaf builds the next S-CLR/S-RUL queue against that context and accepted decisions. Without scored controls, take existing P-CLR/P-RUL outcomes once. With scored controls, consume the sealed list; re-examine accumulated decisions only if this round decided at least one item. Stop on an empty or zero-progress round after recording unresolved items; budget zero still allows the final examination to record newly visible blockers, not score them. This permits follow-up questions after real decisions without retrying an unchanged unresolved question. |
| Pre-draft continuation (Phase 3)                        | The last clarification result carries the checked trigger inputs and identity in its existing findings file. If `outcome-continuation` applies, dispatch one separate read-only continuation judgment on that bound snapshot. Keep its recommendation private to the helper and writer; apply only authority already verified for this pass, record an unattended owner-decision blocker or stop this approach as applicable. Never restart clarification or renew an allowance within this pass. A blocked but draftable outcome proceeds only to record the blocker and finish independent safe review.           |
| Draft, gap, validation and internal review (Phases 3–6) | Draft once, one gap judgment, one integration/validation writer, one internal judgment, then one integration writer. With scored controls, one reader seals S-BAT from pending points. Integrate outcomes once; trigger at most one scoped/full ladder judgment from the existing trigger check. One reader may seal new Critical findings for a second S-BAT round; integrate once, allow its single ladder follow-up, then record all residual findings with one writer. Without scored controls, convert pending points instead of starting the ladder.                                                          |
| Deep review (P-DPR)                                     | At the exact current plan bytes, normalize with one writer, dispatch the independent review judgment and any applicable read-only fan-out, then seal one S-DEC/S-RRL queue with one reader. Carry the three scored control lines, substituting the verified remaining budget as in P-DPR. After that queue, one writer integrates directly incorporable findings, decisions and open points and runs unattended completion. Run even with handled blockers, never after a pass stop.                                                                                                                                |
| Each frozen queue                                       | Apply the existing site classification. Unknown, optionless, exhausted-budget and fixed/blocker rows are recorded without scoring. For a scorable entry, at most two score dispatches (payload retry once), then at most two independent tie dispatches (retry once for `DUPLICATE_RESCORE`). Accept a winner at most once; floor, unresolved tie and exhausted retry produce existing blockers. Do not reseal or append to the current queue. A declined transport dispatch stops the pass, even at a scoring site; a payload retry is not a replay.                                                               |
| Join and finish                                         | A genuine terminal judgment `ABORT` records skipped judgment and a blocking re-entry point (`scored judgment unavailable` in scored mode) and proceeds to the next safe phase, including mandatory deep review when an artifact is safe. An actually declined/unavailable transport or integrity failure stops the pass; writer `ABORT` or ambiguity follows existing Phase 4 verification without replay. Read T3 completion once after wake and keep all existing scan, publication metadata and cleanup gates.                                                                                                   |

**Specialist fan-out.** Each of the six applicable judgment groups (continuation, gap, internal, first ladder, second ladder, deep) seals its applicability roster inside its one assigned findings file; no writer supplies a second output. Use the three declared specialist owners from `central-reasoning-delegation`: `effective-product`, `effective-web`, and `effective-engineering`. The lead judgment covers generic analysis; map each applicable specialist to one fixed read-only role/site variant, including deep review analysis fan-out, rather than asking a worker to choose a recipient. The helper validates the roster and projects only the corresponding allowlisted scheduling site, at most once per role per group. Specialists cannot extend a roster. Bind all judgments to the same phase/input and integrate only after their joins.

**Bound.** At most `19 + B + S + 4Q` dispatches: context 1, clarification at most `B + 1`, continuation 1, draft through internal integration 5, batch/ladder 7, deep normalization/judgment/queue/final integration 4, additional specialists `S ≤ 18`. Every clarification back-edge requires at least one newly accepted record and decrements `B`, the initial scored decision budget. All other phase edges advance. `Q` sums the lengths of the finite immutable queues (at most `B + 4` queues), including unscorable or unsuccessful entries; it is not bounded by the count of accepted decisions. A finite pass is therefore bounded by `37 + B + 4Q`, with `Q` measured as queues seal, not a pre-run numerical quota or a wall-clock guarantee. No new question cap. Exercise the zero-progress and continuation cases in the product scheduler tests.

### Portable output boundary

Declare an explicit portable-only `tools/issue-buddy.md` → `shared/issue-buddy-flat-planning.md` dependency edge next to its `PORTABLE_ROUTE` entry. The portable-only cleanup pointer, if needed, declares its edge the same way. Use one target graph input (existing include edges and workflow edges plus reachable target-only edges, owner paths and site applicability) for lazy shipment, include/tool-reference checks, ownership validation/reachability and setup-status projection, Autopilot worker/site classification and the model-tier inventory/renderers. Do not activate the native `plan-run` handoff through T3. Keep global source row/marker reconciliation exact; add the new flat sites to the portable Autopilot worker class and require every reachable site to be classified on that target. The ownership projection includes the flat owner and its manifest entries. Root shipping, marker projection, helper copying and ownership all consume the same target decision; no disconnected exceptions for individual guards. The baseline's input graph, data, ordering and emitted file paths stay as they were, apart from the flat route's additions. Put schedule, state and prune logic in portable helpers using existing guarded runtime primitives; do not modify common runtime files.

Compare generated SHA-256 manifests of the portable package for baseline and candidate built with identical inputs except source changes, normalizing only the documented router commit stamp. Apart from the flat owner, its helpers, its site rows and the files whose text they change, no file differs, and no existing model-contract entry or setup-status projection changes beyond the new sites. Add build/distribution contract checks for missing/duplicate markers, unshipped paths and selection of every new site. Preserve portable native-delegation behavior as well: the new entry applies only on the already fixed `t3-delegate` route.

### Findings artifacts and permission boundary

Each read-only leaf may create exactly one parent-named regular JSON findings file below `<RUNTIME_STATE_ROOT>/.effective-flow/issue-buddy/flat-planning/<pass-id>/<issue>/`. The authority brief names this single runtime-write exception. The helper allocates the per-pass directory and amends the `passId` binding to the planning worktree's verified pass identity. The parent names the complete path before dispatch; a leaf cannot choose siblings or create a replacement plan.

Use a closed versioned envelope with `schemaVersion`, pass/issue and phase/site identity, execution-root/common-directory identity, exact plan reference and input blob identity where one exists, and a typed payload. Findings contain stable IDs, area, severity, artifact location, evidence reference, problem, proposed adjustment and whether a decision is needed. Scoring payloads carry the existing candidate scores/rationales; codebase payloads carry verified context and unresolved context. No envelope value grants authority or chooses a dispatch recipient. Before the plan exists, bind the context artifact to the issue/base/root identity instead of inventing a plan hash.

The helper validates exact keys and path/root identity, creates exclusively with guarded no-clobber primitives, rejects symlinks/nonregular files and stale or cross-pass input, and returns only constant-safe diagnostics. Scoring and judgment briefs carry only the artifact path and item index; only the helper invokes `decision-classify` on the bound queue entry, checked score payload and verified budget, before making any cursor/budget transition or tie dispatch. It writes a bound tie-input file containing only tied options; only the independently validated rescore can settle that tie. Integration validates producer identity and bound input before consuming prose. Preserve immutable input identities per phase so an intentional plan edit does not make its own findings appear stale. Missing, malformed, replaced or unrelated artifacts stop the phase with a named constant-safe integrity result; ambiguous writer completion is never replayed automatically. Guard every creation/deletion and remove only artifacts proven owned by this pass, never foreign paths. List every new runtime module in `RUNTIME_SCRIPT_FILES`.

### Edge cases

- Keep role-specific handled outcomes distinct from operational aborts in one flat-owner table: integrity failures (foreign path, symlink, non-regular file, cross-pass, clobber or identity change) are a Phase 4 pass stop with `{issue: null, stage, code}` and the plan preserved; a declined or unavailable leaf dispatch is the Phase 0 step 10 pass stop and deliberately overrides scoring retry and ordinary inline-fallback rules. A valid terminal judgment `ABORT` becomes a recorded skipped judgment with a blocking re-entry point; invalid identities and integrity failures stop, not skip. A malformed score payload for a valid completed assignment takes its ordinary bounded retry, not a transport replay. Writer `ABORT` or an ambiguous return keeps the unchanged Phase 4 mapping. A handled blocker writes its typed payload and returns `DONE`; no terminal `ABORT` is relabeled as success, and no route or scored judgment is switched inline.
- A writer returns ambiguously: preserve its possible plan changes and inspect through the existing parent-side checks; never retry the write blindly.
- Zero, multiple, overwritten, tracked, linked or nonregular plans; changed HEAD/index/tracked paths; unrelated new files: retain the current pass-stop semantics.
- Findings cleanup fails or an artifact is unsafe: retain the survivor diagnostic and stop rather than deleting an unverified path.
- Budget exhaustion, ties without a usable rescore, missing judgment or unresolved decisions: preserve blocking open points and `Revision required`; still run the deep-review and final metadata path when operationally possible.
- Native delegation remains available and permitted: keep the native path. T3 eligibility, settings, cancellation and wake handling remain #835/#836 responsibilities.
- The #836 re-entry must name Phase 0 step 10 and the `issue-buddy/readiness` dispatch. A failed native probe remains `NESTED_SPAWN_UNAVAILABLE` without a mid-pass route switch; the flat route never emits that code.

## Acceptance criteria

- [ ] The implementation baseline contains verified #835 and #836 contracts; no transport or route behavior is fabricated in this slice.
- [ ] Under the qualified T3 target setup with nested wake unproven, Issue Buddy itself dispatches draft, all required analysis/judgment/scoring leaves and integration; no child starts a child or silently works an unassigned site inline. The live run records any residual child-run-indicator limitation.
- [ ] One contract assertion fails on drift when graph-derived IDs differ from the assigned five sites; a second anchored assertion maps context, gap/internal/ladder/plan-review/continuation judgments, S-CLR/S-RUL/S-BAT/second-round/S-DEC/S-RRL, fan-out, tie and retry points to slots. The unassigned-site rule returns `ABORT` before work.
- [ ] Every handoff carries only fixed brief controls and bound paths/roots/languages/scored controls. The authority holder consumes only `DONE`/constant `ABORT` and the allowed scheduling and publication-metadata projections, never issue, plan, comment, findings or judgment prose.
- [ ] Each read-only leaf has only its one guarded parent-named findings-file write; draft/integration change only the same canonical plan. Tests reject foreign paths, stale bindings, schema errors, symlinks, clobbering and ambiguous write replay.
- [ ] Success retains exactly one new untracked canonical plan, full snapshot checks, independent deep review and the publication scan. Early operational aborts may leave zero plans; an identified single-plan survivor follows the existing abort scan/metadata mapping. An unsafe identity or unrelated mutation stops immediately without scheduling further leaves. Every exit cleans owned findings or reports retained survivors without unsafe deletion.
- [ ] `NESTED_SPAWN_UNAVAILABLE` is emitted only when neither qualified nesting nor the flat route is available; native Phase 4 behavior remains unchanged, and the generated portable package differs from the baseline only as the comparison above allows.
- [ ] The three named Issue Buddy suites cover native and flat pass behavior; required checks complete in order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

Plan-only checks are formatting, publication metadata and content scan; product checks follow in the implementing run. The implementing run uses `t3-project` after reading its instructions, checking the exact worktree runtime and satisfying the repository test-environment preflight. Run the existing focused Issue Buddy tests through the project test command, then the four required checks in the order above. Expect exit 0 and the named native/flat invariants to pass. Build only from `src/`; generated `dist/` stays untracked. Update only context budgets the build reports and verify new runtime files are shipped in all delivery artifacts where needed.

Use contract tests for Markdown dispatch/permission rules and helper-composition tests for findings bindings, role-specific blocker/abort mapping and cleanup. The existing pass suite composes helpers rather than executing Markdown: a test-side mock scheduler proves only its simulated sequence, not production dispatch ownership or terminal joins. If an executable production scheduling seam is introduced while resolving the schedule blocker, drive that exact seam through the injected mock transport; otherwise retain actual dispatch/join proof exclusively in live product acceptance. The live product acceptance must exercise one complete flat Phase 4 pass under the exact build and target-setup binding, in an announced linked top-level thread under the repository procedure, and record its bound evidence in #837 and a new dated section of `docs/developer-guide/t3-delegation-transport-acceptance.md`. Record direct parent-to-leaf dispatch, required context/gap/internal/deep judgments and applicable scoring/tie paths, terminal joins, integration into the same plan, final scan and metadata projection, bounded parent inputs/outputs demonstrating the prose boundary, and whether each leaf used `effective-delivery` or the minimal fallback. Top-level wake alone is not sufficient. Cover conditional branches deterministically in tests when the live issue does not reach them. Unit or contract tests do not prove live wake or nested capability. Report affected behavioural-eval freshness debt according to the repository release policy; do not present unrecorded model evidence as current.

## Assumptions and open points

The selected branch is evidence-backed rather than an assumption. Proposed helper/fragment names are implementation locations, not existing baseline files. This plan adds no dependency and no independent transport implementation. The product route is separate from the installed planning workflow used to author this artifact.

### Decided by score

<!-- effective-flow-scored-decisions:begin v1 -->

```json
[
  {
    "site": "S-CLR",
    "question": "Which flat scheduling design preserves the exact Issue Buddy parent-read boundary?",
    "options": [
      "Bounded fixed dispatch slots",
      "Path-only continuation mechanism",
      "Decide later"
    ],
    "escape": [
      "Decide later"
    ],
    "scores": [
      {
        "label": "Bounded fixed dispatch slots",
        "score": 8,
        "reason": "Fixed phases with reserved per-decision, tie and retry slots and safe no-op rules can preserve the read boundary without a new control projection, but still require a verified resume contract and prerequisites #835/#836."
      },
      {
        "label": "Path-only continuation mechanism",
        "score": 3,
        "reason": "Paths alone cannot resolve conditional continuation, budget tracking or independent tie assignment, and the required control mechanism and its compatibility with the exact read boundary are unproven at the baseline."
      }
    ]
  }
]
```

<!-- effective-flow-scored-decisions:end -->

## Plan review

**Result:** Approved

### Summary

The independent re-check of `4f6719a5` found no remaining design blockers. It confirmed the finite, input-dependent dispatch bound, the no-progress and identity rules, and the target graph design. This approval is for the plan only. Scheduler and integrity tests, the native package comparison and a complete qualified T3 pass remain product acceptance criteria.

### Earlier deep review counts

| Area            | Critical | Important | Note |
| --------------- | -------- | --------- | ---- |
| Architecture    | 1        | 2         | 0    |
| Security        | 0        | 0         | 0    |
| Data protection | 0        | 0         | 0    |
| Error cases     | 0        | 2         | 0    |
| Testability     | 0        | 2         | 0    |
| Scope           | 0        | 1         | 0    |
| Maintainability | 0        | 1         | 0    |

### Findings

The original deep review found a Critical target-isolation gap and required a complete finite schedule, explicit exception and failure handling, between-leaf identity checks, and killed-pass cleanup. The independent re-review on the integrated base closed the two dependency findings, confirmed a portable entry-text seam, and rejected the proposed slot bound. The maintainer subsequently approved the typed projection and #837 now records the boundary. The next revision specified a concrete schedule and target isolation. The summary table records the earlier review counts, not a rescore of this revision. The independent schedule/build review found three Important gaps (judgment abort, cross-queue identity and classifier authority) and two blockers (continuation/roster coverage and incomplete target graph). This revision incorporates those corrections; the independent re-check then approved the revised bounds and graph design.

### Review history (2026-11-27, plan)

Result at that time: Revision required

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------- | --------- | ---- |
| Architecture    | 0        | 0         | 0    |
| Security        | 0        | 0         | 0    |
| Data protection | 0        | 0         | 0    |
| Error cases     | 0        | 1         | 0    |
| Testability     | 0        | 0         | 1    |
| Scope           | 0        | 0         | 0    |
| Maintainability | 0        | 0         | 0    |

#### Findings

The independent internal review incorporated one Important error-handling finding and one testability Note: distinguish handled judgment/scoring blockers from operational leaf aborts, and classify contract/helper-composition evidence honestly until a production scheduling seam exists. The three known implementation blockers remained. The earlier gap review incorporated two Important corrections: early safety aborts may leave no plan, and live acceptance must prove the complete flat product pass. No critical finding remained outside the explicit open points.

## Open points

- No open points.
