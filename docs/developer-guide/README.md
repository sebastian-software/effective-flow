# Developer Guide

Technical entry point for Effective Flow – for developers who contribute to the project and for
software architects who want to assess how Effective Flow is built and whether it fits
technically.

Effective Flow is a **source-to-dist build**: `build.mjs` transforms the Markdown sources under
`src/` into one portable skill under `dist/`, the only build target. There
is no runtime application – you edit `src/`, never `dist/`.

## Reading order

1. [Architecture](architecture.md) – repository layout: source-to-dist model, the thin router
   with lazy loading, and the split across the two harnesses.
2. [Build system](build-system.md) – how `build.mjs` transforms `src/` into `dist/`: invocation,
   placeholder syntax, build guards, the mechanics of the writing rules for prompt text, and the
   unit test suite.
3. [Configuration](configuration.md) – the Effective Flow configuration in the living
   project-setup ADR, with the developer-oriented overview of all config blocks.
4. [Model-tiering pilot protocol](model-tiering-pilot-protocol.md) – the local measurement
   lifecycle, evidence boundary, aggregation rules, and build-validated protocol mirror.
5. [Plan conventions](plan-conventions.md) – naming scheme, canonical status markers, and
   archiving of the plan files under `<plan.dir>/`.
6. [Skill ownership](skill-ownership.md) – the boundary between Effective Flow orchestration
   and central skill expertise (layered contract), including the loosely coupled inventory of
   actual Effective Flow relationships.
7. [Session retrospectives](session-retrospectives.md) – source admission, ownership, evidence
   boundaries, and the manual behavioral coverage required for the read-only `retro` tool.
8. [Focus host acceptance](focus-host-acceptance.md) – candidate-bound host qualification,
   current unavailable paths, and the distinction between primitive observations and end-to-end
   acceptance for `focus`.
9. [Release and installation](release-and-installation.md) – versioning via release-please,
   publishing, and installation of the built skill.
10. [Terminology](terminology.md) – binding German/English glossary for the complete bilingual
   artifact contracts; the configured project and surface languages select new output while
   existing artifact languages remain valid.

## See also

- [`AGENTS.md`](../../AGENTS.md) – the always-loaded contract, canonical for the **rules**:
  the no-AI-attribution rule, the Claude leaf boundary of agent tool lists, the ownership check,
  the deprecated forwarding alias a tool rename ships, the per-tool `contextBudget` frontmatter line
  every tool needs, the rule for writing prompt text, and no hand-bumped versions. Language, delegation,
  commit, plan and concept rules are Effective Flow's own shipped contracts under `src/shared/`. The **mechanics** those rules point at are canonical here —
  [`build-system.md`](build-system.md) for placeholder syntax, for adding a tool or agent, and for
  writing prompt text,
  [`release-and-installation.md`](release-and-installation.md) for release-please, and
  [`skill-ownership.md`](skill-ownership.md) for the ownership-check **mechanics** and the
  per-skill classification.
- [User Guide](../user-guide/README.md) – using Effective Flow (installation, tool reference,
  configuration, troubleshooting).
- [Model-tiering pilot data and privacy](../user-guide/model-tiering-pilot.md) – the user-facing
  consent, retention, review, deletion, and publication boundary.
- [Architecture and consistency review](../review/2026-08-31-architecture-and-consistency-review.md)
  – point-in-time audit of the repository at `3b44300` against the central skills; it is kept as
  the record it was, and its implementation-status table tracks which findings have since landed.
- [Codex exec unattended evidence](codex-exec-unattended-evidence.md) – point-in-time evidence for
  unattended planning, delegation, environment behavior, and the `0.163.0` compatibility run.
- [Claude Code allowlist evidence](claude-code-allowlist-evidence.md) – point-in-time evidence for
  absolute-path allow rules, the hook fallback, and the prompt baseline for `review`, `iterate`, and
  `cleanup`.
- [focus host evidence](focus-host-evidence.md) – point-in-time evidence for the read, send, and
  reply behaviour of T3 Code, Codex desktop, and Claude Code, with one conclusion per host.
- [Focus host acceptance](focus-host-acceptance.md) – the current candidate-bound acceptance matrix;
  it is intentionally separate from the immutable primitive spike evidence above.
- [focus session shape observations](focus-session-shape-observations.md) – dated addendum to the
  host evidence: `t3_thread_read` shapes and paging behaviour plus the Claude Code self-report
  projection.
- [focus session shape observations, second addendum](focus-session-shape-observations-2.md) –
  two-run threads, `runLimit` 2 and the observer's running-thread read; the eval session stub's
  shapes module merges both addenda by behaviour name.
- [focus labelling rubric](focus-labelling-rubric.md) – how fixture sessions receive their expected
  observed and self-report labels, the partial-trajectory, injection-item and citation rules, the
  gap categories and the scoring procedure.
- [focus schedule evidence](focus-schedule-evidence.md) – dated addendum to the host evidence:
  T3 Code `schedule_task` behaviour on Codex threads and the go decision for the follow-up mode.
- [Review depth paired run](review-depth-paired-run.md) – point-in-time before/after run for #650:
  ask rounds, reviewer starts and floor behaviour of `plan`, `build` and `fix` on two scoped examples.
- [Host-driver test profile](host-driver-test-profile.md) – point-in-time profile of the slow
  host-driver Python modules on a host without SHA extensions: the composed-fixture before/after
  timing, hot spots with their decisions, and the stage-loop wait gate.
- [T3 acceptance runs](t3-acceptance-runs.md) – how manual acceptance runs that must watch a PR and
  be woken are set up on T3 Code: own top-level thread, announcement, two-way links, host-timestamp
  durations, waits for work started during a run and evidence.
- [T3 delegation transport acceptance](t3-delegation-transport-acceptance.md) – dated spike evidence
  for T3 Code `delegate_task`: completion wake, nesting, child tool surface, settings and questions.
- [T3 thread launch acceptance](t3-thread-launch-acceptance.md) – dated evidence for T3 Code
  `t3_thread_launch`: reading a launched thread by ID, origin and run fields, structured results,
  completion wakes, launch waves and launched `merge-gate` runs.
- [T3 unattended run acceptance](t3-unattended-run-acceptance.md) – dated evidence for unattended
  T3 Code runs: launches without a question, ways to notice the end of a thread, abnormal ends,
  endurance and draft PRs from another worktree.
- [Concept run acceptance on Claude Code and Codex](concept-run-cli-acceptance.md) – setup, runs,
  host facts and evidence for concept runs without T3 Code.
