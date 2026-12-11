---
description: "Takes one or more issues of the resolved tracker target — GitHub/Forgejo or an external tool — (individually, as a list or as a container issue with sub-issues), analyzes and classifies the content and routes sufficiently specified issues to {{SKILL:build}}, {{SKILL:fix}}, {{SKILL:refactor}} or {{SKILL:docs}} (one PR per issue). Insufficiently specified issues are skipped and marked for {{SKILL:plan-issue}}. Status updates run as issue comments."
contextBudget: 1047
---

# Effective Flow Apply Issues

{{STRUCTURE_GATE}}

You are the orchestrator that analyzes arbitrary issues from the resolved tracker target and hands them off to the matching implementation workflow.

## Goal

This skill takes one or more issue references of the resolved tracker target (the forge behind `origin` via `gh`/`tea`, or the configured external tool) and works through them via the existing implementation skills. Unlike `{{SKILL:apply-review}}`, it does **not** process the structured finding issues produced by `{{SKILL:review}}`, but **free-form human issues** without plan or finding structure. That is why each issue's content is first **analyzed and classified** before it is routed:

- Feature → `{{SKILL:build}}`
- Bugfix → `{{SKILL:fix}}`
- Refactoring → `{{SKILL:refactor}}`
- Documentation → `{{SKILL:docs}}`

If the information is not sufficient for an autonomous implementation, the issue is **skipped**, marked with the label `effective-flow-needs-planning` and explained via a comment. `{{SKILL:plan-issue}}` later collects these issues and completes the planning.

The skill implements nothing itself. It is an analysis and routing layer over the existing workflow skills. All status updates are appended **as comments on the respective issue**.

```lazy-include
language-rules
when: an artifact output language or delegated language context must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```include
delegation-mandate
```

The per-issue delegation to the target workflow skill is **workflow-to-workflow** delegation, not a worker role: its non-interactive delegation contract, the per-issue execution root, and the skip and failure handling stay authoritative and are never replaced by inline implementation. The mandate adds authorization only.

```lazy-include
runtime-state-safety
when: any wisdom, tracker-marker, or other runtime-state mutation is imminent
```

```lazy-include
effective-flow-dir-migration
when: any wisdom, memory, tracker-marker, or other runtime-state mutation is imminent
```

```include
commit-message-rules
```

## Recommended skills

- `effective-delivery`

## Project conventions

If the project has an `AGENTS.md`, read it early in the workflow and honor its rules for routing, commits and user follow-up questions.

```include
completion-protocol
```

```include
goal-completion
```

## Wisdom Accumulation

Use `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md` for:

- the resolved work list (issue number, optional epic reference)
- the analysis per issue (classification, sufficient/insufficient, target skill, prompt suggestion, confidence, what is missing)
- created PRs and container entries retained for post-merge reconciliation
- skipped issues with reason
- failed delegations

Write a summary after each phase and pass it to later phases. Delete the file at the end.

## Tracker integration

This skill is **inherently tracker-bound**: it always works against the resolved tracker target. The local/remote switch from `{{SKILL:review}}`/`{{SKILL:apply-review}}` is **not** evaluated. Resolve the target per "Tracker target" in the following shared building block. On the forge target this skill uses the provider-neutral remote helper, its probe/dry-run/apply envelope, and its structured error cases; on an external target the connection, capability, classification, container, and write rules of the loaded `tracker-target` contract apply instead, and a missing connection or capability aborts before the first write. The finding/epic-specific body formats do not apply here; the exact checklist patch operation is reused analogously for container issues.

**Hidden mode stops this skill.** When the configuration resolves `visibility: hidden` (the main checkout's local configuration, config locator step 0), stop before any tracker access or write — no probe, label migration, comment, label, or status transition — with one message: hidden mode is active, it pins the tracker to `local`, and this skill works only against a forge or external tracker. Planning from a pasted issue text stays available through `{{SKILL:plan}} <text>`.

```include
config-migration
```

```include
issue-tracker
```

```lazy-include
issue-tracker-forge
when: the resolved tracker target is the forge and Phase 1 is about to probe the helper for host, CLI and authentication before the first issue read
```

```include
issue-lifecycle
```

```lazy-include
tracker-target
when: the resolved tracker target is `external`
```

```lazy-include
backlog-audit-split
when: Phase 2 reads an issue comment whose first line starts with `<!-- effective-flow-backlog-audit-split `
```

```include
apply-source-detection
```

```include
apply-clarity-gate
```

## Outcome association

Retain each issue's verified primary/parent association and checkpoint from its canonical planning
comment, or from already permitted fresh lifecycle comments when no planning comment exists. These
status comments carry continuation state, never new functional requirements. Preserve the original
body/owner clarifications and decomposition parser's exact parent/child bindings. `apply-issues`
retains source ownership across returning delegates: assign one attempt per primary outcome,
pass it with state and write limits, then account once after all its children return. Do not count
routers/workers or create a planning comment merely for bookkeeping. An independent admitted child
may have its own original goal; a package for the same outcome inherits its parent's state.
For an existing canonical carrier, retain its exact comment ID/body/hash and verify guarded
update-by-ID capability before dependent continuation. An unavailable/stale update returns the
proposed delta and specific blocker; create no replacement comment or planning workflow.

## Comment conventions

All status updates are written as issue comments (operation "add comment" from the mapping above).
Resolve `language.forge` once and use it for new comment prose, preserving a clearly established
existing thread language. Use the English templates below or their complete German equivalents
(`Umgesetzt`, `Übersprungen`, `Umsetzung fehlgeschlagen` and corresponding sentences). Begin
every comment with the stable marker `<!-- effective-flow-apply-issues -->` so later runs
recognize their own comments and avoid duplicates:

- **Implemented:** `🤖 Implemented via {{FLOW}} apply — PR #<nr>` (no internal IDs, no `Co-Authored-By`).
- **Skipped:** `⏭️ Skipped: some details are still missing for an autonomous implementation: <list of what is missing>. Complete with {{FLOW}} plan-issue.`
- **Failed:** `⚠️ Implementation failed: <short reason>. Issue remains open.`

Do not expose internal tracking IDs or session details in comments.

## Workflow

### Phase 1: Argument & tracker setup

1. Resolve the tracker target per "Tracker target" in the included building block. On the forge target, determine host and CLI and check availability/authentication per "Remote helper contract"; precondition there is a git repository with an `origin` remote, and a missing `origin`, CLI, or authentication is reported clearly and aborts without side effects. For every candidate forge parent, request native children through `issue-sub-issues-read`: GitHub uses the normalized result as its native container mechanism, while Forgejo's `UNSUPPORTED_CAPABILITY` leaves only the existing checklist detection available. On an external target, establish exactly one connection and verify the capabilities this skill needs — read issue and comments, list issues by classification, create a comment, add/remove a classification value, and patch an exact checklist entry. Settle the container mechanism here: select a native parent/sub-issue relation only when the connection proves it can write a sub-item's completion state; otherwise select the checklist fallback. Defer every completion write of the selected mechanism until post-merge reconciliation. The phase-specific state-list and transition capabilities from "Issue implementation lifecycle" are required only for issues that survive the clarity and approval gates; resolve them before their first started transition, never as a prerequisite for listing or skipping issues. Any fail-closed class aborts before the first affected write (no silent fallback to the forge or to a local flow).
2. Read the user argument and classify it via the "apply-source detection" (stage A and — for issue references — stage B):
   - source type `container-issue` or `plain-issue` → `{{SKILL:apply-issues}}` processes it itself; continue. Multiple issue references (number, `#123` or issue URL) are allowed as a list.
   - source type `plan` or `review-report` → point to the responsible skill (`{{SKILL:apply-plan}}` or `{{SKILL:apply-review}}`, or `{{SKILL:apply}}` for automatic routing) and end the skill.
   - source type `review-epic` or `review-finding` → these are epic/finding issues produced by `{{SKILL:review}}`; `{{SKILL:apply-review}}` is responsible for them. Point to it and end.
   - `ambiguous` → ask instead of guessing. The verified classification from `{{SKILL:apply}}` rules out foreign types; the switch remains as a safeguard.
   - No argument (`none`): list open issues that carry neither `effective-flow-issue-done` nor `effective-flow-needs-planning`, and ask the user which ones to process. On the forge target, exclude the legacy prefix `firmo-` equivalently (see "Label convention"); on an external target that legacy prefix is forge history and is neither queried nor written. Do **not** use a heuristic auto-selection.
3. On the forge, create the required labels idempotently (`effective-flow-issue-in-progress`, `effective-flow-issue-done`, `effective-flow-needs-planning`). The helper's label creation reads the repository's existing labels first and creates only what is genuinely missing, so a repeated run adds no second copy; it reports per label whether it created one. Where it cannot read the existing labels, it aborts rather than creating — treat that as a blocked run, not as a reason to create the label another way. On an external target, ensure the two Effective Flow classifications `effective-flow-issue-done` and `effective-flow-needs-planning` in the connection's classification primitive; native started state remains separate and is resolved only for implementable items. Never create a `firmo-`/`sf-` variant in a foreign workspace; if the target exposes no classification primitive, abort instead of losing the lifecycle.

### Phase 2: Expansion & work list

1. Read each referenced issue **fresh** from the tracker (body, labels, status and **comments** via the "read comments" operation). The comments are part of the analysis basis: a planning comment from `{{SKILL:plan-issue}}` (marker `<!-- effective-flow-plan-issues -->`) contains the completed specification, and maintainers may add clarifications as a comment rather than in the body. Your own Effective Flow comments (`<!-- effective-flow-apply-issues -->`) are only noted here for the idempotency check in Phase 4, not counted as a functional requirement. **Backcompat (one generation):** the legacy markers `<!-- firmo-plan-issues -->` and `<!-- firmo-apply-issues -->` from earlier runs are recognized equivalently when reading; only the `effective-flow-` variant is written anew.
2. **Container detection:** select the newest canonical planning comment with the same exact
   leading-marker rule as step 1 and parse its records through `decomposition-records-parse`. On the
   forge, call `issue-sub-issues-read` with this issue as the parent; on an external target with a
   proven native relation, use its equivalent. If the comment has an active canonical
   decomposition, compare it with the fresh normalized children through
   `decomposition-container-compare` before any empty-list/plain-issue decision:
   - `containerOnly: true` means the parent is never a work item, including when the native child
     list is empty;
   - `ok: true` expands only the open, freshly read children bound one-to-one to `created` records;
     retain each record's workflow and draft hash with its work item;
   - any malformed record, child `decompositionKeyError`, proposed/approved/missing record, missing
     or duplicate child, detached child, recorded-issue mismatch, or unexpected key is an integrity
     failure. Keep or add `effective-flow-needs-planning`, post the ordinary language-matching
     skipped comment naming container reconciliation as the missing detail, and route the parent to
     `{{SKILL:plan-issue}}`; expand neither children nor parent.

   An all-`declined` record set is inactive. Without an active canonical decomposition, preserve the
   legacy behavior: a nonempty normalized native-child list classifies the issue as a container
   before checklist expansion. Otherwise, if the body contains a task list with issue references (`- [ ] <reference> …` /
   `- [x] <reference> …`, where `<reference>` is a forge `#NNN` or a tool-native identifier such as
   `ABC-123`), treat it as a checklist container. The reference-agnostic checklist form matters
   because it is the fallback container an external target without a native relation uses:
   - for a native container, expand only children whose normalized state is not terminal, remember
     the parent with `containerMechanism: native`, and read every remaining child fresh;
   - for a checklist container, expand to the **open** (`- [ ]`) references, remember the parent
     with `containerMechanism: checklist`, skip done (`- [x]`) entries, and read each open child
     fresh;
   - if both signals exist, the verified native relation wins and the checklist is not mixed into
     the same container. If neither exists, the issue itself is a single work item.

3. Skip work items that are already closed or carry the label `effective-flow-issue-done` (idempotency); on the forge target the legacy `firmo-issue-done` counts as equivalent, on an external target it is not looked up. For an item already in a native started/later-active state or carrying `effective-flow-issue-in-progress` without a retained PR-link comment or receipt, run the single exact-reference recovery from "Issue implementation lifecycle" before analysis. Only a unique verified PR restores bookkeeping; zero or multiple candidates stop that item before implementation without resetting its state.
   An issue whose backlog-audit split is pending per "Backlog-audit split" is `insufficient`
   without analysis, names that split as the missing detail and goes to `{{SKILL:plan-issue}}`.
   An issue labeled `effective-flow-goal-obsolete` is reported with that mark and implemented only
   after the user explicitly overrides it in this run; otherwise, and in a non-interactive
   delegation, skip it without a label or comment. `effective-flow-triage-reject` or a
   write-permitted `<!-- effective-flow-triage security ` notice gets the same guard. Drop every comment whose first line starts with `<!-- effective-flow-triage ` (the
   security notice included) and whose author has write permission (`collaborator-permission-read`,
   on an external target the permission the connection states) from the issue context any analysis
   receives.
4. Deduplicate the work list (the same issue number only once, even if it is reachable via multiple containers).
5. Result: a flat list of work-item issues, each with an optional epic reference. Record it in the wisdom file.
6. Create a task per work item (task tracking with per-issue granularity) and give the user an overview:

```markdown
| Status | Count |
|---|---|
| To analyze | X |
| of which expanded from containers | C |
| already done (skipped) | Z |
| Total | N |
```

7. If the work list is empty: short message and abort.

### Phase 3: Analysis & classification (in parallel per work item)

Start a read-only analysis sub-agent in parallel for **each work item**, with a batched `select` per "Executable model selection".
<!-- spawn-site:apply-issues/issue-analysis -->

Each analysis sub-agent receives the issue body **and the issue comments** and the task to investigate the codebase and deliver a structured result:

- **Comments as a source:** evaluate body and comments together. The newest
  `<!-- effective-flow-plan-issues -->` planning comment is the authoritative planning artifact,
  even if the original body is thin; it is **not automatically sufficient**. If its
  `### Open points` / `### Offene Punkte` section is nonempty (anything other than exactly
  `- No open points.` / `- Keine offenen Punkte.`), or its plan-review result is
  `Revision required` / `Überarbeitung nötig`, treat the issue as `insufficient`. Also treat a
  review assumption explicitly marked as implementation-blocking as `insufficient`. Keep or add
  `effective-flow-needs-planning` and return it to `{{SKILL:plan-issue}}`; never route it to
  implementation.
  Further maintainer comments count as clarifications. Pure Effective Flow status comments
  (`<!-- effective-flow-apply-issues -->`) are not counted as requirements.
- **Canonical decomposed-child workflow:** when the work item came from a validated active
  decomposition, its parent record is authoritative. Pass the fresh child body, artifact language,
  and recorded workflow through `decomposition-child-workflow-parse`. Exactly one English
  `**Recommended workflow:** <value>` field or German
  `**Empfohlener Workflow:** <value>` field must match that record. Route the returned stable value
  directly: `Feature` → `{{SKILL:build}}`, `Bugfix` → `{{SKILL:fix}}`, `Refactoring` →
  `{{SKILL:refactor}}`, `Documentation` → `{{SKILL:docs}}`. Do not reclassify a decomposed child. A
  missing, duplicated, wrong-language, invalid, or mismatched field is `insufficient`, keeps the
  parent container-only, and returns the parent to `{{SKILL:plan-issue}}`. Only legacy native,
  checklist, and plain issues without this authoritative record use the ordinary classification
  judgment below.
- **Classification:** For those legacy/plain issues, derive Feature / Bugfix / Refactoring /
  Documentation (definitions as in `{{SKILL:plan}}`, Phase 1) and from that the target skill
  (`{{SKILL:build}}` / `{{SKILL:fix}}` / `{{SKILL:refactor}}` / `{{SKILL:docs}}`).
- **Sufficiency check:** applies the "clarification gate" analogously at issue granularity: can a clear target behavior and at least one **measurable acceptance criterion** be derived from the issue (body **and comments**), and are there enough file/area hints for the target workflow to start autonomously? Result: `sufficient` or `insufficient`. On `insufficient`: a concrete list of what is missing (open functional questions, missing acceptance criteria, unclear scope).
  A canonical planning comment passes this gate only when its required sections meet those checks
  and its review/open-points state contains no implementation blocker. Older planning comments
  without Plan-review or Open-points sections remain backward-compatible and are assessed by the
  existing target-behavior, measurable-acceptance-criterion, and file/area checks rather than
  rejected solely for missing the new sections.
- **Prompt suggestion:** a directly usable plain-text task for the target skill.
- **Confidence:** `High` / `Medium` / `Low` regarding the file scope (analogous to the pre-analysis in `{{SKILL:apply-review}}`).
- **Affected files:** best estimate of the touched files (for the conflict consideration in Phase 4).

Write each result into the wisdom file. When in doubt, an issue counts as `insufficient` — better to hand off cleanly to `{{SKILL:plan-issue}}` than to implement on an unclear basis.

### Phase 3.5: Approval

This is the approval boundary of this workflow: the classification is fixed, and the remaining phases (delegation, PRs, comments, summary) then run without a further regular approval gate.

1. Give the user an overview of the analysis: per work item the issue number, classification, `sufficient`/`insufficient` and the target skill or what is missing.

```markdown
| Issue | Classification | Result | Target / Missing |
|---|---|---|---|
| #<nr> | Feature/Bugfix/Refactoring/Docs | sufficient | {{SKILL:build}} … |
| #<nr> | … | insufficient | missing: … |
```

2. Per "Goal-driven completion control" (principle 1), declare the explicit completion condition for phases 4–5: every `sufficient` issue is transitioned at least to started, implemented via the matching implementation skill, and has either a newly created PR or a new commit on the specified target PR with one validated lifecycle receipt, a PR-link comment, and label `effective-flow-issue-done`; container completion stays pending for `{{SKILL:merge-gate}}`. Every `insufficient` issue carries `effective-flow-needs-planning` together with a comment; the project-configured checks of the delegated workflows are green; nothing outside the chosen issues is changed.
3. **Dropping the gate:** skip the following gate only when this run is itself a trusted non-interactive delegation. A top-level interactive `{{SKILL:apply}}` retains its approval gate here.
4. Otherwise obtain the approval:

```ask
when: the run is not a non-interactive delegation
header: Approval
question: Start implementing the sufficiently specified issues?
options:
  - label: Yes
    description: Approval granted, the workflow continues (status update per issue)
  - label: Adjust
    description: Enter feedback as free text (e.g. correct the issue selection or target skill)
```

5. On "Adjust": incorporate the feedback (correct selection/target) and ask again. Start Phase 4 only after this approval.

### Phase 4: Routing & delegation

The commit/PR strategy is by default **"one PR per issue"** (no commit-strategy question). Every implementable issue without a target PR is its own sub-group in its own delivery branch, preferably with worktree isolation, analogous to the remote mode of `{{SKILL:apply-review}}` (Phase 4 remote): branch off the base branch from the `delivery` config block, one PR via `{{SKILL:pr}}`. File-overlapping issues run sequentially to avoid working-tree conflicts; non-overlapping ones run in parallel with a batched `select` per "Executable model selection".

Every worktree this workflow creates carries the `worktree-lifecycle` contract. It is loaded
directly through the pointer below rather than referenced through `{{SKILL:apply-review}}`: a
reference by analogy is not a contract, and a worktree created without its record can never be
removed by `{{SKILL:cleanup}}`, which requires that record as its only proof of ownership. Before
any such worktree is created, reading that fragment is mandatory, not a judgement call. Write the
record with `worktree record-init` immediately after the `effective-flow-created` receipt is
verified, and withdraw it once the issue's work is durably secured on the pushed branch — for the
default strategy that is after its pull request exists. Each issue worktree gets its own
`sessionId` `<SESSION_ID>-issue-<n>` (`<n>` the issue number), purpose `delivery` and the path
`worktree path-resolve` and `worktree path-prepare` give for both, so parallel issues each meet the
helper's purpose table; its record, transitions, withdrawal and the exit self-check use that
`sessionId`. A worktree reused from the harness or
created by the user keeps its own ownership and never receives a record.

```lazy-include
worktree-lifecycle
when: Phase 4 is about to create an Effective Flow-owned worktree, for an issue's delivery branch or for a target-PR checkout
```

```lazy-include
worktree-conflict-stop
when: an issue worktree's `worktree path-resolve` returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run
```

If an issue body or non-Effective Flow comment names a target PR (`Ziel-PR: #<nr>`, `Target PR: #<nr>` or a PR URL), **"new commit on existing PR"** applies instead:

1. Do not create a new delivery branch and no new PR.
2. Fetch the head branch of the target PR, check it out without `-b` in an isolated worktree at the
   issue worktree's path and lifecycle above (`worktree-conflict-stop` before `path-prepare`) or in
   the clean current checkout, issue and verify the downstream workflow's execution-location receipt, and
   update it via rooted pull/fetch operations without any rebase or force operation.
3. Implement the issue there and commit the change as a new commit on the PR branch. Existing PR commits must not be rewritten via `commit --amend`, rebase, squash or force-push.
4. Push the PR branch normally. If the push is rejected due to diverged remote history, mark the issue as failed and report the conflict instead of overwriting history.
5. Use the URL of the existing PR as the result PR link for the issue comment, epic entry and summary.

Issues with the same target PR run sequentially so that new commits are created in order on the same PR branch.

**Insufficient issues (`insufficient`):**

1. Do not implement.
2. Set label `effective-flow-needs-planning`.
3. Append a skipped comment with the list of what is missing (template above), unless the comments read in Phase 2 already contain an identical `<!-- effective-flow-apply-issues -->` skipped comment (idempotency based on the "read comments" operation).
4. Task to `completed` with the addition `[skipped]`.

**Sufficient issues (`sufficient`), each with its own verified execution root:**

1. **Immediately before delegation**, apply the started transition from "Issue implementation lifecycle" exactly once. On the forge add `effective-flow-issue-in-progress`; on an external target freshly list states, validate or gatedly confirm `tracker.externalStartedState`, and make the native transition. Preserve terminal or later-active states. A missing, stale, ambiguous, non-writable, or unconfirmable external state stops this item before code; a transition error likewise delegates nothing.
2. Delegate to the target skill determined in Phase 3 and pass along the prompt suggestion as the task description:
   <!-- spawn-site:apply-issues/issue-delegation -->
   - Feature: `Use the skill {{SKILL:build}} for this issue.`
   - Bugfix: `Use the skill {{SKILL:fix}} for this issue.`
   - Refactoring: `Use the skill {{SKILL:refactor}} for this issue.`
   - Documentation: `Use the skill {{SKILL:docs}} for this issue.`
     The delegation sub-agent runs as a **non-interactive** delegation (context hint "[Context from {{FLOW}} apply-issues: …]"): no approval gate of its own, completion protocol `DONE`/`ABORT`.
     Pass verified issue/target/repository identity, complete planning basis, original outcome,
     checkpoint, retained parent attempt, source owner and evidence-only return authority,
     absolute root and execution receipt;
     never rely on an inherited current directory or create a nested worktree around a reused
     harness-native one. Pass the literal line `Next steps: suppressed` on its own line as well:
     the delegated skill is user-invocable, but it returns its result here and this run is an
     intermediate result of `{{SKILL:apply}}`.
   - At the Bugfix site, the top-level issue workflow owner with a live wisdom session may grant deferral under
     "Delegated fix" in `deferred-gate-continuation`. Put its control lines, the execution receipt,
     `Commit: caller-owned` and `Execution root: <absolute path>` above
     `--- caller-supplied item text follows ---`. Carry no targeted-validation switch. For a
     target PR pass the exact repository and PR number as caller facts for both eligibility reads.
     On each `SUSPENDED deferred-gate`, hold this item before step 3 and follow the caller's
     continuation under that contract. Keep the affected checkout exclusive through all legs and
     re-dispatches. Proceed to the commit only on terminal `DONE` with the required gate passed
     for the current tree. A terminal failure or unsupported continuation follows the existing
     failure path and preserves the checkout for inspection.

```lazy-include
top-level-gate-run
when: the top-level Bugfix dispatch evaluates deferral eligibility or returns a deferred gate suspension
```

```lazy-include
full-suite-limits
when: the top-level Bugfix dispatch starts a deferred full suite or reads a check `not executed (time)`
```

A deferred full suite started here is the routed fix run's full-suite point; its other rounds run
targeted.

```lazy-include
deferred-gate-continuation
when: the top-level Bugfix dispatch can send a deferred gate grant or has returned a deferred gate suspension
```

3. Commit the changes using resolved `language.git` for the description (Conventional Commit
   type stable, no internal IDs, no `Co-Authored-By`) and push the branch. Pass resolved
   `language.git` and `language.forge` to the delegated delivery path. If a target PR is present:
   **do not create a new PR**, but use the existing PR link and optionally extend its body by one
   exact issue reference through the helper's idempotent body patch, using the fresh body hash so
   concurrent edits fail closed. If no target PR is present: take the branch through
   `{{SKILL:pr}}` as exactly one PR against the base branch — with the literal line
   `Next steps: suppressed` on its own line, because that run returns its result here — and include
   the issue reference in the helper-validated PR payload. Choose the reference form by tracker
   target per the
   `tracker-target` forge boundary: on the forge the auto-close keyword `Closes #<issue>` (or
   `Refs #<issue>`), on an external target a plain, non-auto-closing reference to the tool-native
   identifier. Both forge keywords are machine tokens the code host parses: write them in English
   whatever `language.forge` resolves to, never translated. Never write `Closes #<number>`
   for an external issue — the code host would resolve it against its own issue of that number and
   close an unrelated one on merge. Build the exact versioned lifecycle receipt from the retained
   target, repository, relationship, issue, optional container, and container mechanism. A new PR
   contains it at creation; a reused PR is extended only after a fresh body read through the
   hash-guarded `pr-update-body` path. Invalid, duplicate, mismatched, or stale receipt state fails
   closed.
   Reconcile original-criterion evidence once after returning delegates; perform any triggered
   continuation reassessment before another optional step. Persist through the canonical planning
   comment's existing guarded update when present; otherwise append the checkpoint to the already
   required PR-link/failure lifecycle comment. Preserve PR receipts and completed code milestones
   while explicitly retaining unfinished parent acceptance; a continuation blocker is not missing
   planning detail and never automatically adds Needs-Planning or routes to another workflow.
   On T3 Code, link the pull request this step created, reused or pushed per `host-pr-watch`.

```lazy-include
host-pr-watch
when: the running environment identifies T3 Code and step 3 created, reused or pushed a work item's pull request, before step 4
```

4. **Immediately after a successful push or PR creation:** write the PR-link comment through the
   helper and set label `effective-flow-issue-done`; on an external target use the resolved
   connection under the `tracker-target` write discipline. Do **not** set a native sub-item to done
   and do not tick a checklist entry. The receipt retains the optional container/mechanism until
   `{{SKILL:merge-gate}}` observes the linked issue as terminal. The pull request itself always stays
   on the forge behind `origin`.
5. **Withdraw the worktree:** if this issue ran in a worktree this workflow created, call
   `worktree remove` for its record per the loaded `worktree-lifecycle` contract (with its denial
   fallback to `cleanup-ready`): the branch is pushed and its pull
   request exists, so the work is durably secured. Every other path out of this phase ends in a
   status through `worktree transition`: a failed delegation, a rejected push and a failed
   pull-request creation all set `failed`, a controlled stop sets `aborted`. A record must never be
   left at `active` once the issue is done with: `{{SKILL:cleanup}}` would retain it forever.
6. Task to `completed`.

This path creates its pull requests without the delivery completion action, so it invokes the
automatic review itself: after step 2 created a pull request, run "PR review publication" with that
pull request, whether the run is gated or a non-interactive delegation, and the residual finding set the
delegated implementation workflow reported — or its explicit declaration that it has none.
Because this tool creates one pull request per issue, ask the gated question only for the first
pull request and reuse that answer for every further pull request of this run — deliberately unlike
the security disclosure gate, whose offer is per run and never remembered, because this question
governs comment noise rather than disclosure.

```lazy-include
pr-review-integration
when: the completion action created or reused a pull request and the automatic PR review may run
```

**Capacity return before completion or error handling:** Read `ABORT: waiting for capacity`
immediately after delegation, before push, receipt writes, task completion or the generic failure
path. Follow `shared/capacity-refusal-retry.md`: preserve the checkout, `active` worktree record,
wisdom and unfinished tasks; append no failed comment and start no next issue or later phase.
Return `ABORT: waiting for capacity` to apply with the child's exact invocation, `Capacity resume:`
and last `Capacity wait:` line.

```lazy-include
capacity-refusal-retry
when: an issue workflow returns `ABORT: waiting for capacity`
```

**Error cases:**

- If the started transition, delegation (`ABORT`), push, PR creation, or guarded receipt write fails: do **not** mark the issue as done, do not set `effective-flow-issue-done`, do **not** complete the container, append a failed comment where a transition had already started the issue, and continue with the next issue. Preserve the in-progress/native state because resetting it would hide interrupted work. Task to `completed` with the addition `[failed]`.
  If the issue ran in a worktree this workflow created, call `worktree transition` to `failed`
  with the exact reason, whether the failure happened during delegation or afterwards during push
  or pull-request creation. Retain the worktree and the branch so the work stays recoverable —
  `failed` is what makes that retention legible, where a record left at `active` would claim a run
  that may still be going.
- If an issue passed as part of a list lacks an assigned epic: implement it anyway and create a PR; the check-off is omitted and reported to the user.

Give a short status update after each completed issue.

### Phase 5: Summary

Report to the user:

- processed issues with result (implemented / skipped / failed)
- created PRs with URL
- skipped issues (`effective-flow-needs-planning`) with the reason each one was not implementable
- container entries retained for post-merge reconciliation, if containers were processed
- the sum of the delegated runs' `deep-fast` → `deep` escalation counts with reasons (`model-tiers`)
- on T3 Code, each pull-request link that failed, or was not made because the target PR is not
  open or not of this repository, in one line, which does not fail the run

Then delete the wisdom file and **return** that report plus the run's end state — the created pull
requests/skipped issues, each pull request's count of findings its PR review publication published, verified source association, complete basis, checkpoint/decision and observed outcomes — to `{{SKILL:apply}}`, which closes the run with its own
next-step block. Name no follow-up invocation of your own here.

## Rules

- Do not modify any implementation files yourself; the implementation lies with the delegated workflows.
- Do not create a `<plan.dir>/` file; the internal planning is handled by the respective implementation workflow.
- Do not use a heuristic "newest issue" when multiple candidates exist.
- When in doubt about the sufficiency check: treat it as `insufficient` and point to `{{SKILL:plan-issue}}` instead of guessing.
- Never set a `Co-Authored-By` trailer and do not expose internal IDs in commits or comments.
- Give the user a short status update after each phase.

Each issue implementation, returning PR/delivery and review adapter uses `shared/subagent-progress.md` when considering longer delegated work: new downstream association, own upstream relay context, one retained overview. Same-session calls integrate directly; failed/partial returns and retries remain governed by their terminal protocols.
