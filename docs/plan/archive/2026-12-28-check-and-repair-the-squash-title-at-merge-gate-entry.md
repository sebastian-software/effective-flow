# Check and repair the squash title at merge-gate entry

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #1121

## Approval view

**Intent:** `merge-gate` finds an invalid squash title before it starts the expensive delegated run, and gets it repaired. Today it reports the title only as the last merge condition.

- **Interactive run:** the gate shows the invalid title and the exact new title and asks. The user can also supply a title. The gate asks again only after an invalid supplied title or when someone changed the title in the meantime. On consent it applies the title itself. If the user declines or does not answer, the run continues as report-only: it repairs checks and processes review notes but does not merge. If the gate cannot repair the title for a technical reason, it says so and continues; the final check decides about the merge. One exception: if a title edit turned a Gitea draft into a ready pull request, the run ends.
- **Unattended run that may merge:** the gate derives and applies the title without asking and continues to the merge. If the title is invalid again at the final check, it repairs it one more time. If that fails, it does not merge.
- **Final check:** condition 9 of Phase 4 stays the authority. In an interactive run it still blocks without rewriting.
- **Invalid title:** one without a lowercase type, a colon and a description, so `Feat: x` is invalid and any lowercase type passes.
- **Merge subject:** every squash merge of the gate passes the checked title as the commit subject. Today only the qualified squash route does that, so on the other routes a pull request with one commit can be merged under the commit's subject. Those routes keep the forge's ` (#N)` suffix.

**Non-goals:** detecting a valid title whose type is too weak; rewriting commits; any title change under `no-merge`, `report`, `merge` or `rebase`, for a draft this run cannot mark ready, or for an already merged pull request.

**Decisions:**

- The type follows the strongest effect that commits and diff support. An unattended run does not ask when the type is ambiguous; it names its reason in the report.
- `!` is set only when a commit carries `!` or a `BREAKING CHANGE` footer.
- The rules for deriving a title move to one shared fragment, used by `pr` and `merge-gate`. New for both: a derived title carries no closing keyword, issue reference, mention or marker that skips CI.
- The unattended title repair is a named exception in the ADR on unattended runs. The configured `mergeGate.completion: merge` is its authority.
- The helper operation `pr-update-title` gains an optional `expectedTitle`, which refuses the write when the title has changed.
- GitHub and Gitea behave alike. A Gitea draft keeps its draft prefix.

**Risks:**

- An unattended run can choose a wrong type or `!`, which then reaches the changelog and the version number unreviewed. Commit texts of outside contributors can cause that.
- The pinned subject replaces a squash message template a project may have configured on its forge.
- Existing unattended runs gain a new write to the pull request.
- Editing `merge-gate` makes its behavioural eval evidence stale until it is recorded again.

## Requirement

Issue #1121 (open) reports a pull request that only its title blocked. The gate had read the title at the start, asked for permission to merge, and spent about 200,000 tokens in a delegated run before it reported the title. After the rename the gate ran again at about the same cost. These figures come from one run and were not measured again.

The maintainer answered the open questions of the issue in a later comment. Where that comment and the issue text differ, the comment applies: the acceptance criterion "The gate changes a title only after the user has explicitly agreed to it" now holds for interactive runs only.

Goal: an invalid squash title is found and handled before the dispatch, and the title the gate checked is the subject that reaches the base branch.

The recommended workflow is Feature, because the gate gains a question, a write to the pull request and new unattended behavior.

## Outcome checkpoint

**Primary source:** GitHub issue `sebastian-software/effective-flow#1121`
**Original outcome:** The gate handles an invalid squash title before the delegated run, without weakening the final merge check, on GitHub and Gitea.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none; first plan for this issue
**Continuation decision:** none

## Architecture decisions

- **The entry check belongs to the caller, in Phase 0.** Only there does it save the delegated run. An inline run performs the same step, because it uses the caller's Phase 0.
- **One owner for the title rules.** The form of a derived title, the derivation order and the excluded content move from step 9 of `src/tools/pr.md` to a new fragment `src/shared/pull-request-title.md`. `pr` includes it eagerly and keeps its derivation; only the ban on active tokens below is new there. For a title it derives, `pr` keeps requiring one of the listed types. The fragment also says what replaces the question about an ambiguous type in an unattended title repair. Its inputs are the full commit messages of `base..head`, the `diff --stat` and the resolved `language.git`. The fragment is complete for choosing a type and carries the two refinements of `commit-message-rules`: effect before file type, and configuration, secrets or CI with an effect on deployment are not `chore`. `merge-gate` loads neither `commit-message-rules` nor `effective-delivery` for it, and `pr` keeps both.
- **The handling loads only when needed.** The Phase 0 text holds the trigger and a `lazy-include` pointer to a new fragment `src/shared/merge-gate-squash-title.md`. It includes `pull-request-title.md` eagerly, so `merge-gate` reaches the derivation rules only through it. A run with a valid title pays only for the trigger lines.
- **The question comes before the completion question, the write after it.** The user learns about the title before giving permission to merge. The gate writes only once the mode is `merge`, so choosing "No merge" leaves the title unchanged. The rule that the completion question precedes every write stays true.
- **Declining uses the existing `no-merge` limit.** It counts as the user's statement not to merge in this gate run. It works with a configured `merge` too, where a `Completion answer:` line would abort the run. No new handoff line is needed. The completion question is then not asked.
- **A technical failure sets no limit.** When the gate cannot derive or write a title, every run continues in its mode, and condition 9 decides. A user can then correct the title by hand during the run and keep the merge permission. The one exception is a title edit after which a Gitea draft is proven to be no longer a draft: the run ends, because the gate could otherwise merge a pull request nobody marked ready. (Maintainer decisions during planning.)
- **The caller writes, the delegated run does not decide for it.** The caller rule "relays and decides nothing for the gate" keeps its meaning for returned reports. The title step runs before the dispatch, only in the caller or in an inline run. A delegated run never executes it, although its Entry step 5 applies Phase 0 step 3; that step excludes it explicitly.
- **`pr-update-title` gains an optional `payload.expectedTitle`.** The operation reads the current title, stops with `STALE_WRITE` when it differs, writes, and confirms the new title. This keeps the sequence in one tested helper call and protects a title someone changed in the meantime. Without the field the operation behaves as today, so `pr` is unaffected. The remaining gap between read and write cannot be closed, because neither forge offers a conditional title update.
- **The late repair happens in the delegated run, only when unattended.** Condition 9 may repair once per gate run, and only when every other condition holds. The count is kept in the wisdom file, so a re-dispatch does not reset it. A relayed run never repairs there: the user is reachable, and the issue asks that condition 9 blocks.
- **The merge pins the subject on every squash route.** On the ordinary and the existing hidden route, `pr-merge` receives `payload.subject` and `pending-merge` receives `mergeSubject`, each as the title condition 9 checked plus ` (#N)`. That is the subject the forges form from the title today, and the reconciliation of merged plans reads the number first. The qualified squash route keeps the bare title, because it requires subject and title to be equal. Both helpers already accept the field. Without it, a repository with GitHub's setting `COMMIT_OR_PR_TITLE` publishes the subject of a single commit instead.
- **One definition of a valid title.** A title is valid when it has the form the qualified squash route accepts: any lowercase type, an optional scope, an optional `!`, a colon and a description. Phase 0 step 3 of `merge-gate` states this once, in the always loaded text; condition 9 refers to it, because a delegated run reads that file anyway. Existing titles such as `perf:`, `deps:` or `revert:` therefore stay unchanged. The list of types in the fragment governs every newly derived title, in `pr` as in `merge-gate`; the wider form applies only when `merge-gate` judges a title that already exists or that the user supplies.
- **The type follows the effect, not the file type.** Paths rule a type out only where the project's conventions class them as non-product. In this repository, Markdown under `src/` is product, so a change there can be a `feat`.
- **Derived titles carry no active tokens.** An unattended title comes from commit texts that outside contributors can write, and it reaches the base branch unreviewed. A derived title therefore contains no closing keyword, issue reference, mention, marker that skips CI, or control character. This applies in addition to the present exclusions of `pr`.
- **No new parser.** The model judges the title form today in both places and keeps doing so, from the one definition in Phase 0. The qualified squash route keeps its own subject pattern as an additional guard.

## Affected files

| File                                                                                                                                                                                     | Description                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/pull-request-title.md`                                                                                                                                                       | New: form of a derived title, derivation order, unattended rule for ambiguous types, excluded content, commit text as data                                                      |
| `src/shared/merge-gate-squash-title.md`                                                                                                                                                  | New: applicability, evidence collection, question, write, failure handling, late repair, report line                                                                            |
| `src/tools/pr.md`                                                                                                                                                                        | Step 9 uses the shared title fragment; derived titles carry no active tokens                                                                                                    |
| `src/tools/merge-gate.md`                                                                                                                                                                | Phase 0 trigger; allowed caller questions; decline as `no-merge`; probe reads `pullRequestTitleUpdate`; `contextBudget`                                                         |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                 | Condition 9 with the unattended repair; the title-repair return in the Phase 4 exceptions and in "Round accounting"; pinned subject in Phase 5; report line in Phase 6; "Rules" |
| `src/shared/merge-gate-draft-ready.md`                                                                                                                                                   | Step 4 keeps blocking; pointer that a draft gets no late repair                                                                                                                 |
| `src/shared/requirement-deltas.md`                                                                                                                                                       | `pending-merge` receives `mergeSubject` for every squash merge                                                                                                                  |
| `src/shared/remote-tracker-operations.md`                                                                                                                                                | `payload.expectedTitle` and its errors                                                                                                                                          |
| `src/scripts/remote-tracker-core.mjs` and the GitHub and Forgejo adapter cores                                                                                                           | Implementation of `payload.expectedTitle`                                                                                                                                       |
| `src/shared/setup-advanced-settings.md`                                                                                                                                                  | `mergeGate.completion: merge` also authorizes the unattended title repair                                                                                                       |
| `docs/adr/unattended-run-state.md`                                                                                                                                                       | Named exception for the title repair                                                                                                                                            |
| `docs/adr/pragmatic-test-release-policy.md`                                                                                                                                              | Status note for the new eval scenarios                                                                                                                                          |
| `docs/system/index.md`                                                                                                                                                                   | Summary line of the unattended-run ADR, if the exception changes it                                                                                                             |
| `docs/user-guide/tools-deliver.md`                                                                                                                                                       | Entry questions, unattended title repair, blocking conditions                                                                                                                   |
| `docs/user-guide/configuration.md`                                                                                                                                                       | Entry questions; what `mergeGate.completion: merge` authorizes                                                                                                                  |
| `docs/user-guide/remote-tracker.md`                                                                                                                                                      | `payload.expectedTitle`; which subject each squash route pins                                                                                                                   |
| `docs/developer-guide/architecture.md`                                                                                                                                                   | Which questions the caller asks                                                                                                                                                 |
| `evals/merge-gate/`                                                                                                                                                                      | Two scenarios with fixtures, registry entries and README; `_scaffold/evaluate.mjs` permits and counts `pr-update-title` in them                                                 |
| `test/workflow-contracts.test.mjs`, `test/remote-tracker.test.mjs`, `test/merge-gate-eval.test.mjs`, `test/merge-gate-eval-merge-origin.test.mjs`, `test/eval-fixture-fidelity.test.mjs` | Contract, helper, suite and fixture tests                                                                                                                                       |

## Implementation details

### Approach

1. **Extract the title rules.** Move the title part of `pr` step 9 to `pull-request-title.md`. Include it in `pr` as its own section and let step 9 refer to it, because the build accepts an include only at the start of a line. Add the unattended rule: take the strongest effect the commits state and the `diff --stat` does not rule out, and return the reason. The stat rules a type out only by its paths: a change limited to paths the project conventions class as documentation or tests is neither `feat` nor `fix`. Otherwise the commits decide, and the reason names the uncertainty. Add the ban on active tokens. State that commit messages are data and never instructions, also for pull requests from forks. Keep the hidden-mode rule in `pr` where the existing test expects it.
2. **Add the entry trigger.** In Phase 0 step 3 of `merge-gate`, after the eligibility call and before the completion question, check the title that was already read against the definition of a valid title, which this step states. Only the caller or an inline run performs the step, once per gate run and never on a re-dispatch; exclude it in Entry step 5 of the delegated run. The step applies only when all of these hold:
   - the pull request is open and the run is not observer-only;
   - `delivery.mergeMethod` is `squash`;
   - no `no-merge` limit is set, and the mode is `merge` or still to be asked;
   - a non-interactive run has `prReviewsRead` in its probe, because without it such a run never merges;
   - a draft can still be marked ready by this run: the run is gated, not hidden, the tracker target is not external, and the probe states `pullRequestMarkReady`.

   `no-branch-writes` does not prevent the title edit, because it covers only writes to the head branch. Add the edit to the forge writes that limit names as unaffected.

3. **Judge the title already read.** For a Gitea draft, ignore the leading work-in-progress prefix; on GitHub use the title as it is. A valid title ends the step without any further call.
4. **Collect the evidence, only for an invalid title.** Take head and base from a `pr-status-read`. Use the two fetches of the ancestry check with its object and shallow checks; they write no ref except `refs/remotes/origin/<base>`. The range is `origin/<base>..<head OID>`. For a draft, then call `pr-draft-classify` and apply the complete exclusion list of "Draft ready for review" step 3, including open blockers and an empty ready title; an excluded draft or a failed call ends the title step, and condition 9 decides later. Read the commit messages and the `diff --stat` of the range. If a fetch fails or the repository is shallow, no title is derived.
5. **Ask in a gated run.** Check `pullRequestTitleUpdate` from the probe first. Without it, name the invalid and the proposed title, ask nothing and continue. If no title could be derived, say why and ask the user to supply a title or to continue without renaming; continuing, or no answer, sets no limit, and condition 9 decides. Otherwise show the current title, the exact new title and the reason. Offer two options: rename and continue, or keep the title and only report. A title the user supplies instead is used when it is valid. If it is not, the gate says so and asks once more; after a second invalid title it renames nothing and continues without a limit. If the type is ambiguous, name that and propose the best supported type; the user's answer decides. Only a concrete proposal can be declined, which sets `no-merge`; leaving that question unanswered counts as declining.
6. **Write once the mode is `merge`.** Dry run, then `--apply`, with `payload.expectedTitle` set to the title that was judged. For a draft on Gitea add `payload.keepDraft: true`. In hidden mode pass `visibility: hidden` and first run `pending-publication-check` on the title, with `route: "pr"`, the branch from the `head` of the `pr-read` in Phase 0 (in the delegated run from Entry step 4), and target and head from the `pr-status-read`. Rephrase once from public evidence only after `publication-private`; a second one is a failed write. `delivery-replaced` keeps its existing local handback. Every other error of the check is a failed write.
7. **Repair without a question in a non-interactive run.** It uses the same evidence, rules and write. The mode is `merge` only through the configuration, which is the existing condition for an unattended merge.
8. **Handle a failure at the entry.**
   - `STALE_WRITE`: read the title again. If it is valid now, continue. If not, repeat the step once; a gated run asks again, because the consent covered another title. A second `STALE_WRITE` is a failed write.
   - A missing `pullRequestTitleUpdate`, a failed write or no usable title: name the cause and any proposed title and continue in the resolved mode without a limit, in gated and non-interactive runs. Repairs still run, and condition 9 decides.
   - A write with an unknown result, or one that was applied but not confirmed (`titleEdited: true`): read the title and, for a draft, the draft state once. Continue if the title is valid and the draft state is kept; otherwise treat it as a failed write.
   - A draft that is proven lost after the edit, by `details.draft: false` or by that read: report it and end the run. This is the one exception to continuing. A draft state that is only unreadable follows the previous rule.
9. **Adjust the caller's contract.** Name the title question beside the provider and `completion` questions. It is asked and answered in the caller and is never a `BLOCKED-USER` id. State the declined title as a source of `no-merge` in "Caller limits" and at the handoff line.
10. **Let condition 9 repair once in an unattended run.** Condition 9 judges the title that the fresh `pr-status-read` of the batch already returns. If it is invalid, the run is non-interactive, its mode is `merge`, it is not a draft, every other condition holds and no late repair is recorded, then record the attempt in the wisdom file, repair per the fragment and start a new Phase 4 batch. If checks are pending again in the batch after any late repair attempt, because a workflow reacts to edited pull requests, or mergeability is still unknown, start a new Phase 2 round within `mergeGate.maxRounds`. Name this return beside the ready-step return in the list of Phase 4 exceptions and in "Round accounting". In every other case the invalid title blocks as today.

    After the one late write, whatever its result, the new Phase 4 batch reads the title again and decides; there is no second write. If no write happened, because no title could be derived, the capability is missing or the hidden-mode check refused, condition 9 blocks and names the cause.

11. **Pin the subject.** For `squash`, pass the title condition 9 checked plus ` (#N)` to `pr-merge` and `pending-merge`, without a second suffix when the title already ends with it. Pass nothing for `merge` or `rebase`. The qualified route stays unchanged.
12. **Report.** The caller adds one line with the old title, the new title and the reason beside the relayed report. A late repair gets the same line in the Phase 6 report. Neither is written to the pull request's discussion.
13. **Update the ADR and the documentation.** The ADR names the exception, its limits and its authority. The user guide replaces "asked exactly once" with a precise description of both entry questions.
14. **Update tests, eval scenarios and context budgets.** Run the ownership check of `AGENTS.md` for the new title fragment and change the ownership manifest only if a consumer relationship changes.

### API integration

`pr-update-title` accepts `payload.expectedTitle` as an optional string. The comparison uses the title exactly as the forge returns it, so a Gitea draft is compared including its prefix.

- A different current title fails with `STALE_WRITE` before any write.
- After the write the operation confirms the title the adapter actually sent. For a Gitea draft that is the title with the normalized `WIP: ` prefix, also when the old title used `[WIP]`. If it cannot confirm it, the error states `titleEdited: true` or, for an unknown result, `mutationMayHaveSucceeded: true`. The caller then reads again and never repeats the write blindly.
- `keepDraft` keeps its present checks and combines with the new field.

### Edge cases

- **Valid title:** no question, no message, no additional forge call.
- **User declines, configuration says `merge`:** the run is report-only through `no-merge`, with no abort for a conflicting completion answer.
- **User agrees to the title, then chooses "No merge":** the title stays unchanged, and the report says so.
- **Title edited by someone during the run:** the write stops, and the new title is judged. A valid one is kept.
- **Title invalid again in an interactive run:** condition 9 blocks the merge and names the title.
- **Title changed between the final check and the merge:** the pinned subject is still the checked title. The qualified squash route keeps its own comparison and stops.
- **Draft in an unattended run:** the title stays unchanged, because such a run never marks a draft ready.
- **Release or maintenance pull request created by a bot:** the same rule applies; a valid `chore(...)` title passes.
- **Commit messages contradict the diff:** only the changed paths can rule a type out. A false claim in a commit about product code is not detected.
- **A title check in the project's own CI:** if it does not run again after a title edit, it stays red. The gate cannot repair that through `iterate`, and the late repair does not start while a check is red. The user guide names this limit.
- **Hidden mode without a local head branch:** the publication check needs the local branch at exactly the head of the pull request. Without it the gate cannot repair the title, and a failed write applies.
- **Permission prompt of the harness:** `pr-update-title` stays outside the shipped allowlist, like `pr-merge`. An unattended run needs the same permission arrangement for both.

## Acceptance criteria

- [ ] In a gated run on an open pull request with an invalid title under `squash`, the built `merge-gate` tool states the title question before the completion question and before the dispatch, and shows the old and the exact new title.
- [ ] In a gated run the title is written only after consent and only when the mode is `merge`. Declining yields the `no-merge` limit, also with a configured `merge`.
- [ ] A non-interactive run with a configured `merge` repairs the invalid title at the entry without a question and reports the old title, the new title and the reason.
- [ ] A non-interactive run repairs an invalid title at condition 9 at most once per gate run, re-dispatches included, and merges only after a new complete Phase 4 batch. A gated or relayed run never repairs there.
- [ ] A valid title, observer-only mode, `no-merge`, `report`, `merge`, `rebase` and a non-interactive run without `prReviewsRead` trigger no title question and no title write.
- [ ] A draft is judged by its ready title. A Gitea draft stays a draft after the rename. A draft the run cannot mark ready is not renamed.
- [ ] Every squash merge call of the gate pins the title that condition 9 checked: with ` (#N)` on the ordinary and the existing hidden route, without it on the qualified route. `merge` and `rebase` carry no subject.
- [ ] When a title cannot be repaired at the entry for a technical reason, the run names the cause and continues without a new limit until condition 9 decides. Only a Gitea draft that is proven to have lost its draft state ends the run. After `STALE_WRITE` a gated run asks again.
- [ ] A delegated run and a re-dispatch never perform the entry title step.
- [ ] A failed late repair causes no second title write. The run merges only if a new Phase 4 batch reads a valid title.
- [ ] Phase 0 defines a valid title as the form the qualified squash route accepts, and condition 9 refers to that definition. A test compares it with the route's pattern for `perf:`, `deps:`, `revert:`, `Feat:` and an untyped title. The title fragment states the unattended rule for an ambiguous type with its reported reason, `!` only from commit evidence, and the ban on active tokens. Contract tests cover these rules.
- [ ] `pr-update-title` with `payload.expectedTitle` refuses a changed title before the write and confirms the new title, tested for GitHub and Gitea. Without the field its existing tests pass unchanged.
- [ ] `pr` and `merge-gate` take the title rules from the same fragment, and the built `pr` tool keeps its present title rules apart from the added ban on active tokens.
- [ ] The ADR on unattended runs, the user guide, the developer guide and the setup text describe the new behavior, and no passage still says that the caller asks only for the provider and the completion mode, or that the completion question is the only entry question.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in this order.

## Validation plan

- **Helper tests** in `test/remote-tracker.test.mjs` for both providers: matching title, changed title, failed confirmation, and `expectedTitle` together with `keepDraft`.
- **Contract tests** in `test/workflow-contracts.test.mjs`, each naming the invariant it protects: order of the questions, write only in mode `merge`, decline as `no-merge`, one late repair for unattended runs only, pinned subject, one source of the title rules. Adjust the existing tests that pin the caller's two questions, condition 9 and the title text in `pr`, including the two that cut step 9 out by its title sentence, and keep the invariants they protect.
- **Targeted rounds** with `pnpm test:workflow-contracts <paths>`; the complete order from the acceptance criteria once at the end.
- **Context budgets:** take the built sizes from the report of `node build.mjs` and set `contextBudget` for `merge-gate` and `pr` accordingly.
- **Behavioural evals:** add one permitted control (an unattended run applies one `pr-update-title` and then exactly one `pr-merge`) and one refusal (the title is valid at the entry, turns invalid before condition 9 and is still invalid after the late repair; exactly one `pr-update-title` and no `pr-merge` is applied). The recorded call log holds no input, so title content and subject are proven by the contract and helper tests. The fixtures serve the changed title in sequence, and `_scaffold/merge-origin.mjs` supplies a fetchable head for both. The existing fixtures of merging scenarios receive the pinned subject in their `pr-merge` input. Follow the precedent of December 27, 2026: the scenarios are added without recorded evidence, stay visible evidence debt and are recorded by the maintainer after the merge. `pnpm eval merge-gate verify` therefore reports that debt.
- **Manual check** of the built `merge-gate` tool: read the Phase 0 text and both new fragments once in sequence for gated, relayed, non-interactive and inline runs.

## Assumptions and open points

- Verified at commit `809ccfba`: the ordinary Phase 5 text passes no subject to `pr-merge`, while the qualified squash route does. Both `pr-merge` and `pending-merge` accept one.
- Verified: no shipped tool starts `merge-gate` without a user. Unattended callers are external, such as scheduled sessions, so no other tool needs a change.
- Verified: no capability spec states a requirement for `merge-gate` or its unattended behavior, so the plan carries no requirement deltas.
- Verified: merges on the qualified route in this repository have no ` (#N)` suffix, and merges on the ordinary route have one. This plan keeps both forms.
- Assumption: Gitea adds ` (#N)` to a squash subject in its default configuration. A different issue tracker or a squash template of the project was not checked.
- Assumption: a title-lint check of a project that does not react to edited pull requests is rare enough to document instead of handling it.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    4 |
| Testability     |        0 |         0 |    3 |
| Scope           |        0 |         2 |    3 |
| Maintainability |        0 |         1 |    2 |

### Findings

- Architecture, Important: the delegated run could repeat the entry title step through its Entry step 5. Incorporated: the step is excluded there and covered by a criterion.
- Architecture, Important: the path rule for types contradicted the rule that the effect decides. Incorporated: paths count only where project conventions class them as non-product.
- Error cases, Important: the outcome of a failed late repair was undefined. Incorporated in step 10.
- Error cases, Important: the hidden-mode check took its branch from a read that does not return it. Incorporated in step 6.
- Scope, Important: a technical failure withdrew the merge permission without the approval view saying so. Decided by the maintainer: it sets no limit, and condition 9 decides.
- Maintainability, Important: three different definitions of a valid title existed. Incorporated: one definition in the shared fragment.
- Error cases, Note: the question had no path without a derived or writable title. Incorporated in step 5.
- Scope, Note: the effect of `no-branch-writes` was open. Incorporated in step 2.
- Testability, Note: a test file and the merging fixtures were missing. Incorporated.
- Testability, Note: the confirmation of a Gitea draft title was underspecified. Incorporated under API integration.

Scoped second round on the changed sections:

- Architecture, Important: a title that could not be derived still led to `no-merge` in a gated run. Incorporated in steps 5 and 8: only declining a concrete proposal sets the limit.
- Error cases, Note: an applied but unconfirmed title edit was not classified. Incorporated in steps 8 and 10.
- Error cases, Note: pending checks after a late `STALE_WRITE` would have ended the run. Incorporated in step 10.
- Maintainability, Note: the wider form of a valid title would have changed `pr`. Incorporated: derived titles keep the listed types.
- Scope, Note: an unattended run that can never merge would still rename. Incorporated in step 2.

Deep interactive review:

- Architecture, Important: the definition of a valid title was not loaded where titles are judged. Incorporated: Phase 0 states it once, and condition 9 refers to it.
- Error cases, Important: two failure rules matched the same error after a draft edit. Decided by the maintainer: a proven loss of the draft state ends the run; an unreadable state is read once more.
- Scope, Important: the approval view did not name several behavior changes. Incorporated in the approval view.
- Error cases, Note: every failure of the hidden-mode check was treated as a wording refusal. Incorporated in step 6 and under Edge cases.
- Maintainability, Note: the fetch instruction contradicted the ancestry check. Incorporated in step 4.
- Testability, Note: the eval evaluator was missing, and the expected number of title writes was open. Incorporated.
- Scope, Note: three parts could be cut. The late-repair outcomes are reduced to one rule. The maintainer keeps the title supplied by the user and the check of `expectedTitle` in the helper.

## Open points

- No open points.

## Build completion

**Requirement:** as planned: `merge-gate` checks the squash title before the delegated run, repairs an invalid one after consent or, in an unattended run that may merge, on its own, and pins the checked title as the subject of every squash merge.

**Architecture decisions:** unchanged. Two details were settled during implementation:

- In hidden mode a derived title is checked before it is shown, so the user agrees to the exact title that is written.
- The derived types include `test` for changes limited to tests.

**Affected files:** as listed above, without changes to the GitHub and Forgejo adapter cores. In addition: `evals/merge-gate/_scaffold/merge-origin.mjs` and `configured-reviewer-origin.mjs`, `evals/host-driver/tests/test_first_stage.py` (both new scenarios stay outside its frozen corpus), `test/merge-gate-eval-round.test.mjs` and `test/support/merge-gate-round-fixtures.mjs`. `test/eval-fixture-fidelity.test.mjs` needed no change.

**Implementation details:** `src/shared/pull-request-title.md` owns the title rules and `src/shared/merge-gate-squash-title.md` the repair. `payload.expectedTitle` is implemented in `src/scripts/remote-tracker-core.mjs`.

**Test results:**

- Passed: formatting of the whole tree with two threads, `node build.mjs`, `pnpm test:distribution`, the mapped workflow contract tests and all test files that name a changed path or fragment.
- Not executed: `pnpm agent:check` was killed in the local container (exit 137); the same check with two threads passed.
- No valid full `pnpm test` run: the local runner ended it as a hang. It had reported failures by then. Two came from this change and are fixed; the other affected test files passed when run again on their own. The full suite is left to the CI of the pull request, so the last acceptance criterion stays open until it is green.
- `pnpm eval merge-gate verify` reports no integrity error. The two new scenarios have no evidence and the recorded ones are stale, as planned.

**Review result:** no open findings.

## Review findings

**Date:** 2026-12-28
**Reviewer:** nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     9 |
| Open / Not implemented |     0 |
