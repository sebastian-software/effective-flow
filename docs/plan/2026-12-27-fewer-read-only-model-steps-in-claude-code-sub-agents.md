# Fewer read-only model steps in Claude Code sub-agents

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Approval view

**Adoption decision:** pending. Do not start `effective-flow apply` or `effective-flow refactor` on this plan before this line reads "adopt". Until then, a plain session runs steps 1 to 12 by hand.

**Intent:** Sub-agents should spend fewer model steps on reading alone, at equal quality. One short rule would do this: start known, independent reads as parallel calls in one step (A), and read context along when searching (B). It ships only if the current model still needs it and a paired measurement proves it.

**Finding that shapes the plan:** the potential depends on the model. An estimated 16.5% of sub-agent steps were avoidable on Opus 5.5 and 9.9% on Sonnet 5.5, but only 3.0% on Opus 5.6, which already bundles its reads. There is no data for Sonnet 5.6 yet. So the plan covers Sonnet 5.6 only.

**Decisions taken by the user:**

- **Pre-check first.** Paired runs start only at an estimated saving of at least 8% of steps. Between 8% and 10%, ask the user first.
- **Adoption thresholds,** median over the pairs: at least 20% fewer read steps, 10% fewer steps, 5% lower weighted cost, run time not higher, at most 10% more text read. In no pair worse quality or more unread truncated output. A fixed repeat may check a pair with worse quality.
- **Each group for itself:** named workers and unnamed leaves must each show no more steps and no higher cost. A group that fails does not get the rule.
- **Claude Code only,** as ordinary text in the one portable build. No harness-specific build, build switch or placeholder is added.
- **Reach:** named workers and unnamed analysis leaves, not orchestrators.

**Cost and time:** 36 runs, about 10 million weighted tokens, limit 15 million. The pre-check waits for enough Sonnet 5.6 sessions, at most until 31 January 2027.

**Non-goals:** loading merge-gate instructions faster, merging helpers, helper run time, Rust, MCP or a daemon, changes to tests as a behavior, write access or decisions, a rule for Codex or Opus.

**Risks:** more truncated output, reading on suspicion, a small sample, a model that changes again during the measurement.

## Requirement

Claude sessions with Effective Flow on one machine, 13 to 27 December 2026, held about 42,600 model steps and 78.8 hours of summed model time. 24.4% of the steps only read code or files, and 5.2% only read Git or GitHub state. A model step is one assistant response. Every step carries the whole context again, about 154,000 tokens at the median.

Two patterns look avoidable:

- **A, batchable:** a read-only step that needs nothing from the read-only step before it.
- **B, search then read:** a step that reads a range of a file which the previous step searched or listed.

**Goal:** fewer such steps in sub-agents, with equal results, or a recorded decision to leave things as they are.

**Workflow rationale:** the possible product change is a cost-only instruction with unchanged behavior, so it is a Refactoring. Refactor has no phase for counting, paired runs or a "leave as is" exit. Stages 1 and 2 therefore run by hand or in a plain session, as in #1086.

### Measured potential per model

Sub-agents without delegated workflows, same period, counted with the unchanged classification rules of the first measurement:

| Model      | Files |  Steps | Single-call tool steps | A, share of steps | B, share of steps | Estimated saving | Truncated or spilled reads | Median weighted cost per file |
| ---------- | ----: | -----: | ---------------------: | ----------------: | ----------------: | ---------------: | -------------------------: | ----------------------------: |
| Opus 5.5   |   420 | 10,575 |                  78.4% |             22.8% |             15.3% |            16.5% |                       3.3% |                       391,000 |
| Sonnet 5.5 |   363 |  4,559 |                  80.9% |             10.5% |             13.9% |             9.9% |                       2.9% |                       144,000 |
| Opus 5.6   |   103 |  1,161 |                  24.2% |              1.6% |              6.6% |             3.0% |                      11.0% |                       432,000 |
| Sonnet 5.6 |     0 |      0 |                      – |                 – |                 – |                – |                          – |                             – |

- **Estimated saving** is one half of A plus one third of B, divided by all steps. The half comes from a manual check of 24 pairs on another machine. The third is an assumption.
- **Upper bound for Opus 5.6:** 8.2% if every counted step were avoidable.
- **Named and unnamed:** over all models, A covers 9.8% of the steps of named workers and 22.0% of those of unnamed leaves; B covers 10.5% and 16.1%.
- **Main sessions:** A and B cover 3.4% and 2.8% of the steps. This is why orchestrators stay out.
- **Limits:** the models did not work on the same tasks. Opus 5.6 has data only from 22 December on.

### Definitions

The counting script is private. If it is lost, these definitions are enough to rebuild it.

- **Step:** one assistant message ID, counted once across all files.
- **Read-only step:** every tool call in it reads code, files, or Git or GitHub state, and none writes, tests or runs a helper. Read, Grep and Glob count, and shell commands that start with a reading command and contain no write or redirect.
- **A:** the step and the step before it are read-only, the earlier one had no error, no string of four or more characters in the new call first appeared in the earlier result, and the step is not B.
- **B:** the step reads a line range of a file that the step before it named or found with a search or listing command. A and B never count the same step.
- **Truncated or spilled:** the harness reports a cut result, or saves it to a file and shows only a preview.
- **Read afterwards:** a later call in the same sub-agent reads the saved file or a narrower range of the same source. Otherwise the result stayed unread.
- **Weighted cost:** input 1, cache write 1.25, cache read 0.05, output 5. These are the price ratios of Opus and Sonnet 5.5 and 5.6 for the 5-minute cache of sub-agents.
- **Correction of 2026-12-28:** the cache-read weight was 0.1 before. The weighted costs in this plan (the table in "Measured potential per model", the mean of 291,000 and the projection of 10 million) still use 0.1 and are therefore too high. Do not compare them with new values. Stage 1 counts with the new weight, and the calibration in Stage 2 replaces the projection. The thresholds and the limit stay as decided. Fewer steps mainly save cache reads, so the -5% cost condition is harder to reach than the old weight suggested.
- **Sample:** sub-agents that opened no `tools/*.md` file.

### Verified code context

Checked at `783cbbf5`. `origin/develop` has since moved to `f6d1d0da`, which changes none of the files below:

- **`src/shared/delegation-mandate.md` is a poor home.** All 17 worker contracts and 27 tools include it eagerly. `test/delegation-mandate-contract.test.mjs` caps it at 16 lines, and it has 16. The built `focus` tool contains it too, so a behavioral change there fails `test/focus-digest-guard.test.mjs` until the focus acceptance is repeated.
- **Unnamed leaves load no contract.** They see only the handoff that the orchestrator writes.
- **`src/shared/model-selection.md`** is read by the orchestrator before each dispatch. Step 3 of "Before dispatch" covers the handoff. It is loaded on demand, so it has no `contextBudget`, and the focus digests do not cover it.
- **`src/shared/worker-edit-path.md`** is included by the 11 editing workers at a pinned position. It tells them to read with the harness's file-read tool, and only the needed range of a large file.
- **Editing needs a real read.** Claude Code's `Edit` requires a prior `Read`; shell output does not count (`docs/adr/same-worker-correction.md`). So `grep -C` helps to locate code but does not replace the `Read` before an edit.
- **Tiers:** `standard` uses the Claude alias `sonnet`; `deep-fast` and `deep` use `opus`. The six `standard` workers are `code-documenter`, `code-validator`, `docs-writer`, `e2e-tester`, `marketing-writer` and `test-writer`. `T3_MODEL_PINS` in `build.mjs` names Sonnet 5.6 and Opus 5.6. On a native spawn the host resolves the alias.
- **No existing text** in `src/` asks for or forbids parallel independent reads.
- **No ready tool:** the evals run Codex or an evidence-bound host path, and no repository tool reports A, B or truncation per sub-agent.

**Earlier decisions this plan respects:**

- Handoff anchors stay starting points, and workers keep reading and editing through the harness tools (archived plan of 2026-12-08).
- #1086 rejected a similar rule for merge-gate instructions, because one Codex run combined several ranges in one output and lost text.

## Outcome checkpoint

**Primary source:** user request of 2026-12-27 in this planning session, planned against `origin/develop` at `783cbbf5`.
**Original outcome:** Sub-agents of Effective Flow need fewer model steps for reading alone, at equal quality, proven by a paired comparison. Worse quality rules out adoption.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** fresh baseline: pre-check for Sonnet 5.6, paired runs only above the threshold, then delivery or a recorded "leave as is".
**Continuation decision:** none

## Architecture decisions

- **Sonnet 5.6 only.** It serves the `standard` tier: six named workers and most codebase examinations. Opus 5.6 stands at 3.0%, and its upper bound of 8.2% barely reaches the threshold. If its share rises to 8% or more in the count of step 2, record that and propose a separate plan.
- **One fragment, two carriers.** The rule lives only in the new `src/shared/worker-read-path.md`.
  - The six `standard` workers include it eagerly, so a worker sees it exactly when it loads its contract.
  - `src/shared/model-selection.md` carries it for unnamed leaves. One sentence in step 3 of "Before dispatch" applies only when the selected harness is `claude` and the tier is `standard`. It points to a short section after the numbered list, which holds the include, because an include fence works only at column 0. The orchestrator copies the paragraph verbatim into the handoff and needs no extra read step.
- **Unnamed leaf means here:** a sub-agent without a worker contract that analyses, judges or drafts and changes no file. Excluded by name are delegated workflow runs, spawn probes, writing leaves, panel members and `focus/session-analysis`. The last one would otherwise change the accepted `focus` behavior without its digest guard noticing.
- **Harness scope is prose, not build logic.** The paragraph names Claude Code as its condition, in the same way `worker-edit-path.md` already names tools of both harnesses. Codex renders the same bytes and is not addressed by them.
- **Against truncation:** every read is its own call with its own result. A range has at most 400 lines, the size that arrived complete in seven parallel calls in #1086. Truncated or spilled output counts as unread text.
- **Against reading on suspicion:** only reads that the worker already knows it needs may be batched. The measurement checks this through the text read and the weighted cost.
- **A and B are one candidate.** Testing A alone after a failure would be a new candidate with a new approval.
- **The rule can expire.** The contract test compares the measured model ID with the `sonnet` entry in `T3_MODEL_PINS` and fails with the instruction to repeat Stage 1. An alias that moves without a pin change stays unguarded.
- **Paired runs use real sub-agents.** Each run is a fresh headless Claude Code session that starts exactly one sub-agent with a fixed handoff. The handoff names the worker contract by its absolute path in the arm's build. The installed global skill is never swapped, so other sessions are not disturbed.
- **Quality is checked against answer keys** written before the first pair, because free judgment of open answers varies too much between runs.

### Candidate wording

To be frozen at the start of Stage 2; not yet tested:

```text
**Read path.** In Claude Code, start the reads you already know you need, and that do not depend on
each other, as separate parallel calls in one step: files, ranges and read-only Git queries. Each
call has its own result; never combine several files or ranges in one command. When you search, take
context lines along (for example `grep -n -C 10`), and read a file of up to 400 lines whole instead of
searching it first. Keep each range to at most 400 lines and narrow a search that would return more. Truncated
or spilled output is unread text: read the missing part before you rely on it. Do not read on
suspicion. A complete search excerpt counts as read; before an edit, read the range with the file-read tool.
```

## Affected files

Only on "adopt", and only the carriers of the passed groups:

| File                                                                                                                 | Description                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/worker-read-path.md` (new)                                                                               | The frozen paragraph.                                                                                                                                                                                      |
| `code-documenter`, `code-validator`, `docs-writer`, `e2e-tester`, `marketing-writer`, `test-writer` in `src/agents/` | Eager include, after `worker-edit-path` where a worker has it, otherwise after `delegation-mandate` or `worker-git-history`.                                                                               |
| `src/shared/model-selection.md`                                                                                      | The conditional sentence in step 3 and the short section with the include.                                                                                                                                 |
| `test/worker-read-path-contract.test.mjs` (new)                                                                      | Invariant: the rule reaches exactly the carriers of the passed groups, stays limited to Claude Code, names the exclusions, keeps separate results and the truncation rule, and matches the measured model. |
| `scripts/workflow-contract-tests.mjs`                                                                                | Map the fragment to the shared scans, its own test and `execution-profile-rendering`.                                                                                                                      |
| `test/workflow-contract-tests.test.mjs`                                                                              | Update the exact expected selections.                                                                                                                                                                      |
| `docs/developer-guide/build-system.md`                                                                               | Name the include in "Adding a tool or agent" and add the row to the test-mapping table.                                                                                                                    |

Always: this plan, with the aggregated results and the decision, moved to the archive.

Private, never committed: scripts, answer keys, transcripts and per-run tables under `<RUNTIME_STATE_ROOT>/.effective-flow/investigation/` on the measuring machine.

## Implementation details

### Approach

**Stage 1, pre-check (no runs under test):**

1. On the machine that recorded the sessions, save the counting script in the private directory, or rebuild it from "Definitions". Check it by hand against one transcript.
2. Wait until Sonnet 5.6 has at least 100 sub-agent files and 1,000 steps. Then count Sonnet 5.6, and Opus 5.6 over the same period, including the median context per step and the median weighted cost per file.
3. Compute the estimated saving for Sonnet 5.6 with the fixed factors one half and one third.
   - **Below 8%:** record "leave as is" and go to step 11.
   - **From 8% to below 10%:** report the figure and ask the user whether to measure. Adoption needs 10%, so the estimate itself predicts a miss.
   - **At least 10%, or a yes to that question:** make the cost estimate.
   - **Cost estimate before Stage 2:** estimate the change of the weighted cost with the corrected weight, from the expected fewer steps and the median context. If the estimated saving is below 5%, the cost condition will probably fail: report the figure and ask the user whether to measure. A "no" means "leave as is". Otherwise go to Stage 2.
4. If the sample is not reached by 31 January 2027, report the count and ask the user whether to wait or to close.

**Stage 2, paired runs:**

5. **Freeze.** Create a local candidate branch with only the fragment, the six includes and the `model-selection.md` change. A is its merge-base with `origin/develop`; B is the candidate. Build both into separate directories. Record both commits and the exact wording here.
6. **Prepare four tasks** on one pinned commit of this repository, all on Sonnet 5.6 at medium effort:
   - two unnamed leaves: a codebase examination and a root-cause analysis;
   - `code-validator` with a fixed, read-only check scope;
   - `docs-writer` or `test-writer` with one small, fixed change.

   The handoffs differ between the arms only in the contract path or the rule paragraph. Choose tasks whose share of read steps lies near the Stage 1 value of their kind, so that the result is not only true for read-heavy work.

7. **Write one answer key per task:** 3 to 5 must-have facts or results that can be checked against the pinned commit. Run A three times per task as calibration and keep only must-haves that all three runs meet. If fewer than three remain, replace the task once and calibrate again; its runs count towards the limit. The calibration also confirms model, effort and version in the transcripts and gives the projected total cost.
8. **Run 12 pairs:** three per task, alternating A-B and B-A, one run at a time.
   - Every run gets a fresh session and a fresh disposable checkout, with the same gap before it.
   - Model, effort, Claude Code version, permission mode and tool set are the same in both arms.
   - The checkout has no remote, and the session has no forge credentials.
   - Compare the prompt the sub-agent received with the fixed handoff. A difference makes the pair invalid.
9. **Measure per run, from the sub-agent transcript:** steps, read-only steps, A, B, run time from first to last record, weighted cost, characters of read results, and truncated or spilled results that stayed unread.
   - Quality: one evaluator per pair, in random order and without knowing the arm, checks each must-have and lists false statements about it.
   - A pair is worse when B misses or misstates a must-have that A meets.
   - **Fixed repeat:** repeat a worse pair twice with the same task. If B misses or misstates the same must-have in at least one repeat, the pair stays worse. At most two pairs may be checked this way; a third worse pair counts without a repeat. The repeats enter no median.
10. **Decide.** Adopt only when every condition holds. The change is computed within each pair, and the median is taken over the pairs:

    | Measure                             | Condition                      |
    | ----------------------------------- | ------------------------------ |
    | Read-only steps                     | median change at most -20%     |
    | All steps                           | median change at most -10%     |
    | Weighted cost                       | median change at most -5%      |
    | Run time                            | median change at most 0%       |
    | Characters read                     | median change at most +10%     |
    | Quality                             | worse in no pair               |
    | Truncated output that stayed unread | in no pair more in B than in A |

    Then check named workers and unnamed leaves separately: the median change of all steps and of weighted cost must be at most 0%. A group that fails loses its carrier; if both fail, the result is "leave as is".

    Report minimum and maximum too, and the cost by position in the pair, because the second run may reuse the prompt cache of the first. Record the result. If it is "leave as is", set "Adoption decision" in the approval view now; "adopt" follows only in step 12.

**Stage 3, close:**

11. **On "leave as is":** a docs-only pull request against `develop` records the figures and archives this plan. Delete the candidate branch.
12. **If the conditions hold, check the delivery** before the decision, provided that unnamed leaves get the rule. Load the candidate build in one isolated session, run one real `effective-flow investigate`, and confirm in the transcript that an unnamed leaf received the paragraph byte for byte. If it did not, fix the pointer sentence and repeat only this check. Then set "Adoption decision" to "adopt".
13. **Then deliver:** run `effective-flow refactor` with this plan. It applies the frozen wording unchanged and adds tests, mapping and docs. If review demands different wording, Stage 2 is repeated for it first.

### Expected cost

- **Stage 1:** one counting run.
- **Stage 2:** 12 calibration runs and 24 paired runs. At the Sonnet 5.5 mean of 291,000 weighted tokens per file, that is about 10 million, both with the old cache-read weight and so too high. Sonnet 5.6 may differ; the calibration shows it. Parent sessions, evaluator and repeats come on top.
- **Limit:** 15 million weighted tokens, everything included. If the projection after calibration exceeds it, ask the user. Without approval the result is "leave as is".

### Edge cases

- **The alias moves to a newer model.** Before Stage 2, repeat Stage 1 for the new model. During Stage 2, stop the measurement; its pairs are invalid.
- **A run ends early, uses a different model or hits a host limit.** Discard the pair, record why and repeat it once. Fewer than 10 valid pairs, or fewer than two for one task, allow no adoption.
- **B combines several ranges in one command and loses text.** The truncation condition decides.
- **Fewer steps but higher cost.** The cost condition decides.
- **A Fast spawn of an implementer** also runs on Sonnet but keeps the contract of its own tier, without the rule.
- **`origin/develop` changes an affected file before delivery.** Refactor keeps the frozen wording. A change to the reading or edit rules sends the plan back to Stage 2.

## Acceptance criteria

- [ ] The plan records, for Sonnet 5.6 and Opus 5.6, files, steps, A, B, the estimated saving and the share of truncated reads, with the period and the script check by hand.
- [ ] The results of the 8% and 10% thresholds for Sonnet 5.6 and of the cost estimate are recorded before any paired run, with the user's answer if one was needed.
- [ ] If Stage 2 ran, the plan names both build commits, the frozen wording, the total cost, and median, minimum and maximum of every measure of step 10 over at least 10 valid pairs, overall and per group.
- [ ] "Adoption decision" reads "adopt" or "leave as is" and follows from steps 3, 4, 7, 10 or 12 without an exception.
- [ ] On "adopt":
  - the fragment equals the frozen wording;
  - exactly the carriers of the passed groups include it;
  - `delegation-mandate.md` and the focus digests are unchanged;
  - `dist/` still contains only `portable/`;
  - if unnamed leaves get the rule, the transcript of one real run shows that a leaf received the paragraph unchanged.
- [ ] On "leave as is": no file under `src/`, `test/` or `scripts/` differs from the base.
- [ ] No tracked file, commit or pull request contains raw data, session content or identifiers from the measured sessions.

## Validation plan

- **Stage 1:** compare the script's counts for one transcript with a count by hand.
- **Stage 2, on the candidate:** `node build.mjs`, then `node --test test/worker-edit-path-contract.test.mjs test/focus-digest-guard.test.mjs test/model-selection.test.mjs test/model-tiers-contract.test.mjs test/execution-profile-contract.test.mjs test/same-worker-correction-contract.test.mjs test/workflow-contracts.test.mjs`.
- **Stage 3 on "adopt":** `pnpm test:workflow-contracts src/shared/worker-read-path.md` during the work. At the full-suite point `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, then `pnpm eval all verify`. Name the resulting eval evidence debt in the pull request.
- **Stage 3 on "leave as is":** `pnpm agent:check`.

## Assumptions and open points

- The factors one half and one third stay fixed for the pre-check, so that the threshold cannot be moved after the count.
- The machine that holds the recorded sessions runs both stages, so that raw data does not move.
- A headless Claude Code session can start one sub-agent with a given model and effort. The first calibration run confirms this.
- Twelve pairs show only a clear effect. A smaller real effect counts as "leave as is".
- The result describes tasks like the chosen ones, not the average of all sub-agents. The decision names this limit.
- Contract tests pin parts of `model-selection.md`. The candidate branch shows whether one of them needs an update.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    1 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        0 |         3 |    1 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

All findings are incorporated. The user decided three points: the range from 8% to 10%, the fixed repeat for quality, and the check per group.

- **Scope, Important:** nothing stopped `apply` before the measurement. The approval view now carries a start condition and an adoption decision.
- **Scope, Important:** cost and waiting time were missing from the approval view.
- **Testability, Important:** the four tasks did not fit the Opus tiers. The plan now covers Sonnet 5.6 only.
- **Testability, Important:** a fresh session could not reproduce the counts. "Definitions" now states the rules.
- **Testability, Important:** the overall median could hide a missing effect in named workers. Each group is now checked too.
- **Architecture, Important:** `focus/session-analysis` would have received the rule unnoticed. It is excluded.
- **Error cases, Important:** the start condition opened before the delivery check. "adopt" is now set only after it.
- **Testability, Note:** the fixed repeat now covers false statements too.
- **Maintainability, Note:** "Affected files" now follows the result per group.
- **Architecture, Note:** the copy instruction had no harness condition.
- **Security, Note:** the runs now have no remote and no forge credentials.
- **Error cases, Note:** exits for unstable answer keys and a declined budget were missing.
- **Scope, Note:** the candidate branch now holds only the rule text; tests and docs follow at delivery.
- **Maintainability, Note:** the expiry trigger is now a failing test instead of a comment.

## Open points

- No open points.
