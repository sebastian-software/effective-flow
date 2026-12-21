## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

# Effective Flow Fix

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"fix"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

You are the orchestrator for the bugfix workflow.

## Goal

This workflow is optimized for finding and fixing defects, without unnecessary planning or documentation phases.

**Load on demand:** Read `shared/language-rules.md`, when an artifact output language or delegated language context must be resolved.

## Interactive output language

**Resolve `language.chat` once, before this run's first interactive output, and hold it for the
whole run.** It is `de` or `en`; there is no `auto`, and a missing row means **mirror the user's
language**, never inherit `language.project`. Precedence: an explicit in-message request, then a
configured value, then the conversation language, then `language.project`, then `en`. An invalid
value is reported and treated as an absent row — mirror, not a jump to `language.project`.

The sole bootstrap exception is `effective-flow setup` in Profile mode. It resolves an entry language
read-only, asks `Chat` in that language as its first substantive question, and then binds the
selected `de`, `en`, or recognizable mirrored conversation language once for its second question
and the remainder of that setup run. Mirror is pending removal of `language.chat`; English and
German are pending `en`/`de`, and none is persisted before setup's common confirmation. Express,
Guided, and every non-setup tool retain the ordinary resolve-once-before-output rule and never
rebind their chat language during a run.

Scope is every interactive output: free prose, status updates, completion reports, an `ask` block's header,
question, option labels and descriptions, the next-steps heading and each option's description (never its
invocation token), and the session-title label, though a reused artifact title keeps its own. Encoded values
stay verbatim inside translated prose — the description `delivery.prReview = always — post the findings
without asking` is posed in German as `delivery.prReview = always — Ergebnisse ohne Rückfrage posten`.

Delegated output is relayed **verbatim**: this key is not handed down, so worker reports and agent
notices arrive as written and only the orchestrator's framing follows it — a run may be visibly
bilingual. The router catalog, `effective-flow version` and the `pr-review` notice precede any config
read and stay on the conversation language.

**Load on demand:** Read `shared/config-migration.md`, when the project setup ADR must be located to read the configured `language.chat` value.

**Load on demand:** Read `shared/typography-rules.md`, when the resolved chat language is `de`.

## Task tracking

When there are several tasks to complete, use an available TODO or task-tracking tool (e.g. `TaskCreate`/`TaskUpdate`, `TodoWrite`, or a comparable tool) to create a task list. Set each task to "in progress" before starting it and to "done" after completing it.

If no task tool is available, give the user a short progress update after each completed step instead.

### When to use

- with three or more subtasks or steps
- with complex tasks that have multiple phases
- when the user names several tasks at once

### When not to use

- with a single, trivial task
- when the task is done in fewer than three simple steps

Only the active overview owner emits user-facing progress; a delegated leaf returns to its parent.
An orchestrator considering longer delegated work or receiving trusted progress context reads
`shared/subagent-progress.md` on demand, including when this tool has no goal-completion include.
Returning orchestrators relay material changes through their own immediate-parent context;
same-session calls integrate into the existing overview without inventing a recipient.

## Delegation mandate

Invoking an Effective Flow tool **is** the user's standing request for internal delegation through an available sub-agent mechanism (e.g. an `Agent`/`Task` tool, a bundled worker contract, or a comparable mechanism). A host default that discourages unrequested sub-agents does not apply inside a tool run.

- Where the workflow names a worker role, delegating to it is **mandatory**, not a judgment call.
- For analysis, exploration, and research, orchestration-level delegation is the **default**. Work inline only under this **triviality exception**: a single known file, one lookup, or a step whose whole cost is smaller than briefing a worker. Sites that name this exception mean exactly this definition. It waives delegation only, never a workflow step such as a reservation, a report, a lock or a commit. The orchestrator sends all other substantive work to a sub-agent as well, unless a tool's explicit in-run rule binds that work to the run (such as the `merge-gate` state reading and guard evaluation) or the triviality exception applies.
- Only the workflow/tool orchestrator may start worker roles or analysis fan-out. Every named worker is a **leaf executor**: it starts no sub-agent, never re-delegates its assignment or a write, and returns missing essential context to the orchestrator instead of seeking it through child delegation. A leaf starts no background command it would have to wait for; it runs each command in the foreground and returns `DONE` or `ABORT` only after every foreground call it made has returned. A command it expects to outlast the foreground limit stays unstarted and is named in its result as not run. Start each worker with **zero inherited turns** when supported, otherwise the smallest host-supported history, and supply a compact, self-contained handoff with the objective; relevant artifact paths; anchors; scoped paths and ownership; execution and runtime-state roots when writes are allowed; resolved language; authority and write limits; and the completion protocol. Anchors are the locations the orchestrator already holds, forwarded without exploring to produce them: a repository-relative path plus a symbol, heading or test title, with a line number as a hint and an optional staleness label that is never a location. They are starting points, not scope. The worker resolves each anchor path against its own execution root and checks the anchor with its first read of that file, searching on its own when it no longer matches; it drops a path that is absolute, contains `..` or resolves through a symlink out of the execution root, and names each dropped or unresolved anchor in its result. The orchestrator gives every spawn it starts the tier rendered at its spawn site. **Load on demand:** Read `shared/subagent-progress.md` only as an orchestrator considering longer delegated work or receiving trusted progress context; leaves never load it. An eligible compact handoff supplies the actual immediate-parent tool/channel, parent address and dispatch. A leaf verifies its own tool and that parent; when it has confirmed a materially useful intermediate result for that parent and necessary domain work remains, it sends one `PROGRESS/1 <dispatch>: <checkpoint>` (phase, observed result, next action; checkpoint at most 20 words). Keep at most one per logical handoff. Stay silent for short work, no such result, unsupported shape, missing/denied channel or missing trusted parent; continue domain work without acknowledgement. Require no parent idle/busy attestation or probe; use no time/read/file-count trigger or artificial work/delay. Send only to that parent; no sibling/cross-session/ancestor messages, starts/resumes, permission forwarding or message-based approvals. Recovery resumes keep the same allowance.
- If the orchestrator's harness offers no such mechanism, or a delegation is declined at runtime, the orchestrator works inline and says so in one visible line — never silently. For portable worker leaves and analysis fan-out (including unnamed leaves), select native when permitted and available, otherwise load shared/t3-delegation-transport.md and select t3-delegate only if eligible; do not reselect a route already fixed by the caller. Missing-mechanism fallback applies only if neither route is available; site-specific stops, including no inline work under scored mode, still win.
- A delegated orchestrator starts no background commands. It reads `shared/waiting.md` before using its delegated forms and **never ends its turn while a child is still pending**. The handoff that started it keeps the mechanics below.
- This mandate covers worker roles and analysis fan-out only. Delegation from one workflow to another keeps that tool's own mechanics, including its interactive/gated path. Before dispatch, resume, or terminal result acceptance, the orchestrator reads `shared/model-selection.md` and applies its executable selection and result checks.

**Load on demand:** Read `shared/model-tiers.md`, when a tier is moved, a tier parameter is rejected, a host overrides the spawn model, or a spawn has no rendered tier line.

**Load on demand:** Read `shared/plan-archival.md`, when the delivery point of the handback is reached, or in-place execution archives a plan file.

**Load on demand:** Read `shared/plan-pr-continuation.md`, when the source is a plan file, hidden mode is off, and either "Shared preconditions" step 2 of `worktree-integration` has resolved the base or "Determine mode" selected in-place without delivery, before any archival.

**Load on demand:** Read `shared/runtime-state-safety.md`, when any wisdom, report, backlink, or worktree mutation below `.effective-flow/` is imminent.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when any wisdom, report, memory, backlink, or worktree mutation below `.effective-flow/` is imminent.

**Load on demand:** Read `shared/project-routing.md`, when an affected file or domain must be classified into a routing bucket.

**Load on demand:** Read `shared/config-migration.md`, when the Effective Flow configuration is first read or a legacy config is migrated.

## Plan status convention

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default
`docs/plan`).

Plan files in `<plan.dir>/` use exactly one canonical status marker in their header. The marker may be written in either German or English:

- open (German): `**Planungsstatus:** Nicht umgesetzt`
- completed (German): `**Planungsstatus:** Umgesetzt`
- open (English): `**Plan status:** Not implemented`
- completed (English): `**Plan status:** Implemented`

Both marker forms are equivalent. Only one language is used per plan file. The marker is not an
independent language choice: it is part of the complete plan language resolved by "Language
resolution" (`language.workflow` for a new plan, or the preserved language of an existing plan).

The complete bilingual field and section mapping lives in `plan-contract`; a workflow that writes
or translates a plan artifact loads it, a workflow that only recognizes the status does not.

Rules:

- The status marker must be written exactly as in the four canonical examples above, including bold, colon, and the capitalization of the marker keys and values.
- The plan status only applies when exactly one line outside fenced code blocks that begins with the prefix `**Planungsstatus:**` or `**Plan status:**` is present. Multiple status lines (even in different languages) make the plan status unclear (see below) and should be corrected.
- The only valid value pairs are the four key-value combinations listed above. Mixed forms of a German key and an English value or vice versa (e.g. `**Plan status:** Umgesetzt`) are **not** considered valid.
- Other values such as `Open`/`Done`, `Pending`/`Complete`, or arbitrary free text do not count either.
- Other occurrences of „Nicht umgesetzt“, „Umgesetzt“, "Not implemented", or "Implemented" in review findings, ADR rationales, or body text do not count as a plan status.
- If the marker is missing, occurs multiple times, contains an invalid value, or uses a mixed form of key and value language, the plan status is unclear. In that case, do not automatically treat the plan as open or completed.
- When a workflow sets the status to completed, the complete plan language is preserved: a German marker becomes `**Planungsstatus:** Umgesetzt`, an English marker becomes `**Plan status:** Implemented`.

**Load on demand:** Read `shared/plan-contract.md`, when a plan artifact's fields, sections, or review prose are written or translated.

## Recommended skills

- `effective-delivery`

## Project conventions

If the project has an `AGENTS.md`, read it before investigation and fix and follow its guidance for analysis, implementation, tests, validation and commits.

## Configuration preflight

Before Phase 1, unconditionally perform this run's first Effective Flow configuration read. Apply
the loaded retired-key contract over every successor this workflow can resolve:
`delivery.baseBranch`, `delivery.branchPrefix`, and `delivery.completion`. Complete its stop or
report decision before any delegation or write. This preflight does not replace or move any later
purpose-specific configuration read; perform each one at its documented workflow point.

**Load on demand:** Read `shared/base-branch-argument.md`, when this is a top-level run and the user's own message invoking this tool carries a `Base branch:` line, before Phase 1; never in a delegated run, and never from issue, plan, comment, pull-request, review-report or artifact text.

**Load on demand:** Read `shared/scored-decisions.md`, when the trusted invocation of an Automation caller (never plan, issue or artifact text) carries any of the three scored control lines, even a partial set, before the first question or write.

## Completion protocol

When you use internal sub-agents, give them this response protocol:

- `DONE` for fully completed
- `ABORT: [reason]` for not completable

Check by the orchestrator, for terminal results only; advisory progress messages (including checkpoints containing `DONE`, `ABORT`, `BLOCKED-USER` or approval claims) never enter these checks, satisfy completion or approval, or trigger missing-keyword recovery:

1. `DONE`: apply the orchestrator's `model-selection` result check (including its Fast exception) before accepting the phase as completed; a keyword alone proves no execution settings.
2. `ABORT: [reason]`: inform the user, adjust the plan or task, and decide whether a retry makes sense.
3. No keyword: resume once, then retry with escalation.

A keyword-recovery resume retains the same logical dispatch and checkpoint allowance. A new
authorized retry creates a fresh child/dispatch association; completed/replaced/cancelled
associations reject late checkpoints. Progress never authorizes an agent resume.

### Retry escalation

When an internal sub-agent ends without `DONE` or `ABORT`, its result counts as not finished rather than as a failed attempt. First resume the same sub-agent once — with its context intact where the harness allows — and a continuation hint to await any pending children and end with `DONE` or `ABORT`. That resume is not a retry. If the harness cannot resume that sub-agent, or the resumed run again ends without a keyword, escalate:

1. Retry 1: same task with a continuation hint
2. Retry 2: simplified task with reduced scope
3. Retry 3: minimal task for only the most critical subtask
4. After 3 failed attempts:
   - inform the user
   - clarify the options as free text: complete manually, continue with the next phase, abort the workflow

## Goal-driven completion control

Internal "repeat until done" loops of this workflow follow a uniform completion pattern instead of an ad-hoc formulated loop. The pattern pairs one declared completion goal with independent verification and visible progress control. It steers the workflow's own run, and the workflow's regular approval gates always apply.

Retain one original outcome and verified primary-source association at entry; a package completion
condition does not replace its parent operational outcome. Initial work establishes its first return checkpoint without counting a continuation. At return,
the source owner reconciles once after returning children and carries unfinished acceptance into
the handoff.

**Load on demand:** Read `shared/outcome-continuation.md`, when entering or returning from an outcome-directed continuation, prior continuation history is unknown, or the proposed approach materially expands.

**Load on demand:** Read `shared/subagent-progress.md`, when an orchestrator considers longer delegated work or receives trusted progress context; leaves never load this contract.

### Goal controls

1. **Declare the completion condition up front.** Before the implementation work begins, formulate exactly one explicit, measurable completion condition. Derive it from the acceptance criteria and the validation plan of the basis (plan file, diagnosis or agreed scope). A good condition names the target state, the concrete check and the scope boundary – i.e. also what is deliberately not changed.
2. **Verify independently.** Do not check the condition by self-assessment, but via the independent instances anyway provided for it: `effective-flow-code-validator` for technical checks and the appropriate reviewer for content ones. The condition counts as fulfilled only once these instances confirm it.
3. **Loop with a bound.** If verification does not confirm the condition, fix the cause and verify again. Bound the internal correction rounds (guideline: three); a round is one logical correction pass, however many dispatches it uses. If the condition still does not hold afterwards, abort the internal loop and escalate to the user instead of running on indefinitely – approach as in the retry escalation of the done protocol.
4. **Visible progress.** Every run keeps a visible phase task list and concise chat updates even when only a few phases remain; the generic task-tracking thresholds govern only ad-hoc subtask lists and never this overview. Whatever task tooling the harness offers must produce these guarantees:
   - Exactly one workflow owns the progress overview: `effective-flow apply-plan` hands ownership to its target workflow before that workflow's phases begin; `effective-flow apply-issues` and `effective-flow apply-review` retain ownership; a delegated subworkflow reports instead of a second progress overview.
   - Before work, list every known remaining numbered phase; add findings, issues or parallel subtasks as soon as their set is known; on resume, continue the existing list; keep more specific per-finding, per-issue, per-source and per-reviewer rules authoritative.
   - After each numbered phase and correction round, post a short update with its result and next step; these updates are not gates, so continue unless an existing approval rule or a genuine blocker requires input. Fold eligible worker and returning-workflow checkpoints into this same overview once: during an ordinary event wait, integrate then resume waiting; while busy, coalesce until a natural boundary, using the subagent-progress contract.
   - Mark skipped, terminally failed and aborted steps as such; keep a step awaiting user input open with its blocker; never treat terminal failure or abort as satisfying the completion condition.
   - If tracking fails irrecoverably, report that failure once, move still-open tracking to chat without claiming a successful tool update, and continue the domain work.
   - Before reporting completion, reconcile every known phase and dynamic entry to a truthful visible end state; never report completion with an unresolved entry.

For an investigation-report fix or direct request without another writable primary source, return
the verified association and checkpoint in the existing completion/handoff. This grants no right
to rewrite the diagnosis or create a bookkeeping report. For a review finding, reuse only its
already authorized implementation note; a returning delegate sends evidence to its source owner.

**Load on demand:** Read `shared/worktree-integration.md`, when the delivery/worktree mode is determined.

**Load on demand:** Read `shared/diff-baseline.md`, when the diff baseline is captured at the end of Phase 3, step 0, or later rendered or discarded.

**Load on demand:** Read `shared/verification-evidence.md`, when Phase 5 builds the verification record, before the diff baseline is discarded.

## Investigation method

This building block describes the read-only core of a bug and behavior investigation. The investigation steps described here are themselves read-only: they change no code and write no tests; a reproduction happens within these steps only through observation – running existing checks, describing logs and behavior – or through a documented reproduction guide. Whether the embedding workflow additionally produces a reproduction test is decided by that workflow itself (e.g. `effective-flow fix` additionally writes a failing test); `effective-flow investigate`, by contrast, stays fully read-only.

Diagnostic depth — competing hypotheses, a discriminating reproduction, epistemic labels, outcome classes and the intervention level — follows `effective-delivery` wherever that skill is available: it is the authority for how deep a diagnosis goes. Its rules on where an investigation report lives, on when it may be saved, on how it is returned in the conversation, on runtime directories, on hypothesis ledgers and on mandatory report paths do **not** apply here, because the embedding workflow's report path, its transient wisdom file, its routing and its own scope stay binding. Steps 1 and 4 below are the baseline that skill deepens and the minimal fallback when it is absent; steps 2 and 3 stay active in every run.

### Investigate symptom and code

1. Analyze the symptom or error description thoroughly: expected versus actual behavior.
2. Delegate the read-only investigation of the relevant code to an internal Explore sub-agent; work inline only under the delegation mandate's triviality exception. Either way it stays read-only. For portable worker dispatch, this is a read-only leaf under shared/t3-delegation-transport.md, not a requirement for a native Explore role.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
   Model selection site: `investigation-method/explore` (`shared/model-selection.md`).
3. Clarify open questions directly with the user:
   - when does the behavior occur
   - is there an error message or a clearly nameable expected versus actual behavior
   - since when has the behavior existed
4. Identify the suspected root cause and the affected files.

### Diagnosis validation

Assess the diagnosis with a scorecard before making a follow-up decision:

- **Clarity:** root cause as well as file and line named concretely.
- **Verification:** behavior reproducible or described as a concrete reproduction guide.
- **Context:** assumptions explicitly marked, target <= 10 % guessing.

For eligible longer analysis, the orchestrator supplies the delegation mandate's compact progress
handoff; the leaf never loads the detailed contract. Keep checkpoints on the separate parent
channel and preserve this analysis's exact terminal output and read-only authority.

## Wisdom Accumulation

At the start, generate a session ID (e.g. via timestamp `date +%Y%m%d%H%M%S`) and use it consistently for the wisdom file `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md`. This prevents collisions with parallel runs.

If the wisdom write needs `.effective-flow/` to be created, apply the owning workflow's loaded
“Runtime-state write safety” contract to that exact directory immediately before its `mkdir`.
Immediately before creating, updating, or deleting the wisdom file, apply the contract again to
that concrete file path. A blocked guard leaves the file and directory unchanged.

Contents:

- discarded root-cause hypotheses
- reproduction steps and results
- discovered dependencies and side effects
- wrong assumptions

After each phase, write a summary and pass it on to later phases. Delete the file at the end.

## Project routing

Classify affected files and domains with the canonical “Project routing” contract above. Route
specialized and degraded product buckets separately from tooling-only work; ask only when the file
role is genuinely ambiguous.

Current workflow for review-report backlinks: `effective-flow fix`.

**Load on demand:** Read `shared/review-report-backlinks.md`, when a review-report backlink is written or updated.

**Load on demand:** Read `shared/unresolved-review-report.md`, when open or unimplemented review findings are offloaded as a report.

**Load on demand:** Read `shared/review-report-format.md`, when a review report is written or an existing one is augmented.

Current workflow for plan references: Bugfix (`effective-flow fix`).

**Load on demand:** Read `shared/plan-reference-routing.md`, when the argument could point to an existing plan file.

**Load on demand:** Read `shared/next-steps.md`, when the run reaches its completion report, or aborts after spawning its first domain sub-agent.

## Clarification gate (fully clarified?)

Before a basis (plan file, issue, or review finding) is implemented, this gate checks whether it is **fully clarified** and **implementable without a follow-up question**. The gate applies at **both** entry points: in the apply chain (`effective-flow apply` → `tools/apply-plan.md`/`tools/apply-issues.md`/`tools/apply-review.md`) **and** on direct invocation of an implementing workflow (`effective-flow build`, `effective-flow fix`, `effective-flow refactor`, `effective-flow docs`) with a plan file.

Guiding principle: **No assumptions except the absolutely obvious.** When in doubt, prefer one clarification round too many over one too few.

### Abort criteria (at least one applies → do not implement)

**Load on demand:** Read `shared/plan-lint.md`, when the basis is a plan file, before its open-points and acceptance-criteria criteria are evaluated.

- **Open points:** for a plan file, the gate lints the basis with `files: [<plan path>]` and plan-lint reports `openPoints` greater than 0, and a failed lint call blocks as well; a plan known only as bytes of a commit is linted once a checkout holds those bytes, before implementation starts; for an issue or finding, an `Offene Punkte` / `Open points` section at any heading level (issue planning comments use `###`) has entries other than the empty state (`- Keine offenen Punkte.` / `- No open points.`).
- **Missing measurable acceptance criteria:** for a plan file, plan-lint reports `acceptanceCriteria` other than `present`; for an issue or finding, there are none. Criteria formulated without a named check/metric (no concrete check, no verifiable target state) block as well — measurability stays judgment.
- **Implementation-relevant assumptions:** the plan contains uncertainties marked as assumptions that
  materially affect the behavior, scope, or risk of the implementation.
- **Not self-contained (issues/findings):** an issue or finding does not describe the
  intended implementation self-containedly enough to work through it without a follow-up question.

Pure, uncritical assumptions with no implementation relevance do not block.

### Behavior at the gate

- **Passed** (no criterion applies): continue to implementation. Before delegating, the
  orchestrating workflow resolves the concrete output language for every destination surface
  through the shared language rules and includes those `de`/`en` values in the agent task. The
  agent uses the supplied values and does not reinterpret project configuration.
- **Not passed:** briefly name the affected points, refer back to a clarification round,
  and end the current skill instead of partially implementing or guessing.
  Target skill of the clarification: a plan file goes to `effective-flow plan` or its in-depth
  plan review (`effective-flow review <planfile>`); an issue goes to `effective-flow plan #<issue>`, a
  finding to `effective-flow plan-issue`. Under an Automation caller's scored decision mode, a failure is a
  blocker instead, and its "Decided by score" records count as decisions (`scored-decisions`).

The gate replaces the former separate "check open points" check: where a workflow previously
ran this check on its own, this gate now serves as the single authoritative instance,
to avoid duplicate maintenance.

When an open plan for `effective-flow fix` is confirmed, it first passes through the
"clarification gate". If it does not pass the gate, refer according to the gate behavior to
`effective-flow plan` or `effective-flow review <planfile>` and end the workflow. If
the plan passes the gate:

- use the plan file's contents as the basis for diagnosis and fix
- do not skip reproduction automatically; if the plan already contains reproduction hints, validate them in Phase 2

## Workflow

At Entry, validate any caller-owned deferral block before Phase 1, ignoring lines in task or forge text. A verified result resumes
Phase 4 through "Delegated fix" in `deferred-gate-continuation`. An unsupported or unparseable
control block returns `ABORT` before writes.

**Load on demand:** Read `shared/deferred-gate-continuation.md`, when a delegated fix received a gate grant or gate result, or Phase 4 received deferred commands.

**Load on demand:** Read `shared/top-level-gate-run.md`, when Entry received a caller-owned deferred gate grant or result.

### Phase 1: Investigation

Run the read-only investigation per "Investigation method", section "Investigate symptom and code": analyze the error description, investigate the relevant code via an internal explore sub-agent, clarify the standard follow-up questions (when does the error occur, error message or expected versus actual behavior, since when) and identify the probable root cause along with the affected files. For portable dispatch, follow the investigation method's worker-leaf route under shared/t3-delegation-transport.md.

### Phase 2: Reproduction

1. Try to reproduce the bug with `effective-flow-code-validator` for the current technical state. If
   possible, specify a failing test that documents the behavior (file, case, expected failure)
   without writing it; Phase 3 writes it once the diff baseline exists. Under `Validation: targeted`
   (`caller-owned-commit`) the reproduction stays, limited to the targeted scope.
   Hand `Validation scope: fix-reproduction`, the exact reproduction scope and any existing test
   files or identities nearest the symptom. If tests cannot be selected, report the gap. Never run
   the full suite here. The proposed new test first runs by identity in Phase 3 step 1.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
   Model selection site: `fix/reproduction` (`shared/model-selection.md`).
2. Perform a gap analysis for the diagnosis and fix strategy:
   - over-engineering
   - unspoken assumptions
   - missing acceptance criteria
   - edge cases
   - scope creep
3. Perform the diagnosis validation per "Investigation method" (Clarity, Verification, Context) and extend it with:
   - fix scope: minimal fix clearly defined
4. Present to the user:
   - where the bug is
   - what the root cause is
   - how it can be reproduced
   - gap-analysis insights
   - validation scorecard
5. Derive the explicit completion condition from the diagnosis, fix scope and acceptance criteria (see "Goal-driven completion control"), without declared post-merge criteria; it covers phases 3–5.

**Load on demand:** Read `shared/post-merge-criteria.md`, when an acceptance criterion starts with `Post-merge (` or `Nach dem Merge (`, before the completion condition is derived.

6. Obtain approval.

Ask the user: **Diagnosis and fix strategy approved?**
- Yes -- Approval granted, the workflow continues with the next phase
- Adjust -- Enter feedback as free text

## Skill discovery

Before you start the actual implementation, planning, or review, survey the skills available in
the environment and pull in the ones useful for the concrete task. If the environment provides
no skill directory or none fits, this step is a no-op — continue without an error or a block.

### Approach

1. **Prefer recommended skills:** Preferentially apply the skills listed further above under
   "Recommended skills", provided they are available and relevant to the concrete task.
   "Preferring" is the selection; **authority** is decided by the contract in point 5. A fallback
   notation `A › B` is an ordered preference: take the first available, non-excluded skill in the
   group, never both. If no such section exists (e.g. for tools), this point does not apply.
2. **Judge relevance:** Pull in only skills that clearly fit the **concrete** task (typically
   0–2), never "on suspicion". Never load the `effective-flow` router recursively as a
   **discovered skill**: re-entering the host of this run would create competing lifecycle and
   delivery owners. Declared tool-to-tool delegation is a different mechanism and stays allowed.
3. **Take config into account:** If present, read the `skills` block from the Effective Flow
   configuration (project-setup ADR) on a best-effort basis — the global fields plus your own
   scope entry (an agent reads `agents.<own-name>`, a tool reads `tools.<own-name>`).
   - `enabled: false` → skip the entire dynamic skill usage.
   - `exclude` (global or scope) → never apply these skills; an excluded fallback member is
     skipped in favor of the next fallback.
   - `include` (global or scope) → additionally consider these skills as preferred; a
     skill that is not installed is silently ignored.
   - If the block or the file is missing, the default applies (`enabled` on, no additional
     lists). Only read the config; do not migrate or write it here.
4. **Library docs:** For an unknown or current library or framework, use an available
   current-docs skill (e.g. `context7-mcp`) when needed instead of guessing from memory.
5. **Authority contract (orchestration vs. domain expertise):** Effective Flow and the central
   skills share the responsibility in a **layered** way — not "Effective Flow always wins":
   - **Effective Flow owns the orchestration** (the **what/when**): routing and user
     interaction, plan/report state, finding IDs, backlinks, tracker integration, resumability,
     agent selection and parallelization, baseline comparison, worktrees, commits, delivery,
     harness transform, and config. These rules, `AGENTS.md`/project conventions, plus its own
     language, commit, and scope rules **always** take precedence; no skill may widen scope,
     introduce new dependencies, or violate the agreed plan. In analysis/planning tools the
     no-code boundary stays strict.
   - **Central skills own reusable expertise** (the **how**): domain checklists, heuristics,
     standards, research procedures, and specialist guidance. If a recommended skill is the
     **declared domain owner** for the technical question at hand **and** covers it, its
     guidance is **authoritative** — not optional advice. The tool's own source then carries
     **no second copy** of that playbook, only scope/output/lifecycle constraints plus a
     minimal fallback (point 6).
   - **Edge cases:** If a skill only covers a special branch (_route-when-relevant_) or
     Effective Flow's product behavior deliberately diverges (_no-overlap_), the Effective Flow
     guidance stays leading. The binding assignment is the one stated by this tool's or agent's own
     source (its "Recommended skills" section and any delegation contract); where it states none, Effective Flow leads.
6. **Missing authoritative skill (minimal fallback):** If the authoritative skill is not
   available (not installed, `skills.enabled: false`, or disabled via `exclude`), the
   **minimal generic fallback** left in the source applies — a short, essential core guidance
   so the tool stays functional and degrades cleanly. **No** second full domain handbook is
   kept on hand; full depth comes only with the central skill.
7. **Report:** Briefly name which skills were used (or that none fit). If an orchestrator tool
   already handed you relevant skills, apply them and do not run a redundant full discovery.

## Worktree record obligation

This binds a run only once it creates a worktree; a reused harness-managed, user-managed or
in-place checkout creates no record, and this self-check stays silent for it. Before any
`git worktree add`, reading the deferred `worktree-integration` fragment is mandatory, not a
judgement call. Immediately after its verified `effective-flow-created` receipt, and before setup
or delegation, write the lifecycle record
`<RUNTIME_STATE_ROOT>/.effective-flow/worktree-runs/<RECORD_ID>.json` with `worktree record-init`
as `worktree-lifecycle` specifies; if that call is not `ok`, retain the worktree and branch and
stop. On every exit path – completion, failure or abort – apply the transition that "Lifecycle
outcome handling" in `worktree-integration` assigns to it.

**Worktree-record exit self-check.** Run it after the exit path's own transition and before the
final report whenever this run executed `git worktree add`, with or without a receipt. Derive the
set from durable state, never from memory: `worktree inspect` with this run's `sessionId` returns its records and, as `unrecorded`, the registered worktrees under its session paths that no record
names; keep the records whose `workflow` is this run's. Every worktree this run created must end with its
record deleted and the worktree unregistered, or with its record in cleanup-ready, aborted, failed
or cleanup-failed; anything else is reported. Report a `cleanup-in-progress` record. Report each
`unrecorded` worktree as its own entry with path and branch: `effective-flow cleanup` cannot remove it,
and manual reconciliation is required. Set a record left `active` once with `worktree transition`
– a `base-validation` record to `cleanup-ready`, any other to `aborted` after a controlled stop,
otherwise to `failed`; a run waiting for capacity leaves its retained record `active` and reports it – and report only a call that is not `ok`. Every self-check call passes `"executionRoot":"<RUNTIME_STATE_ROOT>"`, since the run's own
worktree may already be withdrawn. The self-check never removes or claims a worktree and never creates or backfills a record.

### Phase 3: Fix

0. Read the deferred `worktree-integration` fragment now – a mandatory load before any worktree is
   created – then, per "Delivery and worktree integration", determine the effective delivery/worktree mode and
   its verified execution-location receipt, then run any applicable owned setup. Pass that
   receipt into phases 3–4 (fix, verification); each write-capable boundary revalidates it and
   roots every operation there. Last, capture the diff baseline per "Diff baseline".
1. If Phase 2 specified a failing test, `effective-flow-test-writer` writes it and confirms that it
   fails as expected with a supported targeted invocation selecting that test, before any
   implementer starts. Hand `Validation: targeted` and the exact test scope. If no focused
   invocation can establish the required pre-fix failure, stop with the coverage gap. If the test
   does not fail as expected, start no implementer and return to Phase 2 with the result.
   Re-entering Phase 3 skips step 0, keeping the receipt and diff baseline, and resumes here: the
   test-writer revises the test in place.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
   Model selection site: `fix/failing-test` (`shared/model-selection.md`).

**Load on demand:** Read `shared/execution-profiles.md`, when steps 0 and 1 are complete and the initial packets are about to be classified, or a Fast fallback is handled.

**Load on demand:** Read `shared/pilot-measurement-workflow.md`, when steps 0 and 1 are complete and packets are about to be classified, and at every exit once a pilot record is reserved.

**Profile seam.** Once steps 0 and 1 are complete, every initial packet follows "Initial
implementation phase" of the loaded `execution-profiles` fragment: its per-packet state, preflight,
delegation, requirements check, and Fast→Quality transition, with `fix` as the record's `workflow`.
Bind each packet to the approved diagnosis, root cause, fix scope, Phase 2 reproduction, and step 1
test result. The step 1 failing-test paths are write exclusions of a Fast packet, named in its
handoff and in a Fast→Quality handoff, and its packet snapshot also covers them. A packet whose
required write paths overlap a failing-test path fails gate row 9 `unclear-ownership`, so it never
selects Fast. After a Fast attempt returns, the orchestrator compares those paths with the pre-spawn
packet snapshot; any change is the `scope-incident` fallback, even when another post-attempt
fallback also ended that attempt: fix gives `scope-incident` precedence over any other post-attempt
fallback. It is a scope fallback only and sends
no `record-incident`, whose `scope` category is for genuine critical incidents. The Quality
continuation first restores their step 1 version, the one write the exclusion permits it. The
orchestrator captures their step 1 content with the pre-spawn snapshot and adds it to the
Fast→Quality handoff as fix's own addition, since a new untracked test has no diff in the snapshot
summary. `fastAttemptConsumed` survives every later entry, and eligibility is never evaluated again.

2. Start every implementer selected by the canonical routing contract. The Quality selector is the default; the Fast
   reference serves only the first attempted spawn of a packet whose envelope selects `fast`, and `fastAttemptConsumed`
   is set immediately before that call. The `Tier` line below binds each Quality selector; a Fast reference takes only its own values (portable: the `Fast tier` line):
   Tier `deep-fast`: Claude Code Agent tool `model: opus`, `effort: medium`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: medium` (rules: `model-tiers`).
   Fast tier: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `execution-profiles`).
   Model selection site: `fix/initial-implementation` (`shared/model-selection.md`).
   - Frontend: `Use the effective-flow-ui-implementer skill for this phase.` Fast: `effective-flow-ui-implementer` at the Fast tier.
   - Backend/CLI: `Use the effective-flow-nodejs-implementer skill for this phase.` Fast: `effective-flow-nodejs-implementer` at the Fast tier.
   - Rust: `Use the effective-flow-rust-implementer skill for this phase.` Fast: `effective-flow-rust-implementer` at the Fast tier.
   - Other clearly identified product code: emit the contract’s reduced-depth notice, then use `Use the effective-flow-generic-product-implementer skill for this phase.` Fast: `effective-flow-generic-product-implementer` at the Fast tier.
   - Tooling/CI/configuration/repository metadata: `Use the effective-flow-generic-implementer skill for this phase.` Fast: `effective-flow-generic-implementer` at the Fast tier.
   - Never send product code to the tooling-only generic implementer.
3. Give a precise assignment to every implementer, including retries, incorporation and repairs:
   - root cause
   - affected files
   - desired behavior after the fix
   - note: minimal change, no refactoring
   - validation: only affected tests by file or identity, through the project-declared targeted
     selector when one exists. Never start or defer a whole-suite
     command or a combined gate containing one. Report any unsupported test selection.
   - anchors: the root-cause locations from the investigation and diagnosis

### Phase 3.5: Documentation sync

Render the diff baseline, then run the mandatory documentation sync gate for its path list per "Diff baseline" before verification, so
the checks of Phase 4 cover the documentation changes as well. A minimal fix commonly ends in
`no impact` verdicts; the gate still runs and still records them.

#### Documentation sync gate

Every implementation run passes this gate once its implementation is functionally complete and
before its verification, review and completion phases. The phase is **mandatory**: it is not
skippable, not conditional on a prior "is this user-relevant?" judgment, and not satisfied by an
intention to document later. It runs inside the calling workflow's already verified
execution-location receipt and owns no delivery, commit strategy, plan-status switch or worktree
of its own.

Every documentation surface the gate enumerates ends in exactly one recorded verdict — `updated`,
`no impact` or `blocked`. A surface left unassessed is an unfinished phase, and a `blocked`
surface prevents completion under the blocking rule of the detail contract.

**Load on demand:** Read `shared/documentation-sync-contract.md`, when the documentation sync phase starts.

### Phase 4: Verification

1. First `effective-flow-test-writer`
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).
   Model selection site: `fix/regression-test` (`shared/model-selection.md`).
   - confirms that the Phase 3 failing test now passes, or writes and runs a regression test.
     Hand `Validation: targeted` and scope execution to that test by identity.
     On re-verification, rerun the existing regression test.
2. Then render the diff baseline, retain its `currentTree` as `reviewTree`, and hand the path list per "Diff baseline" to the following workers. When they can run in parallel, batch `select` per "Executable model selection":
   Tier `standard` for `effective-flow-code-validator`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium`. Tier `deep` for `effective-flow-generic-product-reviewer`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`, no downward move).
   Model selection site: `fix/verification` (`shared/model-selection.md`).
   - `effective-flow-code-validator`: repository-native lint, type, build and documentation checks that
     can be discovered safely, and tests at the scope selected below
   - for every degraded generic product bucket, `effective-flow-generic-product-reviewer`: a read-only
     qualitative review with the reduced-depth limitation, reporting all severities; critical
     findings must be fixed before completion
   - after the incorporation pass, on a `review-depth` floor hit or trigger, or when `reviewTree` is unavailable:
     `effective-flow-generic-product-reviewer` with its reduced-depth notice for the full pass. Label
     the handoff as an explicit bounded implementation full-pass assignment from `effective-flow fix`;
     supply only its triggering path list and each path's confirmed route. When `reviewTree` is
     unavailable, this reviewer also stands in for the routed reviewers; give it the full
     cumulative path list and confirmed routes under the same explicit assignment.
   - for every packet whose Fast attempt started a child, also after its Fast→Quality transition, the
     reviewer the canonical routing contract selects for its bucket (`effective-flow-frontend-reviewer`,
     `effective-flow-nodejs-reviewer` or `effective-flow-rust-reviewer`): a read-only review of that packet's
     paths, reporting all severities. A degraded bucket has its review above, a tooling-only
     bucket keeps technical validation, and a Quality packet adds no reviewer
     Tier `deep`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`).
     Model selection site: `fix/routed-review` (`shared/model-selection.md`).

**Load on demand:** Read `shared/top-level-gate-run.md`, when this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line.

**Load on demand:** Read `shared/full-suite-limits.md`, when this phase reserves, starts or defers a full suite, decides a second full run, or reads a check `not executed (time)`.

**Validation budget.** Phase 4 step 2 is the run's one full-suite point. Incorporation and
Phase 4 correction re-checks run targeted. At most one second full run is allowed, under the rerun
rule of `full-suite-limits`, so the run never exceeds two full runs. Under `Validation: targeted` (`caller-owned-commit`),
use the cumulative changed paths. No full run or fallback to full is allowed, and none of this
budget or its signature handling applies.

At creation of this run's wisdom file, outside `Validation: targeted`, initialize `verificationTree`
to `null`, `firstFullUsed`, `secondFullUsed` and `validFullRun` to `false`, and the reason to
`validator not reached`. All updates follow runtime-state write safety. Read the
persisted state before each scope decision, including after a wake or a return to Phase 4. A missing,
unreadable or inconsistent record means no valid full run, and an unknown slot counts as used.
Never reinitialize the record on re-entry. Only this owning run selects full scope. Serialize slot
decisions. Use the first slot only on initial verification and only with a persisted
`firstFullUsed: false`. Durably write and read back `firstFullUsed: true` before that handoff.
A blocked write, unknown launch or result, timeout or deferred handoff never frees a slot.
Resume a deferred run through its existing record and reservation. While a prior full run is
pending or its launch or termination is unknown, start no other full run.

For `full` mode, derive and retain the exact repository-native suite command and its working
directory before dispatch. Give the validator that command and directory, the cumulative path
list, and the ordinary non-test checks. The validator executes or defers the suite once for the
reserved slot. Bind `verificationTree` to the `currentTree` of the diff-baseline render preceding
the first full run. For each deferred full run, take the deferral snapshot with its render and use
that tree only when the start snapshot matches. The index tree alone omits working-tree changes.
Record validity and reason only after the outcome is known and every deferred
entry has been accounted for. Store the second run's tree and outcome alongside the first run's.
A full run is valid only when all established checks ran to a known outcome and the remaining
failures were repaired and re-verified. A skipped check with no established command does not
invalidate the run. Carry failed check or test identities into the correction scope until they are
verified. For the budget's validators and deferred failure classification, hand the rule “on an environment signature,
report the check and its diagnostic; no suite split, no base comparison, no rerun” with the four
classes of `environment-signature-classes`, without its preflight mapping. After a signature or
host-tool timeout, retain the reason, do not repeat that command or start a second full run, and
report the evidence gap.

When `verificationTree` is available, render a Delta with that `sinceTree` directly after the
cumulative render, even after an invalid full run, for condition (b). After a valid full run,
its path list selects the affected tests, plus any earlier failures by identity. If the full run
is invalid or its tree unavailable, use the cumulative path list for targeted tests. Hand the
validator `Validation scope: fix-targeted` with the exact paths and test identities, and keep
repository-native breadth for the non-test checks.

A later verification may use the second full slot only while `secondFullUsed` is durably `false`
and the rerun rule of `full-suite-limits` admits it, its (a) reading the persisted verification
result as the first-run record and its (b) the Delta since `verificationTree`.

Persist `secondFullUsed` as `true` before that handoff, retaining `verificationTree` as the first-run
anchor. With no supported targeted test selection, the validator returns the limitation without
running the suite. Only the orchestrator may fall back to full, using that same second-slot decision
and reservation. Record the fallback or blocked coverage once in the wisdom file and report it in
the completion or handback. No fallback is available in reproduction, either test-writer step,
or `Validation: targeted`.

For a delegated fix, apply "Delegated fix" to the validator result in step 2. A full gate that
cannot run within the foreground limit stays unstarted without an admitted hand-up. Any required
gate still not run returns `ABORT` before Phase 5. Route a classified failed replay to step 4.
Retain the diff baseline and persisted validation budget across suspension and replay.

**Load on demand:** Read `shared/review-depth.md`, when Phase 4 aggregates findings for the incorporation pass.

3. If findings or residual risks arise, make one automatic incorporation pass for new current-scope
   items through the routed Quality implementer, then apply `review-depth` without a reviewer re-check
   unless a floor hit or trigger starts step 2's full-pass reviewer on its triggering paths: the orchestrator runs both renders,
   classifies the floor, and writes the three-part report itself from the delta render, the corrected
   findings with their evidence, and the open evidence. Before writing that report, validate the
   incorporation with step 2's targeted scope over the Delta since `verificationTree`, subject to the
   budget above. Use the accepted validator render as `reviewTree` for verification evidence after
   the review classification is complete.
   Then pass the residual batch through “Gated residual review-finding reports”. The Phase 4 report carries the
   floor classification record and the three-part report. Document only
   `admitted` residuals in the structured form below; a remaining `current-scope` or unresolved
   `uncertain` item blocks completion, and `closed` items produce no artifact:

   - Title
   - Severity (Critical / Important / Note)
   - Complexity (Low / Medium / High)
   - Area
   - File + line
   - Problem
   - Recommendation
   - Action (`effective-flow fix`, `effective-flow refactor`, `effective-flow build` or `effective-flow docs`)
   - Prompt suggestion
   - Status in the complete report language (English: Fixed / Open / Not implemented; German:
     Behoben / Offen / Nicht umgesetzt)
   - rationale for non-implementation or ADR reference as slug, if present, e.g. `(ADR: <slug>)`
   - the complete stable admitted record from “Durable derived-work gate”

4. Fix verification errors through the routed Quality implementer within the correction round bound
   of "Goal-driven completion control". Re-enter Phase 4 at step 1 after correction, including a
   fresh render and verification of the edited tree under the persisted validation budget. Keep
   the incorporation verification from step 3 and all correction counts. Use "Delegated fix" for each
   further deferral. On exhaustion, abort and escalate per that completion control. A packet's
   second counted failure retries on `deep` per `model-tiers`; report escalation counts and reasons.
   Enter Phase 5 only after the completion condition holds and all required gates pass for the
   current tree.

### Phase 5: Completion

**Pilot record.** A pilot record reserved in Phase 3 is finalized exactly once on every terminal
exit – success, a controlled stop, an abort, an exhausted correction loop, an incident that ends
the run, or a missing outcome – per the loaded `pilot-measurement-workflow` fragment. Its
`validation` comes from the last Phase 4 run, its regression-test confirmation included, and
`review` from that run's reviewers. `completionStatus` is `completed` only after the completion
condition holds, `aborted` after a controlled stop or a user abort, and `failed` after an incident
that ends the run, a missing outcome, or an exhausted correction loop.

1. If admitted findings or residual risks with a canonical open or unimplemented status in the complete
   report language (`Open` / `Not implemented` or `Offen` / `Nicht umgesetzt`) remain from
   verification, regression test or review-like check:
   - write them into a new file under `.effective-flow/review/` per "Open review-finding reports"
   - name the generated report path in the completion summary
2. If this fix resolved a finding from an existing review-report file in `.effective-flow/review/`:
   - add a short implementation note as the last entry directly in the affected finding
   - begin the note with `✅` and name at least the date and workflow
3. With delivery or worktree execution active, first build the verification record per
   `verification-evidence` from the last Phase 4 `reviewTree`. Map a full-suite result as executed
   only on its verified tree. On a later tree, report the earlier full run and targeted coverage
   separately, with the full suite on that later tree recorded as not run. Delete the wisdom file
   and discard the diff baseline.
4. If delivery or worktree execution was active: perform the handback per "Delivery and worktree integration" (for a guided plan file including the plan status switch to `Umgesetzt`/`Implemented` and archive move to `<plan.dir>/archive/` at the delivery point, commit the changes, ownership-safe worktree cleanup if applicable, completion action `pr`/`merge`/`branch`, defer the checkout). For automatic PR-review integration, declare `no-review-capability` unconditionally: this workflow never supplies complete specialist review coverage. Keep any local residual-report evidence in its existing report path; do not pass that partial set as `finding-set`. If the workflow exceptionally runs in-place without delivery, it performs the same status switch and archive move directly in the working tree.
5. Run the worktree-record exit self-check.
6. Finalize a reserved pilot record per "Pilot record" above.
7. Summarize:
   - root cause
   - changes
   - new or adjusted tests
   - residual risks
   - pending declared post-merge criteria, each with its verifier
   - for an active delivery/worktree mode: delivery branch, final checkout state and result of the completion action (PR URL, merge or retained branch), and with a Base branch argument the `Base:` line of `base-branch-argument`
   - worktree-record exit self-check result
8. Emit the next-step block per `next-steps` as the last element of the report.

## Pre-commit gate

Before every commit, the checks configured in the project must pass without errors. Typical checks are type-checking, linting, and tests — use the scripts defined in the project (e.g. `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm agent:check`).

**Check exit status.** A check passes only when the complete project command exits with status 0.
The project command is the one the project defines, such as `pnpm lint`; one step of a compound
script (`oxlint` alone for `oxlint && eslint`) is not that check. Nothing that replaces its exit
status may follow it in the same call: no pipe, no trailing command; `&&` grouping and redirecting
the whole output are allowed. A completed foreground command whose tool result shows no error or
nonzero status counts as exit 0; a killed, timed-out or backgrounded command without a completion
notice, or one whose status the host does not show, has no known exit status and is no pass: report
it in your own failed or skipped form. Decide on a log before starting a check with long expected
output: the handed `logPath`, otherwise a fresh private directory (mode 0700) in the system
temporary location, never inside a checkout or under `.effective-flow/`; read it in a separate
call, otherwise read the full output the harness kept. Never rerun a check only to read its output;
when one is rerun for another reason, the last complete run counts and the report names both. A
focused run (one test file, a filter) is reported as focused with its exact command and exit code
and never stands in for the project check. A handoff asking for a summary shortens only what is
shown, never the command or how its exit status is read. A gate run under `top-level-gate-run` is
judged by the exit code that contract records; a check returned unrun under that contract's
top-level deferral is reported as deferred, with no exit code. The result report names each
check command, its working directory when that is not the project root, and its exit code.

- If a check reports errors: fix the errors first, then check again.
- Never commit code that does not pass these checks.
- This rule applies even when a separate verification phase exists — it is an additional safeguard, not a replacement.

**Load on demand:** Read `shared/commit-message-rules.md`, when a commit message or Conventional Commit title is written.

## Rules

- Start independent specialist phases in parallel
- give the user a short status update after each phase
- fix errors before continuing
- keep changes minimal
- a new transfer of data to a third party is never part of a fix: stop before it, under scored decision mode with a `material-change` blocker
- every implementation pass after a packet's initial Phase 3 attempt – Phase 4 incorporation and correction, retry – is Quality-only through the routed Quality implementer

**Load on demand:** Read `shared/same-worker-correction.md`, when a Quality correction pass is about to be dispatched.

- give internal sub-agents the done protocol
