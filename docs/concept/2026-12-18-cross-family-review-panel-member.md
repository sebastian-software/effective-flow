# Cross-family review panel member

**Concept status:** Elaborated
**Source:** /effective-flow concept

## Approval view

- **Outcome.** On T3 Code, a user who runs `review` from a Claude session can add one read-only
  reviewer on Codex with a flag. Its findings pass the same filters as every other reviewer's.
- **Evidence first.** A measurement comes before any product change. It uses merged pull requests
  that a later fix or revert repaired, and asks whether the reviewer flags the defect that was
  later fixed. A cross-family reviewer is compared with a second same-family reviewer. The
  threshold is fixed before the first run.
- **Three outcomes.** Go, no-go, or "a second same-family reviewer does as well", which needs no
  second provider. The Effective Flow maintainer decides.
- **First version.** One site (`review`), one member, one direction (Claude orchestrator, Codex
  member), a per-invocation flag and no project key. Without an eligible Codex instance the review
  runs as today and says so in one line.
- **Completion stays finding-based.** `review` runs once; the member adds findings and never a
  score threshold or a loop.
- **Decisions taken.** The member is additive and never replaces a reviewer, an implementer or a
  tier. It is read-only and a leaf, and it must not write to the forge. It runs on the model and
  effort Codex uses for `deep`. The orchestrator selects it. A scoped exception in the transport
  ADR authorizes it; lifting the rejection in general is a separate question (#1064).
- **Data.** Project code goes to the second provider. A provider set up in T3 Code counts as
  agreed; the flag on each run is the only switch. No project-level ban exists. Untracked and
  secret files are excluded from the member's read boundary.
- **Decisions open, none blocking.** Whether the member is a delegated task or a thread, how its
  read-only boundary is enforced or checked, which build targets carry it, and how a review split
  across many directories uses one member. A host probe and the exception settle them.
- **Not in the first version.** Unattended delivery and the pull request loop. The loop's reviews
  run in a delegated orchestrator, where the transport is not allowed today. Autopilot's reviews
  run in its own session, so that site is within reach later; it is left out to keep one site.
- **Risks.** Token cost on a second subscription. A read-only boundary that is prose only. Client
  code reaching a second provider, with secret-file exclusion enforcement still open. Evidence
  that binds one host version.
- **Expected checks.** The measurement table against its pre-set threshold. A host probe record.
  An acceptance run that records the member's start, executed model and read-only behaviour.
  Contract tests showing unchanged `review` output without the flag.
- **Scope.** No score gate, no consensus loop, no implementation work on another provider, no
  second direction, no second member.

## Problem and motivation

Every reviewer Effective Flow starts runs on the provider of the orchestrator that started it. A
Claude orchestrator reviews with Claude models, a Codex orchestrator with Codex models. The
reviewers differ from the implementer in role and context, but they share its model family.

A field report on a multi-model review workflow (a "council" of reviewers from several families,
described by the maintainer of T3 Code) makes one claim worth testing: models of one family are
distilled from the same base and review alike, while a model of another family finds different
defects. Its clearest example is a test cleanup in which one family found deletions that removed
earlier bug guards. Its numbers are scores the models gave the change before and after review
rounds. They do not compare a second family with a second reviewer of the same family, so the
claim is a hypothesis here, not a result.

The same report names two failure modes of its workflow: very high token use, and loops that never
converge, with one pull request growing from about 1,000 to over 20,000 lines. Effective Flow
already bounds rounds and scope in its pull request loop (see "Verified context"). It does not
bound token use, and it has no reviewer from a second family.

The report also credits part of the benefit to reviewers that run code and put questions to the
parent agent. The member proposed here is read-only and gives that part up deliberately.

T3 Code makes the experiment cheap. It runs Claude Code and Codex side by side, and one harness can
start a task on the other.

### Verified context

Effective Flow (this repository, `origin/develop` at release 2.0.1, checked on 2026-12-22):

- The merge gate bounds a whole run with `mergeGate.maxRounds` (default 10); the counter is never
  reset (`src/shared/merge-gate-delegated-run.md`).
- A valid finding outside the pull request's scope is deferred, not implemented in the pull request
  (`valid_out_of_scope` in `src/tools/iterate.md`).
- Reviewers are separate read-only workers; routed review sites take their model from the role's
  tier (`src/shared/model-tiers.md`, sites such as `review/quality-review`).
- The merge gate produces no review findings of its own and hands the notes of configured automatic
  reviewers to `iterate`. Its caller runs only Phase 0; every later phase and every `iterate` round
  runs in a delegated run (`src/tools/merge-gate.md`).
- Autopilot runs the implementing workflow inline in its own session, and `build` follows its
  phases inline because its delegated run is not activated (`src/tools/autopilot.md`,
  `src/tools/build.md`). The reviews of an autopilot run therefore belong to a top-level
  orchestrator when autopilot itself runs top-level. The runs `apply` starts per issue are
  delegated (`src/shared/model-tiers.md`, `apply-issues/issue-delegation`).
- The structure gate is active since 2.0. It stops `review` in a checkout without the current
  structure version, which every commit before 2.0 is (`src/shared/structure-gate.md`).
- `docs/system/` holds the current system state. Its entry summarizes the transport decision as
  delegating "within the selected provider instance", and `review` adds a Note for a domain term
  the glossary lacks (`docs/system/index.md`, `src/tools/review.md`).
- `review` runs in the session the user invokes it in. Its Phase 2 starts parallel streams, and its
  Phase 3 drops findings below confidence 80, removes duplicates and applies the design-decision
  filter. It runs once and fixes nothing. A merged pull request is reviewed read-only
  (`src/tools/review.md`).
- `review` takes no snapshot of tracked state around its reviewers; orchestrators of writing
  workers do (`docs/adr/t3-delegate-task-transport.md`, "Accepted risk: leaf boundaries are
  prose-only").
- One panel site exists: `backlog-audit/panel`, switched on with `--panel[=<models>]` or a
  `backlogAudit.panel` list. A panel member runs beside the primary assessor on a model from
  `PANEL_MODEL_ALLOWLIST`, which is validated against the orchestrator's own harness and must
  differ from its `deep` model (`src/tools/backlog-audit.md`, `docs/adr/per-spawn-model-tiers.md`).
- T3 Code's `delegate_task` is a delegation transport for worker leaves, with three limits that
  matter here (`src/shared/t3-delegation-transport.md`, `docs/adr/t3-delegate-task-transport.md`):
  - Only a top-level orchestrator may use it. A delegated orchestrator treats it as unavailable,
    because the acceptance runs left open whether a nested task is woken after its turn ends.
  - It is eligible only when no native spawn tool is available or permitted, and its pins exist
    only in the portable target's contract.
  - The target must be the inherited provider instance. A task on another provider was rejected,
    because the tier mapping and the settings checks assume the caller's provider.
- The Fast pilot fixed its adoption gates before measuring, as exact ratios with minimum sample
  sizes and a cost gate (`docs/developer-guide/model-tiering-pilot-protocol.md`).
- `review` has no behavioural eval suite (`evals/`).

T3 Code (observed in one session on 2026-12-18, not an acceptance record):

- The capability listing reported a Claude and a Codex provider instance, each able to run a child
  task and a child task across providers.

## Target users and use cases

- **Maintainer reviewing a risky change.** Runs `review` on a security-relevant or deletion-heavy
  change from a Claude session and adds the Codex member for that one run.
- **Maintainer of Effective Flow.** Needs evidence before adding a second provider to a review
  path, and a way to see afterwards what the member contributed.
- **Later, not in the first version: maintainer who runs unattended delivery.** Wants a pull
  request to need attention only when it is ready to merge. Autopilot's own reviews are within
  reach of a top-level orchestrator, but an unattended run has no per-run flag from a person, and
  the pull request loop behind it is delegated. This use case waits for a later decision.

## Solution sketch

The capability comes in two steps, and the first decides whether the second happens.

**Measurement.** The sample is a fixed set of merged pull requests of this repository that a later
fix or revert commit repaired. For each, the defect that was later fixed is the ground truth. Two
additional reviewers review the pull request as it was merged, on the same brief: a Codex reviewer
started from a Claude session, and a second Claude reviewer as control. Both must see the code as
it was merged and must not see the later fix; the protocol settles how (see "Risks and open
questions"). The first question per pull request is whether each reviewer flagged the later-fixed
defect. A person then classifies the remaining findings as valid or not, without seeing which
reviewer raised them.

The go criterion is a hit-rate difference: across K pull requests the cross-family reviewer catches
at least M more of the later-fixed defects than the control. The maintainer fixes K, M and a cost
bound before the first run, as the Fast pilot did. The result has three branches:

- **Go.** The cross-family reviewer meets the criterion.
- **Same-family member suffices.** The control catches about as many defects as the cross-family
  reviewer, and both catch more than the original review did. A second same-family reviewer then
  needs no exception, no second provider and no T3 Code. This concept ends and a smaller one starts.
- **No-go.** Neither reviewer adds enough.

**Member.** On go, `review` gets one more parallel stream in Phase 2. With the flag set, the
orchestrator starts one Codex member for the run, with the review scope and a review brief. The
member reads the change, may read the repository, and returns findings in the reviewers' finding
form. From there nothing is new: Phase 3 applies the confidence gate, the duplicate removal and the
design-decision filter to the member's findings as to all others.

The report names the member, its model, and three counts: findings raised, findings kept that no
other reviewer had, and findings kept that another reviewer also had. Only the second count shows
what the member added.

When no Codex instance is eligible, when the host is not T3 Code, when the orchestrator is not a
Claude session, or when the member fails to start, the review continues without it and states that
in one line. The member never blocks a review.

## Scope

### In scope (first version)

- The measurement protocol with its sample rule and a threshold fixed before the first run.
- A host probe that records what T3 Code allows for a task on another provider.
- The measurement itself, with a recorded table and the maintainer's decision.
- A scoped exception in the transport ADR for one additive read-only review member.
- One Codex member as an additional stream in `review`, started by a Claude orchestrator.
- A per-invocation flag on `review`, modelled on `--panel` of `backlog-audit`.
- Selection of the member's model and effort by the orchestrator: the model and effort Codex uses
  for `deep`, from a build-owned list keyed by the orchestrator's harness.
- The report line with member, model and the three counts.
- A clean fallback to today's behaviour whenever the member is unavailable.
- An acceptance run on T3 Code as the evidence the contract rests on.

### Non-goals

- A score threshold as completion condition: Effective Flow already ends its loops by finding
  classification and a round limit, and a second completion condition would compete with them. The
  field report itself prefers a score to "until no feedback remains", provided a round limit exists.
- A loop that runs until all reviewers agree: `review` runs once.
- The pull request loop as a site: it runs in a delegated orchestrator, where the transport is not
  allowed, and the merge gate has no reviewers of its own.
- Unattended delivery as a site: the first version proves the member at one site that a person
  starts with a flag.
- A Codex orchestrator with a Claude member: a second direction needs its own pins and its own
  acceptance run.
- A project-level key: the first version is switched on per run only.
- More than one additional member: cost grows per member and the first version has to show that
  one pays off.
- Implementation, correction or validation on another provider: the member reviews, nothing else.
- Replacing a tier or a routed reviewer with a cross-family model, or lifting the rejection of
  tasks on another provider in general: that question is #1064.
- Hosts other than T3 Code and providers beyond Claude and Codex: no other host offers the
  mechanism today.
- A reviewer persona without knowledge of its role, or custom rating lenses such as "would a named
  person accept this": interesting, but separate from the family question.
- Forge writes by the member: publication stays with the orchestrator.

## Technical direction

- **Platform.** T3 Code only, from a Claude session. Native Claude Code and native Codex without
  T3 Code have no mechanism to start a task on another provider and keep today's behaviour.
- **Coarse architecture.** The panel concept is the starting point: an additional member beside
  the primary reviewers, selected by the orchestrator, never moved between tiers, skipped without
  retry when it cannot start. The new element is that the member's provider differs from the
  orchestrator's. The panel allowlist itself does not fit: it validates against the orchestrator's
  own harness and excludes that harness's `deep` model.
- **New runtime component.** The member is a second entry point to the same review rules.
  - Runtime: open. Candidates are a delegated task on the Codex instance and a top-level thread on
    it; they differ in how the orchestrator is woken and how the result is linked.
  - Call path: open in its mechanism, decided in its ends. The `review` orchestrator starts the
    member and receives its findings; what sits between them follows the runtime.
  - Owning component: decided. The `review` orchestrator owns the start, the brief and the
    filtering; `model-selection` owns the member's model and effort.
- **Model selection.** A new build-owned list keyed by the orchestrator's harness names the other
  harness's `deep` model and effort. The existing transport selection derives the harness from the
  inherited provider instance, so the member needs its own selection path that targets the other
  instance. Codex model identifiers are T3 Code catalog identifiers already.
- **Transport rules to change.** The scoped exception has to change three rules for the member
  alone: the target may be another provider instance, a native spawn tool no longer makes the
  transport ineligible, and the selection data must exist wherever the member is offered.
- **Targets.** Open: the portable target only, as the transport is today, or every target when
  the host is T3 Code. The second touches the contract validator, which rejects pins on a native
  contract.
- **Read-only boundary.** Open in its enforcement. Candidates: a restricting runtime mode of the
  host, if the probe finds one, and a tracked-state snapshot around the member, which `review`
  does not take today. The brief forbids writes and forge tools in every case.
- **Configuration.** One flag on `review`. No configuration key and no setup block.
- **Data outline.** The member receives the review scope, the change and a brief. It returns
  findings. The report keeps member, model and counts. The measurement keeps its protocol and its
  table as developer documentation. Source code goes to the second provider. The member may read
  the tracked files of the repository at the reviewed state. Untracked and ignored files and known
  secret files (such as `.env*` files, credential files and key files) are outside its read
  boundary. A clean export that holds only the review inputs is the candidate way to enforce this;
  a host restriction is the other, if the host probe finds one.

## Risks and open questions

- **Value is unproven.** The field report's numbers are scores the models gave, not a comparison
  of families. The measurement may end in no-go or in "a same-family member suffices".
- **Sample availability.** The measurement needs enough merged pull requests with a later fix or
  revert that can be traced to them. If too few exist, the protocol has to widen the sample rule
  before the threshold is fixed, not after.
- **Leaking the answer.** The current checkout contains the later fix, and so may comments and
  issues linked to the pull request. A reviewer that reads them no longer finds the defect, it
  reads it. A checkout of the merged state avoids that, but `review` stops there at the structure
  gate for every pull request merged before 2.0. The protocol has to choose: reviews started from
  a current checkout that read code only at the merged commit, or a reviewer brief run outside
  `review`.
- **Variance.** One run per reviewer cannot separate a family effect from run-to-run variance. The
  protocol decides whether to repeat runs.
- **Cost reading.** Whether token use is readable per task on T3 Code is unverified. Without it,
  the cost bound has to use another measure.
- **Read-only boundary.** A task on another provider has no enforced leaf or read-only boundary.
  A write by the member to the checkout would go unnoticed in `review` today. Open until the host
  probe and the exception settle the enforcement.
- **Runtime.** Whether the member is a delegated task or a thread is open until the host probe.
- **Targets.** Portable only or every target is open until the exception.
- **Data.** Accepted by decision: a provider set up in T3 Code counts as agreed, and no project
  can forbid the member. Client code can reach the second provider when the flag is set. The
  flag's description has to say that code goes to Codex. Untracked files such as local
  environment files are excluded from the member's read boundary, because they can hold
  credentials unrelated to the review. How that exclusion is enforced stays open until the host
  probe and the exception settle it. The residual risk is a secret committed to a tracked file.
- **Evidence scope.** A record binds one host version and one direction. Option handling across
  providers and model compliance of the member are unverified.
- **Over-reporting.** A member at high effort may raise many low-value findings. In `review` they
  cost filtering, not rounds; the report's counts make the ratio visible.
- **Large scopes.** `review` splits reviewers by bucket and directory above 30 files. Whether the
  one member reviews the whole scope, a part of it, or is skipped above a size is open.
- **Cost.** The member adds one full review per flagged run on a second subscription.
- **Later sites.** Autopilot's inline reviews need a rule for switching the member on without a
  person's flag, and for sending code to a second provider unattended. Delegated sites, the pull
  request loop included, additionally depend on whether a sub-agent on T3 Code can start a task on
  another provider and wait for it. The host probe records that, without committing to a site.
- **ADR candidate.** The scoped exception for an additive read-only review member on another
  provider, in the transport decision, beside the panel site's exception: it changes who may
  receive project code and which transport rules bind.
- **ADR candidate.** The measurement-before-capability rule with a pre-set threshold for a
  capability that adds a provider: it repeats the Fast pilot's pattern and may deserve one shared
  statement.

## Roadmap and work packages

1. **Measurement protocol with a pre-set threshold**
   - Goal: a measurement that can carry a go or no-go decision.
   - Scope: a protocol in the developer guide. It states the sample rule (merged pull requests with
     a traceable later fix or revert), how both reviewers see the merged state without the later
     fix, the two reviewers and the direction, the brief, who runs
     the reviews and who classifies, the blinded classification of the remaining findings, whether
     runs are repeated, how cost is read, and the criterion with K, M and the cost bound. It also
     states the three outcome branches.
   - Done when: the protocol is merged and the maintainer has fixed K, M and the cost bound in it
     before any run.
   - Dependencies: none.
   - Handoff: `/effective-flow plan "Work package 1 of docs/concept/2026-12-18-cross-family-review-panel-member.md: write the measurement protocol for the cross-family review member in docs/developer-guide/ (escaped-defect sample rule, Codex reviewer versus second Claude reviewer on the merged state without access to the later fix, given that review stops at the structure gate in a pre-2.0 checkout, blinded classification, cost reading, go criterion with K, M and cost bound fixed before the first run, three outcome branches), following the pattern of docs/developer-guide/model-tiering-pilot-protocol.md"`
2. **Host probe on T3 Code**
   - Goal: replace assumptions about the host with observed behaviour.
   - Scope: from a top-level Claude session, whether a task on the Codex instance is accepted and
     which model and options it reports; whether a thread on the Codex instance is a workable
     alternative; whether the host offers a restricting runtime mode; whether token use is readable
     per task; and whether a sub-agent can start such a task and wait for it. The run follows the
     rules for acceptance runs on T3 Code.
   - Done when: a record under `docs/developer-guide/` answers each question and names the host
     version.
   - Dependencies: none; runs in parallel with 1.
   - Handoff: `/effective-flow plan "Work package 2 of docs/concept/2026-12-18-cross-family-review-panel-member.md: run and record a host probe on T3 Code for a read-only review task on the Codex provider instance started from a Claude session (acceptance of the cross-provider target, reported model and options, thread alternative, restricting runtime mode, per-task token use, start and wait from a sub-agent), per docs/developer-guide/t3-acceptance-runs.md and in the form of docs/developer-guide/t3-delegation-transport-acceptance.md"`
3. **Run the measurement and decide**
   - Goal: one of the three outcomes, recorded.
   - Scope: manual runs on T3 Code with no product change, the classification, the result table,
     and the maintainer's decision against the pre-set criterion.
   - Done when: the table and the decision are recorded beside the protocol.
   - Dependencies: 1, 2.
   - Handoff: `/effective-flow plan "Work package 3 of docs/concept/2026-12-18-cross-family-review-panel-member.md: run the cross-family review measurement per the protocol from work package 1 and the host record from work package 2, record the result table and the maintainer's go, no-go or same-family decision in docs/developer-guide/"`
4. **Scoped exception in the transport decision** (on go only)
   - Goal: authorize the member and settle what the probe left open.
   - Scope: a scoped-exception section in `docs/adr/t3-delegate-task-transport.md` for one additive
     read-only review member from a Claude orchestrator to Codex at the `review` site. It states
     the three changed transport rules, the runtime, the targets, the enforcement or check of the
     read-only boundary, the flag-only opt-in and the accepted data rule. The rejection for worker
     leaves stays, with a pointer to #1064. The transport decision's summary line in
     `docs/system/index.md` names the exception.
   - Done when: the section and the summary line are merged and consistent with the host record and
     the measurement.
   - Dependencies: 3.
   - Handoff: `/effective-flow plan "Work package 4 of docs/concept/2026-12-18-cross-family-review-panel-member.md: add a scoped exception to docs/adr/t3-delegate-task-transport.md for one additive read-only review member on the Codex provider started by a Claude review orchestrator (changed transport rules, runtime, targets, read-only boundary, flag-only opt-in, accepted data rule), using the host record from work package 2 and the measurement result from work package 3, updating the decision's summary line in docs/system/index.md, and leaving the general rejection to issue 1064"`
5. **Cross-family model selection path**
   - Goal: the orchestrator selects the member's model and effort.
   - Scope: the build-owned list keyed by the orchestrator's harness, its contract field and
     validator, the selection path that targets the other provider instance, the result check for
     the member, and tests.
   - Done when: the build guards and unit tests pass, and existing selections and contract digests
     change only as the exception allows.
   - Dependencies: 4.
   - Handoff: `/effective-flow plan "Work package 5 of docs/concept/2026-12-18-cross-family-review-panel-member.md: add the cross-family model selection path (build-owned list from the orchestrator's harness to the other harness's deep model and effort, contract field and validator, model-selection select path targeting the other provider instance, result check, tests) within the scoped exception from work package 4"`
6. **Member stream and flag in `review`**
   - Goal: the member at its site.
   - Scope: the additional Phase 2 stream and its spawn site, the flag, the brief with the write
     and forge ban, the one-line fallback, the report line with the three counts, the read-only
     check the exception names, the rule for large scopes, and the glossary entry for the member in
     `docs/system/glossary.md`. Contract tests on the built `review`
     source show unchanged output without the flag.
   - Done when: the build guards and contract tests pass for every target the exception names.
   - Dependencies: 5.
   - Handoff: `/effective-flow plan "Work package 6 of docs/concept/2026-12-18-cross-family-review-panel-member.md: add the cross-family member as an opt-in Phase 2 stream of review (flag modelled on backlog-audit --panel, brief with write and forge ban, one-line fallback, report line with raised, kept-unique and kept-shared counts, read-only check, large-scope rule, glossary entry in docs/system/glossary.md, contract tests for unchanged output without the flag) on the selection path from work package 5"`
7. **Acceptance and activation**
   - Goal: evidence for activation.
   - Scope: an acceptance run on T3 Code from a Claude session that records the member's start,
     executed model, read-only behaviour and the fallback, plus the user documentation of the flag
     with its statement that code goes to Codex.
   - Done when: the record exists and activation is decided under the pragmatic test and release
     policy.
   - Dependencies: 6.
   - Handoff: `/effective-flow plan "Work package 7 of docs/concept/2026-12-18-cross-family-review-panel-member.md: run and record the acceptance of the cross-family review member on T3 Code (start, executed model, read-only behaviour, fallback) per docs/developer-guide/t3-acceptance-runs.md, document the flag for users, and decide activation under docs/adr/pragmatic-test-release-policy.md"`

## Concept review

**Result:** Approved

| Area                  | Result                                                                                                     |
| --------------------- | ---------------------------------------------------------------------------------------------------------- |
| Product fit           | First version narrowed to the user-invoked review; unattended delivery named as later; three outcomes      |
| Scope                 | One site, one member, one direction, flag only; approval view, body and open points brought into agreement |
| Technical feasibility | Pull request loop ruled out by today's transport; three transport rules to change named; runtime open      |
| Data and security     | Data rule decided and its residual risk recorded; read-only enforcement open and assigned                  |
| Risks                 | Sample, variance, cost reading, large scopes and evidence scope named                                      |
| Roadmap               | Seven packages; measurement and host probe gate every product change                                       |

Findings, round 1:

- **Important — the pull request loop cannot host the member with today's transport:** decision:
  the first site is a stream in `review`; the loop became a non-goal.
- **Important — an additive member conflicts with three transport rules:** named under "Transport
  rules to change" and assigned to work package 4.
- **Important — the first site does not serve the unattended-delivery use case:** moved out of the
  first version. The reason first given here, that all its reviews are delegated, was wrong; see
  round 2.
- **Important — approval view, body and open points disagreed:** brought into agreement; the
  transport exception, targets, privacy and boundary enforcement now appear in each.
- **Important — the runtime was marked open but stated as decided:** marked open consistently,
  with the thread alternative named.
- **Important — the measurement could not carry a decision:** decision: escaped-defect sample with
  a criterion fixed before the first run; blinding, variance and cost reading assigned to the
  protocol.
- **Important — no compensating check for the read-only boundary in `review`:** recorded as open,
  with the snapshot and a restricting runtime mode as candidates.
- **Important — the data assumption did not establish consent:** decision: a provider set up in
  T3 Code counts as agreed and the flag is the only switch; the residual risk is recorded.
- **Important — both directions need their own acceptance:** decision: Claude orchestrator with a
  Codex member only.
- **Important — exception or supersession of the transport decision:** decision: a scoped
  exception now; the general question is #1064.
- **Notes:** the same-family outcome branch, the panel allowlist's unfitting rules, the existing
  `--panel` flag as precedent, the attribution rule for kept findings, one member against the
  directory split, and a named check for unchanged output were incorporated. Model and effort were
  decided as the other harness's `deep`.

Findings, round 2 (comparison with release 2.0.1):

- **Important — the reason for leaving out unattended delivery was wrong:** autopilot reviews in its
  own session, already in 1.93.0. Corrected in the approval view, the verified context, the use
  cases, the non-goals and the risks. The decision for one site in `review` is unchanged.
- **Important — the measurement could leak the later fix, and `review` stops in a pre-2.0
  checkout:** recorded as a risk and assigned to work package 1.
- **Note — the system state names the transport's one-provider limit:** updating its summary line
  and the glossary assigned to work packages 4 and 6.
- **Checked and unchanged:** the transport's limits, the merge gate's delegation and round limit,
  the panel site, the flow of `review`, and the missing behavioural eval suite for `review`.

## Open points

- No open points.
