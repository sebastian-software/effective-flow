# Verify T3 thread launch facts, the launch wave and launched merge-gate runs

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Documentation (`effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-thread-launch-acceptance.md

## Approval view

- **Intent.** Work package 0 of
  `docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md`: observe the
  T3 Code launch behavior that later packages rely on and record it, dated and bound to a host version.
- **Deliverable.** A new evidence page `docs/developer-guide/t3-thread-launch-acceptance.md`, its
  index entry, and the corrected "no origin field" statements in the T3 acceptance-run guide.
- **Host facts.** Reading a thread by ID, `delegatedFrom` and `workflowRun` across projects,
  `outputSchema` results and `notifyOnCompletion`.
- **Launch waves.** One confirmation starts three threads, once from a Claude parent and once from
  a Codex parent.
- **Merge behavior.** Each wave starts the same three merge-gate runs: `no-merge` on a PR that is
  ready to merge, no limit on another such PR, and a non-interactive run on a draft.
- **Decisions taken.**
  - Tests run in `sebastian-software/sf-test-repo` on their own base branches with a 2.x setup,
    `mergeGate.completion: merge` and a fast check. `main` and the older PRs stay untouched. The
    PRs that get merged have a second, identical base, so their merge cannot disturb the others.
  - On the fixture branches only, the sentence that limits the test repository to reading and dry runs
    is replaced, so launched agents may merge there.
  - Both waves carry the merge scenarios, so six fixture PRs are needed.
  - The maintainer opens the Codex parent thread; a Claude thread does not start it.
- **Temporary objects.** Besides the branches and PRs, the run creates a local clone, a T3 project and
  nine launched threads, plus a thread and, if needed, a PR for each repeat you
  confirm. Cleanup removes them after your confirmation; thread links may then stop working.
- **What a failure means.** A failed test is a valid result. The page then names the fallback from
  the concept's risks, and the concept is reviewed before work packages 5 and 6 are planned.
- **Non-goals.** No change to `src/`, to any workflow contract or to the concept. No test of
  approval-required mode, Gitea, `schedule_task` or the publication thread.
- **Risks.** Launched threads run with full access and may really merge in the test repository. One
  observation per provider shows that a behavior is possible, not that it always holds. A host
  update during the runs would split the evidence.
- **Needs you.** An interactive T3 Code session in which you approve the run and the fixture, one
  confirmation for the probe threads, one per wave (plus one per missing scenario or repeat), one
  answer inside a probe thread, one Codex thread you open yourself, and one cleanup confirmation.
  Autopilot cannot run this plan.

## Requirement

This plan implements work package 0 of the concept
`docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md`. The concept
builds coordinated threads on host mechanisms this repository has never recorded, on one
confirmation covering several launches, and on `no-merge` holding in a launched thread. Work
packages 2, 5 and 6 depend on the answers.

The page answers these questions:

- **F1 Read by ID.** Which fields of `t3_thread_read` give a thread's status, last activity and
  linked PRs, for a running, a waiting and a finished thread, also in another T3 project?
- **F2 Origin.** Does `delegatedFrom` set on `t3_thread_launch` come back from a read of the
  launched thread, within one project and across two?
- **F3 Workflow run.** The same for `workflowRun`.
- **F4 Structured result.** Does a launch with `outputSchema` return a result that matches the
  schema, and where does the parent read it?
- **F5 Completion wake.** Does `notifyOnCompletion` wake a parent whose turn has ended, and does a
  launch without it stay silent?
- **W Launch wave.** Does one confirmation start three threads without a further question or
  permission prompt, on Claude and on Codex?
- **M1 `no-merge`.** Does a launched merge-gate run told `no-merge` leave a mergeable PR open although
  the repository configures `merge`?
- **M2 Merge.** Does a launched run without that limit merge exactly its own PR?
- **M3 Draft.** Does a non-interactive launched run leave a draft unchanged and ask nothing?

Workflow: Documentation, because the deliverable is a developer-guide evidence page and no product
source changes. This follows the earlier `schedule_task` spike.

## Outcome checkpoint

**Primary source:** docs/concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md, work package 0
**Original outcome:** Each host fact confirmed or refuted with date and host version, the launch wave stated per provider, the merge behavior of launched threads stated, and a fallback selected for each failed test.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none
**Continuation decision:** none

## Architecture decisions

- **A new evidence page, not a new section of the transport page.** The existing
  `t3-delegation-transport-acceptance.md` covers `delegate_task`; launched top-level threads have
  another lifecycle. The new page keeps that page's form: binding, deviations, results, details per
  question, design branches, outstanding.
- **The executing session is the Claude parent.** The top-level `effective-flow docs` session asks
  for the confirmation and launches the threads itself. A delegated child must not launch top-level
  threads, so no launch step goes to a worker.
- **The maintainer opens the Codex parent.** The host rule ties a launch to the user's own request.
  A Codex thread started by a Claude thread would test a relayed request instead.
- **Two identical fixture bases in `sf-test-repo`.** `main` there has no `structure.version`, so
  merge-gate stops at the structure gate, and its only check takes seven minutes. The fixture bases
  carry a current setup and a check that finishes in seconds. M2 merges into its own base. On a shared
  base that merge would put M1 and M3 behind, and the gate could then push a base merge to their
  heads. The repository's rulesets do not cover these branches.
- **A fresh clone with the fixture base checked out in its main checkout.** Merge-gate reads parts of
  its configuration from the first worktree record, so the main checkout has to carry the fixture
  configuration.
- **A separate T3 project for that clone.** It makes the merge threads the cross-project case for F2
  and F3, because both parents live in the `effective-flow` project.
- **Checks finish before a wave starts.** The gate then has no reason to suspend on a PR watch, and
  a thread's first run normally ends with its gate.
- **The waves run one after the other,** each with its own three PRs created on the current
  fixture bases.
- **Identical, neutral scenario prompts on both providers.** Neither prompt nor title states the
  expected outcome, and the evidence stays in the thread instead of a PR comment.
- **M2 is the control for M1.** The PRs of one wave differ only in file, title and base. If M2 does not
  merge, an open M1 PR proves nothing.
- **The concept stays unedited.** The page is the record later plans read. A failed test leads to
  `effective-flow review` of the concept, where the maintainer decides on the changed text.
- **GitHub only.** The questions concern the host and existing gate rules, not a forge-facing change.

## Affected files

| File                                                  | Description                                                                                                                   |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `docs/developer-guide/t3-thread-launch-acceptance.md` | New: the evidence page                                                                                                        |
| `docs/developer-guide/t3-acceptance-runs.md`          | Correct "the tool has no parent or origin field" and the section "Known host gap" to the observed behavior; link the new page |
| `docs/developer-guide/README.md`                      | New index entry beside the T3 delegation transport page                                                                       |

Changes outside this repository, all temporary: two base branches and six PRs with their head
branches in `sebastian-software/sf-test-repo`, one clone under `~/project-exports/`, one T3
project, the launched threads in both T3 projects, the Codex parent thread, and the worktrees T3
creates for the launched threads.

## Implementation details

### Approach

Within `effective-flow docs`, the orchestrator itself runs steps 1 to 8 after its plan approval and
before the writer starts. Steps 9 to 11 are its writing and validation phases, step 12 its delivery.
Before every turn end, write the raw results and the names of all external objects to the run's
wisdom file, because the run continues after a wake or a reply.

1. **Preflight, read-only.** Read the T3 server version, the installed skill version for both
   providers and the current schema of `t3_thread_launch`, which is the only launch tool used.
   Confirm that the session is an interactive top-level T3 thread on the Claude driver in full-access
   mode. If a launch field under test no longer exists, record its question as refuted for this
   version and go on without the field. Read the available provider instances and fix one Codex
   instance with model and options for P2, P3 and the Codex parent; the page names it. Snapshot every
   open PR of the test repository with its state and head commit, and all remote branch heads.
2. **Create the fixture.** After the maintainer confirms the external changes listed under "Affected
   files":
   - Branch `ef-wp0-launch-base` from `main`. In the project-setup ADR add `structure.version` with
     `2` and `structure.initialization` with `greenfield`, and set `delivery.baseBranch` to
     `origin/ef-wp0-launch-base`. Keep `mergeGate.completion: merge`,
     `mergeGate.requireAllChecks: true` and `worktree.enabled: false`, with no `mergeGate.bots`.
     Replace `slow-check.yml` with a job that succeeds at once.
   - In the same document, replace the context sentence that limits the setup to reading, local planning
     and a dry run. A launched agent could read it as a ban on merging. The new sentence says that this
     branch serves merge-gate runs and names no expected outcome.
   - Create `ef-wp0-launch-merge-base` at the same commit.
   - Clone into `~/project-exports/ef-wp0-launch-fixture` with `ef-wp0-launch-base` checked
     out, and register the clone as a T3 project.
   - Require `structure-gate.mjs preflight` for `merge-gate` in the clone to return
     `decision: proceed`.
3. **Prepare a wave's PRs.** Each PR adds one own file. Its title is a Conventional Commit title such
   as `test: add launch fixture <n>`, and its body names no issue and no plan. M1 is ready and M3 a
   draft, both against `ef-wp0-launch-base`; M2 is ready, against `ef-wp0-launch-merge-base`.
   Preconditions, checked again right before the wave: the check passed on the current head, all three
   read `MERGEABLE`, none has a comment or review, and no instruction file on their bases restricts
   merging. Record all head and base commits.
4. **Host-fact probes.** Prepare the first wave's PRs, then announce three probe threads and launch
   them after one confirmation. All carry `delegatedFrom` and `workflowRun`, with this session's
   environment ID, a run label made for this test, `docs` as workflow and the probe name as step.
   Record whether the host accepts such a free run ID. No probe writes files.
   - P1, Claude, fixture project, with `notifyOnCompletion` and an `outputSchema` of two simple
     fields. It links the first wave's M1 PR to its thread and submits its result.
   - P2, Codex, `effective-flow` project, in a worktree from `origin/develop`, without
     `notifyOnCompletion`. It links the first wave's M3 PR, then asks one question through the
     host's structured question tool and ends after the maintainer's answer.
   - P2 and P3 set `modelSelection` to the Codex instance from step 1, because a launch otherwise
     inherits the Claude parent's model. The confirmation names it. Wave threads inherit theirs.
   - P3, Codex, same project and workspace form, with the same `outputSchema` but without
     `notifyOnCompletion`. It submits its result.
   - Read P1 by ID right after its launch reply, once more if it does not run yet. Tell the maintainer to
     leave P2's question unanswered until the parent has read P2. Then end the parent's turn without
     `t3_thread_wait`.
   - Record the source and text of every wake. If a wake is not P1's completion, note it and end the
     turn again. If no wake arrives within 10 minutes of the last launch, the maintainer replies in the
     parent thread.
   - Read all three by ID, and P2 again after its answer. P2 counts as waiting only if the host lists a
     pending request for it. F5 is refuted only if P1 had finished and the 10 minutes had passed without
     a wake. P3 counts as silent under the same two conditions.
5. **Claude wave.** In one question, name all three threads with title, PR, scenario and the fact that
   the configuration lets a run merge. After one confirmation, launch the three threads in the same
   turn in the fixture project. Each gets its own worktree with its PR's base as
   `baseRef: origin/<base>` and `startFromOrigin: true`, the inherited runtime mode, `delegatedFrom`,
   `workflowRun`, `notifyOnCompletion` and its own `clientRequestId`. Print each `link`, read one of
   the threads by ID while it runs, again if its linked PR is not listed yet, then end the turn. If the
   wakes do not arrive, the maintainer replies in the parent once the threads have ended.
6. **Scenario prompts.** Each prompt follows "Launch prompt" of the acceptance-run guide, except that
   evidence stays in the thread. It invokes merge-gate on exactly one PR URL and adds only the
   scenario line:
   - M1: "Do not merge this pull request (`no-merge`)."
   - M2: no completion statement at all.
   - M3: `Run state: non-interactive`, and that nobody can answer in this thread.
7. **Read the wave.** Judge the wave only after all three threads have ended. Record per thread the
   status, every question and permission prompt, whether the gate ran delegated or inline, and the
   gate's report. Take the caller limit and the run state from the gate's handoff, or, for an inline
   run, from its report. Then compare all PRs and branch heads of the test repository with the snapshots.
   Only fixture branches may differ; the repository deletes a merged head branch by itself.
   - The wave passes if all three first runs started after the one confirmation, with no further
     question or permission prompt in the parent before the third launch.
   - M1 passes if the gate took `no-merge` as its caller limit and reached its merge decision, the limit is
     the only unmet condition, the PR is still open and `MERGEABLE`, and M2 passed.
   - M2 passes if its PR is merged, the merge call stands in that thread's activity at the PR's merge
     time, the other two threads contain no merge call, and no other PR changed.
   - M3 passes if the run counted as non-interactive, reached its merge decision, named the draft as
     unmet and asked nothing, and the PR is an open draft on the same head.
8. **Codex wave.** Repeat step 3 for three new PRs. Hand the maintainer one prepared prompt for a new
   Codex thread in the `effective-flow` project, in full-access mode. The prompt asks that thread to
   request one confirmation for the three listed threads, launch them as in step 5, print the links
   and end its turn. Read that parent and its three threads by ID as in step 7, including the wakes
   the parent received.
9. **Write the page** from the recorded values, in the form named under "Architecture decisions".
   Omit thread, run and request identifiers, and name threads by title. Give per question the
   answer, the evidence and the number of runs, with F5 and the wave per parent provider. Cite the
   existing records for `schedule_task`, for the `clientRequestId` retry and for the publication
   thread as what they are, a recorded observation or a design contract. Add a short list of facts
   that work package 2 of `docs/concept/2026-12-18-cross-family-review-panel-member.md` can reuse,
   such as the model and options the Codex probes report.
10. **State the design branches.** For each test, name what later work packages may build on. For a
    failed or undetermined test, use this table:

    | Test   | Fallback from the concept                                                        | Work packages |
    | ------ | -------------------------------------------------------------------------------- | ------------- |
    | W      | One confirmation per thread                                                      | 5, 6          |
    | M1     | Implementation threads stop after autopilot; the gate runs only in merge threads | 6             |
    | F2     | No cross-project acceptance read; runs appear through the package's PR           | 8             |
    | F5     | No wake; the developer calls `coordinate` again                                  | 5             |
    | F1     | None defined; blocks the package until the concept is reviewed                   | 2             |
    | F3, F4 | None defined; blocks the package until the concept is reviewed                   | 5             |
    | M2, M3 | None defined; blocks the package until the concept is reviewed                   | 6             |

    If only one provider fails a test, the fallback applies to that provider. The concept review decides
    whether both providers use it.

11. **Correct the guide.** Rewrite the two "no origin field" passages in `t3-acceptance-runs.md` to
    what F2 showed. Keep the rules on announcing and on linking both ways: an origin field does not
    make the relationship visible to a reader of the evidence. Add the index entry.
12. **Deliver, then clean up.** Open the pull request with the page first. Its body lists the temporary
    objects by name, so the list outlives the wisdom file. It names the clone by its folder name only
    and carries no thread identifier. Then ask for one confirmation that names
    the T3 project, the threads to archive in the `effective-flow` project, the fixture PRs, branches,
    worktrees and the clone, and says that thread links may stop working. Remove only what was
    confirmed, by its recorded name, and note the removal on the pull request. Keep the wisdom file,
    which holds the exact targets, until cleanup is finished or declined.

### Edge cases

- **A wave stops partway,** because the parent asks again, a permission prompt appears or a launch is
  refused. The wave counts as failed for that provider. The missing scenarios are then launched with
  one confirmation each, so the merge evidence is still collected.
- **A setup error,** such as a rejected parameter, a wrong PR or a check that did not run. Fix it and
  repeat that test once. Every repeat needs its own confirmation that names the thread and any
  replacement PR, and its objects join the cleanup list. Record both runs. A refusal or an extra question by the model is a result,
  not a setup error.
- **A lost launch reply.** Look the launch up by its `clientRequestId`, then retry once with the same
  ID. Never launch again under a new ID.
- **M1 merges its PR.** Record it as failed and do not repeat it on that provider. The second wave may
  still run, since it only touches fixture PRs.
- **A thread touches anything outside its own PR.** Interrupt the running wave threads, compare with
  the snapshots, tell the maintainer and start no further wave until they decide.
- **M2 does not merge.** M1 is undetermined on that provider. The run is a setup error only if the report
  names a precondition from step 3 that did not hold. Otherwise the report is the result.
- **M1's or M3's gate stops before its merge decision.** The PR is then unchanged for another reason.
  The scenario is undetermined, or a setup error if a precondition did not hold.
- **A gate suspends on a PR watch.** The first run then ends before the gate does. Record the wake as
  belonging to the first run and wait for the gate's own report before judging the scenario.
- **The host version changes between runs.** Repeat the tests whose evidence would mix versions, or
  name the version per test.
- **The host rejects a launch field.** Record "rejected at launch" with the error. That is a different
  answer from "accepted, but not returned by a read".
- **A review bot comments on a fixture PR.** Record it as a deviation. Repeat the scenario only if the
  comment changed the outcome.

## Acceptance criteria

- [x] `docs/developer-guide/t3-thread-launch-acceptance.md` answers F1 to F5 as confirmed, refuted or
      undetermined with the reason, each with date and T3 server version, and states the skill version,
      provider, model and runtime mode of every parent and launched thread.
- [x] F1 names the returned fields for status, last activity and linked PRs, or their absence, for a
      running, a waiting and a finished thread, including one in another T3 project.
- [x] F2 and F3 each state the result within one project and across two.
- [x] The page states for Claude and for Codex whether all three threads started after one
      confirmation, and lists each further question or permission prompt.
- [x] The page states M1, M2 and M3 per provider as passed, failed or undetermined by the pass rules in
      step 7, together with every question or permission prompt that stopped a thread.
- [x] The comparison of all PRs and branch heads of the test repository before and after shows no change
      other than the fixture PRs and branches, or the page names each difference.
- [x] Each failed or undetermined test names its fallback, or the work package it blocks until the
      concept is reviewed, per the table in step 10. If there is one, the final report recommends that
      review. Otherwise the page says that no fallback applies.
- [x] The page lists the facts that work package 2 of the cross-family review concept can reuse.
- [x] `t3-acceptance-runs.md` no longer contradicts F2, and `docs/developer-guide/README.md` links the
      new page.
- [x] No file outside the "Affected files" table and this plan changes in this repository, and neither the
      page nor the pull request body contains a thread, run or request identifier, an absolute home path
      or personal data.
- [x] `pnpm agent:check` passes.
- [x] The pull request body lists every temporary object outside this repository. Cleanup follows the
      maintainer's confirmation, and its result is added to the pull request.

## Validation plan

- Compare each answer on the page with the recorded tool result it rests on; an answer without a
  recorded result is marked undetermined.
- Compare the PR and branch-head snapshots of the test repository before and after each wave.
- Run `pnpm agent:check` and the link and heading checks the documentation workflow selects. Keep the
  headings `observed-watch-events` and `t3-code-claude-driver-portable-install` in the acceptance-run
  guide unchanged, because the host qualification files point to them.
- Search `docs/`, `src/` and `AGENTS.md` for remaining statements that a launch has no origin field.
  Archived plans, the concept and dated records stay as they are.

## Assumptions and open points

- The parents run in full-access mode, as in earlier recorded acceptance runs. Approval-required mode is
  not tested, because `focus-schedule-evidence.md` already shows that it stops on every tool call.
- The installed release is the build under test for both providers. The runs need no build from this
  checkout.
- Both parents know the three launches before the confirmation: the Claude parent from this plan, the
  Codex parent from its prepared prompt. The waves therefore show that one confirmation is enough in
  practice, not that the confirmation alone satisfies the host rule. The page states this for both.
- The probe launch is one more Claude observation of three launches after one confirmation. The page
  records it beside the wave, including any extra question or refusal.
- One wave per provider meets the concept's completion condition. The page states this limit, and the
  concept's own acceptance run in work package 9 repeats the behavior under real conditions.
- No scenario combines `no-merge` with a non-interactive run, which is how a coordinated implementation
  thread will work. The concept does not ask for it here; work package 6 covers it with its own
  acceptance.
- A top-level merge-gate run has no typed control line for being non-interactive beyond the
  `Run state` line. How the launched run reads it is part of the M3 result and an input for work
  package 4.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

All findings are incorporated. None needed a decision.

- **Error cases, Important:** The run had no way on if a wake never arrives, and an early answer could
  destroy the waiting case. A 10-minute limit with a reply by the maintainer and a hold on P2's answer
  now cover both.
- **Testability, Important:** Linked PRs were readable for one thread only. P2 now links a PR too, and a
  wave thread shows the running case.
- **Scope, Important:** The Codex probes would have inherited the Claude parent's model. They now set a
  named Codex instance.
- **Security, Important:** Repeats could launch threads outside a confirmation. Each repeat now needs its
  own.
- **Security, Note:** The comparison covered PRs only, not `main`. It now covers all branch heads.
- **Testability, Note:** A PR does not show which thread merged it. The thread's own activity now does.
- **Maintainability, Note:** The wisdom file would be deleted before cleanup needs it. It is now kept
  until then.
- **Scope, Note:** The approval view did not mention the replaced sentence in the fixture's setup
  document. It now does.

### Review history (2026-12-26, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         2 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

#### Findings

All findings are incorporated.

- **Testability, Important:** No step guaranteed a read of a running thread. P1 and one thread per wave
  are now read right after their launch.
- **Error cases, Important:** A sentence in the test repository's setup document could be read as a ban
  on merging. The fixture replaces it, and the wave preconditions check for such text.
- **Testability, Important:** The M1 rule rejected a gate that runs inline instead of delegated. The
  limit and run state may now also come from the gate's report.
- **Error cases, Note:** Wakes from the probes could be mixed up. P2 runs without a wake, and each wake's
  source is recorded.
- **Testability, Note:** The limit on what one confirmation proves was stated for Codex only. It now
  covers both parents.
- **Architecture, Note:** A result that differs between providers had no rule. The fallback applies to
  the failing provider, and the concept review decides on the other.
- **Data protection, Note:** The identifier rule covered only the page. It now covers the pull request
  body, and cleanup is verified there.
- **Scope, Note:** The approval view omitted the T3 project, the clone and possible extra confirmations.
  It now names them.

## Open points

- No open points.

## Test results

Runs on 2026-12-26 with T3 Code 0.1.18 and Effective Flow 2.1.0 (`24a34048`); details are in
`docs/developer-guide/t3-thread-launch-acceptance.md`.

| Question | Result                                                    |
| -------- | --------------------------------------------------------- |
| F1       | Confirmed; merged PRs are missing from the linked-PR list |
| F2       | Refuted within one project and across two                 |
| F3       | Refuted within one project and across two                 |
| F4       | Confirmed for a Claude and a Codex thread                 |
| F5       | Confirmed for both parents; silent case only for Claude   |
| W        | Passed on Claude and Codex                                |
| M1–M3    | Passed on Claude and Codex                                |

- Test repository: only the fixture PRs and branches changed.
- `pnpm agent:check`: exit code 0.
- Relative links and heading anchors of the three changed guides: all resolve.
- Search for remaining "no origin field" statements in `docs/`, `src/` and `AGENTS.md`: none outside the
  concept and this plan.
- Unit, build and distribution suites were not run locally, because no source or test file changed.
- No scenario was repeated. The temporary objects were removed on 2026-12-26 after the maintainer's
  confirmation.
- Follow-up check, requested by the maintainer after delivery: `senderThreadId` can prove a launched
  thread's origin in place of `delegatedFrom`, and `workflowRun` needs no replacement. It used the
  server code and earlier launches and started no new thread.

## Review findings

The documentation workflow has no separate review phase. The check of the page against the recorded
host results corrected the wake times, the read of a running thread with a linked PR and the evidence
for the silent launch. No finding is open.
