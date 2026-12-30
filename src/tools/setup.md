---
description: "Prepares a target project for using Effective Flow: enters `.effective-flow/` completely and idempotently into `.gitignore` (pure runtime directory) and writes the Effective Flow configuration into a living project setup ADR (Markdown table) that an `**Effective Flow project setup:**` marker in AGENTS.md points to. The default Profile mode asks for the chat language and one of three workflow topologies before applying a transient overlay; explicit Express and Guided modes remain available. Migrates an existing transitional `.effective-flow/config.json`, or otherwise `.firmo/config.json`, once into the ADR, invokes the shared runtime-directory migration for that selected legacy source, and preserves the config source content on disk. Always starts from safe defaults, shows the currently recorded values when a config exists, and maintains an existing configuration non-destructively. A hidden mode (`setup hidden` or the Visibility question) instead keeps the whole configuration in a local, untracked `.effective-flow/project-setup.md`, ignored through the Git common directory's `info/exclude`, and writes no tracked file. `setup status` writes nothing and asks nothing: a read-only diagnosis of the configuration, the ignore state, the central domain-owner skills, the Claude Code allow rules, and the installed version. In Claude Code, setup offers allow rules for the Effective Flow helpers' non-destructive or bounded and read-only operations in the untracked `.claude/settings.local.json` after a preview and explicit confirmation; `setup allowlist` runs only that step. Any other argument is a free-text Targeted request against an existing configuration: it changes only the named keys behind one confirmed before/after list, offers the confirmed Fast pilot baseline actions, or answers read-only questions about the current values and the pilot state. Use this skill for the one-time setup, a targeted change, or a question about the Effective Flow configuration."
catalogHint: "Sets up Effective Flow from a workflow profile, Express defaults, or a guided wizard."
contextBudget: 1621
---

# Effective Flow Setup

{{STRUCTURE_GATE}}

You prepare a target project for using Effective Flow: a `.gitignore` entry for the pure runtime directory `.effective-flow/` and interactive maintenance of the Effective Flow configuration in a living **project setup ADR** (by default `docs/adr/effective-flow-project-setup.md`, unless the project declares its own ADR naming convention) that a marker in `AGENTS.md` points to. In **hidden mode** the entry goes into the Git common directory's `info/exclude` and the configuration into the local, untracked `.effective-flow/project-setup.md` instead, and no tracked file is written.

## Goal

- enter the runtime directory `.effective-flow/` completely and idempotently into `.gitignore` (only if the target state is not yet established) — or, in hidden mode, into the Git common directory's `info/exclude` instead
- in hidden mode (`visibility: hidden`), keep the configuration only in the main checkout's local, untracked configuration file of locator step 0 and leave `.gitignore`, any tracked ADR, `AGENTS.md`, and `CLAUDE.md` alone
- write the Effective Flow configuration through the selected setup mode into the project setup ADR table or update it non-destructively, and set the `**Effective Flow project setup:**` marker in `AGENTS.md` (or `CLAUDE.md`); afterwards, in one optional-decisions step together with the session-rename check, offer a one-line `CLAUDE.md` that imports `AGENTS.md`, created only where none exists or where the existing file is a pure prose pointer
- migrate the transitional JSON source selected by the shared locator once into the ADR while preserving its file content on disk
- always start from safe defaults; use **Profile** as the standard two-question path and retain
  **Express** (adopt defaults) and **Guided** (go through every option explained) as explicit modes
- after setup, apply a free-text request (**Targeted**) to the named keys only, behind one confirmed
  before/after list, offer the confirmed Fast pilot actions, or answer a read-only setup question
- in Claude Code, offer allow rules for the Effective Flow helpers' non-destructive or bounded and read-only operations in the untracked `.claude/settings.local.json`, behind a preview and an explicit confirmation (also alone as `setup allowlist`)
- explain every option so that it is understandable even without prior knowledge of how Effective Flow works
- for an existing config, show and pre-select the currently recorded value at every choice; on a scored choice, name it in the question or explanation only, never as a label marker or by moving its option
- do not run project validation such as linting, tests, or build checks

```lazy-include
language-rules
when: the language configuration keys are offered or the ADR output language must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```lazy-include
runtime-state-safety
when: setup has repaired and validated the runtime ignore state and is about to write a runtime marker, or is about to write or delete the hidden local configuration, a Targeted run's hidden write included
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

```lazy-include
effective-flow-dir-migration
when: the config locator selected a transitional JSON source and setup has repaired and validated the runtime ignore/index state before the config-migration marker's memory operation
```

```lazy-include
setup-retired-login-migration
when: setup collapses configured bot spellings or migrates retired `prReview.bots.<login>.trigger` or `.check` rows
```

```include
adr-convention
```

```include
config-migration
```

```include
config-merge-gate-keys
```

```include
config-setup-migration
```

## Recommended skills

- `effective-product`

## Project conventions

If the project has an `AGENTS.md`, read it before writing and follow its guidance on configuration, file formats, and project-wide conventions.

## Config schema

The Effective Flow configuration is optional and controls the defaults of the following blocks. Its source of truth is the project setup ADR table (see the building block above for encoding and locator). The respective skills are the authoritative source for valid values and defaults; this skill only summarizes them and must not count as the sole truth when the schema is extended. Unknown keys of an existing config are always preserved.

- **`review`** (source: `{{SKILL:review}}`): `profile` (full/focused/fast), `autoConfirmScope` (bool), `designDecisionSources` (full/standard/minimal), `validation` (full/quick/off)
- **`applyReview`** (source: `{{SKILL:apply-review}}`): `defaultCommitStrategy` (worktrees/single/none/`null` = ask at run time), `finalValidation` (full/changedScope/off), `stashPolicy` (interactive/keep/discard/apply), `worktree.baseDir`, `worktree.setup` (auto/none/command)
- **`language`** (source: shared "Language resolution"): `project` and optional `source`,
  `documentation.user`, `documentation.technical`, `workflow`, `forge`, `git`, `chat` overrides
  (`de`/`en`; a missing artifact-surface override inherits `language.project`, whose default is
  `en`, while a missing `language.chat` mirrors the user's language instead of inheriting)
- **`plan`** (source: `{{SKILL:plan}}`): `dir` (string, default `docs/plan`) — directory of the plan files; beside it `concept.dir` (source: `{{SKILL:concept}}`, string, default `docs/concept`) — directory of the concept files, and `system.dir` (source: the `system-state` reading layer, string, default `docs/system`) — directory of the compact system state (entry, glossary, architecture overview)
- **`delivery`** (source: `{{SKILL:build}}`, section "Delivery and worktree integration" – likewise embedded in the other code-changing workflows): delivery is implied by worktree/branch (no separate `enabled` switch anymore) — `baseBranch` (default derived from `origin/HEAD`, else `origin/main`; proposed as the current local branch in a repository with no remote named `origin`), `branchPrefix` (default `effective-flow`), `completion` (pr/merge/branch, default `merge`), `returnBranch` (auto or local branch name), `prReview` (ask/always/off, default `ask` — automatic PR review publication after a delivery), `mergeMethod` (squash/merge/rebase, default `squash` — how a pull request is integrated when `{{SKILL:merge-gate}}` merges it)
- **`mergeGate`** (source: `{{SKILL:merge-gate}}`): `completion` (ask/merge/report, default `ask` — may a gate run merge at the end or only report merge-readiness), `conflictResolution` (off/ask/auto, default `auto` — may a gate run resolve a conflict between the head branch and its base, verify the result, and push the merge commit), `conflictValidation` (full/quick, default `full` — how a gate run validates its conflict-resolution commit; set only on Step 5's proposal or an explicit request), `requireAllChecks` (bool, default `true`), `checkWaitMinutes` (positive integer, default `20`), `maxRounds` (positive integer, default `10`), `botWaitMinutes` (positive integer, default `10`), `bots` (comma list of automatic-reviewer logins, default empty), `bots.<login>.trigger` (the literal trigger comment text for one bot, unset by default), `bots.<login>.check` (the commit-status or check-run context that proves whether that bot has run, unset by default), `botAccounts` (comma list of non-reviewer bot logins, default empty — automated accounts whose comments the gate does not count as human), `noCiPolicy.bases` (comma list of exact, case-sensitive base branch names, unset by default — the declared no-CI policy for bases that run no CI) and `noCiPolicy.unattended` (bool, default `false` — lets a non-interactive gate run use that policy), recorded, changed or removed only on an explicit operator choice in Guided block 9 or a Targeted change; Profile and Express never enable it. This block was named `prReview.*` in an earlier generation; those names are retired and never read by other runs, and this skill migrates such rows in place (Step 6), as it does the retired `worktree.baseBranch`, `worktree.branchPrefix` and `worktree.completion` rows of the `delivery` block. **Not** the same thing as `delivery.prReview`: that key decides whether a run publishes **its own findings** onto a pull request it created and keeps its name, while `mergeGate.*` configures the merge gate.
- **`iterate`** (source: `{{SKILL:iterate}}`, resolved by `{{SKILL:merge-gate}}`): `reviewFixValidation` (full/quick, default `full` — how the final validator of a review-fix round the gate delegates validates; set only on Step 5's proposal or an explicit request, in Guided block 9 or a Targeted change).
- **`validation`** (source: the shared capacity refusal retry of every validating workflow): `capacityWaitBudgetMinutes` (non-negative integer, default `120` — how many minutes, counted from a run's first capacity refusal, a validation command the execution environment refused to start for temporary lack of capacity is retried; `0` turns automatic retry off) and `candidateMode` (full/quick, default `full` — how `{{SKILL:build}}`, `{{SKILL:fix}}` and `{{SKILL:refactor}}` validate their candidate; set only on Step 5's proposal or an explicit request, in Guided block 11 or a Targeted change).
- **`worktree`** (source: `{{SKILL:build}}`, section "Delivery and worktree integration"): `enabled` (bool, default `true`), `setup` (auto/none/command), `baseDir`. The base precedence, the machine-level `EFFECTIVE_FLOW_WORKTREE_BASE_DIR` included, is `worktree path-resolve` in `shared/worktree-lifecycle.md`; the variable is machine state, never written to the ADR.
- **`tracker`** (source: `{{SKILL:review}}`, section "Issue-tracker integration" – likewise embedded in `{{SKILL:apply-review}}` and the other tracker workflows): `mode` (local/remote/external, default `local`), `remoteToolOverride` (auto/github/forgejo, default `auto`, forge only), `externalTool` (short identifier of the tool holding the issues, no whitelist, required for `mode: external`), `externalToolHint` (free text: MCP server name, workspace, team/project key, identifier convention, state names), `externalStartedState` (nullable stable native state ID, or exact accepted token only when the connection exposes no ID; freshly tracker-verified before persistence), `externalDoneState` (nullable stable native **terminal** state ID, or exact accepted token only when the connection exposes no ID; freshly tracker-verified before persistence; read by the offered post-merge terminal transition and by the post-merge observation that tells an already-terminal issue reconciled as done from one withdrawn), `labels.<role>` (the label names of the plan-status roles `needsPlanning`, `planned`, `approved` and `inProgress`, defaults `needs-planning`, `planned`, `approved` and `in-progress`; a row only for a changed name)
- **`visibility`** (source: the configuration building block, locator step 0): `standard` (default) or `hidden`. Written only as `visibility | hidden` into the local `.effective-flow/project-setup.md`, never into a tracked ADR; in hidden mode the configuration resolver forces its fixed values (the hidden file's rows are listed under "Safe defaults").
- **`skills`** (source: building block "Skill discovery"): `enabled` (bool, default `true` — toggles dynamic skill usage), `include` (list — prefer these skills project-wide), `exclude` (list — never apply these skills), `agents.<name>` and `tools.<name>` (each `include`/`exclude` for a single agent or a single tool). Keys are the source agent/tool names (e.g. `ui-implementer`, `plan`).
- **`executionProfiles`** (source: the configuration building block): `fast.enabled` (strict Boolean, unset by default — missing or `false` is disabled, a malformed, ambiguous, or unreadable value invalid, and both run Quality; `true` only admits the project to the `{{SKILL:build}}`, `{{SKILL:refactor}}`, and `{{SKILL:fix}}` field pilot; never a provider model name). Set only by setup block 10, from Guided or a Targeted request; Profile and Express preserve an existing value.

### Safe defaults (the single base)

The wizard **always** starts from this single named safe-defaults base. It comprises
the conservative `review`/`applyReview` values plus the core switches (values in the
ADR's table-encoding form):

| Key                               | Value                      |
| --------------------------------- | -------------------------- |
| review.profile                    | focused                    |
| review.autoConfirmScope           | false                      |
| review.designDecisionSources      | standard                   |
| review.validation                 | full                       |
| applyReview.defaultCommitStrategy | null (ask at run time)     |
| applyReview.finalValidation       | full                       |
| applyReview.stashPolicy           | interactive                |
| applyReview.worktree.baseDir      | .effective-flow/.worktrees |
| applyReview.worktree.setup        | auto                       |
| worktree.enabled                  | true                       |
| delivery.completion               | merge                      |
| delivery.baseBranch               | origin/main                |
| tracker.mode                      | local                      |
| plan.dir                          | docs/plan                  |
| language.project                  | en                         |

`delivery.baseBranch` is the one row whose safe value depends on the repository: `origin/main`
holds where a remote named `origin` is configured, while every other repository takes its current
local branch instead. `origin/HEAD` refines it: where it names another branch, that branch
replaces `main`. Every path resolves this row against `git remote` and `origin/HEAD` before
writing it — Express, which never reaches Step 4, as much as the guided path, whose base-branch
question (Step 4) states the rule in full and presents the resolved value as its proposal.

There is deliberately **no** second preset anymore. Anyone who wants a faster solo flow (e.g.
`review.profile: fast`, `review.validation: quick`, `applyReview.finalValidation:
changedScope`) reaches these values individually via the guided path (advanced
settings). Missing artifact-surface `language.*` overrides inherit `language.project`; Express
therefore writes only `language.project = en` unless existing overrides are preserved. The base
deliberately carries **no** `language.chat` row and Express adds none, though it retains an
existing one like any other override, so interactive replies keep mirroring the user until a row
is set. The legacy `plan.markerLanguage` is never written as a current setting.

`visibility` is not part of this base either: a standard setup writes no `visibility` row, whose
absence means `standard`. Only the hidden local file carries `visibility | hidden`, together with the
forced rows `plan.dir | .effective-flow/plan`, `concept.dir | .effective-flow/concept`,
`system.dir | .effective-flow/system`, `tracker.mode | local` and `delivery.prReview | off`, and a `delivery.branchPrefix` row only when the
user chose a valid non-empty prefix.

The `mergeGate.*` merge-gate keys and `delivery.mergeMethod` are deliberately **not** part of this
base: a missing line means the source skill's default (see the `mergeGate` and `delivery` rows of
the config schema), so Express writes no row for them and an unconfigured project gets the gate's
own defaults: `completion: ask`, every check green, no automatic reviewer expected — and
`conflictResolution: auto`, which authorizes a gate run to resolve a conflict between the head
branch and its base and to push the resulting merge commit. That last one is the only default here
that writes, and it is what changes behavior for a project upgrading from an earlier generation.

## Workflow

### Step 0: Resolve the setup mode

Classify the invocation before Step 1 and before any file, Git, ADR, marker, migration, or runtime
mutation. Trim surrounding whitespace and fold ASCII case only. Only these exact forms select a
keyword mode:

- `{{SKILL:setup}}` and `{{SKILL:setup}} profile` select **Profile**;
- `{{SKILL:setup}} express` selects **Express**;
- `{{SKILL:setup}} guided` selects **Guided**;
- `{{SKILL:setup}} hidden` selects **Express** with the visibility fixed to `hidden`, so the
  Visibility question below is not asked;
- `{{SKILL:setup}} status` selects **Status**: it follows the loaded `setup-status` fragment, whose
  status call replaces the configuration and chat-language reads, and ends after its report, never
  reaching the Visibility question or Step 1;
- `{{SKILL:setup}} allowlist` selects **Allowlist**: it needs no existing configuration, goes
  straight to the "Allowlist step" section, and ends after that step's summary items, never
  reaching the Visibility question or Steps 1–7.

Any other non-empty argument selects **Targeted**, its original text kept verbatim
(`{{SKILL:setup}} guided tracker github` is Targeted, not Guided); load and follow the Targeted
contract below. Record the resolved mode once and carry it through the summary.

For Profile mode, resolve the entry chat language read-only under the shared chat-language rule,
then load and follow the profile contract below immediately. Its `Chat` and `Profile` asks are the
first two substantive configuration questions and both precede Step 1. Express and Guided do not
load it; they go on to the Visibility question and then to Step 1.

```lazy-include
setup-profiles
when: the normalized invocation has no argument or its single argument is `profile`
```

```lazy-include
setup-targeted-change
when: the normalized invocation is non-empty and is not exactly one of the seven keyword forms
```

```lazy-include
setup-status
when: the normalized invocation is exactly `status`
```

**Visibility.** Every mode except Targeted, Status, and Allowlist then resolves the visibility before Step 1, because
Step 1 already differs between the two values: Profile after its `Chat` and `Profile` asks, Express
and Guided as their first question, `{{SKILL:setup}} hidden` not at all; Targeted keeps the
visibility of the configuration it resolves. Pre-select `Hidden` when the locator's
step 0 finds a local file declaring `visibility | hidden` — the building block's resolution call
with `tool: "setup"` returns `data.visibility: hidden` — otherwise `Standard`. Step 0 reads that
file only below the `RUNTIME_STATE_ROOT` it resolves and verifies itself, so a run from a linked
worktree detects the main checkout's hidden configuration and never writes tracked configuration
over it; when step 0 stops because that root cannot be verified (exit 3), this run stops too,
before any question or write. Explain first: hidden
mode is for a repository whose team has not adopted Effective Flow — the configuration, plans, and
concepts stay local under `.effective-flow/`, the tracker is pinned to `local`, no review findings
are posted on pull requests, delivery branches carry a neutral prefix, and no tracked file names
Effective Flow. A run that cannot ask keeps the pre-selected value and reports it.

```ask
when: the invocation is not `hidden`, the mode is not Targeted, Status, or Allowlist, and the setup mode's earlier questions are answered
header: Visibility
question: Should Effective Flow stay invisible in this repository's tracked files and on the forge?
options:
  - label: Standard
    description: visibility = standard (default) — tracked project setup ADR, AGENTS.md marker, and a .gitignore entry
  - label: Hidden
    description: visibility = hidden — local configuration in .effective-flow/project-setup.md, ignored through info/exclude; no tracked file is written
```

A `Hidden` answer (or the `hidden` invocation) switches this run to the **hidden arm**: Step 1
becomes "Step 1 (hidden)" of `setup-hidden-mode`, and Steps 2 to 8 apply their hidden-mode
exceptions. A `Standard` answer while a hidden local file exists is the switch back to standard
mode described under "Mode switches".

### Step 1: .gitignore entry

In hidden mode, skip this step: "Step 1 (hidden)" of the fragment below replaces it.

```lazy-include
setup-hidden-mode
when: the visibility resolved to `hidden` — the `Hidden` answer or the `hidden` invocation — and the run reaches Step 1, or a standard run reaches Step 1 item 4 and finds the runtime-state root not ignored
```

Target state: the entire runtime directory `.effective-flow/` (excluding the `config.json` migration — the config now lives in the ADR; runtime files like `memory.json`, `cache.json`, `review/`, `.worktrees/`) is ignored. The single line achieves this:

```gitignore
.effective-flow/
```

There is **no** `!.effective-flow/config.json` exception pattern anymore: the Effective Flow configuration is no longer kept as a tracked `config.json`, but in the project setup ADR. `.effective-flow/` is thus a pure runtime directory and is ignored completely.

1. Check whether the target state is already established. In a Git worktree, run the
   non-verbose predicate `git check-ignore --no-index -- .effective-flow/config.json`: exit `0`
   means ignored, exit `1` means not ignored, and every other exit or launch error fails closed.
   Separately run `git ls-files -- .effective-flow/`; failure or any listed tracked path means
   the runtime target state is not established. Use
   `git check-ignore -v --no-index -- .effective-flow/config.json` only for diagnostics, never
   for the decision. There must also be **no** `!.effective-flow/config.json` negation line left
   in `.gitignore`. Without Git, use a line comparison of `.gitignore`: one line ignores
   `.effective-flow/` as a whole and **no** `!.effective-flow/…` negation line follows, but do
   not treat that as authorization for a runtime-state write.
2. If the target state is not yet established:
   - Migrate the former two-line pattern: if `.gitignore` contains the lines `.effective-flow/*` and `!.effective-flow/config.json` (old target state with a tracked `config.json`), replace **both** with the single line `.effective-flow/`.
   - Migrate old directory patterns of the predecessor names: if a line ignores the former `.firmo/` or `.sf-plugin/` (common spellings with/without a leading or trailing slash, including the old `.firmo/*` + `!.firmo/config.json` two-line form), replace it with the single line `.effective-flow/`. Normalize an already-present blanket `.effective-flow/` (or `.effective-flow`, `/.effective-flow/`) to `.effective-flow/` and remove any subsequent `!.effective-flow/config.json` negation line.
   - If every `.effective-flow/` entry is missing, append the line `.effective-flow/`. Ensure a trailing newline before appending. If `.gitignore` is missing, create it with this single line.
3. If the target state is already established: change nothing and report that briefly.
4. **Linked worktree.** After items 1–3, whatever their outcome: when the Visibility resolution
   call's `data.checkoutRoot` differs from a non-null `data.runtimeStateRoot`, runtime writes are
   guarded from `RUNTIME_STATE_ROOT`, which receives
   this checkout's tracked line only with the merge. Run item 1's two non-verbose predicates from
   `RUNTIME_STATE_ROOT`; ignored and untracked there needs nothing more. Not ignored: add the line
   `.effective-flow/` to the Git common directory's `info/exclude` through items 1 and 3 of
   "Step 1 (hidden)" in `setup-hidden-mode` (local, shared by every worktree, never colliding with a
   pull), never touching `<RUNTIME_STATE_ROOT>/.gitignore`, then require exit `0` from the predicate
   run there. Tracked runtime content there, or exit `1` after the append (a tracked `!.effective-flow/`
   negation outranks `info/exclude`): report its paths or lines and that runtime writes stay blocked until
   this change is merged and pulled there or setup runs in the main checkout. The ADR and
   convention-marker creation continue, but no `.effective-flow/` runtime marker may be written.
5. If the project is not a Git repository: point out that a `.gitignore` is ineffective without Git, and ask whether it should be written anyway. Then use the same line comparison as above instead of `git check-ignore`. The ADR and convention-marker creation continue independently, but no `.effective-flow/` runtime marker may be written.

### Step 2: Determine the ADR location and read the existing config

**Hidden mode** skips items 1 and 3 (no ADR directory and no naming convention is resolved) and
reads the current values in item 2 through the locator: the local file of step 0 when it exists;
otherwise a resolved tracked ADR, or a transitional JSON source, only as a read-only seed that is
never written, untracked, or migrated. A several-match result seeds nothing and is reported;
because hidden mode writes no tracked ADR it does not end the run. Items 4 and 5 apply to whichever
source was read.

1. **Detect the ADR directory.** Look for an existing ADR convention (following the
   search globs of `{{SKILL:review}}`): `docs/adr/`, `docs/decisions/`, `adr/`. Use an
   existing directory. If none exists, the default is `docs/adr/`. If
   **several** exist, prefer `docs/adr/` for the project setup ADR; ask only on genuine
   ambiguity in Profile or Guided mode:

```ask
when: several ADR directories exist and none is clearly `docs/adr/`
header: ADR location
question: In which directory should the Effective Flow project setup ADR live?
options:
  - label: docs/adr/
    description: Recommended default for the project setup ADR
  - label: docs/decisions/
    description: Use an existing directory
  - label: adr/
    description: Use an existing directory
```

2. **Resolve the project setup ADR.** Resolve an already-existing project setup ADR via the
   config locator: the building block's resolution call with `tool: "setup"`, plus
   `mode: "standard"` in a hidden → standard switch, which resolves through steps 1 to 4 only.
   `data.source.step` 1 or 2 is an ADR, 3 a transitional JSON source, 4 none; note a `dead-marker`
   or `legacy-marker` diagnostic for correction. If an ADR resolves, it is authoritative and
   neither transitional JSON file is a migration source or may be untracked. If the locator
   instead reports **several** matching project setup ADRs (`several-match`, `writerStop`) and
   falls through on that ambiguity, that is **not** a "no ADR" result and it is **not** recoverable
   inside this run: the run ends here. Report every matching path the locator returned and state
   that the duplicate project setup ADRs have to be resolved by hand before setup can continue.
   Nothing is written and nothing is asked — no ADR among them is picked as the authoritative one,
   neither transitional JSON file becomes a migration source, and the run never reaches Step 3.
   Continuing under an unresolved several-match result would create a further project setup ADR
   beside the ones the locator just reported, which is exactly the duplication this resolution
   exists to prevent. Otherwise, capture the locator's exact verified absolute transitional JSON handle
   (`data.source.path` at step 3) under `RUNTIME_STATE_ROOT` as `<source-handle>`;
   never replace it with or inspect a same-named fallback under `EXECUTION_ROOT`. For Git commands only, derive `<source-path>` as the verified
   repository-relative pathspec that identifies the same file after the locator's root/common-
   directory and containment checks. When both JSON files exist,
   `<RUNTIME_STATE_ROOT>/.effective-flow/config.json` wins; leave the unselected
   `<RUNTIME_STATE_ROOT>/.firmo/config.json` untouched throughout the run. Record whether Step 2
   resolved an ADR, selected a transitional JSON source, or found no source at all; Step 6 uses
   this source state to detect intervening changes without inventing an undefined handle. A
   several-match result is not one of those recorded values, because it ends the run instead of
   travelling forward as a state a later step has to interpret.
3. **Detect the ADR naming convention.** With the directory fixed and any existing project setup ADR
   resolved, resolve the ADR file-name convention as defined in the building block above
   (`project-adr-convention`) and carry the result forward as `<adr-convention>`: the resolved form,
   the resolution tier (a declaring source, the observed evidence, or the Effective Flow default),
   the zero-pad width where the form carries numbers (`adr-observe`'s or `adr-allocate`'s
   `data.width`), and the file path that established it where that tier has one, plus any unanimous
   observed evidence that contradicted the declaration, every speaking source with its classified
   outcome wherever more than one spoke, any width divergence between speaking sources that agreed
   on the classification axis, and a flag recording whether the ambiguity fence was reached but
   could not be posed. Step 6 item 4 writes through this value and Step 8 reports it, that flag
   included — so the flag is a carried component rather than something Step 8 has to reconstruct. If
   the resolution reaches its ambiguity fence, answer the fence before continuing; nothing is
   written until it is answered. A run that cannot ask does not stall there: an unanswered, skipped,
   or non-interactive run resolves exactly as the fence's `Inconclusive` option does — every
   declaration set aside, the observed evidence deciding next, and the Effective Flow default only
   where that is inconclusive too — sets the not-posed flag, and carries every speaking source and
   its outcome forward for Step 8.
4. **Form the current values.** Take the "current values" overview (key → currently recorded
   `raw` value) from `data.values`, which keeps every known and unknown key, and retain
   `data.source.language` as the envelope language and `data.source.rows` (each table row's exact
   original `line`) for a later update; in the migration case these are the values of
   `<source-handle>`. Show the respective value at every following question
   ("currently recorded: …") and use it as the pre-selection. If a key is missing or unset, label the pre-selection as the default
   ("currently not set – default: …"). On a scored question, name that value in the question or
   its explanation only; never mark it in a label and never move its option. Record every retired
   row from `data.retired`: its key, successor, `successorPresent`, raw value (returned to
   setup only), and original `line` (`null` for a JSON source or an invalid key). Step 6 migrates the recorded rows in place.
5. **Invalid source.** If the ADR table is invalid or ambiguous (an `ambiguous-key` diagnostic,
   an `invalid-value` diagnostic with `reason: cell-count`, an `unrepresentable-row` diagnostic,
   or a `duplicate-envelope` diagnostic, since a rewrite would drop every row outside the first
   envelope) or the selected
   `<source-handle>` is not valid JSON (an `invalid-source` diagnostic names that handle), do not overwrite silently and
   do not take the building block's safe default, which every other `invalid-value` keeps. Inform
   the user with the exact ADR path or JSON handle and the error, and ask whether the configuration
   should be newly created (old backup/overwrite) or the run aborted. Without the workflow's explicit invalid-source decision, do not write a replacement
   ADR, create a new one, untrack either JSON file, or mark the migration complete.
6. **First installation.** When item 2 found no source at all, follow `setup-new-project` before
   Step 3.

```lazy-include
setup-new-project
when: Step 2 item 2 found no configuration source at all, before Step 3
```

### Step 3: Enter the selected mode

On a first installation classified or selected as an existing product, collect the delivery settings
for the selected mode and visibility. Present those values and hand them to `{{SKILL:flow-upgrade}}`
as transient candidate inputs through its normal entry and structure preflight. Step 1 still prepares
the runtime ignore entry. End setup at the handoff before Step 6 writes any configuration. If the run cannot ask,
report the pending migration and the settings already determined. Leave decisions to the person.

- **Express:** Build the target configuration from the safe-defaults base (config schema above)
  plus – if a valid config exists – its existing values. Derive
  `language.project = en` per the base, introduce no new `language.chat` row, and retain valid
  existing language overrides, `language.chat` among them. Apply the
  confirmed compatibility migrations when needed — the language keys under "Language configuration
  and compatibility migration" above, and the retired `prReview.*` and `worktree.*` rows under
  "Rewriting a legacy `prReview.*` merge-gate block in place" (Step 6). Jump directly to Step 6
  (merge and write); the before/after list and confirmation there
  ensure that no existing, differing config is silently overwritten.
- **Guided:** Continue with Step 4 (core switches); the optional
  advanced gate follows afterwards (Step 5).
- **Profile:** Apply the retained answers and the topology preflight from the loaded
  `setup-profiles` fragment to the current values formed in Step 2. Do not ask any Guided core or
  advanced question. A local or forge profile proceeds directly to Step 6; only External + forge
  may first ask the integration questions required by that fragment. The common before/after list
  and confirmation in Step 6 remain the write authority.
- **Targeted:** Follow the loaded `setup-targeted-change` contract.

### Step 4: Core switches (guided path only)

In hidden mode the **PR review** and **Tracker** questions are not asked: their values are
forced (`delivery.prReview = off`, `tracker.mode = local`). State the forced values once instead.

**Base branch.** At its place in the Guided sequence, after the Completion question, briefly
explain the base branch (the branch that is delivered into) and ask for it as free text
(`delivery.baseBranch`). Derive the proposal from `git remote` before asking
instead of offering `origin/main` unconditionally: with a remote named `origin`, propose
`origin/main` — or the branch `origin/HEAD` names, where that ref names another; without one, no
`origin/…` ref can ever resolve in this repository, so propose its current local branch, which
does resolve, and name the reason (no remote at all, or none named `origin`). Never guess a remote
ref from a differently named remote — with several remotes none of them is the obvious one, and
free text carries `upstream/main` just as well. Either way it
stays a proposal — free text overrides it, and only the confirmed Step 6 write persists it. Ask
for the switch-back target (`delivery.returnBranch`, default `auto`) only optionally.

```lazy-include
setup-guided-core-switches
when: Step 3 entered Guided mode and the run reaches Step 4's core switches
```

### Step 5: Advanced settings (optional gate, guided path only)

The core switches suffice for everyday use. All remaining options are needed less often; therefore
first ask whether the user wants to adjust them at all:

```ask
header: Advanced
question: Would you like to adjust advanced settings (review, apply-review, paths, fine details)?
options:
  - label: No
    description: Keep safe defaults or existing values — recommended if you are still getting to know Effective Flow
  - label: Yes
    description: Go through the remaining options one by one, each explained
```

For "No": all advanced keys keep the safe default or the existing
config value; continue to Step 6.

```lazy-include
setup-advanced-settings
when: the Step 5 `Advanced` question was answered `Yes`
```

#### The conflict-validation proposal

The first two proposals below require that the `origin` remote is GitHub and that
`node <skill-root>/scripts/conflict-validation.mjs ci-detect <<< '{"cwd":"<checkout>","baseRef":"<base>"}'`
reports `detected` (`<base>`: `delivery.baseBranch` without `origin/`; it reads the local `origin/<base>` and never fetches). Each proposal is gated only on its own key being `full` or unset. The third has its own call and also needs `delivery.completion: pr`. Each call is exactly one such command, with `<skill-root>` and every JSON value spelled out literally: no shell variable, no pipe, no trailing command, no compound command, and every `'` inside the JSON, untrusted text included, spelled as `'\''`.

- Where `mergeGate.conflictValidation` is `full` or unset, propose `quick`: name `baseCommit` as the commit read, each `detectedJobs[]` workflow path, job name and test command, and that only those test commands then leave a low-risk conflict commit's local run for CI; list what the local `full` run checks beyond those jobs where the repository's instructions and CI make it derivable, otherwise say that it is not derivable statically, which is all the `setup status` envelope's `proposal` states; under `mergeGate.requireAllChecks: false`, add that the jobs must be required checks.
- Where `iterate.reviewFixValidation` is `full` or unset, propose `iterate.reviewFixValidation: quick` with the same evidence: only those test commands then leave the final validator of a review-fix round that merge-gate delegates for CI, standalone iterate runs and CI-repair rounds stay `full`, and, whatever `mergeGate.requireAllChecks` says, the jobs must be required checks of the base branch.
- Where `validation.candidateMode` is `full` or unset, `delivery.completion` is `pr`, the `origin` remote is GitHub and `node <skill-root>/scripts/conflict-validation.mjs ci-detect <<< '{"cwd":"<checkout>","baseRef":"<base>","sharded":true}'` reports `detected`, propose `validation.candidateMode: quick` with that call's evidence: only those test commands then leave the local run of `{{SKILL:build}}`, `{{SKILL:fix}}` and `{{SKILL:refactor}}` for the pull request's CI, a failure outside the affected tests shows up only after the push, it applies only to a run delivered through a pull request, and the jobs, for sharded CI the aggregate job, must be required checks of the base branch.

#### Collapsing two `mergeGate.bots` spellings of one reviewer

A project that lists both spellings of one bot login — the workaround before the gate matched them —
carries two recorded entries for one reviewer. Resolve them through the gate's "Matching a configured
login" rule **before** block 9's `.trigger` and `.check` follow-up questions (Guided advanced
settings), on the Express path as well as the guided one:

- **Collapse first, then ask.** Group the recorded logins into reviewers under that rule and ask
  `.trigger` and `.check` once per reviewer, except for a destination key whose retired sources
  conflict and whose source configuration has no current successor: `Bot conflict` is that key's
  sole answer, and the ordinary follow-up is not posed. Asking once per login would ask one
  reviewer's question twice and write a conflict only this configuration writer can repair.
- **Keep one entry.** The rule keeps the first of the collapsing logins as the reviewer's key, so
  record the chosen values under that spelling and drop the other entry's `mergeGate.bots` member and
  its `.trigger`/`.check` rows.
- **Show a disagreement, never resolve it silently.** If the collapsing entries already carry
  different recorded values for the same key, name both values verbatim together with the spelling
  that recorded each, and have the user choose one. Never combine them and never keep one silently. A
  key set on only one of the two is no disagreement: it is simply the reviewer's value.

```ask
when: two collapsing current `mergeGate.bots` entries, or two retired login-keyed sources with no resolved current successor, carry different recorded values for the same key
header: Bot conflict
question: These two entries are one reviewer and recorded different values for this key. Which value should the single entry keep?
options:
  - label: First value
    description: Keep the value recorded under the first of the two collapsing spellings, verbatim
  - label: Second value
    description: Keep the value recorded under the second spelling, verbatim
  - label: Neither
    description: Neither recorded value is right; capture the replacement as free text
```

- Show the whole collapse — the kept login, the removed list member and its removed rows, and every
  resolved disagreement — in the before/after list of Step 6 item 2 and write it only after the same
  confirmation as any other change. Without that confirmation, leave both entries exactly as they
  are; the gate keeps working and keeps reporting the collapse.

### Step 6: Merge and write

**Hidden mode** runs items 1 and 2 unchanged, with `visibility | hidden` and the forced values shown
in the before/after list, replaces items 3 and 4 with "Writing the hidden local configuration" of `setup-hidden-mode`,
and skips items 5, 6, and 7 entirely: it sets no marker, migrates and untracks nothing, and enters
Step 7 for the rename choice only. It never writes or edits `AGENTS.md` or `CLAUDE.md`.

**Targeted** runs items 1, 2 and 4 with its own item 3 from `setup-targeted-change` and skips items
5, 6, and 7; with the hidden local file as source, "Writing the hidden local configuration"
replaces item 4 after that item 3.

1. Build the target configuration non-destructively. Express and Guided retain their existing merge
   order. For Profile, use `safe defaults → freshly read existing known and unknown values →
selected profile overlay → explicit chat-language choice`; the last two overlays intentionally
   win only for the keys the profile contract owns. Carry over every unasked known value and every
   unknown row byte-for-byte — from a table source as that row's original `line` in
   `data.source.rows`, never re-encoded from `raw` — and never write the selected profile name or
   any equivalent key. A retired `prReview.*` or `worktree.*` row recorded in Step 2 is not an
   unknown key: rewrite it as described below before the before/after list is built. Two recorded
   `mergeGate.bots` entries that denote one reviewer are collapsed just as early, as described under
   "Collapsing two `mergeGate.bots` spellings of one reviewer" (Step 5). Only a `New project`
   answer of `setup-new-project` adds its two structure rows here, listed in the before/after list.
2. This also applies to the safe defaults: a default value that would replace an already-present,
   differing config value is set only after explicit confirmation. Before writing, show a
   before/after list of **all** keys to be changed, whether from Profile-owned topology and chat
   values, the Express base, the Guided core switches, or the advanced settings, and obtain one
   explicit confirmation. Profile selection is not write confirmation. A full overwrite
   (discarding existing values) likewise only after explicit confirmation. Where the
   `delivery.baseBranch` about to be written names a branch other than `origin/HEAD`, name both in
   that list — a report, not a gate. For Profile also show the selected topology, detected forge
   provider and base where applicable, and the non-secret external connection/context/state
   evidence retained by `setup-profiles`; these are evidence for the pending write, not additional
   persisted profile metadata.
3. Resolve the project setup ADR freshly once more directly before writing (the resolution call
   of Step 2 item 2) and compare its `data.source` with the source state recorded in Step 2:
   - If the fresh locator reports **several** matching project setup ADRs and falls through on
     that ambiguity, that is again **not** a "no ADR" result, whatever Step 2 recorded: the run
     ends here exactly as it does at the first detection point. Report every path the fresh
     locator returned and state that the duplicate project setup ADRs have to be resolved by hand
     before setup can continue; nothing is written. This outcome is decided ahead of the bullets
     below, because a fall-through on ambiguity resolves no ADR and would otherwise be mistaken
     for one of their "no ADR now resolves" conditions and write a further ADR beside the ones
     just reported.
   - If the fresh result carries a diagnostic that Step 2 item 5 treats as an invalid source,
     write nothing without that item's explicit invalid-source decision for this source; pose it
     now if Step 2 did not.
   - If an ADR now resolves, it is authoritative: take its values from the fresh result and do not
     migrate or touch either JSON fallback.
   - If Step 2 selected a transitional JSON source and no ADR now resolves, require the freshly
     resolved transitional handle to equal the retained `<source-handle>`. If they match,
     revalidate and re-read that exact absolute handle immediately before writing; do not resolve a
     fallback under `EXECUTION_ROOT` during this pre-write check. If the file disappeared, failed
     the runtime-root/repository checks, or became invalid, report that exact handle and abort the
     write. If the fresh locator selects a different transitional handle, stop before writing and
     restart from Step 2 with the newly selected source. In particular, if
     `<RUNTIME_STATE_ROOT>/.firmo/config.json` was retained and
     `<RUNTIME_STATE_ROOT>/.effective-flow/config.json` appeared, the higher-precedence Effective
     Flow source must be read and presented before any write.
   - If Step 2 found no source and the fresh locator still finds none, continue as a normal fresh
     setup; no `<source-handle>` or `<source-path>` exists and no migration action runs.
   - If Step 2 found no source but the fresh locator now finds a transitional JSON source, stop
     before writing and return to Step 2 with that newly selected source. Read and present its
     values instead of writing defaults over it. Likewise, if a previously resolved ADR
     disappeared and no ADR now resolves, restart from Step 2 rather than silently switching to a
     fallback or to defaults.

   Rebuild the target configuration from the applicable fresh values so that intervening changes,
   including unknown keys, are not lost. For Profile, reapply only the retained profile and chat
   overlays after that fresh read; never let the fresh source silently discard or reinterpret either
   answer.

   For External + forge, after rebuilding and immediately before item 4, repeat read-only discovery
   using the exact proposed `tracker.externalTool` and `tracker.externalToolHint`. It must uniquely
   reselect the same configured connection and exact workspace/team/project context. List states
   again and compare the selected started/done stable values plus their context, normalized
   category, terminal flag, and writability against the basis shown in the confirmed preview. Do
   not compare or retain credentials or unrelated connector metadata. If connection, context, hint
   replay, state identity, or any validity-affecting property differs, discard the confirmation and
   stop, or rebuild the complete before/after preview and obtain a new confirmation before writing.

   Before Step 4 in a migration case, perform a read-only idempotency check. This check creates
   nothing and touches no Git: read the verified absolute
   `<RUNTIME_STATE_ROOT>/.effective-flow/memory.json` handle non-mutatingly and inspect
   `configMigration.adr`. If the completion marker is already set, stop before Step 4 and before
   any Git action; do not migrate again. Re-resolve the ADR: if it is missing despite the
   completion marker, report the inconsistent state and ask whether to begin a separate normal
   non-migration setup or abort. Do not continue this migration path.

4. **Write the project setup ADR.** Determine the ADR directory (Step 2 item 1). The write target
   is then decided by precedence, not by the convention alone:
   The two bullets below are complementary halves of one predicate — an ADR resolved by **either**
   resolution, or by neither — so no state falls between them. A several-match locator result
   cannot reach this item in any form, so nothing here guards against one: both places that detect
   it end the run — Step 2 item 2 for the initial resolution, item 3 of this step for the fresh one
   — so "neither resolved an ADR" here always means a genuine absence and never an unresolved
   ambiguity.
   - **An existing project setup ADR wins.** If an ADR was resolved either by Step 2 item 2 **or**
     by the fresh re-resolution in item 3 of this step — that fresh one being authoritative even
     where Step 2 found none — that ADR's own path is the write target and it is updated in place
     — never duplicated at a second, convention-shaped path. “Its own path” is the naming axis:
     the directory and the file's numbering stay as found, while an ADR resolved under the legacy
     slug `firmo-project-setup` is still written under the current `effective-flow-project-setup`
     slug in that same directory, so `docs/adr/firmo-project-setup.md` is updated at
     `docs/adr/effective-flow-project-setup.md` rather than retained at the deprecated name. That
     slug switch is the one path change this bullet permits, and it is the same exception
     `project-adr-convention` names under "No rename on the convention axis".
     A resolved `<adr-convention>` that
     its path contradicts is reported as a divergence only (`project-adr-convention`, "No rename
     on the convention axis"), and the collision procedure does not apply to it. That exemption is
     scoped to the write target, not to the ADR: it holds only where the target **is** the resolved
     ADR's own path, and the slug switch is the one case in this bullet where it is not. A
     legacy-slug ADR at `docs/adr/firmo-project-setup.md` is written at
     `docs/adr/effective-flow-project-setup.md`, a path this run did not resolve and where a
     different project setup ADR can already sit — one the locator passed over because its
     configuration envelope is missing, or one it never looked for because a marker pointed
     straight at the legacy path. Check the switched target per `project-adr-convention`, "No
     rename on the convention axis", never through `adr-allocate`: where a file already sits there,
     stop and report both paths — the resolved legacy-slug ADR and the occupied current-slug target
     — rather than overwriting a different project setup ADR. The no-rename rule
     decides only which path is written, not whether writing it is safe: that existing path stays
     subject to `project-adr-convention`'s symlink hard stop and its physical containment check,
     evaluated in that order. A symlink at that path is never a write target — report the path and
     write nothing rather than writing through it, outside the repository.
   - **The convention names only a new ADR.** Where **neither** Step 2 item 2 nor the fresh
     re-resolution in item 3 of this step resolved an ADR, resolve the
     file name for the slug `effective-flow-project-setup` through the `<adr-convention>` value
     carried forward from Step 2 item 3, applying `project-adr-convention` in full — its
     allocation, containment, and collision rules included, not a selection from them. That
     includes its unconditional pre-write existence check, which stops a numberless write onto an
     existing file.

   Write the ADR to the resolved path inside the detected directory (default slug
   `effective-flow-project-setup`; an old slug `firmo-project-setup` is recognized as equivalent during the scan and switched to the new slug on write) in the
   living ADR format:
   - For a new ADR, resolve `language.documentation.technical` through `language.project` and
     the default. Use the complete English envelope (`# Effective Flow project setup`,
     `## Status` + `Active`, `## Context`, `## Configuration`, `| Key | Value |`) for `en`, or
     the complete German envelope (`# Effective-Flow-Projektsetup`, `## Status` + `Aktiv`,
     `## Kontext`, `## Konfiguration`, `| Schlüssel | Wert |`) for `de`.
   - For an existing ADR, preserve its recognized English or German envelope and surrounding
     prose during a normal update, even when the configured technical-documentation language
     changes. Do not translate it incidentally. Sections **after** the configuration table are
     surrounding prose too: rewrite the table in place and keep everything below it in every mode,
     a confirmed full overwrite included — that discards values, never prose a later run may read.
   - Add a short context sentence in that envelope's language explaining that the ADR holds the
     tracked Effective Flow configuration and `.effective-flow/` is a pure runtime directory.
   - Use one row per key in the table-encoding form (boolean, unquoted string, literal `null`,
     `(empty)`, comma-separated list, dotted keys, pipe escape). Config keys and values remain identical and
     English in both envelopes: never write the legacy German token `(leer)`. Preserve unknown
     foreign keys from an existing source.

   Example skeleton:

   ```markdown
   # Effective Flow project setup

   ## Status

   Active

   ## Context

   This ADR holds this project's tracked Effective Flow configuration. `.effective-flow/` is a pure
   runtime directory and completely gitignored.

   ## Configuration

   | Key                         | Value    |
   | --------------------------------- | ------- |
   | review.profile                    | focused |
   | applyReview.defaultCommitStrategy | null    |
   | worktree.enabled                  | true    |
   | tracker.mode                      | local   |
   ```

   The German equivalent changes only the human-readable envelope and context prose; it does not
   translate keys such as `language.project` or values such as `en`, `true`, and `focused`.

   In the migration case, snapshot the pre-write existence and content of the target ADR and the
   convention file that will carry the marker. Keep those snapshots only for the failure recovery
   in Step 6.

5. **Set the AGENTS.md marker.** Write the canonical line `**Effective Flow project setup:** <adr-path>` non-destructively: preferably into an existing `AGENTS.md`, otherwise into an existing `CLAUDE.md`, otherwise create a minimal `AGENTS.md` with this line. Leave the remaining content untouched; update an existing (possibly outdated) marker instead of duplicating it — this includes an old marker `**Firmo project setup:**`, which is switched to the new spelling in the process. Before writing anything here, record the `CLAUDE.md` state this step **observed** — absent, a symlink, or present with its content, and whether that content already carried a marker or an `@AGENTS.md` import — and carry that record forward to item 7, Step 7 and Step 8 the way `<adr-convention>` is carried from Step 2, together with which file this step then wrote the marker into and the exact `CLAUDE.md` bytes this step left on disk after its own marker write; item 7 decides on that record rather than on the file this step may just have changed.
   - **Every write this item and item 7 perform goes through a primitive that cannot be raced.**
     The property: validation and write do not re-resolve the path between them, and the destination
     entry is replaced rather than traversed. A separate test and a path-based write never hold it —
     the same race one step smaller, whether a confirmation fence separates the two or nothing does.
     - **Exclusive create**, where the path must not already exist. It fails when anything is already
       there — a file, a live symlink, or a dangling one, which it refuses without resolving — so a
       path occupied inside the window stops that write and is reported.
     - **Same-directory temporary file plus rename**, where the file is meant to be there and an
       exclusive create cannot express that write at all. Write the new content to a temporary file
       in the same directory — because a rename across filesystems is not that operation — created
       exclusively so the staging file is nobody else's, and move it onto the target path with a
       rename. A rename removes the destination entry rather than resolving it, so it replaces a
       symlink there instead of following it, and it is one step, so no reader sees a partial file.
       Never truncate and rewrite the live path, and remove the temporary file on any failure.
     - **Both leave the same residue.** A symlink either read saw stops the run and is named, while
       one planted after the last read is destroyed by the replacement rather than followed. Say that
       plainly rather than claiming the later link is reported too. The replacement is unconditional
       for the same reason: a destination changed between the read this write was decided on and the
       swap is replaced and its content lost, because no portable primitive makes a rename
       conditional on what the destination holds. What no path-based write closes is a swap of the
       containing directory, which an actor able to perform it does not need.
     - **This item's own branches.** The marker update into an existing `AGENTS.md` or `CLAUDE.md`
       modifies a file meant to be there and takes the rename; the third branch's minimal
       `AGENTS.md` takes the exclusive create. Item 7 picks per branch below.
   - **A symlink at the `CLAUDE.md` path is never the marker target.** Where the project has no
     `AGENTS.md` this step would otherwise select that file, and item 7's own hard stop cannot cover
     that write: it fires after the marker has already gone through the link. Test the `CLAUDE.md`
     path itself before selecting it, with a test that does not follow the link so a dangling one is
     seen rather than reported absent. That test decides **host selection**, not write safety — the
     rename above keeps the write itself off a link planted after it, so this step needs no
     revalidation of its own the way item 7 does and claims no guarantee from adjacency. A symlink
     there — live or dangling — disqualifies the file as a marker host: record the observed symlink,
     take the third branch and create the minimal `AGENTS.md` instead, and report the path. That is
     no softened hard stop but a different write: nothing is written through the link, and the
     marker lands on a path this step created itself.
6. **Migration and untracking (migration case only).** If a transitional
   `.effective-flow/config.json` or old `.firmo/config.json` was read from `<source-handle>`:
   - In a Git repository, determine whether that exact source is tracked with
     `git ls-files -- <source-path>`. If it is tracked, untrack only that source automatically
     with `git rm --cached <source-path>`; **leave the file content on disk** (Effective Flow's
     non-destructive line), leaving cleanup to the user. `git rm --cached` **stages** an index
     change but creates **no** commit — the setup rule "creates no commits" stays intact. Never
     inspect, untrack, or otherwise modify the unselected fallback.
   - If that required untracking command fails or `<source-handle>` is no longer present on disk,
     the migration is incomplete. Report the failure, do not write `configMigration.adr`, and
     restore the ADR and convention-marker file from the snapshots taken immediately before Steps
     4–5 so the locator can select the same JSON source on a later run. Roll back only when the
     current content still exactly matches this run's write; never overwrite a concurrent change.
     If safe rollback is no longer possible, report the precise manual recovery needed instead of
     claiming that the migration completed.
   - If the project is not a Git repository or `<source-path>` is not tracked, skip the
     untracking and report that exact outcome; this is a successful migration path because no
     index repair is required.
   - Before writing the migration marker, freshly validate the repaired target state using the
     exact non-verbose checks from Step 1. Run
     `git check-ignore --no-index -- .effective-flow/memory.json` as the concrete-target
     predicate as well as the sentinel predicate, and require empty output from
     `git ls-files -- .effective-flow/`. If any check blocks, preserve the runtime directory,
     report the concrete reason and tracked paths, apply the same safe ADR/marker rollback, and do
     not write the marker.
   - Only after target-state validation passes, and only because the locator selected the
     retained transitional `<source-handle>`, invoke the loaded shared runtime-directory
     migration prerequisite before writing `configMigration.adr`; do not duplicate its logic.
     A normal fresh setup with no selected transitional JSON source does not invoke this
     prerequisite and creates no `.effective-flow/` runtime footprint.
   - If the shared runtime-directory migration fails or remains incomplete, do not write
     `configMigration.adr`. Preserve the locator-selected config source and every safely copied
     partial runtime target, report the exact failure, and apply the same conditional ADR and
     convention-marker rollback used for failed untracking: roll back only this run's unchanged
     tracked writes and never overwrite a concurrent change. A later setup or cleanup run may
     resume the markerless runtime migration idempotently.
   - After the shared runtime-directory migration succeeds, set `configMigration.adr` with
     `memory set-marker`, `"marker":"config-migration-adr"` and `"version":"config-to-adr-v1"`
     (“Memory operations”). A blocked or failed call is reported without claiming migration
     completion. Never set the marker after invalid JSON, failed required untracking, or failed
     target-state validation; the pre-write marker check above owns idempotency for an
     already-complete migration.
   - **Record this item's outcome and carry it forward**, the way item 5 carries its `CLAUDE.md`
     observation: `not applicable` where the locator selected no transitional source, `complete`
     only where every step above succeeded and `configMigration.adr` was written, and `incomplete`
     for every branch above that reported a failure and rolled back. Item 7 reads that outcome and
     declines to run on an incomplete one, because its own decision rests on item 5's record and a
     rollback here has withdrawn that record's basis.
7. **Classify the `CLAUDE.md` import offer.** Claude Code loads `CLAUDE.md` into every
   session and reads `AGENTS.md` only when something asks it to, so a project whose guidance lives
   in `AGENTS.md` reaches Claude Code reliably only through a `CLAUDE.md` that imports it. Step 7
   offers that file as non-destructively as the marker step above: its whole content is the single
   line `@AGENTS.md`, it is created only where nothing is there, and an existing `CLAUDE.md` is
   replaced only where it carries nothing but a pointer. This item only decides eligibility: it
   poses no question and writes nothing. On a `Yes` in Step 7, the write runs through the guards
   below in their order. Everything after item 5 lies between its observation and that write:
   Guided's generation actions, the allowlist step, and Step 7, including a possible wait for a
   reply across a user turn; every guard below closes part of that window.
   - **An incomplete migration skips this item, checked before anything else here.** Item 6's
     failure branches restore the ADR and the convention-marker file but leave the run going, and
     this item decides on item 5's record — which those branches have just invalidated. The rule
     below, decide on the observed state rather than the resulting one, holds only while nothing
     between item 5 and here changed the file, and item 6's rollback is the one thing in this
     workflow that does. Left ungated in the no-`AGENTS.md` case, this item would read a record
     saying the marker went into `CLAUDE.md`, mint a minimal `AGENTS.md` naming the ADR item 6 just
     rolled back, and replace the `CLAUDE.md` item 6 just restored — rebuilding the state the
     rollback undid and destroying a file on the way, which defeats the rollback's own purpose of
     letting a later run's locator select the same source again. So run this item only where item
     6's carried outcome is `not applicable` or `complete`. On `incomplete`, skip it entirely: pose
     no fence, create no `AGENTS.md`, replace no `CLAUDE.md`, and report the skip and its reason in
     Step 8. Skip rather than stop the run, because Step 8 still has to report. Do not instead reset
     item 5's record to the snapshot state: this item would then take the pure prose pointer branch
     and write `@AGENTS.md` into a project that has no `AGENTS.md`, which the homeless-marker rule
     below forbids by name.
   - **A symlink at the `CLAUDE.md` path is a hard stop**, evaluated **before** the state
     classification below and never softened into a reroute. A symlink at that path is never a
     write target — report the path and write nothing rather than writing through it, outside the
     repository. That covers both a live `ln -s AGENTS.md CLAUDE.md` and a broken symlink, which
     would otherwise read as absent and be written through to an arbitrary path.
   - **Decide on the state item 5 observed, not the state item 5 left.** Item 5 writes the marker
     into an existing `CLAUDE.md` where the project has no `AGENTS.md`, so a fresh read here would
     see the marker this run just wrote and silently decline the very case this step exists for.
     Classify the `CLAUDE.md` state item 5 recorded, and do not re-read the file to classify it.
   - **Never leave the marker homeless, and never write an import that resolves to nothing.** Item 5
     writes the marker into an existing `CLAUDE.md` exactly when the project has no `AGENTS.md`, so
     in that case replacing this file would delete the marker this run just wrote — the locator
     fallback in `config-migration` reads it from `CLAUDE.md` — and would leave `@AGENTS.md`
     pointing at a file that does not exist, which loads no guidance at all and is strictly worse
     than the pointer it replaced. Where item 5's record shows that it wrote the marker into
     `CLAUDE.md`, first create the minimal `AGENTS.md` carrying that marker, exactly as item 5's
     third branch would have, and only then replace `CLAUDE.md`. Report both writes in Step 8.
   - **Compare `CLAUDE.md` byte for byte with the bytes item 5 left, in the pointer-replacement
     branch.** The window above can span a user turn, so the user can edit the file while the
     choice is pending. Compare once before the minimal `AGENTS.md` exclusive create below — a
     mismatch creates nothing — and again immediately before the temporary-file rename. On a
     mismatch, stop, report the path, and write nothing: a write guard rather than a
     reclassification, matching item 6's exact-match rollback rule. A change between that last
     compare and the rename is item 5's residue, replaced as stated there.
   - **Create that minimal `AGENTS.md` with item 5's exclusive create.** Item 5 reached its
     `CLAUDE.md` branch only because `AGENTS.md` was absent at that earlier moment, and the window
     above lies between that observation and this write, so the path may now hold a file or a
     symlink another process planted. Where the create fails because the path is occupied,
     stop, report the path, and replace no `CLAUDE.md` — the marker must not be handed to a file
     this run did not write. This is a write guard rather than a fresh classification, so it leaves
     the decide-on-the recorded-state rule above intact.
   - **Revalidate the `CLAUDE.md` path immediately before writing it, and never reclassify on that
     read.** Within the window above the path can have become a symlink, and the hard stop above
     cannot see that: it consumed the recorded state. Test that exact path once more, with the same
     test that does not follow the link, and a symlink found there stops this write — report the
     path and write nothing. The stop is therefore evaluated twice, once on the record and once on
     the filesystem. This second read decides only **whether the write the record already chose may
     still be performed**. It never re-derives the state, never turns a decline into a write, never
     poses a second question, and never feeds the classification below, which stays keyed to item
     5's record for the reason given above. Its only two outcomes are performing that write and
     stopping with a report.
   - **Write through item 5's instruments, not through the path the revalidation just checked.**
     The revalidation cannot close the gap it opens; the instrument does. **Where item 5 recorded
     the path as absent**, create the file with the same exclusive create the minimal `AGENTS.md`
     above uses, so a path occupied inside the window stops this write and is reported, exactly as
     the hard stop promises. **Where item 5 recorded a pointer to replace**, the file is meant to be
     there and an exclusive create cannot express that write at all: write the single line through
     the same-directory temporary file and rename. **The two stops therefore promise different
     things, and both are honest:** the escape is closed by the write primitive, the revalidation
     keeps the **report**, and item 5's residue rule states what a link planted after it costs.
   - **Absent** → eligible: Step 7 poses its fence and creates the file only on an affirmative
     answer.
   - **A pure prose pointer** → eligible: Step 7 poses its fence, naming the exact line that would
     be replaced. The predicate, applied to the state item 5 observed: no
     `**Effective Flow project setup:**` marker and no legacy `**Firmo project setup:**` marker, no
     `@AGENTS.md` import already present, and the file's only non-blank, non-heading content is a
     single line referring to `AGENTS.md`. Anything else is content-bearing.
   - **A pointer whose marker already lives in `AGENTS.md`** → eligible: Step 7 poses its fence,
     naming the lines that would be replaced. The predicate, applied to the state item 5 observed:
     the file's non-blank, non-heading content is nothing but one `**Effective Flow project setup:**`
     or legacy `**Firmo project setup:**` marker line and at most one line referring to `AGENTS.md`,
     no `@AGENTS.md` import is already present, **and** item 5 wrote this run's marker into
     `AGENTS.md` rather than into this file. That last conjunct is the whole safety of the state and
     is never optional: it is what proves the marker survives the replacement, and the marker
     exclusions in the pointer predicate above exist only because a marker-bearing `CLAUDE.md` may
     otherwise hold the last copy. **The optional pointer line is not a courtesy either.** Item 5
     sets the marker non-destructively and leaves the remaining content untouched, so where it wrote
     the marker into a pure prose pointer the file it left behind carries **both** lines — and that
     two-line file, not a bare marker, is what a conversion that created `AGENTS.md` and then failed
     to replace `CLAUDE.md` leaves on disk. A predicate admitting only the marker line would miss the
     very state this one exists for, the leftover would read as content-bearing, and every later run
     would decline the conversion this workflow itself left unfinished. Recognizing both shapes is
     what makes the ordered pair of writes retryable rather than permanently half-done.
   - **Content-bearing, or already importing** → write nothing, report that state, and do not pose
     the fence at all. A `CLAUDE.md` that already imports `AGENTS.md` is the finished state.
   - **Report a half-completed conversion as half-completed.** The two writes are ordered and not
     atomic, so a failure or an interruption between them leaves a real state on disk. Where
     `AGENTS.md` was created and `CLAUDE.md` was not replaced, name both files, give the marker's
     home as that new `AGENTS.md`, say that a later run finishes the import through the
     marker-already-in-`AGENTS.md` state above — not the content-bearing one this rule now sits
     under — and never report the import as written.

#### Rewriting a legacy `prReview.*` merge-gate block in place

The merge-gate keys were formerly `prReview.*`, and three `delivery` keys were `worktree.*`. If Step 2
recorded these retired rows, rewrite them **in place** in this same confirmed Express, Guided, or
Targeted write.
From a table source, every carried-over retired row is written as its recorded original `line` with only the key cell replaced
by the successor key; the value cell, its escapes and its spacing stay byte for byte, never re-encoded from `raw` (a JSON source, `line: null`, encodes the value from `raw` in the table-encoding form, pipe escape included).

- **Carry ordinary non-login rows mechanically:** `prReview.completion` → `mergeGate.completion`;
  keep the identical trailing key and preserve the recorded value verbatim in its value cell, as stated above.
- **Apply `setup-retired-login-migration`.** Follow it for every retired login `.trigger` or
  `.check` row and all destination, removal, retention, deduplication, conflict, and shadow outcomes.
- **Carry the three retired `worktree.*` rows over the same way:** `worktree.baseBranch` →
  `delivery.baseBranch`, `worktree.branchPrefix` → `delivery.branchPrefix`, `worktree.completion` →
  `delivery.completion`, value cell as stated above, under the same removal and shadowed-key rules below.
  `worktree.enabled`, `worktree.setup` and `worktree.baseDir` are current keys and stay.
- **Remove only retired rows with a reachable destination established or shadowed.** Unmatched login rows are a retained explicit exception.
  A conflicting retired login row becomes removable only after the `Bot conflict` choice selects its destination value and the normal confirmation produces the confirmed write.
- **Report a shadowed key, do not merge it.** If a successor row and its retired row are both
  present with different values, keep the successor's value, name the discarded retired value
  explicitly, and never combine the two into one setting.
- **`delivery.prReview` is not part of this block.** It is a `delivery` key with an unrelated
  meaning, keeps its name, and is neither carried over nor removed.
- Show the whole rewrite — every carried-over row, every removed row, and every shadowed key — in
  the before/after list of item 2 and write it only after the same confirmation as any other change.
  Without that confirmation, leave the legacy rows exactly as they are.

This skill is the **only** writer of the configuration. Every other run that meets a retired row
stops or reports under the configuration building block's retired-key rule and points here; it
never resolves a value through that row and never rewrites the ADR itself.

#### Mode switches

- **Standard → hidden.** The hidden arm (`setup-hidden-mode`) is the whole switch: the local file is written and
  wins from the next read on. The tracked project setup ADR, its marker, and the `.gitignore` line
  are left exactly as they are and reported once as shadowed; removing them, and rewriting history
  an earlier standard setup already committed, is the user's decision.
- **Hidden → standard.** A `Standard` answer while the locator's step 0 finds a hidden local file
  runs the ordinary Steps 1 to 8. Seed the current values from the local file without its
  `visibility` row and without the forced rows, which fall back to their standard defaults unless
  the user sets them. In this run Step 2 item 2 and Step 6 items 3 and 4 resolve the project setup
  ADR through locator steps 1 to 4 only: the step-0 file is a read-only seed, never a write target,
  so the write creates or updates the tracked ADR. Only after the confirmed Step 6 write succeeded,
  ask the fence below.

```ask
when: the run switched from hidden to standard mode and the standard configuration write succeeded
header: Local config
question: Delete the local hidden configuration .effective-flow/project-setup.md now, so the tracked configuration takes effect?
options:
  - label: Delete
    description: Remove only that file; the info/exclude line stays and keeps ignoring runtime state
  - label: Keep
    description: Keep the file; hidden mode stays active because the locator's step 0 still wins
```

On `Delete`, apply "Runtime-state write safety" to that exact target and remove only that file. Keep
the `.effective-flow/` line in `info/exclude` in every case: it is harmless and still ignores
runtime state. Never move local plans or concepts, nor system-state files: list every file below
`.effective-flow/plan/`, `.effective-flow/concept/` and `.effective-flow/system/` by path so the
user can decide whether to move them into the tracked `plan.dir`, `concept.dir` and `system.dir`.

### Allowlist step (Claude Code only)

Runs after the Step 6 write in every mode but Targeted, and as the whole Allowlist mode. Offer the
step only when you judge from the running environment that this session runs in Claude Code.
Otherwise say in one sentence that the step is specific to Claude Code and write nothing.

```lazy-include
setup-allowlist
when: the allowlist step is offered: this session runs in Claude Code
```

### Step 7: Optional decisions

Runs after the allowlist step in every mode but Targeted and Allowlist, which never reach it; hidden
mode enters it for the rename choice only. It holds setup's two optional decisions, each answerable
on its own: the `CLAUDE.md` import that Step 6 item 7 classified, and the session-rename check.
These decisions are **not** part of the configuration: neither declares a key, belongs to a Step 5
block, or adds anything to the Step 6 write.

Both fences are deliberately **unconditional** rather than guided-path only — Targeted aside, which
never reaches this step, and for the `CLAUDE.md` fence hidden mode, which skips Step 6 item 7 as
stated at the top of Step 6 — for the reason `project-adr-convention` gives for its own: each
decides a write or a side effect rather than a presentation detail. Profile, Express, and Guided
all pose each eligible fence. There is no silent
default in any mode. Step 6 item 5's express behavior does not extend here: setup cannot work
without a marker host, while nothing requires a `CLAUDE.md` import.

**One interaction.** Pose every eligible fence below together: with both eligible, one
`AskUserQuestion` call with two questions on Claude Code and one request containing both questions
elsewhere; with exactly one eligible, that one alone; with none, this step is silent and setup goes
on to Step 8. Consecutive question calls with no analysis between them, on a host that caps
questions per call, still count as one interaction. The wait rule below, not the grouping alone, is
what prevents early completion.

**Wait for every posed choice.** Setup does not proceed to Step 8 while a posed choice is pending.
If the answers to every posed choice are not available within this turn, end the turn with the
pending choices listed in chat plus one line that the configuration is already written and the
summary follows the answers; resume this step on the user's next reply and apply its answers then.
On either host kind:

- a question about a posed choice is answered, and the pending choices are posed again unchanged;
- a reply that answers some choices and also carries an unrelated request keeps those answers; the
  request waits until the remaining choices are resolved and Step 8 is emitted;
- a reply that answers none of the pending choices and does not ask about them, or a declined or
  dismissed question call, resolves every still-pending choice to `No`. Then, in this order,
  perform the held approved actions as stated below, emit Step 8, naming those choices as not
  performed because the reply left them unanswered, and only afterwards handle that reply as a new
  request.

Step 8 is emitted only after every posed choice is `Yes` or `No`; `No` is the explicit skip.

**Cannot ask is not pending.** A run with no user able to reply in this session (non-interactive),
or one that cannot pose a question at all, is a cannot-ask run: it performs neither optional action
and goes straight to Step 8, which names each eligible choice it could not present. Only an
interactive run whose answers arrive later waits.

**Act once nothing is pending.** Hold every approved action until no posed choice is pending; then
perform the approved `CLAUDE.md` write first and the approved rename check second. `Yes` performs
exactly that choice's action, and `No` performs nothing for it. The `CLAUDE.md` write runs through
Step 6 item 7's guards in the order item 7 states them. A resumed step whose item 5 record
(including the exact `CLAUDE.md` bytes it left) or item 6 outcome is no longer available in the
conversation performs no `CLAUDE.md` write and never re-reads the file to reclassify it; Step 8 names that choice as not performed for this reason. The rename
choice is unaffected.

Hosts derive a session title from the first message, so a run is listed under a name that predates
its subject. Where the running harness has an established rename path, Effective Flow applies the
better title itself instead of suggesting it; where it has none, every run keeps printing a
suggestion the user applies by hand. T3 Code, the ChatGPT Desktop Codex tab, and Claude Code expose
their paths directly, so none needs anything installed or configured. T3 Code applies regardless of
whether its provider is Codex or Claude; plain Codex CLI remains suggestion-only. The rename check
explains the detected path and proves it once; it never opens, edits, or creates a file above the
repository root, and it never touches the user's harness configuration. Its one announced side
effect outside this repository is the verification probe's: with the user's go-ahead it renames the
current session once, because a rename nobody can see proves nothing.

```ask
when: the run is not in hidden mode, the `CLAUDE.md` state recorded by item 5 of Step 6 is absent or a pure prose pointer, including the marker-bearing pointer a half-completed conversion leaves behind, and item 6 did not report an incomplete migration
header: CLAUDE.md
question: Should setup add a one-line CLAUDE.md that imports AGENTS.md, so Claude Code loads this project's guidance in every session?
options:
  - label: Yes
    description: Write CLAUDE.md with the single line `@AGENTS.md`, replacing a pure prose pointer, or the pointer a half-completed conversion left behind, where one exists
  - label: No
    description: Write nothing; AGENTS.md stays the only convention file and Claude Code reads it only when asked
```

```ask
when: the configuration write completed, the mode is not Targeted or Allowlist, and the run may prepare the harness's session-rename capability
header: Rename path
question: Should setup check this harness's established session-rename path and prove it once?
options:
  - label: Yes
    description: Detect the harness, explain its established path, and prove it once by renaming this session
  - label: No
    description: Skip only this visible capability check; later runs keep following their host's path
```

For "No", note that setup skips only this visible check. On any identified host with an established
path, later eligible runs still attempt the native operation themselves and fall back independently
from each call's result, so skipping the probe withholds the proof rather than the capability. T3
Code may replace an existing title, including one chosen manually; do not claim a title-ownership
check that the host did not report.

```lazy-include
setup-rename-probe
when: Step 7 performs the approved rename check: the `Rename path` question was answered `Yes`, no posed choice is pending, and any approved `CLAUDE.md` write has run
```

### Step 8: Summary

Report to the user (a Targeted run reports only the summary items of `setup-targeted-change`, an
Allowlist run only those of `setup-allowlist`):

- the resolved visibility; in hidden mode, instead of the `.gitignore`, ADR, marker, convention, and
  `CLAUDE.md` bullets below: the absolute `info/exclude` path and whether its `.effective-flow/` line
  was added or already present, the verification result, the path of the local configuration, every
  forced value and every contradicting row it overrode, every tracked ADR, marker, or `.gitignore`
  line reported as shadowed or untouched, and that no tracked file was written
- for a mode switch: which direction, whether the local file was deleted or kept (and that a kept
  file leaves hidden mode active), that the `info/exclude` line stays, and every local plan and
  concept path left in place
- whether the `.gitignore` line `.effective-flow/` was added, a former two-line pattern (`.effective-flow/*` plus `!.effective-flow/config.json`) or an old `.firmo/`/`.sf-plugin/` line was migrated to it, or the target state was already established; in a linked worktree also the absolute `info/exclude` path, whether Step 1 item 4 added its `.effective-flow/` line or found it present or not needed, and the verification from `RUNTIME_STATE_ROOT`
- which mode was chosen (Profile, Express, Guided, or Targeted); for Profile, the selected topology, chat
  choice, profile-owned final values and detected provider/base, and for Guided whether advanced
  settings were adjusted; with Advanced `No`, Step 5's conflict-validation proposal as one hint
  line where it holds, and its `iterate.reviewFixValidation` proposal as a second one where that
  holds, each to accept through Advanced or a Targeted change; its `validation.candidateMode`
  proposal likewise as a third
- the central behavior values (`worktree.enabled` [default `true`], `delivery.completion`
  [default `merge`] including, if applicable, `delivery.baseBranch`/`delivery.returnBranch`,
  `delivery.prReview` [default `ask`],
  `language.project` and all explicit `language.*` overrides, `tracker.mode`, and, if applicable,
  each `tracker.labels.*` row, `tracker.remoteToolOverride` or `tracker.externalTool` plus `tracker.externalToolHint` and the
  verified `tracker.externalStartedState`) as well
  as `plan.dir`, `concept.dir` and `system.dir`, if set or changed from the default
- if set or changed from the default: the merge-gate values `mergeGate.completion`,
  `mergeGate.conflictResolution`, `mergeGate.conflictValidation`,
  `mergeGate.requireAllChecks`, `mergeGate.checkWaitMinutes`, `mergeGate.maxRounds`,
  `mergeGate.botWaitMinutes`, `mergeGate.bots` with the trigger text and, where set, the check
  context recorded per login, `mergeGate.botAccounts`, `mergeGate.noCiPolicy.bases` and
  `mergeGate.noCiPolicy.unattended`, `iterate.reviewFixValidation`, `validation.candidateMode` and `delivery.mergeMethod`. Name the gate keys separately from
  `delivery.prReview` so the two are not read as one setting
- whether two `mergeGate.bots` entries were collapsed into one reviewer: which login was kept, which
  redundant list member and rows were removed, and, for every key the two disagreed about, both
  recorded values and the one the user chose
- whether retired `prReview.*` or `worktree.*` rows were rewritten in place: which rows were carried
  over to `mergeGate.*` or `delivery.*`, that the old rows were removed, and every shadowed retired
  value that was discarded because its successor row already held a different one
- for `tracker.mode = external`: the external tool and hint verbatim, the observed state candidates,
  and the confirmed `tracker.externalStartedState` and `tracker.externalDoneState` stable values or
  `null`, plus the note that the connection is
  selected at run time from the hint and that a missing, ambiguous, or under-capable connection
  aborts the run instead of falling back to the forge — with the stated exception that the merge
  gate's offered post-merge transition never aborts a run: an unset or unverifiable
  `tracker.externalDoneState`, and a connection missing one or both phase-specific native lifecycle
  capabilities, each only make that offer unavailable and leave the issue open
- whether `plan.markerLanguage` or a consistent existing plan corpus was proposed/migrated to
  `language.workflow`, including the visible semantic change and whether the legacy row was removed
- for a previously existing config: which keys were changed from the old state (before/after)
- for a first installation: the classification and the summary line of `setup-new-project`
- the path of the written project setup ADR and the location of the set `**Effective Flow project setup:**` marker (`AGENTS.md`/`CLAUDE.md`)
- the ADR naming convention applied to that path and its source — the declaring file path, the
  observed evidence, or the Effective Flow default, per the resolution tier carried forward from
  Step 2 item 3, since only the declared tier has a single establishing file path; plus, where
  applicable, unanimous observed evidence that contradicted the declaration, an existing ADR path
  left unrenamed on the convention axis, a widened zero-pad, a width divergence between sources
  that agreed on the classification axis, an ambiguity fence that could not be posed — reported
  from the flag carried in `<adr-convention>`, together with every speaking source and its outcome
  and the tier that then decided — or inconclusive evidence that made the Effective Flow default
  apply. Name file paths and classified outcomes only, never verbatim prose from a declaring source
- for Step 7, for both of its choices: each eligible choice a cannot-ask run could not present,
  and each choice an abandoning reply resolved to `No`, named as not performed because the reply
  left it unanswered; the rename-check and `CLAUDE.md` bullets below defer to this one for those
  outcomes
- for the rename check of Step 7: the detected host, which path it followed, that its native path
  was explained rather than installed, whether the verification ran and with which concrete result,
  and — on ChatGPT Desktop — whether stale-hook removal guidance was relevant. For T3 Code, only
  after an actual invocation state that the operation targeted this calling thread and omitted
  `threadId` and `environmentId`; if declined or unavailable before invocation, report that no call
  occurred. Explain that a call could replace an existing title, including one chosen manually.
  State that no file above the repository root and no configuration key was changed by the check
- for the allowlist step: the summary items of `setup-allowlist`, or the one sentence that the
  step is specific to Claude Code
- for the `CLAUDE.md` import (Step 6 item 7, Step 7): which `CLAUDE.md` state item 5 recorded and what followed from it — the file
  created with the single line `@AGENTS.md`, a pure prose pointer replaced by it with the replaced
  line named, the pointer left by an earlier half-completed conversion replaced by it with the
  marker line named alongside it, nothing written because the file is content-bearing or already imports `AGENTS.md`,
  or nothing written because a symlink at that path was a hard stop — recorded by item 5 or found by
  the revalidation immediately before the write — because the file no longer matched the bytes item
  5 left, because the minimal `AGENTS.md` could not be
  created exclusively, because item 6 reported an incomplete migration and the item was skipped
  before its own checks, because item 5's record or item 6's outcome was no longer available when
  Step 7 resumed, or because the user declined (a choice not presented or abandoned is reported by
  the Step 7 bullet above). Where item 5 found a symlink at that path and therefore wrote
  the marker into a minimal `AGENTS.md` rather than through the link, report that too. Where the marker had gone into `CLAUDE.md` and item 7
  therefore created the minimal `AGENTS.md` first, report both writes and give the marker's final
  location as that new `AGENTS.md`, so this bullet never contradicts the marker location reported
  above. Where that first write succeeded and the replacement did not, report the conversion as
  half-completed rather than as written: name both files and say that a later run finishes it.
  State that this step added no configuration key
- in the migration case: identify the exact `<source-handle>` selected by the locator and whether
  both runtime-directory and config migration completed. For a completed migration, report
  whether `<source-path>` was **removed
  staged** via `git rm --cached` (content left on disk) or was already untracked. For an incomplete
  migration, report the failed step and rollback outcome and do not call the source migrated.
  Never name the unselected fallback as processed. State that no commit was created and that the
  user handles any cleanup themselves

Then emit the next-step block per `next-steps` as the last element of the report, but only when this
run left staged changes behind — which happens solely in the `git rm --cached` migration case. A run
with nothing staged matches no row; the retrospective slot of `next-steps` still applies.

## Rules

- In hidden mode, change only the `.effective-flow/` line in the Git common directory's
  `info/exclude` (plus the allowlist step's `.claude/settings.local.json` line there, after its
  explicit confirmation) and the local `.effective-flow/project-setup.md` (and, on a hidden → standard switch,
  delete that file only after its fence). Never write or edit `.gitignore`, a tracked ADR,
  `AGENTS.md`, or `CLAUDE.md` in hidden mode, and never write `visibility | hidden` into a tracked
  file.
- Change only `.gitignore` (the `.effective-flow/` line or its migration), the `.effective-flow/`
  line in the Git common directory's `info/exclude` that Step 1 item 4 adds, the project setup ADR,
  the `**Effective Flow project setup:**` marker in `AGENTS.md`/`CLAUDE.md`, the `CLAUDE.md` that
  Step 7 writes under Step 6 item 7's guards to hold the `@AGENTS.md` import, and—only when the
  locator selected a transitional config—the runtime targets written by the shared
  runtime-directory migration, plus `.claude/settings.local.json` and its ignore line, each written
  only by the allowlist step after its own explicit confirmation; no further setup steps like deployment or
  Git hooks.
- The rename check of Step 7 writes no file, edits no harness configuration, and adds no
  configuration key. Each identified host calls its own native title operation directly — T3 Code
  uses the host's `t3_thread_update` operation (via its `t3-code` MCP server) with `action: rename`
  and no `threadId` or `environmentId`, the Desktop path its current-task operation, and Claude Code
  its session-title operation with the sentinel `"self"`. None creates a runtime target or invokes a
  write-safety guard. Each probe renames the current session once, with the user's go-ahead and its
  own fixed probe title; report only the actual host result.
- Never overwrite existing config values and unknown keys without asking.
- A Targeted run writes only what `setup-targeted-change` allows.
- Profile mode asks `Chat` and then `Profile` before every conditional setup prompt. Local and forge
  profiles ask no further substantive configuration questions; only External + forge may ask for
  its missing integration details. Safety, consent, invalid-source and write-confirmation questions
  remain conditional and do not count as profile-configuration questions.
- The profile name is run state, never configuration. A profile-dependent ADR, marker or migration
  write happens only through the common confirmed Step 6 path; Step 1 keeps its independent
  `.gitignore` repair lifecycle.
- On an abort during the questions, leave no half-written ADR; write only once at the end.
- Do not start project validation; linting, tests, and build checks are the job of other skills such as `{{AGENT:code-validator}}`.
- Do not create commits. Untracking an old `config.json` only stages an index change (`git rm --cached`) without committing; Step 8's next-step block names who commits it.
- Do not process or store any secrets; the configuration contains only behavior defaults.
