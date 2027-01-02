# Tool reference: Automation

This group holds the tools that run **unattended** from an issue, a plan or an approved concept to
a draft pull request.
Its only member is `autopilot`. An Automation tool may set aside rules that keep a person in the
loop of every other tool: it resolves questions by recorded scores, persists those decisions, runs
an implementing workflow after Issue Buddy has planned, and may publish to a private repository
for the one run you start. In exchange it always ends in a **draft** pull request that a person
reviews before anything is merged. Every tool outside the group keeps its interactive behavior
unchanged. The decision behind the category is
[Automation tool category](../adr/automation-tool-category.md).

## `/effective-flow autopilot`

**Purpose:** Takes one trusted GitHub or Gitea issue or one local plan to a draft pull request without
asking you a single question, and implements a plan only after a person approved its intent. Every question a downstream workflow would ask is resolved by 1–10
option scores, and the pull request documents the close decisions, any blockers and how well the
change fits the existing architecture. On T3 Code, in Claude Code and in Codex, `autopilot` also
takes every work package of an approved concept to one draft pull request; see
[Concept runs](#concept-runs), which differ from the issue and plan runs described first.

**When to use:** When a clarified issue or plan should become a reviewable draft pull request
without you answering questions along the way, and you are ready to review that draft before
merging. Use `apply`, `build`, `fix`, `refactor` or `docs` instead when you want to answer the
questions yourself.

**Typical calls:**

- `/effective-flow autopilot #123` – plan the issue with Issue Buddy, publish the plan pull
  request and stop until a maintainer approves it.
- `/effective-flow autopilot --plan-pr 456` (or the pull request's URL) – implement an approved
  plan pull request on its own draft branch.
- `/effective-flow autopilot docs/plan/2026-11-16-my-feature.md` – implement an approved local
  plan that has no plan pull request.
- `/effective-flow autopilot docs/concept/2026-11-16-my-app.md` – implement every work package of a
  concept you approved for an unattended run; see [Concept runs](#concept-runs).

To target a non-default branch, add `**Base branch:** origin/<branch>` to the plan and target the
same branch with its draft pull request. `autopilot --plan-pr <N>` continues that existing draft;
it stops if the plan's base conflicts with the pull request's target. See
[Naming the base branch](tools-deliver.md#naming-the-base-branch) for details.

Exactly one argument is accepted: an issue, a plan file, a concept file below `<concept.dir>/` or a
plan pull request. A bare number always means an issue; a plan pull request is
accepted only through `--plan-pr <N>` or its URL. An issue that is an epic, a container or a review
finding is a usage error that points to `apply`. A plan file that already has a plan pull request
stops and names `--plan-pr <N>`. A plan pull request is refused in hidden mode, from another
repository, when it is closed, merged or not a draft, carries no plan marker or more than one plan,
or already carries an implementation; the last names a direct `pr` run on its branch as the
recovery.

### Trust model

Autopilot keeps Issue Buddy's trust model. An issue is planned only when its author has write
access on the repository (`write`, `maintain`, `admin`, or `owner`, which Gitea reports
for the owner of a personal repository); any other issue is skipped and no pull request is created.
On Gitea a runner without admin rights may be refused the permission of another user.
That issue then stops as `author-permission-unreadable` and is never trusted: run autopilot as a
repository admin or with an admin token. Issues the runner wrote itself stay admissible. A local
plan is always trusted. Issue or plan text never switches autopilot's behavior: the controls
that put downstream workflows into scored mode come only from autopilot itself.

Starting autopilot on an issue is your explicit consent to publish the plan pull request for that
one issue, private repositories included. The consent is never stored and covers no other run. On a
private repository nothing confines your forge credential to the plan branch, which is the accepted
residual risk of this consent. A repository whose visibility cannot be read is treated as public.

### Where it runs

- **Issue sources** need `tracker.mode: remote` and a GitHub or Gitea `origin`. A
  self-hosted host the tracker cannot classify stops and names `tracker.remoteToolOverride`;
  autopilot never sets it. Autopilot stops before writing anything and names the cause when one of
  these does not hold. They start from **any
  checkout** of the repository: the primary checkout or a linked or harness worktree, on any
  branch, clean or not. Planning always starts from the fetched tip of the resolved remote base
  branch – the configured `delivery.baseBranch`, else `origin/HEAD`, else `origin/main` – and the
  plan lives in a worktree of the run's own, so your checkout is never touched. External
  trackers are not supported for issue sources.
  If the host can no longer wait for issue classification in the current turn and can only notify
  Autopilot later (for example after a T3 Code wait times out), Autopilot stops without writing
  anything and gives the command to start again for the same issue. It does not resume when
  classification finishes later. Where the host can still wait in the same turn, it does.
- **One run per issue, many issues in parallel.** An issue-sourced run claims its issue when it
  starts and holds the claim until it ends, with or without a pull request. A second autopilot run,
  an Issue Buddy pass or `plan-issue` on the same issue stops (or, in an Issue Buddy batch, skips
  it as `issue-in-progress`) and names the run that holds it. Runs for different issues do not wait
  for each other.
- **Plan sources** run from any checkout the implementing workflow accepts and work on every forge
  `pr` supports. The plan must lie under `<plan.dir>/` (not its archive), carry an open plan status
  and name a recognized recommended workflow.
- **Hidden mode** takes plan sources only. An issue, review report or any other argument stops
  before a run starts and names the usage `autopilot <plan-file>`, as does a plan file outside the
  hidden `<plan.dir>/`. The decision record stays local in the run ledger and never reaches the pull
  request, which carries neither the appendix nor the plan path. There is no plan-only draft: a
  blocker closes the run locally without a pull request. The delivery-base conflict validation is
  always `full`. The hidden plan is archived only after a verified push, and stays open at its path
  otherwise. The architecture-fit score cannot see untracked hidden plans.
- **Optional `curl`.** On Gitea, publishing the plan of a public repository needs
  proof that anonymous visitors can read it, which the helper obtains with `curl`. Without `curl`
  the visibility of a public candidate is `unknown`, and publication stops with or without
  per-run consent; install `curl` to publish it. An authenticated private repository needs no
  anonymous proof, so it publishes with per-run consent without `curl`. Plan
  publication also needs a `gt` that supports draft pull requests, title edits and marking ready;
  an incompatible `gt` stops with the missing capability named.

Every run gets a run id (`ap-<UTC time>-<8 hex digits>`) and a private ledger under
`.effective-flow/autopilot/<run-id>/` that records its decisions, blockers and architecture fit.

### Intent approval

The deep plan review is never your approval. Autopilot implements only when
`plan-approval verify` reports `approved` for the plan's current approval view
([human intent approval](../adr/human-intent-approval.md)): a local receipt from an interactive
`plan` or `review` run on the same machine, or a maintainer's `approve-intent <digest> <commit>`
comment on the plan pull request (on Gitea only from the runner's own login). Autopilot checks it
when the run starts and again on the exact head it is about to deliver. Every other state –
`absent`, `stale`, `invalid` or `blocked` – stops the run before any implementation, writes nothing
to the forge and names the state and its blocker. A withdrawn approval, a changed approval view or
a plan pull request that moved after the run started stops before the push. Autopilot never writes
a receipt and never posts or prints an approval line for you. The draft pull request shows the
`Intent approval:` line that admitted the implementation.

Each plan has a local implementation claim, so two runs on one machine never implement it at
once; a held claim stops and names the run holding it, and `cleanup` removes the claim of a run
that is gone. A retried run on a plan pull request continues a clean leftover worktree of an
interrupted run, and stops on a dirty one, naming it.

### What it does

1. **Plan.** For an issue, Issue Buddy plans it, runs the deep plan review and publishes a
   plan-only draft pull request. An exploitable weakness in existing code
   [stops the planning](tools-understand.md#security-stop-for-an-issue) instead, and the run ends
   without a pull request. Issue Buddy formats the plan with the project's installed
   formatter before it publishes, and publishes it as written when the project names no Markdown
   formatter. The run then notes "awaiting intent approval" on that pull request, with the dropped
   comment count and any unresolved base move, and ends as `plan-awaiting-approval`, naming
   `autopilot --plan-pr <N>`. That later run checks out the plan branch in a worktree of its own,
   runs the configured `worktree.setup` there, and works with the plan exactly as published.
   Autopilot never reviews or edits a plan itself. Before the run starts, autopilot looks for the
   issue's published plan like [`apply`](./tools-implement.md#effective-flow-apply) does. An
   approved plan on the base branch is implemented. Without a linked plan the issue is planned as
   above. Every other result – a plan that is not approved, several plans, a pending revision, a
   failed read – stops with its named reason and no pull request; a plan that is still in its pull
   request continues through `autopilot --plan-pr <N>`.
2. **Approve.** Only a plan whose review ended `Approved` with no open points, and whose intent a
   person approved, continues. An issue
   that already has an open pull request that covers it – a plan pull request from an earlier Issue
   Buddy pass or autopilot run included – stops the run with that reason and no pull request. A pull
   request covers an issue when its branch is the issue's plan branch, or its title or body links the
   issue with a keyword such as `Refs` or `Closes`. A bare mention does not count. Implement such a
   plan through `autopilot --plan-pr <N>` once it is approved. Autopilot never recovers an earlier
   unfinished plan publication either.
3. **Implement.** The plan's recommended workflow implements it: Feature → `build`, Bugfix →
   `fix`, Refactoring → `refactor`, Documentation → `docs`. Autopilot always asks for a draft pull
   request, so a configured `delivery.completion` of `merge` or `branch` never applies. On a plan
   pull request, the work continues on its branch, so plan, code and the archived plan arrive in
   one pull request. `build` stops before a change the plan does not name – a new external
   interface, a new transfer of data to a third party, or user-visible behavior beyond the stated
   outcome – and `fix` and `refactor` stop before a new third-party data transfer.
4. **Fit.** After the implementation is committed and the
   [delivery base](#end-states) is checked, a read-only reviewer scores from 1 to 10 how
   well the change fits your ADRs in `docs/adr/` except superseded, rejected or deprecated ones,
   `docs/developer-guide/architecture.md`, `docs/concept/` and your other open plans, as
   committed on the delivery branch. With none of these, the record says "not assessed —
   no architecture or roadmap sources found". When the reviewer still fails after one retry, it
   says "not assessed — scoring unavailable". Neither is a blocker.
5. **Deliver.** `pr` opens or finishes the **draft** pull request and appends the autopilot record.
   Autopilot never marks it ready for review and never merges. That decision stays with you: run
   [`merge-gate <PR>`](./tools-deliver.md), which shows the decision record and, when you can answer
   and no blocker is recorded, offers to mark the draft ready and continue. For an issue, the pull request also
   carries `Refs #<N>` and a lifecycle receipt with the non-closing relationship `refs`, built from
   the run's ledger, so [`merge-gate`](./tools-deliver.md) can observe the issue after the merge.
   The issue's labels, its status comment and the close after the merge come from the
   [plan mirror](./remote-tracker.md#mirrored-plan-status): autopilot starts it at its approval gate,
   `pr` adds the pull request, and `merge-gate` closes the delivered issue. A receipt that cannot be built is skipped and recorded, and the run goes
   on, with no second attempt later in the delivery. A plan pull request of an issue's plan branch
   (`plan/issue-<N>`) whose plan names the same issue gets the receipt too; a plan file gets none.
6. **Tidy up.** For a plan file, the plan travels on the delivery branch, archived with the
   completion notes. Autopilot never edits your checkout's copy, so it reports nothing to restore.
   Other local changes outside the plan's affected files stay untouched and are listed in the
   report; a change to one of those files, or a local commit not on the base branch, is a
   blocker.

Review publication is off for the whole run, even when `delivery.prReview` is `always`: the draft
pull request is reviewed by a person. The recommended order after autopilot is
`/effective-flow review <PR>`, then `/effective-flow merge-gate <PR>`: the explicit review checks the
pull request against the acceptance criteria recorded in its lifecycle receipt, plan marker or
autopilot record (see [`review`](./tools-quality.md#effective-flow-review)) and shows the autopilot
decisions without judging them, and `merge-gate` then handles ready, merge and issue close.
`merge-gate` is the only tool that can mark the draft ready, and only after you confirm.

### How questions are decided

Each question with options is scored by a fresh read-only reviewer, never by the run that wants to
finish:

| Outcome      | Rule                                                                 | In the pull request              |
| ------------ | -------------------------------------------------------------------- | -------------------------------- |
| Clear winner | The best option leads the next-best by 4 points or more.             | Counted as automatic.            |
| Close winner | A unique best option leads by 1 to 3 points.                         | Winner and close alternatives.   |
| Tie          | Several options share the top score; only those are scored again.    | Always listed, with both rounds. |
| Blocker      | The winner scores 2 or lower, or the winner is an option that stops. | Listed under blockers.           |

Questions that weigh no alternatives have fixed answers: the workflow's own approval question is
"yes", because a person's verified intent approval admitted the plan; delivery is a draft pull request; review
publication is off; a security finding stays local. "Decide later" and "Abort" are never chosen.
At most 20 decisions are scored per run; the 21st becomes a blocker.

### End states

A run normally ends in a draft pull request. When no score can resolve a problem – validation
still red after the workflow's own repair rounds, a failed plan review, a decision cap, a
security finding and the like – that is a **blocker**: implementation stops, nothing unvalidated
is pushed, and the retained worktree is named in the report.

- **Plan pull request with a blocker:** the plan pull request stays a draft and its description
  gains the blockers, but only while its head is still the one the run started from; no
  implementation is pushed. The run's worktree with the plan is kept for the repair step and named
  in the report.
- **Gate stop:** no intent approval, a changed approval view, a moved plan pull request head or a
  held implementation claim writes nothing to the forge. The run's worktree is withdrawn when
  nothing was implemented yet, so a rerun after approval starts cleanly.
- **Plan source with a blocker (not in hidden mode):** autopilot opens a plan-only draft pull
  request with the reviewed plan. The committed plan carries the blockers in an "Autopilot
  blockers" section under its assumptions and open points, so the draft exists even when the plan
  itself was already on the base branch. A rerun on the same plan updates that draft instead of opening a second one.

These cases produce **no** pull request:

- a security finding on a public repository – nothing is pushed and no pull request is opened or
  updated; the report names the local review report and finding;
- a [security stop while the issue was planned](tools-understand.md#security-stop-for-an-issue), on
  every repository visibility, private included; the run names the local report and finding ID, or
  the review directory with `R-0000000` when no report could be written;
- an issue that already has an open pull request covering it (a bare mention does not count);
- an issue another run is planning (`ISSUE_CLAIMED`, with the run that holds it), or a plan
  another run is implementing (`IMPLEMENTATION_CLAIMED`);
- a plan without a verified intent approval, or whose approval view changed during the run;
- an issue that Issue Buddy skips (for example an untrusted author, an author whose permission the
  forge refused to state, or an existing plan branch),
  judges not ready, or cannot finish (a branch or forge failure);
- an issue whose project names a Markdown formatter that Issue Buddy cannot call directly
  (`FORMATTER_UNAVAILABLE`): the pass stops before planning, and so does autopilot. The remedy is
  an installed formatter that the host instructions allow to be called directly;
- a preflight failure;
- a blocker in hidden mode, closed locally;
- a record whose content check blocks it (for example a secret in a reason): the record is never
  published, and the blocker is reported locally;
- a failed publication step (plan-only draft or `pr`), for example a leftover plan branch without
  its draft pull request;
- a base branch that moved during planning and cannot be followed: its history was rewritten, it
  already holds or may hold a plan for the same issue, or the plan or tip changed. The plan and
  its planning worktree are kept and named in the report.

A base branch that moves during planning does not stop a run by itself: Issue Buddy publishes the
plan once on the new tip. When the move overlaps the plan or cannot be decided, the plan pull
request carries an "Unresolved base move" paragraph, and its awaiting-approval note's "Base move"
section says so; the later implementation draft pull request repeats that section and names the
plan pull request it came from. When the base moves again
while Issue Buddy publishes, the plan is still published on the tip it assessed, and the same
paragraph says the further move was not assessed. Reconciling the plan with the new base is left
to review.

A conflict with the base at delivery does not stop a run either. Before `pr`, autopilot checks
whether the base moved past the delivery branch. If the branch conflicts with it, autopilot makes
exactly one automatic resolution attempt with merge-gate's conflict resolver, independent
verification and review. It never rebases or force-pushes. A successful attempt adds one merge
commit to the branch; `pr` then reports the workflow's verification as `stale`, because that
commit came after the verified head. A failed attempt leaves the branch unchanged, and the draft pull request is
still published with an "Unresolved delivery conflict" note; resolving it is left to a later
session such as `merge-gate`. `mergeGate.conflictResolution` controls the attempt: `off` skips it,
and `ask` counts as the automatic attempt, because nobody can be asked during the run, which the
pull request discloses. `mergeGate.conflictValidation` sets the validation mode. Only a failure of
the step itself – a failed fetch or base check, a failed `merge --abort`, an unverified quick
marker – is a blocker, handled as above without an implementation pull request.

For a plan source, visibility is read for both GitHub and Gitea (see the
[remote tracker guide](remote-tracker.md#issue-buddy-and-repository-visibility) for how Gitea
proves `public`). On a private Gitea repository
a security blocker becomes a neutral appendix on a draft pull request instead of withholding the
push, just as on private GitHub. The wording does not mention security; unavailable or unknown
visibility is treated as public.

When the location for a new worktree is forbidden by your loaded instructions and no
`EFFECTIVE_FLOW_WORKTREE_BASE_DIR` is set, `autopilot` records a `worktree-location-conflict`
blocker. It publishes nothing: no plan-only draft and no appendix, on every repository visibility.
The run ends without a pull request, or with the existing plan pull request unchanged, and the
machine path appears only in the local report. The one exception is the worktree of the single
attempt to resolve a conflict with the base: a forbidden location there only leaves that conflict
unresolved (delivery-base reason `worktree-location-conflict`), and the draft is still published.
See
[Troubleshooting](./troubleshooting.md#worktree-provisioning-stopped-location-conflict).

### The pull-request record

`pr` appends one marked block to the draft pull request description, replaced – never stacked – on
every later update:

- **Source:** `Refs #<N>` (never a closing keyword) or the plan path – its archived path once the
  plan was archived on the delivery branch – plus the plan pull request it continued. For an issue,
  the description also holds one lifecycle receipt line outside this block, which `pr` keeps when it
  replaces the block;
- **Close decisions:** each question with the chosen option, its score and reason, every
  alternative within 3 points, and both rounds of a tie;
- **Automatic decisions:** the number of clear-winner decisions;
- **Delivery base:** only when the base moved past the delivery branch: the range and commit
  count, and whether there was no conflict, the conflict was resolved by a merge commit, it stayed
  unresolved (with the reason, the conflicted paths and the "Unresolved delivery conflict" note), or
  it could not be checked;
- **Dropped comments:** only on an issue source, when Issue Buddy dropped comments whose author's
  permission the forge refused to state: their count, because the plan did not consider them;
- **Blockers:** only when there are any;
- **Architecture fit:** `n/10 — <reason>` with the sources used, or the not-assessed line.

Every free-text field is checked before publication: closing keywords, `@`-mentions and release
footer lines are removed, and secrets or absolute local paths block the record. Decisions about a
local-only finding never appear in it.

**Output:** The draft pull request URL or the reason there is none, the number of automatic, close
and tie-resolved decisions, every blocker and retained worktree, whether your plan copy was
restored and where the retained copy is, every local change left untouched, the delivery-base
result, and the architecture-fit score, followed by the [next-step recommendation](tool-flow.md).

**Cleaning up:** a run releases its issue's claim when it closes. A killed run leaves the claim
behind and blocks only that issue: `/effective-flow cleanup` lists planning claims with their age,
a stale flag after 2 hours and whether the holder's process is still alive, and releases one only
after you confirm it, with a proof that its run is gone or your explicit stale confirmation.
`cleanup` also lists autopilot ledgers and, after confirmation, removes
one when its run is closed and its pull request is merged or closed, or when it produced none. A
ledger whose pull request cannot be read on the forge is kept, and so is a run that still holds a
retained plan copy (shown as `retained-plan-copy`); cleanup never deletes that copy, so remove it yourself
once you have checked it for a late save.

## Concept runs

`/effective-flow autopilot <concept-file>` (in Codex, and in T3 Code with Codex, write
`$effective-flow`) implements the work packages of one approved concept file into **one draft pull
request**. Where you start it decides how it works:

- **In a T3 Code thread**, that thread is the **observer**: it opens one planning and one
  implementation thread per package, approves each plan, integrates the results one at a time, pushes
  and reports. Independent packages can run at the same time; see
  [Packages at the same time](#packages-at-the-same-time).
- **In Claude Code or Codex without T3 Code**, your session is the observer and also plans and
  implements every package itself, one after another. This is a **local run**; see
  [Local runs without T3 Code](#local-runs-without-t3-code).

A run does not ask you anything while it works. The one exception is a question at the start of a
local run that another session began; see [Restarting a local run](#restarting-a-local-run).

> A concept run works for hours with the full access of your thread or session and **publishes code
> no person has read** as a draft pull request. Start one only for a concept whose every package you
> are willing to have built that way.

### Before you start

You need:

- One of three hosts. Other hosts cannot run a concept.
  - **T3 Code:** a thread in the T3 project of this repository, with runtime mode `full-access`. The
    package threads inherit model and runtime mode from it. With Codex, open the thread yourself, not
    one an agent created.
  - **Claude Code** without T3 Code: an interactive session with permission prompts bypassed,
    started with `claude --permission-mode bypassPermissions`.
  - **Codex** without T3 Code: an interactive session with approval policy `never` and full access to
    files and network, started with
    `codex --ask-for-approval never --sandbox danger-full-access`.
- A **GitHub or Gitea** `origin` and Standard visibility. [Hidden mode](configuration.md#hidden-mode)
  is refused.
- A concept file directly below `<concept.dir>/` with status `Elaborated`, a valid approval view,
  no open points and well-formed work packages (each with its dependency line and its
  `/effective-flow plan` handoff, as the deep concept review writes them).
- A **run approval** of that file. At the end of an interactive `concept` run, or of
  `review <concept-file>`, the approval question has the third answer **Approve for an unattended
  run**. It records your approval of the whole file, in addition to the approval of the view. It is
  a receipt on this machine only. Any later change to the file, a formatter's included, makes it
  stale. The answer is not offered in hidden mode or while the concept is not ready; the run then
  prints a line naming what is missing.
- No branch of the run's name, `<delivery.branchPrefix>/concept/<concept-file-name>`, that belongs to
  something else, locally or on `origin`.
- No secret or other content in the concept that the publication check stops.

Starting the run is your consent to its threads, or in a local run to every stage running in your
session, to its pushes and to publishing the concept, the plans and the report on the forge, private
repositories included. The start checks all of the above
before it writes anything, and each refusal names what is missing and the command that fixes it; see
[Troubleshooting](troubleshooting.md#a-concept-run-does-not-start). Only one run per concept is open
at a time.

### What happens

The run takes the packages in dependency order, lowest number first. Each package goes through
these steps, as two **stages** (planning and implementation) that T3 Code runs in separate threads
and a local run in your session:

1. **Plan.** The package is planned and the plan reviewed. The observer checks the plan against the
   concept, on the verdict of a separate read-only reviewer, and approves it under its own name. This
   is an **observer approval**, not yours. In a local run the same session therefore writes and
   approves the plan, on that reviewer's verdict only.
2. **Implement.** The approved plan is implemented on a branch of its own, without a pull request.
3. **Integrate.** The observer merges that branch into the run's **integration branch**, validates
   the merged state when a merge was needed, and pushes. A package is finished only once the pushed
   branch contains it. A failed integration sends the package back once to be implemented again.
4. **Report.** The draft pull request opens after the first finished package and is updated after
   each further one. Its description holds a report with the points marked **Needs your decision**,
   one section per package, the packages that did not run and the final check. If someone edits that
   report, the run leaves it alone. [Reading the report](#reading-the-report) says what it shows.

At the end, the observer merges the base branch into the integration branch once, if that is
possible without conflict or one automatic resolution attempt succeeds, and checks every "Done when"
statement of the concept against the branch. A statement it cannot prove is listed as a gap; no
package is built again for it.

Decisions are scored as in other autopilot runs, with these differences: what the concept names is
decided and not scored again, its non-goals are never contradicted, the option with the smaller
change is preferred, and a step that would need your agreement takes the best option and is listed
under **Needs your decision**. A plan that must go beyond the concept is accepted only when no way
inside it works, and the report says so.

### Local runs without T3 Code

A local run keeps the same run record, rules, integration, pushes and report as a run on T3 Code.
What differs:

| Topic                  | T3 Code                                      | Local run in Claude Code or Codex                             |
| ---------------------- | -------------------------------------------- | ------------------------------------------------------------- |
| Who works              | Separate threads for every stage             | Your session, for every stage, visible in your chat           |
| Packages at once       | Up to three                                  | One                                                           |
| Worktrees              | Created and removed by T3 Code with threads  | Created by the run below the configured worktree directory    |
| Interrupted stage      | Its thread is read before a new one starts   | Starts again when you start the run again                     |
| Another session        | A new thread, after the old observer stopped | Takes over after a proven end or your statement               |
| Suite over ten minutes | A launched thread waits in the background    | Claude Code: in the background; Codex: a worker waits for it  |
| No test capacity       | The thread holds and retries                 | Claude Code holds in the background; Codex pauses the package |

**The session stays a session.** Each worktree has its own checkout and branch; while a stage runs,
your session works only there. The configured
[`worktree.setup`](configuration.md#block-worktree) command runs in an implementation worktree before
the work starts. A message you send during a run is answered, then the run goes on.

**Permission mode.** A session that states another mode than the one above is refused before anything
is written. A session that states nothing about its mode starts, reports once which mode to use and
stands still at any permission prompt until you answer it; nothing is lost. A session inside T3 Code
never becomes a local run, even when the T3 tools fail there. Headless sessions are not supported:
`claude -p` is refused. Codex gives no signal that tells `codex exec` apart, so do not start a run
that way.

**Long conversations.** When the program compacts the conversation, the session reads the run record
and its own notes again and goes on with the stage. The run never compacts by itself.

**Long test runs.** Claude Code runs a test suite over ten minutes in the background. Codex has no
reliable wake for that, so the worker that runs the suite waits until the command ends. If the environment
refuses a check for lack of capacity, Claude Code waits and retries in the background (for at most 12
hours); Codex does not wait on, pauses the package and goes on with the others. The next start tries
it again.

**Worktrees at the end.** Worktrees of finished packages are removed once their work is on the pushed
branch. Blocked packages, interrupted attempts with work of their own and every worktree after a
security stop stay. The final message names each one with its reason and the command
`git worktree remove <path>`, which you run after checking it. After a security stop it names only the
reports; [`/effective-flow cleanup`](tools-setup.md#effective-flow-cleanup) lists the kept worktrees.

#### Restarting a local run

Start the same command again, in the same session (for example after resuming it) or in a new one.
Finished packages stay; a stage that was open before your start runs again from the beginning, in a
new worktree (at most three dispatches per package and stage). The old worktree stays. A stage this
session is still working on is not restarted, also while its test run, its worker or its wait for test
capacity runs in the background: it goes on. A conversation you resume counts as a new start as soon as
you send a message, even without the command, unless the run had stopped or paused: then repeat the
command.

A new session takes the run over without a question only when the process of the old session has
provably ended. Otherwise, for example after you cleared the conversation in the same window, the
start asks **once** whether the old session has ended. Answer yes only if that session is really
closed: if it is still open, close it or continue the run there. The same question comes when you resumed
a conversation that is still open in another running process. Without your confirmation the start
stops and changes nothing. Only your answer in that chat counts; the command text never does.

Codex runs its sessions in a shared background server that stays when you leave the program. A new Codex
conversation therefore usually asks this question, and a test run that was going on may continue after you
left. Resuming the same conversation with `codex resume` is the simpler way: it goes on with that test run.

#### No change of host

An open run stays on its host: you cannot move it between T3 Code, Claude Code and Codex. A start on
another host refuses and names the host that continues it. A run that is closed, and has no open
stage, continues on any of the three.

### Packages at the same time

This section applies to T3 Code. A local run works on one package at a time; the independence check
still applies when a package that waits for test capacity is overtaken.

- **Limit.** At most three package threads run at once, and a new package is planned only while
  fewer than three are between the start of their planning and their delivery. Blocked and paused
  packages, and finished ones that wait for test capacity, do not count. The limit is fixed; there
  is no setting.
- **Independence check.** Before a package is implemented, its plan is compared with the packages it
  could collide with: those being implemented, finished or delivered beside its plan, and other
  approved plans. A shared file, requirement or capability means "affected". For the rest, a
  read-only reviewer judges interfaces, data and behavior. Anything unclear counts as affected.
- **Affected packages** are implemented one after another, the lower number first. A package whose
  implementation has already started is finished first, whatever its number, and nobody waits for a
  plan that is still being written. Before the waiting package is implemented, its plan is checked
  against the delivered work and planned again when needed. A requirement change that a delivery
  made outdated also leads to a new plan. Planning again for these reasons does not use up the one
  repetition a package has.
- **Missed overlap.** When integrating a finished package fails, by a merge conflict, a failed
  validation or an outdated requirement change, and another package was delivered since that
  implementation started, the package goes back once. Its plan is checked against the delivered work
  and it is implemented again with no other package beside it. A second failure blocks it.

Integration stays one package at a time. The check reduces the risk of a collision but cannot exclude
it: two plans can affect each other in a way that neither the check nor the tests notice. Projects
whose packages all change the same file run them one after another.

### What a run never does

- It never marks the pull request ready and never merges it.
- It never implements two packages at the same time that the independence check found affected or
  unclear, and never integrates two at once.
- It never rebases or force-pushes, and never asks you a question while it works.
- It never **starts** code that transfers data, causes costs or deletes data, unless the concept
  names that effect. Such code may be written, and the decision is marked for you.
- It changes CI, deployment or release configuration only when the concept names that change, and
  adds a package the concept does not name only from your existing registry, at a fixed version and
  without install scripts.

### Blocked, skipped and paused packages

- **Blocked:** the package cannot be finished, for example because it conflicts with a non-goal, its
  validation stays red or it failed its second attempt. Its worktree is kept. The other packages
  continue.
- **Skipped:** it depends on a blocked package.
- **Paused:** the test environment refused to start a check for lack of
  [capacity](configuration.md#block-validation). This is no blocker. A finished implementation is
  kept and only its integration is repeated. While other threads of the run are working, the observer
  repeats it by itself after one of them has ended; otherwise your next start does. A local run has no
  other threads, so your next start does.
- **Not started:** the base branch conflicted with the run's branch, so no further package is
  planned or implemented in this run. Threads that already work are awaited first.

The draft pull request and the final message list each one with its reason. Start the same command
again to run them. When no package could be finished but plans were approved, the draft holds the
concept, those plans and the report. When everything was blocked before a plan was approved, there
is no pull request, only the reasons.

### Security stop

A private security finding ends the whole run, whether a package thread, a planning thread or a
reviewer of the observer reports it. While planning, a weakness in existing code counts only on the path of
the planned change, and only when the report names who the attacker is, how they reach the code and what
they gain beyond the rights they already have. Input that makes a run take very long counts too. If only the
reach stays unclear, the run still stops. Somebody who can already change the repository is no
attacker for its code; content from outside, such as a fork's pull request, is outside input. Any other
defect stops nothing: it stays as a note in the plan or in the reason of a check. A weakness beside the
path that planning came across goes into a local report, which the package thread names.

After a stop, all running threads are ended; a local run ends its own open stage and keeps every
worktree. Nothing further is pushed, also
while a thread's finding has not been collected yet, and the finding appears in no commit, pull
request, report or comment. A push already under way may still complete, and the draft pull request
is left as it is. The final message names only the local report files with their finding IDs, for
each whether the branch behind the draft already contains the affected code (`yes`, `no` or
`unclear`), and any thread that may still be working. Read the reports, decide what to do about the
branch and the draft, and then start the same command again. Only your start continues the run; the
packages behind the findings run again like blocked ones.

Outside a concept run, Issue Buddy and `autopilot` on an issue stop
[only the affected issue](tools-understand.md#security-stop-for-an-issue).

### Continuing a run

The same command continues a run. The run's record, not the conversation, decides the next step, so
finished packages and commits you added stay.

- **After a stop or interruption:** `/effective-flow autopilot <concept-file>`, in the observer
  thread or session, or a new one. It releases paused, waiting and blocked packages and resets their
  repeat limits. The next two points describe T3 Code; for a local run see
  [Restarting a local run](#restarting-a-local-run).
- **Threads (T3 Code):** A package is handed to a new thread only once its old thread has provably
  ended.
  When a package was started but its thread cannot be found, the run stops and names the thread's
  title: find and end that thread in T3 Code, then reply in the same chat with its ID, or reply that the
  thread no longer exists. The ID is never an argument of the command.
- **From a new thread (T3 Code):** the new thread takes the run over. It is refused while the old
  observer still works, a running waiter included, so stop the old thread first. Package threads that still
  work do not prevent the takeover; the new observer waits for each of them.
- **Changed concept:** approve the new file for an unattended run, then start again. Finished
  packages stay as they are and are not repeated; the report names those whose text changed. All
  unfinished packages start over under the new text. A change that removes or renumbers a finished
  package is refused. Every package thread must have ended.
- **Your own commits on the integration branch:** push them to the pull request's branch. The run
  takes them over (by fast-forward or merge) before it plans or integrates the next package. A
  rewritten or deleted remote branch stops the run; it overwrites nothing and repeats no package.
- **Merged or closed pull request:** the run is not continued. A run that is still open is ended, also
  by a new start: its package threads are stopped, its checkout is released and it is closed. From a
  new thread it takes the run over first, under the rule above. A local run ends its own open stage
  in the same way and follows [Restarting a local run](#restarting-a-local-run) for another session.
  Further work needs a new concept or plan.

A later package of the run gets the decisions you changed (see below) and follows them, even where an
older plan or note says otherwise. Finished packages are not repeated.

### Reading the report

Read the points marked **Needs your decision** first. They stand at the top, each with the question,
the chosen option and its score, the strongest alternative and why it is marked for you.

Below, each package lists its state and its other decisions with choice, score and strongest
alternative, followed by extensions, deviations, notes and any blocker. Every decision has an ID such
as `3-D5`: package 3, decision 5. The same ID stands in the package's archived plan, which holds the
full question, reason and options. Decisions about the run's own bookkeeping are only counted and have
no ID.

A package that was implemented beside others has a line **Implemented at the same time as**, with
each other package's number and why the two counted as independent. When a later check found them no
longer independent, the line says so and keeps the reason the parallel work relied on. A package whose
implementation did not pass together with work delivered meanwhile (a missed overlap) has a line
naming the packages concerned. The reasons are dropped with the notes when the report is shortened;
the numbers stay.

**Used by** names the later packages whose plan or notes mention the ID. It is not complete: a package
can build on a decision without saying so.

A report that would not fit in the pull request is shortened in this order, and says what was left out:
clear decisions down to ID, choice and score; plan summaries; commit lists; notes and deviations; close
decisions down to ID, choice and score. Marked points, blockers and extensions stay complete while
anything else can still be shortened. If that is not enough, or the content check blocks the report,
only each package's state and the IDs remain, marked ones named as such, with the plan that holds the
text. No ID is ever left out. A text the content check rejects is replaced by a note.

The report keeps 4,000 characters free for the list of changed decisions. When the other text of the
pull request description is very long (about 60,000 characters or more), there is no room for the
report. The description then stays as it is and the final message says so.

### Changing a decision

To change one decision of a finished package, name its ID:

```text
/effective-flow iterate <PR> "3-D5: use <option>"
```

Name one of the recorded options or describe your own. Without a choice, `iterate` shows the recorded
options with their scores and asks which one you want. It then shows what the change affects (files,
requirements, later packages that mention the ID, and non-goals of the concept) and asks for your
approval. Without your approval nothing changes. A review comment alone never changes a decision, and
neither does a run without you, such as a `merge-gate` round or another tool's delegation; it reports
the change as waiting for you. Later packages are changed only when you ask for it.

The change is a new commit on the same pull request. It updates the code and adds the change under the
decision in the archived plan. A block above the report lists the changed decisions. It shrinks when
the description is nearly full; if even the short form does not fit, the summary comment lists the
changes. Any final confirmation you gave before no longer counts.

You can only change decisions of **finished** packages. For a package that is not finished, change the
concept and start the run again. A package delivered before decisions were recorded this way has no
record, so its decisions cannot be changed by ID. If the record in a plan was edited by hand and can no
longer be read, `iterate` names the plan and the line and changes nothing there.

#### When the change affects a requirement

`iterate` first writes a short **follow-up plan** with the new requirement text, and you approve it
yourself, in an interactive session on the machine of the run, before any code is written. Each call
handles one such change; `iterate` names the others for the next call. The follow-up plan joins the
pull request's list of requirement changes, and your approval is what allows it to be pushed. The final
confirmation at the merge is still needed and shows your approval with the decision ID.

The archived follow-up plan holds a short completion record, so `merge-gate` treats it as closed out. The
record is written before the last review and the full validation and does not contain their results.

If you withdraw the approval (`withdraw-intent <digest>` on the pull request), nothing is pushed with
it. While the commit is not pushed yet, `iterate` offers a further commit that takes the change back,
including the follow-up plan. History is never rewritten. A follow-up plan that is already pushed cannot
be taken back: later pushes of the pull request stop, and a run that continues it stops too, until you
approve exactly that plan again. No package is blocked by this.

To approve it again, run `/effective-flow review <archived plan path>` on the machine of the run, in a
checkout that holds the plan, for example after `git fetch origin` and
`git switch --detach origin/<branch of the pull request>`. For a commit that is not pushed yet, use the
worktree that `iterate` names. It shows the approval view and asks; it does not review or change the plan.
"Not now" leaves everything as it is. An approval given after the withdrawal counts. Then call `iterate`
or start the run again.

An older installed version of Effective Flow cannot read the new entry in the list of requirement
changes. It refuses the file and does not push; update it first.

#### When `iterate` stops on such a pull request

`iterate` treats a pull request as one of a concept run when its branch changes a list of requirement
changes, when a run on this machine recorded it, or when it adds or changes an archived plan with
recorded decisions. A plan you implemented yourself does not count, even if it belongs to a concept
package. On another machine than that of the run, a pull request without recorded decisions and without
that list, for example one delivered by an older version, is treated as an ordinary one. Every call on
the pull request of a concept run can stop before it changes anything; see
[Troubleshooting](troubleshooting.md#iterate-stops-on-the-pull-request-of-a-concept-run).

### Reviewing and merging the result

Treat the draft like any unread code: review it, then run `/effective-flow merge-gate <PR>` on the
machine that holds the run. Because several plans may change the same requirement, the gate asks you
to **confirm** all of the run's plans and requirement changes for the exact head; see
[the final confirmation of a concept run](tools-deliver.md). This works for a squash merge on
**GitHub**. On **Gitea** there is no verified merge route for approved requirement changes, so merge
such a pull request by hand; the run tells you this when it starts, and that merge stays unverified.
Everything else about the run is the same on both forges.

### Showing and removing runs

[`/effective-flow overview`](tools-understand.md#effective-flow-overview) shows one row per concept:
the run's status, each package with its state (a skipped one with the package that blocks it), the
next step, the pull request and its age. [`/effective-flow cleanup`](tools-setup.md) removes a
finished run. A local run has no thread to watch; its row offers to start the command again.
