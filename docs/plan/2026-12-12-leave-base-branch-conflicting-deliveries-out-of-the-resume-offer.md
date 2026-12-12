# Leave Base-branch-conflicting deliveries out of the resume offer

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #1008

## Requirement

`effective-flow deliver` accepts a top-level control line `Base branch: origin/<branch>`. A stopped
delivery keeps that value in its ledger as `baseArgument`. On a later `deliver` run, the Resume
question in `src/shared/deliver-partial-diff-resume.md` offers every candidate that
`worktree resume-check` reports `resumable`. The comparison with the recorded `baseArgument`
happens only in the "Resume" section, after the user picked a record. A different value, or a line
when nothing was recorded, then stops the run.

The user can therefore pick an option that can only end in a stop, and has to start again with
"New delivery". Nothing is lost and nothing reaches the wrong base; the offer is misleading.

Goal: decide the conflict while the candidates are collected. Report a conflicting record as not
resumable with this line, name both values, and offer it in neither the Resume nor the Release
question. The comparison in "Resume" stays as a safety net.

Decisions taken in this planning run (issue open questions):

- A conflicting record is only reported, never offered for release: a later run without the line or
  with the matching one can still resume it, and a release would end that.
- The comparison lives in the prose of "Candidates", not in a new `worktree resume-check` input:
  `resume-check` already returns `baseArgument`, the comparison is plain string equality, and the
  fragment is lazy, so the change costs no always-loaded budget.

- The commit type is `fix:` (patch release), confirmed by the user in the deep plan review,
  although the issue is labelled `enhancement`.

Workflow rationale: Bugfix. The change corrects a misleading offer in existing behavior with a
minimal, regression-guarded edit to one shipped fragment; no new capability is added.

## Outcome checkpoint

**Primary source:** GitHub issue sebastian-software/effective-flow#1008, planned against
`origin/develop` at 7e530f03.
**Original outcome:** the Resume question never offers a record whose recorded `baseArgument`
conflicts with this invocation's Base branch line; such a record is reported with both values and
kept retained; the existing stop in "Resume" still holds; no helper, ledger or base-resolution
behavior changes.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** prose-only rule in the "Candidates" section of the lazy
`deliver-partial-diff-resume` fragment plus one contract test; matching sentences in the
configuration guide and the deliver user guide.
**Continuation decision:** none.

## Architecture decisions

- **Candidate-time rule in prose.** The rule sits in "Candidates" as the closing sentences of
  step 2, after the source-scope rule and before step 3 "Report every candidate". The steps are not
  renumbered, because an existing test slices up to the literal `3. Report every candidate`. It uses the `baseArgument` field that
  `resume-check` already returns (`src/scripts/effective-flow-state-recovery-core.mjs`,
  `recordedBaseArgument`) and this run's accepted Base branch argument from
  `src/shared/base-branch-argument.md`, which is parsed before step 1.1 and so is known here. No
  change to `OPERATION_KEYS`, `resumeCheck`, `src/shared/worktree-partial-diff-recovery.md` or the
  ledger schema.
- **Conflict definition, verbatim from the issue.** A record conflicts when (a) its recorded
  `baseArgument` differs from the accepted line, or (b) the run has an accepted line and the
  `resume-check` result carries no `baseArgument`. Without an accepted line there is no conflict,
  and a recorded value carries on as today. Comparison is exact string equality: both sides are the
  unnormalized `origin/<branch>` string (the line is passed to the helper unchanged, and `ledger
init` records it verbatim).
- **Scope: only records resumable here.** The rule applies to records that `resume-check` reports
  `resumable` and that the source-scope rule leaves resumable here. The helper does not check
  `source.root`, so it can report `resumable: true` for a record from another source root; such a
  record keeps today's `clean`/`gone` release candidacy. Records that are not resumable for other
  reasons keep today's handling, including release candidacy.
- **Neither resumable nor releasable for this run, stated where the questions decide.** A
  conflicting record is reported in step 3 but offered in neither question. Because `resumable` and `releasable` are
  independent helper fields, the fragment's wording must not leave this to inference: the Resume
  lead-in and both `ask` blocks' `when` lines name the exclusion. Without it, a conflicting record
  that is also `releasable` would satisfy the Release `when` and could fire the Release question
  with an empty list. Headers, questions and options of both `ask` blocks stay unchanged.
- **Safety net unchanged.** The first paragraph of "Resume" stays verbatim. It is still reachable
  only if a run gets there with a mismatch despite the new rule, and it keeps the existing
  contract test green.
- **No helper input.** Rejected alternative: a requested-base input to `worktree resume-check`
  with a new proof id. It is easier to unit-test, but touches `OPERATION_KEYS`, `resumeCheck`, the
  recovery contract document, key-pinning tests and allowlist documentation for a string
  comparison the orchestrator already has both sides of.

## Affected files

| File                                        | Description                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/deliver-partial-diff-resume.md` | Conflict rule appended to step 2 of "Candidates" (no new step, no renumbering); single report in step 3; exclusion named in the Resume lead-in, the Release paragraph and both `ask` `when` lines                                                                                                                                                             |
| `test/workflow-contracts.test.mjs`          | New contract test for the candidate rule, next to "resume compares the Base branch argument with the recorded one"                                                                                                                                                                                                                                            |
| `docs/developer-guide/configuration.md`     | Extend the sentence about `baseArgument`/`baseRef` ("so a resume can compare and hand them over") to say the resume offer already leaves out a conflicting record                                                                                                                                                                                             |
| `docs/user-guide/tools-deliver.md`          | Base branch section: replace "a resume whose message carries a different line, or a line when the failed run had none, stops naming both values" with the new behavior; Resume bullet: add the matching-base condition to what qualifies a delivery; Release bullet: a delivery left out for a Base branch conflict is reported only, not offered for release |

## Implementation details

### Approach

1. In `src/shared/deliver-partial-diff-resume.md`, "Candidates", append the conflict rule to the
   end of step 2, after `A record without a ledger is a candidate for release only, whatever its
source.` Do not renumber the steps. The added sentences state:
   - it applies only when this run has an accepted Base branch argument, and only to a record that
     `resume-check` reports `resumable` and the source-scope rule leaves resumable here;
   - such a record conflicts when its `baseArgument` differs from that argument, or when the result
     carries no `baseArgument`;
   - a conflicting record is not resumable with this line; it is reported in step 3 but offered in
     neither the Resume nor the Release question; it stays retained, so a run without the line or with the matching one can
     still resume it;
   - without an accepted Base branch argument, no record conflicts.
2. In step 3 ("Report every candidate"), say that a conflicting record is reported once in that
   list as neither resumable nor releasable in this run, also when the helper reports it
   `releasable`, naming the recorded `baseArgument` (or that none was recorded) and the line's
   value in place of failed proofs, plus the remedy: run again without the line or with the
   recorded value.
3. Keep every literal that existing tests pin in this section: `Resolve the current visibility`,
   `Call \`worktree resume-check\` with that visibility for each such record`, the step marker
`3. Report every candidate`, `naming the failed proofs otherwise`, the `condition-9`sentence
ending`its lock is never broken`, and the four source-scope tokens between
`Resume is scoped by source`and`3. Report every candidate`.
4. Name the exclusion where the questions decide:
   - the Resume lead-in (`When at least one candidate is \`resumable\`, list those numbered …`) and
the Resume `ask` `when` exclude a record left out for a Base branch conflict;
   - the Release paragraph (`The Release question comes only after …`) and the Release `ask` `when`
     exclude it as well.
     Keep the Release paragraph's pinned tokens (`resolved to New delivery or was not asked`,
     `a resumed run releases nothing`, `report its \`releaseRoute\``, `exactly its \`releasePaths\``,
`Never run \`git status\` in a delivery worktree`). Leave headers, questions and options of both
`ask`blocks unchanged, so`askContracts`still yields`['Resume', 'Release']`with the Resume
options`['Resume', 'New delivery']`.
5. Leave the first paragraph of "Resume" verbatim as the safety net.
6. Add a contract test in `test/workflow-contracts.test.mjs`, placed directly before the existing
   test "resume compares the Base branch argument with the recorded one". Its leading comment names
   the invariant: a record resumable here whose recorded `baseArgument` conflicts with the accepted
   Base branch line is reported once with both values and offered in neither question, while a run
   without a line keeps it offerable. The test reads the fragment through `prose(source(…))` and
   asserts:
   - within the bounded "Candidates" slice, that the rule comes after the source-scope rule and
     before `3. Report every candidate`, scopes itself to records resumable here, names both
     conflict cases and the exclusion from both questions, and states that no record conflicts
     without an accepted line;
   - that step 3 reports a conflicting record with both values;
   - that the Resume lead-in and the Release paragraph each name the exclusion;
   - through `askContracts(...)`, that the `when` of both the Resume and the Release `ask` block
     names the Base branch exclusion, while headers and options stay as pinned today.
7. Update the sentence in `docs/developer-guide/configuration.md` (around "so a resume can compare
   and hand them over") to say that `deliver` leaves a conflicting record out of the resume offer
   and compares again before adoption.
8. Update `docs/user-guide/tools-deliver.md`:
   - in the Base branch section, replace the clause about a resume with a different line stopping:
     such a delivery is now reported with both values and not offered, stays retained, and a run
     without a line keeps the recorded base;
   - in the "Resume" bullet of "Resuming or releasing a failed delivery", add that a delivery whose
     recorded base conflicts with this call's Base branch line does not qualify;
   - in the "Release" bullet of the same section, add that such a delivery is reported only and
     not offered for release, so a later call without the line or with the matching one can still
     resume it.

### Edge cases

- **Delegated run.** A delegated `deliver` ignores the line (`base-branch-argument`), so it has no
  accepted argument and no record conflicts; a recorded value carries on as today.
- **No line, recorded value.** Not a conflict; the record is offered, and "Resume" adopts the
  recorded value as the run's argument, as today.
- **Equal line and recorded value.** Not a conflict; the record is offered.
- **Every record resumable here conflicts.** The Resume question is not asked (its `when` excludes
  them); the run continues as a new delivery, and the Release question lists only non-conflicting
  releasable records, and is not asked when none remain.
- **Conflicting record that is also `releasable`.** Not offered for release; reported only.
- **`resume-check` reports `resumable` for a record from another source root.** The source-scope
  rule already makes it not resumable here; the conflict rule does not apply, and its `clean`/`gone`
  release candidacy is unchanged.
- **Record not resumable for other reasons.** Unaffected by the new step; existing proof reporting
  and release candidacy apply.
- **Record without a ledger, or from another source root.** Already never resumable here; the new
  step does not apply.
- **Invalid line value.** The candidate step compares strings only and validates nothing, and it
  runs before the first full base resolution. So an invalid value first makes every record
  resumable here conflict, and they are reported with that value. The run then stops with the
  helper's `INVALID_INPUT` at the early base resolution in step 1.1. No conflicting record is
  resumed or released before that stop; other releasable records keep today's Release question.

## Acceptance criteria

- [ ] With a Base branch line that differs from the recorded `baseArgument`, the record is reported
      as not resumable with this line, both values are named, and the Resume question does not offer
      it.
- [ ] With a Base branch line and a record whose `resume-check` result carries no `baseArgument`,
      the record is reported the same way and not offered.
- [ ] Without a line, or with an equal one, the record is still offered in the Resume question.
- [ ] If every otherwise resumable record conflicts, the Resume question is not asked.
- [ ] A conflicting record is not offered in the Release question, also when it is `releasable`,
      and is reported once, not twice.
- [ ] A record from another source root keeps its `clean`/`gone` release candidacy whatever its
      `baseArgument`.
- [ ] The first paragraph of "Resume" is unchanged, so a run that reaches it with a mismatch still
      stops before the adoption, naming both values.
- [ ] `src/scripts/` and `src/shared/worktree-partial-diff-recovery.md` are unchanged; in
      `deliver-partial-diff-resume.md` the steps keep their numbers and both `ask` blocks keep their
      headers, questions and options.
- [ ] A new contract test in `test/workflow-contracts.test.mjs` covers the candidate rule, the
      single report and both exclusions, and the existing tests that read
      `deliver-partial-diff-resume.md` pass unchanged.
- [ ] `docs/user-guide/tools-deliver.md` and `docs/developer-guide/configuration.md` describe the
      new behavior and no longer say that a resume with a different line stops.
- [ ] CI's order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
      `pnpm test:distribution`.

## Validation plan

- Targeted round: run `pnpm test:workflow-contracts src/shared/deliver-partial-diff-resume.md
test/workflow-contracts.test.mjs docs/developer-guide/configuration.md
docs/user-guide/tools-deliver.md` through the project runtime. None of these paths is mapped, so expect status 3 with the marker line
  `workflow-contract-tests: no mapped tests; …` and record the round as not covered; coverage of
  `test/workflow-contracts.test.mjs` and `test/model-tiers-contract.test.mjs` comes at the
  full-suite point.
- Full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`,
  in that order.
- `node build.mjs`: confirm that the `deliver` always-loaded core report is unchanged, since only
  the lazy fragment changes.
- `pnpm eval <suite> verify` for all five suites (`merge-gate`, `iterate`, `next-steps`,
  `build-context`, `focus`), as CI's `Behavioural eval evidence` step reports them. Expect visible
  evidence debt at least for `build-context`, whose load set reaches `deliver`; record whatever debt
  each suite shows per the pragmatic test and release policy rather than re-recording evidence in
  this change.
- Manual read-through of the rendered fragment in all three targets against the edge cases above:
  `dist/claude/…`, `dist/codex/…` and `dist/portable/effective-flow/shared/deliver-partial-diff-resume.md`.
  Claude renders an ask block's `when` as its own "If …:" paragraph, while Codex and portable put
  it inline before the question, so check that the longer exclusion clause reads unambiguously in
  both forms.

## Assumptions and open points

- Verified: `resumable` and `releasable` are independent `resume-check` fields, so a record can be
  both; the explicit exclusions cover that case.
- Deliberately unchanged: `docs/user-guide/worktree-and-delivery.md` ("A record that cannot be
  resumed can go … to `cleanup-ready` after you confirm it") stays as is. That section defers the
  run details to the deliver guide, and the sentence still holds at the helper level.
- Assumption: no behavioural eval scenario exercises the resume offer (no `evals/` file references
  the fragment); which suites' load sets reach it, and so carry evidence debt, is settled by the
  `verify` runs in the validation plan.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    2 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Error cases, Note: the invalid-value edge case claimed nothing is released before the
  `INVALID_INPUT` stop, which holds only for conflicting records. Incorporated: reworded so that
  other releasable records keep today's Release question.
- Maintainability, Note: step 3 left open whether a conflicting, helper-`releasable` record is still
  shown as releasable. Incorporated: it is reported as neither resumable nor releasable in this
  run, with both values and the remedy.
- Testability, Note: the manual read-through covered only the Claude rendering, although Codex and
  portable place an ask block's `when` inline. Incorporated: all three targets are read.
- Testability, Note: the targeted round left out the changed test file. Incorporated: it is in the
  selector argv; the round stays uncovered and the new test first runs at the full-suite point.
- Scope, Note: `docs/user-guide/worktree-and-delivery.md` keeps a general sentence about records
  that cannot be resumed. Deliberately not incorporated: the section defers run details to the
  deliver guide, and the sentence still holds; recorded under assumptions.
- Scope, Note: the commit type `fix:` versus `feat:` decides the release level. Decided by the
  user: `fix:`, recorded under Requirement.

### Review history (2026-12-12, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    2 |

#### Findings

- Maintainability, Important: the Release bullet of the deliver user guide would still say every
  non-resumable candidate is listed for release. Incorporated: Approach step 8 and the affected
  files now also update that bullet.
- Maintainability, Note: "no candidate" clashed with step 3 "Report every candidate" and could drop
  the record from the report. Incorporated: worded as "reported in step 3 but offered in neither
  question".
- Maintainability, Note: the affected-files row said "new candidate step" although the steps must
  not be renumbered. Incorporated: the row now says the rule is appended to step 2.
- Testability, Note: the planned test did not cover the changed `ask` `when` lines. Incorporated:
  the test asserts both `when` lines through `askContracts(...)`.
- Testability, Note: evidence debt was checked for one eval suite only. Incorporated: the
  validation plan runs `verify` for all five suites.
- Error cases, Note: the invalid-value edge case had the order of events wrong. Incorporated: the
  conflict report comes first, then the `INVALID_INPUT` stop at the early base resolution, with
  nothing resumed or released in between.

## Open points

- No open points.
