# Troubleshooting and FAQ

Common questions and error patterns around Effective Flow – sorted by topic. If a message leads you
here, check the matching section first before you retry a run.

## "gh: command not found" or "gt: command not found"

The [remote tracker](./remote-tracker.md) and `/effective-flow pr` require, in remote mode, an
installed and authenticated CLI:

- **GitHub** (host `github.com`): install [`gh`](https://cli.github.com/), then
  `gh auth login` or `gh auth status` to check.
- **Gitea** (any other host): install `gt`, the [Gitea CLI](https://gitea.com/gitea/cli/releases)
  (2.1.0 or newer), then log in once per instance with `gt auth login --host <instance URL>` and
  check with `gt auth status`. Only the active account of a host that has an available credential
  counts; with several accounts, select one with `gt auth switch`.

**Upgrading from `tea`:** Effective Flow no longer uses `tea` and does not take over its logins.
Install `gt` and log in once per instance; project configuration stays unchanged
(`tracker.remoteToolOverride` is still `auto`, `github` or `forgejo`, which is the value for Gitea).

If the CLI is missing or not authenticated, Effective Flow deliberately aborts **clearly** instead of
silently falling back to local mode – so you are never left in the dark about whether a
finding was actually created as an issue. Effective Flow offers a fallback to `local` only
if you explicitly agree to it. Afterwards, check with `git remote get-url origin` whether the
right host is detected; for ambiguous hosts (e.g. GitHub Enterprise),
`tracker.remoteToolOverride` in the [Configuration](./configuration.md#block-tracker) helps.

If the message says "the installed gt is not the Gitea CLI (gitea.com/gitea/cli)", another program
named `gt` (for example Graphite's CLI) comes first in `PATH`. Put the Gitea CLI first or remove the
other one.

## "gh is too old" or "gt is too old for the remote-tracker adapter"

The CLI is installed, but below the supported minimum – `gh` 2.0.0 or `gt` 2.1.0. The message
names the `installed` and `minimum` versions. Update the CLI (for example `brew upgrade gh`; for `gt`
take a release from [gitea.com/gitea/cli/releases](https://gitea.com/gitea/cli/releases)) and start
the run again. The check runs at the start of a remote run, so you find out before implementation
instead of at the delivery point.

The Gitea merge-gate operations do **not** raise that floor. They ride on `gt api`, and the flags
they need (`--include`, `--method`, `--input`) are probed rather than versioned: a `gt` without them
reports `pr-status-read`, `pr-reviews-read`, `pr-merge`, `viewer-read`, `issue-close`, `issue-comments-read` and `issue-state-wait` as
`UNSUPPORTED_CAPABILITY` instead of failing the version check, so `gt` 2.1.0 stays the minimum for
every run. Comment creation (`issue-comment` and `pr-comment`) uses the same status-aware API
transport and requires all three flags; if any is missing, creation reports
`UNSUPPORTED_CAPABILITY` before writing. The gate's post-merge read of a linked issue's canonical
planning comment is on that list too: it rides the same `gt api` transport, so it is unavailable
exactly where the issue close is. Without `pr-reviews-read` the merge
gate cannot establish a reviewer's changes-requested
verdict, so it reports that and asks once instead of merging – and never merges at all in a
non-interactive run. Without `issue-close` nothing about the merge changes: only the gate's offered
post-merge terminal transition becomes unavailable for forge issues, which it reports by name and
then continues.

## The external tracker connection could not be resolved

With `tracker.mode: external` (see [Remote tracker](./remote-tracker.md#external-target)), a run
resolves exactly one connection to the tool named in `tracker.externalTool` before its first read.
If that fails, the run aborts before any write and leaves your workflow state intact – it never
falls back to the forge or to a local report, because that would either scatter your issues across
two systems or hide work you asked to publish. Four causes, four remedies:

| Message                 | Cause                                                                     | What helps                                                                                                                     |
| ----------------------- | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Missing tool identifier | `tracker.mode: external` without a non-empty `tracker.externalTool`       | Run `/effective-flow setup` and record the identifier, or set the mode back to `local` or `remote`.                            |
| No connection           | Neither an MCP connection nor an authenticated CLI for that tool is there | Set up the tool's MCP server in your harness, or install and log in to its CLI, then retry.                                    |
| Ambiguous connection    | Several plausible connections and no decisive hint                        | Sharpen `tracker.externalToolHint`: name the MCP server, the workspace, or the team/project key that identifies the right one. |
| Missing capability      | The connection cannot do what a flow needs                                | The message names the capability. Grant the connection the missing permission or scope, or use a connection that covers it.    |

Typical missing capabilities are updating an existing comment – without it the canonical planning
comment cannot stay a single comment – searching issue descriptions, which the finding
deduplication needs, and any way to classify an issue, without which severity, action, and the
lifecycle states cannot be stored. Once the connection is fixed, simply start the run again; it
had not written anything.

## The external started state could not be resolved

Issue-backed implementation needs one writable native state that the selected tracker context
normalizes as started. Effective Flow lists the states fresh immediately before implementation. The
state does not resolve when `tracker.externalStartedState` is missing, stale, belongs to another
workspace or team, is terminal or read-only, or no longer resolves by stable ID or exact accepted
token. A review finding then fails before code changes; an issue with a linked plan is implemented and
the report names the missing transition. It never falls back to matching a display name such as “In Progress.”

If the run reports exactly one qualifying candidate, check its displayed name and stable value,
then run `/effective-flow setup` to discover and persist it through the confirmed before/after
change. An interactive implementation run can use that one value for its current run after asking,
but does not save it. If zero or several candidates are listed, refine
`tracker.externalToolHint` so the connection resolves the intended workspace, team, or project, or
adjust the tracker workflow. Do not copy an arbitrary display name into the ADR.

An issue already marked started without a PR link is handled as an interrupted delivery. Effective
Flow reads its comments and searches the forge once by the exact issue reference. If that does not
produce exactly one verifiable pull request, it keeps the issue state, branch, and existing pull
requests unchanged and starts no replacement implementation. Identify the correct delivery or
retire the interrupted one manually, then rerun `apply`.

## A linked issue remains open after merge

`/effective-flow merge-gate` waits for tracker automation for one fixed 30-second grace period after
a confirmed merge. An issue with a linked plan is closed by the
[plan mirror](./remote-tracker.md#mirrored-plan-status); when it stays open, its status comment says
why, for example another open plan. The gate report names the two cases the comment does not:
`plan-targets-other-branch` after a merge into a branch the plan does not target, and
`close-undecided`, where you decide whether to close it: Effective Flow may already have closed it
before you reopened it, or, on GitHub, the issue was reopened at some point and the merged pull
request was never recorded as its delivery. Run `/effective-flow cleanup` when the merge had no gate run or a
write failed; it revisits every delivery it left unsettled until it settles, but does not find a merge whose commit subject names no pull request number, such as a rebase merge. For any other issue a still-open state does not make the merge fail, and Effective Flow
never closes it forcibly. Read the issue row in the report: it names the first observed next action—an
intentional non-closing `Refs` relationship, open sub-items or checklist entries, the
`needs-planning` path, a still-started external state, or only the terminal tracker
transition when no remaining implementation work is visible.

That last case is the one the gate offers to perform for you, so the row says why it did not. Expect
one of four reasons. The completion verdict was `incomplete` – the report names which criterion by
its position in the criteria section, and which sub-item, checklist entry, or
`needs-planning` classification is still unmet. It quotes no criterion text; you read
the wording at the issue URL.
The verdict was `undetermined` – most often because the issue states no acceptance criteria under an
`Acceptance criteria`, `Akzeptanzkriterien`, or `Done criteria` heading, which is never enough for a
`complete` verdict; add such a section to the issue before the next run, or transition it yourself.
The offer was posed and you declined, or the run was non-interactive and therefore posed nothing. Or
the offer was **unavailable**, which is not the same as an incomplete issue: on the forge the
`issueClose` capability was missing (see the `gt api` note above), and on an external tracker
either a native lifecycle capability or `tracker.externalDoneState` could not be resolved. For that
last one the report lists the observed terminal candidates; check the displayed name and stable value
and persist it with `/effective-flow setup`, exactly as for the started state. An unresolvable
`externalDoneState` never fails a run – the merge already succeeded – it only leaves the issue open.

An `incomplete` issue whose only gap is unticked task-list entries can carry one more note, about
the `Tick & close` offer. It appears only when the missing qualifying review is the sole condition
the issue failed, and it is advice for the next run, since this one has already passed the offer.
On GitHub the report suggests running `/effective-flow review <PR>` on the final head before the
next `merge-gate` run. On a `gt`-backed forge it says the offer is unavailable on this forge, and in
hidden mode that it is unavailable in hidden mode, because a hidden review publishes no summary the
gate could read.

The row also gives you what the issue's clarification comment, or the planning comment of an earlier
version, recorded as **open points** – the
implementation-blocking decisions `/effective-flow plan-issue` left standing there rather than in the
issue body. You get them for every issue the run assessed, whichever next action it named, and their
text is quoted, which no other issue text in this report is: they are report-only, so no verdict, no
offered transition, and no write depends on a word of them, and reading them is the shortest route to
what the issue still needs from you. Three results read differently. Entries are listed, cut at a
fixed cap with the comment URL given for anything longer. A recorded absence says which of three
reasons it is: the comment states its empty section, the comment predates the section and carries
none, or the issue carries no canonical comment at all. Open points reported as unobserved mean the
comment could not be read – because the read is unsupported, on the forge for a missing
`issueCommentsRead` capability and on an external tracker for a connection that exposes no way to
read comments, or because a supported read failed – and that costs nothing but the observation: the
verdict, the offer, and everything the run wrote are exactly what they would have been. An issue already terminal when the grace period
ended is not assessed at all and carries no such line.

If automation simply needs longer, run `/effective-flow merge-gate <PR>` again. For an already
merged pull request, this is observer-only: it repeats receipt validation, tracker observation, the
completion assessment with its offered terminal transition, terminal forge-label cleanup, and
eligible container completion, but not checks, review work,
branch writes, or merge. That makes it the way to pose an offer a non-interactive run could only
recommend. An issue that is already terminal by then is skipped entirely, so the re-entry retries
only the reconciliation the previous run left open.

A parent issue may intentionally remain open for later packages. That alone does not call for
observer-only re-entry. The final recommendation compares the associated canonical planning record
with the completed work: a stale record may lead to `/effective-flow plan #<known-issue>` to
record completion and prepare the next package. Remaining approvals and dependencies still apply;
the recommendation neither updates the issue nor authorizes the next package. If the associated
context cannot be read or resolved, the report names the limitation and offers only a valid generic
fallback, or no option. See [Tool flow](tool-flow.md).

If the report says the issue is unobservable, fix the named external connection or read capability
and use the same re-entry command. If it says the lifecycle receipt is missing, duplicated,
malformed, or mismatched, the pull request still remains merged, but Effective Flow will not infer
issue identities from its prose. Restore the single valid receipt through the issue-owning workflow
or verify and close the issue manually. A native sub-item or checklist entry remains open until its
linked issue is freshly observed terminal. A receipt result of `unavailable (body-not-stated)` means
the forge read stated no body to validate, and `changed` means the read after the merge no longer
showed the receipt the run started with. The merge stands in both cases: run
`/effective-flow merge-gate <PR>` again on the merged pull request, and observer-only mode observes
its issues through the current receipt, provided that receipt reads as valid.

A report of a missing receipt is also expected for two kinds of pull request. One is a pull request
created before `autopilot` and the plan-pull-request continuation began to write a receipt. The other
is one recovered by a direct `/effective-flow pr` run after a failed finish of a continued plan pull
request, because that run rebuilds the description without a receipt. Both stay legacy and re-entering
`merge-gate` does not change that: run `/effective-flow cleanup`, which closes an issue whose plan was
delivered, or close it by hand once its acceptance criteria are met.

## Worktree conflicts and uncommitted changes

By default, Effective Flow works in a separate [worktree](./worktree-and-delivery.md) and does not
touch your current checkout in the process. The one file it may remove there is the redundant,
still untracked copy of a plan file it has archived, and only once the archived state is safely in
the delivery branch and that copy has not changed in the meantime. Two situations still lead to a
follow-up question instead of an automatic continuation:

- **Uncommitted changes in the main checkout**, when delivery is to happen without a worktree
  as an exception (`worktree.enabled: false`): Effective Flow never stages, stashes or overwrites
  these changes silently. Commit or stash them manually, or let the implementation run
  regularly in the default worktree.
- **Removing the worktree fails**, because uncommitted remnants still lie within it: the
  worktree then deliberately stays in place, and Effective Flow reports the path. Check the remnants
  manually (`git -C <worktree-path> status`) and commit or discard them before you retry
  `git worktree remove <path>`.

A merge conflict on completion (`delivery.completion: merge`) is likewise never
resolved automatically: Effective Flow stops, leaves the delivery branch in place and informs you, so you
can resolve the conflict deliberately. Conflicts are resolved in two places only:
[`/effective-flow merge-gate`](./tools-deliver.md#resolving-a-conflict-with-the-base), for a
conflict between an open pull request's head branch and its base, and
[`/effective-flow autopilot`](./tools-automation.md), which makes one attempt for a conflict between
its delivery branch and the base before it opens the draft pull request and publishes the draft
unchanged if that attempt fails. Both resolve in a delegated worker whose result is verified before
anything is committed. `mergeGate.conflictResolution: off` switches both off.
A [concept run](tools-automation.md#concept-runs) makes the same single attempt at its end.

## Worktree provisioning stopped: location conflict

Effective Flow stops with the message "Worktree provisioning stopped: the resolved worktree location
conflicts with a location rule of this environment" when your loaded instructions (system context,
`CLAUDE.md`, `AGENTS.md` or host runtime information) forbid the location it would use for a new
worktree and you have not declared another one. Nothing is created. Set
`EFFECTIVE_FLOW_WORKTREE_BASE_DIR` to an allowed directory in the user-level settings of your host
and start a new session; see
[Machine-level worktree location](./worktree-and-delivery.md#machine-level-worktree-location).
An interactive run offers exactly this or an abort. A non-interactive run ends with
`ABORT: worktree-location-conflict`, and `autopilot` records a `worktree-location-conflict` blocker
and publishes nothing, no draft and no appendix, except at its delivery-base attempt, which only
leaves the base conflict unresolved. The message and every published text omit the path
and the instruction; both appear only in the local report.

Errors with the variable set stop just as early: `WORKTREE_BASE_INVALID` (relative, missing or not a
directory), `WORKTREE_PATH_UNTRUSTED` (writable by others or a symbolic link below the base),
`WORKTREE_PATH_EXISTS` (the target path exists already) and `WORKTREE_SANDBOX_DENIED` (the sandbox
denies a write in an existing parent directory, which Effective Flow tests with a probe directory it
removes again, or creating the parent directories below `.effective-flow/`). An external
`worktree.baseDir` or `applyReview.worktree.baseDir` outside `.effective-flow/` passes the same
checks without the variable, too: a missing or non-directory one stops with
`WORKTREE_BASE_INVALID`, whose details name the configuration key, and an untrusted one with
`WORKTREE_PATH_UNTRUSTED`.

## Cleanup keeps a linked worktree

[`/effective-flow cleanup`](./tools-setup.md#effective-flow-cleanup) always reports every remaining
linked worktree except the repository's main worktree. The report gives the checkout identity,
inspection or lifecycle status, the specific reason for retaining it, and a safe next step.
Retention is intentional whenever Effective Flow cannot prove that normal removal is safe.

| Reported state or reason                        | What it means                                                                                                                                                                                                                 | Safe next step                                                                                                                                                                             |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `active`                                        | Work may still be running, or the owning run may have ended unexpectedly, for example in a crash.                                                                                                                             | Check whether the owning workflow is still running and inspect the worktree before changing anything. Age alone is not evidence that it is finished.                                       |
| `aborted` or `failed`                           | The run stopped before it could mark the worktree safe for cleanup.                                                                                                                                                           | Inspect `git -C <worktree-path> status`; recover or commit wanted changes, or discard them deliberately outside the automatic cleanup path. For a `merge-gate` worktree, see the next row. |
| Stopped `merge-gate` worktree with `blockers`   | A `merge-gate` run stopped as `aborted` or `failed`, and cleanup could not prove that removing its worktree loses no commit. The entry lists its `blockers`.                                                                  | Resolve each blocker as described below the table, then run cleanup again.                                                                                                                 |
| Dirty checkout                                  | Tracked, untracked, or submodule state, an ignored file at a delivery file's place, a hidden (skip-worktree or assume-unchanged) change, or a kept `.effective-flow-release-*` quarantine would make ordinary removal unsafe. | Inspect the status and secure or intentionally discard the remaining work. Then run cleanup again.                                                                                         |
| Locked worktree                                 | Git or another workflow has marked the worktree as unavailable for removal.                                                                                                                                                   | Identify who owns the lock. Unlock it only after you have verified that no workflow or external process still depends on it.                                                               |
| `cleanup-in-progress` or lifecycle lock         | Another cleanup actor claimed the record, or a previous attempt stopped after claiming it.                                                                                                                                    | Inspect the recorded owner and timestamp. Do not break the lock or claim merely because it looks old.                                                                                      |
| Prunable or missing worktree path               | Git registration and the filesystem no longer agree.                                                                                                                                                                          | Inspect `git worktree list --porcelain` and reconcile the Git metadata manually. Cleanup never runs a broad `git worktree prune`.                                                          |
| Missing lifecycle record                        | Effective Flow cannot prove ownership or a safe completed run.                                                                                                                                                                | Treat the worktree as user-managed. Inspect and resolve it manually; cleanup does not adopt legacy worktrees from a path or branch pattern.                                                |
| Schema-invalid lifecycle record                 | The record file fails its schema, so nothing in it is trusted. Cleanup retires it itself once its worktree is gone; a blocked entry shows its `schemaReason` and `blockers`.                                                  | Resolve a blocker as described below the table, then run cleanup again. For a blocker not described there, reconcile manually.                                                             |
| Receipt, branch, commit, or repository mismatch | Current Git state no longer matches the record that created the worktree.                                                                                                                                                     | Verify the repository and checkout history manually. Preserve the worktree until you understand the mismatch.                                                                              |
| Harness-managed or user-created                 | Effective Flow does not own cleanup for this checkout.                                                                                                                                                                        | Use the owning harness or your normal Git workflow to manage it.                                                                                                                           |
| Cleanup is running in this worktree             | The current execution worktree cannot safely remove itself.                                                                                                                                                                   | Let cleanup finish, then run it from the main checkout or another safe execution location if this worktree should be reconsidered.                                                         |

A stopped `merge-gate` worktree is the one `aborted` or `failed` worktree that `cleanup` can release
itself, after your confirmation, besides a kept Issue Buddy `issue-planning` worktree whose preserved
plan is gone or already archived as Implemented on the base (the `Superseded` question). When it cannot prove that removal loses no commit, it keeps the
worktree and its head branch and reports a `blockers` entry for each failed check:

- `unpushed-commits`: the head branch holds a commit that is on no remote-tracking ref. Push the
  branch, or drop the commits deliberately. Cleanup does not fetch, so run `git fetch` yourself if a
  push is not reflected yet.
- `in-progress-operation`: a merge, cherry-pick, revert, rebase or sequencer operation is still in
  progress in the worktree. Finish or abort it with Git.
- `proof-unavailable`: a Git call of the proof failed or timed out, so cleanup fails closed. Fix the
  repository or its access, then run cleanup again.

See [Merge-gate checkout](./worktree-and-delivery.md#merge-gate-checkout) for what the proof checks.

A schema-invalid lifecycle record whose worktree is gone needs nothing from you:
[`cleanup`](./tools-setup.md#effective-flow-cleanup) offers it as an `invalid-record` item and
deletes only the record file after your confirmation, keeping every branch. Only a blocked one needs
manual work. Its entry carries `blockers`:

- `worktree-present`: the recorded worktree is still registered and present. Cleanup never removes
  it, because nothing in an invalid record proves that the checkout at that path is still the one
  its run created. Inspect it with `git -C <path> status`, secure anything you still need, remove it
  with `git worktree remove <path>` (without `--force`; Git refuses a worktree with changes), then
  run cleanup again. It now offers the record as `absent`.

Any other blocker, for example `recorded-elsewhere`, `half-gone` or `record-locked`, means cleanup
cannot prove that retiring the record is safe: reconcile the Git registration, the directory and the
record by hand, and never break a lock merely because it looks old.

An `aborted` or `failed` worktree that a run on a
[published plan's pull request](./worktree-and-delivery.md#continuing-on-a-published-plans-pull-request)
left behind can be resumed instead of recovered by hand: run the implementing tool on the same plan
again, and it adopts that worktree when exactly one lifecycle record matches and every fresh check
passes. Otherwise it stops and names the retained worktree.

A `deliver` run that failed after its first commit keeps its branch, its verified commits and the
remaining uncommitted groups. Run `/effective-flow deliver` again in the same checkout: it offers to
resume that delivery without asking for the selection again, or, when it cannot be resumed (for
example because the visibility is weaker or the branch history differs), to release it for cleanup.
A release keeps the branch; run `/effective-flow cleanup` afterwards to remove the worktree. A
failure before the first commit can only be released. If the source checkout or the worktree changed
and the worktree still holds changes, release is refused too: restore the source checkout or clean
the worktree by hand, then run `deliver` again. The same holds when a kept
`.effective-flow-release-*` quarantine from an earlier failed release is in the worktree (it holds
the only copy of those files, so recover them from it by hand), when an ignored file stands where a
delivery file belongs, or when a hidden (skip-worktree or assume-unchanged) file differs from index
and `HEAD`; cleanup refuses such a worktree as well. While a release or resume runs, it holds the delivery
worktree's Git index lock, so a Git command there that stages content fails with `index.lock: File
exists`; run it again once `deliver` has finished. A lock left behind by a killed run makes the next
release or resume refuse with nothing changed: remove that `index.lock` by hand once no Git process
runs there. Details: [Resuming or releasing a failed delivery](./worktree-and-delivery.md#resuming-or-releasing-a-failed-delivery).

If normal `git worktree remove <path>` fails, the lifecycle remains `cleanup-failed` with the
reported error. Fix the concrete cause and rerun cleanup; it rechecks ownership, the receipt, Git
registration, branch, status, lock, and lifecycle before retrying. If the worktree was removed but
its lifecycle record or temporary component branch remains, the report calls this partial cleanup.
A local delivery branch is deleted only when you confirm it as a `branch:` item and cleanup proves
its content is in `origin/<base>`; the others are kept, and the dry run and report give each one's
reason. For `not-proven` or `base-ref-missing`, run the `git fetch` shown in the entry's hint and
rerun cleanup; for `recorded`, `checked-out` or `in-use`, let that run finish first. A deleted
branch can be restored with the `git branch` line in the report until garbage collection. A
temporary `apply-review` branch is removed only
when integration is proven and `git branch -d` accepts it, or when `apply-review` proves every
component commit by patch-id. Otherwise the branch stays and the report lists it as
`BRANCH_RETAINED`: the worktree and its lifecycle record are already deleted, so delete or keep the
branch yourself after checking the listed unproven commits.

Cleanup does not use a timeout, heartbeat, or stale-after rule, so it never reclassifies `active`
or `cleanup-in-progress` state based on age. It also never uses `--force`, `git branch -D`, or a
broad prune operation. These limits preserve recoverable work after a crash or interrupted run.

## `deliver` stopped before merging into the local base

[Local merge completion](./tools-deliver.md#local-merge-completion) reports a stable reason and keeps
the delivery branch; nothing is pushed and none of your work is stashed, reset or switched.

- **The base is checked out in another worktree**, or a rebase or bisect uses it: the local path
  works only from the checkout that has the base checked out, or when no checkout has it. The report
  names that worktree's path. Run `deliver` again from the checkout that has the base, or switch that
  worktree away from it first; `deliver` writes nothing there.
- **The base is not a real local branch** (for example a tag or a commit ID): set
  `delivery.baseBranch` to a local branch name with [`/effective-flow setup`](./tools-setup.md).
  `deliver` never falls back to a pull request here.
- **A merge, cherry-pick, revert or `am` is unfinished in your checkout, the index is split or
  sparse, or `index.lock` is held:** finish or abort that operation, or wait for the other Git
  process, then run `deliver` again.
- **The base moved with changes to delivered paths:** running `deliver` again stops every time.
  Merge the delivery branch into the base yourself, then run `deliver` again: from a checkout off
  the base, a rerun finds it already integrated and cleans up; if your checkout is on the base, the
  rerun refuses the advanced source, so check the base ref and release the record instead. Do not
  rebase the delivery branch: that breaks the ledger's
  history proof. A moved base without overlap is offered as a merge commit.
- **`NOT_DELIVERY_TIP` or `SOURCE_CHECKOUT_CHANGED`:** the delivery branch no longer holds the
  delivery tip, or (off the base) the source checkout left its branch before the update. For the
  second, return the source to the branch the report names as `expectedBranch`, then resume.
- **A merge conflict, or a merged tree that fails validation:** the branch stays; resolve it
  deliberately, as for any completion conflict above.
- **Validation left the delivery worktree dirty:** `deliver` stops without restoring it and reports
  the merge commit and the dirty paths. Discard the validation output and switch the delivery
  worktree back to its branch yourself; only then can a later run resume or release the record.

A stopped delivery can be resumed or released like any other
[retained delivery](./worktree-and-delivery.md#resuming-or-releasing-a-failed-delivery), and the question about a moved base
is asked again. A project that wants pull requests instead sets `delivery.completion: pr`.

## "The clarification gate was not passed"

Before an implementing tool (`build`, `fix`, `refactor`, `docs`, `apply`) actually implements a
plan file, an issue or a review finding, it checks whether the basis is **fully
clarified**. The gate fails in particular when:

- the plan file still contains an "Open points" section with real entries (the former spelling
  "Open Points" remains readable),
- measurable acceptance criteria are missing or are formulated without a concrete check,
- points marked as assumptions substantially affect the behavior, the scope or the risk of
  the implementation,
- an issue or finding does not describe the desired implementation independently enough to
  work through it without a follow-up question.

This is **not an error**, but a deliberate safeguard against implementation on the basis of
assumptions. In this case, Effective Flow does not abort mid-implementation, but points
back to the clarification:

- a plan file goes to [`/effective-flow plan`](./tools-understand.md) or its deeper review
  (`/effective-flow review <plan file>`),
- an issue or finding goes to [`/effective-flow plan-issue`](./tools-understand.md) for its open
  questions, then to `/effective-flow plan #<issue>`.

Add the missing information there and then call the implementing tool again.

## Wrong or mixed language in Effective Flow artifacts

A new plan—including its header fields, sections, review, open points, and status marker—uses
`language.workflow` from the [project-setup ADR](./configuration.md#block-language). Local review
and investigation reports use the same setting. Existing artifacts retain their recognizable
language unless you explicitly request a translation, so changing the project configuration does
not rewrite earlier files.

Other surfaces intentionally may differ: remote issues and comments and PR bodies use
`language.forge`; commit descriptions and Conventional-Commit PR titles use `language.git`.
Each missing artifact-surface override inherits `language.project`, which itself defaults to `en`.
An invalid `de`/`en` value is reported and ignored in favor of the next fallback rather than
guessed. The reply language is a separate question with a separate key; see the next section.

Use [`/effective-flow setup`](./tools-setup.md) to inspect and change these values. If only a
legacy `plan.markerLanguage` row exists, Effective Flow can still read it as a temporary workflow
fallback and setup offers a confirmed migration; writers never create the old row. A repository
without language settings may temporarily infer the workflow language from existing plans only
when plan prose and markers are consistently German or English. Mixed or contradictory plans are
not a valid signal. If one existing artifact is itself mixed or unclear, clarify its intended
language before asking Effective Flow to edit it.

## Effective Flow answers in the wrong language

The language a run speaks to you in is `language.chat`, not `language.project` and not any
artifact surface. Three results surprise people, and none of them is a bug:

- **It answers German although you wrote English** (or the reverse). A configured `language.chat`
  outranks the language of your message; that is what the key is for. Only an explicit request in
  the message itself beats it. Change or remove the row with
  [`/effective-flow setup`](./tools-setup.md).
- **One run mixes both languages.** The key covers what the run says itself, including the
  next-steps block and the session-title label. Reports from delegated workers and notices from
  agents are relayed word for word, so they arrive in the language they were written in. The tool
  catalog, `/effective-flow version`, and the `pr-review` deprecation notice appear before any
  configuration is read and stay on the language of the conversation.
- **Setting the key seems to do nothing.** Check the spelling of the value: only `de` and `en` are
  valid, and an invalid value is reported and then treated as if the row were absent — which means
  mirroring the language you write in, not falling back to `language.project`.

Leaving `language.chat` out is the default and is not inheritance: replies mirror whatever
language you write in, and `language.project` is reached only when that language is unclear.

## Checking whether the setup is healthy

Run [`/effective-flow setup status`](./tools-setup.md#status). It reports, without changing
anything, where the configuration comes from and what is wrong with it, whether `.effective-flow/`
is ignored correctly, which central domain skills are missing or disabled and which tools fall back
because of it, and whether a newer Effective Flow release is published. Each problem names the
setup form or manual step that fixes it.

## There is no project-setup ADR

Without an ADR, a hidden configuration or a transitional legacy source, the repository is not
prepared, and most tools stop. Run [`/effective-flow setup`](./tools-setup.md) and choose one of the
three common profiles after the Chat question. For a repository that already holds code, `setup`
hands its settings to [`flow-upgrade`](./flow-upgrade.md), which writes the configuration with the
migration; see [Prepare your repository](./getting-started.md#prepare-your-repository). Individual
keys you leave unset use the [safe defaults](./configuration.md#safe-defaults-at-a-glance).

Use `/effective-flow setup express` explicitly when you intentionally want the safe defaults plus
existing values after one before/after confirmation. Use `/effective-flow setup guided` when you
need per-key configuration, including an explicit GitHub/Gitea provider override or base that
Profile mode cannot verify without guessing.

If a convention-file marker exists but points to a missing ADR, Effective Flow reports the stale
marker and continues through the default-path scan and other fallbacks. Run setup to correct the
marker once you have chosen the intended ADR location.

## Getting rid of old `.firmo/`/`.sf-plugin/` directories or `firmo-` labels

Effective Flow migrates project-local legacy data (`.firmo/`, `.sf-plugin/`, `firmo-` labels)
**non-destructively**: it copies when needed and reads the old data as a fallback, but never
deletes it on its own. So if legacy directories, an untracked `.firmo/config.json` or
`firmo-` labels remain after a migration, that is **not an error**, but intentional.

For the final cleanup, use [`/effective-flow cleanup`](./tools-setup.md): it first shows an
inventory and a dry-run preview, asks before each deletion, removes tracked files via `git rm`
(recoverable through Git history), and removes untracked directories only after explicit
confirmation. The same run also inventories linked worktrees and ends with the mandatory
remaining-worktree report described above. It does not commit and does not create a backup – you
bring the staged changes in afterwards with [`/effective-flow commit`](./tools-deliver.md).

## The tool did everything itself instead of delegating

Symptom: a tool that names a worker role (for example the implementer inside `build` or `fix`)
reads the codebase, writes the change, and reports completion without ever mentioning that worker
in the transcript – the orchestrator did the work inline instead of delegating it.

Effective Flow's delegation mandate makes invoking a tool your standing request for internal
delegation, so a host default that discourages unrequested sub-agents does not apply inside a
run. Delegating to a named worker role is mandatory, and delegating an analysis or exploration
step is the default. If the orchestrator still does everything inline without saying so, that is
exactly the defect the mandate exists to remove and is worth a bug report with the transcript.

A legitimate, disclosed inline fallback looks different: the tool states in one visible line that
no sub-agent mechanism was available, or that a delegation was declined at runtime, before it
continues inline. A single trivial step – one known file, one lookup – also stays inline by
design and needs no disclosure. See also the next entry, "A workflow cannot resolve a worker",
for the related but distinct case where delegation fails because the worker contract itself is
missing rather than skipped.

## A workflow cannot resolve a worker

First identify the installation path:

- **DALO:** confirm that the source and skill are selected as shown in
  [Getting started](getting-started.md#preferred-dalo), then run `dalo sync` again.
- **Skills CLI:** repeat the command for your harness from
  [Getting started](getting-started.md#alternative-skills-cli).

For either manager, no agent sidecars are expected. The installed skill must contain
`workers/effective-flow-*.md`. Effective Flow loads only the selected contract and delegates it
through the harness's built-in general-purpose subagent mechanism. A host without that mechanism
is unsupported for worker-dependent portable workflows; the tool should state this clearly
rather than silently continuing.

## A run stopped as "waiting for capacity"

A validation command was refused for temporary lack of capacity (the execution environment
documented that it never started) and did not start within the
[`validation.capacityWaitBudgetMinutes`](configuration.md#block-validation) window, which is 120
minutes by default. The run did not fail: it keeps its branch, worktree and plan, pushes and merges
nothing, and its report names the unfinished gate, each refused command with its attempts and the
exact re-entry. `build`, `iterate`, `merge-gate` and `autopilot` all stop this way, and a workflow
that started another one passes the stop on.

Once capacity is back, follow the local report's re-entry command with its `Capacity resume:` line.
Autopilot points you to the retained workflow or delivery-base attempt; do not start a new run.
The workflow verifies the retained inputs before repeating the interrupted gate with a fresh wait
window. If it cannot prove the inputs are unchanged, it revalidates or stops for reconciliation
instead of trusting earlier results. Pull request text carries only
`not executed (capacity); attempts: <n>`; commands and paths stay in the local report.

A long gate that the top-level session started in the background and the environment refused to
start is retried the same way. Where the tool has no waiting-for-capacity stop (`fix`, `docs`,
`review`, `maintain`), the gate then counts as not run and is reported as `not executed (capacity)`.

In a [concept run](tools-automation.md#concept-runs), the end of the window first starts a capacity hold: the
thread or session keeps its run open and makes one attempt every 30 minutes, for at most 12 hours (no
hold with a budget of `0`, and none in a local run on Codex, which pauses the package until your next
start). If capacity is still missing, the work is kept, no pull request is opened and the report says
that capacity was missing, which is not a blocker. `fix` and `docs` offer no automatic re-entry here;
they name the kept work.

## A concept run does not start

The start of [`autopilot <concept-file>`](tools-automation.md#concept-runs) writes nothing until
every check passed. The refusal names the reason:

| Refusal                                                      | Fix                                                                                                            |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------- |
| `run-approval-missing` or `concept-changed`                  | Run `/effective-flow review <concept-file>` and answer **Approve for an unattended run**.                      |
| Another concept or work-package problem                      | Fix what it names with `/effective-flow review <concept-file>`, then approve again.                            |
| `hidden-mode`, `visibility-invalid`, `delivery-base-invalid` | Correct the named setting with `/effective-flow setup`.                                                        |
| Another host or an unsupported runtime mode                  | Start it on T3 Code in a new thread with `full-access`, or in Claude Code or Codex in the mode named below.    |
| Thread not opened by a person, or another repository         | Open a thread yourself in this repository's T3 project and run the command there.                              |
| `inside-t3-code`                                             | Start a new T3 Code thread with `full-access`, or a terminal outside T3 Code.                                  |
| `session-headless`                                           | Start an interactive Claude Code or Codex session; `claude -p` cannot run a concept.                           |
| `session-id-missing`                                         | Update Claude Code or Codex and start it again; it did not set its session ID.                                 |
| `runtime-mode-unsupported` in a local session                | `claude --permission-mode bypassPermissions` or `codex --ask-for-approval never --sandbox danger-full-access`. |
| A host mismatch on a restart                                 | Continue an open run on the host the message names.                                                            |
| A foreign branch                                             | Delete or rename `<delivery.branchPrefix>/concept/<name>`, locally and on `origin`. Check its content first.   |
| `concept-claimed`                                            | A run of this concept already exists. The command takes it over only when its old observer no longer works.    |
| A content finding in the concept                             | Remove what the named finding points to, approve the new file and start again.                                 |

## A concept run stopped or does not move

The points about threads and waiters apply to T3 Code. For a run in Claude Code or Codex without T3
Code:

- **It stands still.** The session may wait at a permission prompt; answer it. Otherwise send any
  message, or run `/effective-flow autopilot <concept-file>` again.
- **The start asks whether an old session has ended.** Confirm only if that session is closed; see
  [Restarting a local run](tools-automation.md#restarting-a-local-run).
- **A worktree stayed.** The final message names it with its reason, and after a security stop
  [`/effective-flow cleanup`](tools-setup.md#effective-flow-cleanup) does; remove it with
  `git worktree remove <path>` after checking it.

The other points:

- **Nothing happens, on Codex.** The observer waits for a background waiter. If that waiter is lost,
  for example through a host restart, nothing wakes the observer. The same happens in the rare case that a
  background command ends in the last seconds of the turn that started it. Send any message to the observer
  thread, or run `/effective-flow autopilot <concept-file>` again. Only the command also releases
  blocked and paused packages.
- **You settled or archived a working package thread.** This ends its background command. On Codex and
  Claude the observer notices it within about an hour, or when you start the command again, and sends
  the thread one message so that it continues. To end a run, stop it in the observer's thread.
- **"The run is open and stopped".** A forge, remote or T3 could not be reached, or a step failed.
  Nothing is lost and no package is blocked by that. Fix the cause named in the message and run the
  same command again. Package threads that still work are left alone and named; the next start
  collects them.
- **A package is planned but not implemented.** It may wait for another package that the
  [independence check](tools-automation.md#packages-at-the-same-time) found affected or unclear, or
  for one that is implemented alone after a missed overlap. `overview` shows what it waits for. No
  action is needed.
- **A package is planned or implemented a second time.** Another package was delivered meanwhile: its
  plan no longer fitted, or its integration failed beside that delivery (a missed overlap, named in
  the report). A second failed integration blocks the package.
- **`RUN_STALLED`.** Planned packages wait although nothing they wait for can go on. The run stops
  rather than ending with them; start the same command again, and report it if it repeats.
- **A push or pull-request step is refused.** A thread holds a security finding that was not
  collected yet (`FINDING_UNCOLLECTED`) or a started thread's state cannot be read
  (`THREAD_STATE_UNREADABLE`). The observer settles the first by itself; for the second it stops
  the run when it cannot prove that the thread ended. End that thread in T3 Code, then start again.
- **Local branches `<integration branch>-plan-<N>-<12 hex>`.** Each planning thread starts from one,
  at the commit its plan is written on. Once that planning has a result, the run deletes the branch at
  its next planning start or plan commit, or when it opens or releases the integration worktree. A
  branch that is checked out or was moved is kept, so delete it yourself if it stays.
- **`START_BRANCH_CONFLICT`.** A branch of that name already exists at another commit. Check its
  content, delete or rename it, and start again.
- **A takeover is refused.** The old observer thread still works or has a waiter running. Stop that
  thread, then start again.
- **A start names a thread that works, or removed or renumbered packages.** Wait for that thread to
  end or stop it; restore finished packages in the concept under their old numbers and titles, approve
  the file again and restart.
- **A branch is in use.** The message names the checkout holding the integration branch; free it
  (switch that checkout to another branch or remove the worktree) and start again.
- **The remote branch was rewritten or deleted.** The run overwrites nothing and names the finished
  packages the remote no longer holds. Restore the branch on `origin` and start again.
- **The pull request was merged or closed.** The run ends there; further work needs a new concept or
  plan.
- **A security stop.** See [Security stop](tools-automation.md#security-stop).
- **A follow-up plan's approval is missing or withdrawn.** The message names the plan and the decision.
  Approve exactly that plan again with `/effective-flow review <archived plan path>`, in an interactive
  session on the machine of the run and in a checkout that holds the plan (see
  [the steps](tools-automation.md#when-the-change-affects-a-requirement)), then start
  the run again. Editing a comment on the pull request after your approval can also require this. If the
  forge cannot say who withdrew or what they may do, the run reports that the forge could not be read.

## `iterate` stops on the pull request of a concept run

[`iterate`](tools-automation.md#changing-a-decision) checks every such pull request before it changes
anything ([which ones](tools-automation.md#when-iterate-stops-on-such-a-pull-request)). A stop before the
round changes nothing. The last three rows can also come up later, when files or local commits exist
already.

| Stop                                                            | Way out                                                                                                                                                                |
| --------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The pull request has requirement changes; no run record here    | Run `iterate` on the machine that ran the concept.                                                                                                                     |
| The run's checkout holds the branch                             | Pause or end the run, then call `iterate` again. A run that is open but has no checkout on the branch is only reported.                                                |
| The local branch has commits that `iterate` did not make        | Push them yourself or move them to another branch. A new start of the run can discard them.                                                                            |
| Its own unpushed commits, and the branch is behind              | The branch diverged; settle it by hand. A branch that is only behind is updated as usual.                                                                              |
| An earlier call still owns the worktree with its commits        | Say that the earlier call ended, or resume it. `iterate` asks only when you run it yourself.                                                                           |
| Unpushed commits that can never be pushed                       | `iterate` asks whether to add a commit that takes the change back. A commit with blocked text has to stay.                                                             |
| A follow-up plan's approval is missing or withdrawn             | Approve it again with `/effective-flow review <archived plan path>`; while it is unpushed, `iterate` can also take the change back.                                    |
| A commit would change a requirement that no approved plan names | Nothing is committed, but the refused files stay changed in the checkout. Clean them up first; then call `iterate` with the decision ID so it writes a follow-up plan. |

Unpushed commits of an earlier `iterate` call, for example after a refused push, are continued by the
next call: it checks them again and pushes them. A call that `merge-gate` made with a restricted scope
does not do this; call `iterate` yourself.

## Planning an issue ended without a publishable plan

Issue Buddy, or `autopilot` on an issue, records the issue as `failed` with `PLANNING_FAILED`. When
the final message names a security report and finding ID, this was a
[security stop](tools-understand.md#security-stop-for-an-issue): fix the weakness first, for example
with `/effective-flow apply <report path>`, then plan the issue again. An unchanged issue is eligible
once more after its first `failed`; after the second, change its text. A
[concept run](tools-automation.md#security-stop) handles a security stop differently.

## DALO reports an ambiguous `effective-flow` slot

Current releases publish exactly one portable candidate at `effective-flow/SKILL.md`. If an
inspection also shows `claude/effective-flow` or `codex/effective-flow`, the source points at an
older delivery commit or at the release archive instead of the default branch. Refresh the DALO
catalog source with `dalo sync` and verify its commit. Release archives intentionally contain all
three build targets for release maintenance and are not a supported end-user installation source
or manager catalog.

Skills CLI users should likewise select `--skill effective-flow` from the repository/default
branch, not from an extracted archive. Claude Code and Codex receive the same portable files;
only their destination directories differ.

## See also

- [Configuration](./configuration.md) – full field reference
- [Worktree and delivery](./worktree-and-delivery.md)
- [Remote tracker](./remote-tracker.md)
- [Glossary](./glossary.md)
