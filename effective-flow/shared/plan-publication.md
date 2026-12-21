## Plan publication

This shared building block publishes a finished plan file as a **draft pull request** that carries
only the plan, so the implementing run continues on the same branch and the same pull request. It
owns the mode mapping, the gates, the single consent question with its audience and content check,
the discovery of an existing plan pull request, and the mechanics of the commit, the push, and the
`effective-flow pr` delegation.

It never touches the invocation checkout. The plan stays there untracked, exactly as
`effective-flow plan` wrote it, and every Git write happens in a temporary Effective Flow-owned worktree.
The invocation checkout is the plan's source checkout, `plan-archival`'s `SOURCE_ROOT`: in a Claude
Code or Codex worktree session it is the session's checkout, not `RUNTIME_STATE_ROOT`, and the
delivery later takes the plan over from it and cleans its copy there.
`effective-flow plan` reaches this fragment in Phase 7, after the final write, format, and lint. The
implementation side reaches it through a nested pointer in `plan-pr-continuation`, to republish a
local plan that differs from the published one.

**Load on demand:** Read `shared/runtime-state-safety.md`, when a parent directory of the publication worktree below `.effective-flow/` is about to be created, or the publication worktree itself is about to be added there.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when a parent directory of the publication worktree below `.effective-flow/` is about to be created, or the publication worktree itself is about to be added there.

### Inputs

- the plan file's absolute path, where the authoring run left it, and its repository-relative path
  `<plan.dir>/<file>.md`, which this fragment calls `P`; `A` is `<plan.dir>/archive/<file>.md`;
- the run state: `interactive`, or `non-interactive` when a non-interactive orchestrator delegated
  the run;
- the calling workflow: `plan`, or the implementing tool that reached this fragment through
  `plan-pr-continuation`;
- from `plan`, the final successful `plan-lint` `openPoints` count and the file's review result;
- optionally `consent: given-by-caller`. The caller has already posed its own question, which named
  the audience and the content-check findings under "Audience" and "Content check" below, and the
  user chose to republish. This fragment then poses no question and skips the completion-mode,
  non-interactive, and end-state gates, because the calling workflow already decided them; the
  hidden-mode gate, the capability gate under "Availability", the content check's blocking rule,
  and verification still apply. It
  accepts only the republication arm of the three-way rule; any other outcome stops and is reported
  to the caller;
- optionally `formatting: outstanding <blocker>`, from `effective-flow plan` only, when its
  `interactive-plan-formatting` result is `outstanding`. `consent: given-by-caller` and
  `plan-pr-continuation` callers never pass it.

`P`, `A`, and every path built from `<plan.dir>` reach a command only as one literal, quoted
argument each — single-quoted, with every `'` inside written as `'\''` — behind `--` where the
command takes one, and as `':(literal)<path>'` wherever Git reads a pathspec; they are never
interpolated unquoted. The helper's path rule admits whatever `plan.dir` may hold, `&`, `;`, `$`,
and quotes included, so this quoting, with the stdin rule under "Content check",
is the only shell boundary.

A candidate's head branch, `<head-branch>`, comes from `pr-list`, and Git admits branch names that
carry `$(...)`, `;`, or quotes, so it follows the same rule: every command that receives it — the
`fetch` refspec, `rev-parse`, `merge-base`, `branch`, `update-ref`, `worktree add`, and `push` —
receives it only inside one literal, single-quoted argument, never interpolated unquoted. A name
that fails check 5's `check-ref-format` reaches no further command.

### Mode and gates

Decide these before any Git operation. The first entry that applies ends publication; under
`consent: given-by-caller` only the hidden-mode entry is evaluated:

- **`delivery.completion` is `merge` or `branch`, or the row is missing** (default `merge`): the
  plan stays local as today. Ask nothing and report no publication line.
- **`delivery.completion` holds an invalid value:** publish nothing, and report it as unavailable,
  naming the value.
- **Hidden mode (`visibility: hidden`):** publish nothing, and report it as unavailable. Hidden-mode
  plans stay untracked under the forced `plan.dir`, and nothing published may name Effective Flow.
- **A `non-interactive` run without caller consent:** publish nothing, and report that publication
  was not attempted because the question could not be posed.
- **The end-state gate, without caller consent:** treat a positive final `openPoints` value as a
  blocking open-point count, including after a declined deep review. If the count is positive or
  the result is `Revision required`, skip the offer and report publication as unavailable, naming
  the count or review result that requires clarification.

`pr` continues below. `null` continues too, and the single question below is its run-time choice;
no separate completion question is asked.

### Availability

The interactive plan overlap inventory has its own read contract in `plan-overlap`. It reuses the
publication marker, with bounded open-PR pages and target-pinned evidence across plan paths.

**Load on demand:** Read `shared/worktree-integration.md`, when the mode and gates above left publication open — its receipt, base-resolution, provisioning and lifecycle rules apply from here, and reading it is mandatory before any `git worktree add`.

**Load on demand:** Read `shared/remote-helper-contract.md`, when the mode and gates above left publication open and the helper's `probe` or `pr-list` is about to run.

Resolve, read-only and in order. Any failure makes publication **unavailable** with that named
reason: ask nothing, write nothing, and report it.

1. Issue and verify an execution-location receipt for the invocation checkout and retain its
   verified `RUNTIME_STATE_ROOT`. That receipt authorizes no write in the invocation checkout.
2. Resolve the base for the plan at `P` under "Base-branch resolution" and keep both results, the resolved
   base ref to branch from and the resolved local base branch as the pull-request target. The base
   must be resolved through the remote-configured arm on `origin`, as `effective-flow pr` requires. Its
   fetch is the only Git operation so far, and it commits nothing, moves no local branch, and stages
   nothing.
3. Run the helper `probe` with `RUNTIME_STATE_ROOT` as `cwd`. The capabilities
   `pullRequestDraftCreate`, `pullRequestTitleUpdate`, and `pullRequestMarkReady` must all be `true`.
   Any other value names that capability as the reason: a draft that no later delivery could
   finish would otherwise be stranded. `CLI_MISSING`, `AUTH_FAILED`, a missing `origin`, or an
   unreachable forge names its error code.
4. Require the plan file at its final path `P` in the invocation checkout.

### Discovery and verification

Invoke the helper's `pr-list` for open pull requests with `planPath` set to `P` and
`RUNTIME_STATE_ROOT` as `cwd`. The helper returns only the items whose helper-parsed `planPrMarker`
equals `P`, and it omits their bodies. Never read a pull-request body or its comments for
discovery, and never parse a marker yourself. A failed or unsupported `pr-list` makes publication
unavailable, because an existing plan pull request cannot be ruled out. The implementation side
applies the same filter and checks.

Before the three-way rule, drop every returned item whose `sameRepository` is not `true`: `false`,
and an absent field, which counts as foreign and is never hydrated, so discovery never runs
`pr-read` and never sees a body. Report each dropped item as an ignored foreign pull request with its
URL. Only a remaining candidate that fails check 1, 2, 4, or 5 blocks.

A remaining candidate counts only when all five checks hold:

1. its `planPrMarker` is present and equals `P`, and no `planPrMarkerError` is present;
2. its `state` is open and its `draft` is `true`; a ready pull request, or a `draft` that is absent
   or any other value, fails this check;
3. its `sameRepository` is `true`, as the filter above already established;
4. its `base` equals the resolved local base branch;
5. its head changes against the merge base touch only `P`. First validate its head branch with
   `git -C <RUNTIME_STATE_ROOT> check-ref-format --branch '<head-branch>'`: unless that exits `0`
   and prints the name unchanged, the check fails as "unsafe head branch name", and the name reaches
   no further command. Then fetch the head branch into a named remote-tracking ref with
   `git -C <RUNTIME_STATE_ROOT> fetch origin 'refs/heads/<head-branch>:refs/remotes/origin/<head-branch>'`,
   which commits nothing, moves no local branch, and stages nothing, and read the **fetched head
   OID** with
   `git -C <RUNTIME_STATE_ROOT> rev-parse --verify 'refs/remotes/origin/<head-branch>^{commit}'`.
   Take `<merge-base>` from
   `git -C <RUNTIME_STATE_ROOT> merge-base <resolved base ref> <fetched head OID>`, then list
   `git -C <RUNTIME_STATE_ROOT> diff --name-status -z --no-renames <merge-base> <fetched head OID>`.
   Every entry must name `P`, or be the deletion (`D`) of `A`: that pair is the `A` → `P` rename a
   publication after a revision from the archive commits. A failed fetch is reported as "head could
   not be fetched" and a failed command by its name, each as its own reason, never as a path set that
   touches non-plan paths. The run never forces the fetch, so a force-updated remote head keeps
   failing it until the user runs a manual `git fetch`.

Apply the three-way rule:

- **No candidate:** first publication, unless the base already tracks `P`. Probe it read-only with
  `git -C <RUNTIME_STATE_ROOT> ls-tree -z --name-only <resolved base ref> -- ':(literal)<P>'`: an
  entry equal to `P` means the base acquired a plan at the same path after this run named it, so
  publication is unavailable with `P` reported as already tracked on the base, and nothing is
  asked or written; a nonzero exit is its own named reason.
- **Exactly one verified candidate:** republication onto its head branch. When
  `git -C <RUNTIME_STATE_ROOT> hash-object -- <absolute plan path>` equals
  `git -C <RUNTIME_STATE_ROOT> rev-parse <fetched head OID>:<P>`, there is nothing to republish: ask
  nothing, and report it as unavailable because that pull request already carries this plan.
- **Several candidates, or one that fails verification:** publication is unavailable. Report every
  candidate with its URL and its first failed check, never pick one, and never open a second marker
  pull request. A head whose check-5 path set touches non-plan paths carries non-plan commits, so
  the report adds that neither `effective-flow iterate` nor `effective-flow merge-gate` finishes a plan pull
  request: neither archives the plan nor finalizes the draft.

A plan pull request that was merged has already been archived by its delivery, and one that was
closed without merging is not open. Neither is a candidate, so publishing that plan again starts a
fresh branch.

**Branch name, first publication only.** Name it by "Shared preconditions" step 4, with `cwd`
`RUNTIME_STATE_ROOT`, `skill` the tool in the plan's recommended-workflow field (`build`, `fix`,
`refactor`, or `docs`) and `text` the plan title. The name is never the discovery key. A returned
name that `git -C <RUNTIME_STATE_ROOT> ls-remote --heads origin <name>` lists is taken as well, so a
stale remote-tracking ref cannot hide a remote branch: add it to `excludeNames` and call again until
the listing is empty, then report the chosen name.

### Audience

The helper reports no repository visibility, so the audience is always "possibly public: everyone
who can read `<remote>`", where `<remote>` is the `origin` host and repository path. Never read the
visibility through a provider CLI directly.

### Content check

Before the question, scan the plan file and, on a first publication, the pull-request title and
body rendered once under "Pull request shape", including its `Requirement` summary: run
`node <skill-root>/scripts/plan-publication.mjs scan` with one JSON object on standard input —
`cwd` the invocation checkout's root, `runState` `interactive`, `planFile` `P`, and on a first
publication `title` and `body`, with `firstPublication: true`. Pass that object through a here-document with a quoted delimiter
(`<<'JSON'`) or a file, never inside `echo` or a double-quoted string. The script owns the finding
classes and their confidence; this fragment lists none.

For the first publication, the helper refuses closing keywords and derives `data.issueReference`
from the scanned plan header. Append that exact non-null `Refs #<N>` line to the supplied body
with two newlines, exactly as scanned; if null, keep the body unchanged. Retain `data.planSha256`
to bind this result to the staged plan. A missing or malformed result stops publication.

`data.blocking` and `data.acknowledgeable` are arrays of finding ids `<class>:<field>:<line>`. A
high-confidence finding, listed in `blocking`, makes publication unavailable before the
question, also under `consent: given-by-caller`. A failed scan — a nonzero exit, an envelope that
does not parse, or `ok: false` — makes publication unavailable the same way, naming its error code.
The lower-confidence findings, listed in `acknowledgeable`, go into the single question below.

Name each finding by its id — class, field and line — never by the matched value, so the question
never repeats a secret. State "no findings" explicitly when there are none. There is
no second question, and answering "Publish" is the explicit acknowledgement of every finding it
listed. The question's last clause, `Formatting outstanding: <blocker>.`, appears only with the
`formatting` input, and answering "Publish" then acknowledges the unformatted plan.

The unattended `plan` entry runs this `scan` with `runState` `unattended` on its own plan before
completion (`unattended-planning`), so a plan-content `SCAN_BLOCKED` in a later publish is a rare
integrity signal.

### The single question

Ask exactly once, naming the remote, the base branch, the branch, that the pull request is a draft,
the audience, and the findings. On republication name the open pull request's URL and its branch
instead of a new branch.

If the mode, gates, availability, and discovery above left publication available, the run is interactive, and no `consent: given-by-caller` input was supplied: Ask the user: **Publish this plan to <remote> as a draft pull request against <base> on the new branch <branch> (republication: add a commit to the open pull request <URL> on <branch>)? Audience: <audience>. Content-check findings: <findings, or none>. Formatting outstanding: <blocker>.**
- Publish -- Commit the plan in a temporary worktree and open the draft pull request, or on republication update the open pull request
- Keep local -- Leave the plan untracked in this checkout; nothing is committed, pushed, or opened

"Keep local", or a question left unanswered or skipped, publishes nothing and is reported as
declined.

### Temporary worktree

**Load on demand:** Read `shared/worktree-conflict-stop.md`, when the temporary worktree's `worktree path-resolve` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run.

Provision one Effective Flow-owned worktree under "Worktree execution" step 2 of the loaded
`worktree-integration`, with its receipt and its lifecycle record, and with these differences
only:

- **It is always a separate worktree, and it never switches a checkout.** `worktree.enabled: false`
  does not apply, because publication never switches, stages in, or commits in the invocation
  checkout. Under a harness-managed receipt (a Claude Code or Codex worktree session) it is a
  **sibling**: one Effective Flow-owned worktree under the resolved base of the verified
  `RUNTIME_STATE_ROOT`, never nested inside the harness worktree, which is never switched.
  This is a stated exception to the "Determine mode" rule that reuses a harness-managed checkout.
- **Its path is distinct:** step 2's `worktree path-resolve` and `worktree path-prepare` run with
  purpose `plan-publication` and `cwd` `RUNTIME_STATE_ROOT`, also under a harness receipt, with
  `worktree-conflict-stop` between them, so the
  leaf is `<base>/<repo>/<SESSION_ID>-plan-publication` and `effective-flow plan` and `effective-flow apply`
  in one session never collide on the delivery leaf. The caller's worktree-record exit self-check
  includes this path as the run's own.
- **Its receipt** is `effective-flow-created` with the calling workflow and purpose
  `plan-publication`. Its record, written with `worktree record-init`, carries the same workflow
  and branch policy `retain`, so the caller's self-check finds it by session and workflow.
- **No `worktree.setup` runs**, because a one-file commit needs no dependency install. Record the
  setup status as `skipped`.
- **First publication:** `git worktree add <WORKTREE_PATH> -b <branch> <resolved base ref>`, with
  `creationOid` set to the new branch's OID.
- **Republication adds a new commit on the existing branch and never uses `-b`.** Here
  `<head-branch>` is the candidate's head branch. A branch checked out in any other checkout stops
  the run and names that checkout, with no forced or detached workaround. Otherwise apply the
  local-branch-state rule below, then run `git worktree add <WORKTREE_PATH> '<head-branch>'`, with
  `creationOid` set to the fetched head OID.

**Local-branch-state rule.** Compare the local branch `<head-branch>` with the fetched head OID.
Every ancestry check is `git -C <RUNTIME_STATE_ROOT> merge-base --is-ancestor`; exit `0` passes,
exit `1` fails, and any other exit stops the run.

- **Absent:** create it as a tracking branch with
  `git -C <RUNTIME_STATE_ROOT> branch --track '<head-branch>' 'origin/<head-branch>'`, require it to
  resolve to the fetched head OID, and record that this run created the branch.
- **Equal:** use it.
- **Ancestor of the fetched head OID:** fast-forward it with the guarded
  `git -C <RUNTIME_STATE_ROOT> update-ref 'refs/heads/<head-branch>' <fetched head OID> <local OID>`.
- **Ahead** (the fetched head OID is its ancestor): stop, and name both OIDs.
- **Diverged:** stop, and name both OIDs.

### Staging

1. Probe both paths with `git -C <WORKTREE_PATH> ls-files -z -- ':(literal)<P>' ':(literal)<A>'`,
   and read the entries as the `plan-archival` detection does: each path is matched against the
   entries, and a nonzero exit stops.
2. **First publication:** a tracked `P` is a collision, whether or not `A` is tracked. The fresh
   worktree's index is the resolved base ref's tree, and copying onto an existing `P` would modify,
   and on merge replace, a plan this run never published: stop, report `P` as already tracked on
   the base, and publish nothing. When `A` is tracked and `P` is not, the base still tracks the
   archived plan, because this revision run brought it back from the archive. Record the move as a
   rename first: `git -C <WORKTREE_PATH> mv -- <A> <P>`. **Republication**, where the head branch
   tracks `P`: when `A` is tracked too, the branch carries two copies of one plan: stop, and report
   both paths.
3. Copy the plan's content from its absolute path in the invocation checkout to
   `<WORKTREE_PATH>/<P>`.
4. Stage by explicit path only: `git -C <WORKTREE_PATH> add -- ':(literal)<P>'`. Never use
   `git add -A` or `git add .`.
5. Reconcile the staged set with
   `git -C <WORKTREE_PATH> diff --cached --name-status -z --no-renames`. Split its output at NUL
   into status and path fields and compare each path byte for byte with `P` and `A`, so Git never
   C-quotes a path with Unicode, quotes, or other special characters. The set is exactly one entry
   naming `P`, or that entry plus the deletion (`D`) of `A`: that pair is the `A` → `P` rename. Any
   other path, a nonzero exit, or an empty staged diff stops before the commit. Record the
   staged-tree OID from `git -C <WORKTREE_PATH> write-tree` and the pre-commit `HEAD`.
6. For a first publication, hash the exact plan blob at `<staged-tree OID>:<P>` with SHA-256
   (read the bytes with `git cat-file blob`, not a text capture). If reading or hashing fails or
   the digest differs from `data.planSha256`, stop before committing; rerun publication from the
   content check instead of reusing consent for changed bytes.

The invocation checkout keeps its state: the plan stays untracked there, and a revision's unstaged
move back from the archive stays unstaged.

### Commit

Delegate the commit to `effective-flow commit` with the publication worktree's full verified receipt, the
expected branch, the declared paths, and the expected staged-tree OID. The type is `docs`, the
description is in `language.git`, and the message carries no AI attribution and no Co-Authored-By
trailer. Hooks run. The delegation carries the literal line `Next steps: suppressed` on its own
line, because `effective-flow commit` returns its result here.

Require the returned commit to be a new child of the pre-commit `HEAD` on the exact branch, with
the expected tree and no residual staged state. A hook that fails, including one that fails for
lack of setup, is reported with its cause. That is a controlled stop: transition the record from
`active` to `aborted`, and retain the worktree and the unpushed branch.

### Push and pull request

Run every step here from `RUNTIME_STATE_ROOT`, per "Rooted operations".

**First publication.** Delegate to `effective-flow pr` as a returning committed handoff. Pass the
execution root, the head branch, the resolved base ref and the resolved local base branch each named
as such, the verified head OID, the verified commit receipt as commit-only evidence, the scanned
title and body from "Pull request shape", unchanged, the title-type hint `docs`, and these lines, each on its own line:

```text
Draft: requested
Plan marker: <!-- effective-flow-plan-pr:v1 {"plan":"<plan.dir>/<file>.md"} -->
Next steps: suppressed
```

The marker carries `P` in its `JSON.stringify` spelling, so a `"` in it is written `\"`.

`effective-flow pr` performs the normal push of the branch in its own push step and returns its report
here. Require its `result: created`. A `reused` result means an open pull request already existed
for this branch, so the branch was not this plan's own: stop, report the reused pull request's URL
as not this plan's, and report publication as failed at `pr`.

Then confirm the draft, because Forgejo can ignore the work-in-progress prefix a draft request
rests on. Run `pr-list` again with `planPath` set to `P`, take the item whose URL equals the
reported one, and require its `draft` to be `true`. A failed read, no such item, or any other
`draft` value means the pull request is not confirmed as a draft: never claim one, and report
publication as failed at `pr`, naming the pull request's URL as open but not confirmed as a draft,
which the implementing run's verification rejects until it is a draft again.

**Republication.** Require the local branch still to resolve to the verified commit, then push it
normally with `git -C <RUNTIME_STATE_ROOT> push origin '<head-branch>'`. `effective-flow pr` is not called,
because the open pull request already carries the new commit. A rejected push means the remote head
moved: stop and report it, and never overwrite remote history.

### Issue mirror

**Load on demand:** Read `shared/issue-state-sync.md`, when the plan header names an issue and the publication ended as `published` or `updated`.

Mirror that issue once with no `event`, reference and target from the published plan. A failed mirror
changes neither the publication result nor the plan; it is its own line beside the publication line.

### Withdrawal

Once the commit is verified, withdraw the worktree after the push and pull-request step, whatever
its outcome, through "Handback and completion action" step 4 of the loaded `worktree-integration`:
one `worktree remove` call for this record, with that step's denial fallback. The `retain` policy
keeps the branch. A stop before a verified commit instead calls `worktree transition` to `aborted`
after a controlled stop, or to `failed` after an error, and retains the worktree and the branch. The invocation checkout and `RUNTIME_STATE_ROOT` are never a cleanup target.

### Pull request shape

- **Title at publication:** `docs: plan <plan title>`. The description follows `language.git`, so
  `de` gives `docs: Plan <plan title>`; the `docs:` type never changes. On Forgejo the provider's WIP
  draft prefix may precede it.
- **Body at publication**, in `language.forge` and with no AI attribution: one sentence saying that
  the implementation follows as further commits on this branch, the plan path `P`, and the checked
  `Requirement` summary. A plan with an `**Issue:** #<N>` header adds the non-closing `Refs #<N>`
  line from the content check, not a closing keyword. `effective-flow pr` places the marker line from
  `Plan marker:` as the body's own line after that checked body.
- **At delivery**, the implementing run's `effective-flow pr` derives the final title and body in its
  step 9 and keeps the marker line.
- **Unattended Issue Buddy plans** get the same title and body shape, plus the recommended workflow
  and review status, rendered inside the `plan-publication.mjs` helper from the plan bytes.

### Approval binding

Publication approves nothing; the unattended `publish` reports the committed plan's approval
digest as `approvalDigest` beside `commitOid` for the confirmation `shared/plan-approval.md` owns.

### Prohibited on every path

Nothing here rewrites history or bypasses hooks. Never use `--force`, `--force-with-lease`,
`--no-verify`, `commit --amend`, a `rebase` of any kind, a `squash` of existing commits,
`reset --hard`, `checkout -f`, `clean`, or `push --delete`. Never switch, stash, or stage in the
invocation checkout.

### Report vocabulary

Exactly one publication line, in one of these shapes:

- **published** as a draft pull request that the read-back confirmed, with its URL, the branch, and the audience, plus the note:
  do not run `effective-flow merge-gate` or `effective-flow iterate` on the plan pull request before
  `effective-flow apply`. Their rounds can push commits onto the plan branch, and a commit that changes a
  path other than the plan then fails the continuation's verification; a pure merge of the base into
  the head passes it;
- **updated** an open pull request, with its URL, plus the caveat that existing approvals may no
  longer apply;
- **declined**;
- **unavailable**, with its named reason;
- **not attempted**, because the run was a non-interactive delegation;
- **failed** at a named step — worktree, staging, commit, push, or `pr` — stating whether the branch
  exists locally and on `origin`, whether a pull request exists, and the path of any retained
  worktree.

A `published`, `updated`, or `declined` line adds `formatting outstanding: <blocker>` when the
`formatting` input was supplied. Each ignored foreign pull request is reported alongside that line. Under `consent: given-by-caller`,
the caller relays this line in its own report.

Returning commit/PR publication adapters retain the planning workflow's overview. Eligible cross-agent reporting uses each hop's own immediate-parent context under `shared/subagent-progress.md`; same-session calls integrate directly. No progress grants publication consent or changes artifact/commit verification.
