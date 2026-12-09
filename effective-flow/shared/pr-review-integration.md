## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## PR review publication

This shared building block publishes Effective Flow's own review findings onto an existing pull
request. Both entry points use it: the explicit `effective-flow review <PR>` invocation and the automatic
step that runs after a delivery created a pull request. It owns **which** findings are published,
which gates run first and in what order, the judgment handoff to `effective-delivery`, the
trigger, and the idempotency key.

Three of its four call sites — the delivery completion action, `tools/apply-issues.md`, and
`tools/apply-review-remote.md` — carry neither the PR plumbing nor the security gate in their own
context. This fragment therefore loads both itself instead of assuming a host supplied them:

## PR review comment integration

This shared building block connects Effective Flow workflows with the review comments of an
existing pull request (GitHub via `gh`, Forgejo via `tea`). It encapsulates the
**PR-specific plumbing** that `issue-tracker.md` deliberately does not contain: PR resolution,
reading review threads, reading the submitted reviews themselves, posting a PR summary comment,
reading the pull-request status, and waiting for pending checks.

Two sibling building blocks carry write operations this one does not hold. **PR review thread
writes** (`pr-review-thread-writes`) owns replying to a thread, resolving a thread, and submitting a
review with inline comments; `effective-flow iterate` and "PR review publication" load it beside this
one, while `effective-flow merge-gate` performs none of those operations and does not load it. **PR merge
completion** (`pr-merge-completion`) owns merging the pull request and closing an issue as
completed; `effective-flow merge-gate` is its only consumer and defers it until its merge phase. The read
surface, the marker contract, and the history rule stay here.

It serves both directions plus the merge gate. **Inbound**, `effective-flow iterate` reads and answers
what others wrote. **Outbound**, "PR review publication" writes Effective Flow's own findings onto
the pull request; that fragment owns which findings are published and which gates run first, while
this one provides the operations. **The gate**, `effective-flow merge-gate`, reads status, checks and reviews,
waits, posts its configured bot trigger — its only own write onto the pull request's **discussion** —
and finally merges; it owns the ordered gate and the merge decision, while this one again provides
the operations. Its writes to the head **branch** are a different surface, bounded by that tool's own
Git write boundary and not by this building block.

Boundary to `issue-tracker.md`: that building block is tailored to **issues** and the tracker
target. PR review threads are a different API object. A workflow working on a pull request is
**inherently forge-bound**: it never evaluates the tracker target and merely needs a Git repository,
an `origin` remote, and an authenticated CLI. That makes it tracker-independent in the same way
`tools/apply-issues.md`/`effective-flow plan-issue` are tracker-**bound** — those two follow the
resolved target, while PR work always stays on the forge. The **host detection, CLI probing, and
availability check** are taken from the focused `remote-helper-contract` building block (not
reinvented); this building block only adds the PR operations.

Pull requests, PR comments, and PR review threads are code-host objects and stay with the forge
behind `origin` even when the tracker target is `external`; a tracker target never redirects them
to another tool.

### No AI attribution

Do not add AI attribution to thread replies, review comments, or the summary comment: no „Generated
with Claude Code/Codex" footers, no agent session links (e.g. `https://claude.ai/code/…`),
and no `Co-Authored-By` trailers – not even when the harness appends them as a default.
Reply texts in natural language according to the language rules.

Resolve `language.forge` once for newly authored remote prose. A reply preserves the clearly
recognizable language of the existing thread; otherwise it uses `language.forge`. The per-run
summary comment and every outbound review comment and review body use `language.forge`. HTML
markers, thread IDs, states, finding IDs, and helper payload fields remain stable and are never
translated.

### Remote helper contract (remote mode only)

All deterministic remote mechanics of the forge target run through the shipped helper:

```text
node <skill-root>/scripts/remote-tracker.mjs <operation> <<< '<json>'
node <skill-root>/scripts/remote-tracker.mjs <operation> --apply <<< '<json>'
```

The argv is exactly `<operation>`, or `<operation> --apply` for a mutation; any other argv, and
`--apply` on a non-mutation, fails with `INVALID_PAYLOAD` before standard input is read. `<json>`
is exactly one JSON object; parse exactly one JSON result envelope from standard output. Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`. Resolve `<skill-root>` from the currently loaded Effective Flow skill; never copy
the helper into the target project. The helper owns origin/provider/reference parsing, `gh`/`tea`
probing, capability normalization, command construction, JSON normalization, payload validation,
compatibility aliases, exact body patching, redaction, and stale-write preconditions. It never opens
a shell and never prompts.

Pass the verified absolute `RUNTIME_STATE_ROOT` as the top-level `cwd` on **every helper
operation**, including local deterministic operations such as `reference-parse`, `body-hash`, and
`issue-lifecycle-receipt-parse`. The helper runs `git`, `gh` and `tea` in that directory, and every
provider CLI resolves its repository context from it. The runtime root is the one checkout
guaranteed to exist for the whole run, whereas an execution worktree may already have been
withdrawn by the time a completion action runs. The field is optional for compatibility — when it
is absent the helper inherits the process working directory — but an Effective Flow workflow always
sets it. A `cwd` that is not an existing directory fails with a structured error naming the path,
never as a missing-CLI error.

**Load on demand:** Read `shared/runtime-state-safety.md`, when the remote-tracker input file is about to be written.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when the remote-tracker input file is about to be written.

**Input files.** If a payload is too long or quote-heavy for a literal here-string, guard both paths
in `.effective-flow/remote-tracker/inputs/` below `RUNTIME_STATE_ROOT`. Write the complete payload
(including `cwd`) to a scratch file with the harness file-writing tool, only while absent and
never via shell redirection, heredoc, `echo` or `printf`.
Use a separate local Node hashing step for the lowercase SHA-256 of the exact UTF-8 file bytes,
then rename without clobbering to `.effective-flow/remote-tracker/inputs/<run-token>-<n>-<sha256>.json`.
Pick one 1–8 character lowercase alphanumeric token per run and its lowest free positive `n`
(at most five digits, no leading zero).
Send `{"inputFile": "<absolute path>"}` in the same one-command shape. A dry run keeps the file;
after approval, repeat that same literal path for `--apply`; the `--apply` call or a non-mutation
call removes its own verified file even if the operation then fails. Do not change it between
preview and `--apply`; a digest mismatch stops consumption and dispatch. Any retry or corrected
payload gets a new file and a new dry run. This is the compliant alternative to wrappers:
`bash <file>` and every other indirection remain forbidden.

**Load on demand:** Read `shared/remote-tracker-operations.md`, when a step must choose a remote-tracker operation or input keys its workflow does not spell out, or a helper call returned `INVALID_PAYLOAD` or `INVALID_REFERENCE` for an unknown operation or input field.

Successful envelopes contain `ok`, `operation`, `provider`, `data`, and `dryRun`. Failed envelopes
additionally contain `error.code`, `error.message`, redacted `error.details`, and `error.retryable`,
and the process exits nonzero. Treat errors as workflow input; do not discover flags, assemble API
requests, read CLI credentials, or invent a fallback. In particular:

- `AMBIGUOUS_HOST`: obtain an explicit `github`/`forgejo` choice from configuration or the user,
  then retry with that override.
- `CLI_MISSING`/`AUTH_FAILED`: abort without side effects; offer local mode only with explicit user
  consent.
- `UNSUPPORTED_CAPABILITY`: report the unsupported provider capability and preserve the surrounding
  workflow state.
- `STALE_WRITE`: abort that write without retrying, merging, or overwriting; re-enter the workflow
  from a fresh read.
- all other structured errors: preserve scope and let the owning workflow decide whether a retry is
  safe.

Reads execute immediately. Mutations are dry runs by default: inspect the returned executable,
argument vector, and redacted input preview, obtain every workflow-specific approval that still
applies, and only then repeat the same operation with `--apply`. A dry run never changes Git,
tracker state, memory, labels, issues, pull requests, comments, or review threads. Redaction covers
credential shapes, not quoted content: the preview echoes review and comment bodies verbatim.

### Remote helper

Call the shipped `scripts/remote-tracker.mjs` helper only through the literal call lines, envelope,
dry-run, capability, redaction, error, and working-directory contract of the loaded "Remote helper
contract". PR mode
requires a successful provider probe. `AMBIGUOUS_HOST` returns to the orchestrator for an explicit
provider choice; `CLI_MISSING`/`AUTH_FAILED` abort without side effects. Never assemble provider
requests or discover flags in the prompt.

### PR resolution

Resolve the target PR from the argument or the current branch and determine the PR number,
head branch, base branch, URL, and state:

- **From argument:** a PR reference is a bare number (`42`), `#42`, or a PR URL. A
  PR URL carries the segment `/pull/` (GitHub) or `/pulls/` (Forgejo) – this distinguishes it
  from an issue URL (`/issues/`).
- **From the current branch:** if no PR reference was passed, try to determine the open PR of the
  currently checked-out branch.

Parse an argument with `reference-parse` and `{cwd, reference, expectedKind: "pull-request"}`; for
a PR URL only, first call `repository-resolve` with `{cwd}` and pass its whole `data` object as
`repository`, so `REFERENCE_REPOSITORY_MISMATCH` identifies a pull request of another repository.
Read the PR with `pr-read` and `{cwd, number}`, taking `number` from the parsed item, never the raw
reference. Without an argument, list open PRs with `pr-list` and `{cwd, head}` for the exact head
branch and require exactly one match that is `sameRepository: true`.

If the PR is already `merged`/`closed`: report it and perform no write – no commits and no
comments (for the inbound direction see the error cases in `effective-flow iterate`).

### Read review threads (always fresh)

Read the review comments **directly before** classification fresh from the host – comments
can change between runs. Capture per thread: thread ID, author (and whether bot or
human), file + line, comment text, the `resolved` status, and the thread's `url`.
On a `tea`-backed forge only, a thread also carries an optional `reviewId`, the id of the review it was read under, and holds that review's later comments at its location as replies.
The review-thread read returns every thread and reply or fails closed. A failed thread read is
never an empty thread list: it blocks every decision that rests on threads, such as a merge or
"all threads assessed".

Use the normalized review-thread read and PR-comment read operations. **Both** carry the same
normalized author record — a review-thread comment and a top-level pull-request comment are read
the same way here — and that record includes `login`, `isBot`, and `authorType`; when a provider
does not expose a bot flag and the login has no canonical bot suffix, `authorType` is `unknown`
rather than guessed as human. A comment whose author the provider does not state at all keeps that
same shape with an absent `login` and `authorType: unknown`; unlike a missing **viewer** identity,
it does not fail the read.

The two surfaces do not spell one bot account identically: GitHub's REST API reports it with the
`[bot]` suffix and its GraphQL API without. The record preserves whatever the provider reported —
`isBot` is decided by the account class the provider states, `type` on REST and `__typename` on
GraphQL, and the suffix is only the fallback for a payload that states no class — so a consumer
comparing a reported login against a configured one resolves it through "Matching a configured
login" instead of comparing the two strings literally.
If the provider reports that resolved status is unavailable, keep the item unresolved and expose
that limitation in the workflow summary; do not guess.

A normalized review thread and each of its comments additionally carry a `url`, the browser link to
that comment, whenever the provider exposes one; an unexposed value is absent rather than guessed. A
thread's own `url` is its **first** comment's, for the same reason its `createdAt` is: the provider
gives a thread no address of its own, and the comment that opened it is where a reader lands. This is
the only link these reads provide, so a consumer that promises somebody a place to read a finding –
`effective-flow merge-gate`'s set-aside confirmation is the one that does – has to take the thread's `url`
here and record it, because a record holding the thread ID alone can supply none.

Normalized pull-request comments, review threads, and thread replies additionally carry
`createdAt`, an RFC-3339 timestamp, whenever the provider exposes one; an unexposed value is absent
rather than guessed. It is the only freshness evidence these reads provide – a reaction carries
none – so a consumer that needs "newer than the current head" compares it against
`headCommittedAt` from `pr-status-read` and fails closed when either side is missing.

**The author record is the only authorship evidence.** A body never is: an Effective Flow marker
inside a comment says which workflow's write it repeats, not who wrote that comment, and a
quote-reply copies a quoted body verbatim, marker included. Decide "who wrote this" from `login`
and `authorType` — and, where the question is "did _I_ write this?", by comparing that `login`
against the authenticated identity below.

### Read the authenticated identity

Use the helper's `viewer-read` operation (capability key `viewerRead`). It is a **read**, not a
mutation, so it needs no `apply` gate. It returns the login the provider CLI is authenticated as
plus that account's type, which lets one call tell a caller whether it is posting as a bot or as a
person. A value the provider does not expose stays absent rather than being guessed.

This is the only authorship evidence that **survives a run**. The ID a mutation returned identifies
a write only inside the run that performed it, so a workflow asking "did I write this on an earlier
run?" has nothing to compare it against and must use the authenticated login instead.
`effective-flow merge-gate` is that consumer: its human-comment guard excludes an item whose author
`login` equals the authenticated one, and that login is the whole comparison — no body, no thread
state, no second author field takes part. Its trigger idempotency establishes that comment's author
by mode before it compares the body it posted: in manual mode through this same login comparison, in
app mode from the normalized `authorType` instead, because a gate posting as an app has no viewer
login to recognize itself by.

Do not scrape the login out of the probe's authentication-status output. That is human-readable CLI
prose, and this building block reads normalized JSON only.

**On Forgejo** the identity is read through the same `tea api` transport the gate's status read
uses, and the capability is reported from that transport probe rather than assumed. Forgejo states
no account class, so the viewer carries a `login` and no `type` — which is sufficient, because a
consumer compares the login and nothing else. Where the capability is absent, or a read fails, a
consumer that cannot establish the identity fails closed and treats an item it cannot prove to be
its own as someone else's.

### Post summary comment

Use the helper's PR-comment payload builder and PR-comment mutation. Per run, **at most one**
summary comment with the marker `<!-- effective-flow-iterate -->` is
posted: which points were implemented, which skipped, and which pure questions are listed as
open/deferred.

A delegating caller may suppress that comment, and `effective-flow merge-gate` does so for every round it
delegates. Four grounds carry that, none of them about how a later read classifies the author. One
summary comment per delegated round accumulates: a gated run may spend up to `mergeGate.maxRounds`
rounds, and that is noise on someone's pull request. Nothing is lost, because the reader of that pull
request receives the same content in the gate's own chat summary. The gate's stated bound — its own
items are trigger comments, **at most one per configured bot per verified head** plus one re-trigger per changes-requested verdict at that head — is exceeded the
moment a delegated round adds something else. And a gate authenticated as a **different**
account than the delegated run reads that summary as someone else's, where it would hold the very
merge the delegation was meant to reach. The content is handed back to the caller instead of being
dropped.

### Read the pull-request status

Use the helper's `pr-status-read` operation (capability key `pullRequestStatus`). One call returns,
in one normalized envelope read at one instant: the head SHA, the base ref, the pull-request state,
the draft flag, a check list (name, status, conclusion, the required flag where the provider exposes
one, URL, and for a check run `startedAt` and `completedAt` where supplied, while a status context or Forgejo status carries `completedAt` only, and `supersededRuns`), `supersededCheckCount`, the forge's own merge state, and `headCommittedAt` — the head commit's committer
timestamp as an RFC-3339 string. A value the provider does not expose is absent rather than guessed
— exactly as `authorType` is for bot detection. Reading checks and mergeability in one call is
deliberate: both values must be read at the same instant to be consistent.

The check list holds **only the latest run per check identity**: name plus workflow id (the workflow's `databaseId`, since
workflow names are not unique) and triggering event, or name plus app slug where the run states `workflowRun: null`, scoped by its check suite's `databaseId`. The run
with the highest `databaseId` is kept whatever its state; a group with any run lacking a usable `databaseId`, or tied on the highest
one, is not collapsed, nor is a group holding two runs of one workflow run (distinct jobs sharing a name: a re-run attempt stays in its workflow run, but the rollup lists only its latest attempt), nor is a group holding two runs of one check suite (an app may create several same-named runs in one suite, and nothing orders them as re-runs), nor is a run with an incomplete identity (no workflow id, no workflow-run id, no event, a check suite without a stated workflow run, or no check suite, app slug, or check-suite id). A commit-status context keeps its own identity, is never merged with a check run, and
carries its `createdAt` as `completedAt` only, with no `startedAt`. `supersededCheckCount` counts the dropped runs (`0` on
Forgejo, which already returns one status per context). Every check states `supersededRuns`, the number of earlier runs of its identity it replaced: at least 1 only for the kept run of a collapsed group, `0` for a singleton, for every entry of a group not collapsed, for a run with an incomplete identity, and for every status context or Forgejo status; the per-check values sum to `supersededCheckCount`.

`headCommittedAt` is the reference side of every "newer than the current head" question, paired with
the `createdAt` of a comment, thread, or reply. Both sides are required: with either one absent the
answer is unprovable, and a consumer treats it as "not newer" rather than assuming freshness.

Mergeability is read here, never inferred from the check list. A protected branch can additionally
require named checks, an approval, an up-to-date branch, or linear history, so "all checks green"
and "mergeable" are different statements. The forge's merge state is authoritative; a blocked state
is reported, never worked around.

### Read the submitted reviews

Use the helper's `pr-reviews-read` operation (capability key `prReviewsRead`). It is a **read**, and
it returns per review the normalized author record, the commit the review was submitted against, its
state, its body, its submission time, its id and its URL. The author record is normalized exactly as
a comment's and a thread's are, so "Matching a configured login" resolves a reviewer here without a
second rule.

**This is the third surface, beside the review threads and the top-level comments, and it carries
what neither of the others can.** A reviewer's verdict — approved, changes requested, dismissed —
exists only on the review object, and so does any finding a reviewer states in its review body rather
than as an inline comment. A workflow reasoning about a reviewer from threads and comments alone is
blind to both.

**The state is a provider-neutral enum, resolved inside the helper.** The two forges spell the same
verdicts differently, and one of them models a withdrawal as a separate flag beside an unchanged
state rather than as a state of its own; the helper reconciles both vocabularies onto one token set
so a consumer never branches on the provider. A value outside that set fails closed and is reported
as undecided rather than passed through, exactly as `authorType` is for an account class the provider
did not state.

**Two absences mean two different things.** A review with no submission time is a **pending** draft —
both providers return one in this listing — and is never a verdict. The two spell that absence
differently and the helper reconciles them: one omits the field, the other serialises a zero instant
the helper normalizes to absent, so the sentence above is true on both. The `PENDING` state token is
the portable cross-check for a consumer that wants a second signal, since both providers emit it. A review whose head binding or
whose author cannot be established is undecidable, and a consumer treats it in whichever fail-closed
direction its own rule states, never as an absence.

`effective-flow merge-gate` reads this to decide a merge precondition and `effective-flow iterate` to see a
finding carried in a review body; the shared "Automatic reviewer state" owns which review decides and
what supersedes a standing verdict, so neither tool restates that rule.

### Wait for pending checks

Use the helper's `pr-checks-wait` operation (capability key `pullRequestChecksWait`). It blocks
inside the provider watch or deterministic helper poller until the checks are complete or the supplied timeout elapses and returns
the normalized check list, not deduplicated and without timestamps; a timeout is a normalized timeout result, not an error. It is a read
operation and needs an explicit timeout so it cannot hang a run indefinitely.

Never rebuild this wait as a prompt-driven poll loop around the status read: that spends a model
turn per interval for no additional information. On a timeout, or on `UNSUPPORTED_CAPABILITY`,
report the still-pending checks and ask the user instead – **once per run**, not once per repeated
wait, so a consumer that waits again later reports the pending checks and asks nothing.

**Forgejo:** `pr-checks-wait` is supported when the existing `tea api --include` transport is
available. Because `tea` has no native checks watch, the helper polls the same status reader within
the supplied deadline. `pr-status-read` and `pr-merge` are supported:
the status read composes the pull-request object, the combined commit status and the head commit's
date, and the merge sends `head_commit_id` as the server-side head guard. **Three further operations**
— `review-create`, `review-thread-reply` and `review-thread-resolve` — belong to the sibling
fragment `pr-review-thread-writes`, which states where a `tea`-backed forge serves them (the two
thread writes only as a pair) and how each degrades; the gate still fails closed on anything it
cannot read, improvising no provider request. `pr-reviews-read` is **not** among them: it is served on both providers, because
the raw route it reads is the same one the review-thread walk already pages there, and the listing it
returns is what a merge precondition is evaluated over. Its Forgejo read is paginated to exhaustion
and its page count is reported, since a truncated review list would report a verdict that is missing
as a verdict that does not exist.

### Idempotency via the Effective Flow markers

Two distinct HTML markers keep the directions and the writers apart:

- `<!-- effective-flow-iterate -->` on thread replies and the `effective-flow iterate` summary comment.
- `<!-- effective-flow-pr-review -->` on outbound inline review comments, the review body, and the
  top-level pull-request comment that carries the findings whose line lies outside the diff.

**A marker is stamped as the body's leading line, and only that position counts as a marker.** The
helper's payload builder prepends it, so every body this tool writes begins with it. A reader must
require that position rather than searching the whole body: both providers prefix a quoted body with
`>`, so a quote-reply carries a copied marker inside a blockquote where it no longer opens the body.
Treating a marker found anywhere as authoritative lets any person reproduce one by pressing quote —
which is how a reader that trusts a marker's mere presence ends up misreading a human's comment as
this tool's own.

**`effective-flow merge-gate`, the merge gate, writes no marker at all — by design, not by oversight.** A
marker left in a raw comment body keeps announcing which tool composed that comment, and removing
that disclosure is exactly why the gate's former third marker (`effective-flow-pr-gate`) is gone.
The gate's only own write onto the pull request's **discussion** is its configured trigger comment,
and it establishes that comment's authorship again through the authenticated login rather than
through anything in the body — evidence that discloses nothing and needs no persistence. Do not
reintroduce a gate marker. Its writes to the head **branch** — the two kinds of base-into-head merge
its Git write boundary sanctions — are on another surface and carry no marker either: a merge commit
uses Git's default message and announces no tool.

Both strings are **distinct and neither is a substring of the other**; every match is an exact
string match. Reusing one for another writer would make `effective-flow iterate` treat foreign replies as
its own already-processed work, or make the outbound direction suppress a finding it never
published.

The helper's marker table stamps both of them, so neither is ever written by hand: idempotency and
the `effective-flow iterate` separation are exact string matches that a hand-written variant silently
defeats. A caller that supplies a body itself — as `effective-flow merge-gate` does for its trigger
comment — must therefore not use the `pr` comment-kind builder, which stamps
`<!-- effective-flow-iterate -->`, the marker `effective-flow iterate` reads as its own already-processed
work.

Read the existing PR and review comments **fresh before every write**, in both directions: a
thread that is already `resolved` or carries an `<!-- effective-flow-iterate -->` reply is
considered done and is not processed again. A thread carrying `<!-- effective-flow-pr-review -->` is
Effective Flow's own output – `effective-flow iterate` skips it unless the user names it explicitly, and
the outbound direction uses it for repeat suppression. **Backcompat (one generation):** a
still-present old marker `<!-- firmo-iterate -->` from an earlier run is recognized as equivalent to
`<!-- effective-flow-iterate -->` on read (no double processing of in-flight threads); newly written
is exclusively `<!-- effective-flow-iterate -->`. This keeps a second `effective-flow iterate` run on the
same PR clean.

**Hidden mode (`visibility: hidden`)** writes no marker: pass that `visibility` on every comment
build, `review-create`, `review-thread-reply`, `pr-comment`, and `pr-update-body` call, and let no
published text name Effective Flow; the helper refuses such text on each of them. A marker is then
no evidence; `effective-flow iterate` reads its processed-thread ledger instead.

**A possibly applied write is never re-sent blindly.** A `review-thread-reply`, `pr-comment` or
`review-create` that fails with `mutationMayHaveSucceeded: true`, other than a
`effective-flow merge-gate` trigger post, is re-read on its own target before any repeat, and the last
read of that target before the write is its recovery baseline.

**Load on demand:** Read `shared/pr-write-recovery.md`, when a `review-thread-reply`, `pr-comment` or `review-create` failed with `mutationMayHaveSucceeded: true`, other than a merge-gate trigger post.

### No history rewriting

New work goes exclusively as **new commits** onto the PR head branch and is pushed normally –
consistent with `effective-flow pr` and "Update existing PRs" in the delivery
and worktree integration. No `commit --amend`, no rebase, no squash, no force-push.
If the push is rejected because of diverged remote history, stop and report the conflict
instead of overwriting history.

A head branch that has fallen **behind** its base is brought forward the same way: merge
`origin/<base>` into the head branch as a merge commit and push normally. That merge, performed by
`effective-flow merge-gate`, is the sanctioned repair; a rebase or a force-push of the head branch is not,
whatever the forge suggests.

A head branch that **conflicts** with its base is brought forward by the same merge, with its conflicts
resolved inside it: that is the **second** sanctioned repair, likewise performed by `effective-flow merge-gate`;
besides it, only autopilot's delivery-base step (`autopilot-delivery-conflict`) resolves a conflict on a
head branch, within its own bound. It changes nothing about the rule above: the result is still one
ordinary merge commit pushed normally, and a resolution that would need a rebase, a squash, an amend,
or a force-push to succeed is reported instead of performed.

## PR review thread writes

This shared building block holds the three **write** operations on a pull request's review threads:
replying to a thread, resolving a thread, and submitting a review with inline comments. The shared
read surface they are performed against — PR resolution, the fresh thread and comment reads, the
authenticated identity, the summary comment, the marker contract, the `language.forge` and
"No AI attribution" rules, and through them the eagerly included `remote-helper-contract` — stays
in the "PR review comment integration" building block, which every consumer of this fragment loads
as well. `effective-flow merge-gate` loads that read surface too, but not this fragment: it writes no
reply, resolves no thread, and submits no review.

### Reply to a thread

Use the helper's review-thread reply operation. It stamps the marker
`<!-- effective-flow-iterate -->` onto the reply body from its own marker table, idempotently, so
never write that marker by hand (see idempotency). This matters beyond tidiness: the marker is what a
later `effective-flow iterate` run reads to recognize a thread it has already answered, so an unstamped
reply leaves that thread looking unaddressed and it is classified, implemented, and replied to a
second time.

In hidden mode (`visibility: hidden`), pass that value: nothing is stamped, and
`effective-flow iterate`'s processed-thread ledger records the answered thread instead.

On a failure with `mutationMayHaveSucceeded: true`, read `shared/pr-write-recovery.md` before any
repeat: a repeated reply always requires a re-read of the thread first.

### Resolve a thread

Use the helper's review-thread resolve operation. On `UNSUPPORTED_CAPABILITY`, keep the reply,
leave the thread unresolved, and note that manual resolution is needed; do not improvise. Where the
reply is unsupported as well, write nothing into the thread, leave it unresolved, and report reply
and resolution as manual; a gate-delegated run carries that in its return, not in a summary comment.

### Submit a review with inline comments

The outbound direction. Use the helper's review-create operation (`review-create`, capability key
`reviewCreate`): **one** review submission per run, carrying a review body plus an optional array of
inline comments anchored to `file:line`. The body is mandatory, the comment array is not, so a
body-only submission is valid. Never approve and never request changes – the submission carries
comments only.

The helper stamps the marker `<!-- effective-flow-pr-review -->` onto the review body and every
comment body from its own marker table, idempotently. Never write that marker by hand: idempotency
and the `effective-flow iterate` separation are exact string matches, so a hand-written variant silently
defeats both.

On `UNSUPPORTED_CAPABILITY` – every `tea`-backed forge refuses review submission (`review-create`)
and serves `review-thread-reply` and `review-thread-resolve` only where its API description
declares both routes, never one alone (Gitea declares both, Forgejo today neither) – fall
back to exactly one structured PR comment carrying the `file:line`
references in its text, and report the reduced fidelity; do not improvise a provider request. Build
that fallback comment with the helper's `pr-review-comment-build` operation, **not** with
`pr-comment-build`: the latter stamps `<!-- effective-flow-iterate -->`, the marker
`effective-flow iterate` reads as its own already-processed work.

On a failure of the submission or of that fallback comment with `mutationMayHaveSucceeded: true`,
read `shared/pr-write-recovery.md` before any repeat.

## Security disclosure gate

Security findings are never published to an issue tracker automatically. An issue for an unfixed
vulnerability describes it with file, line, problem, and a ready-made reproduction prompt, is
visible to everyone with read access, and is propagated through notifications, mail, feeds, and
mirrors — deleting it later does not undo the disclosure.

This fragment owns the classification, the local-first persistence, and the publication offer. The
cross-publisher contract lives in "Issue-tracker forge mechanics"; the artifact
lifecycle stays with the calling workflow.

### Classification

Classify every `admitted` finding after confidence, scope, design-decision, deduplication, and
durable-work admission. Disclosure never admits work and never reclassifies a non-admitted
observation:

- `local-only` for every security-relevant finding, `publishable` for every other finding.
- Use the `Security relevance` value reported by the reviewer as a signal and check it against the
  finding's own area, problem, and recommendation. You may **escalate** a finding the reviewer
  marked `internal` or `none`; you may **never** de-escalate one marked `external`.
- Mark each `local-only` finding as `external` (reachable through untrusted input, a network
  boundary, or an auth boundary) or `internal`.
- A missing, unknown, or uncertain value classifies as `local-only`. In doubt, hold it back.
- Classify technical findings from a validator stream too; they never pass through a reviewer.
- Classification decides only **where** a finding is recorded. It never removes a finding, changes
  its severity, or alters the active finding scope.

The classification is a judgment, not a taxonomy: it rests on the reviewer signal plus the finding
text. The conservative default is the safeguard, at the price of occasionally withholding a
harmless finding.

### Capture drafts

For `effective-flow capture`, apply conservative and escalate-only classification (`local-only` means
`flagged`) and "Silence in public artifacts". Local dedup, Local-first persistence, the
Publication offer `ask`, and Pre-commit use do not apply: the session retains the source and a
skipped flagged draft is repeated in full in chat. The separate per-draft disclosure confirmation
for both creating an issue and commenting lives in `capture.md`.

### Local dedup

A withheld finding was never published, so remote dedup cannot see it and a re-run would mint a
new ID for the same problem. Before the calling workflow reserves IDs, compare each `local-only`
finding's normalized `Signature` against the finding blocks of the existing reports below
`<RUNTIME_STATE_ROOT>/.effective-flow/review/`. An exact match reserves no new ID and is not
written again; report it as already recorded, naming the existing report file and its finding ID.
Existing reports are read only here — this step never rewrites them, and each run writes its own
report file.

### Local-first persistence

After admission and reservation and before any tracker mutation, persist the `local-only`
findings, so a
declined offer, a CLI failure, or an interrupted session cannot lose them:

1. **Write the report.** Use the calling workflow's report path and guard. Take the file name
   from `node <skill-root>/scripts/effective-flow-mechanics.mjs name-allocate` with exactly one
   JSON object on standard input — `cwd` the absolute `RUNTIME_STATE_ROOT`, `dir` the report
   directory relative to it, `family` `review-report-security` — and write to `data.path` of
   `allocated`. A nonzero exit, an unparsable envelope or `ok: false` stops the run, naming the
   error code; never compose the name by hand. The `review-report-` prefix keeps the apply routing
   and the design-decision globbing intact. The report uses `language.workflow`
   even when the run's remote artifacts use `language.forge`; each artifact stays complete in its
   own language.
2. **Report fields.** Every finding block carries its `Security` field with the exposure value, and
   a report holding at least one security finding carries the disclosure banner directly below the
   header fields — for example
   `> **Security notice:** This report contains unpublished security findings. Do not paste it into public issues, pull requests, or chats.`
   or the German
   `> **Sicherheitshinweis:** Dieser Bericht enthält unveröffentlichte Sicherheitsbefunde. Nicht in öffentliche Issues, Pull Requests oder Chats einfügen.`
   The exposure values `external`, `internal`, and `none` are machine tokens and stay unlocalized.
3. **If the report cannot be written**, publish the `publishable` findings as usual, publish
   nothing from the withheld set, and output the withheld findings in the chat with an explicit
   warning that they were **not** persisted, the blocked path, the pointer to `effective-flow setup`,
   and the instruction to re-run after the repair. Do not offer publication in this state.

### Publication offer

Only when at least one `local-only` finding remains, present the withheld findings by ID,
severity, and short title, then ask. Keeping them local is the default: an unanswered, skipped, or
non-interactive run publishes nothing from the withheld set. The offer is per run and is not
remembered — a stored decision would silently suppress a finding that later grows more severe.

If at least one local-only finding remains after the security classification: Ask the user: **Publish the withheld security findings as issues as well? They are already saved locally. A public tracker entry describes an unfixed vulnerability with file, line, and reproduction prompt, is visible to everyone with read access, and is propagated through notifications, mail, feeds, and mirrors, so deleting the issue later does not undo the disclosure.**
- Keep local -- Default — the findings stay solely in the local report; no issue is created for them
- Publish as issues -- Each withheld finding is additionally created as a direct issue, with the disclosure accepted

On `Keep local`, publish only the `publishable` findings. On `Publish as issues`, treat the
withheld findings as publishable for this run and create each as an admitted direct finding issue;
create no epic or container. Afterwards append to each affected finding
block of the just-written report a publication note as its last entry, in the preserved report
language and analogous to the review-report backlinks; guard the report path again immediately
before that write. The note is machine-recognizable so the local apply route can skip an
already-published finding:

- English: `🔓 Published as #<issue number> on YYYY-MM-DD`
- German: `🔓 Veröffentlicht als #<issue number> am YYYY-MM-DD`

Until that publication note is persisted, the required local security report is the sole executable
representation. After explicit publication the direct remote finding is the executable source and
the note makes local `apply` skip its copy. The safety report remains local, but the two
representations are never simultaneously active implementation sources.

### Pre-commit use

Under an Automation caller's scored decision mode, an implementing workflow also applies
"Classification", "Local dedup" and "Local-first persistence" to its admitted residual findings
before its handback commit, as `scored-decisions` defines. That use never reaches the publication
offer: its fixed answer keeps every withheld finding local.

### Silence in public artifacts

Every public issue body contains no count, title, signature, ID, or other reference to a
finding that stayed local. A public "N security findings withheld" line is itself an exploitable
signal. The withheld count belongs solely in the local report and the chat summary.

### Boundary

The gate covers the publication of review findings. It does not sanitize branch names, commit
subjects, or pull request bodies of a later fix — that disclosure decision belongs to the
delivering workflow and its user.

**Load on demand:** Read `shared/durable-follow-up-gate.md`, when a PR-review finding is about to be admitted for publication or closed as non-admitted.

The loaded "PR review comment integration" owns PR resolution, the fresh thread and comment reads,
the review submission with its marker and its provider fallbacks, the summary comment, the
`language.forge` rule, and the "No AI attribution" rule — and through it the host detection, CLI
probing, envelope, dry-run, redaction, and error contract eagerly included from
`remote-helper-contract.md`. The loaded "Security disclosure gate" owns the security
classification, the local-first persistence, and the per-run publication offer. None of that is
restated here. Pull requests stay on the forge behind `origin` regardless of `tracker.mode`.

### Inputs

The caller supplies a **resolved pull request** (number, head ref, base ref, URL, state), its **run
state** — gated or non-interactive delegation, which a relayed run passes as non-interactive; the sole exception is a validated interactive build relay — and
exactly one of these three **input states**:

- **`finding-set`** — the caller's residual findings: what survived its own correction rounds, not
  its full finding history. Publish the survivors of the handoff and the gates below.
- **`reviewed-empty`** — the caller reviewed and nothing survived. Publish nothing and do **not**
  fall back to a fresh review; an empty result is a result, not a missing input.
- **`no-review-capability`** — the caller has no reviewer phase that could produce such a set. This
  fragment reviews the pull request itself and then publishes.

Resolve the state from the caller's declaration, not from the size of the set it handed over: an
**empty** set from a review that did run is `reviewed-empty`, while a declaration that the workflow
supplies **no complete finding set** is `no-review-capability`. `effective-flow fix` and `effective-flow docs`
make that declaration deliberately — `fix` routes only `effective-flow-generic-product-reviewer` for
degraded buckets, so its specialist buckets carry no reviewer findings, and `docs` has no review
phase at all. The three state names are stable identifiers and are never translated.

A merged or closed pull request, or one belonging to another repository, is reported read-only; no
comment is written.

**Hidden mode (`visibility: hidden`) publishes nothing onto the pull request.** Without the marker,
the idempotency check below cannot recognize this fragment's own earlier findings, so every rerun
would post them again. The automatic trigger is already off, because hidden mode forces
`delivery.prReview: off`. On the explicit entry point, report the findings in chat instead and state
that hidden mode withheld the publication.

### Rooted ref reads

Resolve all reviewed content from explicit refs, run from `RUNTIME_STATE_ROOT` — the verified main
checkout of the execution-location receipt — and never from `EXECUTION_ROOT` and never from a
working tree:

- `git diff <base>...<head>` for the change set, `--name-only` for the file list;
- `git show <head>:<path>` for file content.

By the time the automatic trigger fires, the delivery contract has already **withdrawn an Effective
Flow-owned worktree** in its step 4, so `EXECUTION_ROOT` may no longer exist at all, and its step 6
**restores the checkout** to the base branch, so working-tree content would be base-branch content.
The retained delivery branch stays in the main checkout, so `RUNTIME_STATE_ROOT` resolves both refs.
If a ref does not resolve there, report that and publish nothing rather than reading a different
tree.

### Reviewing the pull request (`no-review-capability` only)

This is the only input state in which this fragment starts reviewers. Both callers that reach it
already carry the project-routing contract: partition the pull request's changed files with that
ordered routing table and start, in parallel, the reviewer the table assigns to each non-empty
bucket, with the file content resolved through the rooted `git show` reads above. The resulting
findings then enter the same pipeline as a `finding-set` — same handoff, same gates, same
publication — and the scope rule below applies to them too.

### Order of operations

Regardless of entry point, run exactly this order and publish nothing before it completes:

1. **Finding scope.** Apply `effective-flow review`'s active finding scope — critical and important by
   default — to the incoming set. This binds every entry point: `effective-flow build`,
   `effective-flow refactor`, and `effective-flow maintain` deliberately collect **all** severities including
   notes for their internal correction rounds, and that deeper set must not reach a public pull
   request unmodified. Mention the notes this filter removes in the run summary, never on the pull
   request.
2. **Judgment handoff** to `effective-delivery`.
3. **Design-decision filter** — a finding covered by a documented design decision is not published.
   Which side runs it depends on the caller, so the caller declares it: `effective-flow review` filters
   centrally in its Phase 3 and hands over an already-filtered set. `effective-flow build`,
   `effective-flow refactor`, and `effective-flow maintain` run **no** such filter in their review phases, so
   for their sets this fragment performs the filter itself before publishing — search the ADR
   directories, the plan directory, and the repository convention files for documented decisions and
   drop every finding one of them covers, recording the source reference in the run summary. Do not
   assume `effective-flow review` Phase 3 is loaded here; at the automatic call sites it is not.
4. **Durable-work admission.** First triage possible current-scope or credible high-risk paths, then
   group by root-cause signature, apply bounded deduplication, and run the loaded “Durable
   derived-work gate” before disclosure or publication. `valid_in_scope` remains part of the active
   PR. A `valid_out_of_scope` item creates a publication candidate only when `admitted`; `closed`
   terminates, and unresolved `uncertain` blocks/escalates without an artifact.
5. **Security classification and the loaded “Security disclosure gate”.**
6. **Publication.**

### Judgment handoff to effective-delivery

`effective-delivery` is the declared domain owner for PR-level review-item judgment. Pack each
finding as a Mode C item with its stable ID, its location, and surrounding-code evidence resolved
from the refs above. Supply the caller constraints: Effective Flow owns authority, approval,
publication, and delivery; the analysis performs no discovery, implementation, Git, CI, or forge
action and may only classify the supplied context.

Consume the returned `pr-review-handoff/v1` object and require exactly one returned item per
supplied ID. Before switching on a returned classification, run the loaded gate's preliminary
current-scope/high-risk triage across the complete returned set. Keep possible `current-scope`
items in the active PR. A credible qualifying `needs_evidence` path becomes `uncertain`: perform
exactly one bounded read-only question/check with an explicit completion criterion, then resolve it
or block/escalate; never publish or export it unresolved. A non-credible `needs_evidence` item is
`closed` without durable work. Then map the remaining classifications:

- `valid_in_scope` + `caller_fix` → earns a comment on this pull request.
- `valid_out_of_scope` → gate it; publish nothing unless it is `admitted`, and never widen the PR.
- `unsupported` → a rejected false positive; record the returned rationale and publish nothing.
- `question_or_information` → reported to the user, never posted as a defect.
- `needs_evidence` → only the triage outcome above applies; do not start a second evidence round.

**Acceptance-lens findings** exist only on the explicit `effective-flow review <PR>` entry point, where
its Phase 3 hands them over from stream 2d; the automatic trigger never produces them. They go
through this handoff like every finding, under the Mode C mapping and evidence packing of the loaded
"Acceptance lens (stream 2d)".

**These five are `effective-delivery`'s judgment vocabulary, and no workflow returns them as an
outcome.** They sit **behind** the outcome vocabularies of the workflows that consume this handoff
– `unsupported` is where `effective-flow iterate`'s `skipped` is produced, for one – so a caller that
consumes a per-item outcome from a delegated run reads that run's own closed vocabulary instead,
never these values. Keeping the two apart is what stops a third set from being mistaken for the
agreed one.

**The "exactly one returned item per supplied ID" requirement above is a sibling of the same
requirement on a workflow handoff, not the same contract.** This one binds a skill's analysis handoff,
where the caller holds both ends within a single run. The one on the `effective-flow merge-gate` →
`effective-flow iterate` channel binds a workflow handoff whose key set the caller pre-commits before
delegating, and whose receiver counts an outcome only for a key it recorded; that contract lives in
those two tools and is not restated here.

If `effective-delivery` is unavailable (not installed, `skills.enabled: false`, excluded), publish
the findings that survive the remaining steps and disclose that the PR-level judgment was
unavailable. Never invent the missing classification.

### Security binding

Step 5 runs the loaded “Security disclosure gate” on every admitted finding still standing. A finding set
that arrives **without a recorded security classification** is classified there before anything is
published: `build`, `refactor`, and `maintain` hand over residual findings that never passed through
that classification, and an unclassified finding is never treated as publishable. A finding that
already carries a recorded class from the caller's own aggregation keeps it and is not re-derived.

A `local-only` finding reaches a pull request only after the gate's explicit per-run confirmation,
and **no configuration key changes that** — `delivery.prReview` included. Withheld findings stay in
the local security report, and nothing published here carries a count, title, signature, or ID of a
withheld finding.

### Publication

The loaded "Submit a review with inline comments" performs the submission; this fragment decides its
content. The helper's payload builder stamps the marker — never hand-write it.

The idempotency key below is the canonical finding-issue `Signature` form, which lives in
`issue-tracker-forge.md`. Pull-request work never evaluates the tracker target, so that fragment is
not reached through a target-gated include here and is loaded through this pointer instead:

**Load on demand:** Read `shared/issue-tracker-forge.md`, when a finding is about to be published onto a pull request and its `Signature` idempotency key must be built or parsed.

- Each inline comment is anchored to the finding's `file:line` **inside the diff**.
- A finding on a line **outside the diff** cannot be anchored onto a wrong line. It does not go into
  the review body either: the idempotency check below reads the review threads and the pull-request
  comments and nothing else, so a finding parked in a review body would be invisible to it and
  republished on every rerun. The ground is that **scope**, not a missing capability — the review
  body is readable, through the plumbing's review read — and the conclusion is unchanged: widening
  the check to a third surface buys nothing that publishing on a surface it already reads does not. Publish those findings as one additional marked pull-request comment instead, built through
  the loaded `pr-review-comment-build` operation, under a clearly labelled section. An
  acceptance-lens finding without a code location goes there too, its `file`
  (`<source>#criterion-<key8>` or `adr#<key8>`) taking the place of `path:line` in its
  `Signature`. The review body stays human-facing prose and carries no idempotency key; on the
  explicit entry point it carries the acceptance summary when stream 2d ran. On a failure of that
  comment with `mutationMayHaveSucceeded: true`, read `shared/pr-write-recovery.md` before any
  repeat.
- **Every published finding, inline or outside the diff, carries its key.** Below the stamped
  marker, its body holds the finding's stable ID, its severity, its problem and recommendation
  prose, and — as its last line — the idempotency key in the canonical finding-issue form of
  `issue-tracker-forge.md`:
  `- **Signature**: <path:line> · <Area> · <short summary of the problem>`. A finding published
  without that line cannot be recognized next run and is posted a second time.
- **Empty result:** on the explicit `effective-flow review <PR>` entry point, publish one short summary
  anyway so the reviewed state is visible; on the automatic trigger, publish nothing and report the
  clean result in chat instead. A submission with no inline comment at all — also the case when every
  survivor lies outside the diff — stays a review submission with an empty comment array; the loaded
  plumbing requires a review body and accepts the comment array as optional, so no separate
  publication path is needed for it.
- **Published-finding count:** for the resolved pull request, report to the caller how many
  findings this run published on it: the findings of every write that succeeded or that
  `pr-write-recovery` counts as posted, the inline review and the outside-diff comment counted
  separately, while a failed or unconfirmed write adds none. It counts findings only, so it is 0
  whenever no finding was published, for example after the summary-only empty result,
  `reviewed-empty`, hidden mode, or an automatic trigger that is `off`, declined or could not be
  asked. It never counts a withheld finding or one whose normalized signature already appears under
  this fragment's marker.

### Idempotency

Read **fresh before every write**, and read both surfaces this fragment publishes to: the inline
review threads and the ordinary pull-request comments. Together they cover every published finding,
because outside-diff findings are published as a marked pull-request comment rather than in the
review body — this check reads those two surfaces only, so a finding in a review body would silently
escape it.

Parse the `Signature` lines of the marked results with the helper's `signature-parse` operation and
compare the normalized values it returns; never hand-roll the normalization. A finding whose
normalized signature already appears under this fragment's marker is not published again. No new
persistence is introduced — the pull request itself is the state.

Take a `pr-reviews-read` immediately before `review-create` as that write's recovery baseline. It
serves only `shared/pr-write-recovery.md` and is no part of signature de-duplication.

### Automatic trigger after delivery

Governed by the configuration key `delivery.prReview` with the values `ask` (default), `always`, and
`off`:

- `always` — publish after PR creation without asking, in every run state.
- Under an Automation caller's scored decision mode (`scored-decisions`, row S-PRR), the trigger
  is off for that run whatever the value, `always` included; report it as off by the caller.
- `off` — no automatic publication. This disables the automatic trigger only; an explicit
  `effective-flow review <PR>` invocation is never affected.
- `ask` — resolved by the run state:
  - **gated** — ask exactly once with the question below.
  - **interactive build relay** — only `build-run-contract` with originating mode `interactive`, a validated outstanding question and trusted same-agent reply. Relay the exact question below; consent publishes once through the existing gates and fresh idempotency reads, refusal publishes nothing. A pause retains the same build-run identity and no lock.
  - **non-interactive delegation** — the state any higher-level orchestrator creates when it
    delegates a workflow non-interactively; merge-gate `relayed` stays in this state, and the authoritative list of those orchestrators is the
    one in the documentation-sync contract. Publish nothing and report that the question could not be posed, naming
    `delivery.prReview: always` as the setting that would authorize publication in such a run. This
    follows the loaded gate, where an unanswered, skipped, or non-interactive run publishes nothing.

If a delivery created or reused a pull request, `delivery.prReview` is `ask` or unset, and the run is gated or a validated interactive build relay: Ask the user: **Publish this run's review findings as comments on the pull request?**
- Yes -- Submit the surviving findings as inline comments plus a summary on the pull request
- No -- Leave the pull request without comments; the findings stay in this run's report

Run nothing when the push or the PR creation failed — there is nothing to comment on. When
`effective-flow pr` reused an existing pull request rather than creating one, the trigger still runs; the
fresh read above decides what is genuinely new.
