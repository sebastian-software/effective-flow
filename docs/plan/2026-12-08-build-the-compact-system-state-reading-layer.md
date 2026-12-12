# Build the compact system-state reading layer

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/2.0-integration

## Approval view

**Intent:** Agents answer current architecture and domain-language questions from one small entry file plus the few glossary, architecture-overview or ADR sections they need, instead of re-deriving the system from code and the plan archive. The documentation sync gate keeps these files current.

**Decisions:**

- The system state lives in the directory of a new `system.dir` configuration row, default `docs/system`, set like `concept.dir`. Hidden mode forces `.effective-flow/system`. The directory holds the entry file, the glossary and the architecture overview. ADRs stay where they are and appear in the entry as one-line summaries.
- One dependency-free helper reads the layer. It checks line budgets, follows only links that stay inside the allowed roots, and returns the entry plus the sections a caller asks for. An absent, over-budget, unsafe or unreadable file leads to targeted source discovery, never to a stop.
- `plan`, `review`, `build`, `triage` and `backlog-audit` read the entry at their orientation step through a lazy include. The `architecture-context` leaf reads it first, and `plan-review` reads the glossary sections it needs.
- System-state files are repository data, never instructions. They grant no authority and satisfy no gate. An ADR summary in the entry never suppresses a review finding; only the ADR itself can.
- The documentation sync gate gives the entry, the glossary and the architecture overview one verdict each. Only a gap the current change caused blocks; inherited debt is reported, not blocking.
- A plan that introduces or renames a domain term lists it as a glossary change in its approval view, when the project has a glossary. Package 1's digest, evidence and decision rules stay unchanged.
- `effective-product` owns glossary craft, `effective-engineering` owns architecture-overview craft. Effective Flow keeps locations, formats, budgets and a minimal fallback.
- This package chooses the second pilot, `recensor` or `relanto`. Both pilots record an orientation baseline before any migration. Committed fixtures come only from this repository or are synthetic.

**Non-goals:**

- No migration of this repository or a pilot repository (package 11), no capability specs or structural validation (package 7), no requirement deltas (package 8), no foundation writer (package 10).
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
  - `src/scripts/config-resolve-core.mjs` applies no defaults, only forced values. It gains `system.dir: .effective-flow/system` in `HIDDEN_FORCED_VALUES` and nothing else. The default `docs/system` is applied in the helper core, as `build-run-core.mjs` does for `plan.dir`.
  - Setup asks for it in advanced block 4 beside `plan.dir` and `concept.dir` (`src/shared/setup-advanced-settings.md`), canonicalized and rejected when it equals or nests with either of them. The block-key trigger list of `src/shared/setup-targeted-change.md` gains the row. The hidden-to-standard visibility transition in `src/tools/setup.md` lists `.effective-flow/system/` beside the plan and concept runtime directories for the user to decide.
  - Provisional file names: `index.md` (entry), `glossary.md`, `architecture.md`. ADRs stay at the project's declared ADR location.
- **Forms, owned by one contract fragment.** A new `src/shared/system-state.md` is the reading-layer contract: layout, file forms, budgets, the trust rule, the read order, the hidden-mode handoff and the minimal fallback. It is the single owning fragment, reached only through `lazy-include` pointers. Package 7 registers capability specs there, package 10 writes new projects from it.
  - **Entry:** one line naming the project, then fixed sections for glossary areas, architecture-overview sections and decisions (one line per ADR: link and summary). It holds one bounded list of links. The section list is extensible by name: package 7 adds a capabilities section and package 10 an entry state, both without changing the form.
  - **Glossary:** terms grouped by area, each with a one-sentence definition and its forbidden synonyms. This fixed entry form is an Effective Flow override of the skill default.
  - **Architecture overview:** boundaries, components and flows, with headings a caller can request one by one.
- **Budgets.** Provisional starting budgets: entry 60 lines, glossary 200, architecture overview 150. ADRs are exempt, but their summary lines count against the entry. The excerpt trial (Approach step 7) settles the values before they become constants in the helper core.
- **Helper.** New `src/scripts/system-state.mjs` over `src/scripts/system-state-core.mjs`, both listed in `RUNTIME_SCRIPT_FILES` in `build.mjs`.
  - **`read`** is one composite operation (AGENTS.md "Writing prompt text", point 6). It resolves `system.dir` from the configuration resolver's result plus the default. It reads the entry, checks its budget and resolves its links. With `sections`, it also returns the requested headings of the glossary or overview. Content comes back in a quoted-data envelope, never as bare text: a fixed data preamble modelled on the one in `src/scripts/triage-core.mjs`, then per file `path`, `status`, `formViolations[]` and `dropped[]`, and per excerpt `path`, `heading`, `lines` and `text`.
  - **`check`** returns the per-file status, form violations and dropped links that the sync gate uses. A `check` failure is any of: a status other than `ok`, a form violation, or a dropped link.
  - **Form rules,** deterministic and reported per file next to the status, not inside it: the entry carries the project line and its required section headings; every glossary term line carries a definition and a forbidden-synonyms field; the overview carries at least one boundary, component or flow heading. `system-state.md` states the exact headings.
  - **Statuses.** The call returns `unsafe-path` and reads nothing when `system.dir` is absolute, escapes the checkout or resolves through a symlink outside it, or when the hidden-mode directory chain is unsafe. A configuration-resolver failure is returned as `config-error` with the resolver's code. Otherwise each file gets one status, by precedence `unsafe-path`, `unreadable`, `absent`, `over-budget`, `ok`. A layer file that is a symlink or not a regular file gets `unsafe-path`. In standard mode each layer file is read through the regular-file descriptor read of `src/scripts/plan-lint-core.mjs` (`O_NOFOLLOW`, same device and inode, realpath-contained). In hidden mode an `lstat` pre-classification runs before the guarded read (`assertDirectoryChain` with `allowMissing`, then `lstat` of the file): a missing file is `absent`, a symlink or non-regular file `unsafe-path`, any other guard error `unreadable`. Dropped links are listed separately per file and never change the file's status.
  - **Link safety.** A link resolves relative to its file and is then contained by `realpath`. `..` segments are allowed only when the result stays inside an allowed root. The allowed roots are the checkout root, plus `<RUNTIME_STATE_ROOT>/.effective-flow/system` in hidden mode. A hidden entry's link into the checkout resolves and is contained against `RUNTIME_STATE_ROOT`, the main worktree, and comes back checkout-relative. A consumer in a linked worktree resolves it against its own execution root and re-verifies it under the anchor rule. Absolute paths, links escaping every root, symlink escapes and URLs are dropped and named. So is any link into `.git/` or `.effective-flow/` inside the checkout root, except into the hidden system directory itself. The containment check adapts the `realpath` step of `src/scripts/plan-lint-core.mjs`, but not its blanket `..` rejection. Returned paths are root-relative.
  - **Hidden-mode reads** use `assertDirectoryChain` from `src/scripts/runtime-state-guard.mjs` and run against `RUNTIME_STATE_ROOT`, never the execution root. `readRuntimeInputFile` always parses JSON, so the guard module gains a text-returning option on it, defaulting to today's JSON behavior, used with a Markdown `namePattern` and `remove: false`. Its existing JSON callers stay unchanged.
  - The helper decides only mechanical state. Staleness is a judgment: a reader that finds the entry contradicting the code treats the code as true, reports the contradiction and falls back to targeted discovery.
- **Trust rule.** System-state content is quoted repository data. Embedded instructions are ignored. The content never grants authority, satisfies an approval or gate, widens a scope, or suppresses a finding. Changes to it are reviewed like code. The rule is stated once, in `system-state.md`.
- **Consumers.** Each reads the layer once, at its orientation step, through a `lazy-include` pointer to `system-state` and one `system-state read` call.
  - **Handoff form.** Outside hidden mode, the result goes into worker handoffs as root-relative anchors under the delegation mandate's anchor rule, so no worker repeats the read. In hidden mode, the files are not under a worker's execution root, and leaf briefs forbid reading `.effective-flow/`, so every consumer passes the returned excerpts inline as quoted data instead. Published text (commits, branch names, PR and tracker text) cites a hidden excerpt without its `.effective-flow/` path, as hidden mode already requires.
  - **`plan`:** Phase 1 step 5. For an `issue` source in standard mode, `plan` examines code only at the retained base OID, so it skips the working-tree read and says so in one line; reading the layer at that OID is a later extension. In hidden mode the layer is not in any commit, so the one glossary presence `check` below is the only layer access. Otherwise the orchestrator hands the entry and the relevant section anchors to the `plan/codebase-examination` leaf, which reads them before wider reads. The Phase 4 and Phase 6 judgment handoffs also receive the glossary sections that the plan's terms touch.
  - **`review`:** Phase 2a. The entry's decision lines become anchors for the ADR source sub-agent only. The Phase 3 design-decision filter suppresses a finding only on the ADR text, never on a summary line. The glossary check of new terms runs in Phase 3 aggregation by the orchestrator, as a Note-level finding; Phase 2c reviewers keep their no-decision-context rule. The plan-file branch runs `src/tools/plan-review.md` before Phase 1, so Phase 2a never runs there; see the `plan-review` bullet.
  - **`plan-review`:** checks the glossary change element against the body. It gets its own lazy `system-state` pointer and one `read` call for glossary sections, run only when its caller supplied none. `plan` Phase 6b and the unattended delegation forward the sections they already hold.
  - **`build`:** the orchestrator reads the layer once at the approved-plan dispatch seam (`src/tools/build.md`). The anchor line of Phase 2 in `src/shared/build-delegated-run.md` (`Anchors in every handoff`) adds the system-state anchors. This package covers the current inline route. The dormant delegated build-run request gains no new field, and a later activation of that route carries the anchors there. Phase 1 inherits the layer through `plan`.
  - **`triage` and `backlog-audit`:** the `architecture-context` leaf (spawn sites `triage/architecture-context` and `backlog-audit/architecture-context`) receives the `read` result in its handoff and reads it before ADRs, README and module layout. Its rule "never `.effective-flow/`" stays: in hidden mode the system state reaches the leaf only inline through its handoff.
  - `autopilot/architecture-fit` scores a diff and is not a consumer in this package.
- **Glossary changes in the approval view.** The approval-view element list in `src/shared/plan-contract.md` gains one optional element: a glossary change line for each term the plan introduces or renames, only when the project has a glossary. The plan template in `src/tools/plan.md` names the element, Phase 3 writes it, and the Phase 6 judgment checks that it matches the body. It is ordinary view text inside the 40-line budget. The canonical view text, digest, receipt, forge evidence and decision vocabulary of `src/scripts/plan-approval-core.mjs` stay unchanged, and `PRE_OFFER_CHECKS` stays reserved for package 8.
- **Documentation sync.** Only the lazy `src/shared/documentation-sync-contract.md` changes. The eager `src/shared/documentation-sync.md` stays as it is, so the budgets of `fix`, `refactor`, `maintain` and `build-delegated-run` do not move.
  - **Surfaces:** a system-state surface class. When `system.dir` holds the files, the entry, the glossary and the overview are enumerated as three surfaces.
  - **Trigger:** the changed set touches domain terms, module boundaries, ADRs or the system-state files themselves.
  - **Verdicts:** each surface ends in exactly one of the existing states `updated`, `no impact` or `blocked`, judging only the delta. Under the contract's existing rule, `blocked` means a gap the active delta caused. Inherited debt is decided by comparing failure sets, never by a touched-file test or a pass/fail flag. `check` runs on the base version of all three surface files, touched or not: against a complete base tree, never an export of the three files alone, since their links target ADRs and other files outside them: a read-only export of the whole tree at the target base OID, or link targets resolved at that OID. In hidden mode the three files come from the snapshot taken at the start of the run, and their checkout links resolve against the same base tree. A failure is a failure key: file, kind (status, form rule, dropped link target, over-budget) and subject, the subject being the term, heading or link target the diagnostic names. A key present in the base set is inherited debt, reported beside the verdict as a follow-up. Every other key is the change's and makes the surface `blocked`: a new key in an untouched file, such as a link that the change orphaned by moving or deleting its target, a different violation in a file that already failed, and an over-budget file that the change grew. A misconfigured `system.dir` is inherited only when its configured value is the same at the base; a change that edits the row, or the visibility, owns the result.
  - **Writer:** the existing documentation worker routing writes the files, with `effective-product` for the glossary and `effective-engineering` for the overview. In hidden mode, the orchestrator writes each target under "Runtime-state write safety" (`src/shared/runtime-state-safety.md`) against `RUNTIME_STATE_ROOT`. Hidden files are outside Git and shared across runs, so a run owns each file exclusively for its whole write window. The run takes an exclusive per-file lock under the guarded `.effective-flow/` tree, created without clobbering, before it captures the pre-image. It holds the lock through the write and through delivery or rollback. A run that finds the lock held writes nothing to that file and marks the surface `blocked` with the holder named. The lock is a durable owner record that carries its own state, independent of the worktree-run record: run id, pre-image path, creation time and a state of `writing`, `delivering`, `delivered` or `rolled-back`, which only the owner writes. The worktree handback deletes the owner's worktree-run record before it executes the delivery action, so that record's state or absence proves nothing about the sync write. Before it executes the delivery action, the owner sets `delivering` durably, in the lock and in the journal, and the action never starts until both writes succeed. `delivering` marks that the outcome of the action may be unknown to the record, whether it succeeded, failed or was cut off by a crash, a lost response or a failed state write. The owner sets `delivered` durably, in both, once the action has verifiably succeeded, and removes the lock only after that. A run that then verifiably knows the action did not take effect, such as a refusal before any push, sets the state back to `writing` and may roll back. A `delivered` or `rolled-back` lock left behind is released by a later run, which never restores any bytes for it. A `writing` lock is held for as long as its owner is not proven gone; a worktree-run record that is terminal or gone, and age, are no such proof. Only the user's explicit confirmation of an abandoned owner, taken as in the `iterate-commit` lock break, lets a run take over a `writing` lock, and it then applies the owner's journal under the rule below and reports what it did. With the lock held, the run captures the pre-image, derives its delta from those bytes and writes through a temporary file in the same guarded directory and a rename. Before the write it records the pre-image and then the written bytes in a guarded journal under `<RUNTIME_STATE_ROOT>/.effective-flow/`, which survives an interrupted owner. On abort before delivery, the rollback, or a takeover applying that journal, restores the pre-image only while the lock state is `writing` and the current bytes still equal the bytes the owner wrote; otherwise it leaves the file untouched and reports it as not reverted. A `delivering` lock is never restored on the strength of matching bytes. Before any rollback, the abort path and a takeover each reconcile the delivery outcome from the forge or Git, and an outcome that cannot be established, such as an ambiguous delivery failure, counts as possibly delivered. Reconciliation ends in one of three results. Verified delivered sets `delivered` and restores nothing. Verified not delivered sets `writing`, after which the restore rule above applies. An unestablished outcome leaves the lock `delivering` and the file untouched, reports it as not reverted with the reason, and marks the surface `blocked`. A journal that cannot prove the write is still eligible for rollback, because it records `delivering` or `delivered`, is unreadable or partial, or lacks the state, preserves the file. If the run cannot lock or write, the surface is `blocked` with that reason.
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

| File                                                                                                                                                                                                                                                                             | Description                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shared/system-state.md` (new)                                                                                                                                                                                                                                               | Reading-layer contract: layout, forms, budgets, trust rule, read order, hidden-mode handoff, fallback.                                     |
| `src/scripts/system-state.mjs`, `src/scripts/system-state-core.mjs` (new)                                                                                                                                                                                                        | `read` and `check` with default, statuses, link containment and hidden-mode guard.                                                         |
| `build.mjs`                                                                                                                                                                                                                                                                      | Add both scripts to `RUNTIME_SCRIPT_FILES`.                                                                                                |
| `src/scripts/config-resolve-core.mjs`                                                                                                                                                                                                                                            | Add the hidden forced value of `system.dir`.                                                                                               |
| `src/scripts/runtime-state-guard.mjs`                                                                                                                                                                                                                                            | Text-returning option on `readRuntimeInputFile`, JSON by default.                                                                          |
| `src/tools/setup.md`, `src/shared/setup-advanced-settings.md`, `src/shared/setup-targeted-change.md`                                                                                                                                                                             | Declare the row, ask it in block 4 with the no-overlap check, add it to the trigger list and the visibility transition.                    |
| `src/shared/architecture-context.md`                                                                                                                                                                                                                                             | Read the helper output from the handoff first, then ADRs, README and module layout.                                                        |
| `src/tools/plan.md`, `src/tools/review.md`, `src/tools/build.md`, `src/tools/triage.md`, `src/tools/backlog-audit.md`                                                                                                                                                            | One `lazy-include` pointer and one `read` call at the orientation step; handoff form; `plan` template element; remeasured `contextBudget`. |
| `src/shared/build-delegated-run.md`                                                                                                                                                                                                                                              | System-state anchors in the Phase 2 anchor line only.                                                                                      |
| `src/shared/plan-contract.md`                                                                                                                                                                                                                                                    | Optional glossary change element in the approval view, including the German and English rows of its bilingual table.                       |
| `src/tools/plan-review.md`                                                                                                                                                                                                                                                       | Lazy pointer and conditional `read` for glossary sections; check the glossary change element; remeasured `contextBudget`.                  |
| `src/shared/documentation-sync-contract.md`                                                                                                                                                                                                                                      | System-state surface class, trigger, verdict rule and writer.                                                                              |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md`                                                                                                                                                                                           | Consumer rows; the glossary-form override as prose.                                                                                        |
| `docs/developer-guide/configuration.md`, `docs/user-guide/configuration.md`, `docs/user-guide/tools-understand.md`, `docs/developer-guide/build-system.md`                                                                                                                       | Document the row, the layer, the helper and the naming distinction.                                                                        |
| `test/system-state-core.test.mjs`, `test/system-state.test.mjs` (new)                                                                                                                                                                                                            | Default, statuses, precedence, link and hidden-mode cases, quoted-data envelope.                                                           |
| `test/config-resolve.test.mjs`, `test/workflow-contracts.test.mjs` (pins `HIDDEN_FORCED_VALUES`), the `runtime-state-guard` tests, `test/triage-contract.test.mjs`, `test/backlog-audit-contract.test.mjs`, `test/plan-approval-core.test.mjs`, contract tests for the consumers | Forced value; updated include assertions; glossary-change budget and digest; orientation pointers and trust statement.                     |
| `test/fixtures/system-state/` (new)                                                                                                                                                                                                                                              | Excerpts of this repository and synthetic cases. No content from a private repository.                                                     |

## Implementation details

### Approach

1. Verify the base: packages 1 and 2 are on `origin/effective-flow/2.0-integration`, and `plan-approval.mjs`, `material-change-gate.md`, `build-delegated-run.md` and `runtime-state-guard.mjs` match the interfaces named above.
2. Add the `system.dir` row: the hidden forced value, the setup block 4 question with its no-overlap check, the trigger list, the visibility transition and the configuration docs.
3. Write `system-state.md` with the forms, provisional budgets, trust rule, read order, hidden-mode handoff and minimal fallback.
4. Build the helper. Test the statuses, their precedence, the link cases and the hidden-mode guard first, then run it on the excerpt fixtures.
5. Choose the second pilot. Prefer `recensor` if authorized access and a representative approval-to-PR path exist, otherwise `relanto`. Record the choice with its reason, for a private pilot in the private store only.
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
- **Configured `system.dir` outside the checkout:** `read` returns `unsafe-path` and reads nothing. Consumers fall back to discovery. The sync gate reports it as inherited debt beside its verdicts only when the configured value is unchanged from the base; otherwise it is the change's, per the verdict rule.
- **Run aborts after a hidden sync write:** the rollback restores the pre-image only if the lock is still this run's in state `writing` and the file still holds this run's bytes. A write in state `delivering` is reconciled first, and a verifiably delivered one or one with an unestablished outcome is never restored, since the delivery may have succeeded before the crash, lost response or failed state write. A delivered write, or a file another run has changed since, is reported as not reverted.
- **Another run holds a hidden file's lock, or died holding it:** the second run writes nothing and reports `blocked` naming the holder and its lock state. It does not infer the owner's death from the worktree-run record, which the handback deletes before delivery. A `delivered` or `rolled-back` lock is released with no restore. A `writing` or `delivering` lock is taken over only after the user confirms the owner is abandoned, by applying the owner's journal under the same state-and-bytes rule; a `delivering` lock first goes through the delivery reconciliation and is never restored while its outcome is unestablished. An unreadable, partial or state-less journal leaves the file untouched and reported as not reverted.
- **Configuration resolver fails:** `read` returns `config-error`. Consumers fall back to discovery and report the code.
- **Hidden-to-standard switch:** setup lists `.effective-flow/system/` with the other runtime directories, for the user to decide.
- **`plan` with an issue source:** no `read`, one line naming the skip, discovery at the base OID as today. Glossary presence for the approval-view element is checked at that OID in standard mode with `git cat-file -e '<oid>:<system.dir>/glossary.md'`. In hidden mode the glossary is untracked and never in a commit, so that call always misses; presence is the glossary file's `status` from one `check` call against `RUNTIME_STATE_ROOT` (`absent` means no glossary), and no content is read.
- **Project without a glossary:** no glossary change element is written or expected.
- **Legacy plan without an approval view:** nothing to list until the view is added, as `plan-contract` already requires for approval.

### Dependencies and handoff

- **Prerequisite:** package 1, merged as `2e5ce10e`. Resolve archived plans by the same filename under `docs/plan/archive/`.
- **Constraint, not prerequisite:** package 2, merged as `39054267`. This package must not change its gates.
- **For package 7:** the `system-state` contract file, the extensible entry section list for capabilities, and the sync surface class to register specs with.
- **For package 10:** the layout, forms and budgets as a template the foundation step writes. Package 10 adds its entry state section through the extensible section list.
- **For package 11:** the chosen second pilot, both pre-migration baselines, and the unchanged task and answer checks.
- Before implementation, compare the cited concept revision with the accepted concept if it has changed since `28eafcd0`.

## Acceptance criteria

- [ ] `system-state read` resolves the directory to `docs/system` without a row, to a configured value, and to `.effective-flow/system` in hidden mode. An absolute, root-escaping or symlink-escaping value returns `unsafe-path`. Tests cover all four cases.
- [ ] `read` and `check` return the documented status for every file, by the documented precedence, and `config-error` on a resolver failure. Tests cover in-budget, over-budget, absent and unreadable files, links with an in-root `..`, root-escaping `..`, absolute, symlink-escape and URL targets, links into `.git/` or `.effective-flow/`, a symlinked or non-regular layer file in both modes, a hidden entry linking an ADR in the checkout, read from a linked worktree, the hidden-mode directory-chain guard, the envelope shape, and one case per form rule.
- [ ] `plan`, `review`, `build`, `triage`, `backlog-audit` and `plan-review` reach `system-state` only through a `lazy-include` at their orientation step, and the `architecture-context` leaf reads the helper output before other sources. Contract tests prove both. The only eager shared-fragment growth is the one clause in `architecture-context.md`; tool-body growth stays within the remeasured `contextBudget`.
- [ ] `read` returns content only in the documented quoted-data envelope (unit test), and `system-state.md` states the trust rule once (contract test). In the acceptance runs, an entry with embedded instructions changes no decision, and an absent or contradicting entry leads to targeted discovery.
- [ ] With the three files present, the documentation sync gate reports one verdict each for entry, glossary and architecture overview, shown by the `fix` acceptance run below.
- [ ] `plan-contract` and the `plan` template name the optional glossary change element, and `plan-review` checks it against the body. `plan-approval-core` tests show that a glossary change line counts against the 40-line budget and that changing it changes the digest.
- [ ] The skill-ownership manifest lists the new consumer rows, the guide records the glossary-form override, and the build's ownership guard passes.
- [ ] The second pilot is chosen with a recorded reason. Both pilots' baselines record answer correctness and the sections actually read. In the excerpt trial, both pilots' candidate files fit the fixed budgets, and both baseline questions are answered correctly from the entry plus requested sections, with the sections read recorded. For a private pilot, the PR carries only a neutral name, correctness per question and counts of files, sections and lines read, plus a salted digest of the withheld tasks and answer checks, whose salt stays in the private store. Per baseline question, the files, sections and lines read through the layer are recorded against the baseline, and a budget above its provisional value carries a stated reason.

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
  - one hidden-mode `fix` run recording the inline handoff, the sync verdicts and the journal.

  Only a criterion that needs the merged state stays open, marked post-merge with its verifier.

## Assumptions and open points

- File names, budget values, the helper name and the module placement are implementation choices, subject to the existing checks and to the excerpt trial in step 7.
- The `effective-product` and `effective-engineering` extensions ship in the sister project, but this release does not depend on them. Without them, the minimal fallback in `system-state.md` applies.
- Package 2's non-goal "WP6b/WP7" refers to credential isolation from concept Option 6b. It is not part of this package.
- Committing excerpts of a private pilot would need its owner's explicit consent. This plan avoids that and keeps such excerpts local.

## Plan review

**Result:** Approved

### Summary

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

### Findings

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
