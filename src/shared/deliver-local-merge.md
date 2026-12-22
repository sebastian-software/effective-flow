## Local merge completion

This fragment carries `{{SKILL:deliver}}`'s local completion path, which its completion rule
selects at step 1.1, and which a resumed record whose `resume.completion` is `local-merge` keeps.
Selection, grouping, the isolated delivery worktree, transfer, validation, the per-group commits and
the ledger run unchanged; the path merges the verified commits into `<localBranch>`, the early
resolution's `data.localBranch`, instead of handing off to `{{SKILL:pr}}`. Its writes go through the
`local-merge` and `local-merge-commit` operations of `scripts/delivery-selection.mjs`, each a dry run
unless called with `--apply`. Neither fetches, pushes or calls a forge, and nothing is pushed even
when `<localBranch>` has an upstream. `delivery.returnBranch` and the merge method are not
consulted: the target is always `<localBranch>`.

### Step 1.1

**Local host policy.** Set it from explicit running-environment evidence only: the run's own host
instructions, tool policy, or runtime information. It is `restricted` only when that evidence
explicitly denies local commits, local merges or ref updates to the base branch, or names another
completion path as the only allowed one. An approval prompt, generic branching advice and project
`AGENTS.md` pull-request conventions are not evidence. `restricted` stops before any fast-forward or
artifact with one notice naming that evidence and saying that nothing was changed by this delivery.

**Checks.** Then call `local-merge {sourceRoot, runtimeStateRoot, localBranch}`, the read-only
preflight shape, never with `--apply`. It requires, in this order: `<localBranch>` a real local
branch (`check-ref-format --branch` and `show-ref --verify refs/heads/<localBranch>`; a tag, a raw
OID, a revision expression or a shadowing tag is `BASE_NOT_LOCAL_BRANCH` with its `reason`, never a
pull-request fallback); no merge, cherry-pick, revert, sequencer or `am` session in the source
worktree (`SOURCE_OPERATION_IN_PROGRESS`); the base checked out in no other worktree and used by no
rebase or bisect in any worktree, the source included (`BASE_CHECKED_OUT_ELSEWHERE`, `BASE_IN_USE`,
each with `worktreePath`); and, with the source on the base, no split or sparse index
(`SOURCE_INDEX_UNSUPPORTED`). An unreadable state counts as present. Each is an early stop before
any fast-forward or artifact. `ready` returns `checkout`, the base-checkout classification:
`source-on-base`, `source-off-base` or `source-detached`; a detached source takes the off-base path.

When the reconciled candidate is empty and the source tree and index are clean, the committed-range
route does not run: one notice says that local completion does not merge already-committed work,
and the run ends.

### Step 6: base update

With `<finalHead>` the final verified head OID, `creationOid` the record's creation OID and
`<deliveryBranch>` the delivery branch step 3.2 created, in a resumed run the record's branch, call
`local-merge` with
`{sourceRoot, runtimeStateRoot, localBranch, manifest, deliveryBranch, creationOid, expectedOid: creationOid, targetOid: <finalHead>}`
as a dry run. A resumed run holds no manifest: in every `local-merge` and `local-merge-commit` call
whose shape carries `manifest` it passes `"ledger":{"recordId":"<RECORD_ID>","sessionId":"<SESSION_ID>"}` in place of `manifest`,
and the helper loads the manifest bound in that record's ledger, which this session must own as an
`active` `deliver` record recording `local-merge` (`LEDGER_UNAVAILABLE` with its `reason`
otherwise); a `localBranch`, `creationOid`, `deliveryBranch` or `deliveryRoot` other than the
ledger's is `INVALID_PAYLOAD`. It first requires `refs/heads/<deliveryBranch>` to hold the
delivery tip, `targetOid` or a merge's second parent (`NOT_DELIVERY_TIP` otherwise), then checks
whether that tip is already in the base (`merge-base --is-ancestor`), then repeats the step 1.1
checks, then the expected base. By `status`:

- `already-integrated`: skip the expected-base rule, the question and the update. In hidden mode
  reconcile any matching pending delivery before removal.
- `ready`: run the merge-time check below, then repeat the call with `--apply`; `applied` goes to removal.
- `base-moved`, from either call: the base-moved rule below.

```lazy-include
requirement-deltas
when: a verified deliver local merge candidate is about to be applied, or an already-integrated hidden delivery needs reconciliation
```

Before each `local-merge --apply`, run "Merge-time check" with `tool: deliver`, `route: local`,
`base: expectedOid` and `candidate: targetOid` outside hidden mode. In hidden mode apply the
local merge under "Hidden delivery" with the same verified candidate and payload. Find a kept
delivery using the verified original source ref and repository. For a matching delta record
attach the actual `localBranch`, `expectedOid` and committed delivery tip before calling
`pending-merge`; its result replaces the direct apply call. With no matching record, or a
verified no-delta record, use the existing guarded local update. Route its `base-moved` through
the same rule with the returned `baseMoved` evidence. A previously uncertain local attempt
first reconciles its saved candidate before taking a fresh merge decision. On a stop keep
the branch and follow "Stops and report". If the first apply finds a moved base, discard its
check evidence.

The base ref moves only by compare-and-swap against `expectedOid`: the creation OID for a
fast-forward, the merge's first parent for a merge commit. A base that was rewound or rewritten
instead of moved forward (`BASE_REWRITTEN`) stops. A fast-forward lands the tree step 4.3
validated, so no further validation runs. Off the base or detached, `--apply` requires the source
still on the branch it was on, or still detached (`SOURCE_CHECKOUT_CHANGED` with `expectedBranch`,
`null` for detached, such as a source that switched onto the base), re-runs the source-operation
and base-in-use checks, then runs only the compare-and-swap `update-ref`, with hooks disabled.

**Source on the base.** `--apply` also aligns the source checkout, the one write to it after its
evidence capture. Under Git's own `index.lock` it updates only the selected index entries to the
delivered head, verifies every entry, skip-worktree and assume-unchanged flags included, against
the captured evidence, re-checks the base-in-use state, source operations, the source `HEAD` and
the selected paths,
moves the base by compare-and-swap with hooks disabled, and renames the lock onto the index. The
source `HEAD` is then the delivered head, a selected `working` state is clean, a selected `staged`
state keeps its unstaged remainder, and every non-selected staged, unstaged, untracked and ignored
path stays byte- and index-identical. A held lock (`INDEX_LOCKED`), a lost compare-and-swap
(`BASE_CAS_LOST`), a moved source `HEAD` (`SOURCE_HEAD_MOVED`), a selected path whose source no
longer holds the delivered blob or mode, or a `working` selection whose index entry is no longer
the one bound when it was selected (`SELECTED_PATH_DRIFT`), and a failed index replacement
(`INDEX_ALIGNMENT_FAILED` with `refRestored`) leave the base unchanged or restore it by
compare-and-swap. A base update whose ref cannot be read back is restored the same way and,
when that fails, reported with `mutationMayHaveSucceeded: true`.

### Base moved

`base-moved` means the creation OID is a strict ancestor of the current base,
`baseMoved.currentBaseOid`.

- **Source on the base, in the run that created the record:** the source was written during the
  run. Stop and keep the branch without asking.
- **Otherwise** (source off the base or detached, or on the base in a resumed run): a non-empty
  `baseMoved.overlappingPaths`, the base's incoming paths since the creation OID that overlap the
  manifest's paths, rename sources included, stops and keeps the branch without asking, naming
  them. Without an overlap, ask:

```ask
when: the local base moved forward since the delivery branch was created and none of its incoming paths overlaps the manifest
header: Base moved
question: The local base branch moved forward since this delivery started, without touching the delivered paths. Stop and keep the delivery branch, or merge it into the moved base?
options:
  - label: Stop and keep branch
    description: End the run; the delivery branch, its commits and its worktree stay for a later deliver run to resume or release
  - label: Create a merge commit
    description: Merge the delivery branch into the moved base in the delivery worktree, validate the merged tree again, then move the base to the merge commit
```

An unanswered or skipped question, or a non-interactive run, resolves to **Stop and keep branch**.
`expectedOid` for the merge is `baseMoved.currentBaseOid`; in a resumed run with the source on the
base it is the fresh source `HEAD`, which must equal that OID and `resume.sourceHeadOid`, the
advanced source `HEAD` the adoption accepted, or the run stops.

**Create a merge commit:**

1. `local-merge-commit --apply` with
   `{manifest, runtimeStateRoot, deliveryRoot, deliveryBranch, deliveryTipOid: <finalHead>, localBranch, expectedOid, message}`
   builds the merge in the delivery worktree with hooks disabled, `expectedOid` as first parent and the delivery tip as second, and
   requires the paths it changes against the first parent to equal the manifest's paths exactly.
   `message` is one line in `language.git` naming only the delivery branch and `<localBranch>`.
   `merged` leaves the worktree detached at `mergeOid`; for `already-integrated`, reconcile hidden
   delivery evidence before removal.
   `MERGE_CONFLICT` (the helper ran `merge --abort` and switched back), `MERGE_PATHS_MISMATCH` and
   `MERGE_PARENTS_MISMATCH` stop.
2. Rerun step 4.3 validation on the merged tree; its result is this delivery's verification
   evidence.
3. After passing and failing validation alike, `local-merge-commit --restore --apply` with
   `{runtimeStateRoot, deliveryRoot, deliveryBranch, deliveryTipOid: <finalHead>, mergeOid}` checks
   that the worktree is clean at `mergeOid` and switches it back to the delivery branch with hooks
   disabled. `DELIVERY_WORKTREE_DIRTY` means validation dirtied the tree: stop without restoring,
   move the record to `failed`, and report it as the dirty-validation stop below. Never force a
   checkout or reset.
4. A failed validation stops after the restore.
5. After a passing one, use the same guarded apply step above with the new `expectedOid` and
   `mergeOid`, including a new pending attempt and `pending-merge` for a matching hidden delta.
   The apply input uses the step 6 shape with `deliveryBranch` and
   `creationOid` unchanged, but `expectedOid` as above, `targetOid: <mergeOid>` and
   `expectedParents: [expectedOid, <finalHead>]`, verifies both parents and moves the base; on the
   base it aligns the source as above, with the merge as the new source `HEAD`. A base that moved again (`BASE_CAS_LOST`) stops: no second question and no second merge.

### Removal

Only after `applied` or `already-integrated`, call `worktree remove` once for the record with
`"integratedInto":"<localBranch>"`; no worktree is withdrawn before. The helper proves the delivery
tip is in `<localBranch>`, removes the clean worktree and compare-and-deletes the branch at its tip.
`BRANCH_RETAINED` (worktree and record gone, branch kept) reports `branch.reason`; it is never
retried or replaced by `git branch -d` or `-D`, and the merge stays. Any other item that is not
`ok`, or a failed call, takes the lifecycle denial fallback to `cleanup-ready`, never `aborted` or
`failed`.

### Stops and report

Every stop reports the helper's stable code with its details and the retained delivery branch, and
leaves the user's work untouched: nothing is stashed, reset, switched in the source or forced, and
nothing is written to a worktree a `worktreePath` names. The local path then works only from the
checkout that has the base checked out, or when no checkout has it. A stop before the base update
keeps the worktree and moves the record with one `worktree transition` to `aborted`, or to `failed`
after a failed merged-tree validation, so it stays resumable or releasable and a later run asks the
question again. A `SOURCE_CHECKOUT_CHANGED` report tells the user to return the source checkout to
`expectedBranch`, or detach it again when that is `null`, before a later run resumes.

The dirty-validation stop (`DELIVERY_WORKTREE_DIRTY`) is the exception: the worktree stays detached
at `mergeOid` and dirty, which neither a resume nor a release accepts. Its report names the
worktree path, `mergeOid`, `dirtyPaths` and the manual recovery: discard the validation output and
run `git switch <deliveryBranch>` in that worktree. Only then can a later run resume or release it.

`mutationMayHaveSucceeded: true` is reported as a base or source index that may already have
changed, naming the base ref and the expected and target OIDs. Never retry it: move the record with
one `worktree transition` to `aborted`. Off the base or detached, a later resume finds the delivery
already integrated and goes to removal, or evaluates the base update again. On the base, the
resume's `source` proof refuses a source `HEAD` moved to the delivered head (`overlap`), so the
report tells the user to check whether `<localBranch>` holds the target OID and then release the
record, whose route is `clean`.

In hidden mode neither the merge message nor a reflog message names Effective Flow or a path under
`.effective-flow/`; the helper's reflog messages are neutral.

In place of a pull-request URL, step 7 reports `<localBranch>`, a fast-forward or a merge commit,
the new base OID and any merge OID, `alignedPaths` for a source on the base, the removal and branch
result, that checkout, merge and reference-transaction hooks were skipped (`hooksSkipped`), and that
nothing was pushed or published; on a stop, the reason and the kept branch.
