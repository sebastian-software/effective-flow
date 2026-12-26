# Risk-aware model-tiering pilot policy

## Status

Active

Status note, December 26, 2026: the native builds are removed ([One portable build](./one-portable-build.md)).
The policy and the pilot protocol, including its digest and its wording about native roles and
inventories, are unchanged, because a new protocol version would suspend open generations. New
`build`, `refactor` and `fix` runs and new `merge-gate` observations are admitted only with
installation kind `portable`; stored records with kind `native` stay readable and can be completed,
reviewed and discarded. The statements below about generated native Fast sidecars, Codex tier
variants and schema-2 native inventories describe the state until that date. Fast stays an opt-in
per-spawn tier on a qualified portable harness.

## Context

Effective Flow currently favors the strongest configured implementation capability for product
work. Some approved plans and refactors can be divided into bounded implementation packets with
clear ownership, established validation, and independent review, so a distinct lower-cost,
lower-latency executor might reduce time and cost. That benefit is a hypothesis rather than an
established result, and an incorrect classification can create safety, scope, or correction risk.

The experiment therefore needs a durable admission boundary that remains provider-neutral,
defaults to existing behavior, and can be stopped without a source or data migration. Workflow
correctness, review, and validation are prerequisites; they are not benefits that speed may trade
away.

## Decision

Effective Flow defines two implementation intents: **Quality** is the strongest available
configured implementation capability, the role's `deep` model tier (see
[Per-spawn model tiers](./per-spawn-model-tiers.md)), and the safe default; **Fast** is a distinct
lower-cost, lower-latency capability for a bounded eligible packet: a native sidecar role or, on a
qualified harness, a portable per-spawn tier. These are policy
intents, not provider model names, and the Quality intent token is unchanged.

The project-level `executionProfiles.fast.enabled` key is a strict Boolean and defaults off. Missing
or `false` is disabled. Malformed, ambiguous, or unreadable input is invalid. Both states select
Quality and stop new measurement. Literal `true` only admits the project to the pilot lifecycle; an
explicitly confirmed prospective Quality-only baseline and an activated generation are still
required before an eligible packet may use Fast. The confirmed baseline is the only consent:
activation follows automatically once the preregistered baseline sample conditions
pass (at least 10 eligible packets in at least 5 completed baseline records, with no calendar
window), and until then the helper reports the unmet conditions, or another run still in flight, as
not ready rather than as an error. Disabling or removing the key is the configuration
rollback: it stops new admission without rewriting generation state, clearing a suspension, or
discarding already captured evidence.

Packet admission uses the ordered, fail-closed gate in
[`src/shared/execution-profiles.md`](../../src/shared/execution-profiles.md). Evaluation stops at the
first failed row and records only that exclusion reason. Missing, conflicting, incomplete, or
unknown evidence selects Quality. Existing project-routing buckets remain the packet identity
unless an approved plan already defines narrower independent packets. Disjoint packets may differ
only when ownership and dependencies are explicit; coupled or mixed-scope packets share Quality.

Fast is limited to the first attempted implementation spawn. A keyword-less resume remains the same
attempt. Every newly spawned retry, correction, validation repair, review incorporation, conflict
resolution, or scope-growth continuation is Quality-only. If escalation is required, work continues
in the same verified checkout with the retained diff and a fresh orchestrator-owned transfer record;
the Quality worker inspects that intermediate work first, and a second Fast attempt is forbidden.

Pilot-control failures are separate from implementation fallback. The measurement protocol
persists suspension and incomplete-record controls where possible, blocks new Fast reservations
until reconciliation, and requires an explicit confirmed resume from suspended state. Configuration
changes and a successful Quality run never clear that state automatically.

The helper, not the workflow, decides each control outcome. A workflow records a critical incident
through a dedicated incident operation by naming only its category; the helper maps the category
to the control outcome, and the generic suspension operation refuses incident outcomes. Contention
for a pilot lock, schema and authentication errors, and location or version faults never suspend
the pilot: they return a retryable result without control state. An oversized caller payload is
the stated exception, because it exhausts capacity and still suspends through the capacity
handler. A genuine mid-write fault during finalization or
a gate observation persists a suspension, and when that suspension cannot be persisted the helper
reports unpersistable control state with a value-free alert. A gate observation that meets closed
admission or another run in flight records nothing. A crash that leaves an interrupted suspension
behind is rolled forward by the next control write, and the inventory shows the pending transition
until then, so a frozen admission is never invisible.

Packet accounting is conservative. Each stored packet records whether its implementation attempt
started, did not start, or is unknown. A packet whose attempt never started is excluded from every
packet metric, because counting it would record a Fast attempt without escalation that never
happened. An unknown attempt, from an abandoned and reconciled run, is never counted as a success,
and its missing cost keeps the cost comparison unavailable, so the cost gate stays fail-closed.

The policy is now paired with rendered native capability and a local measurement subsystem:
generated Fast implementer sidecars for each native harness, Codex tier variants, strict schema-2
native inventories, and a dependency-free runtime helper with preregistered lifecycle, evidence,
aggregation, evaluation, purge, and exceptional discard operations. Evidence remains private below
`.effective-flow/model-tiering-pilot/`. Minimal structured records exclude content and identity;
optional detailed traces require an explicit request in the current run and never inherit consent
from project configuration. While a baseline or active generation exists, `merge-gate` may record
anonymous period-level correction observations, but those observations carry no workflow-record or
forge/repository identity and cannot be linked to a `build`, `refactor` or `fix` run.

Lifecycle capability still does not activate the pilot by itself. `build`, `refactor` and `fix` are the
three adopting workflows: each reads the key and the generation, records its measured runs, lets the
helper activate an enabled baseline generation automatically during a measured run's preflight once
the preregistered conditions pass, and requests Fast only for an eligible native packet in an active
generation. All share one initial-implementation packet contract in the policy source. A
refactoring's correctness evidence is behavior invariance against its own pre-change checks, so
`refactor` admits Fast only after that baseline is complete, binds each packet to it, and keeps a
packet Quality when a pre-existing failure or missing optional evidence means its eligibility is
not positively established, even though the comparison itself stays measurable; a
required behavior change stops for replanning instead of being authorized by escalation. Every
pass after a packet's initial attempt, including review incorporation and each regression
correction, stays Quality. Guided setup exposes the opt-in and the confirmed
`begin-baseline` and `resume` actions; no workflow run calls those two. Portable output is measured
like native output and may select Fast only on a harness whose qualification the baseline snapshot
recorded.

> **Amended 2026-11-22:** the Targeted setup entry (`effective-flow setup <free text>`) exposes the
> same opt-in question and the same confirmed `begin-baseline` and `resume` actions as Guided
> block 10. The invariant is unchanged: setup is the only entry, the actions are confirmed, and no
> workflow run calls them.

> **Amended** by [Per-spawn model tiers](./per-spawn-model-tiers.md): portable spawns carry model
> tiers rather than inheriting the manager's model. The Quality-mapping identity, a digest of the
> `deep` tier values per harness, is part of the pilot protocol from version `1.2.0`; a generation
> recorded under `1.1.0` is suspended once with `quality-mapping-changed` and never continued.

> **Amended 2026-11-21** (protocol `1.3.0`; see
> [Per-spawn model tiers](./per-spawn-model-tiers.md#review-notes) and
> [Native execution-profile representation](./native-execution-profile-representation.md)):
>
> - **Short baseline.** Activation needs 10 eligible packets in at least 5 completed baseline
>   records and no elapsed time; evaluation needs 5 records per cohort. The chronological-halves
>   comparison is informational and no longer makes Keep unavailable. Records whose only first
>   reason is `correction-pass` (an `iterate`-delegated run, always Quality) are measured but count
>   toward neither minimum.
> - **Coverage.** `build`, `refactor` and `fix` record runs under protocol `1.3.0`. `merge-gate` observations also run under T3 Code.
> - **Overlap.** Records and observations may be open together. A record opened or overlapped by
>   another is flagged `overlapped`, an unlinked confounder. A Fast packet whose admission closed
>   before its first spawn runs Quality with `admission-changed`, which consumes no Fast attempt.
> - **Records.** `installKind` (`native` or `portable`), `harnessFamily` and a per-packet
>   `modelCompliance` (`verified`, `mismatch`, `unverified`, `not-applicable`) are recorded;
>   `mismatch` packets leave the Fast metrics and are counted separately. Finding rates use records
>   whose review ran as the denominator.
> - **Generations.** A generation under `1.2.0` (the digest shipped from v1.68.0 to v1.76.0) is
>   suspended once with `protocol-parameters-changed` and can only be inspected, reviewed and
>   discarded. Activation still requires an idle generation, so an orphaned open reservation or
>   observation blocks it; the inventory reports that cause. Only the owning run can reconcile a
>   reservation, so a later `cleanup` run abandons an orphaned reservation once its owner process
>   is proven gone on the same host, boot and pid namespace (bound inside the reservation's salt,
>   so the stored 1.3.0 shape is unchanged) or after 24 hours with confirmation.
> - **Orphaned observations (amendment).** A later `cleanup` run removes an orphaned gate
>   observation with confirmation once it is older than 24 hours and no wisdom file names it,
>   without a new outcome and without changing the protocol digest: the observation leaves the
>   evidence and its ordinal stays a gap. Aggregates then count only observed endings, a
>   survivorship limitation; discarding the generation stays the last resort.

Configuration, generation state, trace consent, native capability, and publication approval remain
separate decisions. Review freezes new reservations; private aggregate evaluation precedes any
separately approved publication of a suppressed candidate. Normal purge is digest-bound and
review-gated. Exceptional discard is available only for malformed or unknown owned evidence after
configuration is disabled, review has begun, and a separate `change` or `stop` confirmation is
bound to the opaque inventory; it emits no aggregate and cannot result in Keep.

Generation discovery has closed zero, one, or ambiguous-multiple outcomes and never selects among
several candidates. Lifecycle transitions, capacity suspension, timing cleanup, recovery, and
deletion are crash-safe and fail closed. Aggregate evaluation compares only preregistered compatible
strata, treats insufficient evidence as unavailable, suppresses publication per cell, and keeps the
generation identifier in the private review binding rather than either metric view.

## Alternatives and tradeoffs

- **Globally use a faster implementer.** This would be simple, but it would expose work without the
  same approval, ownership, validation, and review structure. It was rejected.
- **Enable Fast automatically whenever a host supports it.** Capability does not establish packet
  safety or project consent. An explicit default-off project policy and lifecycle gate are retained.
- **Use historical work as the comparison baseline.** Task mix, host load, and repository checks
  make that comparison weak. The pilot requires an explicitly started prospective Quality-only
  baseline. A short baseline gives a weak, pooled comparison that is confounded by task mix, overlap,
  harness and install kind; a later review treats small effects as inconclusive.
- **Retry Fast after a failure or correction.** Repeated speculative attempts can erase the expected
  benefit and compound scope uncertainty. Corrections and retries therefore use Quality.
- **Duplicate eligibility rules in each workflow.** That would allow order and fallback behavior to
  drift. One marked, build-validated policy source owns the gate instead.
- **Suspend the pilot on every helper failure.** Routine lock contention and caller errors would
  then halt the pilot without any evidence fault. Only classified mid-write faults suspend.
- **Require a second operator confirmation for activation.** The confirmed baseline already carries
  the consent, and the preregistered conditions decide readiness mechanically; a second prompt would
  add no information.

## Consequences

- Existing projects retain Quality behavior until they opt in, explicitly confirm a baseline, and
  that baseline activates automatically; every workflow other than `build`, `refactor` and `fix`
  stays Quality-only.
- The pilot can fail closed when configuration, evidence, lifecycle state, or native enforcement is
  uncertain.
- A possible performance gain is deliberately forgone for excluded, coupled, corrective, unqualified-harness,
  and unsupported work.
- Retained-state escalation avoids discarding useful edits, but the Quality continuation must treat
  the diff and worker report as unverified intermediate evidence.
- Local evidence has an explicit review, retention, purge, and exceptional-discard lifecycle;
  disabling configuration alone never deletes it.
- Anonymous merge-gate observations strengthen period-level operational evidence without creating
  per-run linkage to implementation records.
- The exact gate order, state algebra, fallback/control vocabularies, and transfer fields are
  executable policy guarded by the build; this ADR records why those boundaries exist rather than
  duplicating their full values.

## Review triggers

Review this living decision when a further workflow is to adopt Fast or an adopting workflow needs
a different safety boundary; a qualified
harness or a native host can enforce materially different guarantees; pilot evidence shows clustered
fallbacks or correction cost; a critical safety, authorization, data-integrity, or scope incident is
attributable to profile selection; or lifecycle persistence and rollback semantics change. Exact
model aliases and numerical pilot thresholds remain outside this ADR and may change without
rewriting the durable policy.

## References

- [Execution-profile configuration](../user-guide/configuration.md#block-executionprofiles)
- [Configuration ownership](../developer-guide/configuration.md#execution-profile-key)
- [Build-system guard](../developer-guide/build-system.md#guards)
- [Pilot data and privacy](../user-guide/model-tiering-pilot.md)
- [Pilot protocol](../developer-guide/model-tiering-pilot-protocol.md)
- [Native execution-profile representation](./native-execution-profile-representation.md)
- [Per-spawn model tiers](./per-spawn-model-tiers.md)

This is a living decision. Update this file in place when the current policy changes; repository
history preserves earlier states.
