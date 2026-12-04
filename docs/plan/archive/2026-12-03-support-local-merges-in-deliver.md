# Support local merges in deliver

**Plan status:** Implemented
**Source:** approved planning comment on issue #914 (effective-flow plan-issue)
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #914

## Requirement

`effective-flow deliver` gains a local completion path. Today deliver always publishes a pull request (`src/tools/deliver.md`, Goal: "always targets a pull request … does not inherit `delivery.completion`"). In a repository without `origin`, it stops at the step 1.1 writer observation: `repository-resolve` fails with `NO_ORIGIN`, and `publication-preflight` returns `unsupported`. As a result, the Fully local setup profile (`src/shared/setup-profiles.md`: `tracker.mode = local; delivery.completion = merge; delivery.baseBranch = <local branch>`) has no working delivery path.

New behaviour: deliver takes the local path when `delivery.completion` is `merge` **and** an early `base-branch-resolve` (`src/shared/base-branch-resolution.md`, no fetch) returns `resolved` or `resolved-substituted`. In that remote-not-configured arm, the resolved base ref equals the resolved local base branch.

- The early call runs only when completion is `merge`.
- `fetch-required` selects the PR path without fetching. The fetch stays at step 3.1 as today.
- `unresolvable` stops. This early stop is deliberate and named as such.
- On the local path, a value that is not a real `refs/heads/<localBranch>` stops with `BASE_NOT_LOCAL_BRANCH` and never falls back to a PR.

Deliver then keeps its whole selection, grouping, isolated worktree, transfer, validation and per-group commit pipeline. It merges the verified commits into that local branch instead of handing off to `pr`. Every other configuration keeps today's pull-request path unchanged, including the explicit-PR-intent report when the configuration differs.

Rationale: deliver already provides the issue's selection, commit-grouping and source-preservation guarantees. Only the publication step and the PR-specific preflights are forge-bound, so a narrow branch at those points delivers the Fully local profile without a second delivery workflow.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow #914
**Original outcome:** In a repository without a remote, `deliver` commits the confirmed selection, untracked files included, and merges it into the configured local base without forge authentication. Unrelated staged, unstaged and untracked work is preserved, also when the source checkout is on the base. Forge profiles keep PR delivery, and `commit` stays staged-only.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** a local-merge branch inside `deliver`. It adds two helper operations, for the guarded base update and the merge commit, and extends the worktree lifecycle, the delivery ledger and the resume fragment. No new tool.
**Continuation decision:** none

## Acceptance criteria

- [ ] **No forge dependency.** Fixture: a repository without any remote, with `delivery.completion = merge` and `delivery.baseBranch = main`.
  - Deliver runs only `base-branch-resolve` early in step 1.1, without `base-branch-fetch`.
  - It skips the forge writer observation (`repository-resolve`, `probe`), both `publication-preflight` calls and the committed-range route. It makes no forge call and needs no forge authentication.
- [ ] **Local host policy.** The local path is `restricted` only when the run's own host instructions, tool policy or runtime information explicitly deny local commits, local merges or ref updates to the base branch, or name a different completion path as the only allowed one.
  - An approval prompt, generic branching advice and project `AGENTS.md` PR conventions are not evidence.
  - `restricted` stops before any fast-forward or artifact, with one notice.
- [ ] **Real local branch.** On the local path, `check-ref-format --branch <localBranch>` and `show-ref --verify refs/heads/<localBranch>` must pass. Otherwise a tag, raw OID, revision expression or shadowing tag stops with `BASE_NOT_LOCAL_BRANCH`. Step 3.1 reads the creation OID fresh from `refs/heads/<localBranch>`.
- [ ] **Commits.** The confirmed selection, including selected untracked files, is committed group by group in the isolated delivery worktree as today. The base then points to the final verified delivery head through a fast-forward.
- [ ] **Expected base.** The base ref moves only by compare-and-swap against an explicit `expectedOid`. On a fast-forward, `expectedOid` is the record's creation OID. On a merge commit, it is the merge's first parent. If the current base differs from the creation OID:
  - The creation OID is a strict ancestor of the current base (the base moved forward): the base-moved rule below applies.
  - Any other difference (rewound or rewritten): stop with a stable blocker and keep the branch.
- [ ] **Already integrated.** On resume and at step 6 entry, `local-merge` first checks `merge-base --is-ancestor <tip> refs/heads/<base>`. If the tip is already in the base, deliver skips the expected-base rule, the question and the update, and goes straight to removal.
- [ ] **Source not on the base.** The source `HEAD`, the complete index (including skip-worktree and assume-unchanged flags) and every non-selected path stay byte- and index-identical to the captured evidence.
- [ ] **Source on the base.** The source checkout has the base checked out.
  - After the update, the source `HEAD` is the delivered head.
  - Every selected path's index entry equals the new `HEAD`. A selected `working` state is clean, and a selected `staged` state keeps its unstaged remainder byte-identical.
  - Every non-selected staged, unstaged, untracked and ignored path stays byte- and index-identical to the captured evidence.
  - A selected path whose source content no longer matches the delivered blob or mode stops the run before the ref moves.
  - The ref update and the index replacement follow the atomic order under Affected areas. A held `index.lock`, a lost compare-and-swap, or an index replacement that fails after the ref moved each leave the ref unchanged or restore it by compare-and-swap. When restoring is impossible, the run reports `mutationMayHaveSucceeded`.
  - Each of these stops with a stable blocker: `core.splitIndex`, `index.sparse`, or an in-progress merge, cherry-pick, revert, sequencer or `am` session in the source worktree's Git directory (`MERGE_HEAD`, `CHERRY_PICK_HEAD`, `REVERT_HEAD`, `sequencer/`, `rebase-apply/`; working name `SOURCE_OPERATION_IN_PROGRESS`). An unreadable state counts as present. The check runs in step 1.1 and again in `--apply`.
- [ ] **Base in another worktree, or in use.** If the base is checked out in a worktree other than the source, or a rebase or bisect in any worktree (the source included) uses it, deliver stops with a blocker.
  - Detection follows the lifecycle's `branchesInUse` semantics, where an unreadable state counts as in use.
  - The check runs three times: read-only in step 1.1 before any artifact; at step 6 entry, before the expected-base rule, the base-moved question and `local-merge-commit`; and inside `local-merge --apply`, right before `update-ref`.
  - On a stop, deliver reports the blocker with that worktree's path, keeps the delivery branch and writes nothing to that worktree.
  - The user guide documents that the local path then works only from the checkout that has the base checked out, or when no checkout has it.
- [ ] **Base moved forward.**
  - **Source on the base, within one run:** this is source `HEAD` drift. The existing step 4.5 check stops the run. `local-merge` re-verifies right before the update that source `HEAD` still equals the creation OID. Either way the run stops and keeps the branch, without asking. A base move during the run means the source was written during the run.
  - **Source on the base, on resume:** the user may have committed on the base between runs. The base-moved rule applies with `expectedOid` set to the fresh source `HEAD`, which must equal the current base. The run uses the same overlap check, question, merge commit, merged-tree validation and selected-blob check, and then the same atomic index alignment, with the merge as the new source `HEAD`.
  - **Source not on the base, or on-base resume:** if the base's incoming paths since the creation OID overlap the manifest's paths, deliver stops and keeps the branch without asking. The check uses `incomingChanges(creationOid, currentBase)` with `computeOverlap` over the manifest endpoints, rename sources included.
  - Otherwise deliver asks whether to **Stop and keep branch** or **Create a merge commit**. An unanswered, skipped or non-interactive answer stops.
  - **Merge commit:**
    1. `local-merge-commit` builds the merge in the delivery worktree, with hooks disabled, the base as first parent, the delivery tip as second parent, and a hidden-mode-safe message in `language.git`. It requires that the paths changed between the first parent and the merge equal the manifest's paths exactly.
    2. On success, the worktree is left detached at the merge OID and the helper returns `{mergeOid, firstParent}`. On a conflict, the helper runs `merge --abort`, switches back to the delivery branch and returns a stable code.
    3. Deliver reruns step 4.3 validation on the merged tree and checks that the tree is clean.
    4. `local-merge-commit --restore` checks the worktree is clean at the merge OID and switches back to the delivery branch at its final head, with hooks disabled. This runs after both passing and failing validation.
    5. If validation dirtied the worktree, deliver stops without restoring, transitions the record to `failed`, and reports the detached merge OID and the dirty paths. It never uses a forced checkout or reset.
    6. `local-merge --apply` verifies that the merge's first parent equals `expectedOid` and that its second parent is the delivery tip, then moves the base. A lost compare-and-swap after validation stops with a stable blocker and keeps the branch. There is no re-ask and no second merge loop.
- [ ] **Branch deletion.** After a successful base update, the only `worktree remove` call carries `integratedInto: <localBranch>`. That input is accepted only when all of these hold; anything else is `INVALID_INPUT`, or `BRANCH_RETAINED` with nothing deleted:
  - the record is `partial-diff`;
  - the call covers exactly one record, without `integrationRoot` or `publishedPlans`;
  - the value is a valid branch name, differs from the record's branch, and resolves as `refs/heads/<name>`;
  - the value equals the ledger's `base.branch`. Without a valid ledger, the branch is retained.

  Under the record lock, removal proves `merge-base --is-ancestor <tip> refs/heads/<localBranch>` and deletes the branch through the existing `compareAndDeleteBranch` (compare-and-swap at the tip). `integratedInto` is the only override of the `retain` branch policy. A refusal reports `BRANCH_RETAINED`, is not retried and leaves the merge intact. `git branch -d` and `-D` are never used.

- [ ] **After the base update.** Any `worktree remove` item that is not `ok`, or a failed call, takes the existing lifecycle denial fallback to `cleanup-ready`, never `aborted` or `failed`.
- [ ] **Blockers preserve work.** Every blocker reports its exact reason and the retained branch, and leaves the user's work untouched. Nothing is stashed, reset, switched in the source, or forced. Before the base update, every blocker keeps the worktree and a resumable or releasable record.
- [ ] **Resume.** `ledger init` records the completion path (`completion: "pr" | "local-merge"`). A ledger without the field counts as `pr`.
  - For `local-merge`, resume step 3 runs these in place of the writer observation and step 3.3: `base-branch-resolve` without fetch, the real-local-branch check, equality of `data.localBranch` with `resume.base.branch`, the local host-policy check, the read-only base-in-use check, and the source-operation check.
  - A recomputed path that differs from the ledger, or any of these checks failing, is a controlled stop: one `worktree transition` back to `aborted`.
  - The resume hand-off goes to `pr` or to the local merge according to the field.
  - A local-merge stop after all groups are committed resumes in a later run: `resume-check` returns `resumable`, step 5 commits nothing, step 6 runs the local merge, and the question is asked again. The `clean` release route works for the same record. If a recovery or ledger helper refuses a complete ledger, extending it is in scope.
- [ ] **PR path unchanged.** Completion `pr`, `null`, invalid or only a legacy `worktree.completion` row, or a remote-configured base, keeps today's pull-request behaviour. Contract tests that pin the following are updated deliberately to the new rules, and each names its invariant (AGENTS.md "Writing prompt text", point 5):
  - PR-only prose (`test/workflow-contracts.test.mjs` ~21633 and ~21638);
  - the sole-routine-approval additions (~21594–21620);
  - the single source-write rule (~21643);
  - step 1.1's no-resolution rule (~22081).

  The local host-policy rule is pinned there as well.

- [ ] **Configuration.** Deliver reads `delivery.completion`. The resolver keeps reporting, never stopping on, a lone legacy `worktree.completion` row for deliver, naming setup's migration. Local completion requires the migrated `delivery.completion = merge`. `test/config-resolve.test.mjs` (~1545, ~1635) asserts this invariant.
- [ ] `src/tools/commit.md` is unchanged and still commits only already-staged changes.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass, with `deliver`'s `contextBudget` set from the build report. The expected eval freshness debt is reported per `docs/adr/pragmatic-test-release-policy.md`:
  - `build-context`, from `deliver.md` and the touched scripts;
  - `iterate` and `merge-gate`, from `delivery-selection-core.mjs`, `config-resolve-core.mjs` and `effective-flow-state-worktree-core.mjs`;
  - `next-steps`, from `delivery-selection-core.mjs` and `next-steps.md`.

## Affected areas/files

- `src/tools/deliver.md`:
  - The frontmatter `description` and `catalogHint`, the intro, and the Goal bullets and sentence cover the completion rule. The on-base alignment is worded as the one explicit exception to "the source is not written after evidence capture".
  - Step 1.1 runs `base-branch-resolve` (no fetch, only for `merge`) plus the local-branch, source-operation and base-in-use checks before the writer observation. On the local path it applies the local host-policy rule and skips the forge writer observation, `publication-preflight` and the committed-range route.
  - Step 1.2 covers the completion report. The base-moved question is added to the sole-routine-approval list.
  - Step 3.1 skips the remote refresh in the local arm. It keeps the `committed-range` notice read with `baseRef = baseBranch = <localBranch>`. Step 3.3 is skipped.
  - Step 4.6 passes `completion` to `ledger init`.
  - On the local path, step 6 does not withdraw the worktree before the merge. The only `worktree remove` call, with `integratedInto`, runs after a successful base update.
  - Step 7 reports the merge result, or the kept branch on a stop, instead of a PR URL. It also reports skipped hooks and that nothing was pushed.
  - The abort boundaries keep "never merge to work around" bound to the PR path.
  - The detail sits behind a new `lazy-include`, and `contextBudget` is set from the build report.
- `src/shared/deliver-local-merge.md` (new) holds the local completion contract:
  - the trigger, the local host-policy rule, the local-branch, in-use and source-operation checks, and the base-checkout classification;
  - the expected-base and already-integrated rules, the fast-forward by compare-and-swap, and the on-base atomic alignment;
  - the base-moved rule (overlap check, question, merge-commit procedure with restore, and the on-base resume case);
  - branch deletion through `worktree remove`;
  - the blocker reports, the hidden-mode rule for messages, and hook reporting.
- `src/scripts/delivery-selection-core.mjs` / `delivery-selection.mjs` get two new operations. Both are dry run by default, use `--apply` to execute, and are listed in `DELIVERY_SELECTION_OPERATIONS` and `DELIVERY_SELECTION_DRY_RUN_OPERATIONS`.
  - `local-merge` (working name) is the base update.
    - **Inputs:** manifest, `sourceRoot`, `RUNTIME_STATE_ROOT`, local branch, creation OID, `expectedOid`, target OID, and for a merge the expected parents.
    - **Checks:** where the base is checked out or in use; source operations; the source against the manifest; already-integrated.
    - **Off-base:** only the compare-and-swap `update-ref`.
    - **On-base write order:**
      1. Resolve `index` and `index.lock` with `rev-parse --git-path`, and create the lock exclusively. An existing lock is a blocker.
      2. Copy the current index bytes, read under the held lock, to a temporary `GIT_INDEX_FILE` in the same directory. Apply `update-index --index-info` for the selected entries only, never `read-tree`. Then copy the final bytes into the held lock.
      3. Verify the result entry by entry against the captured evidence, including skip-worktree and assume-unchanged flags.
      4. Run `update-ref -m <neutral message> refs/heads/<base> <new> <expectedOid>` with hooks disabled, which also covers `reference-transaction`.
      5. Rename `index.lock` onto `index`. This installs the index and releases the lock in one step.
      6. On failure, delete only a lock this run created. After a moved ref, restore it by compare-and-swap, or report `mutationMayHaveSucceeded`.
  - `local-merge-commit` (working name) builds the merge and has a `--restore` mode, as described in the acceptance criteria.
  - Both return normalized envelopes with stable blocker codes and `hooksSkipped`. Both expose an `options.fs` or phase-hook seam for failure injection, and reuse the existing source evidence, digest, `incomingChanges`/`computeOverlap` and `fast-forward` verification primitives.
- `src/scripts/effective-flow-state-worktree-core.mjs` and its CLI, plus `src/shared/worktree-lifecycle.md`: `worktree remove` accepts the validated `integratedInto` input for `partial-diff` records and deletes the proven-merged branch under the record lock.
- `src/scripts/effective-flow-state-ledger-core.mjs`: `completion` becomes the single optional top-level key, validated as an enum. It is counted in the size bound and the immutable-part comparison, and `schemaVersion` stays 1. Rejection by older installed helpers (resume unavailable there, fail closed) is documented.
- `src/scripts/effective-flow-state-recovery-core.mjs`: extended only if it refuses a complete ledger on resume.
- `src/shared/deliver-partial-diff-resume.md`: the local-merge resume checks and hand-off.
- `src/shared/next-steps.md`: deliver rows for "merged locally" and "local merge stopped, branch retained".
- `src/scripts/config-resolve-core.mjs`: deliver keeps the `report` action for the legacy `worktree.completion` row. If `DELIVERY_COMPLETION` joins deliver's successor set, it must not turn that row into a stop.
- Tests:
  - `test/delivery-selection-git.test.mjs` and `test/delivery-selection.test.mjs` get Git fixture tests for each acceptance case: no remote; tag base and shadowing tag; local host policy; off-base; on-base with mixed dirty state; held `index.lock`; lost compare-and-swap; injected index failure after the ref moved; split or sparse index; source merge, cherry-pick or `am` in progress; base rewound; base moved with overlap; base moved with both answers; base moving again between `local-merge-commit` and `--apply`; merge conflict restoring the worktree; validation failure and a dirtying validation; already-integrated tip; selected-path drift; base in another worktree; base used by a rebase or bisect; on-base resume after a base commit.
  - Worktree, ledger and recovery tests: removal and branch deletion after a fast-forward and after a merge commit; `integratedInto` self-branch and other-branch rejection; removal failing after a successful fast-forward; `BRANCH_RETAINED`; resume of an old ledger, of a mismatched `completion`, of config drift, of a base in use, and of a fully committed record; the `clean` release of a fully committed record.
  - `test/workflow-contracts.test.mjs` and `test/config-resolve.test.mjs` are updated as described in the acceptance criteria.
- Docs: `docs/user-guide/tools-deliver.md`, `docs/user-guide/configuration.md`, `docs/user-guide/tools-setup.md` and `docs/developer-guide/configuration.md` document the local completion path and the other-worktree limitation, including the behaviour change for existing local-base `merge` projects that have `origin`.
- `build.mjs`: no change expected. The new fragment is picked up as a `src/shared` include, and the touched scripts are already listed in `RUNTIME_SCRIPT_FILES`.

## Edge cases

- `NO_ORIGIN` with completion `pr` or `null`: unchanged, stops as today. The configuration, not the missing remote, selects the path.
- `origin` exists but the configured base is a bare local branch with completion `merge` (Fully local allows this): local merge, no push. The report says nothing was published. The user guide and the `feat` commit body name this as a behaviour change.
- Configured `origin/main` without an `origin` remote (`resolved-substituted`), with completion `merge`: local merge into `main` if `refs/heads/main` exists. The substitution is reported once.
- Detached source checkout: the off-base path applies, unless a rebase or bisect in it uses the base, which stops with the in-use blocker.
- Selected deletion or rename: alignment removes or renames exactly the manifest's endpoints.
- A clean source with only session commits, which would take the committed-range route on the PR path: on the local path, one notice says local completion does not merge already-committed work, and the run ends. With selected changes on a source feature branch, the step 3.1 `committed-range` notice still names the commits that are not delivered.
- Hidden mode: neither a merge-commit message nor the ref-update reflog message names Effective Flow or `.effective-flow/`.
- Hooks: no checkout, merge or reference-transaction hook runs. The report lists skipped hooks, as `fast-forward` does.

## Assumptions

- Local completion is selected by configuration alone. Deliver asks no extra question for it and does not change `delivery.completion`.
- `delivery.returnBranch` and the merge method are not consulted. The target is always the resolved local base branch.
- On a fast-forward, the tree that lands is the one step 4.3 validated, so no further validation runs. A merge commit's tree is validated again.
- No push happens on the local path, even if the base has an upstream.
- `worktree-integration.md`'s merge action is not reused as-is: its "target working tree must be clean" rule contradicts the requirement to preserve a dirty source on the base.
- One gap-analysis finding is deliberately not incorporated: making a lone legacy `worktree.completion` row stop deliver. That would stop forge users and contradict the requirement that the PR path stays unchanged. The row keeps being reported, naming setup's migration.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         6 |    3 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    2 |

### Findings

The summary table counts this deep interactive pass. The automatic baseline came first and found 1 Critical, 9 Important and 3 Notes; all of them were incorporated:

- Error cases, Critical: the merge commit left the delivery worktree detached. Incorporated: the worktree is restored to its branch on every exit.
- Error cases, Important: a rewound base could be fast-forwarded. Incorporated: the expected-base rule.
- Testability, Important: the merge commit was prose-only. Incorporated: the `local-merge-commit` helper.
- Error cases, Important: rerunning `reconcile` on a merged tree was ill-defined. Incorporated: an overlap stop and a changed-path equality check.
- Architecture, Important: branch deletion in `delivery-selection-core` would create an import cycle. Incorporated: deletion moves into `worktree remove`.
- Error cases, Important: resume could not derive the completion path. Incorporated: a ledger `completion` field.
- Error cases, Important: the resolver accepts any commit. Incorporated: a real-local-branch check.
- Scope, Important: a stop on the legacy row would break forge users. Incorporated: deliver keeps `report`.
- Error cases, Important (scoped re-check): the other-worktree check ran too late. Incorporated: it runs three times.
- Error cases, Important (scoped re-check): rebase or bisect use of the base went undetected. Incorporated: an in-use blocker.
- Architecture, Important (scoped re-check): step 6 withdrew the worktree too early. Incorporated: on the local path, removal happens only after the update.
- Error cases, Note: the index lock protocol. Incorporated: Git's own lock-and-rename.
- Testability, Note: no failure seam. Incorporated: an `options.fs` or phase-hook seam.
- Error cases, Note (scoped re-check): an on-base move after step 4.5. Incorporated: source `HEAD` is re-verified.

Deep interactive pass:

- Error cases, Important: the trigger contradicted the real-local-branch stop, and the early resolution's scope was unclear. Incorporated: a two-condition trigger, resolution only for `merge`, no fetch, and `unresolvable` as a named stop.
- Error cases, Important: the merge path's compare-and-swap value always failed. Incorporated: an explicit `expectedOid` and parent checks, with a lost race stopping without a re-ask.
- Security, Important: `integratedInto` could prove ancestry against the wrong branch. Incorporated: strict input validation bound to the ledger's base branch.
- Error cases, Important: a lifecycle failure after the base update left a merged delivery resumable. Incorporated: a `cleanup-ready` fallback and an already-integrated check.
- Error cases, Important: resume did not say which local-path checks run. Incorporated: the local-merge resume check list and a controlled stop.
- Architecture, Important: on-base plus a moved base never asked on resume. Decided: the base-moved rule applies on resume with the fresh source `HEAD`. Within one run, it stays a stop.
- Error cases, Important: the merged-tree validation sequence and cleanup were undefined. Incorporated: detached return, `--restore`, and a dirty-validation stop.
- Security, Important: the local host-policy rule had no evidence standard. Incorporated: an explicit evidence rule, pinned in the contract tests.
- Error cases, Important: in-progress merge, cherry-pick, revert or `am` sessions went undetected. Incorporated: the `SOURCE_OPERATION_IN_PROGRESS` blocker.
- Testability, Important: resuming a fully committed record was unverified. Incorporated: an acceptance bullet, fixtures, and helper extension in scope.
- Error cases, Note: the index write order was ambiguous. Incorporated: copy the current index, then update the selected entries only.
- Maintainability, Note: the ledger uses exact key sets. Incorporated: a single optional enum key, counted in the size bound and immutable part.
- Testability, Note: the eval debt list was incomplete. Incorporated: four suites with their causes.
- Error cases, Note: the local arm dropped the committed-work notice. Incorporated: the local `committed-range` read is kept.
- Maintainability, Note: `overlapFor` was the wrong primitive. Incorporated: `incomingChanges` with `computeOverlap` over the manifest.

## Open points

- No open points.

## Build completion

**Workflow:** `effective-flow build` (inline Quality route; planned-build isolation was unavailable)
**Date:** 2026-12-03

### Requirement

Implemented as planned: `deliver` takes a local completion path when `delivery.completion` is
`merge` and its early, fetch-free `base-branch-resolve` returns `resolved` or
`resolved-substituted`. It keeps the whole selection, grouping, isolated-worktree, transfer,
validation and per-group commit pipeline, then moves the local base branch to the verified delivery
head by compare-and-swap (fast-forward, or a validated merge commit after a confirmed base move)
instead of handing off to `pr`. Every other configuration keeps the pull-request path unchanged.

### Architecture decisions

All plan decisions were implemented. Deviations and additions made during implementation and
review:

- `local-merge` and `local-merge-commit` accept `ledger: {recordId, sessionId}` in place of an
  inline `manifest`, so a resumed run loads the manifest through the ledger (`LEDGER_UNAVAILABLE`
  when it cannot).
- `local-merge` requires a `deliveryBranch` input and refuses with `NOT_DELIVERY_TIP` unless the
  delivery branch points at the target (fast-forward) or the merge's second parent.
- Immediately before `update-ref`, `local-merge --apply` re-reads the source checkout class
  (`SOURCE_CHECKOUT_CHANGED`) and repeats the source-operation check; on the base it does so under
  the held `index.lock`, and the rewritten index keeps the original index timestamps.
- The merge commit uses `--no-log`, so `merge.log` cannot change the message.
- `verifySourceAdvance` accepts an on-base resume `HEAD` advance only for a `local-merge` ledger
  whose source was on the base at creation (`not-on-base-at-creation` otherwise).
- `committed-range` accepts a real `refs/heads/<localBranch>` when `baseRef` equals `baseBranch`,
  so step 3.1's committed-work notice also fires on the local path.
- The full `integratedInto` and `completion` contract lives in the lazy
  `src/shared/worktree-partial-diff-recovery.md`, because the eager `worktree-lifecycle.md` is
  included by budget-tight tools.
- A dirtying validation of the merged tree (`DELIVERY_WORKTREE_DIRTY`) needs a manual recovery
  (discard the validation output, switch the delivery worktree back to its branch) before a later
  run can resume or release; after `mutationMayHaveSucceeded` the record transitions once to
  `aborted` without retry.
- `src/scripts/config-resolve-core.mjs` changed only by a comment; `build.mjs` and
  `src/tools/commit.md` are unchanged.

### Affected files

- `src/tools/deliver.md` — completion rule, step 1.1 early resolution and local preflight, step 1.2
  approval list, steps 3.1, 4.6, 6 and 7; `contextBudget` 950 (built 945).
- `src/shared/deliver-local-merge.md` (new) — the local completion contract.
- `src/shared/deliver-partial-diff-resume.md`, `src/shared/next-steps.md`,
  `src/shared/worktree-lifecycle.md`, `src/shared/worktree-partial-diff-recovery.md`.
- `src/scripts/delivery-selection-core.mjs`, `src/scripts/delivery-selection.mjs` — operations
  `local-merge` and `local-merge-commit`.
- `src/scripts/effective-flow-state-worktree-core.mjs`, `src/scripts/effective-flow-state-core.mjs`
  — `worktree remove` with `integratedInto`.
- `src/scripts/effective-flow-state-ledger-core.mjs` — optional `completion` key.
- `src/scripts/effective-flow-state-recovery-core.mjs` — local-merge source-advance check.
- `src/scripts/config-resolve-core.mjs` — comment only.
- `docs/user-guide/{tools-deliver,configuration,tools-setup,tool-flow,troubleshooting,worktree-and-delivery}.md`,
  `docs/developer-guide/{architecture,build-system,configuration}.md`.
- Tests: `test/delivery-selection-git.test.mjs`, `test/delivery-selection.test.mjs`,
  `test/effective-flow-state-{ledger,resume,worktree}.test.mjs`, `test/config-resolve.test.mjs`,
  `test/workflow-contracts.test.mjs`, `test/worktree-lifecycle-contract.test.mjs`.

### Implementation details

See Affected areas/files above; every item is implemented, with the deviations listed under
Architecture decisions. Stable blocker codes: `BASE_NOT_LOCAL_BRANCH`,
`SOURCE_OPERATION_IN_PROGRESS`, `SOURCE_INDEX_UNSUPPORTED`, `BASE_CHECKED_OUT_ELSEWHERE`,
`BASE_IN_USE`, `BASE_REWRITTEN`, `BASE_CAS_LOST`, `NOT_FAST_FORWARD`, `NOT_DELIVERY_TIP`,
`MERGE_PARENTS_MISMATCH`, `TARGET_PATHS_MISMATCH`, `SOURCE_HEAD_MOVED`, `SOURCE_CHECKOUT_CHANGED`,
`SELECTED_PATH_DRIFT`, `INDEX_LOCKED`, `INDEX_ALIGNMENT_FAILED`, `MERGE_CONFLICT`,
`MERGE_PATHS_MISMATCH`, `DELIVERY_WORKTREE_DIRTY`, `LEDGER_UNAVAILABLE`.

### Test results

- Full suite before the review corrections, in the project runner as the eight CI shard
  partitions (`pnpm test:shard <i>/8`): 0 failures; `pnpm agent:check`, `node build.mjs` and
  `pnpm test:distribution` passed.
- After the review corrections, targeted over the change: 18 affected test files, 2136 tests, 1
  failure (a contract clause split across a line in `deliver.md` step 6), fixed by a rewrap;
  `test/worktree-lifecycle-contract.test.mjs`, `test/workflow-contracts.test.mjs` and
  `test/helper-call-shape-contract.test.mjs` then passed (753/753). `pnpm agent:check`,
  `node build.mjs` and `pnpm test:distribution` passed.
- Behavioural evals: `pnpm eval <suite> verify` reports no integrity blockers; the expected
  freshness debt remains for `build-context`, `iterate`, `merge-gate` and `next-steps` (not
  recorded in this run).

### Review result

Two `effective-flow-nodejs-reviewer` instances (helpers; prose and docs), one full pass plus a
scoped re-check: 0 Critical, 7 Important and 19 Notes, all fixed. The re-check added a contract
test that compares the fragments' call shapes with the helpers' key sets.

## Review findings

**Date:** 2026-12-03
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    26 |
| Open / Not implemented |     0 |
