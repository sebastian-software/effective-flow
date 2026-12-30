# One integration branch per concept

## Status

Active

Decided on 2026-12-28.

## Context

An unattended concept run implements the work packages of one approved concept
([concept](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md)). The packages build
on each other, and nobody reads or merges a package while the run works. One pull request per plan,
as everywhere else in this repository, would leave a dependent package without the code it needs, or
build a stack of pull requests that nobody is there to merge in order.

## Decision

**One concept has one integration branch and one draft pull request.** The branch is
`<branchPrefix>/concept/<concept name>`, created from the delivery base. While a run works on
it, only the observer changes it; while the run is stopped or closed, `iterate` adds commits at the
user's request. Neither uses force push, rebase or a reset of pushed commits. A push states the remote commit it was checked
against (`--force-with-lease`) and only moves the branch forward, so it never restores a branch a person
deleted or rewound in between. The draft opens after the first finished
package and carries the run's report. The run never marks it ready and never merges it.

- **The plan travels as a commit on a local package branch.** The observer approves a plan and commits
  it alone on top of the pushed integration head, unpushed, and the implementation thread starts
  there. Archival is then the ordinary move. The integration branch receives the plan with the
  finished package.
- **A planning thread starts from a local branch at the recorded commit.** Starting it from the remote
  branch was rejected once several packages run: the observer can push between dispatch and start, and
  the dispatch check would refuse the newer checkout. The branch is local, is named apart from the
  package branches and is deleted once the planning has a result.
- **Packages can run beside each other, but join one at a time.** The observer merges, validates and
  pushes each result by itself. When joining fails by a conflict, a red validation or an outdated
  requirement change and another package was delivered since the implementation started, this is a
  missed overlap: the package goes back once and is implemented alone. See
  [concept run record](concept-run-record.md#amendment-2026-12-30-packages-beside-each-other).
- **A package is `implemented`, then `done`.** `implemented` means that the thread's ledger is closed
  with a verified branch and head. `done` needs proof that the pushed integration branch contains that
  head. A crash between them is repaired by repeating the integration, not the implementation.
- **The delivery base is merged once, at the end.** Each publication check uses the current base, so a
  base that moved without a conflict causes no merge. A base that conflicts with the pushed branch
  brings the end forward: no further package starts, and the run makes its one conflict attempt. A
  conflict that stays is named, and the branch stays without the base. Threads that already run are
  awaited first.
- **A closed run is continued by a new run.** `close` stays final. The new run takes over the finished
  packages, their notes, the branch and the pull request number, and names the run before it. Observer
  approvals are bound to a run ID, so every unfinished package is planned again. A merged or closed
  pull request is not continued.
- **Git work on the branch has a helper of its own**, `concept-integration.mjs`, which is
  deterministic and tested against real repositories. The record stays with `concept-run.mjs`, and the
  forge calls stay outside both.

When no package is finished but approved plans exist, the draft holds the concept, the open plans and
the report; a continued run removes those plans again before its first dispatch.

The observer's steps are in
[`autopilot-concept-integration`](../../src/shared/autopilot-concept-integration.md), the helper's
operations in the [build system guide](../developer-guide/build-system.md).

## Alternatives and tradeoffs

- **One pull request per plan.** Rejected: dependent packages would need each other's unmerged code.
- **Commit open plans to the integration branch.** Rejected: an open plan with requirement changes
  fails the merge check with `delta-plan-unarchived`, so one blocked package would block every later
  push and the merge of the whole pull request. It would also start CI for every plan.
- **Merge the delivery base before each package.** Rejected: the publication check already judges the
  clean combination with the current base, so an early merge changes nothing it can decide.
- **Reopen a closed run.** Rejected: one record would mix two contents of a concept.
- **A pull request per package thread.** Rejected: a package thread ends with a branch, so that one
  session alone publishes.

## Consequences

- The draft collects the work of the whole concept and is reviewed and merged as one.
- A blocked package leaves no code on the branch; its dependents are skipped, the others continue.
- A failed integration rolls the local branch back to the pushed head; the package branch keeps the
  commits.
- After the run's record was removed, a leftover integration branch counts as foreign: a later start
  refuses it until the user deletes or renames it.

## Review triggers

Review this decision when several integrations should run at once, when the observer needs a second
integration checkout, when a concept is delivered in more than one pull request, or when a forge can
carry a stack of dependent pull requests without a person.

## References

- [Concept run record](concept-run-record.md)
- [Merging requirement deltas in the delivery branch](merging-requirement-deltas-in-the-delivery-branch.md)

This is a living decision. Update this file in place when the current policy changes; repository
history preserves earlier states.
