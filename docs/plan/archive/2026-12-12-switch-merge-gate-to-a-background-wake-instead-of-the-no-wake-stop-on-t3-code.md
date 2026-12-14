# Switch merge-gate to a background wake instead of the no-wake stop on T3 Code

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #991

## Requirement

On T3 Code, a `merge-gate` run under the `host-watch` transport takes the "No-wake stop" when everything it still waits for is non-required. There are two cases: (a) under `mergeGate.requireAllChecks: true`, every pending check reports `required: false`; (b) every pending bot is running through non-required pending checks. The run then returns `DONE` through "Report-and-stop, run side". The user has to start the gate again by hand, and the gate run is paid for twice. In the observed case the first run used about 222k tokens only to stop, and the second about 278k tokens to merge.

The stop exists because a passing non-required check never wakes the session under the host watch (`src/shared/host-pr-watch.md`, "Checks that are not required"). The other transport, `background-wake`, wakes the session on every check completion, required or not. Today it is selected only when the watch probe is rejected or its tool cannot be loaded, and it then stays fixed for the run. No ADR or plan explains why the run does not switch in the no-wake case. The only rationale given is that the host watch cannot wake the run. So the stop is a gap, not a deliberate decision.

Goal: when a gate run has an owning top-level caller and would take the no-wake stop, it takes the **no-wake switch** instead. That single wait suspends over a background wake, and the gate continues in the same thread when the check completes, without a second user command. The run's transport stays `host-watch`, so later waits keep the unbounded host watch. Runs whose caller is itself delegated keep the "No-wake stop" and report-and-stop. Merge eligibility, review and bot order, round limits and the unchanged-wake cap stay as they are.

This changes product behaviour of the shipped `merge-gate` workflow, so the recommendation is Feature.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow, issue #991
**Original outcome:** On T3 Code, a gate run under a top-level caller whose only remaining wait is non-required checks or bots suspends over a background wake and continues on its own. Delegated callers keep report-and-stop, and every existing limit stays.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** a per-wait no-wake switch carried by the existing `SUSPENDED host-pr-watch` return. The run keeps `host-watch` and its watch, and the caller starts a background wake for that one wait.
**Continuation decision:** none

## Architecture decisions

- **The stop is not kept on purpose.** Its only rationale is that the host watch cannot wake the run. A background wake removes that cause, so the issue's "keep and record" branch does not apply. The ADR records the reason for the switch instead.
- **The delegated run switches, and the existing suspension return carries the switch.** The issue offers two options: a typed signal after which the caller re-dispatches, or a transport chosen by the caller before dispatch. The plan uses the typed signal, folded into `SUSPENDED host-pr-watch` instead of a new return type, for two reasons:
  - The caller cannot know requiredness before the run's own pending read.
  - A suspension keeps the wisdom file, which `DONE` would delete. `SUSPENDED host-pr-watch` already has validation, the once-only re-dispatch and `Wait reason:` handling.

  An extra re-dispatch round trip would only repeat the run's entry reads.

- **The switch applies to one wait, not to the run (user decision).**
  - The run's transport stays `host-watch`: no new probe, and the watch stays on. `Wait transport:` is unchanged on every dispatch.
  - Only the wait record of the switched wait carries transport `background-wake`. "Background wake", "Resume" and the neutral-wake class then apply to that wait.
  - Each later wait is decided anew under `host-watch`. It takes the switch again only if it is itself a no-wake case.
  - This keeps the unbounded host-watch suspension for later waits, such as a long required CI job after a new push. It needs no unwatch at the switch and no rewrite of `Wait transport:` on re-dispatch.
- **The delegated run takes the baseline snapshot before the deciding read.**
  - Today the run's only `pr-wake-wait` call is the `snapshotOnly` read under `background-wake` (`host-pr-watch.md`, "merge-gate: the T3 path"). The plan extends that sentence. Under a dispatch with `Wait transport: host-watch`, the run also takes the snapshot wherever a no-wake case is possible: under `mergeGate.requireAllChecks: true` for kind `checks`, and once case (b) holds for kind `bot`.
  - For kind `checks`, the deciding read is the T3 pending read, which `## Early entry` shares. The snapshot goes immediately before that read, so no second status read is needed, and the configured-reviewer rule "its pending read, never a second status read" keeps its order.
  - For kind `bot`, the deciding observation may come from an earlier batch. So the snapshot is taken only once case (b) holds on that observation. Then, per the existing "Background wake" rule, the read is repeated and its result decides: switch, ordinary suspension, or continue in the usual bot order.
  - If no switch follows, the snapshot is discarded. It is one nonblocking helper call that does not touch the PR.
- **The owning caller is recognized by the `Wait transport: host-watch` line.** Only a caller that probed passes `Wait transport:` (`merge-gate.md`, input lines). A caller that is itself delegated passes no line, and a run without the line keeps the "No-wake stop". The delegated-caller exception therefore needs no new input line. An inline top-level run knows that it probed.
- **Host-watch wakes during a switched wait re-dispatch nothing.**
  - The watch stays on, so it can still wake the session, for example on a new comment or a failed check. While a switched wait is unconsumed, such a wake neither re-dispatches the run nor counts toward the unchanged-wake cap. The background fingerprint already covers checks, reviews, comments, head, base and conflict state (ADR "Fingerprint scope"), so the background wake sees the same change and wakes the run itself.
  - This is a new rule in "Wakes and requests", which today routes every host wake to the suspended run. A user's `merge-gate <PR>` or a request to continue still resumes the run and stops the wake task per "Unwatch".
  - This answers the issue's third question: the watch is not released, and a double wake cannot re-dispatch twice.
- **Ending a switched wait.** The existing "Unwatch" endings also stop a running wake task of a switched wait. The end-of-run unwatch stays as it is, because the watch is still on.
- **The time bound applies only to the switched wait.** A switched wait is bounded by the per-kind timeout and the cap of three unchanged wakes. A non-required check that runs longer than about three `checkWaitMinutes` periods (default 20 minutes) therefore still ends in report-and-stop, but much later than today's immediate stop. Later waits under `host-watch` keep no time bound.
- **Naming.** The "No-wake stop" keeps its name and its text for the case without an owning caller. The new behaviour is a separate paragraph, the "No-wake switch". Existing references to the stop therefore stay valid. They are checked once but not renamed.
- **The missing-required override keeps precedence, and condition 11 is out of scope.**
  - Case (a) first runs the existing `pr-required-policy-read` override. The switch replaces the stop only when the stop would still apply after that override.
  - Condition 11 (missing CI) has a similar gap: its ineligible case under `host-watch` also takes "Report-and-stop, run side". The plan leaves it unchanged, to stay within the issue's cases (a) and (b) and to keep condition 11's identity rules as they are. A follow-up issue can apply the same switch there.

## Affected files

| File                                                               | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/host-pr-watch.md`                                      | Changes by section: <ul><li>Intro: "A wait suspends over the run's wait transport" also allows the switched wait.</li><li>"Wait transport": a wait may take a background wake under the accepted watch through the no-wake switch. The run's transport and the probe stay unchanged.</li><li>"Background wake": the opening and the caller's start rules also cover a switched wait. A failed snapshot stops the run only under the `background-wake` transport; under `host-watch` it only rules out the switch.</li><li>"merge-gate: the T3 path": the snapshot rule under `host-watch`, and a new "No-wake switch" paragraph next to the unchanged "No-wake stop".</li><li>"Suspend": the wait record with transport `background-wake`, plus `Wait reason: no-wake-switch` and `Wake baseline:`.</li><li>"Resume": the neutral class and the background rules follow the wait record's transport.</li><li>"merge-gate: the caller": "Accept" and "Watch" for the switched wait.</li><li>"Wakes and requests": host wakes during a switched wait.</li><li>"Inline run".</li><li>"Unwatch": stopping the wake task of a switched wait.</li></ul> |
| `src/tools/merge-gate.md`                                          | The return entry `SUSPENDED host-pr-watch` names the `Wake baseline:` line for the switch as well. Adjust `contextBudget` to the measured value.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `src/shared/merge-gate-delegated-run.md`                           | Input validation (around line 55): `Wait transport: host-watch` marks an owning caller, and the No-wake switch applies only with that line. Check the condition 11 reference (around line 1450). It stays valid, because the name "No-wake stop" stays.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/merge-gate-configured-reviewer.md`                     | Check only: the references to the "No-wake stop" and to "never a second status read" (around lines 232 and 292) stay valid, because no second read is taken. Change this file only if the switch has to be named there.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/waiting.md`, `src/shared/remote-tracker-operations.md` | Check only: the no-wake stop references (`waiting.md:8`, `remote-tracker-operations.md:218`) stay valid with the unchanged name.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `docs/adr/t3-background-pr-wake.md`                                | <ul><li>New decision bullet covering: <ul><li>the per-wait no-wake switch and its owning-caller condition;</li><li>the watch staying on, and host wakes re-dispatching nothing during a switched wait;</li><li>the time bound of the switched wait only;</li><li>why the stop remains for delegated callers.</li></ul></li><li>Adjust "Probe once": a background wake can now also serve one wait under an accepted watch.</li><li>Adjust "Host watch moves to the probe" ("the no-wake stop keep their rules"), which now applies only without an owning caller.</li><li>Fix "Helper-owned bounded wake". It says the snapshot comes "right after" the deciding read, but the source puts it before, and a later snapshot is void.</li></ul>                                                                                                                                                                                                                                                                                                                                                                                                     |
| `docs/developer-guide/t3-acceptance-runs.md`                       | The "one sanctioned PR wake" wording (around lines 75 and 97) names the no-wake switch as well as a rejected watch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `test/workflow-contracts.test.mjs`                                 | Update the contract tests named under "Validation plan" and add a new test for the switch and the delegated-caller exception.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `test/top-level-gate-run-contract.test.mjs`                        | Check whether "SUSPENDED host-pr-watch stays t3-code-only" still holds with the switch's `Wake baseline:`. Adjust only if needed.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |

## Implementation details

### Approach

1. **"Wait transport" and the intro in `host-pr-watch.md`.** Keep the once-per-run probe and the fixed run transport. Add one sentence: under an accepted watch, a single wait can use a background wake through the no-wake switch. Its wait record names `background-wake`, and the run's transport stays `host-watch`. Adjust the intro sentence "A wait suspends over the run's wait transport" to match.
2. **"Background wake".**
   - Extend the opening ("Under `background-wake`, the suspending run …") and the owning thread's start rules (wait id, result path, background command) to a switched wait.
   - Scope "A failed snapshot call suspends nothing: it takes … 'Report-and-stop, run side'" to the `background-wake` transport.
   - Add the `host-watch` exception from step 3.
3. **The T3 path, snapshot.** Extend the sentence "Its sole `pr-wake-wait` call is …". Under `Wait transport: host-watch`, the run also takes the `snapshotOnly` call where a no-wake case is possible:
   - For kind `checks`: under `mergeGate.requireAllChecks: true`, immediately before the T3 pending read.
   - For kind `bot`: once case (b) holds on the deciding observation. Take the snapshot, then repeat the read per "Background wake". The repeated read decides between switch, ordinary suspension, or continuing in the usual bot order.

   Like any snapshot, it never comes after the deciding read. A failed snapshot does not block the run. It only rules out the switch for that suspension: if a no-wake case then applies, the "No-wake stop" decides and names the error code.

4. **New "No-wake switch" paragraph** after the case (a) override paragraph, immediately before `**Suspend.**`. The unchanged "No-wake stop" and its override paragraph stay together before it:
   - It applies where the stop would apply, after the policy-read override for case (a) has not overridden it. It applies only to a dispatch with `Wait transport: host-watch`, or to a top-level inline run that probed.
   - The run suspends per "Suspend" with transport `background-wake` in the wait record. As for any background wait, the record also holds every reported check's status and conclusion and the baseline.
   - It returns `SUSPENDED host-pr-watch` with `Wait reason: no-wake-switch` and `Wake baseline: <fingerprint>`, for kind `checks` and for kind `bot`.
   - The switch does not change the round or the unchanged count. On a resumed evaluation, the wake classification has already set both; a first suspension starts at zero as usual.
   - Without the line, the "No-wake stop" applies unchanged.
5. **"Resume".** The neutral class and the consume rules of "Background wake" follow the transport in the consumed wait record. This replaces "under `background-wake` only", which refers to the run's transport. A resumed evaluation that is again a no-wake case takes the switch again, and the existing unchanged and progress classification bounds it.
6. **"Accept" in the caller section.**
   - Require `Wake baseline:` exactly when the dispatch carried `Wait transport: background-wake`, or when it carried `host-watch` and the return names `Wait reason: no-wake-switch`.
   - Accept `no-wake-switch` for both kinds, only from a dispatch with `Wait transport: host-watch`.
   - Extend the current "at most one `Wait reason:` line, for kind `checks` only" rule to these cases.
   - Any other combination follows the existing invalid-return path.
7. **"Watch" in the caller section.** An accepted `no-wake-switch` takes the `background-wake` part of "Watch":
   - The caller starts the wake per "Background wake" from the returned baseline with the per-kind timeout, and adds the wait id, result path and task id to the wait record.
   - It prints the visible line, which names the pending wait, says the wait switched to a background wake because the pending checks or bots are not required, and says that the wait ends after about three timeouts without progress.
   - The watch stays on, so no unwatch happens.
8. **"Wakes and requests".** New rule: while a switched wait is unconsumed, a host-watch wake re-dispatches nothing and does not count toward the cap. A matching background completion is consumed as usual. A user's `merge-gate <PR>` or a request to continue still resumes the run and stops the wake task per "Unwatch".
9. **"Unwatch" and "Report-and-stop, caller side".** The endings that stop a running wake task under `background-wake` also stop the wake task of a switched wait. The end-of-run unwatch stays unchanged, because the watch is still on. Narrow the "Accept" closing sentence "the No-wake stop ends the run before one where it applies": the stop applies only where no switch is possible.
10. **"Inline run".** A top-level inline run applies the same switch itself:

- it takes the snapshot before the deciding read;
- it writes the wait record with transport `background-wake`;
- it starts the wake and prints the visible line;
- it ignores host wakes while the switched wait is unconsumed.

An inline run that is itself a delegated sub-agent keeps the "No-wake stop". 11. **`merge-gate.md`.** In the return list, change "under `Wait transport: background-wake` a `Wake baseline:` line" to also cover the switch. Keep the wording within one line where possible. Measure the eager core and adjust `contextBudget` per AGENTS.md. 12. **ADR and acceptance guide.** Make the edits listed in "Affected files". 13. **Tests.** Adjust the affected contract tests to the new wording and keep their invariants. Add one test that names its invariant. It asserts: - the snapshot under `host-watch` before the deciding read, and a failed one ruling out only the switch; - the "No-wake switch" with `Wait reason: no-wake-switch` and `Wake baseline:` for both kinds, only with `Wait transport: host-watch`; - a wait record with transport `background-wake` while the run's transport and `Wait transport:` stay `host-watch`; - the caller's acceptance, the background wake start without an unwatch, and host wakes re-dispatching nothing during a switched wait; - the unchanged "No-wake stop" without the `Wait transport:` line; - unchanged Bounds under both transports and for switched waits.

    The existing tests that slice from `**No-wake stop.**` to `**Suspend.**` end their slice at `**No-wake switch.**`. The shortened slice still contains the case (a) override paragraph, so its assertions stay. The tests keep their invariant that no suspension waits on a signal that cannot wake the run. The test that matches the failed-snapshot sentence of "Background wake" word for word follows the scoped wording.

### Edge cases

- **Missing-required override applies (case a):** suspend under `host-watch` with `missing-required-context`, as today. No switch; the snapshot is discarded.
- **No no-wake case applies:** suspend under `host-watch` as today. The snapshot is discarded.
- **The snapshot fails:** a no-wake case takes the "No-wake stop" and names the error code. Other suspensions are unaffected.
- **The background wake cannot start, or its result fails:** the existing "Report-and-stop, caller side" applies, with the normal unwatch.
- **A host wake arrives during a switched wait:** it re-dispatches nothing and does not use up the cap. The background wake reports the same change through its fingerprint.
- **A late host wake after the switched wait was consumed:** if the resumed run re-suspended under plain `host-watch`, a host wake for the change the background wake already reported is routed normally. It can count as one unchanged wake. This residual risk is accepted: it is rare, and the cap keeps it bounded.
- **A resumed evaluation of a switched wait:** the wake class comes from the consumed record. If the wait is still a no-wake case, it re-suspends through the switch. If it now has a required pending check, it suspends under `host-watch` as usual.
- **A later wait in the same run:** it is decided under `host-watch` and keeps no time bound unless it is itself a no-wake case.
- **A wait that makes no progress:** the third consecutive unchanged resume takes report-and-stop, and `mergeGate.maxRounds` bounds changed resumes. The helper clamps each background wait to 90 minutes. None of this changes.
- **Condition 11 (missing CI):** keeps its own host-watch rule. There is no switch, because condition 11 is out of scope here (see "Architecture decisions").
- **A non-interactive top-level run:** switches like an interactive one, because the switch asks no question.

## Acceptance criteria

- [ ] With an accepted watch, `mergeGate.requireAllChecks: true` and only non-required checks pending, a delegated gate run dispatched with `Wait transport: host-watch` returns `SUSPENDED host-pr-watch` instead of `DONE`, per `src/shared/host-pr-watch.md`. The return carries `Kind: checks`, `Wait reason: no-wake-switch`, and a `Wake baseline:` from a snapshot taken before the deciding read.
- [ ] The same holds for kind `bot` when every pending bot is running through non-required pending checks.
- [ ] The switched wait's record names transport `background-wake`. The run's transport and `Wait transport:` stay `host-watch`, and later waits are decided under `host-watch`.
- [ ] The caller section accepts the switch return as stated in Approach step 6. On acceptance the caller:
  - starts the background wake with the per-kind timeout;
  - keeps the watch on;
  - re-dispatches nothing on a host wake while the switched wait is unconsumed.
- [ ] On a background wake, the run resumes in the same thread from fresh reads under the existing resume rules, and can merge without a second user command.
- [ ] A dispatch without a `Wait transport:` line (a caller that is itself delegated) still takes the unchanged "No-wake stop". A top-level inline run applies the switch itself.
- [ ] Under `host-watch`, a failed snapshot rules out only the switch. A no-wake case then takes the "No-wake stop" and names the error code, and other suspensions are unaffected.
- [ ] The missing-required override and the condition 11 rule keep their precedence. In the source, merge eligibility, review and bot order, `mergeGate.maxRounds` and the unchanged-wake cap are unchanged.
- [ ] `docs/adr/t3-background-pr-wake.md` records the per-wait switch, why the watch stays on, and why the stop remains only for delegated callers. `docs/developer-guide/t3-acceptance-runs.md` names the switch as a sanctioned use of the background wake.
- [ ] A new contract test in `test/workflow-contracts.test.mjs` covers the cases listed in Approach step 13. All adjusted tests pass.
- [ ] Post-merge (maintainer on T3 Code with an accepted watch): one `merge-gate` run with only a non-required check pending switches that wait to a background wake and merges in the same thread without a second command.

## Validation plan

- For rounds before the final one, run `pnpm test:workflow-contracts` with the changed `src/` paths as arguments: `src/shared/host-pr-watch.md`, `src/tools/merge-gate.md`, `src/shared/merge-gate-delegated-run.md`, plus `src/shared/merge-gate-configured-reviewer.md` only if it is edited. The ADR and the acceptance guide are not in the selector's map, so their changes are checked only at the full-suite point.
- Adjust and re-run these tests in `test/workflow-contracts.test.mjs`:
  - "host-pr-watch T3 merge-gate path stops instead of suspending when no pending signal can wake the session"
  - "host-pr-watch T3 permits a checks suspension for a missing required aggregate behind optional pending shards"
  - "host-pr-watch scopes the No-wake stop, the requiredness rules and the iterate wake gate to host-watch, and Bounds to both transports"
  - "host-pr-watch probe placement fixes the wait transport once, and delegated callers probe nothing"
  - "host-pr-watch background-wake requires a Wake baseline, times out per kind…"
  - "merge-gate carries SUSPENDED host-pr-watch as a return entry, in the keyword sentence, and the Host and Resumed wait input lines"
  - the configured-reviewer test that asserts the "No-wake stop" reference (around line 33310)
- Also check `test/top-level-gate-run-contract.test.mjs` › "SUSPENDED host-pr-watch stays t3-code-only".
- At the candidate's full-suite point, run in CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs` (including the `contextBudget` report for `merge-gate`), `pnpm test:distribution`.
- Run `pnpm eval <suite> verify` for every affected suite to show the expected evidence debt: at least `merge-gate`, `iterate`, and `build-context`, which seeds every `tools/*` file. Record the debt in the PR; do not re-record evidence in this change.
- After the merge, run a T3 acceptance run in its own announced, linked top-level thread per `docs/developer-guide/t3-acceptance-runs.md`.

## Assumptions and open points

- Assumption: `iterate`'s top-level wait has its own host-watch wake gate. It is outside this issue, and the plan does not change it. A similar switch for `iterate` would be a separate issue.
- Assumption: the condition 11 wait stays outside the switch, to keep this change within the issue's cases (a) and (b). It has the same gap, and a follow-up issue can address it.
- Assumption: the pilot measurement's "Suspended observation" and the report schema's `wait` slot need no change. The switch return is an ordinary suspension, and the slot carries no reason field.
- The issue's open questions are answered by the architecture decisions:
  - The stop was not intentional.
  - The run switches through `SUSPENDED host-pr-watch`, for the one wait only (decided by the user in the planning batch).
  - The watch stays on. Host wakes during a switched wait re-dispatch nothing.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    3 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         1 |    4 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

The internal review found the following. A scoped re-review followed the planning-batch decision for a per-wait switch. All findings are incorporated.

- Error cases, Important: re-dispatches that copy the original lines could carry a stale `Wait transport: host-watch` after a whole-run switch. The per-wait decision removed this, because `Wait transport:` no longer changes.
- Error cases, Important: a failed unwatch at the switch must not count as the run's unwatch. The per-wait decision removed this, because the watch stays on and the end-of-run unwatch stays unchanged.
- Architecture, Important: "Background wake" and the intro sentence read the run's transport. Both are now listed and scoped, and a failed snapshot stops the run only under the `background-wake` transport.
- Testability, Important: a switch paragraph placed between the "No-wake stop" and its override would cut the override out of the tests' slice. The switch paragraph now goes directly before `**Suspend.**`.
- Architecture, Note: host wakes during a switched wait need a new rule, not a reuse of the foreign-wake rule. They are stated as a new rule in "Wakes and requests".
- Architecture, Note: the bot-kind deciding read was unnamed. The snapshot is now taken once case (b) holds, then the read is repeated and its result decides.
- Architecture, Note: the bot snapshot was taken more often than needed. It now depends on case (b).
- Error cases, Note: a late host wake after a consumed switched wait can count as one unchanged wake. This is accepted as a bounded residual risk under "Edge cases".
- Testability, Note: `build-context` evidence debt was missing. It is added to the validation plan.
- Testability, Note: the test slices ending at `**No-wake switch.**` are now part of Approach step 13.
- Testability, Note: a failed snapshot under `host-watch` had no criterion or test. Both are added.
- Testability, Note: the selector wording is fixed, and the docs paths are checked only at the full-suite point.
- Maintainability, Note: the ADR's "right after" snapshot wording contradicts the source. It is fixed in the same ADR edit.
- Scope, Note: the rationale for leaving condition 11 out was wrong. Condition 11 is now out of scope deliberately, with a follow-up issue suggested.

## Open points

- No open points.

## Build completion

**Requirement:** Issue #991. On T3 Code, a `merge-gate` run under `host-watch` that would take the "No-wake stop" because everything pending is non-required now suspends that one wait over a background wake when it has an owning caller. Callers that are themselves delegated keep the stop.

**Architecture decisions:**

- The **no-wake switch** is decided per wait. A dispatch with `Wait transport: host-watch`, or a top-level inline run, suspends with transport `background-wake` in that wait's record and returns `Wait reason: no-wake-switch` plus `Wake baseline:`. The run's transport, its watch and its `Wait transport:` line stay `host-watch`.
- `Wait transport: host-watch` on a dispatch is the marker of an owning caller and the only permission for the switch.
- Under `host-watch`, a failed snapshot only rules out the switch. The no-wake case then takes the unchanged stop and names the error code.
- While a switched wait is unconsumed, host-watch wakes re-dispatch nothing and count toward no cap. The wake task stops per "Unwatch", and the watch stays on.
- Condition 11, the missing-required override, merge eligibility, review and bot order, `mergeGate.maxRounds` and the unchanged-wake cap are unchanged.

**Affected files:**

- Shared fragments: `src/shared/host-pr-watch.md`, `src/shared/merge-gate-delegated-run.md`.
- Tools: `src/tools/merge-gate.md` (return entry; `contextBudget` stays 1055, built 1053).
- Tests: `test/workflow-contracts.test.mjs` (one new contract test, three slices shortened, adjusted regexes and invariant comment).
- Docs: `docs/adr/t3-background-pr-wake.md`, `docs/developer-guide/t3-acceptance-runs.md`, `docs/user-guide/tools-deliver.md`.

**Implementation details:**

- No deviation from the plan's file list. `src/shared/merge-gate-configured-reviewer.md` needed no change.
- The user guide's closing sentence on T3 waits also stopped claiming that a rejected watch reports and stops. That wording predates this change and contradicted the `background-wake` transport.

**Test results:**

- Phase 5 full-suite point, CI order:
  - `pnpm agent:check`: passed.
  - `pnpm test` (top-level background gate): 8545 tests, 8444 pass, 3 fail, 98 skipped. All three failures were classified as load and timing flakes unrelated to the change, and each passed on a targeted rerun: two portable host-driver Python tests (`test_real_unknown_start_blocks_next_batch_without_refunding_admission`, `test_changed_prior_seal_or_future_batch_artifact_stops_next_batch`) and `protected-validation-operator` "materialization bounds a hanging commit-tree". Base CI on `develop` passed.
  - `node build.mjs`: passed (`merge-gate` 1053/1055).
  - `pnpm test:distribution`: passed.
- `pnpm eval merge-gate|iterate|build-context verify`: no integrity blockers. Evidence debt as expected: edited sources make `merge-gate` and `iterate` scenarios stale or absent, and `build-context` has no archived runs.
- Review corrections after Phase 5 were verified targeted, with no second full run: `pnpm test:workflow-contracts` over the three `src/` paths 1950 pass, 0 fail; `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` passed.

**Pending post-merge criteria:** a T3 acceptance run on T3 Code with an accepted watch, in its own announced, linked top-level thread: one `merge-gate` run with only a non-required check pending switches that wait to a background wake and merges in the same thread without a second command.

## Review findings

**Date:** 2026-12-12
**Reviewer:** effective-flow-nodejs-reviewer (one review pass and one scoped re-check)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     9 |
| Open / Not implemented |     0 |

| ID  | Severity  | Finding                                                                                                   | Status |
| --- | --------- | --------------------------------------------------------------------------------------------------------- | ------ |
| F1  | Important | "Watch": the `host-watch` paragraph ("calls nothing", "no time bound") also matched an accepted switch.   | Fixed  |
| F2  | Important | "Accept": "exactly when … `background-wake`" contradicted the baseline a `no-wake-switch` return carries. | Fixed  |
| F3  | Note      | Stale invariant comment on the background-wake contract test.                                             | Fixed  |
| F4  | Note      | The new test did not assert the switched-wait clauses of "Suspend" and "Unwatch".                         | Fixed  |
| F5  | Note      | "Wakes and requests" restated the wake-task stop that "Unwatch" owns.                                     | Fixed  |
| F6  | Note      | Pre-existing: the user guide said a rejected watch reports and stops.                                     | Fixed  |
| F7  | Note      | Re-check: the visible-line sentence of "Watch" still read as applying to a switched wait.                 | Fixed  |
| F8  | Note      | Re-check: the user guide's "Only a delegated caller ends at once" omitted the failed-snapshot stop.       | Fixed  |
| F9  | Note      | Re-check: the user guide's report-and-stop sentence omitted a wake that fails after starting.             | Fixed  |

Below the confidence threshold, not acted on: a late host-watch wake for the same event can count once toward a fresh unchanged-wake cap after a switched wait resumes into a new round, and an early Phase 3 without a push re-suspends with an older snapshot. The second gap already exists under the `background-wake` transport.
