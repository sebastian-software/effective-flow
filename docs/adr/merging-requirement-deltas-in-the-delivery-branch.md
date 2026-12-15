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
repair. A confirmed behind forge head returns to bounded base repair, even when checks are
green. After an uncertain merge outcome, repair requires fresh confirmation that the PR is
open and unmerged.

An affected forge PR or one whose pinned range contains System-State requires a server route
that atomically compares both the checked head and exact target tip and preserves the checked
candidate tree. An up-to-date rule permits the target to advance to a commit already in the
head's history, where the delta check could give a different result. The current GitHub and
Forgejo routes hand back with `unqualified-merge-route` when the check finds a delta change,
finds System-State or cannot prove its absence. Rebase remains unqualified on this guarded
route because it may change the checked tree. A future route needs evidence of both server-side
checks, including Forgejo's head guard. The ordinary merge and draft-ready paths require an
unaffected check and proven System-State absence at both commits and every possible forward
target in the checked head's history. An intermediate commit must also be clear of delta plan
changes that the head reverses. The guarantee applies to Effective Flow's merge paths.

Both local delivery and direct worktree completion check the exact fast-forward or merge candidate
against the actual target's expected old tip, including `delivery.returnBranch`. The target update
uses an atomic expected-old-tip compare-and-swap. If it loses the race, the update stops and the
delivery branch is retained; the caller must refresh the target, prepare and check a new candidate.
Check failures likewise retain the branch and report the failure and repair. A stale delta requires
rebasing the delta and renewed approval before rechecking.

Hidden mode defers this merge-time check and its replay to work package 8c; it does not call the
helper at this boundary. It is not evidence that the check passed.

## Consequences

The checked pair binds the approval and spec comparison to the proposed local integration.
A target or head change requires new evidence. On the forge, even a code-only PR can require
handback when the branch history contains System-State.

## Review triggers

Review this decision when a forge route can demonstrate atomic enforcement of both OIDs and
preservation of the checked tree, or when hidden-mode replay is implemented. The
[system-state concept](../concept/2026-12-08-living-system-state-and-lightweight-approval.md)
records the broader outcome.
