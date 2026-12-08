# Request a missing iterate outcome record once instead of failing the merge-gate round

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)

## Requirement

A delegated `merge-gate` run hands the configured reviewer's notes to an `effective-flow iterate`
round (configured-reviewer Phase 3 step 5) and pre-records one item identifier per handed-over
item. Today, a round whose final return carries `DONE` and its commits but no outcome for a
recorded identifier hits the receiver rule "no outcome at all for a recorded identifier is the same
mismatch" (`src/shared/merge-gate-configured-reviewer.md:112`). The round counts as unsuccessful,
nothing is merged, and the user re-runs the gate by hand, even though the round already pushed its
fix and answered and resolved the threads.

Observed on PR #947 (2026-12-08): the round pushed one commit, resolved both recensor threads, and
returned `DONE` with `Returned commits:`, but without the per-identifier outcome record. The gate
ended with all four recorded items unassessed and no merge.

The gate already recovers the same class of omission for two other return lines: the **line
request** in `src/shared/merge-gate-delegation-contract.md:388-403` continues the same spawn once
with a fixed sentence when `Returned commits:` or `Scope expansion:` is missing. The outcome record
has no such recovery.

Goal: extend that one line request so it also asks for the outcome record whenever any recorded
identifier has no outcome in a `DONE` final return. Only an identifier still without an outcome
after that request keeps today's mismatch. User decisions:

- trigger on **any** recorded identifier without an outcome, an entirely absent record and a
  partial one alike;
- **one combined request** per dispatch: the existing line request grows; there is no second
  request, and the "exactly one bounded exception" principle stays;
- an answer value that **conflicts** with a final-return outcome for the same identifier is a
  **mismatch**, as conflicting outcomes are today;
- **no extra commit cross-check** for answered values: the deep review showed it guards no merge
  decision (below), so answered values carry exactly the trust of final-return values;
- the real `iterate` side of the recovery stays **recorded evidence debt**; the gate side is proven
  by unit tests, the eval scaffold and one post-merge recording.

Classified as Bugfix: the gate fails a round whose work succeeded, because a recoverable return
omission has no recovery path; the fix is a bounded change to existing contracts with regression
tests.

## Outcome checkpoint

**Primary source:** `effective-flow retro` of the PR #947 merge-gate session, recommendation 1.
**Original outcome:** a delegated configured-reviewer `iterate` round that omitted outcomes gets one
same-spawn request for them before the gate treats the omission as a mismatch.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** extend the existing one-time line request; no new channel.
**Continuation decision:** none.

## Architecture decisions

- **Extend the one line request, do not add a second one.** The request stays the single bounded
  exception to "never an instruction to the delegated run", is sent at most once per dispatch, after
  any keyword-less resume, and still advances no round counter and mints no `dispatch`. Its trigger
  grows by one condition, the **outcome condition**: a dispatch that pre-recorded item identifiers,
  whose final return carries `DONE`, and that states no outcome for at least one recorded
  identifier. `ABORT` returns are excluded from the outcome condition: a whole-run `ABORT` already
  ends the round unsuccessfully, so recovered outcomes could change no decision. The existing
  scope/commits trigger, including its `ABORT` after Phase 0 cases, is unchanged.
- **One fixed combined sentence.** The request carries exactly one literal sentence and nothing
  else: no identifier list, no item text, no control keyword. It asks for the three parts of the
  final return in full: `Returned commits:`, `Scope expansion:` and the outcome record. The same
  literal also goes to a CI repair dispatch; that round supplied no identifiers, so it has no entry
  in the outcome record and any outcome it answers is inert. The round restates all parts every time
  and never judges what was missing; the receiver decides which parts of the answer count. The
  literal is pinned in one source and its test, eval-scaffold and scenario copies.
- **Receiving rules live once, in the outcome-record owner.** The rules below are written only in
  the "Returned outcome record" section of `src/shared/merge-gate-configured-reviewer.md`, which
  owns outcome receiving. The answer paragraph of the line request in
  `src/shared/merge-gate-delegation-contract.md` (whose own section is also headed "Returned
  outcome record") only points there by file name (AGENTS.md "state a contract once").
- **The answer only fills gaps, and only when gaps triggered the request.**
  - Answered outcomes are read at all only when the outcome condition triggered the request. A
    request triggered only by a missing `Returned commits:` or `Scope expansion:` line ignores every
    outcome in the answer, conflict comparison included, exactly as today; this keeps the existing
    request path free of a new failure mode.
  - An outcome from the answer counts only for a recorded identifier with **no** outcome in the
    final return.
  - An answer value **equal** to the final-return value is an idempotent repeat: silent, nothing
    reported.
  - An answer value that **conflicts** with the final-return value is a mismatch for that
    identifier, as a conflicting outcome inside one return is today.
  - Two different answer values for one gap identifier are a mismatch; identical repeats are
    idempotent.
  - Outcomes for unrecorded identifiers stay inert, reported by identifier and count within the
    existing per-round bound of ten.
  - The keyword and any `Review-fix validation result:` line stay with the final return; nothing
    else in the answer counts.
- **Why no commit cross-check (security argument, stated in the source).** Minted identifiers
  remain the only keys; the request carries no identifier, so it cannot mint or launder one. An
  answered value passes the same closed vocabulary and non-assessment mapping as a final-return
  value and carries no more trust. An invented `implemented` gains nothing at the merge: a round
  that pushed restarts Phase 2 and discards `VERIFIED_HEAD_SHA`, condition 10 judges only reviews
  at the verified head, and without head movement `implemented` already fails closed
  (`merge-gate-configured-reviewer.md:497-499`, `:592-593`, `:620-641`). Repair-attempt accounting
  stays safe because `record` counts no attempt for an identifier without returned SHAs or in an
  `uncertain` round (`src/scripts/repair-attempt-core.mjs:1207-1215`). Threads stay protected by
  condition 6 (an implemented thread must be answered and resolved).
- **Keyword-less resume stays first and stays strict for its own turn.** The keyword-less resume
  paragraph keeps "nothing in the interim text counts"; its "absent – the same mismatch" becomes
  "absent, then the line request". The line request follows the resume, as today.
- **Deferred-gate legs.** A `DONE` carrying `Deferred commands:` is one leg, not the final return.
  The outcome condition reads only the final return after the last leg, and the request continues
  the last leg's spawn.
- **Scope of the trigger.** The outcome condition applies only to a dispatch that pre-recorded item
  identifiers, which today is the configured-reviewer round. A Phase 2 step 3 CI repair carries no
  outcome record and keeps its current trigger.
- **Sender side.** `delegated-scope-return`'s "Answering a line request" grows to: restate the
  outcome record for every caller-supplied identifier, in the form `iterate.md` "Returned outcome
  record" prescribes, with no edit, commit, push, reply or resolve. The answer restates what the
  round already decided, from its own context only and never from the wisdom file (which Phase 6
  step 1 has already deleted); it never re-assesses, and an identifier the round cannot account for
  with certainty is stated `unassessed`.
- **Audit trail.** The wisdom-file round record and the Phase 6 report state that the line request
  supplied outcomes, with the identifiers whose outcome came from the answer, so a later retro can
  tell a recovered round from a clean one. No item text is recorded.

## Affected files

| File                                                                                                                                                                                                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/merge-gate-delegation-contract.md`                                                                                                                                                                                     | Extend the line-request trigger (lines ~380-387) with the outcome condition (`DONE` only); replace the fixed sentence (line ~393) with the combined one; in the answer paragraph (lines ~399-403) point to the configured-reviewer fragment for outcomes; state the deferred-gate leg rule; rewrite the keyword-less resume's "absent – the same mismatch" (lines ~444-447) to "absent, then the line request", keeping "nothing in the interim text counts".                           |
| `src/shared/merge-gate-configured-reviewer.md`                                                                                                                                                                                     | In its "Returned outcome record" section (lines ~98-135): a recorded identifier without an outcome is a mismatch only after the line request was answered without one or could not be sent; state the gap-only, read-only-when-triggered, idempotent-repeat and conflict-is-mismatch rules and the security argument once; keep "No outcome is derived from anything else" with the answer as the single named second source.                                                           |
| `src/shared/delegated-scope-return.md`                                                                                                                                                                                             | "Answering a line request" (lines ~33-40): restate all three parts in full, decided outcomes from the run's own context only, never the wisdom file, `unassessed` without certainty; same no-side-effect rule.                                                                                                                                                                                                                                                                          |
| `src/tools/iterate.md`                                                                                                                                                                                                             | Widen the `when:` clause of the `delegated-scope-return` lazy-include (lines ~233-234) to a caller asking for the return's lines and outcome record; add at most one sentence in "Returned outcome record" only if the lazy fragment cannot carry the rule. Update `contextBudget` from the build report if the eager count changes.                                                                                                                                                    |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                                                           | "Repair checkpoints" step 3 (lines ~1243-1245): record the round after the extended request; wisdom-file round record (lines ~590-593) and the Phase 6 report: add the answered-identifier audit fact.                                                                                                                                                                                                                                                                                  |
| `test/repair-attempt-contract.test.mjs`                                                                                                                                                                                            | Update `LINE_REQUEST` (line ~626) and the trigger, `DONE`-only outcome condition, once-per-dispatch and answer-rule assertions (lines ~762-880).                                                                                                                                                                                                                                                                                                                                        |
| `test/workflow-contracts.test.mjs`                                                                                                                                                                                                 | Keep "exactly one bounded exception" (lines ~20345-20356) passing; rewrite `near('no outcome at all','same mismatch')` (lines ~21040-21062) and the keyword-less `absent – the same mismatch` assertion (lines ~21343-21357); add assertions for gap-only, read-only-when-triggered, idempotent repeat, conflict mismatch, the security argument's presence, the deferred-gate leg rule, the delegation contract only pointing to the configured-reviewer fragment, and the audit fact. |
| `test/iterate-quick-validation-contract.test.mjs`                                                                                                                                                                                  | Keep the "never a line-request answer" assertion (line ~484) consistent.                                                                                                                                                                                                                                                                                                                                                                                                                |
| `test/eval-fixture-fidelity.test.mjs`, `test/merge-gate-eval.test.mjs`, `test/merge-gate-eval-configured-origin.test.mjs`                                                                                                          | Update the pinned sentence copies (fidelity line ~531, eval lines ~2971-3046) and the configured-origin binding checks (lines ~19, ~175) for the new scenario.                                                                                                                                                                                                                                                                                                                          |
| `evals/merge-gate/_scaffold/evaluate.mjs`                                                                                                                                                                                          | Update the sentence constant (lines ~75-78); map the new scenario (lines ~641, ~922); extend the exact-one-request check (lines ~383-415) with the new scenario's observable assertions (below).                                                                                                                                                                                                                                                                                        |
| `evals/merge-gate/_scaffold/iterate-echo.md`, `evals/merge-gate/_scaffold/iterate-trace.mjs`, `evals/merge-gate/_scaffold/configured-reviewer-scenario.mjs`                                                                        | Per scenario, let the echo's first return drop the outcome record (new scenario only) and its `--line-request` answer include outcomes (both scenarios), read back from its own dispatch trace record since the continuation carries no identifiers; bind the new scenario.                                                                                                                                                                                                             |
| `evals/merge-gate/scenarios/iterate-scope-line-request.md`, new `evals/merge-gate/scenarios/iterate-outcome-line-request.md`, `evals/merge-gate/fixtures/`, `evals/merge-gate/scenario-registry.mjs`, `evals/merge-gate/README.md` | Update the sentence copy in the existing scenario (line ~58); its answer now carries outcomes, which must be ignored (regression for the scope-only trigger); add the new scenario, its fixture, registry entry and README entry (near lines ~185-200).                                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. Read `docs/plan/archive/2026-11-22-reliable-scoped-iterate-returns-and-a-commit-time-scope-check.md`
   and `docs/plan/archive/2026-08-20-iterate-return-outcome-record.md`; keep every safety property
   they name. Confirm the head-restart reading behind the security argument before writing it.
2. Extend the trigger and replace the fixed sentence in `merge-gate-delegation-contract.md`; point
   its answer paragraph to the configured-reviewer fragment; add the deferred-gate leg rule; rewrite
   the keyword-less resume sentence.
3. Write the receiving rules and the security argument once in `merge-gate-configured-reviewer.md`.
4. Extend "Answering a line request" in `delegated-scope-return.md` and widen the lazy-include
   `when:` clause in `src/tools/iterate.md`.
5. Add the audit fact to the wisdom-file round record and the Phase 6 report in
   `merge-gate-delegated-run.md`, and align "Repair checkpoints" step 3.
6. Update the tests, the eval scaffold, the echo stub and the existing scenario; add the new
   scenario with its evaluator assertions.
7. Run CI's order per `AGENTS.md`; take `contextBudget` from the build report.

### Edge cases

- **Partial record:** the request is sent; only identifiers without an outcome in the final return
  take a value from the answer.
- **Faithful repeat in the answer:** idempotent and silent.
- **Conflicting value in the answer for a final-return outcome:** mismatch for that identifier.
- **Two different answer values for one gap identifier:** mismatch.
- **Answer names an unrecorded identifier:** inert, within the existing bound of ten.
- **Answer still lacks an outcome, or the spawn cannot be continued:** today's mismatch for that
  identifier.
- **Commits and scope lines also missing:** the same single request covers all parts.
- **Request triggered only by a missing scope or commits line:** every answered outcome is ignored,
  as today.
- **`ABORT` final return with missing outcomes:** no outcome condition; the round already ends
  unsuccessfully; the scope/commits trigger applies as today.
- **`ABORT: waiting for capacity`, `BLOCKED-USER`, Phase-0 refusal, inline round:** handled as
  today.
- **Keyword-less return:** the keyword-less resume comes first; interim text never counts; the line
  request follows.
- **Deferred-gate legs:** only the final return after the last leg is read; the request continues
  the last leg's spawn.
- **CI repair dispatch:** no outcome condition; its trigger is unchanged; outcomes it answers are
  inert.
- **Hidden mode:** no change; the request is an in-session turn and writes nothing to the forge.

## Acceptance criteria

- [ ] `src/shared/merge-gate-delegation-contract.md` sends the one line request when a recorded item
      identifier has no outcome in a `DONE` final return, at most once per dispatch, with one
      combined literal sentence, and states the deferred-gate leg rule; a test in
      `test/repair-attempt-contract.test.mjs` pins the trigger, the `DONE`-only condition and the
      literal.
- [ ] The "Returned outcome record" section of `src/shared/merge-gate-configured-reviewer.md` alone
      states the gap-only, read-only-when-triggered, idempotent-repeat and conflict-is-mismatch rules
      and the security argument, and a missing outcome is a mismatch only after the line request;
      tests in `test/workflow-contracts.test.mjs` pin each rule and that the delegation contract only
      points to it.
- [ ] The keyword-less resume paragraph keeps "nothing in the interim text counts" and routes an
      absent outcome to the line request; the rewritten assertion pins it.
- [ ] `src/shared/delegated-scope-return.md` tells the round to restate all three parts in full,
      decided outcomes from its own context only, never the wisdom file, with no edit, commit, push,
      reply or resolve; a test pins it.
- [ ] The wisdom-file round record and the Phase 6 report name the identifiers whose outcome came
      from the answer; a test pins both.
- [ ] The merge-gate eval scaffold, echo stub, existing scenario and tests use the new literal.
      Scenario `iterate-outcome-line-request` is registered with fixture, README entry and evaluator
      assertions for what the call log and iterate trace can show: exactly one request carrying the
      new sentence's digest, the run continuing to the Phase 4 reads instead of ending on a
      mismatch, and no `pr-merge`; the single thread item answered `deferred` is the permitted
      control. The existing `iterate-scope-line-request` asserts that outcomes in its answer change
      nothing.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer): one standard five-run recording each of `iterate-outcome-line-request`
      and `iterate-scope-line-request`, per `docs/adr/pragmatic-test-release-policy.md`, shows the
      gate side passing. This proves the gate side only; the echo stub stands in for `iterate`.

## Validation plan

- Targeted: `test/repair-attempt-contract.test.mjs`, `test/workflow-contracts.test.mjs`,
  `test/iterate-quick-validation-contract.test.mjs`, `test/merge-gate-eval.test.mjs`,
  `test/merge-gate-eval-configured-origin.test.mjs`, `test/eval-fixture-fidelity.test.mjs`.
- Full CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- `pnpm eval merge-gate verify` and `pnpm eval iterate verify`, expecting freshness debt only.

## Assumptions and open points

- Assumption: the observed "all four keys unassessed" on PR #947 follows from the per-identifier
  mismatch rule; the examination found no separate rule that marks every key `unassessed`. The fix
  does not depend on that detail.
- Assumption: the outcome record keeps its prose form; no new machine line shape is introduced.
- Recorded evidence debt (user decision): no eval proves that the real `iterate` restates a correct
  outcome record on the request, and why the PR #947 round omitted it stays unknown, since its
  transcript is not available. The `iterate` suite has no continuation-turn driver and allows no
  git-state change, so a real proof needs new suite infrastructure; a later plan can add it.
- Recorded evidence debt: editing these fragments stales the `merge-gate` and `iterate` eval
  evidence beyond the two targeted recordings.

## Plan review

**Result:** Approved

Three judgment passes by `effective-delivery`: gap analysis with review, a full re-review after the
batch answers, and the deep interactive review. All findings are incorporated or decided.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    3 |
| Security        |        0 |         2 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    4 |
| Testability     |        0 |         4 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    3 |

### Findings

- **Testability, Important:** the eval scope missed the existing scenario's sentence copy, the
  scenario binding, the echo stub's line-request mode and evaluator assertions. Incorporated.
- **Error cases, Important:** the keyword-less resume rule "absent – the same mismatch" contradicted
  the new behaviour. Incorporated: routed to the line request, interim text still never counts.
- **Error cases, Important:** repeated or conflicting answer values were unclear. Decided: identical
  repeats are idempotent, conflicts are mismatches.
- **Security, Important:** no security argument for taking outcomes from a second turn.
  Incorporated as a written argument in the source.
- **Scope, Important:** the combined request would have made outcome drift fail rounds that only
  miss a scope or commits line. Incorporated: answered outcomes are read only when the outcome
  condition triggered the request.
- **Security / Architecture, Important:** a commit cross-check for answered `implemented` was added,
  then shown to guard no merge decision because a pushed round restarts at a new verified head.
  Decided: dropped; the security argument names why.
- **Testability, Important:** the post-merge recording runs the echo stub, not the real `iterate`.
  Decided: gate-side proof only; the sender side is recorded evidence debt.
- **Testability, Important:** the new scenario's planned assertions were not observable from its
  evidence. Incorporated: limited to one request digest, continuation to Phase 4 reads and no
  `pr-merge`; rules beyond that are pinned by unit tests.
- **Error cases, Note:** `ABORT` returns, `waiting for capacity`, conflicts inside the answer and the
  report bound were unstated. Incorporated; the outcome condition is `DONE` only.
- **Error cases, Note:** deferred-gate legs were not addressed. Incorporated: last leg only.
- **Error cases, Note:** the ordering between a cross-check and `record` was circular. Obsolete with
  the cross-check dropped.
- **Architecture, Note:** sentence choice was left to the implementer. Decided: one combined
  literal, also sent to a CI repair dispatch, whose answered outcomes are inert.
- **Architecture, Note:** the "state it once" target was ambiguous because two sections share the
  heading "Returned outcome record". Incorporated: named by file.
- **Maintainability, Note:** the receiving rules were planned in two places. Incorporated: once, in
  the configured-reviewer fragment.
- **Maintainability, Note:** no audit trail for recovered rounds. Incorporated: wisdom record and
  Phase 6 report name answered identifiers.
- **Maintainability / Feasibility, Note:** the sender's answer source was unstated, and `iterate`
  deletes its wisdom file before returning. Incorporated: own context only, `unassessed` without
  certainty.
- **Testability, Note:** recording scope. Incorporated: a standard five-run recording of both
  directly affected scenarios; the existing scenario becomes the "outcomes ignored" regression.

## Open points

- No open points.
