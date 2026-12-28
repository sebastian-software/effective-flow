# Combined requirement changes and final confirmation of a concept run

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#3
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** in a concept run, several plans of one PR may change the same recorded requirement, and
the person accepts all these changes with one confirmation before the merge.

1. **Combining.** A tracked file lists the plans with requirement changes in the order they were
   applied. The merge check applies them in that order, starting at the merge target, and compares
   the result with the PR. A wrong order of plans that change the same requirement, a missing plan
   or an unlisted one is rejected.
2. **During the run.** The observer can approve plans that change requirements. That approval lets
   the run and `iterate` push to the run's PR until that PR is merged or closed, also after it was
   marked ready. It never allows a merge.
3. **Final confirmation.** One question shows all plans and the combined changes. The answer writes
   one approval per plan, bound to the PR and its exact head. Any later commit needs a new one. It
   works only on the machine that holds the run.
4. **Gitea.** The confirmation is not offered there. The report says that such a PR has no verified
   merge route and must be merged by hand.

**Non-goals:**

- No change for PRs outside a concept run: a requirement changed by two plans is still rejected.
- No observer loop: nothing writes the order file or opens a run yet (packages 4 and 6).
- No revision of a plan through `iterate` (package 7), no local merge route, no hidden mode.

**Decisions:**

- The order is a JSON file beside the archived plans, written only by a helper for the observer.
- The confirmation is a new record in the run's directory. Ordinary approvals never replace it, and
  it never counts for another PR.
- Only the squash route on GitHub accepts it, as today for requirement changes.
- `merge-gate` asks the question: before it marks a draft ready, or before the merge when a later
  commit made the confirmation of a ready PR outdated (maintainer). Before the question it may sync
  a branch that must be up to date; today a missing approval forbids that.
- Two interfaces for packages 4 and 6: input `publication` of `merge-check`, PR number in `run.json`.
- `iterate` without a PR is blocked on a branch with an order file.

**Glossary change:** Delivery order — new
**Glossary change:** Final confirmation — new

**Risks:** this changes a check that protects the base branch; package 4 changes some of the same
files; the eval evidence of `merge-gate` and `iterate` becomes outdated.

## Requirement

Work package 3 of
[Unattended concept delivery with autopilot](../../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md),
sections "Approvals" and "Technical direction". Its goal: packages that build on each other can
change the same requirement and still pass the merge check. It is done when

- two plans that add and then change one requirement pass after the confirmation on GitHub,
- a wrong order or a missing confirmation is rejected,
- PRs outside a concept run are judged as today.

[Package 2](2026-12-27-approval-kinds-and-rules-of-an-unattended-concept-run.md) left one
question to this package: how an observer approval counts for requirement deltas, and for `iterate`
after the run.

The workflow is Feature: the package adds a combining rule, a new approval record and a question.

## Outcome checkpoint

**Primary source:** work package 3 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`, the shared integration branch of all packages
of this concept (maintainer, 2026-12-27).
**Original outcome:** the three "Done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against the working tree at `1c2bae72`.

- **What blocks today.** `mergePlans` rejects an ID that two plans change (`delta-repeated-id`), its
  plan order is the order of file names, and every delta is judged directly against the merge
  target. The plan `precheck` needs no change: it reads the tip of the plan's Base branch, so a plan
  based on the integration branch already sees what earlier packages applied.
- **An explicit order file, not the plan header.** The delivery order is the sequence in which the
  observer integrated the plans with requirement deltas. It is stored in the order file,
  `<plan.dir>/archive/<concept>.delivery-order.json`. The package
  number is no order, because packages can finish in another sequence. A field in the plan would have
  to be written before that sequence is known and would change the plan after its review. Today's
  checks ignore the file: they read only `.md` below the plan directory.
- **The order file is the only trigger.** The new path runs only when the file differs between
  target and candidate. In every other case the code path of today runs unchanged.
- **A confirmation needs the run.** Anyone can write such a file by hand. The confirmation therefore
  also requires the run record of every new entry on this machine, so a file without a run can
  never pass a merge check.
- **The check folds, it does not net out.** Each plan's deltas are judged against the state its
  predecessors produced, then applied to it. The final state is compared with the candidate. The
  `Base:` hashes make a wrong order fail without a rule of its own, as far as the order matters:
  plans that change different requirements give the same result in any order.
- **A separate record for the final confirmation.** An ordinary receipt holds no PR and no head, and
  it is overwritten per plan. The new record holds one approval entry per plan and is written in one
  step, so a confirmation is never half done. It fulfills the concept's "one approval per such plan".
- **Publication and merge are separate questions.** The merge check gains an optional input that
  asks "may this be pushed to the run's PR". Only that question accepts an observer approval, and
  its result says so. A merge evaluation never sends the input. The observer approval counts here
  until the PR is merged or closed, also after it was marked ready (maintainer, 2026-12-27). The
  concept names only the draft; the merge still needs the confirmation of the exact head.
- **`merge-gate` asks for the confirmation** (maintainer, 2026-12-27), as its last step before the
  draft is marked ready. The head is final there, so one question is normally enough. A push after
  that needs a new confirmation, which it asks for on the ready PR.
- **The run record names its PR.** `run.json` gets the optional field `pullRequest`, the PR number.
  Without it, an observer approval could push to another PR of the same branch. This package defines
  and reads the field, package 4 keeps it in its record contract, package 6 writes it. A run that
  creates the draft records the number before any further push; after an interruption it first looks
  up the PR of its branch. A run that continues an existing PR records the number when it opens,
  before its first `order-append`.
- **New helper pair `concept-delivery`.** The order, the fold and the confirmation live in
  `concept-delivery.mjs` and its core, not in `concept-run-approval-core.mjs`, which package 4 is
  likely to change as well. The merge core imports the helper's core, so that core imports only the
  delta parser and the approval readers. The CLI injects the check of the prospective squash result.

### Contract of the order file

| Field                    | Content                                                 |
| ------------------------ | ------------------------------------------------------- |
| `schemaVersion`          | integer, `1`                                            |
| `concept`                | concept file name without `.md`, equal to the file name |
| `entries[].conceptRunId` | the run that integrated the plan                        |
| `entries[].package`      | work package number                                     |
| `entries[].plan`         | plan file name in the archive                           |

The keys are closed, and a plan occurs once. The run ID stands in each entry, so a restart may keep
its run ID or open a new one.

### Contract of the confirmation record

`<RUNTIME_STATE_ROOT>/.effective-flow/concept-runs/<conceptRunId>/confirmations/<PR number>.json`,
with the run ID of the last new order entry. It lists only the plans of the new entries. It holds schema version, approver `person`, repository, PR
number, target branch, head commit, hash of the order file, time, source `interactive`, and per plan
file name, package and view digest. The confirmation digest covers all of these except time.

## Affected files

| File                                                                                      | Description                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/concept-delivery-core.mjs`                                                   | new: read and append the order, fold deltas, build, write and verify the confirmation                                                                                                             |
| `src/scripts/concept-delivery.mjs`                                                        | new: JSON CLI with `order-append`, `confirmation-view` and `confirmation-write`; injects precheck and prospective check                                                                           |
| `src/scripts/requirement-deltas-merge-core.mjs`                                           | branch for a changed order file; publication evidence; confirmation evidence at the squash check                                                                                                  |
| `src/scripts/requirement-deltas-core.mjs`                                                 | optional input `publication` of `merge-check`; new failure codes in the result                                                                                                                    |
| `src/scripts/requirement-deltas-parse-core.mjs`                                           | codes and repairs of the order and confirmation failures                                                                                                                                          |
| `src/scripts/requirement-deltas-forge-squash-core.mjs`                                    | expected states from the fold; same order file at head and result; exports a read-only check of the prospective result for `confirmation-view`, so no second builder of that commit exists        |
| `src/scripts/plan-approval-core.mjs`                                                      | the squash forge check (PR identity, trust, withdrawal) can take a confirmation entry instead of the stored receipt                                                                               |
| `src/scripts/concept-run-approval-core.mjs`                                               | observer approval of plans with deltas after a passed precheck; `verify` gate `publication`; a run reader that also returns closed runs                                                           |
| `src/scripts/concept-run-approval.mjs`                                                    | injects the delta precheck, as `plan-approval.mjs` does                                                                                                                                           |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `test/execution-profile-contract.test.mjs` | the two new scripts in their exact lists                                                                                                                                                          |
| `src/shared/requirement-deltas.md`                                                        | "Archival" and "Sync gate": digest of the observer approval; pointer to the new fragment in "Merge-time check" and "Publication recheck"; "Qualified forge squash": the exception for a base sync |
| `src/shared/concept-delivery.md`                                                          | new, lazy: order file, combining, publication evidence, confirmation, Gitea notice                                                                                                                |
| `src/shared/concept-run-rules.md`                                                         | plans with deltas are no longer refused; the `publication` gate                                                                                                                                   |
| `src/shared/plan-approval.md`                                                             | one sentence: a final confirmation is no receipt of a single plan                                                                                                                                 |
| `src/tools/merge-gate.md`                                                                 | row and state digest of the new question; the writing step of the caller; the sentence that condition 13 has no relayed answer                                                                    |
| `src/shared/merge-gate-delegated-run.md`, `src/shared/merge-gate-draft-ready.md`          | when the question is posed; reading of a missing confirmation in Phase 2 and in the order of the Phase-4 stops; stopping answer; report item                                                      |
| `src/tools/iterate.md`                                                                    | the publication recheck passes `publication` with the PR number                                                                                                                                   |
| `docs/adr/merging-requirement-deltas-in-the-delivery-branch.md`                           | amendment: combining, publication evidence, confirmation, base sync before it, Gitea                                                                                                              |
| `docs/adr/human-intent-approval.md`                                                       | amendment: the final confirmation as a person's approval of several plans at one head                                                                                                             |
| `docs/system/glossary.md`                                                                 | two terms, see below                                                                                                                                                                              |
| `docs/developer-guide/build-system.md`                                                    | new helper, changed inputs, table of mapped sources                                                                                                                                               |
| `docs/user-guide/tools-deliver.md`                                                        | the new `merge-gate` question and the Gitea notice                                                                                                                                                |
| `scripts/workflow-contract-tests.mjs`, `test/workflow-contract-tests.test.mjs`            | mapping of the new scripts and the new fragment                                                                                                                                                   |
| `test/concept-delivery-core.test.mjs`                                                     | new: order, fold, confirmation                                                                                                                                                                    |
| `test/requirement-deltas-core.test.mjs`, `test/requirement-deltas.test.mjs`               | combined plans in the merge check, publication input, unchanged ordinary PRs                                                                                                                      |
| `test/requirement-deltas-forge-squash-gitea.test.mjs`, `test/plan-approval-core.test.mjs` | squash evidence from a confirmation, Gitea block                                                                                                                                                  |
| `test/concept-run-approval-core.test.mjs`, `test/concept-run-rules-contract.test.mjs`     | the lifted refusal and the new gate; person-only consumers                                                                                                                                        |
| `test/workflow-contracts.test.mjs`, `test/merge-gate-handoff.test.mjs`                    | the closed list of questions and the pinned sentences of condition 13                                                                                                                             |

## Implementation details

### Approach

1. **Order file.**
   - `order-append` takes role, runtime root, checkout, plan directory, run ID, package, the archived
     plan and the integration commit that holds it. Any role but `observer` is refused before
     anything is read.
   - It requires an open run, an observer approval that verifies at the `pre-delivery` gate for that
     commit, and an archived plan with requirement deltas. The `entry` gate cannot serve, because
     archiving changes the file.
   - It creates the file or adds the entry at the end. When the last entry already is this one, it
     returns `unchanged`, so an interrupted run can repeat the step. Every other repeated plan is
     refused. The write refuses a file that changed since it was read, and symbolic links.
   - The sequence on the integration branch is: integrate the package, `order-append`, commit the
     order file, publication check, push. This package ships the operation; package 6 calls it.
2. **Combining in the merge check.** When exactly one order file differs between target and
   candidate:
   - The entries at the target must be an unchanged beginning of the list. The rest are the new
     entries. More than one changed file, a deleted or a malformed one is `delta-order-invalid`.
   - The new entries and the plans with deltas that `mergePlans` finds must be the same set, else
     `delta-order-incomplete`. Each plan's Concept package header must name the concept and package
     of its entry, else `delta-order-invalid`.
   - All other plan checks stay (archived, parsed, valid view, no collision, no dropped section).
     Only the rejection of an ID repeated across plans is replaced by the fold.
   - **Fold:** start with the spec index of the target. For each plan, run the strict preconditions
     of today against the current state, then apply its deltas: `add`, `modify` and `rename` set
     hash, name and file; `remove` takes the ID out and records it as retired in the file it lived
     in. The file of an added requirement follows from `system.dir` and its `Capability:`. A failure
     names plan and position, and the repair tells the reader to check the order first.
   - **Compare:** the candidate must equal the final state, live requirements by hash and file,
     retired ones by the list of files. A difference at a
     touched ID is `delta-verify-diverged`, at any other ID `delta-uncovered-change` or
     `delta-retirement-change`, as today.
   - The result keeps `plans` also when order, fold or confirmation fails, because the Gitea block
     depends on it. It adds `deliveryOrder` with concept, plans in order and, per touched ID: name, file
     and hash before and after, the ordered operations with their plan, and the net effect `added`,
     `changed`, `retired` or `unchanged`. The question shows name, net effect and operations.
3. **Publication evidence.**
   - `merge-check` takes an optional `publication`, `{}` or `{"pullRequest": <number>}`, only with
     `route: forge`. Without a changed order file it is ignored, so `iterate` can always send it.
   - With a PR number the helper itself reads the PR: it must be open, from the same repository and
     target the checked base. The freshly read tip of its target branch must equal `base`, and its
     current head must be an ancestor of `candidate`. A failed read blocks. A PR already
     marked ready is accepted, so later fixes and a base sync still work; a merged or closed one is not.
   - The number must also equal `pullRequest` in the record of the last new entry's run, and no other
     new entry's run may record another one. A missing or different number is refused.
   - `{}` is for the observer's push before the PR exists. It is accepted only while the run of
     the last new entry is open and no new entry's run records a PR.
   - The PR is read with the provider-neutral `pr-read`, on GitHub and on Gitea. The receipt check
     of the squash route accepts only GitHub and is not reused here.
   - Every plan then needs an observer approval. `verify` gets the gate `publication` for this: it
     also accepts a closed run, reads the archived plan from the candidate and compares run, package,
     plan, repository and view digest. It ignores a changed concept digest, because the concept
     leaves finished packages as they are after a restart with a new concept.
   - The result carries `authority: "publication"`. Condition 13 and the squash check never accept a
     result with it.
4. **Observer approval of plans with deltas.** `approve` replaces the refusal
   `requirement-deltas-unsupported` with the delta precheck against the plan's Base branch. A failed
   precheck refuses the approval with its code and repair. `requirement-deltas apply` and the sync
   gate use `observerApproval.digest`, which `run-check` already returns, where a concept run has no
   `intentApproval`.
5. **Final confirmation.**
   - `confirmation-view` takes the PR number, head, target branch and plan directory. It runs the
     combined check for the prospective squash result without approval evidence and returns the
     plans in order with title, package, delta lines and observer state, the combined change per
     requirement (`deliveryOrder`), whether a run is still open, and the confirmation digest. All text is quoted data.
   - It returns `offer: blocked` with a reason when the check fails, the run of a new entry has no matching
     record on this machine (`concept-run-unproven`), or no route would accept the confirmation
     (`no-verified-merge-route`): another host than `github.com`, another merge method than squash,
     or hidden mode.
   - `confirmation-write` takes the same input plus run state, invocation and the confirmed digest.
     Like `receipt-write` it refuses every call that is not interactive and top-level, and it
     computes the view again before the write.
   - At the squash check a changed order file makes the confirmation the only accepted evidence. It
     must match repository, PR, head, target, order hash and every plan digest, else
     `delivery-confirmation-missing` or `delivery-confirmation-stale`. The checks of PR identity,
     author trust and withdrawal comments stay as they are for a receipt. Identity, trust and complete
     commit evidence are judged before a missing or stale confirmation is reported, and
     `confirmation-view` blocks its offer with their code. So nobody confirms a PR that cannot merge.
   - Every other merge route with a changed order file fails with `delta-order-route-unsupported`.
   - After the merge, the existing verification runs the same fold on parent and result, and requires
     the order file of the result to be the one at the approved head.
6. **The question in `merge-gate`.** New question `delivery-confirmation` with `Confirm` and `Stop`.
   - It is posed when the confirmation is the only gap of condition 13 and every other condition
     holds. For a draft, the conditions that "Draft ready for review" excludes do not count, and the
     question comes before `ready-for-review`, so no push follows it in the normal case.
   - For a PR that is already ready, every other condition must hold. After the confirmation the run
     continues to the merge, without a second ready step. This rule stands in the new fragment,
     because `merge-gate-draft-ready.md` is loaded only for drafts.
   - Condition 13 normally stops before the other Phase-4 returns. A missing or stale confirmation as
     its only failure does not: open threads, verdicts and pending checks go back to their phase
     first, because their fixes create a new head. Every other failure keeps its order.
   - In Phase 2, a confirmation as the only failure of the squash precheck counts as a proven clean
     integration for the decisions on repair and loop exit, never for ready or merge. Where the forge
     requires an up-to-date branch, the base sync comes first and the question follows on the new
     head. "Qualified forge squash" forbids that sync today for affected PRs with a missing approval.
     It gets one exception: with a changed order file and the confirmation as the only failure, the
     existing trigger may sync once, and the new head needs its own check and confirmation.
   - A relayed run returns `BLOCKED-USER delivery-confirmation`. The caller, a top-level interactive
     session, shows the view, asks, runs `confirmation-write` and dispatches again. The fresh check
     reads the record; the answer itself authorizes nothing and never meets condition 13.
   - An inline top-level run asks and writes itself. When the write fails, the caller reports the
     code. With a changed digest it shows the new view and asks again before it dispatches; otherwise
     it dispatches with `Relayed answer: none`, so the run ends with the real cause.
   - The state digest uses the confirmation digest, so a new head is a new question. A
     non-interactive run and `report` mode only name the missing confirmation.
7. **Gitea notice.** The fragment holds one sentence for it: approved requirement changes have no
   verified merge route on Gitea, so the merge is done by hand and stays unverified. `merge-gate`
   reports it, and packages 4 (start check) and 6 (draft PR text) reuse it.
8. **ADR amendments** in the dated style of the existing ones, each naming the sentences it narrows.
   The one on publication evidence says that it goes further than the concept's "for `iterate` on its
   draft".
9. **Tests, documentation, mapping,** then the build and the context-budget report. `merge-gate.md`
   gains only the table row, the digest entry and a pointer; the rest is lazy.

### Glossary terms

- **Delivery order** (Delivery terms): the tracked sequence in which the plans of a concept run that
  change requirements were integrated. Avoid: package number, plan order.
- **Final confirmation** (Workflow terms): a person's one approval of all plans with requirement
  changes in a concept run's PR, bound to its exact head. Avoid: observer approval, receipt.

### Edge cases

- **Add, then remove in one PR:** passes when the ID is only in the retired list. An `add` of a
  retired ID stays rejected.
- **Change and change back:** the final state equals the target; the plans still count as affected.
- **Target changes the same requirement meanwhile:** the first plan that touches it fails as
  `delta-base-stale`, as today.
- **Unrelated target advance:** the confirmation stays valid, because it binds the target's name and
  not its commit.
- **The concept was delivered before and gets a second PR:** only the entries after the unchanged
  beginning are judged.
- **Swapped plans that change different requirements:** pass, because the result is the same.
- **Only one plan with deltas in the run:** the same path with a list of one.
- **Local-only `iterate` on the integration branch:** blocked with `delta-order-route-unsupported`.
  The repair names PR mode, because the concept lets the observer approval count only for the PR.
- **Requirement plan added by hand to the PR:** `delta-order-incomplete`.
- **Run directory deleted before the merge:** the confirmation is gone and the PR cannot be
  confirmed. Package 6 must keep the directory while the PR is open.
- **PR with a plan marker of one plan:** refused, as today for a foreign marker. Package 6 creates
  the draft without one.

### Overlap with work package 4

Package 4 (run record, claims, package planning) is planned at the same time. Both depend only on
package 2. This comparison follows its published plan, "Run record and unattended package planning of
a concept run" (pull request #1115, 2026-12-27).

| File or contract                                                                          | Package 3                                                                                                    | Package 4                                                                                          | Conflict |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------- | -------- |
| `src/scripts/concept-run-approval-core.mjs`                                               | deltas in `approve`, gate `publication`, reader for closed runs                                              | exports the run reader, record validation and plan checks                                          | real     |
| `src/shared/concept-run-rules.md`                                                         | section "Observer approval"                                                                                  | pointer to the concept check, dispatch line                                                        | small    |
| `test/concept-run-rules-contract.test.mjs`                                                | new cases; `concept-delivery` in the exact set of importers                                                  | its own importer in the same set                                                                   | small    |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `test/execution-profile-contract.test.mjs` | two scripts                                                                                                  | two scripts                                                                                        | textual  |
| `scripts/workflow-contract-tests.mjs` and its test                                        | mapping of new sources                                                                                       | mapping of new sources                                                                             | textual  |
| `docs/system/glossary.md`, `docs/developer-guide/build-system.md`                         | two terms, helper text                                                                                       | three terms, helper text                                                                           | textual  |
| Run record `run.json`                                                                     | reads the fields of package 2, also after closing; defines the optional `pullRequest` and when it is written | writes it and keeps package 2's fields when a run closes; its plan does not name `pullRequest` yet | contract |
| Run directory                                                                             | adds `confirmations/`, needed until the merge                                                                | adds `dispatches/`; closing deletes nothing                                                        | contract |
| Observer approval                                                                         | accepts plans with deltas after a passed precheck                                                            | records plans with deltas; the approval stays package 2's                                          | contract |
| Base branch header of a package plan                                                      | the precheck reads the integration branch through it                                                         | always writes the integration branch                                                               | contract |
| Gitea sentence                                                                            | defines it                                                                                                   | shows it in the start check                                                                        | contract |

`src/scripts/autopilot-core.mjs` changes only in package 4. The delta cores, `plan-approval-core.mjs`,
`merge-gate` and `iterate` change only in package 3.

**Recommended order:** implement package 3 first, then package 4; the plan of package 4 recommends the
same. Package 3 settles how closed runs, the PR field and plans with deltas are read, and package 4
exports and builds on exactly these readers. The other order also works, but then package 3 changes a
reader below its new consumer. They should not be implemented at the same time. Whichever comes
second must make sure that closing a run keeps `pullRequest`.

## Acceptance criteria

- [x] In a fixture PR two plans of one concept add and then change one requirement. With order file
      and confirmation the squash check on GitHub passes, and so does the check after the merge.
- [x] The same PR is rejected with the two entries swapped, a missing entry, an extra entry, a malformed or
      second order file, and a changed beginning of the list. Each case has a test with its code. Two
      swapped plans that change different requirements pass.
- [x] Without a confirmation, with one for another head, PR, target, order or plan digest, or with
      only ordinary receipts or observer approvals, the squash check is rejected.
- [x] Without a changed order file, all existing tests of the merge check, the squash route and the
      approvals pass without a changed expectation, and a new test shows that two plans changing one
      requirement are still rejected with `delta-repeated-id`.
- [x] Add then remove, change and change back, and rename then change each have a passing test. A
      retirement recorded in the wrong spec file is rejected.
- [x] A hand-written order file without a run record on this machine gets no confirmation offer. The
      same holds for a PR of an untrusted author, with the code of that check.
- [x] `confirmation-write` refuses every call that is not interactive and top-level, and a digest
      that is no longer current. A refused or failed write leaves no partial record.
- [x] With observer approvals, `merge-check` passes with `publication` and fails without it. Its
      result carries `authority: "publication"`, and a contract test shows that condition 13 does
      not accept it.
- [x] `publication` with a PR number passes only for an open PR of the same repository and target,
      whatever the run's state, whose head the candidate contains and whose target tip is the checked
      base. Tests cover another open PR with the same target, a moved target, and a PR marked ready, which passes. Without a number it passes only while the run of
      the last new entry is open and no run of a new entry records a PR.
- [x] A new run that continues the PR of a closed run can publish with that PR's number. A new run
      after one that closed without a PR can publish with `{}`.
- [x] A second PR of the same concept gets its offer and passes after the first one was merged and
      the run directory of the first was deleted.
- [x] `publication` is refused for a second PR of the same branch, for a run without a recorded PR
      number, and for `{}` after the run's PR was closed. Passing and failing cases exist for GitHub
      and Gitea.
- [x] Repeating `order-append` for the last entry returns `unchanged`, and it accepts a plan that
      was archived after its approval.
- [x] The observer can approve a plan with deltas whose precheck passes, and is refused with the
      precheck's code otherwise.
- [x] After a confirmation and the ready step, a further push passes with `publication` and makes the
      confirmation `delivery-confirmation-stale`. `merge-gate` then asks again without a second ready
      step.
- [x] `merge-gate` poses `delivery-confirmation` only when it is the last gap, for a draft before
      `ready-for-review`, and not in a non-interactive or `report` run. A new head asks again.
      Contract tests cover a missing confirmation beside an open thread, which goes back without a
      question, and beside a branch the forge requires to be up to date, which is synced first. They
      also cover a failed write and the inline run.
- [x] On Gitea, with another merge method than squash and in hidden mode no confirmation is offered.
      On Gitea the block stays `affected-deltas-unqualified-provider` and the report carries the
      notice.
- [x] Both ADRs carry their amendments, and the new fragment is the only full statement of the rules.
- [x] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During work: the new and changed test files, and `pnpm test:workflow-contracts` for the changed
  Markdown sources, through the project runner of this machine.
- At the candidate: the four commands of the last acceptance criterion in that order.
- `pnpm eval all verify` to list the evidence this change outdates. Recording new evidence is a
  separate decision and not part of this plan.
- The confirmation on a real GitHub PR is part of package 9, because no run exists before package 6.

## Assumptions and open points

- The concept's decisions of 2026-12-27 hold; this plan reopens none of them.
- The guards are cooperative, as `docs/adr/human-intent-approval.md` states for receipts: a process
  that calls the helpers directly can state any input.
- A concept PR with requirement changes cannot be merged through the local route of `deliver`.
- Package 6 calls `order-append` when it integrates a package, creates the draft without a plan
  marker, records its number in `run.json` at the times named under Architecture decisions, keeps the run directory while the PR is open, and names the confirmation in its final
  message.
- Package 7 decides how a revised plan keeps its place in the order and gets a new approval.

## Plan review

**Result:** Approved

Internal review of 2026-12-27 after a gap analysis. Nothing critical was found. The table counts the
findings of all passes before their incorporation; all of them are now part of the plan. The
maintainer then decided two points: where the confirmation is asked, and how long the observer
approval allows a push. The second one changed a security boundary, so the whole plan was judged once
more. A deep review followed and found five more points. All are included below; none is left for a
decision.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         2 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         6 |    4 |
| Testability     |        0 |         0 |    3 |
| Scope           |        0 |         1 |    2 |
| Maintainability |        0 |         0 |    4 |

### Findings

- **Error cases, Important:** a missing confirmation would have stopped `merge-gate` before open
  threads were handled. It now waits until it is the last gap.
- **Error cases, Important:** a branch that is behind could have stopped before the question. Phase 2
  now reads a missing confirmation as a proven clean integration.
- **Architecture, Important:** an existing rule forbids the base sync this needs. It gets one named
  exception.
- **Architecture, Important:** the new core would have caused an import cycle. The CLI injects the
  check of the prospective result.
- **Error cases, Important:** `order-append` had no usable approval gate after archiving. It uses
  `pre-delivery` at the integration commit.
- **Error cases, Important:** an interrupted run could not repeat `order-append`. The last entry now
  returns `unchanged`.
- **Architecture, Important:** a confirmation could have been offered where no route accepts it. The
  offer is blocked there.
- **Security, Important:** publication evidence was not bound to the PR being pushed. Target tip and
  head are now checked.
- **Security, Important:** an observer approval could have pushed to a second PR, or after the run's
  PR was closed. The run record now names its PR.
- **Error cases, Important:** a PR that is already ready had no clear way to a new confirmation. The
  question now covers it.
- **Error cases, Important:** a restart with a new run ID could not push. The plan now says when a run
  records its PR, and the check looks at the last new run.
- **Architecture, Important:** the confirmation needed run records of PRs already merged. It now needs
  only those of the new entries.
- **Scope, Important:** the approval view left out the base sync, the bound machine, the blocked
  local `iterate` and two interfaces. They are named now.
- **Error cases, Note:** checks of the PR's author and identity come before the question.
- **Testability, Note:** the fields of the combined change are defined.
- **Security, Note:** a given PR number is checked in every state of the run.
- **Error cases, Note:** the Gitea block keeps its own code.
- **Error cases, Note:** retired requirements are compared by file as well.
- **Error cases, Note:** a failed write and the inline run are defined.
- **Scope, Note:** local-only `iterate` stays blocked and says why.
- **Scope, Note:** the approval view now states the full reach of the observer approval.
- **Testability, Note:** publication evidence has tests for Gitea.
- **Testability, Note:** the promise about a wrong order is limited to plans that change the same
  requirement.
- **Maintainability, Note:** a file that needs no change left the list.
- **Maintainability, Note:** the sentence that condition 13 has no relayed answer is named.
- **Maintainability, Note:** the overlap table names two more shared test files.
- **Maintainability, Note:** both glossary terms have a definition.

## Open points

- No open points.

## Build completion

**Result:** Several plans of one concept run may change the same requirement in one PR. The merge
check combines them in the recorded delivery order, and only a stored final confirmation of the exact
head lets such a PR merge, on GitHub with squash. Nothing writes an order file or opens a run yet, so
no live PR uses this before packages 4 and 6.

**Architecture decisions:** as planned. The rules live in the lazy fragment
`src/shared/concept-delivery.md`, the logic in `src/scripts/concept-delivery-core.mjs`.

**Clarified during the build:**

- A refused push has its own code, `delta-publication-refused`, with the reason as its blocker.
- `order-append` accepts only a commit from the history of its checkout.
- The question also shows every comment that withdraws the approval of a listed plan. When a
  withdrawal arrives while the question is open, `confirmation-write` refuses and the question is
  asked again. The input `confirmedWithdrawals` carries what the person was shown.
- A withdrawn confirmation is not asked again at the same head. After a new commit the question
  returns and shows the withdrawal.
- When the branch falls behind after a valid confirmation and the forge requires an up-to-date
  branch, the run stops and names the remedy: merge the base, run the gate again, confirm the new
  head. A second automatic sync would need its own decision.
- The Gitea sentence stands in `src/shared/requirement-deltas.md`, "Qualified forge squash", because
  ordinary Gitea PRs need it too. Packages 4 and 6 reuse it from there.

**Affected files beyond the plan:** `test/unattended-planning-contract.test.mjs`, whose fixed
inventory lists every line that mentions a confirmation. `test/requirement-deltas-core.test.mjs`,
`test/requirement-deltas.test.mjs`, `test/requirement-deltas-forge-squash-gitea.test.mjs` and
`test/merge-gate-handoff.test.mjs` needed no change; their cases are in
`test/concept-delivery-core.test.mjs`.

**Validation:** The full suite ran before the review corrections as the three CI shards with
`--test-concurrency=4`: 9,792 tests, 9,773 passed, 0 failed, 19 skipped. The corrected state passed the
format check, the build, the distribution suite, 3,308 mapped contract tests (7 skipped) and 2,530
tests in 45 files (18 skipped); the two selections overlap. The complete suite did not run again on
the corrected state. In the test container the format check needs `--threads=4`.

**Eval evidence:** `pnpm eval all verify` reports no integrity error. Evidence is stale in
`merge-gate`, `iterate`, `next-steps` and `focus`, and absent in `build-context` and for three
`merge-gate` scenarios. It was not compared with the base.

**For later packages:**

- Package 4 must keep `pullRequest` in the run record when it closes a run.
- Package 6 starts a further run after a merge on a fresh branch at the target. A reused branch is
  refused until its next plan with requirement changes is integrated.

## Review findings

**Date:** 2026-12-28
**Reviewer:** Node.js reviewer, separate passes for the runtime code and the rule text, a full pass on
the corrected files and a last check of the final correction

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    20 |
| Open / Not implemented |     0 |

Two optional suggestions were closed without a change: splitting the new core file, which the plan
names as one pair, and one further test for an author without a stated account class.
