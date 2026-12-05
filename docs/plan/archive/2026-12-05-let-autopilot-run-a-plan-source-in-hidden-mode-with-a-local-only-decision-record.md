# Let autopilot run a plan source in hidden mode with a local-only decision record

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Autopilot should run in a checkout configured for hidden mode (`visibility: hidden`). Today Phase 1
step 2 of `src/tools/autopilot.md` stops on every hidden-mode run ("hidden mode is not supported by
autopilot yet"), and `docs/user-guide/tools-automation.md:72` documents the same stop.

Hidden mode exists so a project shows no trace of Effective Flow. Nothing that reaches the
repository or the forge may name Effective Flow or reference `.effective-flow/`. The tracker is
pinned to `local`, plans live untracked below `<RUNTIME_STATE_ROOT>/.effective-flow/plan`, plan
publication is unavailable, and `pr` refuses the `Appendix:` and `Keep draft:` automation lines
because the appendix markers (`<!-- effective-flow-autopilot-appendix:begin v1 -->`) name the tool.

The user made four decisions in this planning session:

1. **The decision record stays local.** Decisions, blockers, the architecture-fit result and the
   rest of the appendix stay in the local ledger and appendix file below `.effective-flow/autopilot/`.
   The draft pull request body gets no appendix, and the completion report names the local record.
   Reviewers of the draft therefore do not see the decisions in the pull request. That is the
   accepted cost of leaving no trace.
2. **Delivery-base validation is forced to `full` in hidden mode**, so the merge commit never
   carries the `Effective-Flow-Conflict-Validation: quick` trailer.
3. **`pr-appendix` `blocked` keeps stopping delivery in hidden mode**, as in standard mode.
4. **The hidden plan archival is deferred until after a verified push.** In hidden mode the plan
   is the only copy, so a stop between archival and push must leave it open.

Recommended workflow: Feature. This adds user-visible behavior: a mode that stopped now runs.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow`, user request in this session (no issue)
**Original outcome:** `effective-flow autopilot <plan-file>` runs to a draft pull request in a
hidden-mode checkout and leaves no Effective Flow trace on the forge or in tracked files. Every
other source stops in hidden mode with a reason that names the plan-file form.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** lift the blanket stop for plan sources only; resolve every plan helper root
against `RUNTIME_STATE_ROOT`; keep the decision record local; never hand `Appendix:` to `pr`; replace
the scored plan carry-over with a hash-pinned read; defer the hidden archival until after
`delivery-confirm`; force a `full` delivery-base ceiling; replace the plan-only draft with a
local-only close.
**Continuation decision:** none

## Architecture decisions

- **Plan sources only.** Hidden mode pins `tracker.mode` to `local`
  (`src/scripts/config-resolve-core.mjs:274-280`, `HIDDEN_FORCED_VALUES`), and no per-run signal
  can override that pin. The issue source needs everything hidden mode forbids: a remote tracker,
  the planning claim, Issue Buddy (`src/tools/issue-buddy.md` stops in hidden mode) and a published
  plan pull request. Stage A classifies issue references only for the resolved tracker target, so in
  hidden mode a forge reference may come back as `ambiguous` rather than `issue-reference`
  (`src/shared/apply-source-detection.md:58-66`). Every non-`plan` Stage A result therefore gets
  the same usage stop. Read-only issue planning without tracker writes would be its own plan.
- **The decision record stays local (user decision 1).** The ledger below
  `.effective-flow/autopilot/` is the authoritative local record: it exists from `run-init` on and
  holds every decision and blocker. `pr-appendix` writes its appendix file only on `rendered`
  (`src/scripts/autopilot-core.mjs:2352-2420`), and a later decision withdraws its digest
  (`:40-48`). The report therefore names the appendix file only when the last `pr-appendix` call
  returned `rendered`. In hidden mode autopilot never passes `Appendix:` or `Keep draft:` to
  `pr`. `src/shared/pr-automation-lines.md` keeps refusing both lines in hidden mode as a second,
  independent barrier.
- **No helper change.** The only path on which autopilot calls `appendix-merge` itself is the
  appendix-only update. It runs only for an issue-source blocker with a plan pull request, or for an
  unchanged plan-only draft on a rerun (`src/shared/autopilot-blockers.md:12-15,55-65`,
  `src/shared/pr-automation-lines.md:26-33`). Both are unreachable in hidden mode. `run-init` keeps
  its `visibility` input as the _repository_ visibility (`public`/`private`/`unknown`,
  `VISIBILITIES` in `src/scripts/autopilot-core.mjs`), which is not overloaded. The orchestrator
  retains the `config-resolve` value `data.visibility` as `HIDDEN_MODE` and branches on it in prose.
- **Every plan helper reads the hidden plan below `RUNTIME_STATE_ROOT`.** Today `plan-reviewed` and
  `plan-copy-restore` receive `sourceRoot: <SOURCE_ROOT>` (`data.checkoutRoot`,
  `src/tools/autopilot.md:132-133,211-214,323-324`). A hidden plan exists only below
  `RUNTIME_STATE_ROOT` (`src/shared/worktree-integration.md:343-345`). A run started from a linked
  worktree would therefore get `NOT_FOUND` after review (`src/scripts/autopilot-core.mjs:1607-1631`),
  and mismatched roots would make the restore return `kept`/`source-root-mismatch`. In hidden mode
  every plan-reading call uses `RUNTIME_STATE_ROOT`. `plan-copy-restore` then returns
  `not-applicable`/`untracked`, because the plan has no HEAD tree entry
  (`src/scripts/autopilot-core.mjs:2674-2689`).
- **A hash-pinned read replaces the scored plan carry-over in hidden mode.** Under
  `reviewedPlanSha256`, the implementing workflow copies the reviewed plan into `EXECUTION_ROOT`
  and, when archival is blocked, commits the carried copy at its own path
  (`src/shared/scored-decisions.md:143-155`). The carry-over is keyed only on that hash and on
  differing roots, which always differ from the workflow's worktree, and under scored mode it
  overrides the general hidden exception. For a hidden plan it would commit
  `.effective-flow/plan/<file>.md`, a forge trace, while the hidden archival arm only works on the
  main-checkout copy (`src/shared/plan-archival.md:259-290`). In hidden mode the carry-over gets an
  explicit arm. It makes no copy and keeps the hash pin: before the first implementation step the
  plan below `RUNTIME_STATE_ROOT` must hash to `reviewedPlanSha256`, or the run records a
  `post-branch-failure` blocker. The worker reads the plan by its absolute path, and the plan is
  never committed.
- **The hidden archival runs only after a verified push (user decision 4).** Handback step 1 marks
  and moves the plan before the step 2 commit (`src/shared/worktree-integration.md:405-424`), which
  is before autopilot's pre-delivery steps and before `pr` (`src/tools/autopilot.md:257-288`). In
  hidden mode that copy is the only copy. A stop afterwards would leave the plan implemented and
  archived with no pull request: a local-only security finding, a delivery-base
  `post-branch-failure`, `pr-appendix` `blocked` or a failed push. A rerun would then fail. The
  hidden arm contributes nothing to the commit, so under scored mode in hidden mode the
  implementing workflow skips it at handback and reports the plan as pending archival. Autopilot
  runs the `plan-archival` hidden arm itself after `delivery-confirm`, then calls `delivery-record`.
  Every earlier stop leaves the plan open at its original path, so a rerun is a fresh run.
- **The delivery-base ceiling is forced to `full` (user decision 2).** Under effective `quick`, the
  autopilot delivery-base merge commit carries the trailer
  `Effective-Flow-Conflict-Validation: quick` (`src/shared/autopilot-delivery-conflict.md:92-98`).
  Hidden mode can reach `quick` (`src/scripts/config-resolve-core.mjs:1958-1963`). Neither `pr` nor
  the forge helper scans commit messages. The effective mode is derived from ceiling, candidate and
  effective value (`src/shared/merge-gate-conflict-resolution.md:227-253`), so the rule is written
  as a ceiling override. Step 6 of `autopilot-delivery-conflict` (`:79-85`) gets one substitution:
  in hidden mode the ceiling is `full`. Detection still runs for the report, the diagnostics record
  `full` with a hidden-mode reason, and the proposal line for `mergeGate.conflictValidation: quick`
  is suppressed. Git's default merge message stays free of the trailer. The change stays in
  `autopilot-delivery-conflict.md`, so `merge-gate-conflict-resolution.md` and its eval suite stay
  untouched. merge-gate has the same trace (it uses the same
  trailer in hidden mode, `src/shared/merge-gate-conflict-resolution.md:227-231,289-292`). That is
  pre-existing and out of scope here; it is recorded under "Assumptions and open points".
- **The outcome semantics of `pr-appendix` stay unchanged (user decision 3).** `withheld` (public
  security blocker, worktree location conflict) and `blocked` (appendix scan: secrets, absolute
  local paths, closing keywords, @mentions, markers) still end the run before any push. The scan
  also keeps secrets out of the local record, and a hit usually points at a real problem in the
  implementation.
- **No plan-only draft in hidden mode.** On a plan source the blocker path publishes the reviewed
  plan as a plan-only draft pull request (`src/shared/autopilot-blockers.md`, "Plan source:
  plan-only draft pull request"). A hidden plan must never reach the forge. In hidden mode that path
  is replaced by a local close: one `pr-appendix` call for a readable local record (any outcome
  continues the close), then no worktree, no branch, no push, outcome `no-pull-request`. The
  blockers stay in the ledger and the report.
- **A hidden-mode exception to the automation guardrails.** `docs/adr/automation-tool-category.md`
  makes it a guardrail that the pull request documents every decision and lists every blocker
  (`:43-44`), and it lists the only runs that end without a pull request (`:102-116`). Hidden mode
  moves the record out of the pull request and adds a new no-pull-request end state. The ADR gets an
  amendment that records this exception and the user's decision. The tool description, the intro of
  `src/tools/autopilot.md` (`:2,12-13`) and row S-PUB of `src/shared/scored-decisions.md` (`:245`)
  are updated to match.
- **The rest of the chain already supports hidden mode.** The plan-review autopilot file review
  resolves its root from the worktree that holds the plan
  (`src/shared/unattended-planning.md:157-160`, `src/tools/plan-review.md`). build, fix, refactor
  and docs follow their hidden arms for the worktree, the plan path, the archival and the skipped
  `plan-pr-continuation`. `pr` enforces the no-trace rule on branch, title and body
  (`src/tools/pr.md:173,351`), and the forced empty branch prefix covers branch names. `commit` has
  no hidden-mode check: commit messages are covered only by the prose rule handed on with the
  delegation (`src/shared/config-migration-edge-cases.md:23-26`). `Draft: requested` and `Completion: pr` work unchanged, because `pr` refuses only `Keep draft:`
  and `Appendix:` in hidden mode. Autopilot hands the no-trace rule on as `deliver` does
  (`src/shared/config-migration-edge-cases.md`) and keeps no second copy of it.

## Affected files

| File                                                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ---------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/tools/autopilot.md`                                                           | Frontmatter description and intro: the record is in the pull request, or local in hidden mode. Phase 1: replace the step 2 stop with retaining `HIDDEN_MODE` and loading the hidden fragment. Phases 3 to 5: root selection for `plan-reviewed`, `decision-extract`, `publication-metadata`, `delivery-record` and `plan-copy-restore`. Phase 4 step 4: no `Appendix:` handoff in hidden mode. After delivery: the deferred hidden archival before `delivery-record`. Phase 6: the ledger path, the appendix path only after `rendered`, the pending-archival line, and the new reason for no pull request. Update `contextBudget`. Keep rare branches in the lazy fragment. |
| `src/shared/autopilot-hidden-mode.md` (new, lazy)                                  | The hidden-mode rules at their decision points: the preflight usage stop for every non-`plan` Stage A result; `RUNTIME_STATE_ROOT` as Stage A and plan root; no `Appendix:`/`Keep draft:`; the deferred archival after `delivery-confirm`; local close in place of the plan-only draft; report lines. Loaded only when `HIDDEN_MODE` holds.                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/autopilot-blockers.md`                                                 | Plan-only draft section: one sentence before step 1 routing hidden mode to the local close in the hidden fragment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/autopilot-delivery-conflict.md`                                        | Step 6 substitution: in hidden mode the ceiling is `full`; record the hidden-mode reason; suppress the `quick` proposal line.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/shared/scored-decisions.md`                                                   | "Plan carry-over": hidden arm (no copy, hash check against `reviewedPlanSha256` before the first implementation step, absolute path read, never commit the plan). Handback under scored mode in hidden mode: skip the hidden archival and report the plan as pending archival. "Before `pr`": in hidden mode, no `Appendix:` line and no plan-path source reference. Row S-PUB: name the hidden local close beside the plan-only draft path.                                                                                                                                                                                                                                 |
| `docs/adr/automation-tool-category.md`                                             | Amendment: the hidden-mode exception to "the pull request documents every decision", and the hidden local blocker close as a further no-pull-request end state.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/user-guide/tools-automation.md`                                              | Replace "Hidden mode is not supported yet" with the supported scope: plan sources only; decision record local; no plan-only draft; full delivery-base validation; the architecture-fit score never sees open plans, because they are untracked.                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/developer-guide/configuration.md`                                            | In the "Hidden mode" section, one line on autopilot's behavior.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `test/autopilot-hidden-mode.test.mjs` (new)                                        | Autopilot-specific prose guards from Approach step 10.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/autopilot-core.test.mjs`                                                     | Unit cases for hidden-plan roots, with no helper change (Approach step 10).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `test/scored-decisions-contract.test.mjs`, `test/autopilot-delivery-base.test.mjs` | The carry-over hidden-arm guard and the hidden delivery-base ceiling guard, beside their existing contract tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `evals/` suites                                                                    | No change planned. Expected evidence debt in `build-context`, which loads every `tools/` and `scripts/` file (`evals/build-context/suite.config.mjs:21`). Run `pnpm eval <tool> verify` and report the debt.                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. **Preflight split.** In `src/tools/autopilot.md` Phase 1, retain `data.visibility` from the
   existing `config-resolve` call as `HIDDEN_MODE` (`true` for `hidden`). Replace step 2 with:
   when `HIDDEN_MODE` holds, load the hidden fragment. Stage A still runs, with
   `RUNTIME_STATE_ROOT` as the `cwd` of `plan-reference-resolve`, the root that holds the hidden
   `plan.dir`. `plan` continues. Every other result (`issue-reference`, `ambiguous`, `none`,
   `review-report`) stops before `run-init` with one usage message: hidden mode supports only plan
   files below the hidden plan directory (named with its path), and the usage form is
   `autopilot <plan-file>`. No run, claim or ledger is created, and preflight still writes nothing.
2. **Plan source location.** Hidden `plan.dir` resolves against `RUNTIME_STATE_ROOT`, as
   `plan-numbering` and `apply-plan` already do. Step 7's checks (below `<plan.dir>/`, not under
   archive, one open status line, one routable workflow line, SHA-256) run on that path. `run-init`
   receives the repository-relative `planPath` `.effective-flow/plan/<file>.md`, which
   `relativePath` accepts (`src/scripts/autopilot-core.mjs:332,792`).
3. **Plan helper roots.** In hidden mode:
   - `plan-reviewed` and `plan-copy-restore` get `sourceRoot: <RUNTIME_STATE_ROOT>`;
   - `decision-extract` gets the absolute plan path below `RUNTIME_STATE_ROOT`;
   - `publication-metadata` gets `cwd: <RUNTIME_STATE_ROOT>`.

   `plan-copy-restore` is expected to return `not-applicable`/`untracked`. Phase 6 reports it
   without a "kept" warning.

4. **Hash-pinned read instead of carry-over.** Add the hidden arm to "Plan carry-over" in
   `src/shared/scored-decisions.md`. The implementing workflow does not copy the reviewed plan into
   `EXECUTION_ROOT`. Before the first implementation step it requires the plan below
   `RUNTIME_STATE_ROOT` to hash to `reviewedPlanSha256`; a mismatch is a `post-branch-failure`
   blocker. Workers read the plan by absolute path, and the plan is never committed.
5. **Deferred archival.** Under scored mode in hidden mode, the implementing workflow skips the
   `plan-archival` hidden arm at handback step 1 and reports the plan as pending archival. After
   `delivery-confirm`, autopilot runs the hidden arm itself in the main checkout: mark implemented,
   then the no-clobber move. Without a verified push it never runs, and the plan stays open.
6. **Delivery record.** After that archival, `delivery-record` gets the repository-relative archive
   path `.effective-flow/plan/archive/<file>.md` (the form `archivePathFor(planPath)` expects,
   `src/scripts/autopilot-core.mjs:330-344,1641-1655`), even when the hidden arm reports an
   absolute path. A stop of the hidden arm (collision or tracked path) counts as unarchived and gets
   `unarchived: true`. The report then says the hidden plan is still open and unarchived, so a later
   rerun would implement it again.
7. **Appendix handoff.** Phase 4 step 4: in hidden mode, still make the `pr-appendix` call. On
   `rendered`, hand **no** `Appendix:` line to `pr`. `withheld` and `blocked` end the run as today.
   "Before `pr`" also hands no plan-path source reference in hidden mode.
8. **Delivery base.** Step 6 of `autopilot-delivery-conflict` gets the hidden substitution: the
   ceiling is `full`. Detection still runs, the diagnostics record `full` with a hidden-mode reason,
   and no `mergeGate.conflictValidation: quick` proposal line is emitted. Step 10 therefore keeps
   Git's default merge message. The report's delivery-base line names `full (hidden mode)`.
9. **Blocker path and report.** Every blocker that would take the plan-only draft path closes
   locally in hidden mode instead: one `pr-appendix` call for a readable local record, whose outcome
   (including `blocked` or `withheld`) does not change the close; then no `git worktree add`, no
   branch, no push, `run-close` with `no-pull-request`. The appendix-only update cannot occur in
   hidden mode; the fragment states that once. Phase 6 adds, in hidden mode:
   - the ledger path below `.effective-flow/autopilot/` (relative to the project root) as the
     authoritative decision record, plus the appendix file path only when the last `pr-appendix`
     returned `rendered`, with one line saying the record was deliberately not published;
   - the no-pull-request reason "blocker closed locally (hidden mode)";
   - the archival state: archived after the push, still open (no push), or open and unarchived (the
     hidden arm stopped).
10. **Docs and guards.** Update the ADR, the user guide and the configuration guide. Add tests that
    name the invariant each one protects (AGENTS.md "Writing prompt text", point 5).

- Prose guards in `test/autopilot-hidden-mode.test.mjs`:
  - autopilot's hidden branch never emits `Appendix:` or `Keep draft:`;
  - every non-`plan` Stage A result in hidden mode stops before `run-init`;
  - hidden mode never takes the plan-only draft path;
  - the hidden archival runs only after `delivery-confirm`.
- Prose guard in `test/scored-decisions-contract.test.mjs`: the hidden carry-over arm checks the
  reviewed hash and never copies or commits the plan.
- Prose guard in `test/autopilot-delivery-base.test.mjs`: the hidden delivery-base ceiling is
  `full`.
- `pr-automation-lines` refusing both lines in hidden mode is already guarded
  (`test/scored-decisions-contract.test.mjs:611`); no second guard.
- Unit cases in `test/autopilot-core.test.mjs`:
  - `run-init` with `planPath` `.effective-flow/plan/x.md`;
  - `plan-reviewed` with `sourceRoot` set to a main checkout that holds the untracked plan;
  - `plan-copy-restore` returning `not-applicable`/`untracked`;
  - `delivery-record` with the hidden archive path.

11. **Context budget.** Rebuild with `node build.mjs`. Set the `contextBudget` of
    `src/tools/autopilot.md` from the "Always-loaded core" report, at most ten lines of headroom.

### Edge cases

- **A hidden-mode run with a plan file at the standard `docs/plan/` path** (left over from before
  hidden setup): it is outside the hidden `plan.dir`. The usage stop rejects it and names the hidden
  plan directory.
- **Tracked `.effective-flow/` content or a missing `info/exclude` entry:** `config-resolve` and
  setup own that check. Autopilot relies on `data.visibility`.
- **A public security blocker in hidden mode:** `pr-appendix` returns `withheld`. The run ends
  before any push, as in standard mode, and the report carries only the report path and finding ID.
- **An appendix scan hit in hidden mode:** `blocked` ends the run before any push (user decision 3).
  The report names the blocker kind.
- **A hidden run started from a linked worktree:** every plan root is `RUNTIME_STATE_ROOT`, so the
  plan is found. The implementing workflow creates its own worktree as in standard mode.
- **Capacity wait:** unchanged. Nothing reaches the forge, and the re-entry line works in both
  modes.
- **A rerun on the same plan after a hidden-mode blocker:** nothing was published, and the deferred
  archival never ran, so the plan is still open at its path. The rerun is a fresh run on the plan.
- **A stop of the deferred hidden archival after a successful push:** the pull request exists, and
  the plan stays open and unarchived. The report says so, so the user archives it by hand instead
  of rerunning it.
- **The hidden plan changes between review and implementation:** the hash check of the hidden
  carry-over arm records a `post-branch-failure` blocker before the first implementation step.
- **Architecture fit:** the leaf reads only the `<head-oid>` tree, where `.effective-flow/plan/` is
  never tracked, so open plans drop out of the score. This limitation is accepted and documented,
  and the leaf still never reads a working tree.
- **Cleanup:** `cleanup-autopilot-ledgers` works from `RUNTIME_STATE_ROOT`, and a `no-pull-request`
  ledger needs no forge read. A closed hidden ledger is pruned without a hidden-specific rule.

## Acceptance criteria

- [ ] `src/tools/autopilot.md` no longer contains the blanket hidden-mode stop. With
      `visibility: hidden`, a plan source passes preflight. Every non-`plan` Stage A result stops
      before `run-init` with a reason that names `autopilot <plan-file>` and the hidden plan
      directory.
- [ ] In hidden mode, `plan-reviewed`, `plan-copy-restore`, `decision-extract`,
      `publication-metadata` and `delivery-record` use the plan below `RUNTIME_STATE_ROOT`. Unit
      tests show `plan-reviewed` succeeding and `plan-copy-restore` returning
      `not-applicable`/`untracked` for an untracked hidden plan.
- [ ] In hidden mode, no autopilot step emits `Appendix:` or `Keep draft:` to `pr`, hands a plan-path
      source reference to `pr`, or takes the plan-only draft path. A plan-source blocker closes with
      `no-pull-request`. Prose tests guard this.
- [ ] The hidden carry-over arm in `scored-decisions.md` checks the plan against
      `reviewedPlanSha256` before the first implementation step and never copies or commits the
      plan. The hidden delivery-base ceiling is `full`, so its merge commit carries no
      `Effective-Flow-Conflict-Validation` trailer. Prose tests guard both.
- [ ] In hidden mode the plan archival runs only after `delivery-confirm`. A stop before a verified
      push leaves the plan open at its original path. A prose test guards this.
- [ ] `pr-appendix` still runs in hidden mode, and `withheld`/`blocked` still end the run before any
      push.
- [ ] The Phase 6 report in hidden mode names the ledger path below `.effective-flow/autopilot/`, the
      appendix path only after a `rendered` result, the archival state and, without a pull request,
      the reason "blocker closed locally (hidden mode)".
- [ ] `docs/adr/automation-tool-category.md`, `docs/user-guide/tools-automation.md`,
      `docs/developer-guide/configuration.md`, the autopilot frontmatter description and row S-PUB
      describe the hidden-mode behavior. No document still says hidden mode is unsupported.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass, in CI
      order, with `contextBudget` updated.
- [ ] Post-merge (maintainer): in a hidden-mode checkout, `effective-flow autopilot <plan-file>` opens a
      draft pull request. Its branch, commit messages, title and body contain neither
      "effective-flow"/"Effective Flow" nor `.effective-flow/` nor an appendix marker. The local
      ledger exists, and the plan is archived in the main checkout.

## Validation plan

- Prose contract tests for the six guards in Approach step 10, in the three named test files.
- Unit tests in `test/autopilot-core.test.mjs` for the four hidden-plan root cases in Approach
  step 10.
- `pnpm eval build-context verify`, plus `verify` for any other suite whose loaded sources change.
  Report the expected `build-context` evidence debt as visible debt, per the pragmatic test and
  release policy.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Manual post-merge run as in the last acceptance criterion.

## Assumptions and open points

- Assumption: issue sources stay out of scope in hidden mode. Hidden mode's tracker pin makes the
  claim, Issue Buddy and the plan pull request impossible. A later read-only issue path would be its
  own plan.
- Assumption: the heading "Autopilot record" and the decision text are harmless locally. Because
  they never reach the forge in hidden mode, renaming them is not needed.
- Assumption: commit messages written by the implementing workflow are covered only by the
  handed-on prose no-trace rule. `commit` has no mechanical hidden-mode check, and only the manual
  post-merge criterion verifies them. A mechanical check would be its own change.
- Assumption: merge-gate's own `Effective-Flow-Conflict-Validation: quick` trailer in hidden mode is
  a pre-existing trace outside this plan. It should be captured separately (`effective-flow capture`),
  since its fix (forced `full` or a neutral trailer key) affects merge-gate and `quick-marker-scan`.

## Plan review

**Result:** Approved

### Summary

Internal review and deep interactive review together.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    3 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    1 |
| Error cases     |        0 |         3 |    5 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    3 |

### Findings

Internal review:

- Error cases / Architecture, Important: `plan-reviewed` and `plan-copy-restore` received
  `SOURCE_ROOT`, but a hidden plan exists only below `RUNTIME_STATE_ROOT`. Incorporated: every plan
  helper root is `RUNTIME_STATE_ROOT` in hidden mode (Approach step 3), with unit cases.
- Architecture / Data protection, Important: the scored plan carry-over could commit
  `.effective-flow/plan/<file>.md` when archival is blocked. Incorporated: a hidden carry-over arm
  that never copies or commits the plan (Approach step 4).
- Data protection, Important: under `quick`, the delivery-base merge commit carried the
  `Effective-Flow-Conflict-Validation: quick` trailer to the forge. Incorporated per user decision:
  forced `full` in hidden mode (Approach step 7). The merge-gate counterpart is recorded as
  out of scope.
- Architecture / Maintainability, Important: the automation ADR guardrails, the tool description and
  row S-PUB assumed the record is in the pull request. Incorporated: ADR amendment and matching
  updates.
- Error cases, Note: in hidden mode Stage A may return `ambiguous` instead of `issue-reference`.
  Incorporated: one usage stop for every non-`plan` result.
- Scope / Data protection, Note: "Before `pr`" handed the plan path as source reference.
  Incorporated: no plan-path reference in hidden mode.
- Error cases, Note: keeping `blocked` as a stop was not argued. Decided by the user: keep the stop
  (Architecture decisions).
- Architecture, Note: the `hiddenMode` helper decision was deferred although the evidence settles
  it. Incorporated: no helper change.
- Error cases, Note: `delivery-record` expects the repository-relative archive path. Incorporated
  (Approach step 5).
- Testability, Note: helper root claims lacked unit coverage. Incorporated (Approach step 9).
- Architecture, Note: the architecture-fit score never sees untracked hidden plans. Incorporated as a
  documented limitation.
- Maintainability, Note: Phase 6 lacked a reason for the hidden local close. Incorporated
  (Approach step 9).

Deep interactive review:

- Error cases, Important: the hidden archival moved the only plan copy before the pre-delivery
  steps and `pr`, so a later stop left an implemented, archived plan with no pull request.
  Decided by the user: defer the hidden archival until after `delivery-confirm` (Approach step 5).
- Error cases, Important: the report named an appendix file that only exists after `rendered` and
  can be stale. Incorporated: the ledger is the authoritative record, the appendix is named only
  after `rendered`, and the local close makes one `pr-appendix` call.
- Security, Important: the hidden carry-over arm dropped the reviewed-plan hash check.
  Incorporated: hash check before the first implementation step (Approach step 4).
- Architecture, Note: "effective `full`" had no point where it takes hold. Incorporated as a
  ceiling override in step 6 of `autopilot-delivery-conflict`, with the proposal line suppressed.
- Data protection, Note: `commit` does not enforce the no-trace rule. Incorporated: corrected claim
  and an assumption on prose-only coverage.
- Error cases, Note: Stage A needed `RUNTIME_STATE_ROOT` as its root, and the usage message needed
  the hidden plan directory. Incorporated (Approach step 1).
- Testability, Note: the expected `build-context` evidence debt was not named, and one guard
  duplicated an existing test. Incorporated.
- Maintainability, Note: two citations were wrong. Corrected.
- Error cases, Note: a stopped hidden archival after a pull request left the plan open unreported.
  Incorporated: report line and edge case.
- Maintainability, Note: a hidden-arm stop was not mapped to `unarchived`. Incorporated
  (Approach step 6).

## Open points

- No open points.

## Build completion

**Requirement:** implemented as planned. Autopilot runs a plan source in hidden mode to a draft pull
request and leaves no Effective Flow trace. Every other source stops in hidden mode with a usage
message that names the plan-file form and the hidden plan directory.

**Architecture decisions:** all four user decisions are implemented. The hidden-mode rules live in
the new lazy fragment `src/shared/autopilot-hidden-mode.md`, which only a hidden run loads. One
deliberate deviation from the plan: after the deferred hidden archival, autopilot calls
`delivery-record` and then `delivery-confirm` a second time with the same `headOid`, because
`delivery-record` replaces the ledger's delivery entry while `delivery-confirm` merges into it. A
unit test pins this behavior. The review added one more owner edit:
`src/shared/worktree-integration.md` handback step 1 now hands the hidden archival to the caller
under an Automation caller's scored decision mode.

**Affected files:**

- `src/tools/autopilot.md`, `src/shared/autopilot-hidden-mode.md` (new),
  `src/shared/autopilot-blockers.md`, `src/shared/autopilot-delivery-conflict.md`,
  `src/shared/scored-decisions.md`, `src/shared/worktree-integration.md`
- `src/scripts/autopilot-core.mjs` (doc comment only)
- `docs/adr/automation-tool-category.md` (amendment 2026-12-05), `docs/user-guide/tools-automation.md`,
  `docs/developer-guide/configuration.md`, `docs/developer-guide/build-system.md`
- `test/autopilot-hidden-mode.test.mjs` (new), `test/autopilot-core.test.mjs`,
  `test/autopilot-delivery-base.test.mjs`, `test/scored-decisions-contract.test.mjs`

**Implementation details:** `contextBudget` of `src/tools/autopilot.md` is 551 (546 built lines).
No helper logic changed.

**Test results:**

- Full suite in CI order through the project runner before the review corrections:
  `pnpm agent:check` passed; `pnpm test` ran 7870 tests, 7773 passed, 96 skipped, 1 failed. The
  failure was the worktree-creation-site guard in `test/workflow-contracts.test.mjs`, triggered by
  new wording in the hidden fragment, and was repaired.
- Final targeted validation after the corrections: `pnpm agent:check` passed; 2871 tests of the 23
  affected test files passed with no failure; `node build.mjs` passed; `pnpm test:distribution`
  passed.

**Pending post-merge criteria:**

- Post-merge (maintainer): in a hidden-mode checkout, `effective-flow autopilot <plan-file>` opens a
  draft pull request. Its branch, commit messages, title and body contain neither
  "effective-flow"/"Effective Flow" nor `.effective-flow/` nor an appendix marker. The local ledger
  exists, and the plan is archived in the main checkout. — pending

**Review result:** one review pass and one scoped re-check; all findings fixed, none open. No
external review report.

## Review findings

**Date:** 2026-12-05
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    12 |
| Open / Not implemented |     0 |
