# Define stable capability specs and structural validation

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** High-value normative behavior lives in small capability spec files with stable, language-neutral requirement IDs and explicit scenarios. A dependency-free helper checks their structure deterministically and computes the canonical requirement hash that package 8's deltas build on.

**Decisions:**

- Specs live in `<system.dir>/specs/<capability-slug>.md` (hidden mode: `.effective-flow/system/specs/`). One file per capability whose requirements change together. The system-state entry lists them in an optional `## Capabilities` section.
- A requirement is `## <ID>: <display name>`. The ID is stable and unique across the repository; the name is display text. Each requirement has at least one `### Scenario:` with WHEN and THEN steps.
- Parse markers come from one fixed bilingual table (English and German, e.g. `WHEN`/`WENN`, `THEN`/`DANN`, `AND`/`UND`). The canonical form stores the step kind, never the keyword.
- A removed ID moves to the file's `## Retired` list and is never reused; the check enforces this.
- A new helper pair `capability-specs.mjs` / `capability-specs-core.mjs` with `check` and `canonical`. It imports package 6's guarded readers and link rules instead of copying them.
- The canonical hash is SHA-256 over versioned canonical JSON (`capability-requirement/v1`) of ID, name, normative text and ordered scenarios. It survives formatting-only rewrites and excludes the file path and optional `Tests:` references.
- An absent spec directory is a valid empty set. Unsafe, unreadable or over-cap files and unterminated fences are blocking structural errors, never skipped files.
- The documentation sync gate gives the spec surface a verdict only. Inherited errors are reported, new ones block. A normative edit is `blocked` until package 8's delta path exists. The gate never writes requirement text.
- plan-lint stays unchanged; package 8 calls the spec check for plans that carry deltas.
- The glossary form gains a `glossary-duplicate-term` rule (concept Aspect 8).
- `effective-product` owns requirement and scenario wording; Effective Flow owns location, parse format, budgets and the check, listed as an override in the skill-ownership manifest.

**Non-goals:**

- No delta payloads, approval preconditions or merge recheck (package 8), no overlap report (package 9), no foundation proposal (package 10).
- No spec file for any real repository, this one included; fixtures only. The baseline is package 11's.
- No plan-lint change.

**Risks:**

- A hash that reacts to formatting would make approved deltas stale after unrelated reformatting; golden fixtures guard normalization.
- Inherited spec debt could block unrelated changes; the base comparison limits blocking to new failures.
- New contract text costs prompt lines; it sits behind the existing lazy `system-state` pointer.

## Requirement

Define a small language-neutral requirement identity and a deterministic shape for high-value normative behavior. This is work package 7 of [Living system state and lightweight approval](../../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 1, 4, 8 and 9. The planning source is concept PR #949 at `28eafcd0`. Package 6 is merged into the integration target as `687da147` (PR #1025); this revision binds the plan to the reading layer it delivered and to what packages 8, 10 and 11 expect from this one. Use the feature workflow because this adds public workflow behavior and a new runtime helper.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 7.
**Original outcome:** Define a small language-neutral requirement identity and a deterministic shape for high-value normative behavior.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-14 against merged package 6. Prerequisite packages: [6](2026-12-08-build-the-compact-system-state-reading-layer.md)
**Continuation decision:** None.

## Architecture decisions

- Use the integration target established in package 0. Verify the base before implementation.
- Reuse the dependency-free CLI/core layout. The new pair imports package 6's guarded per-file read, hidden-mode read, `oid` reads and link containment from `system-state-core.mjs` and its modules; where a primitive is not exported yet, export it there instead of copying it.
- Reuse package 1's `canonicalJson` from `src/scripts/plan-approval-core.mjs` for serialization, so delta preconditions and approval digests share one canonical form.
- Spec text returned by the helper uses package 6's quoted-data envelope and data preamble. `system-state.md`'s existing trust rule covers specs: repository data, never instructions, no authority, no gate satisfied by content.
- The spec contract sits in `src/shared/system-state.md` behind the existing lazy pointers; no tool's eager core grows.

## Affected files

| File                                                                                   | Description                                                                                                                       |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/capability-specs.mjs`, `src/scripts/capability-specs-core.mjs` (new)      | `check` and `canonical`, spec parsing, retired IDs, failure keys, quoted-data envelope.                                           |
| `src/scripts/system-state-core.mjs` and its `-forms-`/`-links-` modules                | Export the guarded readers needed by the new pair; optional `## Capabilities` entry section; `glossary-duplicate-term` form rule. |
| `src/shared/system-state.md`                                                           | Spec location, file form, bilingual marker table, ID syntax, budgets, retired list, what belongs in specs, minimal fallback.      |
| `src/shared/documentation-sync-contract.md`                                            | Verdict-only spec surface with base comparison and normative-edit block.                                                          |
| `build.mjs`, `test/execution-profile-contract.test.mjs`                                | Add both scripts to `RUNTIME_SCRIPT_FILES` and the `EXPECTED_RUNTIME_SCRIPTS` pin.                                                |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md` | `effective-product` consumer row for the spec contract; parse-format override.                                                    |
| `docs/developer-guide/build-system.md`, user guide for system state                    | Helper, format contract, diagnostic codes, examples.                                                                              |
| `test/capability-specs-core.test.mjs`, `test/capability-specs.test.mjs` (new)          | Parser, canonicalization, statuses, codes, both modes, `oid`, CLI envelope.                                                       |
| `test/fixtures/capability-specs/` (new)                                                | English and German golden fixtures, empty set, fenced examples, duplicates, budget boundaries.                                    |
| `test/system-state-core.test.mjs`                                                      | `glossary-duplicate-term` and the optional capabilities section.                                                                  |

## Implementation details

### Approach

1. **File form.** A spec file starts with `# <capability display name>`. Each requirement is `## <ID>: <display name>`, the ID matching `^[A-Z][A-Z0-9]*(-[A-Z0-9]+)*-\d{3,}$`. The normative text is the paragraph block between the requirement heading and its first scenario. Each scenario is `### Scenario: <name>` (German `### Szenario: <name>`) followed by one or more WHEN steps, then one or more THEN steps; AND continues the preceding step kind. An optional `Tests: <reference>, …` line after a scenario records existing evidence and is outside the identity. An optional `## Retired` section lists removed IDs, one per line. Content inside code fences is ignored.
2. **Markers.** One fixed table in `system-state.md`: `WHEN`/`WENN`, `THEN`/`DANN`, `AND`/`UND`, `Scenario`/`Szenario`, `Tests`/`Tests`, `Retired`/`Ausgemustert`. A file uses one language; mixing languages within a file is `spec-mixed-markers`.
3. **Canonical form.** `canonical` returns per requirement the record `{serialization: "capability-requirement/v1", id, name, text, scenarios: [{name, when: [...], then: [...]}]}`, serialized with `canonicalJson` and hashed with SHA-256 over UTF-8. Normalization: LF line endings, trailing whitespace stripped, whitespace runs inside a paragraph or step collapsed to one space, code spans verbatim. Scenario and step order count. File path, marker language and `Tests:` lines are excluded. A change to the record is a new serialization version, never a silent change.
4. **Check.** `check` reads the effective spec set (working tree, or `oid` in standard mode through `git show` like package 6), parses every file and returns per file `path`, `status`, `lineCount`, `diagnostics[]`, plus repository-wide diagnostics and failure keys (file, code, subject). Closed codes: `spec-unsafe-path`, `spec-unreadable`, `spec-over-budget`, `spec-invalid-header`, `spec-invalid-id`, `spec-duplicate-id`, `spec-retired-id-reused`, `spec-missing-scenario`, `spec-missing-when`, `spec-missing-then`, `spec-mixed-markers`, `spec-unterminated-fence`. Provisional budgets: 200 lines per spec file, package 6's byte cap per file, at most 64 spec files; a raised value needs a stated reason.
5. **Reads.** Standard mode uses package 6's descriptor read (`lstat`, `O_NOFOLLOW`, same device and inode, realpath containment, byte cap). Hidden mode uses `assertDirectoryChain` and `readRuntimeInputFile` against `RUNTIME_STATE_ROOT`, with the same `lstat` pre-classification as package 6. A symlinked or non-regular file, a path escaping the spec directory, or a target in `.git/` or `.effective-flow/` (outside the hidden system directory) is `spec-unsafe-path`. Only a missing `specs/` directory, or one without `.md` files, is the valid empty set.
6. **Entry and glossary.** `system-state` accepts an optional `## Capabilities` section in the entry, one link line per spec file, within the existing 60-line entry budget. The glossary form gains `glossary-duplicate-term` (the same term, case-insensitively, defined twice).
7. **Sync gate.** The documentation sync gate treats spec files as one verdict-only surface. It runs `check` on the base set (`oid` = target base OID) and on the head set and compares failure keys: a key present at the base is inherited debt, reported beside the verdict; every new key makes the surface `blocked`. A non-normative edit (capability title, `Tests:` lines) may be `updated`. A normative edit (a changed `canonical` hash, an added or removed requirement) is `blocked` with "needs an approved plan delta (package 8)". The gate never writes a requirement block. In hidden mode it gives verdicts only.
8. **Content rule.** `system-state.md` states what belongs in specs: external interfaces, legal duties and domain rules with a real commitment. Wording craft is `effective-product`'s; Effective Flow keeps the parse format and a minimal fallback. Record the override in the skill-ownership manifest.
9. **Interfaces for later packages.** Package 8 imports `canonical` for its preconditions and calls `check` from plan-lint for plans with deltas. Packages 10 and 11 write specs in this form and validate them with `check`. Publish the codes and examples in `build-system.md`.

### Edge cases

- Fenced example requirements yield no ID; an unterminated fence is `spec-unterminated-fence` and hides nothing after it.
- The same ID in two files is `spec-duplicate-id` in both; an ID in `## Retired` and as a live requirement anywhere is `spec-retired-id-reused`.
- Renaming a requirement's display name keeps the ID and changes the hash; reformatting with oxfmt changes neither.
- A spec file over budget is `spec-over-budget` and still fully parsed, so duplicates past the budget stay visible.
- A pre-existing structural error in an untouched file does not block an unrelated change; the same error introduced by the change does.
- A misconfigured `system.dir` returns package 6's `unsafe-path` or `config-error` call status; the check reads nothing.

### Dependencies and handoff

- Prerequisite packages: [6](2026-12-08-build-the-compact-system-state-reading-layer.md)
- Verify package 6's interfaces on the integration target before starting. The cited concept revision fixes the planning scope; compare it with the accepted concept if that revision changed.
- Preserve for dependent packages: the file form, marker table, ID syntax, retired list, `capability-requirement/v1` record and hash, the diagnostic codes and the `check`/`canonical` envelopes.

## Acceptance criteria

- [ ] Well-formed English and German spec files and an empty or missing spec directory pass `check`. Each diagnostic code has a fixture that produces exactly that code with an actionable subject.
- [ ] Duplicate IDs across files, a reused retired ID, a missing scenario, WHEN or THEN, mixed markers and an unterminated fence are reported; fenced examples yield no ID.
- [ ] A symlinked or non-regular spec file, an escaping path and an over-cap file are `spec-unsafe-path` or `spec-unreadable` in standard and hidden mode, never skipped. `check` with `oid` reads the spec set at that commit.
- [ ] Renaming a display name keeps the ID and changes the canonical hash; changing normative text or a scenario changes it; an oxfmt-only rewrite, a marker-language switch and a changed `Tests:` line keep it.
- [ ] With a changed `README.md` and an unchanged spec set, the check reports no spec finding.
- [ ] The sync gate reports a pre-existing duplicate ID as inherited debt without blocking, blocks a newly introduced one, and blocks a normative edit with the package-8 notice.
- [ ] The glossary form reports `glossary-duplicate-term`; the entry accepts the optional `## Capabilities` section.
- [ ] Both scripts ship in all three targets; the skill-ownership guard passes with the new consumer row.

## Validation plan

- Golden fixtures for parsing and canonicalization in English and German, with fenced examples, duplicates, retired IDs, budget boundaries and an oxfmt round trip.
- Pair test: package 8's later use is simulated by feeding `check` output for a fixture set into `canonical` and comparing with the golden hashes.
- Run the applicable source checks through the repository's T3 project runtime, in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`. Behavioral eval evidence: verify the suites whose loaded sources change.
- Before the PR merges, run the main path end to end with a build of the PR head on a fixture repository: `check` on an empty and a two-file spec set, and a `fix` run whose sync gate blocks a newly introduced duplicate ID. Record the result on the PR.

## Assumptions and open points

- Branch names and module placement details are implementation choices subject to the existing checks.
- The budgets in Approach step 4 are provisional and are fixed from the fixtures before merge.

## Plan review

**Result:** Approved

### Summary

Second pass after package 6 merged. The plan was rewritten against the delivered reading layer and the expectations of packages 8, 10 and 11. Five decisions were taken with the user; all other findings were incorporated directly.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         5 |    2 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         1 |    2 |

### Findings

- **Architecture · Important.** The approval view was missing. Added, covering every approach step.
- **Architecture · Important.** Location, file form, ID syntax and markers were undefined. Defined; decided: one fixed bilingual marker table.
- **Architecture · Important.** Canonical serialization and hash were undefined although package 8 depends on them. Defined as versioned `canonicalJson` plus SHA-256, formatting-invariant, `Tests:` excluded.
- **Architecture · Important.** Hidden mode and reads at a commit were missing. Added through package 6's readers.
- **Architecture · Important.** The sync-gate registration could become a second write path. Made verdict-only; normative edits block until package 8.
- **Error cases · Important.** plan-lint integration for "relevant content" contradicted plan-lint's fail-closed rule. Decided: no plan-lint change in this package; package 8 calls the check.
- **Error cases · Important.** "Before delivery" and inherited debt were undefined. Defined as the sync gate with a base comparison of failure keys.
- **Security · Important.** Fail-closed reads and the guarded reader were not named. Defined; unsafe or unreadable files and unterminated fences block.
- **Maintainability · Important.** Helper, codes and file list were missing. Decided: a separate `capability-specs` pair importing package 6's primitives; codes and files listed.
- **Scope · Important.** Approach step 3 could be read as writing real specs. Now a content rule; fixtures only.
- **Testability · Important.** Criteria and validation lacked budgets, edge cases and an observable end-to-end path. Added.
- **Architecture · Note.** Reuse of removed IDs was open. Decided: an enforced `## Retired` list.
- **Scope · Note.** Glossary uniqueness from Aspect 8 had no owner. Decided: `glossary-duplicate-term` in this package.
- **Scope · Note.** Capability granularity had no rule. Added: one file per capability whose requirements change together.
- **Security · Note.** Spec text returned to agents needed the trust rule. Covered by package 6's envelope and existing rule.
- **Maintainability · Note.** The skill-ownership update was missing. Added.
- **Maintainability · Note.** The prerequisite link was stale and prompt cost was unaddressed. Link points to the archive; the contract sits behind the lazy pointer.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Architecture · Important.** The structured spec representation must be shared with delta preconditions and support an empty normative baseline.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.

## Build completion

**Requirement:** Stable capability requirements with IDs, scenarios and a formatting-invariant canonical hash, checked structurally by a bundled helper and judged by the documentation sync gate (this plan's Approval view and Requirement).

**Architecture decisions:** As planned. Precisions from the build: the optional `ids` filter of `canonical` was dropped (user decision); `canonical` returns `requirements` plus `withheld[]`; fenced blocks stay non-normative and outside the record (user-confirmed plan rule, now stated explicitly); a hard read ceiling `MAX_SPEC_FILES_READ` (4 × the 64-file budget) reports unread files as `unread` on the repository-wide `spec-over-budget` failure (user-approved interface addition); budgets, diagnostic codes and the canonical form live in a new fragment `src/shared/capability-specs.md`, reached through a nested lazy pointer from `system-state.md` (user-approved). Canonical normalization covers emphasis pairing, list items (`1.` for ordered items, CommonMark interruption and content-indent continuation, tab stops of 4), tables (trimmed cells, delimiter row reduced) and backslash escapes. Package 6's fence scanner now follows CommonMark closer rules.

**Affected files:** the Affected files table above, plus `src/shared/capability-specs.md` (new), `scripts/distribution-smoke.mjs` (runtime script list), `docs/user-guide/tools-understand.md` and `docs/user-guide/configuration.md`. `docs/developer-guide/skill-ownership.json` needed no change (row already present); `system-state-links-core.mjs` is unchanged.

**Implementation details:** `capability-specs check|canonical` with optional `oid`, statuses `unsafe-path`/`unreadable`/`invalid`/`over-budget`/`ok`, failure keys `[path, code, subject]`, quoted-data envelope whose preamble covers every repository string field; exported guarded readers from `system-state-core.mjs` (`makeContext`, `resolveSystemLayout`, `readWorkingFile` with `within`, `readCommitFile` with `children`, `readHiddenFile`); `fenceScan` and `glossary-duplicate-term` in the forms module; the capability spec surface in `documentation-sync-contract.md` reusing the system-state surface rules (`lineCount` or `fileCount` over-budget comparison) and defining withheld-requirement edits.

**Test results:** Full suite at the Phase 5 state: `pnpm test` 8975 tests, 8877 pass, 0 fail, 98 skipped; `pnpm test:distribution` failed on the runtime script list of `scripts/distribution-smoke.mjs`, repaired and re-verified (`pnpm test:distribution`, `pnpm agent:check`, `node build.mjs` pass). After the review corrections: 14 test files touching the changed modules, 1433 tests, 1433 pass; `node build.mjs`, `pnpm agent:check`, `pnpm test:distribution` pass. Behavioural eval `verify` for all five suites: integrity blockers none; freshness debt reported.

**Pending before merge (no post-merge criteria declared):** the end-to-end run of the Validation plan on a build of the PR head (`check` on an empty and a two-file spec set; a `fix` run whose sync gate blocks a newly introduced duplicate ID), recorded on the PR.

## Review findings

**Date:** 2026-12-14
**Reviewer:** effective-flow-nodejs-reviewer (code, prompt product and guides), two scoped re-checks

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    23 |
| Open / Not implemented |     0 |

First pass: 6 Important, 9 Notes (fence closers, ordered-list interruption, fenced content, tables, step reflow, sync-surface rules, canonical reads per side, preamble coverage, resource bounds, stray-line subject, `C#` headings, unused constant, orientation load, test gaps, escaped backticks). The first re-check found 1 Important and 6 Notes introduced by the fixes (item continuation indent, wrapped bullet steps, table delimiter scope, `fileCount` comparison, duplicated fence rule, a vacuous assertion); the second re-check found one Note (tab stops). All are fixed.
