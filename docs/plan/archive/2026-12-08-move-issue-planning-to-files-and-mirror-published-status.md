# Move issue planning to files and mirror published status

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Plans live only in files. An issue carries the request and, once its plan is published, one status comment and plan-status labels that Effective Flow derives from the plan in one direction. No path goes from an issue to implementation without an approved plan file.

**Decisions:**

- `plan #N` always writes a local plan file with `**Issue:** #N`; an external item gets `**External issue:** <id>`. The issue-or-file question goes away. `plan-issue` loses its planning mode with no alias (stop `planning-moved-to-plan`), and `plan-review` loses its issue mode.
- `plan-issue` keeps clarification, the readiness label and splitting. Answers and open questions go to one marked clarification comment per issue, the split record to one marked decomposition comment. Both are shown before the first write and trusted only when the runner's login wrote them. `plan #N`, Issue Buddy and the merge observers read the clarification comment; every split reader accepts both record forms.
- New canonical planning comments are no longer written. Existing reads of them stay legacy until package 11; a legacy comment never satisfies the approval gate.
- `apply-issues` and autopilot route an issue only through an approved plan file found by its issue header, and otherwise only skip with a named reason and `plan #N`. They set no label. Issue Buddy skips issues with the readiness label. Issue Buddy's plan PR is the approval surface.
- One shared `issue-state-sync` fragment and helper derive the expected issue state and write only the difference. Mirroring starts at publication (target branch, open plan PR, or the delivery PR that publishes the plan first). A local draft never writes.
- Four label roles, `needs-planning`, `planned`, `approved` and `in-progress`, with unprefixed defaults and a role mapping in the project-setup ADR set by `setup`. They replace `effective-flow-needs-planning` and `effective-flow-issue-in-progress` for new writes; every guard reading an old name also reads the new one. Package 5 extends the mapping to the other roles.
- Only a forge-verifiable approval (`verify` with `pullRequest`) is mirrored. `stale` voids it, `blocked` writes nothing. A label is removed only when the sync record shows Effective Flow added it.
- The sync record lives as a hidden, versioned block in the one status comment per issue, trusted only when the runner's own login wrote it. It holds links and states, never plan text, digests or approval syntax.
- After a confirmed merge into the configured target, Effective Flow closes the issue itself when the merged PR's plan for it is `Implemented` and no other open plan links the issue, after a fresh read and with a reason comment. merge-gate and `cleanup` trigger it, including unattended runs.
- Publication through `plan-publication` starts the mirror for `plan` and Issue Buddy `--publish` alike.
- External trackers mirror only started and done through the existing keys, plus the status comment where the connection supports it. Several references stop with `several-issue-references`.

**Non-goals:**

- No migration or rewrite of existing planning comments (package 11). No label roles beyond the four, no marker-based routing, no verdict closing (package 5).
- No change to package 1's approval mechanics or package 2's gates. No new unattended publication authority.
- No new external state keys. No plan text or approval-view snapshot on the issue. No change to this repository's `close-develop-issues` CI.

**Risks:**

- The default names `needs-planning`, `planned`, `approved` and `in-progress` likely exist in user repositories. Ownership by sync record protects them from removal.
- Effective Flow now closes issues without a person's confirmation. The merged-plan, no-other-open-plan and `Implemented` conditions plus the fresh read limit this.
- The package is large. It runs in phases with one acceptance run per surface.

## Requirement

Use one file-plan lifecycle and mirror it to linked issues once the plan has a published reference. This is work package 4 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspect 11 and roadmap item 4. The planning source is concept PR #949 at `28eafcd0`. Package 1 is merged into the integration target as `2e5ce10e` (PR #962), package 2 as `39054267` (PR #973). This revision binds the plan to the interfaces both packages delivered. Use the feature workflow because this changes public workflow behavior and adds a configuration block.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 4.
**Original outcome:** Use one file-plan lifecycle and mirror it to linked issues once the plan has a published reference.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-13 against the merged packages 1 and 2. Prerequisite packages: [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), merged as `2e5ce10e`; [2](archive/2026-12-08-continue-approved-plans-through-autopilot.md), merged as `39054267`.
**Continuation decision:** None.

## Architecture decisions

- **One planning surface.** Approval binds to a file digest (package 1). A comment has no diff, review or history, so it cannot carry approval. `plan` resolves or creates exactly one local file per issue, reusing a working-tree or published plan whose `**Issue:**` header names the same issue.
- **`plan-issue` without planning.** Phases that build, review or update the canonical planning comment go. Clarification questions, the readiness label (role `needsPlanning`) and sub-issue splitting stay. An argument that asks for a plan stops with `planning-moved-to-plan` and recommends `plan #N`.
- **Clarification record.** One comment per issue, marker `<!-- effective-flow-clarification -->`, built by the new helper operation `clarification-comment-build` and updated by its ID through `issue-comment-update`. It holds a `Clarified` section with normalized decisions (never a verbatim transcript) and an `Open questions` section. The helper applies the same secret boundary as child bodies, and `plan-issue` shows the payload before the first write. Open questions keep the readiness label; with none left `plan-issue` removes it. A clarification run starts from this record or, when none exists, treats the open points of a legacy planning comment as open questions. `plan #N` and Issue Buddy read the record as maintainer input through `issue-planning-input`; it is planning input, never approval.
- **Decomposition record.** The split record moves from the planning comment into a new marked comment `<!-- effective-flow-decomposition -->` that holds only the split approval and child references. `decomposition-comment-build` replaces `planning-comment-build` and keeps its single-section and size-limit checks. Every split reader accepts both the new record and the legacy record inside an old planning comment: `apply-issues`, `apply-source-detection`, `backlog-audit-core` with `backlog-audit-split.md`, the split-parent skip in Issue Buddy and autopilot, and `next-steps`.
- **Comment trust.** The clarification, decomposition and status comments count only when their author equals the authenticated runner login. A foreign comment carrying one of the markers is ignored, never updated, and reported. Status and decomposition comments are excluded from planning input and from Issue Buddy's trusted text and fingerprint.
- **Legacy reads stay.** The remaining readers of `<!-- effective-flow-plan-issues -->` (`remote-tracker-shared-core`, the `plan-issue-comment` skip class) stay unchanged. A legacy planning comment is planning input only and never satisfies the approval gate.
- **`plan-review` without issue mode.** Its issue mode and the issue branch of `judgment-draft-snapshot.md` go, since `plan-issue` was their only delegator. An issue argument to `plan-review` stops with `planning-moved-to-plan`.
- **Approval gate for issue implementation.** `apply-issues` and autopilot's issue source look up the plan by `**Issue:** #N` or `**External issue:** <id>`: first on the configured target, then in open plan PRs. They call `plan-approval verify` with package 2's inputs. Only `approved` routes to the plan's recommended workflow with the plan file. Any other state skips the issue, names the state and recommends `plan #N` or `review <plan>`. Lookup outcomes skip with their own reasons: `no-linked-plan`, `several-linked-plans`, and `plan-revision-pending` when an open PR changes a plan that is also on the target. `apply-issues` drops its sufficiency labelling: it sets no readiness label and posts no "complete with plan-issue" comment. Interactive `apply-issues` never records approval itself.
- **Shared fragment and helper.** New `src/shared/issue-state-sync.md` owns the transition table, the projection rules and the writer assignments. A new helper pair `issue-state-sync.mjs` / `issue-state-sync-core.mjs` computes the expected state from the plan identity, `plan-status`, the forge-verified approval and verified delivery evidence. It reads the current comment and labels, and returns the difference as a list of writes. Writes go through the existing remote-tracker operations (`issue-comment`, `issue-comment-update`, label add and remove, `issue-close`) under their dry-run-then-`--apply` discipline. The core stays pure, so the projection is testable without a forge.
- **Transitions and writers.**

  | Transition                      | Effect on the issue                              | Writer                                                |
  | ------------------------------- | ------------------------------------------------ | ----------------------------------------------------- |
  | Plan published, not approved    | `planned` label, status comment with plan link   | `plan-publication` (from `plan` Phase 7, Issue Buddy) |
  | Approval verified on the forge  | `approved` label                                 | autopilot entry gate, `review <plan>`, `cleanup`      |
  | Approval `stale`                | `approved` removed if owned, note in the comment | the same observers                                    |
  | `build` or autopilot starts     | `in-progress` label, branch or draft PR link     | `build`, autopilot                                    |
  | Delivery PR open                | PR link in the comment                           | `pr`, autopilot delivery, plan-PR continuation        |
  | Merge into the target confirmed | close with reason comment (conditions below)     | merge-gate, `cleanup`                                 |
  | Plan discarded                  | owned labels removed, note in the comment        | `cleanup`                                             |

- **Publication signal.** A plan counts as published when the plan path exists on the configured target branch, an open plan PR carries it, or a delivery PR carries it first. In the last case the comment links the plan or archive path on that PR. A local draft and a deleted unpublished file cause no write.
- **Discard signal.** A plan is discarded when its plan PR closed unmerged and the target holds no copy of the path, or when a published path is deleted from the target. `cleanup` detects both through `pr-list` with `state: closed` and the plan path, and through a target-branch read.
- **Approval mapping.** Only `verify` with `pullRequest` counts. `approved` sets the label. `stale` voids it (package 1 ADR: "`stale` maps to a voided approval in package 4"). `absent` and `invalid` remove only an owned label. `blocked` writes nothing and is reported. A local receipt is never mirrored, so every machine computes the same state.
- **Status comment and sync record.** One comment per issue with the new marker `<!-- effective-flow-issue-state -->`, listing every linked plan with its state and links. A hidden versioned block in the same comment records which labels and transitions Effective Flow set, and a failed last write. The block is trusted only when the comment author equals the authenticated runner login. Otherwise the sync treats ownership as unknown and removes no label. The comment never contains plan text, the approval view, a digest or `approve-intent` syntax. `plan-approval`'s write refusal stays in force.
- **Label roles.** New configuration block `tracker.labels` in the project-setup ADR with the roles `needsPlanning`, `planned`, `approved` and `inProgress`. Defaults are `needs-planning`, `planned`, `approved` and `in-progress`. `setup` offers the mapping in its tracker block, and config migration accepts the block. The sync, `plan-issue` and the guards read it through `config-resolve`. The forge label table in `issue-tracker-forge.md` replaces `effective-flow-needs-planning` and `effective-flow-issue-in-progress` with the roles. Every guard that reads an old name also reads the resolved role name, and the old names stay readable until package 5: the Issue Buddy and autopilot skip lists, `issue-lifecycle`'s interrupted-delivery check, the merge-gate and post-merge observers, `backlog-audit-core`. Issue Buddy skips the readiness label instead of prioritizing it.
- **Closing.** After merge-gate or `cleanup` confirms the merge into the configured delivery target, the sync closes the issue only when the merged PR carries the plan for it, that plan reads `Implemented` on the target, and no other non-archived plan on the target or open plan PR links the issue. An archived plan the merged PR did not touch does not count, so a reopened issue with an old archived plan can close again. The sync reads the issue fresh first and writes a reason comment with the merge link. Another open linked plan or a non-`Implemented` plan leaves the issue open with a note. This is an explicit exception to merge-gate's rule that non-interactive runs transition nothing. The existing interactive `Set to done` path stays for issues without a linked plan. Delivery PRs keep `Refs #N`, so native forge closing never fires twice.
- **Hidden mode.** The sync returns before any tracker access. The plan file is unchanged.
- **Merge observers.** The merge-gate and post-merge open-point observers also read the clarification record's `Open questions`, with the same three absence reasons as for the legacy comment.
- **External trackers.** `plan` gains one read-only `tracker-target` read for a single external reference and writes the header `**External issue:** <id>` with the tool-native identifier instead of `**Issue:**`. `plan-contract` and `plan-lint` accept the header (at most one issue header per plan), and the sync and the approval gate find external plans through it. The sync maps `in-progress` to `tracker.externalStartedState` and closing to `tracker.externalDoneState`. `planned` and `approved` appear only in the status comment, and only when the connection has create- and update-comment-by-ID capability. Otherwise no write. Several references in one `plan` call stop with `several-issue-references`.
- **Failure handling.** A failed forge write never changes the plan status. It appears in the completion report and in the sync record. Every transition and `cleanup` reconcile again, and identical input yields no write.

## Affected files

| File                                                                                                                                                                                              | Description                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/tools/plan.md`, `src/shared/plan-input-gateway.md`, `src/shared/scored-decisions.md`                                                                                                         | Remove the issue-or-file question and its scored row S-PGT. Plan issue references as files only. Add the external read, the multi-reference stop and the Phase 7 publication exception for the mirror.                                                                                                             |
| `src/shared/plan-contract.md`, `src/scripts/plan-lint-core.mjs`                                                                                                                                   | `**External issue:** <id>` header, at most one issue header per plan.                                                                                                                                                                                                                                              |
| `src/tools/plan-issue.md`, `src/shared/issue-planning-input.md`, `src/shared/plan-issue-local-source.md`                                                                                          | Remove the planning mode and its comment writer. Clarification comment with preview, readiness role, legacy open points as seed. Splitting with the new decomposition comment. Planning input reads the clarification record and excludes status and decomposition comments. Update description and argument hint. |
| `src/tools/plan-review.md`, `src/shared/judgment-draft-snapshot.md`                                                                                                                               | Remove the issue mode and its branches. Issue argument stops with `planning-moved-to-plan`.                                                                                                                                                                                                                        |
| `src/tools/apply-issues.md`, `src/shared/autopilot-issue-source.md`, `src/shared/apply-source-detection.md`                                                                                       | Approval gate by issue header and `verify`, lookup skip reasons, no sufficiency labelling. Read the new decomposition record next to the legacy one.                                                                                                                                                               |
| `src/scripts/issue-buddy-core.mjs`, `src/scripts/backlog-audit-core.mjs`, `src/shared/backlog-audit-split.md`                                                                                     | Split-parent skip and split resolution for both record forms. Readiness and in-progress role names next to the old names; Issue Buddy skips the readiness label. Trusted text and fingerprint exclude status and decomposition comments.                                                                           |
| `src/scripts/remote-tracker-shared-core.mjs`, `src/scripts/remote-tracker-core.mjs`, `src/scripts/claude-settings-core.mjs`, `src/shared/remote-tracker-operations.md`                            | `clarification-comment-build` and `decomposition-comment-build` replace `planning-comment-build`. Markers, operation list in the Claude settings, operations reference.                                                                                                                                            |
| `src/shared/issue-post-merge-observation.md`, `src/shared/merge-gate-issue-tick-offer.md`                                                                                                         | Read the clarification record's open questions; read the in-progress role name next to the old one.                                                                                                                                                                                                                |
| `src/tools/issue-buddy.md`, `src/shared/issue-buddy-flat-planning.md`                                                                                                                             | Mirror start through `plan-publication`. Adjust the boundary statement. The native and the flat T3 Phase 4 route change identically.                                                                                                                                                                               |
| `src/shared/plan-publication.md`, `src/shared/plan-pr-continuation.md`, `src/tools/pr.md`, `src/tools/build.md`, `src/tools/autopilot.md`                                                         | Call the sync at their transitions.                                                                                                                                                                                                                                                                                |
| `src/shared/issue-state-sync.md` (new), `src/scripts/issue-state-sync.mjs` (new), `src/scripts/issue-state-sync-core.mjs` (new)                                                                   | Transition table, projection, writes, sync record.                                                                                                                                                                                                                                                                 |
| `src/shared/issue-lifecycle.md`, `src/shared/issue-tracker-forge.md`, `src/shared/tracker-target.md`                                                                                              | Replace lifecycle PR-link comments by the status comment, label roles, external mapping.                                                                                                                                                                                                                           |
| `src/shared/merge-gate-issue-observation.md`, `src/tools/cleanup.md`                                                                                                                              | Close trigger with the closing rule, unattended exception, reconciliation and discard detection in `cleanup`. Open-point observation reads the clarification record.                                                                                                                                               |
| `src/scripts/remote-tracker-*-core.mjs` (sync operations)                                                                                                                                         | Only if an operation the sync needs is missing (label remove by name, comment lookup by marker with author). Keep the layering.                                                                                                                                                                                    |
| `src/tools/setup.md`, `src/shared/config-migration.md`, `src/scripts/config-resolve-core.mjs`                                                                                                     | `tracker.labels` block, its question and its validation.                                                                                                                                                                                                                                                           |
| `src/shared/next-steps.md`, `src/shared/unattended-planning.md`, `src/tools/triage.md`, `src/tools/capture.md`, `src/tools/backlog-audit.md`                                                      | Recommend `plan #N` instead of `plan-issue` for planning. Keep `plan-issue` for clarification.                                                                                                                                                                                                                     |
| `build.mjs`                                                                                                                                                                                       | `RUNTIME_SCRIPT_FILES`, `WORKFLOW_EDGES` (`plan→plan-issue`, `plan-issue→plan-review`), `TOOL_GROUPS` description, remeasured `contextBudget` lines.                                                                                                                                                               |
| `docs/adr/` (new ADR), `docs/user-guide/tools-understand.md`, `docs/user-guide/remote-tracker.md`, `docs/user-guide/tools-implement.md`, `docs/developer-guide/configuration.md`, `README.md.src` | Record "plans only in files, one-way issue-state sync". Update user and configuration guides. Regenerate the README.                                                                                                                                                                                               |
| `test/`                                                                                                                                                                                           | New `issue-state-sync*.test.mjs`. Update `workflow-contracts`, `unattended-planning-contract`, `issue-buddy*`, `remote-tracker`, `backlog-audit*`, `plan-approval*` where touched.                                                                                                                                 |

## Implementation details

### Approach

1. **Phase A, file-only planning.** Remove the gateway question and row S-PGT. `plan #N` reuses or creates the local file. Add the external read with the `**External issue:**` header and the multi-reference stop. Remove the planning mode of `plan-issue` and the issue mode of `plan-review`. Add the clarification and decomposition comments with their builders and the author rule, and the clarification record in `issue-planning-input`. Update `next-steps`, `unattended-planning`, `triage`, `capture`, `backlog-audit`, `WORKFLOW_EDGES` and `TOOL_GROUPS`. Until Phase C adds the role mapping, `plan-issue` writes the readiness label under its old name. Acceptance run A.
2. **Phase B, approval gate.** Add the gate with its skip reasons to `apply-issues` and autopilot's issue source, and drop the sufficiency labelling. Make every split reader accept both decomposition records, and exclude status and decomposition comments from Issue Buddy's trusted text. Acceptance run B.
3. **Phase C, sync core.** Add `tracker.labels` with the four roles to configuration, setup and migration. Switch `plan-issue` and the guards to the role names, keeping the old names readable. Implement the helper pair with the projection, the sync record and the write list. Unit tests run before any caller changes.
4. **Phase D, sync callers.** Wire `plan-publication` (so `plan` and Issue Buddy, native and flat), `build`, autopilot, `pr`, plan-PR continuation, merge-gate closing and `cleanup` reconciliation and discard detection. Replace the lifecycle comments. Point the merge observers at the clarification record. Write the ADR and the guides. Acceptance runs C and D.
5. After each phase, run the targeted contract tests. At the candidate's full-suite point, follow CI order.

### Edge cases

- An issue already has a legacy planning comment: `plan #N` writes the file and leaves the comment. The status comment is a new, separate comment.
- A status, clarification or decomposition marker comment exists but another login wrote it: ignore it, update nothing in it, report it. For the status comment add no second comment and treat ownership as unknown.
- An issue has a legacy planning comment with open points and no clarification record: `plan-issue` seeds its open questions from them and keeps the readiness label until they are answered.
- Two plans link to the same issue: one comment lists both. The merge of one leaves the issue open with a note while the other is still open.
- An issue was reopened and has an archived `Implemented` plan from an earlier delivery: that plan does not count for closing; the new plan's merge closes the issue.
- An open PR changes a plan that is also on the target: the gate skips with `plan-revision-pending` until the PR is merged or closed.
- The target branch is the forge default: still close through the sync, since delivery PRs keep `Refs #N`. The fresh read makes a close by someone else a no-op.
- The forge write fails after a transition: the plan status stands. The record notes the failure, and the next transition or `cleanup` repeats only the missing writes.
- A label with the mapped name existed before Effective Flow touched the issue: never removed.
- Hidden mode or no tracker configured: no read, no write, no error.

### Dependencies and handoff

- **Prerequisites:** package 1 (`2e5ce10e`) and package 2 (`39054267`). Resolve archived plans by the same filename under `docs/plan/archive/`.
- **Constraint:** package 2's gates and package 1's approval mechanics stay unchanged.
- **Parallel package 6** (`2026-12-08-build-the-compact-system-state-reading-layer.md`) also edits `src/tools/plan.md` (frontmatter, `contextBudget`, lazy-include block, Phase 1 issue source, template), `plan-contract.md`, `setup.md`, `build.mjs`, `triage.md`, `backlog-audit.md`, `build.md`, `docs/developer-guide/configuration.md` and `docs/user-guide/tools-understand.md`. Whichever package merges second rebases on the first, remeasures every touched `contextBudget` from the `Always-loaded core` report, and reruns the contract tests.
- **Issue #837** is implemented (PR #859, acceptance in PR #894). Its plan file `2026-11-27-issue-837-…` is stale and is archived separately, outside this package. This package keeps the flat T3 Phase 4 route working.
- **For package 5:** the `tracker.labels` block and the sync record's ownership rule, which package 5 extends to all roles, the `needs-planning` and `in-progress` replacements with their legacy reads, and the clarification comment as the place for questions to the reporter.
- **For package 11:** the remaining legacy readers of planning comments, which package 11 converts.
- Before implementation, compare the cited concept revision with the accepted concept if it has changed since `28eafcd0`.

## Acceptance criteria

- [ ] `plan #N` asks no issue-or-file question and writes or reuses exactly one local file with `**Issue:** #N`. S-PGT is gone from `scored-decisions.md` (contract test).
- [ ] `plan-issue` writes no `<!-- effective-flow-plan-issues -->` comment and stops a planning request with `planning-moved-to-plan`; `plan-review` has no issue mode (contract tests). A split writes exactly one `<!-- effective-flow-decomposition -->` comment, and `apply-issues`, `apply-source-detection`, `backlog-audit-core`, the Issue Buddy split-parent skip and `next-steps` each read both record forms (one fixture per reader).
- [ ] A clarification run writes or updates exactly one `<!-- effective-flow-clarification -->` comment after a preview. With open questions the readiness label stays, with none it is removed, and legacy open points seed the questions (fixtures). `plan #N` and Issue Buddy planning input contain the clarified decisions (fixture).
- [ ] A marker comment by another login is ignored and never updated, and status and decomposition comments do not enter Issue Buddy's trusted text or fingerprint (fixtures).
- [ ] `apply-issues` and autopilot's issue source route only on `verify` = `approved`, and skip `absent`, `stale`, `invalid`, `blocked`, `no-linked-plan`, `several-linked-plans` and `plan-revision-pending` with the named reason and no label write (fixtures for each).
- [ ] An issue carrying only the `in-progress` or `needs-planning` role label is skipped by Issue Buddy and autopilot, and the in-progress one is caught by the interrupted-delivery check (fixtures).
- [ ] `plan` on an external reference writes `**External issue:** <id>`, `plan-lint` accepts it and rejects two issue headers, and the gate and the sync find the plan through it (fixtures).
- [ ] The merge observers report open questions from the clarification record (fixture).
- [ ] For each row of the transition table, a fixture forge write log shows exactly the expected writes. A local draft produces none, and a delivery PR that publishes first produces one comment linking that PR's plan path.
- [ ] A repeated reconcile with unchanged input produces no write. A retry after a failed write produces exactly one status comment and the same label set.
- [ ] A pre-existing label with a mapped name survives a voided approval and a discard. A comment written by another login is not modified.
- [ ] After a confirmed merge into a non-default target, an issue whose merged plan is `Implemented` is closed once with a reason comment. With a second open linked plan it stays open with a note. A reopened issue with an archived earlier plan closes on the new plan's merge (fixtures).
- [ ] Hidden mode makes zero tracker calls. External targets receive only started and done transitions through the existing keys, plus comments only where the capability exists.
- [ ] `setup` writes and config migration accepts `tracker.labels` with the four roles. Without it, the defaults apply (unit test).
- [ ] The native and the flat Issue Buddy Phase 4 routes start the mirror identically through `plan-publication` (contract test).

## Validation plan

- Unit tests for `issue-state-sync-core` with fixtures: every transition, approval states, publication and discard signals, ownership, retries, foreign-author comments, external and hidden paths.
- Where one helper's output feeds another, test the pair with the real output: `plan-approval verify` into the sync core, `pr-list` into discard detection, `config-resolve` with `tracker.labels` into the sync core.
- Existing GitHub, Forgejo and external adapter fixtures for the remote-tracker operations the sync calls.
- Unit tests for `clarification-comment-build` and `decomposition-comment-build` (marker, sections, size limit, secret boundary) and for author filtering of marker comments.
- Contract tests for the removed gateway question, `plan-issue` without planning, `plan-review` without issue mode, the approval gate, the `plan-publication` mirror call on both Issue Buddy routes, and merge-gate's unattended close exception. Each test that reads source prose names the invariant it protects.
- Run checks through the repository's T3 project runtime. Earlier rounds use `pnpm test:workflow-contracts <paths>`. At the full-suite point follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Editing tools, scripts, merge-gate fragments and `next-steps.md` creates freshness debt in `build-context`, `merge-gate`, `iterate` and `next-steps`. Report it with `pnpm eval <tool> verify` for all five suites.
- Before this package's PR merges, run each surface end to end with a build of the PR head, following `docs/developer-guide/t3-acceptance-runs.md` where T3 Code is involved, in a test repository on the forge with a non-default delivery branch. Record the results on the PR:
  - A: `plan-issue` on a real issue leaving one open question (check the comment and the label), answering it in a second run, then `plan #N` reading the clarified decisions, and `plan-issue` splitting one issue;
  - B: `apply-issues` on an issue with an approved and one with an unapproved plan;
  - C: plan PR publication, approval on the PR, `review <plan>`, autopilot to a draft PR, merge into the non-default branch, close;
  - D: a forced failed write followed by `cleanup`, and a discarded plan PR.

  Only a criterion that needs the merged state stays open, marked post-merge with its verifier.

## Assumptions and open points

- Internal file and module placement is an implementation choice, subject to the existing checks. Markers, helper operations, stop codes and skip reasons are the ones this plan names.
- The test repository for forge writes is a maintainer-owned disposable repository.
- Package 5 handles the remaining labels (triage verdicts, `ready`). Package 4 touches only the four roles named here.

## Plan review

**Result:** Approved

### Summary

Second interactive plan review on 2026-12-14, after an unattended implementation run stopped in Phase A with a material change: the plan removed the planning comment without saying where clarification answers live. It found 14 points: 10 Important and 4 Notes. Four needed a decision, and the user decided all of them: a marked clarification comment with the readiness label named `needs-planning` as a fourth role, an `**External issue:**` header, `apply-issues` only skips without an approved plan, and the merge observers read the clarification record. All other findings were incorporated directly. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         1 |    0 |

### Findings

- **Architecture · Important.** The location of clarification answers and open questions was unnamed, and the approval view omitted it; the implementer had to invent a forge data transfer. Decided: one marked clarification comment per issue, readiness label as role `needsPlanning` with default `needs-planning`.
- **Security · Important.** The new clarification and decomposition comments had no author rule, so a foreign comment with the marker could act as a record. Incorporated: the status comment's author rule applies to all three comments.
- **Architecture · Important.** Only `apply-issues` read the new decomposition record, while backlog-audit, the split-parent skip, `apply-source-detection` and `next-steps` stayed frozen. Incorporated: every split reader accepts both forms.
- **Error cases · Important.** Replacing `effective-flow-issue-in-progress` weakened the guards that prevent double work. Incorporated: every guard reads the role name next to the old name.
- **Scope · Important.** `plan-review` issue mode stayed as a dead writer of legacy comments. Incorporated: issue mode removed with a named stop.
- **Architecture · Important.** Plans for external issues had no machine-readable link. Decided: `**External issue:** <id>` header.
- **Error cases · Important.** The gate left lookup outcomes and the readiness labelling of `apply-issues` undefined. Decided and incorporated: `apply-issues` only skips; skip reasons `no-linked-plan`, `several-linked-plans`, `plan-revision-pending`; Issue Buddy skips the readiness label.
- **Maintainability · Important.** Stop codes, helper operations and affected settings files were left to the implementer. Incorporated: named in the body and the approval view, Affected files completed.
- **Error cases · Important.** The closing rule contradicted the two-plan edge case and ignored archived plans. Incorporated: close on the merged plan when no other open plan links the issue; archived untouched plans do not count.
- **Testability · Important.** The criteria did not cover the new interfaces. Incorporated: criteria and fixtures per interface, acceptance run A extended by a clarification round.
- **Error cases · Note.** The merge observers would report "no canonical comment" for every new issue. Decided: they read the clarification record.
- **Scope · Note.** Legacy planning comments could satisfy the gate and their open points were lost on a clarification re-run. Incorporated: never approval, open points seed the questions.
- **Architecture · Note.** Runner-written status and decomposition comments would flow into planning input and the Issue Buddy fingerprint. Incorporated: excluded.
- **Data protection · Note.** Clarification answers would be posted verbatim without a boundary. Incorporated: normalized decisions, secret boundary, preview before the first write.

### Review history (2026-12-13, plan review)

Result at that time: Approved

#### Summary

Deep interactive plan review against `origin/effective-flow/2.0-integration` at `bf406222`. It found 20 points: 5 Critical, 11 Important and 4 Notes. Eight needed a decision, and the user decided all of them: one package in phases, three label roles now, `plan-issue` planning mode dropped, narrow unattended close, forge-verifiable approval only, sync record in the status comment, mirror start in `plan-publication`, and external trackers on the existing keys. All other findings were incorporated directly. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        2 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        1 |         1 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        2 |         4 |    2 |
| Maintainability |        0 |         2 |    1 |

#### Findings

- **Architecture · Critical.** There was no approval view, so the plan could not be approved and autopilot could not start. Incorporated: approval view.
- **Scope · Critical.** Labels were deferred to package 5 while the plan still removed labels, against the concept's package-4 scope. Decided: three plan-status roles with a mapping and ownership by sync record.
- **Scope · Critical.** The reduced `plan-issue` was unspecified, and splitting depended on the comment being removed. Decided: planning mode dropped, decomposition comment.
- **Architecture · Critical.** Automatic closing conflicted with merge-gate's confirmed close. Decided: narrow unattended close with the single-plan and `Implemented` conditions.
- **Error cases · Critical.** "Approval expired" did not match `verify`, and local receipts would make labels flip between machines. Decided: forge-verifiable approval only, with the state mapping and the observers.
- **Architecture · Important.** The location of the sync evidence and the comment identity were open. Decided: hidden record in the one status comment, trusted by author.
- **Architecture · Important.** No transition had a writer, and `plan` and Issue Buddy forbid such writes. Decided and incorporated: writer table, mirror start in `plan-publication`.
- **Scope · Important.** External and multiple references lost their planning route. Decided: read-only external read, existing state keys, named stop for several references.
- **Scope · Important.** Existing readers of planning comments were ambiguous. Incorporated: legacy reads stay until package 11.
- **Error cases · Important.** Discard was undefined. Incorporated: discard signal and its detection.
- **Scope · Important.** The `apply-issues` gate was one line. Incorporated: lookup, `verify`, routing and skip.
- **Maintainability · Important.** Affected files were incomplete (build edges, scored row, `next-steps`, setup, docs, tests, ADR). Incorporated.
- **Testability · Important.** The acceptance criteria missed most of the scope and were partly unmeasurable. Incorporated: one checkable criterion per surface.
- **Maintainability · Important.** Edit conflicts with package 6 were not named. Incorporated: overlap list and the rule for the second merge.
- **Architecture · Important.** `close-develop-issues.yml` is this repository's CI, not the product. Incorporated: removed from scope.
- **Scope · Important.** The package size endangers one PR. Decided: one package in four phases with one acceptance run per surface.
- **Maintainability · Note.** Prerequisite links and the checkpoint were stale. Incorporated: archive links and merge commits.
- **Scope · Note.** The #837 plan is stale, since #837 was implemented in PR #859. Incorporated: the flat route is kept and archiving stays outside this package.
- **Scope · Note.** Issue Buddy plan PRs could reopen the deferred unattended publication. Incorporated as a non-goal.
- **Testability · Note.** Affected eval suites and a non-default target for the acceptance run were unnamed. Incorporated.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Error cases · Important.** Local plans have no stable issue link. Publication starts the mirror and durable receipts permit retry after the last transition.
- **Error cases.** A delivery PR can be the first publication. Include its delivered plan link in the same idempotent mirror. The plan incorporates this finding.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-14
**Workflow:** effective-flow build (inline Quality execution, delivery against the integration branch)

- **Requirement:** implemented as approved in all four phases. The acceptance runs under "Pending before merge" have not been run.
- **Architecture decisions:** implemented as planned and recorded in the ADR `docs/adr/file-only-plans-issue-state-sync.md`. The approval gate and the sync are two separate helpers. The sync keeps its pure core apart from forge access, discovery and the session.
- **Affected files:**
  - Approval gate: `src/scripts/issue-plan.mjs`, `issue-plan-core.mjs` and `src/shared/issue-plan-gate.md`.
  - Issue state sync: `src/scripts/issue-state-sync.mjs` with its `-core`, `-forge-core`, `-discover-core` and `-session-core` modules, `src/shared/issue-state-sync.md`, `tracker-label-roles.md` and `cleanup-issue-state.md`.
  - Records on issues: `src/shared/runner-comment-records.md`, plus `clarification-comment-build` and `decomposition-comment-build` in `src/scripts/remote-tracker-core.mjs`.
  - Removed: `src/shared/judgment-draft-snapshot.md` and the planning modes of `plan-issue` and `plan-review`.
  - Callers: `plan`, `plan-issue`, `apply-issues`, `autopilot`, `issue-buddy`, `build`, `pr`, `review`, `merge-gate`, `cleanup` and `setup`.
  - Docs: one new ADR, amendments to four ADRs, the user and developer guides.
  - Tests: new `test/issue-plan-core.test.mjs`, `issue-state-sync-core.test.mjs` and `issue-state-sync.test.mjs`; extended contract and helper tests.
- **Implementation details:**
  - **Gate:** `apply-issues` and autopilot route an issue only on an `approved` plan. Every other state skips with its reason and a recommended next command.
  - **Sync:** each run derives the expected state from the plan and writes only the difference. A label whose ownership record cannot be confirmed is reported and never removed.
  - **Closing:** `merge-gate` closes an issue after a confirmed merge when it holds the delivery receipt. Otherwise `cleanup` closes it.
- **Known limits:**
  - Direct `fix`, `refactor` and `docs` runs mirror no "started" state.
  - A plan that autopilot drafts after a blocker is mirrored only by `cleanup`.
  - On Forgejo, a crash exactly during the close ends in `close-undecided`, and a person decides.
  - An external tracker without comment support cannot prove an earlier close.
  - The gate does not find a plan that was merged only onto a branch that is not configured.
- **Test results** (through the repository's T3 project runtime, on the final source tree):
  - `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` pass.
  - `pnpm test`: 8903 tests, 8795 pass, 107 skipped, 1 fail. The failure is "path-prepare: file base, existing leaf and foreign owner" in `test/effective-flow-state-worktree-path.test.mjs`. It comes from running as root in the container, is unrelated to this change, and is fixed on the integration branch by #1019.
  - `pnpm eval <tool> verify` finds no integrity errors in the five suites. Evidence is stale or missing in `merge-gate`, `iterate`, `next-steps` and `build-context`. `next-steps` and `focus` carry recorded negatives.
- **Pending before merge:** the acceptance runs A to D from the validation plan, in a maintainer-owned test repository with a non-default delivery branch, with results recorded on the pull request (verifier: maintainer). Until then, the setup question, the routing by the gate inside `apply-issues` and autopilot, and real closes by `merge-gate` and `cleanup` are covered only by helper and contract tests.
- **Review result:** two Node.js reviewer passes, one full re-review and one bounded re-check. All findings were fixed except one, which stays as the first known limit above because the plan adds no sender for those workflows. The fixes for the last four findings were checked by tests, not by a further review.

## Review findings

**Date:** 2026-12-14
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    47 |
| Documented limit       |     1 |
| Open / Not implemented |     0 |
