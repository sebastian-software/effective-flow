# Surface new required dependencies during plan review

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #930

## Requirement

Issue #930 (open, no comments): during sebastian-software/dalo#1050 the plan grew from supporting
`CARGO_TARGET_DIR` to reading Cargo's build output with Node.js. Node.js thereby became mandatory
for a part of the docs check that had only needed a shell, and nobody decided this before
implementation, which led to rework. When a plan makes a tool or runtime mandatory for an existing
check, planning and plan review must identify the affected workflow, explain what the dependency
enables, and record the decision before implementation.

Guiding principle (user decision in this run): a new tool is introduced only when the issue cannot
be completed without it. Planning always aims for the smallest change that makes architectural
sense and fits the project. The check therefore makes a plan prove the dependency is necessary and
seriously evaluate the alternative without it. This plan itself stays minimal too: no new script,
only a prose fragment, template and lint mapping, pointers and tests.

The plan adds a sibling of the standard-workflow-fit check from #917 (released in 1.86.0): a lazy
fragment with its own trigger, plan subsection, review finding and contract test, wired to the same
sites. The two checks stay separate because their defaults are opposite. #917 excludes an
undecided optional addition. Here the dependency is usually the plan's own approach, and an
undecided one blocks.

Feature, because it adds new planning and review behavior to the shipped skill (`src/**/*.md`
is product source per `AGENTS.md`).

## Outcome checkpoint

A plan whose approach makes a toolchain, runtime, CLI or external service newly mandatory for an
existing check or workflow cannot be implementation-ready unless it names the affected check, what
the dependency enables, why no dependency-free alternative suffices, and a recorded decision. An
unattended run never accepts such a dependency on its own: it continues only on a dependency-free
alternative and otherwise blocks. The shell-only docs check gaining Node.js (dalo#1050) is the
regression case.

## Architecture decisions

- **Separate lazy fragment `src/shared/new-required-dependency.md`**, not an extension of
  `standard-workflow-fit.md`. The triggers differ, and so do the defaults (blocking vs.
  excluded).
- **Lazy-only reach, same six sites as #917:** `plan` Phase 4 (gap) and Phase 6 (review),
  `plan-issue` Phase 3 steps 1 and 3, `plan-review` Phase 2, and Issue Buddy flat planning's
  judgment bullet. No eager include. `contextBudget` values follow the build report. #917 added
  about 7 to 13 lines per tool file, and this change should land in the same range.
- **Trigger** (defined once, in the fragment): the planned approach makes a toolchain, runtime,
  CLI or external service newly **required** to run an existing check, build, test, CI step or
  documented developer workflow. A package triggers only when it brings such a new runtime or
  system prerequisite. "New" is judged per check or command: what that check needed before the
  change. This also covers moving an existing step to a different language runtime. Out of scope:
  a package inside an ecosystem the check already uses (a test helper or lint plugin), an optional
  tool whose absence the check skips cleanly, and a dependency that check already requires. Without
  the trigger there is no subsection and no finding.
- **Who checks the trigger, and against what:** the orchestrator of `plan`, `plan-issue` and
  `plan-review` checks the **current plan**, meaning its approach, every batch answer, and the
  ladder re-judgment after answers. It does not check only the requirement, because a dependency
  usually first appears when the approach changes. In Issue Buddy flat planning the judgment leaf
  checks the bound plan: the flat `when:` line names the flat-gap, flat-internal-review and
  flat-deep-review leaves. A judgment finding that names a newly required tool also fires the
  pointer.
- **Scope of the principle:** the fragment words the necessity principle as the reason for this
  check, not as a general planning rule it cannot enforce outside existing checks.
- **Subsection** `### New required dependencies` (German `### Neue Pflichtabhängigkeiten`), placed
  directly after `### Standard workflow fit`. In `plan.md` that is before `## Acceptance criteria`.
  In the `plan-issue` comment template it is before `### Assumptions`. For each dependency it
  records:
  - the affected check or workflow, with its location (file, CI job or command);
  - what the dependency enables, and why the existing toolchain cannot do it (necessity);
  - the smallest dependency-free alternative, or why none exists;
  - the decision: `Accepted (user, <date>)`, `Required by <cited binding constraint>`, or
    `Rejected → <dependency-free alternative>`.
- **Interactive decision:** accepting a new required dependency is always an explicit user
  decision, asked in the `planning-batch` round with the dependency-free alternative as an option.
  "Decide later" or no answer leaves an **implementation-blocking open point with a re-entry note,
  regardless of severity**. For this decision that outcome takes precedence over
  `planning-batch`'s generic open-point outcome. Rejection switches the approach to the
  alternative.
- **Late detection (user decision):** a required dependency that first surfaces in the ladder
  re-judgment after batch answers opens the existing second `planning-batch` round, exactly like a
  new Critical finding. The two-round cap stays, and there is no third round. The fragment states
  this override for this decision only. `planning-batch.md` stays unchanged.
- **Unattended and scored runs, new row P-DEP:** accepting the dependency is never an autonomous
  choice.
  - Scored runs (native scored controls and Issue Buddy flat planning) offer only dependency-free
    alternatives as choosable options. Scoring may pick among them, and the plan then records
    `Rejected → <alternative>`.
  - With no dependency-free alternative, the item has no choosable option, so no scoring leaf
    starts and the item becomes a blocking open point that forces `Revision required`. In flat
    planning this is the existing `optionless` blocker of `issue-buddy-flat-planning-core.mjs`. In
    native runs, `scored-decisions.md` blocks optionless items only at S-CLR and S-RUL (verified,
    `scored-decisions.md:240-241`). So P-DEP states the blocking outcome itself for S-BAT, S-DEC
    and S-RRL, using the same supersession pattern as P-FIT. A planning sub-run writes a blocker as
    an open point (`scored-decisions.md:94-99`), so no new record kind is needed. The helper and
    `scored-decisions.md` stay unchanged.
  - Unscored unattended runs record a blocking open point, with the dependency-free alternative as
    recommendation when one exists.
  - P-DEP lists the ten generic rows it constrains for this decision: P-CLR, P-RUL, P-BAT, R-DEC,
    R-RUL, S-CLR, S-RUL, S-BAT, S-DEC and S-RRL. P-CRT and P-VAL are covered through P-BAT. P-DPR
    decides nothing and needs no constraint.
- **Flat planning marker:** only the judgment leaf loads the fragment. It marks the finding with a
  fixed phrase ("new required dependency (only dependency-free options)") and names only
  dependency-free options. For a marked point, the writer keeps exactly those options, and the
  Reader seals only them, never adds one, and treats the point like a new Critical point for the
  second batch reader.
- **Binding constraints:** a dependency that project instructions, an accepted ADR or a security
  or compliance policy already require counts as decided once the constraint is cited. One that a
  binding constraint forbids is never offered as acceptable. The plan cites the constraint and uses
  the alternative. An example of such a constraint is "dependency-free shipped scripts" in this
  repository's `AGENTS.md`.
- **Review finding:** Scope, Important by default and always decision-requiring. It is raised for a triggered plan without
  the subsection, a dependency entry without a recorded decision, or a dependency the approach uses
  but the subsection omits. A documented rationale cannot close it. Only a recorded decision or a
  cited binding constraint can, so it always reaches the batch or `plan-review` Phase 3 and never
  ends up "documented as not incorporated". An implemented plan under retrospective review is
  exempt.
- **Ownership:** `effective-delivery` owns the judgment (`skill-ownership.json` consumer
  `new-required-dependency`, classification `delegate`). Its reusable guidance is pending
  upstream, as it was for #917. So the fragment's handoff puts the trigger, the four fields, the
  necessity rule and the decision rule into the judgment scope, and keeps a minimal fallback for
  when the skill is absent.
- **Coexistence:**
  - With standard-workflow-fit: a plan can trigger both checks. If an optional #917 addition would
    itself make a tool newly required for an existing check, both questions are asked together as
    one decision in the same batch round. Left undecided, the fit default wins: the addition is
    excluded, so the dependency is not required and nothing blocks. P-FIT likewise takes precedence
    over P-DEP for such an item. The blocking outcome applies only to a dependency in the required
    approach, and the `plan-review` Phase 3 bullet orders the two outcomes this way. A dependency
    rejected here stays rejected, and the fit mapping uses the alternative.
  - With `src/shared/dependency-version-policy.md`: this fragment decides whether a dependency is
    necessary at planning time. The policy keeps choosing the version at implementation time.
    `dependency-version-policy.md` stays unchanged.

## Affected files

| File                                                              | Description                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/new-required-dependency.md`                           | New lazy fragment: principle, trigger, handoff (who checks against what, and the judgment-scope sentence), subsection fields, interactive decision, P-DEP behavior, binding constraints, review finding, coexistence, minimal fallback, and a generic example (a shell-only docs check that gains Node.js to parse build output)                                                                                            |
| `src/tools/plan.md`                                               | Template subsection after `### Standard workflow fit`; "only when triggered" rule beside the existing fit rule; `lazy-include` pointers in Phase 4 and Phase 6, plus one inline sentence after the Phase 4 pointer ("an undecided new required dependency is a blocking open point"); `contextBudget`                                                                                                                       |
| `src/tools/plan-issue.md`                                         | Comment-template subsection before `### Assumptions`, German heading in its list of German forms, "only when triggered" line, pointers in Phase 3 steps 1 and 3, plus the inline sentence after step 1; `contextBudget`                                                                                                                                                                                                     |
| `src/tools/plan-review.md`                                        | Pointer in Phase 2 (against the loaded artifact); Phase 3 bullet: "Decide later" or no answer leaves a blocking open point for a dependency in the required approach, while one that comes only with an optional fit addition follows the fit exclusion; `contextBudget`                                                                                                                                                    |
| `src/shared/issue-buddy-flat-planning.md`                         | Pointer at the Judgment bullet, with a `when:` line naming the flat-gap, flat-internal-review and flat-deep-review leaves. The leaf reports the marked finding with `decisionNeeded: true` and only dependency-free options. One writer sentence (keep the options of a marked point) and one Reader sentence (seal only those options, never add one, and treat the point like a new Critical point for the second reader) |
| `src/shared/plan-contract.md`                                     | Row `New dependencies \| ### Neue Pflichtabhängigkeiten \| ### New required dependencies` after the Workflow fit row                                                                                                                                                                                                                                                                                                        |
| `src/scripts/plan-lint-core.mjs`                                  | Matching `PLAN_CONTRACT_MAPPING` entry (heading counts as its own language; a crossed heading counts as mixed)                                                                                                                                                                                                                                                                                                              |
| `src/shared/unattended-planning.md`                               | Row P-DEP as described above                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/new-required-dependency-contract.test.mjs`                  | New contract test modeled on `test/standard-workflow-fit-contract.test.mjs`; its invariant comments name dalo#1050 as the regression case                                                                                                                                                                                                                                                                                   |
| `test/plan-lint.test.mjs`                                         | Heading-language and crossed-heading cases                                                                                                                                                                                                                                                                                                                                                                                  |
| `test/unattended-planning-contract.test.mjs`                      | Add P-DEP to the required rows                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/developer-guide/build-system.md`                            | Add the fragment to the lazy-fragment list                                                                                                                                                                                                                                                                                                                                                                                  |
| `docs/developer-guide/skill-ownership.json`, `skill-ownership.md` | Consumer entry and a short "pending upstream" paragraph, as #917 did                                                                                                                                                                                                                                                                                                                                                        |
| `docs/user-guide/tools-understand.md`                             | Short user-facing paragraph next to the standard-workflow-fit one                                                                                                                                                                                                                                                                                                                                                           |

## Implementation details

### Approach

1. Write `src/shared/new-required-dependency.md` following the section layout of
   `src/shared/standard-workflow-fit.md`: Principle and trigger, Handoff, Subsection content,
   Decision (interactive, P-DEP, binding constraints), Review findings, Coexistence, Example.
   State each rule once, in this fragment only (AGENTS.md "Writing prompt text" points 1–2). The
   example stays generic, and the external issue number appears only in test comments.
2. Add the six `lazy-include` pointers. The `when:` line reads like "the current plan makes a
   toolchain, runtime, CLI or external service newly required for an existing check or workflow,
   or a judgment finding names one". Use "the loaded artifact …" for `plan-review` and the leaf
   phrasing for flat planning, as #917 does. Add the two inline sentences after the gap-step
   pointers.
3. Extend the plan template and its rules in `plan.md` and `plan-issue.md`, the bilingual mapping
   in `plan-contract.md`, and `plan-lint-core.mjs`.
4. Add the `plan-review` Phase 3 bullet, the P-DEP row, and the flat-planning writer and Reader
   sentences. `planning-batch.md`, `scored-decisions.md`, `dependency-version-policy.md` and
   `issue-buddy-flat-planning-core.mjs` stay unchanged. The behavior builds on the existing
   `optionless` and `owner-decision` blocker classes, on P-DEP's own blocking statement for S-BAT,
   S-DEC and S-RRL, and on the existing second batch round.
5. Write the contract test and the lint cases, update the docs, rebuild, and set each
   `contextBudget` from the `Always-loaded core (lines/budget)` report.

### Edge cases

- A dependency the check already requires (Node.js for this repository's `pnpm test`) does not
  trigger.
- A new package in an ecosystem the check already uses does not trigger. A package that needs a
  new system library or runtime does.
- An optional tool that the check skips cleanly when absent does not trigger. If the check fails
  without it, it triggers.
- A dependency added only to a new, separate workflow does not trigger this check. It may trigger
  standard-workflow-fit.
- In a scored run with several dependency-free alternatives, scoring picks among them. With none,
  the item blocks, and the run never accepts the dependency.
- A rejected dependency with no viable alternative stays a blocking open point that names the
  conflict. It is never resolved by assumption.
- A dependency that a binding constraint forbids is never offered as "Accept".

## Acceptance criteria

- [ ] `src/shared/new-required-dependency.md` exists, is reached only through exactly six
      `lazy-include` pointers (plan 2, plan-issue 2, plan-review 1, flat planning 1), and is
      included eagerly nowhere. Asserted by `test/new-required-dependency-contract.test.mjs`.
- [ ] The fragment states the necessity principle, the trigger, including the package boundary and
      the per-check judgment, the four fields, the binding-constraint rule, both coexistence
      sentences, and the judgment-scope handoff. The contract test asserts each through an exact
      phrase.
- [ ] Interactive blocking: the contract test asserts the "blocking open point regardless of
      severity" phrase, the "precedence over `planning-batch`" phrase, and the inline sentences in
      `plan.md`, `plan-issue.md` and `plan-review.md` Phase 3. It also asserts the late-detection
      phrase (a newly surfaced required dependency opens the second batch round) and the
      fit-precedence phrase (an undecided dependency that comes only with an optional fit addition
      follows the fit exclusion, and P-FIT takes precedence over P-DEP).
- [ ] Unattended rule: the contract test asserts that P-DEP and the fragment offer only
      dependency-free alternatives as choosable options. It asserts that with none, no scoring leaf
      starts and the run records a blocking open point with `Revision required`, stated in P-DEP
      for S-BAT, S-DEC and S-RRL. It asserts the ten constrained rows (P-CLR, P-RUL, P-BAT, R-DEC,
      R-RUL, S-CLR, S-RUL, S-BAT, S-DEC, S-RRL). It asserts the flat marker phrase at the judgment
      leaf, the writer sentence and the Reader sentence, and that the flat `when:` line names
      flat-deep-review.
- [ ] The review finding is Scope, Important by default and always decision-requiring, cannot be
      closed by a documented rationale, and covers a missing subsection, an undecided entry, and
      an omitted dependency. Asserted by the contract test.
- [ ] The bilingual heading pair sits directly after the workflow-fit heading in `plan.md` and in
      the `plan-issue` comment template. `plan-lint` accepts each heading in its own language and
      flags a crossed heading as mixed. Asserted by `test/plan-lint.test.mjs` and the contract
      test.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` (all `contextBudget` guards green) and
      `pnpm test:distribution` pass in CI order.

## Validation plan

- New `test/new-required-dependency-contract.test.mjs`. Each test names the invariant it protects
  (AGENTS.md point 5).
- New cases in `test/plan-lint.test.mjs` and `test/unattended-planning-contract.test.mjs`.
- The existing unit tests of `issue-buddy-flat-planning-core.mjs` cover the unchanged
  `optionless` and `owner-decision` blocker classes. No new helper test is needed because the
  helper does not change.
- `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, run through
  `t3-project` per the host runtime instructions.
- The unattended, scored and flat guarantees rest on the contract-test phrases for P-DEP, the
  constrained rows and the flat marker. No model run checks them.
- Optional, and only with the maintainer's consent, because `./local-link.sh` replaces the
  installed skill on the host: run `effective-flow plan` on a short requirement modeled on
  dalo#1050. This exercises only the interactive path. The plan must carry the subsection, offer
  the dependency-free alternative, and must not be reported ready while the dependency is
  undecided.

## Assumptions and open points

- Verified, no longer an assumption: native `scored-decisions` blocks optionless items only at
  S-CLR and S-RUL (`scored-decisions.md:240-241`). P-DEP therefore carries the blocking outcome for
  S-BAT, S-DEC and S-RRL itself.
- Out of scope: new runtime prerequisites of the shipped product outside any existing check or
  workflow.
- Out of scope: detecting a new dependency during implementation (`build`, `fix`, `apply`) when the
  code drifts from the plan.
- Out of scope: a new behavioural eval suite for plan review. #917 added none either, and the
  contract test covers the prose invariants.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         6 |    0 |
| Testability     |        0 |         0 |    3 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         0 |    4 |

### Findings

Deep interactive review (second judgment pass):

- Error cases, Important: native `scored-decisions` blocks optionless items only at S-CLR and
  S-RUL, so the plan's assumption failed at S-BAT, S-DEC and S-RRL. Incorporated: P-DEP states the
  blocking outcome for those sites itself.
- Architecture, Important: the constrained-row list lacked P-CLR, P-RUL and R-RUL. Incorporated:
  ten rows, with P-CRT, P-VAL and P-DPR explained.
- Error cases, Important: an undecided combined fit-and-dependency question had two opposite
  outcomes. Incorporated: the fit exclusion wins for a dependency that comes only with an optional
  addition, and P-FIT takes precedence over P-DEP there.
- Error cases, Important: the flat writer and Reader could not recognise a dependency decision.
  Incorporated: a fixed marker phrase, plus one writer and one Reader sentence.
- Architecture, Important: a dependency surfacing in the ladder was never asked. Decided by the
  user: it opens the existing second batch round. The default severity is stated (Important).
- Testability, Note: the flat pointer did not cover the deep-review leaf. Incorporated.
- Scope, Note: the principle read as universal. Incorporated: it is worded as the reason for this
  check.
- Testability, Note: the manual validation replaced the installed skill on the host.
  Incorporated: it is optional, needs the maintainer's consent, and the contract-test phrases are
  named as the evidence for the unattended path.

Gap analysis and internal review (first judgment pass):

- Error cases, Important: scored Issue Buddy flat planning would have auto-decided the dependency.
  Incorporated through the user decision: only dependency-free alternatives are choosable, and
  otherwise the existing `optionless` blocker applies.
- Architecture, Important: P-DEP did not say which scored and unattended rows it constrains.
  Incorporated (P-BAT, R-DEC, S-CLR, S-RUL, S-BAT, S-DEC, S-RRL), with a test phrase.
- Error cases, Important: `planning-batch` blocks an undecided point only when it is Critical.
  Incorporated: "blocking regardless of severity, with precedence over `planning-batch`", plus
  inline sentences at the gap steps.
- Error cases, Important: an Important finding could have been closed by a rationale. Incorporated:
  the finding is always decision-requiring.
- Scope, Important: the trigger also fired on every package. Narrowed by the user decision to
  toolchain, runtime, CLI or external service, with packages only when they bring a new
  prerequisite, judged per check.
- Architecture, Important: the trigger check ran only against the requirement. Incorporated: it
  runs against the current plan, including batch answers and the ladder.
- Maintainability, Note: the `delegate` classification overstated upstream coverage. Incorporated:
  judgment-scope handoff and a "pending upstream" note.
- Maintainability, Note: the boundary with `dependency-version-policy` was missing. Incorporated.
- Maintainability, Note: the external issue number was planned for shipped prose. Incorporated:
  generic example, issue reference kept in test comments.
- Maintainability, Note: the context-budget estimate was not credible. Incorporated: realistic range
  and build-report values.
- Testability, Note: the placement rule did not hold for the `plan-issue` template. Incorporated:
  per-file placement.
- Scope, Note: a double question when a #917 addition brings a dependency. Incorporated: both are
  asked as one decision.

Both passes ran through `effective-delivery`. The first pass combined the gap analysis and the
internal review.

## Open points

- No open points.

## Build completion

**Requirement:** Plans surface a toolchain, runtime, CLI or external service that the approach makes
newly required for an existing check or workflow as an explicit, blocking decision, so the
regression class of sebastian-software/dalo#1050 is caught at plan time (Refs #930).

**Architecture decisions:** The lazy sibling fragment `src/shared/new-required-dependency.md`
owns the trigger, the four recorded fields, the necessity rule, the decision rule and the
scored/unattended rule. Six lazy pointers load it from `plan`, `plan-issue`, `plan-review` and Issue
Buddy flat planning. The unattended row P-DEP constrains P-CLR, P-RUL, P-BAT, R-DEC, R-RUL, S-CLR,
S-RUL, S-BAT, S-DEC and S-RRL; P-FIT takes precedence. `planning-batch.md`, `scored-decisions.md`,
`dependency-version-policy.md`, `standard-workflow-fit.md` and
`issue-buddy-flat-planning-core.mjs` stay unchanged.

**Affected files:** `src/shared/new-required-dependency.md` (new), `src/tools/plan.md`,
`src/tools/plan-issue.md`, `src/tools/plan-review.md`, `src/shared/issue-buddy-flat-planning.md`,
`src/shared/plan-contract.md`, `src/shared/unattended-planning.md`,
`src/scripts/plan-lint-core.mjs`, `docs/developer-guide/build-system.md`,
`docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`,
`docs/user-guide/tools-understand.md`, `test/new-required-dependency-contract.test.mjs` (new),
`test/plan-lint.test.mjs`, `test/unattended-planning-contract.test.mjs`.

**Implementation details:** The optional subsection `### New required dependencies`
(`### Neue Pflichtabhängigkeiten`) records the affected check, what the dependency enables, the
dependency-free alternative and the decision. An undecided dependency is a blocking open point
regardless of severity; a dependency surfacing first in a batch answer or the ladder re-judgment
opens the second batch round. Scored and flat runs choose only dependency-free alternatives and
otherwise block; the flat marker `new required dependency (only dependency-free options)` seals the
options in every queue. The plan-review finding is Scope, Important by default and always
decision-requiring. Context budgets: `plan` 853, `plan-issue` 907, `plan-review` 540.

**Test results:** `pnpm agent:check`, `pnpm test` (7887 tests: 7791 pass, 0 fail, 96 skipped),
`node build.mjs` and `pnpm test:distribution` pass in the runner on the final tree.

**Pending post-merge criteria:** none.

**Deviation after delivery:** The PR review (recensor) found that
`issue-buddy-flat-planning-core.mjs` admits only Critical findings to the second flat-planning
batch, so a late new-dependency finding at its default Important severity failed with
`SECOND_BATCH_SCOPE`. With the user's approval the helper now also admits a finding carrying the
`new required dependency (only dependency-free options)` mark, without changing its severity, and a
runtime regression test covers it. This supersedes "helper stays unchanged" for that one guard.

**Review result:** One routed Node.js review over the full diff; all findings fixed in the
incorporation pass and confirmed by the re-check.

## Review findings

**Date:** 2026-12-06
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     5 |
| Open / Not implemented |     0 |
