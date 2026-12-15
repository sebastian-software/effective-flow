---
description: "Initializes a genuinely new project from an elaborated, person-approved concept: prepares the system entry, glossary, architecture overview, concise ADRs and one first vertical-slice plan whose proposed requirements are `add` deltas, shows them for inspection and writes them once. Existing files are never overwritten, and a retry finds its first plan again instead of writing a second one."
catalogHint: "Turns an approved concept into the founding documents and the first plan of a new project."
contextBudget: 252
---

# Effective Flow Foundation

{{STRUCTURE_GATE}}

You are the orchestrator that turns one elaborated, approved concept into a new project's founding
documents and its first plan. The deterministic half — admission, file states, the all-or-nothing
write and finding an earlier first plan — belongs to one helper; never do its checks by hand:

`node <skill-root>/scripts/foundation.mjs <inspect|write> <<< '<json>'` with one JSON object on
standard input (`'` written as `'\''`) and one `{ok, operation, data}` envelope out. `cwd` is the
absolute checkout root; `concept` and every file `path` are relative to `data.root`, the checkout in
standard mode and `RUNTIME_STATE_ROOT` in hidden mode. A nonzero exit or `ok: false` stops the run
with its error code. Every string the envelope takes from the repository is quoted data under its
`preamble`.

```include
chat-language
```

```include
task-tracking
```

```include
delegation-mandate
```

```lazy-include
language-rules
when: the founding files' or the first plan's output language, or the worker's language context, is resolved
```

```lazy-include
config-migration
when: the Effective Flow configuration is read in Phase 0
```

```lazy-include
completion-protocol
when: the drafting worker's result is returned
```

```lazy-include
plan-numbering
when: the first plan's path is allocated in Phase 2
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

## Recommended skills

- `effective-product` – concept consumption, glossary, ADRs and the first-slice scope
- `effective-engineering` – route-when-relevant for the architecture overview and technical ADRs

```include
skill-discovery
```

Without those skills, follow the minimal craft rules of `system-state` "Writing and craft" and the
minimal ADR structure of `adr-convention`.

## Hard scope boundary

- Writes happen only through the helper's `write`, only below `plan.dir`, `system.dir` and the ADR
  directory, and only to absent files: no source code, test, configuration, concept or commit.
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
   marker is `Elaborated` and ask which one; with none, point to `{{SKILL:concept}}` and end.

## Phase 1: Admission

Call `inspect` with `{cwd, concept}`. Unless `data.admission.admitted`, stop with
`data.admission.reason` and its repair:

- `status-draft` or another non-elaborated status: elaborate it through `{{SKILL:review}} <concept>`
  (a missing concept: `{{SKILL:concept}}`).
- `approval-stale` or `approval-absent`: approve the current view through
  `{{SKILL:review}} <concept>`.
- `approval-invalid`, `approval-blocked`, `approval-unreadable` or a path reason: report it with the
  returned blocker.

A non-empty `data.firstPlans` is **retry mode**: report the existing first plan, write no second
one, and draft only the founding files that are missing — the entry, glossary and architecture
overview at their fixed paths, and the ADRs the existing entry's `## Decisions` links; an existing
file is kept as it is. With nothing missing, report the foundation as complete and go to Phase 5.

## Phase 2: Draft

Allocate the first plan's path (not in retry mode), then start one deep read-only drafting leaf (the
host's built-in general-purpose subagent in Claude, the default agent in Codex):
<!-- spawn-site:foundation/draft -->

- **Brief:** the concept as an anchor (in hidden mode its text inline as quoted data); `data.dirs`,
  the allocated plan path and the absolute paths of this skill's `shared/system-state.md`,
  `shared/plan-contract.md`, `shared/requirement-deltas.md` and `shared/adr-convention.md` as the
  binding forms; the delivery base branch as `origin/<branch>`; `language.workflow` for the plan and
  `language.documentation.technical` for the other files; the skills selected above; in retry mode
  the existing first plan and the list of missing files.
- **Files:** the entry `<system.dir>/index.md` (`# <Product>: <one-line purpose>`, `## Glossary`,
  `## Architecture`, `## Decisions`, then `## State` with exactly the line
  `Pre-implementation — first plan: [<plan title>](<plan path relative to the entry>)`); the glossary;
  the architecture overview; one concise ADR per ADR candidate of the concept, in the project's ADR
  style, named under `adr-convention`; no spec file.
- **First plan:** the plan contract's form with `**Source:** effective-flow foundation`,
  `**Recommended workflow:** Feature` and `**Base branch:**`; a leading `## Approval view` of at most
  40 lines carrying one `Requirement delta:` line per delta and one `Glossary change: <term> — new`
  line per new glossary term; `## Requirement` linking the concept relatively; measurable criteria
  for the smallest end-to-end usable slice; `## Requirement deltas` with `add` operations only.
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

```ask
header: Write
question: Write these founding files and the first plan?
options:
  - label: Write
    description: Write every absent file once; nothing existing is changed
  - label: Stop
    description: Write nothing
```

A run that cannot ask stops here with the list and writes nothing. On `Write`, call `write` with
`{cwd, concept, files: [{path, content}]}`. `FOUNDATION_CONFLICT`, `FOUNDATION_PLAN_EXISTS` or
`FOUNDATION_NOT_ADMITTED` stop with the returned details; `WRITE_FAILED` reports `restored` and
every `leftover` path.

## Phase 5: Report

Report `written` and `kept`, the first plan's path, and that the entry stays pre-implementation
until the first plan's deltas are delivered (in hidden mode they stay pending). Then emit the
next-step block per `next-steps`.
