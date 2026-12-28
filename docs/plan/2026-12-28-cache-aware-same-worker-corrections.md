# Cache-aware same-worker corrections

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Refactoring (`effective-flow refactor`)

## Approval view

**Intent:** A small correction should no longer wake a finished sub-agent whose large context has dropped out of the prompt cache. A fresh worker in the same role takes it. Results stay equal, cost falls.

**Rule:** The fresh worker takes over when both points hold:

- **Large:** the owner's context held at least 100,000 tokens at its last result.
- **Small:** all items for this owner together touch at most two files, and each names its place and the exact change.

The run assumes that the 5-minute cache has expired, unless timestamps it already holds prove otherwise. In all other cases the owner is continued as today.

**Decisions taken by the user:**

- The rule covers all writing roles: implementers, `test-writer`, `e2e-tester`, `docs-writer`, `marketing-writer` and `code-documenter`.
- It ships without a paired comparison. The first real cases are evaluated afterwards, and worse quality removes the rule.

**Further decisions:**

- Corrections that belong entirely to a test or documentation role stay in that role and on its model tier. Today this holds only for the test writer.
- The rule applies where workers are continued today: T3 Code with the Claude driver.
- No new helper, setting or time measurement.

**Expected benefit:** about 2.6% of the weighted cost in the measured sessions from avoided rewrites. The net saving is probably clearly lower, because a fresh worker reads code again.

**Non-goals:** repeat checks by reviewers and validators, a longer cache lifetime for sub-agents, Codex, resuming workers after a host error.

**Risks:** a fresh worker lacks the reasons behind the earlier change; the figures come from few sessions; the host may change its cache lifetime.

## Requirement

Claude Code keeps a sub-agent's prompt cache for 5 minutes. `src/shared/same-worker-correction.md` continues the worker that wrote the affected paths, but checks neither the pause nor the size of its context. After a longer pause the whole context is written to the cache again at 1.25 times the input price, even for a one-line change.

**Goal:** small corrections avoid this rewrite where a fresh worker is cheaper, with equal results.

**Workflow rationale:** the change concerns cost, not intended behavior or output, so it is a Refactoring.

### Measured starting point

Claude Code sessions with Effective Flow on one machine, 14 to 28 December 2026: 13 main sessions and 133 sub-agents, about 145 million weighted tokens. Weights: input 1, cache write 1.25 (5 minutes) or 2 (1 hour), cache read 0.05, output 5. Price differences between models are not included.

- **Continuations:** 28 messages reached a finished sub-agent more than 5 minutes after its last record, 5 reached one earlier. The median context of the 28 was about 220,000 tokens.
- **Cases for the rule:** at most 16 of the 28 are corrections by a writing role that needed at most 10 model steps and had at least 100,000 tokens of context: 8 by implementers, 8 by test and documentation writers. The number of files could not be counted reliably, so some of them may not be small by the rule. They come from four sessions.
- **Fresh start:** a new sub-agent began with a median of about 44,000 tokens.
- **Benefit:** writing the 16 contexts again instead of starting fresh cost about 3.8 million, or 2.6%. For implementers alone it was about 2 million, or 1.4%.

**Approximate break-even:** at 220,000 tokens the rewrite costs about 220,000 more than a fresh start. That pays for writing about 176,000 tokens of newly read code. At 100,000 tokens, about 56,000 remain. Not included: extra steps and the longer handoff of the fresh worker, and its cheaper cache reads per step.

## Outcome checkpoint

**Primary source:** user request of 2026-12-28 in this planning session, planned against `origin/develop` at `8ce758e0`.
**Original outcome:** small corrections no longer pay for rebuilding a large expired context, with equal quality.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** fresh baseline: one rule in the existing fragment, then an evaluation of the first real cases.
**Continuation decision:** none

## Architecture decisions

- **An extra step after the condition table, not a ninth row.** Missing evidence in the table leads to a fresh worker. Here an unknown context size must keep the continuation. A row would mix both meanings.
- **Assume an expired cache.** Corrections follow a review or a validation, so the pause is nearly always longer than 5 minutes: only one of the 5 early messages was a correction. The rare loss is accepted; the run executes no command to measure the pause.
- **Read the size from the result.** The Agent result carries `subagent_tokens`. In 9 of 10 checked transcripts it equaled the tokens of the last request, output included. The tenth worker had been continued later and then held more. After a continuation the last known value is therefore a lower limit and stays usable.
- **"Small" is decided before dispatch.** The number of model steps is known only afterwards. The orchestrator can check the number of files, the anchor and the stated change. An item that asks the worker to find a cause, choose a design or decide between options is not small.
- **Judge per owner.** One continuation carries all items of an owner, so they count together. Splitting them would pay for both routes.
- **Stay in the role.** A fresh spawn goes to the routed Quality implementer today. For tests and documentation that would mean a more expensive model. The fresh worker under this rule has the owner's role instead.
- **Select the tier anew.** The fresh spawn is a new attempt with its own selection: the role's default tier, or `deep` only for an escalation that `model-tiers` allows. Copying the tier of an owner that had been escalated to `deep` would be refused by the selection helper, because a review finding is not a counted failure.
- **Give every test and documentation role its own floor.** Today only items of the test writer have one. The other roles also run at `standard`, below the implementer's `deep-fast` floor, so by the text their corrections never qualify for a continuation. In the measured sessions documentation writers were continued anyway. For `code-documenter` the content decides, not the path: comments, documentation examples and CLI help inside product files, without runtime logic.
- **Carry the reasons along.** The handoff to the fresh worker names the owner's changed paths and, in one or two sentences, the reasons that the owner's result gives for the affected code. This limits the loss of context.
- **No paired comparison first.** Three pairs would cost an estimated 4 million weighted tokens, about as much as the avoided rewrites of two weeks. The fresh-worker route is already the accepted default on every other host, so no new execution path is introduced.

### Alternatives considered

- **Keep sub-agent caches for one hour:** the higher write price would apply to every write and cost more than the rewrites. A skill cannot set it either.
- **Never continue after a pause:** large corrections benefit from the context and would have to rebuild it.
- **Implementers only:** about half the benefit for nearly the same change.

## Affected files

| File                                                                                               | Description                                                                                                                                                                                                                                                                             |
| -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/same-worker-correction.md`                                                             | Extend "Test-only items" to all test and documentation roles and loosen "is continued in" to "stays in the role". New paragraph after the condition table. Adapt "Ordering" (items of the fresh spawn), "Failures" (refused continuation) and "Bookkeeping" (one fresh spawn per role). |
| `src/tools/fix.md`, `src/tools/refactor.md`, `src/shared/build-delegated-run.md`                   | The sentences that send every correction "through the routed Quality implementer" name the exception of the fragment. The pointer stays.                                                                                                                                                |
| `src/shared/pilot-measurement-workflow.md`, `docs/developer-guide/model-tiering-pilot-protocol.md` | "Continues no worker, a pass is one spawn" holds only on hosts without continuation.                                                                                                                                                                                                    |
| `test/same-worker-correction-contract.test.mjs`                                                    | New test for the rule. Update the header comment and the assertions on test-only items, the caller sentences, ordering, bookkeeping and the pilot sentence.                                                                                                                             |
| `docs/adr/same-worker-correction.md`                                                               | Decision, rationale, consequence, removal condition and review trigger. Correct the decision sentence, the owner's floor, the single fresh spawn, the two pilot statements and "one continuation instead of a fresh worker".                                                            |
| This plan                                                                                          | Moved to the archive on delivery.                                                                                                                                                                                                                                                       |

## Implementation details

### Approach

1. **Items of a test or documentation role.** An item that belongs entirely to the owner's role stays in that role, and its floor is the role's own tier. For `test-writer`, `e2e-tester`, `docs-writer` and `marketing-writer` the touched paths decide, for `code-documenter` the content. Any item that also needs product logic keeps the routed implementer and its floor.
2. **New paragraph** after the condition table: when all conditions hold, apply the two points. If both hold, a fresh Quality worker of the owner's role takes all items of this owner, in place of the routed implementer, with its own model selection. State the default for the cache, the default for an unknown size, the judgment per owner, examples of items that are not small, and the reasons in the handoff.
3. **Ordering and bookkeeping.** The fresh spawns start after every continuation of the pass and after a fresh diff-baseline render. Items of several owners with the same role share one spawn. A refused continuation no longer starts its fresh spawn at once but joins the spawn of its role. A pass still counts as one round, however many spawns it uses. Fresh spawns run in parallel only on disjoint paths.
4. **Tests,** then the ADR text. The condition table keeps its eight rows, and the current-route line stays as it is.
5. **Align the callers and the pilot sentences** as listed above. The sentences on corrections in `execution-profiles.md`, `model-selection.md` and `goal-completion.md` must still be true; change one only if it is not. If a built tool grows, update its `contextBudget` from the build report.

### Edge cases

- **An owner has one small and one large item:** together they are not small; the owner is continued.
- **Two implementers each have a small item:** one fresh implementer takes both. The points are checked per owner.
- **A test item and a product item, both small:** one fresh worker per role.
- **One of the two implementers had been escalated to `deep`:** the shared fresh spawn runs on the role's default tier.
- **A condition of the table already fails:** the fresh spawn follows as today; the new step is not reached.
- **The size is missing from the result:** continue the owner.
- **The fresh worker has written the paths:** it is their last writer and thus the owner for the next pass. This is intended.
- **The fresh worker finds that the item is larger than described:** the usual result handling applies. The former owner is not woken for the same item in this pass.

## Acceptance criteria

- [ ] The fragment contains the two points with 100,000 tokens and two files, both defaults, the judgment per owner, the same role with its own model selection, and the reasons in the handoff.
- [ ] Items of all five test and documentation roles have their role's tier as floor; for `code-documenter` the content decides.
- [ ] No sentence in the files listed above still limits a pass to one fresh spawn or sends every correction to the implementer.
- [ ] The condition table still has eight rows, and the current-route line is unchanged.
- [ ] The new test fails without the paragraph and passes with it.
- [ ] The ADR contains the decision, the measured figures as totals, and the condition for removing the rule.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] No tracked file contains session content or identifiers from the measured sessions.
- [ ] Post-merge (maintainer): the first five spawns started by the rule, or all of them up to 28 February 2027, are evaluated, and the ADR records the totals. The rule is removed if the same item needed another correction in two or more of them, or if the median ratio of a spawn's weighted cost to the summed context of the owners it replaced is 1.25 or higher. With no such spawn by then, the ADR records "not exercised" and the rule stays.

## Validation plan

- **During the work:** `node --test test/same-worker-correction-contract.test.mjs` and `pnpm test:workflow-contracts src/shared/same-worker-correction.md`.
- **At the full-suite point:** `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`, then `pnpm eval all verify`. Name any new eval evidence debt in the pull request.
- **After the merge:** read route, cost and follow-up corrections from the local transcripts. Claude Code may delete old transcripts, by default after about 30 days, so note the totals of each case within that time. Only totals reach the ADR.

## Assumptions and open points

- The threshold of 100,000 tokens and the limit of two files follow from the break-even above. They are not tuned by measurement.
- The 5-minute lifetime was observed in the transcripts: sub-agents wrote only 5-minute cache entries.
- Repeat checks by reviewers show the same cost pattern. They follow other rules and need their own plan if this rule proves itself.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         0 |    4 |
| Testability     |        0 |         3 |    3 |
| Scope           |        0 |         4 |    0 |
| Maintainability |        0 |         1 |    3 |

### Findings

Two judgment rounds. All findings are incorporated or no longer apply. The user decided the scope and to ship without a paired comparison; the findings on that comparison therefore no longer apply.

- **Scope, Important:** the benefit was not stated and smaller than first assumed. The cases were counted again, and the user decided on that basis.
- **Scope, Important:** `code-documenter` and `e2e-tester` were missing, although the rule covers all writing roles.
- **Architecture, Important:** documentation writers do not meet the floor for a continuation by today's text. Every role now has its own floor.
- **Architecture, Important:** copying the tier of an escalated owner would have stopped the dispatch. The fresh spawn selects its tier anew.
- **Maintainability, Important:** sentences in the callers, the pilot guide and the ADR would have contradicted the rule. They are listed now.
- **Testability, Important:** transcripts may be deleted before the evaluation, and cases without data were undefined.
- **Error cases, Note:** a refused continuation could have broken the limit of one fresh spawn per role.
- **Maintainability, Note:** the handoff carries the reasons, and the move of ownership is stated.

## Recalculation of 2026-12-28

A recalculation on the same sessions shows almost no net benefit:

- A fresh worker spent a median of about 291,000 weighted tokens before its first edit (best quarter: up to 226,000). Writing an old context again mostly cost 220,000 to 390,000. These fresh workers did first implementations; small corrections may need less.
- Over all 17 candidate continuations, the net effect is between +0.8% and -2.4% of the weighted cost, and about +0.1% at the median. About six of them fit the rule, with an estimated -0.1% to +0.7%.
- The removal criterion is wrong. It compares the full cost of a fresh spawn with the rewrite alone (limit 1.25), while continued workers themselves cost a median of about 1.75 times their context.

## Open points

- **On hold since 2026-12-28 by user decision; do not implement as written.** Resume only if a few real small corrections by fresh workers need clearly less than 150,000 weighted tokens before the first edit. Correct the removal criterion first.
