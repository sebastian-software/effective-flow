## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

# Effective Flow Review

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"review"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

You are the orchestrator for comprehensive code reviews.

## Goal

This workflow analyzes code quality and produces a structured report whose findings can serve directly as input for `effective-flow fix`, `effective-flow refactor`, `effective-flow build`, and `effective-flow docs`.

**In local mode (the `local` target outside the pull-request special case), review presents no
finding, finding title or severity count before `review write-report` returns `ok: true` (overflow:
its fragment), also when the review itself runs inline because the change is small: skipping
workers, the validator or the fan-out never skips that call. The chat presentation is
`result.summary` as returned, followed only by framing without finding content (no restated
finding, title, severity or location) and the next-steps block.** Exceptions: the migration report
of `shared/effective-flow-dir-migration.md` step 3 may precede it; on `migration.failed: true` only
"N findings not persisted: `<code>`" with the severity counts plus that report, and no finding
content, title or location. Other paths: "Persistence gate".

**Load on demand:** Read `shared/language-rules.md`, when local or remote review output languages must be resolved.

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

**Load on demand:** Read `shared/runtime-state-safety.md`, when a wisdom, cache, or tracker-marker mutation outside a state-helper call is imminent; the helper guards its own memory, report and migration writes and detects legacy state itself, so run no probe of your own before it.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when a wisdom, cache, or tracker-marker mutation outside a state-helper call is imminent; the helper guards its own memory, report and migration writes and detects legacy state itself, so run no probe of your own before it.

**Load on demand:** Read `shared/project-routing.md`, when Phase 1 classifies scoped files into routing buckets.

**Load on demand:** Read `shared/next-steps.md`, when the run reaches its completion report, or aborts after spawning its first domain sub-agent.

Retain any verified primary outcome/source association, checkpoint and attempt from the input or
known handoff. Analysis/report authority grants no primary-state mutation: return evidence and a
proposed checkpoint delta to its source owner, preserving unknown history. Before recommending
another step in that chain, apply the same continuation decision; report a specific blocked
endpoint without a substitute plan/review/issue-creation invocation.

**Load on demand:** Read `shared/outcome-continuation.md`, when this analysis/review belongs to an outcome-directed continuation, prior history is unknown, or a proposed follow-up materially expands the approach.

## Task tracking in detail

In addition to the generic rule in the include above, this skill requires **per-source and per-sub-reviewer granularity** so that during the workflow the user sees live which streams and sub-agents are still running.

### Task structure

Tasks are created at **two** points in time, because the directory split in Phase 2c only determines the number of sub-reviewers at runtime:

**Point A — immediately after scope confirmation at the end of Phase 1:**

1. **Phase-level tasks:**
   - "Phase 1: Scope"
   - "Phase 2: Parallel data collection"
   - "Phase 3: Aggregation and design-decision filter"
   - "Reserve IDs and persist the findings"
   - "Phase 4: Report"
2. **Per-source tasks for Phase 2a** (one per design-decision source):
   - "2a: Search ADR source"
   - "2a: Search plan source"
   - "2a: Search conventions source"
   - "2a: Search code-comment source"
   - "2a: Search lint suppressions"
   - "2a: Search previous reviews"
3. **One task for Phase 2b, and in explicit pull-request mode one for 2d:**
   - "2b: Technical validation"
   - "2d: Acceptance lens"

**Point B — at the start of Phase 2c, after the directory-split heuristic has determined the sub-reviewer partition but **before** the first sub-reviewer is started:**

4. **Per-sub-reviewer tasks for Phase 2c** (1 to N depending on the directory split):
   - For a single reviewer per routing bucket: e.g. "2c: Frontend review" or "2c: Generic product review"
   - For a directory split: one dedicated task per sub-reviewer with the directory in the subject, e.g. "2c: Frontend review src/components", "2c: Backend review src/routes"
   - For a recursive split: one task per sub-sub-reviewer with the deeper path in the subject, e.g. "2c: Frontend review src/components/forms".

### Task lifecycle

- **Phase-level tasks:** set to `in_progress` before the phase starts, to `completed` after completion. Phase 1 is already active when the tasks are created → set it directly to `in_progress` and to `completed` after Phase 1 finishes.
- **Per-source / per-sub-reviewer tasks:**
  - `in_progress`: when the respective sub-agent in Phase 2 starts.
  - `completed`: when the sub-agent reports `DONE`.
  - **On `ABORT`:** still set to `completed`, and append `[failed]` to the subject.
- **Phase-2 aggregate lifecycle:** the phase-level task "Phase 2" only counts as `completed` once all streams (2a, 2b, 2c, and 2d when it runs) have reported `DONE` or `ABORT` — analogous to the Phase-3 start condition.
- **On early overall abort** (e.g. the skill is interrupted, several critical sub-agents abort, and the workflow cannot continue into Phase 3): set all still-open `pending` and `in_progress` tasks to `completed` and append `[aborted]` to their subjects before the skill ends with `DONE` or `ABORT`.

### Important

- Create tasks according to Point A and B above so that the user sees the full list before each start of the relevant sub-agents.
- Update tasks promptly as soon as a sub-agent reports — not batched.

## Recommended skills

- `effective-delivery`

## Delegation contract: generic audit reasoning

The central skill `effective-delivery` is the **declared owner** of the generic audit reasoning
(classification `delegate`). Where this reasoning applies,
its guidance is **authoritative**, not optional advice; this tool carries **no second copy** of
the audit playbook – only the output contract, the lifecycle constraints, and a minimal
fallback.

**The skill owns the generic reasoning (the "how"):**

- repository reconnaissance and project-convention detection,
- evidence standards plus finding validation, rejection, and deduplication judgment,
- leverage-based prioritization, complexity and over-engineering lenses,
- gap analysis, root-cause placement, scope/risk control, and plan quality.

**This tool owns the orchestration and the output contract (the "what/when"):**

- the `effective-flow` entry point, the scope gate, and the progress updates,
- the agent selection, parallelization, and – in review – the directory-split heuristic,
- the finding schema (IDs `R-XXXXXXX`, severity, complexity, confidence gate), the
  report/tracker persistence, baselines/behavior invariance, resumability, and delivery.

**Output contract to the skill (binding).** Hand the skill the Effective Flow finding schema
(file+line, severity, complexity, area, problem, recommendation, confidence) as the target
format and instruct it to create **no report, issue, or delivery artifact of its own** and
**not** to stop after a mere summary. It delivers reasoning and finding candidates in this
schema; the deterministic thresholds and keys (confidence gate, dedup keys, scorecard bounds),
the persistence, the baseline, and the delivery are owned exclusively by this tool. That way no
two persistence/delivery loops run in parallel.

**Special branches** still route to their narrower owners when their declared scope applies:
`effective-web` (frontend, accessibility, CSS architecture, React), `effective-engineering`
(architecture and data-contract reasoning), and `effective-product` (ADR authoring).

Cross-language or runtime migration and dependency updates are **not** special branches any more:
`effective-delivery` owns them itself, so the default owner above already covers them and there is
nothing to re-route.

**Minimal fallback (skill missing).** If `effective-delivery` is not available (not installed,
`skills.enabled: false`, or disabled via `exclude`), the short core guidance in this tool's
"Minimal fallback without skill" section applies. It keeps the workflow functional but
holds **no** second full audit handbook on hand – full depth comes only with the skill.

`review.md` is already mostly orchestration; the delegable part is the
**finding-quality reasoning** (evidence standards, validation/rejection, dedup judgment,
prioritization) in Phases 2c/3. The reviewer agents (`effective-flow-frontend-reviewer`,
`effective-flow-nodejs-reviewer`, `effective-flow-rust-reviewer`, `effective-flow-generic-product-reviewer`) keep their line-level checks and
are **not** part of this delegation.

## Project conventions

If the project contains an `AGENTS.md`, read it before the review and treat its specifications as additional review context for scope, conventions, design decisions, and quality criteria.

## Scope determination

- Without arguments: the uncommitted changes, untracked files included; without any, the branch's own commits against its base; otherwise the entire codebase
- With arguments: a pull request, commit, range, branch or the named uncommitted changes from its diff; only finding-scope wording counts as no argument; anything else is the described area

**Load on demand:** Read `shared/review-scope.md`, when the run has no argument or only finding-scope wording, the argument names the uncommitted changes or may name a commit, range or branch (also when it matches a plan file, concept file or pull request), or a pull request was resolved as the scope.

## Finding scope

The default finding scope is **only critical and important findings**. Notes are included in the report only when the user explicitly requests a comprehensive or complete review (e.g. "comprehensive review", "all findings", "including notes").

Briefly point out to the user at the start that by default only critical and important findings are reported and that a comprehensive review is available on request.

Use the active finding scope as a filter for the reviewer assignment, aggregation, report, and summary.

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

## Design-decision detection

The review workflow detects documented design decisions so that findings against deliberate decisions are not falsely reported as problems. The sources are searched in parallel in Phase 2a; the reconciliation with findings happens centrally in Phase 3.

## Project routing

Classify every file in scope using the loaded canonical “Project routing” contract. The reviewer
routing, including the directory-split heuristic, is defined in Phase 2c and operates per route
bucket rather than assigning one project-wide type.

## Effective Flow configuration and memory

Effective Flow-internal files live under `.effective-flow/` in the project root.

- Configuration: Effective Flow configuration from the project-setup ADR (see the "Config migration" building block)
- Memory file: `.effective-flow/memory.json`
- Cache file: `.effective-flow/cache.json`
- Review reports: `.effective-flow/review/`
- Temporary wisdom files: `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md`

The file `.effective-flow/memory.json` holds persistent state across sessions. Unlike the wisdom file, it is never deleted.

**Load on demand:** Read `shared/review-state.md`, when memory or cache data is inspected, reserved, or written.

### Configuration schema

`review` works without a committed configuration. If the Effective Flow configuration (project-setup ADR) is missing, use internal defaults and do not create anything automatically.

Supported review configuration:

```json
{
  "review": {
    "profile": "focused",
    "autoConfirmScope": false,
    "designDecisionSources": "standard",
    "validation": "full"
  }
}
```

Defaults:

| Key                            | Default    | Values                        |
| ------------------------------ | ---------- | ----------------------------- |
| `review.profile`               | `focused`  | `full`, `focused`, `fast`     |
| `review.autoConfirmScope`      | `false`    | Boolean                       |
| `review.designDecisionSources` | `standard` | `full`, `standard`, `minimal` |
| `review.validation`            | `full`     | `full`, `quick`, `off`        |

Profile meaning:

- `full`: the current deep behavior with all design-decision sources and full technical validation.
- `focused`: critical and important findings, standard DD sources, and full validation as a safe default.
- `fast`: critical and important findings, reduced DD sources, and fast or disabled validation unless explicitly configured otherwise.

If `review.profile` is set and individual detail values are missing, derive the missing detail values from the profile:

| Profile   | DD sources | Validation |
| --------- | ---------- | ---------- |
| `full`    | `full`     | `full`     |
| `focused` | `standard` | `full`     |
| `fast`    | `minimal`  | `off`      |

Explicitly set detail values take precedence over profile derivations.

### Config migration

Reading the Effective Flow configuration from the project-setup ADR (including the `review` keys) and the one-time migration of an old config is handled centrally by the "Config migration" building block (`config-migration.md`); this building block no longer performs its own per-block migration for `review`. The `review` config schema above (defaults, profile derivation) is unaffected.

### Git tracking

The entire `.effective-flow/` directory must be ignored and untracked. Review never changes
`.gitignore`; if the runtime-state safety guard blocks, it preserves all state and directs the
user to `effective-flow setup`, the sole repair owner.

### Usage

1. Before the first memory, cache, or report lookup, establish the verified dual-root receipt.
   Retain `RUNTIME_STATE_ROOT` from the main porcelain worktree record independently from
   `EXECUTION_ROOT`; abort on an unusable or repository-mismatched main root. Read the absolute
   `<RUNTIME_STATE_ROOT>/.effective-flow/memory.json` handle at the start of the review workflow;
   this lookup is non-mutating and may precede the guard.
2. If the first runtime write requires creating `.effective-flow/`, apply “Runtime-state write
   safety” from `RUNTIME_STATE_ROOT` to the exact directory path `.effective-flow/` immediately
   before its `mkdir`. A later file or child-directory mutation requires its own guard for that
   exact target.
3. A `<RUNTIME_STATE_ROOT>/.sf-memory.json` is adopted by the first `memory` operation, never by
   a preliminary step; report its legacy result fields. Never inspect or remove worktree-local legacy memory.
4. Read the Effective Flow configuration from the project-setup ADR if present (migration of an old config via the "Config migration" building block).
5. Read the absolute `<RUNTIME_STATE_ROOT>/.effective-flow/cache.json` handle if present and
   valid; use only valid, non-stale cache entries. Ignore a same-named cache below
   `EXECUTION_ROOT`.
6. Finish scope/high-risk triage first. Then reserve the IDs of the ordered list of `admitted`
   findings, plus any handed-over acceptance-lens finding, through `review write-report` in local
   mode and `memory reserve` on every other path,
   mapped as `R-0000001`, `R-0000002`, ..., following “Reserve finding IDs before publication”; it
   gates every report, finding issue, and pull-request comment.

**Load on demand:** Read `shared/config-migration.md`, when the Effective Flow configuration is read for the first time or an old config is migrated.

**Load on demand:** Read `shared/issue-tracker.md`, when the resolved tracker target is the forge (`remote`) or an external tool.

**Load on demand:** Read `shared/issue-tracker-forge.md`, when the resolved tracker target is the forge (`remote`) or an external tool.

**Load on demand:** Read `shared/tracker-target.md`, when the resolved tracker target is `external`.

**Load on demand:** Read `shared/security-disclosure-gate.md`, when findings are classified for publication or a withheld security finding is persisted or published.

**Load on demand:** Read `shared/durable-follow-up-gate.md`, when a review observation is about to receive an ID, enter a report, become an issue, or produce an executable next step.

## Wisdom accumulation

At the start of Phase 1, generate a session ID (e.g. via the timestamp `date +%Y%m%d%H%M%S`) and use it consistently for the wisdom file `.effective-flow/.wisdom-accumulation-<SESSION_ID>.tmp.md`. This prevents collisions if several review runs are running in parallel.

Immediately before every creation, update, or deletion of this wisdom file, apply
“Runtime-state write safety” to its concrete path.

The wisdom file carries the outputs of the parallel Phase-2 streams between the phases:

- collected design decisions from Phase 2a (one block per source)
- technical findings from Phase 2b
- reviewer findings from Phase 2c (one block per sub-reviewer)
- acceptance findings and verdicts from Phase 2d, when it runs

Delete the file at the end of the workflow, before `DONE`. On every regular end, pull-request mode
included, also run "Cleanup" of `review-scope` for a run that made a comparison; its rule for the
statement file binds an `ABORT` too.

## Workflow

### Plan-file special case

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default
`docs/plan`).

Before Phase 1 and before any code-review-specific initialization
(config migration, tracker mode, memory, cache, or wisdom file),
check whether a non-blank user argument unambiguously points to a plan file. An empty or
whitespace-only argument skips this and the concept-file special case without calling the helper
and continues with Phase 1's "Without arguments" scope. Otherwise run
`node <skill-root>/scripts/effective-flow-mechanics.mjs plan-reference-resolve` with exactly one
JSON object on standard input — `cwd` the verified root `plan.dir` resolves against (the checkout
root, or `RUNTIME_STATE_ROOT` in hidden mode), `planDir` the configured `plan.dir`, `reference`
the argument. It searches `<plan.dir>/` and `<plan.dir>/archive/` and matches exactly.
`outside-plan-dir`, `not-found` and `ambiguous` are no plan match; a nonzero exit, an unparsable
envelope or `ok: false` (`UNSAFE_PATH` included) stops the run, naming the error code (fail
closed). Report a true `data.archiveIgnored`: the archive was not searched.

If it returns `resolved`, first resolve the same argument against `<concept.dir>/` per the
concept-file special case below. That cross-check belongs here, before the plan branch acts,
because acting first would make the ambiguity unreachable. Here and in the two special cases below,
the ref check of `review-scope` "Reading the argument" also runs before a match acts:

- **Plan match only:** continue with the plan steps below.
- **Plan match and concept match:** the argument is ambiguous. Name both interpretations, ask which
  artifact was meant, and start neither review. Only a bare file name or a title slug can be
  ambiguous — a full path names its directory, and a bare four-digit value stays a legacy plan
  reference.

For an unambiguous plan match:

1. Do not load any code-review configuration, tracker mode, memory file,
   cache, or wisdom file.
2. Acquire the overlap advisory per the pointer below, then read the internal instruction `tools/plan-review.md`.
3. Run it with the resolved plan file and the literal line `Next steps: suppressed`; it returns its
   result here. Pass only the published overlap facts per `plan-overlap`.
4. **Intent approval.** Only in an interactive run of the top-level session, and only when the
   plan review returned its `ready` result, run the offer of the `plan-approval` pointer
   below on the reviewed plan file; `open points remain`, an abort or a persistence failure means
   the plan is not settled and suppresses it. The offer writes only the state that fragment names.
   Report its `Intent approval:` line.
   In every run, when the reviewed plan is open and its header names an issue, then mirror that issue
   once with no `event`; it carries over an approval or its loss.
5. Emit the next-step block per `next-steps` for the returned state, then end this `review`
   workflow; do not start a code review.

**Load on demand:** Read `shared/plan-overlap.md`, when step 2 of the top-level plan-file review branch is reached.

**Load on demand:** Read `shared/plan-approval.md`, when step 4 of the plan-file special case is reached in an interactive top-level run.

**Load on demand:** Read `shared/issue-state-sync.md`, when step 4 of the plan-file special case is done and the open plan's header names an issue.

If it returns `outside-plan-dir`, `not-found` or `ambiguous` and the user clearly wanted a plan
review, do not continue with Phase 1: report the missing plan or ask for the specific
file instead of guessing a code review. Only arguments without clear plan-review intent
may fall through to the normal code-review scope.

### Concept-file special case

Evaluated **after** the plan-file special case and never before it: a bare four-digit value stays a
legacy plan reference and is never read as a concept reference. Like the plan-file case, this
branch needs a non-blank argument and runs before Phase 1 and any code-review-specific
initialization.

**Load on demand:** Read `shared/concept-contract.md`, when the review argument may be a concept reference that must be resolved.

`<concept.dir>` is the concept directory from the Effective Flow configuration (project-setup ADR)
`concept.dir` (default `docs/concept`). Check whether the user argument unambiguously points to a
concept file there. Allowed forms are the full path, the date-slug file name, and the title slug.

If exactly one concept file is found:

1. Do not load any code-review configuration, tracker mode, memory file, cache, or wisdom file.
2. Read the internal instruction `tools/concept-review.md`.
3. Run it with the resolved concept file and the literal line `Next steps: suppressed`.
4. **Intent approval.** Only in an interactive run of the top-level session, run the concept offer
   of the pointer below on the concept file once `concept-review` returns, its abort option
   included, whatever the status or review result. This branch changes only the one concept file
   and, on `Approve`, the one receipt
   `<RUNTIME_STATE_ROOT>/.effective-flow/plan-approvals/concept-<artifactId>.json`. Report its
   `Intent approval:` line.
5. Emit the next-step block per `next-steps` for the returned state, then end this `review`
   workflow; do not start a code review.

**Load on demand:** Read `shared/plan-approval.md`, when step 4 of the concept-file special case is reached in an interactive top-level run.

An argument that matches both a plan file and a concept file is ambiguous. That case is decided by
the cross-check in the plan-file special case above, which runs first and asks instead of starting
either review; the rule is stated there so it stays reachable. If no concept file or several
concept files match and the user clearly wanted a concept review, report the missing concept or ask
for the specific file instead of guessing a code review.

### Pull-request special case

Evaluated **after** the plan-file special case and never before it: a bare four-digit value stays a
legacy plan reference and is never read as a pull request.

A PR reference is `#42`, a bare number that is not four digits, or a PR URL — the path segment
`/pull/` (GitHub) or `/pulls/` (Forgejo) marks it, and an `/issues/` URL is not one. Resolve it
through the PR resolution of the loaded "PR review comment integration".

On a resolved pull request:

1. The review scope is that pull request's change, compared per `review-scope`; Phase 1 determines no other scope.
2. Do **not** resolve the tracker target in Phase 1 and do not apply its fail-closed classes. This
   path is inherently forge-bound: it publishes onto the pull request and performs no tracker
   write, so a missing `tracker.externalTool` or an unreachable external connection never aborts
   it. Required is only the forge preflight: detect the host and CLI and probe availability and
   authentication.
3. Finding IDs come from `memory reserve` as usual.
4. Phases 2 and 3 run unchanged, except that an explicit invocation adds stream 2d and its Phase-3
   rules from the loaded "Acceptance lens (stream 2d)".
5. Phase 4 publishes the Phase-3 finding set, and the acceptance summary when 2d ran, through the
   loaded "PR review publication" instead of the local-mode report or the finding issues of a
   publishing target.
6. Emit per the shared selection in `next-steps`, retaining any verified source association and
   observed PR outcome; a published `incomplete` criterion is part of that outcome and leads to the
   invocation of the `next-steps` incomplete-criterion row, in plan-aware selection as in the
   fallback. Only its generic fallback uses the pull-request row.

An argument that plausibly matches both a plan file and a pull request is ambiguous: name both
interpretations and ask, never guess. A merged or closed pull request is reviewed read-only and
reported as such; one belonging to another repository is reported read-only and not reviewed.

**Load on demand:** Read `shared/pr-review-integration.md`, when the review argument may be a pull-request reference that must be resolved, or findings are published onto a resolved pull request.

**Load on demand:** Read `shared/review-acceptance-lens.md`, when an explicit `review <PR>` reaches Phase 2, or Phases 3 and 4 handle a 2d finding or the acceptance summary.

### Phase 1: Scope

1. Read the arguments.
2. Load the Effective Flow configuration, migrate it if necessary, and determine the review profile, DD source profile, and validation mode. Additionally resolve the tracker **target** according to "Issue-tracker integration (remote mode)" — not only the mode (config `tracker.mode`, argument/per-run signal, and possibly a first-call query). For the forge target: detect the host and CLI and check CLI availability and authentication in advance; if the CLI is missing, abort clearly (no silent fallback to `local`). For `external`: `tracker.externalTool` must be set, and exactly one connection is established and checked in advance against the capabilities direct publication needs — create an issue, list issues without classification filters, verify the authenticated identity and author of each artifact, and read and publish the issue-bound finding comment. New reviews need no container capability. Each of the four fail-closed classes aborts before the first write, and neither missing connection nor missing capability falls back to the forge or to `local`. Name the resolved target — for `external` with tool identifier and connection — in the status output and in the Phase-4 summary. **Hidden mode** (`visibility: hidden`, the main checkout's local configuration, config locator step 0) pins the target to `local`: if an argument or per-run signal nevertheless requests the forge or an external tool, stop before any probe, tracker access, or write with one message that hidden mode is active and allows only the local report.
3. Resolve the concrete output language once before any Phase-2 delegation: resolve
   `language.workflow` for local review artifacts and `language.forge` for published tracker
   artifacts, then set `<review-output-language>` from the resolved target. Record the concrete
   `de`/`en` value in the wisdom context and pass it to every Phase-2 agent. Do not let delegated
   agents re-read or reinterpret the project setup ADR.
4. Determine the scope per `review-scope`: "Reading the argument" or "Without arguments", then the
   comparison of a diff scope. Name it in the status output before Phase 2; a scope without a change
   ends the run here.
5. Examine the project structure and classify the scoped files into routing buckets. For the entire codebase only, use a valid `scopeIndex` cache if Git HEAD, dirty state, and relevant file changes match the current situation.
6. Determine the final review scope (the comparison's path list, or a directory description).
7. Determine the active finding scope: the default is only critical+important, unless the user has explicitly requested a comprehensive review.
8. Obtain user confirmation only if the scope or review goal is unclear.
9. Skip the scope confirmation if the user has explicitly specified the scope, if `review-scope` starts the scope without a question, or if `review.autoConfirmScope: true` is set and the scope determination is unambiguous. Still ask if there are uncommitted changes and the desired scope is not unambiguous.

If a scope confirmation is required per the rules above: Ask the user: **Review scope confirmed?** Answer with "Yes" or enter feedback as free text.

### Phase 2: Parallel data collection

First review the available skills and include `effective-delivery` per skill discovery; if the skill is missing, the "Minimal fallback without the skill" at the end applies. Discovery runs once before the streams start.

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

Start up to four independent streams (2a-2c, plus 2d in explicit pull-request mode) simultaneously. Batch `select` for their ready parallel spawns per "Executable model selection". Write each stream's outputs to the wisdom file.

#### Phase 2a: Design-decision collection (parallel per source)

**Load on demand:** Read `shared/system-state.md`, when Phase 2a starts, or Phase 3 filters a finding against a decision or checks the change's domain terms.

Before the sources start, read the system state once per `system-state`. The entry's decision lines
become anchors for the ADR source only.

Determine the active design-decision sources from `review.designDecisionSources`:

- `full`: all sources listed below.
- `standard`: ADRs, plan files, and convention files.
- `minimal`: ADRs and convention files.

Start a dedicated sub-agent for each active source **in parallel**. Each sub-agent searches only its own source:
Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
Model selection site: `review/design-decision-sources` (`shared/model-selection.md`).

- ADR — `docs/decisions/`, `docs/adr/`, `adr/`, `*.adr.md`. ADRs may exist in the living, slug-named format (`# <title>`, `## Status`) **or** in the numbered old format (`# NNNN — title`); both forms are read, and the search globs stay unchanged. **Exception:** the Effective Flow project-setup ADR (config, known slug `effective-flow-project-setup`, old `firmo-project-setup`, each matched after stripping an optional leading `^\d+[-_]` numeric prefix, e.g. `docs/adr/effective-flow-project-setup.md` or `docs/adr/0002-effective-flow-project-setup.md`) is configuration, not an architecture rationale, and is **not** collected as a design-decision source.
- Plan files — `<plan.dir>/`, `plans/`
- Convention files — `CLAUDE.md`, `AGENTS.md`, comparable convention files
- Code comments — `@design-decision`, `DELIBERATE`, `INTENTIONAL`, `DESIGN:`
- Lint suppressions with a rationale — `eslint-disable ... -- [reason]`, `@ts-expect-error [reason]`
- Previous review reports — `.effective-flow/review/review-report-*.md`

Inactive sources are not searched and are documented in the wisdom section as "skipped by profile". Use valid `designDecisions` cache entries per source if their invalidation data still matches; otherwise recompute the source and update the cache after a successful extraction.

Each sub-agent returns a list of design decisions in the format:

```text
- [DD-001] [source] [area/file]: [summary]
```

If a source is empty: end the list with "none found".

Write all results to the wisdom file under `## Design decisions` with sub-sections per source.

#### Phase 2b: Technical validation

**Load on demand:** Read `shared/top-level-gate-run.md`, when this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line.

**Load on demand:** Read `shared/full-suite-limits.md`, when this phase starts or defers a full suite, or reads a check `not executed (time)`.

1. Observe `review.validation`, unless `review-scope` "Checkout not clean at the reviewed head" rules the validator out:
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
   Model selection site: `review/technical-validation` (`shared/model-selection.md`).
   - `full`: Start `effective-flow-code-validator` in check mode `full` (all safely discovered repository-native checks, no fixes).
   - `quick`: Start `effective-flow-code-validator` in check mode `quick` (prefer a fast combined repository-native check; otherwise run the safely discoverable fast checks and skip the rest with reasons).
   - `off`: Do not start a validator. Document in the wisdom file and in the report that technical validation was disabled by the profile.
2. Collect technical problems in the wisdom file under `## Technical findings`. Step 1 is the
   review's only full-suite point: review fixes nothing, so no later round runs the suite.
3. Use valid `validatorScripts` cache entries only for script detection and profile selection. Do not use cached error lists as the current validation result.

#### Phase 2c: Quality review

1. **Reviewer selection per routing bucket:**
   Tier `deep`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`).
   Model selection site: `review/quality-review` (`shared/model-selection.md`).
   - Frontend → `effective-flow-frontend-reviewer`
   - Backend / CLI / Node.js → `effective-flow-nodejs-reviewer`
   - Rust → `effective-flow-rust-reviewer`
   - Other clearly identified product code → emit the reduced-depth notice, then `effective-flow-generic-product-reviewer`
   - Tooling/configuration/repository metadata → technical findings from `effective-flow-code-validator`; do not use a product reviewer
   - Mixed scopes → all reviewers selected for their own files; never demote a recognized specialist bucket
   - Clarification-required → stop that bucket and ask a focused file-role question
2. **Directory-split heuristic** (per routing bucket in scope):
   - Count the files in scope for this bucket.
   - **≤ 30 files:** one reviewer sub-agent for the whole bucket.
   - **> 30 files:** Split the scope by top-level directory (e.g. `src/components/`, `src/pages/`, `src/lib/` for frontend; `src/routes/`, `src/services/`, `src/middleware/` for backend; `src/`, `crates/<name>/src/` for Rust). One dedicated reviewer sub-agent per top-level directory. If a top-level directory still has > 30 files: split recursively one level deeper — at most **3 recursion levels** from the first split.
   - **Fallback for flat repos:** If no sub-directories exist, all files lie directly in the root scope, or the maximum recursion level is reached and a bucket still contains > 30 files: split the file list into alphabetical blocks of ≤ 30 files each and assign each block its own reviewer sub-agent.
   - For the entire codebase only, a valid `scopeIndex` cache may provide the file list, routing buckets, and split calculation. If the invalidation does not clearly match, recompute the split.
3. **Assignment to each reviewer sub-agent:**
   - comprehensive review of the assigned files; for a diff scope, the diff path, path slice and claims per `review-scope` "Reviewer handoff"
   - observe the active finding scope
   - write finding titles, problems, solutions, and other human-readable result prose in the
     concrete Phase-1 `<review-output-language>`; do not resolve configuration independently
   - **no design-decision check in the reviewer** — the design decisions are reconciled centrally in Phase 3, which keeps the reviewer assignment lean. This instruction overrides contrary default rules in `effective-flow-frontend-reviewer`, `effective-flow-nodejs-reviewer`, `effective-flow-rust-reviewer`, or `effective-flow-generic-product-reviewer`: in Phase 2c, reviewers must not search for, filter by, or factor design decisions into the confidence.
   - for each finding:
     - severity
     - area
     - file + line
     - problem
     - solution
     - confidence
     - complexity
4. All reviewer sub-agents run **in parallel** (both across routing buckets and within a bucket when there is a directory split).
5. Collect all findings in the wisdom file under `## Reviewer findings` with sub-sections per sub-reviewer.

#### Phase 2d: Acceptance lens

Explicit `review <PR>` only: run the loaded "Acceptance lens (stream 2d)".

### Phase 3: Aggregation and design-decision filter

**Precondition:** Start Phase 3 only once all Phase-2 streams (2a, 2b, 2c, and 2d when it runs) have reported `DONE` (or `ABORT`). Opportunistically reading the wisdom file ahead while a stream is still writing would process incomplete data.

1. Aggregate findings from `## Technical findings`, all sub-sections under `## Reviewer findings`, and `## Acceptance findings`. When Phase 2a found a glossary, add one Note-level finding of the orchestrator's own for each domain term the change introduces that the glossary lacks; Phase 2c reviewers stay without it.
2. **Preliminary scope/high-risk triage:** before dropping a low-confidence candidate, identify a
   possible `current-scope` violation or a credible path to material harm/irreversibility. Run its
   single bounded evidence/containment check now. Resolve it or stop; do not silently remove it.
   A 2d finding below confidence 80 is exempt under the acceptance lens's confidence exception.
3. Finding-quality check. The **reasoning** behind evidence assessment, validation, candidate rejection, dedup judgment, and prioritization follows `effective-delivery` (see "Delegation contract: generic audit reasoning") where available; if the skill is missing, the minimal fallback applies. The following **deterministic thresholds and keys** remain an Effective Flow output contract in every case and are not handed off to the skill:
   - filter out confidence < 80
   - remove duplicates (same area, same file+line, similar problem)
   - check severity consistency
   - filter findings outside the active finding scope out of the main report
4. **Central design-decision filter** (this is the only place where design decisions are reconciled against findings):
   - Read all entries collected under `## Design decisions` in the wisdom file.
   - Check each remaining finding individually for whether it is covered by a documented design decision.
   - On a match: remove the finding from the main report and move it into the "Skipped findings (design decisions)" table with a source reference. A system-state entry summary line never matches; only the decision source itself can (for an ADR, its text).
   - In case of uncertainty (partial overlap): keep the finding in the report but annotate it with a reference to the potentially relevant design decision.
   - A 2d finding follows the acceptance lens's filter rule instead.
5. Group same-run candidates by normalized root-cause signature, finish known-reference and exact
   signature deduplication, reconcile severity, then apply the loaded “Durable derived-work gate”
   once to the batch. Only a confidence-at-least-80 candidate may become `admitted`.
   `current-scope` and unresolved `uncertain` block this run, except a 2d finding under the
   acceptance lens's step-5 exception; `closed` is terminal and produces no
   actionable finding. When this was an explicitly requested standalone audit, retain only its
   short title and closure reason for the non-executable appendix.
6. **Central security classification:** classify every `admitted` finding as `local-only` or
   `publishable` per the loaded “Security disclosure gate”. Admission always precedes disclosure.
   Record the class, exposure marking, and reason in the wisdom file so Phase 4 does not re-derive
   them.
7. Determine the follow-up action for each admitted finding:
   - defect → `effective-flow fix`
   - structural problem → `effective-flow refactor`
   - missing functionality / safeguard → `effective-flow build`
   - pure documentation gap, outdated documentation, incorrect examples, missing migration, CLI, or API documentation → `effective-flow docs`
8. Formulate prompt suggestions:
   - directly copyable plain text
   - no surrounding quotation marks
   - no escape sequences like `\"`

### Phase 4: Report

Phase 4 branches according to the tracker target resolved in Phase 1. On the `local` target a
Markdown report contains admitted findings and, only for an explicitly requested standalone audit,
the closed non-executable appendix. On a publishing target — the forge or an external tool — one
direct issue is created per admitted root cause; no new review epic/container is created. A local
report is written only for admitted findings the security classification held back. The finding
numbering from `.effective-flow/memory.json` applies to admitted findings only.

**Helper call shape.** Write every call of the five JSON helpers as exactly one simple command:

```text
node <skill-root>/scripts/<helper>.mjs <argv> <<< '<json>'
```

with exactly this `<argv>` per helper: `effective-flow-state.mjs <group> <operation>` or `effective-flow-state.mjs merge-gate run-record <operation>`,
`config-resolve.mjs resolve`, `config-resolve.mjs no-ci-policy`, `config-resolve.mjs conflict-validation` or `config-resolve.mjs review-fix-validation`,
`conflict-validation.mjs <operation>`, `overview.mjs <operation>`, and `remote-tracker.mjs <operation>`, or `<operation> --apply` for a mutation.

- Resolve `<skill-root>` from the currently loaded Effective Flow skill, in the form it was
  reached (a symlinked install path included, never resolved through `realpath`), and spell it out
  literally as an absolute path. Never use a shell variable, `$PWD`, `~`, command substitution,
  `cd … &&`, an `echo … |` or `printf … |` pipe, a heredoc, a loop or function, a compound
  command joined by `;`, `&&` or `||`, a trailing `echo "exit=$?"` or any other trailing command,
  or `| grep` or any other pipe on the output. Read the exit status and the envelope from the tool
  result itself.
- Every JSON value is literal too: `cwd`, where sent, is the literal absolute path its owning
  contract names (`RUNTIME_STATE_ROOT` for `effective-flow-state.mjs`), never `$PWD`. Write a `'`
  inside the JSON as `'\''`.
- The Claude Code allow rule matches only this literal shape, so any other shape prompts for
  permission on every call. The rule binds every harness, since it is also the auditable shape.

**Persistence gate.** No finding appears in chat or is published before its IDs are reserved and
its artifact exists. Per path:

- **Local mode:** with at least one admitted finding, one `review write-report` call (local step 2)
  reserves the IDs, writes the report and returns `ok: true` with `result.summary` (overflow: its
  fragment), the only chat presentation of its findings.
- **Publishing target:** `memory reserve` (step 4) before any tracker write; the only local
  artifact is the security report.
- **Pull-request special case:** `memory reserve` before anything is published onto the pull
  request; the only local artifact is the security report for withheld `local-only` findings. A
  chat-only outcome (hidden mode, a closed or foreign pull request reported read-only, a declined
  publication) has the chat report itself as its artifact, presented after `memory reserve`.
- **Plan-file and concept-file special cases:** no IDs and no report.
- **Standalone-audit appendix only** (no admitted finding, an eligible appendix entry): local mode
  allocates the path alone through `name-allocate`, reserves nothing, and writes the appendix-only
  report.
- **No admitted finding and no appendix entry:** nothing is reserved or written on any path.

#### Local mode

1. Reuse the Phase-1 `language.workflow` value for the complete new local report. Existing reports
   retain their clearly recognizable language. Pass the same concrete language to report writers.
2. With at least one admitted finding, reserve the IDs, write the report and obtain its summary in
   one call:

   ```text
   node <skill-root>/scripts/effective-flow-state.mjs review write-report <<< '{"cwd":"<RUNTIME_STATE_ROOT>","owner":{"workflow":"review"},"language":"<language>","invocationPrefix":"effective-flow","scope":"<scope>","projectType":"<project type>","findings":[<finding>,…]}'
   ```

   - Run exactly this one command from any directory: no `cd`, no other command around it. The
     JSON stays on one line: a multi-line value writes its line breaks as `\n`, a `'` as `'\''`.
     `language` is step 1's value; `scope` and `projectType` are the header's values, a diff scope
     as "Naming the scope" of `review-scope` states it.
   - `findings` lists the admitted findings in order, mapped onto `result.firstId` to
     `result.lastId`. Each is one object with `title`, `severity` (`Critical`, `Important`, `Note`),
     `complexity` (`Low`, `Medium`, `High`), `area`, `file` (`path:line`), `problem`,
     `recommendation`, `action` (`fix`, `refactor`, `build`, `docs`), the Phase-3 admission record
     as `admissionReason` (`material-harm` or `irreversible-commitment`), `evidence`,
     `evidenceDigest`, `currentReachability`, `rootCauseSignature`, `scopeAndContainment`, `whyNow`
     and `completionCondition`, optional `promptSuggestion`, and `security`: the Phase-3 exposure
     marking, `external` or `internal`, for every `local-only` finding and `none` for a `publishable` one.
   - Optional: `skipped` (design-decision skips, items `{finding, designDecision, source}`),
     `closedObservations` (explicit standalone audit only, items `{title, reason}`), `notesFiltered`
     (step 3) and `validationSkipped` (step 4).

   Handle the result; once IDs are reserved, never call `review write-report` again. A stop below
   (`REPORT_WRITE_FAILED`, a second `INVALID_INPUT`) keeps the wisdom file; a re-run reserves a new range:

   - `ok: true`: the report exists at `result.reportPath`; step 6 presents `result.summary`.
   - `INVALID_INPUT` (nothing reserved): correct the named key once and retry; a second one stops
     the run, naming the key.
   - `INPUT_TOO_LARGE`, or the shell refuses the command with "Argument list too long": take the
     overflow path loaded below.
   - `REPORT_WRITE_FAILED`: stop, naming its reserved range as a permanent ID gap and its failing
     step. A guard code there, like any runtime-state guard refusal, preserves all state and
     directs the user to `effective-flow setup`.
   - Every other outcome follows `memory reserve` in “Memory operations”.

**Load on demand:** Read `shared/review-write-report-fallback.md`, when `review write-report` returned `INPUT_TOO_LARGE` or the shell refused it with "Argument list too long".

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when `write-report`'s result carries `migration.performed: true` or `migration.failed: true`.

**Path-only allocation** (the overflow path's re-allocation, the appendix-only report, and the
publishing target's security report): resolve the handle below
`<RUNTIME_STATE_ROOT>/.effective-flow/review/`, running all directory lookups and collision checks
there; guard a missing `.effective-flow/` and then a missing `.effective-flow/review/`, each
exactly, immediately before its `mkdir`; take `data.path` of `name-allocate`
(`node <skill-root>/scripts/effective-flow-mechanics.mjs name-allocate`, exactly one JSON object on
standard input: `cwd` the absolute `RUNTIME_STATE_ROOT`, `dir` `.effective-flow/review`, `family`
`review-report-local`; a nonzero exit, unparsable envelope or `ok: false` stops the run, naming
the error code). Guard the concrete report file again immediately before writing it. Use the report
format below. Never inspect or create a report below a linked execution worktree.

3. If the active finding scope only covers critical and important findings (default), leave notes
   out of `findings` and send `"notesFiltered":true`, which renders the filtered-notes line.
4. If `review.validation: off` was active, send `"validationSkipped":true`. The helper renders the disclosure banner for a `local-only` finding. The publication gate is a no-op here, because local mode publishes nothing. If no admitted finding and no eligible standalone-audit appendix entry remains, write no report and reserve no IDs.
5. Update valid cache areas (`designDecisions`, `validatorScripts`, and for the entire codebase only `scopeIndex`) only after a successful recomputation. Do not write review findings to the cache.
6. Present `result.summary` as returned; the overflow path presents as its fragment states.
7. Delete the wisdom file.
8. If the report contains at least one admitted finding, emit the next-step block per `next-steps` as the last element of the report presented in chat; without an admitted finding, only the retrospective slot of `next-steps` applies.
9. If an explicitly requested standalone audit report contains only the closed non-executable appendix, it matches no next-steps row.

#### Publishing target (forge or external tool)

Use "Finding records" in the remote helper reference. For an external target, use the resolved
connection's verified identity, reads, and writes under "Tracker target". Keep the local security
report in `language.workflow` and publish in the Phase-1 `language.forge`.

1. Resolve `data.trackerLabels` for the display label roles. Ensure only the labels needed for
   confirmed publication, after the disclosure gate in step 5. On an external target use the
   connection's classification primitive when available.
2. Deduplicate publishable findings against the verified finding records in every state. Stop
   publication on an incomplete scan or unresolved owned record. A possible semantic match
   outside the exact helper keys can be noted in the new finding.
3. **Dedup withheld findings:** Run the local dedup of the loaded "Security disclosure gate" for the `local-only` findings, which remote dedup cannot see. This must finish before the reservation, so a finding already recorded in an earlier report consumes no new ID.
4. **Reserve IDs:** Reserve one `R-XXXXXXX` range through `memory reserve` (“Reserve finding IDs before publication”) for the ordered list of all remaining admitted findings of **both** disclosure classes.
5. **Run the security disclosure gate:** the local security report and then the publication offer follow the loaded "Security disclosure gate" — in that order and before any tracker mutation. Use local mode's path-only allocation, directory guards, and collision mechanics (no `review write-report` call: step 4 already reserved the IDs), and never inspect or create a report below a linked execution worktree.
6. **Create direct finding issues:** Use `finding-build` and publish one issue per reserved admitted
   root cause. Publish the `publishable` findings plus the withheld
   findings only when the disclosure gate returned an explicit publication confirmation. Leave `Epic`
   empty. Publish and verify the issue-bound record as specified in "Finding records". On a partial
   failure, report the existing issue and unresolved record, preserve the reserved range and stop
   creating new issues. Resume a known issue by verifying its exact payload and comments first.
7. **No new container:** Do not create an epic, checklist container, or parent/sub-issue relation.
   Design-decision skips and closed observations stay in the authorized report/chat boundary and
   create no tracker artifact. Existing epics remain readable only for backward compatibility.
8. **Empty result:** If no new admitted finding remains after dedup, create no tracker issue and
   report that no durable work was created. If every admitted finding stayed local, report only the
   local security report path.
9. Reserve nothing after publication; the range was already persisted in Step 4.
10. Report to the user the resolved target (for `external` including tool identifier and connection),
    every direct finding reference created in this run, the number deduplicated and closed, plus the
    number withheld and local report path. If this run published to a different target than the
    previous run recorded, state that deduplication does not span targets and findings may already
    exist in the old one.
11. Delete the wisdom file.
12. Emit the next-step block per `next-steps` as the last element of the report.

**Completion condition (no correction loop):** The review is complete when every candidate has one
gate outcome, no `current-scope` (a handed-over 2d finding counts as handed over) or unresolved
`uncertain` candidate remains, and every admitted
finding is available — locally in the report or on a publishing target as a direct finding issue,
with withheld findings in the local security report. The exact admitted ID range was reserved
atomically before publication and the wisdom file was deleted. The run is incomplete while an
admitted finding has no reserved ID or, in local mode, no report entry. The standalone-audit closed appendix,
when explicitly requested, is complete but non-executable.

**Load on demand:** Read `shared/review-report-format.md`, when a report is written by hand (the overflow path, the appendix-only report, the security report) or an existing one is augmented.

## Known limitations

- **The directory split in Phase 2c** can obscure cross-cutting issues across module boundaries (e.g. architecture consistency between `src/components/` and `src/lib/`). For repos where such cross-module reviews are important: override the threshold in the user argument or review the entire scope without a split.
- **Reviewers in Phase 2c have no design-decision context** — a deliberate trade-off in favor of speed. The central filter in Phase 3 catches documented design decisions but, in ambiguous cases (partial overlap), may produce more false positives than a reviewer-informed pass.
- **Phase 3 may only start once all Phase-2 streams are complete.** An LLM orchestrator must observe this synchronization explicitly — opportunistic pre-reading while a stream is still writing leads to incomplete data in aggregation and filtering.

## Minimal fallback without the skill

Only relevant if `effective-delivery` is not available. Brief core guidance for the finding-quality reasoning in Phase 3 so that `review` degrades cleanly – **not** a second full audit handbook:

- A finding counts only with concrete evidence (file+line, reproducible cause); discard vague or purely stylistic guesses.
- Merge duplicates via the content signature (file+line, area, similar problem), not via the wording.
- Prioritize by impact: highest damage × probability of occurrence first; broadly effective causes before local symptoms.
- The deterministic gates above (confidence < 80, severity consistency, finding scope) remain unchanged.

## Rules

- **Always start** Phase 2 (2a, 2b, 2c, and 2d when it runs) **in parallel** — no sequential processing.
- Within Phase 2a, all design-decision sources in parallel.
- Within Phase 2c, all reviewer sub-agents in parallel (across routing buckets and across directory splits).
- Reviewers in Phase 2c check **no** design decisions — the central filter happens in Phase 3.
- On the `local` target, this skill writes the review report, temporary wisdom, memory, and valid cache entries. On a publishing target, it additionally writes direct admitted finding issues through the resolved target and writes a local report only for findings withheld by the security gate. It creates no review container. Every local runtime mutation uses “Runtime-state write safety”.
- A security-classified finding never reaches a tracker without the explicit per-run confirmation from the publication gate. This binds the forge and an external target alike, overrides `tracker.mode` and every other configuration, and no config key switches the gate off.
- Publication never spans two targets: `Signature` dedup and the reserved `R-XXXXXXX` range see only the resolved target, so report the limitation when this run publishes to a different target than the previous one.
- Prompt suggestions must be directly copyable without quotation marks and without escape sequences (applies to the report and the issue body alike).
- The active finding scope (default: only critical+important) must be respected in the report or in the finding issues.
