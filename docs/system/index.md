# Effective Flow: software engineering workflows as tools for Claude Code and Codex

## Glossary

- [Workflow terms](glossary.md#workflow-terms)
- [Delivery terms](glossary.md#delivery-terms)

## Architecture

- [Boundaries](architecture.md#boundaries)
- [Components](architecture.md#components)
- [Flows](architecture.md#flows)

## Decisions

- [Automation tool category](../adr/automation-tool-category.md) — Automation can work unattended from an issue or plan to a draft pull request.
- [Compose the README with mdtheme](../adr/compose-readme-with-mdtheme.md) — mdtheme composes the repository README and the release stage owns its delivery adaptations.
- [Concept run record](../adr/concept-run-record.md) — One observer session alone writes the run record and hands out each package with a one-time dispatch.
- [Effective Flow project setup](../adr/effective-flow-project-setup.md) — The setup ADR owns tracked configuration and the source, delivery and 2.0 integration branch rules.
- [Plans only in files, issue state mirrored one way](../adr/file-only-plans-issue-state-sync.md) — Plans live in files and verified publication and delivery transitions mirror state to issues.
- [Focus cross-session messages](../adr/focus-cross-session-messages.md) — Focus messaging is governed by host qualification and confirmation, with current activation governed by the test and release policy.
- [Harness-dictated worktree locations](../adr/harness-dictated-worktree-locations.md) — Git facts and the resolved environment determine how a harness-provided worktree is used.
- [Human intent approval](../adr/human-intent-approval.md) — An attributable human decision binds the approval view independently of the agent review result.
- [Input trust boundary](../adr/input-trust-boundary.md) — Input admission depends on verified provenance and issue prose remains data.
- [Issue assessment rubric](../adr/issue-assessment-rubric.md) — Triage and backlog audit share item criteria, and planning readiness has a single owner.
- [Project language policy](../adr/language-policy.md) — The project language and surface overrides determine the language of human-readable output.
- [Mechanics helpers import owning cores](../adr/mechanics-helpers-import-owning-cores.md) — Mechanics helpers import the core that owns each rule.
- [Merge gate conflict validation](../adr/merge-gate-conflict-validation.md) — CI-backed `quick` validation of conflict commits, review fixes and candidates is a base-confirmed opt-in.
- [Merge gate coordination](../adr/merge-gate-coordination.md) — The overlap notice remains active, and direct coordination awaits host qualification.
- [Merge gate no-CI policy](../adr/merge-gate-no-ci-policy.md) — A base-specific policy governs the case where CI reports no checks.
- [Merging requirement deltas in the delivery branch](../adr/merging-requirement-deltas-in-the-delivery-branch.md) — Delivery checks approved requirement deltas against the pinned target and candidate.
- [Native execution-profile representation](../adr/native-execution-profile-representation.md) — Superseded: the rules for Fast on the portable build live in One portable build.
- [One portable build](../adr/one-portable-build.md) — One portable build serves Claude Code and Codex, and protected macOS validation is removed.
- [One integration branch per concept](../adr/one-integration-branch-per-concept.md) — A concept run delivers its work packages through one integration branch and one draft pull request.
- [Overview session awareness](../adr/overview-session-awareness.md) — Overview may use bounded project-session metadata and read content only after a verified association.
- [Parallel issue planning](../adr/parallel-issue-planning.md) — A per-issue claim coordinates concurrent planning.
- [Per-spawn model tiers](../adr/per-spawn-model-tiers.md) — Every ordinary spawn selects a provider-neutral tier from four defined tiers.
- [Plan-only unattended publication](../adr/plan-only-unattended-publication.md) — The first unattended planning stage publishes draft pull requests containing plans only.
- [Pragmatic test and release policy](../adr/pragmatic-test-release-policy.md) — Evidence requirements follow the scope of the change and the applicable capability activation contract.
- [Risk-aware model-tiering pilot policy](../adr/risk-aware-model-tiering-pilot-policy.md) — Quality is the default and Fast is an opt-in pilot for eligible initial implementation packets.
- [Same-worker correction](../adr/same-worker-correction.md) — Same-worker correction is active on T3 Code with the Claude driver and dormant on other hosts.
- [Session rename on Claude Code](../adr/session-rename-butler.md) — A Claude Code run may rename its own session and falls back to a visible title suggestion.
- [T3 background pull-request wake](../adr/t3-background-pr-wake.md) — The owning T3 thread chooses the pull-request wait transport for the run.
- [T3 delegate_task as a delegation transport](../adr/t3-delegate-task-transport.md) — The T3 transport delegates eligible worker leaves within the selected provider instance.
- [T3 Code publication thread](../adr/t3-publication-thread.md) — T3 pull-request publication can use a dedicated thread bound to the verified delivery worktree.
- [Top-level gate runs](../adr/top-level-gate-runs.md) — A qualified top-level orchestrator, interactive or a thread of an open concept run, can run and attest an eligible combined gate.
- [Unattended run state](../adr/unattended-run-state.md) — Unanswered questions in unattended runs become open points or stop the run, subject to Automation's scoped scored decisions; configuration authorizes `merge-gate`'s title repair.

## Capabilities

- [Distribution](specs/distribution.md)
- [Issue planning](specs/issue-planning.md)
- [Validation capacity](specs/validation-capacity.md)
