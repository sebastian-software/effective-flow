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

For GitHub squash, first require a clean prospective integration of the exact PR head with the
fresh target, and check approved affected deltas against that candidate. On a target with
System-State, the same route admits a clean candidate that proves there are no delta changes.
The verification repeats that comparison against the historical parent and actual result. Unrelated target
advances can pass without changing the PR head or invalidating its approval. The forge still
enforces strict up-to-date policy. The direct merge request checks the head SHA and uses the
validated PR title as the squash subject. Effective Flow persists a guarded attempt before the
request and checks the historical target, actual parent and result against the approval before
reporting verified delivery or applying issue-state effects. A lost acknowledgement with
insufficient historical evidence stays unverified. Re-entry reconciles the original attempt.
A wrong target, delta mismatch or unknown result blocks closeout, issue mirroring and private
replay. Issue-state reconciliation checks the same attempt, including from linked worktrees that
share the runtime root and when the only delivery evidence available is an implemented archive.

Other forge routes require an unaffected check and proven System-State absence at both commits
and every possible forward target in the checked head's history. Intermediate commits must also
be clear of delta plan changes that the head reverses. Gitea/Forgejo and other merge methods hand
back with `unqualified-merge-route` when the check finds deltas, System-State or cannot prove
its absence. A status read or up-to-date rule cannot pin the target and result tree.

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
A target or head change requires new evidence. A code-only GitHub squash on a target with
System-State uses the guarded route. Other forge routes still hand back when their System-State
absence check cannot pass.

## Review triggers

Review this decision when another forge route can supply equivalent historical proof, or a
forge can atomically enforce both OIDs and preserve the checked tree. The
[system-state concept](../concept/2026-12-08-living-system-state-and-lightweight-approval.md)
records the broader outcome.
