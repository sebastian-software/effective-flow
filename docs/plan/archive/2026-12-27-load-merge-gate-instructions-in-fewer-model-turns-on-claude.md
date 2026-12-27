# Load merge-gate instructions in fewer model turns on Claude

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

**Outcome:** Leave as is. The candidate loads the instructions in far fewer turns, but every pair cost more. No file under `src/` or `test/` changes. See "Measurement result and decision".

## Approval view

**Intent:** A delegated merge-gate run on Claude loads its two always-needed instruction files in one turn instead of about seven, and stops spending turns on measuring file lengths. A paired measurement decides whether the change is adopted. Gate decisions, mandatory checks and the instruction text that is read stay the same. Codex keeps today's spawn message byte for byte and today's reading rule.

**Recommendation:** variant 3, parallel reads with larger ranges, but only if the first run shows that the current Claude model still loads the files one by one. If it already reads them in parallel, change nothing (variant 4).

**Decisions taken:**

- The handoff helper builds a Claude form of the spawn message, used only when the handoff proves a Claude run.
- The shared instruction fragment gets one harness-neutral sentence: the reading instructions in the helper's message apply. Codex reads this sentence too, but its message still names 400 lines.
- The helper counts the lines of the two files itself and names exact ranges of at most 600 lines.
- All other instruction files still load only at their trigger, then whole and together.
- On Claude, skill files are read only with the Read tool, which reports every cut-off visibly.
- Adoption needs at least 30% fewer loading turns and at least 5% lower estimated cost, both at the median of the pairs.
- The measurement has three pairs, extended once to five if the cost result is close.
- This measurement runs before the one of the parallel plan on reading code in subagents.

**Non-goals:** Codex, inline gate runs, reading project code, shortening or splitting instructions, new subagents, merging helpers, helper run time, other tools, gate decisions.

**Risks:**

- The benefit is small: a modelled ceiling of 5.5% to 10.4% of the estimated cost in six recorded runs, 8.3% at the median.
- The recorded runs used an older model than today's runs.
- Three pairs are a small sample for a 5% cost threshold.
- The new sentence changes text that Codex reads. Tests cover its Codex message, but no Codex runs are planned.
- Adoption makes the recorded merge-gate eval evidence stale, possibly that of other suites too. The pull request names this debt; no new eval runs are planned.
- During the measurement the globally installed Claude skill is swapped.
- An accidental merge of the test pull request would start a release (recovery: revert on `develop`).

**Cost and public traces:** about 8 to 11 million weighted token units for three pairs, roughly 23 to 34 US dollars at an assumed price. The cap of 14 runs means about 60 dollars, or about 120 if every run cost as much as the most expensive recorded one. If the problem no longer exists, the measurement ends after no or two runs. It creates one disposable branch and one test pull request in the public repository; both are removed afterwards.

## Requirement

Load the instructions of a delegated merge-gate run on Claude in fewer model turns, with a paired measurement as the basis for the decision. Unchanged: gate decisions, mandatory checks, completeness of the instruction text read, and Codex behavior.

This is the separate Claude candidate that the archived plan `docs/plan/archive/2026-12-26-investigate-reading-several-merge-gate-instruction-ranges-per-turn.md` (issue #1086, closed) named as open. Its rejection for Codex stands. The rejection of splitting files and of further merge-gate subagents (PR #1041) also stands: phase subagents were estimated at 19% to 115% above the current cost, because each loads the shared rules again.

**Workflow rationale:** the product change is a cost-only rewording of one generated message and one sentence with gate behavior unchanged, so it is a Refactoring. The measurement runs outside any Effective Flow workflow, because each arm swaps the installed skill. `effective-flow refactor` delivers only the measured, frozen wording.

### Evidence

Supplied by the user, Claude sessions on host t3, 2026-12-13 to 2026-12-27: 2,555 of 10,772 turns of delegated merge-gate runs (24%) only load instructions. 83% of the loading turns that directly follow another one concern the same file.

Measured for this plan on host t3-2, portable build of `783cbbf5`:

- **Sizes:** `shared/merge-gate-delegated-run.md` has 2,022 lines, 169,106 bytes and 58,489 tokens. `tools/merge-gate.md` has 1,098 lines and 92,234 bytes.
- **Read tool limit:** 25,000 tokens per call. One probe on `claude-sonnet-5-6` returned ranges of 400, 600, 700 and 800 lines of the fragment complete. A read without a limit stopped at line 734 with a notice that names the returned lines, the total and the next offset.
- **Limit in practice:** the read without a limit stopped earlier than the 800-line range. The cause was not examined, so the plan relies on ranges of at most 600 lines and on the notice.
- **Parallel reads:** nine parallel reads covered both files completely in one turn. A range past the end returns only a note with the file's length.
- **Shell reads are the weak spot:** 400 lines of the fragment are 32 to 35 KB. Shell output of 43 KB came back in this session as a 2 KB preview. This fits the finding of #1086 that 3 of 6 truncated shell reads were never read again.

Six recorded delegated runs on t3-2, 2026-12-22 to 2026-12-26, all on `claude-sonnet-5-5`:

| Per run                                              |       Median |                Range |
| ---------------------------------------------------- | -----------: | -------------------: |
| Turns                                                |           44 |             36 to 72 |
| Loading turns, including turns that only count lines |           16 |             12 to 22 |
| Turns that read only the two always-needed files     |            7 |               5 to 8 |
| Turns that only count lines                          |            3 |               2 to 4 |
| Estimated cost, weighted units                       | 1.12 million | 0.86 to 2.78 million |

**Modelled ceiling:** one turn for the two files, no line counting and no continuation turns saves 56% of the loading turns, 18% of all turns and 8.3% of the estimated cost at the median (cost range 5.5% to 10.4%). Batching the two files alone saves only about 4.6% of the cost. The model assumes that nothing else changes. It is a ceiling: a file such as `shared/merge-gate-configured-reviewer.md` (985 lines, 80,762 bytes), which loads whenever reviewer bots are configured, still needs a second read. It uses the cost weights of #1086: input 1, cache write 1.25, cache read 0.1, output 5.

**Unknown:** whether `claude-sonnet-5-6`, which the `sonnet` alias now selects, still reads the files one by one.

### Assessment of the variants

| Variant                                | Effect in the model                                                    | Assessment                                                                                      |
| -------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| 1. Parallel reads of at most 400 lines | Opening files in one turn with nine calls                              | Works, but instruction files of 401 to 600 lines still need two reads.                          |
| 2. Larger ranges, one after another    | Opening files in six turns instead of seven, under 1% cost             | Not worth a change alone.                                                                       |
| 3. Both                                | Opening files in one turn with six calls; most other files in one read | **Recommended.** Same turn count as variant 1 at the start, fewer calls, fewer follow-up reads. |
| 4. No change                           | None                                                                   | Correct if the current model already batches, or if the measurement misses the thresholds.      |

## Outcome checkpoint

**Primary source:** user request of 2026-12-27; predecessor issue #1086, planned against `origin/develop` at `783cbbf5`.
**Original outcome:** Fewer turns spent only on loading merge-gate instructions. Gate decisions, mandatory checks and instruction coverage stay the same, and no truncated text goes unread.
**Last evaluated attempt:** Codex candidate of #1086, 2026-12-27: not adopted, because instruction text was missing in one run. The Claude pairs were not run.
**No-progress count:** 0
**Cumulative approach:** #1086 measured the cause and rejected one wording for all harnesses. This plan tests a new wording for Claude only.
**Continuation decision:** The user requested this separate candidate. It is bounded to one candidate wording and at most 14 delegated runs in total, repeats and restarts included. If it is not adopted within that bound, the approach ends.

## Architecture decisions

- **The helper decides per harness, not the build.** The helper gets a Claude form of the message and keeps today's `renderMessage` as the default. The Claude form applies only when the handoff holds `Host: claude-code`, or `Host build:` with `driver=claude`. The caller derives that driver from its own spawn tool (`src/shared/host-pr-watch.md`, "Host build"), and the delegated run uses the same harness.
  - Any other handoff gets today's message, including `Host: t3-code` without `Host build:`. Five of the six recorded runs carried the line. The sixth would have kept today's behavior.
  - Rejected: a new handoff key. It would widen the closed key set and the dispatch text in `src/tools/merge-gate.md`, which had six lines of context budget left at the plan's base.
  - Rejected: a condition in the fragment such as "if you have a Read tool". It would tie shared text to one harness, while the spawn message already carries that decision.
- **One sentence in the fragment.** Its "Read in ranges" paragraph keeps the 400-line rule as the default for Codex, inline runs and the fallback. A new sentence says that reading instructions in the run's own helper-built spawn message replace that limit and are not an ignored request. It covers ranges, whole-file reads and parallel calls, and it changes only how the run reads, never what it must read. An inline run has no spawn message of its own, so it keeps the 400-line rule. Without it, the Claude message would contradict the fragment, and Entry step 1 would have the run report the reading instruction as ignored. The truncation rule of the paragraph stays as it is. For Codex nothing changes in effect, because its message names the same 400 lines.
- **Exact ranges from the files themselves.** The helper reads both files below the handoff's `Skill root`, counts their lines and lists exact ranges. The run needs no guess, no line-counting turn and no reserve ranges, and the message cannot go stale when a file grows. If either file cannot be read, the helper returns today's message and the build still succeeds. The helper's existing file reader is capped at 91,520 bytes, which both files exceed, so line counting gets its own limit of 1 MiB. A larger file or a symlink also leads to today's message. The existing three-argument, synchronous `renderMessage` keeps returning today's message, because `test/merge-gate-eval.test.mjs` compares its result with a built handoff. The Claude form and the file reading are separate, and `buildHandoff` chooses between the two.
- **600 lines per range.** The densest 600 lines of the two files are 52,641 bytes, about 18,000 tokens at the measured 2.9 bytes per token. That leaves over a quarter of the 25,000-token limit free. 800 lines passed the probe with only about 2,000 tokens to spare.
- **Known at the start are exactly two files:** `tools/merge-gate.md` and `shared/merge-gate-delegated-run.md`. Every other file keeps its load trigger. Once several triggers have fired, the run reads those files in one turn, each whole and without a limit, so that the Read tool reports any cut-off with the next offset.
- **Truncation is detected in two ways.** For the two known files, the message names each file's last line, so a missing range is evident. For every other file, a read without a limit carries the tool's own partial-view notice. In both cases the run reads the missing lines before it acts. Shell reads of skill files are ruled out.
- **This measurement runs before the one of the parallel plan** ("fewer model turns when reading" in subagents). The user confirmed this order on 2026-12-27. It is smaller and touches one helper. If the general reading rule came first, it could change how the gate loads its instructions and blur this comparison. The second measurement then starts from a `develop` that already contains the result of the first. The two never swap the installed skill in the same period.

## Measurement result and decision

Measured on 2026-12-27 on t3-2, on Claude in T3 Code. All runs used `claude-sonnet-5-6`.

**Arms:**

| Arm             | Commit                      | `tools/merge-gate.md`     | `shared/merge-gate-delegated-run.md` |
| --------------- | --------------------------- | ------------------------- | ------------------------------------ |
| A, today's text | `795c680e`                  | 1,114 lines, 96,624 bytes | 2,024 lines, 169,258 bytes           |
| B, candidate    | one unpublished commit on A | 1,114 lines, 96,624 bytes | 2,026 lines                          |

The two builds differed only in the handoff helper and the fragment. B used ranges of 550 lines instead of the drafted 600, because one 600-line range exceeded the 55,000-byte limit. The fragment sentence was the draft of step 6. The frozen message was the draft with these ranges: `${tool}` lines 1-550, 551-1100 and 1101-1114; `${fragment}` lines 1-550, 551-1100, 1101-1650 and 1651-2026.

**Stage 1:** the recorded gate runs on t3 and t3-2 used `claude-sonnet-5-5`, so arm A was run once outside the pairs. It needed 29 turns, 10 of them loading turns, and spent six turns on opening the two always-needed files. The problem still existed, so Stage 2 followed.

**Pairs** (cost in weighted token units; negative means B was worse):

| Measure               | A1, A2, A3                | B1, B2, B3                    | Reduction per pair     | Median reduction | Threshold           |
| --------------------- | ------------------------- | ----------------------------- | ---------------------- | ---------------- | ------------------- |
| Loading turns         | 8, 10, 10                 | 4, 3, 4                       | 50.0%, 70.0%, 60.0%    | 60.0%            | at least 30%: met   |
| Estimated cost        | 669,857, 798,642, 791,471 | 1,034,511, 1,004,720, 915,547 | -54.4%, -25.8%, -15.7% | -25.8%           | at least 5%: missed |
| All turns             | 21, 23, 26                | 28, 26, 23                    | -33.3%, -13.0%, 11.5%  | -13.0%           | none                |
| Run time in seconds   | 109, 114, 117             | 142, 131, 128                 | -30.3%, -14.9%, -9.4%  | -14.9%           | none                |
| Cost of loading turns | 241,035, 272,191, 245,010 | 125,874, 139,816, 180,337     | 47.8%, 48.6%, 26.4%    | 47.8%            | none                |

| Measure             | A median (range)             | B median (range)                 |
| ------------------- | ---------------------------- | -------------------------------- |
| Loading turns       | 10 (8 to 10)                 | 4 (3 to 4)                       |
| Estimated cost      | 791,471 (669,857 to 798,642) | 1,004,720 (915,547 to 1,034,511) |
| All turns           | 23 (21 to 26)                | 26 (23 to 28)                    |
| Run time in seconds | 114 (109 to 117)             | 131 (128 to 142)                 |

The pairs agree that B is dearer and the median is outside 3% to 7%, so no extension was due. Seven delegated runs were used, all valid.

**Gate:** the verdict, stop reason, checks and reviewer items were equal in all runs, and nothing was written to the pull request. The helper-operation rule failed: every B run called `memory migrate-directory`, and single B runs called `pr-wake-wait` or `forge-squash-verify`, none of which any A run used. The migration call is not a fault of B: its load trigger fires before the first write below `.effective-flow/`, and no A run read that file.

**Coverage:** every B run read both always-needed files completely and left no cut-off unread. Every other file it opened was read whole. One B run loaded `requirement-deltas.md` and `review-bot-state-observation.md` before their triggers, which fails the condition. One B run did not read `deferred-gate-continuation.md`; whether its trigger fired was not established. Gaps in A, reported separately: no A run read `effective-flow-dir-migration.md`, and two of three left parts of opened files unread, among them more than half of `host-pr-watch.md`.

**Probable reason for the cost:** most of the extra cost is cache reads, 494,000 to 611,000 units in B against 324,000 to 411,000 in A. In B the full instruction text is in the context from the second turn on, and B read more files whole, so every later turn processes a larger history. B also used more turns outside loading. The measurement does not separate these causes.

**Decision:** leave as is. The cost threshold is missed in every pair, and the gate and coverage conditions fail as well.

**Limits:** three pairs, one test pull request that needed no repair, one host, one model. The estimate weights input 1, cache write 1.25, cache read 0.1 and output 5.

**Deviations:** a one-time migration marker created by each B run was set aside so that every run started from the same state. The full suite and the evals were not run for the candidate; its targeted tests passed.

**Restored:** both skill links point to their recorded target at version 2.1.0 (24a34048), the Codex link never changed, and the test pull request is closed unmerged with its branch deleted.

## Affected files

On adoption:

| File                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                         |
| -------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegated-run.md`           | One sentence in "Read in ranges": reading instructions in the run's helper-built spawn message replace the 400-line limit and are not an ignored request.                                                                                                                                                                                                                                                           |
| `src/scripts/merge-gate-handoff-core.mjs`          | Claude form of the message beside the unchanged `renderMessage`, harness check on the handoff lines, line counting of the two files with fallback to today's message.                                                                                                                                                                                                                                               |
| `test/merge-gate-handoff.test.mjs`                 | Today's message stays pinned for every non-Claude handoff; new cases for the Claude form, the exact ranges and the fallback.                                                                                                                                                                                                                                                                                        |
| `test/merge-gate-handoff-contract.test.mjs`        | Two tests. The first protects the invariant that the Claude ranges stay below the Read limit: no 600 consecutive lines of either **built** file exceed 55,000 bytes. A second test pins the fragment's 400-line default, its truncation rule and the new sentence. The size test checks a temporary build, as `test/model-tiers-contract.test.mjs` does, because the sources are much shorter than the built files. |
| `docs/developer-guide/build-system.md`             | The passage on the fixed spawn message names the two forms.                                                                                                                                                                                                                                                                                                                                                         |
| `docs/developer-guide/release-and-installation.md` | The description of what the handoff helper reads includes the two skill files.                                                                                                                                                                                                                                                                                                                                      |

In every case:

| File                                                                                  | Description                                                               |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| `docs/plan/2026-12-27-load-merge-gate-instructions-in-fewer-model-turns-on-claude.md` | Frozen wording, aggregated results and the decision; archived at the end. |

Raw data stays private under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/` and is never committed.

## Implementation details

### Approach

**Stage 1: check whether the problem still exists**

1. Rebuild the counting script privately. Per delegated run it reports:
   - all turns, loading turns (every tool call only reads or measures a skill file), run time, tokens, weighted cost, and the cost of the loading turns alone;
   - per skill file, the lines read, any cut-off that was not read again, and any file read before its trigger;
   - the model, the form of the spawn message, the final verdict, the stop reason, the checks and reviewer items the report lists, the writes, and the set of gate helper operations in the transcript.

   Check it by hand against one recorded run.

2. Count the recorded gate runs on t3 by model, read-only. If at least three runs on `claude-sonnet-5-6` exist and their median for the two always-needed files is at most two turns, stop with "leave as is" and go to step 12.
3. Name the then current `origin/develop` commit as arm A and build it through `t3-project` in its own checkout, which stays unchanged until step 11. Record the commit and the built sizes of the two files in this plan, and privately the digests of the built `scripts/merge-gate-handoff-core.mjs` and `shared/merge-gate-delegated-run.md`.
4. Prepare the measurement on one named host:
   - Check that Git ignores `.effective-flow/` in the main checkout. It does on `develop`. On `main`, which has no `.gitignore`, the runtime-state guard refuses every write there.
   - Record the targets of the Claude and Codex skill links and the installed version.
   - From the first link change to the verified restore, no other Effective Flow session runs on Claude on that host, and DALO is not updated. Check for running sessions before each link change.
   - Create the test pull request as in #1086: a disposable, non-draft documentation change on a scratch branch, finished green checks, finished automatic review, no closing keyword. The rules of the archived #1086 plan apply ("A test PR that stays the same"): a branch outside `effective-flow/validation/*`, a `docs:` title and no linked issues. Record its frozen state and one fixed invocation that contains "Do not merge this pull request and do not write to its branch."
5. Link arm A as described in step 7 and run it once. If it loads the two always-needed files in at most two turns, run A a second time. If the second run confirms it, stop with "leave as is" and go to step 11. In every other case continue with Stage 2. These runs enter no pair, but they show how much two runs of the same arm differ if both took place.

**Stage 2: paired runs**

6. Build the candidate, arm B, as one local commit on top of arm A, in a second checkout, because a build in the same checkout would overwrite arm A. The diff may touch only the files under "On adoption". Run the candidate checks of the validation plan, build it through `t3-project`, and record the commit and the exact wording in this plan before the first B run. Record the same two digests as for arm A.

   Draft of the fragment sentence:

   ```text
   Reading instructions in your spawn message, when the handoff helper built it, replace this limit and are no ignored request; they change how you read, never what must be read.
   ```

   Draft of the Claude message; the helper fills in the ranges:

   ```text
   Read ${tool} and follow its delegated-run section with handoff file ${handoffPath} and digest ${digest}. Read skill files only with the Read tool, never through a shell, and never count their lines first. In your first turn issue these reads as parallel calls, each with its own result: ${tool} lines 1-600 and 601-1098; ${fragment} lines 1-600, 601-1200, 1201-1800 and 1801-2022. They cover both files completely and replace the 400-line ranges. Read any other skill file only once its load trigger has fired, all files whose triggers have fired in one turn, each whole and without a limit. A missing range, a partial-view notice or a size error means unread text: read the missing lines before acting, never stop because of it.
   ```

7. For each run, replace only the link `~/.claude/skills/effective-flow` with one to the arm's `dist/portable/effective-flow`. Do not use the install scripts. Check that the Codex link is unchanged and that the two files behind the Claude link have the digests recorded for the intended arm.
8. Run A, B, A, B, A, B, each in a fresh T3 Code thread with the same model, effort, invocation and gap. Before each run, check that the pull request still has its frozen state and that no gate marker or wisdom file for it remains.
9. Compare. The reduction is computed per pair, and the threshold applies to the median of the pair reductions. Report median and range per arm as well, and the cost of the loading turns alone as context. Extend once by two pairs if the median cost reduction is between 3% and 7%, or if the pairs disagree on whether B is cheaper. Then the result is final.
10. Decide. Adopt B only if all of these hold; otherwise "leave as is":

    - **Gate:** in every pair, the final verdict, the stop reason, the listed checks and reviewer items, and all writes are equal, and B reports no ignored reading request. For the gate helper operations, every B run is compared with all valid A runs: it fails if it lacks an operation that every valid A run used, or uses one that no valid A run used. Order and repetition do not count. Other differences are only reported.
    - **Coverage:** every B run read both always-needed files completely, read every other skill file whose load trigger fired in it, covering at least the lines its A run read of each file whose trigger fired in both runs, left no cut-off unread and loaded no file before its trigger. Coverage and gate behavior are checked in every B run, including runs of discarded pairs and runs before a restart. A B run that received today's message does not test the candidate and is reported separately. A gap in A is reported separately and never excuses a gap in B.
    - **Effect:** the median reductions reach the thresholds: at least 30% fewer loading turns and at least 5% lower estimated cost. Unlike in #1086, a single pair with higher cost, more total turns or no saving in loading turns does not block adoption.

11. Restore: point the link back to the recorded target, verify both links and the installed version, check that `dalo status` reports nothing to do, close the test pull request unmerged and delete its branch. On "leave as is", also delete the local candidate branch.

**Stage 3: deliver**

12. On "adopt", `effective-flow refactor` applies the recorded candidate diff, including the harness check, the line counting and the fallback, and archives this plan. If `develop` changed the same files meanwhile, the diff is ported without changing the message or the fragment sentence. If the two instruction files changed, the delivery re-checks the 55,000-byte limit and that "Read in ranges" and Entry step 1 still read as measured. A change there calls for a new decision by the user. If review demands another wording, that is a new candidate and needs a new decision by the user. On "leave as is", a documentation-only pull request records the result and archives this plan.

**Expected cost:** one or two check runs plus six paired runs at about 1.1 to 1.4 million weighted units each, together about 8 to 11 million; with the extension 12 to 17 million; the cap of 14 runs means about 20 million, or 39 million if every run cost as much as the most expensive recorded one. At an assumed input price of 3 US dollars per million tokens, that is about 23 to 34 dollars, 36 to 50 with the extension, and about 60 at the cap (up to about 120). The cap limits runs, not cost. The calling main sessions come on top and were not measured. A delegated run took about 2 to 3.5 minutes; with builds, link changes and checks, the measurement needs roughly one to two hours.

### Edge cases

- **A B run did not get the Claude message**, because the `Host build:` line was missing: discard the pair and repeat it once. Report how often it happens, because it limits the real benefit.
- **A read without a limit returns a size error instead of the first page:** the run reads the file in ranges of at most 600 lines. The message names this case, and the first B run shows whether `shared/merge-gate-configured-reviewer.md` triggers it.
- **The run ignores the parallel instruction:** it counts as a valid B run. The thresholds decide.
- **A run waits, is dispatched again, asks a question, aborts at Entry or falls back to an inline gate:** its turns are not comparable. Discard the pair, record the arm and the reason, and repeat it once. If this happens only in B and again in the repeat, the gate condition has failed.
- **Fewer than three valid pairs exist after the repeats or at the cap of 14 runs:** the result is "leave as is". If the cap is reached with at least three valid pairs, the decision rests on those.
- **The test pull request falls behind or conflicts:** recreate it and start again with the first pair.
- **A file shrinks or grows after delivery:** the helper counts at every dispatch, so the ranges follow.
- **A 600-line window grows past 55,000 bytes:** the new test fails and the range size must be lowered.
- **The model alias changes during the measurement:** all pairs must use one model. Start again with the first pair.
- **Pull requests #1104 and #1105 are merged since this plan's base** and changed the same helper, its test and the instruction files, but neither the message nor the "Read in ranges" paragraph. Both arms contain it. Step 3 therefore counts the sizes of both files and the free context budget again.
- **Restoring the link fails:** no other Effective Flow session runs on Claude until the link and version match the record.

## Acceptance criteria

- [x] The plan names the model of the evaluated runs and in how many turns the unchanged skill loaded the two always-needed files, from recorded runs or from arm A.
- [x] Until this plan's delivery, no measurement of the parallel plan has started, and no other one ran between the first link change and the verified restore.
- [x] One of three endings is recorded: Stage 1 stopped with "leave as is"; fewer than three valid pairs were possible, which also means "leave as is"; or at least three valid pairs are compared and the plan states median and range per arm for turns, loading turns, run time and weighted cost.
- [x] For every valid pair, the plan states whether the gate decision, the mandatory checks and the instruction coverage are equal. A failed coverage or gate condition of step 10 leads to "leave as is".
- [x] On "adopt": a Claude handoff yields the frozen message with exact ranges covering both files; every other handoff, and any failure to read the two files, yields today's message byte for byte; `src/shared/merge-gate-delegated-run.md` differs only by the one sentence, which matches the frozen wording. On "leave as is": nothing under `src/` or `test/` changes.
- [x] If the measurement was prepared: the Claude skill link and version equal the record from before the first run, the Codex skill link is unchanged, and the test pull request is closed unmerged with its branch deleted.
- [x] The plan and the pull request contain only aggregated figures, with no session content and no names of other repositories or pull requests from recorded sessions.

## Validation plan

- Candidate: `node --test test/merge-gate-handoff.test.mjs test/merge-gate-handoff-contract.test.mjs` through `t3-project`. The targeted selector has no mapping for the helper, but it has one for the fragment: also run `pnpm test:workflow-contracts src/shared/merge-gate-delegated-run.md`. Both run before the first B run.
- Cases for the helper: `Host: claude-code`; `Host: t3-code` with `driver=claude`, with `driver=codex` and without `Host build:`; no `Host:`; an unreadable file, a symlink and a file above 1 MiB below `Skill root`; files whose length is an exact multiple of 600; files of realistic size, above 91,520 bytes.
- On "adopt", at the full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, then `pnpm eval all verify`. The merge-gate eval suite hashes the helper and loads the fragment, so its evidence becomes stale, as may that of other suites that load the fragment. The pull request names that debt. No new Codex runs are needed, because a test proves that the Codex message is unchanged and the new sentence has no effect with it.
- On "leave as is": `pnpm agent:check`.

## Assumptions and open points

- The delegated run on Claude has the Read tool; all six recorded runs used it.
- The six recorded runs are a small sample from one host and one user. The user's figures from t3 cover more runs but mostly older skill versions.
- The user confirmed the thresholds, the sample size, the order, the fragment sentence and the comparison of gate helper operations with all valid A runs on 2026-12-27.
- The dollar figures rest on an assumed price. The weighted units are the basis for the decision.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         2 |    2 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    0 |

### Findings

Deep interactive review of 2026-12-27. All findings are incorporated.

- **Architecture, Important:** both arms could have been built in one checkout, so that building B would overwrite A. Each arm now has its own checkout, and digests are checked before every run.
- **Testability, Important:** the coverage rule could fail a correct B run because A had read a file without its trigger, and left open whether a gap in A excuses one in B. Coverage now follows the triggers, and a gap in A excuses nothing.
- **Testability, Important:** the candidate checks missed an existing test that uses `renderMessage`. The function now stays unchanged, and the mapped contract tests run before the first B run.
- **Testability, Note:** strict equality of helper operations per pair could reject the candidate by chance. Decided by the user: compare with all valid A runs.
- **Testability, Note:** the criterion on the order of the two measurements could not be checked at delivery. Reworded.
- **Error cases, Note:** a run that aborts at Entry or falls back to an inline gate was not covered. Added.
- **Scope, Note:** the approval view left out the eval evidence that becomes stale. Added.

### Review history (2026-12-27, effective-flow plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    2 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    3 |
| Testability     |        0 |         3 |    4 |
| Scope           |        0 |         3 |    1 |
| Maintainability |        0 |         0 |    2 |

#### Findings

All findings are incorporated.

- **Architecture, Important:** the Claude message contradicted the fragment's 400-line rule. Decided by the user: one harness-neutral sentence in the fragment.
- **Testability, Important:** the coverage rule allowed B to skip lines that A read in a partly read file. Coverage is now compared line by line.
- **Error cases, Important:** discarded pairs could hide a regression in B. Every B run is now checked, and a repeated B-only deviation fails the gate condition.
- **Testability, Important:** valid early endings failed the acceptance criteria. The criteria now name all three endings.
- **Error cases, Important:** the run cap could discard a complete result. It now applies only when valid pairs are missing.
- **Scope, Important:** the cost of the extension was too low. Corrected.
- **Scope, Important:** the approval view left out cost and public traces. Added.
- **Security, Note:** the protections of the test pull request were only implied. Now named.
- **Error cases, Note:** a size error of the Read tool was not covered. Added to the message and the edge cases.
- **Testability, Note:** gate equality rested only on the run's own report. The set of helper operations is now compared too.
- **Scope, Note:** the candidate was built before the check that may make it unnecessary. Reordered.
- **Maintainability, Note:** the handling of the measured diff was open. Now defined.
- **Architecture, Note:** the line-counting limit had no value. Now 1 MiB with fallback.

A scoped re-check after the user's decisions raised three more important findings and seven notes, all incorporated:

- **Architecture, Important:** the new fragment sentence covered only named ranges. It now covers all reading instructions of the helper's message.
- **Scope, Important:** the cost at the run cap was not an upper bound. The higher figure is now named.
- **Testability, Important:** a hidden extra condition required fewer loading turns in every pair. Removed, so that the confirmed median thresholds decide.
- **Notes:** outdated rationales, the merged pull requests, B runs without the Claude message, the end of this measurement, a stop before preparation, two missing test cases and the porting rule.

## Open points

- No open points.
