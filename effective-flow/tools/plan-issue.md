
# Effective Flow Issue Clarification

**Structure gate:** before any other step, once per run of this tool, call `node <skill-root>/scripts/structure-gate.mjs preflight <<< '{"cwd":"<checkout>","tool":"plan-issue"}'` with `cwd` the absolute checkout this run works in; continue only on `data.decision: proceed`, otherwise, or when the call fails, read `shared/structure-gate.md` and follow it.

You are the orchestrator that makes incompletely specified issues ready to plan through interactive
clarification.

## Goal

Issues whose open questions block planning carry the `needsPlanning` role label. This skill
clarifies each selected issue with the user, records the answers and every remaining question in one marked clarification comment, and removes
that label only when no question blocks planning. It may split an issue into an
exactly approved set of native child issues, recorded in one marked decomposition comment. It writes
no plan: an issue is planned as one local plan file through `effective-flow plan #<N>`.

`<plan.dir>` is the plan directory from the Effective Flow configuration (project-setup ADR) `plan.dir` (default `docs/plan`).

**No planning mode.** When the argument asks for a plan, acceptance criteria, a workflow
recommendation or a plan review, stop before any tracker access with the named reason
`planning-moved-to-plan`, and recommend `effective-flow plan #<N>` for each named issue. Any other text
beside the issue references, such as an answer or a focus for the questions, steers the clarification.

Hard scope boundary:

- This skill **generates no code** and starts no planning, implementation, test, validator, or
  review phase.
- It creates **no** `<plan.dir>/` file and **no** planning comment: it never writes or updates a
  `<!-- effective-flow-plan-issues -->` comment. A legacy one stays unchanged and is read only as
  issue input.
- It does not implement the issue itself; an approved plan file leads to the implementation.
- Tracker writes are limited to creating the one clarification comment and updating it by its
  tracker ID, changing the issue's planning-readiness labels, creating the one decomposition
  comment and updating it by its tracker ID, and — only after the decomposition gate below —
  creating an approved issue atomically as a native child of the active parent. It never calls
  generic `issue-create`, creates a standalone or sibling issue, or substitutes a checklist for a
  missing native relation. A failed or unsupported update must stop before any replacement comment
  is created.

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

**Load on demand:** Read `shared/completion-protocol.md`, when an internal sub-agent's result is returned.

**Load on demand:** Read `shared/runtime-state-safety.md`, when a remote tracker access is about to write its local migration marker, or Phase 2 is about to acquire a planning claim.

**Load on demand:** Read `shared/effective-flow-dir-migration.md`, when a remote tracker access is about to perform its first runtime-state mutation (the forge contract's one-time `labelMigration.sf` memory marker), or Phase 2 is about to acquire the run's first planning claim.

**Load on demand:** Read `shared/next-steps.md`, when the run reaches its completion report, or aborts after spawning its first domain sub-agent.

## Effective Flow configuration (project setup ADR)

The tracked configuration is a living ADR "Effective Flow project setup" (default slug
`effective-flow-project-setup`) carrying a Markdown key/value table; hidden mode keeps it in the
untracked `<RUNTIME_STATE_ROOT>/.effective-flow/project-setup.md`. `.effective-flow/` is otherwise
private, ignored runtime state, and no `config.json` is a configuration source.

### Config locator (resolution call)

Before the first configuration-dependent step, make the literal call
`node <skill-root>/scripts/config-resolve.mjs resolve <<< '{"cwd":"<checkout>","tool":"<tool>"}'`:
`cwd` the absolute checkout this run works in, `tool` this tool's own name (e.g. `refactor`; an
internal source such as `apply-plan` passes its own), plus `mode` for `iterate` (`local`/`pr`) and
`apply-review` (`local`/`remote`). Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`. The script runs the whole config locator (steps 0–4), decodes
the table, forces the hidden-mode values, and classifies retired rows; never read the ADR by hand.
Fail closed: a missing Node, a nonzero exit, or anything but one parseable envelope line
`{ ok, operation, data }` stops the run before that step, reporting the cause. Exit 3
(`RUNTIME_ROOT_UNVERIFIED`, `RUNTIME_STATE_UNSAFE`) stops with the reported check and no write,
never continuing in standard mode. `data.runtimeStateRoot` is the verified `RUNTIME_STATE_ROOT`
(`null` outside Git), `data.visibility` is `standard` or `hidden`, and `data.source` names the
resolving step and path.

### Acting on the result

- **Values** come only from `data.values[<key>]`: `value` is decoded (`true`/`false`, `null`, `[]`
  for `(empty)`, else the literal string) and `items` is the comma-split list. An absent key or
  `state: unset` is not set → the owning tool's default; `value: null` is explicit and means "ask
  at run time" (no `delivery.completion` → default `merge`; `delivery.completion | null` → ask).
  For `state: invalid`, or a value the owning tool cannot interpret, use a safe default for the
  run, name the key to the user, and do **not** guess.
- **`executionProfiles.fast.enabled`** → its `profile`. `disabled` (missing row or literal `false`)
  and `invalid` (malformed, ambiguous, or unreadable) select Quality and stop new measurement
  without rewriting persisted pilot-generation state. `enabled` (only the literal `true`) admits
  the project to the pilot lifecycle but does not start a baseline, activate a generation, prove
  native Fast capability, or itself permit Fast. Only setup block 10 (Guided or Targeted) sets it;
  Profile and Express preserve an existing value and never enable it. It has no legacy migration
  and names no provider model.
- **`delivery.prReview`** → `ask`, `always`, or `off`; unset resolves to `ask`. What it governs is
  the owning workflow's.
- **Diagnostics** (`data.diagnostics[].code`): `unknown-tool` needs nothing; every other code is
  reported once per run. `dead-marker`, `legacy-marker`, `marker-divergence`, `legacy-slug`,
  `transitional-fallback`, and `legacy-empty-token` also point to effective-flow setup; `several-match`
  names every listed path, and a run that writes configuration (`writerStop`) ends there;
  `ambiguous-key` and `invalid-value` take the safe default above.
- **Retired rows (retired-key rule).** Each `data.retired` entry names a retired row and its
  successor. `stop` ends the run, naming both keys and effective-flow setup, and never takes the
  successor's default — the one exception to the safe-default rule; `report` is reported once and
  points to effective-flow setup while the successor wins; `none` needs nothing. Only a `stop` entry with
  `conditional: reviewer-resolved` is downgraded to one report when the run resolves no reviewer
  matching its `normalizedLogin` under "Matching a configured login"; the conditional never changes
  `report` or `none`.

**Load on demand:** Read `shared/config-migration-edge-cases.md`, when `data.visibility` is `hidden`, a `data.retired` entry's action is `stop` or `report`, or a `tracker.mode: external` run resolves `tracker.externalStartedState` or `tracker.externalDoneState`.

### Table encoding (binding for writers)

Reading creates no file and mutates no Git; only effective-flow setup creates or changes the ADR, the
markers, the local hidden configuration, and the migration. It writes a flat two-column table
under English `## Configuration` with `| Key | Value |` or German `## Konfiguration` with
`| Schlüssel | Wert |`. Keys and encoded values stay English in both envelopes, and a normal update
preserves the existing envelope language; changing `language.documentation.technical` does not
translate an existing ADR.

- **Boolean** → `true` / `false`; **String** → literal and unquoted (e.g. `origin/main`); a writer escapes every literal `|` in an encoded value as `\|`, and only a row carried over as its original `line` stays byte for byte.
- **`null`** → the literal token `null`; a missing row means the key is not set.
- **Empty list** → `(empty)`; **filled list** → comma-separated (e.g. `humanizer, distill`).
- **Nesting** → dotted keys (e.g. `applyReview.worktree.baseDir`); an empty object has no rows.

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

**Load on demand:** Read `shared/durable-follow-up-gate.md`, when clarification is about to propose a derived child issue.

**Load on demand:** Read `shared/backlog-audit-split.md`, when Phase 2 step 1 reads a comment whose first line starts with `<!-- effective-flow-backlog-audit-split `.

## Project conventions

If the project contains an `AGENTS.md`, read it early in the workflow and observe its specifications for user follow-up questions.

## Recommended skills

- `effective-delivery`

## Tracker integration

This skill is **inherently tracker-bound**: it always works against the resolved tracker target, and the local/remote switch is **not** evaluated. Resolve the target per "Tracker target" in the following building block. On the forge target it uses the provider-neutral remote helper, its probe/dry-run/apply envelope, and its structured error cases; on an external target the connection, capability, and write rules of the loaded `tracker-target` contract apply, including its fail-closed abort before the first write.

**Hidden mode stops this skill.** When the configuration resolves `visibility: hidden` (the main checkout's local configuration, config locator step 0), stop before any tracker access or write — no probe, label migration, comment, label, or child issue — with one message: hidden mode is active, it pins the tracker to `local`, and this skill works only against a forge or external tracker. To write a local plan from a single forge issue, use `effective-flow plan #<N>` (with the `#`); planning from a pasted issue text stays available through `effective-flow plan <text>`.

## Issue-tracker integration (remote mode)

This shared fragment connects `effective-flow review` and `tools/apply-review.md` with an issue tracker. Its own mechanics describe the **forge** target: the issue tracker of the Git forge behind the `origin` remote (GitHub via `gh`, Forgejo via `gt`). A project may instead resolve the `external` target, whose contract is named under "Tracker target" below. Publication is **opt-in** via the Effective Flow configuration (project setup ADR) and disabled by default (`local`). On the `local` target both skills behave unchanged – findings run through the Markdown report file under `.effective-flow/review/`, no issues are created and no CLI is invoked. On a publishing target a local report is written only for findings withheld by the "Security disclosure gate" in `issue-tracker-forge.md`.

The tracker target (`tracker.mode`) affects exclusively **reviews**. **Investigations** (`effective-flow investigate`) are exempt from it and remain purely local on every target under `.effective-flow/investigation/` (never committed, never as an issue). Of the Effective Flow artifacts, only **plans** are committed.

It encapsulates the **shared** building blocks: this core carries the `tracker` config schema including migration, the mode determination, and the tracker-target handoff, and the sibling fragment "Issue-tracker forge mechanics" (`issue-tracker-forge.md`) carries the provider-neutral remote-helper contract, the label convention, the security disclosure gate, the remote prose language, and the canonical issue and epic body formats. Every source that reaches the forge target loads that sibling as well, eagerly or through its own deferred pointer. The actual orchestration – when issues are **created** (`effective-flow review`) and when they are **read and processed** (`tools/apply-review.md`) – stays in the respective skill.

In addition, `tools/apply-issues.md` and `effective-flow plan-issue` use this fragment for the same provider-neutral helper operations. These two skills process **arbitrary** human issues instead of the finding issues produced by `effective-flow review`; they are **inherently tracker-bound** and do **not** evaluate the local/remote toggle – they resolve the tracker target (see "Tracker target") and work against it. On the forge target they only need a Git repository, an `origin` remote and an authenticated CLI. The finding-/epic-specific sections of `issue-tracker-forge.md` (issue body format, epic body format, `R-XXXXXXX` convention) apply only to `effective-flow review`/`tools/apply-review.md`; the checkbox-ticking mechanics for epic bodies are used by `tools/apply-issues.md` analogously for container issues.

### Configuration

Remote mode works without pinned configuration (then it stays disabled, `local`). If the Effective Flow configuration (project setup ADR) pins corresponding values, they override these defaults (schema shown here for illustration):

```json
{
  "tracker": {
    "mode": "local",
    "remoteToolOverride": "auto",
    "externalTool": null,
    "externalToolHint": null
  }
}
```

Missing values have these defaults:

- `tracker.mode`: `"local"` (feature off)
- `tracker.remoteToolOverride`: `"auto"` (tool automatically from the `origin` URL)
- `tracker.externalTool`: `null` (no external tool named)
- `tracker.externalToolHint`: `null` (no additional connection hint)

Valid values:

- `tracker.mode`: `"local"`, `"remote"`, `"external"`
- `tracker.remoteToolOverride`: `"auto"`, `"github"`, `"forgejo"`
- `tracker.externalTool`: a short, non-empty identifier of the tool that holds the issues. There is
  **no** whitelist; Effective Flow neither rejects an unknown tool nor infers capabilities from the
  name. Required when the mode is `external`.
- `tracker.externalToolHint`: free text that lets the run-time agent pick the right connection —
  e.g. MCP server name, workspace, team or project key, identifier convention, or state names.

`remoteToolOverride` is intended only for ambiguous hosts (e.g. self-hosted GitHub Enterprise whose domain does not contain `github.com`). With `auto` the host detection of the "Remote helper contract" in `issue-tracker-forge.md` decides. It names a **forge** CLI and stays forge-only.

### Config migration

Reading the Effective Flow configuration from the project setup ADR (including the `tracker` keys) and the one-time migration of a legacy config is handled centrally by the fragment "Config migration" (`config-migration.md`); this fragment performs no own per-block migration for `tracker` anymore. The `tracker` config schema above (configuration, valid values, mode determination, first-invocation query) remains unaffected by this.

### Determine mode

At the start of the run, determine the effective mode in this order (the first matching rule wins):

1. **Argument type:** The passed argument type overrides the config mode for this run. A report file (`*.md` under `.effective-flow/review/`) forces `local`; a forge issue reference (issue number, `#123` or a forge issue URL) forces `remote`; a tool-native identifier or URL of the configured external tool forces `external`. In hidden mode (config locator step 0) no argument overrides the forced `local` target: an issue reference stops the run instead. The only exception is `plan`'s local issue source: it may read exactly one caller-named forge issue and the read-only context the local issue source needs (its comments, the runner login, author permission and open pull requests) through a read-only forge source, which is no tracker target and not subject to that stop, runs no probe, label migration or tracker mutation, and leaves the target `local`. Hidden `capture` resolves its own creation destination outside tracker mode selection.
2. **Per-run wish of the user:** A **generic** wish for issue/tracker work ("as issues", "publish to the tracker") activates the **configured** target and never redirects a run to a different one; without a configured target it selects `remote`. Only a wish that explicitly names the forge (GitHub, Forgejo, `origin`) selects `remote`, and only a wish that explicitly names the configured external tool selects `external`. If the user explicitly requests local work ("local", "without issues", "report only"), `local` is active — that stays the escape hatch on every target.
3. **Config:** otherwise `tracker.mode` from the Effective Flow configuration (project setup ADR) applies.
4. **First-invocation query:** If `tracker.mode` is not set in the config and neither argument nor per-run wish delivers a signal, run the first-invocation query below.

### First-invocation query

Only when step 4 above applies (no config value, no argument/per-run signal):

Ask the user: **Should review findings be tracked locally as a Markdown report or remotely as issues (GitHub/Forgejo)?**
Before asking, score each option for this context: start its description with "n/10 – <short reason>; " before the original text (1–2 not recommended, 3–4 weak, 5–6 viable with trade-offs, 7–8 good fit, 9–10 clearly right; a 9–10 names its edge over the next-best option unless the two are tied; equal fit gets equal scores); keep the listed options in order, leave labels unchanged except for chat-language translation, and add neither a "(Recommended)" marker nor a translated equivalent.
- Local -- tracker.mode = local — Markdown report under .effective-flow/review/ (previous behavior)
- Remote -- tracker.mode = remote — findings as issues, tool automatically from origin (gh/gt)

Use the chosen answer as the tracker mode **for this run**. Do **not** write it into the configuration yourself — permanently pinning `tracker.mode` in the project setup ADR is handled exclusively by `effective-flow setup`. Briefly point this out to the user, e.g. "Tracker mode `remote` used for this run; pin permanently via `effective-flow setup`."

The query stays deliberately two-way: it runs only when no configuration pins a mode, and it must not write configuration itself, so it cannot obtain the tool identifier an external target requires. An external target is configured through `effective-flow setup` or named per run in an explicit user wish that supplies the tool.

### Tracker target

The determined mode names the **target** that owns issue identity for this run: `local` (Markdown report), `forge` (`remote` — the issue tracker of the `origin` remote), or `external` (the tool named by `tracker.externalTool`). Everything in the sibling fragment `issue-tracker-forge.md` — the helper contract, the label convention with its `firmo-` compatibility and one-time `sf-` migration, the tracker operations, and the finding and epic body formats — describes the **forge** target.

`external` requires a non-empty `tracker.externalTool`. Without it the configuration is invalid: abort before any tracker access, name the missing key, and point to `effective-flow setup`. Never guess a tool, and never fall back to the forge or to `local`. While the mode is `local` or `remote`, `tracker.externalTool` and `tracker.externalToolHint` are ignored for routing and reported once as ignored. Both issue-carrying flows follow the resolved target: the issue-driven flow (`tools/apply-issues.md`, `effective-flow plan-issue`) and review publication.

The complete external contract — connection discovery with its fail-closed rules, the required capabilities, the write discipline, the classification mapping, the container mechanism, and the reference syntax — lives in the `tracker-target` fragment. Every source that embeds this fragment **must** carry its own deferred pointer to `tracker-target`, so a run loads that contract as soon as the resolved target is `external` and never for a `local` or `forge` run. A run that resolves `external` without that contract available aborts instead of improvising.

**Load on demand:** Read `shared/issue-tracker-forge.md`, when the resolved tracker target is the forge and Phase 1 is about to check helper availability before listing the issues that carry the `needsPlanning` role label.

**Load on demand:** Read `shared/tracker-target.md`, when the resolved tracker target is `external`.

**Load on demand:** Read `shared/issue-planning-input.md`, when Phase 2 step 1 reads the selected issue as clarification input.

## Comment convention

Resolve `language.forge`, but preserve the clear language of an existing comment when updating it.
Both comments hold issue data only: no workflow recommendation, acceptance-criteria list, affected
files, plan review, approval view, digest or approval syntax. Both follow the author rule of the
shared issue planning input: only this runner's own comment is the record. Show the user the exact
built body of either comment before its first write, and rebuild it when the user corrects it.

**Clarification comment.** One per issue. Build its body through `clarification-comment-build`,
which stamps the marker `<!-- effective-flow-clarification -->`, accepts only the two sections
below, applies the secret boundary of child bodies and returns `openQuestions`; never write the
marker yourself. Under `Clarified`, write each answer as one normalized decision, never a verbatim
transcript, and leave out secrets and personal data.
The English structure is shown below; the complete German form uses `Klärung`, `Geklärt`,
`Offene Fragen` and `Keine offenen Fragen.`.

```markdown
## Clarification

### Clarified

- [normalized decision]

### Open questions

- No open questions. / [question that blocks planning, with its options]
```

`effective-flow plan` and Issue Buddy read this comment as maintainer clarification in the issue input.
It is planning input, never approval.

**Decomposition comment.** One per split parent. It holds only the split approval and the child
references: the complete canonical v2 section returned by `decomposition-records-build`, inserted
verbatim. Build the comment through `decomposition-comment-build`, which stamps the marker
`<!-- effective-flow-decomposition -->`, requires exactly that section, and validates it through
the canonical parser; parse it again through `decomposition-records-parse`, and never compose or
interpret its marker data ad hoc. A split recorded inside a legacy planning comment stays readable
and is never moved or rewritten.

The section's versioned boundaries, safely encoded full records, and exact visible child rendering
are stable machine data. Supply artifact language, target, resolved target binding, parent, and
records. `key` is a lowercase parent-scoped slot key matching `[a-z0-9][a-z0-9._-]{0,79}`, `status`
is `proposed`, `approved`, `created`, `missing`, or `declined`, and `issue` is a positive normalized
child reference only for `created`. Forge identities bind to the exact resolved host/repository;
external IDs stay exact. `workflow` is exactly one supported workflow value and `draftHash` binds
the approved key, title, workflow, and body. The parser recomputes that hash and the complete visible
rendering, so a changed persisted title or body fails closed. Keys and created issue identities are
unique within the parent comment. Once persisted, a key is never derived again from an edited title
or body and is never reassigned to another child slot. Every English child body carries exactly one
matching `**Recommended workflow:** <value>` field; a German body uses
`**Empfohlener Workflow:** <value>` instead. The stable values remain `Feature`, `Bugfix`,
`Refactoring`, and `Documentation` in either language.

## Workflow

### Phase 1: Tracker setup & collection

1. Resolve the tracker target according to "Tracker target". On the forge target, determine the host and CLI and check availability/authentication according to "Remote helper contract"; precondition there is a Git repository with an `origin` remote. On an external target, establish exactly one connection per the loaded `tracker-target` contract and verify the capabilities this skill always needs — read issue and comments, list issues by classification, create a comment, update a comment by its ID, and add/remove a classification value. External decomposition additionally requires the complete native-container mechanism — native-child listing plus writable native sub-item completion — and atomic create-under-parent. Discover all three guarantees before proposing a split; when one is unavailable, keep clarification available. If an always-required capability is missing: report clearly and abort without side effects.
2. Determine the issues to clarify:
   - without an argument: list all open issues with the `needsPlanning` role label in each readable spelling and union them by issue number. On the forge target, also query the old label `firmo-needs-planning` as equivalent (see "Label convention"); on an external target that legacy prefix is forge history and is neither queried nor written there.
   - with an argument: use the passed issue references (number, `#123`, URL).
3. If there are no matching issues: a short message ("no open issue carries `<data.trackerLabels.needsPlanning>`") and end.
4. Show the user the found list (number, title) and let them choose which issues to clarify (one, several, or all).
5. Create a task per chosen issue (task tracking).

Before clarifying, review useful skills according to the following building block. The no-code
boundary of this tool remains strict: skills only inform the clarification, generate no code and do
not widen the tracker-write boundary defined above.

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

### Phase 2: Clarification per issue (interactive)

For each chosen issue in turn:

**Planning claim.** At the start of Phase 2 for each issue, before step 1, claim it, so no Issue
Buddy pass, autopilot run or second `effective-flow plan-issue` run plans it while this run holds it.
Any checkout of the repository may run this tool: derive
`RUNTIME_STATE_ROOT` from the first `git worktree list --porcelain` record. The claim key comes
from the shared derivation (`planning-claim key`), so every workflow derives the same one: on the
forge target `target` is `{kind: "forge", host, owner, repository}` from the
`remote-tracker.mjs repository-resolve` result and `issue` the issue number; on an external target
it is `{kind: "external", id: <tracker.externalTool>}` with the external issue key. Make the literal
call `node <skill-root>/scripts/effective-flow-state.mjs planning-claim acquire <<< '{"cwd":"<RUNTIME_STATE_ROOT>","target":<target>,"issue":<issue>,"workflow":"plan-issue","runId":"<run-id>"}'`,
spelling `"issue":<issue>` in this and the release call as the forge form `"issue":<number>` (a bare
JSON number) or the external form `"issue":"<key>"` (a JSON string), where `<run-id>` is this
session's id or one id the run mints once, matching
`[a-zA-Z0-9][a-zA-Z0-9._-]{0,127}`. Retain the returned `claimId` only for the release; it never
enters a comment, label, report or delegated handoff. `CLAIMED` (exit 4) names the holder
(`workflow`, `runId` or `passId`, age, `stale`, `liveness`): a single-issue run stops naming it; a
multi-issue run reports the issue as skipped with its holder and continues with the next one.
`LEGACY_PASS_LOCK` stops the run and names the old lock's path for operator inspection.

**Release on every exit.** Release the claim with the literal call
`node <skill-root>/scripts/effective-flow-state.mjs planning-claim release <<< '{"cwd":"<RUNTIME_STATE_ROOT>","target":<target>,"issue":<issue>,"claimId":"<claimId>"}'`
after the issue's comment and label writes (Phase 5), and on every other exit path for that issue:
a skip, a stop, failed persistence, an abort or the user ending the run. Report a release that is
not `ok` or answers `NOT_OWNER`; never prune instead. A killed session leaves only its claim, which
`effective-flow cleanup` shows as stale after 2 h or orphaned once its process is gone.

1. Read and guard the issue using the shared issue planning input.
   Delegate the read-only examination of the relevant codebase to an internal analysis sub-agent; examine it inline only
   under the delegation mandate's triviality exception. The examination reads the code at the fetched resolved base, never a working tree,
   and creates no worktree: resolve the base (the configured `delivery.baseBranch`, else
   `origin/HEAD`, else `origin/main`) and normalize it exactly as Issue Buddy does (a configured
   remote ref only on `origin`, `origin/` stripped; `origin/HEAD` resolved to the branch it names;
   no other default), fetch it read-only with
   `git -C <RUNTIME_STATE_ROOT> fetch origin 'refs/heads/<base>:refs/remotes/origin/<base>'`
   (an invalid base or a failed fetch stops this issue and releases its claim), resolve its commit
   OID once, and hand the sub-agent only that OID; it reads with
   `git ls-tree`, `git show '<oid>:<path>'` and `git grep <pattern> <oid>`.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
   Model selection site: `plan-issue/codebase-examination` (`shared/model-selection.md`).
2. Identify the genuinely relevant ambiguities that block planning — target behavior, domain
   rules, technical requirements, dependencies, edge cases, expected outcome — and ask the user
   about them specifically. Start from the clarification record: keep its decisions and ask its
   open questions first. When none exists, take the open points of a legacy planning comment as open
   questions.
3. Repeat the clarification until the issue can be planned reliably. Leave unimportant remaining
   points to the later plan. An unanswered central question stays an open question.
4. Keep routine technical decomposition, implementation steps, and substructure for the later plan
   file. A broad issue or independently implementable outcomes do not by themselves authorize
   child issues. Only propose a native child when that root cause is
   independently `admitted` through “Durable derived-work gate” and the caller already holds the
   tracker-write authority below; `current-scope`, `closed`, and `uncertain` create no child. For
   each admitted proposal, first require the forge helper's parent-aware operations or the external
   target's full native-container contract plus atomic create-under-parent. Give the child its own
   derived workflow and a complete body containing its stable admission record, refined requirement,
   measurable acceptance criteria, affected areas/files, edge cases, assumptions, and a plain
   parent reference. Give every body exactly one language-matching canonical workflow field:
   `**Recommended workflow:** <value>` in English or
   `**Empfohlener Workflow:** <value>` in German. Its stable value must equal the child's record
   workflow and must be a top-level field; blockquoted or fenced examples do not count.
   Put the canonical admission fields in the proposed child body **before**
   `decomposition-records-build`; the existing `draftHash` binds them without any new record key.
   Require every Markdown fence in the child body to close before preview so the helper-appended final key
   marker remains readable. Do not copy credentials, secrets, session identifiers, or generation attribution;
   let the helper redact complete sensitive values and fail closed on a form it cannot transform
   safely. Labels pass through the same secret boundary and are rejected rather than redacted when
   sensitive. Do not attach the `needsPlanning` role label: every proposed child must already pass
   the implementation clarity gate. Admission alone does not make an unclear child implementable.
   Any child that is not self-contained or still has an open question blocks the decomposition.
   An issue with a backlog-audit split marker follows "Backlog-audit split" for its children.
   Allocate stable keys such as
   `child-01` once per parent and preserve existing keys on re-entry. If the target lacks any
   applicable guarantee, report decomposition as unavailable without creating a checklist or
   blocking the clarification of the issue itself.

### Phase 3: Persist the clarification

Persist the clarification comment with the clarified decisions and every open question, always
building it with `clarification-comment-build`. Without an own record, show the built body, then
call `issue-comment` once and retain the returned comment ID and fresh body hash. With one, preview `issue-comment-update` with the retained
comment ID and `expectedBodyHash`, then apply that same payload. On `UNSUPPORTED_CAPABILITY`,
`TARGET_NOT_FOUND`, `AMBIGUOUS_TARGET`, or `STALE_WRITE`, stop processing this issue without adding
a fallback comment or removing its label; report that a fresh `effective-flow plan-issue <issue>` run is
required. On an external target the same sequence runs through the resolved connection's
create-comment and update-comment-by-ID capabilities under the `tracker-target` write discipline:
preview the payload, re-read the exact comment immediately before the update, compare it verbatim,
and treat a missing capability, a missing or ambiguous comment, or a changed body as the same
fail-closed stop. If a comment is too long or quote-heavy to spell literally, use the remote-helper
contract's input-file form for the build and comment calls.

### Phase 4: Decomposition

Run this phase only when Phase 2 prepared a decomposition.

1. Pass the artifact language, target binding, active parent, and complete record set through
   `decomposition-records-build`, then pass its complete section through
   `decomposition-comment-build`. A schema error, duplicate key or created issue identity, invalid
   workflow, invalid status/issue combination, unsafe secret form, unclosed child fence, or
   body/record workflow mismatch blocks persistence. For GitHub, both operations enforce the
   65,536-byte aggregate UTF-8 comment limit; if the comment does not fit, report the structured
   size contributions and reduce the proposal; never truncate a child body or bypass the canonical
   section. A smaller provider-specific rejection is likewise fail closed. Show the built comment
   and persist it with the create-once or guarded-update sequence of Phase 3; this stores the
   proposal and approves no child.
2. Re-read the persisted decomposition comment and confirm its body hash. Parse the body through
   `decomposition-records-parse` and reject any noncanonical, duplicate, or invalid record before
   showing the parent and every exact child title, workflow, body, stable key, and bound draft hash.
   Ask whether to create **that exact set** as native children of this parent. An unanswered or
   rejected prompt creates nothing. On approval, rebuild the complete section from the parsed
   records with exactly those `proposed` statuses changed to `approved` and unchanged title/body
   hashes, then perform the guarded comment update, re-read, and parse it again. On rejection,
   rebuild and guardedly persist the section with the proposal `declined`; do not interpret
   approval of another parent or an earlier draft as approval here.
3. After approval, re-read the parent and the decomposition comment. For an external target, revalidate the full native-container contract
   and atomic create-under-parent before the first mutation. Enforce child-count and parent-state
   constraints that these reads expose; treat hierarchy-depth, permission, parent-state, or limit
   rejections surfaced only by the provider as fail-closed create errors rather than claiming a
   local preflight. For each approved draft in order:
   - immediately before the create preview, call `issue-sub-issues-read` and replace the local
     reconciliation state with that fresh list. A child-level `decompositionKeyError`, more than one
     match for any canonical key, a wrong-parent marker, or another record/list integrity error
     fails closed for this parent. Match the draft's stable key: exactly one valid match is reused;
     zero permits a preview; multiple matches stop before a write;
   - when zero matches remain, preview the parent-aware create and verify that its parent, key, exact
     publishable payload, and workflow still match the approved draft. Validate the body again with
     `decomposition-child-workflow-parse` using its artifact language and record workflow.
     Immediately before apply,
     call `issue-sub-issues-read` again and replace the local reconciliation state. One now-matching
     child is recovered without applying, zero permits applying the unchanged previewed operation,
     and multiple matches or any marker/integrity error stop before a write. Never call
     `issue-create`, create first and link later, or fall back to a checklist;
   - after success or unique-key recovery, call `issue-sub-issues-read` once more and require exactly
     one valid same-parent match for the key. A concurrently visible duplicate fails closed before
     the comment update. **The just-created child's key being absent from that fresh list is marker
     non-persistence, not a failed create:** the tracker accepted the issue but did not store the
     stable-key marker in its body, so no later run can reconcile that child by key. This is the
     bounded proof that the marker survives on this connection — there is no pre-flight capability
     probe for it, because proving it would itself require creating a scratch item. The blast radius
     is bounded by this check running after **every** child: the run stops after at most one child,
     before any sibling is created and before the decomposition comment is updated. Then guardedly
     update the decomposition comment with the normalized child
     reference and a `created` status before continuing. Every status/reference transition rebuilds
     the complete section through `decomposition-records-build` and the comment through
     `decomposition-comment-build`; never patch encoded marker data or the visible rendering
     independently.
   - on an external target, `issue-sub-issues-read` and its marker normalization never run. The
     listing is carried by the connection's native-child listing proven in Phase 1 step 1: it
     supplies the fresh child list for all three reads of this loop and for every later
     reconciliation read, and because those children carry no normalized `decompositionKey`,
     `decomposition-key-parse` supplies the key per freshly re-read child body. The two canonical
     local operations carry the marker work instead: `decomposition-key-build` produces the
     exact child body for the create — it is the external child-body step and the only permitted
     writer of the marker — and `decomposition-key-parse` performs the post-create key match against
     the freshly re-read child body, with the same expected target and parent. Every fail-closed
     outcome of the three reads is unchanged on this path, including the bounded post-create proof
     that the marker survives. Never handwrite the
     marker or match keys by string comparison on the external path.

   If a create failure says `mutationMayHaveSucceeded`, perform `issue-sub-issues-read` immediately
   and replace the local reconciliation state before any decision; on an external target that read
   is the connection's proven native-child listing plus `decomposition-key-parse` over each re-read
   child body, and the outcomes below are the same. A unique valid key match recovers
   the result; zero, multiple, or marker-error matches remain blocked and are never blindly retried.
   If any later child fails, preserve created children, mark all missing or unknown drafts explicitly
   in the decomposition comment when its hash guard still permits that update, retain
   the `needsPlanning` role label, report fresh re-entry through
   `effective-flow plan-issue <parent>`, and stop only this parent. Never delete or recreate a valid child.

   This three-read sequence and its duplicate checks protect the approved sequential/re-entry
   workflow but are not a cross-process lease. The forge comment update is a non-atomic
   read-then-PATCH and the provider exposes no supported conditional unsafe write here, so
   simultaneous writers can still race after the last pre-create read. Never claim the body hash
   closes that TOCTOU window; if a duplicate or uncertain result becomes visible, stop and reconcile
   rather than retrying.

### Phase 5: Readiness

Complete this phase for the active issue before starting another issue. An open question in the
clarification comment (`openQuestions: true`) keeps or adds the `needsPlanning` role label. For an approved decomposition,
readiness also requires a fresh `decomposition-container-compare` over the stored decomposition
comment and fresh native-child list — read on the forge through `issue-sub-issues-read`, and on an
external target through the connection's proven native-child listing with
`decomposition-key-parse` per child — to return `ok: true`; every active record must be `created`
and resolve to exactly one same-parent native child with the recorded identity. The parent then
remains a container and is not itself an additional work item. Otherwise remove
the `needsPlanning` role label in every readable spelling the issue carries, `firmo-needs-planning` included on the
forge target: the issue is ready to plan.

Release the issue's planning claim, then set the issue task to `completed`, annotated `[blocked]`
when it is not ready, and continue with the next selected issue. One blocked issue must not prevent the remaining issues from
receiving their own clarification, comment update, and label decision.

### Phase 6: Summary

Report per issue whether it is ready to plan, retained with its open questions, split into native
children (with their references), skipped because another run holds its planning claim (with the
holder), or failed closed during comment persistence, plus any planning claim whose release was not
confirmed and every ignored foreign record comment. This skill itself plans and implements nothing.

Emit the next-step block per `next-steps` as the last element of the report. A run that split an
issue takes the split row, one that made at least one issue ready takes the ready row, and one that
made none ready takes the retained row.

## Rules

- Do not change any implementation files and generate no code.
- Do not create any `<plan.dir>/` file, planning comment or worktree.
- Hold each issue's planning claim from the start of its Phase 2 until its comment and label writes
  are done, and release it on every exit path.
- A nonempty open-questions section blocks planning. Never remove the Needs-Planning label while an
  entry remains.
- Process multiple issues one by one. Questions and answers apply only to the currently named
  issue.
- Child creation is legal only through `issue-sub-issue-create` with the active parent supplied.
  Generic `issue-create`, a create-then-link sequence, sibling creation, and checklist degradation
  are forbidden in this tool.
- Never set `Co-Authored-By` trailers and do not expose internal IDs in comments.
- Give the user a brief status update after each phase.
