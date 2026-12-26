# Investigate reading several merge-gate instruction ranges per turn

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)
**Issue:** #1086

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
- **Batching rule:** each read stays at most 400 lines. Several reads go out as parallel calls in one turn, never as one larger read. Because a ranged read does not show a file's length, the run may request ranges up to a stated upper bound per file. A range past the end comes back empty and is not truncation.
- **Build:** the native Claude target, installed with `local-link.sh` from the arm's tree for the pilot and both arms. The DALO release is restored afterwards with `install-skill.sh`.
- **Private evidence:** session records, scripts and per-run tables stay under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/`. Public text carries only aggregated counts, with no repository or PR identifiers from the recorded sessions.

**Non-goals:**

- Splitting instruction files, new load points, new merge-gate subagents (rejected by #1041).
- Reading rules for other tools.
- The uncommitted plan `docs/plan/2026-12-11-split-the-merge-gate-delegated-run-and-move-phase-bodies-into-subagents.md`.

**Risks:**

- Unnoticed truncation in a combined turn.
- A small sample.
- Token cost of real runs.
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
- **Install scripts:** `local-link.sh` and `install-skill.sh local` install only the native targets. `install-skill.sh` without arguments installs the DALO release.
- **Test pins:** `test/merge-gate-handoff.test.mjs` pins the handoff message byte for byte. `test/merge-gate-handoff-contract.test.mjs` holds the merge-gate handoff invariants.
- **Codex eval suite** (`evals/merge-gate/`):
  - Records a stub-tracker call log, prompt, build hashes and metadata per slot. It records no turns or tokens, and each slot's rollouts live in its throwaway `CODEX_HOME`.
  - In `nested-spawn-abort-runs-inline`, the spawned run returns `ABORT nested-spawn-unavailable` and the caller runs the gate inline. In `non-interactive-dispatch-reports`, the delegated run executes it (README, "Delegation scenarios and the host's nesting depth").
  - A published round after a load-set change must cover the whole corpus.
- **No measurement tooling:** the repository holds no tool that counts turns or tokens from session records. The #1041 figures come from private local reports.

**Assumptions** (checked in step 1): the 400-line cap is a heuristic, not a measured host limit. The gap between about 8 known reads and about 18 loading turns comes from on-demand loads and re-dispatch re-reads.

## Outcome checkpoint

**Primary source:** `sebastian-software/effective-flow` issue #1086, planned against `origin/develop` at `99d5f2fb`.
**Original outcome:** Fewer turns spent only on loading merge-gate instructions. Gate decisions, mandatory checks and instruction coverage stay the same, and no truncated text goes unread.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** Fresh baseline: measure (Stage 1), decide on interleaved Claude/T3 pairs and a Codex eval subset (Stage 2), deliver through refactor or a docs-only PR (Stage 3).
**Continuation decision:** None.

## Architecture decisions

- **Measure outside workflows.** Stages 1 and 2 are run by hand or by a plain session, never by an Effective Flow workflow run, because each arm replaces the installed skill. The measurement threads themselves are ordinary merge-gate invocations of the arm's build.
- **Interleaved pairs.** Stage 2 runs A, B, A, B, A, B. Each run is in a fresh T3 thread with the same gap before it, which spreads cache warmth, time of day and model drift across both arms.
  - A is an export of the candidate branch's merge-base in a directory outside the repository. B is the local candidate branch.
  - Before the first pair, `git diff A B -- src test` must touch only the four files under "Affected files".
- **Parallel calls, not larger reads.** Each read stays at most 400 lines. A single larger read would hit the per-output limit the current rule protects against, and Codex shell output is truncated per call.
- **Speculative ranges up to a stated bound.** The run cannot see a file's length before reading it. So the candidate wording names an upper bound per file and allows parallel ranges up to it.
  - The bound for the fragment and for `tools/merge-gate.md` is derived in Stage 2 from the built line counts of step 2, plus one range of headroom.
  - An empty range past the end of the file is not truncation. A non-empty last range still means the file may continue: the run reads on.
- **Batch only what is already known.** Besides the ranges of a file, a run batches only on-demand loads whose trigger has already fired. A `Load on demand` pointer still loads only at its trigger. "Read each section through its end before executing it" stays valid: batching changes how reads are grouped into turns, not what the run reads.
- **Same rule in both texts.** The handoff message and the fragment paragraph state the same rule: a fresh run reads the handoff first, and an inline caller reads only the fragment. The handoff stays pinned byte for byte, and one new test pins the fragment paragraph's invariant.
- **Frozen wording.** Stage 2 records the exact candidate texts in this plan. Stage 3 applies them unchanged. If refactor review requires different wording, the pairs are repeated on the new wording before delivery.
- **A test PR that stays the same.** The Claude/T3 runs use one disposable, non-draft PR in `sebastian-software/effective-flow`.
  - **Setup:** a scratch branch outside the protected-validation prefixes (not `effective-flow/validation/*`) with a documentation-only change. A `docs:` title and commit type, and no closing keyword in the body: only `Refs #1086`.
  - **Before the pilot:** CI is finished and green, and the automatic `recensor[bot]` review is finished with no unresolved threads. The PR has no linked issues and no `mergeGate.bots` reviewer.
  - **Frozen state:** before each run, re-verify that the state the gate sees equals the pilot's: head SHA, mergeable state, reviews, threads, comments and check results. No merge-gate presence marker or wisdom file for the PR may remain under the runtime state root. Base movement is allowed while that state holds; `BEHIND` or `DIRTY` makes the run invalid.
- **One fixed invocation.** Every run in a fresh T3 thread uses the same prompt text, recorded in this plan in Stage 1: the merge-gate invocation for the test PR, with an explicit statement not to merge and not to write to the branch. That statement yields the caller limits `no-merge,no-branch-writes`.
- **Private evidence.** Everything raw stays under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/`, which survives any worktree cleanup. The plan and the PRs repeat only aggregated counts, never examples, repository names or PR numbers from the recorded sessions.
- **Global skill restored.** Record the installed skill version before the first linked run. No other Effective Flow session runs during an arm. After the last run, run `install-skill.sh` and verify the version.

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

**Stage 1, measure (outside workflows):**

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
   2. Record the installed skill version, then run `local-link.sh` from an export of `origin/develop`.
   3. Run one delegated gate with the fixed invocation.
   4. Check the counting script by hand against this transcript (turns and token totals), then restore the DALO release.
5. **Record Stage 1 in this plan.**
   - The cause counts, output-limit results, pilot figures, cost weights and the skill versions involved (recorded sessions, pilot).
   - Proposed adoption thresholds with their arithmetic: the share of loading turns in class (a), and the estimated token share they carry. Class (d) is reported only as context, since batching cannot remove it.
   - The user confirms or adjusts the thresholds. If class (a) then falls below the confirmed loading-turn threshold, record "leave as is" and go to Stage 3.

**Stage 2, decide (outside workflows):**

6. **Candidate branch (B).** Branch from `origin/develop`. Write the candidate texts for the fragment paragraph and `renderMessage` with the upper bounds from step 2, update the handoff test and add the invariant test. Run the targeted tests from the validation plan. Record the exact texts in this plan.
7. **Interleaved Claude/T3 pairs.**
   1. Export A (the merge-base) and check the A-to-B diff, per "Interleaved pairs".
   2. In the order A, B, A, B, A, B: run `local-link.sh` from the arm's tree, re-verify the test PR's frozen state, and run the fixed invocation in a fresh T3 thread.
   3. Keep each subagent transcript.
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
13. **Clean up after Stage 2 at the latest.** Close the test PR unmerged and delete its scratch branch. Run `install-skill.sh` and verify the version. Leave the private reports in place.

### Edge cases

- **Codex runs no parallel shell calls in one turn.** B keeps the per-call cap, so Codex behaves as before. Record this, and judge B on Claude/T3 cost plus Codex decision equality and coverage.
- **A combined turn truncates a range without the run noticing.** B fails coverage and is not adopted. The truncation rule must not be weakened.
- **A file grows past the stated upper bound.** The last requested range is non-empty, so the run reads on. Coverage stays complete, and the bound only limits how much one turn requests.
- **A run ends at a caller-limit stop, a capacity wait, a re-dispatch, a bot delay, or a relayed question or user prompt.** Its turns and time are not comparable. Discard the pair, record why, and repeat it at most once. A pair that stays unusable is reported. The decision then needs at least two valid pairs and names the caveat.
- **The test PR's frozen state differs before a run, or it reports `BEHIND` or `DIRTY`.** That run is invalid. Resolve the difference, or recreate the PR and re-run the pilot, then repeat the pair.
- **More tokens despite fewer turns** (for example duplicated reads): the cost criterion decides.
- **The recorded sessions are no longer available locally.** Step 1 classifies from the pilot and the arm-A transcripts instead, and says so.

## Acceptance criteria

- [ ] A private cause report classifies every instruction-loading turn of the recorded contexts as wording, host, decision point or re-read. The plan repeats the counts and names the dominant cause.
- [ ] The built line and byte counts and the per-range results (complete, empty or truncated) for one-range, all-ranges-parallel and past-the-end reads are recorded for Claude Code and Codex.
- [ ] The cost weights, the adoption thresholds with their arithmetic, and the skill versions involved are recorded in the plan, and the user confirmed the thresholds before Stage 2.
- [ ] Either Stage 1 records "leave as is" under the confirmed threshold, or Stage 2 compares:
  - three valid interleaved Claude/T3 pairs (at least two after the one allowed repeat, with the caveat);
  - three Codex slots per arm for each of the three named scenarios.

  The plan repeats min, median and max of total turns, loading turns, estimated cost and run time per arm, or explains for each missing figure why it is not feasible.

- [ ] Every compared pair and slot shows equal gate decisions and mandatory checks, coverage at least equal to A, and no premature on-demand load. Otherwise the plan records which ones differ and B is not adopted.
- [ ] The plan records the decision "change" or "leave as is" with its threshold result and the small-sample caveat, and on "change" the exact frozen texts.
- [ ] On "change": the delivered fragment paragraph and `renderMessage` equal the frozen texts, and the invariant test pins the fragment paragraph. On "leave as is": no file under `src/` or `test/` differs from the base, and the docs-only PR archives this plan.
- [ ] The test PR is closed unmerged, its branch deleted, and the installed skill is the DALO release with the version recorded before step 4.

## Validation plan

- Stage 2, after the candidate edit: `pnpm test:workflow-contracts src/shared/merge-gate-delegated-run.md src/scripts/merge-gate-handoff-core.mjs` and `node --test test/merge-gate-handoff.test.mjs test/merge-gate-handoff-contract.test.mjs`.
- Stage 3 on "change", at the full-suite point: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, then `pnpm eval all verify`. The merge-gate eval suite, and any other suite whose load set reaches the fragment, stays as named evidence debt in the PR.
- Stage 3 on "leave as is": `pnpm agent:check` only, as for the #1041 closing PR.
- Manual: the counting script is checked by hand against the pilot transcript (step 4).

## Assumptions and open points

- The Claude session records behind the issue's 34 contexts are still available locally (fallback under "Edge cases").
- With `recensor[bot]` finished, no linked issues, CI already green and `no-merge,no-branch-writes`, the gate on the test PR reaches its report stop without writes that change the next run's state. The pilot confirms this. If it does not, Stage 1 records the cause and adjusts the PR setup before Stage 2.
- The native Claude target differs from the portable 2.0.1 build behind the issue's figures. The arms stay comparable with each other, and the plan names the difference next to the thresholds.
- This plan file is committed through the Phase 7 plan publication before Stage 1. Stage 1 and 2 results are carried into the Stage 3 PR.
- The uncommitted plan `docs/plan/2026-12-11-split-the-merge-gate-delegated-run-and-move-phase-bodies-into-subagents.md` proposes splitting the fragment, which #1041 rejected. This plan neither depends on it nor changes it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         3 |    3 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    1 |

### Findings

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

### Review history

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
