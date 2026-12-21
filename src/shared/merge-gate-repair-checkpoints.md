#### Repair checkpoints

Every call is `node <skill-root>/scripts/repair-attempt.mjs <operation>` with one JSON object on
standard input, `cwd` `RUNTIME_STATE_ROOT` and `base` the pull request's base branch; `state` is
the stored repair state, absent before the first `record`. Include `"checkpointSessionId":"<SESSION_ID>"`
in every `record` and `evaluate` request. A successful response names `data.checkpointPath`, where
that command already stored `{state, counts}` together. Build the next request by parsing that saved
JSON and assigning its full `state` directly, including empty arrays such as `rounds[].reasons`. On
resume, use the saved checkpoint for this session, or the prior wisdom state if upgrading a run
that predates the checkpoint file. A missing `checkpointPath` in a successful response or a saved
checkpoint that cannot be read ends the run under "Repair stop". A run that never delegates makes
none. Both calls join on one encoding: `reviewer` is the configured login as
"Matching a configured login" in `merge-gate-configured-reviewer` collapsed it, and a durable key is
the one string given to `build` as `durableKey` – a thread's forge thread ID, or a body finding's
review id, written `<review id>#<ordinal>` with the 1-based finding ordinal where the review carries
several.

1. **Scope read, once.** Immediately before the run's first delegation is built, run the ancestry
   check's fetches 1 and 2, then `scope-read` with `head` the `headSha` of the run's latest check
   result, or with the stored record as `stored` on a resume or re-dispatch, which never recomputes it.
   Store `data.scope` – PR paths with their `mergeBase` and `head` – as the once-per-run scope record
   and give it to every `build` as `authorizedScope`. `undetermined` or a failed call blocks
   delegation only: record the code once, and every later delegation site then delegates nothing,
   as Phase 3 does under an active human-comment guard, while the run otherwise proceeds. The cause
   that needed the delegation stays open and keeps blocking the merge, so the existing paths end
   the run without one; a run that needs no delegation merges as today. Phase 6 names the code.
2. **Head before dispatch.** Immediately before each dispatch, mint its `dispatch` number – one
   more than the last this run minted, `1` for the first – and record it with the `headSha` of
   one fresh `pr-status-read` as `before`. Every dispatch gets its own, so a Phase 2 step 3 CI
   repair and each Phase 3 reviewer delegation of the same round are recorded apart. The dispatch
   consuming an `iterate-approval` answer mints none: it keeps the `dispatch` and the `before`
   stored for the dispatch that returned the question.
3. **Record after each round.** After every return of a dispatched round, `ABORT` included and
   `BLOCKED-USER` excepted – its dispatch is recorded once, on the return of the dispatch consuming
   its answer –, and only after any line request of the delegation contract's receiver rule was
   answered or could not be sent, never on the return that prompted it, take
   `after` from the next fresh `pr-status-read` and run the ancestry check's fetches 1 and 2. That
   same `after` feeds the delegation contract's `check-return`, which runs before `record`; under
   `approval-missing`, `record` gets every outcome `unassessed` and no minted `Returned commits:`
   entry. Run
   `record` with `scope`, `dispatch` and `before` from step 2, `round` the current round, `after`,
   `gateMerges` (every base-merge SHA this run pushed),
   `minted`
   `{"items":[{"identifier","key","reviewer","outcome"}],"freeText","correction"}` – per delegated
   item its identifier, `key` its `durableKey` from the `build` map, its configured reviewer and its
   outcome under the receiver rule, and `freeText` and `correction` from `scopeIdentifiers` –, a CI
   repair's failing check names as `ciChecks`, and the return's entries as `returned` and
   `scopeExpansion`, with `scopeLineMissing` per the delegation contract's receiver rule. Store
   `data.round` too. A `DONE` carrying `Deferred commands:` is one leg, not a return: a dispatch
   that ran in legs is recorded once, after its last leg, with `legs`
   (`[{"returned","scopeExpansion"}]`, one per leg in order) in place of `returned` and
   `scopeExpansion`. The helper attributes
   `git rev-list <before>..<after> --not origin/<base>` (anything but returned SHAs and gate merges is
   foreign) and post-checks the paths of every commit actually made, returned or foreign, against
   the scope – a foreign commit that passes only leaves the round `uncertain`; `decision: stop` or a
   failed call ends the run per step 4. Where `data.round.reasons` is exactly
   `["returned-outside-range"]`, a lagging forge head may have cut the range short: re-read
   `pr-status-read` once and, on a moved `headSha`, repeat fetch 2 and run the same `record` again
   – the same `dispatch` and `before` – with it as `after`. The helper replaces that dispatch's
   record only when the new head descends from the old; otherwise it stays `uncertain`.
4. **Stop check and run end.** Apply “Repair stop” in the delegated run.
5. **Evaluate.** "Repair evaluation per configured reviewer" runs `evaluate` with `head`, `events`
   `[{"type","sha"}]` – `type` one of `ci-wait`, `bot-wait`, `review-wait`, `review-resubmission`
   and `base-merge`, `sha` only for a base merge –, and `observations`
   `[{"reviewer","head","findings":[{"key","anchor"}]}]`, `anchor` `null` or
   `{"path","line","startLine","lineOutdated"}` from the normalized thread read, `startLine` only
   where it states one. `decision: stop` or a failed call ends the run per step 4.

None of this relaxes open blocking findings, the verified-head merge guard, the required
independent review – a newly touched "Fixed floor" boundary of `shared/review-depth.md` is no
expansion and keeps its pre-commit review – `mergeGate.completion`, or write and publication
authority.
