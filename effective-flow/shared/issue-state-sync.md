## Issue state sync

The issue mirrors the published state of its plans: labels, one status comment, the close. Plan file,
Git and the pull requests stay authoritative. Nothing here changes a plan, and no reader takes a
plan's status or approval from an issue.

Mirror the affected issues with one literal helper call:

```sh
node <skill-root>/scripts/issue-state-sync.mjs apply <<< '{"cwd":"<RUNTIME_STATE_ROOT>","runtimeRoot":"<RUNTIME_STATE_ROOT>","planDir":"docs/plan","baseBranch":"develop","entries":[{"reference":{"issue":12}}]}'
```

- `reference` comes from the plan header alone: `issue` or `externalIssue` of the plan's `plan-lint`
  result, else its `**Issue:** #<N>` or `**External issue:** <id>` line at the commit that holds it.
  **A plan without that header, hidden mode and a dry run make no call.**
- `planDir` is the configured `plan.dir`.
- `baseBranch` is the branch name on `origin`, without `origin/`, that the plan targets: its
  `**Base branch:**` header, else `delivery.baseBranch`, else the repository default branch. With
  `merged` pass the branch the pull request merged into. One call judges only the plans of that
  branch; it keeps the recorded state of every other plan.

`plan` in place of `apply` takes the same input and returns the same writes without performing them.
Pass the plan only as its path, never its text or a digest. The helper reads the configuration itself, computes the expected state from the
repository and the forge, and writes only the difference; a second call writes nothing. Never write
these labels, the status comment or the close by hand.

| Transition                   | Writer                                                                                                       | `event` of the entry                                                        | Effect                                                          |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------- |
| Plan published               | `plan-publication`                                                                                           | none                                                                        | `planned` label, status comment with the plan link              |
| Approval verified or `stale` | autopilot's entry gate, `review <plan>`, `cleanup`                                                           | none                                                                        | `approved` label set, or removed if owned with a note           |
| Implementation starts        | `build`, autopilot, `apply-issues` for delegations                                                           | `{"type":"started","plan":"<path>","branch":"<branch>","pullRequest":<PR>}` | `inProgress` label, branch or draft pull request                |
| Delivery pull request open   | `pr`, also for autopilot and the plan-PR continuation; `apply-issues` for a push to an existing pull request | `{"type":"delivery","plan":"<path>","pullRequest":<PR>}`                    | its link in the status comment                                  |
| Merge into the target        | `merge-gate`, `cleanup`                                                                                      | `{"type":"merged","pullRequest":<PR>}`                                      | close with a reason comment, or a note why the issue stays open |
| Plan discarded               | `cleanup`                                                                                                    | none                                                                        | owned labels removed, note in the comment                       |

`branch` and the `pullRequest` of `started` are optional, `plan` is the plan's open or archive path.
Each transition has one sender per run: under a caller that names itself the sender, the delegated
workflow sends nothing. The calls carry no gate of their own and grant no publication: they write only
what the confirmed publication, start, delivery or merge already states.

**Not mirrored:** a direct `fix`, `refactor` or `docs` run on a plan sends no `started` event; its
issue changes first with the `delivery` event of its pull request.

### Rules the helper applies

- **Published** is a plan on the target branch, in an open plan pull request of this repository, or
  first in its delivery pull request. A local draft writes nothing (`plan-not-published`).
- **Approval** comes only from `plan-approval verify` with the plan pull request, never from a local
  receipt. `absent`, `stale` and `invalid` take the label away; `blocked` changes nothing and is
  reported.
- **Discarded** is a mirrored plan the target does not hold and no open pull request carries. A copy
  whose status cannot be read, and a merge the target does not show yet, leave the plan as recorded.
- **Closing** needs all of: the merged pull request carries a plan of this issue, that plan reads
  `Implemented` on the target, and no other plan on the target outside the archive, in an open plan
  pull request or recorded as open for another target branch names the issue. An open pull request
  that still changes the delivered plan itself keeps the issue open too. An issue reopened after its
  close stays open until another plan's merge. On GitHub, one ever reopened is not closed by a merge
  its status record did not hold as a delivery; it reports `close-undecided` once (beside a foreign
  status comment: each sync) and waits for a person or another plan's merge. An announced close is
  repeated only when it provably never took effect, else `close-undecided` is reported and a person
  decides. A plan without a readable issue header is reported as `plan-header-unreadable`; with
  `named: true` it may be the other open plan and keeps the issue open. This runs unattended too; it
  is the one exception to the rule that such runs transition no issue.
- **Ownership.** The status comment ends with a hidden record, valid only in the runner's own comment
  (`shared/runner-comment-records.md`). It names the labels this mirror added. A label that was there
  before is never recorded and never removed. An owned `inProgress` label goes when the delivery pull
  request closes unmerged. A missing display label is reconciled from the status record; it cannot
  cancel a recorded start. A label whose add an interrupted run left open is added again while it is missing;
  when it is there, it counts as a person's and is reported once as `label-ownership-unknown`. An
  added label whose record could not be confirmed is reported as `label-unowned`: it stays on the issue
  until a person removes it. Beside another login's status comment the helper writes no comment,
  removes no label and does not set `approved`.

### Results

`data.results` holds one entry per issue, with its `plans` (each with its target `base` and `started` state), `reports`,
`settled` (the merges its record holds as settled once every write succeeded, for an external issue
once its instructions are confirmed carried out) and one `outcome`:

| `outcome`              | Meaning                                                                                                     |
| ---------------------- | ----------------------------------------------------------------------------------------------------------- |
| `applied`, `unchanged` | the issue shows the expected state                                                                          |
| `planned`              | `plan` only: `writes` lists what `apply` would do                                                           |
| `partial`              | `failed` names failed writes, `notAttempted` the ones that depended on them                                 |
| `blocked`              | a read failed (`blocker`, `detail`); nothing was written, and the state is unknown, not empty               |
| `skipped`              | `hidden-mode`, `no-tracker`, `reference-of-other-tracker`, `plan-targets-other-branch` or `issue-not-found` |
| `instructions`         | external issue: carry out `instructions` in order over the connection, stop at the first error              |

Report every outcome but `applied`, `unchanged` and `skipped`, a `plan-targets-other-branch` or
`issue-not-found` skip (GitHub reports the issue deleted) and
every `reports` entry in the completion report, with every `data.unreadable` plan, whose issue header
links to nothing, and every `data.ignoredPullRequests` entry, a plan pull request from another
repository. A `plan-targets-other-branch` skip carries `planLinked: true`, the `plan` and its target
`base` (`null` for a malformed header): the issue belongs to this mirror, so no other rule closes it.
None of them fails the run, changes the plan or is retried by hand: the next
transition or `cleanup` repeats only what is missing. A nonzero exit wrote nothing; report its code.

### External issues

**Load on demand:** Read `shared/tracker-target.md`, when the mirrored issue is external and its contract is not loaded yet.

The helper cannot reach an external connection. Read the issue and its comments over it and add to the entry, beside `{"reference":{"externalIssue":"<id>"}}`:

`"external":{"login":"<account of the connection>","phase":"unstarted|started|terminal","comments":[{"id":"<id>","body":"<body>","author":{"login":"<login>"}}],"capabilities":{"commentCreate":true,"commentUpdateById":true}}`

`phase` is the normalized native state; a capability is `true` only when proven. `set-state` names
the configured `tracker.externalStartedState` or `tracker.externalDoneState`. **Before the first
instruction, validate the state of every `set-state` in the list under `tracker-target`; when one does
not resolve, carry out none of the list and report it**, because a comment may already announce the
close. An unset state is reported as `external-state-unset`, and the merge closes the issue once it is
set. `comment-create` and `comment-update` carry the body verbatim, and
`commentId: null` is the comment the list created before. Carry out an `onRefusal` only when the
tracker definitely refused its `set-state`, never after a timeout or an unknown result, and stop then.
No label or other state is ever set. Without both comment capabilities no comment is written, so an
issue a person reopened is closed again when the same merge is mirrored again.
