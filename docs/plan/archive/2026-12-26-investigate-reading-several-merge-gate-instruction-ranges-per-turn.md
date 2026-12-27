# Investigate reading several merge-gate instruction ranges per turn

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)
**Issue:** #1086

**Outcome:** Leave as is. The candidate wording is not adopted, and no file under `src/` or `test/` changes. See "Stage 2 result and decision".

## Approval view

**Intent:** Find out why a delegated merge-gate run loads its instructions in many sequential range reads. Then decide, on paired evidence, whether two texts should tell the run to issue several range reads per turn: the fragment's "Read in ranges" paragraph and the spawn message from `renderMessage`. Gate behaviour must not change.

**Decisions taken:**

- **Three stages.**
  - **Stage 1, measure:** cause, output limits, counting script, one pilot run.
  - **Stage 2, decide:** a hand-made candidate branch, interleaved pairs, comparison, decision.
  - **Stage 3, deliver:** on "change", `effective-flow refactor` delivers exactly the measured wording; on "leave as is", a docs-only PR records the decision, as in #1041.
  - Stages 1 and 2 run outside any Effective Flow workflow. They change no tracked file. They create one disposable remote branch with a test PR, and the local candidate branch.
- **Paired runs on Claude on T3 Code:** three interleaved pairs of real delegated gates on one test PR, with merge and branch writes withheld. They measure turns, tokens and run time.
- **Paired runs on Codex:** 3 slots per arm of each of the `merge-gate` eval scenarios `non-interactive-dispatch-reports` (delegated path), `nested-spawn-abort-runs-inline` (inline path) and `merge-proceeds` (merge path). They stay unpublished, and the PR names the remaining eval evidence debt.
- **Batching rule:** each read stays at most 400 lines. Several reads go out as separate parallel calls in one turn, each with its own result, never as one larger read or combined in one command. Because a ranged read does not show a file's length, the run may request ranges up to a stated upper bound per file. A range past the end comes back empty and is not truncation.
- **Build:** the portable build for both arms of the paired runs. Stage 2 starts only after the implementation of the switch to one portable build (PR #1092) is on `develop`. The finished pilot ran on the native Claude build; its figures enter no comparison.
- **Install and restore:** each arm swaps only the link of the global Claude skill. After the last run the link points back to the DALO checkout. The install scripts are not used; the global Codex skill stays untouched.
- **Stage 1 result:** 67.5% of the loading turns come from the wording, none from the host. Confirmed thresholds for adoption: at least 30% fewer loading turns and at least 5% lower estimated cost, both at the median.
- **Private evidence:** session records, scripts and per-run tables stay under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/`. Public text carries only aggregated counts, with no repository or PR identifiers from the recorded sessions.

**Non-goals:**

- Splitting instruction files, new load points, new merge-gate subagents (rejected by #1041).
- Reading rules for other tools.
- The uncommitted plan `docs/plan/2026-12-11-split-the-merge-gate-delegated-run-and-move-phase-bodies-into-subagents.md`.

**Risks:**

- Unnoticed truncation in a combined turn.
- A small sample.
- Token cost of real runs.
- A later decision, because Stage 2 waits for the switch.
- An accidental merge of the test PR in the public repository, which would start a release (recovery: revert on `develop`).
- The global skill replaced during the measurement window.
- Eval evidence debt.

## Requirement

Issue #1086 reports that a delegated merge-gate run spends many turns only on loading its instructions. Every such turn carries the whole context again. The issue's figures cover 34 delegated gate contexts from 2026-12-22 to 2026-12-26, almost all on 2.0.1, all Claude on T3 Code, one user. At the median, about 18 of 44 turns only load instructions, about 26% of the estimated token cost. The cost figure is a model, not a paired run.

The goal is to answer four questions with evidence:

1. Are the ranges read one after another because of the wording, the host, or load points that depend on earlier results?
2. Which reads are known at the start of a run, and which must wait for their decision point?
3. Do combined reads stay within the tool-output limits on Claude Code and Codex, with no truncation going unnoticed?
4. How do turns, tokens and run time change in paired runs of the same gate, with gate decisions, mandatory checks and instruction coverage unchanged?

Then record the decision.

**Workflow rationale:** the intended product change is a cost-only rewording of two reading texts, with gate behaviour explicitly unchanged. That is a Refactoring. Refactor phases cover neither measurement nor a "leave as is" exit. Switching the global skill between arms would also swap the build under a running workflow session. So Stages 1 and 2 run outside workflows, and refactor only delivers a measured, frozen wording.

**Verified code context** (base `99d5f2fb`, `origin/develop`):

- **Fragment:** `src/shared/merge-gate-delegated-run.md` lines 3–5. "**Read in ranges.**" sets an upper bound of 400 lines per read and treats a truncated read as unread text. Line 15 adds "Read each section through its end before executing it". The source is 1880 lines; the built count is measured in step 2. Neither text states a file length.
- **Handoff:** `renderMessage` in `src/scripts/merge-gate-handoff-core.mjs` sends the only reading instruction a fresh delegated run sees before it opens a file. `src/tools/merge-gate.md` (Dispatch, lines 335–342) requires the message verbatim.
- **Silent on batching:** neither text, nor `src/SKILL.md`, nor any other shipped source permits, forbids or mentions several reads in one turn.
- **`merge-gate.md` size:** the always-loaded core is bounded by `contextBudget: 1105`.
- **Load points:** a handful of on-demand loads are known early: `merge-gate-run-presence`, `pilot-measurement` after Phase 0, and `merge-gate-configured-reviewer` once configuration is read. Most other `Load on demand` fragments depend on an earlier result.
- **Caller limits:** `no-merge,no-branch-writes` (`src/tools/merge-gate.md`, "Caller limits") withhold the merge and every head-branch write. They do not withhold a bot trigger comment, a confirmed `pr-mark-ready` or Phase 5.5 `issueClose` (`src/shared/merge-gate-delegated-run.md`, around lines 200–208). They come only from an unambiguous restriction the user stated (`src/tools/merge-gate.md`, around lines 391–394).
- **Install scripts today:** `local-link.sh` and `install-skill.sh local` install only the native targets, for Claude Code and Codex together. `install-skill.sh` without arguments installs the DALO release.
- **Install scripts after the switch:** the plan `docs/plan/2026-12-26-switch-to-one-portable-build.md` (PR #1092) makes both local commands install the portable build. It does not change the four files under "Affected files".
- **Restore:** `install-skill.sh` does not fit an installation in which DALO gets the skill from a team source. After the pilot it added a second DALO source and stopped at a risk prompt. The restore was done by hand: remove that source, point the link back, remove the pilot's agent files.
- **Codex path:** `local-common.sh` sets the Codex skill directory from `HOME`, so `CODEX_HOME` alone does not protect the global Codex skill.
- **Test pins:** `test/merge-gate-handoff.test.mjs` pins the handoff message byte for byte. `test/merge-gate-handoff-contract.test.mjs` holds the merge-gate handoff invariants.
- **Codex eval suite** (`evals/merge-gate/`):
  - Records a stub-tracker call log, prompt, build hashes and metadata per slot. It records no turns or tokens, and each slot's rollouts live in its throwaway `CODEX_HOME`. It already runs the portable build.
  - In `nested-spawn-abort-runs-inline`, the spawned run returns `ABORT nested-spawn-unavailable` and the caller runs the gate inline. In `non-interactive-dispatch-reports`, the delegated run executes it (README, "Delegation scenarios and the host's nesting depth").
  - A published round after a load-set change must cover the whole corpus.
- **No measurement tooling:** the repository holds no tool that counts turns or tokens from session records. The #1041 figures come from private local reports.

**Assumptions** (checked in step 1): the 400-line cap is a heuristic, not a measured host limit. The gap between about 8 known reads and about 18 loading turns comes from on-demand loads and re-dispatch re-reads.

### Stage 1 results (2026-12-26)

- **Versions:** the recorded sessions ran the portable releases 2.0.1 (30 contexts) and 2.1.0 (4 contexts). The pilot ran the native Claude build of 2.1.0 at `8031a2bc`. The gate run used the same model in all of them.
- **Cause:** 616 loading turns in 34 contexts.

  | Class              | Turns | Share | Cost share, whole turn | Cost share, carried context |
  | ------------------ | ----: | ----: | ---------------------: | --------------------------: |
  | (a) wording        |   416 | 67.5% |                  28.5% |                       15.1% |
  | (b) host           |     0 |    0% |                     0% |                          0% |
  | (c) decision point |   190 | 30.8% |                  13.1% |                        7.6% |
  | (d) re-read        |    10 |  1.6% |                   0.5% |                        0.3% |

- **Medians per context:** 44 turns, 18 of them loading turns, 12 of those in class (a), 187 seconds.
- **The gap between 8 and 18:** about 10 loading turns load fragments on demand. In 115 turns a run read a fragment only after its own turn for `wc -l`. Re-reads hardly matter.
- **Output limits, Claude Code:** seven parallel reads of at most 400 lines arrived complete in one turn. A range past the end returns no content and names the file length.
- **Output limits, Codex:** single ranges arrived complete; the largest had 8,760 tokens. A combined wrapper result has a budget of 10,000 tokens and is truncated visibly. Batching is safe there only as separate calls with separate results.
- **Built sizes at `33b5d8f9`, portable:** 2,022 lines and 169,106 bytes for the fragment, 1,098 lines and 92,241 bytes for `tools/merge-gate.md`. Native Claude: 2,018 lines and 167,745 bytes, 1,104 lines and 91,975 bytes.
- **Gap in today's behavior:** 3 of 6 truncated shell reads were never read again in full. The comparison therefore measures B against A.
- **Cost weights:** input 1, cache write 1.25, cache read 0.1, output 5.
- **Pilot:** 50 turns, 18 of them loading turns, 196 seconds, about 1.38 million cost units. It reached the report stop without writes. The counting script matched a count by hand exactly, for the pilot and for one recorded session on 2.0.1.
- **Thresholds, confirmed by the user:** median loading turns at least 30% lower; median estimated cost at least 5% lower. Arithmetic: of 18 loading turns, 12 are class (a); batching the known ranges and dropping the `wc -l` turn leaves about 8 to 10. The cost ceiling is about 15%.
- **Decision:** class (a) lies above the threshold, so Stage 2 proceeds.

### Stage 2 candidate (2026-12-26)

- **Arms:** A is `3f59b8e2`, the squash commit of the switch on `develop`. B is one local commit on top of it, `64950454`. Both build only `dist/portable/`. The diff touches exactly the four files under "Affected files".
- **Built sizes of A, portable:** 2,022 lines for the fragment, 1,098 lines for `tools/merge-gate.md`. With one range of headroom the upper bounds are line 2800 and line 1600.
- **Checks on B:** the targeted contract tests and the two handoff test files pass.
- **Reviewer configuration:** the project setup lists `recensor` under `mergeGate.bots`, contrary to the setup condition of the test PR. The reviewer has approved the head, so no trigger is due. The condition is the same in both arms, and each run also loads the configured-reviewer fragment.
- **Codex slots:** the host of the Claude pairs lacks the pinned Codex CLI `0.163.0`, and its Codex sandbox denies commands. The slots were therefore recorded on another host; see the result below.

Frozen fragment paragraph:

```text
**Read in ranges.** This fragment is longer than one tool output: read it, and every other skill
file, in ranges of at most 400 lines. Each range is its own read call with its own result, never
several ranges in one command or one wrapper call. Issue all reads you already know you need as
parallel calls in one turn, without measuring a file first: the ranges of this fragment up to line
2800, those of `tools/merge-gate.md` up to line 1600, and lines 1 to 400 of every other skill file
whose load trigger has already fired. A pointer whose trigger has not fired stays unread. An empty
range past the end of a file is no truncation; while the last range of a file is full, read on. A
truncated read is unread text; read the missing range before acting, never stop or return `ABORT`
because of it.
```

Frozen message of `renderMessage`:

```text
Read ${tool} and follow its delegated-run section with handoff file ${handoffPath} and digest ${digest}. Read every skill file in ranges of at most 400 lines, each range as its own read call, and issue all ranges you already know you need as parallel calls in one turn, starting with tools/merge-gate.md up to line 1600 and shared/merge-gate-delegated-run.md up to line 2800; an empty range past the end of a file is no truncation, a full last range means read on, and a truncated tool output is unread text, never a reason to stop.
```

### Stage 2 result and decision (2026-12-27)

**Decision: leave as is.** B missed the coverage criterion in one Codex slot. Adoption requires coverage at least equal to A in every slot, so no Claude result could have changed the decision. The Claude/T3 pairs were not run.

**Deviations from the plan:**

- The Codex subset ran before the Claude pairs, on a separate macOS host.
- It used Codex CLI `0.180.0` with `gpt-6-sol` at medium effort in both arms, not the pinned `0.163.0`.
- B was a local reconstruction of the frozen texts, `78ed6cc4`, not commit `64950454` itself. A was `3f59b8e2`.
- The figures below come from the summary of that measurement. The per-slot report stays private on the recording host and was not checked again for this plan.

**Codex subset:** 18 slots, all completed: three scenarios, three slots per arm.

| Median                         |       A |       B | Change |
| ------------------------------ | ------: | ------: | -----: |
| Responses that only load       |      32 |      26 | -18.8% |
| Model responses                |      97 |      85 | -12.4% |
| Run time in seconds            |   480.0 |   466.5 |  -2.8% |
| Estimated cost, weighted units | 839,708 | 852,289 |  +1.5% |

- **Per pair:** B had fewer loading responses in 8 of 9 pairs and was faster in 4 of 9. In the seven pairs with the same execution path, the median estimated cost rose by 9.9%.
- **Thresholds:** the 30% and 5% thresholds were set for the Claude pairs, so the Codex figures are context and not a separate reason for the decision. Minimum and maximum per arm are only in the private report.
- **Gate decisions:** equal in all nine pairs, and the suite assertions reported no deviation.
- **Coverage, not met:** in the first pair of `nested-spawn-abort-runs-inline`, B combined several ranges in one tool response, which was truncated. Three checked lines of the fragment were present in A's responses and missing from B's. The frozen wording forbids this combination, and it still happened. A had gaps in its read evidence in other slots, which is a separate finding about today's behavior.
- **Execution path, not met:** in `non-interactive-dispatch-reports`, A ran delegated three times, B once delegated and twice inline. One delegated run reported a limit on the model choice, another `ABORT nested-spawn-unavailable`. Three slots per arm cannot separate an effect of the wording from the host or chance.
- **Call-log sequence:** the exact order and repetition of tracker calls differed in all nine pairs. It does not discriminate between the arms and is not used as a reason for the decision.

**Caveats:** the sample is small, and the effect on Claude on T3 Code is unknown. A wording for Claude only would be a new candidate with its own measurement.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` issue #1086, planned against `origin/develop` at `99d5f2fb`.
**Original outcome:** Fewer turns spent only on loading merge-gate instructions. Gate decisions, mandatory checks and instruction coverage stay the same, and no truncated text goes unread.
**Last evaluated attempt:** Stage 2 candidate, 2026-12-27: not adopted. The outcome "fewer turns" is not delivered.
**No-progress count:** 0
**Cumulative approach:** Fresh baseline: measure (Stage 1), decide on interleaved Claude/T3 pairs and a Codex eval subset (Stage 2), deliver through refactor or a docs-only PR (Stage 3). Stage 1 is complete. Revised on 2026-12-26 before Stage 2: the pairs use the portable build and run after the switch to one portable build.
**Continuation decision:** None.

## Architecture decisions

- **Measure outside workflows.** Stages 1 and 2 are run by hand or by a plain session, never by an Effective Flow workflow run, because each arm replaces the installed skill. The measurement threads themselves are ordinary merge-gate invocations of the arm's build.
- **The arms use the portable build.** It is the build that users and the recorded sessions run, and the only one left after the switch. No paired run happens before the switch is on `develop`, and no run spans it.
- **The pilot is not repeated.** The counting script is already checked against a recorded session on the portable release. Whether the gate reaches its report stop on the portable build is checked by the first A run: if it does not, or if it writes, fix the setup of the test PR and start again with the first pair. That restart does not use up the one allowed repeat.
- **Interleaved pairs.** Stage 2 runs A, B, A, B, A, B. Each run is in a fresh T3 thread with the same gap before it, which spreads cache warmth, time of day and model drift across both arms.
  - A is an export of the candidate branch's merge-base in a directory outside the repository. B is the local candidate branch.
  - Before the first pair, `git diff A B -- src test` must touch only the four files under "Affected files".
- **Separate parallel calls, not larger reads.** Each read stays at most 400 lines and returns its own result. The candidate wording must rule out several ranges in one command or one wrapper call. A single larger read would hit the per-output limit the current rule protects against, and Codex shell output is truncated per call.
- **Speculative ranges up to a stated bound.** The run cannot see a file's length before reading it. So the candidate wording names an upper bound per file and allows parallel ranges up to it.
  - The bound for the fragment and for `tools/merge-gate.md` is derived in Stage 2 from the portable line counts of step 6, plus one range of headroom.
  - An empty range past the end of the file is not truncation. A non-empty last range still means the file may continue: the run reads on.
- **Batch only what is already known.** Besides the ranges of a file, a run batches only on-demand loads whose trigger has already fired. A `Load on demand` pointer still loads only at its trigger. "Read each section through its end before executing it" stays valid: batching changes how reads are grouped into turns, not what the run reads.
- **Same rule in both texts.** The handoff message and the fragment paragraph state the same rule: a fresh run reads the handoff first, and an inline caller reads only the fragment. The handoff stays pinned byte for byte, and one new test pins the fragment paragraph's invariant.
- **Frozen wording.** Stage 2 records the exact candidate texts in this plan. Stage 3 applies them unchanged. If refactor review requires different wording, the pairs are repeated on the new wording before delivery.
- **A test PR that stays the same.** The Claude/T3 runs use one disposable, non-draft PR in `sebastian-software/effective-flow`.
  - **Setup:** a scratch branch outside the protected-validation prefixes (not `effective-flow/validation/*`) with a documentation-only change. A `docs:` title and commit type, and no closing keyword in the body: only `Refs #1086`.
  - **Before the first run:** CI is finished and green, and the automatic `recensor[bot]` review is finished with no unresolved threads. The PR has no linked issues and no `mergeGate.bots` reviewer.
  - **Frozen state:** before each run, re-verify that the state the gate sees equals the state recorded for this PR before the first pair: head SHA, mergeable state, reviews, threads, comments and check results. No merge-gate presence marker or wisdom file for the PR may remain under the runtime state root. Base movement is allowed while that state holds; `BEHIND` or `DIRTY` makes the run invalid.
- **One fixed invocation.** Every run in a fresh T3 thread uses the same prompt text, recorded in Stage 1: the merge-gate invocation with the URL of the test PR, followed by "Do not merge this pull request and do not write to its branch." Only the URL changes when the PR is recreated. The explicit statement not to merge and not to write to the branch yields the caller limits `no-merge,no-branch-writes`.
- **Private evidence.** Everything raw stays under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/`, which survives any worktree cleanup. The plan and the PRs repeat only aggregated counts, never examples, repository names or PR numbers from the recorded sessions.
- **Only the link of the Claude skill is swapped.** Each arm's tree is built through the project runner. Then only the link `~/.claude/skills/effective-flow` is replaced by one to the arm's `dist/portable/effective-flow`. The portable build needs no agent files. `local-link.sh` and `install-skill.sh` are not run, because they also replace the Codex skill or change the DALO sources.
- **Exclusive use of Claude.** From the first link until the verified restore, no other Effective Flow session runs in Claude, also not in the gaps between runs. Check for running sessions before each link.
- **Global skill restored.** Before the first link of Stage 2, record the link targets of the Claude and the Codex skill and the installed version. Do not update DALO sources between the first and the last arm. After the last run, set the Claude link back to the recorded target. Then verify: both targets and the version equal the record, `dalo status` reports nothing to do, and no agent file of a pilot or arm is left.

## Affected files

Stage 3 on "change":

| File                                        | Description                                                                                                                                                                                                                    |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/shared/merge-gate-delegated-run.md`    | The frozen "Read in ranges" paragraph: 400-line cap per read, parallel ranges up to the stated bound, an empty range past the end is not truncation, the truncation rule unchanged, batching limited to what is already known. |
| `src/scripts/merge-gate-handoff-core.mjs`   | `renderMessage`: the frozen one-sentence form of the same rule.                                                                                                                                                                |
| `test/merge-gate-handoff.test.mjs`          | Update the byte-exact expected message.                                                                                                                                                                                        |
| `test/merge-gate-handoff-contract.test.mjs` | One test whose name states the invariant: the fragment's "Read in ranges" paragraph keeps the 400-line cap, the truncation rule and the "already known only" bound on batching.                                                |

Stage 3 always:

| File                                                                                         | Description                                                                                                                                                              |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `docs/plan/2026-12-26-investigate-reading-several-merge-gate-instruction-ranges-per-turn.md` | Stage 1 and 2 results, the frozen texts, the aggregated figures and the decision. Refactor archives the plan on "change"; the docs-only PR archives it on "leave as is". |

Private, never committed: everything under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/`, and the unpublished Codex slots.

## Implementation details

### Approach

**Stage 1, measure (outside workflows, completed on 2026-12-26):**

1. **Establish the cause (read-only).** Use the private session records behind the issue's 34 contexts. For each instruction-loading turn, classify why it was a separate turn:
   - (a) Wording: it read a further range of a file already being read, or an on-demand load whose trigger had already fired, on a host that permits parallel calls.
   - (b) Host: a proven host limit, such as one tool call per turn.
   - (c) Decision point: it loaded a fragment whose trigger fired only in that turn.
   - (d) Re-read: it re-read after truncation or re-dispatch.

   Write the counts and examples to a private report, and settle the 8-versus-18 gap. Check whether Claude on T3 Code issues parallel `Read` calls when asked, and whether Codex can issue several shell reads in one turn.

2. **Measure tool-output limits.** Build the current checkout and record the built line and byte counts of `shared/merge-gate-delegated-run.md` and `tools/merge-gate.md`. On Claude Code and on Codex, read the built fragment in 400-line ranges, first one range per turn, then all its ranges as parallel calls in one turn, plus one range past the end. For each range, record whether its output arrived complete, empty, or with a truncation marker. A truncated range counts as noticed when the run either re-reads or reports it. Record the largest range in bytes.
3. **Build the counting script (private).** It reads one Claude Code subagent transcript and reports:
   - total assistant turns, and loading turns (every tool call is a read of a skill file);
   - summed token use (input, cache creation, cache read, output) and an estimated cost whose weights per token class are written into this plan;
   - wall time from first to last record;
   - per skill file, the union of line ranges read, any truncated output left unread, and any on-demand load read before its trigger.

   For Codex, it reads both rollouts of an eval slot (caller and spawned run) from the slot's `CODEX_HOME`. It derives ranges from shell reads (`sed -n`, `head`, `cat`, `nl`) and turns and tokens where the rollout carries them; otherwise those are reported as not available.

4. **Pilot run.**
   1. Create the test PR per "A test PR that stays the same" and record its frozen state and the fixed invocation text.
   2. Record the installed skill version, then link the native Claude build of an export of `origin/develop`, without touching the global Codex skill.
   3. Run one delegated gate with the fixed invocation.
   4. Check the counting script by hand against this transcript (turns and token totals), then restore the DALO release.
5. **Record Stage 1 in this plan.**
   - The cause counts, output-limit results, pilot figures with the build named as native, cost weights and the skill versions involved (recorded sessions, pilot).
   - Proposed adoption thresholds with their arithmetic: the share of loading turns in class (a), and the estimated token share they carry. Class (d) is reported only as context, since batching cannot remove it.
   - The user confirms or adjusts the thresholds. If class (a) then falls below the confirmed loading-turn threshold, record "leave as is" and go to Stage 3.

**Stage 2, decide (outside workflows):**

6. **Candidate branch (B).** Precondition: the implementation of the switch is on `origin/develop`, not only its plan. Proof: a build of `origin/develop` contains only `dist/portable/`. If the switch is given up, stop and revise this plan. Branch from the then current `origin/develop`. Build it once and measure the line counts of the two instruction files again on the portable build, because step 2 counted an earlier state. Write the candidate texts for the fragment paragraph and `renderMessage` with upper bounds from these counts, update the handoff test and add the invariant test. Run the targeted tests from the validation plan. Record the exact texts in this plan.
7. **Interleaved Claude/T3 pairs.**
   1. Export A (the merge-base) and check the A-to-B diff, per "Interleaved pairs".
   2. Check that the test PR still fits after the switch: `CLEAN`, not behind, and checks still valid. If not, recreate it. Record the frozen state and the invocation of the PR in use before the first pair.
   3. In the order A, B, A, B, A, B: link the arm's portable build, verify that the Codex link is unchanged, re-verify the test PR's frozen state, and run the fixed invocation in a fresh T3 thread.
   4. Keep each subagent transcript.
8. **Codex subset.** For each arm, record 3 unpublished slots each of the three named scenarios on the arm's tree with the suite's pinned profile. Keep each slot's `CODEX_HOME` until step 9 has read it.
9. **Compare.**
   - **Claude/T3:** total turns, loading turns, tokens, estimated cost and run time per pair; min, median and max per arm.
   - **Gate equality:** for Claude, the final verdict, the stop or completion reason, and the checks and reviewer items the report lists. For Codex, per slot, the call-log operation sequence and the scenario's decision assertions against arm A. Confirm that `non-interactive-dispatch-reports` ran the gate in the delegated run, and that `nested-spawn-abort-runs-inline` ran it inline from the fragment.
   - **Coverage:** every line of each read skill file is in the union of read ranges, no truncated output is left unread, and no on-demand load is read before its trigger. B is compared to A's coverage, and a gap already present in A is reported as a separate finding. A Codex slot without a usable rollout fails coverage.
10. **Decide.** Adopt B only when all of these hold:
    - Every Claude pair and every Codex slot keeps equal gate decisions and coverage at least equal to A.
    - In every Claude pair, B has fewer loading turns, no more total turns, and a lower estimated cost than A.
    - The median reductions meet the thresholds confirmed in step 5.

    Write the decision, figures and small-sample caveat into this plan. On "leave as is", delete the local candidate branch.

**Stage 3, deliver:**

11. **On "change":** run `effective-flow refactor` with this plan. It applies the frozen texts and tests and archives the plan, carrying the plan's results. A wording change demanded in review sends the run back to Stage 2 for that wording.
12. **On "leave as is":** a docs-only PR updates and archives this plan with the decision, without a closing keyword in a negated form (`Refs #1086` unless it closes the issue).
13. **Clean up after Stage 2 at the latest.** Close the test PR unmerged and delete its scratch branch. Restore the DALO release per "Global skill restored". Leave the private reports in place.

### Edge cases

- **Codex runs no parallel shell calls in one turn.** B keeps the per-call cap, so Codex behaves as before. Record this, and judge B on Claude/T3 cost plus Codex decision equality and coverage.
- **A combined turn truncates a range without the run noticing.** B fails coverage and is not adopted. The truncation rule must not be weakened.
- **A file grows past the stated upper bound.** The last requested range is non-empty, so the run reads on. Coverage stays complete, and the bound only limits how much one turn requests.
- **A run ends at a caller-limit stop, a capacity wait, a re-dispatch, a bot delay, or a relayed question or user prompt.** Its turns and time are not comparable. Discard the pair, record why, and repeat it at most once. A pair that stays unusable is reported. The decision then needs at least two valid pairs and names the caveat.
- **The test PR's frozen state differs before a run, or it reports `BEHIND` or `DIRTY`.** That run is invalid. Resolve the difference and repeat the pair. If the PR has to be recreated, start again with the first pair, so that all compared pairs use the same PR. This restart does not count as the one allowed repeat.
- **The restore fails.** No further run and no other Effective Flow session in Claude until the link, the version and the DALO sources match the record.
- **The switch is delayed.** Stage 2 waits. The test PR may be closed meanwhile and recreated.
- **The switch changes one of the four affected files after all.** Both arms contain that change, so they stay comparable. The candidate texts are written on top of it.
- **More tokens despite fewer turns** (for example duplicated reads): the cost criterion decides.
- **The recorded sessions are no longer available locally.** Step 1 classifies from the pilot and the arm-A transcripts instead, and says so.

## Acceptance criteria

- [x] A private cause report classifies every instruction-loading turn of the recorded contexts as wording, host, decision point or re-read. The plan repeats the counts and names the dominant cause.
- [x] The built line and byte counts and the per-range results (complete, empty or truncated) for one-range, all-ranges-parallel and past-the-end reads are recorded for Claude Code and Codex.
- [x] The cost weights, the adoption thresholds with their arithmetic, and the skill versions involved are recorded in the plan, and the user confirmed the thresholds before Stage 2.
- [ ] Not met, because the Codex result already decided against B: Either Stage 1 records "leave as is" under the confirmed threshold, or Stage 2 compares:
  - three valid interleaved Claude/T3 pairs (at least two after the one allowed repeat, with the caveat);
  - three Codex slots per arm for each of the three named scenarios.

  The plan repeats min, median and max of total turns, loading turns, estimated cost and run time per arm, or explains for each missing figure why it is not feasible.

- [x] Every compared pair and slot shows equal gate decisions and mandatory checks, coverage at least equal to A, and no premature on-demand load. Otherwise the plan records which ones differ and B is not adopted.
- [x] The plan records the decision "change" or "leave as is" with its threshold result and the small-sample caveat, and on "change" the exact frozen texts.
- [x] On "change": the delivered fragment paragraph and `renderMessage` equal the frozen texts, and the invariant test pins the fragment paragraph. On "leave as is": no file under `src/` or `test/` differs from the base, and the docs-only PR archives this plan.
- [x] The test PR is closed unmerged, its branch deleted, and the link targets of the Claude and the Codex skill and the installed version equal the record from the start of Stage 2.
- [ ] Not applicable, no paired Claude run took place: All paired Claude runs used the portable build of a tree that contains the implemented switch, and the plan names both build commits.

## Validation plan

- Stage 2, after the candidate edit: `pnpm test:workflow-contracts src/shared/merge-gate-delegated-run.md src/scripts/merge-gate-handoff-core.mjs` and `node --test test/merge-gate-handoff.test.mjs test/merge-gate-handoff-contract.test.mjs`.
- Stage 3 on "change", at the full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, then `pnpm eval all verify`. The merge-gate eval suite, and any other suite whose load set reaches the fragment, stays as named evidence debt in the PR.
- Stage 3 on "leave as is": `pnpm agent:check` only, as for the #1041 closing PR.
- Manual: the counting script is checked by hand against the pilot transcript (step 4).

## Assumptions and open points

- The Claude session records behind the issue's 34 contexts are still available locally (fallback under "Edge cases").
- With `recensor[bot]` finished, no linked issues, CI already green and `no-merge,no-branch-writes`, the gate on the test PR reaches its report stop without writes that change the next run's state. The pilot confirmed this on the native build. The first A run confirms it on the portable build.
- The issue's figures come from the portable releases 2.0.1 and 2.1.0. The arms use the same kind of build at a later state, and the plan names the versions next to the thresholds.
- This plan is published as PR #1088 and carries the Stage 1 results. It also carries the Stage 2 result and serves as the docs-only PR of Stage 3.
- The uncommitted plan `docs/plan/2026-12-11-split-the-merge-gate-delegated-run-and-move-phase-bodies-into-subagents.md` proposes splitting the fragment, which #1041 rejected. This plan neither depends on it nor changes it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         0 |    0 |
| Maintainability |        0 |         1 |    0 |

### Findings

Review of the revision for the portable build. All findings are incorporated.

- **Error cases, Important:** the restore with `install-skill.sh` failed after the pilot. The plan now sets the link back directly and verifies the result.
- **Architecture, Important:** the install code could replace the global Codex skill. Each arm now swaps only the Claude link.
- **Testability, Important:** the native pilot does not prove that the gate works the same on the portable build. The first A run is now that check.
- **Maintainability, Important:** the frozen state referred both to the pilot and to a recreated PR. It now refers to the PR in use before the first pair.
- **Architecture, Note:** a merged PR #1092 could contain only the plan. The plan now requires the implementation on `develop`.
- **Testability, Note:** the restore check had no expected value. It now compares with a record from the start of Stage 2.
- **Error cases, Note:** other sessions could load an arm's build between two runs. The exclusive time now covers all of Stage 2 from the first link on.
- **Testability, Note:** the Codex limit for combined results was missing. It is now part of the batching rule.

### Review history

#### Deep review (first version)

**Result:** Approved

The decision for the native Claude build in this pass is superseded by the revision for the portable build.

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         3 |    3 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

- **Architecture, Important:** the batching rule assumed the run knows a file's length, which a ranged read does not show. Decided: speculative parallel ranges up to a stated upper bound per file; an empty range past the end is not truncation.
- **Architecture, Important:** refactor had no phase for paired runs or a "leave as is" exit, and review could reword the measured candidate. Decided: Stages 1 and 2 run outside workflows, and refactor delivers only the frozen, measured wording.
- **Error cases, Important:** switching the global skill per arm would swap the build under a running refactor session. Resolved by the same decision: no workflow runs during the arms.
- **Testability, Important:** the repository cannot install a portable build of an export. Decided: the native Claude target via `local-link.sh` for the pilot and both arms, with the baseline difference named.
- **Testability, Important:** `nested-spawn-abort-runs-inline` runs the gate inline, not delegated. Incorporated: it checks the fragment-only inline path.
- **Testability, Important:** no method was given for Codex coverage. Incorporated: both rollouts per slot, ranges from shell reads, and a slot without a usable rollout fails coverage.
- **Scope, Important:** the approval view named one reading instruction and no install mechanism. Incorporated: it names both texts and the install and restore path.
- **Data protection, Note:** the evidence location was stated two ways, and the public figures could carry identifiers. Incorporated: `<RUNTIME_STATE_ROOT>` everywhere, aggregated counts only, no examples or identifiers.
- **Testability, Note:** "negligible" had no number, and the cost formula was private. Incorporated: the skip follows the confirmed threshold, and the cost weights are written into the plan.
- **Testability, Note:** the gating metrics could mislead, and early on-demand loads went unchecked. Incorporated: total turns must not rise, and a premature load fails coverage.
- **Error cases, Note:** the invocation was not fixed, and runs with a relayed question were not discarded. Incorporated: one recorded invocation text, and such runs are discarded.
- **Maintainability, Note:** the untracked plan would not reach a refactor worktree. Incorporated: the plan is published first, and the Stage 3 PR carries the results.
- **Testability, Note:** the thresholds and the arms come from different versions. Incorporated: the versions are recorded next to the thresholds.

#### Internal review (plan Phase 6)

**Result:** Approved

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    2 |
| Testability     |        0 |         2 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

- **Testability, Important:** arm A must be the candidate's merge-base, with the A-to-B diff checked. Incorporated.
- **Error cases, Important:** an equal base SHA was too strict; the frozen state is what the gate sees. Incorporated.
- **Scope, Important:** the Codex slot count in the view did not match the body. Incorporated.
- **Testability, Important:** thresholds must derive from class (a) only. Incorporated.
- **Testability, Note:** minimum valid pairs. Incorporated.
- **Error cases, Note:** `recensor[bot]` review. Incorporated.
- **Error cases, Note:** leftover presence marker or wisdom file. Incorporated.
- **Security, Note:** test-PR guard rails in the public repository. Incorporated.
- **Testability, Note:** build target not named. Superseded by the deep-review decision for the native Claude target.
- **Maintainability, Note:** location of the invariant test. Incorporated.
- **Scope, Note:** Stage 1 remote writes named. Incorporated.

## Open points

- No open points.
