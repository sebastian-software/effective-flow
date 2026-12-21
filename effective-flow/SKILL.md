---
name: effective-flow
description: "Effective Flow — software engineering workflows as tools, invoked via effective-flow <tool>. Thin router skill with lazy loading: a tool's full instructions are read only when the tool is invoked. Tools: capture, concept, foundation, investigate, plan, overview, plan-issue, triage, issue-buddy, backlog-audit, apply, build, fix, refactor, docs, maintain, iterate, review, retro, focus, deliver, commit, pr, merge-gate, autopilot, setup, flow-upgrade, cleanup, version."
argument-hint: "[capture|concept|foundation|investigate|plan|overview|plan-issue|triage|issue-buddy|backlog-audit|apply|build|fix|refactor|docs|maintain|iterate|review|retro|focus|deliver|commit|pr|merge-gate|autopilot|setup|flow-upgrade|cleanup|version]"
metadata:
  source-repository: "https://github.com/sebastian-software/effective-flow"
---

# Effective Flow

Effective Flow bundles complete software-engineering lifecycle coverage as tools invoked via `effective-flow <tool>` (version 2.0.1 (7b3aa446)).

This router skill is deliberately **thin**. It carries the tool catalog, the dispatch rule, and
the minimal universal worker-resolution and leaf-handoff bootstrap under "Rules", and the
session-title checkpoints every tool run applies; a tool's full, tool-specific instructions are
loaded from `tools/<tool>.md` **only when needed**. This keeps the session lean and avoids token exhaustion from preloading all tools.

## Invocation

- Claude Code (CLI, desktop, IDE): `/effective-flow <tool> [arguments]`
- Codex: `$effective-flow <tool> [arguments]`
- T3 Code, with any provider including Claude: `$effective-flow <tool> [arguments]`

The portable instructions below use `effective-flow <tool>` as harness-neutral notation; chat text never shows it.
Chat text you write yourself (tool catalog, deprecated-alias notice, next-step block, invocation suggestions) uses the syntax of the client surface the user types into, not of the model or provider:
`/effective-flow` only when the session context identifies Claude Code itself with no wrapping host; T3 Code (its runtime information or its `t3-code` MCP tools), any other wrapping host, or no clear signal means `$effective-flow`.
Identify the surface only from context signals, never from a shell or environment check.
The form this skill was invoked with is no signal: T3 Code forwards a `$` chip as a native slash command.
Persisted artifacts (plans, issues, PRs, commits) keep the harness-neutral notation, and relayed worker reports keep their wording.

## Dispatch rule

1. **No `<tool>`, or rule 3 ends without a confirmed tool:** Output the **grouped** tool list below for orientation so the user can choose the right tool, and do nothing else. Do not guess which tool might be meant: rule 3 may propose one, never run it unconfirmed.
2. **Valid `<tool>`:** the lowercased first argument, or the tool rule 3 confirmed, equals a canonical lowercase tool name `<name>`. Read the file `tools/<name>.md` in this skill directory, never the typed spelling, and follow it verbatim. Pass the remaining arguments through to the tool unchanged, except that a line exactly `Long-gate acceptance run` is a control line: remove it before the tool parses its arguments and keep it only as the opt-in signal of the user's own invocation. Do **not** read any further tool files in the process — only the one that corresponds to the invoked tool. A first argument that lowercases to a deprecated alias follows the alias clause below under that lowercase name.
3. **Unknown `<tool>`:** a first argument outside `^[A-Za-z0-9._-]{1,64}$` never enters the shell: rule 1. Otherwise run `node <skill-root>/scripts/tool-name-suggest.mjs suggest <<< '{"input":"<first argument>"}'` once and act on `data.outcome`:
   - `exact`: rule 2 with `data.tool`, through the alias clause when `data.matchedName` names an alias.
   - `suggestion`, shown as `effective-flow <data.tool>`: with any `Run state:` line in the arguments, run nothing, output the suggestion as the rerun invocation for the unchanged original arguments, and stop. Otherwise ask once "Did you mean" the suggestion and end the turn. Only an unambiguous yes leads to rule 2 with `data.tool` and the original remaining arguments; any other reply leads to rule 1.
   - `ambiguous`: one line `Close matches:` naming each `data.candidates` entry as `effective-flow <name>`, then rule 1, asking nothing.
   - `none`, an error or a failed call: rule 1.

For the `apply` tool, its instructions may in turn load an appropriate **internal** file (`tools/apply-plan.md`, `tools/apply-review.md`, or `tools/apply-issues.md`), depending on the detected source. These internal files are not directly invocable via `effective-flow`.

Some retired tool names stay invocable as **deprecated aliases**. They are deliberately absent from the catalog below, so rule 1 does not apply to them, and the tool file of an alias is the one case in which rule 2 allows a second tool file to be read:

- `effective-flow pr-review` is the deprecated former name of `effective-flow merge-gate`. Read `tools/pr-review.md`, which reports the deprecation and then follows `tools/merge-gate.md` with the arguments unchanged.

## Tools

The tools are grouped below by usage intent.

### Record work
_turn a described problem or idea into tracker issues_

- `effective-flow capture` — Turns a described problem or idea into tracker issues after a preview you approve.

### Understand what to do
_Analysis & planning before code_

- `effective-flow concept` — Creates the concept for a new application – complete, but still on the surface.
- `effective-flow foundation` — Turns an approved concept into the founding documents and the first plan of a new project.
- `effective-flow investigate` — Finds the cause of a bug or surprising behavior – pure analysis, no code.
- `effective-flow plan` — Writes actionable local plans and can publish them; `plan #N` plans an issue as one local plan file.
- `effective-flow overview` — Shows where a plan, concept or goal stands and the best next step.
- `effective-flow plan-issue` — Clarifies issues before planning and splits them into sub-issues; plan an issue with `plan #N`.
- `effective-flow triage` — Decides whether single issues should be rejected, implemented or need work, with cited reasons.
- `effective-flow issue-buddy` — Checks trusted issues and optionally publishes draft plans.
- `effective-flow backlog-audit` — Checks open issues and plans against one goal and maintains its goal epic.

### Implement a change
_from a clarified plan/issue to code_

- `effective-flow apply` — Starts implementation from a finished source (plan, issue or review finding).
- `effective-flow build` — Fully implements a new feature – plan, code, tests, review, completion.
- `effective-flow fix` — Fixes a specific bug with a minimal, regression-guarded intervention.
- `effective-flow refactor` — Improves structure or readability without changing behavior.
- `effective-flow docs` — Creates or updates documentation without changing product behavior.
- `effective-flow maintain` — Runs recurring maintenance: dependency updates and security fixes.
- `effective-flow iterate` — Feeds PR review notes and instructions back into an existing PR as new commits.

### Ensure quality

- `effective-flow review` — Checks code for quality and findings – or, more deeply, an existing plan.
- `effective-flow retro` — Reviews one session for supported improvements – current conversation, supplied export, or available native history.
- `effective-flow focus` — Checks one selected session's goal trajectory – subject to host qualification, with a cited chat-only verdict.

### Deliver changes

- `effective-flow deliver` — Delivers confirmed local changes as coherent commits in a clean pull request or a local merge.
- `effective-flow commit` — Commits the staged changes with a fitting commit message.
- `effective-flow pr` — Opens a pull request from your branch (GitHub or Forgejo).
- `effective-flow merge-gate` — Drives an open pull request through checks, bot notes, and – if allowed – the merge.

### Automation
_unattended from issue or plan to a draft pull request_

- `effective-flow autopilot` — Takes one issue or plan unattended to a draft pull request, with decisions recorded.

### Set up & info

- `effective-flow setup` — Sets up Effective Flow from a workflow profile, Express defaults, or a guided wizard.
- `effective-flow flow-upgrade` — Migrate an existing project to 2.0, resume a migration or re-stamp an active record.
- `effective-flow cleanup` — Cleans migration remnants and safely reports or removes verified Effective Flow worktrees, stopped merge-gate ones and schema-invalid records included, plus finished merge-gate presence markers and report records, autopilot ledgers, orphaned planning claims, pilot reservations and pilot gate observations.
- `effective-flow version` — Shows the installed Effective Flow version.

## Language support

| Scope                                                     | Depth                                                                                                 |
| --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Frontend JavaScript/TypeScript, Node.js backend/CLI, Rust | Specialist implementer and reviewer                                                                   |
| Other clearly identified product code                     | Disclosed reduced-depth implementer and qualitative reviewer, following repository-native conventions |
| Tooling, CI, configuration, repository metadata           | Tooling-only generic implementer plus technical validation                                            |

The workflow is complete across its lifecycle; it does not claim equal specialist expertise in
every language. Unknown product languages route automatically to the reduced-depth path after a
visible notice. A genuinely ambiguous file role or unsafe-to-infer native command requires focused
clarification instead of a guess.

## Rules

- Never load multiple tool files "just in case"; always only the currently invoked tool (plus, if applicable, the single internal `apply` source).
- A tool file's **Structure gate** line runs before every other step of that tool, also when an alias, `apply` or another workflow reaches the file.
- Specialist workers (implementers, reviewers, validators, test/docs writers …) are **not** `effective-flow` tools. Only the workflow/tool orchestrator may start worker roles or analysis fan-out, using bundled `workers/effective-flow-<worker>.md` contracts delegated through the host harness's built-in general-purpose subagent mechanism or, for eligible worker leaves, the transport in `shared/t3-delegation-transport.md`; workers are leaf executors and never delegate further. Invoking a tool is the user's standing request for exactly that internal delegation. Load or delegate only the selected worker, never the full worker set.
- Start each worker with zero inherited turns when supported, otherwise the smallest host-supported history, and give it a compact self-contained handoff: objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. Anchors are the locations the orchestrator already holds, forwarded without exploring to produce them: a repository-relative path plus a symbol, heading or test title, with a line number as a hint and an optional staleness label that is never a location. They are starting points, not scope. The worker resolves each anchor path against its own execution root and checks the anchor with its first read of that file, searching on its own when it no longer matches; it drops a path that is absolute, contains `..` or resolves through a symlink out of the execution root, and names each dropped or unresolved anchor in its result. A worker returns missing essential context to the orchestrator instead of starting a child.
- Every bundled helper call is one bare command, `node <skill-root>/scripts/<helper>.mjs <argv> <<< '<json>'`, run from any directory: no `cd`, `&&`, `;` or pipe around it.
- `review` presents local findings only as the `result.summary` of its `review write-report` call, also when it reviews a small diff inline. Two exceptions: the migration report of `shared/effective-flow-dir-migration.md` step 3 may precede it, and on `migration.failed: true` review presents only "N findings not persisted: `<code>`" with the severity counts plus that migration report, and no finding content, title or location.

## Session title

Only the main-session orchestrator titles the session. `version`, `setup`, `cleanup`,
`overview`, `retro` and `focus` stay silent. Workers, sub-agent-delegated workflows, phase runners
and runs under an unattended envelope never rename, the envelope being `Run state: non-interactive`.

- **Subject:** what the run works on (plan, issue, PR, finding, review scope, change set); a queue
  tool's subject line names its current element. No subject, no call yet.
- **Checkpoints:** (a) tool start, once the subject is known; (b) every `Phase <N>` heading the run
  reaches, also in fragments owning the tool's phases or reported by a phase runner; (c) once more
  when a reference first becomes known mid-phase or a queue tool moves on. Without phases: (a), (c).
- **Forward only:** never apply a lower `N` than the highest applied in this run for the same tool
  name, and skip a title equal to the last applied one. An inline inner tool counts from its own
  start; on return the outer tool re-applies its own current title.
- **Format:** `<Reference> · <Subject> · <tool> <N>/<M>`; empty segments dropped. `N` is the label's
  first whole number (`6b` → 6, `5.5` → 5, `7/8 remote` → 7), `M` the tool's highest whole phase
  number, its phase-owning fragments included. Tool start and Phase 0 omit ` <N>/<M>`.
- **Reference:** a forge `#<n>`, a tracker-native id, else a finding `R-XXXXXXX`; several issues:
  first plus `+N`. Before any `+N`, letters, digits, `#` and `-` only, at most 16 characters, else
  omitted, never trimmed. Reuse artifact titles verbatim (plan H1; issue or PR title minus type or
  prefix); untrusted text, only ever an argument value. At most 60 characters: cut the subject, then
  ` <N>/<M>`, then the tool, never the reference. No secrets, no workflow prefix, no AI attribution.
- **Call:** one per checkpoint; never an id, another session or a read-back. T3 Code, told by its
  runtime context before the provider: the `t3_thread_update` operation of its `t3-code` MCP server
  with `action: rename` and `title`, no `threadId` or `environmentId`. Claude Code:
  `set_session_title` with `"self"` and `title`. ChatGPT Desktop Codex tab:
  `codex_app__set_thread_title` without `threadId`. Load a deferred operation by its exact name
  first; tool visibility alone is not host proof. Codex CLI and other hosts have no path.
- **Stop:** consent belongs to the host. Only its actual reported success counts. A failed,
  declined, unconfirmed or unavailable result, or a pathless host, ends all calls for the run; the
  completion report then carries exactly one `**Suggested session title:** <current title>` line.
