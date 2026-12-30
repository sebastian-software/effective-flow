# Remote Tracker

[`/effective-flow review`](./tools-quality.md) and the review processing in
[`/effective-flow apply`](./tools-implement.md) can keep findings in three ways: locally as a
Markdown report, remotely as issues on GitHub or Gitea, or in an external project-management
tool your team already uses. This guide explains all three targets and how you switch between
them; the field reference is in [Configuration](./configuration.md#block-tracker).

The target is the place that owns issue identity for a run. `tracker.mode` selects it:

| `tracker.mode` | Target                                                      |
| -------------- | ----------------------------------------------------------- |
| `local`        | Markdown report under `.effective-flow/review/` (default)   |
| `remote`       | the issue tracker of your `origin` remote (GitHub or Gitea) |
| `external`     | the tool named by `tracker.externalTool`                    |

In [hidden mode](#hidden-mode) the target is always `local`.

## Local mode (default)

Without further configuration (`tracker.mode: local`), review and findings processing behave
as usual: findings land in a Markdown report file under `.effective-flow/review/`, no external
CLI is called, and no network connection is needed. This report stays – like all runtime state
under `.effective-flow/` – local and untracked.

## Remote mode (Git forge)

With `tracker.mode: remote`, `/effective-flow review` creates one direct issue for each admitted
root cause on your Git hosting service. It creates no new review epic. `/effective-flow apply`
discovers these direct findings and still reads legacy epics created by older versions.

Admission requires concrete current reachability and exactly one reason: `material-harm` or
`irreversible-commitment`. Current-scope problems are corrected in the active delivery; ordinary
maintainability, optional completeness, polish, and convenience create no durable issue.
Each direct issue carries the admission reason, evidence and digest, reachability anchor,
root-cause signature, scope/containment rationale, why-now, and objective completion condition.
Missing metadata never implies admission.

When an existing finding falls below that threshold, you confirm its exclusion and the exact
reason. Effective Flow posts one versioned receipt and closes the issue as not planned where
the tracker supports that outcome. On other targets the issue stays open and the receipt keeps it
out of discovery while its gate, signature, evidence and reachability still match. Reopening an
issue never replays the earlier close.

Local Markdown reports use `language.workflow`. Issue bodies, epic prose, issue comments, remote
review content, and review-thread replies use `language.forge`; existing German and English
artifacts retain their language when updated. Headings, field names, and displayed values are
rendered consistently in the selected artifact language. Labels, finding IDs, action values,
paths, and HTML idempotency markers remain identical across languages so deduplication and routing
continue to work.

### Tool detection

For the forge target, Effective Flow does not distinguish between GitHub and Gitea itself, but
reads your repository's `origin` remote:

- host exactly `github.com` → tool `gh`
- any other host → tool `gt`, the Gitea CLI

For an ambiguous host (e.g. self-hosted GitHub Enterprise), you force the tool via
`tracker.remoteToolOverride: github` or `forgejo`, where `forgejo` is the value for Gitea; in the
default `auto`, automatic detection decides. The prerequisite in every case is a Git repository
with an `origin` remote as well as an installed and authenticated CLI (`gh auth status` or
`gt auth status`) – if one of these is missing, Effective Flow aborts with a clear error message
instead of silently falling back to `local` (see [Troubleshooting](./troubleshooting.md)).

GitHub and Gitea are the supported forges, and both are first-class. Gitea runs through the
provider whose identifier is `forgejo`, a name it keeps for historical reasons, so the `forgejo`
value above selects Gitea. Forgejo is no longer considered: a Forgejo instance may still work
through the shared adapter, but it is neither tested nor are problems specific to it fixed. See
[Supported forges](../adr/supported-forges.md).

Minimum versions: `gh` 2.0.0 and `gt` 2.1.0. Effective Flow checks them once at the start of a
remote run, so an unsupported CLI surfaces before any work is done rather than at the delivery
point. `gt` is the Gitea project's CLI ([releases](https://gitea.com/gitea/cli/releases)); 2.1.0
is the version it was verified with, and there is no fallback to an older release or to another
client. It was verified against a Gitea instance. Another program
named `gt` first in `PATH` (for example Graphite's CLI) is recognized and refused. Logins
that `tea` created are not taken over: install `gt` and log in once per instance (see
[Troubleshooting](./troubleshooting.md#gh-command-not-found-or-gt-command-not-found)). Three of the
operations behind the `merge-gate` tool need a higher `gh` floor of their own; see
[Merge gate operations](#merge-gate-operations).

`tracker.remoteToolOverride` is a forge setting. It is ignored while the target is `external`.

**Gitea capabilities are probed from `gt --help`.** Each capability needs these flags,
which Effective Flow checks once per run and reports as `UNSUPPORTED_CAPABILITY` when one is
missing:

| Capability                    | `gt` command and flags                                                                            |
| ----------------------------- | ------------------------------------------------------------------------------------------------- |
| issue create                  | the `gt api` transport, plus label list                                                           |
| issue body edit               | `issue edit --body`, plus the `gt api` transport                                                  |
| issue labels                  | the `gt api` transport; adding also needs label list                                              |
| pull request create           | `pr create --title --body --head --base --json`; drafts also `--draft`                            |
| pull request body edit        | `pr edit --body`, plus the `gt api` transport                                                     |
| pull request title            | `pr edit --title`                                                                                 |
| mark ready                    | `pr edit --title --ready`, the `WIP` wording in `gt pr ready --help`, plus the `gt api` transport |
| label list                    | `label list --json --page --limit`                                                                |
| label create                  | `label create --json --color --description`, plus label list                                      |
| raw reads, comments, merge, … | `gt api` with `--include`, `--method` and `--input`                                               |

`gt` is called with `--host <instance URL>` of the one account Effective Flow selects: the active
account of that host that has a usable credential (`gt auth status`). With several accounts on a host,
switch with `gt auth switch`.

A create that failed but may have left the item behind – for example because the forge stored the
issue without its labels – reports `mutationMayHaveSucceeded: true` and is not retryable. It carries
the created `number` and `url` when the reported URL belongs to this repository, otherwise at most the
raw output. Do not repeat the create; check the forge for that item first.

### Labels

Effective Flow uses the names configured under [`tracker.labels`](./configuration.md#block-tracker).
The defaults are `needs-planning` and `ready` for readiness; `planned`, `approved`, and
`in-progress` for the displayed plan status; `bug`, `enhancement`, `documentation`, and
`refactoring` for finding kinds; and `critical`, `important`, and `note` for severity. A person
can select `wontfix` to send a finding to the ADR decision path.

The workflows read plans and their verified tracker records for selection, deduplication, and
delivery status. They use readiness and `wontfix` as human input. Earlier machine labels may
still be visible on historical issues. Shared labels are removed only when Effective Flow has
recorded its own addition.

**Label creation reads before it writes.** Creating a label is two commands, not one: Effective
Flow lists the repository's labels and only then creates the ones that are missing. That read is
what makes repeated runs safe. Neither forge offers an idempotent create, and an unconditional
create through `gt` used to add another copy of every lifecycle label on each run. When a name exists more than once, an issue gets
one label: the repository's own before one of your organization, which is used only for a name the
repository does not have. The read costs one extra `gh` call on GitHub
and two extra `gt` calls on Gitea per label, which is the price of not producing duplicates.

The consequence to know about: if that read cannot run, Effective Flow **aborts instead of
creating**. Label creation is the first tracker write of `/effective-flow review` and of the
issue-driven `/effective-flow apply`, so the whole run stops before it changes anything. Two
things can trigger it, each with its own error code rather than a silent workaround:

- **`gt` cannot list or create labels the way the pre-check needs.** Reported as
  `UNSUPPORTED_CAPABILITY`, raised before any label command runs. Effective Flow checks at startup
  that `gt label list` accepts `--json`, `--page`, and `--limit` and that `gt label create` accepts
  `--json`, `--color`, and `--description`. All of them exist in `gt` 2.1.0, the minimum version
  named above, so this only appears on an installation that reports a new enough version but is
  patched or replaced. Install an official `gt` 2.1.0 or newer.
- **The forge failed the label read.** Reported as `COMMAND_FAILED`, marked retryable. On Gitea,
  a failed `gt label list` exits nonzero, and an empty list is accepted only as the page past the
  end, never as the answer to a failed read, because trusting it would create the duplicates this
  pre-check exists to prevent. On GitHub the read fails outright and stops the run in the same
  place. Either way this is usually transient
  – a forge outage, an expired token, a repository your account cannot read – so check the forge's
  availability and your CLI account (`gh auth status` or `gt auth status`), then run the command again.

Labels that a previous version already duplicated are **not** cleaned up; the pre-check stops the
growth but removes nothing. Deleting a label on Gitea also detaches it from every issue that
carries it, so that cleanup is a deliberate manual decision rather than something a run does on
your behalf. An existing label is likewise never updated: a label that already carries a different
color or description keeps it.

### Native sub-issues created during planning

`/effective-flow plan-issue` leaves routine technical decomposition to the later plan file. A broad issue or independently implementable outcome does not by itself justify another
issue. It may propose a native child only for an independently admitted `material-harm` or
`irreversible-commitment` root cause, and only when the resolved tracker proves that it can both
list native children and create an issue under the current parent as one operation. These
capabilities are deliberately stricter than generic issue creation:

- **GitHub:** the tracker helper owns the provider-specific mapping for native child reads and
  atomic parent-aware creation. It probes that capability before the first creation preview or
  write; workflows use only the provider-neutral helper operations and never assemble a raw GitHub
  command themselves.
- **Gitea:** the `gt` adapter currently exposes neither verified native operation, so
  decomposition fails closed. `plan-issue` can still clarify the parent as one issue; it does not
  create standalone children or invent a checklist relation.

Before the first child write, one marked decomposition comment records the exact proposed set in one
v2 section built by the tracker helper. The whole section is bound to the artifact language,
the resolved target, the active parent, and every child's unique stable key, title, workflow,
self-contained body, status, and draft hash. On a forge, identities belong to the exact resolved
host and repository; a URL from another host or repository never aliases the same issue number. An
external tracker keeps each tool-native identifier or URL as an exact identity and never collapses
it by a trailing number. Created child identities must also be unique, and only a record with
status `created` may carry one. You approve that exact set explicitly.

The helper validates the complete persisted section against its bound records and byte-for-byte
visible rendering. Editing a displayed title, body, workflow, status, identity, or the encoded
record independently is treated as tampering or corruption and fails closed. The workflow rebuilds
the full section for a legitimate state transition; it never patches one hidden marker or visible
entry in isolation. Only a decomposition comment written by the account that runs Effective Flow
counts; one by another account is ignored and reported. A split recorded in a planning comment of an
earlier version stays readable.

Before persistence, each child body must contain exactly one language-matching workflow field that
agrees with its bound record. The field must be top-level: blockquoted and fenced examples do not
count. Every Markdown fence in the body must close before persistence; otherwise the helper-appended
final child marker would remain hidden inside the fence and the operation fails closed. Child titles
and bodies are also sanitized: recognizable assigned values such as AWS access keys, refresh tokens,
Authorization Bearer/token/Basic credentials, private keys, client or session credentials, and
prefixed environment variables such as `GH_TOKEN`, `NPM_TOKEN`, or `DATABASE_PASSWORD` are redacted.
Sentence-like, punctuated security prose such as `Token: support refresh-token rotation.` remains
unchanged. Empty, unterminated, residual, or other ambiguous credential forms fail closed rather
than being guessed at, and secret-bearing labels are rejected rather than redacted. This boundary
does not claim to recognize every possible secret.

For a GitHub decomposition, the complete decomposition comment has an aggregate limit of
65,536 UTF-8 bytes. The helper checks the generated child section and then the complete stamped
comment before persistence, reporting the section, other comment content, and per-child size
contributions if it does not fit. It never truncates a child or bypasses the canonical section.
A provider can still reject its own smaller limit as a fail-closed persistence error.

For each approved draft, Effective Flow reads the native child list immediately before the create
preview and again immediately before applying the unchanged preview. If the child appears between
the two reads, its stable key recovers it without another write. The local checks enforce only the
child-count and parent-state constraints those reads expose. Hierarchy depth, permissions, or
provider limits that cannot be proved locally remain fail-closed provider errors; the guide does
not treat them as preflighted. After a successful create or recovery, a third native-child read
must show exactly one valid same-parent match before the decomposition comment is updated to `created`.

The three-read sequence reduces duplicate creation for one sequential or resumed workflow, but it
is not a provider-wide lock. Where the provider offers no atomic conditional mutation, simultaneous
runs can still race after the final pre-create read. A duplicate that becomes visible during the
post-create read or later reconciliation fails closed. Effective Flow therefore does not promise
global uniqueness across concurrent writers.

If a create command fails after the tracker may already have accepted it, Effective Flow does not
retry blindly. It reads the native children again: one matching key recovers the child, while zero
or multiple matches keep that proposal unresolved. If only part of a set was created, valid
children remain in place, the decomposition comment records created and missing items, and the parent
keeps `needs-planning` until a fresh run reconciles the set. There is no fallback to
generic issue creation, a create-then-link sequence, sibling issues, or a Markdown checklist.

A native child's decomposition key is recognized only as the final nonblank standalone line of its
body. Quoted or fenced child markers remain ordinary prose. The parent comment likewise accepts
one ordered canonical section whose record controls stay inside its boundaries; quoted or fenced
section examples are ignored. Record controls outside those boundaries, duplicate controls, or any
noncanonical encoded or visible rendering are rejected, and callers must not handwrite them. A
malformed, duplicated, invalid, misplaced, or wrong-parent child marker is isolated as a structured
diagnostic on that provider-verified child; it does not discard the child or abort reads of its
siblings. Planning and implementation reconciliation still fail closed on that diagnostic. They
never infer a key from the child's title or quietly accept an incomplete mapping. Lifecycle and
merge observation can still use the provider-verified native relationship and the receipted child
identity.

## External target

With `tracker.mode: external`, issue work lives in a project-management tool outside your Git
forge. Four settings describe it:

- `tracker.externalTool` – the short, stable identifier of the tool that holds the issues.
  Required for this mode.
- `tracker.externalToolHint` – optional free text that lets a run find the right connection:
  the name of an MCP server, a workspace, a team or project key, the tool's identifier
  convention, or the names of its states.
- `tracker.externalStartedState` – the stable ID of the native state that means started in that
  exact tracker context, or the connection's exact write token only when it exposes no ID.
- `tracker.externalDoneState` – the same, for the **terminal** state that means done. The merge
  gate's offered post-merge transition reads it, and so does its post-merge observation of an issue
  that is already closed, which needs it to tell a completed issue from a withdrawn one. Unset, it
  makes that offer unavailable and leaves an already-closed issue recorded as reconciliation
  unavailable; it changes nothing else.

Effective Flow ships **no** adapter, no list of supported tools, and no mapping onto any
product's API. `externalTool` and `externalToolHint` are connection hints for the run, not a
dispatch table; `externalStartedState` and `externalDoneState` are tracker-native values that the run
verifies against that connection. A run establishes the connection and its capabilities at run
time, from a connection you have already set up on this machine – an MCP connection or an
installed, authenticated CLI.
There is no whitelist, and no capability is ever inferred from the tool's name. Naming your tool
here does not make it a supported integration: a run knows only what the connection you provide
can actually do.

Configure the target with [`/effective-flow setup`](./tools-setup.md). The first-call query
(see below) can only offer local and remote, because it never writes configuration and therefore
cannot record the tool identifier this mode requires.

### What sends its content to the external tool

| Artifact                                                      | Where it lives on an external target                    |
| ------------------------------------------------------------- | ------------------------------------------------------- |
| Direct review findings, legacy containers, and their comments | the external tool                                       |
| Issue-driven work (`apply`, `plan-issue`)                     | the external tool                                       |
| Pull requests, PR comments, PR review threads                 | always the Git forge behind `origin`                    |
| Plan files                                                    | always committed under `plan.dir` (default `docs/plan`) |
| Investigations                                                | always local under `.effective-flow/investigation/`     |

Both issue-carrying flows follow the same target; one run never splits them across two systems.
Prose written to the external tool uses `language.forge`, exactly as forge issue prose does.

### This sends your content to a third party

Choosing an external target means Effective Flow writes issue and finding content into a system
outside your Git forge – typically a hosted third-party service. That content includes problem
descriptions, affected file paths and line references, recommendations, and the ready-made
reproduction prompt of a finding. Everyone with access to that tool, plus its operator, its
notifications, and its integrations, can see it.

Decide this deliberately, with whoever owns data protection in your team. Effective Flow does not
anonymize, summarize, or redact finding content for an external target; it writes the same bodies
it would write to a forge issue.

### Connection and fail-closed behavior

Before its first read, a run resolves exactly **one** connection for `tracker.externalTool`,
guided by the hint, and names it in its status output. If it cannot, it aborts – it never guesses
and never quietly writes somewhere else:

| Situation                                                               | What happens                                                |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| `tracker.mode: external` without `tracker.externalTool`                 | abort, pointing to `/effective-flow setup`                  |
| no MCP connection and no authenticated CLI for that tool                | abort with the missing connection named                     |
| several plausible connections and no decisive hint                      | abort; sharpen `tracker.externalToolHint`                   |
| the connection cannot do something a flow needs (e.g. update a comment) | abort before the first write, naming the missing capability |
| no single writable started state can be resolved for implementation     | finding: abort before code; planned issue: reported only    |

There is no fallback to the forge and none to `local`. Publishing to the forge instead would
scatter your issues across two systems, and falling back to a local report would hide work you
asked to publish. Every abort happens before the first write and leaves your workflow state
intact, so the run is resumable once the connection is fixed. See
[Troubleshooting](./troubleshooting.md#the-external-tracker-connection-could-not-be-resolved).

### Labels, containers, and deduplication

The configured names under [Labels](#labels) use the external connection's classification
primitive. Effective Flow reports which primitive it used. Finding publication requires an identity,
issue body and comments that the connection can verify. The delivery is recorded by its pull
request receipt.

Before issue-backed implementation begins, Effective Flow lists the
writable native states fresh in the workspace, team, or project selected by
`tracker.externalToolHint`. A configured `tracker.externalStartedState` must resolve by stable ID
or exact accepted token to one writable, non-terminal state normalized as started. A display-name
match is not enough. If the key is unset and exactly one candidate qualifies, an interactive run
may propose its display name and stable value for that run. Only `/effective-flow setup` persists
the value. Zero or several candidates, a stale value, or a non-interactive run without a configured
value never leads to a guess: a review finding stops before implementation, and an issue with a linked
plan is implemented with the missing transition reported.

New review runs publish direct finding issues and use no container. The native/checklist mechanism
remains available only to read and reconcile legacy review epics and to support the separate
issue-driven flow. Creating a pull request does not complete a legacy native sub-item or tick its
checklist entry; `merge-gate` performs that reconciliation after merge.

That checklist fallback applies to legacy containers that group review findings; it does **not**
authorize issue decomposition by `plan-issue`. An external connection can offer decomposition only
for an independently admitted child and only when it proves the complete native-container
mechanism—native child listing plus writable native sub-item completion—and atomic
create-under-parent. When any guarantee is missing, the parent can still follow the ordinary
canonical-comment planning path, but no child issue is created and Effective Flow does not fall
back to the forge or a checklist. When all three are proven, the same exact-set approval,
stable-key reconciliation, and no-blind-retry behavior described for the forge applies through that
one external connection.

**Deduplication does not span targets.** A run only sees the target it currently resolves, so if
you switch targets, findings that already exist in the old one are published again in the new one.
Effective Flow reports this when a run publishes to a different target than the previous one; it
does not attempt to match findings across systems.

## Determining the target per run

Effective Flow determines the effective target in this order:

1. **Argument type:** if you pass a report file, that forces `local`; a forge issue number or URL
   forces `remote`; a tool-native identifier (e.g. `ABC-123`) or a URL of the configured external
   tool forces `external` – regardless of the config. A bare four-digit number always stays a
   legacy plan reference, and a mixed list that combines a forge reference with an external one is
   not resolved by guessing: Effective Flow asks you to split the call.
2. **Explicit wish in the task:** a plain issue or tracker wish ("as issues", "publish the
   findings") activates the target your project is configured for – it never overrides an external
   target with the forge. Only a wish that explicitly names the forge (GitHub, Gitea, `origin`)
   selects `remote`, and only one that names the configured external tool selects `external`.
   "Local only", "without issues", or "report only" selects `local`.
3. **Configuration:** otherwise `tracker.mode` from the
   [project-setup ADR](./configuration.md#block-tracker) applies.
4. **First-call query:** if none of these determines the target, Effective Flow asks for this run –
   local or remote. To persist an answer, and to configure an external target at all, use
   `/effective-flow setup`; the review workflow does not write configuration itself.

**Keeping a single run local.** Because `external` means publication to the configured tool, the
"local only" wish is your escape hatch: ask for "local only", "without issues", or "report only"
and that run writes a Markdown report under `.effective-flow/review/` instead of creating issues.
There is no configuration for the combination "issues in the external tool, findings only in a
local report" – you request it per run.

`tracker.externalTool` and `tracker.externalToolHint` are ignored for routing while the mode is
`local` or `remote`. They are kept in the ADR and reported once as ignored.

In [hidden mode](#hidden-mode) none of these steps can select `remote` or `external`: an issue
argument or an explicit wish for the forge or an external tool stops the run before any tracker
access instead.

Independently of the target: [investigations](./tools-understand.md) remain purely local under
`.effective-flow/investigation/` – they are never committed and never created as an issue – and
of the Effective Flow artifacts only the plan file is committed (see
[Worktree and Delivery](./worktree-and-delivery.md)).

## Security findings stay local first

Whenever findings would be published to a tracker – on the forge or in an external tool – a
finding classified as security relevant is **never** published on its own. An issue for an unfixed
vulnerability describes it with file, line, problem, and a ready-made reproduction prompt, is
visible to everyone with read access, and is propagated through notifications, mail, feeds, and
mirrors – deleting the issue later does not undo that. Publishing it into a third-party tool is a
disclosure with the same consequences, so the gate binds that target too.

Therefore `/effective-flow review` does this whenever it publishes to a tracker:

1. After durable-work admission, every admitted finding is classified for disclosure. Anything
   security relevant – above all anything reachable from outside through untrusted input, a
   network boundary, or an auth boundary – becomes `local-only`. An uncertain security assessment
   counts as security relevant; it does not change the finding's admission outcome.
2. The withheld admitted findings are written first to a local report
   `.effective-flow/review/review-report-YYYY-MM-DD-security[-N].md`, with a notice that the file
   must not be pasted into public issues, pull requests, or chats. Like all runtime state it stays
   local and untracked.
3. The remaining admitted findings become direct issues. Every public issue body stays silent
   about withheld findings – even a bare "3 security findings
   withheld" would tell an attacker that unfixed vulnerabilities exist.
4. Only then does Effective Flow offer to publish the withheld findings as issues as well, naming
   the disclosure consequence. Keeping them local is the default; an unanswered or non-interactive
   run publishes nothing. If you accept, each finding becomes a direct issue and its report entry
   records the issue number. That publication receipt transfers execution authority to the remote
   issue, so local `apply` skips the report copy.

This gate overrides `tracker.mode` and every other configuration value; there is no config key
that switches it off. Process the withheld findings with
`/effective-flow apply .effective-flow/review/review-report-YYYY-MM-DD-security.md`, exactly like
any local report.

**What the gate does not cover:** the fix delivery. A branch named after the vulnerability, a
commit subject like "prevent SQL injection in the upload endpoint", or a descriptive pull request
body discloses the same thing the gate withheld – and a PR is public as soon as the repository is.
Decide the wording of that delivery yourself, or fix security findings in a private fork before
publishing.

## Merge gate operations

[`/effective-flow merge-gate`](./tools-deliver.md) reads pull-request status, reads the submitted
reviews, waits for checks, merges, reads what a linked issue's clarification and planning comments recorded
as still open, and – after the merge – closes a linked issue whose plan was delivered, or on your
explicit confirmation one it assessed as completed, through fourteen additional forge operations of the same remote-tracker
helper. Like all PR work, they are inherently forge-bound: they never evaluate
`tracker.mode` and only need a Git repository, an `origin` remote, and an authenticated CLI.

| Operation                   | Capability              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| --------------------------- | ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr-status-read`            | `pullRequestStatus`     | Reads the head SHA, base ref, PR state, draft flag, check list, and mergeability as one logical read. On GitHub that is one GraphQL call carrying per-check requiredness and the forge's merge state; on Gitea it is three `gt api` calls and reports neither of those two facts (see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `pr-reviews-read`           | `prReviewsRead`         | A read. Returns every submitted review with its author, the commit it was submitted against, its state as one provider-neutral verdict token, its body, its submission time, its id, and its URL. A review with no submission time is a pending draft, never a verdict — GitHub omits the field, Gitea serialises a zero instant the helper normalizes to absent, and the `PENDING` state token is the portable cross-check on both                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `pr-checks-wait`            | `pullRequestChecksWait` | Waits inside the provider's native watch or the Gitea helper poller until checks complete or the supplied timeout elapses, then returns the normalized check list. Not used on T3 Code, where the host's pull-request watch replaces the wait                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `pr-wake-wait`              | `pullRequestStatus`     | Used on T3 Code where the host rejects its pull-request watch. Takes a `snapshotOnly` call to record a fingerprint of the pull request (state, head, base, resolved conflict state, pending check names, completed check conclusions, review ids and states, comment ids), or a `baseline` fingerprint to wait on. The helper polls every 45 seconds by default until the fingerprint differs or the timeout elapses (default 20 minutes, at most 90) and writes a digest-only result file below `.effective-flow/pr-wake/`, which the resumed run consumes and removes through the local `pr-wake-result` and `cleanup` prunes once no wisdom file names it. A mergeable value the forge computes only after the baseline does not wake it. On Gitea a conflict that arises or resolves does not wake it by itself, because `mergeable=false` is ambiguous there; the timeout's fresh read still sees it |
| `pr-merge`                  | `pullRequestMerge`      | Merges the pull request with the configured method; a mutation, so a run without `--apply` produces a dry-run plan and merges nothing                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `viewer-read`               | `viewerRead`            | A read, not a mutation. Returns the authenticated login and, where the provider states it, the account type (`User` or `Bot`), so the gate can tell its own writes from another account's across runs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `issue-state-wait`          | `issueStateWait`        | Reads a linked forge issue, waits once for the fixed 30-second grace period when it is still open, then performs one final read; it never polls or closes the issue. A pull request fails before the wait with `INVALID_PAYLOAD` and `details.reason: pull-request`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `issue-comments-read`       | `issueCommentsRead`     | A read, and the only one this gate performs purely for its report. Returns a linked forge issue's comments so the post-merge assessment can select the newest canonical planning comment and record the open points it holds. What it returns is report-only: no completion verdict, no terminal-transition offer and no write reads a word of it, which is why its text is the one thing the summary quotes. On Gitea it rides the `gt api` transport, like `issue-close` and `issue-state-wait`, so a `gt` whose `api` command lacks `--include`, `--method` or `--input` does not serve it                                                                                                                                                                                                                                                                                                             |
| `pr-merged-plan-evidence`   | `pullRequestRead`       | A read, used only to assess a linked issue after the merge. Given the merged pull request and at most three forge issue numbers, it returns the `## Test results` (or `## Testergebnisse`) section of each plan that the pull request archived directly under the configured plan directory's `archive/` folder and whose `**Issue:**` header names that issue. It admits nothing from a pull request that fails the source-trust gate (same repository, author with write permission), returns before any read in hidden mode or for an empty list, and is bounded to 3000 listed files, 60 listing pages, 20 candidates and a 32 KiB section. A truncated listing admits nothing, and every other candidate is reported once with a closed rejection reason. It writes nothing to the forge (its Git fetch may add local objects); `merge-gate` treats a returned section as data and never quotes it   |
| `pr-issue-references`       | `pullRequestRead`       | A read, used only when a pull request carries no lifecycle receipt at all. It returns at most five same-repository issues the pull request references, each with its source: GitHub's own closing links for a default-branch base, otherwise the body's closing keywords without a directly preceding negation, plus `Refs`/`References` and the `**Issue:**` header of a plan this pull request archived. It answers only for a pull request from this repository whose author has write permission, and its digest covers only the found references                                                                                                                                                                                                                                                                                                                                                     |
| `pr-round-snapshot`         | `pullRequestRead`       | Reads the ordered, distinct `parts` selected by the caller from `pr-read`, `pr-status-read`, `review-threads-read`, `pr-comments-read`, `pr-reviews-read` and `viewer-read`. The parts run in parallel, and each entry in `data.parts` contains that read's normalized data or its error. On GitHub a rejected credential fails the whole call with `AUTH_FAILED`; on Gitea it stays a part error.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `merge-gate-entry-snapshot` | `pullRequestRead`       | Returns the public probe data and a receipt-aware pull-request envelope. It also returns an issue-references envelope for an open or merged pull request whose receipt is absent.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `pr-acceptance-sources`     | `pullRequestRead`       | The acceptance-lens read of `review`, which the gate calls at most once after the merge, naming at most three open issues that state no acceptance criteria. It writes a private snapshot of each trusted issue's neutralized body and of the merged change for the read-only acceptance reviewer, and it reports a fast-forward merge as a diff base it cannot tell apart from the change                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `issue-close`               | `issueClose`            | Sets a linked forge issue to closed, on GitHub with the completed state reason, which the normalized issue then reports back as `stateReason` so a caller can tell a completed close from a `not_planned` one (Gitea states no reason and the field is absent there); a mutation, so a run without `--apply` produces a dry-run plan and closes nothing. It takes the issue number only – the state and its reason are fixed, never caller-supplied – and it runs only after the gate's post-merge completion assessment and your explicit confirmation – except for an issue with a linked plan, which the [plan mirror](#mirrored-plan-status) closes without asking                                                                                                                                                                                                                                    |

`issue-state-wait` uses the adapter's general CLI floor, not the higher GitHub merge-gate floor.
Its 30-second bound is fixed and has no configuration key. A still-open issue is a successful
observation result, not a merge failure.

`issue-close` is the only forge write the gate ever performs that changes an issue's **state**. For
an issue with a linked plan it runs through the [plan mirror](#mirrored-plan-status), also
unattended; everything below is about issues without one, which nothing closes unattended. The gate does write to an issue in other ways after a merge — it
removes `in-progress`, it may patch a `checklist` container body, and after the
`Tick & close` confirmation described below it patches the issue body's own task list — and none of
those touches the issue's state. It runs only where the post-merge assessment recorded a `complete` verdict for that
issue (or, after the `Tick & close` confirmation, where a fresh re-read of the ticked issue is
`complete`), only in an interactive run, and only after you confirmed the question that covers
every eligible issue at once. Declining, a non-interactive run, and a missing `issueClose` capability all
leave the issue exactly as the merge left it. If the capability is missing, the gate reports which
one and continues – a merge that already succeeded is never re-opened or rolled back over an
unavailable optional write.

A close whose outcome the adapter could not observe reports `retryable: false` and
`mutationMayHaveSucceeded: true`, exactly as a failed `pr-merge` does. Two failures land there: the
CLI itself failed without stating an HTTP status, or on Gitea the forge answered `5xx`. Both mean
the request may have been applied and its response lost. Re-read the issue state and report what it shows; never blind-retry
the close. A refusal the forge actually stated is the other case: the adapter reads the status line,
so a 403 for a missing scope or Gitea's 412 for open blocking dependencies is reported as the
rejection it is and stays non-retryable, because it repeats identically. `gt api` exits nonzero on every non-2xx (1, or 4 for authentication), but the adapter reads the
HTTP status on stderr first and falls back to the exit code only when no status is stated. A `5xx`
therefore belongs to the first case rather than the second: it is the status that distinguishes a
server that failed after applying the PATCH from a refusal that repeats identically.

Both snapshots resolve and probe the repository once. Each read checks its own capability, and
each part failure includes its error code and message so the workflow can apply its usual stop
or continue rule. After upgrading an existing Claude Code install, run
`effective-flow setup allowlist` to add both rules.

`pr-reviews-read` normalizes the two forges' different spellings of the same verdicts onto one
token set, and folds Gitea's separate dismissal flag into the dismissed token, so a rule written
against it behaves identically on both. A state the mapping does not know is reported as undecided
rather than passed through.

**GitHub** supports `pr-status-read`, `pr-checks-wait`, and `pr-merge`, but only from **`gh`
2.50.0** – a higher floor than the adapter's general `gh` 2.0.0 minimum. `gh pr checks --json`, the
flag the gate depends on most, only landed in 2.50.0; the other flags those three operations use
(`--watch`, `--match-head-commit`, `--required`) are older. On a `gh` below 2.50.0 – common on a
distro-packaged install – those three capabilities report `UNSUPPORTED_CAPABILITY` instead of
failing mid-run on an unknown flag, and `merge-gate` degrades to report-only there. If you see that
message on GitHub, upgrade `gh` rather than suspect your repository's forge access. `viewer-read`
needs no flag beyond every `gh` 2.x line and no scope beyond an authenticated `gh` already holds, so
it is unaffected by that version floor; it maps to `gh api user`. `pr-reviews-read` is likewise
unaffected: it is a paginated REST read available on every `gh` 2.x line. `issue-close` is likewise
unaffected by that floor, though it is a **mutation** rather than a read: it maps to a `gh api` PATCH
of the issue resource, which every `gh` 2.x line serves, so it is always available on GitHub.

**Gitea** supports `pr-status-read`, `pr-checks-wait`, `pr-reviews-read`, `pr-merge`, `viewer-read`, and
`issue-close`, plus `pr-approval-evidence-read`, when the probed `gt api` transport (`--include`, `--method`, `--input`) is available. Because `gt` has no
native checks watch, the helper polls bounded status reads internally. Of the other operations
`merge-gate` and `iterate` use, `review-create` stays unsupported on every `gt`-backed forge, and
`review-thread-reply` and `review-thread-resolve` are supported only where the instance declares
both of their routes (see below). `pr-reviews-read` is **not** among the unsupported ones – it reads the same
raw route the review-thread walk already pages there, and it is paginated to exhaustion, because a
truncated review list would report a missing verdict as a verdict that does not exist.

On either provider, `payload.sliceMinutes` opts into a bounded foreground slice of
`pr-checks-wait`. When a slice ends before the overall deadline, `result.resume: true` and
`result.cursor` let the caller continue. Send the cursor as `payload.cursor` with
`payload.sliceMinutes` and the same PR number, repository and `payload.requiredOnly` criterion.
A mismatched cursor gives `INVALID_PAYLOAD`. The cursor's absolute wall-clock deadline takes
precedence over a new `payload.timeoutMinutes` and is subject to the helper's maximum wait. A
wall-clock change between calls can shift the remaining time. Each call stays bounded by a
monotonic clock. `timedOut: true` means the overall deadline was reached. Omitting
`payload.sliceMinutes` keeps the single-call wait.

An unsliced Gitea check wait starts one monotonic deadline after repository resolution and includes
the capability probe, every status/head API read, head confirmation, and polling sleeps. Each `gt`
subprocess receives only the remaining budget; the process runner may use its bounded termination and
drain grace for cleanup, which is separate from the polling deadline. A changed head discards the
previous snapshot and stays within that original deadline. A terminal snapshot is returned only when
a fresh head confirmation still matches it. Empty or pending status lists remain incomplete, while a
non-empty list whose checks are all completed is terminal even when some checks are red; the merge
gate still evaluates success separately. Deadline expiry is a normal incomplete timeout result,
whereas API, authentication, malformed-payload, truncation, and process errors remain errors.
Command previews are pure and do not call the forge; cancellation stops the active child and polling
timer without producing a success envelope.

**The two review-thread writes are probed per instance, from the forge's own API description.**
Gitea uses the `forgejo` provider and `gt`, and no `gt` help text attests the route behind a
thread write. For `probe`, `review-thread-reply` and
`review-thread-resolve`, the helper therefore fetches `<instance URL>/swagger.v1.json` anonymously
with `curl`, because `gt api` refuses URLs outside `/api/v1`. The URL is built only from the
selected `gt` account's instance URL, keeping its sub-path, and only over HTTPS: an instance on plain
HTTP never gets the request, so no token or anonymous read goes over an unencrypted connection. The two writes are supported only as a pair, when the description declares both
`POST` routes: `/repos/{owner}/{repo}/pulls/{index}/comments/{id}/replies` and
`/repos/{owner}/{repo}/pulls/comments/{id}/resolve`. An instance that declares only one of them could
never finish a thread, so it is treated like one that declares neither: `reviewThreadReplies` and
`reviewThreadResolution` are both unsupported, and `iterate` and `merge-gate` take the no-write path
described below. A failed fetch – the description disabled on the server, a `404`, a body that is
not JSON, or an instance on plain HTTP – leaves both unsupported and never fails the probe. Each write call re-reads the
description, one extra request per call. The probe also reports a diagnostic `flavor`: `gitea`,
`forgejo` (an `info.version` containing `+gitea-`), `unknown` when the description could not be
read, or `null` when it was not requested; the capabilities come from the declared routes alone.

On **Gitea**, which declares both routes, `iterate` replies (`201`) and resolves (`204`) through
`gt api`. On an instance that declares neither route, or only one of the two, no thread write is
supported. There `iterate` writes nothing into the thread: it neither replies nor resolves, and
reports both as manual steps. `merge-gate` instead treats a configured bot's thread as settled
once that same reviewer's latest submitted review for the verified head is an approval – a different
review from the one that opened the thread, submitted after it. A dismissal alone settles nothing.
The gate stops handing a settled thread to `iterate`, no longer lets it block the merge, and lists it
in the report with its URL as left unresolved because the provider cannot resolve review threads.

A `review-thread-reply` whose outcome the adapter could not observe reports `retryable: false` and
`mutationMayHaveSucceeded: true`, as a failed `issue-close` does: the CLI or `gt` transport itself
failed without stating a status, or on Gitea the forge answered `5xx`. The forge may already have stored the reply, so a
repeat would post it twice. The caller re-reads the thread and looks for a new reply by the
authenticated account before it writes anything again – never a blind retry. On GitHub the same
holds for `review-create`, whose failed CLI call may already have published the review; the caller
re-reads the review list first. `gt`-backed forges refuse `review-create` before any request.

**Reading review threads costs one request per review, plus one.** Gitea exposes no flat
review-comment listing at any nesting level, so the read enumerates `…/pulls/{index}/reviews` and
then asks each review for its comments – `ceil(N/50) + N` requests for `N` reviews, the same fan-out
the former client-side listing performed internally and did not report. Every call appears in
`data.commands`. What moved is not the cost but the wire format: the renderer states no login and no
timestamp under any spelling, so the read now goes through the raw API, where `modules/structs`
declares both. The forge lists comments rather than threads, so the read groups them: comments of
one review on the same path and position (or line) form one thread, in ascending id order, and the
thread takes its id, location and resolution state from the first comment. A reply therefore
appears inside its thread, not as a separate unresolved one, and the thread id is the comment id the
resolve route takes.

**GitHub reads review threads by cursor, so a large pull request is complete or fails.**
`review-threads-read` reads every page of `reviewThreads` (100 threads per request), then, thread by
thread, every further page of a thread's comments (one follow-up request per further 100 replies). A
pull request with at most 100 threads and at most 100 replies per thread still costs exactly one
GraphQL request. A read sends at most 100 GraphQL requests, thread pages and comment follow-ups
together. Past that bound, and on GraphQL `errors`, missing page information or a cursor that does
not advance, it fails closed with `INVALID_PAYLOAD` (not retryable) instead of returning a partial
list. Every request appears in `data.steps` (`threads-page` or `comments-page`), while `data.command`
keeps naming the first request, the same primary-plus-list shape `pr-merge` uses. Each page is read
as it stood when requested and there is no snapshot across pages, so a thread or reply deleted
between two requests can shift a later item past the cursor.

Seven of the merge-gate operations – `pr-status-read`, `pr-reviews-read`, `pr-merge`, `viewer-read`,
`issue-close`, `issue-comments-read` and `issue-state-wait` – are gated on one `gt api` transport probe rather than on a
version floor; `issue-state-wait` reads the raw issue so a referenced pull request is recognized.
What is probed is that `gt api --help` documents `--include`, `--method` and `--input`. A `gt` whose
`api` command lacks one of them reports all six as `UNSUPPORTED_CAPABILITY` rather than issuing a
request whose HTTP status it could never read. That status decides every outcome: `gt api` exits
nonzero on every non-2xx, but the adapter takes the stated status first and uses the exit code only
when no status line was printed. A process that timed out or was killed is never read as a
success. The probe
attests transport only: `head_commit_id`, the field that makes the merge's head guard atomic, is a
request-body field and cannot be probed at all, so a server older than the Gitea 1.16 API surface
would ignore it silently.

Gitea comment creation (`issue-comment` and `pr-comment`) uses that same status-aware API
transport and requires `gt api` support for `--method`, `--input`, and `--include`. Both operations
POST to `repos/<owner>/<repo>/issues/<number>/comments`, including ordinary pull-request
conversation comments, with the selected account and repository and a JSON body on stdin. A
successful applied call returns the raw created-comment JSON object in `data.result`, including
the provider's comment `id`. Missing transport flags produce `UNSUPPORTED_CAPABILITY` before
creation.

A `pr-comment` whose outcome the adapter could not observe reports `retryable: false` and
`mutationMayHaveSucceeded: true` on both forges: the CLI or `gt` transport failed without a stated status, the forge
answered `5xx`, or on GitHub it answered `408` or `429`. The comment may already exist, so the
caller re-reads the pull request's comments before it posts again and never retries blindly. Any
other `4xx` refusal the forge stated, such as a 403 or 422, stays a non-retryable rejection without
that flag; on GitHub, `gh api` reports that status in its `(HTTP 4xx)` summary. `issue-comment`
stays retryable on those failures.

What a Gitea `pr-status-read` does **not** report is worth knowing before you configure the gate
against it:

- **No merge state.** Gitea's pull-request object has no `mergeStateStatus` equivalent, so the
  adapter states none rather than fabricating a `CLEAN`. `BEHIND` is therefore undetectable; a
  branch-protection rule that blocks an outdated branch fails the merge closed server-side instead.
  The gate still brings a behind head with a failing check forward, through its Git ancestry check
  rather than a merge state, and resolves a genuine conflict found by its local merge proof.
- **No requiredness per check.** Gitea has no such flag, so every check reports it as unstated and
  `mergeGate.requireAllChecks: false` fails closed on each of them – stricter than the default,
  never looser.
- **`mergeable: false` is reported as no field at all.** Gitea returns `false` while its conflict
  check is still running and for any WIP-titled pull request, so mapping it to `CONFLICTING` would
  make the gate report a conflict that does not exist. Only `true` is stated, as `MERGEABLE`.
- **The command previews arrive as `data.commands`.** The Gitea status read issues three calls –
  the pull request, its head commit's combined status, and that commit's committer date – because
  the last two are addressed by the head SHA the first returns and are not knowable before it runs.
- **`mergeGate.bots` entries must be spelled as the bare login** on Gitea, without a `[bot]`
  suffix: the forge states no account class, so a suffixed entry matches nothing and leaves that
  reviewer permanently _not started_.
- **A commit status with no readable state fails the whole read.** An entry that states neither
  `status` nor `state` ends the `pr-status-read` with `INVALID_PAYLOAD` instead of degrading to a
  silent pending reading – a state that is present but unrecognized still reads as pending. The
  reach is wider than `merge-gate`'s check loop: `readPullRequestStatus` is the single reader
  shared with the merge's head guard, and `pr-status-read` also feeds the bot-state observation and
  the review-in-flight guard of `iterate`.

Several behaviors worth knowing if you inspect the gate's output or a `merge-gate` transcript:

- **A configured reviewer check is read from the same check list, not from a separate call.** The
  context named in `mergeGate.bots.<login>.check` is matched against the normalized check list that
  `pr-status-read` already returns. A GitHub commit status (such as `recensor/review`) and a check
  run are matched the same way by name there, so either form works, and a context that never appears
  at all is reported by name rather than treated as passed. A reviewer that has run is not triggered
  again at the same head, with one exception: when its latest verdict requests changes and another
  check run was re-run after that verdict and came back green, the gate re-posts the trigger once
  for that verdict, and reports the verdict as stale if the reviewer does not answer. The re-run
  must have replaced an earlier run of the same check, which `pr-status-read` reports as
  `supersededRuns` of at least `1` on that entry; a check whose first run merely started after the
  verdict never qualifies, and neither does a job re-run inside one workflow run, which GitHub's
  rollup cannot distinguish from a first run, so such a verdict is not re-triggered and keeps
  blocking like any changes-requested verdict. A commit
  status never counts as a re-run, so on Gitea, where every check is a commit status, this never
  fires.
- **`pr-checks-wait` runs two `gh` commands, not one.** `gh` rejects `--watch` together with
  `--json` outright, so a single call can no longer do both jobs. The operation first watches the
  checks to their natural conclusion (or the supplied timeout) and discards that step's exit
  status entirely, then issues a second, plain `gh pr checks --json` call that is the sole
  authority for the payload and for any operational error.
- **A finished check run with a red check still counts as a result, not a command failure.** Because
  the watch step's exit status is discarded, a failed check can no longer fail the operation by
  itself. The read step carries the old discriminator instead: a non-zero exit whose stdout is
  still a parsable JSON array is normalized into a completed result carrying the failing check's
  `conclusion: FAILURE`, so the gate can report and repair it like any other finding. Only an exit
  with no parsable check list at all – no checks configured, a bad reference, missing auth – is
  treated as an operational error. Separately, the read step's exit code 8 ("checks still pending")
  is normalized into a timeout result, not an error either.
- **A timed-out wait still reports the real pending check list.** The read step runs even after the
  watch step times out, so `pr-checks-wait` no longer returns an empty list on a timeout – it
  reports whatever check states the provider had at that point, letting the gate show what was
  actually still pending instead of nothing at all.
- **`data.commands` replaces `data.command` wherever one logical read issues several commands.**
  `pr-checks-wait` does, because `gh` rejects `--watch` together with `--json`, so it reports both
  previews in execution order in a `commands` array. A Gitea `pr-status-read` does too, for its
  three `gt api` calls. Every other operation, and `pr-status-read` on GitHub, still reports a
  single `data.command`.
- **An empty check list is not read as "all green".** Both `pr-status-read` and `pr-checks-wait`
  report `checksReported` (whether the provider returned a check rollup at all) and `checkCount`
  (how many checks it contains) alongside the list itself. A wait or a status read only counts as
  complete when the list is also non-empty, so a pull request GitHub has not yet attached any check
  runs to cannot be mistaken for one that already passed everything. This is a different empty
  case from the one below, where `requiredChecksDefined` records what gh reported without claiming
  completeness either way.
- **An empty `--required` result is recorded, not interpreted.** `gh pr checks --required` filters
  the check rollup by a per-context `isRequired` flag, and only a context that has already reported
  carries that flag at all, so the filtered list comes back empty both when the forge defines no
  required checks for the branch and when required checks are defined but none of them has reported
  yet – `gh` exits non-zero with an empty payload and a stderr message of "no required checks
  reported" in either case, and the two are not distinguishable from that message alone. The read
  step recognizes exactly that combination (the `--required` flag plus that stderr phrase) and turns
  it into a successful result with `requiredChecksDefined: false` instead of failing the operation
  with `COMMAND_FAILED`; without this, `mergeGate.requireAllChecks: false` would fail the wait on
  every repository where required checks simply have not reported yet. The watch step never carries
  `--required` for this reason – filtering it would make it return immediately on such a branch
  instead of blocking, which is the one thing it exists for, so the required-checks criterion is
  applied only by the structured read that follows. `requiredChecksDefined` appears only in this
  detected case and is never emitted as `true` or on any other path; any other non-zero exit of the
  read (an unresolvable reference, a missing token) still counts as an operational error.
  `complete` follows the ordinary rule regardless – it is `true` only when the list is non-empty and
  every check has finished, so `requiredChecksDefined: false` does not shortcut it, because it can
  just as well mean a branch whose required checks are all still pending.
- **A missing `draft` flag is reported as absent, not as `false`.** When the provider does not
  expose the draft state, `pr-status-read` omits the field instead of guessing – the same "absent
  rather than guessed" rule the check list's `required` flag already follows, except that the
  `required` flag now does come back on every check the forge states a requiredness for. Treat an
  absent `draft` as blocking, the same as a confirmed `true`.
- **`pr-status-read` reads its check list through one GraphQL query, not `gh pr view --json`.**
  That is still a single call, so the check list and the merge state continue to describe the same
  instant, but the query additionally states each context's requiredness, which the older
  projection had no field for at all. The `required` flag is purely additive: it is present on a
  check where the forge states its requiredness and absent, never guessed, when the forge does
  not. The rollup is read from the commit whose object name matches the head SHA, never from
  whichever commit the provider happened to return last: a pull request's commit list is
  materialized asynchronously and can trail the head right after a push, and reporting an earlier
  commit's green checks against the head is how a commit whose CI never ran gets merged. When no
  returned commit matches the head, the check list is reported as absent rather than guessed.
  The query requests **one page** of the rollup, currently a hundred contexts, and refuses a
  partial one: if the provider reports more contexts than it returned, the operation fails with
  `INVALID_PAYLOAD` naming both the total and the returned count rather than evaluating a merge
  criterion on a partial check list. A pull request that genuinely exceeds that ceiling therefore
  fails this read until the query learns to page.
- **`pr-status-read` ignores superseded check runs.** GitHub's rollup lists every run on the head
  commit, including runs a later re-run replaced, so a check that failed once and passed on re-run
  would otherwise block the gate forever at an unmoved head. The read now keeps only the latest run
  per check identity – the check name plus its workflow id (the workflow's `databaseId`, not its
  name, because two workflow files may declare the same name) and triggering event, or the name plus
  the app slug when the run states `workflowRun: null`, scoped by its check suite's `databaseId` –
  and "latest" is the run with the highest `databaseId`, whatever its state: a re-run that is still
  pending or failed keeps blocking.
  Same-named jobs of different workflows, or of one workflow's `push` and `pull_request` runs, stay
  separate entries, and a commit-status context is never merged with a check run. Only runs of
  different workflow runs supersede one another: a re-run attempt of a job stays in its workflow
  run, and GitHub's rollup already lists only that job's latest attempt, so a group holding two runs
  of one workflow run holds distinct jobs that share a display name, and it is not collapsed – the
  check name is only a display name, and GitHub exposes no per-job id that could order them. A run
  outside GitHub Actions follows the same rule with its check suite in place of the workflow run: a
  GitHub App may create several same-named check runs in one check suite, and nothing in the query
  orders them as re-runs, so a group holding two runs of one check suite is not collapsed, and only
  runs of different check suites supersede one another. A GitHub Actions run ignores its check-suite
  id. A group in which any run lacks a usable `databaseId`, or whose highest
  `databaseId` is tied, is not collapsed either, and neither is a run with an incomplete identity –
  no workflow id, no workflow-run id, no event, a check suite without a stated workflow run, or no
  check suite, app slug, or check-suite id – which fails closed to reporting every run. The
  truncation check runs first, and `checkCount` counts the entries that remain. The record adds
  `supersededCheckCount` (always present, `0` when nothing was dropped and always `0` on Gitea,
  whose combined status already holds one entry per context), and every check entry carries an
  integer `supersededRuns`: how many earlier runs of its check identity that entry replaced.
  It is `1` or more only on the kept entry of a collapsed group, and `0` for a check's only run,
  for every entry of a group that was not collapsed, for a commit-status context, and always on
  Gitea; `supersededCheckCount` is the sum over all entries. A check run carries `startedAt`
  and `completedAt` where the provider supplies them; a commit status (a GitHub status context or a
  Gitea status) carries only `completedAt`, its creation time.
  `pr-checks-wait` is unchanged and carries neither.
- **`pr-checks-wait` may report `forcedKill: true`.** If the watching child process ignores a clean
  `SIGTERM` and has to be escalated to `SIGKILL` after a one-second grace period, the result carries
  that flag; a clean bounded stop simply omits it.
- **`pr-merge` accepts an optional `payload.subject`, valid only for `delivery.mergeMethod: squash`.**
  Supplying it together with `merge` or `rebase` fails with `INVALID_PAYLOAD`. It pins the squash
  commit's subject to the verified pull-request title: a repository configured with
  `COMMIT_OR_PR_TITLE` would otherwise publish a single commit's subject instead, and release-please
  reads that subject. `merge-gate` passes a subject on every squash merge. On the ordinary and the
  existing hidden route it is the checked title plus ` (#<PR number>)`, unless the title already ends
  with that suffix (`pending-merge` receives the same value as `mergeSubject`). On the qualified
  squash route it is the bare title, because that route requires subject and title to be equal.
  `merge` and `rebase` get none.
- **`pr-merge` re-verifies the head itself.** Before merging, it performs its own read of the
  current head SHA and fails with `STALE_WRITE` if it no longer matches the SHA the caller
  verified – in addition to the provider-side `--match-head-commit` guard. A human pushing to the
  branch while the gate was working is therefore caught twice, not once.
- **`pr-merge` reports a head SHA only when a provider stated it.** On GitHub `--match-head-commit`
  makes the request itself exact – the server refuses any other head – so an accepted merge
  corroborates the requested SHA and `headSha` always carries it. Gitea has no equivalent the
  server is bound to honour: one older than the Gitea 1.16 API surface silently ignores
  `head_commit_id`, so an accepted merge reads the pull request back once (bounded at 30 seconds,
  reported as the `head-read-back` entry of `data.steps` beside the merge that stays `data.command`)
  and reports `headSha` only when that read states a head equal to the requested one. Otherwise the
  field is **omitted** and a `headShaUnconfirmed` field says why: `differs` when the read-back stated
  a usable head that is not the requested one, `unavailable` when it could state no head at all – it
  failed, timed out, or answered without one. A differing head is never adopted, because it has two
  indistinguishable causes: the ignored `head_commit_id`, and a push that landed right after a
  correct merge. **An absent `headSha` is not a failure signal.** `merged: true` is decided by the
  HTTP status and the empty response body, never by the read-back, so a merge that went through is
  reported as such whatever the read-back did; `headShaUnconfirmed` appears only where `headSha` is
  omitted, and only on Gitea.
- **A failed `pr-merge` reports `retryable: false`, and `mutationMayHaveSucceeded: true` whenever the
  outcome is genuinely unknown.** The forge may have accepted the merge before the connection
  dropped, so a second attempt could act on a state nobody verified. Re-read the pull-request state
  and report what it shows – never blind-retry the mutation. On Gitea the merge is an HTTP request
  whose status the adapter reads, so a refusal the server actually stated is reported as what it is:
  a rejection for a moved head (409) becomes `STALE_WRITE` with `merged: false`, and a rejection for
  merge style or permission carries `mutationMayHaveSucceeded: false`. Only a merge whose outcome the
  adapter could not observe at all carries `true` there: a transport failure, and a `5xx` the forge
  answered with, which is that same unobservable outcome with a status line in front of it.

## Plan pull-request operations

`plan` and `review <plan>` read a person's confirmation of a published plan through one read
operation (see [Intent approval](tools-understand.md#intent-approval)):

| Operation                   | Capability               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| --------------------------- | ------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr-approval-evidence-read` | `prApprovalEvidenceRead` | A read. Returns the comments whose whole body is an `approve-intent` or `withdraw-intent` command, the ids and authors of comments that were edited or state no edit evidence (never their bodies), the pull request's commits, its native reviews and the current permission of each decisive command author. GitHub supplies provider edit history over GraphQL; Gitea supplies only raw creation and update times over `gt api --include`, so only an unedited self-confirmation by the runner's own login verifies there |

A read pages at most ten pages per list and checks at most twenty author permissions, counting
only authors of commands and approving reviews that name a commit of the pull request and
withdrawal authors; on Gitea only the runner's own login is read. Past either bound it fails with
`reason: evidence-bound-exceeded`. On GitHub anyone who can comment can post such commands, so more
than twenty outside authors block the verification of a plan; that denies an approval, never
grants one. Every write operation refuses text
that carries the approval syntax, and `issue-comment-update` refuses to rewrite a comment that
carries it.

## Issue Buddy and repository visibility

For an `autopilot` plan source, `repository-visibility-read` recognizes private repositories on
both GitHub and Gitea. On a private Gitea repository a security blocker becomes a neutral
appendix on a draft pull request, just as on private GitHub, instead of withholding the push.
An unavailable or unknown visibility remains treated as public. The Gitea capability follows
the probed `gt api` transport (see Gitea visibility below).

`/effective-flow issue-buddy` uses the remote tracker in a controlled, unattended path. Before it
collects issues, it performs one read-only `repository-visibility-read` operation and records
`public`, `private`, or `unknown` in the pass report. The operation requires the tracker capability
`repositoryVisibilityRead`; a failed or incomplete read stops the pass. On GitHub the result is
`{visibility}` alone; on Gitea it additionally carries `anonymousProof`, which names how `public`
was established or why it was not.

**Gitea visibility.** The operation reads `repos/{owner}/{repo}` through `gt api` and
maps it as follows:

| Authenticated read                                                                            | Result    |
| --------------------------------------------------------------------------------------------- | --------- |
| `private` or `internal` is `true`, or the owner's visibility is `limited` or `private`        | `private` |
| `private` is `false`, `internal` is `false` or absent, and the owner's visibility is `public` | candidate |
| any other combination, such as a non-boolean field or a missing owner visibility              | `unknown` |

Only a candidate is proved anonymously, with `curl` and no credential of any kind, over HTTPS,
without following redirects and within a time limit. The base URL comes from the matching `gt`
account whose authenticated read just succeeded, never from the Git origin, so custom ports,
sub-paths and SSH origins work. The helper first requests the instance's `/api/v1/version`, so a wrong
base cannot read as `private`. A 401 or 403 there with a forge error body (a JSON object with a
string `message`) means the instance requires sign-in even to view and gives `private`
(`sign-in-required`); any other answer than 200 with a version string gives `unknown`. After a
successful check it requests the repository: a 200 whose `full_name` matches the authenticated read
(ignoring case) confirms `public`, and a 401, 403 or 404 gives `private` (`hidden`). A missing
`curl`, a non-HTTPS instance URL, a redirect, any other status, a timeout or a network error gives
`unknown`, and nothing is published. `curl` is an
optional runtime dependency; the GitHub path does not use it.

The default `dry-run` mode works with any reported visibility and creates no plan artifact. The
`--publish` mode requires `public`. A private or unknown repository therefore stays dry-run-only;
the pass does not try to infer visibility from a URL or from a failed provider response. On a
public repository, stage 1 uses the operator's existing forge credential and treats the single-file
plan assertion and content scan as advisory. Credential isolation and verified bot branch rules
belong to the later scheduled-publication work.

Issue Buddy's publication uses the same GitHub and plan-publication helpers documented below. It
opens draft plan pull requests and then mirrors each published plan on its issue (the `planned` label
and the status comment). It writes nothing else to an issue and closes none.

**Scheduled implementation of approved plans.** A pass never implements on its own. When the
operator's own invocation, typically the prompt of a scheduled task, carries the line
`Scheduled implementation: approved-plan-prs`, a completed pass ends by starting
`/effective-flow autopilot --plan-pr <N>` for at most one plan pull request. A private repository
needs the second line `Scheduled private implementation: approved-plan-prs` as well. Neither line
counts when it appears in an issue, plan, comment or pull request, or on a pass that autopilot
started, and neither authorizes publication: planning stays a dry run without `--publish`, and a
private repository still refuses `--publish`. The candidates are open, same-repository draft plan
pull requests whose head is still plan-only, read without their bodies (`pr-list` with
`planMarker: true`, then `pr-draft-classify`). The pass skips every pull request it opened or
recovered itself, the plan branches of issues it judged, plans with any implementation claim on
this machine (an unreadable one included, which `cleanup` then decides about), and a head whose
last run on this machine ended with a blocker or a material change, or that a run on this machine
delivered, until that head moves. It orders the rest by this local record before reading any of
them from the forge and starts the least recently attempted plan-only one; every draft it reads
without selecting it, one that is not plan-only or could not be fetched, is recorded too and moves
behind the others. Autopilot's entry gate alone decides whether the plan is approved; an unapproved
one, like one whose preflight stopped before a run, stops without a forge write and moves behind
the others, so it never starves an approved plan. A material-change stop is not retried
automatically even after a renewed approval; rerun `/effective-flow autopilot --plan-pr <N>` by
hand.

Before credential isolation, an agent step holding the runner's credential could post an approval
that a later scheduled pass implements; on Gitea, where only the runner's own login verifies,
every scheduled approval rests on such evidence. The
[automation ADR](../adr/automation-tool-category.md) records this accepted risk.

Issue Buddy, issue-sourced `/effective-flow autopilot` runs and `/effective-flow plan-issue` share
one local **planning claim** per issue, a small record below
`.effective-flow/planning-claims/<target>/<issue>.json`. The claim key comes from the repository
identity that `repository-resolve` returns on the forge, or from the external tracker target and
the issue key, so all three workflows derive the same key for the same issue. An issue is planned
by at most one run at a time, while different issues are planned in parallel; no repository-wide
lock spans a pass. A batch pass skips a claimed issue as `issue-in-progress`, a skip reason that
differs from the lifecycle label `in-progress` (skipped as
`lifecycle-label`). Every run starts from the fetched tip of the resolved remote base branch: the
configured `delivery.baseBranch`, else `origin/HEAD`, else `origin/main`. It may be started from
the primary checkout or any linked or harness worktree; runtime state stays in the primary
checkout.

Autopilot runs that implement a plan take a separate local **implementation claim** per plan below
`.effective-flow/implementation-claims/`; issue planning claims are unaffected. Any held
implementation claim stops a second run on the same plan, which names the holder. `cleanup`
removes one only when the holder's process is dead or its ledger is closed, because implementation
runs often take longer than two hours.

Claims are machine-local and are never broken automatically. A killed run blocks only its own
issue until `/effective-flow cleanup` releases its claim after confirmation, with a proof that the
run is gone (its pass record or open autopilot ledger is gone, or its process is dead on this host)
or an explicit confirmation that the claim is older than 2 hours. Across machines, the remote
guards still prevent duplicates: an existing plan branch or pull request, the create-only push and
the plan already on the base branch. A leftover `.effective-flow/issue-buddy/pass.lock` from an earlier
version stops every claim with `LEGACY_PASS_LOCK` until you inspect and remove it.

[Plan publication](./tools-understand.md#publishing-the-plan-as-a-draft-pull-request) and the
[continuation on a plan's pull request](./worktree-and-delivery.md#continuing-on-a-published-plans-pull-request)
use the same remote-tracker helper as every other pull-request step. Like all PR work, they are
forge-bound: they never evaluate `tracker.mode` and need only a Git repository, an `origin` remote,
and an authenticated CLI.

Two mutations finish a plan's draft pull request. Both default to a dry run and change nothing
without `--apply`. `pr-mark-ready` has a second caller: `merge-gate` uses it, after your
confirmation, to take a delivered draft out of draft before it merges (see
[`merge-gate`](./tools-deliver.md)):

| Operation         | Capability               | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr-update-title` | `pullRequestTitleUpdate` | Sets a pull request's title, which must not be empty. On GitHub it is the same REST `PATCH` that `pr-update-body` sends, carrying the title; on Gitea it is `gt pr edit --title`, and a draft stays a draft even without `keepDraft`, because `gt` restores the `WIP: ` prefix unless `--ready` is given. A caller editing a draft with `expectedTitle` should still set `keepDraft`: without it, the title check after the write fails for a title without a prefix. With `payload.keepDraft: true` on Gitea the adapter strips any work-in-progress prefix and writes a `WIP: ` title, then reads the pull request back and fails unless it is still a draft. The optional string `payload.expectedTitle` is the title the caller judged, as the forge returned it, a draft prefix included: a different current title fails with `STALE_WRITE` before any write, and after the write the new title is confirmed. A non-string value fails with `INVALID_PAYLOAD`. An error after the write states `titleEdited: true` (applied but unconfirmed) or `mutationMayHaveSucceeded` (`true` for an unknown result, `false` for a stated refusal); read the pull request again and never repeat the write blindly |
| `pr-mark-ready`   | `pullRequestMarkReady`   | Takes a draft out of draft. On GitHub it runs `gh pr ready`, which leaves the title alone. On Gitea it requires `payload.title`, the final title, and sends it together with `--ready` in one `gt pr edit`, so the retitle and the ready transition are one step (see below)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

Gitea stores no draft flag: a pull request is a draft while its title starts with a
work-in-progress prefix (`WIP:` or `[WIP]` by default), and `gt pr edit --title` alone restores
`WIP: ` on a draft. Marking it ready is therefore one `gt pr edit` that carries both the final title
and `--ready`, and a final title that itself starts with one of those default prefixes is refused
(`INVALID_PAYLOAD`), because it would stay a draft. Because an operator can configure further
prefixes the helper cannot see, the edit is not the verdict: `pr-mark-ready` reads the pull request
back once and reports `ready` from the forge's own `draft` value. If the
read-back fails, states no draft value, or still shows a draft, the operation fails with a
structured error naming the `ready-read-back` step and stating that the title was already edited.

On Gitea the probe reports `pullRequestTitleUpdate` when `gt pr edit` offers `--title`, and
`pullRequestMarkReady` only when, in addition, `gt pr edit --help` lists `--ready`,
`gt pr ready --help` documents drafts as a `WIP` title prefix and `gt api` offers `--include`,
`--method` and `--input`, which the read-back needs. Without `--ready`, `pullRequestMarkReady` is
unsupported and there is no fallback. `pullRequestRead`,
`pullRequestList`, and `pullRequestUpdate` require that same `gt api` probe beside
their subcommand flags, because all three read the raw pull-request object. GitHub states
`pullRequestDraftCreate`, `pullRequestTitleUpdate`, and `pullRequestMarkReady` as `true`.
`pullRequestDraftCreate` attests only that `pr-create` sends `draft`: a repository whose plan
offers no draft pull requests answers with a 422 "Draft pull requests are not supported", which
`pr-create` reports as `UNSUPPORTED_CAPABILITY` for `pullRequestDraftCreate` rather than as a
failed command.

Two read operations support that second caller. Neither writes to the forge or to your branches.

| Operation           | Capability        | What it does                                                                                                                                                      |
| ------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pr-draft-classify` | `pullRequestRead` | Classifies a draft pull request for the ready offer. Input: `number`, `headSha` and `baseRef`, the bare base branch name. The caller has fetched the refs already |
| `merge-proof-local` | none beyond Git   | Proves locally whether the head merges cleanly into `origin/<baseRef>`. Input: `headSha` and `baseRef`. It fetches nothing and needs Git 2.38 or newer            |

`pr-draft-classify` reads the pull request once, reads the author's permission when the head is in
this repository, and compares local refs for a plan marker. It reads the body only for the plan
marker and the autopilot appendix. The result carries these fields:

- **`number`** and **`class`**: `delivered`, `unmarked`, `plan-only`, `finish-incomplete` or
  `marker-invalid`. Only `delivered` and `unmarked` can be offered ready. `plan-only` means the
  plan marker is valid and the branch changes nothing beyond the plan. `finish-incomplete` means
  the plan-draft finish of `pr` never ran, so the title still has the plan publication form.
- **`planPath`**, **`archivePath`** and **`markerError`**: the validated plan path, the archive
  path of a delivered plan, and the marker error code. Each appears only where it applies.
- **`draft`** and **`readyTitle`**: whether the forge states a draft, and the title that
  `pr-mark-ready` sends. On Gitea it is the title without its `WIP:` or `[WIP]` prefixes, however
  many are stacked; elsewhere it is the title as it is. It is `null` when nothing is left of the
  title, and then no ready marking is offered.
- **`blockers`**: the number of bullet lines in the blocker sections of every autopilot appendix
  found. A count above zero excludes the offer.
- **`appendixPresent`**, **`appendixDigest`**, **`appendixTrust`**, **`appendixTrustReason`**,
  **`appendix`** and **`appendixTruncated`**: whether a decision record exists, the SHA-256 of its
  raw block, and its trust. The trust is `verified` only when the pull request is from this
  repository and its author has write permission; otherwise it is `unverifiable`, and
  `appendix` is `null`. `appendixTrustReason` then names why: `fork` (the head is in another
  repository or in none, such as a deleted fork), `repository-unstated` (the read does not state
  the head repository), `permission-unreadable` or `permission-insufficient`. A verified record is
  neutralized (`<!--`, control and invisible format characters, and line or paragraph separators
  are escaped) and size-bounded, and `appendixTruncated` says whether it was cut. Blockers are
  counted at every trust level.

The pull request read must state exactly the `headSha` and `baseRef` the caller passed. A missing
or different head fails the operation with `COMMAND_FAILED` and `details.step` `head-mismatch`, a
missing or different base with `base-mismatch`; the caller re-reads instead of classifying a
pull request that has moved. Any other Git or forge failure, apart from the permission read, also
fails the whole operation.

`merge-proof-local` exists for Gitea, where the forge states no merge state and leaves
mergeability unstated for a conflicting or WIP-titled pull request; the merge gate uses it for its
WIP-draft exit and to find a conflict it then resolves; autopilot's delivery-base check reuses the
same proof. It
runs `git merge-tree --write-tree` in a private temporary object directory that it removes, so the
repository's objects and refs stay unchanged. The result `status` is `clean`, `conflict` (with a
`conflictCount` and `conflictedPaths`, the sorted unique conflicted paths that are safe to report,
at most 20) or `unavailable`, and `reason` explains why. A Git older than 2.38, a missing ref,
a shallow repository, a Git failure or a merge that exceeds its time bound (`timeout`) gives
`unavailable`; the caller then treats mergeability as unproven and never as clean.

`plan-closeout-check` is a third local read, not tied to drafts: the merge gate calls it for every
pull request it gates outside hidden mode, to check before it merges that the plans the pull request
changes are closed out. It needs no capability beyond Git, fetches nothing and writes nothing.
Input: `planDir`, `headSha`, `baseRef`, `textTrusted` and optionally `associatedPlan`. It reads the
merge-base diff of the head from the refs the caller fetched. A diff that touches only `<planDir>/` is plan-only and returns no plans. Otherwise it judges every
changed `.md` file directly under `<planDir>/` or `<planDir>/archive/`, plus the associated plan,
at most 20, and reads each at the head and the merge base, at most 1 MiB per file. Each plan names
the missing close-out steps (`status-open`, `status-unclear`, `not-archived`,
`no-completion-record`, or `unreadable`, `unsafe-path`, `oversized`, `deleted`), its open criteria
count and its declared post-merge criteria. Criterion and verifier text comes back only for
`textTrusted: true`; otherwise only each criterion's count and `key8`. A plan already implemented
in the archive that stays there is skipped, and so is an undated note that has no status line at
the head and at the merge base; an undated file the pull request adds is judged.

`pr-list` and `pr-read` add four fields to each normalized pull request, and a merged one also states `mergeCommit`, the commit its merge left on the base, which cleanup's delivery scan matches against the target history:

- **`sameRepository`**: whether the head branch lives in the base repository – the field that
  decides ownership. It is `true` when both repository ids match, or, where the ids are not both
  stated, when the two full names match compared case-insensitively. It is `false` when the forge
  states that no head repository exists, such as a deleted fork, or that the two differ. It is
  absent when the payload does not state the head repository usably. `false` is foreign and never
  a match. `/effective-flow pr` hydrates an absent value through `pr-read` and treats a value still
  absent as incomplete output. Plan discovery never runs `pr-read`, so it counts an absent value as
  foreign too. This is how both tell a fork's same-named branch from this repository's own.
- **`headRepository`**: the head branch's repository as `owner/repo`, for reports only; `null` when
  the forge states that no head repository exists, and absent when the payload says nothing about
  it.
- **`planPrMarker`**: present only when the body holds exactly one valid plan marker,
  `<!-- effective-flow-plan-pr:v1 {"plan":"<path>"} -->`, on a line of its own. Its value is the
  validated plan path.
- **`planPrMarkerError`**: present instead when a marker line is invalid. Its stable codes are
  `duplicate` (more than one marker line), `not-own-line` (other text on the marker's line),
  `malformed`, and `unsafe-path`.

Only a **marker line** counts: a line that, after leading spaces and tabs, begins with
`<!-- effective-flow-plan-pr:`. A prose mention of the key that is not such a comment is ignored,
so a pull request that merely talks about the marker gains no error and no `duplicate`; a
`<!-- effective-flow-plan-pr:` comment with other text in front of it, when no marker line exists,
yields `not-own-line`. Only spaces and tabs
are trimmed; a no-break space, a zero-width character, or a line separator in front of the comment
makes the line no marker line at all. The helper does not interpret Markdown: a marker line inside
a fenced code block or a block quote is judged by the same rule as anywhere else. A body with no
marker line carries neither field.

A plan path, whether a marker's value or `pr-list`'s `planPath`, passes a rule that is the
configuration path contract and nothing narrower: `plan.dir` is free text, canonicalized to a
repository-relative directory, and a plan's file name is free too, so the rule refuses only what
makes a path structurally unsafe or ambiguous.

- **Accepted:** a repository-relative path of `/`-separated segments that ends in `.md`, in any
  script and with any punctuation or symbol. Spaces (`docs/my plans/2026-01-01-x.md`), glob
  characters (`docs/plan[1]/x.md`), shell-significant characters (`docs/R&D plans/x.md`,
  `docs/plan/$HOME.md`, `docs/plan/a;b.md`, quotes), a segment beginning with `-`, a `:` after the
  first character, and a decomposed (NFD) umlaut as well as a precomposed one all pass.
- **Refused:** a path that is not well-formed Unicode; a control, format (the bidirectional
  overrides and the zero-width characters), line-separator, or paragraph-separator character, the
  line feed and the tab included; a backslash; an absolute path or a drive letter (`C:/…`, `c:…`);
  a leading `:`, which is Git's pathspec magic prefix; an empty, `.`, or `..` segment; and a missing
  `.md` suffix.

In the marker the path is the value of a canonical `JSON.stringify` object, so a `"` in it travels
as `\"`; the unescaped spelling is `malformed`. Shell safety belongs to the consumer: it passes an
accepted path as one literal, quoted argument behind `--`, as a `:(literal)` pathspec wherever Git
reads a pathspec, and never interpolates it unquoted into a command. A `plan.dir` whose plan paths
break the rule makes plan publication unavailable for that project: the `pr-list` probe that has to
rule out an existing plan pull request is refused before any provider call, and publication stops
before it writes anything.

`pr-list` also takes an optional `planPath`. It returns only the items whose parsed `planPrMarker`
equals it and omits their `body`, so plan discovery never hands pull-request text to a workflow. A
`planPath` that breaks the path rules fails with `INVALID_PAYLOAD` before any provider call. With
`planPath` set, an error envelope carries no excerpt of the listing's stdout or stderr either, only
each stream's length. The optional `planMarker: true` is the same body-free mode for every plan: it
keeps each item whose marker parsed validly, whatever plan it names, for a caller that knows no
plan path, such as the scheduled discovery of Issue Buddy. It combines with `planPath`, which stays
the narrower filter; any other `planMarker` value fails with `INVALID_PAYLOAD`, and the error
envelope drops its excerpts as with `planPath`.

`pr-list`, `pr-read` and `pr-update-title` accept `omitBody: true`, for a caller that needs a pull
request that may carry no plan marker but must not take in its text. The record then has no `body`,
and an error envelope carries no output excerpt. `pr-read` adds `bodySha256`, the value
`pr-update-body` expects as `expectedBodyHash`, and for a valid plan marker `planPrMarkerLine`, the
exact line to keep in a replacement body. Any other value, and the option on any other operation,
fails with `INVALID_PAYLOAD` before any provider call. The `pr` tool uses it for its lookup and for
finishing a plan draft.

`pr-read` also accepts an optional closed input `receiptContext`, `{}` or an object with the optional
keys `expectedTarget` (`forge` or `external`) and `expectedExternalTool` (not allowed with `forge`).
An invalid context fails with `INVALID_PAYLOAD` before any provider or runner call. With it, the
record adds `issueLifecycleReceipt` and, when the body is stated, `bodySha256`, and nothing else
changes; without it, the output is unchanged:

- **`bodySha256`**: the SHA-256 of the body exactly as the provider stated it; a `null` or empty body
  hashes as empty. It is absent when the provider did not state the body.
- **`issueLifecycleReceipt`**: the lifecycle receipt validated from that same body and always bound
  to the repository (slug and host) the read ran against. Its `state` is `valid` (with `version` and
  `receipt`), `absent`, `invalid` (with a stable `code`), or `unavailable` (with
  `reason: body-not-stated`, and no `bodySha256`).

`merge-gate` takes the receipt from this read and never from a body copied out of another source: a
host pull request read, such as T3 Code's `pull_request_read`, is never a receipt source.

On Gitea, `pr-read` reads the raw pull-request object through `gt api`, the object `pr-list`
already reads. A human-oriented renderer would show a fork's head only as
`owner:branch` and drop the repository name, so it could not state the head repository. The raw
read reports the bare branch, the head and base repositories, and a real `draft` value. A merged
pull request still reads as `state: merged`, although the raw
object states it as `closed` beside `merged: true`. The stale-write guard of `pr-update-body` reads
through it with its HTTP status checked, so a refused read is never taken as the current pull
request.

## Hidden mode

With `visibility: hidden` (see [Configuration](./configuration.md#hidden-mode)), nothing on the
forge may identify Effective Flow. The tracker is pinned to `local`, and the workflows that only
work against a forge or external tracker stop before any probe, label migration, or write, with one
message naming hidden mode:

- `plan-issue`;
- issue-driven `apply` (container, epic, or finding issues);
- `review` with an argument or wish that requests the forge or an external tool. A local review
  report works as usual.

To plan from a single forge issue, run `/effective-flow plan #<N>`: it reads the issue read-only
and writes a local plan without any forge write. Several references still stop with the message.
Planning from pasted issue text stays available through `/effective-flow plan "<text>"`. When
`apply` processes a rejected finding in hidden mode, it writes no tracked ADR. It records the
decision in the local review report and reports that hidden mode withheld the ADR.

Pull-request work still reaches the forge, but without markers:

- The remote helper takes a `visibility` input on `pr-comment-build`, `pr-review-comment-build`,
  `review-create`, and `review-thread-reply`. With `hidden`, it stamps no
  `<!-- effective-flow-… -->` marker and refuses a body that names the tool (`effective-flow`, its
  `_`/`.`/joined spellings, or `Effective Flow`). The issue comment builders
  (`clarification-comment-build`, `decomposition-comment-build`, `apply-comment-build`) refuse
  hidden mode outright, because their
  marker is the tracker's only record. An absent `visibility` means `standard`, so standard output
  is byte-for-byte unchanged.
- The publishing operations `issue-comment`, `issue-comment-update`, `pr-comment`,
  `pr-update-body`, `pr-create`, and `pr-update-title`, plus the title that `pr-mark-ready` sets on
  Gitea, accept the same `visibility` input. With `hidden`, they refuse (`INVALID_PAYLOAD`) any
  title, body, or head branch that carries an `<!-- effective-flow-… -->` marker or names the
  tool, before anything is sent.
- `delivery.prReview` is forced to `off`, so no findings are published after a delivery. An
  explicit `review` of a pull request reports its findings in chat instead of posting them.
- `iterate` still replies to review threads and posts its summary comment, unmarked and without
  naming Effective Flow or any `.effective-flow/` path.

Without a marker, `iterate` cannot recognize the threads it already answered from the pull request
itself. It keeps that record in a local ledger instead,
`.effective-flow/merge-gate/thread-ledger.json` in the main checkout. The ledger is keyed by
repository, pull-request number, and thread or comment ID, and it is never tracked or published.
A comment matches by its node `id` as well as by its numeric `databaseId`, so a reply recorded from
a posted result's REST ID is still recognized in a later `review-threads-read`.
Two local helper operations, which need no `--apply`, maintain it:

| Operation              | What it does                                                                                                                                                                 |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `thread-ledger-lookup` | Reads the ledger and creates nothing. Classifies each thread of a `review-threads-read` result as `resolved`, `recorded`, or `pending`; only `pending` threads are worked on |
| `thread-ledger-record` | Adds thread and comment IDs after a reply was actually posted. Replaces the file atomically and is idempotent: an ID recorded twice keeps its first entry                    |

Degradation is reported rather than guessed away. Threads the forge reports as resolved are always
skipped, whatever the ledger says.

- **Missing ledger.** This is normal on a first hidden run. If unresolved threads already hold a
  comment by your login but have no record, for example because `.effective-flow/` was deleted,
  they are still worked on. The summary names them as possibly answered before.
- **Corrupt ledger.** The lookup treats the ledger as empty and reports it. Recording then fails
  with `LEDGER_CORRUPT` and leaves the file untouched for you to inspect or remove.
- **Held lock.** Recording holds `.effective-flow/merge-gate/thread-ledger.lock` while it
  rewrites the ledger. A lock that is already present fails the record with `LEDGER_LOCKED`; it is
  never broken, whatever its age. The run continues without recording and reports the lock path,
  so you can remove it once no other run is active.
- **Unsafe target.** A symlinked runtime directory or ledger file (`UNSAFE_TARGET`) stops ledger
  use for the rest of the run. The replies themselves are unaffected.

`merge-gate` publishes no text naming Effective Flow in hidden mode and leaves the ledger in place.
`cleanup` treats it as current runtime state.

## Backlog audit

[`/effective-flow backlog-audit`](./tools-understand.md#effective-flow-backlog-audit) reads the open
issues of the resolved target and writes only through one confirmed write set: labels, one goal epic,
split comments and individually confirmed obsolete closures. A confirmed obsolete verdict posts
its reason and closes the issue as not planned on the forge. Without proven write permission, or
in local, unset and hidden mode, the workflow audits plans only.

| Artifact         | Tracker record                                                                                                 | Confirmation                                 |
| ---------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| Goal epic        | Managed section `<!-- effective-flow-backlog-audit goal=<slug> -->` … `<!-- /effective-flow-backlog-audit -->` | Select the epic at the write gate            |
| Split hand-off   | Comment beginning with `<!-- effective-flow-backlog-audit-split date=<date> body=<hash> -->`                   | Select the oversized issue at the write gate |
| Obsolete closure | Comment beginning with `<!-- effective-flow-backlog-audit-obsolete -->` and a not-planned close                | Confirm the individual issue                 |

A rerun replaces only the managed section of the epic and keeps the rest of its body. The tool skips a
write whose target changed since the gate, and an external tool without a needed capability shows the
entry as unavailable instead of emulating it.

The markers change how the issue-driven tools treat these issues:

- **`/effective-flow issue-buddy`** skips recognized goal epics as `lifecycle-label` and an issue
  with a current pending split comment as `plan-issue-comment`.
- **`/effective-flow plan-issue`** and **`/effective-flow apply`** (issue mode) share one rule for
  when a split comment counts and when it is still pending, the
  [backlog-audit split rule](https://github.com/sebastian-software/effective-flow/blob/develop/src/shared/backlog-audit-split.md):
  `plan-issue` builds its children from a pending split, and `apply` hands an issue with a pending
  split to `plan-issue`, so `apply <epic>` never implements a pending split whole.
- For a reopened issue with a verified obsolete reason, `plan-issue` and `apply` ask for an override
  before continuing the issue workflow.

## Mirrored plan status

A plan is always a file. Once it is published, its issue shows where it stands; the issue is only a
mirror, and editing a label or comment there never changes a plan or its approval.

| What happened                                     | What the issue shows                                             | Written by                                                     |
| ------------------------------------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------- |
| the plan was published                            | `planned` label, status comment with the plan link               | `plan`, `issue-buddy --publish`                                |
| a person approved it on the forge, or it is stale | `approved` label set or removed, the state in the comment        | `autopilot`, `review <plan>`, `cleanup`                        |
| the implementation started                        | `in-progress` label, the branch or pull request                  | `build`, `autopilot`, `apply` on an issue                      |
| the delivery pull request is open                 | its link in the comment                                          | `pr`; `apply` when it adds commits to an existing pull request |
| the delivery was merged                           | closed with a reason, or a note why the issue stays open         | `merge-gate`, `cleanup`                                        |
| the plan was discarded                            | the labels Effective Flow set are removed, a note in the comment | `cleanup`                                                      |

There is one status comment per issue, updated in place. An issue without a linked plan file keeps
the earlier behavior described below, pull-request link comment included.

**When the issue is closed.** Effective Flow closes it without asking, also in an unattended run, when
all of this holds: the merged pull request carries the issue's plan, it was merged into the branch
the plan targets (its `**Base branch:**` header, else `delivery.baseBranch`), the plan reads
`Implemented` there, no other open plan names the issue, and no open pull request still changes that
plan. Otherwise the issue stays open with a note. An issue you reopen stays open until another plan is delivered. Delivery pull requests say
`Refs #<N>`, so the forge does not close it a second time. When Effective Flow announced a close and
cannot tell whether you reopened the issue afterwards, it leaves the issue as it is and reports
`close-undecided`: close it yourself if the work is done. On GitHub, an issue that was ever reopened
also stays open with a single `close-undecided` report when Effective Flow had not recorded the merged
pull request as the plan's delivery, for example one opened without `/effective-flow pr`. A plan with
a malformed issue header is reported too, and keeps the issue open when that header seems to name it.

**A plan for another branch.** A merge closes the issue only when it went into the branch the plan
targets. After a merge elsewhere the report says `plan-targets-other-branch`, and the issue stays
open and untouched, without a question to close it.

**When an implementation is abandoned.** Closing the delivery pull request without a merge removes the
`in-progress` label Effective Flow set. Removing that label yourself also ends the shown run; it
returns only when an implementation starts again.

**What is yours stays yours.** The comment records which labels Effective Flow added. A label that
was already there is never removed, and a status comment by another account is never changed. When a
run broke off while it added a label, Effective Flow cannot tell whose label it is, reports
`label-ownership-unknown` once and leaves the label to you. A label it added but could not record is
reported as `label-unowned`: remove it yourself when it no longer applies.

**When a write fails,** the plan and the run are unaffected. The report names the failure, and the
next transition repeats it. [`cleanup`](./tools-setup.md#effective-flow-cleanup) reconciles all issues with a linked plan
or a status comment: it lists every pending write first and asks once; without someone to answer it
lists the same writes and applies them.

Cleanup remembers how far it has reconciled, per repository, target branch and plan directory, in
local runtime state that is never tracked. The next run looks only at merges after that mark, at
issues changed since the last scan and at those still unsettled; without a mark, or after the target
branch was rewritten, it scans the whole history once, over several calls. A merge counts as a
delivery only when the forge confirms its pull request was merged on the target, its source is trusted
and its merge carries the archived plan. The pull request is the one the commit subject names
(GitHub's `Merge pull request #N`, Gitea's `Merge pull request '<title>' (#N) from <branch> into
<base>`, or a trailing `(#N)`) when the forge states that very commit as its merge; otherwise, as for a
rebase merge or a squash subject without the number, it is the merged pull request whose merge ends the
commit's first-parent range on the target, so a rebase finds an archive added by an earlier commit of
the pull request. A commit no merged pull request ends, such as a direct push, is not a delivery, and a
number that names no pull request is skipped. Evidence that cannot be read yet, such as a failed
collaborator permission read, holds the mark before that commit and is retried on the next run. The mark advances only after the listed writes were applied, or when
there was nothing to write, never after "Keep all". A delivery tied to a known issue never holds
it back: when its write failed or was not carried out, its issue could not be read, or, on an external
tracker, its instructions were blocked or not confirmed carried out, the delivery is stored in local
runtime state with its pull request and commit, reported, and visited again on every run until it
settles. On the forge that visit uses the stored merge as evidence. The stored entry is dropped when
the delivery settles, the issue is closed and fully delivered, or, on GitHub, the issue no longer
exists (reported as `issue-not-found`); Gitea and external trackers give no such signal, so such a
delivery stays stored and reported. A delivery the issue's status record has not settled yet, for
example behind another open plan, is remembered the same way. So is one the sync carried out without
settling it, for example while `tracker.externalDoneState` is unset, and a forge delivery whose status
comment could not be written (another login's comment, one written by a newer version, or one over
the size bound): it stays stored with its pull request and commit. The mark stops only where no issue is
known yet: a pull request that cannot be read for now, a merge whose author permission cannot be read,
or a target that cannot be read. A permanent
skip, such as a merge into a branch the plan does not target, is reported and not retried. A run that
started from another mark than the stored one moves nothing.

**Not mirrored:** a local draft, an approval given only on your machine, a delivery by local merge or
a kept branch, the start of a direct `fix`, `refactor` or `docs` run (its pull request is shown), and
everything in hidden mode. On an external tracker the configured
`tracker.externalStartedState` and `tracker.externalDoneState` are set and, when the connection can
write comments, the status comment is kept; no label and no other state is written. Without that
comment Effective Flow cannot remember a close itself. Cleanup does not mirror a merge it already
reconciled again, so an issue you reopen stays open for that merge; the merge gate behaves as before.

## Interplay with issue-driven tools

Besides `/effective-flow review`/`/effective-flow apply`, [`/effective-flow apply` (issue mode)](./tools-implement.md)
and [`/effective-flow plan-issue`](./tools-understand.md#effective-flow-plan-issue) also work on the
resolved tracker target – but for **arbitrary** issues, not only for findings created by Effective
Flow. These two tools are inherently tracker-bound: they do not evaluate whether findings are kept
locally, and always need a reachable tracker. On the forge target that means a Git repository with
an `origin` remote and an authenticated CLI; on an external target it means the resolved connection
of that tool.

Delivery stays with the forge in either case: these tools create branches and pull requests on
`origin`, reference the issue by its identifier in the PR body, and show the pull request in the
issue's [status comment](#mirrored-plan-status).

When `plan-issue` has created native children, the parent becomes a container. Issue-mode `apply`
reads the parent's split record and native relationship fresh, then requires an exact one-to-one
match between active records and native children. An active decomposition keeps the parent
container-only even when the child list is empty. The record is the decomposition comment, or the
planning comment of an earlier version when no decomposition comment exists. A malformed proposal record, proposed, approved,
or missing status, absent or detached child, marker diagnostic, duplicated identity, recorded-issue
mismatch, or unexpected key skips the parent unchanged, routes it back to
`plan-issue`, and expands neither parent nor children. Only a complete match expands the open
children; a verified native relationship still wins if the parent body also contains a checklist,
so the mechanisms are never mixed.

An expanded child passes the same plan gate as every other issue: it needs its own
[approved plan file](./tools-implement.md#effective-flow-apply), and that plan's recommended
workflow decides between `build`, `fix`, `refactor`, and `docs`.

After the plan gate and your start confirmation, but immediately before the first implementation delegation, an
implementable issue advances at least to started. The plan status projects the mapped
`inProgress` display label; an external issue moves to the freshly validated
native state selected by `tracker.externalStartedState`. Terminal, skipped, `wontfix`, and
container-only items are not moved. For an issue with a linked plan, a failed write or an external
started state that cannot be resolved is only reported, because the plan file carries the status. For a
review finding, which has no plan file, either stops the item before code changes. An issue that is already started or in a later active state stays there; the
workflow never moves it backwards. The delegated `build`, `fix`, `refactor`, or `docs` run does not
repeat this transition; its issue-owning `apply` workflow already performed it.

Every resulting pull request carries one strict, versioned lifecycle receipt in its body. The
receipt binds the issue references to the resolved tracker target and records the closing or
non-closing relationship plus any container mechanism. It contains no credentials or connection
details. A malformed, duplicated, cross-repository, or configuration-mismatched receipt authorizes
no tracker access and is never replaced by guessing identifiers from PR prose. Only a pull request
with no receipt at all can still have its issues observed, through the helper read described below.

Two further producers write the receipt without the started transition: `autopilot`, for every
issue it delivers, and the plan-pull-request continuation of `build`, `fix`, `refactor`, and `docs`,
which adds one only when the caller supplied none. Their receipt uses the non-closing relationship
`refs` on the forge, next to the visible `Refs #<N>`. The receipt itself changes no label, state or
comment; those belong to the [plan mirror](#mirrored-plan-status). Pull requests created before
this was added, pull requests recovered by a direct `pr` run after a failed finish, and pull
requests from `build`, `fix`, `refactor`, `docs`, `deliver` or `pr` without an issue-owning run carry
no receipt. `Refs` never closes anything: after the merge, the plan mirror closes an issue whose plan
was delivered, and the offer described below is the only way Effective Flow closes any other; where no
issue is observed at all, `cleanup` catches up the issues with a plan, and you close the rest by hand.

Once the pull request is confirmed merged, `merge-gate` gives tracker automation one fixed
30-second grace period and reads every receipted issue again. Before the wait it runs the
[plan mirror](#mirrored-plan-status), which closes a delivered issue. For an issue without a linked
plan it never force-closes: a transition you confirmed after a `complete` assessment verdict is the
one authorized path.

**A pull request without a receipt** is observed through `pr-issue-references` instead. The gate
makes that read once in Phase 0 and only when the receipt is absent; an invalid or unavailable
receipt keeps the gate from observing anything, even when the body also names an issue. The helper,
not the model, finds the references: GitHub's own closing links when the pull request targets the
default branch, and otherwise the body's `Closes`, `Fixes` or `Resolves` keywords, because GitHub
links nothing for another base. A keyword directly preceded by `not`, `don't`, `never` and similar is
dropped. `Refs #N` and the `**Issue:**` header of a plan the pull request archived add non-closing
references. A same-line list such as `Refs #1, #2 and #3` counts entry by entry; in `Closes #1, #2`
only `#1`, which the keyword precedes, is a closing reference, and `#2` is a non-closing one. Other
repositories and bare numbers never count, at most five issues are observed, and a pull request
from a fork or from an author without write permission yields none ("untrusted source"). A reference
that turns out to be a pull request is reported as "pull request, not an issue" and not observed
further, rather than as unobservable. An already-merged pull request with such a result can be re-entered in observer-only mode
like a receipted one. The gate repeats the read after the merge; if the set of references changed in
the meantime, the summary reports `changed` and nothing is observed. Every issue found this way is
treated as non-closing for the closing guidance, and the offer names where it came from: "linked
on the forge", "referenced in the PR body" or "named by the archived plan".

For every issue that is still open or timed out after that read, `merge-gate` then assesses – without
asking – whether the merged pull request completes it, and records one of three verdicts: `complete`,
`incomplete`, or `undetermined`. `complete` requires an issue that states acceptance criteria under
an `Acceptance criteria`, `Akzeptanzkriterien`, or `Done criteria` heading, every one of them covered
by a statement in the merged pull request's title or body or by a recorded result in the `## Test results` section of an archived plan that the merged pull request carries for that issue, no open sub-item, no unchecked entry in
its own task list, and no `needs-planning` classification – on the forge including
the legacy `firmo-needs-planning` spelling, which counts as the same blocker on every read. An issue
that states no criteria is `undetermined` on that evidence. Only `complete` leads anywhere further.

**An open forge issue without stated criteria** can still be assessed from the merged change. The
gate collects up to three such issues, makes one `pr-acceptance-sources` read for them after the
merge, and starts one read-only `acceptance-reviewer`. The reviewer numbers the requirements each
issue body states and calls each `covered`, `not covered` or `unclear` with the changed file behind
it; the gate records only those numbers, calls and file paths, never the requirement text. Every
requirement covered, an untruncated diff and issue body, and the other `complete` conditions above make the verdict
`complete` with evidence kind `judged`, offered with the label "assessed from the diff; the issue
states no acceptance criteria" and never through `Tick & close`. The issue stays `undetermined`, with
the reason named, when its author lacks write permission ("untrusted issue author"), when the merge
was a fast-forward ("diff base unknown"), when there are more than three such issues ("judgment
bound"), or when the pull request is untrusted, the issue body was cut, or the reviewer cannot run or
returns a malformed result, including a file path the merged change does not list ("judgment
unavailable"). In
observer-only re-entry the reviewer is still attempted.

Where a `complete` issue also has a proven transition path – a probed `issueClose` on the forge, or
both native lifecycle capabilities plus a resolved `tracker.externalDoneState` on an external target
– `merge-gate` **offers** to set it to its terminal state. The offer is one question for the whole
run, asked only in an interactive session, and it lists each eligible issue with its verdict and a
locator per criterion: which criterion, and whether its covering evidence was the pull request's
title, its body, or an archived plan (shown by its ordinal, never its path). No issue or pull-request text is ever quoted into that listing or the question, and
the summary quotes exactly one thing, described below – everywhere else you read the wording at the
issue and pull-request URLs. Confirming authorizes three writes per issue: the transition, the in-progress label removal – skipped when the issue does not carry the label, as
for an autopilot or continuation pull request, or Effective Flow did not provably set it – and the container completion, and
the option text says so. Declining transitions nothing. A non-interactive run poses nothing and
transitions nothing; it carries the recommendation into its summary instead. A missing capability or
an unset `externalDoneState` makes the offer unavailable for that issue, which is reported with the
missing value named and is not the same result as an issue found incomplete.

**`Tick & close` is a second, separately confirmed offer.** An issue that is `incomplete` only
because entries of its own task list are unchecked becomes tick-eligible when a review of the merged
head covers it. The gate reads the issue's criteria with `issue-acceptance-criteria` (each criterion
carries a stable short `key8`) and the reviews with the read-only `pr-acceptance-verdicts`, which
returns only qualifying reviews: submitted by a writer, on the merged head, carrying the review
marker, a matching `reviewed-head:` line and one `- issue-<n>#criterion-<key8>: <verdict>` line per
criterion. At least one review must list every criterion `complete` and none may list one
`incomplete` or `undetermined`. The local `task-list-tick` operation then computes the ticked body
for exactly those criteria and refuses when any other unchecked task item remains. After you confirm
`Tick and set to done`, each issue is revalidated on fresh reads, its body is written through
`issue-update-body` guarded by the input hash, and it is closed only if a re-read still shows it
complete. A stale write ticks and closes nothing for that issue and is never retried; a tick whose
issue then fails to close stays, because it records reviewed evidence. Declining, a non-interactive
run and a `gt`-backed forge leave the issue untouched. In hidden mode, an issue that lacks only a
qualifying review is reported with the offer unavailable rather than with a suggestion to run the
review, because a hidden review publishes no summary; a qualifying review published by another run
still makes it tick-eligible. The `Tick & close` listing is the one place that quotes criterion
text, after the helper has neutralized and capped it.

**An archived plan's test results are the one further evidence source.** The plan that the merged
pull request archived under `<plan.dir>/archive/` counts for an issue only when its `**Issue:**`
header names that issue and the pull request passes the source-trust gate. Its `## Test results`
section is read through `pr-merged-plan-evidence` once per run, is treated as data and is never
quoted, and a result that contradicts a criterion makes that criterion unmet. When the lookup fails,
is truncated or admits nothing, only the title and body count, as before.

**The summary's one quotation is an issue's recorded open points.** For every issue it assesses,
`merge-gate` also reads that issue's clarification comment, written by the runner's own account, and
its newest planning comment of an earlier version – on the forge through the helper's
`issue-comments-read`, on an external target through the connection's own read-comments capability –
and reports the open points and questions [`/effective-flow plan-issue`](./tools-understand.md)
recorded there, which live in those comments and never in the issue body. It reports them for every assessed issue,
whichever closure step the issue was given. They are report-only: they enter no verdict, block no
`complete` one, reach no offer, and authorize no write, which is exactly why their text may be quoted
where a criterion's may not, under a display discipline that caps each entry, states the truncation,
and gives the comment URL. A comment that could not be read costs that observation alone, is reported
as unobserved, and leaves the verdict, the offer, and every write untouched; a comment that recorded
no open points is a different result and is reported as one.

**Terminal is not the same as done, and only a done issue is reconciled.** GitHub states why a
closed issue is closed, so an issue closed as `not_planned` – whether it was closed that way before
the merge, while the question stood open, or right after a confirmed transition – is recorded as
cancelled: it keeps its in-progress label, its container entry stays open, and the summary names the
withdrawal instead of a closure step. Gitea states no reason at all, so a closed Gitea issue is
taken as done; an absent reason is never read as a cancellation. On an external target the same
distinction is the resolved `tracker.externalDoneState`, which `merge-gate` resolves at every point
where it records that distinction: when it first observes an issue as terminal, and again
immediately before each transition rather than once before the question, so a state reclassified
while the question stood open cannot be written and then matched against itself.

Resolving it needs to list that tracker context's states, so where the connection cannot list them,
or where `externalDoneState` is unset or no longer resolves, an already-closed external issue is
recorded as **reconciliation unavailable** — a third outcome that is neither done nor cancelled. The
issue stays closed, keeps its in-progress label and its container entry, and the summary names the
missing capability or configuration value and points at `/effective-flow setup`. Nothing about the
issue is guessed: a run that assumed any terminal state meant done would file a withdrawn issue as
delivered, which is exactly what the distinction exists to prevent.

An issue observed terminal-as-done loses its in-progress label, but only one Effective Flow provably
set: the older name `effective-flow-issue-in-progress`, or the configured name when Effective Flow's
own pull-request comment on the issue says it added it. Any other such label stays and is reported.
For an issue with a linked plan the [plan mirror](#mirrored-plan-status) handles the label. For a GitHub-native container, `merge-gate`
re-reads the parent, verifies that the completed issue is still its child, and reports the remaining
open children; GitHub derives parent progress from child state, so Effective Flow performs no
second completion write or checklist patch. External-native containers use only the connection's
previously proven completion operation. For an open, missing, mismatched, or unobservable issue,
the container remains unchanged and the report names the first observable closing step: an
intentional `Refs` relationship, open sub-items or checklist entries, the planning path, a
still-started external state, or the remaining terminal tracker transition – and where that last case
is the one the offer covers, the report names the verdict and whether the offer was posed, answered,
or unavailable, instead of leaving the transition as an open task with no owner. Run
`/effective-flow merge-gate <PR>` again to use its observer-only path when automation takes longer
or tracker access was unavailable.

## See also

- [Configuration](./configuration.md) – complete field reference for `tracker` and `mergeGate`
- [Quality tools](./tools-quality.md) – `/effective-flow review`
- [Delivery tools](./tools-deliver.md) – `/effective-flow merge-gate`
- [Implementation tools](./tools-implement.md) – `/effective-flow apply`
- [Troubleshooting](./troubleshooting.md) – missing or unauthenticated CLI, unresolved external
  connection
- [Glossary](./glossary.md) – finding, tracker target

## Capture

`effective-flow capture` is the interactive issue entry point before triage and planning. It accepts
one description or up to ten findings on a configured GitHub or Gitea tracker. In standard mode,
local, external and unset modes stop before tracker access. In hidden mode, an explicit interactive
Capture request uses the forge behind `origin` for issue creation after approval.
See [Record work](tools-record.md) for the preview, revision, duplicate and disclosure procedure.

The public read-only `label-list` operation has capability `labelList`. It paginates on both forges
and uses repository labels only on Gitea (`gt label list`); a failed listing exits nonzero and
fails the read instead of passing for an empty list. Capture proposes only
exact existing non-internal names and never calls `label-create`. Comments use `language.forge`
because this writer never reads the target thread's text. Tracker writes are performed by the
capture helper itself from the stored, hash-bound preview, with an apply ledger preventing repeats.

When the remedy belongs to another repository, Capture can file a confirmed draft there; see
[Issues for another repository](tools-record.md#issues-for-another-repository). Three read-only
operations serve it, each for an explicit `{host, owner, repository}` and never a mutation:
`repository-base-read` (canonical names, default branch, head commit, archived and issues-enabled
state), `repository-paths-check` (whether up to 50 paths exist at a commit) and
`repository-forge-language-read` (the repository's `de` or `en` forge language and its source). No
file text or issue title leaves the helper. The operation contracts are in the shared
[operations table](../../src/shared/remote-tracker-operations.md).
