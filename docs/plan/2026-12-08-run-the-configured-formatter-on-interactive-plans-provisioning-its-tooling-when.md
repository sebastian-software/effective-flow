# Run the configured formatter on interactive plans, provisioning its tooling when needed

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #938

## Requirement

Interactive `effective-flow plan` formats the new plan file in Phase 7 step 2 "if a formatter for
Markdown is clearly configured", then reruns plan-lint and may publish the plan as a draft pull
request. Its hard scope boundary allows writes only under `<plan.dir>/` plus the publication
worktree. Nothing says whether the run may create the tooling state that the configured formatter
needs in a fresh checkout. In the reported run, the agent found the formatter. The checkout had no
tooling environment, so the agent skipped formatting silently and published after lint passed. A
later formatter run changed the plan, and a second commit had to fix it.

Required behavior for interactive runs:

- Run the formatter the way the project and host instructions document.
- Reuse an existing environment that meets the project's tool and dependency requirements.
- When none fits and exactly one documented setup path exists, provision the minimal tooling state
  automatically. Tracked project files and configuration stay untouched.
- Format only the plan file, then rerun the structural lint.
- When formatting still cannot run, report the specific blocker before publication is offered.
  Publishing an unformatted plan must be an explicit user decision.

The unattended planning contract (`unattended-planning` "Completion" step 1) and the Issue Buddy
formatter preflight (#800) stay unchanged.

The workflow is **Bugfix**: the interactive workflow's documented completion step (format, then
lint, then publish) can silently fail to happen. The fix adds no new user-facing capability.

Decisions confirmed with the user in this planning session:

- Provisioning runs **automatically** when no existing environment fits and the setup path is
  unambiguous. There is no extra question.
- Provisioned state may live outside the checkout, for example a runner environment or tool caches.
  It may also live in **git-ignored dependency directories inside the checkout**, for example
  `node_modules` from the project's documented frozen-lockfile install. No tracked file, lockfile,
  or configuration may change, and no untracked file may appear unless Git ignores it.

## Outcome checkpoint

**Primary source:** Issue #938 in `sebastian-software/effective-flow`, planned locally against
`origin/develop` (`d1f9e6d0`). The issue has no comments and no planning comment.
**Original outcome:** An interactive plan run formats its plan with the configured formatter, or
reports a specific blocker before publication is offered. Publication with formatting outstanding
happens only through an explicit decision. Unattended planning and Issue Buddy behavior stay
unchanged.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Not started.
**Continuation decision:** None.

## Architecture decisions

- **One owning fragment for interactive plan formatting.** Add a new shared fragment
  `src/shared/interactive-plan-formatting.md`. It owns these parts of the contract:
  - formatter resolution;
  - environment reuse;
  - provisioning;
  - the allowed-state boundary;
  - the post-run verification;
  - the four results.

  `plan.md` Phase 7 step 2 keeps its opening sentence word for word, because
  `test/unattended-planning-contract.test.mjs` pins that literal. One short eager sentence is added
  after it, routing interactive runs to the fragment. The ` ```lazy-include ` pointer
  (`when: Phase 7 step 2 is reached in an interactive run`) sits after the numbered list, directly
  before the `plan-publication` pointer, so the list stays intact. Formatter resolution happens inside the
  fragment, so the fragment owns the `not configured` outcome. This follows the "state a
  contract once" rule and keeps the plan tool's eager core small. Concept planning has the same
  sentence (`src/tools/concept.md:234`) but stays out of scope. The fragment is written so that
  concept could include it later.

- **Follow the documented runner and never bypass it.** Read the formatter and its invocation from
  project instructions: `AGENTS.md` and its includes, package scripts, and formatter configuration.
  Also read host instructions. When host or project instructions prescribe a runner for project
  tools, for example a containerized project runner that forbids host installs, both the check and
  any setup go through that runner. Resolution reuses the reading approach of the Issue Buddy
  formatter preflight (`src/tools/issue-buddy.md:259-269`), not its direct-call-only restriction.
  That restriction stays specific to the unattended and Issue Buddy paths.
- **Reuse before setup.** An existing environment is compatible when it satisfies the project's
  declared tool and dependency requirements, and an inspection is enough to show this. Such an
  environment can be the runner's existing environment for this project or checkout, or the
  checkout's installed dependencies. Requirements include the pinned package manager, the declared
  runtime or engine versions, and dependencies installed from the current lockfile. Inspection uses
  read-only commands or the runner's read-only inspect operation. An existing environment whose
  compatibility cannot be shown read-only gives
  `outstanding: existing environment compatibility unknown (<what was not provable>)`. It never
  triggers setup, consistent with "never replace".
- **Host instructions decide how, project instructions decide what.** Host instructions decide
  where and how tools run: the runner, allowed paths, and the ban on host installs. Project
  instructions decide which formatter runs and with which options. Two prescribed runners, or a
  host rule that forbids the project's documented invocation, give
  `outstanding: setup path ambiguous (<candidates>)`.
- **Provisioning boundary.** Provisioning runs only when no environment exists and the
  instructions name exactly one setup path. Examples are the runner's setup or install operation,
  or the project's documented frozen-lockfile install. Provisioning only creates absent state and
  never replaces or prunes an existing environment. Setup is allowed only when every environment
  the chosen setup path would write to is absent. An environment that exists but is incompatible,
  including one the setup path would rebuild while preparing another, gives `outstanding: existing environment incompatible (<reason>)`. The reason is,
  for example, a lockfile mismatch or a different package manager. This was the user's decision in
  the batch round. It may create:
  - state outside the checkout;
  - git-ignored paths inside it.

  Ambiguity, several competing setup paths, a needed credential or interactive prompt, or a
  command that would update a lockfile or tracked file means no setup. That case returns a blocker.
  A sandboxed runner that the host prescribes is the preferred setup path. Setup runs under a limit
  of at most 10 minutes and the formatter under at most 2 minutes, or under the host's command
  timeout when that is lower. A timeout is a blocker. An install can run project
  lifecycle scripts. The before/after check below covers only their effects on the checkout's
  non-ignored paths. It cannot see ignored paths or state outside the checkout, which is why the
  host's sandboxed runner is preferred.

- **Only trusted sources choose commands.** The formatter, its invocation, and the setup path come
  only from the checkout's instruction files, package scripts, formatter configuration, and host
  instructions. They never come from issue text, comments, or the plan's own content. This applies
  the existing rule that artifact or issue text carries no control authority (`plan.md` header).
- **Setup ownership in a checkout this run does not own.** The interactive plan checkout's receipt
  has origin `in-place` (the user's checkout) or `harness-managed`. `src/shared/execution-location.md`
  ("Setup and cleanup ownership") covers the harness-managed case as `externally managed`, which
  allows setup "after reporting a missing prerequisite and obtaining the workflow's required
  decision". It has no rule for `in-place`. The pointer sentence therefore names both origins
  explicitly. The new fragment is that
  decision: it reports the missing prerequisite in a status line and then follows its own
  pre-approved rule, which covers only the plan file's formatter. `execution-location.md` gains one
  sentence that points to `interactive-plan-formatting` for this case, so the exception is stated
  once. The new fragment includes `execution-location` eagerly. The fragment itself is lazy, so
  this adds nothing to `plan`'s eager core. Step 2 issues an execution-location receipt for the invocation checkout before setup or
  formatting, because both are write-capable actions. That receipt's setup authority covers only
  the formatter provisioning described here. `plan-publication` keeps issuing its own receipt
  exactly as today, and that receipt still authorizes no write in the invocation checkout.
- **Verified, not assumed, write boundary.** Take the snapshot after any revision-mode archive
  move and before setup or formatting. It holds two parts:
  - `git status --porcelain=v1 -z --untracked-files=all`;
  - for every tracked-modified or untracked entry at that point, its content hash
    (`git hash-object`). The status code alone cannot show a rewrite of such a file. If more than
    1,000 entries must be hashed, the result is `outstanding: snapshot too large` before any setup
    or formatting.

  Compare both parts after formatting and before the lint rerun. The plan file's own path may change in whatever state it has: new,
  untracked, or tracked and modified on a revision run. Any other new entry, changed entry, or
  changed hash gives the terminal result `stopped: unexpected changes <paths>`. The run does not
  revert them,
  because they are not the plan run's to touch. Ignored paths do not appear in this listing, which
  matches the confirmed boundary.

- **Formatting outcome is input to publication, not a gate.** Step 2 yields exactly one outcome:
  - `formatted`: the formatter ran on the plan file and only the plan file changed;
  - `not configured`: no Markdown formatter is named;
  - `outstanding: <blocker>`;
  - `stopped: unexpected changes <paths>`: the write-boundary check failed. This is the only
    result that suppresses publication, and the `plan-publication` pointer's `when:` excludes it.
    The lint rerun still runs, so the report can state whether the plan itself is lint-clean.
    After that, the run aborts in the same way as the existing lint-failure stop. It names the
    paths as the blocker, together with the lint result, and emits no next-step block, as
    `next-steps` requires for aborted runs. This was the user's decision in the deep review.

  For `formatted`, `not configured`, and `outstanding`, "Phase 7 step 2 passed" means that the
  lint rerun passed.

  `plan.md` reports an `outstanding` blocker in a visible line before it calls `plan-publication`.
  It passes `formatting: outstanding <blocker>` as a new optional input. The publication question
  names it, so answering **Publish** is the explicit decision. This follows the existing pattern in
  which **Publish** acknowledges the listed content-check findings. There is no third option.
  `consent: given-by-caller`, the `plan-pr-continuation` caller, and the unattended
  `non-interactive` path never receive or need the input and stay unchanged.

- **Hard scope boundary gets a second named exception.** The existing bullet "Phase 7 publication
  is the one exception" is reworded so that the bullets name two exceptions: publication, and the
  tooling state described in `interactive-plan-formatting` outside `<plan.dir>/`.

## Affected files

| File                                                                                   | Description                                                                                                                                                                                                                                                                                                                                                                                               |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/interactive-plan-formatting.md`                                            | New fragment containing resolution, reuse, provisioning, allowed state, porcelain before/after check, scope to the single plan file, lint rerun, four results, setup that creates only absent state and never replaces or prunes, blocker wording, and explicit exclusion of runs under `unattended-planning`.                                                                                            |
| `src/tools/plan.md`                                                                    | Hard scope boundary: one bullet for the formatting-tooling exception. Phase 7 step 2: short eager sentence, lazy-include pointer, the unattended parenthetical kept verbatim, and the outcome retained. Phase 7 step 3: pass `formatting` to publication when `outstanding` and report the blocker first. Step 4: a report line for the formatting outcome. Update `contextBudget` from the build report. |
| `src/shared/plan-publication.md`                                                       | Inputs: optional `formatting: outstanding <blocker>` (from `plan` only). "The single question": add a formatting clause to the question text when present. Report vocabulary: a `declined`/`published` line keeps its form and adds "formatting outstanding: <blocker>" when present.                                                                                                                     |
| `src/shared/execution-location.md`                                                     | "Setup and cleanup ownership": one sentence pointing to `interactive-plan-formatting` as the workflow decision that permits formatter setup in an externally managed checkout.                                                                                                                                                                                                                            |
| `src/tools/*.md` `contextBudget` lines                                                 | Every tool whose built core grows because it includes `execution-location` eagerly, directly or through `worktree-integration` or `runtime-state-safety`. Examples are `deliver.md` and `apply-review-commit-mechanics.md`. Adjust these when the build's budget guard reports them. Prefer wording the pointer so that it replaces text instead of adding a line.                                        |
| `test/` (new or existing contract test, e.g. `test/plan-formatting-contract.test.mjs`) | Prose-contract tests naming their invariants (see Validation plan).                                                                                                                                                                                                                                                                                                                                       |
| `test/unattended-planning-contract.test.mjs`, `test/workflow-contracts.test.mjs`       | Expected to pass unchanged: the first pins the Phase 7 step 2 opening literal, the second the Phase 7 part order and `Phase 7 step 2 passed` in the publication pointer. Adjust the order assertion only if the new pointer's position requires it, and keep its invariant.                                                                                                                               |
| `docs/user-guide/tools-understand.md`                                                  | "Publishing the plan as a draft pull request": formatting outcome, provisioning boundary, and that **Publish** acknowledges outstanding formatting.                                                                                                                                                                                                                                                       |
| `docs/developer-guide/plan-conventions.md`                                             | Paragraph near line 204: interactive formatting is owned by `interactive-plan-formatting`; unattended and Issue Buddy remain as described.                                                                                                                                                                                                                                                                |
| `evals/*/results/`                                                                     | No edit. Edits to `plan.md`, `plan-publication.md`, and `execution-location.md` create visible evidence debt in every suite whose load closure reaches them. This includes `build-context` and, through `worktree-integration`, at least `iterate`. Record the debt per the pragmatic test and release policy.                                                                                            |

## Implementation details

### Approach

1. Write `src/shared/interactive-plan-formatting.md` in this order:
   1. **Scope.** The fragment applies only to interactive `plan` runs. A run under
      `unattended-planning` formats per its own "Completion" step 1 and never loads this fragment.
   2. **Resolve the formatter once.** Read project and host instructions as described under
      Architecture decisions. Record the formatter, its documented invocation, and whether that
      invocation can target exactly one path. With no formatter named, the outcome is
      `not configured` and the rest is skipped.
   3. **Restrict the target.** The invocation targets only the plan file's path. If it cannot be
      limited to one path, the outcome is `outstanding: formatter cannot be limited to the plan
file`.
   4. **Snapshot.** Take the status and hash snapshot after any revision-mode move and before any
      setup or formatting.
   5. **Reuse an environment.** Inspect existing environments for compatibility, as described
      under Architecture decisions, and use the first compatible one. Record every incompatible
      environment found, together with its reason.
   6. **Refuse to replace.** When no compatible environment exists but an incompatible one does,
      and the setup path would write to it, the outcome is
      `outstanding: existing environment incompatible (<reason>)`. No setup runs.
   7. **Provision if needed.** Provisioning runs when every environment the documented setup path
      would write to is absent and exactly one setup path exists. Report the missing prerequisite,
      then run the setup automatically under a time limit and name it in a status update. The
      allowed state is outside the checkout or ignored by Git inside it. The following give
      `outstanding: <specific blocker>`:
      - a failed setup;
      - an ambiguous or missing setup path;
      - a setup that would need a credential or interactive input.

      The blocker names the failing command or the missing decision.

   8. **Format.** Run the formatter on the plan file. A formatter error on the plan file gives
      `outstanding` with the error summary.
   9. **Compare.** Compare the snapshot after formatting and before the lint rerun, as described
      under Architecture decisions. When any path other than the plan file is new or changed, the
      result is `stopped: unexpected changes <paths>`. Name the paths and do not revert them.
   10. **Hand back.** Return to `plan.md` for the Phase 5 mechanical lint rerun.
   11. **Outcomes and blocker.** Define the four results and the one-line blocker wording used in
       the Phase 7 report. A blocker is the command name, the exit or timeout class, and at most
       one sanitized cause phrase. It never contains raw stderr or URLs that may carry
       credentials, because it reaches the publication question, which the content check does not
       scan.
2. Edit `src/tools/plan.md`:
   - Hard scope boundary: reword "the one exception" and add the formatting-tooling exception, so
     that two exceptions are named.
   - Phase 7 step 2: keep the opening sentence word for word, and add one sentence routing
     interactive runs to the fragment. Place the fragment's lazy-include after the numbered list,
     before the `plan-publication` pointer. The lint rerun stays mandatory for all four results. After it, `stopped` aborts the run in the
     same way as the existing lint-failure stop: blocker with the paths and the lint result, no
     next-step block, and no publication.
   - Phase 7 step 3: before publication, report an `outstanding` blocker in a visible line and hand
     `formatting` to `plan-publication`. The lazy-include `when:` keeps "Phase 7 step 2 passed",
     which means the lint passed, and adds "and the formatting result is not `stopped`". Outstanding
     formatting therefore does not suppress publication, but a write-boundary stop does.
   - Phase 7 step 4: add a report bullet with the formatting outcome, and with the provisioned
     setup when it ran.
3. Edit `src/shared/plan-publication.md`:
   - Add the optional input.
   - Extend the `ask` question template so that it ends `… Content-check findings: <findings, or
none>. Formatting outstanding: <blocker>.`. The last clause is present only when the input is
     passed. Answering **Publish** acknowledges the unformatted plan.
   - Extend the report line.
   - Add one sentence stating that `consent: given-by-caller` and other callers never pass the
     input. The `ask` fence syntax stays per `build-system.md`.
4. Add the pointer sentence to `src/shared/execution-location.md`. `build.mjs` needs no change,
   because lazy fragments are collected from their fences. The build's shipping guard confirms
   this. Run `node build.mjs`, take the new `Always-loaded core` count for `plan`, `deliver`,
   `apply-review-commit-mechanics`, and every other tool the budget guard reports, and set each
   `contextBudget` to its count plus at most ten lines.
5. Update the user guide and the developer guide paragraph.
6. Add tests as described in the Validation plan.

### Edge cases

- **A compatible environment already exists in a fresh checkout.** For example, the runner already
  holds an environment for this project. No setup runs, the formatter runs through it, and the
  outcome is `formatted`.
- **A fresh checkout with no environment and one documented setup path.** The setup runs
  automatically and its name appears in a status update. The formatter then runs, and the outcome is
  `formatted`, provided the porcelain check shows only the plan file changed.
- **Setup fails** because of a network error, a runner error, or a non-zero install exit. The
  outcome is `outstanding: <command> failed: <short cause>`. The blocker line appears before the
  publication question, and the question names it.
- **An existing environment is incompatible.** For example, `node_modules` was built from an
  older lockfile or by another package manager. No setup runs and nothing is replaced or pruned.
  The outcome is `outstanding: existing environment incompatible (<reason>)`.
- **One environment is absent and another is incompatible.** For example, the runner holds an
  incompatible environment while `node_modules` is missing. If the setup path would write to the
  incompatible environment, no setup runs and the outcome is `outstanding`, as above.
- **Several setup paths or unclear instructions.** No setup runs, and the outcome is
  `outstanding: setup path ambiguous (<candidates>)`.
- **The user has uncommitted edits or other untracked files.** These include the other untracked
  plans in `<plan.dir>/`. Their content hashes are part of the snapshot. A rewrite of any of them
  stops the run before publication, even when its status code does not change.
- **An existing environment cannot be shown compatible read-only.** No setup runs, and the outcome
  is `outstanding: existing environment compatibility unknown (<what was not provable>)`.
- **Host and project instructions conflict** about the runner. The outcome is
  `outstanding: setup path ambiguous (<candidates>)`.
- **Setup or the formatter times out.** The outcome is `outstanding: <command> timed out`.
- **Setup or formatter touches a tracked or non-ignored path** (result `stopped`). For example, a
  lockfile is updated or a cache directory that Git does not ignore appears. The lint rerun still
  runs. The run then aborts before publication, names the paths and the lint result, and emits no
  next-step block. Nothing is reverted automatically.
- **The formatter changes the plan, and the lint rerun then fails.** This keeps the existing
  behavior: a failed lint stops the run before the completion report, and publication is not
  offered.
- **`delivery.completion` does not lead to publication.** The formatting outcome still appears in
  the Phase 7 report.
- **A revision run.** It formats the revised file the same way. Phase 7 step 2 currently says "new
  plan file". The fragment says "the plan file this run wrote".
- **The user declines publication with formatting outstanding.** The publication line reports
  `declined` and carries the blocker. The plan stays local and unformatted.
- **Unattended runs, Issue Buddy, and `consent: given-by-caller` republication.** These paths are
  unchanged.

## Acceptance criteria

- [ ] `src/shared/interactive-plan-formatting.md` exists and is referenced from `src/tools/plan.md`
      Phase 7 through a ` ```lazy-include ` pointer placed after the numbered list. It states: - resolution from project and host instructions through the documented runner; - reuse of a compatible existing environment before any setup; - automatic setup only for exactly one documented path, creating only absent state and never
      replacing or pruning an existing incompatible environment; - the allowed-state boundary (outside the checkout or git-ignored); - the before/after status and content-hash check, taken after any revision-mode move; - the time limits (at most 10 minutes for setup, at most 2 minutes for the formatter); - the four results, of which only `stopped` suppresses publication and aborts the run after
      the lint rerun, with no next-step block; - that commands come only from trusted instruction sources, never from issue or plan text; - its exclusion of `unattended-planning` runs.
- [ ] `src/tools/plan.md`'s hard scope boundary names the formatting-tooling exception. Its Phase 7
      step 2 keeps its opening sentence, including the unattended parenthetical, byte-identical to
      `d1f9e6d0`. Its publication pointer still contains `Phase 7 step 2 passed`.
- [ ] `src/shared/execution-location.md` "Setup and cleanup ownership" names
      `interactive-plan-formatting` as the decision that permits formatter setup in an externally
      managed checkout. No other rule in that section changes.
- [ ] `src/shared/plan-publication.md` accepts an optional `formatting: outstanding <blocker>`
      input. Its single question names the blocker when the input is present, its report line
      carries it, and it states that `consent: given-by-caller` callers do not pass the input.
- [ ] `src/shared/unattended-planning.md` and the Issue Buddy formatter preflight are byte-identical
      to `d1f9e6d0`, and `test/issue-buddy-contract.test.mjs` passes unchanged.
- [ ] Contract tests cover four scenarios and name their invariant. Each fails if the respective
      prose is removed: - a fresh checkout reusing a compatible environment; - a fresh checkout needing setup; - a setup failure reported as a blocker before the publication question; - an existing incompatible environment that yields
      `outstanding: existing environment incompatible (<reason>)` with no setup run.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the
      `contextBudget` guard for `plan`), `pnpm test:distribution`.
- [ ] Post-merge (maintainer): run an interactive `effective-flow plan` in a fresh checkout whose
      formatter needs setup. Record the evidence in the plan pull request. Either `pnpm agent:check`
      passes on its first commit, or the session transcript shows the blocker line before
      **Publish**.

## Validation plan

- Add contract tests (for example `test/plan-formatting-contract.test.mjs`). They read
  `src/tools/plan.md`, `src/shared/interactive-plan-formatting.md`, and
  `src/shared/plan-publication.md`, and assert these invariants:
  - **reuse-before-setup:** the fragment orders compatibility inspection before any setup;
  - **unambiguous-automatic-setup:** setup runs only for exactly one documented path, without a
    question, and only when no environment exists. An incompatible one yields `outstanding`;
  - **no-replace:** the fragment forbids replacing or pruning an existing environment, and allows
    setup only when every environment the setup path would write to is absent;
  - **allowed-state boundary:** state is allowed outside the checkout or as git-ignored paths, and
    the status and content-hash check guards it;
  - **externally managed setup:** `execution-location.md` points to the fragment as the workflow
    decision for formatter setup;
  - **blocker-before-publication:** `plan.md` Phase 7 reports an `outstanding` blocker before it
    loads `plan-publication`, and the publication question template names it;
  - **boundary stop aborts after lint:** the `plan-publication` pointer's `when:` excludes
    `stopped`, the lint rerun still runs, and the run aborts with the paths and no next-step
    block;
  - **unattended unchanged:** the Phase 7 parenthetical still names `unattended-planning`
    "Completion" step 1, and the fragment excludes unattended runs.
- Keep `test/issue-buddy-contract.test.mjs` green without edits.
- Run the CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Run `pnpm eval <suite> verify` for all five suites to show the expected evidence debt. Record
  the debt for each suite that reports it, per `docs/adr/pragmatic-test-release-policy.md`. No eval re-recording is required
  by this plan.

## Assumptions and open points

- Assumption: `plan-publication`'s only other caller (`plan-pr-continuation`, from implementing
  tools) formats through its own implementing workflow and needs no `formatting` input.
- Not incorporated deliberately: `src/tools/concept.md:234` carries the same formatting sentence.
  Aligning concept is a separate follow-up and not part of #938.
- Not incorporated deliberately: a second manual post-merge run on a checkout with a stale
  `node_modules`. The incompatible-environment case is covered by the contract tests, and the
  post-merge run covers the setup path that the issue reported.
- Not incorporated deliberately: a third publication option such as "Publish unformatted".
  Naming the blocker in the question already makes **Publish** the explicit decision. This matches
  how content-check findings are acknowledged.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    1 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    3 |
| Testability     |        0 |         3 |    3 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    2 |

### Findings

The summary counts the internal review, the planning-ladder re-review after the batch answer, and
the deep interactive review. The findings of the first two passes:

- Maintainability, Important: the new `execution-location.md` pointer also grows the eager core of
  every tool that includes that fragment eagerly. Incorporated: those tools' `contextBudget` lines
  are added to Affected files and to Approach step 4.
- Error cases, Important: a write-boundary violation had no defined result, and publication was not
  suppressed for it. Incorporated: there is now a fourth result, `stopped: unexpected changes
<paths>`, which the publication pointer's `when:` excludes. The report and the next-step block
  are still emitted. Snapshot and comparison are separate steps.
- Error cases, Important: the snapshot came after setup in the Approach. Incorporated: the snapshot
  now runs before reuse and provisioning.
- Architecture, Important: "absent" and "incompatible" were inconsistent after the batch answer.
  Incorporated: setup runs only when every environment the setup path would write to is absent.
- Testability, Important: no acceptance scenario covered the never-replace decision. Incorporated:
  a fourth test scenario and the `no-replace` invariant.
- Security, Note: commands could appear to come from instruction text in the issue. Incorporated:
  only trusted instruction sources choose commands. The limit of the before/after check is stated
  explicitly.
- Testability, Note: the eval evidence debt was understated. Incorporated: the Validation plan
  runs `verify` for all five suites.
- Architecture, Note: the authority of the step 2 receipt was unclear. Incorporated: it covers only
  formatter provisioning, and publication keeps its own receipt.
- Maintainability, Note: leftover references to "three outcomes". Incorporated.
- Error cases, Note: the reuse step did not route incompatible environments. Incorporated: a
  separate step, "Refuse to replace".
- Testability, Note: the post-merge run does not exercise the incompatible case. Not incorporated
  deliberately; see "Assumptions and open points".

Deep interactive review:

- Testability, Important: existing tests pin the Phase 7 step 2 opening literal and the
  publication pointer's `Phase 7 step 2 passed`. Incorporated: that sentence stays word for word,
  the new pointer sits after the numbered list, and both test files are listed.
- Error cases, Important: `stopped` conflicted with the rule that `next-steps` emits only for
  completed runs. Decided by the user: the lint rerun still runs, then the run aborts like the
  lint-failure stop, with no next-step block.
- Architecture, Important: no setup-ownership rule covered `in-place` receipts, and nothing loaded
  `execution-location`. Incorporated: the pointer names both origins, and the fragment includes
  `execution-location` eagerly.
- Architecture, Important: "compatible" had no undecidable case, and runner precedence was
  unstated. Incorporated: the `compatibility unknown` outcome, and the rule that host instructions
  decide how and project instructions decide what.
- Testability, Important: the time limit was not concrete. Incorporated: at most 10 minutes for
  setup, at most 2 minutes for the formatter, or the host's timeout when lower.
- Error cases, Note: the definition of `formatted` contradicted the lint hand-back. Incorporated.
- Security, Note: raw error text could reach the publication question. Incorporated: a sanitized
  blocker form and an exact question template.
- Maintainability, Note: "the one exception" wording in the hard scope boundary. Incorporated: two
  exceptions are named.
- Testability, Note: the scenario count was wrong. Incorporated.
- Error cases, Note: hashing cost for large untracked trees. Incorporated: only tracked-modified
  and untracked entries are hashed, with a 1,000-entry bound.

## Open points

- No open points.
