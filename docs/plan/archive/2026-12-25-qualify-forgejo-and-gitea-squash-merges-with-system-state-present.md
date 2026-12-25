# Qualify Gitea squash merges with System-State present

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #1081

## Approval view

**Intent**: Let `merge-gate` squash-merge and verify a pull request without requirement deltas on Gitea when the target carries `docs/system/`. When the provider, its version or the merge method rules the route out, say so before the completion question.

**Decisions**

- Make the qualified GitHub squash route provider-neutral. Keep one precheck, one guarded attempt store and one verifier. Add one adapter module per provider: GitHub, and Forgejo/Gitea with a flavor switch.
- Qualify only PRs without delta changes on Forgejo and Gitea. Verification checks the merged PR reread (same PR, target and branch) and that `merge_commit_sha` has a single parent. It rebuilds the tree from parent plus head, checks reachability from the claimed target tip and the checked subject, and confirms no requirement changed. Reachability is recorded as its own target-evidence kind, never as historical proof.
- PRs with approved deltas hand back at condition 13. The message says that this forge has no verified route for approved deltas yet and that a manual forge merge stays unverified, and it names the tier-2 follow-up. In Hidden Mode it names the existing local-merge handover. The evidence step records whether historical target proof exists.
- Gitea qualifies on the existing `pr-merge` body. Released Gitea leaves the merge fields untagged, and Gitea `main` still accepts the old keys. The evidence step and a post-merge subject check confirm that the title binds. A head guard requires Forgejo, or Gitea API 1.16 or later, as identified by a strict version parser.
- A live evidence step comes before any route code, run on the maintainer's Forgejo and on a disposable Gitea, each in a disposable repository. On Forgejo the agent uses the maintainer's existing `gt` login. A procedure limits it to the disposable repository and a fixed list of operations. A maintainer checkpoint follows.
- **New persisted state:** schema-2 attempt records for Forgejo/Gitea in the shared attempt store. GitHub records stay in schema 1.
- **New forge reads:** an authenticated version read in Phase 0 and in the precheck, plus a read-only fetch of the target in Phase 0.
- **Hidden Mode:** Forgejo/Gitea pending deltas now stop with `hidden-deltas-unqualified-provider` instead of `unsupported-provider`. Hidden squash reconciliation stays GitHub-only.
- **Visible on GitHub too:** with `merge` or `rebase` and System-State present, a run now reports before the completion question, rather than handing back at condition 13.
- Phase 0 calls a read-only eligibility operation. When it reports `unsupported` with System-State at the target, the gate says why, runs as report, and names a manual merge or the setting that would qualify. Without System-State, nothing changes.
- No outcome sends a second merge request, falls back to another merge or reverts automatically. Re-entry resumes verification from the stored attempt.

**Affected requirement IDs**: None. No capability spec covers merge routes. Tests use fixture requirement IDs.

**Non-goals**:

- Qualifying PRs with deltas on Forgejo or Gitea (tier 2)
- Merge and rebase methods with System-State present
- GitHub Enterprise
- Manual-merge replay proof for Forgejo and Gitea
- Early Phase 0 detection of affected PRs
- Merge queues and automatic reverts

**Risks**: The server version is only a precondition for the head guard. A wrongly merged head is caught afterwards and reported, not prevented. A divergent server-side squash tree would leave every result unverified; the evidence step checks this. The target can advance between the final check and the merge. Verification against the actual parent reports it.

## Amendment after the evidence step (2026-12-25, apply run)

This section supersedes every conflicting statement below; the rest of the plan stays in force.

- **Supported forges.** [ADR `supported-forges`](../../adr/supported-forges.md) (merged into this branch from `develop` at `d4043bb4`) makes GitHub and Gitea the first-class forges and drops Forgejo. Read "Forgejo/Gitea" below as Gitea, served by the tracker provider identifier `forgejo`, which names the Gitea adapter. The adapter keeps the planned file name `requirement-deltas-forge-squash-forgejo-core.mjs`. No design, test or fixture is added for Forgejo-specific behaviour.
- **Version parser.** Only a plain semver at 1.16 or later qualifies, as Gitea. Every other string, including Forgejo's `<semver>+gitea-<semver>`, is refused with `provider-unsupported`. The observed server reports `28.1.0`. Schema-2 records store the tracker provider `forgejo`.
- **Evidence (one Gitea server, the maintainer's own, version 28.1.0, SHA-1, protocol v2).** Answers:
  - (a) Holds: a stale `head_commit_id` returns 409 `head out of date`, and the PR stays open and unmerged. The existing `pr-merge` body (`Do`, `head_commit_id`, `MergeTitleField`, `MergeMessageField`) binds; no flavor-specific body is needed.
  - (b) Success is HTTP 200 with an empty body; `merge_commit_sha` comes only from the PR reread. Refusals: 409 stale head, 405 conflict (`Please try again later`), 405 work-in-progress title, and **404 for a closed PR**. Schema-2 refusal validation must accept 404. A `PATCH` of the base of a merged PR answers 201 with a body but leaves the base unchanged.
  - (c) Partial: a merged PR's base cannot be changed, but the `merge_pull` timeline event carries neither commit nor ref, so no server record binds the merge commit to the target at merge time. By maintainer decision there is no tier-2 follow-up; the ADR records the missing historical target proof.
  - (d) Holds: in the fast, three-way-after-target-advance and merge-right-after-push cases the result has one parent, its tree equals the local `merge-tree` rebuild, the subject equals `MergeTitleField`, the body equals `MergeMessageField`, and no trailers are added. Author and committer are the merging account. `git fetch origin <oid>` works for head, parent and result. A push after the merge moves the reread `head.sha`; `merge_commit_sha` stays.
  - (e) Not distinguishable: right after a push, two of six immediate reads returned `mergeable: false` before `true`, identical to a real conflict. The one bounded reread of Approach step 5 is required, not conditional. A work-in-progress title reads as `draft: true`.
- **Fixtures.** The sanitized responses become `test/fixtures/gitea-squash-evidence.json` and `test/fixtures/gitea-squash-commits.json`. The maintainer approved them at the step-2 checkpoint.
- **Acceptance.** All live acceptance runs on the maintainer's own Gitea; the separate Forgejo and disposable-Gitea runs are dropped.
- **Planning baseline.** `develop` moved to `d4043bb4` (guides and ADR for supported forges, no code change); it is merged into this branch, not rebased.

## Requirement

Issue #1081 is open, with the label `bug`. On Forgejo/Gitea, `merge-gate` cannot merge any pull request once the target has a `docs/system/` layer. That includes PRs without requirement deltas that do not touch the layer.

- **Cause.** The "Forge merge gate" rule in `src/shared/requirement-deltas.md` lets the existing forge route merge only with both `affected: false` and `forgeSystemState: absent`. When the state is `present`, condition 13 hands back with `unqualified-merge-route`. That happens after the completion question and the whole gate has run.
- **Background.** #1050, the fix for #1046, added "Qualified GitHub squash". The contract and `src/scripts/requirement-deltas-forge-squash-core.mjs` limit it to `github.com`. Every project on structure 2.0 has the layer, so on these forges every run ends in a manual merge.

**Goal:** extend the qualified squash route to Forgejo and Gitea for PRs without deltas, and detect an ineligible route in Phase 0. The clarifications chose "tiered by evidence", tier 2 moved to a follow-up, Gitea qualified too, and live evidence and acceptance on the maintainer's own Forgejo.

**Why Bugfix:** the shipped gate cannot complete its supported delivery path on a supported forge. The fix extends existing guard machinery and adds no new user capability.

**Planning baseline:** a clean checkout at `9033f5208af9b6215c1c29b92acb194ab56918ca` (`origin/develop`) on 25 December 2026. If `develop` has moved, re-check the gate, the forge squash core, the attempt store and the Forgejo adapter before editing.

## Outcome checkpoint

**Primary source:** [Issue #1081](https://github.com/sebastian-software/effective-flow/issues/1081). It follows #1046 and #1050 (the GitHub fix) and #340 (the Forgejo status read and merge).
**Original outcome:** On Forgejo/Gitea with System-State present, `merge-gate` merges an unaffected PR that meets every other condition and verifies it afterwards. PRs with approved deltas either use the same route or get a clear message naming the supported path.
**Last evaluated attempt:** None. The observed run (2.0.1, `gt` 2.1.0) stopped at condition 13 with `unqualified-merge-route`. A direct squash pinned to the same head then succeeded.
**No-progress count:** 0
**Cumulative approach:** From #1050, reuse the qualified squash precheck, the guarded attempt store, the verifier and `merge-check`. From #340, reuse the Forgejo merge call with `head_commit_id`, the post-merge PR reread and the HTTP refusal mapping.
**Continuation decision:** Not applicable (fresh baseline).

## Architecture decisions

- **One provider-neutral route, with adapters in their own modules.**
  - **Core.** `requirement-deltas-forge-squash-core.mjs` keeps qualification, the attempt claim, verification and eligibility.
  - **Adapters.** `requirement-deltas-forge-squash-github-core.mjs` covers GitHub. `requirement-deltas-forge-squash-forgejo-core.mjs` covers Forgejo and Gitea, with flavor-specific version rules. Each supplies:
    - PR read and identity
    - the pre-merge policy predicate
    - the merge request with its acknowledgement and refusal classes
    - the merged-result reread
    - historical target evidence, where it exists
  - **GitHub keeps its current behaviour,** including `mergeable_state`, the `MergedEvent` GraphQL read and its refusal classification.
  - **Registration.** Both new modules go into `RUNTIME_SCRIPT_FILES`. They are documented in `build-system.md` like the existing forge cores, not in AGENTS.md.
  - **Rationale:** AGENTS.md says "state a contract once". This guard logic is security-relevant and must not diverge.
- **The Forgejo/Gitea adapter reuses the owning transport.** The adapter calls the existing code rather than copying it, importing each piece from its owning core (ADR `mechanics-helpers-import-owning-cores`):
  - the `gt api` invocation
  - the PR status read
  - the `pr-merge` body
  - `forgeFlavor`
  - the refusal mapping (`definitiveHttpRefusal`, `gtApiSuccess` in `remote-tracker-core.mjs`)

  It adds no second HTTP client and no second mapping. The Forgejo merge-response classification now sits inline in the executor's `pr-merge` branch (`remote-tracker-core.mjs` around 12507–12560): 409 is a stale head, 5xx is possibly applied, and other 4xx or a 2xx carrying a body are refused. It is extracted into one exported function, which the executor and the adapter both call. Its outcomes are adopted unchanged, including a 2xx carrying a body as a definitive refusal. Store refusal validation is scoped per provider:
  - GitHub keeps `403/405/409/422`, with a rate-limit 403 treated as ambiguous.
  - Schema 2 accepts exactly what the shared function classifies as refused.

- **One merge body for both flavors.** Forgejo's `MergePullRequestForm` leaves `Do`, `MergeTitleField` and `MergeMessageField` untagged, so their wire keys are the Go names (`remote-tracker-forgejo-core.mjs` around 552–572). Gitea is the same:
  - Released Gitea up to `release/v1.25` leaves the same fields untagged (`services/forms/repo_form.go`).
  - Gitea `main` tags them but keeps a custom `UnmarshalJSON` that still accepts `Do`, `MergeTitleField`, `MergeMessageField` and `MergeCommitID`.

  The existing `pr-merge` body therefore stays byte-identical and serves both flavors. Correct the in-repo comment that says upstream Gitea tags every field. A flavor-specific body is added only if the evidence step finds a qualified Gitea version that rejects the old keys. In that case Gitea qualification is limited to the versions the evidence proved. The post-merge subject check makes any drift visible as a mismatch.

- **The head guard is a precondition, and a wrong head is detected afterwards.** `head_commit_id` cannot be probed (`remote-tracker-shared-core.mjs` around 881). Gitea `release/v1.16` already tags `HeadCommitID`. Qualification reads the version through a new authenticated `gt api` version read (`{version}`) and applies a strict parser. This is not the diagnostic-only `forgeFlavor`, which classifies any string without `+gitea-` as Gitea. The parser accepts two forms:
  - Forgejo: `<semver>+gitea-<semver>`. Every release honours the guard.
  - Gitea: a plain semver at 1.16 or later.

  Anything else gives `provider-unsupported`. A readable Gitea version below 1.16 gives `head-guard-unproven`. In the precheck, a failed version read blocks the route as `version-unreadable`, failing closed. If a server still ignores the guard, the tree rebuild catches the wrong head. The outcome is a mismatch or unverified, never prevented and never success.

- **Evidence for a no-delta squash with System-State present.** No historical target event is needed. A verified verdict requires all of the following:
  - The merged PR reread shows the same PR `id`, number and base repository `id`, plus `merged: true`.
  - The reread's `base.ref` equals the claimed target, and its `head.ref` equals the claimed branch. If either differs, the verdict is `unverified`.
  - `merge_commit_sha` is a fetchable 40-hex commit with exactly one parent, and the recorded base is an ancestor of that parent.
  - The result is reachable from the fresh tip of the claimed target.
  - The tree rebuilt from that parent plus the claimed head equals the result tree. This proves both which head was merged and the squash method.
  - The result subject equals the checked title.
  - `merge-check` from parent to result reports no plan delta and `affected: false`.

  A reread `head.sha` that differs from the claim is not a mismatch on its own: a push after a correct merge moves it. It counts only alongside a failed rebuild. An ambiguous merge answer can reach `verified` only through this complete evidence. A result outside the claimed target's history is never verified.

- **Attempt store compatibility.**
  - **GitHub.** Records stay exactly in schema 1, with `historical` target evidence implied.
  - **Forgejo and Gitea.** Records use a new schema 2, which adds:
    - `provider: forgejo | gitea`
    - PR `id` and base repository `id`
    - an `acknowledged` response whose `resultOid` may be `null`; the terminal verdict then carries the result from the reread
    - `targetEvidence: reachability`, with `actualTarget: null`
    - refusal records carrying the class from the shared merge-response classification

    Schema-2 terminal rules:
    - `verified` and `mismatch` are valid with `actualTarget: null` and reachability evidence; `verified` only with an empty plan list.
    - A terminal verdict may follow an acknowledged response, whose `resultOid` may be `null`, or no response at all after an ambiguous answer. Either way the verdict's `resultOid` comes from the reread.
    - A terminal verdict never follows a refused response.

  - **Verification.** It dispatches on the stored provider and reports `provider-mismatch` when the current origin resolves differently.
- **Hidden Mode is blocked before the hidden squash path.** Without the `github.com` gate, a Forgejo/Gitea repository in hidden layout would reach `authorizeHiddenSquash` and `qualifyHiddenSquash` (`requirement-deltas-forge-squash-core.mjs` around 676, `requirement-deltas-hidden-core.mjs` around 1931–1979). The provider dispatch blocks that case first, with `hidden-deltas-unqualified-provider` and today's hand-back.
- **The delivery and issue-state consumers stay unchanged.** `requireSquashReplay`, the refusal check and `historicalMerge` in `requirement-deltas-delivery-core.mjs` remain GitHub-only, and so does `readSquashAttempts` in `issue-state-sync-session-core.mjs`. This is correct because a Forgejo/Gitea attempt never carries plans. Tier 2 must revisit them.
- **Provider identity comes from the tracker's own resolution.** The route resolves provider, origin and `gt` login through the same repository resolution that `probe` and `repository-resolve` use (`classifyOrigin`, `gtHostArgs` and `normalizeProvider` in the remote-tracker cores). These are imported from their owning cores, and the route never guesses from "answers `gt api`". Details:
  - GitHub stays limited to `host === 'github.com'`. GitHub Enterprise classifies as `github` and stays `provider-unsupported`.
  - The tracker's `forgejo` provider covers Forgejo and Gitea. The strict version parser then sets the flavor.
  - The store key stays origin `host/slug`.
  - `provider-mismatch` compares the tracker provider, not the version-derived flavor, so a Gitea-to-Forgejo migration does not leave an attempt unverifiable.
- **A read-only eligibility operation drives Phase 0.** `forge-squash-eligibility` (`{cwd, tool, number}`) reads the provider, flavor and version, `delivery.mergeMethod`, the origin form and System-State presence at a freshly fetched target tip. Outcomes:
  - `not-needed` when System-State is absent; the existing route is unchanged for every provider and merge method.
  - `qualified`.
  - `unsupported`, with one of these reasons: `provider-unsupported`, `merge-method-unsupported`, `head-guard-unproven`, `origin-unsupported` (for example a Forgejo served under a sub-path, which the store key cannot represent), or `object-format-unsupported`.
  - A failed call for a failed version read, a failed fetch or System-State `unproven`.

  The operation computes no deltas, writes no attempt or state file and claims nothing. Condition 13 and `forge-squash-precheck` stay authoritative and fail closed.

## Affected files

| File                                                                                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/requirement-deltas-forge-squash-core.mjs`                               | Keep the provider-neutral qualification, claim, verification and evidence list. Add `forge-squash-eligibility`. Remove the `github.com` gate (lines 524–538) in favour of provider dispatch.                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/requirement-deltas-forge-squash-github-core.mjs` (new)                  | GitHub adapter, moved out unchanged: `forgeClient`, `OBSERVE_MERGED`, the `mergeable_state` predicate and the refusal classes.                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/scripts/requirement-deltas-forge-squash-forgejo-core.mjs` (new)                 | Forgejo/Gitea adapter. Uses the owning transport, policy predicate, version precondition and merged-result reread.                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `src/scripts/requirement-deltas-forge-attempt-core.mjs`                              | Add schema 2 for Forgejo/Gitea records, with target evidence and per-provider refusal validation. Leave schema 1 untouched.                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/scripts/requirement-deltas.mjs`                                                 | Register and document `forge-squash-eligibility`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/scripts/remote-tracker-core.mjs`, `src/scripts/remote-tracker-forgejo-core.mjs` | Extract the Forgejo merge-response classification into one exported function used by the executor and the adapter. Export the `gt api` PR read and merge plan. Add the authenticated version read and the strict version parser. Correct the Gitea-tagging comment. The `pr-merge` body and the executor behaviour stay unchanged.                                                                                                                                                                                                                    |
| `build.mjs`                                                                          | Add both new modules to `RUNTIME_SCRIPT_FILES`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/shared/requirement-deltas.md`                                                   | Rename "Qualified GitHub squash" to "Qualified forge squash" and add provider and flavor eligibility, the no-delta scope and target-evidence kinds. Replace "Gitea/Forgejo … keep their existing routes". Add a condition-13 hand-back for affected PRs ("no verified route yet", manual forge merge unverified, tier-2 follow-up, Hidden Mode local-merge handover). Make the other GitHub-squash mentions at lines 160, 242 and 320 provider-correct. The statement at line 242 that the qualified route merges pending deltas stays GitHub-scoped. |
| `src/tools/merge-gate.md`                                                            | In Phase 0, change step 1 from "verified GitHub.com repository" to eligible providers. Keep the Hidden delivery reconciliation sentence that follows (lines 194–198) GitHub-only. Make the lazy-include trigger at line 185 provider-neutral. Add an eligibility check between step 2 and the step 3 question. Phrase it like the existing degrade bullet "Without `pullRequestMerge` … degrades to `report`", and add the exception to "a configured `merge` … used unchanged". Update `contextBudget`.                                              |
| `src/shared/merge-gate-delegated-run.md`                                             | Use the provider-neutral route name and lazy-include triggers at about lines 943, 946–951, 1157, 1510–1513, 1570, 1595, 1598 and 1741. The hand-back uses the "no verified route" wording.                                                                                                                                                                                                                                                                                                                                                            |
| `src/shared/merge-gate-draft-ready.md`, `src/shared/cleanup-issue-state.md`          | Align the route wording: "guarded GitHub squash" in cleanup-issue-state (line 23), and draft-ready lines 13, 49 and 69.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/adr/merging-requirement-deltas-in-the-delivery-branch.md`                      | Record the no-delta route for Forgejo/Gitea, the head-guard and flavor rules and the evidence-step answers, sanitized. Update the review trigger.                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/user-guide/tools-deliver.md`                                                   | Lines 684–690: the Forgejo/Gitea route, its no-delta scope, the hand-back and the Phase 0 notice.                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/architecture.md`       | Module descriptions, around build-system line 1795 and architecture line 991.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `test/` (forge squash core, adapters, attempt store, `remote-tracker` `pr-merge`)    | Fake-`gt` and Git-fixture cases (see Validation plan).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/workflow-contracts.test.mjs`                                                   | Update the route assertions (around lines 360–420) and the pinned "configured `merge`" sentence (around line 30910). Add the invariants listed under Acceptance criteria.                                                                                                                                                                                                                                                                                                                                                                             |
| `test/execution-profile-contract.test.mjs`                                           | Add both new modules to the pinned list of shipped runtime scripts (around lines 244–247).                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `test/fixtures/…` (new)                                                              | Sanitized Forgejo and Gitea API responses from the evidence step.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Implementation details

### Approach

1. **Evidence step, live and maintainer-assisted, before any route code.** Done on one Gitea server; see the amendment. The maintainer provides two disposable repositories, one on their own Forgejo and one on a disposable Gitea instance. Credential and procedure, as clarified ("Existing login"):
   - On Forgejo, the agent uses the maintainer's existing `gt` login.
   - Every call names the disposable repository explicitly. The allowed operations are reads, creating branches and PRs, pushing to its branches, merging and retargeting its PRs, and reading its timeline. Settings, users, tokens and other repositories are never touched.
   - For the disposable Gitea, the maintainer adds a `gt` login and removes it, together with the instance, afterwards.

   Record sanitized `gt api` responses on each server:
   - **Version.** The version endpoint.
   - **PR state.** The PR read before and after a squash merge: `merged`, `merge_commit_sha`, `merge_base`, `base.ref`, `base.sha`, `head.sha`, `mergeable`, `draft`, PR `id` and base repository `id`. Read `mergeable` right after a push, and `head.sha` after a push that follows the merge.
   - **Merge endpoint.** The success answer, plus the refusals for a stale `head_commit_id`, a conflict, a closed PR and a policy block.
   - **Merged squash commit.** In both a fast and a three-way case, where the target advanced first: its parents, subject, body and trailers, and whether its tree equals the local `merge-tree` rebuild.
   - **Gitea only.** Whether the existing body's `Do` and `MergeTitleField` keys bind on this version.
   - **Object fetch.** Whether `git fetch origin <oid>` of head, parent and result works over the configured origin transport. This depends on protocol v2 or `uploadpack.allowReachableSHA1InWant`.
   - **History.** The issue timeline of the merged PR, and an attempt to change the base of a merged PR.

   Answer these per server in writing:
   - (a) Do flavor and version prove the head guard?
   - (b) Does the owning refusal mapping match the observed codes?
   - (c) Does a server record bind the merge commit to the target ref at merge time, and is the base of a merged PR immutable? This is for the follow-up only.
   - (d) Does the server's squash tree equal the local rebuild, does the checked subject bind, and can the verifier fetch the objects by ID?
   - (e) Can a "checking" mergeability state be told apart from "not mergeable"?

2. **Maintainer checkpoint.** Done: fixtures and answers approved, no tier-2 follow-up. Stop after step 1. Present the sanitized fixtures, checked against the scrub list below, and the answers per server. Continue only after the maintainer confirms. If (a) or (d) fails for a server, that server cannot qualify. For it, the deliverable shrinks to the Phase 0 notice, the condition-13 hand-back and the ADR record. Report the reduced scope instead of weakening the guard. If (c) holds, propose a follow-up issue for tier 2 (`effective-flow capture`) with the recorded evidence.
3. **Adapter seam.** Move the GitHub specifics into the GitHub adapter. GitHub tests pass unchanged.
4. **Shared merge-response classification.** Extract it from the executor into one exported function. Executor tests pass unchanged. The `pr-merge` body stays byte-identical, asserted by a test. Add a flavor-specific Gitea body only if (d) shows a qualified Gitea version rejecting the old keys, and then limit qualification as stated under Architecture decisions.
5. **Forgejo/Gitea adapter.**
   - **Policy predicate.** Requires `mergeable: true` and no draft, judged by the `draft` field or the WIP title prefix the Forgejo adapter already recognizes. If (e) shows a `false` can be transient, the adapter does one reread inside the helper after a fixed delay below the helper timeout, tested with an injected clock. A second `false` blocks as `forge-policy`.
   - **Merge.** Reuses the `pr-merge` body with `Do: squash`, `head_commit_id` and `MergeTitleField`.
   - **Acknowledgement and refusals.** Classified by the shared function. The result comes from the PR reread.
6. **Qualification and verification.**
   - Identify the provider, flavor and version, and require `delivery.mergeMethod: squash` and the head-guard precondition.
   - Allow the no-delta branch for all providers. Today it sits at line 581: `!hasPlans && forgeSystemState === 'present'`.
   - For Forgejo/Gitea, the affected branch returns `blocked('affected-deltas-unqualified-provider')`. A hidden layout is blocked earlier, with `hidden-deltas-unqualified-provider`, before `authorizeHiddenSquash`.
   - Verification applies the evidence list from Architecture decisions and records `targetEvidence`.
7. **Attempt store.** Apply schema 2 and per-provider refusal validation. Verification dispatches on the stored provider and reports `provider-mismatch`.
8. **`forge-squash-eligibility`.** Implement it with the outcomes from Architecture decisions, including explicit object-format detection and the origin-form check.
9. **Contract `requirement-deltas.md`.**
   - Rename the section, and describe provider and flavor eligibility, the no-delta scope for Forgejo/Gitea and the target-evidence kinds.
   - Keep every existing guard sentence, but make it provider-neutral: the atomic attempt, no duplicate request, and the unverified outcomes.
   - The hand-back for an affected PR on Forgejo/Gitea says that this forge has no verified merge route for approved requirement deltas yet. It says that a manual merge on the forge stays unverified and names the tier-2 follow-up. In Hidden Mode it names the existing local-merge handover (`pending-record`, `pending-merge`).
   - The route for `forgeSystemState: absent` stays unchanged.
10. **`merge-gate.md` Phase 0.** After step 2, and before step 3 when completion would be `merge` or `ask`, call `forge-squash-eligibility`.
    - **On `unsupported`:** report one line with the reason. Name the manual merge, and for `merge-method-unsupported` also `delivery.mergeMethod: squash` as the setting that would qualify. Then resolve the run as `report` without posing the completion question, and name route eligibility as the mode source; this also covers a configured `merge`. Non-interactive and relayed runs report it in their result.
    - **On `not-needed`, `qualified` or a failed call:** nothing changes, and condition 13 decides.
    - **Lazy-include triggers.** Make the trigger at line 185 provider-neutral.
11. **Delegated run, draft-ready and cleanup wording.** Use provider-neutral route names and lazy-include triggers at the listed sites. The condition-13 hand-back uses the "no verified route" wording.
12. **Docs and ADR.** Update them as listed. The ADR and the fixtures follow the scrub list.
13. **Tests and checks.** Follow the Validation plan. Record the merge-gate eval evidence debt per `docs/adr/pragmatic-test-release-policy.md`.

**Scrub list:** apply it to fixtures and the ADR. Replace the following with fixed placeholders (`forge.example`, `owner`, `user`, `user@example.invalid`, `REDACTED`):

- host names
- the URL fields `html_url`, `url`, `clone_url`, `ssh_url`, `original_url`, `avatar_url`, `diff_url` and `patch_url`
- `login`, `full_name`, `email` and `username` on every user and owner object
- repository identity, which becomes the placeholder slug `owner/repo`: `full_name`, `name` and `label` on `base`, `head` and repository objects
- commit author and committer names and emails
- message trailers such as `Reviewed-on:`, co-author trailers and sign-off trailers
- free text in timeline and comment bodies
- `Set-Cookie`, `Authorization` and token headers

### Edge cases

- **Unrelated target advance between precheck and merge:** the squash lands on a newer parent. Verification rebuilds the tree from the actual parent plus the claimed head and checks parent → result. A clean result is `verified`.
- **A target advance that adds requirement changes:** a requirement change on the target after the precheck appears in neither the PR range nor parent → result, so it does not block a no-delta squash. The squash result must still introduce no delta. A result that does is reported as a mismatch with the requirement IDs. Nothing is reverted.
- **Server ignores `head_commit_id`:** a flavor or version without a proven guard is refused up front. If another head is merged anyway, the tree rebuild fails, and the outcome is a mismatch or unverified.
- **Head branch pushed after a correct merge:** the reread `head.sha` differs, but the tree rebuild from the claimed head matches, so the result is `verified`.
- **Subject dropped by the server:** the result subject differs from the checked title, so the outcome is a mismatch reported with both subjects.
- **PR retargeted before the merge lands:** the reread `base.ref` differs from the claim, so the outcome is `unverified`.
- **Lost acknowledgement or interrupted run:** the stored claim blocks a second request. On re-entry, `forge-squash-verify` rereads the PR. If it is merged, the full evidence applies. After an authoritative refusal on an open, unmerged PR, a later run may qualify again.
- **`merge_commit_sha` missing, or the result not fetchable after the merge:** `unverified`, reported with the missing proof. No closeout and no issue mirroring.
- **`forgeSystemState: absent`:** eligibility returns `not-needed`, and the existing route merges as today with any merge method.
- **Merge or rebase method on any provider with System-State present:** Phase 0 reports `merge-method-unsupported` and names `delivery.mergeMethod: squash`.
- **Eligibility call fails in Phase 0** (version read, fetch, or `unproven` System-State): no early verdict. Condition 13 decides.
- **A PR that introduces `docs/system/` on a target without it:** eligibility returns `not-needed`, and condition 13 hands back as today.
- **Schema-1 GitHub attempt written by 2.0.1:** stays valid, with `historical` evidence implied.

## Acceptance criteria

- [ ] The ADR records the evidence-step answers (a)–(e) for the Gitea server: version, the head-guard rule, the confirmed refusal mapping, the squash-tree and subject result, and an explicit yes or no on historical target proof. Sanitized fixtures sit under `test/fixtures/`. A test checks the fixtures and the ADR positively: scrubbed fields hold only the fixed placeholders, every URL-like or email-like string matches only `forge.example` or `example.invalid`, and every repository slug is the placeholder `owner/repo`. The test never lists real values.
- [ ] A fake-`gt` unit test against the Gitea fixtures shows that an unaffected PR with System-State present goes through `forge-squash-precheck` `qualified` and `forge-squash-merge`. The merge sends exactly one request with `head_commit_id` and `MergeTitleField`. The store accepts an acknowledged response without `resultOid`. `forge-squash-verify` returns `verified` with `targetEvidence: reachability`.
- [ ] A unit test asserts that the `pr-merge` body is byte-identical to today's. The existing executor merge tests pass unchanged on the extracted classification, including a 2xx with a body classified as refused.
- [ ] A unit test shows that an unrelated target advance between precheck and merge still verifies against the actual parent.
- [ ] Unit tests show `unverified` or a mismatch, never `verified`, for each of these:
  - a missing `merge_commit_sha`
  - a result unreachable from the target
  - a result with two parents
  - a failed tree rebuild
  - a result subject different from the checked title
  - a reread `base.ref` or `head.ref` different from the claim
  - a result that introduces a requirement delta
- [ ] A unit test shows that a reread `head.sha` that moved after a correct merge still verifies through the tree rebuild.
- [ ] A unit test shows that re-entry after an ambiguous merge answer runs only verification and sends no second merge request. The schema-2 store accepts the resulting verdict without a response record.
- [ ] A unit test shows that a Forgejo/Gitea repository in hidden layout with pending deltas is blocked with `hidden-deltas-unqualified-provider` before `authorizeHiddenSquash` runs.
- [ ] Unit tests show that a Forgejo/Gitea PR that is not mergeable, or is a draft (by field or WIP prefix), is blocked by the policy predicate before any request.
- [ ] A Forgejo/Gitea PR with approved deltas is blocked with `affected-deltas-unqualified-provider` before any request. The contract hand-back says that no verified route exists yet. It states that a manual forge merge stays unverified, names the tier-2 follow-up, and in Hidden Mode names the local-merge handover.
- [ ] The strict version parser accepts a plain semver at 1.16 or later (for example `28.1.0`) as Gitea. A Gitea version below 1.16 is refused with `head-guard-unproven` before any request. Any other string, including a Forgejo `<semver>+gitea-<semver>`, is refused with `provider-unsupported`. In the precheck, a failed version read blocks with `version-unreadable`.
- [ ] A fixture test classifies the recorded Gitea refusals as refused and accepts each in a schema-2 record: 409 stale head, 405 conflict, 405 work-in-progress and 404 closed PR.
- [ ] A fixture test shows that a schema-1 GitHub attempt record from 2.0.1 stays valid and verifies. A stored attempt whose provider differs from the current origin reports `provider-mismatch`. GitHub refusal classification is unchanged, and all existing GitHub forge-squash tests pass unchanged.
- [ ] `forge-squash-eligibility` returns:
  - `not-needed` for a target without System-State, for every provider and merge method
  - `qualified` for squash on GitHub and on Gitea 1.16 or later, with System-State present
  - `unsupported` with the documented reason for an unidentified provider, an old Gitea, a non-squash method (on GitHub and on Gitea), a Forgejo version string, a sub-path origin and a SHA-256 repository
  - a failed call for a failed version read and for `unproven` System-State

  Tests assert that the operation writes no attempt or state file.

- [ ] `test/workflow-contracts.test.mjs` asserts:
  - On `unsupported`, `merge-gate.md` resolves `report` before the step 3 question, poses no completion question and names a manual merge.
  - No lazy-include trigger for `requirement-deltas` is limited to GitHub.
  - The renamed route section carries Forgejo/Gitea no-delta eligibility.
  - No route delivers affected deltas without historical target proof.
- [ ] The CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- [ ] Post-merge (maintainer): On the maintainer's own Gitea, with `docs/system/` present, `merge-gate` with completion `Merge` squash-merges an unaffected PR that meets every other condition. It reports the merge verified, with the checked title as the commit subject.
- [ ] Post-merge (maintainer): On the maintainer's Gitea, a run with `delivery.mergeMethod: merge` reports the unsupported route before any completion question. It names the manual merge and `delivery.mergeMethod: squash`.

## Validation plan

- **Evidence step:** sanitized `gt api` transcripts from the maintainer's Forgejo and the disposable Gitea. The maintainer reviews them against the scrub list at the step-2 checkpoint, before they become fixtures.
- **Targeted rounds:** unit tests for the forge squash core, both adapters, eligibility, the attempt store and `remote-tracker` `pr-merge`. Run the contract files with `pnpm test:workflow-contracts <changed paths>`. Exit status 3 with "no mapped tests" is not a failure.
- **Full-suite point:** run `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` through `t3-project`, per the host runtime instructions. `node build.mjs` reports the new `merge-gate.md` line count for `contextBudget` and checks that `RUNTIME_SCRIPT_FILES` ships both new modules.
- **Eval evidence:** `pnpm eval merge-gate verify` (read-only) reports the evidence debt from editing `merge-gate.md`, `merge-gate-delegated-run.md` and `requirement-deltas.md`. Record new evidence per the suite README and the pragmatic test and release policy. The debt does not block this plan.
- **Live acceptance:** a manual run on the maintainer's Forgejo and on the disposable Gitea after merge, covering the three post-merge criteria.

## Assumptions and open points

- Assumption: the maintainer provides a disposable repository on their own Forgejo and a disposable Gitea instance. The Gitea can be a local container the maintainer starts or a server they provide. On Forgejo the agent uses the maintainer's existing `gt` login, limited by the procedure in Approach step 1 (clarified: "My own Forgejo", "Existing login"). The login reaches the whole account. Only the procedure limits it, which the maintainer accepted.
- Assumption: every Forgejo release honours `head_commit_id`, because Forgejo forked from Gitea 1.18 or later. Gitea honours it from API 1.16 on. The evidence step confirms the flavor and version reads on each server.
- Assumption: the merge endpoints answer success without a commit SHA, and the result comes from the PR reread. The evidence step confirms this.
- Assumption: older installed skills are not disturbed by schema-2 records. In 2.0.1 the provider gates (`executeForgeSquash`, `readSquashAttempts`) stop non-GitHub origins before any store read, and `list()` reads only records under its own repository key. A test asserts that schema-2 records in the shared store directory leave a schema-1 GitHub `list()` for another repository unaffected.
- Assumption: Hidden Mode no-delta delivery needs no change. With private System-State the tracked range is absent, so the existing route applies. Hidden pending deltas on Forgejo/Gitea keep today's hand-back through the explicit `hidden-deltas-unqualified-provider` block.
- Deliberately deferred: tier 2 for Forgejo/Gitea, that is, PRs with approved deltas plus the delivery and issue-state consumers. Re-entry: after the evidence step, if (c) holds, capture a follow-up issue with the recorded evidence (`effective-flow capture`). Otherwise the ADR records the missing proof.
- Deliberately deferred: manual-merge replay proof for Forgejo/Gitea (`merge-target-unverified`) stays unchanged and belongs to the same tier-2 follow-up.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

This is the deep interactive plan review. Every finding is incorporated, two of them by maintainer decision. Nothing Critical remains.

### Findings

- **Error cases / Scope, Important (decided):** The hand-back named `effective-flow deliver` as the supported path, but `deliver` cannot take over an open PR in standard mode. The message now says that no verified route exists yet. It states that a manual forge merge stays unverified, names the tier-2 follow-up, and in Hidden Mode names the existing local-merge handover.
- **Architecture, Important:** Where provider identity and the `gt` login come from was unspecified. Both now come from the tracker's own repository resolution. `provider-mismatch` compares the tracker provider.
- **Security, Important (decided):** The evidence-step credential was unspecified. It is now the maintainer's existing `gt` login, limited by an explicit procedure to the disposable repository and a fixed list of operations. The account-wide reach is recorded as accepted.
- **Scope, Important:** The approval view did not cover four changes, which are now listed: the schema-2 records, the new version read and Phase 0 fetch, the changed Hidden Mode reason code, and the GitHub change for non-squash methods.
- **Testability, Note:** Evidence question (d) now also covers fetching objects by ID over the origin transport.
- **Data protection, Note:** The scrub list now covers repository identity fields, and the scrub test requires placeholder slugs.
- **Maintainability, Note:** The missing `requirement-deltas.md` sites (160, 242, 320) are added. Hidden delivery reconciliation in Phase 0 stays GitHub-only. The `mergeable` reread is placed inside the adapter with an injected clock. The compatibility assumption is restated as a testable store-listing check.

### Review history (2026-12-25, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         1 |    1 |
| Error cases     |        0 |         3 |    4 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         1 |    4 |

The table counts the internal review and its full re-review after the batch decisions. Every finding has been incorporated. The re-review found nothing Critical.

#### Findings

- **Error cases, Important:** A reread `head.sha` can move after a correct merge. It is no longer a mismatch on its own; the tree rebuild proves which head was merged.
- **Testability, Important:** The evidence step now confirms that the server's squash tree equals the local rebuild, and that the subject binds. This is question (d).
- **Error cases, Important:** The hand-back for affected PRs named a manual merge plus replay, which Forgejo cannot verify. It now names only local delivery, and states that a manual forge merge stays unverified.
- **Testability, Important:** The lazy-include triggers that load the route contract were GitHub-only and missing from the inventory. They are now listed, with a contract assertion.
- **Scope, Important:** Tier 2 was bundled conditionally. It moved to a follow-up by maintainer decision, with the evidence recorded in the ADR.
- **Architecture, Important:** Released Gitea leaves the merge fields untagged, and Gitea `main` keeps a compatibility shim. The planned flavor-specific body would have dropped the subject, so the existing body is kept for both flavors and confirmed by evidence.
- **Error cases, Important:** Removing the `github.com` gate would have let hidden Forgejo/Gitea deliveries reach the hidden squash path. An explicit `hidden-deltas-unqualified-provider` block now comes first.
- **Maintainability, Important:** The Forgejo merge-response classification is inline in the executor. It is extracted into one shared function, and the owner's 2xx-with-body rule is adopted unchanged.
- **Data protection, Important:** The scrub test is now positive and never lists real values. The scrub list gains commit identities, trailers and free text.
- **Notes, incorporated:**
  - Refusal codes are scoped per provider, and GitHub is unchanged.
  - GitHub records stay in schema 1, and schema-2 terminal rules are stated.
  - The reread checks `base.ref` and `head.ref`.
  - A failed Phase 0 version read, or `unproven` System-State, counts as a failed call.
  - A transient `mergeable` gets one bounded reread.
  - The intent is narrowed, the module split is decided, and the AGENTS.md entry is dropped.
  - Sub-path origins get `origin-unsupported`, and the merge-method notice names the setting.
  - A strict version parser replaces the diagnostic `forgeFlavor`.
  - The execution-profile test entry is corrected.

## Open points

- No open points.
