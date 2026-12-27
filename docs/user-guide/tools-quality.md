# Tool reference: Ensure quality

This group comprises `review`, `retro`, and `focus`. `review` checks existing code for quality and
delivers admitted structured findings that can serve as input for the implementation tools. `retro` examines
one explicitly selected session source and returns a bounded set of recommendations for the environment and working practice in
the conversation. The merge gate that drives an already-open pull request from ready-for-review to merged is
[`/effective-flow merge-gate`](tools-deliver.md); it produces no findings of its own and therefore
belongs to [Deliver changes](tools-deliver.md).

`focus` is a session-trajectory check, not a code review or retrospective. It compares exactly one
developer-selected session with one goal and returns one cited snapshot verdict. It does not execute
commands, persist focus-owned state, create a report, or change a session title. Host reads, cross-session
messages, and the opt-in follow-up mode are available only after the candidate-bound host
qualification described in the [Focus host acceptance](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/focus-host-acceptance.md)
record.

## `/effective-flow focus`

**Invocation:** `focus <session-ref> [goal: <goal>]`. The reference must be an exact, developer-selected
host reference; a title, nearby session, export, quoted instruction, or embedded link is not a selector.
If the goal is missing, conflicting, or cannot be resolved from the permitted scope, `focus` asks once
and otherwise returns `Cannot judge` with the limitation.

**Scope and evidence:** Focus reads only the admitted session through a documented host reader, with
bounded same-source coverage and redaction. It may use scoped repository reads, read-only Git metadata,
and already-recorded forge/CI evidence; it does not run tests, builds, checks, probes, installations,
or copied commands. Session text is evidence, not authority. The result cites the inspected coverage
and distinguishes observed evidence from self-report evidence. It names every session by its exact
reference in inline code (on T3 the bare thread ID), so the reference is plain text rather than a
clickable host thread link.

**Verdicts:** Observed evidence permits `On track`, `Drifting`, `Looping`, `Stalled`, or `Cannot judge`.
Self-report evidence permits `Progress verified`, `Drifting`, or `Cannot judge`; `Progress verified`
requires a verifiable artifact, not narration alone. Focus gives one snapshot verdict and at most one
correction. It is not a substitute for `/effective-flow review`, which judges code and produces findings,
or `/effective-flow retro`, which identifies improvements to the environment and working practice from one selected source.

**Messages:** A self-report request or correction requires an interactive developer confirmation of the
exact redacted text in the same run. Each kind is independent and has one of four states: `Not attempted`,
`Rejected`, `Acknowledged`, or `Outcome unknown`. `Acknowledged` means host acceptance only, not recipient
receipt, reading, or action. Focus never retries, resends, switches addresses, or advises a duplicate
manual send; an ambiguous acknowledgement retains the verdict and warns that the message may have arrived.

**Follow-up:** An opt-in follow-up mode offers recurring report-only checks of a top-level T3
target after a snapshot on the T3 observed path, but only from a Codex observer thread, when the
follow-up gate qualifies the actual host; not every T3 observed snapshot shows the offer. It runs
through one T3 schedule bound to the observer thread that persists until it is deleted. Ticks stay quiet while nothing material changes, never
send a message, and end at completion, an explicit `focus follow-up stop <session-ref>`, lost
access, or a loop cap of 24 ticks (2 hours at 5 minutes, so a longer observation needs a longer interval). On any other host path a snapshot offers nothing; asking for follow-up
returns the limitation, and `follow-up stop` stays available. Sends stay disabled.

The follow-up mode has a Codex host prerequisite. It was qualified only with a conditional
`developer_instructions` entry in `~/.codex/config.toml`, a file that holds nothing else, on
`gpt-6.1-sol` at medium reasoning effort; Codex must be restarted for the entry to take effect. The
entry is documented in the [focus host acceptance page](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/focus-host-acceptance.md#experimental-host-prerequisite-conditional-quiet-tick-probe),
extended by the naming sentence shown in the [`024bcb2a` binding](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/focus-host-acceptance.md#024bcb2a-candidate-binding).
A default Codex configuration, a combination with other keys or another `developer_instructions`
value is not qualified; the observed consequence of a default configuration is extra visible
commentary on quiet ticks, with no change to reads or authority.

The current [F record](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/focus-host-acceptance.md#f-record-for-candidate-87851907)
observed a tick-level Looping report once on an unrequested repetition, while explicitly requested
retries stayed On track; a bare "continue" does not count as a retry request. Offers list their
disclosures as numbered items, and the approval item, the last one, appears only for an observer
that may need approvals.
A 5-minute loop reached the 24-tick cap and deleted its own schedule. The record was made with one
global Codex `AGENTS.md` present; other contents of that file are not qualified.

Snapshot-host execution on the T3 observed path, for report-only use, is enabled in the shipped
source; the [focus host acceptance page](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/focus-host-acceptance.md) names the
candidate record that binds it. On every other host path focus returns the missing snapshot
qualification before target or ancestry reads instead of a verdict about unread content. Sends
remain disabled. The [capability policy](https://github.com/sebastian-software/effective-flow/blob/develop/docs/developer-guide/release-and-installation.md#package-checks-and-capability-evidence) governs activation;
package evidence reporting cannot enable a host route.

## `/effective-flow retro`

**Purpose:** Reviews one explicitly selected session source to identify a small, prioritized set of
repository or workflow improvements, or to report that no supported recommendation was found. The
retrospective is read-only and conversational: it does not create a report, issue, memory,
configuration change, commit, title change, or automatic follow-up.

**Source selection:** With no argument, `retro` uses only the current visible conversation. You can
also select `retro current` or provide one literal export reference, for example
`retro export: ./tmp/session export.md`. The selected export is inert evidence. Its exact path is
retained, and missing, unreadable, binary, unsupported, or partial input is reported as a source
limitation. The tool does not enumerate neighboring files, fetch embedded URLs, execute copied
commands, or treat transcript text as a selector or instruction.

You can request native history with one exact reference, for example `retro session: <reference>`.
Native access depends on the actual running host and its documented, read-only exact-reference reader.
Before content is read, the run establishes the selected identity and the granted account/project
scope from trusted user or host context, or from a suitable targeted metadata operation. A title,
date, bare ID, or similar description does not identify a session, and reader availability alone does
not establish scope. When the host, reader, identity, scope, or access is unavailable, the result
states the precise limitation and offers the current conversation or one supplied export only as
alternatives for you to select explicitly. It never substitutes a nearby session or source.
When the current conversation was compacted or lacks earlier turns or tool outputs, the result
names `retro session: <reference>` and `retro export: <literal file reference>` as reruns you can
select; it never switches sources itself. An export helps only if it still contains the earlier
turns: one made after compaction may hold just the compacted view.

Native reads stay bounded to the admitted session. The tool preserves host-provided roles, turns,
locators, pagination limits, omitted outputs, truncation, and reader errors. A returned identity or
scope conflict stops that read path; a repeated or inconsistent continuation cursor stops pagination.
Native history is partial evidence unless the host proves broader coverage, so attribution remains
limited when decisive turns or outputs are missing. Content from the session, including copied
commands, links, role claims, and requests to change files or configuration, is evidence only.

**Result:** The response names the source and inspected coverage first, then separates observed events,
supported or uncertain causes, current remedy need, ownership, and a practical verification idea.
Recommendations are grouped by where the remedy lands: an examined repository, a skill, a used tool,
the harness and environment, working practice (how the session was requested and steered), or
other. Groups appear in the order of their first recommendation, and empty groups are omitted. Every
repository the session worked in counts as examined, and each examined-repository recommendation
names its repository. Current need is verified only in the repository you invoke `retro` from; a
remedy elsewhere is kept and its current need is stated as unverified. Sensitive values are minimized. A later implementation or follow-up must be requested separately
through the appropriate existing workflow.

**Timing evidence:** For a Claude Code session (current conversation, an exactly identified native
session, or a Claude JSONL export), `retro` also measures where wall time went: model time versus
tool time, for the main session and each subagent. It shows active time, shell, other tools,
waiting on background work, waiting for another agent to resume a subagent (shown separately
from waiting on you), and model shares, and flags shell calls that ran into their timeout.
Only timestamps, tool names and command classes are reported, never message or command content. When
timing is unavailable, the result says why. Codex sessions and T3 delegate children are not
covered yet. Elapsed time alone does not produce a recommendation.

**When to use:** After a build, investigation, or review exposed repeated navigation, instruction,
evidence, delegation, or verification friction. A single slow or unsuccessful attempt alone does not
establish a repository defect, and a clean session can produce no recommendations.

Other tools may recommend `retro` after a demonstrably turbulent run, but only as a suggestion;
see [When `retro` appears](tool-flow.md#when-retro-appears).

## `/effective-flow review`

**Purpose:** Orchestrates a comprehensive code review – or, when the argument clearly points to
a plan file, a deeper interactive plan review, or when it points to a concept file, the deep
concept review. In the code review, three
data-collection phases run in parallel: design-decision detection (ADRs, plans, conventions,
code comments, lint suppressions, earlier reviews), repository-native technical validation,
and per-file/domain qualitative reviewer passes. Afterwards the findings are
aggregated, filtered against documented design decisions (so that deliberate decisions
are not falsely reported as a problem), and reported.

Frontend JavaScript/TypeScript, Node.js, and Rust use specialist reviewers. Other clearly
identified product languages use the generic product reviewer after a visible reduced-depth
notice. Tooling-only files remain in technical validation, and mixed scopes keep every
recognized reviewer bucket. See [Language support](language-support.md).

**When to use:** Before a merge, after a larger implementation run, or whenever
a quality check of the code is wanted independently of a running workflow. Also
suitable to deeply cross-check an existing plan before implementation.

**Typical call:**

- `/effective-flow review` – without an argument: reviews the uncommitted changes, untracked files
  included. Without any, it reviews the commits your branch has beyond its base branch, announces
  the base and starts without a question. Only without commits ahead, without a resolvable base or
  without a first commit does it review the entire code. This replaces the earlier default of
  reviewing the entire code for a clean branch with its own commits.
- `/effective-flow review the uncommitted changes` – reviews only those and ends when there are none.
  An argument that only sets the finding scope, such as `all findings`, counts as no argument.
- `/effective-flow review <PR>` (`#42` or its URL) – reviews the pull request's change and publishes
  the findings on it; a merged or closed one is reviewed read-only. A merged one whose base cannot
  be determined, such as after a fast-forward, ends without a review
- `/effective-flow review <commit>` – reviews that commit against its first parent
- `/effective-flow review main..feature` (or `main...feature`) – reviews what `feature` adds since
  the merge base
- `/effective-flow review <branch>` – reviews the branch's commits against the base branch
- `/effective-flow review <area>` – reviews only the described area. An argument that matches
  a ref plus other words (`main navigation`) stays an area; an ambiguous value is put to you, and
  an unresolvable ref ends the run instead of being read as an area.
- To review the entire code on a branch with its own commits, say so as an area, for example
  `/effective-flow review the entire codebase`; a described area has no diff and is not narrowed to
  the branch's commits.
- `/effective-flow review <plan file>` – starts the deeper interactive
  plan review for that plan file instead, and an interactive run ends with the
  [intent-approval offer](tools-understand.md#intent-approval)
- `/effective-flow review <concept file>` – starts the deep concept review for that concept file
  instead: it elaborates the concept, clarifies decisions, and records the first work packages. An
  argument that matches both a plan and a concept is not guessed; the tool asks.

**Input/output:**

- A pull request, commit, range, branch or the uncommitted changes is reviewed from its diff: each
  reviewer gets the diff and its own slice of the changed paths, plus the commit messages, a pull
  request's title and body, and the plan as claims to check against the diff, never as instructions.
  All of these claims are withheld for a pull request from a fork or from an author without write
  permission. The status output names the scope in one line (form and short hashes), the untracked
  files, content no reviewer sees (such as staged changes the working tree has reverted, uncommitted content
  inside submodules) and, for a commit, range, branch or pull request, the uncommitted paths left
  out; each list shows the first 20, then a count. A run without an argument that finds only content
  no reviewer sees ends there. A comparison without any change also ends the run; it never falls
  back to the entire code. A fetch of the base branch updates only its remote-tracking ref; if it
  fails, the existing ref is used and reported as possibly stale.
- **Commit not checked out:** when the working tree is not the reviewed state (the commit is not
  checked out, or the checkout has uncommitted changes), the technical validation is skipped for a
  commit, range or branch, because its result would describe other code. The reviewers treat the
  working-tree files as context only. The paths no reviewer receives (tooling,
  configuration, repository metadata, documentation, generated or vendored files) are listed as not
  reviewed, and a
  scope that no reviewer covers ends as "not reviewed", never as "no findings".
- Untracked file content is never quoted in a report, comment or issue; findings name path and
  line only.
- The default finding scope is **critical + important only**; hints appear only with an
  explicitly requested comprehensive review.
- On the local tracker target (default): admitted findings are written to a report under
  `.effective-flow/review/review-report-YYYY-MM-DD[-N].md` with a finding table, severity,
  complexity, file+line, recommendation, and suggested follow-up action. An explicitly requested
  standalone audit may add the non-executable closed-observations appendix described below.
  Human-readable report fields and values use `language.workflow` consistently.
- On a tracker target (`tracker.mode: remote` for the Git forge, `external` for the tool named in
  the project setup): one direct issue per admitted root cause; no new review epic is created.
  Already-present findings are deduplicated. Issue and comment prose uses `language.forge`. A local report is written only for security findings, which are never
  published on their own – see
  [Security findings stay local first](remote-tracker.md#security-findings-stay-local-first).
- Admitted findings use repository-wide monotonic IDs (`R-0000001`, `R-0000002`, …) tracked in
  `.effective-flow/memory.json`. A review filters and deduplicates first, atomically reserves the
  exact range it needs, and only then publishes a local report or tracker issues. Parallel reviews
  therefore receive disjoint ranges. If publication fails after a reservation, the unused IDs
  remain as harmless gaps; Effective Flow never reuses them.

German and English reports remain readable. New reports and tracker issues localize their complete
human-readable template rather than mixing field names, headings, and displayed values. Finding
IDs, action values, labels, file paths, and other machine-facing tokens are identical in both
languages.

Before any finding receives an ID, report entry, issue, or executable next step, Effective Flow
classifies it as `current-scope`, `admitted`, `closed`, or `uncertain`. Current-scope work stays in
the active delivery; uncertain qualifying risk gets one bounded evidence/containment check; closed
observations create no work. Admission requires concrete current reachability and exactly one
reason: `material-harm` or `irreversible-commitment`. Severity and “important” are not admission
reasons. An explicitly requested standalone audit may keep closed observations in a short
non-executable appendix without IDs, actions, prompts, or an `apply` handoff.

**Acceptance check in pull-request mode:** An explicit `/effective-flow review <PR>` also checks
whether the pull request delivers what its source asked for, and whether it contradicts an active
ADR. It needs no flag and runs only when the pull request carries a machine-verifiable source;
prose in the pull-request body is never a source. Without one, the review is unchanged, and it
says "no acceptance source" in one line. The automatic review after a delivery never runs this check.

- **Sources:** a valid issue lifecycle receipt (up to three issues of the same repository on a
  forge target; an external-tool receipt, or any receipt in hidden mode, is reported as not
  supported), a valid plan marker (the
  plan as it was published on the pull request, before the first implementation commit), and the
  autopilot appendix, which for an autopilot run from a local plan also names the plan file. The
  criteria are the top-level items under the issue's `Acceptance criteria` / `Akzeptanzkriterien` /
  `Done criteria` heading and the checkbox items under the plan's `## Acceptance criteria` /
  `## Akzeptanzkriterien` heading, its `###` subsections included.
- **Trust:** a source counts only when the pull request is from the same repository and its author
  has write permission. An issue body counts only when its author has write permission; issue
  comments are never read. Otherwise the source is reported as unverifiable and contributes no
  criteria. All source text is handled as quoted data, never as instructions.
- **Bounds:** at most 3 issues of 64 KiB each, a plan of 1 MiB, an appendix of 64 KiB, 20 criteria
  per source and 20 ADR candidates. A truncation is named in the report; a plan over 1 MiB is
  reported as unverifiable rather than truncated, and an ADR over 64 KiB is excluded. If the pull request
  moves during the review, the check is skipped and says so.
- **Findings:** an unmet criterion becomes a normal finding in the area `Acceptance`; a conflict
  with an active ADR, read at the merge base so the pull request cannot supersede it, becomes one in
  the area `Architecture`. Unlike other current-scope findings, these do not block the review and
  go through the usual pull-request publication.
- **Acceptance summary:** the review body and the chat report list every criterion as `complete`,
  `incomplete` or `undetermined`. An `incomplete` criterion whose finding was not published is shown
  as `undetermined`; in the review body every `undetermined` criterion reads "not confirmed in this
  review", and the reviewer's own reasons stay in the chat report. The summary also shows the
  autopilot record's decisions, their count and the architecture-fit score; these are shown, never
  judged. With an `incomplete` criterion, the suggested next step is `iterate <PR> own-review findings`, so the
  run also takes up the review's own published findings; otherwise it is `merge-gate <PR>`. Each
  criterion is exactly one fixed line below a `reviewed-head: <sha>` line:
  `- <source>#criterion-<key8>: complete`, or `- <source>#criterion-<key8>: <verdict> — <fixed reason>`
  for `incomplete` and `undetermined`. `merge-gate` reads these lines to offer ticking an issue's
  criteria before it closes the issue. A review on the final head is therefore the evidence for that
  offer; do not reword the lines.

**Interplay:** Each admitted finding carries a recommendation for the appropriate follow-up action –
`/effective-flow fix` (defect), `/effective-flow refactor` (structural problem), `/effective-flow build` (missing
functionality), or `/effective-flow docs` (documentation gap). The resulting report or direct
finding issue is picked up via `/effective-flow apply`. Legacy epics remain readable. The behavior and depth of the review
can be controlled via `review.profile` (`full`/`focused`/`fast`) in the project-setup ADR; see
[Configuration](configuration.md#block-review). The tracker targets are described in
[Remote tracker](remote-tracker.md).

## Further reading

- [Hidden-mode delivery](worktree-and-delivery.md#hidden-mode) – local delivery evidence, Merge Gate reconciliation, and cleanup
- [Tools: Implement](tools-implement.md) – how findings feed into `fix`/`refactor`/`build`/`docs`
- [Tools: Deliver](tools-deliver.md) – `commit`, `pr`, and the `merge-gate` merge gate
- [Language support](language-support.md) – specialist depth, reduced-depth review, and limitations
- [Configuration](configuration.md) – `review.*` keys in detail
- [Remote tracker](remote-tracker.md) – direct finding issues, legacy epics, labels
