# Collect T3 Code PR-watch evidence and decide on narrowing the no-wake stop

**Plan status:** Implemented
**Source:** /effective-flow plan
**Recommended workflow:** Documentation (`/effective-flow docs`)
**Doc category:** developer-guide
**Target path:** docs/developer-guide/t3-acceptance-runs.md
**Issue:** #1024

## Approval view

- **Intent:** answer #1024 with evidence instead of a rule change. An acceptance phase posts a prediction table, runs eight observation passes on the `sebastian-software/sf-test-repo` fixture with the T3 Code build and driver recorded for each, and records a decision on #1024 by a fixed rule. Afterwards `/effective-flow docs` records the results in the developer guide. The PR closes #1024 only when the decision is settled.
- **In scope:**
  - Phase A, run from a top-level thread before `/effective-flow docs`:
    - the prediction table and decision rule posted on #1024 before the first pass;
    - eight sequential passes (variant C, rollup repeat, failing non-required check, busy turn; two passes each) in announced, linked top-level threads;
    - per pass a temporary ruleset created and deleted by id where needed, one evidence comment on #1024 that is edited after cleanup, and, for the busy turn, one PR comment on the fixture PR;
    - a decision comment, one follow-up issue for the no-wake stop's case (b) and status contexts, and, only for a supported candidate, one feature issue for a gated narrowing that amends the ADR's guarantee principle;
  - Phase B, `/effective-flow docs`: extending `### Observed watch events` in `docs/developer-guide/t3-acceptance-runs.md`, and adjusting the one observed-wake sentence in `docs/adr/t3-background-pr-wake.md` only if the evidence contradicts it or outdates its qualifier.
- **Non-goals:**
  - no change to `src/` or `test/`: `src/shared/host-pr-watch.md` keeps its stop, switch and guarantee wording, so there is no new contract test;
  - no narrowing in this plan; a supported candidate goes to the feature issue;
  - no host-build qualification table; designing one belongs to that feature issue;
  - no Effective Flow tool runs during the passes: they observe only T3 Code's own `watch_pull_request` behaviour;
  - the decision covers only case (a) of the no-wake stop with GitHub Actions check runs that conclude in success or failure; case (b), status contexts and other conclusions go to the follow-up issue.
- **Decisions (user, 2026-12-14):**
  - evidence first, with no behaviour change; Phase A runs before `/effective-flow docs`;
  - variants C, rollup repeat, failing non-required check (one late failure only) and busy turn (rollup case only), two passes each;
  - the busy turn is held by one declared fixed-duration command, an approved fixture exception to the guide's keep-alive rule;
  - candidate N1 relies on the explicit assumption that failure and busy-turn delivery do not depend on requiredness;
  - #1024 closes only on a settled decision and otherwise stays open with "Refs"; case (b) and status contexts get a follow-up issue in every case;
  - a local plan file.
- **Risks:**
  - Observations never establish a guarantee: the `watch_pull_request` tool description promises wakes for failed checks, passed required checks, comments, reviews and conflicts, but not for a rollup that turns green. Mitigation: a supported candidate only yields a gated narrowing proposal that must amend the ADR's guarantee principle; the guide keeps its no-guarantee sentence.
  - The busy-turn command resembles a forbidden keep-alive. Mitigation: one approved, declared command of fixed duration, never reading the PR, recorded in each busy-turn evidence comment.
  - Repository-wide rulesets on the fixture repository could leak between passes or be left behind. Mitigation: strictly sequential passes, a state check before each, and deletion by recorded id.
  - Phase A takes about three hours of maintainer-attended time.

## Requirement

Issue #1024 (open, filed 2026-12-14 by the #1009 docs run) asks whether the PR-watch events observed on T3 Code allow narrowing the no-wake stop or the no-wake switch where an observed wake would end the wait. Its example: when the last pending check is non-required, the all-green rollup wake might make the background wake unnecessary. The issue states that its reliability bar is not met:

- only one host build was recorded (0.1.15, for the fixture run E3 only);
- there are few episodes;
- the rollup wake was seen once, on an idle thread; on #1011 at head `41cd41cc` a busy thread received only "new comments", and the `09d6581d` episode was inconclusive;
- variant C, with only non-required checks pending, was never run;
- a failing non-required check was never observed.

It requires a contract test that names its invariant for any change, and keeps the rule that the gate never depends on a wake that is not guaranteed unless new evidence establishes the guarantee.

The current evidence is listed in `### Observed watch events` of `docs/developer-guide/t3-acceptance-runs.md` at e22bfdd3 (E1: #991 comment 7660572077; E2: #1009 comment 7691203937; E3: #1009 comment 7691585775). E3's wake texts carry a head suffix, for example "All 1 required check passed on dd01764.", and its latencies were 24 s and 88 s.

Verified code context at e22bfdd3:

- The no-wake stop is defined in `src/shared/host-pr-watch.md`: case (a), a kind `checks` pending set of only non-required checks under `mergeGate.requireAllChecks: true`, with the `pr-required-policy-read` override; case (b), only bots pending whose configured check is non-required. The no-wake switch replaces the stop with one bounded background wake for an owning top-level caller. Only `merge-gate` uses both; `iterate` has its own wake gate. The decisions are prose only; no helper classifies no-wake cases.
- Contract tests in `test/workflow-contracts.test.mjs` protect these rules, including "host-pr-watch T3 section hands a wait on a non-required job back to the user" (never state such a wake as certain or impossible), the no-wake stop test (#848), the missing-required-aggregate override (#878) and the no-wake switch test (#991/#996).
- No mechanism records a T3 Code build for watch behaviour. `src/scripts/long-check-host-qualification.json` keys host rows by host, harness family and install kind, with no host build field.
- The ADR `docs/adr/t3-background-pr-wake.md` grounds the stop and switch on the missing guarantee, not on such wakes never coming.
- The guide requires manual runs that must watch a PR and be woken to run in their own announced, linked top-level thread; a delegated sub-agent can neither watch nor be woken. It forbids keep-alive commands and polling as waits, and names `t3_thread_wait` for a parent's wait, warning that its `timedOut` can return early.
- A merged PR whose archived plan carries `**Issue:** #1024` is associated with #1024, and the merge gate may then offer an operator-confirmed "Tick & close" for it (`src/shared/merge-gate-issue-observation.md`).

Workflow rationale: the delivered change is recorded evidence in the developer guide plus a decision on the issue, with no product or contract change, so the recommendation is Documentation. `/effective-flow docs` cannot launch threads, create rulesets or post issue comments, so the evidence passes are a separate Phase A that the maintainer runs from a top-level thread before invoking it.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow#1024 (forge issue, base `origin/develop` at e22bfdd3)
**Original outcome:** decide whether the no-wake stop or switch can be narrowed where an observed T3 Code wake would end the wait, on evidence that meets #1009's reliability bar, with a contract test for any change.
**Last evaluated attempt:** none for #1024; predecessor #1009 closed by #1022 (merged 2026-12-14)
**No-progress count:** 0
**Cumulative approach:**

- #1009 part 1 (#1013): guarantee-based restatement and neutral wakes;
- #1009 part 2 (#1022): observed events recorded in the guide, #1024 filed;
- this plan: targeted observation passes, a decision on #1024 for case (a), a follow-up issue for the rest, and a guide update.

**Continuation decision:** user decisions of 2026-12-14: evidence first, four variants with two passes each, Phase A before the docs run, close #1024 only on a settled decision, a follow-up issue for case (b) and status contexts, and a feature issue only for a supported candidate.

## Architecture decisions

- **The passes observe the host only.** Each pass watches a fixture PR with `watch_pull_request` (`until: "merged"`) and runs no Effective Flow tool, as E3 did. A gate run would add its own decisions and noise; the question is what T3 Code delivers.
- **Phase A runs outside the docs workflow.** A top-level parent thread launches each pass in its own announced, linked top-level thread, per `AGENTS.md` and the guide, and owns waiting, the window and cleanup. `/effective-flow docs` then only writes the documentation from the posted evidence.
- **Two passes per variant, strictly sequential, never more.** Two passes make a contradiction visible and move the rollup wake past "seen once". A ruleset requiring a check on `main` applies to every PR on `main`, so no two passes overlap. A row the passes leave unsettled stays unsettled; no extra pass is added in this plan.
- **The fixture follows E3's design.** Jobs are single `sleep` steps or one `sleep` plus `exit 1`, requiredness comes from a temporary repository ruleset on `main`, and existing workflows are kept from running on fixture PRs, as E3 did with `paths-ignore`. The fixture never reaches `main`.
- **Predictions and candidates are posted before the first pass.** The decision applies the posted table and rule; nothing is added after the evidence is in.
- **One host build and one driver.** Delivery to a busy thread may depend on the driver's session adapter, and the existing host qualification rows key on harness family. All passes run on the Claude driver, and a candidate is supported only when all its needed rows share one build and one driver.
- **The busy turn is an approved fixture exception.** The guide forbids keep-alive commands as waits. Here one command of fixed duration holds the turn as the object of the experiment, never as a wait for a result; the user approved it on 2026-12-14, and each busy-turn evidence comment names it.
- **The decision cannot establish a guarantee.** Even for a supported candidate, the feature issue proposes a narrowing gated to the recorded host build and driver, restricted to success and failure conclusions, and it must name the ADR principle it would amend ("rests on the missing guarantee") and include an ADR revision.
- **The rest of #1024 goes to a follow-up issue.** Case (b) of the stop (pending bots), status contexts such as `recensor/review`, and other check conclusions are not observed here; a follow-up issue carries them, so a settled decision on case (a) can close #1024.
- **Evidence goes on #1024, the summary into the guide.** Each pass posts its timeline as an issue comment in E3's format. The guide's subsection stays compact, without timestamp tables, and cites each comment.
- **The ADR changes only if contradicted or outdated.** Its sentence says the rollup wake was seen "in one run" with a busy-thread case unresolved. If the passes confirm it, the qualifier is updated to the new count; if they contradict it, the sentence states the contradiction. It never gains a date or host version.

## Affected files

| File                                         | Description                                                                                                           |
| -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `docs/developer-guide/t3-acceptance-runs.md` | Extend `### Observed watch events` with the new observations, per-pass host builds, and updated unresolved lists      |
| `docs/adr/t3-background-pr-wake.md`          | Only if the evidence contradicts or outdates it: adjust the one sentence on observed wakes in the Consequences bullet |

## Implementation details

### Prediction table

Narrowing candidates, both inside case (a) of the no-wake stop, for GitHub Actions check runs that conclude in success or failure:

- **N1:** no required checks; every pending check is non-required.
- **N2:** every required check has already passed; every pending check is non-required.

| Variant              | Event                                                             | Expected                                                                        | Bearing                                 |
| -------------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------- | --------------------------------------- |
| C                    | `opt-a` passes while only `opt-b` is pending                      | no wake (not promised)                                                          | informs only                            |
| C                    | `opt-b` passes last; rollup green; no required checks             | a wake whose text starts with "All 2 checks passed"                             | needed for N1                           |
| Rollup repeat        | `req` passes                                                      | a wake whose text starts with "All 1 required check passed" (promised)          | control                                 |
| Rollup repeat        | `opt-late` passes last; rollup green                              | a wake whose text starts with "All 3 checks passed"                             | needed for N2                           |
| Failing non-required | `req` passes                                                      | a wake whose text starts with "All 1 required check passed" (promised)          | control                                 |
| Failing non-required | `opt-fail-late` fails as the last pending check and first failure | a wake whose notification names a failed check                                  | needed for N1 and N2                    |
| Busy turn            | `req` passes                                                      | a wake whose text starts with "All 1 required check passed" (promised)          | control                                 |
| Busy turn            | `opt-late` passes last while the thread is in the busy turn       | the rollup wake is delivered, inside the turn or after it ends                  | needed for N1 and N2                    |
| Busy turn            | the parent's PR comment after the busy turn                       | one of: comment wake with a checks event, comment wake without, no comment wake | informs only (dropped versus coalesced) |

**Matching.** A wake matches by text prefix, ignoring the head suffix (` on <sha7>.`). "Names a failed check" counts any notification that reports a failing check. For the busy-turn row, the pass is valid only when the host's notification item was created inside the busy turn; "delivered" then means a notification item exists for the rollup event, whether the run woke inside the turn or after it ended. Record the notification item time and the woken run's `requestedAt`, as E3 did.

**Row states.** A row is **matched** when both passes match, **mismatched** when both passes mismatch, and **unsettled** otherwise: the passes disagree, a pass is invalid, a host build or driver is missing or differs between its passes, or the variant was not run. A control row that does not match invalidates its pass.

**Decision rule.** A candidate is **rejected** when any of its needed rows is mismatched. It is **supported** when all its needed rows are matched and all of them share one host build and one driver. Otherwise it is **unsettled**. The decision is settled when N1 and N2 are each supported or rejected. N1's support relies on the assumption that failure and busy-turn delivery do not depend on requiredness; the decision comment and any feature issue state it.

### Phase A: acceptance passes (top-level thread, before `/effective-flow docs`)

0. **Post the prediction table and the decision rule** as one comment on #1024 before the first pass, verbatim from this plan, and record its URL. Use "Refs #1024".

1. **Check the fixture repository before every pass.**
   - `gh api repos/sebastian-software/sf-test-repo/rulesets` lists no ruleset, and `gh api repos/sebastian-software/sf-test-repo/branches/main/protection` returns 404. If either is not so, stop and ask the maintainer; never delete a ruleset this plan did not create.
   - No fixture PR or fixture branch of an earlier pass is open.
   - Clone the repository fresh per pass into the host's export directory for ad-hoc checkouts, never under `/tmp`, and remove that clone in the pass's cleanup. Older fixture clones there are not this plan's; leave them.
   - Keep existing workflows (for example `slow-check.yml`) from running on the fixture PR, as E3 did.

2. **Set up one pass.** One branch and one workflow file per pass; where the variant needs a required check, create its ruleset on `main` and record its id. Confirm requiredness by GraphQL (`isRequired`) before the watch starts.
   - **Variant C:** no ruleset; non-required `opt-a` (60 s) and `opt-b` (240 s).
   - **Rollup repeat:** E3's design; required `req` (240 s), non-required `opt-early` (60 s) and `opt-late` (540 s).
   - **Failing non-required:** required `req` (240 s); non-required `opt-early` (60 s, passes) and `opt-fail-late` (540 s, then `exit 1`).
   - **Busy turn:** E3's design.

3. **Run the pass in its own announced, linked top-level thread** on the Claude driver. The executing thread opens the fixture PR, calls `watch_pull_request` with `until: "merged"`, and records every notification with its item time and the woken run's `requestedAt` from the thread activity log, against each check's `completed_at`.
   - **Busy turn:** in the turn woken by the `req` wake, the executing thread runs one declared command, `node -e "setTimeout(() => {}, 540000)"`, in the foreground (540 s, within the harness's 10-minute limit; with the `req` wake at 264–330 s after the jobs start, the turn spans the `opt-late` completion at 540 s and lasts at least 240 s past it). The command reads nothing. If the `req` wake arrives after `opt-late` completed, the pass is invalid. If the harness refuses the command, the variant is not run. At least 3 minutes after the busy turn ends, the parent posts one PR comment as the later event.
   - **Host build:** the parent reads the T3 Code build from the `_meta` serverInfo of one of its own T3 tool results in the same session, for example `t3_thread_read` on the executing thread, never by watching the fixture PR itself. Record which thread read it.

4. **Close the observation window from the parent.** The parent waits with `t3_thread_wait` and re-checks host timestamps after every return, because `timedOut` can return early. It ends the pass with a message no earlier than 10 minutes after the last check completion, and for the busy turn no earlier than 10 minutes after the later of that completion and the parent's PR comment, measured from host timestamps (check-run `completed_at` and comment `created_at` against the parent's own message time). On that message the executing thread calls `unwatch_pull_request` before anything else. Record when the window closed; a notification inside the window counts, and a later one is recorded without changing a classified row.

5. **Post one evidence comment per pass on #1024**, in E3's format: threads, fixture PR and head, run state, scenario, T3 Code build and who read it, driver and harness (install kind only as a reference, since no skill runs), fixture table with ruleset id, the busy-turn command where used, timeline with notification item times and `requestedAt`, classification against the posted prediction table, result and deviations. Use "Refs #1024", never a closing keyword.

6. **Clean up, then edit the comment.** After the unwatch, the parent closes the PR unmerged, deletes its branch, deletes the ruleset by its recorded id, removes the local clone, and confirms that the repository has no rulesets again. Then it edits the evidence comment to append a "Removed after posting" section, and archives the executing thread; archiving keeps the history behind the evidence links. If a ruleset or branch cannot be deleted, stop further passes and report it with its id.

7. **After the eighth pass, record the outcome on #1024.**
   - File one follow-up issue for what this plan does not observe: case (b) of the no-wake stop, status contexts such as `recensor/review`, and check conclusions other than success and failure. Search open issues for its exact title before filing and reuse one match. It uses "Refs #1024".
   - For each supported candidate, file one feature issue the same way: a narrowing of that candidate gated to the recorded host build and driver, for success and failure conclusions only, with the evidence links, the N1 requiredness assumption where it applies, a contract test that names its invariant, a host-build qualification record, and an ADR revision of the guarantee principle in its scope. It uses "Refs #1024".
   - Post one decision comment that applies the decision rule row by row, names N1 and N2 as supported, rejected or unsettled, states the N1 assumption, and links the follow-up issue and any feature issue. For an unsettled candidate it names the missing evidence.

### Phase B: `/effective-flow docs`

1. **Extend `### Observed watch events`** in `docs/developer-guide/t3-acceptance-runs.md` in place, keeping its heading and the separate qualification anchor `t3-code-claude-driver-portable-install` intact:
   - add the new observations per variant with their literal wake texts, the pass count, and the host build and driver per pass;
   - update the "Unresolved" and "Not observed" paragraphs, removing a case only when both passes settled it;
   - keep the no-guarantee sentence; replace the "tracked in #1024" sentence with the decision, a link to the decision comment, the follow-up issue and any feature issue, and keep "tracked in #1024" when the decision is unsettled;
   - keep it compact; the timelines stay in the evidence comments.

2. **Adjust the ADR sentence only under the rule above**, in the Consequences bullet that discusses observed `host-watch` wakes.

3. **Open the PR against `develop`.** On a settled decision its body says "Closes #1024"; on an unsettled one it says "Refs #1024" and asks the merging operator to decline the merge gate's "Tick & close" offer for #1024. It links the prediction comment, every evidence comment and the decision comment, and the follow-up and feature issues with "Refs". No closing keyword before any other number, even negated, because `.github/scripts/close-develop-issues.mjs` matches such phrases. No AI attribution, per `AGENTS.md`.

### Edge cases

- **The host build cannot be read:** record it in the pass's evidence as a deviation; the pass counts as an observation, but its rows are unsettled.
- **The host or driver changes between passes:** record each pass's build and driver; the affected rows are unsettled.
- **A pass contradicts its sibling:** record both; the row is unsettled.
- **A pass is invalid** (control mismatch, busy turn not spanning the event): record why; its rows are unsettled.
- **A ruleset or classic protection exists before a pass:** stop and ask the maintainer.

## Acceptance criteria

- [x] Before the first pass, #1024 carries one comment with the prediction table and decision rule unchanged from this plan.
- [x] #1024 carries one evidence comment per pass, two passes for each of variant C, rollup repeat, failing non-required check and busy turn. Each names the host build or its absence as a deviation, the driver, the busy-turn command where used, the timeline with notification item times and `requestedAt`, the classification against the posted table, the result, and a "Removed after posting" section.
- [x] #1024 carries a decision comment that classifies N1 and N2 as supported, rejected or unsettled by the posted rule and states the N1 requiredness assumption. Exactly one open follow-up issue covers case (b), status contexts and other conclusions. For every supported candidate, exactly one open feature issue proposes a host-build- and driver-gated narrowing with a contract test and an ADR revision of the guarantee principle. Each new issue references #1024 without a closing keyword.
- [x] `### Observed watch events` in `docs/developer-guide/t3-acceptance-runs.md` lists the new observations with literal wake texts, pass counts, and the host build and driver per pass. It has updated "Unresolved" and "Not observed" paragraphs, a no-guarantee sentence and links to the prediction comment, every new evidence comment, the decision comment and the new issues. The anchor `t3-code-claude-driver-portable-install` still resolves.
- [x] `docs/adr/t3-background-pr-wake.md` changes only in its observed-wake sentence, and only if the evidence contradicts it or outdates its qualifier. It gains no date or host version.
- [x] `git diff --stat origin/develop...HEAD` lists only the two docs and the archived plan file; nothing under `src/` or `test/` changes.
- [x] After the last pass, `sebastian-software/sf-test-repo` has no rulesets, `main` has no classic protection, and no fixture PR or branch of this plan is open.
- [x] The PR body says "Closes #1024" exactly when the decision is settled, and otherwise "Refs #1024" with the request to decline "Tick & close" for #1024. It has no closing keyword before any other number and carries no AI attribution.
- [x] `pnpm agent:check` and `node build.mjs` pass.
- [ ] Post-merge (maintainer): #1024 is closed by the merged PR when the decision was settled, and open otherwise.

## Validation plan

- `pnpm agent:check` through `t3-project`, for oxfmt formatting of the edited Markdown.
- `node build.mjs` through `t3-project`, which resolves the qualification anchor in the guide.
- `git diff --stat origin/develop...HEAD` shows only the two docs and the archived plan.
- `gh api` confirms the prediction comment, every evidence comment and the decision comment on #1024, and the follow-up and feature issues.
- `gh api repos/sebastian-software/sf-test-repo/rulesets` returns an empty list, `branches/main/protection` returns 404, and no fixture PR or branch of this plan is open.
- A grep confirms no test asserts strings from the edited sections; if one does, run it through `t3-project`.
- The full CI suite runs on the PR.

## Assumptions and open points

- Assumption (user decision, 2026-12-14): failure delivery and busy-turn delivery do not depend on whether the repository has required checks, so the failing and busy-turn rows, which run with a required `req`, count for N1.
- Assumption: `sebastian-software/sf-test-repo` stays public, and the maintainer's forge account can create and delete rulesets there, as for E3.
- Assumption: each pass takes 20–25 minutes including setup, the window and cleanup, so Phase A takes about three hours of attended time; the fixture needs no CI minutes beyond its jobs.
- Assumption: the parent thread can read the T3 Code build from the `_meta` serverInfo of its own T3 tool results, as the E3 launching thread did.
- Assumption: a self-authored PR comment posted through the forge CLI may not wake the thread; the busy-turn comment row then records "no comment wake", which is one of its expected outcomes.
- Assumption: a docs-only change leaves the `merge-gate` and `iterate` eval evidence unaffected, because no loaded `src/` file changes and no eval suite loads either doc.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         4 |    5 |
| Testability     |        0 |         5 |    3 |
| Scope           |        0 |         4 |    2 |
| Maintainability |        0 |         2 |    2 |

### Findings

- Architecture, Important: `/effective-flow docs` cannot launch threads, create rulesets or post issue comments, so the passes could not run inside it. Decision point, resolved by the user: Phase A runs from a top-level thread before the docs run, which receives its evidence.
- Architecture, Important: delivery to a busy thread may depend on the driver, but the decision rule pinned only the host build. Incorporated: all passes run on one driver, the rule requires one build and one driver, and the feature issue gates on both.
- Architecture, Important: a gated narrowing would still depend on a wake that is not guaranteed, which implicitly changes the ADR principle. Incorporated: the feature issue must name that principle and include an ADR revision.
- Error cases, Important: a ruleset requiring a check on `main` applies to every PR, so overlapping passes would change each other's requiredness. Incorporated: passes run strictly one after another, each checks the repository state first, and rulesets are deleted by recorded id.
- Error cases, Important: the busy-turn design gave each sub-case one pass, had no later event to tell a dropped event from a coalesced one, and named no start trigger or window length. Decision point, resolved by the user: two passes for the rollup case only; incorporated: the turn starts in the `req` wake turn, and a parent PR comment follows as the later event.
- Error cases, Important: nobody owned ending the observation window, and the executing thread cannot wait. Incorporated: the parent closes it, measured from host timestamps.
- Testability, Important: the decision rule referred to predictions and candidates that the plan never stated. Incorporated: the prediction table with candidates N1 and N2 and an exact decision rule.
- Scope, Important: the failing variant never failed the last pending check, the case a rollup-based narrowing depends on. Incorporated: a late failure after `req` has passed.
- Scope, Important: an inconclusive result had no tracking path once the PR closed #1024. Decision point, resolved by the user: #1024 stays open and the PR only references it when a candidate is unsettled.
- Error cases, Note: the evidence comment could not confirm a cleanup that happens after it. Incorporated: the comment is posted, then cleanup, then a "Removed after posting" section is appended.
- Error cases, Note: only rulesets were checked, not classic branch protection. Incorporated: `branches/main/protection` must return 404.
- Testability, Note: reading the host build from the watch tool result would need a second watch in the parent. Incorporated: the parent reads it from one of its own T3 tool results.
- Testability, Note: "install kind" does not apply when no skill runs. Incorporated: driver and harness are required; install kind is a reference only.
- Scope, Note: the clone lifecycle was contradictory. Incorporated: one fresh clone per pass, removed in its cleanup.
- Maintainability, Note: the time estimate of 5–10 minutes per pass was too low. Incorporated: 20–25 minutes per pass, about three hours in total.
- Maintainability, Note: there was no step for the run threads afterwards. Incorporated: each executing thread is archived after its cleanup.
- Deep review, Testability, Important: no step posted the prediction table before the first pass, so "fixed in advance" was unverifiable. Incorporated: Phase A step 0 posts it on #1024, and the criterion no longer allows the first evidence comment.
- Deep review, Testability, Important: the decision rule's branches overlapped, its expected texts were not comparable literals, and a control mismatch had no effect. Incorporated: matching by prefix ignoring the head suffix, defined row states, a rule over one build and driver across a candidate's needed rows, and control mismatches invalidating the pass.
- Deep review, Testability, Important: N1's needed failure and busy-turn rows run with a required check, unlike N1's configuration. Decision point, resolved by the user: an explicit assumption that these deliveries do not depend on requiredness, stated in the decision comment and any feature issue.
- Deep review, Testability, Important: the busy-turn row could pass without any notification meeting a busy thread. Incorporated: the pass counts only when the notification item was created inside the busy turn, with item time and `requestedAt` recorded, and the turn lasts at least 240 s past the completion.
- Deep review, Error cases, Important: the failing variant's late failure followed an earlier failure, and its 60 s gap to the `req` pass was below the observed 88 s latency. Decision point, resolved by the user: the early check passes and `opt-fail-late` fails at 540 s as the first failure.
- Deep review, Scope, Important: the busy-turn hold had no sanctioned mechanism, and the fallback contradicted the guide's keep-alive rule. Decision point, resolved by the user: one declared 540 s command as an approved fixture exception; a refusal means the variant is not run.
- Deep review, Scope, Important: the plan covered only case (a) with Actions check runs, yet a settled decision would close #1024. Decision point, resolved by the user: a non-goal scopes the decision, and a follow-up issue for case (b), status contexts and other conclusions is filed in every case.
- Deep review, Maintainability, Important: an edge case added repeat passes beyond the agreed eight. Incorporated: the repeat option is dropped; affected rows stay unsettled.
- Deep review, Maintainability, Important: the approval view omitted external writes in the body. Incorporated: it names the rulesets, the prediction comment, the edited evidence comments and the busy-turn PR comment.
- Deep review, Error cases, Note: the observation window was not anchored on the busy turn's last event. Incorporated: for the busy turn it runs at least 10 minutes past the later of the last completion and the PR comment.
- Deep review, Error cases, Note: the parent's wait mechanism and the unwatch owner were unstated. Incorporated: `t3_thread_wait` with timestamp re-checks, and the executing thread unwatches on the window-close message before cleanup.
- Deep review, Testability, Note: the parent's PR comment may not wake the thread. Incorporated: "no comment wake" is one of the row's expected outcomes, and an assumption records it.
- Deep review, Scope, Note: the candidates silently assumed success or failure conclusions. Incorporated: both candidates and any feature issue are restricted to them, and the follow-up issue carries other conclusions.
- Deep review, Error cases, Note: "Refs #1024" alone may not keep #1024 open, because the archived plan's issue header lets the merge gate offer "Tick & close". Incorporated: on an unsettled decision the PR body asks the operator to decline that offer.

## Open points

- No open points.

## Test results

- `pnpm agent:check` through `t3-project` (environment `effective-flow-node24-catalog-d03e`, Node 24.22.2, pnpm 12.5.1): exit 0, all 1925 matched files formatted.
- `node build.mjs` through `t3-project`: exit 0; all three targets built, the guide anchor `t3-code-claude-driver-portable-install` resolves.
- A grep over `test/`, `src/` and `build.mjs` found no assertion on strings from the edited sections.
- `gh api repos/sebastian-software/sf-test-repo/rulesets` returns `[]`, `branches/main/protection` returns 404, and no fixture PR or branch of this plan is open.
- The full CI suite runs on the PR.

## Review findings

- No review phase ran for this documentation change; no findings. The executing threads' reports were checked against host timestamps, and three misreports (`_meta` absence, one latency, a prefix-only failure text) were corrected in the evidence comments before the decision.
