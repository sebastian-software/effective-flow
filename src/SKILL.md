---
name: effective-flow
description: "Effective Flow — software engineering workflows as tools, invoked via /effective-flow <tool>. Thin router skill with lazy loading: a tool's full instructions are read only when the tool is invoked. Tools: {{TOOL_LIST}}."
---

# Effective Flow

Effective Flow bundles complete software-engineering lifecycle coverage as tools invoked via `{{FLOW}} <tool>` (version {{VERSION}}).

This router skill is deliberately **thin**. It carries the tool catalog, the dispatch rule, and
the minimal universal worker-resolution and leaf-handoff bootstrap under "Rules", and the
session-title checkpoints every tool run applies; a tool's full, tool-specific instructions are
loaded from `tools/<tool>.md` **only when needed**. This keeps the session lean and avoids token exhaustion from preloading all tools.

## Invocation

{{INVOCATION_GUIDANCE}}

## Dispatch rule

1. **No `<tool>`, or rule 3 ends without a confirmed tool:** Output the **grouped** tool list below for orientation so the user can choose the right tool, and do nothing else. Do not guess which tool might be meant: rule 3 may propose one, never run it unconfirmed.
2. **Valid `<tool>`:** the lowercased first argument, or the tool rule 3 confirmed, equals a canonical lowercase tool name `<name>`. Read the file `tools/<name>.md` in this skill directory, never the typed spelling, and follow it verbatim. Pass the remaining arguments through to the tool unchanged, except that a line exactly `Long-gate acceptance run` is a control line: remove it before the tool parses its arguments and keep it only as the opt-in signal of the user's own invocation. Do **not** read any further tool files in the process — only the one that corresponds to the invoked tool. A first argument that lowercases to a deprecated alias follows the alias clause below under that lowercase name; one that lowercases to a synonym runs its canonical tool per the synonym clause below.
3. **Unknown `<tool>`:** a first argument outside `^[A-Za-z0-9._-]{1,64}$` never enters the shell: rule 1. Otherwise run `node <skill-root>/scripts/tool-name-suggest.mjs suggest <<< '{"input":"<first argument>"}'` once and act on `data.outcome`:
   - `exact`: rule 2 with `data.tool`, through the alias clause when `data.matchedName` names a deprecated alias, or the synonym clause when it names a synonym.
   - `suggestion`, shown as `{{FLOW}} <data.tool>`: with any `Run state:` line in the arguments, run nothing, output the suggestion as the rerun invocation for the unchanged original arguments, and stop. Otherwise ask once "Did you mean" the suggestion and end the turn. Only an unambiguous yes leads to rule 2 with `data.tool` and the original remaining arguments; any other reply leads to rule 1.
   - `ambiguous`: one line `Close matches:` naming each `data.candidates` entry as `{{FLOW}} <name>`, then rule 1, asking nothing.
   - `none`, an error or a failed call: rule 1.

For the `apply` tool, its instructions may in turn load an appropriate **internal** file (`tools/apply-plan.md`, `tools/apply-review.md`, or `tools/apply-issues.md`), depending on the detected source. These internal files are not directly invocable via `{{FLOW}}`.

{{DEPRECATED_ALIASES}}

{{TOOL_SYNONYMS}}

## Tools

The tools are grouped below by usage intent.

{{TOOL_CATALOG}}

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
- Specialist workers (implementers, reviewers, validators, test/docs writers …) are **not** `{{FLOW}}` tools. Only the workflow/tool orchestrator may start worker roles or analysis fan-out, using {{WORKER_RESOLUTION}}; workers are leaf executors and never delegate further. Invoking a tool is the user's standing request for exactly that internal delegation. Load or delegate only the selected worker, never the full worker set.
- Start each worker with zero inherited turns when supported, otherwise the smallest host-supported history, and give it a compact self-contained handoff: objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. Anchors are the locations the orchestrator already holds, forwarded without exploring to produce them: a repository-relative path plus a symbol, heading or test title, with a line number as a hint and an optional staleness label that is never a location. They are starting points, not scope. The worker resolves each anchor path against its own execution root and checks the anchor with its first read of that file, searching on its own when it no longer matches; it drops a path that is absolute, contains `..` or resolves through a symlink out of the execution root, and names each dropped or unresolved anchor in its result. A worker returns missing essential context to the orchestrator instead of starting a child.
- Every bundled helper call is one bare command, `node <skill-root>/scripts/<helper>.mjs <argv> <<< '<json>'`, run from any directory: no `cd`, `&&`, `;` or pipe around it.
- `review` presents local findings only as the `result.summary` of its `review write-report` call, also when it reviews a small diff inline. Two exceptions: the migration report of `shared/effective-flow-dir-migration.md` step 3 may precede it, and on `migration.failed: true` review presents only "N findings not persisted: `<code>`" with the severity counts plus that migration report, and no finding content, title or location.

## Session title

```include
session-title-checkpoints
```
