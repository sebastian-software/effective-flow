## Delivery and worktree integration

This shared fragment ties code-changing workflows to delivery branches, pull requests and
Git worktrees. The general values for base branch, branch-name construction and
completion action live in the `delivery` config block; the `worktree` block controls
exclusively whether and how the implementation runs in a separate Git worktree.

**By default the implementation runs in a Git worktree** (`worktree.enabled` default `true`):
an existing linked or harness-native worktree is reused, otherwise Effective Flow creates one
with its own branch. As soon as work happens in a worktree or on a dedicated delivery branch,
**delivery is implicitly active** and completes via `merge`
(default) or `pr`. There is no separate `delivery.enabled` switch anymore (see
"Delivery is implied by worktree/branch").

Only when the user explicitly asks for in-place work without a worktree and wants no
branch/PR/merge action does the workflow behave as if without this fragment: no
forced branch creation, no forced commits and no automatic
PR creation.

`<plan.dir>` is the plan directory from the Effective Flow configuration (project setup ADR) `plan.dir` (default
`docs/plan`).

### Roles of the config blocks

- **`delivery`** describes the delivery branch and its completion: base ref,
  branch prefix, completion action and return target.
- **`worktree`** describes exclusively the execution location: whether a worktree
  is used, where it lives and which setup runs in it.

Scope boundary: this fragment is **not** the per-finding worktree mechanism from
`{{SKILL:apply-review}}` (`applyReview.worktree`). That one isolates parallel local
review findings and folds commits back onto the current branch via cherry-pick.
This fragment creates delivery branches for PR, merge or "branch only". Both
may use the same physical `baseDir`, since session and path segments
distinguish them.

```include
execution-location
```

```include
worktree-lifecycle
```

```include
base-branch-resolution
```

### Configuration

If the Effective Flow configuration (project setup ADR) pins corresponding values, they override these defaults (schema shown here for illustration):

```json
{
  "delivery": {
    "baseBranch": "origin/main",
    "branchPrefix": "effective-flow",
    "completion": "merge",
    "returnBranch": "auto",
    "prReview": "ask"
  },
  "worktree": {
    "enabled": true,
    "setup": "auto",
    "baseDir": ".effective-flow/.worktrees"
  }
}
```

Missing values have these defaults:

- `delivery.baseBranch`: derived from `origin/HEAD`, else `"origin/main"`
- `delivery.branchPrefix`: `"effective-flow"` (in hidden mode empty, and never a value containing
  `effective-flow`; the configuration building block forces it)
- `delivery.completion`: `"merge"` (merge into the target branch as the default completion)
- `delivery.returnBranch`: `"auto"` (the resolved local base branch)
- `delivery.prReview`: `"ask"` (a gated run asks once per created pull request)
- `worktree.enabled`: `true` (implementation runs in its own worktree)
- `worktree.setup`: `"auto"`
- `worktree.baseDir`: `.effective-flow/.worktrees`

Valid values:

- `delivery.completion`: `"pr"`, `"merge"`, `"branch"`
- `delivery.returnBranch`: `"auto"` or a local branch name as a string
- `delivery.prReview`: `"ask"`, `"always"`, `"off"`
- `worktree.enabled`: `true`, `false`
- `worktree.setup`: `"auto"`, `"none"` or an explicit setup command as a string

`delivery.enabled` is **retired**: delivery is no longer activated via its own switch,
but is active whenever work happens in a worktree/dedicated branch
(see "Delivery is implied by worktree/branch"). A `delivery.enabled` still
present in a legacy config is ignored on read.

### Config migration

Reading the Effective Flow configuration from the project setup ADR is handled by the shared
fragment "Config migration" (`config-migration.md`); this fragment performs **no** own per-block
migration. `worktree.baseBranch`, `worktree.branchPrefix` and `worktree.completion` are retired rows
of that table and are never read: a run stops or reports under its retired-key rule, and
{{SKILL:setup}} rewrites them in place to their `delivery.*` successors.

### Determine mode (setup phase): Delivery is implied by worktree/branch

```lazy-include
caller-owned-commit
when: the invocation's control region above a `--- caller-supplied item text follows ---` line carries a `Commit:` line, a `Validation:` line or a `Delivery:` line, before any mode below is determined
```

At the start of the actual implementation work, determine the effective mode:

- Before delivery setup, classify completion intent from the current invocation. Only an
  unambiguous affirmative directive to perform exactly one of `pr`, `merge`, or `branch` in this
  run is explicit intent. A negated, hypothetical, descriptive, or merely mentioned action is not
  override evidence. Alternatives such as "create a PR or keep a branch" and simultaneous requests
  for more than one action are ambiguous: interact for one affirmative action and abort before any
  mutation if unresolved. A Base branch argument exists only when a `base-branch-argument`
  trigger of `fix`, `deliver` or `pr` accepted it; every other run has none, whatever its input text says. It is
  `pr` intent under `base-branch-argument`.
- Record the explicit action and its evidence separately from configuration. When one exists, it is
  the effective completion even when it differs from `delivery.completion`; do not modify the
  configured value. The completion report names both the configured value and applied override.
  With no qualifying directive, retain the configured value, or its documented default when unset.
- A completion answer obtained later in this run, such as build's environment-lane question at
  Phase 7 step 1, is recorded in this slot as the explicit action with that answer as its evidence,
  so handback step 3 never asks again.
- Before any fetch, setup, branch change or other write-capable action, issue and verify an
  execution-location receipt for the current checkout; for a stage of a local concept run that is the
  one `scored-decisions` "Execution root of a local stage" names. Before worktree creation, resolve and
  retain its verified `RUNTIME_STATE_ROOT` from the first record of
  `git worktree list --porcelain`; a path below `.effective-flow/.worktrees` does not prove
  ownership. Keep `EXECUTION_ROOT` and `RUNTIME_STATE_ROOT` separate for the entire run.
- **Worktree execution is active by default** (`worktree.enabled` default `true`). It
  stays off only when `worktree.enabled: false` is set or the user explicitly requests
  in-place work ("without worktree", "directly on the current branch").
- When the current receipt points to an existing linked or harness-native worktree rather than
  the repository's main worktree, reuse it as `harness-managed`. Do not create a nested delivery
  worktree, repeat automatic setup or remove it during handback, and switch its branch only as
  `harness-branch-reuse` creates a delivery branch (see "Worktree execution" step 1). A lifecycle
  record such a checkout already has belongs to whoever created it: never claim, change or close it.
- **Delivery is active as soon as work happens in a worktree or on a dedicated delivery
  branch** – so in the default case always. In addition, delivery is active when the
  user explicitly requests PR, branch or merge work (even with in-place work; then
  the delivery branch is created in the main repo).
- If the worktree is disabled via config (`worktree.enabled: false`), give a brief
  note that the (default) worktree mode is off via config. An accepted Base branch argument is
  an explicit PR request here, so it activates delivery and is never dropped. If the user then also
  requests no delivery action, perform no further steps from this fragment
  (in-place without delivery). Plan archival still applies in that mode: it is owned by
  `plan-archival`, which the workflow loads through its own pointer rather than from here.

### Shared preconditions

When delivery or worktree is active:

1. `git` and, for worktree execution, `git worktree` must be available. The current execution
   receipt must pass the fail-closed preflight before continuing.
2. **Resolve `delivery.baseBranch` under "Base-branch resolution",** with the run's plan file
   when it has one and its accepted Base branch argument when it has one. That rule is the single
   place the value is classified and resolved. Record its two results — the resolved base ref and
   the resolved local base branch — into the run state below. Every later step of this fragment
   names one of those two results; none of them re-derives either from the configured value, and
   none of them repeats the rule's remote probe or its refresh.
3. If the current HEAD has relevant uncommitted changes or local commits that
   are not contained in the resolved base ref, point that out. A delivery branch freshly
   created from the base branch does not contain this work. Only continue
   if the user confirms the chosen mode or the workflow creates a safe
   partial-diff PR by the procedure described below. In a concept run `concept-run-rules`
   "Implementation checkout" decides this step.
4. Name the delivery branch with the helper's `delivery-branch-name` (call and fail-closed rule as
   under "Base-branch resolution"): `cwd`, `branchPrefix` (`delivery.branchPrefix`), `skill` (this
   workflow), `text` (the plan title, task description, issue or finding; the literal `change`
   in hidden mode with a plan file), `visibility`
   (the resolver's `data.visibility`, passed verbatim), `excludeNames: []`. Names read `<delivery.branchPrefix>/<skill>/<slug>`; an empty prefix, the
   hidden-mode default and valid in every mode, drops the prefix segment and its slash: `<skill>/<slug>`.
   `named`: use `data.branch`, reported when `data.suffix` is not `null`; when `data.sanitized`, report
   `data.originalSlug` and `data.slug` in one line. `prefix-discloses`: stop, naming `delivery.branchPrefix` and {{SKILL:setup}}.
   Before exposing an existing or generated hidden branch, check the exact ref for private
   plan or spec content as well, including requirement IDs and names.

### Run-owned delivery state

Before creating or switching any delivery artifact, retain the original verified
execution-location receipt and initialize explicit current-run ownership flags for the delivery
worktree and branch. After the current run creates a delivery branch, record its exact name and
creation OID immediately; do not substitute the base ref or a later-moving remote tip. After the
current run creates a worktree, record that ownership separately from its
`effective-flow-created` receipt. A name, path, configured base directory or pre-existing receipt
never proves current-run ownership.

Carry this state through baseline validation and every later phase:

- original checkout receipt and checkout identity,
- the resolved base ref and the resolved local base branch from "Base-branch resolution",
- delivery branch name and exact creation OID,
- whether this run created the delivery branch,
- whether this run created the delivery worktree,
- the delivery execution-location receipt,
- for an Effective Flow-created worktree, its lifecycle record ID.

For a reused `harness-managed` or user-managed worktree or branch, both creation flags stay
false and no lifecycle record is created; only a `harness-branch-reuse` `created` branch sets the
branch flag, when it is created. For in-place execution without delivery, no delivery
artifact is recorded.

### Worktree execution

```lazy-include
worktree-conflict-stop
when: step 2's `worktree path-resolve` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run
```

```lazy-include
harness-branch-reuse
when: step 1 reuses a linked or harness-native checkout while delivery is active
```

When worktree execution is active:

1. If the current receipt identifies a linked or harness-native worktree, keep that root and
   checkout identity and mark setup as `externally managed`. A detached harness-native checkout
   remains valid only at its pinned OID. While delivery is active, `harness-branch-reuse` decides
   its delivery branch: it adopts the host branch, creates one immediately before the first commit,
   or keeps the checkout (`existing`), whose missing branch is created or adopted through the
   harness-supported flow with a new verified receipt before committing; never silently switch a
   harness-managed worktree. The linked or native checkout becomes `EXECUTION_ROOT`; the porcelain
   main checkout remains `RUNTIME_STATE_ROOT`.
2. Otherwise `WORKTREE_PATH` is the `worktreePath` of `worktree path-resolve` with `cwd` the
   verified `RUNTIME_STATE_ROOT`, never a linked or harness checkout, the run's purpose (here
   `delivery`) and `sessionId`. Then, unless `worktree-conflict-stop` stops the run, create its
   parent directories with `worktree path-prepare` on the same input; a build run's
   `authorize-execution` comes between the stop and `path-prepare`. Both calls and their refusals
   are `worktree-lifecycle`'s "Helper operations"; a refusal stops before anything is created. When `WORKTREE_PATH` is below
   `.effective-flow/`, apply the owning workflow's loaded “Runtime-state write safety” contract
   to it from `RUNTIME_STATE_ROOT` immediately before `git worktree add`.
   Create the worktree and delivery branch with
   `git worktree add <WORKTREE_PATH> -b <BRANCH_NAME> <BASE_REF>`, where `<BASE_REF>` is the
   recorded resolved base ref, then immediately issue and verify an `effective-flow-created`
   receipt for the exact path, branch, workflow and delivery purpose. Record both artifacts as
   current-run-owned and capture the branch's exact creation OID. Immediately after that receipt
   succeeds, and before setup or delegation, write its lifecycle record (purpose `delivery`, branch
   policy `retain`) with `worktree record-init`. If the receipt or the record fails, retain the
   worktree and branch for manual reconciliation and do not continue inside it.
3. Only for that newly Effective Flow-created receipt, run setup per `worktree.setup` and
   briefly announce the mode beforehand:
   - `auto` or missing: decide by lockfile – `pnpm-lock.yaml` →
     `pnpm install --frozen-lockfile --prefer-offline`, `package-lock.json` →
     `npm ci`, `yarn.lock` → `yarn install --frozen-lockfile`, `Cargo.toml` →
     `cargo fetch --locked`, `go.mod` → `go mod download`, `uv.lock` →
     `uv sync --frozen`, `poetry.lock` → `poetry install --sync`, no known
     file → no setup.
   - `none`: run no setup.
   - String value: run this explicit command in the worktree.
     Record the final setup status as `complete` or `skipped` before delegation.
4. Pass the full receipt, including both roots, to every subsequent phase and delegated worker
   that creates or changes code, tests, documentation, or runtime state. Each boundary runs the
   fail-closed preflight. Project operations are explicitly rooted in `EXECUTION_ROOT`; runtime
   reads and writes use retained absolute handles below `RUNTIME_STATE_ROOT`. This also applies
   through the completion phase and the final validator/formatter.

### Lifecycle outcome handling

For a current-run-owned `effective-flow-created` delivery or partial-diff worktree, the record
stays `active` while the checkout can still change. At every terminal boundary before readiness,
call `worktree transition` once: a controlled stop goes to `aborted` with the concrete reason, an
implementation, validation, integration, ownership, or state error to `failed` with the exact
reason; both retain worktree and branch. Only after the intended changes are durably committed to
the delivery branch does the withdrawal of "Handback and completion action" step 4 run. A
transition that is not `ok` retains both artifacts and is reported with the record ID and code. A
sudden interruption leaves `active`.

### In-place delivery without worktree

When delivery is active and worktree execution stays off:

1. Keep and verify the current checkout's `in-place` receipt, and remember the originally
   checked-out branch.
2. Ensure the working tree contains no uncommitted changes that
   should not become part of the delivery branch. If such changes exist,
   do not silently stage, stash or overwrite them; either obtain a user decision
   or use the partial-diff PR via worktree.
3. Create and check out the delivery branch from the recorded resolved base ref.
4. Issue a new receipt for the delivery branch after switching. Record the branch as
   current-run-owned and capture its exact creation OID before setup or implementation. Run
   implementation, tests, validation and final formatting through explicitly rooted operations
   after a successful preflight at every write-capable boundary.
5. After completion, proceed per "Handback and completion action".

### Partial-diff PR via worktree

When the main checkout already holds changes that should not fully go into the PR,
a separate worktree is the preferred safe path, provided these
preconditions are met:

1. `git worktree` is available.
2. `delivery.baseBranch` resolves under the "Base-branch resolution" rule.
3. The workflow knows the exact repository-relative files and final states that belong to its own
   output. A standalone local-change selection uses `{{SKILL:deliver}}`; implementation handback
   uses only the workflow's recorded output set plus any explicitly confirmed additions.

The procedure:

1. Resolve `delivery.baseBranch` by that same rule, with the run's accepted Base branch argument
   when it has one. Create a fresh worktree branch from the recorded resolved base ref at that
   exact OID, then immediately issue and verify
   a separate `effective-flow-created` receipt whose purpose is `partial-diff`. Before setup or
   file transfer, write its lifecycle record (branch policy `retain`) with `worktree record-init`;
   a failure retains both worktree and branch and aborts the partial-diff flow.
2. Take only the selected delivery states from the source checkout into the worktree. Permitted
   evidence is plan affected-file scope reconciled with actual output, review finding scope, issue
   scope, files recorded as produced by the workflow, or explicit user confirmation. Preserve
   additions, modifications, modes, deletions, and both rename endpoints; never use a whole-tree
   copy or infer ownership from recency.
3. Run setup only under the new receipt's setup ownership, then require its tracked tree and index
   to be clean before transfer. In the verified execution root, compare the exact transferred
   changed-path/state set with the selected output and require a meaningful diff against the base.
   Any extra, missing, or mismatched path aborts; an empty diff creates no commit or PR.
4. Stage only the explicitly known residual output and delegate the actual commit to
   `{{SKILL:commit}}` with the full verified receipt, expected branch and staged-tree OID plus the
   literal line `Next steps: suppressed`. Verify the returned commit OID, parent, branch, tree and
   residual state before continuing. Never describe locally reproduced commit behavior as a commit
   delegation.
5. Run `{{SKILL:pr}}` only for effective `pr` completion and only with the exact verified committed
   head handoff described below.
6. Withdraw the worktree as in "Handback and completion action" step 4. Leave the delivery branch
   locally and the main checkout unchanged. Non-selected changes in the main checkout remain
   untouched.

A heuristic partial-diff selection by "all changed files except <plan.dir>" is not allowed.
The workflow must know the files to include or ask. This reliably keeps newly created plans,
`.effective-flow/` state and other local working files outside the PR.

Only `{{SKILL:deliver}}` writes a delivery ledger, so only its retained `partial-diff` records can
be resumed; this handback's failed worktree never is, and `plan-pr-continuation` adopts only purpose
`delivery`. `{{SKILL:deliver}}` releases either kind for cleanup under the release proofs of the
partial-diff recovery contract of `worktree-lifecycle`.

### What lives in the delivery branch and what stays in the main repo

Data-keeping invariant: **Of the Effective Flow artifacts, only plans are
committed.** Reviews (local reports) and investigations always stay local and
untracked; in remote mode reviews are tracked as issues instead (never in the repo),
investigations remain purely local in any case (see "Issue-tracker integration" and
`{{SKILL:investigate}}`).

- **In the delivery branch:** the actual code, test and documentation deliverables of the
  workflow as well as – if the workflow kept a plan file – its final
  state (in the implemented case the archived, implemented-marked plan file).
- **Only in the main repo, never committed:** pure Effective Flow bookkeeping and runtime state, i.e.
  all remaining `.effective-flow/` artifacts – `memory.json`, `cache.json`, local review reports
  under `.effective-flow/review/`, investigation reports under `.effective-flow/investigation/`,
  config migration status and wisdom files. Their operational paths are absolute handles below
  `RUNTIME_STATE_ROOT`, even while tracked work executes elsewhere.
- **Hidden mode exception:** with `visibility: hidden` the plan is not committed either. It lives
  only below the forced `plan.dir` in the main repo, workers read it there by its absolute path
  under `RUNTIME_STATE_ROOT`, and the delivery branch carries no path below `.effective-flow/`.

### Abort handback before implementation

Use this handback only when a workflow must abort after delivery setup but before implementation,
for example when `maintain` finds a red baseline. It is separate from normal completion: do not
mark or archive a plan, commit, ask for or execute a completion action, push, merge or create a
pull request. Preserve all abort diagnostics before lifecycle cleanup.

Fail closed. Mutate only artifacts that the retained run-owned delivery state proves were created
by the current run:

1. **No delivery artifacts:** For in-place execution without delivery, perform no lifecycle
   cleanup. Report the unchanged checkout.
2. **Externally managed state:** For `harness-managed`, user-managed or adopted worktrees and
   branches, perform no lifecycle mutation. Report every retained path or branch and that it is
   externally managed.
3. **Effective Flow-owned worktree:** Only when both current-run creation flags are true, the
   receipt is `effective-flow-created`, and the matching lifecycle record is still `active`, call
   `worktree transition` to `aborted` with the concrete pre-implementation stop reason. Retain the
   worktree and branch for inspection; an aborted worktree is never a cleanup candidate. A
   transition that is not `ok` retains both artifacts and is reported. Do not remove the worktree merely because `HEAD` and the branch tip
   still equal the creation OID. Never compare against a moving remote tip when proving ownership
   or deciding whether any current-run artifact may be changed.
4. **In-place transient branch:** Only when the current run created the delivery branch, freshly
   verify the delivery receipt, clean status, exact branch name and recorded creation OID. Verify
   that the retained original checkout belongs to the same repository and can still be restored.
   Restore the original branch or detached OID first, revalidate its retained receipt, then
   revalidate and safely delete the unchanged transient branch with
   `git branch -d <BRANCH_NAME>`.
5. **Retention and partial cleanup:** Any lifecycle-write failure, dirty state, changed tip,
   ownership mismatch, receipt or registration mismatch, or failed restoration retains the
   affected artifact. Report its exact path or branch and the failed proof or command. If
   restoration succeeds but safe deletion of an in-place transient branch is refused, report
   partial cleanup explicitly and retain that branch. Never force-remove a worktree or
   force-delete a branch in this abort handback.

End the workflow immediately after reporting the abort handback. Do not enter implementation or
normal delivery completion.

### Handback and completion action (completion phase)

Following the workflow's regular completion logic (including completion-condition verification).
The final status switch of the plan file to `Umgesetzt`/`Implemented` and its
archiving is handled by step 1 below at the delivery point – the implementing workflow therefore does **not** set the
status beforehand, but leaves it to this phase (exception: in-place without
delivery, see step 1):

**Update existing PRs:** If the delivery branch already has a pull request
and subsequent changes are needed, those changes are always created and pushed as new
commits on the same PR branch. Existing PR commits are never rewritten at any point of the run:
no `commit --amend`, no rebase of any kind (interactive or not), no squash, no force-push. Where
`creationOid` is a pull-request commit, as on an adopted plan PR, such a rewrite replaces it, so
condition 6 of `worktree-lifecycle` fails and `worktree remove` refuses the worktree; reviewers
also lose the PR's history. New base commits reach such a branch only as a merge commit of
`origin/<base>` into it, pushed normally; no workflow other than `{{SKILL:merge-gate}}` and
autopilot's delivery-base step (`autopilot-delivery-conflict`, within its own bound) makes that
merge. If a normal push fails because of diverged remote history,
stop and report the conflict instead of overwriting history.

1. **Mark the plan as implemented, archive it and take it into the delivery branch:**
   Provided the workflow kept a plan file, this is the **delivery point** at which
   the plan counts as implemented (immediately before the PR is opened or the delivery branch
   is merged). The contract for that — which state the plan is in, what that state's action is,
   where every operation runs, and how the main-checkout copy is cleaned up — is owned by
   `plan-archival`, which every workflow that keeps a plan file loads through its own deferred
   pointer. Hand it the inputs it declares: `EXECUTION_ROOT` and `RUNTIME_STATE_ROOT` from this
   run's verified receipt, `plan.dir`, the plan file's repository-relative path, the plan's complete
   language, the delivery shape, whether hidden mode (`visibility: hidden`) is active, and — only when this run recorded one — the delivery branch's
   creation OID. Marking and move are **committed along with it** by step 2 and are thereby part of the
   PR/merge (implementation documentation). The `.effective-flow/` artifacts stay in the main repo.
   If the workflow kept no plan file, this step does not apply. **Hidden mode**
   (`visibility: hidden`) is the exception: `plan-archival`'s hidden arm marks and moves the plan in the main
   checkout only, takes nothing into `EXECUTION_ROOT`, stages nothing, and contributes no plan state
   to step 2. Under an Automation caller's scored decision mode, `scored-decisions` "Plan
   carry-over" defers that arm to the caller: skip it and report the plan pending archival.
2. **Ensure committed handoff:** Preserve every verified commit already created by the implementing
   workflow, such as `{{SKILL:maintain}}`'s per-group commits. Verify that each expected commit is
   still reachable in order from the exact delivery branch and never amend, squash, reorder, or
   replace it. Then inventory only the uncommitted residual output: known code, test and
   documentation deliverables plus the plan state from step 1. An unselected changed path blocks
   handback rather than being swept into the commit. Under an Automation caller's scored decision
   mode, first run the pre-commit security classification of `scored-decisions`; a `local-only`
   finding stops the handback here, before anything is staged, committed or pushed. A pending
   `harness-branch-reuse` `created` branch is created before the first commit.
   - When residual output exists, stage exclusively its literal known paths, reconcile the complete
     staged set, and record the exact staged-tree OID and pre-commit `HEAD`. Delegate the actual
     commit to `{{SKILL:commit}}` with the full verified execution-location receipt, expected branch,
     declared residual paths and expected tree, plus the literal line `Next steps: suppressed`.
     Resolve `language.git` for the human-readable description and keep Conventional Commit types
     stable. Require the returned commit to be a new child of the expected `HEAD` on the exact
     branch with the expected tree and no unaccounted residual state before advancing the receipt.
   - When no residual output exists but verified earlier commits do, continue without creating an
     empty commit.
   - When neither residual output nor a verified commit range exists, inform the user, safely remove
     only an automatically created empty delivery branch/worktree under its ownership contract, and
     end without PR or merge.
3. **Determine completion action:** Use the unambiguous affirmative current-run action recorded
   during setup first. If it overrides a valid `delivery.completion`, report both the configured
   value and the applied explicit action. If no qualifying explicit action exists and
   `delivery.completion` has a valid value, use it and briefly report that the action came from the
   Effective Flow configuration (project setup ADR). Otherwise ask:

```ask
when: Delivery was active and no valid value for `delivery.completion` is set
header: Completion
question: How should the delivery branch be completed?
options:
  - label: Pull request
    description: Push the branch and create a PR against the base branch via pr
  - label: Merge
    description: Merge the branch locally into the base branch, without a PR
  - label: Branch only
    description: Leave the branch in the local repo, no further action
```

Under an effective `quick` of `candidate-validation` the recorded action is `pr`. Never complete
such a candidate by `merge`: apply "Delivery and report" of that fragment before step 4, and stop
on a later merge request.

4. **Withdraw an Effective Flow-owned worktree:** For hidden local merge, defer this step until
   step 5 confirms and reconciles the delivery. If reconciliation stops, preserve the owned
   worktree and branch through the controlled-stop lifecycle. Otherwise, only when the receipt is
   `effective-flow-created` and the intended changes are durably committed on its delivery
   branch, call `worktree remove` once, with `cwd` and `executionRoot` = `RUNTIME_STATE_ROOT` in the literal
   shape, with the record ID of every
   worktree this step withdraws (an `active` record passes `cleanup-ready` inside the call). Handle each item by the
   lifecycle outcome table, with its denial fallback. The `retain`
   branch policy leaves the delivery branch in the local repository. For `in-place` and
   `harness-managed` receipts, perform no worktree cleanup and create no lifecycle state; leave
   handling to the user or harness. The verified `RUNTIME_STATE_ROOT` is never a cleanup target,
   and local review state there remains intact.
5. **Execute action:** Run this step and every Git, remote-helper and provider-CLI operation it
   performs in `RUNTIME_STATE_ROOT`, per "Rooted operations". Step 4 may already have removed the
   Effective Flow-owned worktree, so an inherited execution directory can be a deleted path; the
   delivery branch and its commits are repository-wide and need no worktree. Never fall back to
   `EXECUTION_ROOT` for this step.
   - `branch` / Branch only: leave the branch, report the name and a note about later
     PR creation, and any `Requirement deltas:` blocked or unplaced line archival reported.
     In hidden mode attach the exact committed branch tip using `pending-record` with the
     archive key and `keep` route under "Hidden delivery". Leave the delta pending until the
     target contains that delivery.
   - `merge`: the target is the recorded resolved local base branch or the explicit
     `delivery.returnBranch`. Pin its local tip as `expectedOid` and the verified delivery
     branch tip as `deliveryTipOid`. Point out when the local target is behind its
     remote-tracking ref. Prepare and apply the exact candidate per "Direct local merge" below.
     Keep the delivery branch and report any failure or repair.
   - `pr`: resolve and record the final delivery-branch head OID after every intended commit and
     require a non-empty verified commit range against the recorded resolved base ref. Delegate to
     `{{SKILL:pr}}` and pass the exact delivery branch, base branch, verified final head OID,
     successful commit-only handoff evidence, the verified `RUNTIME_STATE_ROOT` as its execution
     root, and the workflow/change type
     (`feat`/`fix`/`refactor`/`docs`/`chore` depending on the implementing workflow and effect) as
     a title-type hint, so the PR title carries a valid Conventional Commit type — with a squash
     merge it is the release signal — and the literal line `Next steps: suppressed` on its own
     line, because `{{SKILL:pr}}` returns its result here and the implementing workflow is the one
     that closes this run. Under scored decision mode, run the Automation caller's pre-delivery
     steps first and pass the further lines `scored-decisions` names under "Before `pr`". A
     verification producer (`build`, `fix`, `refactor`) also passes its
     `Verification evidence:` line verbatim on its own line; every other caller passes no `Verification evidence:` line.
     In standard mode, each `Requirement deltas:` blocked or unplaced line from archival is passed verbatim on its own line. In hidden mode run `pending-record` with the archive key and the final `pr` candidate before calling `pr`, then `pending-bind` with its verified PR number after the return. Without a plan, require that both checked no-change verdicts cover the final head's tree and actual target OID. Otherwise report that automatic merge cannot be authorized. Keep all delta diagnostics in the local completion report. Hand
     the base over typed rather than as one bare value: pass **both** recorded results, the resolved base ref and the resolved local base branch, each named as
     such, so the delegated run recomputes neither and needs no arm name beside them —
     "Base-branch resolution" states how a pair identifies the arm that produced it. Freshness is
     the one thing that pair cannot carry: the resolved base ref is a mutable remote-tracking
     name, and this handoff can reach `{{SKILL:pr}}` long after the resolution that recorded it,
     so an `origin` that moved in between would leave the delegated empty-range check and the
     derived title and description reading a base the pull request no longer has. The delegated
     run therefore brings that ref up to date through "Base-branch resolution" itself, immediately
     before it inspects the range; that refresh is not a second resolution and recomputes neither
     result.
     Once `{{SKILL:pr}}` returned the pull request, run "PR review publication" with that pull
     request, whether this run is gated or a non-interactive delegation, and either the workflow's
     residual finding set or its explicit declaration that it has none. It uses the same verified
     `RUNTIME_STATE_ROOT`. This stays inside step 5 deliberately: step 4 has already withdrawn an
     Effective Flow-owned worktree and step 6 restores the checkout to the base branch, so a review
     running after them would have no execution root and would read base-branch content.

```lazy-include
pr-review-integration
when: the completion action created or reused a pull request and the automatic PR review may run
```

Retain the verified source plan/issue association, any established archive move, complete planning
basis already read and actual completion outcome (branch retained, PR opened, or merged), with each
pull request's published-finding count from "PR review publication", across cleanup and returning
delegations as ordinary context, without a new envelope field. The final
emitter uses these in the shared `next-steps` selection even after automatic merge; never rebuild a
source path from a removed execution worktree. Suppressed delegations still emit no block.

6. **Restore checkout:** For in-place delivery that switched the current checkout, after
   successful PR creation or with `branch`, switch back to `delivery.returnBranch` or, with
   `auto`, to the recorded resolved local base branch, provided the working tree is clean.
   Do not switch a reused harness-managed checkout back, including from a branch
   `harness-branch-reuse` created there. If an applicable switch-back fails,
   explicitly report the actual branch as a side effect.

### Direct local merge

Run `node <skill-root>/scripts/delivery-selection.mjs local-merge-direct` at
`RUNTIME_STATE_ROOT` with
`{runtimeStateRoot, localBranch, deliveryBranch, deliveryTipOid, expectedOid, message}`.
`localBranch` is the actual target and `message` is the merge message in `language.git`.
`already-integrated` completes without a Git write. In hidden mode first attach or find the
verified attempt and reconcile its delta before withdrawal. `candidate` names the fast-forward's exact
`targetOid`. On `needs-merge-commit` repeat with `--apply` to prepare a merge commit without
updating any ref, index or checkout. A conflict stops and retains the branch for manual repair.

```lazy-include
requirement-deltas
when: hidden handback uses a captured key or a no-change receipt, or direct local completion has a prepared or already-integrated merge candidate
```

Outside hidden mode apply "Merge-time check" with this workflow as `tool`, `route: local`,
`base: expectedOid` and `candidate: targetOid`. After it passes, call `local-merge-direct --apply`
with the same payload replacing `message` with `targetOid`. In hidden mode attach the archive
key using `pending-record` with the actual `localBranch`, `expectedOld: expectedOid` and
`head: deliveryTipOid`. For a pending delta use `pending-merge` with that exact apply payload.
Verify `already-integrated` and replay its pending record before cleanup. A verified no-delta
record or a delivery without a kept plan follows the existing guarded update.
The helper rechecks the target and delivery tip, refuses a target in use elsewhere or a dirty
target checkout, and updates the actual target by compare-and-swap against `expectedOid`.
If the target was checked out here, Git aligns the checkout to the candidate with its index
lock, without force or overwriting ignored files. Report the resulting checkout and any
`refRestored`, `worktreeRestored` or `mutationMayHaveSucceeded` details on a failure.
A lost compare-and-swap stops without retrying. Report any `Requirement deltas:` blocked or
unplaced line archival reported as information.

### Build user pause

A validated `build-run-contract` `BLOCKED-USER` is a pause inside the same logical workflow. Keep its owned record `active`, pinned to that build-run ID, including a dirty worktree without a plan PR; release every lock before yielding. Run terminal handback/exit handling only at actual DONE, ABORT or failure. Same-agent continuation revalidates the run association, ownership, execution receipt and index/worktree/untracked snapshot before any write. This exception cannot adopt a failed/aborted or foreign worktree.

Returning commit, PR and review handoffs retain the implementing workflow's overview. Apply `shared/subagent-progress.md` for eligible cross-agent relays with each hop's own context; same-session calls integrate directly. Delivery/cleanup receipts, approval gates and terminal joins remain authoritative.
