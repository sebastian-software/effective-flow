# Write exact package dependencies and link plans to their concept package

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/develop

## Approval view

- **Intent.** Work package 1 of
  `docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md`: package order
  and the plan of a package can be read without interpreting prose.
- **Dependencies in concepts.** The deep concept review writes one exact line per package:
  `- Dependencies: none.` or `- Dependencies: 0, 1.`. Conditions and remarks go elsewhere.
- **Older concepts.** They stay valid. A line that is not exact, such as "2 for the header field",
  reads as "not known", never as a guess.
- **Back-reference in plans.** A plan written from a concept handoff carries
  `**Concept package:** <concept file name without .md>#<N>`, the same key the concept plans for its
  package claims. The label is the same in German and English plans.
- **How it is written.** A new read-only helper recognizes the handoff and returns the line. `plan`
  never composes it by hand. If the handoff does not resolve, the plan is written without it and the
  run says so in one line.
- **Check in the concept review.** The same helper reports missing or inexact lines, unknown or
  circular dependencies and handoffs that would not resolve. The review fixes them before it marks a
  concept as elaborated. The concept contract therefore also fixes two forms it leaves open today:
  packages are numbered list items, and a handoff starts with "Work package N" and names the file.
- **Decisions taken.** The reference uses the concept name, not its path. `overview` does not read the
  new field yet; that is work package 2. One plan names at most one package.
- **Non-goals.** No package states, claims, coordination or launches. No bulk rewrite of existing
  concepts or plans. No change to what `foundation` requires or to the approval digest.
- Glossary change: Concept package — new
- **Risks.** The new header row touches the guarded plan contract, and changed sources make recorded
  eval evidence stale. That debt is reported, not repaired here.

## Requirement

Work package 1 of the concept
`docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md`. Its section
"A portfolio, derived on every call" derives package states from the concept's packages with
machine-readable dependencies and from plan files with a back-reference to their package. Today
neither exists: dependencies are prose that nothing parses, and `overview` guesses a plan's package
from its sentences.

The concept's completion condition: an existing concept with prose dependencies still parses, a new
concept's dependencies parse exactly, `foundation` still initializes from both, and a plan written
from a handoff carries the back-reference.

Workflow: Feature, because concepts and plans gain new contract fields and a new helper reads them.

## Outcome checkpoint

**Primary source:** `docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md`, work package 1, repository `sebastian-software/effective-flow`, target `origin/develop`

**Original outcome:** A reader derives package order and each package's plan without parsing prose; existing concepts and `foundation` keep working.

**Last evaluated attempt:** none

**No-progress count:** 0

**Cumulative approach:** none before this plan

**Continuation decision:** none

## Architecture decisions

- **One exact dependency grammar, no tolerant reading.** An exact line is a list item of the package
  with the label `Dependencies:` or `Abhängigkeiten:`, plain or bold, and a value that is either
  `none`/`keine` (first letter in either case) or package numbers separated by comma and space, with
  an optional final period.
  Anything else gives `null`. Reading "2 for the header field" as `[2]` would drop the condition, and
  "none on issue #1090" shows that digits in prose are not package numbers.
- **Three states stay distinguishable.** A package's `dependencies` is an array (`[]` for none) or
  `null`; `dependencyText` keeps the line's raw value, or is `null` without a line. Later readers
  can stop on `null` and show the text. The older label `Depends on:` in one concept is not
  recognized and reads as a missing line.
- **Parsing and judging are separate.** `conceptFacts` returns numbers as written. A pure
  `packageProblems` function judges them, so an unknown or circular dependency never breaks
  `overview` or `foundation`, and work package 2 can reuse the check.
- **A separate CLI, not a new `effective-flow-mechanics` operation.** `concept-facts.mjs` becomes the
  thin entry over `concept-facts-core.mjs`, the repository's usual pair. Three eval suites name the
  mechanics helper's import graph as seeds; a new import there would widen all of them.
- **`plan-lint-core.mjs` owns the header value.** It owns the plan-file contract, so it exports the
  value's validator and formatter. `concept-facts-core.mjs` imports them; the import direction is
  never reversed.
- **`concept-facts-core.mjs` owns reading concept files.** `conceptRootOrNull`, `listConceptFiles`,
  `conceptFile`, `readConceptText`, `confinedConcept`, `relativeInside` and `MAX_CONCEPT_BYTES` move
  there from `overview-core.mjs` with unchanged behavior. `overview-core.mjs` imports them and
  re-exports `relativeInside` and `MAX_CONCEPT_BYTES`, which are public today.
  `resolveConceptReference` stays, because it needs overview's plan slug. This follows
  `docs/adr/mechanics-helpers-import-owning-cores.md`: no second copy of a guard. The module comment
  that calls the file a dependency-free leaf changes accordingly.
- **Concept name instead of path (user decision).** The name equals the approval receipt's
  `artifactId`, stays valid when `concept.dir` changes, and puts no `.effective-flow/` path into a
  plan in hidden mode. The path stays in the plan's prose.
- **`overview` waits for work package 2 (user decision).** It keeps matching by prose, which new
  plans still contain.
- **One package per plan.** A second line is an error. A plan that covers several packages names the
  one it was started from and mentions the others in prose, as today.

## Affected files

| File                                                                                       | Description                                                                                                                                                         |
| ------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/concept-facts-core.mjs`                                                       | Dependency parse, `packageProblems`, handoff resolution, the moved concept-file reader, the operations                                                              |
| `src/scripts/concept-facts.mjs`                                                            | New read-only CLI entry with the operations `packages` and `resolve`                                                                                                |
| `src/scripts/overview-core.mjs`                                                            | Imports the moved concept-file reader; behavior unchanged                                                                                                           |
| `src/scripts/plan-lint-core.mjs`                                                           | Mapping row, header reader, value validator and formatter, lint keys, publication metadata gate                                                                     |
| `build.mjs`                                                                                | `concept-facts.mjs` in `RUNTIME_SCRIPT_FILES`                                                                                                                       |
| `scripts/distribution-smoke.mjs`                                                           | The new script in the expected list                                                                                                                                 |
| `scripts/workflow-contract-tests.mjs`, `test/workflow-contract-tests.test.mjs`             | `concept-facts-core` test added to the `plan-lint-core.mjs` entry; new entries for the two concept-facts scripts and the new fragment, as the mapping rules require |
| `src/shared/concept-contract.md`                                                           | Exact dependency line, package and handoff form in the roadmap contract, both languages, legacy rule, draft rule for a written roadmap                              |
| `src/shared/plan-contract.md`                                                              | Mapping row and rules of the Concept package field                                                                                                                  |
| `src/shared/plan-lint.md`                                                                  | The two new lint keys                                                                                                                                               |
| `src/shared/plan-concept-package.md`                                                       | New lazy fragment: when and how `plan` resolves a handoff                                                                                                           |
| `src/tools/plan.md`                                                                        | Lazy pointer in Phase 1; one placement and revision sentence in Phase 3; `conceptPackageError` in the Phase 5 finding list; `contextBudget`                         |
| `src/tools/concept-review.md`                                                              | Writes the exact line and runs the check before `Elaborated`; `contextBudget`                                                                                       |
| `test/concept-facts-core.test.mjs`                                                         | New: parse, problems, resolution, CLI, fixtures of the real shapes                                                                                                  |
| `test/plan-lint.test.mjs`, `test/build-lib.test.mjs`                                       | Header field, lint keys, mapping projection                                                                                                                         |
| `test/foundation-core.test.mjs`, `test/overview-core.test.mjs`                             | Regression for prose and exact concepts                                                                                                                             |
| `test/workflow-contracts.test.mjs`, `test/execution-profile-contract.test.mjs`             | Prompt contracts and the shipped-script list                                                                                                                        |
| `docs/system/glossary.md`                                                                  | Term "Concept package"                                                                                                                                              |
| `docs/developer-guide/plan-conventions.md`, `docs/developer-guide/terminology.md`          | The header field                                                                                                                                                    |
| `docs/developer-guide/build-system.md`, `docs/developer-guide/release-and-installation.md` | The helper, the contract-test mapping and the shipped-script list                                                                                                   |
| `docs/user-guide/tools-understand.md`                                                      | Dependencies and back-reference in the concept section                                                                                                              |

## Implementation details

### Approach

Start from the current `origin/develop`; it contains the portable-only build (`3f59b8e2`), which
changed `build.mjs`, `build-lib.mjs` and the `plan` context budget.

1. **Plan header field.** Add the mapping row `Concept package` with the identical German and English
   label `**Concept package:**` directly after `Target path`, at the same position in
   `PLAN_CONTRACT_MAPPING` and in the table of `plan-contract.md`. The field stands after the doc
   fields and before Base branch and Issue, so Issue stays last.
2. **Header reader.** Add `readConceptPackageHeader` on the model of `readBaseBranchHeader`: header
   block only, fenced lines ignored, exactly one space after the label. The value is
   `<concept name>#<N>`, where the name has the `YYYY-MM-DD-<slug>` form of the concept file
   convention and `N` is a non-negative safe integer without leading zeros. Lint entries gain
   `conceptPackage` (`{ concept, number }` or `null`) and `conceptPackageError` (`invalid`,
   `ambiguous` or `null`). `publicationMetadataFromText` rejects a non-null error like its siblings.
3. **Dependency parse.** Extend each package in `conceptFacts` with `dependencies` and
   `dependencyText`. The line must belong to the package's own list, be indented under its number and
   lie outside fences. A second dependency line, or a continuation line under the first, makes
   `dependencies` `null`. `number` and `handoff` keep their meaning.
4. **Handoff resolution.** Add a pure function that reads a requirement text and `conceptDir`. It is
   a handoff when it starts with `Work package <N>` or `Arbeitspaket <N>`, in any letter case, and
   names a dated concept file ending in `.md`.
   - A leading `effective-flow plan` call with its quotes is accepted, also with the prefix `/` or
     `$`, so a stored handoff line and the argument `plan` receives resolve alike.
   - Only a path directly in `conceptDir` or a bare dated file name counts as a concept file. Other
     paths, such as a plan file named in the same text, are ignored; without
     a concept file the text is `not-a-handoff`.
   - Two different concept files are `ambiguous`, and so is a package number the concept uses twice.
5. **Package check.** `packageProblems` returns codes with the package number for: no packages, a
   repeated package number, a missing, repeated or inexact dependency line, a repeated, unknown or
   self-referencing dependency, a cycle, a missing handoff, and a handoff that does not resolve to
   this concept and package.
6. **Helper.** `concept-facts.mjs` reads one JSON object on standard input and returns the usual
   `{ ok, operation, data }` envelope with the exit codes of `effective-flow-mechanics.mjs`. Both
   operations only read, and returned concept strings are marked as quoted data.
   - `packages` takes `cwd`, `conceptDir` and `concept` (a file name or the path in that directory)
     and returns title, status, packages and problems.
   - `resolve` takes `cwd`, `conceptDir` and `text` and returns the outcome `resolved` with
     `concept`, `number` and the complete `header` line, or `not-a-handoff`, `ambiguous`,
     `concept-not-found`, `concept-unreadable` or `package-not-found`.
   - The operations classify the following cases themselves, because the moved readers return `null`
     for several of them alike:

     | Case                                                             | `packages`      | `resolve`                   |
     | ---------------------------------------------------------------- | --------------- | --------------------------- |
     | Unknown or missing key; `cwd` relative, missing or not canonical | `INVALID_INPUT` | `INVALID_INPUT`             |
     | `conceptDir` absolute, with `..`, or resolving outside `cwd`     | `UNSAFE_PATH`   | `UNSAFE_PATH`               |
     | Concept path outside `conceptDir`                                | `UNSAFE_PATH`   | not a concept file (step 4) |
     | Concept file is a symbolic link or no regular file               | `UNSAFE_PATH`   | `UNSAFE_PATH`               |
     | Directory or file absent                                         | `NOT_FOUND`     | `concept-not-found`         |
     | File oversized or unreadable                                     | `UNREADABLE`    | `concept-unreadable`        |

7. **Concept contract and review.** `concept-contract.md` states for an elaborated concept, in both
   languages:
   - each package is a top-level numbered item;
   - the exact dependency line; conditions belong in the scope or a separate `Note:` item;
   - the handoff is one inline code span on the `Handoff:`/`Übergabe:` line, and its requirement
     starts with `Work package <N>`/`Arbeitspaket <N>` and names the concept file by its path;
   - older concepts in another form stay valid; their dependencies read as unknown.

   The contract's draft rule changes: the empty state applies until the deep review has written the
   roadmap. A concept that stays or returns to draft afterwards keeps its packages.

   `concept-review.md` Phase 4 points to the contract instead of repeating it. The review runs
   `packages` on the written file only when Phase 6 would otherwise set `Elaborated`, that is, with no
   critical finding and no blocking open point left. It fixes every problem. A remaining problem or a
   failed call sets the status to draft, also for a concept that was elaborated before, is named in
   the result and becomes an open point. An older concept is converted only when it is reviewed
   again; a dependency whose meaning is unclear goes to the review dialog.

8. **`plan`.** Phase 1 gets a lazy pointer for an argument that names a work package and a concept
   file. The fragment runs `resolve` on the unchanged requirement text in the literal call shape of
   `helper-call-shape.md`: quotes JSON-escaped, an apostrophe written as `'\''`. `resolved`: write
   `data.header` verbatim. Any other outcome or a failed call: write no field and report one line;
   for `not-a-handoff` it names the expected form. A revision keeps a valid
   existing field unchanged. An invalid or repeated one is resolved again from the handoff if the run
   has one, otherwise removed and reported. Phase 3 names only placement and the revision rule, and
   Phase 5 treats a non-null `conceptPackageError` as a finding. Unattended issue planning is
   unchanged.
9. **Guides, glossary and lists.** Update the files in the table. The glossary term stands under
   "Workflow terms": a numbered work package in a concept's roadmap; a plan refers to it as
   `<concept name>#<N>`; avoid: planning package.

### Edge cases

- **Package numbers start at 0:** `0` is a valid number in dependencies and in the reference.
- **Handoff for another checkout:** the concept file is absent there, so the plan has no field and the
  run reports it.
- **Text without a package number or concept file:** `plan` does not call the helper and reports
  nothing.
- **Both named, but not in handoff form,** such as "Plan work package 2 of …": `not-a-handoff`; the
  plan has no field and the run says so.
- **Concept without numbered list items,** such as one with `### 1.` headings: it still parses with
  zero packages; the check reports `no packages`, and `resolve` gives `package-not-found`.
- **Draft concept:** `resolve` ignores the concept status. A handoff exists only once the roadmap is
  written, and planning does not depend on approval today.
- **Hidden mode:** `cwd` is `RUNTIME_STATE_ROOT` for both operations. The field holds no private
  path.
- **Renamed concept file:** the field keeps the old name. Readers then find no concept; concept files
  have no rename or archive step.
- **Older installed versions:** they ignore the unknown header line.

## Acceptance criteria

- [x] Every concept in `docs/concept/` on the base commit yields the same title, status, package
      numbers and handoffs as before the change; the PR description records this one-time comparison.
- [x] A fixture copy of the coordination concept's roadmap yields exactly the dependency arrays its
      lines state, including `[]` for `none.` and a dependency on package 0.
- [x] German and English, plain and bold exact lines parse; prose, ranges, trailing remarks, a second
      line and a wrapped line each give `null` with the raw text of the first line's value.
- [x] `packages` reports each problem named in step 5 in a dedicated test case and none for a correct
      concept.
- [x] `foundation` `inspect` admits an approved, elaborated concept with prose dependencies and one
      with exact dependencies.
- [x] `resolve` returns the correct header line for one fixture of each handoff form used in
      `docs/concept/` whose package is a numbered list item, including the `/effective-flow plan`
      form and one that also names a plan file, and the defined outcome for each non-matching case.
- [x] A test covers each cell of the case table in step 6.
- [x] A plan with the field lints without a finding in German and in English; a malformed or repeated
      field sets `conceptPackageError`; a plan without the field has `null` in both keys.
- [x] Contract tests prove that `plan` loads the fragment only for a concept handoff, takes the
      header from the helper, keeps a valid field on revision and fixes a non-null
      `conceptPackageError`, and that `concept-review` runs the check before it sets `Elaborated` and not for a concept
      that stays a draft for another reason.
- [x] One `effective-flow plan` run on the built skill with a real handoff produces a plan file with
      the correct field; the PR description records the call and the resulting header.
- [x] `overview` returns unchanged results in its existing tests.
- [x] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During work: the targeted test files, plus `pnpm test:workflow-contracts` for changed workflow
  sources.
- Parser tests on fixtures: copies of the real dependency and handoff shapes, plus synthetic concepts
  with `### 1.` headings and with a handoff in a code fence. No test reads the live concepts, so an
  ordinary concept edit cannot break the suite.
- One-time comparison of `conceptFacts` before and after the change over all tracked concepts.
- `node build.mjs`: mapping projection, placeholder tokens, lazy includes and context budgets. Set
  the budgets of `plan` and `concept-review` from its report, only if they grow.
- Full-suite point in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`.
- `pnpm eval all verify`, read-only: report the resulting evidence debt in the PR. No eval run is
  recorded for this plan.
- Manual run of `plan` with a handoff, by the top-level session or the maintainer, because `plan` asks
  questions. It uses a disposable checkout and reads the candidate's
  `dist/portable/effective-flow/SKILL.md` by absolute path; the installed skill stays unchanged. It
  stops before publication.

## Assumptions and open points

- Verified: only `overview-core.mjs` and `foundation-core.mjs` import `conceptFacts`; `foundation` uses
  only the status, and no code serializes package objects. New package fields therefore change no
  envelope.
- Verified: the approval digest of a plan or concept covers the approval view, not header fields or
  the roadmap. Existing approvals stay valid.
- Verified: no code rejects unknown header lines; "Issue is the last header line" is a prose rule with
  one contract test.
- Assumption: concept files follow the `YYYY-MM-DD-<slug>.md` convention, as all current ones do. A
  file with another name cannot be referenced and reads as `not-a-handoff`.
- Assumption for work package 2: the first plan `foundation` writes starts from no handoff, so it has no
  Concept package field and stays matched through its concept link.
- Other open work changes neighboring files: the undelivered plan
  `2026-12-11-split-the-merge-gate-delegated-run-and-move-phase-bodies-into-subagents.md` covers the
  merge gate only and does not touch these contracts.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         1 |    0 |

### Findings

All findings are incorporated.

- **Scope, Important:** the check demanded numbered packages and a fixed handoff form that the concept
  contract did not state. The contract now states both (step 7).
- **Error cases, Important:** the check would have reported an unwritten roadmap, and a failed check
  contradicted the draft rule. It now runs only before `Elaborated`, and the draft rule is adjusted
  (step 7).
- **Error cases, Important:** error codes and outcomes were not assigned. Step 6 now has a case table.
- **Maintainability, Important:** the glossary definition contradicted the use of the term. It now
  defines the package itself (step 9).
- **Error cases, Note:** a request close to the handoff form lost the field silently. The run now
  reports it (step 8).
- **Testability, Note:** the manual run did not say who runs it and how the built skill is loaded. The
  validation plan now does.

## Open points

- No open points.

## Build completion

**Result:** Concept roadmaps have an exact dependency line that `concept-facts` reads and `concept-review` checks. A plan written from a concept handoff names its concept and work package in its header.

**Implementation details beyond the plan:**

- Each parsed package carries `dependencyLineCount`, so the check can tell a repeated dependency line from an inexact one.
- The mechanical gate of `flow-upgrade` also rejects a plan with a `conceptPackageError`.
- The header reader of `plan-lint` no longer uses a regular expression with quadratic run time; its results are the same.
- `test/build-lib.test.mjs` is unchanged: its projection tests already cover the new mapping row.

**One-time comparison:** titles, statuses, package numbers and handoffs of all 8 concepts with 60 packages are the same before and after the change. All 60 handoffs resolve.

**Manual `plan` run:** the built skill planned `Work package 7 of concept docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md: …` in a disposable checkout. The plan got the header `**Concept package:** 2026-12-16-coordinated-parallel-development-across-t3-code-threads#7` and linted without a header error. Gap analysis and plan review ran as one judgment. The run stopped before publication with three open points, and the checkout was removed.

**Validation:** The full suite ran once on the implementation before the review corrections: 9,442 tests, 9,429 passed, 13 skipped, none failed. The corrections were checked with the format check, the build, the distribution suite and the affected tests; none failed. The full suite on the final state runs in CI.

**Eval evidence:** `pnpm eval all verify` reports the debt that already existed on the base and no integrity error.

## Review findings

**Date:** 2026-12-26
**Reviewer:** Node.js reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     8 |
| Open / Not implemented |     0 |

Two further notes needed no change: a concept file without a date in its name cannot be referenced, as the plan assumes, and `test/build-lib.test.mjs` stayed unchanged for the reason above.
