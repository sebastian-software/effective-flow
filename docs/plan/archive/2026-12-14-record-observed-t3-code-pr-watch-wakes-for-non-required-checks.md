# Record observed T3 Code PR-watch wakes for non-required checks

**Plan status:** Implemented
**Source:** /effective-flow plan
**Recommended workflow:** Documentation (`/effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-acceptance-runs.md
**Issue:** #1009

## Approval view

- **Intent:** finish #1009 with a docs change. The developer guide records the PR-watch events observed on T3 Code for passing non-required checks, with each source, and states what is still unresolved. The ADR states that behaviour in one sentence, and the PR closes #1009.
- **In scope:**
  - a dated observation subsection in `docs/developer-guide/t3-acceptance-runs.md`, citing the evidence and the host build of each source;
  - reconciling that guide's opening sentence and workaround bullets with the subsection;
  - one undated, qualified sentence in the Consequences of `docs/adr/t3-background-pr-wake.md`;
  - the follow-up issue on narrowing the no-wake stop and switch, filed by the docs run before it opens the PR.
- **Non-goals:**
  - no change to shipped skill prose: `src/shared/host-pr-watch.md` keeps its guarantee wording;
  - no change to the stop, switch, override or wake rules, so there is no new contract test;
  - no new acceptance run, including none for the rollup wake on a busy thread.
- **Decisions (user, 2026-12-14):**
  - the dated observation goes in the guide; the ADR gets a short, undated sentence because of `src/shared/adr-convention.md`;
  - the docs run files the follow-up issue;
  - the busy-thread conflict on the rollup wake is documented as unresolved, without a confirming pass;
  - a local plan file, written as a new plan next to the archived part 1 plan.
- **Risks:**
  - The observations rest on few episodes and one recorded host build. Wording that reads as a guarantee would contradict the contract. Mitigation: every sentence says "observed", attributes it to its source and lists the unresolved cases.
  - The PR closes #1009 although `host-pr-watch.md` lists no events, and the run design differs from the predecessor's. Mitigation: the PR body names the mapping and the departures.

## Requirement

Issue #1009 is open. It reports that the documented T3 Code watch behaviour for non-required checks did not match what was observed.

Part 1 (plan `docs/plan/archive/2026-12-12-settle-and-restate-t3-code-pr-watch-wakes-for-non-required-checks.md`, merged with #1013) restated "never wakes" as "is not guaranteed to wake" everywhere and made wakes outside the recorded wait neutral under both transports. Its part 2 left these items open:

- settle the events with a T3 run;
- add the observed event set to the ADR and the developer guide in a docs change;
- file the follow-up issue;
- close #1009 with that docs change.

The evidence is on #991 and #1009:

- **E1**, https://github.com/sebastian-software/effective-flow/issues/991#issuecomment-7660572077 (2026-12-12): the #991 acceptance run on `sebastian-software/sf-test-repo#18`. It recorded the Claude driver and the portable install, but no T3 Code version.
- **E2**, https://github.com/sebastian-software/effective-flow/issues/1009#issuecomment-7691203937: real merge-gate episodes on #1011 and #1010 (2026-12-12/13). No host version or driver was recorded.
- **E3**, https://github.com/sebastian-software/effective-flow/issues/1009#issuecomment-7691585775 (2026-12-14): a fixture run on `sebastian-software/sf-test-repo#19` on T3 Code 0.1.15. The launching thread read that version from the `_meta` serverInfo of the watch tool result; the executing thread's tool result did not show it, which E3 records as a deviation. No driver was recorded. E3 supersedes E2's tentative reading of case 2.

What was observed:

- **A non-required check passes while a required check is still pending:** no wake. This happened in E2's three episodes (#1011 twice, #1010) and in E3 (`opt-early`).
- **The required checks have passed:** a wake. E3 has "All 1 required check passed on dd01764."; E2's episodes show only the activity summary "checks passed".
- **The rollup turns green on a non-required pass after the required checks already passed:** a second wake, "All 3 checks passed on dd01764." (E3, `opt-late`). This was seen once, on an idle thread. In E2, on #1011 at head `41cd41cc`, a thread in a busy turn received only "new comments", with no checks event. In E2's other #1011 episode, at head `09d6581d`, `recensor/review` passed just before a switched background wait started; the thread was busy throughout, and no watch notification arrived before the unwatch, which E2 lists as inconclusive. Whether a busy thread drops or coalesces this event is unresolved.
- **No required checks, and the only check passes:** a wake, "All 1 check passed" (E1). This run had a background wake running in parallel; it was not a dedicated run.
- **Delivery latency** of these wakes was 14–88 s after the completion.
- **Not observed:** a failing non-required check, and a non-required pass while only other non-required checks are pending.

The issue's acceptance criteria map as follows:

- (1) is met by E1–E3. This departs from the predecessor's run design, which had variants A, B and C with two passes each. The pure non-required variant C was not run, and case (b) was not confirmed by a second pass. The busy-thread conflict is documented as unresolved instead (user decision of 2026-12-14). The follow-up issue carries both gaps.
- (2) is met under the mapping that part 1 decided: shipped `host-pr-watch.md` states the guarantee ("not guaranteed to wake"), without a host-version-bound event list. The ADR and the developer guide state the observed behaviour.
- (3) does not apply, because this plan changes no stop or switch condition. Narrowing them is proposal step 3 and goes to the follow-up issue.

The docs run extends the existing target guide in place, with no replacement and no new slug, and edits the named existing ADR.

Workflow rationale: only Markdown under `docs/` changes, with no product or contract behaviour change, so the recommendation is Documentation. The primary target is the developer guide, and the ADR sentence is a secondary edit in the same change.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow#1009 (forge issue, base `origin/develop` at 4305cb66)
**Original outcome:** a recorded T3 run settles which watch events fire for a passing non-required check, both alongside a pending required check and alone. The three named sources state the observed behaviour. Any stop or switch change carries a contract test.
**Last evaluated attempt:** part 1 (#1013, merged 2026-12-13) and the evidence comments E2 and E3 of 2026-12-14
**No-progress count:** 0
**Cumulative approach:**

- part 1: a guarantee-based restatement and neutral wakes under both transports;
- evidence from real episodes and one fixture run;
- part 2 (this plan): observation notes in the guide and the ADR, the follow-up issue, and closing #1009.

**Continuation decision:** user decisions of 2026-12-12 (a two-part delivery; narrowing goes to a follow-up issue) and of 2026-12-14 (where the observations go; the docs run files the follow-up issue; the busy-thread conflict stays documented as unresolved).

## Architecture decisions

- **The observation is dated and lives in the developer guide.** `src/shared/adr-convention.md` says a living ADR "carries no update date and no change note". The guide follows the evidence-note precedent of `docs/developer-guide/focus-host-evidence.md`, which records the date, the host version and the evidence of each observation.
- **The host build is attributed per source.** T3 Code 0.1.15 is named only for E3. E1 and E2 are cited with what they recorded, so no version is attached to an episode that did not record one.
- **The ADR states the behaviour without a date or host version.** One sentence extends the existing Consequences bullet ("under `host-watch` such completions may wake it too (#1009)"). It says what was observed, qualifies the rollup wake as seen once with a busy-thread conflict unresolved, and points to the guide subsection. It must not contradict the rationale in the "No-wake switch for one wait" decision bullet, that the stop and switch rest on the missing guarantee, and it does not restate that rationale.
- **Shipped prose stays unchanged.** `src/shared/host-pr-watch.md` already says that passed required checks wake and that other completions may wake "without guarantee" (lines 38–40 at 4305cb66), which agrees with every observation. Leaving it alone avoids build-identity changes for the `merge-gate` and `iterate` eval suites and avoids per-load length.
- **Nothing reads as a guarantee.** The guide frames the events as observed, names the source of each and lists the unresolved and not-observed cases. The invariant documented at `test/workflow-contracts.test.mjs` (around line 30882: never state such a wake as certain or impossible) holds for the docs too.
- **The follow-up issue carries the narrowing question.** The docs run files it before opening the PR, so the PR body and the guide subsection can link to it. It uses the forge CLI directly, because the plan fixes the issue's content and the `capture` preview would add a second approval round for the same text.

## Affected files

| File                                         | Description                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs/developer-guide/t3-acceptance-runs.md` | In "Waiting for a job that is not required": a dated observation subsection, a revised opening sentence, and reconciled workaround bullets |
| `docs/adr/t3-background-pr-wake.md`          | One undated, qualified sentence on the observed behaviour in the Consequences bullet about `host-watch` completions, pointing to the guide |

## Implementation details

### Approach

1. **File the follow-up issue first**, on `sebastian-software/effective-flow`, using the forge CLI.
   - Before anything is published, confirm that E1, E2 and E3 resolve. If one does not, stop per "Edge cases" before filing.
   - The issue title is fixed: "Narrow the T3 no-wake stop and switch where host-watch was observed to wake". Before filing, search open issues for that exact title together with a reference to #1009. Reuse one match, so a resumed or repeated run files no duplicate. Stop and report if more than one matches.
   - The body names the observed events, the evidence E1–E3 and the per-source host builds.
   - It poses the question: can the no-wake stop or switch be narrowed where an observed wake would end the wait? The issue's own example: when the last pending check is non-required, the all-green rollup wake might make a background wake unnecessary.
   - It states the reliability bar from #1009 ("change behaviour only if the result is reliable") and why it is unmet today: one recorded host build, few episodes, the rollup wake seen once with a busy-thread conflict unresolved and a second busy-thread episode inconclusive, variant C not run, and no failing non-required check observed.
   - It requires a contract test that names its invariant for any change.
   - It uses "Refs #1009", never a closing keyword. Retain the issue number.

2. **Add a subsection under "Waiting for a job that is not required"** in `docs/developer-guide/t3-acceptance-runs.md`. Extend the guide in place: no replacement and no new slug. Place the subsection after the workaround bullets and before `## Long-gate acceptance per host row`, so the bullets stay part of the setup text. Use a heading without a version, for example `### Observed watch events`, so later observations can extend it without breaking the ADR link. It holds:
   - the observation period (December 2026), with the host build per source (0.1.15 for E3, with its provenance caveat; E1 and E2 recorded none) and the driver where it was recorded (Claude for E1);
   - the observed events from "Requirement" as a short list, quoting the literal wake texts with their N, for example "All 1 required check passed on dd01764." and "All 3 checks passed on dd01764.";
   - the latency range;
   - the unresolved busy-thread conflict with the inconclusive `09d6581d` episode, and the not-observed cases;
   - one sentence saying none of this is a guarantee and the contract in `src/shared/host-pr-watch.md` still governs;
   - links to E1, E2, E3 and the follow-up issue.

   Keep it compact, without a timestamp table: the tables stay in the evidence comments.

3. **Revise the section's opening sentence.** At 4305cb66 it says the section "covers only the setup that is specific to this repository". With the new subsection that is no longer true, so it must change: the section now holds the repository-specific setup plus the observed host events.

4. **Reconcile the workaround bullets** in the same section with the observed events.
   - The workaround makes the contract test fail, so a `unit-tests` shard fails. The required `build` job ("Format, test and build", `needs: [unit-tests, checks]`, `if: always()`, `.github/workflows/ci.yml:112-131` at 4305cb66) then always fails. Add no success path and no expected "required checks passed" wake: in this setup the required checks never all pass.
   - The bullet about the failure of the required job, as the wake that matters, stays.
   - The bullet about "a wake for the first required check to pass" stays an ordinary no-op wake. It must not claim that partial required passes never wake, because that was not observed either way. `host-pr-watch.md` lines 51–52 already treat such a wake as ordinary.

5. **Extend the ADR's Consequences bullet** (`docs/adr/t3-background-pr-wake.md`, around lines 102–106 at 4305cb66) with one undated sentence. On real T3 installations:
   - the watch did not wake for a non-required pass while a required check was pending;
   - it woke once the required checks had passed;
   - in one run it woke again when the whole rollup turned green, while a busy-thread observation is unresolved;
   - with no required checks, it woke when the only check passed.

   Link the guide subsection. Keep the following sentence on the neutral-wake rule unchanged. The bullet on re-dispatch cost per neutral wake stays unchanged on purpose: it reasons about `background-wake`, where every completion wakes, and the single agreed sentence covers `host-watch`.

6. **Open the PR against `develop`.** Its body:
   - says "Closes #1009" on purpose, because this change finishes the issue;
   - names the criterion-2 mapping and the run-design departures from "Requirement";
   - links the follow-up issue with "Refs #<follow-up>".

   No closing keyword (`close`, `fix`, `resolve` and their forms) appears before any issue or PR number other than #1009, not even in a negated phrase, because `.github/scripts/close-develop-issues.mjs` matches such phrases. No AI attribution, per AGENTS.md.

### Edge cases

- **An evidence link is unreachable at implementation time:** stop and report it. Never cite from memory.
- **The guide section changed on `develop` since 4305cb66:** apply the same intent to the current text, and re-read the anchors before editing.
- **The ADR bullet moved:** add the sentence to the Consequences bullet that discusses `host-watch` completion wakes. If none exists, add it at the end of Consequences.
- **A matching follow-up issue already exists:** reuse it, and link it instead of filing a new one.

## Acceptance criteria

- [ ] `docs/developer-guide/t3-acceptance-runs.md` has a subsection with a version-free heading under "Waiting for a job that is not required". It holds:
  - the December 2026 period, with the host build per source (0.1.15 for E3 only) and the driver where recorded;
  - the observed events with their literal wake texts;
  - the unresolved busy-thread conflict, the inconclusive `09d6581d` episode and the not-observed cases;
  - a no-guarantee sentence;
  - links to E1 (#991 comment 7660572077), E2 (comment 7691203937), E3 (comment 7691585775) and the follow-up issue.
- [ ] The section's opening sentence no longer says it covers only repository-specific setup. The workaround bullets do not contradict the observed events. They state no event as certain or impossible beyond the guaranteed `host-watch` list, keep statements about unobserved events conditional, and expect no "required checks passed" wake in the workaround setup.
- [ ] `docs/adr/t3-background-pr-wake.md` Consequences states the observed behaviour in one undated sentence. That sentence qualifies the rollup wake and links the guide subsection. The ADR gains no date or change note.
- [ ] `src/shared/host-pr-watch.md` and every file under `src/` and `test/` are unchanged: `git diff --stat origin/develop...HEAD` lists only the two docs plus the archived plan file `docs/plan/archive/2026-12-14-record-observed-t3-code-pr-watch-wakes-for-non-required-checks.md`.
- [ ] Exactly one open follow-up issue carries the narrowing question, the evidence links, the reliability bar with its gaps, and the contract-test requirement. It references #1009 without a closing keyword, and the guide subsection links to it.
- [ ] The PR body contains "Closes #1009" and no closing keyword before any other number. It names the criterion-2 mapping and the run-design departures, and carries no AI attribution.
- [ ] `pnpm agent:check` passes.
- [ ] Post-merge (maintainer): #1009 is closed by the merged PR.

## Validation plan

- `pnpm agent:check` through `t3-project`, for oxfmt formatting of both Markdown files.
- `git diff --stat origin/develop...HEAD` shows exactly the two docs files plus the archived plan file, which appears as an added file because the plan is not on `develop`.
- `node build.mjs` through `t3-project`: the build resolves the qualification anchor `t3-code-claude-driver-portable-install` against this guide (`build.mjs` around line 1380, `src/scripts/long-check-host-qualification.json`), so it checks that the new heading leaves that anchor intact.
- A grep confirms that no test asserts strings from the edited sections. At 4305cb66 `test/command-run-state.test.mjs` and `test/workflow-contracts.test.mjs` (around line 22045) reference the guide only as a path. If a matching test exists, run it through `t3-project`.
- Check by hand that every link in the new subsection resolves, and that the ADR link reaches the subsection anchor.
- The full CI suite runs on the PR.

## Assumptions and open points

- Assumption: a docs-only change leaves the `merge-gate` and `iterate` eval evidence unaffected, because no loaded `src/` file changes.
- Assumption: the "Recording evidence" field list in the guide stays unchanged. Adding a host-build field there is deliberately out of scope; this plan's subsection names the build per source itself.
- Assumption: `sebastian-software/sf-test-repo` stays public, so the fixture PR links in the evidence remain readable.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    3 |
| Testability     |        0 |         1 |    4 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    3 |

### Findings

- Testability, Important: the diff criterion allowed only the two docs, but plan archival moves this plan into `docs/plan/archive/` in the delivery commit. Incorporated: the criterion and validation also allow the archived plan, and still forbid any change under `src/` and `test/`.
- Testability, Note: the criterion "claims no event that did not occur" would fail the bullet about a first-required-pass wake, which the plan keeps on purpose. Incorporated: the criterion now forbids only certain or impossible claims beyond the guaranteed list.
- Testability, Note: the validation named only one test that references the guide, and it missed that the build resolves a qualification anchor in it. Incorporated: the second test reference and `node build.mjs` are added.
- Maintainability, Note: the subsection's position was open and could have separated the workaround bullets from the setup text. Incorporated: it goes after the bullets, before the next section.
- Maintainability, Note: the provenance of 0.1.15 for E3 was stated imprecisely. Incorporated: the `_meta` source and E3's deviation are named, and the guide carries the caveat.
- Error cases, Note: the second busy-thread episode (`09d6581d`) was missing. Incorporated: it is listed as inconclusive in the requirement, the guide and the follow-up gaps.
- Error cases, Note: the follow-up issue would have been published before the evidence links were checked. Incorporated: E1–E3 are confirmed before filing.
- Architecture, Note: an existing target path makes the docs tool ask whether to replace the file or use a new slug. Incorporated: the plan states that the guide is extended in place and that the ADR is a named existing file.
- Deep review, Testability, Note: "version-free subsection" contradicted the required host build in that subsection. Incorporated: only the heading is version-free.
- Deep review, Maintainability, Note: the ADR sentence could have restated the stop and switch rationale from the Decision bullet as a second copy. Incorporated: the sentence must not contradict that rationale and does not restate it.
- Deep review, Scope, Note: the ADR sentence left out the "alone" case (E1). Incorporated: a clause for the no-required-checks wake is added.
- Deep review, Error cases, Note: the duplicate check for the follow-up issue relied on judgment. Incorporated: the issue has a fixed title, the search uses it, and the run stops on more than one match.
- Deep review, Testability, Note: the diff criterion called the archived plan a "move", although the untracked plan appears as an added file. Incorporated: the criterion names the archived file path.

## Test results

All checks ran through `t3-project` (environment `effective-flow-node24-catalog-d03e`, Node v24.22.2, pnpm 12.5.1) in the delivery worktree:

- `pnpm agent:check`: exit 0 on the final tree. The first run exited 1 on this plan file only, because a list sat directly next to bold field lines. That was fixed by adding blank lines; the two edited docs passed from the start.
- `node build.mjs`: exit 0. The qualification anchor `t3-code-claude-driver-portable-install` still resolves against the guide.
- `git diff --stat origin/develop`: only the two docs and this plan, with nothing under `src/` or `test/`.
- Test grep for the edited sections' strings: no test asserts them, so no test file needed a run.
- Links: the ADR link resolves to `### Observed watch events`, `src/shared/host-pr-watch.md` exists, and `gh api` returned the three evidence comments and issue #1024.

## Review findings

The documentation workflow has no review phase of its own. The pull request review covers the change.

## Open points

- No open points.
