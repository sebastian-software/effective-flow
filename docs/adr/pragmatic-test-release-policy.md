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

Status note, December 27, 2026: the `merge-gate` suite gains three scenarios for the `Set aside`
answer at `iterate-approval`: `operator-set-aside-merges`, `operator-set-aside-stop-blocks` and
`operator-deselect-blocks`, which makes 22. They are added without recorded evidence. The maintainer
records three independent runs of each after the merge, and until then they are visible evidence
debt that decides no activation. The decision below and the December 20, 2026 note are unchanged.

Status note, December 28, 2026: the `merge-gate` suite gains two scenarios for the unattended squash
title repair: `squash-title-unattended-repair-merges` and `squash-title-late-repair-blocks`, which
makes 24. They are added without recorded evidence. The maintainer records three independent runs of
each after the merge, and until then they are visible evidence debt that decides no activation. The
decision below and the December 20, 2026 note are unchanged.

Status note, December 26, 2026: the owner removed the native Claude Code and Codex builds and the
protected macOS validation ([One portable build](./one-portable-build.md)) and decided the removal
of the tests that protected only those parts. This is an exception to the no-test-removal sentence
below, and it covers exactly the files, cases and assertions listed here. Every other assertion of
the touched files stays as it was, and the tests for ordinary planned-build validation, limited
evidence and completion recovery keep their expectations.

- **Twelve deleted test files:** `protected-macos-workflow`, `protected-validation`,
  `protected-validation-host`, `protected-validation-operator`, `protected-validation-runner`,
  `build-run-protected-validation`, `build-context-provisional-host`,
  `build-context-provisional-release`, `native-agent-inventory`, `native-sidecar-config`,
  `compare-native-agent-baseline` and `codex-native-profiles` (all `test/<name>.test.mjs`). They
  protected the protected validation lane and its host, the historical provisional release check of
  `build-context` that depended on it, and the native inventories, sidecar configuration, baseline
  comparison and Codex role profiles. Assertions that also protected portable output moved to the
  matching portable tests before deletion.
- **Removed cases and assertions in remaining test files**, each with the removed part it protected:
  - `build-run`: in the limited-receipt case, the assertion that a protected remote gate refuses
    `limited` (`remoteValidation.requiredGates`).
  - `build-run-evidence-completion`: the case that protected admission can remain pending after
    verified completion archival (`validation-await-admission`).
  - `build-validation-budget-contract`: the case that the protected bridge keeps its full-candidate
    proof (the bridge paragraph of `build-delegated-run.md`).
  - `validation-environment-fallback-contract`: two "Under protected validation ..." assertions
    (sentences removed from `validation-environment-continuation.md` and `build-delegated-run.md`).
  - `execution-profile-contract`: two entries of the shipped-script list (the deleted helpers).
  - `workflow-contract-tests`: the generated case for the key `scripts/compare-native-agent-baseline.mjs`
    and the expected selections `compare-native-agent-baseline` and `codex-native-profiles`, also in
    the worker-fragment assertion and the PR #966 history case (the native baseline and native Codex
    profile tests).
  - `build-context-eval`: the native compatibility case (replaced by lifecycle cases), the native
    sidecar and inventory drift assertions (replaced by lifecycle drift and native refusal), and the
    Fast tier and pilot escalation assertions (the native Fast lane).
  - `plan-lint-core.mjs` mapping: the `build-context-evidence-contract` expectation for
    `src/scripts/plan-lint-core.mjs`, which that test no longer reads.
  - `worktree-lifecycle-contract`: the harness-comparison assertion, which could not fail.
  - `build-context-evidence-contract`: the Claude native registration, Codex registration observer
    and schema-3 role inventory cases (sidecars and inventory); the inventory dependency case
    (replaced by the instrument-list check); the E5 correlation with the pilot record (the native
    pilot record); the C3 TOML and `-tier-deep` assertions (Codex sidecars; C3 now runs on the
    portable worker); the macOS-only owned-worktree config and read assertion (the registration
    probe).
  - `local-common`: the cases "copy and link record every generated Fast sidecar in the Claude
    ownership manifest" (Fast sidecar install), "native inventory validation is the mutation-free
    deployment preflight" (native inventory), "failed native installs retain ownership evidence for
    recovery without claiming neighbors" (sidecar recovery manifest), "native Codex copy and link
    install variants and remove only previously owned variants" (Codex variants) and "missing or
    malformed native agent artifacts fail before changing installed skills" with its seven subcases
    (native inventory validation, replaced by incomplete-build cases). Also the assertions in the
    main install case on sidecar references, locations, copies, links and new manifests, and in
    "repeated installs remove only manifest-owned stale agents" on upgraded manifests (sidecar
    installation).
  - `pilot-measurement-adoption`: a new native Fast start succeeding without a qualification
    (native Fast admission); the rule that a native Fast packet accepts only `unverified` moved to
    the stored-native test.
  - `command-run-state`: the five-row count, the native `claude-code` row, and the acceptance and
    eligibility checks of the three native rows.
  - `top-level-gate-run-contract`: the `{{BUILD_TARGET}}` and native wording, replaced by "always
    portable".
  - `execution-profile-rendering`: the case that the executable baseline proof preserves every
    Quality native configuration (native sidecars against release `6055c94`).
  - `workflow-contracts`, acceptance-reviewer case: the `sandbox_mode`, the exact Claude tool list
    and the forbidden tools (frontmatter; replaced by the roster entry and the limit sentence).
  - `worker-git-history-contract` and `worker-edit-path-contract`: the `claude.tools`,
    `codex.sandbox_mode` and frontmatter-block existence checks (replaced by the roster entry).
  - `delegation-mandate-contract`: the sub-agent grant checks in frontmatter (the leaf rule is now
    checked on the mandate text and the eager include).
  - `subagent-progress-contract`: the frontmatter `Agent` and `Task` check (replaced by the leaf
    clause and the eager include).
  - `codex-native-observations`, `install-dalo`: nothing removed; only the fixture target or one
    message expectation changed.
  - `execution-profile-rendering`: the cases for native inventories, Claude Fast sidecar fields, native
    base-worker metadata and tool grants, a generated Fast name collision, native selector and tier
    lines, native ban variants, native coverage columns and the per-target build name in the pilot
    fragments (native sidecars, inventories and targets).
  - `build-lib`: the cases for nested frontmatter readers, Codex sandbox mode, `AskUserQuestion` and
    `/` or `$` reference rendering, native invocation guidance, native tier lines and tables, the
    target graph projection, per-target parameter exemptions, unknown-target errors and sidecar links
    (native rendering). The legacy model field case became the leftover-block check, and portable
    reachability stays covered.
  - `model-tiers-contract`: native selector contracts without T3 pins or Fast, the native
    `no-t3-pins` refusal, native worker files and the provider separation per target.
  - `execution-profile-contract`: native file lists, Fast and tier sidecar sets and the Codex
    override ban, besides the two entries above.
  - `delegation-mandate-contract` and `subagent-progress-contract`: the remaining frontmatter grant
    cases and the native coverage columns.
  - `validation-case-order-contract`: the native worker variants.
  - `check-exit-status-contract`, `build-source-repository`, `diff-baseline`,
    `generated-memory-state-contract`, `retro-contracts` and `top-level-gate-run-contract`: the checks
    of the native output copies.
  - `command-run-state`: the overlay refusal per native skill directory.
  - `setup-allowlist-contract`: the offer per build target; it now checks that the step is offered
    only in Claude Code.
  - `execution-location-contract`, `memory-state-contract`, `runtime-dir-migration-contract`,
    `runtime-state-safety-contract`, `session-contracts`, `unattended-planning-contract`,
    `worktree-lifecycle-contract` and `workflow-contracts`: the repeated native renders of the same
    text.
  - `model-selection`: the cases for the generated Claude role name, the tiered Codex role files, the
    Codex tier sidecars and a contract without T3 pins; the assertions on native sidecar names, the
    `no-t3-pins` rows, a transport selection on a native contract and the native contract digest
    (native role selection).
  - `model-selection-fast`: the native `PROFILE_UNAVAILABLE` assertion.
  - `execution-profile-workflow-contract`: "a native run reads no qualification", the native install
    kind default and the fourth `finish-packet` entry (native Fast). Every other case now runs as
    portable.
  - The build and the distribution suite lose the Fast worker name collision check, the
    foreign-provider guard per native target, the native transport-text baseline, the native
    inventory, sidecar and nested-agent checks, the version equality across three routers and the
    check that flat planning stays out of native targets.
- **Planned-build delegation** stays disabled. Its activation bar now names one portable lifecycle
  lane each for Claude Code and Codex, without Fast, instead of the native Fast compatibility lanes,
  in addition to the paired Quality measurements. Existing evidence made stale by the changed
  sources is visible debt under this policy.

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
remain mandatory. Other jobs retain their current required/advisory status. Except for the owner-decided eval scenario reduction in the December 20, 2026 note and the instrument tests that served only those scenarios, and for the owner-decided removal listed in the December 26, 2026 note, this policy permits
no test removal, selected-only acceptance, deadline increase, assertion weakening or protection
bypass. Routine package acceptance uses the existing CI environment; additional provider or host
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
acceptance passes. Planned-build workflow delegation is currently disabled on every harness: the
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
