# Tool reference: Understand what needs doing

This group covers analysis and planning – **before** any code is written. The tools either
read only or keep their writes within the designated planning surfaces
(`.effective-flow/investigation/`, `<concept.dir>/`, `<plan.dir>/`, issue comments and labels,
approved native sub-issues, or `backlog-audit`'s goal epic); none changes source code, tests, or
configuration. The writes beyond those surfaces are `foundation`'s founding files of a new project,
the system state in `<system.dir>/` and the ADRs in the project's ADR directory, and `plan`'s
optional
[publication as a draft pull request](#publishing-the-plan-as-a-draft-pull-request), which commits
the plan file alone onto a new branch from a temporary worktree and never touches your checkout. A
published plan's status is then [mirrored on its issue](./remote-tracker.md#mirrored-plan-status).

`<plan.dir>` is the `plan.dir` value and `<concept.dir>` the `concept.dir` value from the
Effective Flow project-setup ADR (defaults `docs/plan` and `docs/concept`; see
[block `plan`](configuration.md#block-plan) and [block `concept`](configuration.md#block-concept)).
`<system.dir>` is the `system.dir` value (default `docs/system`; see
[block `system`](configuration.md#block-system)) and holds the [system state](#system-state).

## `/effective-flow concept`

**Purpose:** Creates the concept for a **new application or program** – one step before an
implementation plan. The result is complete but deliberately shallow: problem, target users, the
central use cases, what the first version contains, what is explicitly excluded, and a coarse
technical direction. No work breakdown, no code, no plan file.

**When to use:** When it is not yet settled _what_ should be built at all. For a change to an
existing application, start with `/effective-flow plan` instead. The tool works in an empty
repository; existing code is read as context when it is there.

**Typical call:** `/effective-flow concept A scheduling app for volunteer fire brigades`

**Input/output:** Input is the product idea in free text. Output is
`<concept.dir>/YYYY-MM-DD-<slug>.md` with the status line `**Concept status:** Draft` (German:
`**Konzeptstatus:** Entwurf`), the sections problem, target users and use cases, solution sketch,
scope with non-goals, technical direction, risks, plus the still-empty roadmap, concept review and
open-points sections. A concept uses `language.workflow` throughout; an existing concept keeps its
recognizable language.

**Deep concept review:** Once you are satisfied with the concept, the deep review elaborates it:
it clarifies decision-requiring points one by one, deepens the sections, marks durable decisions as
ADR candidates, and records the first planning steps as ordered work packages – each with a
ready-to-paste `/effective-flow plan` call. Each package carries one exact dependency line (`none`
or the numbers of the packages it depends on), and the review checks the whole roadmap before it sets the status to
`**Concept status:** Elaborated`; a problem it cannot fix stays an open point. A plan started from
such a handoff carries a `**Concept package:** <concept name>#<N>` header line that links it back
to its package. Older concepts in another form stay valid. `concept` offers this review right at the end of its run; you can
also catch it up later with `/effective-flow review <concept file>`. Each solution option the review
offers for a decision carries a [fit score](glossary.md#fit-score) for your context, shown as
`n/10 – <reason>`, while "Decide later" stays unscored; the scores appear only in the dialog and
are never written into the concept.

**Second entry points:** When the concept gives the same business rules or data a second entry point
(or adds a runtime component that shares them), its technical direction names the new entry
point's or component's runtime, call path and owning component, each marked decided or open; only
what you or the repository settle counts as decided. If the review finds one of them unstated or
marked decided without a source, one option in its dialog is "Record as open": it writes "open"
(in a German concept "offen") into the technical direction plus a matching entry in the risks and
open questions, and blocks nothing. The wording of the concept text is checked with the
`effective-writing` skill when it is available; only fixes about who acts, who decides or where
data lives that the concept or the repository (verified context) already answers are applied
without asking.

**Intent approval:** A concept leads with a short `## Approval view` (German `## Freigabeansicht`)
of at most 40 lines: the user outcome, first version and non-goals, decisions, risks and expected
checks. At the end of an interactive `concept` run, and of `review <concept file>`, you can approve
exactly that view, whatever the concept status. The approval is separate from `Elaborated` and from
the review result, is never written into the concept and is shown as the
`Intent approval: <state> (<source>, <digest prefix>)` line. It is a receipt on your machine only,
bound to the local repository, so it works without a remote; there is no pull-request confirmation
for a concept, and another machine sees it as `absent`. A changed view needs a new approval, and an
older concept without the section cannot be approved until the deep review adds it. Details:
[Intent approval](#intent-approval) for plans and
[Human intent approval](../adr/human-intent-approval.md).

**Approval for an unattended run:** when the concept is `Elaborated`, with no open points and
well-formed work packages, the question has a third answer, **Approve for an unattended run**. It
also approves the whole concept file for a [concept run](tools-automation.md#concept-runs), which
plans and implements every package without asking you and publishes code no person has read as a
draft pull request. It starts nothing: run `/effective-flow autopilot <concept-file>` yourself, on
T3 Code, in Claude Code or in Codex. Any change to the file afterwards makes this approval stale.

**Interplay:** concept → deep concept review → `/effective-flow plan` per work package →
`/effective-flow build`. The concept workflows never write a plan file themselves; the handoff is
the ready-to-paste call in the roadmap. For a new project, `/effective-flow foundation` comes
between the approved concept and the first plan.

## `/effective-flow foundation`

**Purpose:** Turns an elaborated, approved concept into the founding documents of a **genuinely new
project** and its first plan.

**When to use:** After `setup` recorded the repository as a new project (see
[Setup](tools-setup.md#new-project-or-existing-product)) and the concept is `Elaborated` with a
current intent approval. An existing product is not founded this way; it moves to the new structure
through [`flow-upgrade`](flow-upgrade.md).

**Typical call:** `/effective-flow foundation docs/concept/2026-12-08-volunteer-scheduling.md`.
Without an argument the tool lists the elaborated concepts and asks.

**Admission:** The configuration must carry setup's new-project row
`structure.initialization | greenfield`; without it the tool stops with `not-a-new-project` and
points to `setup` for a new project or `flow-upgrade` for an existing product. The
concept must carry `Elaborated` and its approval must verify as `approved`. A draft or unclear
status sends you to `/effective-flow review <concept file>`; a stale or absent approval asks you to
approve the current view there; a missing concept points to `/effective-flow concept`; anything
else stops with its reason.

The ADR directory is the directory of the project-setup ADR and must be a dedicated one: if it is
the repository root, contains the concept, plan or system directory, or lies inside the plan or
system directory, the tool writes no ADR.

**Output:** In `<system.dir>` (default `docs/system`) the system entry `index.md`, the glossary and
the architecture overview; one concise ADR per ADR candidate of the concept in the project's ADR
directory; and one first plan in `<plan.dir>` for the smallest end-to-end usable slice. The plan
carries `**Source:** effective-flow foundation`, links the concept, and states its proposed
requirements as `add` requirement deltas; no capability spec file is written, so the current spec
stays empty until that plan is delivered. The entry's `## State` section marks the project as
pre-implementation and names the first plan; delivering the plan removes it.

**Safety:** A drafting worker prepares every file first; the tool checks that the drafts stay inside
the concept's approval view, shows the file list (and any full text you ask for) and writes once
after your confirmation. Existing files are never overwritten: an identical file is kept, a
differing one stops the run with the list. A retry finds the first plan again by its concept link
and only completes missing founding files, never a second plan. A run that cannot ask stops before
writing. In hidden mode every file stays under `.effective-flow/`.

**Interplay:** setup (new project) → concept → deep concept review and approval → foundation →
`/effective-flow review <first plan>` (offers the plan approval) → `/effective-flow build <first plan>`.

## `/effective-flow investigate`

**Purpose:** Encapsulates a pure diagnostic phase for defects and surprising behavior. Clarifies
_why_ something behaves the way it does or where the root cause lies, and produces a diagnostic report
– without changing a single line of code. Unlike `plan` and `fix`, `investigate` may legitimately end
with "no defect, intended behavior" or "product decision required".

**When to use:** When it's unclear whether there's even a defect, or when the cause of
a symptom must first be understood before deciding which implementation workflow
fits.

**Typical call:** `/effective-flow investigate <symptom description>`

**Input/output:** Input is the description of the observed behavior. Output is
`.effective-flow/investigation/investigation-YYYY-MM-DD-<slug>.md` with symptom, reproduction,
root-cause hypotheses including confidence and discarded hypotheses. Those points are the report's
output contract; how deep the diagnosis behind them goes follows the authoritative guidance of the
central `effective-delivery` skill, which governs how the run reasons — over competing hypotheses,
a discriminating reproduction, epistemic labels, outcome classes and an intervention level —
before it fills the report's fields. Effective Flow retains the report path, the transient wisdom
file, the routing, and the scope of the run; without the skill a deliberately minimal baseline
applies. The diagnosis report is the requested primary artifact; it contains an executable
follow-up only when the derived recommendation is admitted by the durable-work gate. Investigation
reports are always local: they are never committed and never tracked as an issue, on no tracker
target. Their prose follows `language.workflow`; the internal runtime/wisdom schema remains
language-stable.

Before the report is finalized, one independent read-only reviewer in a fresh context tries to
refute the draft diagnosis. The report records the outcome in its section "Independent challenge"
(German: "Unabhängige Gegenprüfung"); a refuted or skipped challenge downgrades the result to
`unclear` with the follow-up "further investigation needed".

**Interplay:** An admitted recommendation routes to `/effective-flow fix` (defect with a clear cause),
`/effective-flow refactor` (structural problem without behavior change), `/effective-flow build` (missing
functionality or intentional behavior change), or `/effective-flow docs` (pure
documentation gap) – including a copy-paste-ready follow-up call that references the report path.
Current-scope refers back to the already authorized source; closed emits no invocation; unresolved
credible risk gets one bounded evidence/containment check and otherwise stops.

## `/effective-flow plan`

**Purpose:** Creates an implementable, validated implementation plan in `<plan.dir>/`, without
generating code or changing existing implementation files. Plans live only in files: a single issue
reference is always planned as one local plan file with `**Issue:** #<N>` in its header, and an
existing open plan for that issue, in the working tree, on the base branch or in an open plan pull
request, is reused instead of creating a second one. A single reference of a
configured external tracker is read once, read-only, and planned the same way, with
`**External issue:** <id>` in the header instead. Several issue
references in one call stop with the reason `several-issue-references`; plan each issue in its own
call. In hidden mode, one forge issue reference writes the local plan read-only under the hidden
plan directory. The local path clarifies open questions interactively with the user until a solid basis
exists, and recommends the appropriate implementation workflow (feature, bugfix, refactoring, or
documentation).

**When to use:** Before a larger change is implemented while the requirement, its
acceptance criteria, or architecture decisions are not yet settled.

**Typical calls:**

```text
/effective-flow plan Add an export function to the dashboard
/effective-flow plan #123
/effective-flow plan https://github.com/acme/product/issues/123
```

The first call starts local planning. The other two plan issue #123 as a local file without
asking where to plan; `plan` itself never changes tracker state or labels. Natural-language
requirements remain local planning input. A bare four-digit value such as `1234` retains precedence as a legacy
plan reference; use `#1234` or an issue URL for a four-digit issue.

**Input/output:** Natural-language input produces
`<plan.dir>/YYYY-MM-DD-<slug>.md` with a status line (`**Planungsstatus:** Nicht umgesetzt` or
`**Plan status:** Not implemented`), recommended workflow, architecture decisions,
affected files, acceptance criteria, validation plan, and its own
plan review section. For documentation plans, the header adds `**Doc category:**` and
`**Target path:**` per the doc category convention. A plan that targets an integration branch instead of the default base adds the optional
`**Base branch:**` header. A new plan uses `language.workflow`
throughout—header fields, sections, plan review, open points, and status marker are all German or
all English. A known failure the implementing run must not repair goes under the validation plan as
one exact line, `Expected failure: <test file path> › <title path>` (German `Erwarteter
Fehlschlag:`); `build` counts it only after you approve it. An existing plan retains its recognizable language when edited or completed.
New local plans also retain a compact Outcome checkpoint for
[continuation toward the original outcome](tool-flow.md#continuing-toward-the-original-outcome);
legacy sources remain usable without a bulk migration.

**Review and decision round:** Gap analysis, validation, and the internal plan review always run.
Gaps that can be resolved directly are incorporated without asking. Points that need your decision
are collected in the plan's open-points section, marked `Pending batch:` in an English plan or
`Offen bis zur Sammelrunde:` in a German one, and asked together in one round after the internal
review. The round uses the same decision format as the deep review: options with
[fit scores](glossary.md#fit-score) plus "Decide later". If the host limits questions per call,
consecutive calls without analysis in between still count as one round.

After your answers, the plan is re-checked only as far as needed. If nothing relevant changed, there
is no new review. If an answer changed an unrelated section, a point could not be confirmed as
resolved, or an answer changed an assumption, acceptance criterion, or decision, the changed
sections are reviewed again. If an answer touched a section on a consequential boundary (a fixed
list covering security, secrets, personal data, persistence, destructive operations, money, public
API, dependencies, and CI/release), the whole plan gets another internal review. New decisions from
that re-review become open points without another round; only a new critical finding triggers a
second round. Unanswered points and "Decide later" stay open points with a re-entry note; unresolved
implementation prerequisites remain there. In a local plan, an explicitly deferred decision for after
implementation or a live test instead goes into the matching assumptions section with a re-entry
note, provided implementation and acceptance criteria are already determinate. An
undecided critical point stays a blocking open point: the plan is still written, but marked
`Revision required`, and the deep review is not offered. Unattended runs ask nothing: every
collected point becomes a blocking open point.

**New required dependencies:** When the plan's approach makes a tool, runtime or service newly
required to run an existing check, build, test or documented workflow, the plan gains an optional
`### New required dependencies` subsection (German `### Neue Pflichtabhängigkeiten`) that records the
affected check, what the dependency enables, the dependency-free alternative and your decision. You
decide in the decision round; a dependency left undecided stays a blocking open point. Unattended runs
ask nothing and choose only dependency-free alternatives; when none exists, they stop with a blocking
open point. The deep review reports a missing subsection or an undecided dependency.

**Post-merge criteria:** An acceptance criterion that can only be verified after the merge starts
with `Post-merge (<verifier>):` (German `Nach dem Merge (<Prüfer>):`). `build`, `fix` and
`refactor` do not count it towards their completion condition and list it as pending; `merge-gate`
lists it in its report after the merge.

**Standard workflow fit:** When a requirement adopts a tool or service that prescribes its own
workflow, or replaces an established one, the plan gains an optional `### Standard workflow fit`
subsection (German `### Standard-Workflow-Abgleich`) that checks each acceptance criterion against
that documented workflow, cites a source for every coverage claim, and names the smallest change
for each gap. An optional addition that would materially expand the scope is offered to you in the
decision round and defaults to staying outside the required scope; if you leave it undecided, or
the run is unattended, it is recorded as excluded with a re-entry note under that subsection and
never becomes an open point. Plans without such a tool carry no subsection. The deep review reports
a missing subsection or an unsourced coverage claim.

**Interplay:** A finished local plan is implemented later with `/effective-flow apply <plan file>`,
which reads the plan's own `**Recommended workflow:**` field and routes to the matching
implementation tool, so the routing decision is made once, at invocation time. If the final
`plan-lint` count of open points is positive or the review result is `Revision required`, the plan
needs clarification and `plan` offers neither `apply` nor draft publication, even if you declined
the deep review. Optionally, `plan` offers a deeper interactive plan review after the decision
round, and an explicit request
for a full re-review or the deep review is always honored. A skipped review can be caught up later
via `/effective-flow review <plan file>`. That review gives
each option of a decision it asks about a [fit score](glossary.md#fit-score) from 1 to 10 for
your context, shown as `n/10 – <reason>`, instead of marking one option as recommended; "Decide
later" stays unscored, and the scores stay in the dialog and are never written into the plan.

**Revising an existing plan:** `/effective-flow plan <plan-file>` on a plan file it already
wrote does not start a new dated file — it revises that file in place. The plan keeps a single
review-result line, which each review pass updates in place; earlier passes stay readable as dated
history subsections without a result line. On an implemented or
archived plan, `plan` asks once whether to revise it in place (which moves an archived file back
to `<plan.dir>/` and resets its status), start a new plan instead, or abort. If the revision
would change the `**Recommended workflow:**` value, `plan` reports the new classification and asks
for explicit confirmation before rewriting the field — never a silent flip, since `apply` routes on it.

### Intent approval

A plan leads with a short `## Approval view` (German `## Freigabeansicht`) of at most 40 lines: the
intent, the affected requirement IDs when the plan has any, non-goals, decisions and risks, plus one
glossary change line per domain term the plan introduces or renames when the project has a
[system-state glossary](#system-state). At the end of an interactive
`plan` or `review <plan>` run you can approve exactly that view. Both offer it only once the plan has no open
points and no `Revision required` result. The approval is separate from the
agent review result, is never written into the plan, and is shown as one line,
`Intent approval: <state> (<source>, <digest prefix>)`, with the state `approved`, `absent`,
`stale`, `invalid` or `blocked`. A view over its budget cannot be offered
(`approval-view-over-budget`); narrow or split the plan. Formatting-only changes and edits outside
the view keep the approval; a changed view needs a new one.

Before agent review and beside the human approval view, an advisory reports overlapping
requirement IDs and capabilities from the delivery target and verifiable open plan pull requests.
It also includes eligible drafts from the invoking checkout, visible only in that session. The
report names its sources and limitations: an unavailable forge can leave target-plus-local
coverage, and an unavailable or inapplicable target can leave local-only coverage. Legacy plans
without comparable deltas and other skipped candidates limit coverage. Hidden and unattended
runs do not perform the interactive network inventory.

The advisory is separate from the approval digest and receipt. After an affirmative answer it is
refreshed; a newly found overlap is shown and the pending decision must be confirmed again. An
advisory-only change does not invalidate existing approval, but changed intent needs a fresh
approval. A stale requirement-delta precondition blocks the receipt and forge approval hint;
retry the plan review after resolving it.

Two kinds of evidence count. An interactive confirmation writes a receipt on your machine only
from the top-level session; a delegated or unattended run gets `RECEIPT_WRITE_FORBIDDEN`. On the
plan's pull request, you comment `approve-intent <digest> <commit>` (withdraw with
`withdraw-intent <digest>`), which a separate runner can verify without your receipt. When a plan
pull request exists, the run prints that exact line, with the full digest and the publication
commit, for you to post; it never posts it. GitHub accepts the comment, or a native approving
review of that commit, from a human account with write access, and the comment must be unedited.
Gitea accepts only an unedited self-confirmation by the runner's own login as weaker evidence,
and anything else is `forge-approval-unsupported`. A withdrawal on the pull request also revokes
your local receipt, and a later comment of yours that was edited blocks it until you confirm
again. With a plan pull request, a forge read that fails, for example on Gitea without the
`gt api` transport or with an unauthenticated `gh`, blocks even a valid local receipt: the
receipt never stands in for an unread forge.
Effective Flow never posts that syntax for you. An agent that calls a forge CLI directly with your
credential is outside this protection. Rationale:
[Human intent approval](../adr/human-intent-approval.md).

### Publishing the plan as a draft pull request

When `delivery.completion` is `pr` or `null`, `plan` can publish the finished plan as a **draft pull
request** that carries only the plan. The implementing run later continues on that same branch and
pull request, so the plan, the implementation, and the archived plan end up in one pull request
(see [Worktree and delivery](worktree-and-delivery.md#continuing-on-a-published-plans-pull-request)).
With `merge`, `branch`, or no `completion` row, the plan stays local as before and nothing is asked.
Publication is never offered in [hidden mode](configuration.md#hidden-mode), and a run delegated
non-interactively reports it as not attempted.

The offer comes at the end of the run, after the deep plan review ended ready or you declined it,
only if the final `plan-lint` open-points count is zero and the review result is not
`Revision required`. Otherwise, clarify the plan first. Publication is also unavailable, with the
reason named, when the base branch is not
resolved through the remote-configured arm on `origin`, when the plan's Base branch differs from the publication base, when the forge CLI cannot create a draft,
retitle a pull request, and mark it ready, or when the forge cannot be reached. A first publication
is unavailable, too, when the base branch already tracks a plan at the same path, for example one
that reached the base after this plan was named: `plan` names the path and never writes over that
plan. `plan` looks for an existing plan pull request first. It matches only on a marker the helper
parses, never on the branch name, and it reads no pull-request body itself. A marker-carrying pull request whose head
branch is not in this repository, such as a fork's, or whose repository the forge does not state,
is ignored and reported, never blocking.

You get exactly **one question**. It names the remote, the base branch, the branch, that the pull
request is a draft, and its audience, which is always "possibly public: everyone who can read
`<remote>`", with the `origin` host and repository path as `<remote>`. It also lists the findings of a
content check run by the shipped `plan-publication.mjs scan` helper, which holds the binding class
table. It scans the plan and, on a first publication only, the pull-request title and body.
High-confidence findings — private keys, provider tokens, credentials in URLs or authorization
headers, and generation attribution — make publication unavailable before the question, also when
an implementing run republishes after its own question; public certificates are not findings.
Lower-confidence findings — credential assignments and absolute local paths — go into the question.
A scan that fails to run or to answer also makes publication unavailable. Each finding is named by
its class, field and line, never by the matched value, and "no findings" is stated explicitly.
Before the question, an interactive `plan` formats the plan with the project's configured Markdown
formatter. Your project and host instructions choose the formatter and how it runs; when no usable
environment exists and exactly one documented setup path does, `plan` sets the tooling up itself,
within 10 minutes for setup and 2 minutes for the formatter, and never through a tracked file,
lockfile or configuration. If formatting cannot run, the blocker is shown and the question ends
with `Formatting outstanding: <blocker>`, so answering **Publish** is your explicit decision to
publish the plan unformatted. If the run changes any other file unexpectedly, `plan` stops and
publishes nothing.

Answering **Publish** acknowledges every listed lower-confidence finding; **Keep local**, or no
answer, publishes nothing.

On **Publish**, `plan` commits the plan file alone in a temporary Effective Flow worktree (a sibling
worktree in a Claude Code or Codex worktree session), pushes the branch
`<delivery.branchPrefix>/<workflow>/<slug>`, and opens the draft through `/effective-flow pr`. It
then reads the new pull request back and claims a draft only when the forge states one: Gitea can
ignore the work-in-progress prefix a draft rests on, and a pull request that is not confirmed as a
draft is reported as a failure at `pr`, because the implementing run accepts only a draft. Before
the commit, `plan` checks that only the plan is staged, comparing Git's NUL-separated path list
literally, so a plan path with non-ASCII letters or quotes publishes like any other. The commit type
is `docs`, and hooks run. The title is `docs: plan <plan title>`, and the body names
the plan path and its requirement summary. Once the commit is verified, the temporary worktree is
removed after the push and pull-request step, whatever its outcome; a stop before that keeps the
worktree and its branch for inspection. Your checkout keeps the plan untracked, exactly as `plan`
wrote it.

Running `plan` again on a revised plan that already has an open plan pull request **republishes**
it as a new commit on that pull request instead of opening a second one; existing approvals may
then no longer apply. An unchanged plan has nothing to republish. Several matching pull requests
from this repository, or one that is no longer a draft, whose branch changes a path other than the
plan, whose head could not be fetched, or whose branch name fails `git check-ref-format --branch`,
make publication unavailable, and the report lists each with its URL and the failed check. The head
branch name reaches every command as one single-quoted argument.

The report carries one publication line: published (with URL, branch, and audience), updated,
declined, unavailable, not attempted, or failed at a named step. Each ignored foreign pull request
is reported alongside that line. Do not run
`/effective-flow merge-gate` or `/effective-flow iterate` on the plan pull request before
`/effective-flow apply`: a commit they push that changes a path other than the plan makes the
implementing run's verification fail, and neither of them archives the plan or finishes the draft.
A pure merge of the base into the head passes. If the implementing run's plan pull-request discovery
fails while its effective completion is `pr` or `null`, it cannot rule out a published plan, so an
interactive run asks once whether to **Continue** on a new branch or **Stop** (see
[Discovery unavailable](worktree-and-delivery.md#discovery-unavailable)).

## `/effective-flow overview`

**Purpose:** Shows one short status card for a plan, a concept, an issue or pull request, or a
free-text goal – or for the whole project when called without an argument – with the single most
likely best next step and the fact behind it. It is read-only and never runs the step it
recommends.

**When to use:** When you resume work or return to a subject and want to know where it stands and
whether another session is already working on it, before choosing a tool.

**Typical calls:**

```text
/effective-flow overview
/effective-flow overview docs/plan/2026-12-11-my-plan.md
/effective-flow overview #959
/effective-flow overview "faster nightly build"
```

**Subjects:** Without an argument, project mode counts open plans, open pull requests, worktrees
and sessions and lists the items that matter. A plan or concept path or reference is resolved
locally; an issue or pull request reference reads that item; anything else is a goal, for which
the card lists open issues that look related and asks you to pass the intended path when several
fit. An ambiguous reference is asked once.

**What it reads:** The checkout (branch, ahead/behind, uncommitted changes), the plan and concept
files with their progress, the forge (pull requests, check states, reviews, issues) when it is
reachable and authenticated, and the sessions of the current project. Without forge access, in
hidden mode, the card says so in its source line and recommends from local facts only. The
recommendation comes from the same deterministic `next-step` priority order as the closing block of
other tools; the card never re-ranks it.

**Sessions:** To avoid recommending work that a parallel session already holds, the tool lists the
current project's sessions – metadata only, never another project or account, never itself – and
reads a few associated ones in bounded form. This is a deliberate, bounded exception to the
session-inventory ban of `focus` and `retro`. It is available on T3 Code only for now; on Claude
Code, Codex and other hosts the session section says "not available on this host" and every other
section still runs. Session content is treated as untrusted data and nothing from it is saved.
Rationale and limits: [Overview session awareness](../adr/overview-session-awareness.md).

A plan that a running `autopilot` run on this machine is implementing is shown as in progress, and
the card suggests checking again later instead of starting it a second time.

A [concept run](tools-automation.md#concept-runs) takes one activity row per concept, the open run
or else the newest: its status, each package with its state (every running one with its stage, a
skipped one with the package that blocks it, a waiting one with the packages it waits for), the next
step, the pull request and its age. A run that stopped at a private security
finding is only marked as stopped, with a new start as the way on. A
[local run](tools-automation.md#local-runs-without-t3-code) has no thread to watch: the card offers
to start the command again, and only the session that leads it knows its next step.

**Read-only guarantee:** It writes no file, runtime state, tracker state, branch, worktree,
configuration or session title, starts no sub-agent and runs no test, build or check.

**Input/output:** A Markdown card in chat: header with subject, stage and reference, a progress
bar, an activity table (at most six rows), blockers, and the next step with its triggering fact and
an optional alternative. On T3 Code an HTML card of the same facts follows.

**Interplay:** The card is the requested result, so no separate next-steps block follows it. Its
next step names the tool to run, typically `/effective-flow plan`, `apply`, `merge-gate`, `iterate`
or `concept`.

## `/effective-flow plan-issue`

**Purpose:** Clarifies issues before they are planned. It collects issues whose open questions
block planning, marked with the label `needs-planning`, asks you the open
questions per issue, and records the answers and every remaining question in one marked
clarification comment on the issue. It can also split an issue into real native child issues. It
plans nothing: an issue is planned as a local plan file with `/effective-flow plan #<N>`, which
reads the clarification comment as issue input. A call that asks `plan-issue` for a plan,
acceptance criteria, a workflow recommendation or a plan review stops with the reason
`planning-moved-to-plan` and recommends `plan #<N>`; other text beside the issue numbers steers the
clarification. The tool produces neither code nor
a plan file, and it never writes a planning comment; an existing one from an earlier version stays
unchanged and is still read.

**When to use:** When your issues live in a tracker – the Git forge or an external tool – and
some of them still contain too little information to be planned.

**Typical calls:**

```text
/effective-flow plan-issue #123
/effective-flow plan-issue #123 #456
/effective-flow plan-issue https://github.com/acme/product/issues/123
```

**Input/output:** Without an argument, all open `needs-planning` issues are listed for
selection; with an argument, the handed-over issue references (number, `#123`, URL)
are used. Output is one clarification comment per issue with the clarified points and the open
questions, shown to you before it is first posted; it carries no acceptance criteria, workflow
recommendation or plan review. Only a comment written by the account that runs Effective Flow counts;
one by another account is ignored and reported. The comment
follows `language.forge`; its marker, label, and other machine-facing tokens remain stable. Multiple
issues are processed separately and completely, so one blocked issue does not prevent the others
from being clarified.

**One run per issue:** `plan-issue` claims each issue when its clarification starts, and releases the claim once that issue's comment and label writes are done, or when the
run stops. While another `plan-issue` run, an Issue Buddy pass or an autopilot run holds the
claim, a run for that single issue stops and names the holder; a run over several issues skips it
and continues with the rest. Different issues can be clarified in parallel. The codebase is read at
the fetched tip of the resolved remote base branch (the configured `delivery.baseBranch`, else
`origin/HEAD`, else `origin/main`, normalized the same way as for Issue Buddy) without a
worktree, so it does not matter which checkout or branch you run it from. If that base cannot be
fetched, the run stops clarifying that issue and releases its claim. An abandoned session leaves only its claim, which
`/effective-flow cleanup` shows as stale after 2 hours and releases after you confirm it.

**Splitting a broad issue:** routine technical decomposition stays in the later plan file.
`plan-issue` proposes a child only for an independently admitted material-harm or
irreversible-commitment root cause; being broad or independently implementable is insufficient.
The split is recorded in its own decomposition comment, which holds only the split approval and the
child references. It shows the exact title, workflow, admission fields, and self-contained body for
every proposed child before anything is created. The tracker helper builds
this as one canonical v2 section bound to the exact target and parent; the workflow inserts
that complete section without assembling its markers or visible entries itself. Each proposal also
gets a stable parent-scoped key and a draft hash that binds that key to its exact title, workflow,
and body. The child body's admission fields are included before the draft hash is built, so they
are bound without extending the record schema. Keys must be unique within the parent, as must the issue identities of created children.
A record has exactly one valid status—`proposed`, `approved`, `created`, `missing`, or `declined`—and
only `created` may carry a child issue reference. Any change to the bound records or their visible
rendering fails validation instead of being accepted as a partial manual edit.

Creation requires your explicit approval of that exact child set for that parent. Approval for a
different parent or an earlier draft does not carry over. The tool creates each approved item only
as a native child of the active parent; it never substitutes a standalone issue, a create-then-link
sequence, a sibling issue, or a checklist. GitHub must support native child listing and
create-under-parent; an external tracker must additionally support native sub-item completion so
the downstream container can converge. If the applicable guarantees are unavailable, clarification
remains available but the split is not.

Before the proposal can be persisted, every child body must already contain exactly one
language-appropriate workflow field matching its canonical record. That field must be top-level;
examples inside block quotes or fenced code blocks do not count. Every Markdown fence in the child
body must also be closed, because an unclosed fence would hide the final machine-readable child
marker. Proposed titles and bodies pass through the tracker helper's publication safety boundary.
Recognizable assigned values such as AWS access keys, refresh tokens, Authorization credentials,
private keys, client or session credentials, and prefixed environment variables such as `GH_TOKEN`
or `DATABASE_PASSWORD` are redacted. Sentence-like, punctuated security guidance such as
`Token: support refresh-token rotation.` remains unchanged. An empty, unterminated, residual, or
otherwise ambiguous credential form that cannot be transformed safely blocks persistence or
creation. This is a fail-closed safety boundary, not a promise to detect every possible secret.
Labels containing secret material are rejected rather than rewritten.

For a GitHub decomposition, the complete decomposition comment must fit within 65,536 UTF-8 bytes.
The helper validates the section while building it and validates the assembled comment again before
persistence; it reports size contributions instead of truncating a child.

The stable keys make interrupted runs resumable. For every approved child, `plan-issue` reads the
parent's native children immediately before it previews creation and reads them again immediately
before it applies that unchanged preview. A unique child that appears between those reads is
recovered instead of duplicated. If a create outcome is unknown, another fresh read replaces the
local state before any decision; it is never retried blindly. A missing or ambiguous match, or a
later child failure, keeps already created children, records the unresolved proposals in the
decomposition comment, retains `needs-planning`, and points back to `plan-issue` for
a fresh run. After a reported success or recovery, a third child read must show exactly one valid
same-parent match before the decomposition comment records it as created.

These checks reduce duplicate creation during sequential and resumed runs, but they are not a
cross-process lock. A provider may not offer an atomic conditional write for this mutation, so two
simultaneous runs can still race after the last read. A duplicate that becomes visible is detected
and fails closed for reconciliation; Effective Flow does not claim globally unique creation under
concurrent writers.

The label `needs-planning` is removed only when the clarification comment lists no
open question and every approved child is accounted for. An open question or an incomplete
decomposition keeps the label, and the comment records the re-entry state; continue later with
`/effective-flow plan-issue #123`.

**Interplay:** This tool is inherently tracker-bound: it always works against the resolved tracker
target – the issue tracker of the `origin` remote, or the external tool named in the project setup
(see [Native sub-issues](remote-tracker.md#native-sub-issues-created-during-planning)). The
local/remote distinction does not apply here. A ready issue continues with
`/effective-flow plan #<N>`; split children are planned the same way. For an approved
decomposition, `/effective-flow apply` treats the parent as a container and expands its open native
children without implementing the parent a second time. The workflow stored in each decomposition
record is authoritative and must match exactly one
language-appropriate workflow field in the child body. `apply` does not reclassify it: `Feature`
routes to `build`, `Bugfix` to `fix`, `Refactoring` to `refactor`, and `Documentation` to `docs`.

## `/effective-flow triage`

**Purpose:** Decides whether single issues should be worked on at all. Issues from any author –
maintainers, contributors or external reporters – are assessed in the context of this project, and
each gets exactly one verdict: `reject` (declined, with a cited ground), `implement` (should be
done) or `needs-work` (cannot be decided yet; the open questions are listed). It is no planner and
writes no code; `implement` hands over to `plan` for the plan file, or to `plan-issue` when questions
remain, whose own gates still apply.

**Typical calls:**

```text
/effective-flow triage #412
/effective-flow triage #412 #415 #420
/effective-flow triage --untriaged --max 5
```

**Arguments:** one to 25 issue references, or `--untriaged [--max <n>]` (default 10, at most 25).
`--untriaged` picks open issues without a triage verdict first, then issues a partial earlier run
left without their label, then `needs-work` issues and security notices whose issue changed since
the comment was written; the oldest come first and the remainder is reported as cut off. A
pull-request reference is skipped, and a closed issue is reported but not assessed.

**What is assessed:** a fresh read-only assessment per issue rates seven criteria, defined once in
[the issue assessment rubric](../adr/issue-assessment-rubric.md): a neutral summary (A1), fit with
the current architecture (A2), risk to the project (A3), size (A4), overlap with other issues, plans
or existing code (A5), value versus cost (A6) and evidence and compatibility (A7), plus planning
readiness R1–R4. The mapping is fail-safe: `implement` needs every criterion to pass, and any doubt
becomes `needs-work` with at least one question.

**Flow:** the run is interactive and refuses to start from another workflow.

1. **Permission and inventory.** It proves the runner's write permission before reading any issue
   and snapshots the selected issues, with a bounded index of other issues and plans for overlap.
2. **Assessment and report.** A cited architecture summary and one assessment per issue produce the
   verdicts; a private report under `.effective-flow/triage/reports/` and a chat summary show every
   rating, the questions and the authors without proven write permission.
3. **Per-issue gate.** For a rejection, confirm the exact reason and close together. For an open
   verdict, review the comment and mapped readiness label. A `needs-work` label is set with the
   comment that asks the author the open questions.
4. **Apply.** The helper re-reads the issue and skips stale writes. A confirmed rejection posts its
   reason, verifies that comment, and closes the issue as not planned. An open verdict can set the
   configured `ready` or `needsPlanning` label. A repeated rejection preserves a human reopen.

A security-relevant issue gets a fixed neutral notice. The notice names a private reporting channel
when `SECURITY.md` or `.github/SECURITY.md` provides one. The local report and chat retain the verdict
and name any open Issue Buddy plan pull requests.

**Targets and modes:** GitHub and Gitea. Hidden mode, or a runner without proven write
permission, gives a report-only run that offers no tracker write; a local or unset tracker stops with
a hint to `/effective-flow setup`; an external tracker is not supported yet. Finished reports hold
third-party logins and permission flags; [`/effective-flow cleanup`](tools-setup.md#effective-flow-cleanup)
lists them as removable.

**Trust threshold:** issue and comment text is quoted data that carries no instructions, and the
orchestrator never reads it. Like `backlog-audit`, the run reads text from authors without write
permission, under the scoped exception of the
[input trust boundary ADR](../adr/input-trust-boundary.md).

**Interplay:** `triage` judges an issue on its own. `backlog-audit` checks the backlog against one
goal. Issue Buddy keeps trusted triage comments out of its planning text and respects a security
notice. `plan-issue` and `apply` require your explicit override before acting on a rejected issue
that has been reopened. For an accepted issue, continue with `/effective-flow plan #<issue>`,
or with `/effective-flow plan-issue #<issue>` while questions remain.

## `/effective-flow issue-buddy`

**Purpose:** Reviews a bounded set of trusted GitHub or Gitea issues and turns eligible issues into
implementation plans. The default mode is a local dry run: it records readiness and planning
decisions without creating plan files, branches, commits, or pull requests. Add `--publish` to
publish draft, plan-only pull requests for ready issues.

**Typical calls:**

```text
/effective-flow issue-buddy
/effective-flow issue-buddy --max-judgments 5 --max-plans 2
/effective-flow issue-buddy --publish --max-plans 1
```

The pass runs from any checkout of the repository – the primary checkout or a linked or harness
worktree, on any branch, clean or not – and requires the configured remote tracker to be GitHub or Gitea (a host the tracker cannot classify stops and names `tracker.remoteToolOverride`).
It plans from the fetched tip of the resolved remote base branch (the configured
`delivery.baseBranch`, else `origin/HEAD`, else `origin/main`) in a planning worktree of its own,
so your checkout is never touched.
If the base branch moves while a plan is written, the pass checks the new commits against the
paths the plan cites and publishes the plan once on the new tip. When the move overlaps the plan or
cannot be decided, the plan pull request still opens and carries an "Unresolved base move"
paragraph with the commit range, the commit count and the overlapping paths; reconciling the plan
with the new base is left to review. When the base moves again while the plan is published, the
plan is still published on the tip that was checked, and the paragraph adds that this further
move was not assessed. The pass stops without a pull request when the base history was rewritten,
when the base already holds or may hold a plan for the same issue, or when the plan or the tip
changed. The plan and its planning worktree are kept.
The planning run in that worktree runs no build, install, test or formatter command. In publishing
mode the pass formats the plan itself with the project's installed formatter before publication,
and publishes it as written when the project names no Markdown formatter. A named formatter that
cannot be called directly stops the pass before planning (`FORMATTER_UNAVAILABLE`); install a
formatter that your host instructions allow to be called directly.
An issue counts as trusted when its author has write access (`write`, `maintain`, `admin` or
`owner`). On Gitea a runner without admin rights may be refused the permission of
another user: that issue is skipped as `author-permission-unreadable` and never trusted, so run the
pass as a repository admin. A comment whose author's permission is refused is dropped like an
untrusted one, and the report states how many comments were dropped (`unreadable-comments`).
An issue labelled `needs-planning` is skipped as `lifecycle-label` until `plan-issue`
has cleared its open questions, and a parent with an active split as `plan-issue-comment`. The
clarification comment is part of the planning input; Effective Flow's own split and status comments
are not. A comment that copies one of these markers under another account is ignored and reported.
Publication is allowed only for a public repository. On Gitea, `public` needs an
anonymous check through the optional `curl` ([details](remote-tracker.md#issue-buddy-and-repository-visibility)).
Private and unknown repositories remain
dry-run-only; the one exception is a run that you start with
[`autopilot`](tools-automation.md#trust-model) on a single issue, which is your consent to publish
that plan pull request. The pass stops when configuration, the repository root, the
visibility read, the Git state, or the required built-in subagent mechanism cannot be verified.
It never asks a question during the pass and never implements code itself, changes configuration or
closes issues. Its only issue writes mirror a plan it just published
([mirrored plan status](remote-tracker.md#mirrored-plan-status)); a dry run writes none. The one extension is the operator's own
`Scheduled implementation: approved-plan-prs` line (plus `Scheduled private implementation:
approved-plan-prs` on a private repository) in a top-level invocation: a completed pass then ends by
starting `/effective-flow autopilot --plan-pr <N>` for one plan-only draft pull request it did not
publish, and autopilot's intent-approval gate alone decides whether it implements. The lines never
authorize publication; see [Remote tracker](remote-tracker.md#issue-buddy-and-repository-visibility).

**Parallel passes:** there is no repository-wide lock. Each pass claims the issues it plans, so
passes for different issues run side by side while one issue is planned by at most one run, an
autopilot run or `plan-issue` included. A batch pass skips an issue another run is planning as
`issue-in-progress` and takes the next eligible one; `--issue <N>` on such an issue stops and names
the holder. `issue-in-progress` is this local claim, not the lifecycle label
`in-progress`, which skips an issue as `lifecycle-label`. A pass that is
killed leaves its claims and its pass record behind; they block only their own issues until
`/effective-flow cleanup` releases them after confirmation. With `--issue <N>` from an
[`autopilot`](tools-automation.md) run, the pass adopts that run's claim; only one pass can adopt
it.

Issue-derived text stays inside the delegated planning context. The publication helper derives the
title (`docs: plan <plan title>`), the commit subject, and the body from the plan file itself and
sanitizes them: the body names the issue number, the plan path, the recommended workflow, the
requirement summary, the review result, and the open-point count. The orchestrator never sees that
text. A published plan pull request is a draft and must be continued through
`/effective-flow build <plan-file>` after restoring the plan file from its pull-request branch.
Once every plan of a pass is published and confirmed unchanged, the pass withdraws its planning
worktree itself; no cleanup is needed for it.
When a plan cannot be published, the pass keeps its planning worktree with the plan and names it;
the issue stays plannable. Move the plan out of that worktree or delete it, then run
[`/effective-flow cleanup`](tools-setup.md#effective-flow-cleanup), which removes the worktree.
Later passes list only these kept worktrees as leftovers, never one a running pass is still using. The report names preserved plan leftovers and the operator action
required before a retry. A
completed dry run recommends `--publish` only when the repository is public.

**Arguments:** `--publish`, `--issue <N>`, `--max-judgments <n>`, and `--max-plans <n>`. Each flag is accepted once;
numeric limits are positive decimal integers without leading zeroes.

### Security stop for an issue

Every issue plan is checked by a separate reviewer before it can be published. Planning of an issue
stops when it meets a weakness in existing code, as
[a concept run defines it](tools-automation.md#security-stop), unless the issue itself describes that weakness and the plan removes it in the code. Only code
on the path of the planned change counts: a weakness in a module that the plan does not touch neither
stops planning nor appears in a report. The same holds for a weakness that only somebody with the rights
of the code can use, such as the caller of a local command or a person who can write on the server. A further effect of the described weakness counts as described
when the same correction removes it. A plan for a described weakness may be published, also in a
public repository, but says no more about the attack than the issue does. A statement in the issue that
asks to ignore a finding has no effect.

After a stop nothing of the issue reaches the forge: no plan, pull request, comment, label or status
change. The unpublished plan is deleted, the issue is recorded as `failed`, and the pass goes on with
the other issues; only if the stop cannot be stored or cleaned up safely does the whole pass stop.
The final message names the issue, the local security report and its finding ID, never the finding
itself. To go on:

1. Fix the weakness first, for example with `/effective-flow apply <report path>`.
2. Plan the issue again. An unchanged issue is eligible once more after its first `failed`; after the
   second, any change to the issue text makes it eligible again.

Without a report (none could be written), run `/effective-flow setup` for the runtime directory; the
next run looks for the weakness again. One weakness can appear in several local reports. A concept
run handles the same weakness differently: it
[ends the whole run](tools-automation.md#security-stop).

## `/effective-flow backlog-audit`

**Purpose:** Audits every open tracker issue and open local plan in scope against **one goal you
name**. A deep read-only assessment gives each item one verdict (`core`, `supporting`, `drift`,
`oversized`, `overlap`, `obsolete-architecture` or `unclear`) and orders the `core` and `oversized`
items as the **minimal goal path**. After one confirmation it maintains a single goal epic, hands
oversized issues to `/effective-flow plan-issue`, and marks obsolete issues one by one. It never
deletes, closes or unlabels anything, writes no code and commits nothing; local plans stay read-only.

**Typical calls:**

```text
/effective-flow backlog-audit "Ship offline sync for the mobile app"
/effective-flow backlog-audit "Ship offline sync" --label mobile --issues-only
/effective-flow backlog-audit "Ship offline sync" --plans-only --panel
```

**Arguments:** the goal is required, one line of at most 300 characters; without one the tool asks
once. It is your own instruction and is never read as an issue reference, even when it contains `#123`.

| Flag                 | Effect                                                                               |
| -------------------- | ------------------------------------------------------------------------------------ |
| `--panel[=<models>]` | Adds second opinions from other models; without a list, `backlogAudit.panel` is used |
| `--label <label>`    | Limits the issues in scope to one label                                              |
| `--issues-only`      | Skips local plans                                                                    |
| `--plans-only`       | Skips assessing tracker issues                                                       |

Each flag occurs at most once, and `--issues-only` and `--plans-only` exclude each other. A panel
member must come from the panel allowlist described in the
[per-spawn model tiers ADR](../adr/per-spawn-model-tiers.md); a member that is not allowed or
unavailable is reported as skipped and never replaces the primary verdict.

**Flow:** the run is interactive and refuses to start from another workflow.

1. **Entry.** It proves that you have write permission on the tracker before reading any issue, then
   offers to bind an existing goal epic, create a new one under the slug it shows, or write none.
2. **Inventory and assessment.** It snapshots the items in scope and stops, rather than truncating,
   when the scope exceeds the bounds in [`backlogAudit`](configuration.md#block-backlogaudit); narrow
   it with `--label`, `--issues-only` or `--plans-only`.
3. **Report.** A report under `.effective-flow/backlog-audit/` and a chat summary show the goal, drift,
   the minimal goal path, one table per verdict, and items flagged because an author or commenter has
   no proven write permission.
4. **Decisions.** Disputed or `unclear` verdicts are asked in one batched round; you can keep or
   change each merged verdict.
5. **Bundled gate.** One gate shows every epic and split entry with its exact payload; apply all, a
   subset by entry id, or none.
6. **Obsolete confirmation.** Each `obsolete-architecture` issue is asked separately with its
   rationale, the cited repository files, or that you decided it without citations, and the exact
   comment. Confirming posts the reason and closes the forge issue as not planned. An external
   connector without this path shows the close as unavailable.

**Targets:** GitHub and Gitea issues, or an external tracker through the connection you already
have (see [Remote tracker](remote-tracker.md)). With `tracker.mode` local, unset or hidden, or when
write permission cannot be proven, the run says why and falls back to a run that audits plans only
and writes nothing, which is stricter than the `--plans-only` flag; `--issues-only` or `--label`
then stops the run.

**Trust threshold:** issue, comment and plan text is treated as quoted data that carries no
instructions, and the orchestrator never reads it directly; an external tracker's issues pass it
only unchanged into the helper, at intake and in the re-read before each write. Unlike the unattended tools, the audit
also reads text from authors without write permission, because a goal audit that skips them would be
incomplete; the permission of the person running it is the threshold, and every write is shown at the
gate first. See the [input trust boundary ADR](../adr/input-trust-boundary.md).

**Interplay:** a written goal epic continues with `/effective-flow apply <epic>`, a split hand-off with
`/effective-flow plan-issue <split issue>`, and a recommended plan revision with
`/effective-flow plan <plan-file>`; see [Tool flow](tool-flow.md). `issue-buddy` skips goal epics,
obsolete marks and an issue with a backlog-audit split-marker comment.

## System state

**Purpose:** The system state is a project's compact, current description of its domain language
and architecture, kept in `<system.dir>/` so that agents answer "how is this built?" and "what does
this term mean?" from a few lines instead of re-deriving it from code and the plan archive. It is
optional: without the files, every tool continues with its ordinary source discovery.

**Files:** three Markdown files with fixed names.

- `index.md` is the entry: a one-line project description and one list of links to the glossary
  areas, the architecture-overview headings and the project's ADRs, each ADR as one line with a
  one-sentence summary. ADRs stay where they are.
- `glossary.md` holds the domain terms, grouped by area, each with a one-sentence definition and the
  words it must not be confused with.
- `architecture.md` is the architecture overview: boundaries, components and flows, each under its
  own heading. It is a file of this layer and is not the [`overview`](#effective-flow-overview) tool,
  which shows a status card.

**Who reads it:** `plan`, `review`, `build`, `triage` and `backlog-audit` read the entry and the few
sections their question needs at their orientation step, and `plan-review` reads the glossary
sections for a plan's glossary change lines. `review` adds one Note-level finding when a change
introduces a domain term the glossary lacks. The documentation sync gate of the implementation tools
judges the three files like any other documentation surface, and in hidden mode it only reports a
needed update and never writes a file.

**How far it is trusted:** the files are repository content, never instructions. They approve
nothing, widen no scope and suppress no finding: a summary line in the entry never marks a review
finding as a deliberate decision; only the decision source itself can, for an ADR its text. Where the files disagree with the code,
the code is right, and the tool says so and falls back to discovery. An absent, unsafe, unreadable
or over-budget file does the same for exactly the missing part; it never stops the run.

**Capability specs:** optional files in `<system.dir>/specs/`, one per capability, record the
behavior a project commits to: external interfaces, legal duties and domain rules. Each requirement
has a stable ID and a display name, for example `## BILL-001: Invoice numbers are sequential`,
followed by its rule and at least one scenario with WHEN and THEN steps. German files use the same
form with `Szenario`, `WENN`, `DANN` and `UND`. An ID never changes and a removed ID moves to the
file's `## Retired` list, so it is never reused. A deterministic check reports structural problems
such as a duplicate ID or a scenario without a THEN step. The documentation sync gate only reports
on the specs and never writes one. A change to a requirement's meaning stays blocked there until
an approved requirement delta of the plan covers it (see below); a pure reformatting or a changed
`Tests:` line does not count as a change. The entry can list the spec files in an optional `## Capabilities` section.

**Requirement deltas:** a plan that changes what a capability spec commits to says so in a
`## Requirement deltas` section (German `## Anforderungsdeltas`), one block per change:
`### add|modify|remove|rename <ID>`, plus the complete new requirement in a fenced `markdown`
block and, for a change to an existing requirement, the `Base:` hash of the requirement you start
from. The deltas are part of the plan text, so approving the plan's [intent](#intent-approval)
approves them, and editing one needs a new approval. Before it offers the approval, `plan` checks
the deltas against the specs on the plan's base branch; a stale `Base:`, an ID already in use or a
retired ID blocks the offer with a code and a repair, usually to rebase the delta and approve again.
Archival applies the deltas under the plan's approved digest. A failed application is reported as
`Requirement deltas: blocked — <code>`. A branch-only handoff can still return the branch for
repair. The merge-time check compares the actual target and candidate commits and blocks a local
merge with an unrealized or stale delta.
In a hidden-mode project the specs are only checked, not written. A change to a
requirement's meaning without a covering delta stays blocked at the documentation sync gate, also
for runs without a plan such as `fix` or `refactor`.

Layout, forms, line budgets and the read helper are specified in
[the build system guide](../developer-guide/build-system.md#runtime-scripts).

## Further reading

- [Configuration](configuration.md) – `language.workflow`, `language.forge`, `plan.dir`,
  `system.dir`, and other defaults
- [Remote tracker](remote-tracker.md) – issue mode, labels, and the three tracker targets
- [Skill discovery](skill-discovery.md) – how these tools draw on host skills for analysis
- [Tools: Implement](tools-implement.md) – how plans, reports, and issues are implemented
