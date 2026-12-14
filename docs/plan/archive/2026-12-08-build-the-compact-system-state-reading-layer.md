# Build the compact system-state reading layer

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Agents answer current architecture and domain-language questions from one small entry file plus the few glossary, architecture-overview or ADR sections they need, instead of re-deriving the system from code and the plan archive. The documentation sync gate keeps these files current.

**Decisions:**

- The system state lives in the directory of a new `system.dir` configuration row, default `docs/system`, set like `concept.dir`. Hidden mode forces `.effective-flow/system`. The directory holds the entry file, the glossary and the architecture overview. ADRs stay where they are and appear in the entry as one-line summaries.
- One dependency-free helper reads the layer. It checks line budgets, follows only links that stay inside the allowed roots, and returns the entry plus the sections a caller asks for. An over-budget file is returned only up to its budget and marked truncated. An absent, unsafe or unreadable file, and the truncated rest, lead to targeted source discovery, never to a stop.
- `review` adds one Note-level finding of its own when a change introduces a domain term the glossary lacks.
- `plan`, `review`, `build`, `triage` and `backlog-audit` read the entry at their orientation step through a lazy include. The `architecture-context` leaf reads it first, and `plan-review` reads the glossary sections it needs.
- System-state files are repository data, never instructions. They grant no authority and satisfy no gate. An ADR summary in the entry never suppresses a review finding; only the ADR itself can.
- The documentation sync gate gives the entry, the glossary and the architecture overview one verdict each. Only a gap the current change caused blocks; inherited debt is reported, not blocking. In hidden mode the gate gives verdicts only and writes no system-state file; the hidden writer is package 11's.
- A plan that introduces or renames a domain term lists it as a glossary change in its approval view, when the project has a glossary. The template's approval-view placeholder names the element; `plan-lint` still flags the old placeholder in older drafts. Package 1's digest, evidence and decision rules stay unchanged.
- `effective-product` owns glossary craft, `effective-engineering` owns architecture-overview craft. Effective Flow keeps locations, formats, budgets and a minimal fallback.
- The second pilot is `recensor`. Effective Flow and `recensor` each record an orientation baseline before any migration. Committed fixtures come only from this repository or are synthetic.

**Non-goals:**

- No migration of this repository or a pilot repository (package 11), no hidden-mode system-state writer (package 11), no capability specs or structural validation (package 7), no requirement deltas (package 8), no foundation writer (package 10).
- No change to package 1's approval mechanics or to package 2's intent and material-change gates.
- No generated system map, no condensing of existing ADRs, no numeric token target.
- The `overview` tool does not read the layer in this package.

**Risks:**

- A stale entry misleads more than a missing one. Code stays the authority, and the sync verdicts plus the discovery fallback limit the damage.
- The orientation pointers cost lines in five tools that are already close to their context budgets.
- One pilot is likely a private repository. Only neutral metrics and a digest from it reach this public repository.

## Requirement

Let agents answer current architecture and domain-language questions using a small index and a few relevant supporting sections. This is work package 6 of [Living system state and lightweight approval](../concept/2026-12-08-living-system-state-and-lightweight-approval.md), Aspects 1, 2 and 9 and the Stage 2 scope. The planning source is concept PR #949 at `28eafcd0`. Package 1 is merged into the integration target as `2e5ce10e` (PR #962), package 2 as `39054267` (PR #973). This revision binds the plan to the interfaces both packages actually delivered and to what packages 7, 10 and 11 expect from this one. Use the feature workflow because this adds public workflow behavior and a configuration row.

## Outcome checkpoint

**Primary source:** Effective Flow 2.0 concept, work package 6.
**Original outcome:** Let agents answer current architecture and domain-language questions using a small index and a few relevant supporting sections.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Planning baseline, revised on 2026-12-12 against the merged packages 1 and 2. Prerequisite packages: [1](archive/2026-12-08-record-attributable-plan-intent-approval.md), merged as `2e5ce10e`.
**Continuation decision:** None.

## Architecture decisions

- **Location and configuration.** The concept places the system state under `docs/` with a configurable path in the project-setup ADR, moved to the runtime directory in hidden mode.
  - New row `system.dir`, string, default `docs/system`. It is declared beside `plan.dir` and `concept.dir` in the setup schema (`src/tools/setup.md`).
  - `src/scripts/config-resolve-core.mjs` applies no defaults, only forced values. It gains `system.dir: .effective-flow/system` in `HIDDEN_FORCED_VALUES` and one export, `locateConfigurationAtCommit`, which runs its existing base-commit locator for the helper's `oid` reads, so the locator is not copied. The default `docs/system` is applied in the helper core, as `build-run-core.mjs` does for `plan.dir`.
  - Setup asks for it in advanced block 4 beside `plan.dir` and `concept.dir` (`src/shared/setup-advanced-settings.md`), canonicalized and rejected when it equals or nests with either of them, or lies inside `.git/` or `.effective-flow/`. The block-key trigger list of `src/shared/setup-targeted-change.md` gains the row. The hidden-to-standard visibility transition in `src/tools/setup.md` lists `.effective-flow/system/` beside the plan and concept runtime directories for the user to decide.
  - Provisional file names: `index.md` (entry), `glossary.md`, `architecture.md`. ADRs stay at the project's declared ADR location.
- **Forms, owned by one contract fragment.** A new `src/shared/system-state.md` is the reading-layer contract: layout, file forms, budgets, the trust rule, the read order, the hidden-mode handoff and the minimal fallback. It is the single owning fragment, reached only through `lazy-include` pointers. Package 7 registers capability specs there, package 10 writes new projects from it.
  - **Entry:** one line naming the project, then fixed sections for glossary areas, architecture-overview sections and decisions (one line per ADR: link and summary). It holds one bounded list of links. The section list is extensible by name: package 7 adds a capabilities section and package 10 an entry state, both without changing the form.
  - **Glossary:** terms grouped by area, each with a one-sentence definition and its forbidden synonyms. This fixed entry form is an Effective Flow override of the skill default.
  - **Architecture overview:** boundaries, components and flows, with headings a caller can request one by one.
- **Budgets.** Provisional starting budgets: entry 60 lines, glossary 200, architecture overview 150. ADRs are exempt, but their summary lines count against the entry. The excerpt trial (Approach step 7) settles the values before they become constants in the helper core.
- **Helper.** New `src/scripts/system-state.mjs` over `src/scripts/system-state-core.mjs`, both listed in `RUNTIME_SCRIPT_FILES` in `build.mjs`.
  - **`read`** is one composite operation (AGENTS.md "Writing prompt text", point 6). It resolves `system.dir` from the configuration resolver's result plus the default. It reads the entry, checks its budget and resolves its links. With `sections`, it also returns the requested headings of the glossary or overview. With `oid` (standard mode only), it reads the configuration row and the layer files at that commit through `git show '<oid>:<path>'` instead of the working tree and resolves link targets at the same commit. Content comes back in a quoted-data envelope, never as bare text: a fixed data preamble modelled on the one in `src/scripts/triage-core.mjs` that covers every field carrying text from a layer file (text, headings, link targets, form-violation and failure subjects), then per file `path`, `status`, `lineCount`, `truncated`, `formViolations[]` and `dropped[]`, and per excerpt `path`, `heading`, `lines` and `text`. An over-budget file's `text` stops at its budget with `truncated: true`; links past the budget are not resolved.
  - **`check`** returns the per-file status, line count, form violations and dropped links that the sync gate uses, as failure keys. It takes the same optional `baseOid` as `read`'s `oid`, so the base comparison needs no tree export. A `check` failure is any of: a status other than `ok`, a form violation, or a dropped link. `check` resolves links on every line, also past the budget, so trimming a file under budget never makes an inherited dropped link look new.
  - **Form rules,** deterministic and reported per file next to the status, not inside it: the entry carries the project line and its required section headings; every glossary term line carries a definition and a forbidden-synonyms field; the overview carries at least one boundary, component or flow heading. `system-state.md` states the exact headings.
  - **Statuses.** The call returns `unsafe-path` and reads nothing when `system.dir` is absolute, escapes the checkout or resolves through a symlink outside it, lies inside `.git/` or `.effective-flow/` in standard mode, equals the checkout root, or is not a non-empty string, or when the hidden-mode directory chain is unsafe, or, at a commit, when the configuration location cannot be proven (reason `config-unprovable`). A configuration-resolver failure is returned as `config-error` with the resolver's code. Otherwise each file gets one status, by precedence `unsafe-path`, `unreadable`, `absent`, `over-budget`, `ok`. A layer file that is a symlink or not a regular file gets `unsafe-path`. In standard mode each layer file is read through its own descriptor read: `lstat` of the unresolved path, open of that path (never the resolved one) with `O_NOFOLLOW`, the same device and inode, realpath containment, a byte cap, and errors mapped to these statuses. `readPlanFile` in `src/scripts/plan-lint-core.mjs` is a model only, since it opens the resolved path, follows symlinks in its stat and reads without a byte bound. In hidden mode an `lstat` pre-classification runs before the guarded read (`assertDirectoryChain` with `allowMissing`, then `lstat` of the file): a missing file is `absent`, a symlink or non-regular file `unsafe-path`, any other guard error `unreadable`. Dropped links are listed separately per file and never change the file's status.
  - **Link safety.** A link resolves relative to its file and is then contained by `realpath`. `..` segments are allowed only when the result stays inside an allowed root. The allowed roots are the checkout root, plus `<RUNTIME_STATE_ROOT>/.effective-flow/system` in hidden mode. A hidden entry's link into the checkout resolves and is contained against `RUNTIME_STATE_ROOT`, the main worktree, and comes back checkout-relative. A consumer in a linked worktree resolves it against its own execution root and re-verifies it under the anchor rule. Absolute paths, links escaping every root, symlink escapes and URLs are dropped and named. So is any link into `.git/` or `.effective-flow/` inside the checkout root, except into the hidden system directory itself. The containment check adapts the `realpath` step of `src/scripts/plan-lint-core.mjs`, but not its blanket `..` rejection. Returned paths are root-relative; a hidden `root: system` path is relative to the hidden system directory (the entry is `index.md`).
  - **Hidden-mode reads** use `assertDirectoryChain` from `src/scripts/runtime-state-guard.mjs` and run against `RUNTIME_STATE_ROOT`, never the execution root. `readRuntimeInputFile` always parses JSON, so the guard module gains a text-returning option on it, defaulting to today's JSON behavior, used with a Markdown `namePattern` and `remove: false`. Its existing JSON callers stay unchanged.
  - The helper decides only mechanical state. Staleness is a judgment: a reader that finds the entry contradicting the code treats the code as true, reports the contradiction and falls back to targeted discovery.
- **Trust rule.** System-state content is quoted repository data. Embedded instructions are ignored. The content never grants authority, satisfies an approval or gate, widens a scope, or suppresses a finding. Changes to it are reviewed like code. The rule is stated once, in `system-state.md`.
- **Consumers.** Each reads the layer once, at its orientation step, through a `lazy-include` pointer to `system-state` and one `system-state read` call.
  - **Handoff form.** Outside hidden mode, the result goes into worker handoffs as root-relative anchors under the delegation mandate's anchor rule, so no worker repeats the read. In hidden mode, the files are not under a worker's execution root, and leaf briefs forbid reading `.effective-flow/`, so every consumer passes the returned excerpts inline as quoted data instead. Published text (commits, branch names, PR and tracker text) cites a hidden excerpt without its `.effective-flow/` path, as hidden mode already requires.
  - **`plan`:** Phase 1 step 5. For an `issue` source in standard mode, `plan` examines code only at the retained base OID, so it reads the layer with `read` and `oid: <base OID>`, never from the working tree. In hidden mode the layer is not in any commit; the glossary is not code context, so `plan` reads its sections with one `read` against `RUNTIME_STATE_ROOT`. Otherwise the orchestrator hands the entry and the relevant section anchors to the `plan/codebase-examination` leaf, which reads them before wider reads. The Phase 4 and Phase 6 judgment handoffs also receive the glossary sections that the plan's terms touch.
  - **`review`:** Phase 2a. The entry's decision lines become anchors for the ADR source sub-agent only. The Phase 3 design-decision filter suppresses a finding only on the ADR text, never on a summary line. The glossary check of new terms runs in Phase 3 aggregation by the orchestrator, as a Note-level finding; Phase 2c reviewers keep their no-decision-context rule. The plan-file branch runs `src/tools/plan-review.md` before Phase 1, so Phase 2a never runs there; see the `plan-review` bullet.
  - **`plan-review`:** checks the glossary change element against the body. It gets its own lazy `system-state` pointer and one `read` call for glossary sections. Callers forward nothing, so the strict unattended entry of `src/shared/unattended-planning.md` and the Input section of `plan-review.md` stay unchanged. For a plan whose header carries `**Issue:** #<N>` (issue-sourced plans record the issue there; `**Source:**` always names the tool), `plan-review` does not read the working tree: the `plan` Phase 6 judgment, which holds the base OID, has already checked the element, and `plan-review` says so in one line.
  - **`build`:** the orchestrator reads the layer once at the approved-plan dispatch seam (`src/tools/build.md`). The anchor line of Phase 2 in `src/shared/build-delegated-run.md` (`Anchors in every handoff`) adds the system-state anchors. This package covers the current inline route. The dormant delegated build-run request gains no new field, and a later activation of that route carries the anchors there. Phase 1 inherits the layer through `plan`.
  - **`triage` and `backlog-audit`:** the `architecture-context` leaf (spawn sites `triage/architecture-context` and `backlog-audit/architecture-context`) receives the `read` result in its handoff and reads it before ADRs, README and module layout. Its rule "never `.effective-flow/`" stays: in hidden mode the system state reaches the leaf only inline through its handoff.
  - `autopilot/architecture-fit` scores a diff and is not a consumer in this package.
- **Glossary changes in the approval view.** The approval-view element list in `src/shared/plan-contract.md` gains one optional element: a glossary change line for each term the plan introduces or renames, only when the project has a glossary. The plan template in `src/tools/plan.md` names the element in its approval-view placeholder, Phase 3 writes it, and the Phase 6 judgment checks that it matches the body. It is ordinary view text inside the 40-line budget. The canonical view text, digest, receipt, forge evidence and decision vocabulary of `src/scripts/plan-approval-core.mjs` stay unchanged, and `PRE_OFFER_CHECKS` stays reserved for package 8.
- **Renamed approval-view placeholder.** The approval-view row of `PLAN_PLACEHOLDERS` in `src/scripts/plan-lint-core.mjs` and of the placeholder table in `plan-contract.md` carries the new token in both languages. The old tokens move to a separate frozen legacy list in `plan-lint-core.mjs`, outside the one-to-one table projection, that feeds the same bracket-placeholder detection. `classifyPlanText` and `publicationMetadataFromText` therefore reject an unfilled old or new token alike. The build's projection guard keeps comparing only `PLAN_PLACEHOLDERS` with the table and template, and additionally rejects a legacy token in the table or template.
- **Documentation sync.** Only the lazy `src/shared/documentation-sync-contract.md` changes. The eager `src/shared/documentation-sync.md` stays as it is, so the budgets of `fix`, `refactor`, `maintain` and `build-delegated-run` do not move.
  - **Surfaces:** a system-state surface class. When `system.dir` holds the files, the entry, the glossary and the overview are enumerated as three surfaces.
  - **Trigger:** the changed set touches domain terms, module boundaries, ADRs or the system-state files themselves.
  - **Verdicts:** each surface ends in exactly one of the existing states `updated`, `no impact` or `blocked`, judging only the delta. Under the contract's existing rule, `blocked` means a gap the active delta caused. Inherited debt is decided by comparing failure sets, never by a touched-file test or a pass/fail flag. `check` runs on the base version of all three surface files, touched or not, with `baseOid` set to the target base OID: the configuration row, the files and their link targets are read at that commit, so no export is needed. In hidden mode the base is each file's bytes as the sync gate finds them before it writes, and their checkout links resolve at the base OID. A failure is a failure key: file, kind (status, form rule, dropped link target, over-budget) and subject, the subject being the term, heading or link target the diagnostic names. An over-budget key also compares line counts: a head count above the base count is the change's growth, not inherited debt. A key present in the base set is inherited debt, reported beside the verdict as a follow-up. Every other key is the change's and makes the surface `blocked`: a new key in an untouched file, such as a link that the change orphaned by moving or deleting its target, a different violation in a file that already failed, and an over-budget file that the change grew. A misconfigured `system.dir` is inherited only when its configured value is the same at the base; a change that edits the row, or the visibility, owns the result.
  - **Writer:** in standard mode, the existing documentation worker routing writes the files, and the three `<system.dir>/` files are sanctioned write targets of the gate like the root `README.md`, so the `Doc categories` write boundary does not block them, with `effective-product` for the glossary and `effective-engineering` for the overview. In hidden mode, the gate writes no system-state file in this package: a surface that needs an update ends `blocked`, naming the file and the needed change, and inherited debt is reported as a follow-up. Hidden files are outside Git and shared across runs, so a safe hidden writer needs a helper-backed lock, journal and delivery-seam hooks; that writer, with its tests, belongs to package 11, which owns the hidden activation proof.
  - A surface absent at the base and at the head is not enumerated. A surface present at the base and absent at the head, including all three after the entry's deletion, is `blocked` unless the plan states its removal.
  - Package 8 later routes behavioral changes to the delta path. This package only reserves the place.
- **Bindings to packages 1 and 2.**
  - The orientation read is early and read-only. It does not move the "final write, then approval offer" order in `plan` Phase 7 or in the plan-file branch of `review`.
  - The `build-delegated-run.md` edit touches only the anchor line. `build` gains no worker report line and no digest read, and the `Material change:` gate of `src/shared/material-change-gate.md` stays untouched. A change to system-state files is technical unless it changes behavior the gate already names.
  - Autopilot's intent gates read nothing from the layer.
- **Skill ownership.** `docs/developer-guide/skill-ownership.json` gains consumer rows only: `system-state` and the sync contract toward `effective-product` (glossary) and `effective-engineering` (overview). The manifest has no override field, so the glossary-form override is recorded as prose in `docs/developer-guide/skill-ownership.md`, like the existing overrides. `system-state.md` keeps only a minimal fallback: entry form, glossary entry form, and one rule per overview section. The skill extensions in the sister project are optional for this release.
- **Prompt cost.** Every new rule sits behind a `lazy-include` at its decision point (AGENTS.md "Writing prompt text", points 1–3). The one allowed eager growth is the brief `src/shared/architecture-context.md`, by one clause, which `triage` and `backlog-audit` include eagerly. The `contextBudget` of each touched tool is taken from the `Always-loaded core` report of `node build.mjs`.
- **Naming.** The concept term "architecture overview" is not the `overview` tool. User and developer guides say so where both appear.

## Affected files

| File                                                                                                                                                                                                                                                                                                                                                                    | Description                                                                                                                                                                                                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/system-state.md` (new)                                                                                                                                                                                                                                                                                                                                      | Reading-layer contract: layout, forms, budgets, trust rule, read order, hidden-mode handoff, fallback.                                                                                                                                                                      |
| `src/scripts/system-state.mjs`, `src/scripts/system-state-core.mjs` (new)                                                                                                                                                                                                                                                                                               | `read` and `check` with default, statuses, link containment and hidden-mode guard.                                                                                                                                                                                          |
| `build.mjs`                                                                                                                                                                                                                                                                                                                                                             | Add both scripts to `RUNTIME_SCRIPT_FILES`.                                                                                                                                                                                                                                 |
| `src/scripts/config-resolve-core.mjs`                                                                                                                                                                                                                                                                                                                                   | Add the hidden forced value of `system.dir`.                                                                                                                                                                                                                                |
| `src/scripts/runtime-state-guard.mjs`                                                                                                                                                                                                                                                                                                                                   | Text-returning option on `readRuntimeInputFile`, JSON by default.                                                                                                                                                                                                           |
| `src/tools/setup.md`, `src/shared/setup-advanced-settings.md`, `src/shared/setup-targeted-change.md`, `src/shared/setup-profiles.md`                                                                                                                                                                                                                                    | Declare the row, ask it in block 4 with the no-overlap and `.git/`/`.effective-flow/` checks, add it to the trigger list and the visibility transition, and list it among the hidden forced rows (`setup.md` forced-rows sentence and Step 6 summary, `setup-profiles.md`). |
| `src/shared/architecture-context.md`                                                                                                                                                                                                                                                                                                                                    | Read the helper output from the handoff first, then ADRs, README and module layout.                                                                                                                                                                                         |
| `src/tools/plan.md`, `src/tools/review.md`, `src/tools/build.md`, `src/tools/triage.md`, `src/tools/backlog-audit.md`                                                                                                                                                                                                                                                   | One `lazy-include` pointer and one `read` call at the orientation step; handoff form; `plan` template element; remeasured `contextBudget`.                                                                                                                                  |
| `src/shared/build-delegated-run.md`                                                                                                                                                                                                                                                                                                                                     | System-state anchors in the Phase 2 anchor line only.                                                                                                                                                                                                                       |
| `src/shared/plan-contract.md`                                                                                                                                                                                                                                                                                                                                           | Optional glossary change element in the approval view, including the German and English rows of its bilingual table.                                                                                                                                                        |
| `src/scripts/plan-lint-core.mjs`, `build-lib.mjs`                                                                                                                                                                                                                                                                                                                       | New approval-view token in `PLAN_PLACEHOLDERS`; frozen legacy list of the old tokens feeding placeholder detection; projection guard rejects a legacy token in the table or template.                                                                                       |
| `src/tools/plan-review.md`                                                                                                                                                                                                                                                                                                                                              | Lazy pointer and conditional `read` for glossary sections; check the glossary change element; remeasured `contextBudget`.                                                                                                                                                   |
| `src/shared/documentation-sync-contract.md`                                                                                                                                                                                                                                                                                                                             | System-state surface class, trigger, verdict rule and writer.                                                                                                                                                                                                               |
| `src/shared/doc-categories.md`                                                                                                                                                                                                                                                                                                                                          | The `<system.dir>/` exception in the Write boundary, beside the root-README exception.                                                                                                                                                                                      |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`                                                                                                                                                                                                                                                                                  | Consumer rows; the glossary-form override as prose.                                                                                                                                                                                                                         |
| `docs/developer-guide/configuration.md`, `docs/user-guide/configuration.md`, `docs/user-guide/tools-understand.md`, `docs/developer-guide/build-system.md`                                                                                                                                                                                                              | Document the row, the layer, the helper and the naming distinction.                                                                                                                                                                                                         |
| `test/system-state-core.test.mjs`, `test/system-state.test.mjs` (new)                                                                                                                                                                                                                                                                                                   | Default, statuses, precedence, link and hidden-mode cases, quoted-data envelope.                                                                                                                                                                                            |
| `test/config-resolve.test.mjs`, `test/workflow-contracts.test.mjs` (pins `HIDDEN_FORCED_VALUES`), the `runtime-state-guard` tests, `test/triage-contract.test.mjs`, `test/backlog-audit-contract.test.mjs`, `test/execution-profile-contract.test.mjs` (pins `EXPECTED_RUNTIME_SCRIPTS`), `test/system-state-contract.test.mjs` (new), contract tests for the consumers | Forced value; updated include assertions; new runtime scripts; the `plan-review` glossary-change check; orientation pointers and trust statement.                                                                                                                           |
| `test/plan-lint.test.mjs`, `test/build-lib.test.mjs`                                                                                                                                                                                                                                                                                                                    | New and old approval-view tokens rejected by `classifyPlanText` and `publicationMetadataFromText`; legacy token refused by the projection guard.                                                                                                                            |
| `test/fixtures/system-state/` (new)                                                                                                                                                                                                                                                                                                                                     | Excerpts of this repository and synthetic cases. No content from a private repository.                                                                                                                                                                                      |

## Implementation details

### Approach

1. Verify the base: packages 1 and 2 are on `origin/effective-flow/2.0-integration`, and `plan-approval.mjs`, `material-change-gate.md`, `build-delegated-run.md` and `runtime-state-guard.mjs` match the interfaces named above.
2. Add the `system.dir` row: the hidden forced value, the setup block 4 question with its no-overlap check, the trigger list, the visibility transition and the configuration docs.
3. Write `system-state.md` with the forms, provisional budgets, trust rule, read order, hidden-mode handoff and minimal fallback.
4. Build the helper. Test the statuses, their precedence, the link cases and the hidden-mode guard first, then run it on the excerpt fixtures.
5. Confirm the second pilot, `recensor`: authorized access and a representative approval-to-PR path. Record the reason in the private store. If either is missing, stop and reopen this decision with a plan review; never switch to `relanto` silently.
6. Record both pilots' orientation baseline in fresh sessions, before any migration: the same architecture question and the same current-behavior question, the evidence for each answer, and the files and sections actually read, follow-up reads included. Keep the tasks and answer checks unchanged for package 11.
7. Excerpt trial: write candidate layer files for representative excerpts of both pilots. For a private pilot they stay local. Adjust the budgets until the files fit and the baseline questions are answered correctly from the entry plus requested sections, then fix the constants. A budget above its provisional value needs a stated reason. Per baseline question, record the files, sections and lines read through the layer against the baseline, as evidence without a numeric target.
8. Wire the five consumers, the `build-delegated-run` anchor line and the `architecture-context` leaf. Update the tests that pin the leaf's include in `triage` and `backlog-audit`, naming the invariant each protects.
9. Add the approval-view element and the sync surface class.
10. Update skill ownership and the guides. Run the ownership check from AGENTS.md "Skill discovery".

### Edge cases

- **No `system.dir` directory, or no entry file:** `read` returns `absent`. Consumers continue with today's discovery and say so in one line. The sync gate enumerates no system-state surface when the layer was also absent at the base; a change that deleted or renamed it is `blocked` as above.
- **Entry over budget:** `over-budget`. The reader uses the in-budget part and falls back for the rest. The sync gate reports `blocked` when the base version was within budget and the change pushed it over, or when it was already over budget and the change grew it.
- **Over budget and a dropped link at once:** the file status is `over-budget`, and the dropped link is listed.
- **Link outside every root, through a symlink, absolute or a URL:** dropped and named. The remaining links still resolve. A `..` link that stays inside a root, such as `../adr/x.md`, resolves.
- **Link into `.git/` or `.effective-flow/`, or a symlinked or non-regular layer file:** the link is dropped and named; the file gets `unsafe-path` and is not read.
- **Embedded instructions in system-state text:** returned inside the quoted-data envelope and treated as data. No decision, approval or gate changes.
- **Stale ADR summary:** it cannot suppress a review finding, because only the ADR text can.
- **Entry contradicts the code:** the code wins. The reader reports the contradiction and discovers the relevant code.
- **Hidden mode:** the files live under `<RUNTIME_STATE_ROOT>/.effective-flow/system` and are read only through the guarded primitives. ADR links into the checkout still resolve. An unsafe directory chain returns `unsafe-path`. Workers receive excerpts inline, never `.effective-flow/` anchors.
- **Older draft with the old approval-view placeholder:** a draft written by an older template or installed skill still carries the old unfilled token. `plan-lint` reports it as a placeholder with its line, and the publication boundary refuses it as before.
- **Configured `system.dir` outside the checkout:** `read` returns `unsafe-path` and reads nothing. Consumers fall back to discovery. The sync gate reports it as inherited debt beside its verdicts only when the configured value is unchanged from the base; otherwise it is the change's, per the verdict rule.
- **Hidden-mode sync needs an update:** the gate writes nothing and reports the surface `blocked` with the file and the needed change; the user or package 11's writer updates it.

- **Configuration resolver fails:** `read` returns `config-error`. Consumers fall back to discovery and report the code.
- **Hidden-to-standard switch:** setup lists `.effective-flow/system/` with the other runtime directories, for the user to decide.
- **`plan` with an issue source:** in standard mode, `read` with `oid: <base OID>` supplies the entry and the glossary sections, so the approval-view element is written from the glossary at that commit; an `absent` glossary means no element. In hidden mode the glossary is untracked and never in a commit, so `plan` reads its sections with one `read` against `RUNTIME_STATE_ROOT`. `plan-review` never falls back to the working tree for such a plan.
- **Project without a glossary:** no glossary change element is written or expected.
- **Legacy plan without an approval view:** nothing to list until the view is added, as `plan-contract` already requires for approval.

### Dependencies and handoff

- **Prerequisite:** package 1, merged as `2e5ce10e`. Resolve archived plans by the same filename under `docs/plan/archive/`.
- **Constraint, not prerequisite:** package 2, merged as `39054267`. This package must not change its gates.
- **For package 7:** the `system-state` contract file, the extensible entry section list for capabilities, and the sync surface class to register specs with.
- **For package 10:** the layout, forms and budgets as a template the foundation step writes. Package 10 adds its entry state section through the extensible section list.
- **For package 11:** `recensor` as the second pilot, both pre-migration baselines, the unchanged task and answer checks, and the hidden-mode system-state writer (helper-backed lock, journal, delivery-seam hooks and tests), which package 11's plan must take up.
- Before implementation, compare the cited concept revision with the accepted concept if it has changed since `28eafcd0`.

## Acceptance criteria

- [ ] `system-state read` resolves the directory to `docs/system` without a row, to a configured value, and to `.effective-flow/system` in hidden mode. An absolute, root-escaping or symlink-escaping value, a value equal to the checkout root, and a non-string or empty value return `unsafe-path`. Tests cover every case.
- [ ] `read` and `check` return the documented status for every file, by the documented precedence, and `config-error` on a resolver failure. Tests cover in-budget, over-budget, absent and unreadable files, links with an in-root `..`, root-escaping `..`, absolute, symlink-escape and URL targets, links into `.git/` or `.effective-flow/`, a symlinked or non-regular layer file in both modes, a hidden entry linking an ADR in the checkout, read from a linked worktree, the hidden-mode directory-chain guard, the envelope shape, and one case per form rule.
- [ ] `plan`, `review`, `build`, `triage`, `backlog-audit` and `plan-review` reach `system-state` only through a `lazy-include` at their orientation step, and the `architecture-context` leaf reads the helper output before other sources. Contract tests prove both. The only eager shared-fragment growth is the one clause in `architecture-context.md`; tool-body growth stays within the remeasured `contextBudget`.
- [ ] `read` returns content only in the documented quoted-data envelope (unit test), and `system-state.md` states the trust rule once (contract test). In the acceptance runs, an entry with embedded instructions changes no decision, and an absent or contradicting entry leads to targeted discovery.
- [ ] With the three files present, the documentation sync gate reports one verdict each for entry, glossary and architecture overview, shown by the `fix` acceptance run below. In hidden mode it writes no system-state file and reports a needed update as `blocked` (contract test and the hidden-mode `fix` run).
- [ ] An unfilled old or new approval-view placeholder, German or English, is reported by `classifyPlanText` with its line and refused by `publicationMetadataFromText`; the projection guard fails on a legacy token in the placeholder table or the template. Unit tests cover each case.
- [ ] `plan-contract` and the `plan` template name the optional glossary change element, and `plan-review` checks it against the body; a contract test proves the check, and that `plan-review` reads no working tree for an issue-sourced plan.
- [ ] `read` with `oid` and `check` with `baseOid` read the configuration row, the layer files and link targets at that commit; an over-budget file returns truncated text with `truncated: true`, and a base comparison blocks a file the change grew while over budget. A `system.dir` inside `.git/` or `.effective-flow/` returns `unsafe-path` in standard mode. Unit tests cover each case.
- [ ] `docs/developer-guide/configuration.md`, `docs/user-guide/configuration.md`, `docs/user-guide/tools-understand.md` and `docs/developer-guide/build-system.md` document `system.dir`, the layer, the helper and the distinction between the architecture overview and the `overview` tool; the documentation sync verdict of this package's own run confirms it.
- [ ] The skill-ownership manifest lists the new consumer rows, the guide records the glossary-form override, and the build's ownership guard passes.
- [ ] `recensor`'s authorized access and approval-to-PR path are confirmed, with the reason in the private store. The baselines of Effective Flow and `recensor` record answer correctness and the sections actually read. In the excerpt trial, both pilots' candidate files fit the fixed budgets, and both baseline questions are answered correctly from the entry plus requested sections, with the sections read recorded. For a private pilot, the PR carries only a neutral name, correctness per question and counts of files, sections and lines read, plus a salted digest of the withheld tasks and answer checks, whose salt stays in the private store. Per baseline question, the files, sections and lines read through the layer are recorded against the baseline, and a budget above its provisional value carries a stated reason.

## Validation plan

- Unit tests for the helper and the forced value, using the excerpt fixtures and the hidden-mode path and trust cases.
- Generated inclusion checks: the build's existing include guards, `contextBudget` from the `Always-loaded core` report, and the ownership guard.
- Contract tests for the six orientation pointers, the `build-delegated-run` anchor line, the `architecture-context` handoff, the single trust statement and the hidden-path citation rule. Each test that reads source prose names the invariant it protects.
- Where one helper's output is another's input, test the pair with the first helper's real output, including its most common case. Here: the configuration resolver's real result, hidden mode included, into `system-state read`, and `check` output as the sync gate consumes it.
- Run the applicable source checks and the affected behavioral eval evidence checks through the repository's T3 project runtime. Earlier rounds use `pnpm test:workflow-contracts <paths>`. At the full-suite point follow CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Editing tools and scripts creates freshness debt in `evals/build-context`. Report it with `pnpm eval <tool> verify` for all five suites. It is visible debt, not a block.
- Record the manual pilot evidence on the package PR, following "Private fixtures and link lifetime" in `docs/developer-guide/t3-acceptance-runs.md`. For a private pilot, the questions, answer checks, evidence and paths read stay outside the public record, in the private pilot repository or a maintainer-held note. The PR records a salted digest of the tasks and answer checks, salt kept in the private store, so package 11 can prove they are unchanged. The excerpt trial's sections read follow the same rule.
- Before this package's PR merges, run its main workflow paths end to end with a build of the PR head on real artifacts, following `docs/developer-guide/t3-acceptance-runs.md` where T3 Code is involved. Record the results on the PR:
  - the target is a disposable local copy of this repository holding the excerpt-trial layer files, never pushed;
  - one `plan` and one `triage` run there, one with an entry carrying an embedded instruction;
  - one `plan` run without the layer;
  - one `fix` run on a change that touches a domain term, recording the three sync verdicts;
  - one hidden-mode `fix` run recording the inline handoff and the sync verdicts, with no system-state write.

  Only a criterion that needs the merged state stays open, marked post-merge with its verifier.

## Assumptions and open points

- File names, budget values, the helper name and the module placement are implementation choices, subject to the existing checks and to the excerpt trial in step 7.
- The `effective-product` and `effective-engineering` extensions ship in the sister project, but this release does not depend on them. Without them, the minimal fallback in `system-state.md` applies.
- Package 2's non-goal "WP6b/WP7" refers to credential isolation from concept Option 6b. It is not part of this package.
- Committing excerpts of a private pilot would need its owner's explicit consent. This plan avoids that and keeps such excerpts local.

## Plan review

**Result:** Approved

### Summary

Deep interactive plan review on 2026-12-14 against `bf406222`, after the first implementation attempt stopped at the material-change gate. It found 4 points (no Critical). Three were directly incorporable and are incorporated; the user decided the fourth. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    0 |

### Findings

- **Scope · Important.** Naming the glossary element in the template renames the approval-view placeholder, which changes `plan-lint`, its tests and the build's projection guard, none of them named in the plan or the view; an older draft with the old unfilled token would pass the publication boundary. Decided: rename the token and keep the old tokens detected through a legacy list; view line, decision, Affected files, edge case and acceptance criterion added.
- **Testability · Note.** The test row still cited the digest test the previous review replaced and missed the runtime-script pin. Incorporated: `test/execution-profile-contract.test.mjs` and `test/system-state-contract.test.mjs` instead of `test/plan-approval-core.test.mjs`.
- **Error cases · Note.** A `system.dir` equal to the checkout root or not a non-empty string was unplanned `unsafe-path` behavior. Incorporated in the status list and the first acceptance criterion.
- **Testability · Note.** No acceptance criterion checked the four guide updates. Incorporated: one criterion, confirmed by the package's own documentation sync verdict.

**Implementation precisions (2026-12-14, after the build's code review, decided by the user; approval view unchanged):** `plan-review` keys the issue-sourced rule on the `**Issue:**` header; the sync gate's standard-mode writer may write the three `<system.dir>/` files; the preamble covers every layer-text field; `check` resolves links past the budget; hidden `root: system` paths are relative to the system directory; `unsafe-path` reason `config-unprovable`; `config-resolve-core.mjs` exports `locateConfigurationAtCommit`; the `<system.dir>/` write exception is stated once in `doc-categories.md`; a base `check` that is `unsafe-path` with reason `config-unprovable` leaves head keys unattributed, so they are reported as inherited debt and do not block; `readRuntimeInputFile` takes an optional `maxBytes` (default unchanged).

### Review history (2026-12-13, plan review)

Result at that time: Approved

#### Summary

Deep interactive plan review on 2026-12-13 against `bf406222`. It found 10 points (no Critical). Eight were directly incorporable and are incorporated; the user decided the other two. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    2 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Architecture · Important.** The hidden-mode sync writer (lock states, journal, delivery reconciliation, takeover) has no helper, no tests and no hook at the delivery seam, contradicting the claim that only the lazy sync contract changes. Decided: hidden sync gives verdicts only in this package; the hidden writer moves to package 11.
- **Architecture · Important.** The approval view did not name the `review` orchestrator's new glossary finding or the hidden write mechanism. Incorporated: view lines for the `review` finding and for verdict-only hidden sync.
- **Error cases · Important.** `check` could not read a base version, the hidden run-start snapshot had no owner, and key equality could not detect growth of an already over-budget file. Incorporated: `baseOid` reads at the commit, the hidden base is the pre-write bytes, line counts in the comparison.
- **Error cases · Important.** Forwarding glossary sections into the unattended `plan-review` entry would fail its strict input check. Incorporated: callers forward nothing; `plan-review` runs its own `read`.
- **Error cases · Important.** Issue-sourced plans had only a glossary presence check and `plan-review` could fall back to the working tree. Incorporated: `read` with `oid`, a hidden read against `RUNTIME_STATE_ROOT`, no working-tree fallback for issue-sourced plans.
- **Scope · Important.** The view says this package chooses the second pilot, but the choice was not made. Decided: `recensor`, named in the view; a missing access or approval-to-PR path reopens the decision.
- **Security · Note.** `readPlanFile` opens the resolved path and has no byte bound, so reusing it would let symlinked layer files through. Incorporated: an own descriptor read on the unresolved path with a byte cap.
- **Security · Note.** A `system.dir` inside `.git/` or `.effective-flow/` counted as safe in standard mode. Incorporated: `unsafe-path`, and setup rejects it.
- **Maintainability · Note.** Setup's forced-row lists were missing from Affected files. Added.
- **Error cases · Note.** Over-budget behavior disagreed between view and body, and the digest test proved nothing glossary-specific. Incorporated: truncated envelope text with `truncated: true`; a contract test of the `plan-review` check instead.

### Review history (2026-12-12, plan review)

Result at that time: Approved

#### Summary

Deep interactive plan review of the revised plan. It found 13 points (no Critical), all directly incorporable and incorporated; no decision was needed. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    2 |
| Error cases     |        0 |         2 |    0 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Security · Important.** Links inside the checkout root could reach `.git/` and private runtime state. Incorporated: such links are dropped and named, except into the hidden system directory.
- **Security · Important.** Layer files were not protected against symlinks and non-regular files, and guard errors could not be mapped to statuses. Incorporated: descriptor reads in standard mode, `lstat` pre-classification in hidden mode, per-file `unsafe-path`.
- **Architecture · Important.** No step supplied glossary sections to `plan-review`. Incorporated: its own lazy pointer and conditional `read`, sections forwarded by `plan`, remeasured budget.
- **Architecture · Important.** Issue-sourced plans could not tell whether a glossary exists. Incorporated: presence checked at the base OID.
- **Error cases · Important.** Hidden sync had no base and the revert could overwrite another run. Incorporated: a guarded journal with pre-images, restore only over this run's own bytes.
- **Error cases · Important.** Form results had no status, so the blocking rule was ambiguous. Incorporated: a defined `check` failure and deterministic form rules.
- **Testability · Important.** No repository for the acceptance runs was named, and hidden mode was never run. Incorporated: a disposable local copy, plus one hidden-mode `fix` run.
- **Security · Note.** The quoted-data envelope was undefined. Incorporated: its JSON shape and preamble.
- **Data protection · Note.** Hidden excerpts could leak `.effective-flow/` paths into published text. Incorporated: the citation rule with a contract test.
- **Data protection · Note.** A public pilot reason and a plain digest would undo the neutral name. Incorporated: reason in the private store, salted digest.
- **Testability · Note.** `HIDDEN_FORCED_VALUES` pinning and the bilingual approval-view table were missing from Affected files. Added.
- **Testability · Note.** The excerpt-trial budget check could not fail. Incorporated: reads through the layer recorded against the baseline, a stated reason for any raised budget.
- **Maintainability · Note.** The stated reason for inline excerpts in hidden mode was wrong. Corrected.

### Review history (2026-12-12, plan)

Result at that time: Approved

#### Summary

Revision against the merged packages 1 (`2e5ce10e`) and 2 (`39054267`). The gap analysis raised 15 findings (no Critical); all were incorporated, the two that looked like decisions were settled by existing rules: the sync contract's `blocked` definition and the privacy rule for public acceptance records. The internal review below found nine more, all incorporated. Human intent approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         2 |    2 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Error cases · Important.** `readRuntimeInputFile` always parses JSON, so hidden Markdown reads would fail. Incorporated: a text-returning option, JSON by default, with `runtime-state-guard.mjs` under Affected files.
- **Architecture · Important.** `plan` examines an issue source only at the base OID, so a working-tree read would orient against the wrong revision. Incorporated: the read is skipped for issue sources; reading at the OID is a later extension.
- **Error cases · Important.** Hidden-entry links into the checkout were undefined for consumers in linked worktrees. Incorporated: containment against `RUNTIME_STATE_ROOT`, checkout-relative results, a linked-worktree test.
- **Data protection · Important.** No non-public store was named for a private pilot's tasks, evidence and paths. Incorporated: they stay outside the public record, and the PR carries neutral metrics plus a digest.
- **Error cases · Note.** Hidden sync writes happen before delivery. Incorporated: recorded and reverted, or reported, on abort.
- **Error cases · Note.** Inherited `check` failures were mislabeled as `no impact`, with no attribution rule. Incorporated: delta-only verdicts, inherited debt reported beside them, a base comparison for touched files.
- **Maintainability · Note.** The `designDecisions` cache-key change was unnecessary. Dropped.
- **Testability · Note.** The eager-growth criterion contradicted tool-body growth and named a guard that does not exist. Incorporated: shared-fragment wording, proof by contract test.
- **Scope · Note.** `plan-review` was not bound to the glossary change element, and the setup wording implied a move. Incorporated.

### Review history (2026-12-08, plan)

Result at that time: Approved

#### Summary

Internal plan review checked scope, dependencies, reuse, failure paths and acceptance evidence. The finding below was incorporated in this plan. Human approval and implementation validation are separate.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    0 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         0 |    0 |

#### Findings

- **Testability · Important.** Reading an index alone does not demonstrate a gain. The pilots compare equivalent answers and record the sections actually read.

The independent batch review raised no additional finding for this package.

## Open points

- No open points.

## Build completion

**Requirement:** Agents orient themselves from one small system-state entry plus the glossary, architecture-overview or ADR sections they need; the documentation sync gate keeps these files current (this plan's Approval view and Requirement).

**Architecture decisions:** As planned, with the implementation precisions recorded under Plan review (2026-12-14): `plan-review` keys its issue-sourced rule on the `**Issue:**` header; the `<system.dir>/` write exception lives once in `doc-categories.md`; the preamble covers every field carrying layer text; `check` resolves links past the budget; hidden `root: system` paths are relative to the system directory; `unsafe-path` reason `config-unprovable` leaves base keys unattributed (reported, never blocking); `config-resolve-core.mjs` exports `locateConfigurationAtCommit`; `readRuntimeInputFile` takes an optional `maxBytes`. The approval-view placeholder is renamed and the old tokens stay detected through `LEGACY_PLAN_PLACEHOLDERS`. Budgets are fixed at entry 60, glossary 200, architecture overview 150 after the excerpt trial.

**Affected files:** the Affected files table above, plus `src/scripts/system-state-forms-core.mjs` and `src/scripts/system-state-links-core.mjs` (split out of the core), `scripts/distribution-smoke.mjs`, `scripts/compare-native-agent-baseline.mjs` with `test/compare-native-agent-baseline.test.mjs` and `test/execution-profile-rendering.test.mjs` (declared docs-writer and marketing-writer body delta), `AGENTS.md` (no-pair script list), and the guides `docs/user-guide/tools-setup.md` and `docs/user-guide/tools-implement.md`.

**Implementation details:** `system-state read`/`check` with `oid`/`baseOid`, statuses by precedence, link containment, descriptor reads with a byte cap, hidden-mode guarded reads, quoted-data envelope; `system.dir` row in setup (block 4, forced hidden value, trigger lists, visibility transition); lazy orientation pointers in `plan`, `review`, `build`, `triage`, `backlog-audit` and `plan-review`; the `architecture-context` clause; the `build-delegated-run` anchor line; the glossary change element; the system-state sync surface class with verdict-only hidden mode; skill-ownership rows; guides.

**Pilot evidence:** Effective Flow and the second pilot (private) both answered the architecture and current-behavior baseline questions correctly from the entry plus requested sections. Effective Flow: question A 45 entry + 33 section lines and no follow-up read (baseline 4 files, 76 lines); question B 28 section lines plus 2 files, 48 lines (baseline 1 file, 51 lines). Second pilot: question A 105 layer lines (11 sections) and no follow-up read (baseline 3 files, 358 lines); question B 27 layer lines (4 sections) plus 1 file, 57 lines (baseline 2 files, 122 lines). Withheld tasks and answer checks digest: `c549e56d1319717fad9d27d64246eec74706aad4637c41471b95b7ce1d278e00` (salt in the private store).

**Test results:** Full suite at the Phase 5 state: 8801 tests, 8693 pass, 1 fail, 107 skipped; the one failure (`test/effective-flow-state-worktree-path.test.mjs` "foreign owner") is pre-existing in a root container and untouched by this change. Second full run after the review corrections: `pnpm agent:check` pass, `pnpm test` 8813 tests, 8704 pass, 2 fail (the same pre-existing one, plus the native-agent baseline proof, repaired afterwards and re-verified by its test file, 19/19, and `test/compare-native-agent-baseline.test.mjs`, 20/20), `node build.mjs` pass, `pnpm test:distribution` pass; `pnpm agent:check` pass after the repair. Behavioural eval `verify`: integrity blockers none; freshness debt reported.

**Pending before merge (no post-merge criteria declared):** the manual acceptance runs of the Validation plan (`plan`, `triage`, `plan` without the layer, `fix` with three sync verdicts, hidden-mode `fix`) on a build of the PR head, recorded on the PR before merge.

## Review findings

**Date:** 2026-12-14
**Reviewer:** effective-flow-nodejs-reviewer (code, and prompt product and guides), two scoped re-checks

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    34 |
| Open / Not implemented |     0 |

Two optional Low notes from the last re-check were closed by the residual gate (no material harm): long unwrapped lines in `documentation-sync-contract.md`, and the race-window byte-cap refusal reporting reason `path` instead of `byte-cap`.
