---
description: "Turns a confirmed selection of current-session local changes into coherent commits on a fresh delivery branch, then opens a pull request or, when delivery.completion is merge and the configured base resolves as a local branch, merges them into that branch; the source checkout changes only through an optional, user-confirmed upstream fast-forward before selection and, on that local path, the alignment of a source checked out on the base."
catalogHint: "Delivers confirmed local changes as coherent commits in a clean pull request or a local merge."
contextBudget: 964
---

# Effective Flow Deliver

{{STRUCTURE_GATE}}

You turn an exact, user-confirmed selection of local changes into one or more coherent commits on a
fresh delivery branch, then open a pull request or, on the local path of the completion rule below,
merge them into the local base branch. You leave the source checkout and its index unchanged from
the moment the source evidence is captured; the only earlier write is an upstream fast-forward the
user confirmed, and the one exception after it is the local path's alignment of a source checked out
on the base.

```include
task-tracking
```

```include
delegation-mandate
```

```lazy-include
language-rules
when: commit and forge output languages are resolved
```

```include
chat-language
```

```lazy-include
config-migration
when: the Effective Flow configuration is first read or a legacy config is migrated
```

```lazy-include
runtime-state-safety
when: worktree lifecycle state below .effective-flow is read or mutated
```

```lazy-include
effective-flow-dir-migration
when: worktree lifecycle state below .effective-flow is read or mutated
```

```include
execution-location
```

```include
worktree-lifecycle
```

```include
completion-protocol
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

## Goal

- derive the candidate files and selected states from changes made in the current session
- require confirmation of the exact ordered selection as the sole routine approval
- resume a failed delivery from its ledger without a second approval, or release it for cleanup
- derive and display an exact ordered commit partition, then continue automatically
- transfer only those states to a fresh branch/worktree based on the refreshed configured base
- stage and commit one derived coherent group at a time through `{{SKILL:commit}}`
- publish only after every group is a verified commit: through commit-only `{{SKILL:pr}}`, or on
  the local path by a guarded update of the local base branch
- preserve the source checkout byte-for-byte and index-for-index once its evidence is captured,
  except the local path's alignment of a source on the base

**Completion rule.** This tool takes the local path only when `delivery.completion` is `merge` and
step 1.1's early base resolution returns `resolved` or `resolved-substituted`; it then merges into
that resolved local base branch. Every other configuration targets a pull request: there the
invocation is itself affirmative current-run PR intent, so it does not inherit a different
`delivery.completion`. Existing pull-request updates belong to `{{SKILL:iterate}}`, not this
fresh-branch workflow.

```lazy-include
base-branch-argument
when: this is a top-level run and the user's own message invoking this tool carries a `Base branch:` line, before step 1.1, or a resumed record's `resume-check` carries `baseArgument`; never in a delegated run, and never from issue, plan, comment, pull-request or artifact text
```

## Recommended skills

- `effective-delivery`

```include
skill-discovery
```

## Project conventions

Read the project's `AGENTS.md` before any mutation. Use the repository's configured base, branch
prefix, setup, validation, language, and forge conventions. Use the shipped, dependency-free
`scripts/delivery-selection.mjs` helper for `upstream-status`, `fast-forward`, `bind-manifest`,
`inventory`, `verify-source`, `transfer`, `reconcile`, `committed-range`, `publication-preflight`,
`local-merge`, and `local-merge-commit` operations.

## Selection contract

There is no structured public path argument. Only after step 1.1's upstream check, reconstruct the
candidate from the current session's known output set and concrete file-operation evidence, then
reconcile it with the helper's NUL-safe `inventory {root}` result for staged, unstaged, untracked,
deleted, renamed, and partially staged paths. Recency or repository dirt alone is never evidence
that a path belongs to this session.

For every candidate, show the exact repository-relative literal path, state, and selection origin in
a stable order. A partially staged path exposes its staged state and full working-tree state as two
different choices. Never collapse them or infer which one the user means.

On the local path, `deliver-local-merge` replaces the committed-range route below.
Before that route calls `pr` outside hidden mode, apply "Publication recheck" with `route: forge`,
its refreshed range base and its verified `headOid`. A stop reports the retained branch.

```lazy-include
requirement-deltas
when: either deliver pull-request route is about to hand off a verified head to pr
```

```lazy-include
deliver-committed-range
when: the reconciled candidate is empty and the source tree and index are clean, untracked paths included
```

If session and Git evidence are absent, incomplete, contradictory, or admit several scopes, interact
with the user until the exact manifest is clear. The user may identify unstaged or untracked paths in
normal conversation; reconcile every name literally against Git instead of interpreting a glob,
directory, alias, or inferred path. Abort before branch, worktree, index, commit, remote, or forge
mutation when exact agreement cannot be reached.

Always show the complete ordered manifest immediately before asking:

```ask
header: Selection
question: Should exactly this ordered file/state manifest be delivered?
options:
  - label: Confirm
    description: Bind this exact selection and continue automatically through grouping and delivery
  - label: Refine
    description: Correct the files or selected states before any mutation
```

Confirmation binds the helper's internal ordered `selection: [{path, state}]` array, where `state`
is exactly `staged` or `working`; it does not introduce a public structured-input syntax. Reject
paths outside the repository, ignored paths, force-add behavior, directories, globs, aliases, and
untracked symlinks. Preserve a tracked symlink as its link blob and mode without dereferencing it.
Bind each selected state to source `HEAD`, source blob/mode or absence, selected content
digest/blob/mode or tombstone, and both rename endpoints without printing file contents.

This manifest confirmation is the sole routine approval. Its only additions are the conditional
questions of step 1.1, which alone can precede it: the resume and release questions for a retained
`partial-diff` record, the writer observation's provider question, whose unanswered, skipped, or
non-interactive answer stops the run, the publication consent question under a `host-thread`
writer, whose unanswered or non-interactive answer stops the run, and the upstream questions. The committed-range route
replaces it with at most its provider question or its focused publish question. Only the local
path's step 6 base-moved question follows the confirmation; its unanswered, skipped, or
non-interactive answer stops the run. An
affirmative answer authorizes automatic derivation, non-blocking display, validation, and
sequential execution of coherent commit groups, subject to every drift check, invariant,
verification step, and abort boundary below.

## Approach

### 1. Establish immutable source evidence

1. Issue and verify a source execution-location receipt before any operation that may write, with
   repository identity, `EXECUTION_ROOT`, and `RUNTIME_STATE_ROOT`. Then call `worktree inspect`
   without `sessionId`; a call that is not `ok` gets one notice line and the run continues.

```lazy-include
deliver-partial-diff-resume
when: `worktree inspect` lists a record with purpose `partial-diff` and status `aborted` or `failed`
```

Unless a record was resumed, select the completion path and, on the pull-request path, observe the
pull-request writer before any source or delivery mutation. Read `tracker.remoteToolOverride`,
`delivery.completion`, `delivery.baseBranch`, and `delivery.branchPrefix` through the shared
configuration contract; step 1.2 reuses the last two. Only when `delivery.completion` is `merge`,
run `base-branch-resolve` here, without `base-branch-fetch`: `resolved` or `resolved-substituted`
selects the local path into its `data.localBranch`, `fetch-required` the pull-request path without
fetching (step 3.1 keeps the fetch), and `unresolvable` is a deliberate early stop naming the value,
with nothing changed by this delivery. No other completion value resolves the base here, except
that a Base branch argument always resolves here, with its stops.

```lazy-include
base-branch-resolution
when: `delivery.completion` is `merge` and step 1.1 runs its early `base-branch-resolve`, a Base branch argument is resolved, or a resume recomputes the completion path
```

```lazy-include
deliver-local-merge
when: step 1.1's early base resolution selects the local path, or a resumed record's `resume.completion` is `local-merge`
```

On the local path, that fragment's local host policy, which is not the pull-request `hostPolicy`
below, and its `local-merge` preflight checks replace the writer observation below:
`repository-resolve`, the probe, both `publication-preflight` calls and the committed-range route
never run, and the run continues with `upstream-status`.

On the pull-request path, set `hostPolicy` first, from explicit running-environment evidence only:
the run's own host instructions, tool policy, or runtime information. It is `restricted` only when
that evidence names a different PR-creation path as the allowed one or denies the helper's PR write;
an approval prompt for a command is not a restriction, and a Git push capability, a checkout path,
or a generic PR tool is never evidence. Under a `restricted` policy, resolve before the observation
the current visibility as step 1.2 does, and whether this run is a delegated orchestrator or
unattended.

```lazy-include
deliver-publication-preflight
when: on the pull-request path, the host policy is restricted or publication-preflight returns unsupported
```

Only under an `unrestricted` policy, call the remote helper's `repository-resolve` and then its
`probe`, each with `{cwd: <RUNTIME_STATE_ROOT>}`, the context in which `{{SKILL:pr}}` publishes, and
each with `provider` when `tracker.remoteToolOverride` is not `auto`: the provider override is that
configured value, else the answer below, and it is carried on every helper call of this delivery.
On `AMBIGUOUS_HOST`, ask once for `github` or `forgejo` and repeat the call with that answer; an
unanswered, skipped, or non-interactive answer ends the run with one notice naming `AMBIGUOUS_HOST`,
with nothing changed by this delivery. The writer is `{kind: "provider-helper", probe}`: a successful
probe gives `{ok: true, pullRequestCreate}` from its `capabilities.pullRequestCreate` (`null` when
absent); any other error envelope from either call gives `{ok: false, code, pullRequestCreate: null}`
and its structured remediation is retained.

```lazy-include
remote-helper-contract
when: the step 1.1 writer observation calls the remote helper
```

Call `publication-preflight {hostPolicy, writer, source: {branch}}` in writer scope, `branch` the
current branch or `null` when detached. Retain the evidence and the provider override for step 3.3,
`{{SKILL:pr}}`, and the committed-range route's provider question. On `unsupported`, stop with the
early report before any fast-forward, selection, branch, worktree, index, commit, push, or forge
mutation. On `supported` with `transport: "host-thread"`, ask the consent question of
`deliver-publication-preflight` before any fast-forward or mutation.

Then call `upstream-status {root: sourceRoot, fetch: true}` before any candidate is reconstructed.
A failed `upstream-status` envelope (`ok: false`) ends this check with one notice line naming its
error code; continue without an update. A failed or stale fetch, or one
reported as `fetch.skipped`, ends this check with one notice line whatever the state; so do
`detached`, `no-upstream`, `upstream-gone`, `untracked-upstream`, `up-to-date`, and `ahead`, with no
question. Only `behind`, `behind-overlap`, and `diverged` proceed to the fragment below, and only
when the fetch was not attempted, or `fetch.ok` is true and `fetch.stale` is false. A local upstream
(`branch.<name>.remote = .`) is compared without fetching, so its fetch is not attempted.

```lazy-include
source-upstream-sync
when: upstream-status reports behind, behind-overlap, or diverged
```

Only after this check, record the source `HEAD`, branch or detached OID, complete index state, and
worktree state.

2. Resolve `language.git` and `language.forge`. Read `delivery.baseBranch`, `delivery.branchPrefix`,
   `plan.dir`, and `worktree.setup` through the shared configuration contract.
   On the pull-request path `deliver` reports that its explicit PR intent replaces any different
   configured `delivery.completion`; on the local path it reports the local completion into
   `<localBranch>`; it does not change the stored value. Record whether hidden mode
   (`visibility: hidden`, config locator step 0) is active: then no derived commit message, branch
   name, or pull-request title or body may name Effective Flow or reference a path under
   `.effective-flow/`, and this run hands that constraint on to `{{SKILL:commit}}` and `{{SKILL:pr}}`.
3. Resolve and confirm the selection contract above. Invoke `bind-manifest` with
   `{sourceRoot, selection}` and retain the returned ephemeral manifest plus source receipt for every
   later comparison. Do not write it to tracked files or runtime state; only step 4.6 binds it
   into the private delivery ledger.
4. Verify after confirmation that source `HEAD`, the complete source index, and every selected state
   still match the captured evidence through `verify-source {manifest, sourceRoot}`. Drift requires
   a newly displayed and confirmed manifest.

### 2. Derive and display coherent commit groups

Derive candidate groups from the current session's task boundaries and substantive diff
relationships. Present a non-blocking progress update that lists each group in order with its exact
selected paths and tentative Conventional Commit type/effect, then continue automatically without a
commit-group approval or refinement round. Before creating the delivery worktree, validate that the
groups form a complete, non-overlapping ordered partition: every confirmed path belongs to exactly
one group and the ordered union equals the confirmed manifest exactly.

If a path's topic, group, order, or effect cannot be resolved unambiguously, report the exact
unresolved path or decision and abort before staging. Never guess, create a mixed catch-all commit,
silently broaden the manifest, or restore a commit-group question as a fallback.

### 3. Create the isolated delivery branch

```lazy-include
worktree-conflict-stop
when: the `worktree path-resolve` of sub-step 2 of this section for purpose `partial-diff` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and sub-step 4's `worktree path-prepare` has not run
```

1. Revalidate the source receipt and runtime root. Refresh the configured remote base, resolved
   with the Base branch argument when the run has one, and resolve its exact OID before creating
   delivery artifacts. A non-empty `committed-range` read
   `{root: sourceRoot, baseRef: <refreshed base ref>, baseBranch: <resolved local base branch>, knownOids: []}`
   adds one notice line: that committed work is not included in this delivery and never enters or
   replaces the manifest. A failed read adds no notice. On the local path skip the refresh: the
   creation OID is read fresh from `refs/heads/<localBranch>` and stands for the refreshed base in
   every later step, and the read takes `<localBranch>` as both `baseRef` and `baseBranch`.
2. Derive a collision-safe `<delivery.branchPrefix>/deliver/<slug>` name, or `deliver/<slug>` when
   the prefix is empty (the hidden-mode default), as `data.branch` of `named` from `node <skill-root>/scripts/effective-flow-mechanics.mjs delivery-branch-name` with one JSON object on stdin: `cwd` the repository root, `branchPrefix`, `skill: "deliver"`, `text` the confirmed delivery subject, `visibility` the resolver's `data.visibility`, passed verbatim, `excludeNames`. Report `data.originalSlug` and `data.slug` in one line when `data.sanitized`; `prefix-discloses` stops, naming `delivery.branchPrefix` and {{SKILL:setup}}; so do a nonzero exit, an unparsable envelope and `ok: false`, naming the error code — never derive the name by hand.
   Verify the branch and the `worktreePath` that `worktree path-resolve` returns for purpose `partial-diff` are unused in `git worktree list --porcelain`; a branch listed there goes into `excludeNames` for another call.
3. Verify the publication path: call `publication-preflight` in pair scope with step 1.1's
   `hostPolicy`, `writer`, and `source`, `head` the step 3.2 branch, and `base` the resolved local
   base branch. On `unsupported`, stop with the pair-scope report before any branch, worktree,
   index, commit, push, or forge mutation; on `supported`, continue with no question. The local
   path skips this step.
4. Create a fresh branch/worktree from the refreshed base without switching, adopting, stashing,
   cleaning, resetting, or otherwise changing the source checkout, at that `worktreePath` once
   `worktree-conflict-stop` let the run continue and `worktree path-prepare` created its parents. Issue a separate
   `effective-flow-created` receipt with purpose `partial-diff`, record the exact creation OID and
   current-run ownership flags, and write its lifecycle record as `active` with branch policy
   `retain` through `worktree record-init`. Receipt or record failure retains both artifacts and
   stops.
5. Run setup only for the newly owned receipt according to `worktree.setup`, record its terminal
   setup status, then require its tracked tree and index to remain clean. A tracked setup change is
   not selected content and aborts before transfer.

The source may be detached, on the configured base, dirty, or harness-managed. Those states are why
this tool creates its own verified delivery worktree; they never authorize switching or committing
in the source checkout, or writing to it after its evidence is captured beyond the local path's
alignment.

### 4. Transfer and validate the confirmed selection

1. Revalidate both receipts and invoke `transfer` with
   `{manifest, sourceRoot, deliveryRoot, deliveryReceipt: {repositoryIdentity, executionRoot,
headOid}}` in its default redacted dry-run mode. Inspect the planned paths, modes, additions,
   modifications, deletions, and rename endpoints; no file content may appear in its output.
2. Invoke the same `transfer` payload with `--apply` only when the dry run matches the confirmed
   manifest. The helper compares the refreshed base blob with the captured source-HEAD blob. It may
   apply a selected delta directly only when the base is unchanged; otherwise it uses deterministic
   three-way application and fails closed on unresolved content, binary, mode, rename, or
   delete/modify conflicts.
3. Run the repository's established pre-commit validation in the isolated checkout under
   `effective-delivery`'s repository-validation contract; never invent commands.

```lazy-include
validation-environment-unsupported
when: step 4.3's test entrypoint stops at the project's own environment preflight with a report naming a failed check, or a check reports version control unavailable
```

```lazy-include
verification-evidence
when: step 4.3 validation has run, to record its observed checks, and again when step 6 builds the verification record
```

4. Immediately after validation, invoke `reconcile {manifest, deliveryRoot, sourceRoot}` to compare
   every selected content digest/blob and mode plus the complete changed-path set with the confirmed
   manifest. Any selected drift, missing or extra path, different origin, or validation-produced
   change stops and requires a new selection; never silently refresh or broaden the manifest.
5. Revalidate that the source receipt, source `HEAD`, complete source index, and non-selected source
   paths are unchanged. A mismatch retains the delivery artifacts and blocks commit and publication.
6. Call `ledger init` for the record with the bound manifest, step 2's groups in order (each with
   the source path of every rename in it), `base` the resolved base branch and the creation OID,
   the visibility of step 1.2 as the recovery contract maps it, both resolved languages, and
   `completion`: `local-merge` on the local path, else `pr`; with a Base branch argument also
   `baseArgument`, its value, and `baseRef`, the resolved base ref. `written: false`
   (`reason: "size-bound"`) or `INPUT_TOO_LARGE` leaves no ledger: report once
   "resume unavailable for this run", skip every `ledger append`, and continue unchanged. After
   `INVALID_INPUT`, correct the input once; a second `INVALID_INPUT` takes that same path. Any other
   result that is not `ok`, such as `NOT_ELIGIBLE`, `LOCK_HELD`, `NOT_OWNER` or `WRITE_FAILED`, is
   a failure before staging.

### 5. Commit each derived group

Process groups sequentially in their displayed order:

1. Stage only the current group's literal paths in the verified delivery `EXECUTION_ROOT`. Never use
   a repository-wide staging sweep. Reconcile the complete staged path set with exactly that group.
2. Record the exact expected index-tree OID and pre-commit `HEAD`.
3. Delegate to `{{SKILL:commit}}` with the full delivery execution-location receipt, exact branch,
   resolved base, declared group paths, expected index-tree OID, and this literal line:

   `Next steps: suppressed`

4. Require the returned commit OID to be a new child of the expected `HEAD` on the exact delivery
   branch, and require its tree OID to equal the expected index-tree OID. Verify the residual changed
   paths equal the ordered union of all later groups, with no staged residue from the completed
   group. After all checks pass, record the commit with `ledger append`, then advance the
   receipt's expected commit.

If delegation, a hook, tree comparison, receipt validation, or residual comparison fails, preserve
the worktree, branch, verified earlier commits, and remaining uncommitted groups. Report the exact
boundary and expected/actual state; never amend, squash, reorder, delete, or retry successful
commits, and never push or create a PR. A failed `ledger append` is such a failure. A later
`deliver` run offers the retained record for resume or release at step 1.1.

### 6. Publish only the verified commits

After every group is a verified commit, require a clean delivery worktree and a non-empty commit
range against the refreshed base. Record the final head OID and strongest Conventional Commit effect
across the range.

Before PR handoff or withdrawal, apply "Publication recheck" on the standard-mode PR path with
`route: forge`, the refreshed resolved base and the final verified head. A stop keeps the
committed branch and follows the delivery stop lifecycle.
In hidden mode apply the handoff proof under "Hidden delivery" before publication. For a kept
delivery use the verified original source ref for lookup and the final delivery branch for the
new attempt. After publication bind any recorded attempt to the verified PR number.
On the pull-request path, withdraw only the run-owned worktree with one `worktree remove` call for its record, which
removes only the verified clean worktree without force and retains the local branch;
any not-`ok` item or failed call takes the lifecycle denial fallback to `cleanup-ready`.
On the consented host-thread transport, withdraw only after `{{SKILL:pr}}` has returned and
reported the publication thread idle or not launched and `publication worktree: withdraw`; any other report keeps the worktree, takes
that fallback, and carries `pr`'s publication-thread lines. On the local path, `deliver-local-merge`
replaces this withdrawal and the delegation below: no worktree is withdrawn before the base update,
the only `worktree remove` call, with `integratedInto`, follows a successful one, and
`{{SKILL:pr}}` is not called.

Delegate to `{{SKILL:pr}}` from the verified `RUNTIME_STATE_ROOT` with the exact head branch, base
branch, final verified head OID, successful committed-handoff evidence, strongest type/effect hint,
the `Verification evidence:` line built per `verification-evidence`, step 1.1's provider override as
its explicit provider override when one exists, and this literal line:

`Next steps: suppressed`

With a Base branch argument, pass both recorded results in place of the base branch: the resolved
base ref and the resolved local base branch, each named as such.

On the host-thread transport also pass `Publication transport: host-thread`,
`Publication worktree: <absolute delivery worktree path>` and
`Publication request: <record ID>:<SESSION_ID>`.

`pr` may push and create or reuse the exact head/base pull request; it must not stage, commit, create
a branch, or publish a changed OID. On mutation uncertainty, use the exact head/base lookup once and
never repeat a possibly successful creation. A PR failure retains the committed branch and reports
its exact state.

### 7. Report

Report the confirmed selected paths/states, ordered groups, created commit OIDs, delivery branch,
base, pull-request URL (on the local path the merge result or the kept branch, skipped hooks, and
that nothing was pushed), lifecycle result, upstream outcome (state, fast-forward done or skipped, and
skipped `post-merge` hooks when it ran), explicit-PR override when configuration differed, the
`Base:` line of `base-branch-argument` with a Base branch argument, and the final
source-checkout/index comparison. Never report file content or claim that `delivery.completion`
was changed. Emit the `deliver` next-step block last unless this run itself received
`Next steps: suppressed`.

## Abort boundaries

Every helper call must return its normalized `{ok, operation, data, dryRun}` envelope. On failure,
report the helper's stable code, details, and exit code and stop at the operation's mutation
boundary; never guess a recovery or call an unrecognized operation.

- No meaningful selected diff against the refreshed base creates no commit or PR; clean up only
  empty artifacts proven current-run-owned.
- A dirty direct `{{SKILL:pr}}` invocation is not a fallback. Keep the exact manifest in this tool.
- An existing open PR is not updated here; use `{{SKILL:iterate}}` or an explicitly prepared branch
  followed by staged-only `{{SKILL:commit}}` and commit-only `{{SKILL:pr}}`.
- Never treat all current dirt as session-owned, force-add ignored content, dereference an untracked
  symlink, overwrite newer base content, rewrite commit history, or force cleanup.
- On the pull-request path, an unsupported publication path (step 1.1 or 3.3) stops before any
  artifact is created. Never switch or push the source branch, bypass host tool policy, or merge to
  work around it; only the completion rule selects the local merge.
- A failure after artifact creation calls `worktree transition` to `aborted` or `failed` and
  retains the artifacts; a call that is not `ok` is reported with the failed proof.

Returning commit groups and commit-only PR publication retain this run's overview. Eligible
cross-agent reporting follows `shared/subagent-progress.md` with each hop's own immediate-parent
context; same-session calls integrate directly. Keep selected-path, receipt, commit-proof and
terminal checks unchanged; a progress claim grants no publication authority.
