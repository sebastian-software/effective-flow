# Plans only in files, issue state mirrored one way

**Status:** Active

## Context

An issue could be planned in a comment on the issue or in a plan file. The two forms had different
review, approval and delivery rules, and an issue comment has no reviewable diff, no committed
version and no approval view. At the same time an issue showed little of what happened to its plan:
whether one was published, approved, under way or delivered had to be collected from pull requests.
Work package 4 of
[Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md)
settles both.

## Decision

**A plan is always a file.** `plan #<N>` writes one plan file with an `**Issue:**` or
`**External issue:**` header. No tool writes a plan into an issue, and an issue is implemented only
from a published plan file whose [intent approval](human-intent-approval.md) verifies. `plan-issue`
keeps clarification and splitting; its answers live in a marked clarification comment, which is
planning input and never an approval.

**The issue mirrors the published plan, in one direction.** The plan file, Git and the pull requests
are authoritative. `issue-state-sync.mjs` computes the expected issue state from a fresh read and
writes only the difference: the role labels `planned`, `approved` and `inProgress`, one status
comment, and the close. No reader takes a plan's status or approval from an issue. A local draft is
never mirrored, and hidden mode mirrors nothing.

**One writer per transition.** The contract is `src/shared/issue-state-sync.md`; every caller holds
a pointer and its event.

| Transition                 | Writer                                                                                                       |
| -------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Plan published             | `plan-publication`, for `plan` and Issue Buddy                                                               |
| Approval verified or stale | autopilot's entry gate, `review <plan>`, `cleanup`                                                           |
| Implementation started     | `build`, autopilot, `apply-issues`                                                                           |
| Delivery pull request open | `pr`, also for autopilot and the plan-PR continuation; `apply-issues` for a push to an existing pull request |
| Merged into the target     | `merge-gate`, `cleanup`                                                                                      |
| Plan discarded             | `cleanup`                                                                                                    |

**Ownership is recorded, not guessed.** The status comment carries a hidden record that counts only
in the runner's own comment. It names the labels the mirror added, so a label a person set is never
removed. The default names are generic, so the same holds outside the mirror: after a merge,
`merge-gate` removes an in-progress label of an issue without a plan only under the older
`effective-flow-` name or when the runner's own pull-request comment names it as added.

**The mirror closes an issue without a person, in one narrow case.** The merged pull request carries
the issue's plan, the merge went into the plan's target branch, the plan reads `Implemented` there,
and no other open plan names the issue. Delivery pull requests therefore say `Refs #<N>`, so native
closing never fires beside it. The confirmed `Issue done` offer of `merge-gate` stays for issues
without a linked plan.

**A failed write never reaches the plan.** It is reported, recorded in the status comment and
repeated by the next transition or by `cleanup`, the reconciler for everything no run observed: a
failed write, a merge without its gate run, a discarded plan.

## Alternatives considered

- **Keep both plan forms.** Two sets of approval and delivery rules for one artifact.
- **Read status back from the issue.** Labels and comments can be edited by anyone with write
  access, so they would become a second, weaker approval channel.
- **Native closing keywords.** They fire on the default branch only, ignore the plan's status and
  other open plans, and cannot leave a reason.
- **Ask before every close.** An unattended run would leave every delivered issue open.

## Consequences

- An issue carries at most one status comment, updated in place, instead of a comment per step.
- A local receipt never shows on an issue, so `approved` appears only after a confirmation on the
  forge.
- External trackers get the two configured native states and, where the connection can write
  comments, the status comment; no further state and no label.
- A delivery without a pull request, by local merge or a kept branch, is not mirrored. A direct
  `fix`, `refactor` or `docs` run does not mirror its start, only its delivery pull request.

## References

- [Issue state sync operations](../developer-guide/build-system.md)
- [User guide: mirrored plan status](../user-guide/remote-tracker.md#mirrored-plan-status)
- [Human intent approval](human-intent-approval.md)
- [Plan-only unattended publication](plan-only-unattended-publication.md)
