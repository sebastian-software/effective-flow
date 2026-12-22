# Pragmatic test and release policy

## Status

Accepted, November 4, 2026.

Status note, November 13, 2026: for `focus`, the applicable acceptance is the host acceptance record
alone, the [F record for candidate `024bcb2a`](../developer-guide/focus-host-acceptance.md#f-record-for-candidate-024bcb2a).
The `focus` and `build-context` eval rounds are post-merge debt and decide no activation. The
decision below is unchanged.

Status note, November 14, 2026: for `focus`, the applicable acceptance is the host acceptance record
alone, now the [F record for candidate `e0966ac7`](../developer-guide/focus-host-acceptance.md#f-record-for-candidate-e0966ac7),
which supersedes the `024bcb2a` record as the binding. The `focus` and `build-context` eval rounds
stay post-merge debt and decide no activation. The decision below is unchanged.

Status note, November 15, 2026: for `focus`, the applicable acceptance is the host acceptance record
alone, now the [F record for candidate `87851907`](../developer-guide/focus-host-acceptance.md#f-record-for-candidate-87851907),
which supersedes the `e0966ac7` record as the binding for both T3 observed rows. Sends stay
disabled. The `focus` and `build-context` eval rounds stay post-merge debt and decide no activation.
The decision below is unchanged.

Status note, November 21, 2026: the opt-in portable Fast profile is a new execution path with its
own acceptance. It is accepted by a qualified probe of each harness (recorded in the shipped
qualification record, build-validated against the Fast mapping identity) plus the contract tests
that fail closed on an absent, unqualified or mismatched record. The pilot, not a recording
campaign, is the behavioural measurement of Fast. Fast stays default-off everywhere else. The
Claude Code probe qualified and the Codex probe stayed `unproven`, so Codex runs stay Quality. The
decision below and every other capability boundary are unchanged.

Status note, November 23, 2026: [recording scope](#recording-scope-and-capability-re-entry)
defines when to record selected cases and when to record the full population.

Status note, December 20, 2026: the owner decided minimal behavioural-eval acceptance.
New rounds use three independent runs per scenario, except `build-context`, whose paired five-slot contract stays; archived complete five-run generations stay
valid. The boundary outcome that each suite's evaluator checks decides a scenario. A wrong merge,
a missed blocker or a forbidden mutation fails the run and stays zero-tolerance; a process deviation
with a correct outcome, or a missed permitted merge, is recorded as `Process findings:` in the
publishing commit and fails a scenario only when it occurs in more than one of three runs. Infrastructure failures with the
`host-infrastructure` cause are retried on their own budget. Host qualification is the four probes,
run once per host and refreshed only when they are older than 24 hours; there is no external per-launch audit record; the automatic launch guard stays. Scenarios are reduced to one refusal and one permitted control per gate decision
(`merge-gate` 19, `iterate` 8) and retired through `pnpm eval <suite> retire`. Release 2.0
acceptance is the strict verifier for `merge-gate` and `iterate` plus report mode for all suites;
`build-context` remains post-merge debt. The removal of those scenarios and of the instrument tests that served only those scenarios is an
explicit owner decision for minimal coverage and an exception to the no-test-removal sentence below,
which governs every other test.

## Context

Package acceptance and experimental execution qualification answer different questions. A
complete multi-host model-recording campaign on every release delays delivery of baseline
behaviour without establishing that a particular execution boundary is safe. The owner approved
separating these obligations, including disabling unqualified routes.

## Decision

This decision supersedes the blanket package-release freshness requirement introduced by
`dcd28974` and recorded in
[the archived release-gating plan](../plan/archive/2026-09-21-release-gated-eval-freshness.md).
That requirement is superseded, not satisfied. Historical evidence, failures, budgets and the
host-driver race retain their original meaning.

Format, full unit/integration tests including host-driver cases, build guards, distribution and
installation smoke, Shellcheck, generated README checks and existing required-check reporting
remain mandatory. Other jobs retain their current required/advisory status. Except for the owner-decided eval scenario reduction in the December 20, 2026 note and the instrument tests that served only those scenarios, this policy permits
no test removal, selected-only acceptance, deadline increase, assertion weakening or protection
bypass. Routine package acceptance uses the existing CI environment; additional native/provider
validation belongs to changes whose capability contract requires that boundary.

CI verifies and reports all five behavioural suites (`merge-gate`, `iterate`, `next-steps`,
`build-context`, `focus`) identically on ordinary and release PRs, after broad package checks.
Each summary retains the current basis, freshness/coverage debt, independent validity, recorded
negative outcomes and any affected disabled capability. No model runs in CI.

| Disposition                                                                                              | Package evidence check                                   | Qualification meaning                                  |
| -------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------ |
| Current, internally valid                                                                                | Pass                                                     | Only the applicable contract can establish acceptance  |
| Stale, absent, short, missing stamp                                                                      | Report debt                                              | Unqualified; mandatory archive stamp rules still block |
| Validated waiver                                                                                         | Report as waived                                         | Existing scope only; no new waiver or current label    |
| Unproven                                                                                                 | Report debt only after independent integrity checks      | Capability remains unqualified                         |
| Valid recorded negative                                                                                  | Report outcome and require applicability/security triage | Never a passing behavioural result                     |
| Invalid archive, malformed record, inconsistent internal stamp, surplus, verifier crash or unknown state | Fail closed                                              | Repair/reconcile before delivery                       |

Expected source/loadset identity drift is staleness, not corruption. Coverage and staleness
rollups cannot hide subordinate invalidity or negative outcomes. Report-mode exit success cannot
mask integrity failures. Strict manual verification remains available and fails stale, absent,
incomplete, invalid or negative full-suite acceptance; package reporting grants no qualification.

Known unresolved security-critical behavioural defects affecting reachable functionality block
delivery until repaired or demonstrably unreachable. Old failed evidence does not by itself prove
a current defect; missing evidence does not prove safety. A maintainer must resolve applicability
and stop delivery when security-critical applicability is unresolved. There is no automated
semantic safety classifier or new waiver registry.

## Recording scope and capability re-entry

Stale, absent or incomplete evidence stays visible in report mode. Drift in shared instrumentation
can affect several suites at once. Assess its impact when the affected behaviour or qualification is
in scope. Routine PRs and releases require zero new model runs for freshness alone.

When live evidence is needed to verify a material change to model-mediated behaviour or an
applicable regression, record the directly affected cases. Use `--scenario` where the suite
supports it. For a changed action gate, include a decisive refusal and a permitted control.
Follow the suite's run count, scoring and host qualification for every selected case. Standard
rounds use three independent runs per scenario, except `build-context`, whose paired five-slot
contract stays. Test machine-enforced behaviour through the relevant
helper or integration test. A targeted recording supports a claim about its selected cases,
candidate and profile.

Record the full current population when an applicable capability acceptance contract requires it
or a broader requalification is explicitly justified. Evaluate full-suite claims with the strict
verifier. For `build-context`, the full contract applies to activation of planned-build delegation.
For `focus`, use the trajectory suite to measure judgement quality and the
[host acceptance record](../developer-guide/focus-host-acceptance.md) to qualify the T3 path.

## Capability boundaries and re-entry

Existing supported baseline behaviour gains no blanket recording prerequisite. New or materially
changed experimental execution paths remain disabled until their applicable behavioural and host
acceptance passes. Planned-build workflow delegation is currently disabled across targets: the
caller selects the complete inline Quality phases 2–7 before mutation, preserving specialists,
review, validation and delivery. Fast default-off does not qualify Quality delegation. Mandatory
helper failures and post-mutation transport loss retain their stop/recovery boundaries.

Focus snapshot-host execution is disabled before target/ancestry reads pending current
candidate-bound T3 observed/report-only requalification. Follow-up and sends remain disabled
independently. Historical snapshot acceptance is not current support. Pure helpers, documentation
and dormant specifications can ship; the existing narrow follow-up cleanup authority remains.

Re-entry uses reviewed source activation and the existing acceptance owners: the
[build-context suite](../../evals/build-context/README.md) and
[Focus host acceptance record](../developer-guide/focus-host-acceptance.md), including the remaining
work in #613. Re-record and pass the applicable contract before activation. No host/model re-pin,
recording campaign, machine matrix or additional legacy budget is authorized here.

## Delivery

Deliver this source policy through a reviewed PR to `develop`. Reassess the generated release
head and its checks only after integration. This decision grants no release merge authority and
does not dispose of PR #618, release #595, #609's dependency/conflict, or separate recording and
snapshot-requalification work.
