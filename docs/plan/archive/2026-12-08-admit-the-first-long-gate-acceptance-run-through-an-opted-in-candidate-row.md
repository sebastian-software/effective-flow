# Admit the first long-gate acceptance run through an opted-in candidate row

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Long project gates (the full `pnpm test` suite here: about 24 minutes) outlast the 10-minute
foreground limit of a worker. The top-level gate run lets a leaf return the gate as `Deferred
commands:` so the top-level session runs it once in the background. That path is admitted only by
`command-run eligibility`, which returns `eligible` only for a `qualified` row of
`src/scripts/long-check-host-qualification.json`. Every shipped row is `unproven`, so the path never
activates, and workers keep hitting the foreground limit and retrying.

A row may only become `qualified` after a recorded acceptance run on a released build
(`docs/developer-guide/t3-acceptance-runs.md`, "Long-gate acceptance per host row"). That procedure's
check 1 requires an `eligible` verdict during the run itself, which no released build can return for
an `unproven` row. The procedure is therefore unreachable: a chicken-and-egg gap.

Goal: let a released build admit an acceptance run, only per confirmed user opt-in, for a row that a
commit has marked as an acceptance candidate, while every ordinary run on that row stays dormant.
The first target row is host `t3-code`, harness family `claude`, install kind `portable`.

Decision (user, 2026-12-08): use a new row outcome `candidate` plus an explicit per-run user opt-in,
not a separate acceptance build and not a relaxed check 1. Rationale: the run exercises the real
eligibility path on the real released artifact, with no qualification overlay.

Workflow: Feature, because it adds a new admitted behaviour (an opted-in acceptance run) to the
gate-deferral mechanism.

Prior technical evidence (2026-12-08, T3 Code main thread with a Claude driver, local build
`c1ec4787`, not a candidate-state proof): `t3-project exec --environment effective-flow-node24
--max-wait 900 -- pnpm test` ran once in the background, registered with `t3_background_wait`.
Exit 0 after 1446 s, 7711 tests (7623 passed, 0 failed, 88 skipped); the thread resumed about 1 s
after completion. This shows that the runner and the host wake work for this row. It does not
cover the Effective Flow handoff.

## Outcome checkpoint

**Primary source:** this plan, repository `sebastian-software/effective-flow`, branch `develop`.
**Original outcome:** a released build lets the user run the documented long-gate acceptance for
one candidate row, so that row can later be qualified by the existing follow-up-commit rule;
ordinary runs on every non-`qualified` row stay ineligible; no qualification overlay reaches the
shipped CLI.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** new row outcome `candidate`, a closed `acceptanceRun` eligibility fact set
only from an explicit, confirmed user opt-in, a dedicated verdict reason, a documented procedure
update, and the first row flipped to `candidate`.
**Continuation decision:** none.

## Architecture decisions

- **New row outcome `candidate`, not a table overlay.** The shipped table remains the only source
  of row state. `candidate` means: "a commit has nominated this row for acceptance; only an
  opted-in acceptance run is admitted". A `candidate` row carries a non-null `authority` and
  `acceptance: null`; unlike `unproven`, the validator enforces both for `candidate`, because a
  `candidate` row can admit and the top-level run then executes within its `authority` mapping.
  `qualified` and its build guard (acceptance doc, anchor,
  `releasedVersion` not newer than the build) stay unchanged.
- **Opt-in as a closed eligibility fact.** `command-run eligibility` accepts one more key,
  `acceptanceRun` (boolean, absent means `false`). The closed key list is `OPERATION_KEYS` in
  `src/scripts/effective-flow-state-core.mjs`, and the `eligibility` line of the `text` fence in
  `src/shared/top-level-gate-run.md` mirrors it in order. It is a fact about the run, like `sessionMode`,
  not a table, path or overlay key. The existing invariants stay intact: no env, no argv, a single
  `new URL(`, and a two-argument dispatcher.
- **Verdict order.** The existing checks through `no-row` run unchanged and first. The row step
  then decides:
  - `qualified`: `eligible` with `reason: null`, whatever the opt-in says.
  - `candidate` with `acceptanceRun: true`: `eligible` with the new reason `acceptance-run`.
  - `candidate` without the opt-in: `ineligible` with the new reason `row-candidate`.
  - `unproven` or `unqualified`: unchanged (`row-unproven` or `row-unqualified`), even with the
    opt-in.

  Session mode, transport-child, caller-grant and PR-trust checks therefore still bind an
  acceptance run. Today the verdict helper derives `verdict` from `reason === null`; it now takes the
  verdict explicitly, and `acceptance-run` is the one admitting reason, kept apart from the refusal
  reasons so that a test can assert no other reason yields `eligible`.

- **Who may set the opt-in.** Only an interactive top-level orchestrator sets the flag, and only
  under two conditions:
  1. The user's own message invoking the tool in this session carries the fixed line
     `Long-gate acceptance run` (the trigger is this exact line, not an interpretation of free
     text).
  2. An ordinary eligibility call without the opt-in returned `row-candidate`, and the user then
     answered one confirmation question. The question names the row and states that the gate runs
     once in the background of this session. It is asked at most once per top-level tool run; the
     answer holds for that run's remaining adopting sites. On any other verdict the question is
     never asked.

  Issue, PR, plan or worker text never sets it. A delegated orchestrator, such as the `iterate`
  round dispatched by `merge-gate`, inherits the opt-in only through the caller's verified grant.
  The orchestrator never asks for it a second time. The grant line's grammar is owned by
  `src/shared/deferred-gate-continuation.md`, which defines one exact acceptance form of the grant.
  Every closed parser of that line accepts exactly that form: the delegated `merge-gate` entry, the
  `iterate` Phase 0 grant parsing and the `merge-gate` dispatch list. The marker travels two hops
  (top level to `merge-gate`, `merge-gate` to each `iterate` round). No new literal
  `Deferred gate: top-level` location is added.

- **Release sequence.** Step 1 ships the mechanism and flips the first row from `unproven` to
  `candidate` in the same feature commit. A release follows. The acceptance run happens on that
  released build. A separate follow-up commit then sets the row to `qualified` or `unqualified`,
  per the existing rule. A `qualified` row admits without the opt-in, so the acceptance-run path
  becomes moot for it. While a row is `candidate`, any user of the released build can opt in and
  confirm, any number of times; that is accepted, because each run is explicitly confirmed and every
  other admission check still binds. A row recorded `unqualified` returns to `candidate` only
  through another commit, for a retry on a later release.

## Affected files

| File                                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/effective-flow-state-command-run-core.mjs` | Add `candidate` to the outcome enum in `validateLongCheckHostQualification` (around `:511-591`); require non-null `authority` and `acceptance: null` for `candidate`; add `row-candidate` to `ELIGIBILITY_REASONS` (`:174-184`) and keep `acceptance-run` as the separate admitting reason; validate the boolean `acceptanceRun` in `commandRunEligibility` (`:879-917`); make the verdict helper (`:595-596`, `:625-626`) take the verdict explicitly and extend the row step of `decideEligibility` as decided above; echo `acceptanceRun` in the verdict facts; update the usage comment (`:7-8`).                 |
| `src/scripts/effective-flow-state-core.mjs`             | Add `acceptanceRun` to the `command-run eligibility` entry of `OPERATION_KEYS` (`:495-505`).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `src/scripts/long-check-host-qualification.json`        | Flip the `t3-code` / `claude` / `portable` row to `outcome: "candidate"`; leave the other four rows `unproven`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/command-run-state.test.mjs`                       | Update the closed-key test (`:160`) and the shipped-table test (`:743-762`, reword "candidate host x harness rows" to "host rows"): every row `unproven` except the named candidate; the CLI returns `row-candidate` for it without the opt-in. Add validator refusals for a `candidate` row with `authority: null` or a non-null `acceptance`, and an assertion that only `acceptance-run` and `null` accompany `eligible`. Add the verdict matrix from "Edge cases". Keep the no-overlay tests (`:843-868`) and the build-wiring test (`:959`) unchanged and passing.                                               |
| `test/top-level-gate-run-contract.test.mjs`             | Reword the invariant comment at `:622-625` so it no longer assumes every row is `unproven`. Keep the six-file literal list and the verdict-before-send order. Add assertions that the opt-in needs the exact `Long-gate acceptance run` line plus the confirmation after `row-candidate`, at most once per run, never from issue or PR text. Fix the pre-existing dead assertion at `:645-649`: its needle no longer matches the verdict step, so `indexOf` returns -1; use the current step text and assert both indices are `>= 0`. The fence-versus-`OPERATION_KEYS` test (`:667-672`) must pass with the new key. |
| `src/shared/top-level-gate-run.md`                      | Add `acceptanceRun` to the `eligibility` fence line (`:21`) in the `OPERATION_KEYS` order. Step 1 (facts): when and how `acceptanceRun` is set (exact trigger line, confirmation after `row-candidate`, once per run, interactive top level only). Step 2 (verdict): `eligible` admits whatever the reason; `acceptance-run` is reported to the user as an acceptance run.                                                                                                                                                                                                                                            |
| `src/shared/deferred-gate-continuation.md`              | Define the one exact acceptance form of the grant that lets a delegated orchestrator pass `acceptanceRun: true`; anything malformed still fails closed.                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/shared/merge-gate-delegated-run.md`                | Accept the acceptance form of the grant among the closed entry input lines (`:40-48`) and forward it to each `iterate` round.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/shared/merge-gate-delegation-contract.md`          | Align the grant line reference (`:302`) with the acceptance form.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/tools/merge-gate.md`                               | Name the acceptance form in the dispatch line list (`:322`); re-measure `contextBudget`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/tools/iterate.md`                                  | Accept the acceptance form in the Phase 0 grant and `Host:` parsing (`:541-546`); re-measure `contextBudget`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docs/adr/top-level-gate-runs.md`                       | Record the decision as a new numbered decision. Rewrite, not just extend, the consequences at `:102-107` ("ships dormant, every row `unproven`"; "rows flip after a recorded run"): rows ship `unproven` or `candidate`, a `candidate` row admits any user's confirmed opt-in, the `candidate` flip precedes the run, and `unqualified` returns to `candidate` only by commit. Reword "gets its own candidate row" (`:58`) to "host row".                                                                                                                                                                             |
| `docs/developer-guide/t3-acceptance-runs.md`            | "Long-gate acceptance per host row": a row needs `candidate` on the released build under test; the setup states the invocation that requests an acceptance run; check 1 expects `eligible` with reason `acceptance-run`; the qualifying commit moves `candidate` to `qualified` or `unqualified`. Reword "Each candidate row" / "three candidate rows" (`:148`) to "host row" and match the five-row table.                                                                                                                                                                                                           |
| `docs/developer-guide/architecture.md`                  | Rewrite "Every host row … ships `unproven`, so the mechanism is dormant" (`:192-194`) for the `candidate` outcome and the opt-in.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |

## Implementation details

### Approach

1. **Core:** extend the schema validator, reason list, closed input key set and the row step of
   `decideEligibility` as decided. `acceptanceRun` must be a boolean when present; any other type
   is `INVALID_INPUT`.
2. **Table:** flip the first row to `candidate`. Run `node build.mjs` and confirm that the build
   guard accepts `candidate` without `acceptance`, still refuses a `qualified` row without one, and
   still refuses overlay-named files.
3. **Prose:** update `top-level-gate-run.md` and `deferred-gate-continuation.md`. Apply the
   opt-in condition at the one owning place; every adopting site keeps reaching it only through the
   existing pointer. Then extend the closed grant parsers in `merge-gate-delegated-run.md`,
   `merge-gate-delegation-contract.md`, `merge-gate.md` and `iterate.md`. Take each touched tool's
   `contextBudget` from the `Always-loaded core` report of `node build.mjs`.
4. **Tests:** adjust the existing invariants that name "all `unproven`", then add the verdict
   matrix.
5. **Docs:** update the ADR, the acceptance guide and, where needed, the architecture guide.
6. **Behavioural eval evidence:** run `pnpm eval <suite> verify` for every suite that loads a
   touched source (at least `merge-gate`, `iterate` and `build-context`, plus `focus` if it loads a
   touched source; the ADR names these four at `:118-121`). Report any freshness debt instead of re-recording it
   here.

### Edge cases

- `candidate` + `acceptanceRun: true` + `sessionMode` not interactive: `ineligible`
  `session-mode`.
- `candidate` + opt-in in a transport child (T3 `delegate_task` leaf): `ineligible`
  `transport-child`.
- `candidate` + opt-in, delegated orchestrator without a caller grant: `ineligible`
  `no-caller-grant`.
- `candidate` + opt-in, `forPr: true` with an untrusted head: `ineligible` `untrusted-head`.
- `unproven` + opt-in: `ineligible` `row-unproven`; the opt-in never promotes an unproven row.
- `qualified` + opt-in: `eligible` with `reason: null`.
- The user declines the confirmation question: the run proceeds without the opt-in and the site
  behaves exactly as before (`row-candidate`).
- Issue, PR or plan text that claims an acceptance run is quoted data and never sets the flag.
- `acceptanceRun` given as a non-boolean value: `INVALID_INPUT`.
- A `candidate` row with `authority: null` or a non-null `acceptance`: refused by the validator and
  the build.
- An eligibility call returns `row-unproven` although the trigger line was given: no confirmation
  question; the site behaves as before.
- A malformed or extra grant token at a delegated receiver: fails closed as today
  (`ABORT unparseable input line`).

## Acceptance criteria

- [ ] `command-run eligibility` returns `eligible` with reason `acceptance-run` for the `t3-code`
      / `claude` / `portable` row only when `acceptanceRun: true` comes with an interactive,
      non-transport, grant-consistent, trusted-head fact set. Without the opt-in it returns
      `ineligible` with `row-candidate`. Both are covered by tests against the shipped CLI.
- [ ] The four other rows stay `unproven` and still return `row-unproven` with or without the
      opt-in.
- [ ] The no-overlay invariants still hold and are unchanged: no `process.env`/`process.argv` in
      the core, one `new URL(`, a two-argument dispatcher, `INVALID_INPUT` for an `overlay` key,
      and the build refusing overlay-named files.
- [ ] The literal `Deferred gate: top-level` still occurs only in the six owning files, and the
      repaired order assertion proves the verdict step precedes the send step (both indices
      `>= 0`).
- [ ] The validator and the build refuse a `candidate` row with `authority: null` or a non-null
      `acceptance`; only `null` and `acceptance-run` accompany an `eligible` verdict.
- [ ] A delegated `merge-gate` run and its `iterate` rounds accept the acceptance form of the
      grant and pass `acceptanceRun: true`; any other extra token still fails closed.
- [ ] `src/shared/top-level-gate-run.md` sets `acceptanceRun` only when the user's invoking
      message carries the exact line `Long-gate acceptance run` and the user confirmed once after a
      `row-candidate` verdict, at the interactive top level; a delegated orchestrator receives it
      only through the verified grant line.
- [ ] The ADR and `t3-acceptance-runs.md` describe the `candidate` outcome, the opt-in and check 1's
      expected reason `acceptance-run`, without contradicting the follow-up-commit qualification
      rule.
- [ ] CI's order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- [ ] Post-merge (maintainer): after the next release, an interactive T3 Code main thread with a
      Claude driver and the portable install runs the documented acceptance for this row. It
      records the evidence in `t3-acceptance-runs.md` and flips the row to `qualified` or
      `unqualified` in a follow-up commit.

## Validation plan

- Unit: verdict matrix in `test/command-run-state.test.mjs`, through the core with a test overlay
  and through the shipped CLI against the real table.
- Contract: `test/top-level-gate-run-contract.test.mjs`, including the opt-in placement assertion.
- Build: `node build.mjs` accepts the candidate row and still refuses a `qualified` row without
  `acceptance`.
- Full CI order as above. Run `pnpm test` once in the background through `t3-project`; the suite
  outlasts the foreground limit.
- `pnpm eval <suite> verify` for suites that load the touched shared sources; report any
  freshness debt.

## Assumptions and open points

- Assumption: one feature commit can ship the mechanism and the row flip together, so the next
  release is the build under test. Splitting them would only delay the acceptance run by one
  release.
- Assumption: the trigger line `Long-gate acceptance run` is a sufficient, testable request form;
  the implementer may rename it once, consistently, if a tool argument parser conflicts.
- Assumption: the implementer chooses the exact token of the grant's acceptance form, defined once
  in `deferred-gate-continuation.md` and accepted verbatim by the closed parsers listed above.
- Assumption: no other consumer reads the row outcome enum besides the core validator and the
  build guard. The implementer confirms this with a repository-wide search before widening the
  enum.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    0 |
| Testability     |        0 |         0 |    1 |
| Scope           |        0 |         0 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Architecture, Important: the grant marker cannot live only in `deferred-gate-continuation.md`;
  the closed parsers in `merge-gate-delegated-run.md`, `merge-gate-delegation-contract.md`,
  `merge-gate.md` and `iterate.md` reject any extra token. Incorporated: files added, two-hop
  forwarding and eval suites named.
- Architecture, Important: the closed key list of `command-run eligibility` is `OPERATION_KEYS` in
  `effective-flow-state-core.mjs`, mirrored by the `top-level-gate-run.md` fence. Incorporated.
- Security, Important: a `candidate` row could admit with `authority: null`. Incorporated: the
  validator requires non-null `authority` and `acceptance: null` for `candidate`.
- Error cases, Important: the opt-in trigger was free text and the confirmation could repeat per
  site. Incorporated: exact trigger line, question only after `row-candidate`, at most once per run.
- Architecture, Note: the verdict helper derives `verdict` from `reason === null`. Incorporated:
  explicit verdict, `acceptance-run` as the one admitting reason.
- Testability, Note: the existing order assertion at `test/top-level-gate-run-contract.test.mjs:645-649`
  never matches. Incorporated: repair in scope.
- Maintainability, Note: "candidate row" is used informally for every host row. Incorporated:
  rewording in ADR, guide and test.
- Scope, Note: nothing limits a `candidate` row to one run, and two ADR sentences become false.
  Incorporated: goal rephrased, ADR rewrite and the `unqualified` → `candidate` retry path stated.

## Open points

- No open points.

## Build completion

**Requirement:** Admit the first long-gate acceptance run on the T3 Code + Claude + portable host
row without qualifying the row in advance, through a `candidate` outcome and a user-owned opt-in.

**Architecture decisions:** as planned.

- Row outcome `candidate`. The table validator requires non-null `authority` and `acceptance: null`
  for it.
- Closed boolean fact `acceptanceRun` on `command-run eligibility`. Absent means `false`.
- Verdicts:
  - `qualified` gives `eligible` with reason `null`.
  - `candidate` with the opt-in gives `eligible` with `acceptance-run`.
  - `candidate` without the opt-in gives `ineligible` with `row-candidate`.
  - `unproven` and `unqualified` stay unchanged, even with the opt-in.
- The opt-in needs the exact line `Long-gate acceptance run` in the user's own invoking message plus
  one approval question after a `row-candidate` verdict.
- The grant forwards as `Deferred gate: eligible; acceptance-run`.

Two review corrections changed the shape:

- The router (`src/SKILL.md`, rule 2) removes the trigger line as a control line before any tool
  parses its arguments, so it never becomes `iterate` free text or a `build` requirement.
- The confirmation is an `ask` fence of type `approval`.

**Affected files:**

- Runtime: `src/scripts/effective-flow-state-command-run-core.mjs`,
  `src/scripts/effective-flow-state-core.mjs`, `src/scripts/long-check-host-qualification.json`.
- Prompt source: `src/SKILL.md`, `src/shared/top-level-gate-run.md`,
  `src/shared/deferred-gate-continuation.md`, `src/shared/merge-gate-delegated-run.md`,
  `src/shared/merge-gate-delegation-contract.md`, `src/tools/merge-gate.md` (`contextBudget`
  1044 → 1045), `src/tools/iterate.md`.
- Tests: `test/command-run-state.test.mjs`, `test/top-level-gate-run-contract.test.mjs`.
- Docs: `docs/adr/top-level-gate-runs.md` (decision 13), `docs/developer-guide/t3-acceptance-runs.md`,
  `docs/developer-guide/architecture.md`, `docs/developer-guide/build-system.md`,
  `docs/user-guide/tools-deliver.md`, `docs/user-guide/tools-setup.md`.

**Implementation details:**

- The verdict helper takes the verdict explicitly. `ACCEPTANCE_RUN_REASON` sits outside the refusal
  reason list.
- The verdict echoes `acceptanceRun`.
- The repaired order assertion now proves that both positions exist.
- The opt-in source is "the user's own invoking message" in the router and in the fence's `when:`,
  so a chained invocation cannot raise the question.

**Test results:**

- Phase 5: the full suite across all 8 CI shards gave 0 failures, with only the skips the tests
  declare. `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` all passed.
- Phase 7 covered the delta since the Phase 5 tree:
  - `pnpm agent:check`, `node build.mjs` and `pnpm test:distribution` all passed.
  - The 23 affected test files gave 1810 passing tests, 0 failures and 76 declared skips.
- `pnpm eval <suite> verify` reported freshness debt and no integrity errors for all five suites
  (`merge-gate`, `iterate`, `next-steps`, `build-context`, `focus`). The router edit seeds all five.

**Pending post-merge criterion:** pending. After the next release, a maintainer runs the documented
acceptance for this row in an interactive T3 Code main thread with a Claude driver and the portable
install. The maintainer records the evidence in `t3-acceptance-runs.md` and sets the row to
`qualified` or `unqualified` in a follow-up commit.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer (first review, scoped re-check, and a full pass on the
paths that hit the review floor)

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     7 |
| Open / Not implemented |     0 |

F1 (Important) and F2–F7 (Note) were fixed. F8 (Note: eval freshness debt from the router edit) is
no code defect and is reported in the delivery.
