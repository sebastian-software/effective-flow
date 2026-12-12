# Let fix, deliver and pr target a named base branch without a plan

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #986

## Requirement

Today only a plan's `**Base branch:**` header can move a run off `delivery.baseBranch`
(`origin/develop` in this repository). `fix`, `deliver` and `pr` without a plan read the
configuration alone. Small follow-ups on a long-lived integration branch rarely have a plan: #984
and #985 targeted `effective-flow/2.0-integration` and were built by hand with the base passed
straight to pull-request creation, so none of the tools' checks ran.

Goal: the user names the base branch when starting `fix`, `deliver` or `pr`. `fix` and `deliver`
create the delivery branch from that base; all three compute the commit range against it and open
the pull request against it. Without the argument nothing changes.

Decisions made in this planning run:

- **Spelling.** A control line `Base branch: origin/<branch>` on its own line of the user's
  invocation, the same in all three tools. It follows the existing `Key: value` control-line
  convention and mirrors the plan header label without its bold markup.
- **Remote bases only.** The argument always names an `origin` branch, and `pr` can only push to and
  target `origin`. When the argument resolves on the local arm (`resolved` or
  `resolved-substituted`, the case without an `origin` remote), all three tools stop before any
  write. This also covers `deliver` with `delivery.completion: merge`: the argument never selects
  the local-merge path, and the `fetch-required` pull-request path works as today.
- **`fix` completion.** The argument counts as current-run pull-request intent: it selects the `pr`
  completion action and the run reports once that this overrides a configured `merge` or `branch`.
  An explicit affirmative `merge` or `branch` directive in the same invocation is two simultaneous
  actions: ask once, and stop before any write if unresolved.
- **Harness worktrees.** When `harness-branch-reuse` returns `existing` for the argument's base, the
  run takes the partial-diff path and creates a fresh delivery branch from the named base. It never
  offers to deliver the existing harness branch against that base.
- **`deliver` committed-range route.** It resolves its range base with the argument and hands `pr`
  the complete typed pair, like `deliver`'s main path.
- **Resume.** The `deliver` ledger records the argument and the resolved base ref. A resumed
  invocation whose line differs from the recorded argument, or that carries a line when the ledger
  recorded none, stops naming both values.
- **No `Base source:` handoff line.** `pr` names the source only on a direct invocation; `fix` and
  `deliver` name it in their own reports.

Workflow: Feature (`effective-flow build`). This is additive user-facing behaviour, a new helper
input with a new `source` value, two ledger fields, prose contracts in three tools and their
fragments, tests and docs. It ships on `develop` as a `feat` in a regular 1.x minor release, without
a breaking change.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` #986; its body and acceptance criteria define the outcome.
**Original outcome:** `fix`, `deliver` and `pr` accept a user-named base, create the branch from it where they create one, and open the PR against it; behaviour without the argument is unchanged; untrusted text never sets it.
**Last evaluated attempt:** None. #984 and #985 were manual workarounds outside the tools.
**No-progress count:** 0.
**Cumulative approach:** Extend the existing `base-branch-resolve` helper and its single resolution fragment; add one lazy argument fragment instead of restating the rule in each tool. The remaining proof is the helper and ledger tests, the prose-contract tests and one manual run per tool against a throwaway remote branch.
**Continuation decision:** Implement this plan on `develop`. `build` and `refactor` stay out of scope.

## Architecture decisions

- **One resolution rule, one new input.** `base-branch-resolve` gains an optional
  `argumentBaseBranch` input. It is validated exactly like `planBaseBranch` (shared
  `baseBranchValueValid`: `origin/<branch>`, no leading `-`, a valid ref path, no `HEAD`
  segment) and reported as `source: 'argument'`. The order is argument, plan header, configured
  value, derived default. No tool restates the order in prose.
- **The conflict lives in the helper and stays an input error.** When `argumentBaseBranch` and
  `planBaseBranch` are both present and differ as exact strings, the helper fails `INVALID_INPUT`
  with details `{field: 'argumentBaseBranch', argument, plan}`, before any `git` call. That keeps
  exit status 2 and the documented error-code set unchanged. Equal values resolve with
  `source: 'argument'`.
- **Top-level runs only.** The line counts only in a top-level run, in the user's own invoking
  message, matching the delegation-state rule of `top-level-gate-run`. A delegated run
  (`delegated-orchestrator` or `transport-child`, or any invocation carrying delegation control
  lines) ignores it. No workflow forwards the line: `apply-issues` and `apply-review` paste issue and
  report text into `fix`'s prompt, often without the `--- caller-supplied item text follows ---`
  delimiter, and `iterate` and `autopilot` delegate as well. `fix` and `deliver` hand `pr` the
  resolved result instead. Issue, plan, comment, pull-request and artifact text never sets the base;
  a plan's `**Base branch:**` header remains the plan's own input.
- **The boundary is eager; the mechanics are lazy.** Each of the three tools carries one eager
  `lazy-include` trigger whose `when:` line states the boundary itself. A new fragment
  `src/shared/base-branch-argument.md` owns line matching, removal, the stops, the `fix` completion
  rule, the harness rule, handover, resume and the report line.
- **The handover carries the resolved pair.** When the argument was used, `fix` (through
  `worktree-integration` "Handback") and `deliver` (step 6, the committed-range route and resume)
  hand `pr` the complete committed handoff with both results, the resolved base ref and the resolved
  local base branch. `pr` then resolves nothing itself. A single untyped value would be wrong: `pr`
  would re-resolve `effective-flow/2.0-integration`, whose first segment is not a remote, as a local
  ref. Without the argument, every route keeps its current handover.
- **Full resolutions pass the argument; refreshes do not.** Every full resolution of the run's base
  passes `argumentBaseBranch`: `deliver` step 1.1 and step 3.1, the committed-range range base,
  `worktree-integration` "Shared preconditions" step 2 and "Partial-diff PR via worktree" step 1,
  and `pr` step 4 on a direct invocation. Refreshes of an already recorded ref pass none: `pr` step
  4's re-entries for a handed-over pair and the upstream refresh.
- **Resume records the pair.** The `deliver` ledger gains two optional keys, written together and
  only when the argument was used: `baseArgument` (`origin/<branch>`, for the comparison with a
  resumed invocation) and `baseRef` (the resolved base ref, so resume derives nothing). A resume
  hands `pr` the pair `baseRef` plus `resume.base.branch`. An older helper refuses a ledger with the
  new keys (`keys`), which fails closed.
- **No router change.** `SKILL.md` keeps passing arguments through unchanged; each tool removes the
  line itself through the fragment.

## Affected files

| File                                                                             | Description                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/effective-flow-mechanics-core.mjs`                                  | `baseBranchResolve`: accept `argumentBaseBranch`, validate it, add `source: 'argument'`, fail `INVALID_INPUT` on a differing plan value; update the header comment                  |
| `src/scripts/effective-flow-state-ledger-core.mjs`                               | Optional keys `baseArgument` and `baseRef`; rewrite the single-optional-key check in `ledgerProblem` into a set of optional keys                                                    |
| `src/scripts/effective-flow-state-recovery-core.mjs`                             | `ledger init` input validation and the `resume` / `resume-check` outputs carry the two keys                                                                                         |
| `src/shared/worktree-partial-diff-recovery.md`                                   | Document the two keys in the `ledger init` call shape and the resume fields                                                                                                         |
| `src/shared/base-branch-argument.md`                                             | New lazy fragment: line shape, removal, stops, `fix` completion rule, harness rule, handover, resume rule, report line                                                              |
| `src/shared/base-branch-resolution.md`                                           | Step 1: a full resolution passes `argumentBaseBranch` when the run has a trusted argument; refreshes pass none; a local-arm outcome for the argument stops                          |
| `src/shared/worktree-integration.md`                                             | "Shared preconditions" step 2 and "Partial-diff PR via worktree" step 1 pass the argument; completion intent treats it as `pr` intent; `existing` reuse takes the partial-diff path |
| `src/shared/harness-branch-reuse.md`                                             | `existing` with a base argument goes to the partial-diff path, not shared precondition 3                                                                                            |
| `src/tools/fix.md`                                                               | Eager trigger line with the boundary; Phase 5 report names base and source when the argument was used                                                                               |
| `src/tools/deliver.md`                                                           | Eager trigger line; steps 1.1 and 3.1 pass the argument; step 4.6 records the two ledger keys; step 6 hands over the typed pair; step 7 report names the source                     |
| `src/shared/deliver-committed-range.md`                                          | Range base resolves with the argument; with the argument, `pr` gets a committed handoff with the typed pair instead of a plain direct invocation                                    |
| `src/shared/deliver-partial-diff-resume.md`                                      | Resume compares the recorded `baseArgument` with the invocation's line and hands `pr` the recorded pair                                                                             |
| `src/tools/pr.md`                                                                | Eager trigger line; Inputs and step 1 record the argument instead of `delivery.baseBranch` on a direct invocation; step 4 resolves through it; report names base and source         |
| `src/tools/{fix,deliver,pr}.md` and every other includer of the edited fragments | `contextBudget` lines updated from the `node build.mjs` report                                                                                                                      |
| `test/effective-flow-mechanics-git.test.mjs`                                     | Precedence, `source: 'argument'`, conflict, equal values, invalid values for `argumentBaseBranch`                                                                                   |
| `test/effective-flow-mechanics.test.mjs`                                         | Fake-runner coverage: allow-list and the conflict envelope with no `git` call                                                                                                       |
| `test/effective-flow-state-ledger.test.mjs`                                      | The two keys accepted, validated and round-tripped, alone and with `completion`; the invariant "completion is the single optional top-level key" becomes the set of optional keys   |
| `test/effective-flow-state-resume.test.mjs`                                      | `resume` / `resume-check` return the two keys; ledgers without them unchanged                                                                                                       |
| `test/workflow-contracts.test.mjs`                                               | Prose invariants listed in Approach step 11; adjust the existing `base-branch-resolution` exact-prose assertion                                                                     |
| `docs/user-guide/tools-implement.md`                                             | `fix`: the argument with an example and its PR intent                                                                                                                               |
| `docs/user-guide/tools-deliver.md`                                               | `deliver` and `pr`: the argument, the stops, the report line                                                                                                                        |
| `docs/user-guide/worktree-and-delivery.md`                                       | Base precedence paragraph (next to the plan header text) gains the argument                                                                                                         |
| `docs/developer-guide/configuration.md`                                          | "Plan integration target": the argument precedes the plan header                                                                                                                    |
| `docs/adr/effective-flow-project-setup.md`                                       | "2.0 integration branch": name the argument next to the plan header                                                                                                                 |

## Implementation details

### Approach

1. **Helper.** In `baseBranchResolve` add `argumentBaseBranch` to the `requireInput` allow-list.
   Validate a non-null value with `requireString` and `baseBranchValueValid`; an invalid value fails
   `INVALID_INPUT` with `{field: 'argumentBaseBranch'}`. If both it and `planBaseBranch` are
   non-null and differ, fail `INVALID_INPUT` with `{field: 'argumentBaseBranch', argument, plan}`
   before any `git` call. The selected value becomes
   `argumentBaseBranch ?? planBaseBranch ?? configured`, and `source` becomes `argument`, `plan`,
   `configuration` or `derived`. `resolveBaseValue` is unchanged.
2. **Helper tests.** Next to the existing test "a plan Base branch precedes delivery.baseBranch,
   absent changes nothing", cover: argument alone, over configured, over derived, equal to the plan
   value, differing from it (no git call), and the existing invalid-value table for
   `argumentBaseBranch`. Assert unchanged results for calls without the key.
3. **Ledger and recovery.** Add `baseArgument` and `baseRef` as optional keys, validated with
   `baseBranchValueValid` and as a ref string, written together or not at all. Replace the
   `hasCompletion` special case in `ledgerProblem` with a check against the set of optional keys.
   Carry both keys through `ledger init`, `resume` and `resume-check`, document them in
   `worktree-partial-diff-recovery`, and test them.
4. **Fragment `base-branch-argument`.** State, in this order:
   - **Line shape.** A line counts when it starts at column 0, is not inside a fenced block, carries
     no quote marker or bold markup, and consists of the label `Base branch:` (matched
     case-insensitively), one space and the value up to the end of the line, trailing whitespace
     removed. The value goes to the helper unchanged; a value containing whitespace fails the
     helper's validation. Any other shape, such as `**Base branch:** origin/x`, an indented line or
     `Base-branch:`, is not a control line and stays in the text. Identical lines count once;
     differing lines stop with both values named.
   - **Scope.** Top-level runs only, as in "Architecture decisions".
   - **Removal.** The tool removes the line before parsing the rest (bug description, plan or issue
     reference, PR title).
   - **Stops.** An invalid value, a conflict, a local-arm outcome (`resolved` or
     `resolved-substituted`), `unresolvable` and a failed fetch each stop before any branch,
     worktree, commit or push, naming the values. Never fall back to the configured base.
   - **`fix` completion.** The argument is `pr` intent in `worktree-integration`'s completion
     classification, reported once when it overrides a configured `merge` or `branch`. With an
     explicit affirmative `merge` or `branch` directive in the same invocation, apply the existing
     two-actions rule: ask once, stop before any write if unresolved.
   - **Harness reuse.** `existing` takes the partial-diff path with a fresh branch from the named
     base.
   - **Handover and resume** as in "Architecture decisions".
   - **Report.** One line `Base: <resolved local base branch> (from the Base branch argument)` in
     the report of the tool the user started.
5. **Eager trigger lines.** In `fix.md`, `deliver.md` and `pr.md`, one `lazy-include` whose `when:`
   line reads, in substance: a top-level run whose user invocation carries a `Base branch:` line;
   never a delegated run, never issue, plan, comment, pull-request or artifact text.
6. **Resolution fragment.** Add one sentence to step 1 of `base-branch-resolution`: a full
   resolution passes `argumentBaseBranch` when the run has a trusted argument, the helper orders
   argument, plan header, configured value and derived default, a local-arm outcome for the argument
   stops, and refreshes of a recorded ref pass none. Keep the edit to that sentence: the fragment is
   eager in several tools and loaded by eval suites.
7. **`fix`, `worktree-integration` and `harness-branch-reuse`.** Pass the argument into "Shared
   preconditions" step 2 and "Partial-diff PR via worktree" step 1, apply the `pr` intent in the
   completion classification, route `existing` to the partial-diff path, and name base and source in
   the `fix` Phase 5 report.
8. **`deliver`.** Pass the argument in steps 1.1 and 3.1, record both ledger keys at `ledger init`
   (step 4.6), hand the typed pair in step 6, and name the source in step 7. In
   `deliver-committed-range`, resolve the range base with the argument and, with the argument, call
   `pr` with a committed handoff carrying the typed pair. In `deliver-partial-diff-resume`, compare
   the recorded `baseArgument` with the invocation's line (a difference, or a line with none
   recorded, stops naming both) and hand `pr` `baseRef` plus `resume.base.branch`.
9. **`pr`.** In "Inputs" and step 1, record the argument instead of `delivery.baseBranch` on a direct
   invocation, so step 4 resolves "the value step 1 recorded" through it. Name base and source in
   the report on a direct invocation.
10. **Budgets.** Run `node build.mjs`, read the "Always-loaded core (lines/budget)" report and set
    each affected `contextBudget` to its built count plus at most ten lines.
11. **Contract tests.** Add invariants to `test/workflow-contracts.test.mjs`, each naming what it
    protects: the top-level-only boundary in all three trigger lines; a delegated `fix` ignores the
    line; the typed-pair handover from `fix`, `deliver` step 6, the committed-range route and resume;
    the local-arm stop; the `fix` `pr` intent and the two-actions stop; `existing` reuse goes to the
    partial-diff path; full resolutions pass the argument and refreshes do not; the resume comparison.
12. **Docs.** Update the pages under "Affected files". The ADR sentence "every other run still
    starts from and targets `develop`" becomes "every other run without a Base branch argument …".

### Edge cases

- Argument and plan header equal: proceeds with `source: argument`.
- Argument and plan header differ: `INVALID_INPUT` conflict, stop before any write, both values named.
- Differing `Base branch:` lines in one invocation: stop, both values named. Identical lines count once.
- `base branch: origin/x`: matched. `**Base branch:** origin/x`, an indented or quoted line, `Base-branch:`: not a control line.
- Value without `origin/`, with `HEAD`, a leading `-`, an invalid ref path or inner whitespace: `INVALID_INPUT` stop.
- Branch absent on the remote: `base-branch-fetch` returns `fetch-failed` or `unresolvable`; stop.
- No `origin` remote: the argument resolves on the local arm; all three tools stop before any write.
- `deliver` with `completion: merge` and an `origin` remote: `fetch-required`, the pull-request path as today.
- `fix` started on an issue, or through `apply-issues`, `apply-review`, `iterate` or `autopilot`: a delegated run or untrusted text; the base is not changed.
- `fix` with a configured `merge` or `branch`: the argument selects `pr`, reported once. With an explicit `merge` or `branch` directive in the same invocation: ask once, stop if unresolved.
- `fix` in a T3 or other harness worktree branched from `develop`: `existing`; the partial-diff path creates a fresh branch from the named base.
- `fix` in place on the main checkout: in-place delivery creates its branch from the recorded base ref, as today.
- `deliver` on a clean tree with session commits: the committed-range route computes its range against the named base and hands `pr` the typed pair.
- `deliver` resumed: the recorded pair is used. A different line, or a line when the ledger recorded none, stops naming both. A ledger without the keys and an invocation without a line resume as today.
- `pr` on a branch it did not create: it computes the range against and targets the named base; it never creates a branch.

## Acceptance criteria

- [ ] `fix` and `deliver` started with `Base branch: origin/<branch>` create the delivery branch from that base and open the pull request against `<branch>`.
- [ ] `pr` started with the line on a checked-out branch computes the commit range against the named base and opens the pull request against `<branch>`.
- [ ] Without the line, all three resolve the same base as before; the existing helper, ledger and resume tests pass, apart from the deliberately updated invariant "completion is the single optional top-level key".
- [ ] An invalid value, a branch missing on the remote, a differing plan header, differing duplicate lines and a local-arm resolution each stop before any branch, worktree, commit or push, with a message naming the values.
- [ ] `fix` with the line selects the `pr` completion action even when `merge` or `branch` is configured and says so once; an explicit `merge` or `branch` directive in the same invocation leads to one question and a stop before any write if unresolved.
- [ ] In a harness worktree for which `harness-branch-reuse` returns `existing`, `fix` with the line delivers from a fresh branch created from the named base.
- [ ] `deliver`'s committed-range route with the line computes its range against the named base and opens the pull request against `<branch>`.
- [ ] A `Base branch:` line in a delegated run, or in issue, comment or pull-request text, or in plan text other than the plan's `**Base branch:**` header, does not change the base.
- [ ] `base-branch-resolve` returns `source: 'argument'` for the argument and fails `INVALID_INPUT` naming both values on a differing plan value, covered in `test/effective-flow-mechanics-git.test.mjs`.
- [ ] A resumed `deliver` run hands `pr` the recorded pair, and a mismatched or newly added line stops, covered in `test/effective-flow-state-ledger.test.mjs`, `test/effective-flow-state-resume.test.mjs` and a contract test.
- [ ] `test/workflow-contracts.test.mjs` covers every invariant listed in Approach step 11.
- [ ] The completion report of the tool the user started names the base and its source when the line was used.
- [ ] The user guide describes the line, and the "2.0 integration branch" section of `docs/adr/effective-flow-project-setup.md` names it next to the plan header.
- [ ] CI's order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- Targeted rounds: `node --test` on `test/effective-flow-mechanics-git.test.mjs`, `test/effective-flow-mechanics.test.mjs`, `test/effective-flow-state-ledger.test.mjs` and `test/effective-flow-state-resume.test.mjs`, and `pnpm test:workflow-contracts <changed src paths>` for the prose contracts.
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution` (via `t3-project`).
- `pnpm eval iterate verify`, `pnpm eval merge-gate verify` and `pnpm eval next-steps verify`: the edits to `base-branch-resolution.md`, `worktree-integration.md` and `effective-flow-mechanics-core.mjs` create evidence debt in these suites; record it per the pragmatic test and release policy.
- Manual, through `./local-link.sh`: push a throwaway branch `effective-flow/base-argument-smoke` from `origin/develop`. Run `fix` and `deliver` once each with `Base branch: origin/effective-flow/base-argument-smoke` on a scratch change, one of them in a T3 worktree branched from `develop`; for `pr`, first create its head branch from the throwaway branch. Record each delivery branch's merge base and each PR's base branch. Run once with an invalid value and confirm nothing was written. Afterwards close the PRs and delete the delivery branches and the throwaway branch. The shared 2.0 integration branch is not used.

## Assumptions and open points

- `deliver` without the argument keeps its single-value handover to `pr`, and the committed-range
  route keeps its plain direct invocation; switching them to the typed pair everywhere would be a
  separate cleanup.
- `Base branch:` is an English-only control line, like the other control lines, in both chat
  languages.
- The conflict is reported as `INVALID_INPUT` rather than a new error code, so the developer
  guide's error-code table stays unchanged.
- `build`, `refactor`, `merge-gate`, `iterate` and `delivery.baseBranch` itself stay unchanged, as
  the issue scopes them out.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    3 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Architecture, Critical: `deliver`'s committed-range route resolved its range from `delivery.baseBranch` and called `pr` as a plain direct invocation, so the argument was lost and the PR targeted the configured base. Incorporated per user decision: the route resolves with the argument and hands `pr` the typed pair.
- Security, Important: "the user's own invoking message" was not observable for a delegated `fix`, and `iterate` was missing from the no-pass-on list. Incorporated: top-level runs only, per the delegation-state rule of `top-level-gate-run`; `iterate` named; contract test for a delegated `fix`.
- Architecture, Important: "first resolution only" contradicted `deliver` step 3.1 and missed `worktree-integration`'s partial-diff resolution. Incorporated: full resolutions pass the argument, refreshes of a recorded ref do not; the partial-diff section is listed.
- Error cases, Important: in a harness worktree, `existing` reuse would offer a PR against the named base from a branch never cut from it, and the planned in-place stop was dead or ambiguous. Incorporated per user decision: `existing` takes the partial-diff path; the in-place stop was removed, because in-place delivery already branches from the recorded base ref.
- Error cases, Important: the resume pair could not be derived, a ledger without the key resumed by a line was unspecified, and the recovery core, its guide and the single-optional-key check were missing. Incorporated per user decisions: `baseRef` is recorded with `baseArgument`; a newly added line stops; recovery core, guide, ledger check and resume tests are listed; an older helper fails closed.
- Maintainability, Note: `pr` step 1 also records the configured value that step 4 resolves. Incorporated: Inputs and step 1 record the argument.
- Error cases, Note: an explicit `merge` or `branch` directive next to the argument was unspecified. Incorporated per user decision: the existing two-actions rule applies.
- Error cases, Note: without an `origin` remote, `fix` would fail only at handback. Incorporated per user decision: a local-arm resolution stops all three tools before any write.
- Error cases, Note: the line shape mixed two rule sets. Incorporated: exact accepted shape stated.
- Testability, Note: `pr` creates no branch, so its acceptance criterion was unreachable. Incorporated: separate `pr` criterion; the manual run creates `pr`'s head branch from the throwaway branch.
- Testability, Note: the helper change also creates evidence debt in `next-steps`. Incorporated: `pnpm eval next-steps verify` added.
- Architecture/Scope, Note: the trusted `Base source:` line only labelled a suppressed report and could not tell callers apart. Incorporated per user decision: dropped; the started tool reports the source.

### Review history (2026-12-12, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    2 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- Security, Important: delegated `fix` runs embed issue text without the control-region delimiter. Incorporated: no pass-on path.
- Security, Important: the "ignored" rule sat in a fragment that loads only when a line is present. Incorporated: the eager trigger line states the boundary.
- Error cases, Important: a resumed `deliver` handed `pr` a single value and the ledger could not record the argument. Incorporated: optional ledger key and typed-pair handover on resume.
- Error cases, Important: `fix` with a `merge` completion or `delivery.returnBranch` was uncovered. Incorporated per user decision: the argument is current-run PR intent.
- Error cases, Important: a `deliver` merge stop would have blocked the working `fetch-required` path. Incorporated per user decision: stop only on local resolution.
- Error cases, Note: an in-place `fix` would drop the argument silently. Incorporated at the time; superseded in the deep review.
- Error cases, Note: near-miss spellings were unspecified. Incorporated at the time; refined in the deep review.
- Architecture, Note: a new error code would be undocumented. Incorporated: `INVALID_INPUT` with both values.
- Architecture, Note: the resolution sentence could reach `pr`'s refresh re-entries. Incorporated at the time; refined in the deep review.
- Testability, Note: manual validation skipped `deliver` and used the shared integration branch. Incorporated: throwaway branch with cleanup.
- Scope, Note: the plan-text criterion read as contradicting the plan header. Incorporated: reworded.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-12
**Workflow:** `effective-flow build` (via `effective-flow apply`), Quality profile

### Implemented

- `baseBranchResolve` accepts an optional `argumentBaseBranch`, validated like the plan value.
  Selection is argument, then plan header, then `delivery.baseBranch`, then the derived default; a
  differing plan value fails `INVALID_INPUT` with both values before any Git call, and `source`
  reports `argument`.
- The partial-diff ledger records the optional pair `baseArgument`/`baseRef` (both or neither,
  `baseRef` equal to the argument and to `origin/<base.branch>`); `resume` and `resume-check`
  return the pair only when recorded, and a ledger without it keeps its exact earlier shape.
- New lazy fragment `src/shared/base-branch-argument.md` owns the control line, its top-level-only
  trust boundary, the stops, `fix`'s PR intent, the handover and the resume comparison; `fix`,
  `deliver` and `pr` load it through eager triggers. Shared fragments name only an argument one of
  these triggers accepted, so no other tool can take one from untrusted text.
- `deliver` carries the argument on the partial-diff, committed-range and resume routes and hands
  `pr` the typed pair; harness `existing` reuse takes the partial-diff path.
- User and developer guides plus the project-setup ADR describe the line.

### Test results

- Full-suite point (Phase 5, before the review corrections): `pnpm agent:check`, `node build.mjs`
  and `pnpm test:distribution` exit 0. `pnpm test`: 8560 tests, 8460 passed, 98 skipped, one failed
  and one cancelled, both load-timing tests outside the change
  (`host-driver-remaining-admission`, `merge-gate-eval-round`); a focused rerun of both files passed
  51/51.
- Review corrections were verified targeted: `pnpm agent:check`, `node build.mjs`,
  `pnpm test:distribution` exit 0; state-ledger tests 104/104; recovery-core consumers 152/152;
  `pnpm test:workflow-contracts` over the changed prose 1289 passed, 0 failed.
- `pnpm eval iterate|merge-gate|next-steps verify`: no integrity blockers; freshness debt recorded.

### Pending post-merge criteria

- Pending: the manual `./local-link.sh` smoke run from the validation plan (throwaway branch
  `effective-flow/base-argument-smoke`, `fix`, `deliver` and `pr` with the line, one invalid value);
  verifier: maintainer.

## Review findings

**Date:** 2026-12-12
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     9 |
| Open / Not implemented |     0 |

One further Note (offering resume candidates whose recorded argument conflicts with the new line as
not resumable) was closed as a follow-up outside this plan's scope.
