# Let a triggered full pass replace the scoped re-check on the paths it covers

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #725

## Requirement

After the one incorporation pass, `src/shared/review-depth.md` runs a scoped re-check on the
changed areas and a triggered full pass on the paths a trigger or floor hit widens. Nothing stops
both from reviewing the same paths with the same reviewer. Example 2 of
`docs/developer-guide/review-depth-paired-run.md` (lines 69-106) shows the cost. Its record logs
the floor hit on `src/auth.mjs`, a scoped re-check on both changed paths and a full pass by
`nodejs-reviewer` on the same two paths. Issue #725 adds that trigger (a) took
`test/auth.test.mjs` along and trigger (d) also fired. The after arm started two reviewers after
incorporation where the before arm started one. Observation 2 (lines 121-123) records the gap.

Goal: when the triggering paths that are known before the re-check cover every changed area of a
reviewer's bucket, that bucket gets only the triggered full pass. The full pass also delivers the
three-part re-check report (changed areas, verified findings, open evidence). Paths that no trigger
widens keep the scoped re-check. The review guarantees stay the same: the floor record, the trigger
widening and the three-part report remain.

The issue's done-when items:

1. `src/shared/review-depth.md` states the replacement and the report duty.
2. The contract tests pin the rule for `build`, `fix` and `refactor`.
3. A rerun of example 2 shows one reviewer start after incorporation, with the floor record and the
   three-part report intact.

This plan delivers items 1 and 2 and the documentation that goes with them. Item 3 is a manual
paired-run record that follows the implementation (see "Architecture decisions" and "Assumptions
and open points").

**Workflow rationale:** Feature. The change alters how the shipped `build`, `fix` and `refactor`
workflows behave after an incorporation pass (fewer reviewer starts in a defined case). In this
repository `src/**/*.md` is shipped product source, not documentation (`AGENTS.md`, "Skill Markdown
routes as product source").

## Outcome checkpoint

**Primary source:** issue #725 in this repository (effective-flow, `develop`), follow-up of #650
(`docs/plan/archive/2026-11-12-proportionate-implementation-review-depth-fixed-floor.md`, shipped
as #656) and of the paired-run record from PR #723.

**Original outcome:** after an incorporation pass, a reviewer bucket whose changed areas a triggered
full pass covers completely gets exactly one reviewer start, and that start delivers the three-part
re-check report. Boundaries: the fixed floor, its nine boundaries and its fail-closed `uncertain`
stay unchanged; the trigger definitions (a)-(d) stay unchanged; no path loses independent review.

**Last evaluated attempt:** none.

**No-progress count:** 0

**Cumulative approach:** one rule sentence set in `src/shared/review-depth.md`, two wording
alignments in its consumers (`src/tools/refactor.md`, `src/shared/build-run-contract.md`), contract
tests and one guide sentence. No new component.

**Continuation decision:** none.

## Develop reconciliation

On 2026-12-02, the plan was checked against `origin/develop` at `9c843b57`. The update to
`docs/developer-guide/architecture.md` moved the review-depth description without changing its
review rules. The review-depth fragment, receipt contract, focused contract tests and paired-run
record are unchanged. The new validation gates in the workflow hosts leave the Phase 4 and Phase 6
review handoffs in place. The plan retains the same implementation scope and acceptance criteria.

## Architecture decisions

- **The rule lives only in `src/shared/review-depth.md`.** `build` (via
  `src/shared/build-delegated-run.md` Phase 6 step 2), `fix` (Phase 4) and `refactor` (Phase 4 step 2) already apply "the affected review checks once per `review-depth`". AGENTS.md "Writing prompt
  text" point 2 and the no-copy test (`test/review-depth-contract.test.mjs:150-194`) forbid a second
  copy in the hosts. Hosts change only where their own wording contradicts the new rule.
- **The replacement applies only to a re-check the loading workflow assigns to a reviewer.** The
  fragment lets the loading workflow name who performs the re-check (`review-depth.md:3-5`). In
  `build` and `refactor` that is the routed reviewers; in `fix` it is the orchestrator
  (`src/tools/fix.md:335-339`). The new sentence therefore says that a full pass replaces a
  _reviewer's_ scoped re-check, so an orchestrator-written re-check is never replaced.
- **The orchestrator decides the replacement per reviewer bucket, before the re-check starts.** It
  evaluates triggers (a), (b) and (d) right after the floor classification: (a) compares the delta
  paths with the files the corrected findings name, (b) is the floor record, and (d) follows from
  what the correction changed. Their triggering paths are compared with the bucket's slice of the
  delta entries. A bucket's re-check is replaced only when all three hold: the bucket's delta slice
  is non-empty, every path in it is a triggering path, and a full pass by that same reviewer runs on
  those paths. Otherwise the re-check runs and verifies the bucket's corrected findings. This is the
  issue's proposal. The non-empty condition keeps two cases from slipping through as "covered":
  an empty delta, where the re-check only confirms the corrected findings, and a finding whose
  correction changed a file in another reviewer's bucket.
- **Partial coverage narrows only the defect search.** When a bucket is partly covered, its scoped
  re-check still verifies all of the bucket's corrected findings. Only its search for defects the
  correction introduced narrows to the changed areas no full pass covers. This keeps one source for
  "Verified findings" and needs no split of findings by file. Rejected alternative: hand each
  corrected finding to the pass whose paths hold its files. That needs a file split, and a finding
  that names a covered and an uncovered file has no single owner. Also out of scope: merging the
  re-check into the full pass under partial coverage (always one start per bucket). That would save
  more starts but changes the re-check scope rule.
- **The replacing full pass carries the re-check inputs and output.** For a bucket whose re-check it
  replaces, the full-pass reviewer also receives `deltaDiffPath`, the bucket's slice of the delta
  entries and the bucket's corrected findings, and returns the three-part report for that bucket.
  When both ran for one bucket (partial coverage), the review results carry one three-part report
  for the bucket. "Changed areas" lists the bucket's whole delta slice, and the re-check alone
  supplies "Verified findings" and "Open evidence". The full pass's own findings are new defects
  and go to the residual batch like any other review finding.
- **Order: re-check first, then one full pass per reviewer.** This keeps the fragment's existing
  order (`review-depth.md:10-12`) and is not a new decision. Under partial coverage the scoped
  re-check runs first. The reviewer's one full pass then starts on the union of the up-front
  triggering paths and the paths the re-check raised, so the re-check never causes a second
  full-pass start for the same reviewer. A finding the re-check leaves unconfirmed on an up-front
  covered path goes to that full pass for verification. Under full coverage no re-check runs and the
  full pass starts directly. The only further start is the bounded case below: a path that a full
  pass itself raises outside its coverage. A parallel order was considered and rejected: it could
  give one reviewer two full-pass starts and makes "already reviewed" undefined for trigger (c).
- **A trigger first raised later still widens, as today.** The up-front evaluation decides only
  whether a re-check is replaced. When the scoped re-check reports (c) or names a trigger (a) or (d)
  for an uncovered path (`review-depth.md:48`), that path still gets its full pass. A replacing full
  pass takes over the same duty: a finding outside its coverage names the trigger or floor boundary
  that justifies it. Such a path widens to a full pass once, never on paths a full pass already
  covered. This matters most for trigger (d), whose triggering paths can be callers outside the
  delta or in another reviewer's bucket.
- **A corrected finding the replacing pass does not address fails closed.** A corrected finding that
  the replacing full pass's report does not list as verified counts as open evidence, with the same
  route as an unconfirmed one (below).
- **Trigger (c) cannot re-widen a covered path.** An unconfirmed corrected finding whose files a
  full pass already reviewed stays under "Open evidence". It enters the residual batch with status
  `Open`, never `Fixed`, as a candidate of the active slice, so the admission contract
  (`src/shared/unresolved-review-report.md`) cannot drop it as "fixed directly during the
  workflow". A Critical one is then `current-scope` and blocks completion
  (`unresolved-review-report.md:99-100`). It starts no second full pass on the same paths. Trigger (c) keeps its
  meaning for findings the scoped re-check could not confirm. The (c) bullet text stays byte for
  byte, because `test/unattended-planning-contract.test.mjs:310-314` keys a not-a-site allow-list
  entry on that exact line.
- **Unchanged paths of the rule.** The missing-`reviewTree` fallback (`review-depth.md:24-26`, a
  full pass on the cumulative path list) is not changed. An empty delta still only confirms the
  corrected findings. An admission-`uncertain` residual still starts no extra pass. The floor for
  later corrections and containments is unchanged.
- **`fix` keeps its orchestrator-written report.** `fix` has no reviewer re-check by default
  (`src/tools/fix.md:335-339`), so the rule removes no start there and `fix.md` is not changed. Its
  single full-pass reviewer (`generic-product-reviewer`) already runs only on a floor hit or
  trigger. The existing `fix` contract test, with an invariant comment naming this rule, pins that
  `fix` starts no reviewer re-check next to that full pass and keeps writing the three-part report
  itself.
- **The rerun of example 2 is a separate manual record.** No eval suite encodes example 2 (`evals/`
  holds `merge-gate`, `iterate`, `next-steps`, `build-context` and `focus`). The original paired
  run was recorded by hand in fresh T3 Code sessions and published as its own docs change (PR #723)
  after #656 shipped. The rerun follows the same method after this change ships, as a manual run in
  fresh T3 Code sessions outside the implementing run. The implementing pull request therefore says
  `Refs #725`, and #725 stays open until the rerun record lands. A closing keyword in the body
  closes the issue even when negated, so the body must not contain one.

## Affected files

| File                                   | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shared/review-depth.md`           | Default coverage: state the new order (renders, floor classification, the orchestrator's evaluation of (a), (b) and (d), then the scoped re-check where no full pass replaces it, then one full pass per reviewer on the union of its triggering paths). Triggers tail: state that a full pass covering every path of a reviewer's non-empty delta slice replaces that reviewer's scoped re-check, the partial-coverage case, and that a trigger first raised by the re-check or by a replacing full pass still widens. Scoped re-check: replace the opening "Without a trigger"; state that a replacing full pass receives the re-check inputs, takes over the re-check's duties and delivers the three-part report; extend part 3 for unconfirmed and unaddressed findings. The (c) bullet text stays unchanged. |
| `src/tools/refactor.md`                | Phase 4 step 2 (lines 348-353): change "with the scoped re-check by the routed reviewers" so it no longer reads as a re-check that always runs, for example "with the scoped re-check or the full pass that replaces it by the routed reviewers". Step 3 keeps "the re-check report". Recheck `contextBudget:` (line 4, 999) against the `Always-loaded core (lines/budget)` report.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/shared/build-run-contract.md`     | Line 58: the `independent-review` receipt is issued "only after the Phase 6 scoped re-check and every `review-depth` floor pass". Reword so the receipt waits for every pass the rule can start: the scoped re-check where it runs and every `review-depth` full pass, floor passes included (for example "after the Phase 6 scoped re-check where it runs and every `review-depth` full pass, including those for step 3 corrections and containments, …"). This also closes an existing gap: today a full pass started by (a) or (d) is not a floor pass and is not named. Keep the rest of the sentence intact.                                                                                                                                                                                                 |
| `src/shared/build-delegated-run.md`    | No planned change. Phase 6 step 2 already defers to `review-depth`, and step 5 names "re-check report", which the replacing full pass now also delivers. Read it again while implementing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/tools/fix.md`                     | No planned change (see "Architecture decisions"). Read it again while implementing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/review-depth-contract.test.mjs`  | Update the Default coverage sequence assertion (lines 109-117) to the new sentence. Add a fragment test for the replacement rule. Update the refactor step 2 assertion (line 283) and the `build-run-contract` receipt assertion (lines 264-271). Add the per-host pins for `build`, `fix` and `refactor` to their existing host tests (no parallel loop). Extend the no-copy test (lines 150-194) with one distinctive phrase of the new replacement sentence. Each new test carries an invariant comment.                                                                                                                                                                                                                                                                                                        |
| `docs/developer-guide/architecture.md` | Lines 1158-1168: add one sentence that a full pass covering every changed area of a reviewer's bucket replaces that bucket's scoped re-check and delivers the three-part report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `docs/user-guide/tools-implement.md`   | Lines 62-71: the sentence "A full pass on a path replaces the scoped re-check only for that path" matches neither the shipped fragment nor the new rule. Reword it: a reviewer's re-check is replaced only when a full pass covers all of that reviewer's changed areas; under partial coverage the re-check still runs and only its defect search narrows.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

## Implementation details

### Approach

1. **Fragment rule.** Edit `src/shared/review-depth.md` in three places and keep it the only
   source of the rule.
   - Default coverage (lines 9-13): replace the order sentence. The new order is: the cumulative
     and delta render, the floor classification, the orchestrator's evaluation of triggers (a),
     (b) and (d), then the scoped re-check where no full pass replaces it, and a full pass only on
     the paths a trigger or floor hit widens, one per reviewer on the union of its triggering paths
     known after the re-check. Keep "With no incorporation pass (no findings), no re-check runs" and the
     user-requested-depth sentence.
   - Triggers tail (lines 39-41): keep both existing sentences ("on those paths only", "never
     repeats the whole review"). Add the replacement: when the triggering paths of (a), (b) and (d)
     cover every path of a reviewer's non-empty delta slice and that reviewer runs the full pass on
     them, that bucket gets no reviewer re-check, and its full pass also delivers the three-part
     report. Under partial coverage the scoped re-check
     still verifies all of the bucket's corrected findings, and only its defect search narrows to
     the changed areas no full pass covers. A trigger the re-check or a replacing full pass raises
     for a path outside full-pass coverage still widens that path to a full pass, once.
   - Scoped re-check (lines 45-53): replace the opening "Without a trigger" with a scope that
     matches the new rule (the re-check runs unless a full pass replaces it). Add one sentence that
     a full pass replacing a reviewer's re-check receives the same inputs (`deltaDiffPath`, the
     bucket's slice of the delta entries, its corrected findings) next to its cumulative-diff
     context, takes over the re-check's duty to name the trigger or floor boundary for a finding
     outside its coverage, and returns this report for the bucket. A corrected finding the report
     does not list as verified counts as open evidence. When both ran for one bucket, the review
     results carry one merged three-part report for that bucket, with "Verified findings" and "Open
     evidence" from the re-check alone. Extend part 3 so the sentence still contains "an
     unconfirmed corrected finding is trigger (c)" and adds that a finding whose files a full pass
     already reviewed stays open evidence, enters the residual batch with status `Open` as a
     candidate of the active slice, and starts no second pass.
   - Word the new lines without the bare words "ask", "clarify" or "confirm"
     ("confirmed" and "unconfirmed" are fine). `test/unattended-planning-contract.test.mjs:47` flags
     those words on any line of `review-depth.md`; a new flagged line needs its own `not-a-site`
     entry there instead.
   - Keep the replacement limited to a re-check the loading workflow assigns to a reviewer; an
     orchestrator-written re-check (`fix`) is never replaced.
   - Do not touch the (c) bullet, the delta render, the fallback, the floor or its boundary list.
2. **Host alignment.** Change `src/tools/refactor.md` Phase 4 step 2 and
   `src/shared/build-run-contract.md` line 58 as listed under "Affected files". Copy none of the
   fragment's protected phrases into a host: floor items, "fail closed", "never repeats the whole
   review", "on its own paths only", "cumulative and delta render".
3. **Contract tests** in `test/review-depth-contract.test.mjs`, each with an invariant comment
   (AGENTS.md "Writing prompt text" point 5):
   - Update the Default coverage test to the new sequence sentence.
   - New fragment test: the Triggers and Scoped re-check sections state that a full pass covering
     every path of a reviewer's non-empty delta slice replaces that reviewer's scoped re-check, that
     an empty slice keeps its re-check, that the re-check runs before the full pass and the
     triggering paths known after it go to one full pass per reviewer, that the replacing full pass delivers the three parts and
     names the trigger for a finding outside its coverage, that under partial coverage the re-check
     still verifies all corrected findings, that a later-raised trigger still widens, and that an
     unconfirmed or unaddressed finding on an already fully reviewed path enters the residual batch
     as `Open` and starts no second pass. The existing trigger test keeps pinning the unchanged
     (a)-(d) text.
   - Per-host pins for done-when item 2, added to the existing host tests instead of a parallel
     loop, so a wording change is fixed in one place. Each touched invariant comment names #725's
     rule:
     - `refactor` (existing test at lines 272-287): Phase 4 step 2 keeps "once per `review-depth`"
       and no longer contains `with the scoped re-check by the routed reviewers,` (today at line
       326); step 3 still names the re-check report;
     - `build` (existing tests at lines 231-262 and 264-271): Phase 6 step 2 keeps "once per
       `review-depth`" (already pinned), and `build-run-contract.md` no longer contains
       `only after the Phase 6 scoped re-check and every` (today at line 58) but names every
       `review-depth` full pass;
     - `fix` (existing test at lines 196-229): keeps pinning "apply `review-depth` without a
       reviewer re-check" and the orchestrator-written three-part report; its invariant comment
       states that the replacement therefore removes no `fix` start.
   - Update the refactor Phase 4 step 2 assertion and the `build-run-contract` receipt assertion to
     the new wording. The second one keeps its `doesNotMatch(/post-incorporation content/)` guard.
   - Extend the no-copy test (lines 150-194) with one distinctive phrase of the new replacement
     sentence, so no host restates it. Leave the full-pass assignment loop (lines 292-327)
     unchanged; it must still pass.
4. **Guides.** Add the sentence to `docs/developer-guide/architecture.md` (lines 1158-1168) and
   reword the replacement sentence in `docs/user-guide/tools-implement.md` (lines 62-71). Do not
   edit `docs/developer-guide/review-depth-paired-run.md`; the rerun record follows separately.
5. **Budgets and evidence.** Run `node build.mjs` and compare the `Always-loaded core
(lines/budget)` report for `refactor` (and `build`, though its review-depth and
   build-run-contract loads are lazy). Raise a `contextBudget:` only if the guard requires it,
   following the rule in AGENTS.md. Eval load sets follow lazy-include pointers transitively
   (`evals/_scaffold/build-identity.mjs`), and `build-context` seeds every `tools/*` file, so all
   three source edits can create evidence debt. Run `pnpm eval <tool> verify` for all five suites,
   as CI's "Behavioural eval evidence" step does, and report the resulting debt. Do not record new
   eval evidence in this run.

### Edge cases

- Bucket fully covered by (a), (b) and (d) paths (example 2): no scoped re-check; one full-pass
  start that delivers the three-part report.
- Bucket partially covered: the scoped re-check verifies all of the bucket's corrected findings and
  searches for introduced defects only in the uncovered changed areas; the full pass runs on the
  triggering paths. The review results carry one merged three-part report for the bucket, whose
  "Verified findings" and "Open evidence" come from the re-check; the full pass's findings go to the
  residual batch.
- Bucket with corrected findings but an empty delta slice (for example, the correction changed a
  file in another reviewer's bucket): not covered; its re-check runs and verifies its findings.
- The scoped re-check names a trigger (a) or (d) for an uncovered path: that path joins the
  reviewer's one full pass, as today.
- A replacing full pass names a trigger (for example (d) on a caller outside the delta) for a path
  outside its coverage: that path widens to a full pass once; a path already covered is not
  reviewed again.
- The replacing full pass's report does not mention a corrected finding: the finding counts as open
  evidence and takes the unconfirmed route below.
- Bucket with no triggering path: unchanged; scoped re-check only.
- Full pass leaves a corrected finding on a covered path unconfirmed: the finding stays under "Open
  evidence" and enters the residual batch with status `Open`, never `Fixed`, as a candidate of the
  active slice; a Critical one blocks completion as `current-scope`. No second full pass on the same
  paths.
- Scoped re-check cannot confirm a finding on an uncovered path: trigger (c) still widens that
  finding's files to a full pass, unchanged.
- Floor hit on a tooling or CI path in `build` or `refactor`: the full pass goes to
  `generic-product-reviewer`, as today. A tooling-only bucket has no routed reviewer re-check to
  replace, so nothing changes there.
- Empty delta (`reviewTree` equals the current tree): no changed area, no trigger (a); the re-check
  only confirms the corrected findings, unchanged.
- No retained `reviewTree`: the existing fallback full pass on the cumulative path list applies,
  unchanged.
- `fix`: no reviewer re-check exists, so nothing is replaced. The orchestrator still writes the
  three-part report from the sources `src/tools/fix.md` names today.

## Acceptance criteria

- [x] `src/shared/review-depth.md` states that when the triggering paths of (a), (b) and (d) cover
      every path of a reviewer's non-empty delta slice and that reviewer runs the full pass on them,
      that reviewer's scoped re-check does not run and the full pass delivers the three-part report. It
      also states:
  - an orchestrator-written re-check is not replaced, and a bucket with an empty delta slice keeps
    its re-check;
  - under partial coverage the re-check still verifies all corrected findings, narrows only its
    defect search, and supplies the initial "Verified findings" and "Open evidence". The final report
    incorporates later evidence from the full pass before routing residuals;
  - the re-check runs before the full pass, and the triggering paths known after it go to one full
    pass per reviewer;
  - a replacing full pass names the trigger for a finding outside its coverage, and a trigger the
    re-check or that full pass raises for a path outside full-pass coverage still widens it once;
  - an unconfirmed or unaddressed corrected finding on an already fully reviewed path enters the
    residual batch with status `Open` as a candidate of the active slice and starts no second pass.
- [x] The Default coverage order sentence in `src/shared/review-depth.md` names the triggers known
      before the re-check and limits the scoped re-check to the changed areas no full pass covers.
- [x] The (c) bullet line in `src/shared/review-depth.md` is unchanged byte for byte, and the
      floor, the boundary list, the delta render and the missing-`reviewTree` fallback are unchanged
      (checked with `git diff` against `origin/develop`).
- [x] `src/tools/refactor.md` Phase 4 step 2 and `src/shared/build-run-contract.md` line 58 no
      longer describe a scoped re-check that always runs; the receipt sentence names every
      `review-depth` full pass, and no host copies a protected fragment phrase.
- [x] `test/review-depth-contract.test.mjs` contains the new fragment test and per-host pins for
      `build`, `fix` and `refactor` in their existing tests, each with an invariant comment. The
      updated sequence, refactor and receipt assertions match the new wording.
- [x] `docs/developer-guide/architecture.md` states the replacement in its review-depth paragraph,
      and `docs/user-guide/tools-implement.md` no longer says a full pass replaces the re-check per
      path.
- [x] The implementing pull request body references #725 with `Refs #725` and contains no closing
      keyword, so #725 stays open until the separate rerun record of example 2.
- [x] CI's order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the
      `contextBudget` guard) and `pnpm test:distribution`.

## Validation plan

- Targeted first: `node --test test/review-depth-contract.test.mjs
test/unattended-planning-contract.test.mjs test/planning-batch-contract.test.mjs
test/workflow-contracts.test.mjs`.
- Then CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. The
  full suite can take about an hour under load, and timing-sensitive tests may flake; rerun a flaky
  timing test on its own before treating it as a regression.
- `node build.mjs`: read the `Always-loaded core (lines/budget)` report for `refactor` and `build`.
- `pnpm eval <tool> verify` (read-only) for `merge-gate`, `iterate`, `next-steps`,
  `build-context` and `focus`: report the freshness debt the source edits create. Do not re-record
  evidence.
- Review: `git diff origin/develop -- src/shared/review-depth.md` shows the (c) bullet, the floor
  and the fallback untouched.
- After the change ships (separate manual run, not part of this plan's completion condition): rerun
  example 2 with the method of `docs/developer-guide/review-depth-paired-run.md`. Record the reviewer
  starts after incorporation (expected: 1), the floor record, the three-part report with the seeded
  finding verified and its evidence, and the findings the replacing full pass raised. Compare those
  findings with the earlier run's scoped-re-check Note (the undocumented token limit) and full-pass
  Note, so a lost finding shows. Record it in a separate docs change that may close #725.

## Assumptions and open points

- Assumption (verified): `review-depth` is loaded lazily by `build-delegated-run.md`, `fix.md`,
  `refactor.md` and `planning-batch.md`. Eval load sets follow lazy-include pointers
  transitively, so the fragment, `build-run-contract.md` and `refactor.md` edits can all create
  evidence debt (at least for `build-context`); the exact debt comes from the five `verify` runs.
- Assumption (verified): `planning-batch.md` uses only the trigger letters and the floor boundaries
  for its planning ladder. Its (a)/(c)/(d) mapping is not affected, because the trigger definitions
  stay unchanged.
- Assumption: the orchestrator can evaluate triggers (a), (b) and (d) before the re-check from the
  delta render, the floor record and the correction. Only (c) depends on the re-check result. The
  current fragment does not forbid this order; it only lists the re-check first. A trigger the
  up-front evaluation misses is still caught by whichever pass runs: the re-check, or the replacing
  full pass, which takes over the re-check's duty to name triggers outside its coverage.
- Assumption: the done-when item "a rerun of example 2" is satisfied by a separate manual paired-run
  record after this change ships, as PR #723 did for #650. The implementing PR references the issue
  and does not close it.
- Not in scope: the missing-`reviewTree` fallback full pass, observations 1 and 3 of the paired-run
  doc, and merging re-check and full pass into one start under partial coverage.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    1 |

### Findings

- Security, Important (incorporated): the plan claimed a trigger missed up front is still caught by
  the re-check, but under full coverage no re-check runs, and the replacing full pass had no duty to
  name a trigger outside its coverage (for example (d) on a caller outside the delta). Adjustment:
  the replacing full pass takes over that duty; such a path widens once; edge case, acceptance
  criterion, test assertion and assumption updated.
- Maintainability, Important (incorporated): `docs/user-guide/tools-implement.md:62-71` already
  says a full pass replaces the re-check per path, which matches neither the shipped fragment nor
  the new rule. Adjustment: the guide is now in Affected files, Approach step 4 and the acceptance
  criteria.
- Architecture, Important (incorporated): the order of re-check and full pass under partial
  coverage was stated two ways. Adjustment: the plan keeps the fragment's existing order (re-check
  first, then one full pass per reviewer on the union of its triggering paths), which needs no new
  decision; a parallel order is recorded as rejected.
- Security, Note (incorporated): a corrected finding the replacing full pass does not mention had
  no defined outcome. Adjustment: it counts as open evidence and takes the unconfirmed route.
- Maintainability, Note (incorporated): the planned per-host loop repeated assertions the existing
  host tests already make. Adjustment: the new pins go into the existing host tests, whose
  invariant comments name the rule.
- Testability, Note (incorporated): the rerun record counted starts but would not show a lost
  finding. Adjustment: the rerun also records the verified seeded finding and compares the raised
  findings with the earlier run's two Notes.

### Review history (2026-11-29, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- Error cases, Important (incorporated): a bucket with an empty delta slice met "every changed
  area covered" without any path covered, so its corrected findings would never be verified.
  Adjustment: replacement now requires a non-empty slice, every path triggering, and a full pass by
  the same reviewer; the empty-slice case is an edge case and a test assertion.
- Security, Important (incorporated): an unconfirmed corrected finding on a fully reviewed path had
  no defined route through the residual admission, which drops findings fixed during the workflow.
  Adjustment: it enters the residual batch with status `Open` as a candidate of the active slice; a
  Critical one blocks completion.
- Testability, Important (incorporated): the planned per-host loop required "once per
  `review-depth`" in `fix.md`, which does not contain it. Adjustment: each host gets its own
  anchors; `fix` keeps its existing wording and test.
- Maintainability, Note (incorporated): the merged report under partial coverage had no defined
  source for two parts. Adjustment: the re-check alone supplies "Verified findings" and "Open
  evidence"; the full pass's findings go to the residual batch.
- Testability, Note (incorporated): new `review-depth.md` lines can trip the unattended-planning
  question scanner. Adjustment: Approach step 1 names the words to avoid and the allow-list
  alternative.
- Security, Note (incorporated): the `independent-review` receipt named only floor passes, so a
  full pass started by (a) or (d) was not awaited. Adjustment: the reworded sentence names every
  `review-depth` full pass.

## Open points

- No open points.

## Build completion

The shared review-depth rule lets a triggered full pass replace the same reviewer's scoped
re-check when it covers the entire non-empty delta slice. Partial coverage preserves verification
of all corrected findings and narrows only the defect search. The refactor handoff and build's
independent-review receipt follow those rules. The two guides and the targeted contract tests
cover the replacement and its boundaries.

### Test results

- The project-runner preflight and 738 focused contract tests passed.
- The independent review returned no actionable findings.
- `pnpm agent:check`, `pnpm test`, `node build.mjs`, and `pnpm test:distribution` passed in the
  project runner. The full suite reported 7,608 passed, 88 skipped, and zero failed.
- The build reported `refactor` at 1000/1000 lines and `build` at 226/230. The refactor budget
  increased by the one line required by the handoff change.
- All five eval reports showed no integrity blockers. Freshness debt remains in all five suites.
  The implementation run did not record new eval evidence.
- The post-release rerun of example 2 remains tracked by #725.


### PR review correction

The merged report now starts from the scoped re-check and reconciles each finding handed to the
full pass by ID before routing residuals. A correction verified with later evidence moves to
"Verified findings". A finding without that evidence remains open. This supersedes the earlier
plan wording that made the scoped re-check the sole source of both report sections.
