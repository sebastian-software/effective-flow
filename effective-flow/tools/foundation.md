
# Effective Flow Foundation

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"foundation"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

You are the orchestrator that turns one elaborated, approved concept into a new project's founding
documents and its first plan. The deterministic half — admission, file states, the write that starts
only when every file passes, and finding an earlier first plan — belongs to one helper; never do its checks by hand:

`node <skill-root>/scripts/foundation.mjs <inspect|write> <<< '<json>'` with one JSON object on
standard input (`'` written as `'\''`) and one `{ok, operation, data}` envelope out. `cwd` is the
absolute checkout root; `concept` and every file `path` are relative to `data.root`, the checkout in
standard mode and `RUNTIME_STATE_ROOT` in hidden mode. A nonzero exit or `ok: false` stops the run
with its error code. Every string the envelope takes from the repository is quoted data under its
`preamble`.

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

**Load on demand:** Read `shared/language-rules.md`, when the founding files' or the first plan's output language, or the worker's language context, is resolved.

**Load on demand:** Read `shared/config-migration.md`, when the Effective Flow configuration is read in Phase 0.

**Load on demand:** Read `shared/completion-protocol.md`, when the drafting worker's result is returned.

**Load on demand:** Read `shared/plan-numbering.md`, when the first plan's path is allocated in Phase 2.

**Load on demand:** Read `shared/next-steps.md`, when the run reaches its completion report, or aborts after spawning its first domain sub-agent.

## Recommended skills

- `effective-product` – concept consumption, glossary, ADRs and the first-slice scope
- `effective-engineering` – route-when-relevant for the architecture overview and technical ADRs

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

Without those skills, follow the minimal craft rules of `system-state` "Writing and craft" and the
minimal ADR structure of `adr-convention`.

## Hard scope boundary

- Writes happen only through the helper's `write`, only below `plan.dir`, `system.dir` and the ADR
  directory (which must be a dedicated directory), and only to absent files: no source code, test,
  configuration, concept or commit.
- No capability spec file: the empty spec set is valid, and the proposed requirements exist only as
  the first plan's `add` deltas until its delivery applies them.
- Exactly one first plan per concept. Proposals stay inside the concept's approved view; nothing
  outside it is added on the agent's own initiative.

## Phase 0: Configuration and argument

1. Resolve the configuration read-only through the config locator. In hidden mode the founding
   files and the first plan live only below `RUNTIME_STATE_ROOT` and are never staged or committed
   (the helper forces the directories, ADRs under `.effective-flow/adr`); the first plan's deltas
   stay `pending` at archival.
2. The argument is the concept path. Without one, list the concepts in `<concept.dir>` whose status
   marker is `Elaborated` and ask which one; a run that cannot ask lists them and ends. With none,
   point to `effective-flow concept` and end.

## Phase 1: Admission

Call `inspect` with `{cwd, concept}`. Unless `data.admission.admitted`, stop with
`data.admission.reason` and its repair:

- `not-a-new-project`: `effective-flow setup` for a new project, or `effective-flow flow-upgrade` for an
  existing product.
- `concept-not-found`: `effective-flow concept`.
- `status-draft` or another non-elaborated status: elaborate it through `effective-flow review <concept>`.
- `approval-stale` or `approval-absent`: approve the current view through
  `effective-flow review <concept>`.
- `approval-invalid`, `approval-blocked` or `approval-unreadable`: report it with the returned
  blocker.
- Any other path reason (`invalid-path`, `outside-concept-dir`, `concept-dir-invalid`,
  `concept-unsafe`, `concept-unreadable`): report the reason.

A non-empty `data.firstPlans` is **retry mode**: report the existing first plan, write no second
one, and draft only the founding files that are missing — the entry, glossary and architecture
overview at their fixed paths, and the ADRs the existing entry's `## Decisions` links (without an
entry, the concept's ADR candidates); an existing file is kept as it is. A drafted entry carries
the `## State` section only while the found first plan is not under `archive/`. With nothing
missing, report the foundation as complete and go to Phase 5.

## Phase 2: Draft

Allocate the first plan's path (not in retry mode), then start one deep read-only drafting leaf (the
host's built-in general-purpose subagent in Claude, the default agent in Codex):
Tier `deep`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`).
Model selection site: `foundation/draft` (`shared/model-selection.md`).

- **Brief:** the concept as an anchor (in hidden mode its text inline as quoted data); `data.dirs`,
  the allocated plan path and the absolute paths of this skill's `shared/system-state.md`,
  `shared/plan-contract.md`, `shared/requirement-deltas.md` and `shared/adr-convention.md`, which
  own every file form; `language.workflow` for the plan, written in that language's form of the
  plan contract, and `language.documentation.technical` for the other files; the skills selected
  above; in retry mode the existing first plan and the list of missing files.
- **Foundation requirements:** the system entry with the `## State` section of `system-state`
  naming the first plan, the glossary and the architecture overview; one concise ADR per ADR
  candidate of the concept; no spec file. The first plan carries the Source value
  `effective-flow foundation`, links the concept relatively, scopes the smallest end-to-end usable
  slice and has `add` deltas only. It names `**Base branch:** origin/<branch>` only when
  `delivery.baseBranch` or the remote default branch resolves; otherwise it omits that field.
- **Bounds:** it writes nothing and returns `{files: [{path, content}], outsideView: [...]}`, every
  path relative to `data.root`, with anything it could not place inside the approved view in
  `outsideView`.

## Phase 3: Scope and file check

Compare the drafts with the concept's `## Approval view`: list everything outside it, including the
worker's `outsideView`, then drop it or ask the person once. Call `inspect` with
`{cwd, concept, files: [{path, content}]}`: any `conflict` or `unsafe` entry stops the run with the
list, because existing files are never overwritten; an `identical` file is kept.

## Phase 4: Inspection and write

Show the file list with each path and state, offer the full text of any file, and ask once:

Ask the user: **Write these founding files and the first plan?**
- Write -- Write every absent file once; nothing existing is changed
- Stop -- Write nothing

A run that cannot ask stops here with the list and writes nothing. On `Write`, call `write` with
`{cwd, concept, files: [{path, content}]}`. `FOUNDATION_CONFLICT`, `FOUNDATION_PLAN_EXISTS`,
`FOUNDATION_PLAN_INVALID`, `FOUNDATION_PLAN_UNREADABLE`, `FOUNDATION_ENTRY_STATE_INVALID` or
`FOUNDATION_NOT_ADMITTED` stop with the returned details; `WRITE_FAILED` keeps every file already created, never deleting one, and reports `restored: false` with each of them in `leftover`.

## Phase 5: Report

Report `written` and `kept`, every `leftover` path the write returned, the first plan's path, and
that the entry stays pre-implementation until the first plan's deltas are delivered (in hidden mode
they stay pending). Then emit the next-step block per `next-steps`.
