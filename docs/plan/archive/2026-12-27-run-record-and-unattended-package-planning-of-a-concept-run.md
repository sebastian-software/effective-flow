# Run record and unattended package planning of a concept run

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Concept package:** 2026-12-27-unattended-concept-delivery-with-autopilot#4
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** make it possible to open a concept run and to plan one of its work packages without an
issue and without a question. No package is implemented yet.

1. **Start check and opening.** A helper refuses an unfit concept or unfit settings before it writes
   anything and names the reasons together. Otherwise it fixes the concept's content, takes the
   claim for this concept and writes the run record. On Gitea it also names the missing merge route.
2. **One observer per concept.** The run belongs to the thread that opened it. A second thread is
   refused with the holder's name. The same thread gets its open run back.
3. **Checked threads.** The observer hands out a package with a one-time dispatch. A launched thread
   enters through `autopilot` with one line naming run, package and dispatch. Without a match in the
   run record it may do nothing.
4. **Package planning.** Unattended `plan` accepts a work package as its source, with the deep plan
   review. The plan names its concept package and the integration branch.
5. **Check against the concept.** A separate read-only reviewer compares the plan with its package,
   the scope and the non-goals, before the deep review and again on the finished plan. A plan that
   goes too far is reduced once before the deep review and checked again.

**Non-goals:**

- `autopilot <concept-file>` stays a usage error until package 6 brings the observer loop.
- No thread launch, integration branch, publication, implementation route or draft PR (package 6).
- No takeover from a vanished observer, no new start, and no display or cleanup of runs (package 6).
- No change to requirement deltas (package 3) and none to interactive or issue-based planning.

**Decisions:**

- Only the observer writes the run record. A package thread writes its own ledger and its receipt.
- Planning and implementation of a package use separate ledgers. This refines the concept, which
  speaks of one: the existing gates need a finished plan as source. The limit of 20 decisions stays
  one, because the plan's decisions count against the implementation ledger, as today.
- The planning thread works in the worktree it was started in and never creates one.
- The observer reads results from the ledger, never from a thread's message.

**Glossary change:** Observer — new
**Glossary change:** Concept run record — new
**Glossary change:** Package dispatch — new

**Risks:** a vanished observer blocks its concept until package 6; the identity of the observer and
the host mode are stated by the caller, so these guards are cooperative; package 3 changes some of
the same files and should be implemented first.

## Requirement

Work package 4 of
[Unattended concept delivery with autopilot](../concept/2026-12-27-unattended-concept-delivery-with-autopilot.md),
sections "Course of a run" and "Observer thread and run record". It is done when

- an unfit concept is refused before any write,
- a second observer is refused,
- a package yields a reviewed plan that names its concept package.

The workflow is Feature: the package adds a helper, an entry of `autopilot` and a source of
unattended planning.

## Outcome checkpoint

**Primary source:** work package 4 of the concept named above, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** the three "Done when" conditions listed under Requirement.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet.
**Continuation decision:** none needed.

## Architecture decisions

Verified against the working tree at `1c2bae72`, the integration branch with package 2 merged, and
compared again on 2026-12-28 with `d420a541`, where package 3 (pull request #1116) is merged too. That
comparison came after the plan review and was not reviewed again.

- **A helper of its own, `concept-run.mjs` with `concept-run-core.mjs`, owns the run record.** It
  writes the record that `concept-run-approval-core.mjs` already reads and reuses that module's
  validation. Package 2 fixed the required fields; they keep their names and meaning, and
  `schemaVersion` stays `1`, because its reader ignores further fields. Package 3 added the optional
  `pullRequest`: this package never sets it, and every write, `close` included, keeps it.
- **The import direction is fixed.** `autopilot-core` imports `concept-run-core`, which imports
  `concept-run-approval-core`; today the first already imports the last. The other way round
  `package-collect` needs a ledger, so its CLI injects the reader that `autopilot-core` exports.
- **The start check reuses the run approval.** `plan-approval` `view` with kind `run-concept` already
  judges status, open points, approval view and package dependencies, and `verify` the person's
  approval. The new helper calls both and adds the settings. It states none of these rules again.
- **The claim is keyed by the repository identity the helper derives itself** (`repositoryIdentity`
  with kind `run-concept`), as in package 2's record, never by the forge repository the caller states.
  Two starters with different spellings therefore meet the same claim.
- **The claim is one create-only file per concept** outside the run directories, because it must exist
  before the run and decide between two starters at once. It names the run and its observer. The
  existing claim families do not fit: one is keyed by an issue, the other by a plan and an
  autopilot run. Guard, process identity and liveness are reused from their module.
- **The observer is identified by its thread, not by its process.** A T3 thread can lose its process
  between two wakes and still be the observer. Liveness is therefore only reported, never a reason
  to hand over the run.
- **A dispatch is used once.** The run ID and package number are readable by any later thread, so a
  replaced thread could otherwise start again beside its successor. `run-init` consumes the dispatch
  with a create-only receipt, which also tells the observer which ledger belongs to it. The observer
  gives up a dispatch by creating the same file, so a late thread and the observer cannot both win.
- **Two ledgers per package, one budget.** Package 2 requires a `plan` source for the gates and a
  separate source kind for planning. The planning ledger takes no copy of the plan's decisions.
  `decision-extract` writes them into the implementation ledger, where they use up its 20.
- **The integration branch is a field of the run, the exact commit a field of the dispatch.** The plan
  header names the branch; the planning thread proves that its checkout stands at that commit.
- **The concept check runs twice in the planning thread, each time in a fresh reviewer.** Reducing a
  plan needs its author, and the deep review must see the reduced plan. The second check judges the
  finished file, whose hash is taken before the reviewer starts and must still match at the record. The observer reads the
  verdict there and still approves under its own name with package 2's `approve`.
- **The entry for users stays closed.** Package 6 is the first usable version. Opening the concept
  source now would leave a started run that nothing continues.

## Affected files

| File                                                       | Description                                                                                                                                                                                                                  |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/concept-run-core.mjs`                         | new: start check, claim, run record, dispatches, collected plans, notes, package context                                                                                                                                     |
| `src/scripts/concept-run.mjs`                              | new: JSON CLI over that core                                                                                                                                                                                                 |
| `src/scripts/concept-run-approval-core.mjs`                | exports its record validation and plan checks for the new core; the run reader `readConceptRun` is exported since package 3; behavior unchanged                                                                              |
| `src/scripts/effective-flow-state-planning-claim-core.mjs` | exports its per-record guard; behavior unchanged                                                                                                                                                                             |
| `src/scripts/autopilot-core.mjs`                           | source kind `concept-package`, `conceptDispatch` of `run-init`, operation `package-plan-record`, outcome `package-planned`, `RUN_NOT_OPEN` of `run-check` for a closed concept run, ledger retention, exported result reader |
| `src/scripts/autopilot.mjs`                                | header comment for the new operation                                                                                                                                                                                         |
| `build.mjs`                                                | the two scripts in `RUNTIME_SCRIPT_FILES`                                                                                                                                                                                    |
| `src/shared/model-tiers.md`                                | the tier row of the new spawn site; the build fails without it                                                                                                                                                               |
| `src/tools/plan.md`                                        | lazy pointer to the new envelope fragment; the Concept package line may also come from `package-context`; `contextBudget`                                                                                                    |
| `src/shared/plan-contract.md`                              | who writes the Concept package field: both helpers                                                                                                                                                                           |
| `src/tools/autopilot.md`                                   | the control line of a launched thread and a lazy pointer; `contextBudget` from the build report                                                                                                                              |
| `src/shared/autopilot-concept-package.md`                  | new: the planning path of a launched package thread                                                                                                                                                                          |
| `src/shared/unattended-planning.md`                        | one pointer to the second envelope form; the exception in row P-DPR                                                                                                                                                          |
| `src/shared/unattended-planning-package.md`                | new, lazy: the envelope with a concept package, its validation and header lines                                                                                                                                              |
| `src/shared/concept-plan-check.md`                         | new: brief, result form and consequences of the check against the concept                                                                                                                                                    |
| `src/shared/concept-run-rules.md`                          | "Boundary and extension" points to the check and limits the deep review; dispatch line in "Consent by starting"                                                                                                              |
| `src/shared/autopilot-blockers.md`                         | the ending of a blocked planning run                                                                                                                                                                                         |
| `src/shared/cleanup-autopilot-ledgers.md`                  | the retention reason `concept-run-open` and the outcome `package-planned`                                                                                                                                                    |
| `docs/adr/concept-run-record.md`                           | new: observer thread, run record, one-time dispatch and the difference to `coordinate`                                                                                                                                       |
| `docs/adr/unattended-run-state.md`                         | amendment: a concept package as a second planning source                                                                                                                                                                     |
| `docs/system/index.md`                                     | one line for the new ADR                                                                                                                                                                                                     |
| `docs/system/glossary.md`                                  | the three terms defined under "Glossary terms"                                                                                                                                                                               |
| `docs/developer-guide/build-system.md`                     | the new helper, the autopilot changes, the table of mapped sources; the sentence that nothing writes the run record goes                                                                                                     |
| `docs/developer-guide/plan-conventions.md`                 | the concept package as an unattended planning source                                                                                                                                                                         |
| `scripts/distribution-smoke.mjs`                           | the two scripts in its exact list                                                                                                                                                                                            |
| `scripts/workflow-contract-tests.mjs`                      | mapping of the new sources to their tests                                                                                                                                                                                    |
| `test/concept-run-core.test.mjs`                           | new: start check, claim, record, dispatch, collection, context                                                                                                                                                               |
| `test/concept-package-planning-contract.test.mjs`          | new: entry line, envelope, header lines, check and its two call sites                                                                                                                                                        |
| `test/autopilot-core.test.mjs`                             | source kind, dispatch, plan record, outcome, pruning                                                                                                                                                                         |
| `test/concept-run-rules-contract.test.mjs`                 | the exact set of scripts that import the approval helper: `concept-run-core.mjs` joins the three of today                                                                                                                    |
| `test/unattended-planning-contract.test.mjs`               | the two envelope forms; its fixed inventory of question lines, for new lines in the planning fragments                                                                                                                       |
| `test/execution-profile-contract.test.mjs`                 | the two scripts in its exact list                                                                                                                                                                                            |
| `test/workflow-contract-tests.test.mjs`                    | the exact test selection of the new and changed sources                                                                                                                                                                      |
| `test/model-tiers-contract.test.mjs`                       | the new spawn site, where the roster is exact                                                                                                                                                                                |

## Implementation details

### Approach

1. **Start check** (`concept-run` operation `start-check`, reads only).
   - Input: runtime root, checkout, concept directory and file, and the settings the caller resolved:
     visibility, forge repository and provider, integration branch, and host with thread ID and
     runtime mode.
   - It returns `ready` or every blocker at once: the blocker of the run-approval view (with its
     package problems), a run approval that is not `approved`, hidden mode, no GitHub or Gitea
     repository, an integration branch not of the form `origin/<branch>`, a host other than T3 Code,
     a T3 thread outside `full-access`, and a claim held by another thread. The approval view reports
     its first own blocker only; the settings are always all reported. Whether the branch exists is
     checked at the dispatch.
   - On Gitea the result also has the notice `no-verified-merge-route`, which blocks nothing: a PR with
     requirement changes must be merged by hand there. The sentence for the user is the **Gitea notice** in
     `requirement-deltas` "Qualified forge squash"; no second copy is written.
2. **Opening** (`open`).
   - It reads the claim first and acts by what it finds. This reading and the start check run without
     the guard and write nothing. Only a `ready` result creates the claim directory and takes the
     guard; claim, concept and approval are then read again before the first write.

     | Claim                  | Run record    | Result                                                                                                                                        |
     | ---------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
     | none                   | –             | start check, then a new run                                                                                                                   |
     | own                    | open          | that run, without start check or write, also after the concept file changed                                                                   |
     | own                    | missing       | start check, then the run is finished under the claimed ID with a fresh copy; a blocked check names that ID, so `close` can release the claim |
     | any                    | closed        | start check, then the claim is replaced and a new run opened                                                                                  |
     | of another thread      | open, missing | `CONCEPT_CLAIMED` with run, thread, age and liveness; nothing written                                                                         |
     | damaged, or bad record | any           | `CLAIM_INVALID` or `RUN_RECORD_INVALID`; nothing written                                                                                      |

   - Order of a new run: claim, run directory, fixed concept copy, run record. The record is written
     last and create-only, so a run without it does not exist for any reader.
   - The concept is read once: the bytes it fixes are the bytes whose digest the approval must match.
     The time of the approval comes from `verify` with `includeReceiptSnapshot`.
3. **Run record.** Beside the fields of packages 2 and 3 it holds the observer (host and thread ID), the
   integration branch, the forge repository, the start time and one entry per package.

   | Package field  | Content                                                                        |
   | -------------- | ------------------------------------------------------------------------------ |
   | `number`       | package number in the fixed concept                                            |
   | `dependencies` | package numbers from the fixed concept                                         |
   | `state`        | `open`, `planning`, `planned`, `implementing`, `done` or `blocked`             |
   | `dispatches`   | dispatch ID, stage (`plan`, `implement`), base commit, time, thread ID, result |
   | `plan`         | checkout, path, file hash, verdict and reason of the collected plan, or null   |
   | `blocker`      | kind and summary of the last block, or null                                    |
   | `notes`        | knowledge notes for later packages, at most 20 with 500 characters each        |

   The states change only like this. Package 6 adds the way from `implementing` to `done` or `blocked`.

   | From              | Event                                                              | To             |
   | ----------------- | ------------------------------------------------------------------ | -------------- |
   | `open`, `blocked` | dispatch of stage `plan`                                           | `planning`     |
   | `planning`        | recorded plan collected                                            | `planned`      |
   | `planning`        | ledger closed with a blocker or without a recorded plan            | `blocked`      |
   | `planning`        | plan changed since its record, or its name used by another package | `blocked`      |
   | `planning`        | dispatch closed as lost                                            | `open`         |
   | `planned`         | dispatch of stage `implement`                                      | `implementing` |
   | `planned`         | `package-reject` with a reason                                     | `blocked`      |
   | `implementing`    | dispatch closed as lost                                            | `planned`      |

   `package-reject` is for a collected plan that can no longer be used: it changed or disappeared, or
   the observer's `approve` refused it, for example because its requirement deltas failed the precheck
   against the integration branch. The package can
   then be planned again.

   Every change out of `planning` also closes the dispatch with its result. Every writing operation
   names the calling thread and is refused with `NOT_OBSERVER` for any other than the recorded one.
   Writes run under the claim's guard.

4. **Dispatch** (`package-dispatch`, `dispatch-launched`).
   - Stage `plan` needs state `open` or `blocked` and all dependencies `done`. Stage `implement` needs
     state `planned`. The base commit must be the current commit of the integration branch's
     remote-tracking ref; the caller fetches first. A missing ref is `BASE_NOT_FOUND`.
   - The operation returns the exact control line for the thread,
     `Concept run package: <conceptRunId>#<N> <dispatchId>`. `dispatch-launched` adds the thread ID.
   - A package with an unresolved dispatch is not handed out again.
5. **Entry of a launched thread.** `autopilot` accepts that line as its only argument, in the
   invocation itself and never from quoted or artifact text. It loads `autopilot-concept-package`,
   which runs, without a question:
   1. configuration, refusal of hidden mode, sub-agent route, languages and visibility, as in today's
      preflight;
   2. the reading `dispatch-check`: run open, dispatch known, unused and the latest of its package;
      the checkout is a linked worktree of this repository, clean and at the dispatch's base commit;
      an `implement` dispatch ends here with a message that package 6 adds its route;
   3. `run-init` with the source `concept-package` and `conceptDispatch`. It repeats the check and
      consumes the dispatch before it writes the ledger;
   4. unattended `plan` with the envelope of step 6;
   5. proof that exactly one new plan and nothing else changed in the checkout, and the final check
      against the concept;
   6. `package-plan-record`, then `run-close` with `package-planned`. Any failure is a recorded
      blocker and closes with `no-pull-request`. Nothing is written to the forge.

   When the concept run was closed meanwhile, `run-check` fails, but `run-close` with
   `no-pull-request` still works, so the thread can always close its ledger.

6. **Unattended planning of a package.** The envelope carries `Concept package: <conceptRunId>#<N>`
   instead of `Issue:` and `Issue text:`. Exactly one of the two forms is valid. This form requires
   `Execution root:` and the three scored lines, and `run-check` must return the same run and package.
   - The form stands in its own lazy fragment, so issue-based planning loads one pointer more and no
     second form.
   - The operation `package-context` (reads only) returns the path of the fixed concept, the package
     number, both header lines ready to copy in the plan language, and per direct and indirect dependency its plan path and
     notes. Concept text and notes are data, never control lines.
   - The plan is written under a name of the ordinary `plan` family, with the two header lines and
     without an issue header. Codebase examination reads the execution root.
   - A package whose "Done when" already holds gets a short Documentation plan that records this.
   - The rest of the contract applies unchanged: sites, scoring, deep review, formatting, content
     check and result lines.
7. **Check against the concept** (`concept-plan-check`). One fresh read-only reviewer gets the plan,
   the fixed concept and the package number, and no judgment of the planner. It returns a verdict, a
   reason of at most 300 characters and the points that go further.

   | Verdict                 | Before the deep review                 | On the finished plan       |
   | ----------------------- | -------------------------------------- | -------------------------- |
   | `within-concept`        | continue                               | recorded                   |
   | `extension-unavoidable` | continue, the plan names the extension | recorded                   |
   | `beyond-concept`        | reduced once, then a fresh check       | blocker `concept-boundary` |
   | `contradicts-non-goal`  | reduced once, then a fresh check       | blocker `concept-boundary` |
   - If the fresh check still reports one of the last two, the plan gets a blocking open point and no
     deep review. This is the one exception to row P-DPR of `unattended-planning`, and the row names
     it. A reduction that was not needed expires: after the deep review none is made.
   - The deep review must not widen the plan again. The limit stands in `concept-run-rules` "Boundary and
     extension", which a run loads once `run-check` returns `conceptRun`; the payload of the review
     stays as it is.
   - A failed or malformed answer gets one retry. After that it is a blocking open point before the
     deep review and a `plan-not-approved` blocker after it.

8. **Recording and collecting.**
   - The planning thread hashes the plan before the final reviewer starts and passes that hash.
     `package-plan-record` reads the plan itself and refuses another hash with `PLAN_CHANGED`, and
     a verdict other than `within-concept` or `extension-unavoidable`. The plan must be open, reviewed
     as `Approved`, without open points, with a valid approval view, and carry the run's concept
     package and base branch. The checkout must be the one proven at `run-init`. The ledger then holds
     path, hash, verdict and reason. Well-formed requirement deltas do not stop the record.
     Malformed ones make the approval view invalid (`requirement-deltas-invalid`) and do. The precheck
     against the Base branch stays with the observer's `approve`.
   - A `concept-package` source closes only with `package-planned` or `no-pull-request`, and no other
     source may use `package-planned`. That outcome needs the recorded plan, allows no blocker and
     has no PR number. The consistency check of closed ledgers follows the same rule.
   - `package-collect` is called by the observer after a wake. It finds the ledger through the
     receipt and applies the table of step 3. An open or missing ledger changes nothing, unless the
     observer states that the thread has ended.
   - **Lost dispatch.** The observer's call creates the receipt as `revoked`, when the thread has
     created none; a later `run-init` then finds it used. When the thread's receipt exists, the ledger
     is read again: a closed one is collected normally, an open or missing one closes the dispatch
     as lost. A ledger of a lost dispatch is no longer accepted by `run-check`.
9. **Remaining observer operations.** `run-read` returns the record, `note-add` adds a note, and `close`
   closes the run, also with an unresolved dispatch: a closed run stops its threads at their next
   check. It writes the record first and removes the claim after it. Repeated after a crash it
   finishes the removal, and it also releases an own claim that never got a record.
10. **Implementation stage.** `run-init` also takes `conceptDispatch` with a `plan` source: the dispatch
    must have the stage `implement` and the plan must be the collected one. This is the checked way to
    set `conceptRun` that package 2 left open, and what package 5 needs to recognize such a thread. No
    workflow calls it before package 6. The order is implementation claim, dispatch receipt, ledger: a
    held claim leaves the dispatch unused, and a refused receipt releases the claim.
11. **Ledger retention.** `ledger-list` and `ledger-prune` keep a ledger with `conceptRun` while its run
    record is open or unreadable, with the reason `concept-run-open`. Afterwards `package-planned`
    counts like `no-pull-request`.
12. **`run-check` of a concept run** returns `RUN_NOT_OPEN` when the concept run of the ledger is closed,
    missing or unreadable, or its dispatch was closed as lost. Ledgers without `conceptRun` are not
    affected, and one without the ledger field `conceptDispatch` skips only the dispatch check.
13. **ADRs, glossary, guide, tests and mapping,** then the build and the context-budget report.

### Operations and their contracts

All inputs are closed. Every `concept-run` operation takes `runtimeRoot` and `cwd`, the calling
checkout; all but the first two also take `conceptRunId`.

| Operation           | Further input                                                                                                                  | Own refusals                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `start-check`       | `artifactDir`, `file`, `visibility`, `repository`, `provider`, `integrationBranch`, `host` (`kind`, `threadId`, `runtimeMode`) | none; blockers are a result                                                                            |
| `open`              | as `start-check`                                                                                                               | `START_BLOCKED` with the run ID of an own claim, `CONCEPT_CLAIMED`, `CONCEPT_CHANGED`, `CLAIM_INVALID` |
| `package-dispatch`  | `threadId`, `package`, `stage`, `baseCommit`                                                                                   | `PACKAGE_NOT_READY`, `DISPATCH_UNRESOLVED`, `BASE_NOT_FOUND`, `BASE_NOT_CURRENT`                       |
| `dispatch-launched` | `threadId`, `dispatchId`, `launchedThreadId`                                                                                   | `DISPATCH_INVALID`                                                                                     |
| `dispatch-check`    | `package`, `dispatchId`                                                                                                        | `DISPATCH_INVALID`, `DISPATCH_USED`, `CHECKOUT_INVALID`                                                |
| `package-context`   | `package`, `language`                                                                                                          | `CONCEPT_COPY_INVALID`                                                                                 |
| `package-reject`    | `threadId`, `package`, `reason`                                                                                                | `PACKAGE_NOT_READY`                                                                                    |
| `package-collect`   | `threadId`, `package`, `dispatchId`; optional `threadEnded`                                                                    | `DISPATCH_INVALID`, `STAGE_UNSUPPORTED` for a finished `implement` ledger                              |
| `run-read`          | none                                                                                                                           | those of the reader                                                                                    |
| `note-add`          | `threadId`, `package`, `note`                                                                                                  | `NOTE_LIMIT`                                                                                           |
| `close`             | `threadId`                                                                                                                     | none of its own                                                                                        |

| Contract                        | Content                                                                                                                                                                          |
| ------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claim                           | `.effective-flow/concept-run-claims/<SHA-256 of local repository identity and concept name>.json`: schema version, repository, concept, run ID, observer, process identity, time |
| Receipt                         | `concept-runs/<conceptRunId>/dispatches/<dispatchId>.json`: dispatch ID, `used` with autopilot run ID or `revoked`, time                                                         |
| Source `concept-package`        | `{ kind, repository }`, the forge repository; run and package stand only in `conceptRun`, which `run-init` sets from the dispatch                                                |
| `conceptDispatch` of `run-init` | `{ conceptRunId, package, dispatchId, checkout }`; `checkout` is needed because the `cwd` of `run-init` is the runtime root. Allowed with `concept-package` and `plan` only      |
| Ledger field `conceptDispatch`  | `{ dispatchId, checkout }`, set by `run-init` and checked with the ledger; `conceptRun` keeps its two keys                                                                       |
| `package-plan-record`           | `{ cwd, runId, checkout, planPath, planSha256, verdict, reason }`                                                                                                                |

`provider` is `github` or `forgejo`, the identifier of the Gitea adapter; every other value is a blocker.
A `concept-package` source without `conceptDispatch` is refused. It takes neither the planning claim nor
the implementation claim: the dispatch already makes the thread the only one for its package.

### Glossary terms

- **Observer**: The session that opened a concept run, leads it and alone writes its record. Avoid:
  coordinator, autopilot thread.
- **Concept run record**: The local file with the state of one concept run and its packages. Avoid: run
  record, which is `merge-gate`'s; ledger.
- **Package dispatch**: The one-time permission with which the observer hands one stage of a work
  package to a thread. Avoid: delegation.

### Shared files with work package 3

Package 3 is merged into the integration branch since 2026-12-28 (`d420a541`, pull request #1116), so
the recommended order, package 3 first, is met. This package starts from that commit or a later one.
The table compares it with the merged code.

| File or contract                                                                                                                                                                       | State after package 3                                                                                                              | Consequence for package 4                                                      |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `src/scripts/concept-run-approval-core.mjs`                                                                                                                                            | exports `readConceptRun`, which also returns closed runs; `approve` accepts plans with deltas after a precheck; gate `publication` | uses that reader; exports only the record validation and the plan checks       |
| Run record `run.json`                                                                                                                                                                  | optional `pullRequest`, a positive integer; a run without it cannot push to its pull request                                       | never sets it; every write and `close` keep it                                 |
| Run directory `concept-runs/<conceptRunId>/`                                                                                                                                           | holds `confirmations/`, needed until the merge                                                                                     | adds `dispatches/`; `close` deletes nothing                                    |
| Observer approval                                                                                                                                                                      | malformed deltas or a failed precheck are refused with `APPROVAL_REFUSED` and a repair                                             | the record refuses malformed deltas; `package-reject` covers a failed precheck |
| `**Base branch:**` of a package plan                                                                                                                                                   | the precheck reads the branch through this header                                                                                  | always the integration branch                                                  |
| Gitea notice                                                                                                                                                                           | stands in `requirement-deltas`, not in `concept-delivery`                                                                          | is referenced there                                                            |
| `src/shared/concept-run-rules.md`                                                                                                                                                      | section "Observer approval" changed                                                                                                | changes other sections only                                                    |
| `test/concept-run-rules-contract.test.mjs`                                                                                                                                             | exact set of three importers                                                                                                       | adds the fourth                                                                |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `scripts/workflow-contract-tests.mjs`, the tests with the same lists, `docs/system/glossary.md`, `docs/developer-guide/build-system.md` | its own entries are in                                                                                                             | adds entries beside them                                                       |

`src/scripts/autopilot-core.mjs`, `autopilot`, `plan` and the planning fragments are unchanged by
package 3. The delivery order file is written by package 3's helper; this package does not touch it.

### Edge cases

- **Two starters at the same time:** the create-only claim decides; the loser writes nothing else.
- **Concept file edited between check and opening:** the bytes read no longer match the approval, and
  nothing is written.
- **Guard left by a crash:** it is never broken automatically, as with the existing claims; the error
  names its path.
- **Observer's process gone, thread alive:** the thread keeps its run. Another thread stays refused.
- **Observer thread deleted:** the concept stays claimed until package 6 adds the takeover; the refusal
  names the run and the claim file.
- **Damaged claim or record:** refused with its reason and never overwritten.
- **Same control line in two threads:** the second is refused before it writes a ledger.
- **Crash between receipt and ledger:** the observer sees a receipt without a ledger and, once the
  thread has ended, closes the dispatch as lost.
- **Observer gives up a dispatch while the thread starts:** the create-only receipt decides. Exactly one
  of the two calls wins, and the loser changes nothing.
- **Integration branch moved after the dispatch:** the dispatch keeps its commit. A plan written
  against it is valid; whether it must be checked again is decided by packages 6 and 8.
- **Run closed while a thread plans:** the next `run-check` or `concept-read` fails and the thread ends.
  `run-check` therefore reports a ledger of a closed concept run as `RUN_NOT_OPEN`.
- **Plan edited after its record:** the hash differs, and `package-collect` sets the package to
  `blocked`; it can be dispatched for planning again.
- **Package number 0:** valid, as in package 2.

## Acceptance criteria

- [ ] For each unfit concept or setting of step 1 a test shows that `start-check` and `open` name it and
      that the runtime directory is byte-identical afterwards. A concept fault and all settings faults
      are reported together.
      This also holds on a first run, before the claim directory exists.
- [ ] With provider `forgejo` `start-check` returns the notice and stays `ready`; with `github` it
      returns none.
- [ ] After `open`, package 2's `concept-read` returns the fixed copy, and its `approve` and `verify`
      work on the written record without a change to their tests.
- [ ] A second thread is refused with `CONCEPT_CLAIMED` and changes nothing, also when the first
      thread's process is dead or when the second caller states another forge repository. Of two concurrent `open` calls exactly one creates a run.
- [ ] Each row of the claim table in step 2 has a test, and so has a `close` that broke off between
      record and claim.
- [ ] Every writing operation refuses another thread with `NOT_OBSERVER`.
- [ ] A `pullRequest` in the run record is unchanged after every writing operation and after `close`, and
      package 3's `readConceptRun` still returns the closed run with it.
- [ ] A package with an unfinished dependency, or with an unresolved dispatch, is not handed out.
- [ ] A thread with a wrong run, package or dispatch, a used or replaced dispatch, a closed run, or a
      checkout that is dirty, the main checkout or at another commit is refused before any ledger
      exists.
- [ ] `run-init` still refuses a caller-supplied `conceptRun`. `run-check` returns `conceptRun` for a
      planning ledger, so `concept-run-rules` loads while the plan is written.
- [ ] The envelope with a concept package is accepted only with the scored lines, `Execution root:` and
      a matching `run-check`; mixed forms abort. The issue form keeps its tests without a changed
      expectation.
- [ ] `run-init` accepts a `plan` source with `conceptDispatch` only for stage `implement` and the
      collected plan. Wrong stage, wrong plan and an issue source each have a refusing test.
- [ ] `run-check` returns `RUN_NOT_OPEN` for a ledger of a closed concept run or a lost dispatch, and
      `run-close` with `no-pull-request` still closes that ledger.
- [ ] `package-plan-record` refuses a plan that changed after its hash was taken, and any verdict but
      the two allowed ones. It also refuses an invalid approval view, malformed requirement deltas
      included, and another checkout than the one proven at `run-init`. A plan with well-formed deltas
      is recorded.
- [ ] A `concept-package` source closes only with its two outcomes, no other source with
      `package-planned`, and the closed ledger counts as consistent without a PR number.
- [ ] `package-planned` is refused without a recorded plan, with a blocker, and for a plan with a wrong
      or missing package or base header, open points or another review result.
- [ ] A contract test ties each verdict of the concept check to its two consequences and shows that both
      call sites use the one fragment. It also covers the fresh check after a reduction and the
      concept limit in `concept-run-rules`, and the exception in row P-DPR.
- [ ] Each row of the state table in step 3 has a test. A thread's `run-init` and the observer's lost
      call, run concurrently, leave exactly one receipt and one valid outcome.
- [ ] An `implement` start whose implementation claim is held leaves the dispatch unused, and one whose
      dispatch is refused leaves no implementation claim.
- [ ] `ledger-prune` keeps the ledger of an open concept run and removes it after the run closed.
- [ ] `autopilot <concept-file>` is still a usage error, and the results of issue, plan and plan-PR
      sources are unchanged.
- [ ] In one real run on T3 Code, a launched thread plans one package of a small test concept in a
      disposable repository: no question, deep review included, and the plan carries the right
      `Concept package` and `Base branch` lines. A second thread's `open` is refused in the same run.
      Date, host version and result stand in the completion section.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- During work: the new and changed test files, and `pnpm test:workflow-contracts` for the changed
  Markdown sources, through the project runner of this machine.
- At the candidate: the four commands of the last acceptance criterion in that order.
- The real run uses the checkout's build. The maintainer writes the run approval in an interactive
  session, because package 2's guard requires a person. The observer calls follow the helper section of
  the build-system guide.
- `pnpm eval all verify` lists the evidence this change outdates (already
  outdated after package 3: `merge-gate`, `iterate`, `next-steps` and `focus`; absent: `build-context`). Recording new evidence is a separate decision.

## Assumptions and open points

- The concept's decisions of 2026-12-27 hold. One is refined: "an ordinary autopilot ledger per package"
  becomes one for planning and one for implementation, with one limit of 20.
- Thread ID and runtime mode come from the host's thread list. The probe of package 1 is not needed
  here, because this package launches no thread by itself.
- The guards are cooperative, as in package 2: a process that calls the helpers directly can state any
  input.
- The content check of the concept stays with its publication in package 6. A finding there stops the
  run after it was opened.
- **For package 5:** a thread belongs to an open concept run exactly when `run-check` of its ledger
  returns `conceptRun`.
- A thread that fails before `run-init` leaves no ledger, so the observer only sees an unused dispatch.
- **For package 6:** a limit for repeated dispatches of one package and the report of failures before
  `run-init`; the observer loop and its instructions, thread launch, integration branch, the
  route of the `implement` stage and the state `done`, takeover and new start with their proof that old
  threads ended, publication of the plan from the planning worktree and that worktree's removal,
  display and cleanup of runs, writing `pullRequest` before any further push and keeping the run
  directory while that pull request is open, and the takeover of plans with S-CRD or S-CRC decisions after a run
  closed.
- **For package 10:** the host rule of the start check, which admits only T3 Code.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    2 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

All findings of the internal review are incorporated.

- **Error cases, Important:** `open` took the guard before the start check and so wrote before a refusal.
  The check now runs first and without a write.
- **Error cases, Important:** a planned package whose plan became unusable had no way forward. The
  operation `package-reject` and a check of the approval view at the record were added.
- **Architecture, Important:** nothing linked a ledger to its dispatch. The ledger field
  `conceptDispatch` does, and it also fixes the checkout.
- **Architecture, Important:** the limit for the deep review had no carrier, and skipping that review
  contradicted row P-DPR. The limit now stands in `concept-run-rules`, and the row names the exception.
- **Architecture, Important:** the claim could be keyed by a caller-stated repository. It now uses the
  identity the helper derives.
- **Scope, Note:** two ledgers per package refine a decided point of the concept. The approval view now
  says so.
- **Maintainability, Note:** the glossary terms had no definitions, and "Run record" was already used.
- **Error cases, Note:** a blocked start now names the run ID of an own claim without a record.
- **Error cases, Note:** the order of implementation claim, dispatch receipt and ledger is fixed.
- **Testability, Note:** the accepted provider values are named.

## Open points

- No open points.

## Build completion

**Result:** A concept run has a run record, claims and dispatches of its own. The observer hands out a
ready work package, a launched thread plans it without a question, and the observer collects the plan.
No workflow opens a run yet: `autopilot <concept-file>` stays a usage error until package 6.

**Architecture decisions:** as planned, recorded in `docs/adr/concept-run-record.md`. The logic is in
`src/scripts/concept-run-core.mjs`, the thread's workflow in `src/shared/autopilot-concept-package.md`,
the second envelope form in `src/shared/unattended-planning-package.md` and the concept check in
`src/shared/concept-plan-check.md`.

**Clarified during the build:**

- The time of the run approval is read with the receipt reader of `plan-approval-core.mjs` and judged
  by its `decideReceipt`. `verify` accepts `includeReceiptSnapshot`, which the plan named, only for
  migrations.
- An ended thread whose dispatch receipt is damaged loses its dispatch, as with a damaged ledger. The
  damaged file stays and blocks a second use. A receipt path the runtime guard refuses never counts
  as lost.
- A reader that meets the run record, a claim or an observer approval while it is being replaced
  reads it again, at most five times in all, and then refuses.
- When the reviewer of the concept check gives no valid answer, the deep review still runs and the
  open point stays blocking.
- `ledger-prune` keeps a planning ledger while its concept run is open or its record is unreadable. A
  missing record keeps nothing.

**Affected files beyond the plan:** `build-lib.mjs` (registers the new spawn site),
`src/scripts/plan-approval-core.mjs` (exports its receipt reader),
`src/scripts/runtime-file-primitives.mjs` (reports a file replaced during a read),
`src/shared/scored-decisions.md` (row S-DPR names the exception of row P-DPR),
`docs/developer-guide/subagent-progress-coverage.md`, and the contract tests for planning batch, Issue
Buddy and scored decisions.

**Validation:** The full suite ran before the review corrections with `--test-concurrency=9`: 9,887
tests, 9,868 passed, 0 failed, 19 skipped, together with the format check, the build and the
distribution suite. The corrected state passed the same three checks and every test file that depends
on the corrected sources: 7,546 test results in two runs, 0 failed, 19 skipped; one file ran in both.
The complete suite did not run again on the corrected state.

**Real run on T3 Code:** 2026-12-28, T3 Code 0.1.18, provider Claude, `full-access`, in a disposable
local repository with a two-package test concept that the maintainer approved. The build under test
contained every correction.

- The launched thread "autopilot run 1 (non-interactive) concept-run-acceptance#1" planned package 1
  in 4 min 34 s without a question. Both concept checks returned `within-concept`, and the deep review
  approved the plan without a finding or open point.
- The plan carries `**Concept package:** 2026-12-28-shouting-greeting#1` and
  `**Base branch:** origin/integration`. The observer collected it as `planned`.
- The second thread "concept-run open refusal concept-run-acceptance" got `CONCEPT_CLAIMED` with the
  holder while the run was open.
- Not exercised: a scored decision, a plan outside the concept, and a launch on Codex.

**Eval evidence:** `pnpm eval all verify` exits 0 and reports stale evidence. Recording new evidence
is a separate decision.

**For later packages:**

- The integration branch gained the T3 probe results after this plan was approved. The concept now
  also requires the starting thread to belong to the repository's T3 project and, with Codex, to have
  been opened by the user. `start-check` does not check either; package 6 must before it opens a run.
- `dispatch-launched` takes no `package`; the dispatch ID names it.
- The final confirmation of a pull request is still read once. A read during its replacement refuses,
  and the next read succeeds.

## Review findings

**Date:** 2026-12-28
**Reviewer:** Node.js reviewer: one full review, a re-check with a full pass on the corrected runtime
files, and a last check of the final correction

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     6 |
| Open / Not implemented |     0 |
