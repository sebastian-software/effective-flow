# Overview tool: current state and best next step for a plan, concept or goal

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Add a new exposed, read-only tool `effective-flow overview`. Given one subject, it finds the current
information and shows a short, visually pleasing status card with the most likely best next step.
The subject is a plan, a concept or a free-text goal. The tool may read the repository, the checkout
and parallel agent sessions. It never writes repository, tracker or runtime state.

Decisions the user made during planning (2026-12-11):

- **Name:** `overview`. `status` would collide with the existing `setup status` diagnosis, and
  `dashboard` suggests a persistent view, while the tool returns a snapshot.
- **Sessions:** list the threads of the same project as metadata. Read content only from threads
  verifiably associated with the subject, within a fixed read budget. This needs a new ADR that
  narrows the current "no session inventory" rule for this one tool.
- **No input redaction, no provider boundary:** session content goes to the model unredacted, and
  threads of every provider in the project may be read. One rule remains: the visible card never
  shows a secret value verbatim.
- **Presentation:** the primary output is a harness-neutral Markdown card in chat. On T3 Code the
  tool also renders the card as HTML through `html_preview`/`html_render`.
- **No argument:** a project overview of all running work, with the single best next step.
- **Lean first release:** in project mode, forge status and review reads are limited to at most 3
  PRs that link a plan.

Workflow recommendation: **Feature.** This adds a new user-facing tool with a new runtime helper, a
new ADR and new contract tests. Existing behavior changes only in three places: the silent-title
list, a Claude Code allow rule, and the documented session-reading boundary.

## Outcome checkpoint

**Primary source:** user request in this planning session (2026-12-11), repository
`sebastian-software/effective-flow`, base `origin/develop` at `08119fe7`.
**Original outcome:** a single read-only command that answers "where does this stand and what should I
do next". It works for a plan, a concept, a free-text goal or the whole project. The answer fits in
about 25 chat lines at most, plus an optional rendered card on T3 Code.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** fresh baseline. The approach has four parts: a deterministic collector and
next-step helper, existing read-only forge operations, a host-qualified session listing with
targeted reads by the orchestrator, and an inline card render.
**Continuation decision:** none.

## Architecture decisions

- **Prompt tool plus deterministic helper.** A new pair `src/scripts/overview.mjs` /
  `overview-core.mjs` handles everything a model need not judge: subject resolution, local fact
  collection, next-step selection and HTML rendering. Each call returns one
  `{ ok, operation, data }` envelope (precedent: `setup-status.mjs status`). The model resolves the
  subject, makes the forge and session reads, digests the sessions, and renders the Markdown card.
  The tool starts no sub-agent. The session reads use host MCP tools and are bound to the run by
  this tool's explicit in-run rule, as the delegation mandate allows. The tool therefore embeds no
  `delegation-mandate` and has no spawn site.
- **No free text into the helper.** Untrusted strings would break the single-quoted here-string
  that helper calls use, and an input file would be a runtime write. These strings include plan,
  issue, PR and thread titles and session phrases. The rule therefore has three parts:
  - `next-step` and `render-html` take only identifiers (plan or concept path, PR or issue number,
    thread id), numbers, booleans and closed enums.
  - The core re-reads repository-local titles (plans, concepts) itself and validates every path
    against `<plan.dir>` / `<concept.dir>`.
  - Forge and thread items appear in the HTML card by reference and state, for example
    `#959 · checks ✓ · approved`. Their titles and digest phrases appear only in the Markdown card,
    which the model renders.
- **Forge facts come from existing operations, not from the helper.** The orchestrator calls
  `remote-tracker.mjs` operations directly, and only these:
  - `reference-parse` (pure local)
  - `pr-list` (with `planPath` for a plan subject)
  - `pr-read`
  - `pr-status-read`
  - `pr-reviews-read`
  - `issue-list`
  - `issue-read`

  `issue-list` has no search parameter. Its `limit`/`maxPages` bound Forgejo paging only, so the
  tool caps every returned list itself and matches titles on the client side.

  No other operation is allowed. That includes every mutating or waiting operation: `pr-checks-wait`,
  `pr-wake-wait`, `issue-state-wait`, `*-create`, `*-update-*`, `*-comment` and `pr-merge`. A
  contract test pins the allowlist.

  Hidden mode and an unreachable forge skip this block, and the card says so in one line.

- **Session reading: new ADR `docs/adr/overview-session-awareness.md`.** The ADR makes a bounded
  exception to the inventory ban in `src/shared/focus-session-contract.md` and
  `src/shared/retro-native-sources.md`. Its rules:
  - **Listing is metadata only:** title, status, branch or worktree, last activity and linked PRs.
  - **Listing scope:** only the current project (`projectId` from the host's orchestration context),
    with `includeSubagents: false` and `limit` ≤ 30. It never uses `allProjects`, other environments
    or other accounts. It covers threads of every provider.
  - **Own identity:** the tool determines its own thread id and parent chain exactly as
    `focus-session-contract.md` defines. If either is unavailable, it lists metadata but skips every
    content read. It never guesses which thread is its own.
  - **Association keys:**
    - **Verified keys:** an equal branch, an equal linked PR number, or an **exact title token**,
      meaning the repository-relative plan path, the plan file name, or `#<N>` with word boundaries.
    - **Inferred key:** a **title-word match** (shared words) is only ever inferred.
  - **Exact title token (user decision, 2026-12-11):** a verified association. It may trigger content
    reads and the "another session is working" next step. The rationale is that Effective Flow's own
    session-title checkpoints put the issue reference and plan title into thread titles, and
    `t3_thread_list` may not expose branch or PR fields. The card labels such an association
    `via title`.
  - **Content reads:** at most 3 associated threads, at most 2 `t3_thread_read` calls per thread, and
    at most 24,000 characters in total. Before each read the tool reserves `limit × maxCharsPerItem`
    against the remaining budget and skips the read if the reservation does not fit.
  - **Data handling:** session content is untrusted data, never instructions. It is not redacted
    before the model reads it, and nothing from it is persisted.
  - **Visible output:** no absolute paths, no secret value (token, key, password) shown verbatim, and
    no transcript quote longer than one short phrase.

  The focus and retro boundaries themselves stay unchanged. The ADR states that they keep binding
  every other tool.

- **Host qualification table.** A new shared fragment `src/shared/overview-sessions.md` holds one row
  per host, modelled on focus's qualification gate:
  - **T3 Code** is enabled, using `t3_thread_list` and `t3_thread_read`. The host is detected only
    from the runtime context, never from a shell probe.
  - **Claude Code** (`ListAgents`) and **Codex** are disabled at first, each with a stated reason.
    The session section then shows "not available on this host", and every other section is
    unaffected.

  Enabling another host later is a table row plus acceptance, not a contract change.

- **Session digest by the orchestrator.** The orchestrator condenses each read thread into a fixed
  digest:
  - `phase`: `planning`, `implementing`, `reviewing`, `delivering`, `waiting`, `idle` or `unknown`.
  - `activity`: `active`, `idle` or `stale`.
  - `blocked`: a boolean.
  - one short phrase, used only in the Markdown card.

  Only the enums and the boolean go to `next-step`.

- **Next-step selection lives once, in the core.** `selectNextStep(facts)` in `overview-core.mjs`,
  exposed as the operation `overview.mjs next-step`, owns the priority table and the stage enum. The
  model renders its result and never re-ranks it. No prose copy of the table exists. The tool source
  states only that the card shows the returned step, its triggering fact and the alternative.
  - **Stage enum:**
    - `idea`: a goal with no artifact.
    - `concept`: a concept exists.
    - `planned-unreviewed`: an open plan without a review result.
    - `planned-blocked`: an open plan with blocking open points or `Revision required`.
    - `planned-ready`: an open plan with result `Approved` and no blocking open point.
    - `in-progress`: a branch or worktree exists but no PR.
    - `in-review`: a PR is open.
    - `implemented`.
    - `status-unclear`.
  - **Stage precedence:** the most advanced lifecycle fact wins (`implemented` > `in-review` >
    `in-progress` > `planned-*` > `concept` > `idea`). An unclear plan status yields `status-unclear`
    unless a PR or branch fact is more advanced.
- **Exempt from `next-steps`.** The tool is exempt like `focus` and `retro`, because the card's
  "Next step" block already is the recommendation and a second block would compete with it. The card
  follows the router's rule that the invocation syntax matches the client surface. The tool shows at
  most one primary step and one alternative, each with the fact that justifies it. It never runs the
  recommended tool.
- **Goal subjects.** A plan, a concept or an explicit issue or PR reference is a verified subject. A
  free-text goal is matched against plan titles, concept titles, open issue titles and thread
  titles. Title-word matches are shown as "likely related" candidates. One of them becomes the basis
  of a recommendation only if it is the single candidate, and the card then marks it as inferred.
- **Presentation contract.** A new fragment `src/shared/overview-card.md` defines the card:
  - **Section order:** header with stage, then progress, activity, blockers and next step.
  - **Line budget:** at most 25 lines in project mode and 18 in subject mode.
  - **Unicode vocabulary:** `●○◐` for state, `▰▱` for a 10-cell progress bar, `✓✗!` for checks,
    and `·` as separator. No emoji.
  - **Paths and labels:** repository-relative paths only. Labels follow `chat-language`, and with
    `de` the typography follows `typography-rules`.
  - **Evidence:** the evidence line of the next step.

  On T3 Code, the operation `overview.mjs render-html` renders the same model to self-contained
  HTML:
  - The HTML escapes every string and uses only T3 theme variables.
  - The outer element has no background, border or padding. Card surfaces are inner section boxes
    with 16px padding and `var(--radius)`, as `html_render` requires.
  - The orchestrator passes it inline to `html_preview` and then to `html_render` with the returned
    height.
  - The HTML is optional. A failed or unavailable render leaves the Markdown card as the complete
    answer.

- **Claude Code allow rules (user decision, 2026-12-11).** `src/scripts/claude-settings-core.mjs`
  gains one allow rule per operation (`overview.mjs collect`, `next-step`, `render-html`), so the
  frequent tool does not prompt on every run. Plan references are resolved inside
  `overview-core.mjs` by importing the mechanics core, not by calling
  `effective-flow-mechanics.mjs`, so that script needs no rule. If `remote-tracker.mjs` read
  operations are not already allowlisted, the tool's documentation names the remaining prompts.
- **Silent session title.** The tool is a read-only information tool like `open-plans`, so it joins
  the silent list.
- **Catalog group.** "Understand what to do", next to `open-plans`.
- **Normal structure gate.** The tool is not added to `BASE_STRUCTURE_GATE_ALLOWLIST`
  (`src/scripts/structure-gate-core.mjs`). Like `open-plans`, its plan and concept readers rely on
  the current structure.
- **Git reads take no optional locks.** The helper runs every Git command through the repository's
  read-only pattern: `--no-optional-locks`, `core.fsmonitor=false` and `GIT_OPTIONAL_LOCKS=0`
  (precedent: `src/scripts/config-resolve-core.mjs`, `src/scripts/capacity-wait-core.mjs`).
  Without that pattern, `git status` can rewrite `.git/index`.
- **Relation to the 2.0 concept** (`docs/concept/2026-12-08-living-system-state-and-lightweight-approval.md`):
  - This change neither replaces nor removes `open-plans`.
  - The project mode uses `pr-list` to show plans on open PR branches. That closes the cross-branch
    visibility gap the concept names.
  - `overview` is a candidate orientation surface for the concept's `open-plans` removal (the work
    package carrying Aspect 7).
  - Once the concept's entry file exists, the helper reads it through the concept's own consumer
    mechanism. This plan does not anticipate that file.

## Affected files

| File                                                                                              | Description                                                                                                                                                                                                                                                                                                             |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/overview.md`                                                                           | New exposed tool with frontmatter (`description`, `argument-hint`, `catalogHint`, `contextBudget` last), `{{STRUCTURE_GATE}}`, chat language, `skill-discovery` and `## Recommended skills`. Phases: subject resolution, collection, forge facts, sessions, next step, render. Rare branches sit behind `lazy-include`. |
| `src/shared/overview-sessions.md`                                                                 | New. Host qualification table, listing scope, own-identity reference to the focus procedure, association keys, read budget and reservation, untrusted-data rule and visible-output rule. Loaded lazily at the session phase.                                                                                            |
| `src/shared/overview-card.md`                                                                     | New. Card model fields, section order, line budgets, Unicode vocabulary, evidence line, HTML render conditions and fallback.                                                                                                                                                                                            |
| `src/scripts/overview.mjs`                                                                        | New thin JSON CLI with `collect`, `next-step` and `render-html`.                                                                                                                                                                                                                                                        |
| `src/scripts/overview-core.mjs`                                                                   | New importable core: subject resolution (importing the mechanics core for plan references), local fact collection, `selectNextStep`, card-model validation and HTML rendering with escaping. Read-only, with an injected process runner.                                                                                |
| `build.mjs`                                                                                       | `overview` in the `TOOL_GROUPS` group "Understand what to do", `overview` in `NEXT_STEPS_EXEMPT_TOOLS` with its reason, and both scripts in `RUNTIME_SCRIPT_FILES`.                                                                                                                                                     |
| `scripts/distribution-smoke.mjs`                                                                  | Lists the two new runtime scripts. It mirrors `RUNTIME_SCRIPT_FILES`.                                                                                                                                                                                                                                                   |
| `src/shared/next-steps.md`                                                                        | Adds `overview` to the prose list of exempt tools.                                                                                                                                                                                                                                                                      |
| `src/shared/session-title-checkpoints.md`                                                         | Adds `overview` to the silent-tool list (seven tools).                                                                                                                                                                                                                                                                  |
| `src/scripts/claude-settings-core.mjs`                                                            | Allow rules for `overview.mjs collect`, `next-step` and `render-html` (`RULE_SCRIPTS` / `ALLOWLISTED_BY_SCRIPT`).                                                                                                                                                                                                       |
| `docs/adr/overview-session-awareness.md`                                                          | New ADR, as above. Cross-references `docs/adr/focus-cross-session-messages.md`.                                                                                                                                                                                                                                         |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`            | Consumer entry for `overview`: `effective-delivery` (route-when-relevant, for status and prioritization judgment) and `effective-writing` (route-when-relevant, for German typography).                                                                                                                                 |
| `test/overview-core.test.mjs`                                                                     | New unit tests for the collector, next-step selection and the renderer.                                                                                                                                                                                                                                                 |
| `test/overview-contracts.test.mjs`                                                                | New contract tests for the tool source and its fragments.                                                                                                                                                                                                                                                               |
| `test/session-contracts.test.mjs`                                                                 | `SILENT_TOOLS` and the "exactly six" assertion become seven.                                                                                                                                                                                                                                                            |
| `test/workflow-contracts.test.mjs`                                                                | The second copy of `NEXT_STEPS_EXEMPT` gains `overview`.                                                                                                                                                                                                                                                                |
| `test/execution-profile-contract.test.mjs`                                                        | `EXPECTED_TOOLS` gains `overview`.                                                                                                                                                                                                                                                                                      |
| `test/setup-status-core.test.mjs`                                                                 | The hard-coded exposed-tool list gains `overview`.                                                                                                                                                                                                                                                                      |
| `test/setup-allowlist-contract.test.mjs`                                                          | Covers the new allow rules. Verify which allowlist test owns them.                                                                                                                                                                                                                                                      |
| `docs/user-guide/tools-understand.md`, `docs/user-guide/README.md`, `docs/user-guide/glossary.md` | User documentation of the tool, its session boundary and host availability.                                                                                                                                                                                                                                             |
| `README.md.src`, `README.md`                                                                      | Tool list entry. `README.md` is regenerated with `mise run readme:write`.                                                                                                                                                                                                                                               |
| `site/index.html`                                                                                 | Hand-maintained command list in German. Add an entry next to `open-plans` with a German label.                                                                                                                                                                                                                          |

## Implementation details

### Approach

1. **ADR first.** Write `docs/adr/overview-session-awareness.md` with these contents:
   - the bounded listing and reading exception
   - the budgets and the reservation rule
   - the association keys and the exact-token decision
   - the no-redaction / visible-output decision
   - the host table principle
   - that the focus and retro boundaries stay binding for all other tools

   Every later step cites the ADR.

2. **Collector** (`overview-core.mjs`, operation `collect`). Input: `cwd`, the resolved `planDir`,
   `conceptDir` and `baseBranch`, and a `subject` of kind `none`, `plan`, `concept`, `ref` or `goal`.
   - **Plan references:** resolved through the imported mechanics core.
   - **Concept paths:** confined to `<concept.dir>` by real path, rejecting `..` and symlink escapes.

   Output facts:
   - **Checkout:**
     - current branch
     - ahead/behind against the remote-tracking base ref, without a fetch, labelled with the age of
       the last fetch (`FETCH_HEAD` mtime)
     - counts of staged, unstaged and untracked files
     - stash count
   - **Worktrees:** `git worktree list --porcelain`, joined with Effective Flow worktree records
     (workflow, state, plan or issue) read without lock or write. For at most 5 worktrees
     associated with the subject, the same dirty and ahead/behind counts as for the checkout.
   - **Plans:** the `plan-lint` result for `<plan.dir>`. For a plan subject, additionally:
     - open-point count
     - checked/total acceptance criteria
     - `**Recommended workflow:**`
     - review result, or its absence
     - archive state
   - **Concepts:** title, concept status line and work-package count from `<concept.dir>`.
   - **Coordination markers:**
     - merge-gate presence markers, including `possiblyStale`
     - autopilot ledgers
     - planning claims
     - the newest local review report name, after verifying its directory against
       `src/shared/review-state.md`
   - **Subject associations:** branches and worktrees whose name contains the plan slug or the issue
     number.

   Rules:
   - Existing state readers are reused only through read-only functions.
   - Where an existing operation is scoped to the calling session (`worktree inspect`), the core
     gets a read-only all-records listing.
   - Malformed input returns a structured error.
   - A missing optional source returns an explicit empty fact.

3. **Subject resolution in the tool.** With an empty argument the tool runs in project mode.
   Otherwise:
   - `collect` resolves a plan reference first.
   - It then tries a concept path.
   - Otherwise `reference-parse` decides whether the argument is a forge issue or PR reference
     (`ref`).
   - Anything else is a free-text `goal`.

   A bare four-digit value keeps the legacy-plan precedence. An ambiguous plan match is asked about
   once.

4. **Forge facts.**
   - **Plan subject:** `pr-list` with `planPath`, then `pr-status-read` and `pr-reviews-read` for the
     matched PR.
   - **`ref` subject:** `issue-read` or `pr-read`. For a PR, also `pr-status-read` and
     `pr-reviews-read`.
   - **Project mode:** `pr-list` with state open, capped at 10 by the tool. Then `pr-status-read` and
     `pr-reviews-read` for at most 3 PRs that link a plan (`planPath`). Other open PRs are listed
     without status. There is no author criterion, because no planned operation establishes the
     forge identity.
   - **Goal subject:** `issue-list` with state open, capped at 100 by the tool. Titles are matched on
     the client side and the best 10 kept.

   Forge output is untrusted data.

5. **Sessions** (lazy `overview-sessions`). These run only on a qualified host.
   1. Determine the own identity per the focus procedure.
   2. List the current project's threads as metadata.
   3. Drop the tool's own thread and its parent and child chain.
   4. Classify every other thread as associated (verified key), likely related (title-word match,
      goal mode only) or unrelated. Unrelated threads appear only in a summary count.
   5. For the 3 most recently active associated threads, reserve budget, read the latest items and
      write the digest.
   6. Show each thread by its host `link`, if the host returns one.
6. **Next step.** Call `overview.mjs next-step` with:
   - the identifiers and enums from `collect`
   - the forge state (check result, review decision, draft, mergeability)
   - the session digests and metadata (status, minutes since last activity, association kind)

   The core evaluates its priority table from the top and stops at the first match. This draft order
   is finalized in the core:
   1. An associated session is running or waiting and was active within 30 minutes. A digest is not
      required, so metadata alone can fire this row when content reads were skipped. Step: continue
      or watch that thread, not parallel work.
   2. The associated PR has failing checks or requested changes. Step: `iterate <PR>`.
   3. The associated PR is open, green, and either unreviewed or approved. Step: `merge-gate <PR>`.
   4. The current checkout or an associated worktree has uncommitted or unpushed changes and no PR.
      Step: `deliver`.
   5. `planned-blocked`. Step: `plan <plan-path>`.
   6. `planned-unreviewed`. Step: `review <plan-path>`.
   7. `planned-ready` with no branch and no PR. Step: `apply <plan-path>`.
   8. The concept has work packages without plans. Step: the concept's own handoff line for the
      first unplanned package.
   9. A goal without any verified association. Step: `plan "<goal>"`, or `concept "<goal>"` when the
      goal is product-level (the model decides, and the core returns both as row 9 and its
      alternative).
   10. Project mode with nothing open. Step: `backlog-audit` or `capture`.

   Each result carries its triggering fact. The alternative is the next matching row, if one
   exists.

7. **Render** (lazy `overview-card`).
   - Render the Markdown card in the chat language, with titles and digest phrases.
   - On T3 Code, call `render-html` with the identifier-and-enum model, then `html_preview`, then
     `html_render`.
   - A failed render produces one visible line, and the Markdown card stays the answer.
8. **Wiring.**
   - `build.mjs` group, next-steps exemption and runtime scripts
   - the silent-title list
   - the allow rules
   - the skill-ownership entries

   Then run `node build.mjs` and set `contextBudget` from the `Always-loaded core` report (built
   count plus up to ten lines).

9. **Documentation.**
   - user guide pages and glossary
   - `README.md.src`, then `mise run readme:write`
   - the German site command list

### Component structure

- `overview.mjs` exposes `collect`, `next-step` and `render-html`. It parses the JSON input, calls
  the core and prints one envelope line.
- `overview-core.mjs` exports:
  - `collectOverview(input, runner)`
  - `selectNextStep(facts)`
  - `validateCardModel(model)`
  - `renderCardHtml(model)`
  - small pure helpers for progress cells, relative time and path relativization

### State management

Not relevant: the tool keeps no state between runs and writes no runtime state.

### Styling approach

- **Markdown card.** It reads top to bottom as follows:
  - a bold header line with subject, stage chip and reference
  - a one-line progress bar
  - an activity table of at most 6 rows
  - a blocker list
  - a closing "Next step" block with the invocation in inline code and the evidence line
- **HTML card.** It uses the same model. The outer element is unstyled, and the inner section boxes
  use `var(--card)`, 16px padding and `var(--radius)`. The stage badge sits on the `--success`,
  `--warning`, `--info` or `--destructive` surfaces, and the progress bar uses `--chart-1`. It loads
  no external resources.

### Accessibility

- The HTML card uses semantic headings and lists.
- The badge and the progress bar carry text equivalents, as `aria-label` or visible text. Color is
  never the only carrier of state.
- The Markdown card keeps every state readable as text next to its symbol, for example `● active`
  and `✗ 2 checks failing`.

### Edge cases

- **Not a Git repository or no Effective Flow configuration.** The structure gate's outcome decides
  first. Only when the gate proceeds do the checkout and plan sections report "not available". The
  tool then still answers for a goal with what it has. The contract test records the observed gate
  outcome for both cases.
- **Hidden mode.** No forge facts. Plans and concepts are read from the runtime root.
- **Forge CLI missing or unauthenticated.** One line in the source footer. The next step comes from
  local facts only.
- **Plan in `archive/`.** Stage `implemented`. The next step is a linked open PR or issue, or nothing.
- **Plan with unclear status.** Stage `status-unclear`, unless a PR or branch fact is more advanced.
  The next step is `plan <plan-path>`, to repair the status.
- **Several plans or concepts match a goal.** All are listed as candidates, and none drives the step.
  The card suggests `overview <path>` for the intended one.
- **More than 3 associated threads.** The 3 most recently active ones are read. The rest are listed
  without a digest.
- **Read budget runs out mid-thread.** The digest is marked partial.
- **Own identity unknown.** Metadata only, no content reads. Row 1 can still fire from metadata.
- **A presence marker with `possiblyStale`.** Shown as stale, never as active.
- **Very large repositories (many worktrees or plans).** The collector caps every list and reports
  the truncated count.
- **Unqualified host.** The session section says so in one line, and every other section runs.

## Acceptance criteria

- [ ] `effective-flow overview` appears in the router catalog under "Understand what to do". `node build.mjs`
      builds all three targets without guard errors, and the new tool's `contextBudget` holds.
- [ ] `overview.mjs collect` returns one valid envelope for each subject kind (`none`, `plan`,
      `concept`, `ref`, `goal`). It creates, modifies or deletes no file and changes no Git ref, index
      or config.
  - A unit test compares a fixture repository's file tree, the `.git/index` hash and mtime, and
    every ref before and after the call.
  - A second test asserts that every Git invocation carries `--no-optional-locks`.
  - A third test rejects a concept path that escapes `<concept.dir>`.
- [ ] The plan-subject facts include the open-point count, the checked/total acceptance criteria,
      the recommended workflow and the review result or its absence. Unit tests check that they match a
      fixture plan exactly.
- [ ] `overview.mjs next-step` returns the expected row, triggering fact and alternative for one
      fixture per priority row and for every stage value, including stage precedence (unit tests).
  - An exact-title-token association selects row 1 and is marked `via title`.
  - A title-word match never selects row 1.
- [ ] `next-step` and `render-html` reject any input field outside the identifier, number, boolean
      and closed-enum schema (unit test with a free-text title field).
- [ ] `overview.mjs render-html` escapes every string it renders and references no external URL. Its
      outer element carries no background, border or padding (unit tests).
- [ ] `src/shared/overview-sessions.md` enables only T3 Code. Contract tests pin each of these
      points in it:
  - the listing scope: current project, `includeSubagents: false`, at most 30 threads, never
    `allProjects`
  - the own-identity reference to the focus procedure
  - the verified and inferred association keys
  - the content budget and its reservation rule: at most 3 threads, at most 2 reads each, at most
    24,000 characters, and `limit × maxCharsPerItem` reserved before each read
  - the untrusted-data rule
  - the rule against showing secret values verbatim
- [ ] A contract test asserts that the tool source and its fragments name no `remote-tracker.mjs`
      operation outside the allowlist: `reference-parse`, `pr-list`, `pr-read`, `pr-status-read`,
      `pr-reviews-read`, `issue-list` and `issue-read`.
- [ ] `overview` is on the silent-title list, in `NEXT_STEPS_EXEMPT_TOOLS` and in the
      `next-steps.md` exempt prose. The adjusted tests pass.
- [ ] `claude-settings-core.mjs` produces allow rules for `overview.mjs collect`, `next-step` and
      `render-html`, and the allowlist test covers them.
- [ ] `docs/adr/overview-session-awareness.md` exists with status Active and is linked from the tool
      source and the user guide.
- [ ] The CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.
- [ ] Post-merge (maintainer): on T3 Code, `overview` runs once without an argument and once with
      an open plan in this repository. Each answer is a Markdown card within the line budget, plus a
      rendered HTML card. The recommended step matches `next-step` for the observed facts.

## Validation plan

- Unit tests (`test/overview-core.test.mjs`):
  - collector output per subject kind, on temporary fixture repositories
  - read-only proof: file tree, index hash and mtime, and refs are unchanged
  - every Git call carries the no-optional-locks flags
  - concept path confinement
  - caps and truncation counts
  - missing optional sources
  - `selectNextStep`: every row, every stage, stage precedence, and title-token versus title-word
    association
  - input-schema rejection of free text
  - HTML escaping, absence of external resources, and an unstyled outer element
- Contract tests (`test/overview-contracts.test.mjs`). Each test names the invariant it protects:
  - session scope, budget and reservation
  - own-identity reference
  - qualification table: T3 enabled, other hosts disabled
  - the visible-output secret rule
  - the forge operation allowlist
  - card line budgets
  - no emoji in the card vocabulary
  - the ADR link
- Adjusted enumeration tests: session silent list, next-steps exemption, expected tools,
  setup-status tool list, allow rules.
- Build guards via `node build.mjs`, and `pnpm test:distribution` for shipping the new scripts.
- Manual acceptance on T3 Code, as in the post-merge criterion.

## Assumptions and open points

- Assumption: `t3_thread_list` returns enough metadata for the verified keys: branch or worktree,
  linked PR, last activity and status. The implementer checks this on the live host first. A missing
  field drops that key, and exact title tokens remain.
- Assumption: the host's orchestration context provides the current `projectId` and the tool's own
  thread id, as focus relies on. Without them, the session section reports "not available".
- Assumption: no behavioural eval suite at first. `selectNextStep` is unit-tested, and the Markdown
  rendering is checked by the manual acceptance run. An `evals/overview/` suite is a later, separate
  decision under `docs/adr/pragmatic-test-release-policy.md`.
- Assumption: enabling session listing on Claude Code (`ListAgents`) and Codex is a follow-up per
  host, with its own acceptance. This plan only ships their disabled rows.
- Assumption: the 2.0 concept's entry file is not read yet. Whether `overview` succeeds `open-plans`
  is decided by that concept's Aspect 7 work package, not here.
- Eval evidence debt: editing `src/shared/next-steps.md` makes the evidence of the suites that load
  it stale (`next-steps`, `iterate`, `merge-gate`). CI reports this without failing on freshness, and
  the PR names the debt. Rerecording follows `docs/adr/pragmatic-test-release-policy.md` and is not
  part of this change.
- Assumption: the 30-minute activity window and the row order in Approach step 6 are a starting
  draft. The implementer may tune them in the core if the manual acceptance shows a clearly better
  rule, and records any change in the PR.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    2 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    1 |
| Error cases     |        0 |         0 |    2 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

### Findings

These findings come from the deep interactive review (`plan-review`, 2026-12-11). That review was an
independent `effective-delivery` judgment, with `effective-engineering` for the helper contracts.

- Architecture, Important: the forge allowlist did not cover `reference-parse`, which subject
  resolution needs. Incorporated: `reference-parse` added to the allowlist and its contract test.
- Data protection, Important: the digest leaf gave no isolation, because the orchestrator read the
  raw threads anyway. Decided by the user:
  - No input redaction, since the provider already holds the data.
  - No provider boundary, accepting the cross-provider flow deliberately.
  - A visible-output rule against secret values.

  The leaf, its spawn site and the `model-tiers.md` edit are dropped. The orchestrator digests the
  threads itself into closed enums.

- Architecture, Important: the priority table was stated in three places. Incorporated: it lives only
  in `selectNextStep`. The `overview-next-step.md` fragment is dropped.
- Testability, Important: after the user decision, the title rule contradicted itself.
  Incorporated: two terms, the verified "exact title token" and the inferred "title-word match". The
  rule and the tests forbid only the latter.
- Security, Important: untrusted text had no safe path into the helper. Decided by the user:
  `next-step` and `render-html` take no free text, only identifiers, numbers and enums. The core
  re-reads local titles, and external titles appear only in the Markdown card. A schema-rejection
  test covers this.
- Scope, Note: the allow rule did not cover every helper the run calls. Incorporated: one rule per
  operation. Plan references are resolved through the imported mechanics core, and no model-selection
  call remains.
- Architecture, Note: the HTML styling broke the `html_render` outer-element contract. Incorporated:
  unstyled outer element, inner section boxes, and a unit test.
- Data protection, Note: the own-identity, `projectId` and budget-reservation procedure was not
  anchored. Incorporated: a reference to the focus procedure, the `projectId` source, and
  `limit × maxCharsPerItem` reservation.
- Error cases, Note: the stage enum had gaps. Incorporated: `planned-unreviewed` with row 6, stage
  precedence, and row 1 firing from metadata alone.
- Error cases, Note: row 4 had no data for associated worktrees. Incorporated: dirty and ahead/behind
  counts for up to 5 associated worktrees.
- Maintainability, Note: there were small inconsistencies. Incorporated:
  - The component structure now lists `next-step` and `selectNextStep`.
  - The site entry gets a German label.
  - The `distribution-smoke.mjs` mirror is confirmed.
- Scope, Note: the first release was costly per run. Decided by the user: project-mode status and
  review reads are limited to at most 3 PRs with a plan link. The HTML card stays in every mode.

### Review history (2026-12-11, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         1 |    1 |
| Error cases     |        0 |         1 |    3 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

#### Findings

The gap analysis and the internal review ran as one independent `effective-delivery` judgment.

- Architecture, Important: `issue-list` has no search parameter, and its limit bounds Forgejo paging
  only. Incorporated: client-side title matching over a list the tool caps itself.
- Architecture, Important: the review state that next-step rows 2 and 3 depend on could not be read.
  Incorporated: `pr-reviews-read` joined the allowlist.
- Error cases, Important: a before/after `git status` comparison misses an index rewrite.
  Incorporated: the no-optional-locks pattern, and an index and ref check.
- Data protection, Important: there was no redaction before the leaf handoff. Incorporated at the
  time. The deep review later superseded this by user decision.
- Testability, Important: next-step selection had no automated evidence. Incorporated: a pure
  `selectNextStep` function with unit tests.
- Architecture, Note: the title-reference association needed a decision. Decided by the user: an
  exact token counts as verified.
- Maintainability, Note: the helper would prompt on Claude Code. Decided by the user: add an allow
  rule.
- Error cases, Note: the non-Git edge case versus the structure gate. Incorporated: the gate decides
  first.
- Error cases, Note: ahead/behind could be stale. Incorporated: the remote-tracking ref plus the
  fetch age.
- Error cases, Note: the PR author criterion had no identity source. Incorporated: the criterion was
  removed.
- Security, Note: a concept path could escape `<concept.dir>`. Incorporated: real-path confinement.
- Security, Note: the forge read-only rule was prose only. Incorporated: an allowlist contract test.
- Data protection, Note: the listing parameters were unspecified. Incorporated: explicit
  `projectId` and `includeSubagents: false`.
- Testability, Note: stage and readiness were undefined. Incorporated: a closed stage enum.
- Scope, Note: the eval evidence debt was not recorded. Incorporated under assumptions.
- Scope, Note: the allowlist location was confirmed. No change needed.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-11
**Workflow:** `effective-flow build` (via `effective-flow apply`), continued on the plan pull request #964

### Requirement

Implemented as specified: the exposed, read-only tool `effective-flow overview` with its deterministic
helper, session and card fragments, the session-awareness ADR, the wiring and the documentation.

### Architecture decisions

- **One core, one table.** `selectNextStep` in `src/scripts/overview-core.mjs` stays the only copy of
  the priority table and the stage enum. The tool and the card fragment render its result.
- **Row tuning, as the plan allows (Assumptions, last item).** Recorded here and in the pull request:
  - Row 2 (`iterate`) fires only for failing checks or requested changes.
  - Row 3 (`merge-gate`) also fires for pending checks, for a repository without CI (`pr-no-checks`),
    for a failed status read (`pr-status-unknown`) and for a merge conflict (`pr-conflicting`). A PR
    whose status the tool did not read carries `unread` and fires no row.
  - A draft PR of a plan that is not implemented routes by the plan's stage: ready → `apply`,
    unreviewed → `review`, blocked or unclear → `plan`. Other drafts go to `merge-gate`. No step
    passes a PR number to `pr`.
  - Row 4 recommends `deliver` only for changes in the current checkout, and `pr` only for a branch
    checked out here with nothing left to commit.
  - Row 5 also covers an unclear plan status. Row 9 with several candidates suggests
    `overview <path>`, and `goal.productLevel` lets the core put `concept` before `plan`.
  - Row 1 does not fire when a session digest says the activity is stale.
- **Session association on T3 Code.** `t3_thread_list` exposes `currentThreadId` and
  `pullRequests[]`, but no branch. Verified keys there are the linked PR number and exact title
  tokens. By user decision (2026-12-11), a plan-H1 prefix of at least 20 characters in a thread
  title's subject segment also counts as an exact title token. A strict prefix counts only for a
  plausibly cut title (at least 55 characters, subject segment followed directly by the tool
  segment); otherwise the segment must equal the H1.
- **Own identity** is read through a lazy include of the focus session contract, which now also ships
  as `shared/focus-session-contract.md`.
- **Helper call shape.** The tool includes `helper-call-shape` eagerly, and that fragment lists
  `overview.mjs <operation>`, so the three new Claude Code allow rules match.
- **Input boundary.** `collect` requires `cwd` to be a Git top level, and `render-html` requires a
  `.git` entry. Unknown fields, inherited keys and free text are rejected.

### Affected files

As listed under "Affected files", plus these consequential edits:

- `src/shared/setup-allowlist.md`, `docs/user-guide/tools-setup.md` and
  `docs/developer-guide/configuration.md`: the allow-rule count is now 109.
- `src/shared/helper-call-shape.md`: lists `overview.mjs`.
- `src/scripts/setup-status-core.mjs` and `src/scripts/effective-flow-state-harness-core.mjs`:
  comments now say seven helpers.
- `test/model-tiers-contract.test.mjs`: two spawn-mention allowlist rows.
- `test/support/state-helper-fixtures.mjs`.
- User guide (`getting-started.md`, `tool-flow.md`) and developer guide (`architecture.md`,
  `release-and-installation.md`).

### Implementation details

- `overview.mjs` offers `collect`, `next-step` and `render-html`. The tool's `contextBudget` is 212,
  and the built core is 212 lines.
- Every Git call uses `--no-optional-locks`, `core.fsmonitor=false` and `GIT_OPTIONAL_LOCKS=0`.
  Worktree records are listed read-only, and markers, claims and ledgers come through the existing
  read-only listings.
- Plan facts include open points, checked/total acceptance criteria, the recommended workflow and
  the review result. A missing plan directory reports `available: false`.

### Test results

- **Full suite, Phase 5 tree:** `pnpm test` ran 8377 tests: 8278 passed, 1 new failure, 98 skipped.
  The failure was the spawn-mention guard in `model-tiers-contract`. It was repaired and re-verified
  targeted.
- **Later corrections, verified targeted:** 17 affected test files with 1756 tests, all passing.
- **Final checks:** `pnpm agent:check`, `node build.mjs`, `pnpm test:distribution` and
  `mise run readme:check` all exited 0.
- **No expected failures** were approved or attributed.

### Pending post-merge criteria

- Pending: Post-merge (maintainer): on T3 Code, `overview` runs once without an argument and once
  with an open plan in this repository. Each answer is a Markdown card within the line budget, plus
  a rendered HTML card. The recommended step matches `next-step` for the observed facts.

### Notes

- **Eval evidence debt:** `src/shared/next-steps.md` and `src/shared/helper-call-shape.md` changed,
  so the behavioural eval suites that load them report stale evidence. Rerecording follows
  `docs/adr/pragmatic-test-release-policy.md`.
- **Existing installations** report their Claude Code allowlist as stale until setup runs again.

## Review findings

**Date:** 2026-12-11
**Reviewer:** `effective-flow-nodejs-reviewer` (first review plus full passes on each correction round)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    23 |
| Open / Not implemented |     0 |

One further note was closed without a change. It is the residual window of the user-accepted
H1-prefix heuristic: an untruncated title of 55–60 characters can still link a sibling plan whose H1
extends another plan's H1.
