# Approval kinds and rules of an unattended concept run

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#2
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** put the rules for who may approve what in an unattended concept run into force, checkable
by helpers, before the run itself exists.

1. **Run approval.** A person can approve a whole concept file. Any later byte change makes that
   approval stale. The existing concept approval, which covers only the approval view, is unchanged.
2. **Observer approval.** A plan can be approved under the observer's own name, for one plan and one
   package of one open concept run. It is never reported or accepted as a person's approval.
3. **Run rules.** Continuing under unclear consent with a "needs your decision" mark, the limits on
   effects outside the repository, consent by starting, dependencies named in the concept, and the
   smallest-change scoring rule.
4. **ADR amendments** for these points in three existing ADRs.

**Non-goals:**

- No concept run can be opened: writing the run record, the start check and package planning are
  package 4, the observer loop is package 6.
- No new question yet: package 6 adds the offer as a third answer to the concept's approval question.
- No change to requirement deltas, `iterate` or the merge check (package 3); they keep requiring a
  person's approval.
- No hidden mode, no full decision report (package 7).

**Decisions:**

- The run approval is a new receipt kind in the existing approval helper.
- The observer approval lives in a new helper and in the run's own directory, never among receipts.
- Without an open run record every observer approval is refused. Today's runs change in one point:
  a decision record may carry the new mark, which nothing writes outside a concept run.
- Until package 3 the observer cannot approve a plan that changes recorded requirements.
- The rules load only when a run's ledger names a concept run.

**Glossary change:** Concept run — new
**Glossary change:** Run approval — new
**Glossary change:** Observer approval — new

**Risks:** code will later be written from plans no person has seen; an agent that calls helpers
directly can state any input, so the guards are cooperative; editing the approval and autopilot cores
leaves two behavioural eval suites (`iterate`, `merge-gate`) with outdated evidence.

## Requirement

Work package 2 of
[Unattended concept delivery with autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md),
sections "Scope and decisions" and "Approvals". Its goal: the rules for who may approve what in a
concept run are in force and checkable. It is done when

- a changed concept file is recognized as not approved,
- an observer approval is accepted only within its open run and never as the person's,
- existing approvals behave as before.

The workflow is Feature: the package adds two approval kinds and new run rules.

## Outcome checkpoint

**Primary source:** work package 2 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`, the shared integration branch of all packages of this concept
(maintainer, 2026-12-27).
**Original outcome:** the three "Done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against the working tree at `6e0d0803`.

- **Run approval as receipt kind `run-concept` in `plan-approval`.** The kind `migration` is the
  precedent for a third kind with its own digest. Repository identity, guarded write, receipt read
  and the top-level interactive guard are reused. The name avoids a collision: a kind
  `concept-run` would give concept `X` the same receipt file as an ordinary approval of a concept
  named `run-X`.
- **The digest covers the raw file bytes,** under its own serialization version. The concept requires
  a new approval even for a corrected typo, so nothing is normalized. The consequence is that a
  formatter run after the approval voids it; the offer must therefore come after formatting.
- **The person is asked only once a run can be started** (maintainer, 2026-12-27). Package 6 adds the
  offer to `concept` and `review <concept>`, as a third answer in the existing question: approve the
  view, approve it and the whole file for an unattended run, or not now. The third answer writes both
  receipts. This package ships the helper and its read contract and changes no dialog.
- **Observer approval in a helper of its own,** `concept-run-approval.mjs` with its core. Receipts
  mean "a person confirmed interactively" to `foundation`, the squash check, the merge check and the
  issue mirror. A separate store, result shape and printed line keep an observer approval out of all
  of them without changing one of these consumers.
- **Package 2 defines the smallest part of the run record it must read; package 4 writes it.** The
  record is `<RUNTIME_STATE_ROOT>/.effective-flow/concept-runs/<conceptRunId>/run.json` with at least
  the fields below. The reader ignores further fields and refuses a missing or malformed required
  one. Package 4 can extend the record but not rename these fields, and must verify the run approval
  before it writes them. Run ID and package number are validated before any path is built from them.
  The reader recomputes `concept.approvalDigest` from `concept.contentSha256` and refuses a mismatch;
  `concept.contentPath` is relative and must stay inside the run directory.

  | Field                    | Content                                                         |
  | ------------------------ | --------------------------------------------------------------- |
  | `schemaVersion`          | integer, `1`                                                    |
  | `conceptRunId`           | `cr-<UTC time>-<8 hex digits>`, built like the autopilot run ID |
  | `status`                 | `open` or `closed`                                              |
  | `repository`             | the local repository ID that concept receipts use               |
  | `concept.artifactId`     | concept file name without `.md`                                 |
  | `concept.approvalDigest` | digest of the verified run approval                             |
  | `concept.approvedAt`     | time of that approval                                           |
  | `concept.contentSha256`  | SHA-256 of the raw file bytes                                   |
  | `concept.contentPath`    | path of the fixed copy inside the run directory                 |

- **The digest in the run record fixes the concept for the whole run.** Neither the
  concept file nor its receipt is read again, so an edit or a new approval during the run does
  not stop it. Every run rule that asks what the concept names reads the fixed copy through the
  helper's `concept-read`, never the working file. A person stops a run by closing it, not by deleting the receipt.
- **The autopilot ledger names its concept run in an optional field `conceptRun`** (`conceptRunId`,
  `package`). `run-init` keeps rejecting it as input; package 4 adds the checked way to set it. Until
  then only test fixtures carry it, and every new branch below stays unreachable in real runs.
- **The rules live in one lazy fragment,** `concept-run-rules`, reached from `scored-decisions` when
  `run-check` returns a `conceptRun`. No tool's eager core grows.
- **A plan's approved content is recorded twice:** the view digest, which later gates compare, and the
  hash of the whole file at approval time, which the entry gate compares. The whole-file hash cannot
  serve at pre-delivery, because the workflow writes its completion section and archives the plan.

## Affected files

| File                                                                                                                                                                                             | Description                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/plan-approval-core.mjs`                                                                                                                                                             | kind `run-concept`: input rules, whole-file digest, local identity, receipt path, own serialization version; exports its artifact and identity readers for the new helper instead of copies |
| `src/scripts/plan-approval.mjs`                                                                                                                                                                  | header comment for the new kind                                                                                                                                                             |
| `src/scripts/concept-run-approval-core.mjs`                                                                                                                                                      | new: read an open run and its fixed concept copy, record and verify an observer approval                                                                                                    |
| `src/scripts/concept-run-approval.mjs`                                                                                                                                                           | new: JSON CLI over that core                                                                                                                                                                |
| `src/scripts/autopilot-core.mjs`                                                                                                                                                                 | `conceptRun` in `run-check`, observer branch of `intent-gate` and `pr-appendix`, decision mark, blocker kind `concept-boundary`, appendix lines with their German and English texts         |
| `build.mjs`                                                                                                                                                                                      | the two new scripts in `RUNTIME_SCRIPT_FILES`                                                                                                                                               |
| `src/shared/concept-run-rules.md`                                                                                                                                                                | new: the rules of a concept run                                                                                                                                                             |
| `src/shared/scored-decisions.md`                                                                                                                                                                 | pointer to the rules, the mark and `concept-boundary` in "Records", two site rows for concept runs                                                                                          |
| `src/shared/plan-approval.md`                                                                                                                                                                    | short section: what a run approval is and how a consumer verifies it, no question; one sentence that an observer approval is no intent approval                                             |
| `src/shared/new-required-dependency.md`                                                                                                                                                          | two decision values for concept runs, named and unnamed dependency                                                                                                                          |
| `src/shared/unattended-planning.md`                                                                                                                                                              | the P-DEP row names the concept-run exception                                                                                                                                               |
| `src/shared/material-change-gate.md`                                                                                                                                                             | digest source and stop rule under a concept run                                                                                                                                             |
| `src/shared/autopilot-intent-gates.md`                                                                                                                                                           | observer branch of both gates                                                                                                                                                               |
| `src/shared/autopilot-blockers.md`                                                                                                                                                               | the blocker kind `concept-boundary`                                                                                                                                                         |
| `docs/adr/human-intent-approval.md`                                                                                                                                                              | amendment: run approval and observer approval                                                                                                                                               |
| `docs/adr/automation-tool-category.md`                                                                                                                                                           | amendment: rules of a concept run                                                                                                                                                           |
| `docs/adr/t3-publication-thread.md`                                                                                                                                                              | amendment: starting a concept run is the request for its threads                                                                                                                            |
| `docs/system/glossary.md`                                                                                                                                                                        | terms Concept run, Run approval and Observer approval                                                                                                                                       |
| `docs/developer-guide/build-system.md`                                                                                                                                                           | plan-approval entry, new helper, autopilot run text, table of mapped sources and their tests                                                                                                |
| `scripts/distribution-smoke.mjs`                                                                                                                                                                 | the two new scripts in its exact list of shipped scripts                                                                                                                                    |
| `scripts/workflow-contract-tests.mjs`                                                                                                                                                            | mapping of the new fragment and changed sources to their tests                                                                                                                              |
| `test/plan-approval-core.test.mjs`                                                                                                                                                               | the exact list of kinds; run-approval cases                                                                                                                                                 |
| `test/plan-approval.test.mjs`                                                                                                                                                                    | CLI cases of the new kind                                                                                                                                                                   |
| `test/concept-run-approval-core.test.mjs`                                                                                                                                                        | new: observer approval                                                                                                                                                                      |
| `test/concept-run-rules-contract.test.mjs`                                                                                                                                                       | new: rule fragment, pointers and person-only consumers                                                                                                                                      |
| `test/execution-profile-contract.test.mjs`                                                                                                                                                       | the two new scripts in its exact runtime-script list                                                                                                                                        |
| `test/workflow-contract-tests.test.mjs`                                                                                                                                                          | the exact test selection of the changed sources                                                                                                                                             |
| `test/autopilot-core.test.mjs`                                                                                                                                                                   | gate branch, mark, blocker kind, appendix                                                                                                                                                   |
| `test/scored-decisions-contract.test.mjs`, `test/new-required-dependency-contract.test.mjs`, `test/approved-plan-implementation-contract.test.mjs`, `test/unattended-planning-contract.test.mjs` | adapt only where an amended sentence is pinned                                                                                                                                              |

## Implementation details

### Approach

1. **Run approval (`run-concept`).**
   - `view`, `receipt-write` and `verify` accept the kind with the keys of kind `concept`;
     `offer-check`, `pullRequest`, `commit`, `remote` and `hiddenMode: true` are refused with
     `INVALID_INPUT`.
   - The digest binds a new version `concept-file/v1`, the kind and the SHA-256 of the raw bytes that
     `readArtifact` already computes. `decideReceipt` compares the serialization version of the kind.
   - The identity is always the local repository ID, as for a concept. The receipt is
     `plan-approvals/run-concept-<artifactId>.json` and still requires an interactive top-level run.
   - The offer is `ready` only when the file is `Elaborated`, its approval view is valid and within
     budget, its open-points section counts zero by the existing plan classification (the line
     `- No open points.` counts as empty) and its packages have no `packageProblems`. Each
     failure has its own blocker. `verify` repeats none of these
     checks, the view budget included, so every readable changed file is `stale`; a file that is not
     valid UTF-8 is an error and never `approved`.
   - The printed line is `Run approval: <state> (<source>, <digest prefix>)`, not
     `Intent approval:`. A run approval and a concept approval never satisfy each other.
2. **Observer approval (`concept-run-approval`).**
   - `approve` takes the stated role, runtime root, checkout, concept run ID, package number, plan
     path, the reviewer's verdict (`within-concept` or `extension-unavoidable`) and a reason. Any role
     but `observer` is refused with `OBSERVER_APPROVAL_FORBIDDEN` before anything is read, so a
     planning or implementation thread does not approve its own plan.
   - It refuses unless the run is open and belongs to this repository, the plan's `Concept package`
     header names the run's concept and that package, the plan is open with zero open points and
     review result `Approved`, and its approval view is valid. The fixed concept copy must pass the
     `concept-read` check and contain that package number. A plan with requirement deltas is
     refused with `requirement-deltas-unsupported` until package 3 defines them.
   - It writes `concept-runs/<run-id>/approvals/<package>.json` through the runtime-state guard:
     approver `observer`, run, concept digest, package, plan ID, view digest, file hash, verdict,
     reason (at most 300 characters) and time. A renewed approval replaces the file; no history is
     kept, because nothing reads one yet.
   - `verify` takes run, package, plan path (also its archive path), gate and, at pre-delivery, the
     commit. It returns state `approved`, `absent`, `stale`,
     `invalid` or `blocked`, always with `approver: observer` and never with a receipt or forge
     source. A closed or missing run is `blocked` with `run-not-open`. At `entry` the file hash must
     match as well, at `pre-delivery` the view digest alone, read from the delivery commit.
   - `concept-read` is a read-only third operation: for an open run it checks the fixed concept copy
     against `concept.contentSha256` and returns its absolute path. A missing, changed or symlinked
     copy is refused with `CONCEPT_COPY_INVALID`.
   - Its line is `Observer approval: <state> (<run-id>#<package>, <digest prefix>)`.
3. **Gates.** With `conceptRun` in the ledger, `intent-gate` calls the observer `verify` instead of
   the person's and records `observerApproval`; `intentApproval` stays null. `run-check` returns
   `conceptRun` and `observerApproval` only when the ledger has a `conceptRun`, so its result for
   ordinary runs is unchanged. A malformed `conceptRun`, one with an `issue` or `plan-pr`
   source, or one in hidden mode is `LEDGER_INVALID`. The gates need a `plan` source; package 4 adds
   the source kind for planning a package, whose `run-check` must return `conceptRun` too, so the
   rules apply while the plan is written. Every ledger with `conceptRun` counts as gated: without a
   forge repository, a held implementation claim and an observer approval it renders no appendix and
   confirms no delivery. The gate binds the decision to concept run, package,
   plan ID and, at pre-delivery, commit. An observer result other than `approved` or `stale` keeps the
   recorded digest at pre-delivery, so a closed run stops as `intent-not-approved` with
   `approvalBlocker: run-not-open` and not as `material-change`.
   `pr-appendix`, which today withholds a gated run without `intentApproval`, accepts
   `observerApproval` when `conceptRun` is set. Without `conceptRun` every gate path is today's.
   The digest check of the material-change gate uses the approval that belongs to the run. A stop
   stays final for its ledger, as today: a revised plan gets a new observer approval and a fresh
   package ledger, never a second entry gate in the stopped one.
4. **Decision mark.** A decision record may carry `needsUserDecision` with a one-sentence reason, in
   the plan's machine block and in the ledger. `decision-classify`, `decision-extract` and
   `decision-record` accept it in every run, because it only adds visibility and permits nothing; a
   plan that carries one stays usable in an ordinary run. A marked decision keeps its strongest
   alternative even when its lead was clear, and the appendix lists it first with question, choice,
   score, reason, that alternative or "no alternative", and the mark's reason. It appears only there,
   not again among the documented decisions or in the count of automatic ones. The mark's reason has
   the ledger's reason limit and passes the same sanitizing as other free text. The two concept-run
   site IDs are an exported constant: `decision-record` refuses them without the mark, and refuses
   them without `conceptRun`. The closed record of a
   local-only finding refuses the mark. Such decisions stay out of the appendix entirely, without a
   count, because a public count already signals a withheld finding.
5. **Rule fragment `concept-run-rules`.** It states, once:
   - **Source:** the concept text is read only from the path `concept-read` returned. A failed read
     stops the package before any scoring with a `concept-boundary` blocker.
   - **Blocking while planning:** a planning run may not write runtime state. It records the block as a
     blocking open point that names `concept-boundary` and ends with `Revision required`; the
     Automation caller records the blocker.
   - **Boundary:** what the approved concept file names is decided. A non-goal is never contradicted;
     a package that cannot be done without that is blocked.
   - **Extension:** a plan that goes beyond the concept is reduced once and checked again. It is
     accepted only when the separate reviewer confirms that no option inside the concept works. The
     observer approval is its record (`extension-unavoidable` with the reason); it is no scored
     decision, because the finished plan must not change after its review.
   - **Unclear consent:** where a step needs the user's agreement and the concept is silent, take the
     best-scored option, mark it and continue. This covers two cases, each with its own row in the
     site table, anchored in this fragment; step 1 of the procedure names them for concept runs only:
     an unnamed new required dependency, and a question that asks for agreement and has no row. Options are the workable ways only, never "block the package"; a single one is allowed.
     The floor, stop options, the decision cap, security findings and rows about Git state, ambiguous
     references, hosts or red validation stay blockers.
   - **Effects:** code that would transfer data, cause costs or delete data may be written and is
     marked. It is never started unless the concept names the effect; tests and CI count as starting.
     CI, deployment and release configuration changes only when named. An unnamed dependency comes
     only from the project's existing registry, with a fixed version and without install scripts. These
     limits are checked before any scoring and hold for every unnamed new package, also one that is
     no new required dependency. Otherwise the package is blocked with `concept-boundary`.
     That kind is a gate stop: it writes nothing to the forge, needs no site, and is refused without `conceptRun`. The observer reports
     it in the one draft PR.
   - **Smallest change:** an option that meets the concept with a smaller change scores higher, and in
     a tie round the smaller option ranks higher. The orchestrator passes this sentence to both
     scoring leaves; `scored-decisions` only points here.
   - **Material change:** never scored past. It stops as today; within the concept the plan is revised
     and approved anew, outside it the extension rule applies first.
   - **Consent by starting:** starting covers the run's threads and the publication of concept, plans
     and report, each after the existing content check. A finding in the concept stops the run, one in
     a plan blocks the package, one in the report omits the text and names the omission.
6. **Dependencies.** In a concept run two more decision values count as decided:
   `Named in the approved concept (<concept>, <section>)`, and
   `Continued, needs the user's decision (<site>)` for an unnamed one that meets the
   effect limits and has no workable alternative. For the latter, the rules "no scoring leaf starts"
   and "blocking open point" do not apply. An unnamed dependency with a dependency-free alternative still takes the alternative.
7. **ADR amendments** in the dated amendment style of `automation-tool-category.md`, each naming the
   sentences it narrows: "no unattended run writes a receipt" stays true, since an observer approval
   is no receipt; "an unattended run cannot consent" to threads gains the concept-run exception.
   They state that the rules take effect with packages 4 and 6, and record form and timing of the
   run-approval question.
8. **Tests, documentation, mapping,** then the build and the context-budget report.

### Edge cases

- **Concept file changed by a formatter, an editor or line-ending conversion:** `stale`.
- **Run approval present, intent approval missing, or the reverse:** each is judged alone.
- **Observer approval file copied into `plan-approvals/`:** `invalid`, because its keys and source do
  not match a receipt.
- **Observer approval of another run, package, plan or repository:** `invalid`.
- **Run closed between entry and pre-delivery:** `blocked`; the gate stops as `intent-not-approved`.
- **Concept file edited or approved again during a run:** no effect until a new start.
- **Same run ID with a changed concept digest in its record:** the old approval is `stale`. Under a
  new run ID it is `absent`.
- **Symlink or oversized file in the run directory:** refused by the existing guards.

## Acceptance criteria

- [ ] After a run approval of a concept file, `verify` returns `approved`; after a change of a single
      byte that leaves the file readable it returns `stale`, also when the change breaks the view.
- [ ] A non-interactive or delegated call cannot write a run approval (`RECEIPT_WRITE_FORBIDDEN`), and
      an unfinished concept is not offered.
- [ ] The questions of `concept`, `review` and `plan` are unchanged, and
      `test/concept-approval-contract.test.mjs` passes without an edit.
- [ ] An observer approval verifies as `approved` only while its run record is open, and for exactly
      its run, package, plan and content; each other case has a test with its named state.
- [ ] No person-only consumer accepts an observer approval: `plan-approval verify`, the squash check,
      the merge check, the plan gate of an issue, the issue mirror and `foundation` each have a
      negative test or a contract test that shows they cannot read it.
- [ ] With an observer approval in force, a fixture run passes entry gate, appendix, pre-delivery gate
      and `delivery-confirm`; its lines name the observer and never say `Intent approval:`.
- [ ] A decision marked `needsUserDecision` appears in the appendix with question, choice, score,
      reason, strongest alternative (or "no alternative") and the mark's reason, whatever its lead. A
      local-only record with the mark is refused, and the appendix gives no hint of such a decision.
- [ ] A decision at one of the two concept-run sites is refused without the mark and in a run without
      `conceptRun`, and a contract test ties the constant to the rows of the site table.
- [ ] A ledger with `conceptRun` but without repository, claim or observer approval renders no
      appendix and confirms no delivery.
- [ ] The rules send an unnamed dependency without an alternative to a marked decision when it meets
      the effect limits and to `concept-boundary` when it does not; in every other unattended run it
      stays a blocking open point.
- [ ] `test/concept-run-rules-contract.test.mjs` holds one named check for each run rule: fixed
      concept copy, non-goals, extension, effects never started (tests and CI included), CI,
      deployment and release configuration, smallest change in both scoring rounds, material change,
      consent by starting, and the three outcomes of a content finding.
- [ ] `concept-read` returns the fixed copy of an open run and refuses a changed, missing or
      symlinked one.
- [ ] A run ID or package number with path characters, and a malformed run record or `conceptRun`, are
      refused before any write; so is a record whose approval digest does not follow from its content
      hash, or whose content path leaves the run directory.
- [ ] `concept-boundary` is refused without `conceptRun` and writes nothing to the forge.
- [ ] For ledgers without `conceptRun`, all existing tests of approvals, gates, decisions and
      deltas pass without a changed expectation, except the exact list of kinds and sentences this
      plan amends.
- [ ] The three ADRs carry their amendments, and the rule fragment is the only place that states the
      run rules in full.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During work: the new and changed test files, and `pnpm test:workflow-contracts` for the changed
  Markdown sources, through the project runner of this machine.
- At the candidate: the four commands of the last acceptance criterion in that order.
- `pnpm eval all verify` to list the evidence this change outdates (expected: `iterate` and
  `merge-gate`; `build-context` has no recorded evidence). Recording new evidence is a separate decision and not part of this plan.

## Assumptions and open points

- The concept's decisions of 2026-12-27 hold; this plan reopens none of them.
- The guards are cooperative, as `docs/adr/human-intent-approval.md` already states for receipts: a
  process that calls the helpers directly can state any input.
- Package 3 decides how an observer approval counts for requirement deltas and for `iterate` after the
  run.
- Package 4 writes the run record, sets `conceptRun` and adds the planning source kind. Package 6 adds the question for the run
  approval, after the concept file is formatted, connects the workflows' completion
  and the re-approval after a material change to the observer loop, and implements the omission of a
  single finding from the report. Until then a finding blocks the whole appendix, as today.

- Packages 4 and 5 need a run approval before package 6 asks for it. Their tests use fixture receipts,
  and a real trial run needs the maintainer's own interactive `receipt-write`. Package 4 adds no
  question and does not relax the check.

## Plan review

**Result:** Approved

Deep interactive review of 2026-12-27. It found nothing critical and no point that needs a decision.
The table counts the findings before their incorporation; all of them are now part of the plan.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         3 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

- **Security, Important:** a concept-run ledger without a claim could have delivered without any
  approval. Every such ledger now counts as gated.
- **Architecture, Important:** the rules could not load while a package is planned. Only issue and
  plan-PR sources are refused now, and package 4's planning source must return `conceptRun`.
- **Error cases, Important:** a planning run may not write a blocker. It uses a blocking open point.
- **Security, Important:** the mark was not enforced. The two concept-run sites require it.
- **Security, Important:** the run record was not checked for consistency. Digest, content path and
  package number now are.
- **Architecture, Important:** an extension could not be scored after the plan review. The observer
  approval records it, and its site row is gone.
- **Testability, Important:** two tests with exact lists were missing from the affected files.
- **Error cases, Note:** a marked decision is listed once, limited in length and sanitized.
- **Scope, Note:** the unused approval history is gone.
- **Maintainability, Note:** only two eval suites have evidence to lose.
- **Maintainability, Note:** the guide's table of mapped sources is listed.

### Review history (2026-12-27, plan)

Result at that time: Approved

The internal review found no critical finding. A scoped re-check followed after the
maintainer's two decisions. The table counts the findings of both passes before their incorporation;
all of them are now part of the plan.

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         1 |    5 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- **Data protection, Important:** a count of marked local-only decisions would have signalled a
  withheld finding. The mark is refused there and nothing is counted.
- **Architecture, Important:** material changes had two conflicting rules. They are never scored past.
- **Security, Important:** run rules could have read an edited concept file. They read the fixed copy.
- **Architecture, Important:** the run-record contract named only some fields. It is now a table.
- **Error cases, Important:** marking a dependency conflicted with the effect limits. The limits come
  first and cover every unnamed package.
- **Testability, Important:** most run rules had no criterion. Each now has a named check.
- **Architecture, Important:** the new scored rows had no options. Only workable ways are listed.
- **Scope, Important:** the approval view denied a change to today's runs. It now names the mark.
- **Error cases, Note:** `verify` skips the view checks, so a broken view is `stale` as well.
- **Error cases, Note:** a malformed `conceptRun` is refused.
- **Testability, Note:** `run-check` keeps its result for ordinary runs.
- **Maintainability, Note:** shared readers are exported instead of copied.
- **Error cases, Note:** reason and history of an observer approval are limited.
- **Architecture, Important (re-check):** no helper read the fixed concept copy. `concept-read` does.
- **Error cases, Note (re-check):** a changed concept digest is `stale` only under the same run ID.
- **Error cases, Note (re-check):** a closed run no longer stops as a material change.
- **Scope, Note (re-check):** how packages 4 and 5 obtain a run approval is stated.

## Open points

- No open points.

## Build completion

**Result:** The rules for who may approve what in an unattended concept run are in force and can be
checked by helpers. A person can approve a whole concept file as a run approval, and any later byte
change makes it stale. An observer approval is valid only for one plan of one package of one open
run. No helper accepts or reports it as a person's approval. No concept run can be opened yet.

**Architecture decisions:** as planned. The run rules live in the new, conditionally loaded fragment
`src/shared/concept-run-rules.md`. The observer approval has its own helper,
`src/scripts/concept-run-approval.mjs` with its core. The person's approvals stay in
`plan-approval`. The two scored sites of a concept run are S-CRD and S-CRC.

**Clarified during the review:**

- S-CRC also takes the decision to add code with an effect outside the repository that has no site of
  its own. The mark applies in every case, as the concept states, also when the concept names the
  effect.
- A dependency that a binding constraint forbids is never an option in a concept run. Without another
  way the package is blocked with `concept-boundary`.

**Affected files beyond the plan:** one line of `src/tools/autopilot.md`. Its final report now also
counts the decisions that carry the mark `needsUserDecision`, which the other counts no longer
include.

**Validation:** The full suite ran before the review corrections: 9,749 tests, 9,730 passed, 0 failed,
19 skipped. The corrected state passed the format check, the build, the distribution suite and 3,670
targeted tests in 46 files. The complete suite did not run again on the corrected state.

- The test container allows 512 processes and 4 GB of memory. Two earlier attempts at the full suite
  reached the process limit, hung and do not count. The valid run used the three CI shards one after
  another with `--test-concurrency=4`.
- The format check needs `--threads=1` in that container.

**Eval evidence:** `pnpm eval all verify` reports no integrity error. Evidence is stale in `iterate`,
`merge-gate`, `next-steps` and `focus`, and absent in `build-context`. The plan expected the first two
and `build-context`. The files listed for `next-steps` and `focus` are not part of this change.

**For later packages:**

- Packages 4 and 6: a plan that holds an S-CRD or S-CRC decision is refused in an ordinary Autopilot
  run, as the acceptance criteria require. They must define how such a plan is taken over after its
  concept run closes.

## Review findings

**Date:** 2026-12-27
**Reviewer:** Node.js reviewer and generic product reviewer (tooling, reduced depth), each with a
re-check after the corrections and a full pass on the four changed rule fragments

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    14 |
| Open / Not implemented |     0 |

One further note needed no change and is listed above under "For later packages".
