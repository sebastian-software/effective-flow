## Initial state documentation

Before the actual workflow starts, check whether the project already has documented plans:

1. Check whether `<plan.dir>/` exists and contains at least one `.md` file.
2. If no plan files exist:
   - create `<plan.dir>/` if needed
   - delegate the read-only investigation of the current project state to an internal sub-agent;
     work inline only under the delegation mandate's triviality exception:
     Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`).
     Model selection site: `initial-state-documentation/state-investigation` (`shared/model-selection.md`).
     - project structure
     - existing files
     - technologies used
     - existing architecture decisions
   - write the initial state as `<plan.dir>/YYYY-MM-DD-initial-state.md` (date via `date +%F`)
   - resolve `language.workflow` through the shared language rule and render the **complete**
     initial-state plan in that language, including title, status, headings, table labels, and
     prose. Pass the resolved language to any analysis delegate. Stable paths and technical
     tokens remain unchanged. The English form is shown below; use the canonical German plan
     contract for `de` and never mix forms.

```markdown
# Initial state — [Project name]

**Plan status:** Implemented

## Requirement

Documentation of the project state before the first feature workflow.

## Architecture decisions

[Existing architecture and design decisions]

## Affected files

| File | Description |
|---|---|
| [all relevant files] | [Description] |

## Implementation details

[Current project structure, technologies, dependencies]
```

3. If plan files exist: skip this step without a message.
4. If an initial plan file was created, record it in the wisdom file.

Important: The plan file in the completion phase gets its date-slug name according to `Plan file convention`.

In hidden mode (`visibility: hidden`) `<plan.dir>` is the forced local plan directory in the main
checkout (`RUNTIME_STATE_ROOT`): the initial-state plan lives only there and is never staged,
committed, or taken into a delivery branch.

For eligible longer analysis, the orchestrator supplies the delegation mandate's compact progress
handoff; the leaf never loads the detailed contract. Keep checkpoints on the separate parent
channel and preserve this analysis's exact terminal output and read-only authority.
