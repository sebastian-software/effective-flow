# Decision report and revision of single decisions in a concept run

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#7
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** The draft PR of a concept run shows every scored decision under an ID. The user changes a single
decision by naming its ID in `iterate`, which adds commits to the same PR.

1. **IDs.** A decision is named `<package>-D<n>`, for example `3-D5`. The ID stands in the report and in the
   package's archived plan.
2. **Every decision is recorded in the plan.** Today only planning decisions are. Decisions taken during the
   implementation are added to the plan before the package's commit. Decisions about the run's own bookkeeping get no
   ID, and a text that may not be published is replaced by a note.
3. **Report.** Points marked "needs your decision" come first. Each package then lists all its decisions with
   choice, score and strongest alternative, and the later packages that name the decision.
4. **Long reports.** Clear decisions shrink first, to ID, choice and score. Marked points, blockers and
   extensions stay complete as long as they fit. Every ID stays in every case.
5. **Changing a decision.** `iterate <PR> "3-D5: use <option>"` looks the ID up in the archived plans of the PR,
   shows what the change affects, implements it after your approval and records the change under the decision.
   A block above the report lists the changed decisions. Without a person, a decision is never changed.
6. **Decisions that affect a recorded requirement.** `iterate` writes a short follow-up plan with the changed
   requirement, for one such decision per call. You approve it yourself, in an interactive session on the machine of
   the run, before any code is written. The follow-up plan joins the delivery order of the PR, and your approval permits its push.
7. **Not finished packages.** Their decisions are visible but not changed through `iterate`. The way there is a
   changed concept and a new start.
8. **New stops for every `iterate` call on such a PR.** It stops before any change when the local branch holds
   commits that are not on the PR and not its own, or when the PR has a delivery order and this machine does not
   hold the run. It also commits no change of a requirement text without an approved plan.
9. **Later packages** of the run get the changed decisions as input; they take precedence over older plans and notes.

**Non-goals:** parallel packages; decisions of ordinary `autopilot` runs; changing decisions unattended; reworking later packages without being asked; a new kind of approval at the merge.

**Before the implementation:** run A of package 6 should have passed on Claude and on Codex. The first step checks
this and reads the corrections of package 6, because report and run record may still change through them.

Glossary change: Decision ID — new

**Risks:** the push check accepts a person's approval for follow-up plans; a changed decision can affect later
packages in ways no note names; the change outdates recorded eval evidence of `iterate`.

## Requirement

Work package 7 of [Unattended concept delivery with
autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md), section "Report and later
changes". Its goal: the user can follow every decision and change single ones on the draft PR. It is done when

- every scored decision of a run is found by its ID in the PR and in the archived plan,
- a named decision is changed by new commits,
- a report over the length limit keeps all marked points.

Package 6 ([plan](archive/2026-12-28-sequential-unattended-concept-run-on-t3-code.md)) delivered a basic report
and hands over four things: decision IDs across packages, every decision in the report, the rule for long texts
and `iterate` by ID.

The workflow is Feature: the report gets new content and `iterate` a new kind of instruction.

## Outcome checkpoint

**Primary source:** work package 7 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the three "done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against `e9fc7e7b`, the integration branch with packages 1 to 6 merged.

- **The archived plan is the source for a delivered decision, not the run record.** It is tracked, travels with
  the PR and can be read on every machine. The private ledger of a package thread stays the source only while its
  package is not delivered. Once the PR has a delivery order, every push by `iterate` needs the run record on this
  machine, as today; the plan only moves that check before the first change.
- **The ID follows the order of recording.** `n` counts the visible decisions of a package: first those of the
  plan's machine block, then those of the implementation. The implementing thread already copies the plan's
  decisions into its ledger first (`src/tools/autopilot.md`, Phase 3, "Decisions from the plan"), so an ID keeps
  its meaning from the open plan to the delivered package. The rejected alternative, one counter for the whole
  run, needs a shared writer that package threads do not have.
- **An ID is binding once its package is done.** A package that is planned again counts from 1 again. That is
  harmless, because `iterate` accepts only decisions of delivered packages, and a delivered package is never
  repeated.
- **The full record is a subsection of the plan's completion section.** `planCompletionMismatch` accepts only a
  remainder that begins with `## Build completion`; a new top-level section would need more changes. The planning
  machine block stays as it is.
- **One helper writes and reads the record.** A strict line form serves people and helper alike. A second copy as
  JSON would let the two drift apart.
- **Changed decisions get a block of their own in the PR body.** `report-apply` treats every edit between the
  report markers as foreign and then never updates the report again, while text outside is kept. A separate block
  needs neither the observer nor its record. It is needed because the report of a closed run is never written again.
- **A changed requirement gets a follow-up plan.** Its delta starts from the requirement as the branch holds it, so
  the existing precheck, the plan approval, `requirement-deltas apply` and the documentation check work unchanged,
  and later plans keep their `Base:` hashes. The rejected alternative, rewriting the delta of the delivered plan,
  fails at each of these four places, because they compare with a branch that already holds that delta. It would
  also rewrite what the observer approved.
- **The person's receipt is the evidence for a follow-up plan.** The observer cannot approve after its run is
  closed, and the change is not its work. The entry in the delivery order names the changed decision; that only
  selects the rule and proves nothing. Package plans still need the observer's approval. The final confirmation at
  the merge is still required and shows the person's approval for such an entry.
- **Withdrawals need a read of their own at the push.** The read of the final confirmation requires that the PR's
  head equals the checked commit and serves only GitHub, and `plan-approval verify` refuses a PR that carries no plan
  marker. Neither fits a commit that is not pushed yet.
- **One commit holds the whole change.** The entry in the delivery order names no commit, so code, delta, archived
  plan, `change` entry and order entry can go together. No half-finished state has to be repaired.
- **No capability requirement changes.** No capability spec describes concept runs, their report or `iterate`. The
  plan therefore has no requirement deltas.

## Affected files

| File                                                                                                                                                                                                                                                                     | Description                                                                                                         |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/concept-decisions-core.mjs`, `concept-decisions.mjs` (new)                                                                                                                                                                                                  | IDs, the record in the plan, lookup by ID, change entry, block for the PR body                                      |
| `src/scripts/autopilot-core.mjs`, `autopilot.mjs`                                                                                                                                                                                                                        | Strongest alternative and options for every decision of a concept run; result refused while the record is missing   |
| `src/scripts/concept-integration-core.mjs`                                                                                                                                                                                                                               | Report content, sources, shortening; push evidence with a person's approval                                         |
| `src/scripts/concept-delivery-core.mjs`, `concept-delivery.mjs`                                                                                                                                                                                                          | Person's receipt as publication evidence for a follow-up plan; its entry in the delivery order                      |
| `src/scripts/plan-approval-core.mjs`, `plan-approval.mjs`, `src/scripts/concept-run-approval-core.mjs`                                                                                                                                                                   | Withdrawals of a plan on a PR whose head is older than the candidate; person's approval in the final confirmation   |
| `src/scripts/concept-run-core.mjs`                                                                                                                                                                                                                                       | Changed decisions in the context of a package                                                                       |
| `src/tools/iterate.md`                                                                                                                                                                                                                                                   | Pointers to the new fragment and to `plan-archival`; `contextBudget`                                                |
| `src/shared/iterate-concept-decisions.md` (new)                                                                                                                                                                                                                          | Change of a decision by ID, with and without a requirement                                                          |
| `src/shared/{concept-run-rules,autopilot-concept-package,unattended-planning-package,scored-decisions,build-delegated-run}.md`, `src/tools/{fix,refactor,docs}.md`                                                                                                       | Call point of the record per workflow; notes and plans name the decision IDs they build on                          |
| `src/shared/{plan-approval,plan-archival,caller-owned-commit}.md`                                                                                                                                                                                                        | `iterate` as place of the approval offer and as owner of a plan file; an unpublished plan handed over by the caller |
| `src/shared/{autopilot-concept-integration,autopilot-concept-run,autopilot-concept-end,concept-delivery,requirement-deltas}.md`                                                                                                                                          | PR body with two blocks, final message, new evidence case                                                           |
| `build.mjs`, `scripts/{distribution-smoke,workflow-contract-tests}.mjs`                                                                                                                                                                                                  | Shipped scripts and mapped tests                                                                                    |
| `test/concept-decisions-core.test.mjs`, `test/iterate-concept-decisions-contract.test.mjs` (new)                                                                                                                                                                         | New suites                                                                                                          |
| `test/{autopilot-core,concept-integration-core,concept-delivery-core,concept-run-end-to-end,concept-run-observer-contract,concept-run-rules-contract,concept-run-approval-core,concept-run-core,plan-approval-core,workflow-contracts,workflow-contract-tests}.test.mjs` | Extended suites                                                                                                     |
| `docs/adr/{concept-run-record,human-intent-approval,merging-requirement-deltas-in-the-delivery-branch}.md`                                                                                                                                                               | Archived plan as source of decisions; person's approval of a follow-up plan                                         |
| `docs/system/glossary.md`                                                                                                                                                                                                                                                | Decision ID, Integration branch, Delivery order                                                                     |
| `docs/user-guide/{tools-automation,tools-implement,troubleshooting}.md`, `docs/developer-guide/build-system.md`                                                                                                                                                          | Reading the report, changing a decision, helper and tests                                                           |

## Implementation details

### Approach

Each step ends with its targeted tests green.

1. **Check the ground.** Read the runs A to E in
   [`t3-unattended-run-acceptance.md`](../developer-guide/t3-unattended-run-acceptance.md) and every correction of
   package 6 merged since `e9fc7e7b`.
   - Run A has not passed on both providers: stop before any change and tell the user. They may decide to go on;
     the completion report then says so.
   - A correction changed the report, the run record, the package ledger or the publication check: adapt the
     affected steps and name the deviation. When a decision of this plan's approval view no longer fits, stop
     and have the plan revised.
2. **Keep what the report needs** (`autopilot-core.mjs`). A decision of a concept run keeps all option labels with
   their scores and always its strongest alternative; today a clear decision loses both. The appendix of an
   ordinary run stays byte for byte the same. Old ledgers without the fields still read.
3. **Build the decision helper** (`concept-decisions-core.mjs`). It takes one JSON object like the other helpers.
   - `record`: writes the record of an open package ledger into the plan in the delivery checkout. Per decision:
     ID, stage, question, choice, score, reason, every other option with its score, the mark with its reason. A
     repeated call replaces the record and changes nothing else in the file. A missing `## Build completion` section
     is created. The line form survives the project's formatter, which a round-trip test proves. Without decisions the record says so.
   - Each text passes the content scan on its own. A text with a finding is replaced by a fixed note, and the ID
     stays. Otherwise the later scan of the archived plan would block a finished package.
   - Decisions about a local-only finding are neither recorded nor counted, and no gap hints at them.
   - Decisions about the run's own bookkeeping (sites S-INC and S-PRC) get no ID. They can fall after the commit and
     say nothing about the product. The report gives only their number.
   - `find`: takes the PR's base and head and an ID, and returns the plan path, the decision and its current
     choice. It reads only archived plans that the PR adds or changes and whose Concept package header names one
     concept and the package. Results other than a hit: unknown ID, package not delivered, plan without a record,
     several plans with a record for that package. Follow-up plans hold no record and are skipped.
   - `change`: adds under the decision a line with date, old choice, new choice and reason. The original entry
     stays. A later change adds another line, and the last one counts. The texts of the user pass the content scan
     first; a finding ends the item before any code is written.
   - `changes-render`, `changes-apply`: build the block for the PR body from all archived plans of the PR and put it
     above the report. Its markers must not contain `effective-flow-concept-report:`, because `report-apply` counts
     every such line. Text between the report markers is never touched.
4. **Write the record in the package thread.** In a concept run, `build`, `fix`, `refactor` and `docs` call `record`
   after their last scored product decision and before the formatter, the digest checks and the archive move, each
   at a call point named in its own source; `concept-run-rules` states the rule once. `package-result-record`
   refuses a result whose archived plan at the reported head does not hold exactly the decisions with an ID from
   the ledger. `record` also accepts the archived plan, so a decision scored later, for example an unexpected
   consent question, is added with one more commit before the check that precedes delivery. The thread's plan and
   notes name the IDs of earlier decisions they build on;
   `unattended-planning-package` and `autopilot-concept-package` ask for it.
5. **Extend the report** (`concept-integration-core.mjs`).
   - **Sources:** for a `done` package the archived plan at the pushed head, so changes by `iterate` are included;
     for an implementation that is not integrated, its ledger; for an open plan, the plan's machine block. The
     last one closes a gap: a marked decision of a planned but unfinished package is missing in the report today.
     A package delivered before this change has no record and is shown from its ledger. The same holds for a record
     that cannot be read, with a visible notice that later changes may be missing.
   - **Order:** all marked points first, each with ID, question, choice, score, strongest alternative and the
     reason of the mark. Then per package the plan summary, state, commits, observer approval, every further
     decision with ID, choice, score and strongest alternative, extensions, deviations, notes and blocker.
   - **Used by:** a decision names the later packages whose plan or notes contain its ID. The report says that
     this list shows only what the notes name.
   - A changed decision shows the new choice, that a person changed it, and its follow-up plan if there is one. The
     observer's approval stays visible as the approval of the original plan.
   - Which packages ran in parallel is left to package 8.
6. **Shorten long reports.** The stages apply in this order until the text fits, and the report names each:
   clear decisions to ID, choice and score; plan summaries; commit lists; notes and deviations; close decisions to
   ID, choice and score. Marked points, blockers and extensions are untouched by all of them. If the text is still
   too long, or its content is blocked as a whole, the last stage shows each package's state and blocker kind and
   the ID of every decision, marked ones first and named as marked, with the plan that holds the text. This
   replaces today's last stage, which drops marked points without a trace. A mark whose text has a content finding
   keeps its ID as well. Rendering leaves at least 4,000 characters free for the block of changed decisions.
7. **Teach `iterate` the ID** (`iterate-concept-decisions.md`, loaded only when an instruction or an admitted review
   comment names an ID and the PR is a concept PR).
   - **Concept PR:** recognized from its branch, by archived plans with a Concept package header that the PR adds or
     by the delivery order, or from a local run that recorded this PR. The markers in the PR body can be edited or
     deleted and only say where the block goes; without a report the block goes to the end of the body.
   - **Only with a person.** A decision is changed only when Phase 2.5 really asks the user, whoever named the ID. In
     every other run, a round of `merge-gate` included, the item ends as `needs_evidence` and is reported as waiting
     for the user. A review comment alone never changes a decision.
   - **Resolve** in Phase 1 with `find`. Every result but a hit ends that item without a change and names the way:
     for a package not delivered, a changed concept and a new start.
   - **Choice.** The instruction names one of the recorded options or a new one in its own words. Without a choice
     `iterate` shows the recorded options with their scores and asks. The same choice as today is reported as nothing to do.
   - **Judge.** The existing classification gets the decision, the plan, the packages under "used by" and the
     concept's non-goals as data. It returns the affected places, whether a recorded requirement changes, and what
     later packages may be affected. A non-goal does not forbid the change, because the person decides; the
     approval step names it.
   - **Approve** in Phase 2.5 as for every item, with the effects shown. Later packages are named and changed only
     when the user asks for it.
   - **Implement** through the existing item delegation. The `change` entry in the archived plan goes into the same
     commit as the code. The approval view of the plan stays as it is; the entry under the decision is what counts.
   - **Later packages:** `package-context` returns the changed decisions and the paths of follow-up plans, read from
     the archived plans of the branch. The handoffs for planning and implementation say that they take precedence
     over notes and older approval views. An open plan that is already approved is not planned again; when it
     contradicts a changed decision, its implementation ends with the existing blocker instead of undoing the change.
   - **After the push** write the block with the changed decisions, using the body hash guard of
     `pr-update-body`, and name in the summary that an existing final confirmation no longer counts.
8. **Change a decision that affects a requirement.** Only in an interactive top-level run on the machine that
   holds the run, and one such change per call; otherwise the item ends without a change and says why.
   - Write the follow-up plan: source `effective-flow iterate`, the Concept package and Base branch lines of the
     plan that holds the decision, an approval view that names the decision ID, the old and the new choice, the
     delta, and acceptance criteria. It has no scored decisions of its own.
   - Run the content scan of `plan-publication` on it, then the offer of `plan-approval`, whose precheck compares
     with the fetched branch. `plan-approval` names `iterate` as a further place of the offer. A finding, "Not now"
     or a failed precheck ends the item before any code is written and removes the new file.
   - Delegate the item. The plan's path travels in the trusted part of the handoff, and `caller-owned-commit`
     covers an unpublished plan of the caller. `iterate` runs `requirement-deltas apply` with the approved digest
     and archives the plan through `plan-archival`.
   - Add the `change` entry with a link to the follow-up plan and the entry in the delivery order, and commit
     everything together. The order entry comes from a new operation of `concept-delivery`, separate from the
     observer's `order-append`: it accepts open and closed runs, takes the newest run that recorded this PR, and
     requires a valid person's receipt for the archived text and the decision ID in an archived plan of the same
     package. The content scan runs again on the archived plan before the push.
   - **Order file:** an entry gets the optional field `revises` with the decision ID. It is checked for its form,
     belongs to the comparison of entries and may not change in an entry that is already pushed. Files without it
     stay valid. An older installed version refuses a file with the field as malformed and does not push; the user
     guide says so.
   - **Publication check:** an entry with `revises` passes only with a person's receipt for the plan's digest at
     the candidate commit. A new read finds withdrawals of this digest in the comments of the PR, with the author
     rules that exist for GitHub and Gitea. It takes the PR's identity from the run record and requires only that
     the PR's head is contained in the candidate. A withdrawal or an unreadable forge refuses. An entry without the
     field needs the observer's approval as today.
   - **In a later run** these refusals must not count against the package that is being integrated. A withdrawn or
     missing receipt gets a code of its own: the observer rolls back, stops the pass and names the follow-up plan.
     An unreadable forge uses the existing `forge-read-failed`.
   - **Final confirmation:** it shows an entry with `revises` as approved by a person, with the decision ID, instead
     of a missing observer approval.
   - `evidenceRefusal` in the integration helper counts only observer approvals today and would refuse or skip such
     a plan in a later run. It has to require one admitted approval for every plan of the order and check the PR
     number for all of them.
   - **Backstop:** before each commit on a concept PR, a changed requirement hash or delta section that no approved
     follow-up plan covers means no commit, in attended and unattended runs and whatever the classification said.
9. **Keep `iterate` and a running observer apart.** This applies in Phase 1 to every concept PR.
   - Before each commit there, the decision helper stores the parent and the tree of the planned commit in private
     runtime state, through the shared runtime-state guard. A local commit is `iterate`'s own when both match, so a
     crash right after the commit leaves no unknown commit.
   - When the local branch has commits that the PR's head lacks, `iterate` continues only if all are its own, checks
     them again and pushes them. For this it takes up its own clean worktree that still holds the branch; today that
     worktree stops the next call. This covers a refused push and a wait for capacity.
   - If own commits can never be pushed, for example after a withdrawal, `iterate` offers a further commit that
     takes the change back, order entry and follow-up plan included. History is not rewritten.
   - With foreign unpushed commits it stops, names them and the way out, and warns that a new start of the run can
     discard them. A branch that is only behind is updated as today.
   - When the run's integration checkout holds the branch, the existing stop names the run and says that it has to
     pause or end first.
   - When the PR has a delivery order and this machine does not hold the run, `iterate` stops here instead of after
     its commits.
   - The observer's `sync` already takes over what `iterate` pushed.
10. **Update documentation,** ADRs and glossary as listed under Affected files.
11. **Run the check in real threads** (Validation plan) and record it.

### State management

- A decision has one place at a time: machine block of the open plan, ledger of the package thread, record in the
  archived plan. After delivery only the last one is read.
- `iterate` never writes the run record or a ledger. In the delivery order it adds only entries of follow-up plans.
- The PR body has two independent blocks. Losing the block of changed decisions loses nothing: it is built from the
  archived plans again.

### Glossary terms

- **Decision ID:** the name `<package>-D<n>` of one scored decision of a concept run, in the report and in the
  archived plan. Avoid: finding ID, site ID.
- **Integration branch** (changed): while the observer works on it, only the observer changes it; while the run
  is stopped or closed, `iterate` adds commits at the user's request.
- **Delivery order** (changed): the tracked sequence in which the plans that change requirements were added to the
  integration branch, follow-up plans of changed decisions included.

### Edge cases

- **Two changes in one call:** each ID is an item of its own with its own commit. Items that change the same plan
  file run one after another, as overlapping items do today.
- **A decision is changed back:** a further entry; the last one counts.
- **The user edited the record by hand:** a line the helper cannot read makes `find` stop for that plan and name the
  line. It never guesses. `changes-render` leaves out only that plan and names it.
- **The user deleted or edited the block of changed decisions:** it is rebuilt from the plans. Text outside the
  markers is kept.
- **The body would exceed the forge limit through the new block:** the block shrinks to IDs with old and new
  choice. If even that does not fit, the body stays as it is and the summary comment lists the changes.
- **A new start after a change:** the package stays finished, and the next report shows the changed choice.
- **An ID in quoted text or in a comment by an author without write access:** gives no instruction on its own:
  only the user's approval in Phase 2.5 changes a decision.
- **The PR was merged or closed:** `iterate` ends as today.
- **Several decisions that affect a requirement in one call:** the first is changed, the others are named for a
  further call, because each delta needs the pushed state before it.
- **A later plan changed the same requirement:** the follow-up plan starts from the current text, so nothing special
  applies. The approval view names the packages that changed it.
- **A crash before the commit:** the working tree is not clean and the existing check of `iterate` stops. After the
  commit, step 9 continues with the recorded commit.
- **The requirement text was changed by somebody else after the approval:** the precheck fails and the plan is
  approved again on the new state.

### New required dependencies

None.

## Acceptance criteria

- [ ] The completion report names the state of run A on both providers and every correction of package 6 that
      changed this plan's steps.
- [ ] For a finished package every scored decision that is neither local-only nor run bookkeeping has the same ID, choice and score in the
      report and in the archived plan, also when it was taken during the implementation.
- [ ] A package result is refused while the archived plan lacks one of these decisions or holds another one.
- [ ] A marked decision of a planned, blocked or paused package appears in the report.
- [ ] Marked points stand first, each with ID, strongest alternative and the reason of the mark.
- [ ] A report over the limit keeps marked points, blockers and extensions complete while any other text is left to
      shorten, and contains every decision ID in every stage.
- [ ] A content finding in a decision text removes only that text, in the plan and in the report. The ID stays and
      the package is delivered.
- [ ] A bookkeeping decision scored after the commit does not block a finished package.
- [ ] A local-only decision leaves no trace in plan, report, block or numbering.
- [ ] `iterate` with a known ID and a new choice adds a commit that changes code and plan record, and pushes it to
      the same PR. The PR body lists the changed decision, also beside a report at its length limit, and the next
      report of the observer keeps the list.
- [ ] An unknown ID and an ID of an undelivered package change nothing and name the reason.
- [ ] In a run without a person no ID changes a decision, whoever named it and with or without a choice.
- [ ] A PR whose report was deleted from the body is still treated as a concept PR.
- [ ] A package planned or implemented after a change gets the new choice as input.
- [ ] A withdrawn follow-up plan stops a later run without rejecting the package that is being integrated.
- [ ] A record that cannot be read is named in the report, and all IDs of the package stay visible.
- [ ] A change that affects a requirement needs the person's approval of the follow-up plan before any code is
      written, and passes the publication check afterwards, also when a later package changed the same requirement. The final confirmation at the merge is still required.
- [ ] The publication check refuses a follow-up plan without a person's receipt, with one for another version or
      after a withdrawal, and a package plan without its observer approval, whatever a person approved.
- [ ] A further concept run on the same PR can push when follow-up plans are listed, alone or beside package plans.
- [ ] The report never presents a version changed by a person as approved by the observer.
- [ ] No item commits a changed requirement hash or delta section that no approved follow-up plan covers.
- [ ] The final confirmation shows a follow-up plan with the person's approval and the decision ID.
- [ ] A choice, a reason or a follow-up plan with a content finding is not committed, and no code is written.
- [ ] An order file with and without `revises` entries is read; a changed `revises` in a pushed entry is refused.
- [ ] `iterate` publishes no unpushed commit of an interrupted run, continues with its own recorded commits after a
      refused push or a wait for capacity, also from its own worktree, can take back a change that may never be
      pushed, and still updates a branch that is only behind. On a
      machine without the run it stops before any change when the PR has a delivery order.
- [ ] Outside a concept PR, `iterate`, the autopilot appendix and the publication check behave as before.
- [ ] GitHub and Gitea are both covered by tests with a simulated forge.
- [ ] A real concept run on T3 Code produces the report, and two real `iterate` calls change one ordinary decision
      and one that affects a requirement.

## Validation plan

- **Helper:** unit tests of numbering, writing, reading, repeated writing, changes, hand-edited records, content
  findings and local-only decisions, in English and German.
- **Report:** a run with marked, clear, close and tie decisions in every package state; a report that needs each
  shortening stage; one whose marked points alone exceed the limit; a changed decision; a package without a record.
- **Publication check:** the matrix of entry kind, observer state, person's receipt, withdrawal and unreadable forge,
  on GitHub and Gitea, with a candidate that is not pushed yet;
  follow-up plans that modify, remove and rename a requirement or add the first delta of the PR; a further run with
  only, some and no follow-up plans; the final confirmation after it; an interruption after each step.
- **End to end:** the existing test `concept-run-end-to-end` is extended by a change through the helpers against a
  real temporary repository with a bare remote and a simulated forge.
- **`iterate`:** contract tests of the load condition, the exits without a change and the interactive limits.
- **Complete check** in CI's order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`,
  after `pnpm test:preflight` in the same environment. `pnpm eval all verify` lists outdated evidence, which the
  completion report names.
- **Real threads:** one concept run on Claude with two dependent packages, the second changing a requirement, in the
  disposable GitHub repository of package 6; then two `iterate` calls. It follows
  [`t3-acceptance-runs.md`](../developer-guide/t3-acceptance-runs.md), and the maintainer gives the approvals.
  Codex, Gitea and the merge after a changed decision belong to package 9.

## Assumptions and open points

- The acceptance runs A to E of package 6 have not been made at the time of planning. Their corrections come in a
  follow-up PR against the same base branch. File and function names here describe `e9fc7e7b`; step 1 checks them
  again.
- Only decisions that autopilot scored get an ID. Observer approvals, extensions and deviations are shown, but
  they are not changed by ID.
- The list "used by" is as good as the notes. The final check and the user's review remain responsible for effects
  nobody named.
- The limit of 20 scored decisions per package stays.
- Packages 8 and 9 build on the same report: package 8 adds the packages that ran in parallel, package 9 the long
  run and the changed decision up to the merge.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         4 |    0 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         1 |    0 |
| Error cases     |        0 |         4 |    2 |
| Testability     |        0 |         0 |    0 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         1 |    3 |

### Findings

- **Architecture, Critical, incorporated:** the withdrawal check could not reuse the read of the final confirmation.
  Step 8 defines a read of its own for a commit that is not pushed yet, on both forges.
- **Architecture, Important, incorporated:** `plan-approval`, `plan-archival` and `caller-owned-commit` exclude the
  follow-up plan today. They and their contract test are now part of the change.
- **Architecture, Important, incorporated:** the final confirmation would have shown a follow-up plan as invalid.
- **Architecture, Important, incorporated:** the new field of the order file is specified, including the behavior of
  older installed versions.
- **Error cases, Important, incorporated:** continuing after a crash contradicted the stop for unpushed commits. One
  commit now holds the whole change, and `iterate` continues only with commits it recorded.
- **Error cases, Important, incorporated:** the backstop for uncovered requirement changes now applies to every item.
- **Data protection, Important, incorporated:** texts of the user and the follow-up plan are scanned before use.
- **Maintainability, Important, incorporated:** the approval view names the exceptions and the new stops.
- **Maintainability, Note, incorporated:** two glossary definitions are corrected. "Follow-up plan" is described in
  place and gets no entry.
- **Scope, Note, not adopted:** dropping the block of changed decisions in the PR body. A closed run never writes its
  report again, so the PR would otherwise show the old choice.
- **Security, Important, decided by the user:** a review comment could have changed a decision without a person. A
  decision is now changed only after the user's approval.
- **Security, Important, incorporated:** the stops depended on markers in the PR body. The branch now decides whether
  a PR is a concept PR.
- **Error cases, Important, incorporated:** a withdrawn follow-up plan would have rejected unrelated packages of a
  later run. It now stops the pass.
- **Architecture, Important, incorporated:** later packages would have been planned from the old choice. They now get
  the changed decisions.
- **Error cases, Important, incorporated:** continuing after a refused push was not reachable and its record not
  defined. Step 9 defines both and a way to take the change back.
- **Notes, incorporated:** the approval view names the remaining limits; the report handles an unreadable record; a
  late decision can still be recorded; the definition of the integration branch covers a stopped run.
- **Decided by the user:** a decision that affects a requirement is changed through a follow-up plan, and package 7
  includes one real run on Claude with two `iterate` calls. Both were already written into the plan.

## Open points

- No open points.

## Build completion

**Result:** the draft pull request of a concept run lists every scored decision under an ID, the archived plans
hold the same decisions, and `iterate <PR> "<ID>: use <option>"` changes a single one after the user's approval. All
acceptance criteria are met, including the real run.

**State of work package 6 before the implementation:** the thread of package 6 reported run A as passed on Claude
and on Codex, B to D on both and E on Codex. This run read the corrections, not the run evidence. The corrections of
pull requests 1128, 1129 and 1130 changed the steps of this plan: the notice about open gaps survives every
shortening stage of the report, relative links and collapsed code are handled in the report text, and a new observer
may take a run over while a package thread still works.

**Architecture decisions:** as planned. `src/scripts/concept-decisions-core.mjs` owns numbering, the decision record
and its changes; `src/scripts/concept-integration-core.mjs` renders the report and the list of changed decisions;
`src/scripts/concept-delivery-core.mjs` checks follow-up plans before the push. `iterate` follows
`src/shared/iterate-concept-pull-request.md` and `src/shared/iterate-concept-decisions.md`.

**Additions the user accepted on 2026-12-30:**

- A decision with an ID that is recorded after the package result removes the stored result, so the package is
  recorded again.
- `review <archived follow-up plan>` offers a follow-up plan that is already pushed for a renewed approval.

**Deviations from the plan:**

- Two `iterate` fragments instead of one, so that a round without a decision ID loads less.
- Archived plans identify a concept pull request only when they hold a decision record. Pull requests of attended
  packages stay ordinary. So does a concept pull request without such records on a machine without the run.
- A withdrawn or missing approval of a follow-up plan is a blocker of `delta-publication-refused`, not a code of its own.
- An approved plan that contradicts a changed decision ends as `material-change`.
- Decisions without a mark also show their question in the full report.
- A withdrawal in the same second as an approval now wins, for ordinary plan approvals too.
- An item may restore a requirement text exactly without a follow-up plan.
- The merge-gate eval suite accepts `plan-contract` in its load set, because `iterate` now points to it. Later edits
  of `plan-contract` or `plan-approval` therefore make its evidence outdated.

**Known limits:**

- The merge check has no run records. A forged change entry in an archived plan is stopped only before the commit
  and before the push.
- An edit the user makes while a writing call of `iterate` runs can be taken for that item's work.
- From about 60,500 characters of other text in the pull request body on, the report finds no room.

**Validation:**

- The complete suite passed in CI on `fb431f80`, which holds the whole implementation. There is no valid complete
  local run: the one attempt hung at the process limit of the container and was stopped.
- After that commit came the documentation of the real run and a merge of the updated base branch with conflicts in
  two documentation files. On that state the format check, the build and 91 targeted test files (4,271 passed, 11 skipped) and `pnpm test:distribution` passed.
- Before the review corrections were committed, `pnpm test:preflight`, `pnpm agent:check`, `node build.mjs`,
  `pnpm test:distribution` and 4,509 targeted tests passed.

**Real run:** 2026-12-30, Claude, build of `fb431f80`, in a disposable GitHub repository. A concept run with two
dependent packages took 31 minutes to its draft pull request. The first `iterate` call changed an ordinary decision,
the second one a decision that affects a requirement, with a follow-up plan the user approved before any code was
written. Details and limits are in `docs/developer-guide/t3-unattended-run-acceptance.md`.

**Eval evidence:** `pnpm eval all verify`, run before the review corrections, reported no integrity error and outdated
or missing evidence in all five suites. Nothing was recorded again; that is a separate decision.

## Review findings

**Date:** 2026-12-30
**Reviewer:** three independent `nodejs-reviewer` runs, followed by re-checks of the corrections

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    29 |
| Open / Not implemented |     0 |

By severity: 0 Critical, 9 Important, 20 Note.
