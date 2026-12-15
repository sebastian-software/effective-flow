## Issue implementation lifecycle

This fragment is the provider-neutral contract for an issue that is the implementation basis of
`{{SKILL:apply-issues}}` or remote `{{SKILL:apply-review}}`; receipt-only producers load only
`issue-lifecycle-receipt`. It keeps these facts separate:

- the tracker's native workflow state (unstarted, started, later active, or terminal);
- the started and delivery facts that `issue-state-sync` projects for a linked plan, or the
  verified runner's PR-link comment for an issue without a plan; and
- the pull request's versioned lifecycle receipt, which is the durable handoff to
  `{{SKILL:merge-gate}}`.

**An issue with a linked plan file has no comment stream here.** Its started, delivery and terminal
transitions and its one status comment belong to `issue-state-sync`. The pull request carries
its lifecycle receipt. A failed mirror write, or an external started state that
does not resolve, is only reported for it: the plan file carries the status, so nothing stops. The
PR-link comment is for an issue without a plan.

### Started transition

After issue clarity and the workflow approval are established, but **immediately before the first
implementation delegation**, advance every implementable work item at least to started:

- on the forge, use the linked plan's `started` transition when a plan exists. Otherwise read the
  issue fresh and add the mapped `inProgress` display label idempotently, retaining ownership
  only for a newly added label;
- on an external target, use the freshly validated native state selected by
  `tracker.externalStartedState` under the loaded `tracker-target` contract.

Never move a terminal issue, reopen it, or move a later active state backwards. Already-started or
later-active issues are idempotent no-ops. Skipped, `wontfix`, terminal, container-only, and
failed-before-start items receive no transition. If the required state read or transition of an issue
without a linked plan cannot be proved, stop before delegation and before code changes.

A verified started plan projection or native started/later-active state without a delivery link
or receipt indicates an interrupted delivery. A display label cannot establish that state.
Read its comments and search the current forge exactly once by the exact issue reference.
Exactly one candidate whose repository, issue
reference, and PR relationship all verify may have its pull-request link and receipt restored through
the normal fresh-read and guarded-write paths. Zero or multiple candidates fail closed: preserve the
issue state, branches, and pull requests; list the candidates and the exact manual recovery needed;
never reset the issue to unstarted and never start a replacement implementation automatically.

```include
issue-lifecycle-receipt
```

### Receipt write paths

For a new PR, generate the validated receipt together with the PR body. For an existing PR, read its
body fresh, retain its body hash, merge the normalized items into the one valid receipt, and use only
the helper's hash-guarded `pr-update-body` path. `STALE_WRITE`, an invalid existing receipt, or a
concurrent edit aborts delivery bookkeeping without overwriting prose or silently dropping the
receipt.

PR creation may add the verified runner's PR-link comment for an issue without a linked plan.
When the started transition newly added the `inProgress` role label,
that comment names the label as added by Effective Flow: the post-merge removal accepts no other proof. It must **not** complete a native sub-item or tick a container
checklist. The optional container and mechanism travel in the receipt for post-merge reconciliation.
