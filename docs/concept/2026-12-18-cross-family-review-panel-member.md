# Cross-family review panel member

**Concept status:** Draft
**Source:** /effective-flow concept

## Approval view

- **Outcome.** On a host that can start a task on another provider, a code review can add one
  read-only reviewer from a different model family. Its findings enter the same triage as every
  other reviewer's findings.
- **Evidence first.** A measurement on already merged pull requests comes before any product
  change. It compares a cross-family reviewer with a second same-family reviewer. The Effective
  Flow maintainer decides go or no-go from the result; the threshold is open.
- **First version.** One review site, one additional member, opt-in and off by default, on T3 Code
  only. Without an eligible second family the review runs as it does today and says so in one line.
- **Completion stays finding-based.** The member adds findings to the chosen site's existing
  handling and never a score threshold. Which bounds apply depends on the site, which is open.
- **Decisions taken.** The member is additive: it never replaces a reviewer, an implementer or a
  tier. It is read-only and a leaf, and it must not write to the forge. The orchestrator selects it;
  no worker picks its own model.
- **Decisions open.** Which site comes first, the go threshold, which models may serve as
  members, how the read-only and forge boundaries are enforced on a task that runs on another
  provider, and where the opt-in lives.
- **Risks.** Token cost on a second subscription. A read-only boundary that is only prose on the
  delegated task. Evidence that binds one host version and one provider pair. A member that
  over-reports and inflates rounds.
- **Expected checks.** The measurement result with its counts. An acceptance run on T3 Code that
  records the member's start, its executed model and its read-only behaviour. Unchanged output for
  every run with the option off.
- **Scope.** No score gate, no consensus loop, no routing of implementation work to another
  provider, no member on hosts other than T3 Code, no more than one member.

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

Effective Flow (this repository, `origin/develop` at release 1.93.0):

- The merge gate bounds a whole run with `mergeGate.maxRounds` (default 10); the counter is never
  reset (`src/shared/merge-gate-delegated-run.md`).
- A valid finding outside the pull request's scope is deferred, not implemented in the pull request
  (`valid_out_of_scope` in `src/tools/iterate.md`).
- Reviewers are separate read-only workers; routed review sites take their model from the role's
  tier (`src/shared/model-tiers.md`, sites such as `review/quality-review`).
- No existing site combines all three mechanisms. The merge gate produces no review findings of
  its own and hands the notes of configured automatic reviewers to `iterate`
  (`src/tools/merge-gate.md`). The design-decision filter belongs to `review`, which runs once and
  fixes nothing (`src/tools/review.md`).
- One panel site exists: `backlog-audit/panel`. A panel member runs beside the primary assessor on
  a model from `PANEL_MODEL_ALLOWLIST`, which must differ from the harness's `deep` model. The
  member stays within the orchestrator's harness (`docs/adr/per-spawn-model-tiers.md`, "Scoped
  exception: the panel site").
- T3 Code's `delegate_task` is a delegation transport for worker leaves in the portable target
  only. A task on another provider instance was rejected as an alternative, because the tier
  mapping and the settings checks assume the caller's provider. The leaf boundary of a transport
  child is prose only, and its forge writes are a recorded residual risk
  (`docs/adr/t3-delegate-task-transport.md`).

T3 Code (observed in one session on 2026-12-18, not an acceptance record):

- The capability listing reported a Claude and a Codex provider instance, each able to run a child
  task and a child task across providers.

## Target users and use cases

- **Maintainer who runs unattended delivery and holds two subscriptions.** Wants a pull request to
  need attention only when it is ready to merge, and accepts extra tokens on the second
  subscription for a higher chance of that. Turns the member on for a project.
- **Maintainer reviewing a risky change.** Asks for the member on one review of a security-relevant
  or deletion-heavy change, without changing the project default.
- **Maintainer of Effective Flow.** Needs evidence before adding a second provider to a review
  path, and a way to see afterwards what the member contributed.

## Solution sketch

The capability comes in two steps, and the first decides whether the second happens.

**Measurement.** A fixed set of already merged pull requests is reviewed again by two additional
reviewers with the same brief: one from the other family, one from the orchestrator's own family as
control. A person classifies each finding as valid or not and marks whether the original review had
it. The result is a small table: valid findings unique to the cross-family reviewer, unique to the
control, and common to both, each split by whether the original review had the finding, with the
token cost of each reviewer. The Effective Flow maintainer decides go or no-go from that table.

**Member.** If the maintainer decides go, a review can add one cross-family member. The
orchestrator of the chosen site starts it with the same scope as its other reviewers and a review
brief. The member reads the change, may read the repository, and returns findings in the
reviewers' finding form. From there the site's existing handling applies and the member adds no
mechanism of its own. Two placements are candidates, and they differ in what bounds the member:

- As one more reviewer inside a single-pass review, its findings pass the design-decision filter
  and land in the review report. No loop exists there, so no round limit is needed.
- As one more note source in the pull request loop, its findings are classified by `iterate`,
  out-of-scope items are deferred, and `mergeGate.maxRounds` bounds the run.

The report names the member, its model and how many of its findings were kept, so its contribution
stays visible over time.

When no second family is available, when the host is not T3 Code, or when the member fails to
start, the review continues without it and states that in one line. The member never blocks a
review.

## Scope

### In scope (first version)

- The measurement on merged pull requests, with a recorded result and a go or no-go decision.
- One additional read-only review member from another model family at one review site.
- An opt-in that is off by default, per project and per invocation.
- Selection of the member's model and effort by the orchestrator from a build-owned list.
- A visible line in the review report: member, model, findings raised, findings kept.
- A clean fallback to today's behaviour whenever the member is unavailable.
- An acceptance run on T3 Code as the evidence the contract rests on.

### Non-goals

- A score threshold as completion condition: Effective Flow already ends its loops by finding
  classification and a round limit, and a second completion condition would compete with them. The
  field report itself prefers a score to "until no feedback remains", provided a round limit exists.
- A loop that runs until all reviewers agree: the round limit stays the only loop bound.
- More than one additional member: cost grows per member and the first version has to show that
  one pays off.
- Implementation, correction or validation on another provider: the member reviews, nothing else.
- Replacing a tier or a routed reviewer with a cross-family model: the rejected alternative of the
  transport decision stays rejected for worker leaves.
- Hosts other than T3 Code and providers beyond Claude and Codex: no other host offers the
  mechanism today.
- A reviewer persona without knowledge of its role, or custom rating lenses such as "would a named
  person accept this": interesting, but separate from the family question.
- Forge writes by the member: publication stays with the orchestrator.

## Technical direction

- **Platform.** T3 Code only. The member is a task on the other provider, started through the
  host's delegation tool. Native Claude Code and native Codex without T3 Code have no such
  mechanism and keep today's behaviour.
- **Coarse architecture.** The panel concept is the starting point: an additional member beside a
  primary, selected by the orchestrator, never moved between tiers, skipped without retry when it
  cannot start. The new element is that the member's provider differs from the orchestrator's.
- **New runtime component.** The member is a second entry point to the same review rules.
  - Runtime: a delegated task on the other provider instance in T3 Code. Open.
  - Call path: review orchestrator, model selection, host delegation tool, member, findings back to
    the orchestrator. Open.
  - Owning component: the review orchestrator of the chosen site owns the start, the brief and the
    triage; `model-selection` owns the member's model and effort. Open.
- **Model selection.** Candidates: extend the existing panel allowlist with entries of the other
  harness, or add a separate cross-family list. The existing transport selection derives the
  harness from the inherited provider instance, so a cross-provider target needs its own path
  either way.
- **Targets.** Candidate: all targets when the host is T3 Code, since the member is additive and
  does not replace a native spawn. The transport decision limits `delegate_task` to the portable
  target for worker leaves; whether that limit carries over is open.
- **Configuration.** Candidate: a default-off key in the project-setup configuration, as the Fast
  pilot has, plus a per-invocation flag, which would be new.
- **Data outline.** The member receives the review scope, the change and a brief. It returns
  findings. The report keeps member, model and counts. The measurement keeps its table as
  developer documentation. Source code leaves for a second provider. Assumption: the user already
  works with that provider through the same host; a user with one provider has no member.

## Risks and open questions

- **Value is unproven.** The field report's numbers are self-scores. The measurement may show no
  advantage over a second same-family reviewer; then the concept ends there.
- **Measurement design.** How many pull requests, which ones, and who classifies the findings
  decide how much the result can carry. A sample of 10 to 15 is a proposal, not a derived number.
- **Read-only boundary.** A delegated task on another provider has no enforced leaf or read-only
  boundary; the transport decision records this as accepted risk for worker leaves. Whether the
  host offers a restricting runtime mode for the member is open.
- **Supersession.** The transport decision rejects tasks on another provider. This concept needs
  either a scoped exception for an additive review member or a superseding decision. ADR candidate:
  the cross-family member as a second scoped exception beside the panel site.
- **Evidence scope.** A record binds one host version and one provider pair. Cross-provider option
  handling and model compliance are unverified.
- **Over-reporting.** A member at very high reasoning effort may raise many low-value findings and
  consume rounds. Effort is a selection decision; the field report lowered it by one step.
- **Cost.** The member adds a full review per round on a second subscription. Whether it runs in
  every round or only in the first is open.
- **First site.** The two placements in the solution sketch are the candidates. The pull request
  loop is where "ready to merge" is decided and where rounds are bounded, but the merge gate has no
  reviewers of its own today. The single-pass review is the smaller change, without a loop.
- **Go threshold.** "Some unique valid findings" is not a criterion. How many, of which severity,
  at what token cost, is undecided.
- **Comparison base.** Many merged pull requests have no recorded Effective Flow review to compare
  against; the sample has to be chosen with that in mind.
- **Unattended runs.** Whether autopilot may use the member without a per-run request is open.
- **Privacy.** A project may not want its code sent to a second provider. The opt-in covers this
  only if it is explicit about what it enables.

## Roadmap and work packages

- Not elaborated yet (see `/effective-flow review <concept-file>`).

## Concept review

**Result:** Not reviewed in depth yet

## Open points

- First site: single-pass review or pull request loop (decides which bounds apply).
- Go threshold of the measurement, and the sample it runs on.
- Scoped exception to, or supersession of, the transport decision's rejection of tasks on another
  provider.
- Member models and effort, and where the opt-in lives.
