# Tool reference: Setup & info

This group covers project setup, explicit cleanup of migration remnants and finished worktrees,
and version information.

## `/effective-flow setup`

**Purpose:** Prepares a target project for Effective Flow. It makes `.effective-flow/` a fully
gitignored runtime directory, creates or updates the living project-setup ADR, and writes the
canonical `**Effective Flow project setup:** <path>` marker in `AGENTS.md` or another existing
convention file. The standard wizard applies one of three common workflow profiles after asking
only for the chat language and the profile. **Express** and **Guided** remain available as explicit
modes. **Hidden mode** instead keeps the whole configuration local and untracked; see
[Hidden mode](#hidden-mode). Once a configuration exists, **Targeted** mode takes a free-text
request and changes only the settings it names, or answers questions about them; see
[Targeted changes and questions](#targeted-changes-and-questions). **Status** is a read-only
diagnosis of an existing or missing setup; see [Status](#status).

**When to use:** On the first use of Effective Flow in a project, or later, to switch its common
planning/tracking and delivery topology. To change or check one or a few settings of an existing
configuration, describe the change in free text. Use Guided when you want to walk through the
individual settings with explanations (project and surface languages, worktree, completion action,
tracker details, advanced review/apply-review values, skill discovery, or the
`build`/`refactor`/`fix` Fast pilot), and Express when you intentionally want the safe base without an interview. Use
`status` to check whether the setup is healthy without changing anything. Any mode
except Targeted, Status and Allowlist ends with the optional `CLAUDE.md` and session-rename
questions described below, asked together.

**Typical call:** `/effective-flow setup`

The accepted invocations are:

```text
/effective-flow setup
/effective-flow setup profile
/effective-flow setup express
/effective-flow setup guided
/effective-flow setup hidden
/effective-flow setup status
/effective-flow setup allowlist
/effective-flow setup <free text>
```

The first two forms enter Profile mode. `hidden` enters Express with the visibility already set to
hidden. `status` runs the read-only [Status](#status) diagnosis. `allowlist` runs only the [allow-rule step](#allow-rules-claude-code). Surrounding whitespace and letter case do not matter for these keywords. Any other argument
is a free-text request for [Targeted mode](#targeted-changes-and-questions), even one that starts
with a keyword: `/effective-flow setup guided tracker github` is a targeted request, not Guided, and
`/effective-flow setup status of the tracker` is a targeted question, not Status.
With an existing configuration, a request in which setup recognizes no configuration setting, such
as the typo `exprss`, lists the accepted forms and stops before changing `.gitignore`,
configuration, convention files, or runtime state. Without a configuration, the
[precondition stop](#targeted-changes-and-questions) applies first.

**Input/output:** Profile mode first asks **Chat**, then **Profile**. Local and forge profiles need
no further configuration answers; the external profile additionally asks only for the external
tool, exact connection context, and lifecycle states needed for a valid integration. Conditional
write confirmations, safety decisions, and the grouped optional `CLAUDE.md` and session-rename
questions can still follow. The output is the normalized `.gitignore`, the project-setup ADR (by default
`docs/adr/effective-flow-project-setup.md`), and its convention-file marker. When configuration
already exists, the wizard shows current values and changes them only after explicit
confirmation. Unknown ADR rows are preserved.

### Profile mode

Profile mode asks its two common questions before any conditional `.gitignore`, configuration
source, ADR-convention, or topology question:

1. **Chat** — mirror the language you write in, use English, or use German. The answer immediately
   controls the Profile question and the rest of this setup run. Mirror removes an existing
   `language.chat` row in the confirmed write; English and German persist `en` or `de`.
2. **Profile** — choose one of the following topologies. Each option shows a
   [fit score](glossary.md#fit-score) (`n/10 – <reason>`). The scores rest on a read-only
   classification of the checkout: no Git repository (every reason then says that setup will stop
   at the preflight), none (no `origin` remote), GitHub, Gitea, or other, and unknown if the
   lookup fails. The classification fetches nothing and changes nothing; the later topology
   preflight still decides whether the chosen profile can proceed.

| Profile                               | Issue-backed planning and tracking | Development and completion                                                                |
| ------------------------------------- | ---------------------------------- | ----------------------------------------------------------------------------------------- |
| Fully local                           | Local Markdown artifacts           | Local branch, local merge, and no GitHub or Gitea issue or pull-request operations        |
| Forge issues and development          | GitHub or Gitea issues             | Pull request on the verified `origin`, using the repository-derived default branch        |
| External issues and forge development | External project-management tool   | Pull request on the verified GitHub or Gitea `origin` and repository-derived default base |

The selected profile is a transient overlay, not a saved preset: no `setup.profile` or equivalent
row is written. Every profile owns `tracker.mode`, `delivery.completion`, and the base required
by its topology, plus `tracker.remoteToolOverride` when the forge can be classified. The external
profile additionally owns its verified tool, context hint, started state, and optional done state.
Unrelated and unknown rows remain unchanged, while these profile-owned values intentionally replace
conflicting values after the user confirms the complete before/after preview. Dormant provider or
external-tracker values stay in the ADR when their mode is inactive.

The fully local profile uses the current named local branch as its base and keeps work local even
when an `origin` exists; with `delivery.completion: merge` and that local base,
[`deliver`](./tools-deliver.md#local-merge-completion) merges locally without a forge. It does so
only from the checkout that has the base checked out, or when no checkout has it. The two forge-backed profiles require an identifiable GitHub or Gitea
`origin` and a repository-derived base; setup never guesses a provider or silently falls back to a
local topology. If that preflight is ambiguous, use `/effective-flow setup guided` to make the
necessary provider or base choice explicitly.

The external profile builds on verified forge delivery and sets `tracker.mode: external`. It
preselects recorded external values only after revalidating them, and asks for missing or changed
tool, connection context, writable non-terminal started state, and optional writable terminal done
state. The connection must come from a configured MCP integration or authenticated CLI; setup does
not infer one from a familiar tool name. When several contexts are possible, the proposed
non-secret `tracker.externalToolHint` includes enough stable workspace, team, or project identity
to select the same context again. Setup shows the provider, base, context, state evidence, and exact
hint before confirmation, then repeats discovery before writing. Missing capability, unanswered
ambiguity, an invalid started state, or changed evidence stops the profile without writing its
configuration. Omitting a valid done state is allowed, but leaves post-merge completion
unavailable and is disclosed in the preview.

Profiles route **issue-backed** work. A natural-language `/effective-flow plan "…"` request without
an issue reference still creates a local plan file under `plan.dir`; choosing a forge or external
profile does not turn every planning request into a remote issue.

### Explicit Express and Guided modes

`/effective-flow setup express` enters the existing safe-base-plus-existing-values path directly.
`/effective-flow setup guided` enters the existing per-setting interview and its optional Advanced
settings directly. Neither invocation asks for a profile first. Guided scores its Worktree,
Completion, and Tracker questions like the Profile question, while "Ask at run time" stays
unscored; a value already recorded in your configuration is named in the question's explanation
instead of being marked on an option.

### Targeted changes and questions

`/effective-flow setup <free text>` changes individual settings of an existing configuration, or
answers questions about it, without walking through Profile, Express, or Guided again. Write the
request in any language; setup maps it to configuration keys from
[Configuration](configuration.md). For example:

```text
/effective-flow setup switch the review profile to fast
/effective-flow setup reset language.chat
/effective-flow setup which tracker is configured?
/effective-flow setup add coderabbitai as a merge-gate bot
/effective-flow setup enable the Fast pilot and start the baseline
```

- **A change** proposes the value you named, here `fast` for `review.profile`, and shows the
  current value as "currently recorded". A request without a value ("let me choose the merge
  method") asks that key's question with the current value pre-selected.
- **A reset** removes the row so the default applies. For `language.chat` that means mirroring the
  language you write in.
- **A question** is answered with the current value and the configuration path it comes from, or
  "not set" with the default. It writes nothing and asks for no confirmation. A request that mixes
  questions and changes answers first, then shows the changes.
- **Adding a merge-gate reviewer** also asks for its trigger comment and its exact `.check`
  context, where "not set" is a valid answer. A placeholder you paste unchanged, such as
  `<exact check context>`, is never written; setup asks for the real value instead. Removing a
  reviewer also removes its trigger and `.check` rows in the same preview.
- **The Fast pilot** (`executionProfiles.fast.enabled`) takes the same route:
  `/effective-flow setup enable the Fast pilot and start the baseline` asks the block 10 question
  (see [Fast pilot block](#fast-pilot-block)) with **Enable** pre-selected, then offers the one
  confirmed baseline action that fits the stored pilot state. A bare "fast" is ambiguous, so setup
  asks whether you mean the Fast pilot or `review.profile`; "Fast pilot", "start the baseline" or
  "review profile fast" need no such question. A request to stop the pilot gets one question:
  **Disable**, or leave it unchanged. "Is the pilot running?" is a read-only pilot state question
  that reports the generation state, any busy cause, and the qualification, and offers no action. The
  Baseline ask always needs its own confirmation: your request never confirms it, a disabled or
  unset pilot is asked first (a recorded `false` is named as your earlier decision to disable), and
  a run that cannot ask starts nothing. Guided → **Advanced settings** → **Block 10** remains an
  alternative.
- **Switching the tracker** to `external` also asks for each missing or invalid external detail:
  tool, connection hint, started state, and done state. Switching to `remote` asks for the provider
  override only when the host is ambiguous.

For each setting the request touches, setup asks only that setting's own question from Guided,
never a whole block: a `mergeGate.maxRounds` change asks `maxRounds` alone. An ambiguous request
gets one focused question: "prReview off" may mean `delivery.prReview` or the merge gate. An
invalid value is asked again rather than replaced by the default. Setup then shows one before/after
list of every change and asks for one confirmation. That list also contains what every setup write
includes: rewriting retired `prReview.*` and `worktree.*` rows, and merging two spellings of one
merge-gate reviewer. Declining leaves every row unchanged. Just before writing, setup reads the
configuration again. It shows the preview again if a value it is about to change differs from the
preview or the needed rewrites changed. It stops without writing if the configuration source
changed or the legacy-slug, dead-marker, or marker-divergence finding below now applies. A request
whose requested rows already match what is recorded, whose changes are all refused or redirected,
or that only asks questions writes nothing, not even those rewrites, and asks for no confirmation.
A run that cannot ask answers the questions, reports the changes it would have made, and writes
nothing. A changed `language.chat` takes effect from the next run.

**Precondition.** Targeted mode needs a configuration: a project-setup ADR or the hidden local
file. It stops without changing anything, says what it found, and points to `/effective-flow setup`
or `/effective-flow setup express` when there is no configuration or only a legacy JSON one, when
the configuration source is invalid, when the ADR still uses the legacy slug or the
convention-file marker is dead or diverges from the ADR, or when the runtime-state directory cannot
be verified. When several files could be the project-setup ADR, it names every path and stops; you
resolve the duplicates by hand before setup can continue. A legacy `**Firmo project setup:**`
marker is only reported; `/effective-flow setup express` switches its spelling.

**What it skips.** Targeted mode asks no Visibility question and keeps the visibility it finds. It
does not touch `.gitignore` or `info/exclude`, sets or repairs no marker, migrates no legacy JSON
configuration, makes no `CLAUDE.md` import offer, and runs no session-rename check. It writes in
place at the existing ADR or hidden local file and changes only the rows the request names, plus the
rewrites listed above. Its report names the mode `Targeted`, the interpreted changes, the rows
written or why nothing was written, the configuration path, and each redirected request. It
suggests no next step, because it stages nothing.

**Redirects.** Some requests stay with the full setup. Setup lists them in the preview with the
route to take and still offers the remaining changes:

- **Visibility:** to hide, run `/effective-flow setup hidden`; to unhide, run
  `/effective-flow setup` or `/effective-flow setup guided` and answer `Standard`.
- **Pilot generation actions beyond start and resume** (`begin-review`, `discard-generation`):
  run the pilot helper directly, with the pilot disabled, as the
  [Fast pilot block](#fast-pilot-block) names it. Measurement edits and model or provider names
  have no route, because the helper owns measurement and no model or provider is ever configured.
- **First-time steps** (`.gitignore`, marker, legacy JSON migration, and the grouped optional
  `CLAUDE.md` import and session-rename questions): run `/effective-flow setup`.
- **In hidden mode**, every `tracker.*` key, the other
  [forced rows](configuration.md#hidden-mode), and a `delivery.branchPrefix` containing
  `effective-flow` are refused; answering `Standard` in `/effective-flow setup` leaves hidden mode.
- **Unknown keys** are not written. Existing unknown rows stay as they are.

### Status

`/effective-flow setup status` diagnoses the setup of the current checkout and changes nothing. It
asks no question, writes no file, changes neither Git state nor `.effective-flow/`, and offers no inline
fix; a non-interactive run produces the same report. The report has eight sections:

- **Configuration:** where the configuration comes from (the project-setup ADR or the hidden local
  file) and its visibility, or that the project is not set up yet; every problem the configuration
  resolver reports, such as a dead or diverging marker, a legacy ADR name, or an invalid or
  ambiguous value; and every retired row, with the tools that would stop on it and those that would
  only report it. When the runtime-state directory cannot be verified, that is the configuration
  finding, and the other sections still appear.
- **Ignore state:** whether `.effective-flow/` is ignored the way the visibility requires — through
  `.gitignore` with nothing tracked below it in standard mode, through `info/exclude` in the Git
  common directory without an outranking `.gitignore` rule in hidden mode. Run from a linked
  worktree in standard mode, it also requires the main checkout to ignore `.effective-flow/` and
  otherwise reports `runtime-root-not-ignored`, which setup fixes. Outside a Git repository this
  section is not applicable.
- **Domain owners:** the central `effective-*` skills that Effective Flow tools delegate their domain
  craft to, when one of them is missing from your agent's skill list or disabled through the
  `skills` configuration. Each line names one skill and its cause and lists the affected tools,
  each of which then runs its minimal fallback. Availability is judged from the skill list of the
  current agent session: a skill missing from it is reported as not installed, whatever the
  configuration says, and the closing count includes only skills that are both installed and
  enabled.
- **Version:** the installed Effective Flow version compared with the latest published release:
  `current`, `outdated`, `ahead`, or `could not check`. The comparison makes one anonymous `GET`
  request to the public GitHub releases endpoint of the Effective Flow repository and sends no
  repository, branch, or configuration data; the report names the request. When the lookup fails,
  for example offline or rate-limited, the section says `could not check` and the report is still
  complete.
- **Allow rules:** in Claude Code, whether the [allow rules](#allow-rules-claude-code) for the
  runtime-state helper are `absent`, `current` or `stale`, with the missing and stale rules; in
  another harness, or when the state cannot be read, that it does not apply or could not be checked.
- **Conflict validation:** whether setup would propose `mergeGate.conflictValidation: quick`. When
  the key is `full` or unset, the remote is GitHub and the local `origin/<delivery.baseBranch>`
  (read without fetching) carries a detected CI test job, the section shows the proposal with its
  evidence: workflow file, job and test command, that what the local run checks beyond the job is
  not derivable statically (status reads no repository instructions; a Guided or Targeted run
  lists those checks where the instructions and CI make them derivable), and the required-check
  condition under `mergeGate.requireAllChecks: false`. Otherwise it shows
  one line with the state and the reason, such as `quick` already configured or no CI test job
  detected. It is an offer, never a problem, so it adds nothing to the recommendation below;
  accepting it is the Targeted request `/effective-flow setup set mergeGate.conflictValidation to quick`.
- **Review-fix validation:** the same offer for `iterate.reviewFixValidation: quick`, decided from the
  same CI detection and shown in the same form, with the extra condition that the detected jobs must be
  required checks of the base branch. Accepting it is the Targeted request
  `/effective-flow setup set iterate.reviewFixValidation to quick`.
- **Candidate validation:** the same offer for
  [`validation.candidateMode: quick`](configuration.md#candidate-validation-validationcandidatemode).
  It is decided from its own CI detection, which also accepts sharded CI and needs a test job that
  runs when a pull request is opened, and is made only while
  `delivery.completion` is `pr`. The offer names the pull-request and required-check conditions and
  the trade-off. Accepting it is the Targeted request
  `/effective-flow setup set validation.candidateMode to quick`.

Every problem comes with the setup form that would fix it, such as `/effective-flow setup` or
`/effective-flow setup hidden`, or with the manual step when setup cannot fix it; a missing domain
owner comes with its install step, a disabled one with the targeted request that re-enables it.
Status runs none of them. When at least one problem can be fixed by setup, the report ends with a
recommendation with one line per setup form the problems need, at most two, in the order
`/effective-flow setup`, `/effective-flow setup hidden`, then the first targeted request, then
`/effective-flow setup allowlist`; further requests or forms follow the same way, and plain
`/effective-flow setup` appears only when that form itself is needed. A deliberate `skills`
exclusion or a missing skill never triggers that recommendation; without a setup-fixable problem
the report suggests no next step.

### Allow rules (Claude Code)

In Claude Code, setup can write one allow rule for each non-destructive or bounded helper operation, so the helpers run without a permission prompt: one
for each non-destructive operation of the runtime-state helper (`lock acquire`, `lock release`,
`lock inspect`, `memory reserve`, `memory set-marker`, `memory migrate-directory`, `commit create`,
`review open-report`, `review write-report`, `worktree record-init`, `worktree transition`,
`worktree inspect`, `worktree resume-check`, `worktree path-resolve`, `worktree path-prepare`,
`worktree reuse-facts`, `cleanup plan`, `ledger init`, `ledger append`,
`ledger reconcile`, `presence register`, `presence refresh`, `presence list`, `presence release`,
`planning-claim key`, `planning-claim acquire`, `planning-claim release`, `planning-claim list`,
`command-run eligibility`, `command-run register`, `command-run attach`, `command-run complete`,
`command-run release`, `command-run show`, `command-run list`, `pr-wake list`, `pr-watch qualification`),
one each for `config-resolve` (`resolve`, `no-ci-policy`, `conflict-validation`, `review-fix-validation` and `candidate-validation`), one for each of the remote tracker's read-only operations:
its forge reads, its pure local computations and `thread-ledger-lookup` (`pr-acceptance-sources` also
writes its private review snapshot, two no-clobber files below `.effective-flow/`, never the forge; `pr-wake-wait` writes one digest-only wake result below `.effective-flow/pr-wake/`, which `pr-wake-result` removes once it matched its wait), and one each for
`conflict-validation` (`ci-detect`, `ci-integrity`, `ci-evidence-match` and `quick-marker-scan`), which only read, one for the router's `tool-name-suggest.mjs suggest`, which only reads, one for `structure-gate.mjs preflight`, the read-only check every gated tool runs first, and one each for the read-only `overview.mjs` operations `collect`, `next-step` and `render-html`. `worktree resume-check`, `worktree path-resolve`, `worktree reuse-facts` and
`ledger reconcile` only read (`reuse-facts` also fetches the base ref and the upstream of the current branch);
`worktree path-prepare` only creates the missing parent directories of a new worktree path. `ledger init` writes the delivery ledger once during an active
`deliver` run, for that run's own record, and only within a size bound of 256 KiB; `ledger append`
adds one proven commit to it. `worktree transition` stays within its bounds: its release restores
only the changes it proved equal to that ledger. An earlier release's smaller set shows as stale,
and the preview lists the missing rules. The [developer guide's Configuration section](../developer-guide/configuration.md#claude-code-allow-rules) lists every rule family. Every mode except
Targeted and Status offers the step after the configuration write, and `/effective-flow setup allowlist` runs it
alone without an existing configuration. The rules go into the untracked
`.claude/settings.local.json` of the main checkout and are bound to the absolute path of this
installation. Setup shows a preview of the change and writes it only after your explicit
confirmation; if the file is not ignored, it asks whether to add it to `.gitignore` (in hidden
mode or in a linked worktree, to `info/exclude`, so the main checkout's `.gitignore` stays untouched)
and adds the line only after your yes. Destructive operations such as `lock break`, `worktree remove`, `cleanup apply`, `command-run prune`, `merge-gate prune-temporary` and `pr-wake prune` never get a rule. In all, the step writes 134 rules.

A `merge-gate` run deletes its own temporary files (wisdom file, repair checkpoint, handoff and round delegation files) through the `merge-gate delete-temporary` helper operation, on every host. Claude Code gets an allow rule for it. An installation on Claude Code that was set up earlier lacks this rule: run `/effective-flow setup allowlist` once so that these deletions no longer prompt. Without the rule, Claude Code asks for each call.

The `commit create` rule lets `iterate` commit an item, running the repository's own hooks, without a
prompt. It commits only the item's listed paths. When the head is a fork or the hook configuration
changed against the base, the helper refuses (`HOOKS_UNTRUSTED`) and `iterate` commits that item
through a normal command that prompts you.

Never accept Claude Code's "don't ask again" suggestion for a helper call: it widens the rule to
`node <helper> *` or `node *`, which also approves `lock break` or any other script. Whether Claude
Code applies the rules in a session started inside a linked worktree is unverified. In Codex and
other harnesses the step writes nothing.

### Visibility question

Every mode except Targeted, Status and Allowlist asks **Visibility** before it touches `.gitignore` or any
configuration: Profile after Chat and Profile, Express and Guided as their first question.
`/effective-flow setup hidden` skips the question. `Standard` is the tracked ADR, marker, and `.gitignore` setup described on this
page. `Hidden` switches the run to [hidden mode](#hidden-mode). The question pre-selects `Hidden`
when a hidden local configuration already exists, and `Standard` otherwise. A run that cannot ask
keeps the pre-selected value and reports it.

### New project or existing product

On a first installation – no project-setup ADR, hidden configuration or legacy JSON configuration
exists yet – setup classifies the repository read-only before it asks its configuration questions:

- **Eligible:** no tracked file beyond a bootstrap set (readme, licence, ignore and editor files,
  agent instructions, concepts, the setup ADR) and no Effective Flow structure. Setup asks once
  whether this is a **New project** or an **Existing product**.
- **Established:** tracked product files or existing plans or system state. Setup asks no
  classification question, collects the delivery settings and hands them with the visibility to
  [`flow-upgrade`](flow-upgrade.md), without writing a configuration.
- **Ambiguous:** for example only untracked product files, or tracked files that are neither
  bootstrap nor clearly product, such as a `CONTRIBUTING.md` or a `.github/` folder. Setup names
  the evidence and asks **Existing product** or **Stop to review**; it never offers New project
  here.

Only **New project** adds the two rows `structure.version | 2` and
`structure.initialization | greenfield` to the configuration (in hidden mode to the hidden
configuration); they appear in the before/after list. The summary then points to
`/effective-flow concept` and, once the concept is elaborated and approved, to
`/effective-flow foundation <concept file>`. A run that cannot ask never writes the rows, and a
repository that already has a configuration is never classified. After a wrong "Existing product"
answer or an unattended setup, running setup again is enough as long as `flow-upgrade` has not
delivered anything, because this path writes no configuration. Details:
[Structure initialization](../developer-guide/configuration.md#structure-initialization-structureinitialization).

### Hidden mode

Hidden mode is for a repository whose team has not adopted Effective Flow. The configuration,
plans, and concepts stay local under `.effective-flow/`, the tracker is pinned to `local`, no review
findings are posted on pull requests, delivery branches carry a neutral prefix, and no tracked file
names Effective Flow. [Configuration](configuration.md#hidden-mode) lists the forced values.

A hidden setup run:

1. Resolves the Git common directory with `git rev-parse --git-common-dir`. A directory that is not
   a Git repository cannot be hidden, and setup stops there.
2. Stops if `git ls-files -- .effective-flow/` lists anything, because `info/exclude` cannot hide a
   tracked file. Untracking those paths is your decision.
3. Appends the single line `.effective-flow/` to `<common-dir>/info/exclude` unless it is already
   there, creating the file if needed. A symlinked `info/` or `exclude`, or an `exclude` that is not
   a regular file, stops the run before anything is written. Existing lines are never rewritten, and
   a second run adds nothing.
4. Verifies the entry with `git check-ignore`. A tracked `.gitignore` negation that outranks it is
   reported and stops the run; setup does not edit `.gitignore`.
5. Writes the configuration to `.effective-flow/project-setup.md` in the main checkout, using the
   ADR envelope and table encoding plus the row `visibility | hidden`.

It never writes or edits `.gitignore`, a tracked ADR, `AGENTS.md`, or `CLAUDE.md`, and it skips the
ADR-convention resolution, the marker, the legacy JSON migration, and the `CLAUDE.md` offer. It asks
no question whose key is forced, such as the plan, concept and system-state directories, PR review, or tracker. A
`delivery.branchPrefix` containing `effective-flow` is rejected. Among the profiles, Fully local is
unchanged and Forge issues and development keeps its pull-request delivery while issue tracking
stays local. External issues and forge development is incompatible with hidden mode, so setup stops
and names the other two. The report lists the `info/exclude` path, the local configuration path,
every forced value and overridden row, and every tracked ADR, marker, or `.gitignore` line it left
untouched.

**Switching modes.** Standard to hidden: the hidden run writes the local file, which wins from the
next read on. The tracked ADR, its marker, and the `.gitignore` line stay exactly as they are and
are reported as shadowed; removing them, or rewriting history that already contains them, is up to
you. Hidden to standard: answer `Standard` while the local file exists. Setup runs the normal
standard path, seeded from the local values without `visibility` and the forced rows. After the
tracked write succeeds, it asks whether to delete `.effective-flow/project-setup.md`. Keeping the
file keeps hidden mode active. The `info/exclude` line stays in either case, because it still
ignores runtime state. Local plans, concepts and system-state files are never moved; setup lists
their paths so you can move them into the tracked `plan.dir`, `concept.dir` and `system.dir`
yourself.

Setup follows an ADR file-naming convention your project has already decided on instead of
imposing its own. Before writing, it looks for a naming rule stated in `AGENTS.md`, `CLAUDE.md`,
or a decision register — `DECISIONS.md` at the repository root or at `docs/DECISIONS.md`, or a
`README.md`/`index.md` directly inside your ADR directory. A rule stated there wins. If nothing
states one, setup looks at how the ADR files directly inside that directory are already named and
uses that only when they all agree; an empty directory says nothing either way. Only if neither
answers does the Effective Flow slug default apply. A project that requires a numeric prefix
therefore gets `docs/adr/0002-effective-flow-project-setup.md`, and the completion report names
the applied convention and the file that established it.

If two or more sources state conventions that do not all agree, setup asks which one to use and
writes nothing until you answer. Answering "Inconclusive" sets all of those declarations aside and
falls back to how your ADR directory is already named, and then to the Effective Flow default. If
the question cannot be put to you at all — you skip it, or the run is not interactive — setup takes
that same "Inconclusive" route rather than jumping to its own default, so a uniformly numbered
directory does not receive a numberless file behind your back. It reports that it could not ask,
naming every source that spoke and what each one said.

Two sources can also agree that ADRs carry a number while stating different widths — `NNN-` in one,
`NNNNN-` in the other. That is not a disagreement about the convention, so setup does not ask; it
falls back to the width your existing files already use, then to four digits, and reports the
divergence.

If your project already has a project-setup ADR, setup updates that file where it lies. It is
never renamed to match the convention and never copied to a second, convention-shaped path; a
divergence between the existing path and the resolved convention is reported once. That also
applies to an ADR setup only finds on its final check just before writing. A symlink at
the intended target path stops the write instead: setup reports the path rather than writing
through it, whether the target is an existing ADR or a new one.

Setup never writes over a file that is already sitting at the name it resolved. If the convention
carries numbers it takes the next one and tries again, and stops on a second clash; with a numberless
convention there is no second name, so it stops and reports the path. This is what protects a
project-setup ADR whose configuration table was deleted or never finished — setup cannot read it as
configuration, but it will not overwrite it either. And if several files in your ADR directory could
each be the project-setup ADR, setup treats that as a question for you rather than as an empty
project: it lists them and asks which one to update, instead of adding one more.

Express writes no `mergeGate.*` row and no `delivery.mergeMethod` row: a missing line means the
merge gate's own default, so an unconfigured project gets `completion: ask`, every check required
green, no automatic reviewer expected — and `conflictResolution: auto`, which authorizes a gate run
to resolve a conflict between an open pull request's head branch and its base and to push the
resulting merge commit. That last one is the only one of those defaults that leads a run to write,
and it is what changes behavior for a project upgrading from an earlier generation; see
[Block `mergeGate`](configuration.md#block-mergegate).

Express stores `language.project: en` and lets every absent artifact-surface override inherit it.
Guided asks for the project language first, then offers independent `de`/`en` overrides for source
prose, user documentation, technical documentation, local workflow artifacts, Forge prose,
Git/release prose, and — as the seventh — the interactive language Effective Flow speaks to you in.
Choosing “inherit project language” removes or omits an artifact-surface override and appears in
the before/after confirmation. The chat override differs: its first option is “Mirror the user's
language (default)”, because an absent `language.chat` row mirrors whatever language you write in
rather than inheriting the project language. Profile mode asks that chat question first and binds
the selected language for the remainder of setup; Express adds no row for it but keeps one you
already set. A new ADR uses the
technical-documentation language; setup preserves the language of an existing ADR during ordinary
updates.

**Interplay:** `setup` owns configuration writes and migration. Other tools only resolve and read
the ADR; if they find only a legacy JSON config, they may use it transitionally for that run and
point to `setup`. During migration, setup converts the legacy values to the flat Markdown table,
sets the marker, normalizes `.gitignore` to `.effective-flow/`, and untracks an old tracked config
without deleting its on-disk content. A legacy `plan.markerLanguage` remains a read fallback for
one compatibility generation when neither a valid workflow nor project language exists. Whenever
`language.workflow` is absent, setup may show that the old marker-only choice becomes the language
of the complete workflow artifact, propose the new key, and remove the old row only after
confirmation; an existing new key always wins. Setup is also the repair path for retired rows:
it rewrites `prReview.*` rows as `mergeGate.*` (see
[Configuration](configuration.md#block-mergegate)) and `worktree.baseBranch`,
`worktree.branchPrefix`, and `worktree.completion` as their `delivery.*` successors (see
[Configuration](configuration.md#block-delivery)), in place and after the same confirmation. Another
tool stops or reports on such a row only if it resolves that row's successor key; any other tool
ignores it. The values set here
(`language.*`, `review.*`, `applyReview.*`, `plan.*`, `delivery.*`, `worktree.*`, `tracker.*`,
`skills.*`, `executionProfiles.*`) drive the other tools; the complete schema is in [Configuration](configuration.md).

### Optional questions

After the configuration write and the allow-rule step, setup asks its optional questions — the
`CLAUDE.md` import and the session-rename check, both described below — together in one
interaction, each answerable on its own; a question that does not apply is left out. Setup reports
completion only after you have answered each one `Yes` or `No`. If your answers come later, setup
lists the open questions, says that the configuration is already written, and continues with your
next reply. Nothing is performed until every question is answered; then the `CLAUDE.md` write runs
before the rename check. Asking about a question gets an answer and the questions again. A reply
that ignores them, or a dismissed question, counts as `No`: setup reports completion first, naming
them as not performed, and only then handles your reply. A non-interactive run performs neither
action, and its summary names the questions it could not ask. Neither question adds a
configuration key.

The first question offers to add a `CLAUDE.md` whose whole content is the single line
`@AGENTS.md`. Claude Code loads `CLAUDE.md` into every session but reads `AGENTS.md` only when
something asks it to, so the import is what makes a project's guidance reliably present. The offer
is a question in every mode except Targeted, Status, Allowlist and hidden mode, Express included. Setup creates the
file only where none exists, and replaces an existing `CLAUDE.md` only where it holds nothing but a
pointer to `AGENTS.md` and, where an earlier run left one there, setup's own marker line — and, when
that marker line is present, only once `AGENTS.md` carries the marker too. That last condition is
what keeps the replacement safe: while `CLAUDE.md` holds the only copy of the marker, setup leaves
the file alone. A `CLAUDE.md` with content of its own, or
one that already imports `AGENTS.md`, is reported and left alone, and a symlink at that path stops
the step rather than being written through — checked both against what setup saw before it asked
and again on disk immediately before it writes, so a path that changed while the question was open
is never written through. A pointer file you edited while the question was open is left alone too:
setup compares it with what it left there and writes nothing on any difference. A symlink at that path also disqualifies the file as a host for the
project-setup marker itself: setup then writes that marker into a newly created `AGENTS.md` instead
of through the link. Where the marker had to go into `CLAUDE.md` because no `AGENTS.md` existed,
setup first creates the minimal `AGENTS.md` that carries it, and creates it exclusively so a file
that appeared in the meantime is never overwritten. Should that pair of writes only half-succeed,
setup says so, and because the marker then already lives in `AGENTS.md` a later run finishes the
import rather than treating the leftover file as content of its own.

The second question is the session-rename capability check. In the **T3 Code host**, the current-thread capability is selected before the model provider or harness,
so it applies whether T3 Code is running Codex or Claude. It needs no installation or configuration.
After the user consents to the visible check, setup calls the host's current-thread operation once
with the fixed title `Effective Flow setup check`, omitting both the thread and environment
identifiers. It reports the concrete result, does not discover a different operation, and does not
retry. A successful call proves the path for that run; an absent, denied, failed, ambiguous, or
unconfirmed result means only that this probe failed. The probe is not persisted as capability state:
later T3 Code runs attempt the native operation independently and print one suggested title only
when that individual call is unavailable or fails. Because T3 Code exposes no verified manual-title
ownership check, a later run may replace an existing title, including one chosen manually.

In the **Codex tab embedded in the ChatGPT Desktop app**, the native current-task capability needs no
installation or configuration. After the user consents to the visible check, setup calls it once
with the fixed title `Effective Flow setup check` and reports the concrete result. It supplies no
task id, performs no task lookup, and does not retry. A successful call proves the path for that
run; an absent, denied, or failed capability means only that this probe failed. Later eligible
Desktop runs still attempt the native operation independently and print one suggested title only
when that individual call is unavailable or fails. Because the app exposes no reliable manual-title
ownership check, a later Desktop run may replace a title the user set manually.

On **Claude Code** the check has the same shape, because the rename itself does: a run renames its
own session through the host's session-management tool, so there is nothing to install and no
second session to prepare. After the user consents, setup renames the current session once with the
fixed title `Effective Flow setup check` and reports the concrete result; the user may rename it
back or let the next run retitle it. A declined or failed call means only that this probe failed,
and later runs still attempt the rename on their own. Codex CLI has no automatic title path in this
scope. Choosing **No** skips only this visible setup check; it does not disable later host-specific
title handling. Runs stay suggestion-only on Claude Code when the host declines the native rename,
Codex CLI, and any other host without a supported title path. The check never edits harness
configuration and creates no title runtime file. If you still keep a separate
session from the earlier helper-session arrangement, setup no longer contacts it and you can close
it. See [Getting started](getting-started.md#keeping-sessions-tellable-apart) for each host's
current behavior.

Users who installed the former Codex path must remove only the `Stop` handler whose command invokes
`session-title.mjs apply` from their personal or repository-local Codex configuration. Preserve
unrelated handlers and the containing file. Setup gives this instruction but never opens, edits, or
deletes the configuration. Old title request and receipt files are inert and may remain; setup does
not remove them.

### Runtime-state repair

`setup` is the only repair path when runtime-state safety blocks a write. It validates the
repaired ignore and index state before writing any migration marker below `.effective-flow/`;
missing Git or a failed validation leaves that marker unwritten.

When the shared locator selected a transitional JSON config, setup also invokes the shared
runtime-directory migration after successful ignore/index repair and before it writes
`configMigration.adr`. This carries missing runtime state from `.firmo/` (otherwise `.sf-plugin/`)
into `.effective-flow/` without overwriting existing targets. A fresh setup with no selected
legacy config does not run this prerequisite and therefore does not create a runtime footprint.
If the runtime migration fails, setup leaves the config marker unwritten, preserves the selected
source and safely copied partial state, and applies its existing conditional rollback to its own
unchanged ADR/convention writes.

### Capacity wait block

Guided's advanced settings also ask **Block 11 (`validation`)**: `validation.capacityWaitBudgetMinutes`
(non-negative integer minutes, default `120`, `0` = no automatic retry). Only a non-negative integer
is accepted; other input asks again or keeps the default. A Targeted request reaches it as well, for
example `/effective-flow setup set validation.capacityWaitBudgetMinutes to 30`. Semantics:
[Configuration](configuration.md#block-validation).

The same block asks `validation.candidateMode` (`full`, the default, or `quick`) and names the
trade-off, the base-branch rule and the required-check condition. A Targeted request sets it too,
for example `/effective-flow setup set validation.candidateMode to quick`. The Guided summary shows
a matching proposal as a hint. Semantics:
[Candidate validation](configuration.md#candidate-validation-validationcandidatemode).

### Fast pilot block

Guided's advanced settings end with **Block 10 (`executionProfiles`)**, which a
[Targeted request](#targeted-changes-and-questions) reaches as well. It is the opt-in for the
Quality/Fast field pilot of `/effective-flow build`, `/effective-flow refactor` and `/effective-flow fix`. Profile and Express never ask it and keep an
existing `executionProfiles.fast.enabled` row exactly as recorded, including an invalid one. The
block first explains that `true` only admits the project to the pilot, shows the recorded value as
`enabled`, `disabled`, or `invalid – runs as Quality`, and asks with **Keep** pre-selected:

- **Keep** writes nothing.
- **Enable** writes `executionProfiles.fast.enabled = true`. No baseline starts and nothing
  activates.
- **Disable** writes `false`. Every workflow runs Quality, and stored pilot evidence stays
  untouched.

The change appears in the before/after list and needs the same confirmation as every other key; in
hidden mode it goes to the local `.effective-flow/project-setup.md`. The row never takes a model
or provider name.

Once the configuration step has finished (a declined confirmation or a stopped run offers no
action), the block reads the stored pilot generation and, only while the key is enabled, offers at
most one confirmed action:

| Stored generation                                   | Offered action                                                                                                                                                                                                                                                              |
| --------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| none                                                | **Start** a Quality-only baseline, after setup shows the protocol digest and version, the local minimal-data disclosure, and the minimum packet and record count required for activation (10 eligible packets in at least 5 completed baseline records, no calendar window) |
| `suspended`, evidence healthy                       | **Resume**, bound to the shown inventory and suspension digests; the stored prior state is restored                                                                                                                                                                         |
| `baseline`, `active`, `review`, unhealthy suspended | none; a baseline activates automatically, `review` can never resume, and an unhealthy suspension first needs its incomplete evidence reconciled                                                                                                                             |

The block also reports each harness family's qualification (the probe outcome and host version the
release shipped) and, when something unfinished blocks activation, that cause: open reservations
of workflow runs, or open observations of a `merge-gate` run, which may be waiting for a PR across
re-dispatches. One host's probe qualifies the harness for every install of the release, and a
provider gateway may map model aliases differently. Only the run that holds an open record can
finalize or reconcile it. An orphaned workflow reservation blocks activation until
[`/effective-flow cleanup`](#effective-flow-cleanup) abandons it, and an orphaned `merge-gate`
observation until cleanup removes it once it is older than 24 hours and no wisdom file names it.
A leftover timing receipt blocks it until the generation is reviewed and discarded with the pilot
disabled, which loses its evidence; for an orphaned observation that discard is only the last
resort. Portable (DALO) installations offer the same actions.

Declining, skipping, or a non-interactive run sends nothing. No action changes the configuration
row, and the final report names the opt-in value, the stored generation state, and each offered
action's outcome. Setup never activates a generation: the confirmed baseline is the only consent,
and the next measured `build`, `refactor` or `fix` run activates it automatically once the preregistered sample
is met. See [Model-tiering pilot data and privacy](model-tiering-pilot.md) for what a
baseline records.

## `/effective-flow cleanup`

**Purpose:** Clears away legacy leftovers that Effective Flow's migrations deliberately leave
behind and checks every linked Git worktree in the current repository. For migrations, it still
handles the same four classes: legacy runtime directories `.firmo/`/`.sf-plugin/`, an untracked
or legacy `config.json`, outdated `.gitignore` lines, and `firmo-` labels in the remote issue
tracker. It reads them, checks their new counterpart for data that still needs to be carried
over, confirms each carry-over candidate, and deletes removable legacy data **git-aware** only
after explicit confirmation. Outdated `.gitignore` entries are reported but left untouched for
setup to repair.

Cleanup also brings issues in line with their published plans. It repeats label, comment and close
writes that failed, catches up a merge that had no gate run, and marks plans that were discarded. The
dry run lists every such write and one question covers them all. Without anyone to answer, it lists
and applies only these writes; see
[Mirrored plan status](./remote-tracker.md#mirrored-plan-status).

After the initial legacy inventory, cleanup automatically invokes the same shared
runtime-directory migration when `.firmo/` or `.sf-plugin/` exists and the versioned completion
marker is missing. It then refreshes the legacy, counterpart, config, and worktree inventory
before offering any deletion. The migration itself needs no confirmation because it is
non-destructive and target-wins; confirmations remain mandatory for divergent carry-over,
explicit discard, and deletion. A run with no legacy runtime directory creates no marker or
runtime footprint.

If both legacy directories exist, `.firmo/` remains the selected migration source and
`.sf-plugin/` is assessed separately; the selected source's marker never certifies the unselected
directory. Cleanup also retains a legacy runtime directory while any registered current, active,
retained, or otherwise unresolved linked worktree remains below its `.worktrees/` tree. Such a
worktree can be removed only through the normal lifecycle claim protocol, never by deleting its
containing legacy directory.

For worktrees, `cleanup` parses Git's complete linked-worktree inventory and matches it against
the persisted Effective Flow lifecycle under
`<RUNTIME_STATE_ROOT>/.effective-flow/worktree-runs/`. A worktree becomes a removal candidate
only when all independent checks agree: Effective Flow created it, its lifecycle is
`cleanup-ready` or `cleanup-failed`, its execution-location receipt still matches its repository,
path, branch, purpose, and registration, and the checkout is clean, unlocked, and not prunable.
The repository's main worktree and the worktree running `cleanup` are never removal candidates.

One stopped worktree is the exception. A `merge-gate` checkout left `aborted` or `failed` (see
[Merge-gate checkout](worktree-and-delivery.md#merge-gate-checkout)) is also a candidate, with the
branch-ancestry check waived, once cleanup proves that removing it loses no commit: nothing is in
progress in it and every commit is already on a remote-tracking ref. Cleanup does not fetch for this
proof and repeats it under the record lock before it removes anything. Only `cleanup` releases such
a record. When the proof fails, the report keeps the worktree and lists a `blockers` entry:
`unpushed-commits`, `in-progress-operation` or `proof-unavailable`. The head branch is kept.

A lifecycle record that fails its schema (an unknown schema, a missing or extra key, an invalid
value) cannot make a worktree a candidate, and cleanup never repairs or rewrites it. It offers the
record as its own `invalid-record` item instead, proven from Git and the filesystem alone: no field
of the record authorizes anything. The preview shows the `schemaReason` and the one action, `absent`:
the recorded path is unregistered and gone, and cleanup deletes only the record file. Every branch
is kept.

Cleanup never removes a worktree on the strength of an invalid record. Nothing in such a record can
prove that the checkout now at its path is still the one its run created; it may be your own
checkout at a reused path. A record whose worktree is still registered and present is therefore
listed as blocked with `worktree-present`. Check that nothing in that worktree is still needed,
remove it yourself with `git worktree remove <path>` (without `--force`), and run cleanup again,
which then offers the record as `absent`.

A record is also listed once as blocked with its `blockers` when its status is not `aborted`,
`failed`, `cleanup-ready` or `cleanup-failed`, when another record names its path, or when its
worktree is half gone. A file that no record ID names is blocked with `invalid-record-id` and its
name is not shown. A worktree that an invalid record names is not also listed as recordless.

Cleanup also lists **stale diff baselines**: the `.effective-flow/runs/<RUN_ID>/diff-baseline/`
directories that an aborted `build`, `fix`, `refactor` or `review` run left behind (see
[Implement a change](tools-implement.md) and [Ensure quality](tools-quality.md)). They can contain working-tree content, including
secrets. Each appears in the dry run with its run ID (the run's start timestamp) and a warning that
a run still in progress needs its directory; its age is never taken as proof that it is abandoned.
Stale diff baselines get their own confirmation instead of sharing the legacy-remnant question:
remove all, select individually, or keep all.

**When to use:** After Effective Flow has migrated a project from an older version (`.firmo/`,
`.sf-plugin/`, `firmo-` labels) and you want to remove deliberately retained legacy data, or when
a finished Effective Flow run left a linked worktree behind. Migration itself remains
non-destructive, and a worktree's age alone never makes it safe to remove.

**Typical call:** `/effective-flow cleanup`

Cleanup asks once per deletion class and then applies every selected item in a single helper call,
so Claude Code shows at most one permission prompt for it; in Codex the call asks for sandbox
escalation up front. If an item changed since the preview, nothing is written and cleanup shows a
new preview. Cleanup never force-deletes an `apply-review` branch: a temporary `apply-review` branch
that `git branch -d` refuses is kept, the worktree and its record are removed, and the report lists
the branch as `BRANCH_RETAINED` with the unproven commits. Only an `apply-review` run deletes such a
branch, after it has proven every component commit on the integrated branch by patch-id. A
`base-validation` worktree whose removal a `build` run could not finish stays released for cleanup,
which removes it like any other recorded worktree. Its never-integrated branch, like the
`issue-planning/<pass>` branch of an Issue Buddy planning worktree, is the one exception: cleanup
deletes it even when `git branch -d` refuses, but only while its tip is still the creation commit
and another branch, tag or remote-tracking ref still contains that commit; otherwise it is kept.

**Input/output:** No input beyond the confirmations. The skill first shows an inventory, then a
dry-run preview of each deletion class. It removes tracked legacy files via `git rm` (recoverable
through Git history), removes untracked or gitignored legacy directories physically and
irreversibly after explicit confirmation, and removes an eligible worktree with ordinary
`git worktree remove <path>` only after confirmation. It never uses `--force`, broad
`git worktree prune`, or `git branch -D`. A merge-gate branch remains in the repository. A local
delivery, partial-diff or plan-publication branch is offered as its own `branch:` item only when
cleanup proves, offline from your local `origin/<base>`, that its content is already there, a
squash merge included; nothing is fetched and no remote branch is touched. You confirm these
separately, each is proven again right before its deletion, and the report gives the branch tip and
a `git branch '<name>' <tip>` line to restore it. Every other delivery branch remains. A temporary `apply-review` branch may be removed only with `git branch -d` when its
lifecycle proves that the component was integrated safely, and a `base-validation` or
`issue-planning` branch only under the exception above.

The final report is always produced, even when no migration remnant or removable worktree exists.
It separates removed worktrees from failed removal attempts and lists every remaining linked
worktree except the main worktree. Each entry includes its path, checkout identity, lifecycle or
inspection status, a specific reason for keeping it, and a safe next step. When cleanup runs in a
linked worktree, that current execution worktree is reported as in use by the cleanup run. Active,
aborted, failed, dirty, locked, prunable, harness-managed, mismatched, and lifecycle-less worktrees
stay intact; the only `aborted` or `failed` worktrees cleanup may release are a `merge-gate` one that
passes its proof and a kept `issue-planning` worktree whose preserved plan is gone or is proven superseded (see below). A blocked `invalid-record` item is reported like any other retained worktree, with
its `blockers` and a next step (see
[Cleanup keeps a linked worktree](troubleshooting.md#cleanup-keeps-a-linked-worktree)).
An `active` record may represent either work still in progress or a run interrupted by a crash;
there is no timeout or heartbeat that guesses which one it is.

Cleanup creates **no** commit or backup and never changes current ADR values or a global skill
installation. It never edits `.gitignore`. It reports the `.effective-flow/` line in the Git common
directory's `info/exclude` as the active entry [hidden mode](#hidden-mode) relies on and never
removes it. The same holds for the hidden local configuration `.effective-flow/project-setup.md`
and the `iterate` thread ledger `.effective-flow/merge-gate/thread-ledger.json`; both are current
state, not leftovers. It may copy confirmed runtime files into
`.effective-flow/`, remove a confirmed legacy config from that directory, or remove a confirmed
stale diff baseline, remove a merge-gate presence marker whose run is provably over, remove a
finished autopilot ledger or concept run, release a confirmed planning claim, autopilot implementation claim, Issue Buddy pass record or
unlisted trusted issue text, remove confirmed leftover merge-gate temporary files, or abandon a confirmed open pilot record; otherwise
it preserves active runtime state. A true no-op means there are no
migration actions, no stale diff baselines, and no eligible worktrees, but the remaining-worktree
report still appears.

A running or waiting `merge-gate` run keeps a small presence marker below
`.effective-flow/merge-gate-presence/`, so that another gate run on the repository can see it.
Cleanup offers to remove such a marker only when its run's wisdom file
(`.effective-flow/.wisdom-accumulation-<session>.tmp.md`) is gone, which proves the run is over.
While that file exists the run may be suspended and its marker stays, however old it is, even one
reported as possibly stale. This is a third deletion class with its own confirmation. The one
exception is a run whose pull request is merged or closed, which the next paragraph covers.

A `merge-gate` run deletes its own temporary files (wisdom file, repair checkpoint, handoff and
round delegation files) when it ends; a run that was interrupted leaves them behind. Cleanup
previews these leftovers grouped by session, asks once per class (ended runs, orphaned handoff or
delegation pairs, orphaned repair checkpoints) and keeps everything younger than 24 hours. A
possibly suspended run, one with a marker, a run record or a wisdom file that points to it, is
offered only once its pull request is merged or closed, in a class of its own with its own
confirmation, together with its presence marker and run record; a run still waiting to finish its
post-merge steps loses that state. If the forge cannot be read, the files stay.

Each [`autopilot`](tools-automation.md) run keeps a private ledger below
`.effective-flow/autopilot/<run-id>/`. Cleanup offers to remove one only when its run is closed
and it produced no pull request or its pull request is merged or closed, which it reads from the
forge. An open run, an open pull request, or a pull request the forge cannot report keeps the
ledger. This is a fourth deletion class with its own confirmation.

Issue planning leaves a fifth class behind when a run is killed. Each issue an Issue Buddy pass,
issue-sourced `autopilot` run or `plan-issue` run is planning carries a **planning claim** below
`.effective-flow/planning-claims/`, and each Issue Buddy pass keeps a **pass record** below
`.effective-flow/issue-buddy/passes/` (see [Remote tracker](remote-tracker.md)). A leftover claim
blocks only its own issue. Cleanup lists every claim and pass record with its issue, holder, age,
a stale flag after 2 hours and whether its process is still alive on this host, but it never
decides on its own that a run is gone: the helper re-verifies a proof – the pass record or open
autopilot ledger is gone, or the process is dead – or you confirm that an old entry is stale. A
long-running pass that is still alive keeps its entries unless you confirm otherwise. Cleanup asks
once per claim or pass record. Pruning a pass record also releases the claims that pass still
holds. Trusted issue text that no pass record lists any more is offered in one more confirmation;
while any pass record is unreadable, none is offered. A leftover
`.effective-flow/issue-buddy/pass.lock` from an earlier version is reported, never removed.

A [concept run](tools-automation.md#concept-runs) is listed as one entry with its record, its claim,
the ledgers of its package threads and the worktrees they worked in. It is a candidate only when it
has no pull request or its pull request is merged or closed, and its package threads have provably
ended. A run that is still open also needs an observer that has provably ended and your confirmation of
that one run. A run with a package thread that started but cannot be found is kept: find and end that
thread in T3 Code, then reply in the same chat with its ID, or reply that the thread no longer exists. When a private security finding comes to
light while a run is being removed, cleanup keeps the run and names the local report; a later cleanup
can remove it. A pull request that cannot be read keeps the run; age never decides. The dry run shows every package
and, for each worktree, whether it holds work of its own. Closed runs are confirmed together,
open ones one by one. Removal ends the run for good.

A [local run](tools-automation.md#local-runs-without-t3-code) has no threads. Its session and its
stages count as ended when the session's process is provably gone. Otherwise an open run is a
candidate only if you confirm that this session has ended; without that it is kept
(`observer-unproven`).

Cleanup removes no package worktree. On T3 Code, T3 Code created it and it goes with its thread
there, so move any work that exists nowhere else first. A local run created its worktrees itself and
removes those of finished packages when it ends; cleanup names each one that stayed, with
`git worktree remove <path>`, which you run after checking it. An integration worktree left active by an abandoned run
stays too; remove it with `git worktree remove <path>` after checking it. The integration branch is
not deleted either. A later start of the same concept treats a leftover branch of that name, local or
remote, as foreign and refuses until you delete or rename it.

An `autopilot` run that implements an approved plan also holds an **implementation claim** per plan
below `.effective-flow/implementation-claims/` (see [Remote tracker](remote-tracker.md)). Cleanup
lists it with its plan path, holder, age, liveness and whether the holder's run ledger is closed.
Because implementation runs often take longer than two hours, age proves nothing: the helper
re-verifies a proof – the run ledger is closed or the process is dead – or you confirm that a claim
whose holder is gone is stale. A holder that is alive with an open ledger keeps its claim.

A crashed `build`, `fix` or `refactor` run can leave an open pilot record behind, a sixth class
(see [Model-tiering pilot data and privacy](model-tiering-pilot.md)). It keeps the Fast pilot's
activation busy. Cleanup lists each open record with its workflow, age, a stale flag after 24
hours and whether the session that reserved it is still alive on this host, and asks once per
record. It abandons one only after the helper re-verifies a proof – the reserving session and the
up to two parent processes it recorded are provably gone on this host – or you confirm that a
record older than 24 hours is stale. While a recorded parent still runs, such as the session
above a wrapper like `timeout` or the terminal a crashed session ran in, liveness is unknown, never
dead, so after a crash the record usually needs the 24-hour confirmation. The proof needs Linux
`/proc` and the same host, kernel boot and process namespace as the reserving session.
A record written before this check existed, on another host or machine of the same name, in a
container with its own process namespace or before a reboot has unknown liveness and needs the
24-hour confirmation; a run that is merely very long may still be alive and then records nothing
more. Abandoning closes only that record as `abandoned`; no product file changes. An abandonment
interrupted before it removed the run's timing receipts is listed again as pending and finished
after your confirmation. An open `merge-gate` observation is offered only once it is older than
24 hours and no merge-gate wisdom file names it, one confirmation each; one a wisdom file still
names is kept, with a pointer to stop or resume its possibly suspended merge-gate session. Removal
deletes the observation without an outcome, so the pilot aggregates then count only the endings a
gate run reached itself, and a gate run still working without a suspension cannot be ruled out.

When Issue Buddy cannot publish a plan, it keeps its `issue-planning` worktree with the plan and
the report names both. Cleanup lists that worktree as kept while the plan is still in it, because
cleanup never discards a plan. Move the plan somewhere you want to keep it, or delete it, then run
cleanup again: it offers the worktree like any other finished one and removes it after
confirmation, together with its unadvanced `issue-planning/<pass>` branch.

Cleanup can also discard that plan itself when the base proves it redundant. If the worktree's only
change is its untracked plan, and your local `origin/<base>` (nothing is fetched) holds an archived
copy of the same name that is marked Implemented and keeps every byte of the preserved text, cleanup
offers the worktree under its own `Superseded` question. Confirming discards exactly that plan file
and removes the worktree and its branch; the plan stays recoverable from the archive copy on the
base. Each proof runs again under the record lock right before the discard, and a refusal before the
discard leaves the worktree kept with its plan. A kept worktree that fails the proof, for example
because the base has no archive copy yet, the plan was revised before archiving, or the worktree
holds more than the plan, stays listed with the reason and a next step.

Some hosts can let the top-level thread run and await a long combined gate itself instead of a
worker (a `candidate` host admits a user-confirmed long-gate acceptance run; ordinary runs stay dormant until a host is qualified). Each such gate run keeps a small record
below `.effective-flow/command-runs/` with its capped log. Cleanup lists these records, with their
state and log size, as a further class. It offers to remove only records that have ended
(`completed`, `released` or `orphaned`) together with their logs, in one confirmation. An `active`
record whose run is proven gone only becomes `orphaned`; a later confirmed cleanup removes it.
Cleanup never stops a process. If a project runner
such as `t3-project` still holds a run of its own, cleanup names that runner's recovery command for
you and never runs it.

**Interplay:** `cleanup` does not adopt config values from a legacy `config.json` itself – it
points to [`/effective-flow setup`](#effective-flow-setup) for that, the owner of the
project-setup ADR. It likewise inventories outdated `.gitignore` entries but leaves them
untouched; only setup repairs or normalizes `.gitignore`. It also never adopts an older worktree
that has no lifecycle record, even when its path or branch name looks like Effective Flow. The
staged `git rm` changes are then handled by [`/effective-flow commit`](tools-deliver.md).

## `/effective-flow version`

**Purpose:** Shows the currently installed Effective Flow version including the short Git hash.

**When to use:** To check which Effective Flow version is installed, for example before a bug
report or after an update.

**Typical call:** `/effective-flow version`

**Input/output:** No input. The output is a single-line version string; no files are changed.
To compare the installed version with the latest published release, run
[`/effective-flow setup status`](#status).

**Interplay:** The displayed version comes from `.release-please-manifest.json` and is
maintained via release-please (versions and `CHANGELOG.md` are generated automatically from
Conventional-Commit messages, not manually). For details on the release and installation
process, see [Release and Installation](../developer-guide/release-and-installation.md).

## Further reading

- [Configuration](configuration.md) – complete project-setup ADR reference
- [Worktree and Delivery](worktree-and-delivery.md) – effect of `worktree.*`/`delivery.*`
- [Remote Tracker](remote-tracker.md) – effect of `tracker.*`
- [Skill Discovery](skill-discovery.md) – effect of `skills.*`
- [Release and Installation](../developer-guide/release-and-installation.md) – how Effective Flow
  is installed and versioned
