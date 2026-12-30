# Merging requirement deltas in the delivery branch

## Status

Active

## Context

An approved plan can change capability requirements alongside the code that implements them.
Approval and archival alone do not prove that the approved changes still apply when the delivery
branch is merged. A clean Git merge can combine edits to different scenarios of the same
requirement while leaving the plan's `Base:` hash stale. Conversely, an archived plan can carry a
delta that was never realized in the candidate.

The merge decision therefore needs evidence for the actual target tip and the exact candidate,
not just for the plan or a previous version of the branch. The detailed contract is in
[Requirement deltas](../../src/shared/requirement-deltas.md#merge-time-check).

## Decision

After approval and archival, check the pinned target and candidate commit pair at publication and
merge boundaries. Read the plans and specs from those Git objects, compare approved deltas against
the target under strict preconditions and require their exact realization in the candidate. The
check also detects uncovered spec or retirement changes, missing or altered delta plans, and new
structural failures. Unchanged archives already proven in the target can be skipped. Forge checks
require uniquely attributable same-repository approval of each candidate plan's exact digest;
local checks may also use an exact local approval receipt. Evidence from an earlier pair or a PR
body status line cannot authorize a later merge.

`iterate` and `deliver` recheck before publication or handback. Merge-gate checks again against
its own pinned pair. For diverged tips, the check compares the prospective merge candidate
against the actual target tip. An ordinary content conflict can still allow publication if
the pinned layout proves System-State is absent, the conflict cannot affect delta inputs, and
the check proves the combined result is unaffected. A conflicted spec requires stale-delta
repair. On the ordinary forge route a confirmed behind head returns to bounded base repair, even when
checks are green. After an uncertain outcome on that route, repair requires a fresh read proving
the PR is open and unmerged.

For GitHub and Gitea squash, first require a clean prospective integration of the exact PR head with the
fresh target. On GitHub, check approved affected deltas against that candidate. On a target with
System-State, the same route admits a clean candidate that proves there are no delta changes.
On GitHub the verification repeats that comparison against the historical parent and actual
result; Gitea qualifies no deltas and verifies against the actual parent (see below). Unrelated target
advances can pass without changing the PR head or invalidating its approval. The forge still
enforces strict up-to-date policy. The direct merge request checks the head SHA and uses the
validated PR title as the squash subject. Effective Flow persists a guarded attempt before the
request and checks the historical target, actual parent and result against the approval before
reporting verified delivery or applying issue-state effects. A lost acknowledgement with
insufficient historical evidence stays unverified. Re-entry reconciles the original attempt.
A wrong target, delta mismatch or unknown result blocks closeout, issue mirroring and private
replay. Issue-state reconciliation checks the same attempt, including from linked worktrees that
share the runtime root and when the only delivery evidence available is an implemented archive.

Gitea (tracker provider `forgejo`, plain semver 1.16 or later, which proves the `head_commit_id`
guard) uses the same route for a PR without requirement deltas on a target with System-State.
Any other version string, including Forgejo's `<semver>+gitea-<semver>`, is `provider-unsupported`.
Gitea has no historical target proof: a merged PR's base cannot be changed, but its `merge_pull`
timeline event binds neither a commit nor a ref, so no server record ties the merge commit to the
target at merge time. Verification therefore rests on reachability of the result from the claimed
target tip (`targetEvidence: reachability`), and approved deltas have no verified route on Gitea.
Such a PR hands back with "no verified merge route for approved requirement deltas; a manual
forge merge stays unverified". Hidden Mode names the local-merge handover (`pending-record`,
`pending-merge`) instead.

Other forge routes require an unaffected check and proven System-State absence at both commits
and every possible forward target in the checked head's history. Intermediate commits must also
be clear of delta plan changes that the head reverses. Other merge methods and providers hand
back with `unqualified-merge-route` when the check finds deltas, System-State or cannot prove
its absence. A status read or up-to-date rule cannot pin the target and result tree.

Before the completion question, `merge-gate` asks `forge-squash-eligibility`. On Gitea only, a head
that brings an archived requirement-delta plan the target lacks gets `unsupported` with
`affected-deltas-unqualified-provider`, whatever the System-State at the target, the merge method or
the Gitea version. The gate then runs as `report`, names a manual merge and says that the requirement
delivery stays unverified afterwards. An inconclusive check changes nothing, and condition 13 stays
authoritative. Otherwise, without System-State at the target the answer is `not-needed` and nothing
changes. With System-State, an `unsupported`
answer (`provider-unsupported`, `merge-method-unsupported`, `head-guard-unproven`,
`origin-unsupported` or `object-format-unsupported`) runs the gate as `report`, names a manual
merge and, for `merge-method-unsupported`, `delivery.mergeMethod: squash`. This holds on GitHub
as well.

The Gitea evidence comes from the maintainer's own Gitea, version 28.1.0 (SHA-1, protocol v2):

- **Head guard holds.** A stale `head_commit_id` returns 409 `head out of date` and the PR stays
  open and unmerged. The existing `pr-merge` body binds; no flavor-specific body is needed.
- **Responses.** Success is HTTP 200 with an empty body, so `merge_commit_sha` comes only from the
  PR reread. Refusals are 409 for a stale head, 405 for a conflict or a work-in-progress title, and
  404 for a closed PR; the attempt store accepts all of them. A `PATCH` of a merged PR's base
  answers 201 but leaves the base unchanged.
- **Target proof is partial.** The base is immutable after the merge, but no event records the
  merge commit against the target (see above). There is no follow-up tier that adds one.
- **Result shape holds.** In the fast, three-way-after-target-advance and merge-right-after-push
  cases the result has one parent, its tree equals the local `merge-tree` rebuild, subject and
  body equal `MergeTitleField` and `MergeMessageField`, and no trailers are added. Head, parent
  and result can be fetched by object ID. A later push moves the reread `head.sha`, while
  `merge_commit_sha` stays.
- **Mergeability is not stable.** Right after a push, a reread can report `mergeable: false`
  before `true`, identical to a real conflict. One bounded reread is therefore required, and a
  second `false` is forge policy. A work-in-progress title reads as `draft: true`.

Both local delivery and direct worktree completion check the exact fast-forward or merge candidate
against the actual target's expected old tip, including `delivery.returnBranch`. The target update
uses an atomic expected-old-tip compare-and-swap. If it loses the race, the update stops and the
delivery branch is retained; the caller must refresh the target, prepare and check a new candidate.
Check failures likewise retain the branch and report the failure and repair. A stale delta requires
rebasing the delta and renewed approval before rechecking.

In Hidden Mode, qualified GitHub squash holds the private-state lock from the final precheck
through submission. After verified delivery, replay rechecks private state under its own lock
and must finish before issue observation. Manual recovery for deliveries without a guarded
attempt continues to require independently verified merge lineage.

## Consequences

The checked pair binds the approval and spec comparison to the proposed local integration.
A target or head change requires new evidence. A code-only GitHub or Gitea squash on a
target with System-State uses the guarded route; approved deltas qualify only on GitHub. Other
forge routes still hand back when their System-State absence check cannot pass.

## Review triggers

Review this decision when another forge route can supply equivalent historical proof (for
Gitea, a server record that binds the merge commit to the target), or a
forge can atomically enforce both OIDs and preserve the checked tree. The
[system-state concept](../concept/2026-12-08-living-system-state-and-lightweight-approval.md)
records the broader outcome.
