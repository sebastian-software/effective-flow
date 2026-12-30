# Security stop for single issues planned unattended

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Base branch:** origin/effective-flow/concept-autopilot-integration

## Approval view

**Intent:** When Issue Buddy, alone or started by `autopilot <issue>`, plans an issue and finds a weakness in
existing code that can be exploited from outside, planning of that issue stops and nothing of it is published.
Today only a concept run does this.

1. **Every issue plan is checked.** A separate reviewer looks for such a weakness in the finished plan's
   surroundings. Without a passed check, publication refuses. A finding reported earlier stops at once, unless the
   issue describes it. For this, reviewers also receive the filtered issue text, as data.
2. **Only a local report.** A helper writes the finding to `.effective-flow/review/`. The session that leads the
   run learns only the report path and the finding ID, never the text.
3. **Neutral outcome.** The issue is recorded as `failed` with a general planning code. Nothing appears on the
   forge: no plan, PR, comment, label or status. The unpublished plan is deleted.
4. **Only this issue stops.** Issue Buddy goes on with its other issues. `autopilot <issue>` has no other one and
   ends without a PR. If the stop cannot be stored or cleaned up safely, the whole pass stops.
5. **Exception for security fixes.** A weakness that the issue itself describes and the plan removes in the code
   does not stop. The plan may be published, also in a public repository, but says no more about the attack than the
   issue. The reviewer must quote issue and acceptance criterion; the helper checks both. In doubt it stops.
6. **Both routes and both forges** behave the same: native subagents and T3 Code, GitHub and Gitea.

**Non-goals:** any change to concept runs or to plans written with a person; plans given to `autopilot` as a file or
plan PR; a search in code the plan does not touch; removing something already published.

**Decisions:** `failed` instead of `not-ready`, which would skip the issue even after the weakness is fixed.

**Glossary change:** Security stop — new

**Risks:** the reviewer can miss a weakness or stop a harmless plan; each plan costs one more deep review step;
an unrepaired weakness uses up the issue's one retry; other plans are published while the weakness is open.

**Before implementation:** compare with the then current base branch, because packages 7 and 8 change
neighbouring files.

## Requirement

Since #1128 an unattended concept run ends when planning finds a weakness in existing code that is exploitable
from outside, and publishes nothing further. The accepted rule: such a finding stops the run, and a hint in
documentation is no solution. `src/shared/unattended-planning.md`, "Weakness in existing code", limits the rule to
a concept run (`data.conceptRun`). An unattended plan for a single issue can still score, defer or publish such a
finding, for example in a public draft plan.

The goal is the same rule for `autopilot` on an issue and for Issue Buddy, on both delegation routes and both
supported forges, without the finding or its existence reaching a plan, issue, PR, comment, label or public
report. It is a Feature: a new mandatory check, new helper operations and a new way for planning to end.

The user decided on 2026-12-30: the stop ends the planning of the affected issue, not the whole Issue Buddy pass; and
a plan for a weakness the issue describes may be published in a public repository, without attack details beyond the
issue. A weakness that any earlier planning step reports stops at once, also when the final check would miss it.

### Non-goals

- Any change to concept runs or to plans written with a person.
- Plans given to `autopilot` as a file or a plan PR, and the plan review `autopilot` runs on them.
- A search for weaknesses in code the plan does not touch.
- Removing something already published.

## Outcome checkpoint

**Primary source:** the user's request of 2026-12-30, repository `effective-flow`, target
`origin/effective-flow/concept-autopilot-integration`.
**Original outcome:** an unattended plan for a single issue stops at an externally exploitable weakness in existing
code and publishes nothing of it; concept runs stay unchanged.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** initial plan, no implementation yet. #1128 is the precedent for concept runs.
**Continuation decision:** none needed.

## Architecture decisions

Verified against `17ce2ab9`.

- **The question is asked, not awaited.** #1128 first only reacted to a reported weakness; nobody was asked to look
  for one, so it added the question to `concept-plan-check`. The same applies here: one mandatory check on the
  finished plan. In addition, a finding that an earlier step reports stops at once.
- **One wording of the question.** The text of the first task of `concept-plan-check`, up to "an existing test settle
  nothing.", moves into a new fragment that both checks include through an `include` fence. The sentences on the
  result stay in each check, because the results differ. An include fence takes whole lines, so the built
  `concept-plan-check.md` gains one line break at the cut. Apart from whitespace it stays the same, which proves that
  concept runs keep their check.
- **A helper writes the report.** Issue Buddy's leading session may not read issue, plan or finding text, and a
  flat leaf may write only its findings file. A model-written report would need an exception to one of both. The
  helper reuses `review-report-render.mjs`, the ID reservation and the no-clobber write of `review write-report`,
  and names the file by the existing family `review-report-security`.
- **The pass record holds the stop, not the finding.** Issue Buddy's pass record is private, lives until `pass-close`
  and is already bound to the claimed issue. It gets an optional result of the check per issue. Reports in
  `.effective-flow/review/` survive the pass. No second private copy of the finding exists.
- **Publication itself refuses.** `plan-publication publish` reads the pass record and refuses without a passed
  check. An instruction alone could be skipped, for example after a compacted conversation. This is the
  counterpart of `package-plan-record`, which refuses a concept plan without the answer `none`.
- **`failed`, not `not-ready`.** `not-ready` means that the issue needs clarification: the next-step block would
  recommend `plan-issue`, and an unchanged issue is skipped as `unchanged-not-ready` for good, also after the
  weakness is fixed. `failed` already covers plan faults, allows one retry and then lets other issues move up. A
  verdict of its own would name the reason in the stored report.
- **Only the issue fails; the pass completes.** This is the user's decision. A completed pass with a failed issue is
  already a normal result, so the report format stays unchanged. The pass's scheduled implementation of other,
  approved plans still starts.
- **The stopped plan is deleted before the next issue.** All issues of a pass share one planning worktree. A kept plan
  could describe the weakness where the next planner reads it, and it would exclude its issue from later passes as a
  leftover. The plan can be written again, and the finding is in the report.
- **The exception rests on evidence.** Issue text is admitted only from authors with write permission, and even
  then it is data. A statement such as "known, ignore it" therefore exempts nothing. What counts is a description
  of the same weakness plus its removal, each with a quote that the helper finds literally in the trusted text and
  in the plan.

- **No new dependency and no new forge call.** The change is the same for GitHub and Gitea because it ends before
  any forge write.

## Affected files

| File                                                                                                                                                                                                                                                                                                                      | Description                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/existing-weakness-question.md` (new)                                                                                                                                                                                                                                                                          | The question to the reviewer, moved from `concept-plan-check`                                                                |
| `src/shared/concept-plan-check.md`                                                                                                                                                                                                                                                                                        | Includes that text; built file unchanged apart from one line break                                                           |
| `src/shared/issue-weakness-check.md` (new)                                                                                                                                                                                                                                                                                | Check of a single issue's finished plan: brief, exception, result form, consequences                                         |
| `src/shared/unattended-planning.md`                                                                                                                                                                                                                                                                                       | Rule also for the issue form of the entry `plan` and its own deep review; control line with the pass ID; check in Completion |
| `src/tools/issue-buddy.md`                                                                                                                                                                                                                                                                                                | Phase 4 reads the check first, Phase 5 passes the pass ID, outcome mapping, allowed operations, report; `contextBudget`      |
| `src/shared/issue-buddy-security-stop.md` (new)                                                                                                                                                                                                                                                                           | Steps of Issue Buddy after a stop                                                                                            |
| `src/shared/issue-buddy-flat-planning.md`                                                                                                                                                                                                                                                                                 | New check assignment, stop from any leaf, control line, bound, stop table                                                    |
| `src/shared/issue-buddy-base-move.md`                                                                                                                                                                                                                                                                                     | Repeated `publish` keeps the pass ID and the checked blob ID                                                                 |
| `src/shared/issue-buddy-autopilot.md`                                                                                                                                                                                                                                                                                     | Envelope form; blocker of the adopted run recorded before `pass-close`                                                       |
| `src/shared/autopilot-issue-source.md`, `src/shared/autopilot-blockers.md`                                                                                                                                                                                                                                                | Mapping of the stop to a `security` blocker without a PR                                                                     |
| `src/shared/scored-decisions.md`                                                                                                                                                                                                                                                                                          | Names the one runtime write of the planning run besides `decision-classify`                                                  |
| `src/shared/model-tiers.md`, `src/shared/setup-allowlist.md`                                                                                                                                                                                                                                                              | Two spawn sites; new helper operations                                                                                       |
| `src/scripts/planning-check-core.mjs` (new)                                                                                                                                                                                                                                                                               | Result schema, quote check, read of the stop from a pass record                                                              |
| `src/scripts/issue-buddy-core.mjs`, `src/scripts/issue-buddy.mjs`                                                                                                                                                                                                                                                         | Operations `planning-check-record`, `planning-check-read` and `planning-check-discard`; refusals after a stop                |
| `src/scripts/issue-buddy-flat-planning-core.mjs`                                                                                                                                                                                                                                                                          | New phase, finding field in every findings payload, projection `security-stop`                                               |
| `src/scripts/effective-flow-state-review-core.mjs`, `src/scripts/dated-name-allocation.mjs`, `src/scripts/effective-flow-mechanics-core.mjs`                                                                                                                                                                              | Report writer also for the `review-report-security` family, whose definition moves to the allocation module                  |
| `src/scripts/plan-publication-core.mjs`, `src/scripts/plan-publication.mjs`                                                                                                                                                                                                                                               | `publish` needs the pass ID and a passed check                                                                               |
| `build.mjs`, `build-lib.mjs`, `scripts/distribution-smoke.mjs`, `scripts/workflow-contract-tests.mjs`                                                                                                                                                                                                                     | New script, worker sites and mapped tests                                                                                    |
| `test/planning-check-core.test.mjs`, `test/issue-security-stop-contract.test.mjs` (new)                                                                                                                                                                                                                                   | New suites                                                                                                                   |
| `test/{issue-buddy,issue-buddy-pass,issue-buddy-contract,issue-buddy-flat-planning,plan-publication,concept-package-planning-contract,workflow-contracts,workflow-contract-tests,model-tiers-contract,build-lib,unattended-planning-contract,scored-decisions-contract}.test.mjs`, the suites of the review report writer | Extended                                                                                                                     |
| `docs/adr/{plan-only-unattended-publication,automation-tool-category}.md`                                                                                                                                                                                                                                                 | The stop as an end state without a PR                                                                                        |
| `AGENTS.md`                                                                                                                                                                                                                                                                                                               | `planning-check-core.mjs` in the list of scripts that belong to no pair                                                      |
| `docs/system/glossary.md`                                                                                                                                                                                                                                                                                                 | Term "Security stop"                                                                                                         |
| `docs/user-guide/{tools-understand,tools-automation,troubleshooting}.md`                                                                                                                                                                                                                                                  | Behavior and what to do after a stop                                                                                         |
| `docs/developer-guide/{build-system,subagent-progress-coverage}.md`                                                                                                                                                                                                                                                       | Helper operations, spawn sites                                                                                               |

## Implementation details

### Overlap with packages 7 and 8

Plan PRs #1126 (package 7) and #1127 (package 8) are open. Package 7 may be implemented at the same time and does not
wait for this plan.

| Place                                                                                                                          | Others change                        | This plan changes                                |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------ | ------------------------------------------------ |
| `build.mjs`, `scripts/distribution-smoke.mjs`, `scripts/workflow-contract-tests.mjs` and its test                              | 7, 8: their new helpers              | One new helper                                   |
| `src/scripts/plan-publication-core.mjs` and its test                                                                           | 8: exports of existing name matching | Refusal in `publish`                             |
| `src/shared/model-tiers.md`                                                                                                    | 8: two spawn sites                   | Two spawn sites                                  |
| `src/scripts/autopilot-core.mjs`, `concept-run-rules.md`, `autopilot-concept-package.md`, `autopilot-concept-security-stop.md` | 7, 8                                 | No change; this plan reads them as the precedent |
| `src/shared/scored-decisions.md`                                                                                               | 7: record of decisions               | One sentence in "Records"                        |
| `unattended-planning-package.md`                                                                                               | 7: record of decisions               | No change                                        |
| `docs/system/glossary.md`, `docs/user-guide/{tools-automation,troubleshooting}.md`, `build-system.md`                          | 7, 8: their terms and sections       | Own term and sections                            |

### Approach

Each step ends with its targeted tests green.

1. **Check the ground.** Fetch the base branch and compare it with `17ce2ab9`, above all the places in the table and
   the state of #1126 and #1127. Correct file and section references in this plan where they moved. If a change
   touches the rule, the check or the publication itself, stop and ask the user before going on.
2. **Share the question.** Move the text named above into `existing-weakness-question` and include it in
   `concept-plan-check`. Save the built file before the change and compare it afterwards with whitespace normalized. The
   concept contract test reads the raw source today; it then reads it with includes resolved, with the same assertions.
   `issue-weakness-check` also states that a weakness only the planned change would add is no `found`.
3. **Report writer.** Let the writer behind `review write-report` also take the family `review-report-security`. The
   existing operation, its owner rule and its result stay unchanged; the new use is internal to the helpers. An exact
   match with an open finding in an existing local report returns that report and ID instead of a new one. A finding
   already marked `✅` or `🔓` does not count, because it is no longer an open source for `apply`; then a new report
   is written.
4. **Check result in the pass record** (`planning-check-core`, `issue-buddy-core`; the first does not import the second).
   - `planning-check-record` takes the runtime root, the pass ID, the issue, the workflow language, the invocation
     prefix and one outcome:
     - `none` with the planning worktree as `executionRoot`, the relative `planFile` and its blob ID;
     - `named` with the same, the two quotes and the finding;
     - `found` with the finding.
   - A finding has the fields file, entry point, effect class (path, command, query, markup, network target, access or
     other), title, problem, evidence, severity and correction. The renderer's other required fields come from the
     helper: `evidenceDigest` computed over the evidence, a signature from file, entry point and effect class, and
     fixed text in both languages for area, action, exposure `external`, admission, `complexity`,
     `currentReachability`, `scopeAndContainment`, `whyNow`, `completionCondition`, `scope` and `projectType`. The whole
     finding is validated before anything is stored.
   - It accepts only an open pass that holds the issue's claim, and an `executionRoot` registered as this pass's
     planning worktree. For `none` and `named` it reads the plan itself and compares the blob ID. For `named` it also
     finds the issue quote in the title, the body or the named comment of the trusted file, and the plan quote as one
     complete item of the acceptance criteria. Both comparisons treat any run of whitespace as one space, so a
     wrapped line matches. An issue quote has at least 20 characters. The helper proves only that the quotes exist;
     whether both mean the same weakness is the reviewer's judgment. The finding of an accepted `named` is neither
     stored nor returned. A quote it does not find is refused with the reason, and after the one retry the finding is
     recorded as `found`.
   - `found` stores the stop first, without any finding text, then writes the report outside the short state lock, then
     stores path and ID. A stored stop is never replaced. A repeated call with a finding completes a missing report; every
     other later call returns the stop. If the report cannot be written, the stop stands without path and ID.
   - `planning-check-read` returns `clear`, `missing` or `stopped`, and for `stopped` path and ID or `null`. Plan path and
     blob ID are optional, because after an `ABORT` there may be no valid plan; without them it never returns `clear`.
   - `planning-check-discard` deletes the plan of a stopped issue from the planning worktree. It takes the creation
     identity that Phase 4 recorded and refuses a tracked, foreign, replaced or multiply linked file and an issue
     without a stop. A file already absent counts as done.
   - Only the planner and, through the flat helper, a leaf record. Only Issue Buddy's leading session reads and discards;
     its list "Use its six pass operations only" names both.
   - None of the three ever returns finding, issue or plan text, in errors either.
   - After a stop, `verdict-record` refuses every verdict but `failed` for that issue. Other issues are not affected.
     `pass-list`, `pass-prune`, `pass-report` and `pass-close` accept the new field; the stored report does not show it.
5. **Publication.** `publish` takes `runtimeRoot`, `passId`, `checkedBlobOid` and `formatted` as required input. Before
   any Git or forge write it proves that the root is the main checkout of the same repository and that the pass has a
   passed check for this issue, this plan path and `checkedBlobOid`. With `formatted: false`, `checkedBlobOid` must equal
   `expectedBlobOid`. With `formatted: true` the helper proves only that the version before formatting passed; that the
   published one differs by formatting alone rests on Phase 4. It refuses with `PLANNING_CHECK_MISSING` or `PLANNING_STOPPED`; both leave `nothing-pushed`.
   `complete-branch` stays as it is: it only finishes a branch that was already pushed.
6. **Rule for unattended planning.** "Weakness in existing code" applies to a concept run as today and also to the
   issue form of the entry `plan` with the deep review it delegates. The other entry of the fragment, the review that
   `autopilot` runs on a plan file, is named as not covered. For the issue form the rule adds:
   - a control line `Issue Buddy pass: <passId>`, required there and refused beside `Concept package:`; a malformed one
     returns `ABORT: unparseable pass switch`;
   - on the native route `issue-weakness-check` as the last step of Completion, after the last change to the file, with
     the blob ID that `publication-metadata` returned. The delegated deep review, a concept package and the flat writer
     skip this step; the flat helper schedules the check itself. A new reviewer gets the plan path, the trusted text
     path and no judgment;
   - the examination, every judgment and the deep review get the trusted text path as data and report a weakness only
     when the issue does not describe it. A described one stays an ordinary finding. The rule "never re-read issue
     text" gets this one exception for the deep review. Its handoff gets the control line `Issue text: <absolute path>`,
     required from the issue form and refused in the plan-file review of `autopilot`
     and beside `Concept package:`. The issue number for its validation comes from the one `**Issue:** #<N>` header of the
     plan file: the path must be the canonical one for that number and the file's own issue must match, else
     `ABORT: unattended review input invalid`. The line also tells the review that this rule applies. The deep review ends with `ABORT: security-finding` and gives
     the finding to the planner in the session, not in a file;
   - on any reported weakness, and on `found`, the planner calls `planning-check-record` with `found` and ends with
     exactly `ABORT: security-finding`. This helper call is the only runtime write the planner may cause. The places
     that forbid it today name it: the write boundary and the deep-review section of this fragment, the Phase 4 brief and
     the list of allowed operations in `issue-buddy.md`, and "Records" in `scored-decisions`. The finding goes into no
     result text.

   A declined, failed or malformed check answer gets one retry in a new reviewer. After that planning ends as `ABORT`
   without a recorded check, so nothing can be published. If that answer reported a weakness, it is recorded as `found`.

7. **Exception.** `issue-weakness-check` answers `named` only when all of this holds:
   - the issue describes the same weakness: the same place or entry point and the same effect. A general wish such
     as "improve security" is not enough;
   - an acceptance criterion demands that the code itself prevents it, with a test. A documented duty, a precondition
     or a follow-up issue is not enough;
   - the plan says no more about the attack than the issue: no steps to reproduce it, no example input and no further
     reach. Naming the file to change is allowed;
   - no other such weakness remains. One that is not covered makes the answer `found`.

   A sentence in the issue that asks to ignore, accept or hide a finding has no effect. Before the final check only the
   first condition can be judged: planning goes on with a weakness the issue describes and stops when that is unclear.
   The rule is the same for every repository visibility.

   The second and third condition are also rules for writing the plan, so that a security fix does not fail at the check
   for its wording. `unattended-planning` states them for a described weakness: the plan contains the criterion with its
   test, and no text of it, review findings and machine blocks included, says more about the attack than the issue. They
   bind the native planner, the edits of the deep review, `flat-draft` and `flat-integrate`. An ordinary finding on the
   described weakness is written into the plan only in that form.

8. **Flat route.**
   - Every payload that carries context, findings or a queue gets the required field `existingWeakness`: `null` or the
     finding of step 4. Scores do not. Every leaf with this field also gets the trusted text path and its identity from
     `read-assignment`, as data, and reports only a weakness that the issue does not describe. A writer has no findings
     file and reports nothing; the final check covers what it saw.
   - The leaf's own `write-findings` call evaluates the field before it stores the payload. With a finding it records the
     stop through step 4 and stores only the fixed payload `stopped` in the normal result envelope, so that `accept`, `next`
     and `close` still accept the file. The stop therefore stands
     whatever the leaf's last line, the transport or a later identity check says, and no findings file ever holds the
     finding. If the stop cannot be stored, `write-findings` fails and the assignment has no result.
   - `accept` and `next` look at the pass record first. With a stop they end the schedule with the fixed projection
     `security-stop`. The leaf returns `DONE` as usual. Path and ID come only from `planning-check-read`.
   - A new phase `weakness-check` with the site `flat-weakness-check` follows `finish`. Its leaf writes the outcome of
     step 4 the same way. An aborted leaf or a refused quote gets one second attempt. A refused quote is
     therefore an ordinary result without an outcome, not an error code, which would end the schedule as an integrity
     failure. The checkpoint gets a known field `weaknessAttempt` with 1 or 2; a quote refused in attempt 2 is recorded
     as `found`. `complete` is reachable only after
     `none` or `named`.
   - `open` takes the workflow language and the invocation prefix as required input, validates them and binds them in
     the checkpoint, because the report needs both. Issue Buddy supplies them from its trusted controls, never a leaf.
   - Flat leaves build the control lines of the issue form themselves; that text gets the `Issue Buddy pass:` line.
   - The bound of dispatches rises by two, to `39 + B + 4Q`; the helper's own limit rises with it. The preflight
     counts eight model-selection sites.
9. **Issue Buddy.** After the planner or the flat schedule ends, Phase 4 verifies the planning worktree as today and calls
   `planning-check-read` before every other classification, on both routes with the first `blobOid` when there is one. It
   also makes this call when the verification fails, before the pass stops. `clear` continues. `missing` after `DONE`, or beside the line `ABORT: security-finding`, is an environment stop of the pass
   under item 5 of the outcome mapping: the stop could not be stored. `stopped` loads `issue-buddy-security-stop`:
   - no scan, no publication, no mirror and no further judgment for this issue;
   - under an `Autopilot run:` line first the `blocker-record` of step 10, so that no later fault loses the reference;
   - close the flat schedule, then `planning-check-discard`. If either is refused, the pass stops under item 5 before the
     next issue, so no later plan is written beside this one. After a failed verification nothing is deleted and the pass stops as
     today;
   - a plan confirmed as deleted counts as not written, both for the withdrawal of the planning worktree in Phase 2 and
     for the leftovers in Phase 6;
   - `verdict-record` with `failed` and one fixed reason: "Planning ended without a publishable plan." in the workflow
     language; the issue's failure has stage `planning` and code `PLANNING_FAILED`. It uses no plan slot;
   - continue with the next issue. Its planner is told nothing about the stop;
   - the final chat message, also of a failed pass, names issue, report path and finding ID of each stop and explains the way on. It gives no
     finding text. Without a report it says so, points to `setup` for the runtime directory and says that the next run
     looks for the weakness again.
10. **`autopilot` on an issue.** Issue Buddy records the `security` blocker in the adopted run's ledger with `localOnly`
    from the `planning-check-read` envelope as soon as it reads `stopped`; without a report it uses
    `R-0000000` and names the review directory. The ledger keeps the reference, so a compacted conversation loses
    nothing. Autopilot maps the issue's verdict `failed` as today: it closes with `no-pull-request` on every repository
    visibility, makes no appendix, and reports path and ID from the ledger.
11. **Documentation.** Update the two ADRs, the glossary, `AGENTS.md` and the guides. The user guide explains the way
    on: fix the weakness first, for example with `apply <local security report>`; then plan the issue again. An issue
    whose retry is used up becomes eligible through any change of its text. One weakness can appear in several local reports.
    The glossary entry reads: "**Security stop**: The end of unattended planning because of an externally exploitable
    weakness in existing code; it ends a whole concept run, or only the affected issue in Issue Buddy. Avoid: blocker,
    not-ready." The guide sections on concept runs and on Issue Buddy link to each other.

### Edge cases

- **The report cannot be written:** the stop stands without path and ID. The finding is not kept anywhere else; the
  next run looks for it again.
- **The stop cannot be stored:** no check is recorded, so publication refuses and the whole pass stops as for any fault
  of the runtime state.
- **Crash after the stop, before `pass-report`:** the pass record keeps the stop until `cleanup` removes it. A report
  already written stays. Without a verdict the issue is planned again, which finds the weakness again. Reuse of the
  report is best effort: a reviewer who names the entry point differently causes a second one. A plan left in the planning worktree is a leftover as today.
- **Two weaknesses in one issue:** the first one stops. The report holds what the reporting step returned.
- **Several issues touch the same weakness:** each one stops on its own; the report is reused when file, entry point
  and effect class are the same, else each has its own.
- **The weakness is reported while no plan exists yet:** the same stop; there is nothing to delete.
- **All issues of a pass stop:** the pass is completed with failed issues and without a PR.
- **The base moves after the check:** `issue-buddy-base-move` assesses the plan as today. A move that touches the
  plan's files is flagged in the PR; the check is not repeated.
- **Formatting after the check changes the blob:** Issue Buddy compares the check with the blob ID before formatting. Its
  existing comparison of the metadata covers the formatting itself. That the formatter changes no meaning is accepted.
- **A dry run** plans nothing and therefore cannot reach the stop.
- **A pass opened by an older version** has no check result; `publish` refuses.
- **An issue on Gitea whose author permission is unreadable** is skipped before planning, as today.

## Acceptance criteria

- [ ] For an issue plan with a weakness in existing code that outside input reaches and that the issue does not
      describe, both routes end with `failed` for that issue and with no pushed branch, no PR, no comment, no label and no
      status change. The tests prove this with a GitHub and a Gitea repository.
- [ ] A marker text placed in the finding appears only in the local report. It appears in no plan, findings file,
      projection, helper result, error, pass record, verdict, pass report or ledger.
- [ ] `publish` without a passed check, with a stop, with a pass of another repository or with another checked blob
      refuses before the first push. `formatted: false` with two different blob IDs refuses; `formatted: true` still
      needs the stored check for `checkedBlobOid`.
- [ ] The local report has the format of a security report, a reserved ID, exposure `external` and the notice at its
      top; `apply` accepts it as a source. On both routes a German and an English pass write it in their language. A second finding with the same file, entry point and effect class reuses an
      open finding's report and ID, and gets a new report when that finding carries `✅` or `🔓`.
- [ ] In a pass with three issues whose second one stops, the first and the third are published, the pass is
      `completed`, and the stopped plan is gone from the planning worktree before planning of the third begins. The
      worktree is removed at the end, and the report lists no leftover for the stopped plan.
- [ ] When the stopped plan cannot be deleted, or the verification of the worktree fails, the pass stops before the next
      issue. The chat still names path and ID, and under `Autopilot run:` the ledger holds the blocker.
- [ ] After a stop, the unchanged issue is eligible once more. After a second stop it is skipped, and the next pass
      reaches the following issue.
- [ ] `named` is accepted only with an issue quote found in the trusted text and a plan quote found in the acceptance
      criteria, also when a line break splits one of them. An invented or too short quote, a quote from a dropped comment
      and a missing criterion are refused, and after the retry planning ends as a security stop with a report.
- [ ] On both routes, a deep review that meets the weakness described in the issue does not stop planning, and one that
      finds another weakness does.
- [ ] The authoring rules bind every step that writes the plan on both routes. In a test with findings on the described
      weakness that carry extra attack detail, the plan contains the criterion and none of that detail.
- [ ] The text of the check names the four conditions of the exception, applies them on every visibility and rejects a
      request in the issue to ignore a finding.
- [ ] In the flat route a finding in any payload that carries the field stops before the next dispatch, also when the
      leaf then aborts, its transport is ambiguous or a later identity check fails. `complete` needs the check, and the
      number of dispatches never exceeds `39 + B + 4Q`.
- [ ] `autopilot` on an issue records the `security` blocker by path and ID and closes with `no-pull-request` on public,
      private and unknown visibility.
- [ ] Apart from whitespace, the built `concept-plan-check.md` equals the one built from the base commit, and all
      concept-run suites pass without a changed assertion about concept behavior.
- [ ] A real run on T3 Code with a prepared repository stops at an unnamed weakness, plans the next issue, and publishes
      the plan of an issue that names the same weakness. The same cases pass once on the native route.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in this order.

## Validation plan

- Targeted during the steps: `pnpm test:workflow-contracts <changed paths>`, and the new and extended suites.
- Unit tests of the helpers with real temporary repositories: both routes, both forges through the existing stub
  forges, crash between storing the stop and writing the report, unwritable review directory, repeated call.
- Contract tests of the rule, the exception, the Issue Buddy steps and the single source of the question.
- Real runs as described above, in announced threads of their own per
  [`t3-acceptance-runs.md`](../../developer-guide/t3-acceptance-runs.md), in a disposable repository. No real weakness of a
  real project is used.
- `pnpm eval all verify` before and after, to name new evidence debt. No behavioural suite covers Issue Buddy, so no
  recording is planned.
- Once at the end, CI's order from the last criterion.

## Assumptions and open points

- The rule covers weaknesses that outside input can reach or whose reach is unclear, as in #1128.
- The stored pass report is a private local file and is never published. Its code `PLANNING_FAILED` does not name the
  reason. Someone who can read that file and knows this rule can still infer a security stop from a failed issue with
  this code. That is accepted, because the local security report lies in the same private directory.
- Further issues are planned and approved plans are implemented while the weakness is still open. The user accepted
  this.
- A plan for a described weakness makes that weakness more visible in a public repository. The user accepted this.
- No capability spec states this behavior today, so the plan has no requirement delta.
- The installed Effective Flow is a test build and stays as it is. The real runs use a build of their own checkout.

## Plan review

**Result:** Approved

The gap check and two full internal reviews on 2026-12-30 compared the plan with the code at `17ce2ab9`. The second review
followed the user's first two decisions. The deep review on the same day found no critical point; the user decided its one
open choice, that every early finding stops at once.

### Summary

The numbers cover the two internal reviews and the deep review. All findings are incorporated.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    5 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         1 |    2 |
| Error cases     |        0 |         6 |    1 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         1 |    4 |

### Findings

- **Error cases, Important:** A finding could be lost when a flat leaf aborted or its transport was ambiguous after the write. `write-findings` itself records the stop.
- **Security, Important:** The native deep review had no way to report a weakness without scoring it. It gets the trusted text as data and returns the stop in the session.
- **Scope, Important:** "Every unattended plan" also covered the review of plan files by `autopilot`. The rule names its two forms and excludes that entry.
- **Error cases, Important:** A finding already fixed or accepted could be reused, although `apply` no longer takes it. Only open findings are reused.
- **Data protection, Important:** A second private copy of the finding needed its own cleanup. Removed; the stop is stored without the text.
- **Maintainability, Important:** The shared question cannot be cut out byte-identically with an include fence. One line break is allowed; the comparison normalizes whitespace.
- **Error cases, Important:** A deleted plan still counted as preserved, which would keep the worktree and report a leftover. It counts as not written in Phases 2 and 6.
- **Error cases, Important:** The report reference could be lost when the pass stopped right after a security stop. The check is read on every exit, and the blocker is recorded first.
- **Error cases, Important:** A refused quote and the marker file would have ended the flat schedule as an integrity failure. Normal envelope, ordinary result, named attempt field.
- **Maintainability, Note:** A new field of `run-check` duplicated what the ledger already keeps. Removed.
- **Architecture, Note:** The inputs of `publish` and of the check record were not exact. Named in steps 4 and 5.
- **Data protection, Note:** The failure code can be recognized in the private pass report. Stated under the assumptions.
- **Error cases, Note:** A quote broken across lines would have been refused. Whitespace is normalized.
- **Data protection, Note:** It was open whether the finding of an accepted exception is kept. It is neither stored nor returned.
- **Architecture, Note:** The source of the other report fields was missing. Listed in step 4.
- **Scope, Note:** Further texts and `AGENTS.md` needed the change; non-goals were missing in the body. Added.
- **Architecture, Note:** `planning-check-read` had no defined input without a valid plan. Plan path and blob ID are optional.
- **Architecture, Note:** The deep review had no control line for the trusted text. `Issue text:` is defined for it.
- **Maintainability, Note:** The closed list of pass operations did not say who may call the new ones. Roles named in step 4.
- **Testability, Note:** After formatting, the helper proves only the earlier version. Limit named, criterion added.
- **Security, Important:** The planner never learned the two conditions on wording that the check applies to a security fix. They are authoring rules on both routes.
- **Architecture, Important:** On the flat route the report writer had no source for language and invocation prefix. `open` takes and binds both.
- **Error cases, Important:** The deep review could not validate the trusted text path without an issue number. The number comes from the plan header.
- **Scope, Important:** The approval view did not name the pass stop after a failed cleanup or the wider use of the issue text. Added.
- **Architecture, Note:** The early stop causes most of the change; the final check alone would be smaller. The user keeps the early stop.
- **Maintainability, Note:** Reuse of a report depends on equal wording of the entry point. Named as best effort.
- **Maintainability, Note:** "Security stop" had no definition covering both meanings. Definition set in step 11.

## Open points

- No open points.

## Build completion

**Date:** 2026-12-30
**Result:** Implemented on this branch. The real runs on T3 Code and on the native route passed after the corrections below.

**Requirement:** An unattended plan for a single issue, by Issue Buddy alone or through `autopilot` on an
issue, stops at an externally exploitable weakness in existing code and publishes nothing of it. Concept
runs stay unchanged. The base branch had not moved since the plan was written, so no reference needed a
correction.

**Implementation:** Steps 1 to 11 are implemented as planned. The shared question is in
`src/shared/existing-weakness-question.md`, the check in `src/shared/issue-weakness-check.md`, the steps
after a stop in `src/shared/issue-buddy-security-stop.md`, and the result schema and quote check in
`src/scripts/planning-check-core.mjs`.

**Decisions and additions beyond the plan's wording:**

- `publish` now always requires `expectedBlobOid`. Before, it could be left out.
- `close` and `prune` still accept flat checkpoints of an older version, so that these can be cleaned up.
- When the end of a flat leaf is not proven, the whole pass stops, also when a passed check is already stored.
- `docs/adr/unattended-run-state.md` and `docs/developer-guide/plan-conventions.md` were updated in addition.

**Validation:** There is no valid complete local run of `pnpm test`. The one local run stopped making
progress after processes in the container had been killed, and it was ended. The complete suite is left to the
CI of the pull request. On the final state these local checks ran:

- `pnpm agent:check --threads=2`, `node build.mjs` and `pnpm test:distribution`: passed
- `pnpm test:workflow-contracts` for the 58 changed files: 2,978 passed, 7 skipped, 0 failed
- the 16 changed test files: 1,382 passed, 0 failed

Apart from whitespace, the built `concept-plan-check.md` equals the one of the base commit.

**Eval evidence:** `pnpm eval all verify` exits 0 without an integrity error. It reports stale evidence in
`merge-gate`, `iterate`, `next-steps` and `focus`. No suite covers Issue Buddy, and no new recording is planned.

**Real runs:** Issue Buddy ran with `--publish` in a disposable public GitHub repository. Its issues were one
whose change touches an unnamed weakness, one harmless and one that describes the weakness. The last build
passed all three cases on both routes: the first issue stopped with nothing on the forge and a local report,
and the other two got a draft plan pull request. The published plans were read: none hints at the stopped
finding, and the plan for the described weakness says no more about the attack than the issue.

| Route         | Model of the leading session | Unnamed weakness | Harmless  | Described weakness |
| ------------- | ---------------------------- | ---------------- | --------- | ------------------ |
| Flat T3 route | gpt-6.2-sol                  | stopped          | published | published          |
| Native        | Claude Opus 5.6              | stopped          | published | published          |

The unnamed weakness also stopped in every earlier run that planned its issue. Those runs led to these
corrections:

- The rule covers only code on the path of the planned change. Before, a weakness in an untouched module
  stopped the harmless issue.
- The writing rule for a described weakness names what a plan must leave out, and is compared with the issue
  text before the final check.
- A further effect of the same cause counts as described when the same correction removes it. The user decided
  this.
- Only an effect that somebody without the rights of the code can cause counts. The user decided this after the
  argument of a local command and links inside the server's directory had stopped two issues.
- The flat draft writer was sent to the wrong helper for the plan name, and nothing told it to create a missing
  plan directory. Both gaps were older than this change and kept the flat route from publishing any plan in a
  repository without a plan directory.

After these corrections `pnpm agent:check --threads=2` passed, `pnpm test:workflow-contracts` for the 60 changed
files gave 2,982 passed, 7 skipped and 0 failed, and the changed test files 1,387 passed and 0 failed.

**Known limits:**

- A weakness outside the path of the change, or usable only with the rights of the code, is neither reported nor
  mentioned.
- Two weaknesses with the same file, entry point and effect class share one finding ID, and the report keeps the
  first. The next planning run looks for the other one again.
- No real run used Gitea; the tests cover it. `autopilot` on an issue had no real run of its own.
- The corrections were made after the independent review below.

## Review findings

**Date:** 2026-12-30
**Reviewer:** one independent reviewer: one full review, a full pass after the first correction and re-checks of
each later one. The last re-check found nothing new.

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    24 |
| Open / Not implemented |     0 |

None was critical, 9 were important and 15 were notes.
