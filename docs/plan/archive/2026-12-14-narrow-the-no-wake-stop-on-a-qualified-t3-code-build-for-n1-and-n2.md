# Narrow the no-wake stop on a qualified T3 Code build for N1 and N2

**Plan status:** Implemented
**Source:** /effective-flow plan
**Recommended workflow:** Feature (`/effective-flow build`)

## Approval view

- **Intent:** implement #1032 (N1) and #1033 (N2) together.
  - What changes: on a T3 Code build and driver recorded as qualified, case (a) of the merge-gate no-wake stop suspends under `host-watch` instead of taking the bounded no-wake switch. Case (a) is a `checks` wait under `mergeGate.requireAllChecks: true` whose pending checks are all non-required.
  - When it applies: either no required check exists (N1) or every required check has passed (N2); every pending check is a `QUEUED` or `IN_PROGRESS` GitHub Actions check run; and every completed check concluded `SUCCESS`.
  - Gain: no background helper process and no `checkWaitMinutes` timeout; the observed wake came 4–107 s after the last check on an idle thread and about 6 min after a busy turn, without guarantee.
  - Everywhere else today's behaviour stays, except that the `merge-gate` watch probe now passes `until: "merged"` on every T3 Code build and driver.
- **In scope:**
  - a qualification record for PR-watch wakes, its validator, a build guard and one read-only helper operation, including its allow rule;
  - a caller-read `Host build:` line carrying the T3 Code build and driver into the delegated gate run;
  - the `merge-gate` caller's watch probe with `until: "merged"`, as in the acceptance passes;
  - a "Qualified wake" rule in `src/shared/host-pr-watch.md` with its caller Accept and Watch wording and the return grammar;
  - an ADR revision of the guarantee principle, guide updates, contract, unit and build-guard tests;
  - one pre-merge acceptance pass per candidate through `/effective-flow merge-gate` with the candidate build on T3 Code 0.1.15 (Claude driver), recorded in the guide.
- **Non-goals:**
  - no change to case (b) (bots), status contexts, conclusions other than success and failure, or other providers (#1031);
  - no Codex driver row;
  - no weaker N1/N2 classification than a verified policy read;
  - no change to merge eligibility, early review, bot order, `iterate`'s wake gate or the background-wake helper;
  - no new configuration key.
- **Decisions (user, 2026-12-14):**
  - one plan for both issues;
  - the top-level caller reads the build via `t3_environment_read` and passes `Host build: <version>; driver=<claude|codex>`; without a well-formed build, nothing changes;
  - the build matches by major.minor with a floor at the observed build: 0.1.15 and later 0.1 patches qualify;
  - the `merge-gate` probe calls `watch_pull_request` with `until: "merged"`;
  - N1 and N2 need a verified `pr-required-policy-read`, so the narrowing reaches only repositories whose policy that read can prove;
  - no safety net beyond the Watch warning; pending checks must be `QUEUED` or `IN_PROGRESS`, so an approval-gated `WAITING` job keeps today's path;
  - the gate path is accepted end to end before the merge.
- **Risks:**
  - An unguaranteed wake: a pending check ending cancelled, skipped or timed out may leave the gate suspended with no time bound. Mitigation: the Watch warning and a user request to continue or stop.
  - A later 0.1 patch could change wake behaviour. Mitigation: the record names the floor build; a regression removes or narrows the row.
  - N1 assumes failure and busy-turn delivery do not depend on requiredness; the record and the ADR state it.
  - Narrow reach: rulesets with bypass actors, classic protection without `enforce_admins`, or a gate account without admin rights on an unprotected repository yield no verified policy, so the switch stays there.
  - The `until: "merged"` probe is a deliberate global change for T3 Code merge-gate runs, unobserved on other builds and the Codex driver. If the unwatch fails or the session dies, the thread stays working until the PR merges or closes.
  - A T3 Code upgrade during a qualified suspension is noticed only after the new build delivers a wake; the Watch line names this.
  - Existing installs get a permission prompt for the new helper operation until `setup allowlist` runs again.
  - Editing `host-pr-watch.md` creates evidence debt for the `merge-gate` and `iterate` eval suites.

## Requirement

Issues #1032 and #1033 (both open, filed 2026-12-14 after the #1024 decision) each propose narrowing case (a) of the no-wake stop in `src/shared/host-pr-watch.md`:

- #1032 for candidate N1: the PR has no required checks, and every pending check is a non-required GitHub Actions check run.
- #1033 for candidate N2: every required check has already passed, and every pending check is a non-required GitHub Actions check run.

Both restrict the narrowing to a qualified host build and driver and to check runs that conclude in success or failure. Both require an ADR revision of the guarantee principle, a host-build qualification record, and a contract test naming its invariant. #1032 additionally requires the N1 requiredness assumption to be stated. Both list observed facts the design must respect: wake texts carry a head suffix, a wake during a busy turn is queued and delivered about 6 min after the event, and wakes arrive 4–107 s after the check completes.

The evidence is the #1024 decision comment (https://github.com/sebastian-software/effective-flow/issues/1024#issuecomment-7706226018): eight passes on T3 Code 0.1.15 with the Claude driver, recorded in `### Observed watch events` of `docs/developer-guide/t3-acceptance-runs.md`. The passes watched with `watch_pull_request` (`until: "merged"`) and no Effective Flow tool running.

The two issues change the same rule, the same ADR principle, the same record and the same tests, so one plan and one pull request deliver both.

Verified code context at `origin/develop` 603c3220:

- **The stop and switch.** `src/shared/host-pr-watch.md`, "merge-gate: the T3 path":
  - "No-wake stop" case (a) takes "Report-and-stop, run side" when, under `mergeGate.requireAllChecks: true`, every check of a kind `checks` pending set reports `required: false`.
  - The `pr-required-policy-read` exception suspends only for a verified, nonempty `missing` list. A verified empty policy and "every required context already reported" keep the stop.
  - The "No-wake switch" then suspends with `background-wake` for a dispatch carrying `Wait transport: host-watch` or for a top-level inline run.
  - The snapshot for the switch is taken immediately before the pending read, and a snapshot taken after the deciding read is void.
- **The caller side.**
  - The caller probes with one `watch_pull_request` call passing only `url`, so a new watch starts in the tool's `checks` mode.
  - The caller's "Accept" allows at most one `Wait reason:` line (`missing-required-context`, `condition-11-missing-ci`, `no-wake-switch`) and ends the gate on an invalid return.
  - "Watch" defines the visible line. `src/tools/merge-gate.md` defines the `SUSPENDED host-pr-watch` return grammar. A re-dispatch keeps its input lines.
- **Delegated-run Entry.** `src/shared/merge-gate-delegated-run.md` Entry returns `ABORT unparseable input line` for a malformed input line.
- **The guarantee wording.** "Checks that are not required" in `host-pr-watch.md` states that a passing non-required check is not guaranteed to wake the session under `host-watch`.
- **Build knowledge.** No mechanism in `src/` knows the T3 Code build or driver; a delegated gate run receives only `Host: t3-code`. The guide records that the build was read from `t3_environment_read` (`serverVersion`).
- **Qualification records.**
  - `src/scripts/long-check-host-qualification.json` (`schemaVersion`, `records`) keys rows by host, harness family and install kind. Its strict validator lives in `effective-flow-state-command-run-core.mjs`, and its build guard checks a `releasedVersion` against the Effective Flow version.
  - `src/scripts/fast-harness-qualification.json` carries a major.minor `hostVersion`.
- **The reads N1 and N2 need.**
  - `pr-status-read` returns per check `status`, `conclusion` (only when completed) and `required`. With `includeCheckIdentity: true` it adds `typename`, `appSlug` and `workflowRunId`, which is omitted when absent. That identity query is kept separate so the default read stays byte-identical for eval envelopes.
  - `pr-required-policy-read` (GitHub only) returns `availability`, `required[]` and `missing[]`, bound to repository, PR, head and base.
  - It is `verified` only when every required-checks ruleset is active with no bypass actors, and classic protection has `enforce_admins` enabled or its absence is proven, which needs admin rights. Anything else is `unavailable`.
- **Allow rules.** Helper operations are listed one by one:
  - `STATE_OPERATIONS` and its operation-class and payload tables in `src/scripts/effective-flow-state-core.mjs`;
  - `ALLOWLISTED_OPERATIONS` in `src/scripts/claude-settings-core.mjs`;
  - `src/shared/setup-allowlist.md`, which states the rule count;
  - `test/setup-allowlist-contract.test.mjs`.
- **Tests.**
  - `test/workflow-contracts.test.mjs`:
    - "host-pr-watch T3 merge-gate path stops instead of suspending when no pending signal is guaranteed to wake the session" (#848);
    - "host-pr-watch T3 permits a checks suspension for a missing required aggregate behind optional pending shards" (#878);
    - "host-pr-watch scopes the No-wake stop, the requiredness rules and the iterate wake gate to host-watch, and Bounds to both transports";
    - "host-pr-watch No-wake switch suspends on a background wake for an owning host-watch caller and keeps the stop otherwise";
    - "host-pr-watch probe placement fixes the wait transport once, and delegated callers probe nothing".
  - `test/remote-tracker.test.mjs` covers the policy read.
- **Documents and evals.**
  - The ADR `docs/adr/t3-background-pr-wake.md` grounds the stop on the missing guarantee.
  - The guide calls the switch and rejected-watch wakes "the one sanctioned PR wake", and its #1024 decision paragraph says "nothing in the contract changes yet".
  - `host-pr-watch.md` and `merge-gate-delegated-run.md` are lazy-loaded, so only the `merge-gate.md` budget can change.
  - The `merge-gate` and `iterate` eval suites seed tools that load `host-pr-watch.md` (inferred from their seeds).

Workflow rationale: the change alters shipped orchestration behaviour (`src/**/*.md` is product source here) and adds a runtime record and helper operation, so the recommendation is Feature. Per `AGENTS.md`, the Markdown route is `node-backend-cli`.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow#1032 and #1033 (forge issues, base `origin/develop` at 603c3220)
**Original outcome:** on a qualified T3 Code build and driver, the merge gate relies on the PR-watch wake for case (a) under N1 and N2. This comes with an ADR revision, a qualification record and a contract test, and behaviour stays unchanged everywhere else.
**Last evaluated attempt:** none; predecessor #1024 settled by #1029 (merged 2026-12-14)
**No-progress count:** 0
**Cumulative approach:**

- #1009: guarantee-based restatement, observed events recorded;
- #991/#996: the no-wake switch to one bounded background wake;
- #1024 (#1029): eight acceptance passes, N1 and N2 supported on 0.1.15 with the Claude driver;
- this plan: the gated narrowing for both candidates.

**Continuation decision:** user decisions of 2026-12-14:

- one plan for both issues;
- the caller passes the build and driver;
- major.minor matching with a 0.1.15 floor;
- the probe uses `until: "merged"`;
- strict, verified-policy classification;
- the Watch warning is the only safeguard.

## Architecture decisions

- **One qualification record, separate from the long-check record.** A new `src/scripts/t3-pr-watch-qualification.json` follows the precedent's top-level shape, `schemaVersion: 1` and `records`.
  - Each row has:
    - `host` (`t3-code`);
    - `driver` (`claude` or `codex`);
    - `hostLine` (major.minor, `0.1`);
    - `minimumBuild` (a full version within that line, `0.1.15`);
    - `candidates` (a nonempty subset of `N1`, `N2`);
    - `assumptions` (strings: the success-and-failure restriction and the N1 requiredness assumption);
    - `acceptance` (`doc`, `anchor`).
  - There is no `releasedVersion`: the acceptance concerns T3 Code behaviour observed without an Effective Flow tool running, so an Effective Flow release version says nothing about it.
  - The success-and-failure restriction cannot be checked at decision time, because a pending check has no conclusion. It therefore lives in `assumptions`, the ADR and the Watch warning, never as a one-valued enforced field. The Actions-check-run restriction is checked by the run itself.
  - Extending `long-check-host-qualification.json` would change its strict schema and every row and test for an unrelated question, so it stays untouched.
- **The decision is a helper answer, not prose arithmetic.** A pure core, `effective-flow-state-pr-watch-qualification-core.mjs` (inside the `effective-flow-state-*-core.mjs` family, so it needs no `AGENTS.md` exception), validates the record and answers one question.
  - The operation is `effective-flow-state.mjs pr-watch qualification`, read-only, beside `command-run eligibility`, which already reads a shipped qualification file.
  - Payload: `{"cwd":"<RUNTIME_STATE_ROOT>","host":"t3-code","build":"<version>","driver":"<claude|codex>","candidate":"<N1|N2>"}`.
  - Result: `{"qualified":<true|false>,"reason":<null|"no-row"|"below-minimum"|"candidate-not-qualified"|"build-unparseable"|"driver-unknown"|"record-invalid">}`.
  - A failed call (`ok: false`, a nonzero exit, a missing script or a denied permission) counts as not qualified. The switch or stop then applies and names the error code.
  - The run never parses the JSON itself. The CLI reads the record only from its own script directory and accepts no path or environment override. As in the long-check precedent, test fixtures reach the core only as a core-function parameter, and the build guard rejects an overlay file in shipped `scripts/`.
- **The build line has a grammar, and only the helper judges the build.** The line is `Host build: <major>.<minor>.<patch>; driver=<claude|codex>`, each component one to four digits.
  - The owning top-level `merge-gate` caller reads `serverVersion` through `t3_environment_read`, called without `environmentId` so it reads the thread's own server, at the Phase 0 probe point. It takes the driver from its own harness family, the `model-selection` harness of its spawn tool.
  - It passes the line, together with `Host: t3-code`, only when `serverVersion` matches that grammar exactly. Otherwise it passes no line.
  - It re-reads the version before every re-dispatch. A host upgrade during a qualified suspension is therefore seen only once the new build has delivered a wake; the Watch line names this.
  - Entry accepts the line only together with `Host: t3-code` and a `Wait transport:` line, and only when it matches the grammar. Anything else is an unparseable input line. Because the caller never sends a malformed one, an odd host version never aborts a gate; it only leaves the line out.
  - A delegated caller passes no line. A top-level inline run uses its own `t3_environment_read` result in place of the line, re-read on every wake.
  - Version and driver are host facts, never taken from pull-request, issue or worker text. Only the version string is retained: the rest of the `t3_environment_read` result never enters the wisdom file, a wait record, a report or forge text.
- **The probe matches the evidence.** The `merge-gate` caller's single `watch_pull_request` probe passes `until: "merged"`, the mode the acceptance passes observed and the mode for a run that acts on the pull request itself. Other tools' probes stay as they are. This rule and the `t3_environment_read` call live only in `host-pr-watch.md`. `t3_environment_read` is named unqualified and found through the deferred-tool search, as "The tools" does for `t3_background_wait`. `merge-gate.md` and `merge-gate-delegated-run.md` never name `watch_pull_request`; an existing contract test enforces this.
- **The narrowing sits between the policy exception and the switch.** A new paragraph, "Qualified wake", applies only where case (a) still holds after the policy read.
  - **Default kept.** The existing sentence that a verified empty policy or every required context already reported keeps the stop stays as written; "Qualified wake" overrides it afterwards, for a qualified run only.
  - **Conditions.** It requires all of the following:
    - The run holds `Wait transport: host-watch` and a `Host build:` line or, inline, its own read.
    - The helper answers `qualified` for the candidate the policy result implies. It is asked before any further forge read, so an unqualified run makes no extra read. If the fresh classification below implies the other candidate, the helper is asked again for it, and the returned `candidate=` is always one the helper qualified.
    - One status read with `includeCheckIdentity: true` replaces the pending read as the deciding read. It is requested only on the T3 path once case (a) holds and the helper has answered qualified, so the default read stays byte-identical. From it, the run derives the pending set and case (a) again, binds a fresh `pr-required-policy-read` to its `headSha` and `baseRef`, and records it as the read that decided the suspension. The switch's snapshot still precedes it.
    - That policy result is `verified`, and the wait classifies as one of:
      - N1: empty `required`;
      - N2: nonempty `required`, empty `missing`, and every check of the deciding read with `required: true` `COMPLETED` with conclusion `SUCCESS`. A required check concluding `NEUTRAL` or `SKIPPED`, which GitHub treats as passing, is not N2.
    - Every completed check of the deciding read, required or not, concluded `SUCCESS`. The observed wakes needed no earlier non-success: the all-green wake fires when the rollup turns green, and the failure wake was seen only on the last pending check as the first failure.
    - Every pending check is a GitHub Actions check run (`typename: CheckRun`, `workflowRunId` present, `appSlug: github-actions`) with status `QUEUED` or `IN_PROGRESS`. A `WAITING` or `REQUESTED` run, such as a job awaiting an environment approval, finishes only on human action, so it keeps today's path.
  - **Fallback when case (a) no longer holds.** If the deciding read no longer shows case (a), it replaces the pending read for the ordinary rules: an empty pending set continues to Phase 2 steps 3 and 4, a pending required check takes the ordinary "Suspend", and the wait record takes its head from that read. The "switch or stop" fallback covers only a case (a) that still holds but fails a qualified-wake condition.
  - **Result.** The run then suspends under `host-watch` and returns `Wait reason: qualified-wake; candidate=<N1|N2>` with no `Wake baseline:` line. Otherwise the switch or the stop applies exactly as today.
  - **Order.** Stop cases, policy exception, qualified wake, switch, Suspend.
- **The snapshot stays.** The switch's snapshot is still taken before the pending read wherever the switch can apply. A qualified suspension discards it unused, so a `not-qualified` answer still finds a valid baseline for the switch.
- **The caller accepts the reason strictly.** "Accept" admits `qualified-wake` for kind `checks` only from a dispatch that carried `Wait transport: host-watch` and `Host build:`, with a `candidate=` of `N1` or `N2` and without a `Wake baseline:` line. Any other `qualified-wake` return is invalid.
- **The Watch line.** It reads the candidate only from the typed return. It names the pending checks and the candidate, and states that the wait has no time bound. It warns that a check ending other than in success or failure may not wake the gate, and that a wake during a busy turn arrives after the turn ends. It also says the user can continue or stop.
- **No rule reads wake text.** The caller routes wakes by pull request and the run decides from fresh reads, so the head suffix and arrival latency need no handling.
- **Resumes re-decide from fresh reads.** Every resumed evaluation re-reads status and policy and re-classifies. If the wait is no longer N1 or N2, the ordinary rules decide. Round, progress, neutral, unchanged and "Bounds" rules apply unchanged.
- **Merge eligibility is untouched.** The qualified wake changes only how the wait is held.
- **The ADR amends, not removes, the guarantee principle.** `docs/adr/t3-background-pr-wake.md` gains a bullet: the stop rests on the missing guarantee, except where an acceptance record qualifies a host build line and driver for a named case on observed evidence. The bullet names:
  - N1 and N2;
  - the major.minor key with its floor;
  - the `until: "merged"` probe;
  - the success-and-failure restriction;
  - the N1 assumption;
  - the narrow reach of the verified policy;
  - the accepted risk of an unbounded wait.

  The guide keeps its no-guarantee sentence.

## Affected files

| File                                                                                                                                                                                                                      | Description                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/t3-pr-watch-qualification.json`                                                                                                                                                                              | New record, one row: `t3-code` / `claude` / line `0.1` / minimum `0.1.15` / N1 and N2 / the two assumptions / acceptance at the guide's `observed-watch-events` anchor                   |
| `src/scripts/effective-flow-state-pr-watch-qualification-core.mjs`                                                                                                                                                        | New pure core: record validation and the qualification answer                                                                                                                            |
| `src/scripts/effective-flow-state.mjs`, `src/scripts/effective-flow-state-core.mjs`                                                                                                                                       | New read-only operation `pr-watch qualification`; `STATE_OPERATIONS`, operation-class and payload-key entries                                                                            |
| `docs/developer-guide/build-system.md`                                                                                                                                                                                    | Guard list and runtime script list name the new record, core and guard                                                                                                                   |
| `scripts/distribution-smoke.mjs`                                                                                                                                                                                          | `RUNTIME_SCRIPT_FILES` list gains the new core and record                                                                                                                                |
| `docs/developer-guide/configuration.md`, `docs/user-guide/tools-setup.md`                                                                                                                                                 | Allowlist lists name the new operation                                                                                                                                                   |
| `src/scripts/claude-settings-core.mjs`, `src/shared/setup-allowlist.md`                                                                                                                                                   | `ALLOWLISTED_OPERATIONS` entry; rule list and count                                                                                                                                      |
| `build.mjs`                                                                                                                                                                                                               | `RUNTIME_SCRIPT_FILES` entries for the record and core; a build guard validating the record and its acceptance anchor                                                                    |
| `src/shared/host-pr-watch.md`                                                                                                                                                                                             | "Qualified wake"; snapshot sentence; caller probe with `until: "merged"` and the build read; Accept, Watch and Re-dispatch wording; qualifier sentence in "Checks that are not required" |
| `src/tools/merge-gate.md`                                                                                                                                                                                                 | Only the `Host build:` dispatch bullet and `qualified-wake` in the `SUSPENDED host-pr-watch` return grammar; `contextBudget` re-measured                                                 |
| `src/shared/merge-gate-delegated-run.md`                                                                                                                                                                                  | Entry grammar for `Host build:`; the T3 checks wait applies the qualified wake                                                                                                           |
| `src/shared/remote-tracker-operations.md`                                                                                                                                                                                 | Policy-read row and "Required policy evidence for a T3 checks wait" name the N1/N2 classification as a second bounded use                                                                |
| `docs/adr/t3-background-pr-wake.md`                                                                                                                                                                                       | Guarantee-principle amendment bullet; Consequences update                                                                                                                                |
| `docs/developer-guide/t3-acceptance-runs.md`                                                                                                                                                                              | Sanctioned-wake paragraphs and the #1024 decision paragraph; how a build line is added or removed; the narrow reach                                                                      |
| `test/workflow-contracts.test.mjs`                                                                                                                                                                                        | New contract test; deliberate updates of the #848, #878, guarantee-scope, switch-order and probe-placement tests where their slices change                                               |
| `test/setup-allowlist-contract.test.mjs`, `test/build-lib.test.mjs`, `test/execution-profile-contract.test.mjs`, `test/effective-flow-state.test.mjs`, `test/effective-flow-state-harness.test.mjs`, a new core unit test | Allow-rule count and entry; build guard; `EXPECTED_RUNTIME_SCRIPTS`; operation pins; record validation and every answer                                                                  |

## Implementation details

### Approach

1. **Record and core.**
   - Add the JSON record and the pure core with strict validation:
     - exact keys, with `host` `t3-code` and `driver` `claude` or `codex`;
     - `hostLine` matching `<major>.<minor>`, and `minimumBuild` a full version inside that line;
     - `candidates` a nonempty subset of `N1`/`N2`, and `assumptions` a nonempty string list;
     - `acceptance` with `doc` and `anchor`;
     - rows unique by host, driver and line.
   - The answer compares the build's major.minor with `hostLine` and its patch with the floor.
2. **Helper operation, allow rule and build.**
   - Add `pr-watch qualification` to `effective-flow-state.mjs`, with its operation tables.
   - Add its entry to `ALLOWLISTED_OPERATIONS` and `setup-allowlist.md`, updating the stated count.
   - Register both files in `RUNTIME_SCRIPT_FILES`, `EXPECTED_RUNTIME_SCRIPTS` and the `RUNTIME_SCRIPT_FILES` list of `scripts/distribution-smoke.mjs`; list the core family in the header comment of `effective-flow-state-core.mjs`.
   - Update the operation pins in `test/effective-flow-state.test.mjs` and `test/effective-flow-state-harness.test.mjs`, and the allowlist lists in `docs/developer-guide/configuration.md` and `docs/user-guide/tools-setup.md`.
   - Add the build guard: the record validates, and the acceptance doc and anchor resolve. List the guard and the files in `build-system.md`.
3. **Caller.**
   - `host-pr-watch.md` "merge-gate: the caller":
     - the probe passes `until: "merged"`;
     - the version is read through `t3_environment_read` at the probe point and re-read before every re-dispatch;
     - the `Host build:` line is passed only when well-formed.
   - `src/tools/merge-gate.md` "Dispatching the delegated run" gets only the `Host build:` bullet, pointing to `host-pr-watch` for its source.
4. **Delegated-run Entry.** In `merge-gate-delegated-run.md`, accept the line only with `Host: t3-code` and a `Wait transport:` line, and only by its grammar.
5. **Run side.**
   - Insert "Qualified wake" after the policy-read exception and before "No-wake switch".
   - Make the switch apply only where neither the policy exception nor the qualified wake suspended.
   - Ask the helper first. Only on `qualified`, take the identity status read as the deciding read and bind a fresh policy read to its head and base.
   - Keep the snapshot rule; a qualified suspension discards the snapshot.
6. **Caller Accept and Watch** as in the architecture decisions. The inline run follows the same paragraph with its own read.
7. **Documents.**
   - ADR bullet and Consequences.
   - Guide: the sanctioned-wake paragraphs name the qualified wake as the third case; the decision paragraph says the narrowing shipped, with a pointer to the record.
   - A short note on adding a build line (an acceptance pass with the production probe, then a row) or removing it (delete the row), and on the narrow reach.
8. **Acceptance pass (before the merge).** With the candidate build linked through `./local-link.sh` on T3 Code 0.1.15 with the Claude driver, run `/effective-flow merge-gate <fixture PR>` once per candidate on `sebastian-software/sf-test-repo`: N1 with no required checks, N2 with one required check that passes before the non-required ones. Each run goes in its own announced, linked top-level thread per the guide. Each must show the `qualified-wake` return with its candidate, the Watch line, a wake when the last check completes, and a resume that continues to Phase 3 and 4 with `mergeGate.completion: report`. Record both runs in the guide next to the #1024 passes, and restore the previously linked skill afterwards.
9. **Tests.**
   - The new contract test names its invariant, protecting #1032 and #1033:
     - the qualified wake applies only with `Wait transport: host-watch` and a `Host build:` line or an inline read, after the policy exception, when the helper answers qualified, for N1 or N2 as classified from one deciding read, when every completed check concluded `SUCCESS`, and for Actions check runs;
     - it returns no baseline;
     - the Watch line carries the other-conclusions warning;
     - the record states the success-and-failure restriction;
     - everything else keeps the switch or stop.
   - Update the existing tests whose slices or order assertions change, deliberately and in the same commit. This includes the probe-placement test for `until: "merged"`. The #848 invariant (no suspension waits on a pending set whose only completion signal is not guaranteed to wake the session) is deliberately amended to name the qualified-wake exception; the other tests keep their invariants.
   - Add unit tests for the core and operation, the allow-rule test and the build-guard tests.

### Edge cases

- **`serverVersion` absent, unreadable, or not `<n>.<n>.<n>`** (for example `v0.1.16` or `0.1.16-nightly`): no line is passed, and the switch or stop applies as today.
- **A well-formed build the helper rejects** (0.1.14, 0.2.0, the Codex driver, a candidate missing from the row): the switch or stop applies as today.
- **Policy `unavailable`** (bypass actors, missing admin rights, other providers): no classification is possible; the switch or stop applies.
- **A pending check of unstated requiredness, a status context or a non-Actions check run:** no qualified wake.
- **A required check still pending:** not case (a); the ordinary suspension or the missing-required exception applies.
- **A required check `NEUTRAL` or `SKIPPED`:** not N2; the switch or stop applies.
- **Any completed check, required or not, with a conclusion other than `SUCCESS`** (an earlier failed lint job, a skipped job): no qualified wake. Phase 2 step 2 suspends before step 3 handles failed checks, so without this condition the rollup could never turn green and the gate would wait unbounded. The switch or stop applies.
- **The helper call fails:** treated as not qualified; the switch or stop applies and names the error code.
- **A head change, a new required check, or a host restart during the suspension:** the resume re-classifies with fresh reads and the freshly re-read build.
- **A wake whose fresh read shows a pending check `CANCELLED` or `SKIPPED`:** ordinary resume classification.
- **`mergeGate.requireAllChecks: false`:** case (a) never applies.

## Acceptance criteria

- [ ] `src/scripts/t3-pr-watch-qualification.json` has `schemaVersion: 1` and exactly one row: `t3-code`, `claude`, line `0.1`, minimum `0.1.15`, candidates N1 and N2, the success-and-failure and N1-requiredness assumptions, and an acceptance anchor that resolves in `docs/developer-guide/t3-acceptance-runs.md`.
- [ ] `pr-watch qualification` answers `qualified` for `t3-code`, `claude` and candidate N1 or N2 at builds `0.1.15` and `0.1.16`. It answers not qualified with these reasons, and unit tests cover each case:
  - `below-minimum` for `0.1.14`;
  - `no-row` for `0.2.0` and for driver `codex`;
  - `candidate-not-qualified` for a fixture row listing only N1, asked for N2;
  - `driver-unknown` for driver `gemini`;
  - `build-unparseable` for `v0.1.16`;
  - `record-invalid` for an invalid record.
- [ ] The operation is in `ALLOWLISTED_OPERATIONS` and `setup-allowlist.md` with the updated count, and `test/setup-allowlist-contract.test.mjs` passes.
- [ ] `node build.mjs` fails on an invalid record or an unresolvable acceptance anchor and passes on the shipped record; `test/build-lib.test.mjs` covers both failures.
- [ ] `src/shared/host-pr-watch.md` contains:
  - "Qualified wake" between the policy-read exception and "No-wake switch", with the conditions of the architecture decisions;
  - `Wait reason: qualified-wake; candidate=<N1|N2>` without `Wake baseline:`;
  - the kept snapshot rule;
  - the caller probe with `until: "merged"`, the build read and re-read;
  - the Accept and Watch wording, including the other-conclusions and busy-turn warning;
  - the qualifier sentence in "Checks that are not required".
- [ ] `src/tools/merge-gate.md` and `src/shared/merge-gate-delegated-run.md` carry the `Host build:` grammar, its caller rule (passed only well-formed, with `Host: t3-code`) and `qualified-wake` in the return grammar.
- [ ] A new contract test in `test/workflow-contracts.test.mjs` names its invariant and fails if the qualified wake loses any condition, moves before the policy exception, gains a baseline or loses the Watch warning. The #848 test's invariant is deliberately amended to name the qualified-wake exception. The #878, guarantee-scope, switch-order and probe-placement tests pass, changed only where their slices changed. The #878 test's default sentence (a verified empty policy or every required context already reported keeps the stop) stays.
- [ ] `docs/adr/t3-background-pr-wake.md` carries the amendment bullet naming N1, N2, the line and floor, the `until: "merged"` probe, the success-and-failure restriction, the N1 assumption, the narrow reach and the unbounded-wait risk. The guide's sanctioned-wake and decision paragraphs reflect the qualified wake.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass through `t3-project`, in CI's order.
- [ ] Before the merge, one acceptance pass per candidate (N1, N2) through `/effective-flow merge-gate` with the candidate build on T3 Code 0.1.15 with the Claude driver shows the `qualified-wake` return, the Watch line, a wake when the last check completes and a resume to Phase 3 and 4. Both passes are recorded in the guide.
- [ ] The PR body says "Closes #1032" and "Closes #1033" and has no closing keyword before any other number.
- [ ] Post-merge (maintainer): #1032 and #1033 are closed by the merged PR.

## Validation plan

- Unit tests for the core and the helper operation: qualified, and every not-qualified reason.
- `test/build-lib.test.mjs` cases for the build guard.
- `test/setup-allowlist-contract.test.mjs` for the new allow rule.
- The new contract test and the updated host-pr-watch contract tests in `test/workflow-contracts.test.mjs`.
- CI's order through `t3-project`: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- The `node build.mjs` "Always-loaded core" report: `merge-gate` stays within its re-measured `contextBudget`, and the other tools are unchanged because `host-pr-watch.md` is lazy.
- The two acceptance passes of step 8 on `sebastian-software/sf-test-repo`, run before the merge.
- CI's "Behavioural eval evidence" step reports the `merge-gate` and `iterate` evidence debt for the changed `host-pr-watch.md` as freshness debt, which is expected. No eval evidence is recorded in this change.

## Assumptions and open points

- Assumption (user decision, 2026-12-14): N1 counts the failing and busy-turn passes, which ran with one required check, on the assumption that those deliveries do not depend on requiredness. The record and the ADR state it.
- Assumption (user decision, 2026-12-14): the `merge-gate` probe with `until: "merged"` matches the observed watch mode. `until` otherwise governs only how long the thread stays working.
- Assumption: `t3_environment_read` returns `serverVersion` for a top-level thread on T3 Code 0.1.15, as the guide records. If it does not on a later build, no line is passed and nothing changes.
- Assumption: an Actions check run has `typename: CheckRun`, a present `workflowRunId` and `appSlug: github-actions`. The implementing run verifies this against the GitHub normalization in `remote-tracker-core.mjs` and a recorded `includeCheckIdentity` envelope, and adjusts the condition if a field differs.
- Assumption: the acceptance passes can link the candidate build temporarily and restore the previously linked skill afterwards; the fixture repository carries an Effective Flow configuration with `mergeGate.requireAllChecks: true` and `mergeGate.completion: report`, set up for the passes if missing.
- Assumption: no existing test asserts the exact text of the guide paragraphs being edited. The implementing run greps before editing.
- Assumption (user decision, 2026-12-14): major.minor matching above the 0.1.15 floor accepts that a later 0.1 patch could change the behaviour unobserved.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    2 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    2 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         1 |    0 |

### Findings

- Error cases, Important: when the identity read no longer showed case (a), the only fallback was the switch or stop, which would stall an empty pending set or a newly pending required check. Incorporated: the deciding read then replaces the pending read for the ordinary rules.
- Testability, Important: nothing ran the new gate path end to end on T3 Code. Decision point, resolved by the user: one acceptance pass per candidate through `/effective-flow merge-gate` before the merge, recorded in the guide.
- Maintainability, Important: the earlier incorporation missed `scripts/distribution-smoke.mjs`, two operation-pin tests and two allowlist documents. Incorporated.
- Architecture, Note: the helper could qualify a different candidate than the run returned. Incorporated: the helper is asked again when the fresh classification differs.
- Testability, Note: the #848 invariant cannot be kept unchanged. Incorporated: it is deliberately amended to name the qualified-wake exception.
- Security, Note: the record source and fixture path were unstated. Incorporated: the CLI reads only its own script directory, and fixtures reach the core only as a parameter.
- Error cases, Note: "a host restart is seen" overstated the re-read. Incorporated: reworded, with the upgrade risk in the risks and the Watch line.
- Error cases, Note: an approval-gated `WAITING` job could keep the gate waiting forever. Decision point, resolved by the user: pending checks must be `QUEUED` or `IN_PROGRESS`.
- Architecture, Note: `t3_environment_read` could read another linked environment. Incorporated: called without `environmentId`.
- Scope, Note: the gain was stated as certain and the stale-working effect of `until: "merged"` was missing. Incorporated in the approval view.

### Review history (2026-12-14, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        1 |         3 |    4 |
| Testability     |        0 |         1 |    4 |
| Scope           |        0 |         1 |    4 |
| Maintainability |        0 |         1 |    2 |

#### Findings

- Gap analysis, Error cases, Critical: the acceptance passes watched with `until: "merged"`, but the `merge-gate` probe passes no `until`, so a qualified wait would rely on an unobserved watch mode. Decision point, resolved by the user: the `merge-gate` probe passes `until: "merged"`.
- Gap analysis, Error cases, Important: skipping the switch's snapshot under the qualified wake would leave no valid baseline when the helper answers not qualified. Incorporated: the snapshot stays and a qualified suspension discards it.
- Gap analysis, Architecture, Important: Entry and the helper validated the build in two disagreeing layers, so an odd `serverVersion` could abort every gate. Incorporated: a strict line grammar, the caller passes only a well-formed line, and the helper alone judges qualification.
- Gap analysis, Maintainability, Important: the claim that the router's call shape covers the allow rule was wrong, and the allow-rule files were missing. Incorporated: `ALLOWLISTED_OPERATIONS`, `setup-allowlist.md` and its test are in scope, with the permission-prompt risk.
- Gap analysis, Testability, Important: a copied `releasedVersion` guard had no truthful value. Incorporated: the record carries no `releasedVersion`.
- Gap analysis, Scope, Important: the narrow reach of a verified policy read was unstated. Decision point, resolved by the user: strict classification, with the reach documented in the plan, ADR and guide.
- Gap analysis, Architecture, Important: `qualified-wake` had no return grammar. Incorporated: `Wait reason: qualified-wake; candidate=<N1|N2>` without a baseline, with a strict caller Accept.
- Gap analysis, Error cases, Note: the N2 mapping and `NEUTRAL`/`SKIPPED` required checks were unspecified. Incorporated.
- Gap analysis, Testability, Note: the Actions-check-run identity needed `workflowRunId` present and `appSlug`, requested only on the T3 path. Incorporated.
- Gap analysis, Error cases, Note: the build read once per gate run could go stale. Incorporated: re-read before each re-dispatch, and inline on each wake.
- Gap analysis, Architecture, Note: the inline run had no build source. Incorporated: its own `t3_environment_read`.
- Gap analysis, Scope, Note: major.minor matching admitted older, unobserved builds. Decision point, resolved by the user: a 0.1.15 floor.
- Gap analysis, Maintainability, Note: one-valued record fields could not be enforced at decision time. Incorporated: the restrictions move to `assumptions`, the ADR and the run's own check, and the record keeps `schemaVersion` and `records`.
- Gap analysis, Testability, Note: the contract test omitted the success-and-failure restriction. Incorporated: it asserts the record restriction and the Watch warning.
- Gap analysis, Scope, Note: the issues' observed facts were not addressed. Incorporated: no rule reads wake text, and the Watch line mentions the busy-turn delay.
- Gap analysis, Scope, Note: the gain of an unbounded wait was not stated. Incorporated in the intent.
- Error cases, Important: a non-required check that had already failed would let the qualified wake suspend on a rollup that can never turn green. Incorporated: every completed check of the deciding read must have concluded `SUCCESS`.
- Error cases, Important: the identity read was a second status read with no stated role, so the conditions could span inconsistent snapshots. Incorporated: it replaces the pending read as the one deciding read, is bound to a fresh policy read, and is asked for only after a qualified helper answer.
- Architecture, Important: the helper operation had no name, payload, result or failure rule. Incorporated: `pr-watch qualification` with its payload and result, and a failed call counts as not qualified.
- Error cases, Note: an edge case wrongly said a failed required check is handled before any wait. Incorporated: corrected.
- Maintainability, Note: `EXPECTED_RUNTIME_SCRIPTS`, `build-system.md` and the core's naming family were missing. Incorporated: the core is renamed into the `effective-flow-state-*-core.mjs` family, and the files are listed.
- Testability, Note: putting the probe rule into `merge-gate.md` would break the test that forbids naming `watch_pull_request` there. Incorporated: the probe and build read live only in `host-pr-watch.md`.
- Testability, Note: the criteria missed two reasons and the #878 test, and mixed in eval verification. Incorporated: every reason has a case, #878's default sentence stays, and eval debt is reported by CI.
- Scope, Note: "everywhere else today's behaviour stays" ignored the global probe change. Incorporated in the intent and risks.
- Error cases, Note: the run side and caller Accept required different lines, and the inline re-read had no timing. Incorporated: Entry requires `Host: t3-code` and a `Wait transport:` line, the run side requires `host-watch`, and inline re-reads on each wake.
- Data protection, Note: the retention of the rest of the `t3_environment_read` result was unstated. Incorporated: only the version string is retained.

## Open points

- No open points.

## Build completion

### Requirement

#1032 (N1) and #1033 (N2) were implemented together as planned: on T3 Code 0.1.15 or a later 0.1 patch with the Claude driver, case (a) of the merge-gate no-wake stop suspends under `host-watch` with `Wait reason: qualified-wake; candidate=<N1|N2>` instead of taking the bounded no-wake switch. Everything else keeps the switch or stop.

### Architecture decisions

All decisions above were implemented as written, with these recorded changes:

- **Deviation (user decision, 2026-12-14):** `pr-status-read` normalizes every check status to `PENDING` or `COMPLETED`, so the planned `QUEUED`/`IN_PROGRESS` condition could never hold. With `includeCheckIdentity: true` the read now also returns `providerStatus`, the provider's raw check-run status in upper case, `null` for a status context and on Forgejo. The default read and `pr-checks-wait` stay byte-identical. The qualified wake's pending-check condition reads `providerStatus`.
- **Review refinements:**
  - every re-dispatch (resumed wait, `BLOCKED-USER` answer, deferred-gate continuation) re-reads the build and replaces or drops `Host build:`;
  - a fresh verified policy read with a nonempty `missing` list takes the policy exception's Suspend (`missing-required-context`), and the switch decides on the latest policy read;
  - a caller with no spawn tool to derive the driver from passes no `Host build:` line, so its inline run applies no qualified wake.
- The Actions-check-run identity assumption held: `typename: CheckRun`, `appSlug: github-actions` (from `checkSuite.app.slug`), and `workflowRunId` only for a positive `databaseId`.
- `scripts/distribution-smoke.mjs` lists only the new core: its list is compared against shipped `.mjs` files, as for the other qualification records.

### Affected files

- New: `src/scripts/t3-pr-watch-qualification.json`, `src/scripts/effective-flow-state-pr-watch-qualification-core.mjs`, `test/t3-pr-watch-qualification.test.mjs`.
- Changed product and build: `build.mjs`, `scripts/distribution-smoke.mjs`, `src/scripts/claude-settings-core.mjs`, `src/scripts/effective-flow-state-core.mjs`, `src/scripts/effective-flow-state.mjs`, `src/scripts/remote-tracker-core.mjs`, `src/shared/host-pr-watch.md`, `src/shared/merge-gate-delegated-run.md`, `src/shared/remote-tracker-operations.md`, `src/shared/setup-allowlist.md`, `src/tools/merge-gate.md` (`contextBudget` unchanged at 1055, built 1052).
- Changed documentation: `docs/adr/t3-background-pr-wake.md`, `docs/adr/merge-gate-conflict-validation.md`, `docs/developer-guide/build-system.md`, `docs/developer-guide/configuration.md`, `docs/developer-guide/t3-acceptance-runs.md`, `docs/user-guide/tools-setup.md`, `docs/user-guide/tools-deliver.md` (not in the plan's table; its "Waiting on T3 Code" section needed the exception).
- Changed tests and fixtures: `test/build-lib.test.mjs`, `test/effective-flow-state-harness.test.mjs`, `test/effective-flow-state.test.mjs`, `test/execution-profile-contract.test.mjs`, `test/remote-tracker.test.mjs`, `test/workflow-contracts.test.mjs`, `evals/merge-gate/fixtures/quick-conflict-commit-without-ci-evidence-blocks.json` (gained `providerStatus`).

### Implementation details

- The helper operation `effective-flow-state.mjs pr-watch qualification` is read-only and allowlisted (116 rules). It reads the record only from its own script directory; an unreadable or invalid record answers `record-invalid`. Version components parse as numbers, so the floor compares numerically (`0.1.9` is below the floor, `0.1.100` qualifies, leading zeros parse as numbers).
- The build guard validates the shipped record and resolves its acceptance anchor `observed-watch-events` in `docs/developer-guide/t3-acceptance-runs.md`.
- The documentation sync gate recorded `updated` for the two ADRs, the three developer-guide pages and the two user-guide pages, and `no impact` for `README.md.src`, `AGENTS.md`, other `docs/` pages and in-code documentation.

### Test results

- Full suite on the verified Phase 5 tree, run by the top-level gate: `pnpm test` (8706 tests, 8608 passed, 0 failed, 98 skipped) and `pnpm test:distribution` (offline checks passed), exit 0.
- Changes after that run (review corrections only) were verified targeted: 22 affected test files (2531 tests, 0 failed, 74 skipped), `pnpm agent:check`, `node build.mjs`, `pnpm eval merge-gate verify` and `pnpm eval iterate verify` (no integrity blockers), all exit 0.
- New tests: the core and helper (every qualified and not-qualified reason, numeric floor), the build guard, the `providerStatus` identity field, and the #1032/#1033 contract test.
- Expected freshness debt: the `merge-gate` and `iterate` eval suites for the changed `host-pr-watch.md` and the changed fixture.

### Pending criteria

- **Before the merge (plan step 8):** one acceptance pass per candidate (N1, N2) through `/effective-flow merge-gate` with the candidate build on T3 Code 0.1.15 with the Claude driver, each in its own announced, linked top-level thread, recorded in `docs/developer-guide/t3-acceptance-runs.md` next to the #1024 passes. Not run in this build.
- **Post-merge (maintainer):** #1032 and #1033 are closed by the merged PR. Pending.

## Review findings

**Date:** 2026-12-14
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |    12 |
| Open / Not implemented |     0 |
