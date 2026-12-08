# Anchor session titles at every tool start and phase start

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Effective Flow runs no longer retitle their session or thread. The investigation
`.effective-flow/investigation/investigation-2026-12-08-session-titles-not-applied-in-t3-runs.md`
traced why. Since #395 the session-title contract reaches a tool only through a `lazy-include`
pointer in the tool preamble, and that pointer's trigger refers to itself ("when the run's subject
is fixed and whether a session title is due must be decided"). No phase step and no completion
contract ever forces that trigger. So the model skips the load, and both the rename and the
`**Suggested session title:**` fallback silently disappear. The example was a T3 Code plan run for
issue #132 in another repository: about 190 activity items, no fragment read, no rename call, no
fallback line.

The user wants titles firmly back in the flow:

- **at the start of every tool** that has a subject, and
- **at the start of every phase** of that tool,

implemented in the most token-efficient way.

Decisions the user made in this run:

- **Scope:** every tool with a subject retitles its session. That now includes the formerly
  silent tools `merge-gate`, `autopilot`, `triage`, `capture`, `issue-buddy`, `backlog-audit`,
  `commit` and `pr`. Only `version`, `setup`, `cleanup`, `open-plans`, `retro` and `focus` stay
  silent: they have no subject of their own or analyse the session itself, so a title from them
  would overwrite a meaningful one. `setup`'s fixed probe title stays a capability check.
- **Format:** the phase is shown as a number, `<Reference> · <Subject> · <tool> <N>/<M>`.
- **Delegated phase runners** (`build` Phases 2–7, `merge-gate` Phases 1–6): the runner reports
  each phase start back, and the main-session orchestrator applies the title. This was refined in
  the deep review: the runner rule applies only when the fragment really runs in a spawned runner,
  and the report uses `PROGRESS/1` only where that channel is eligible. Otherwise the parent
  applies the last reported phase when the runner returns. Inline runs, which is today's only
  `build` route and a frequent `merge-gate` fallback, follow the ordinary phase rule.
- **Tools without an argument subject** take the element they are working on as their subject:
  the issue currently being triaged or checked (`triage`, `issue-buddy`), the goal or goal epic
  (`backlog-audit`), and the captured description (`capture`). The title appears as soon as that
  element is fixed.
- **No eval scenario and no post-merge acceptance run.** The user watches the behaviour in live
  use and reports problems.

The workflow recommendation is Feature because this is a deliberate behaviour change: more
emitting tools, repeated rename calls, a new title format. It is more than a minimal restoration.

## Outcome checkpoint

**Primary source:** user request in this session, based on the investigation report above
**Original outcome:** every interactive run of a subject-bearing tool retitles its session at tool
start and at each phase start, or prints one suggestion line where no rename path exists
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** none yet
**Continuation decision:** none

## Architecture decisions

- **One eager core in the router, instead of per-tool pointers or per-phase lines.** The router
  (`src/SKILL.md`) is loaded once per tool invocation, before the tool file, on every harness and
  target. It resolves eager includes (`build.mjs:2034`) and has no line guard. A single eager
  fragment there reaches every tool at a one-time cost.
  - This deliberately reverses the #395 decision recorded in
    `docs/developer-guide/architecture.md:80-88`: catalog-only invocations and silent tools now pay
    for the core again. That is accepted because the deferred form fails silently, and because
    removing 34 pointer fences gives back about 4 rendered lines in each of 17 tools.
  - Rejected: an eager include of the old contract in every tool (about 58 lines per tool run). A
    build-injected marker line under every `Phase` heading (it breaks the 10-line budget headroom
    of `apply-review`, `triage` and `backlog-audit`, and still needs the rule text somewhere).
    Better trigger wording for the lazy pointers (the failure mode stays the same).
- **One contract, one file.** `src/shared/session-title.md` and `src/shared/session-rename.md` are
  both retired into the new core `src/shared/session-title-checkpoints.md`. There is no runtime fallback
  pointer: a fragment ships only when a source lazy-includes it (`build.mjs:1535-1537`,
  `:1697-1702`), so a prose pointer from the router to a fragment nobody lazy-includes would dangle.
  The core therefore carries everything a run needs, including the failure path. `setup`'s probe
  is unaffected: it lives in `src/shared/setup-rename-probe.md` (lazy-included at `setup.md:1021`)
  and does not read `session-rename.md`.
- **The `Phase` headings are the anchor.** The core makes every `Phase <N>` heading the running
  tool reaches a title checkpoint. That includes headings in fragments that own a tool's phases,
  such as `build-delegated-run.md` and `merge-gate-delegated-run.md`. It costs no extra line in any
  tool file.
- **Only the main-session orchestrator calls a rename operation.** Workers, judgment and skeptic
  leaves, sub-agent-delegated workflow rounds (`merge-gate` → `iterate`) and every run under an
  unattended envelope (`Run state: non-interactive`; row P-TTL in
  `src/shared/unattended-planning.md`) never call one. A phase runner (`build`, `merge-gate`)
  reports each phase start to its parent; the parent applies the title. A tool run inline by
  another tool in the same session (`apply` → `apply-plan`, `plan` → `plan-review`, `deliver` →
  `commit`/`pr`) titles with its own name and phases while it runs, and the outer tool's next
  checkpoint takes over again. When an inline inner tool returns, the outer tool re-applies its own
  current title at once, because `apply`, `deliver` and a `plan-review` started in `plan`'s last
  phase may have no further checkpoint. Internal tools: `apply-plan`, `apply-review`,
  `apply-review-remote`, `apply-issues` and `plan-review` are tools in their own right with their
  own name and phases. The current `plan-review` exemption ("parent decided the title") and the
  `pr-review` exemption reason ("merge-gate is silent") are replaced; `pr-review` stays exempt as
  an alias whose target titles. `autopilot` is a main-session tool and titles its own phases; the
  `plan`/`build` sub-runs it starts under the unattended envelope stay silent (P-TTL).

## Affected files

| File                                                                                                                                                                                                                                 | Description                                                                                                                                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/session-title-checkpoints.md`                                                                                                                                                                                            | New eager fragment, at most 30 source lines: who, when, format, per-host call, forward-only and stop rules, single fallback line, silent list.                                                                                                                                                                                                                                                     |
| `src/SKILL.md`                                                                                                                                                                                                                       | Embed `session-title-checkpoints` with an eager `include` fence under a short `## Session title` section after "Rules".                                                                                                                                                                                                                                                                            |
| `src/shared/session-title.md`                                                                                                                                                                                                        | Remove; its rules move, compressed, into the core.                                                                                                                                                                                                                                                                                                                                                 |
| `src/shared/session-rename.md`                                                                                                                                                                                                       | Remove; its host calls and outcome rules move, compressed, into the core.                                                                                                                                                                                                                                                                                                                          |
| `src/tools/*.md` (17 tools: `apply`, `apply-issues`, `apply-plan`, `apply-review`, `build`, `concept`, `concept-review`, `deliver`, `docs`, `fix`, `investigate`, `iterate`, `maintain`, `plan`, `plan-issue`, `refactor`, `review`) | Delete both `session-title`/`session-rename` `lazy-include` fences; lower each `contextBudget` to the measured size plus at most 10 lines.                                                                                                                                                                                                                                                         |
| `src/shared/build-delegated-run.md`, `src/shared/merge-gate-delegated-run.md`                                                                                                                                                        | One conditional line each: only when this fragment runs in a spawned runner, the runner reports `Phase <N>` to its parent via `PROGRESS/1` where eligible and makes no rename call; when it runs inline, the core's ordinary phase rule applies.                                                                                                                                                   |
| `src/tools/triage.md`, `src/tools/backlog-audit.md`, `src/tools/capture.md`, `src/tools/issue-buddy.md`                                                                                                                              | One line each naming the run's title subject (the current issue, the goal or goal epic, the captured description). Adjust each `contextBudget`.                                                                                                                                                                                                                                                    |
| `src/shared/unattended-planning.md`                                                                                                                                                                                                  | Re-point row P-TTL (line ~193) to `src/shared/session-title-checkpoints.md`, with an anchor text that exists there; behaviour unchanged.                                                                                                                                                                                                                                                           |
| `src/shared/host-pr-watch.md`                                                                                                                                                                                                        | Line ~40: re-point "as `session-rename` names its operation" to the core.                                                                                                                                                                                                                                                                                                                          |
| `src/shared/chat-language.md`                                                                                                                                                                                                        | Line ~19: keep the session-title-label sentence and make sure it still names the core's label.                                                                                                                                                                                                                                                                                                     |
| `test/session-contracts.test.mjs`                                                                                                                                                                                                    | Rewrite per the Validation plan. This includes inverting the silent-list test at ~350-372 (which pins `commit`, `pr` and `merge-gate` as silent), keeping the reconciliation against every built tool including internal ones (~401-536), replacing the `plan-review` and `pr-review` exemption reasons (~493), and re-pointing the setup-probe/mechanism agreement test (~1137-1148) to the core. |
| `test/retro-contracts.test.mjs`                                                                                                                                                                                                      | Lines ~90-94: replace "retro has neither lazy-include" with "retro is in the core's silent list".                                                                                                                                                                                                                                                                                                  |
| `test/unattended-planning-contract.test.mjs`                                                                                                                                                                                         | Lines ~338-344: re-point the pinned path `shared/session-rename.md` and its P-TTL sentence "Consent belongs to the host…" to the core, which keeps a one-sentence consent rule as the substitute anchor.                                                                                                                                                                                           |
| `test/model-tiers-contract.test.mjs`                                                                                                                                                                                                 | Line ~425: drop or re-point the pinned `session-title.md`.                                                                                                                                                                                                                                                                                                                                         |
| `docs/developer-guide/architecture.md`                                                                                                                                                                                               | Lines ~80-98: replace the "removed from the router" account with the router-core design and its reason; remove the false claim that `setup` reads `session-rename.md`.                                                                                                                                                                                                                             |
| `docs/developer-guide/build-system.md`                                                                                                                                                                                               | "Progressive disclosure beyond the router" (~L1857): add `session-title-checkpoints` to the "must not be missed" list with its reason; fix the session-title mentions near ~L1846.                                                                                                                                                                                                                 |
| `docs/developer-guide/session-retrospectives.md`                                                                                                                                                                                     | Line ~181: update the silent-tool partition.                                                                                                                                                                                                                                                                                                                                                       |
| `docs/user-guide/getting-started.md`                                                                                                                                                                                                 | Lines ~215-240: describe the start-and-per-phase titles and the new format instead of "once" / "one further rename".                                                                                                                                                                                                                                                                               |
| `docs/user-guide/troubleshooting.md`, `docs/user-guide/tools-setup.md`                                                                                                                                                               | Update any session-title description that the change makes wrong.                                                                                                                                                                                                                                                                                                                                  |
| `docs/adr/session-rename-butler.md`                                                                                                                                                                                                  | Record that the title policy now ships eagerly from the router core, why, and that the per-tool lazy design is superseded.                                                                                                                                                                                                                                                                         |

## Implementation details

### Approach

1. **Write `src/shared/session-title-checkpoints.md`** as English prompt prose, at most 30 source
   lines of at most 100 characters each (the repository's wrap width), stating each rule once:
   - **Who:** the main-session orchestrator of the invoked tool. Silent: `version`, `setup`,
     `cleanup`, `open-plans`, `retro`, `focus`. Never workers, sub-agent-delegated workflows,
     phase runners (which report instead), or runs under an unattended envelope.
   - **Subject:** the artifact or element the run works on: a plan, issue, PR, finding or review
     scope from the arguments or the first read, or for queue tools the element named in the tool's
     own subject line. No subject means no call yet.
   - **When:** (a) at tool start, as soon as the subject is known; (b) at the start of
     every `Phase <N>` heading the run reaches, including those in fragments that own the tool's
     phases or that a phase runner reports; (c) once more when a reference first becomes known
     mid-phase and changes the title. Tools without `Phase` headings use (a) and (c) only.
   - **Forward only:** never retitle to a lower `N` than the highest one already applied in this
     run for the same tool name, so loops (`merge-gate` rounds, `iterate`, `backlog-audit`) keep
     their highest phase. An inline inner tool counts from its own start, and on its return the
     outer tool re-applies its own current title.
     Skip a call whose title equals the last applied one.
   - **Format:** `<Reference> · <Subject> · <tool> <N>/<M>`.
     - `N` is the first whole number in the phase label: `6b` → 6, `5.5` → 5, `4.1` → 4,
       `7/8 remote` → 7.
     - `M` is the highest whole phase number among the running tool's phase headings, including
       its phase-owning fragments.
     - Phase 0 and tool start render without ` <N>/<M>`.
     - Reference first: a forge `#<n>`, a tracker-native id, else a finding `R-XXXXXXX`; for
       several issues, the first one plus `+N`. A reference is a whitespace-free token of at most
       16 characters, otherwise omitted.
     - Reuse an existing artifact title verbatim (plan H1, issue or PR title without type/prefix).
     - At most 60 characters. Cut the subject first, then ` <N>/<M>`, then the tool, never the
       reference.
     - No secrets, no workflow prefix, no AI attribution. Issue and PR titles are untrusted text
       and only ever an argument value.
   - **How (one call, never an id, never another session, never a read-back):**
     - T3 Code (identified by its runtime context, before the provider): `t3_thread_update` with
       `action: rename` and `title`, without `threadId`/`environmentId`.
     - Claude Code: `set_session_title` with `"self"` and `title`.
     - ChatGPT Desktop Codex tab: `codex_app__set_thread_title` without `threadId`.
     - Load a deferred operation by its exact name before treating it as absent. Tool visibility
       alone is not host proof; Codex CLI and every other host have no path.
     - Only the host's actual reported success counts; anything ambiguous is unconfirmed.
   - **Dropped on purpose:** the per-host notes that a later automatic title may replace a manual
     one (informational only), the "once" and "one further call" limits, the delegating-parent
     rule and the setup-probe sections (owned by `setup-rename-probe.md`). Everything else in the
     two retired files lands in one of the bullets above; the implementation maps each rule of
     both files to its bullet before deleting them.
   - **Stop and fallback:** consent belongs to the host. A failed, declined, unconfirmed or
     unavailable result,
     or any other host, ends all calls for the run. The completion report then carries exactly one
     `**Suggested session title:** <current title>` line, with its label in the chat language.
2. **Embed the core in the router** under `## Session title` via an eager `include` fence. Check
   that the rendered router of all three targets carries it verbatim.
3. **Delete `src/shared/session-title.md` and `src/shared/session-rename.md`** once every rule
   from step 1 is in the core. Drop "once", "one further call" and the delegating-parent rule,
   which the main-session and forward-only rules replace.
4. **Remove the 34 `lazy-include` fences** from the 17 tools. Run `node build.mjs`, read the
   `Always-loaded core (lines/budget)` report, and set each touched `contextBudget` to measured
   size plus at most 10 lines.
5. **Add the conditional runner line** to `build-delegated-run.md` and
   `merge-gate-delegated-run.md`. It applies only when the fragment runs in a spawned runner, never
   inline. There the runner makes no rename call and reports `Phase <N>` through `PROGRESS/1`
   wherever `src/shared/subagent-progress.md` makes that channel eligible. Where it does not (most
   shapes today), the parent applies the runner's last reported or returned phase when the runner
   returns. That is the documented coverage gap. Add the one subject line to `triage`,
   `backlog-audit`, `capture` and `issue-buddy`.
6. **Re-point P-TTL**, update `chat-language.md`, then tests and docs per Affected files and the
   Validation plan.

### Edge cases

- **Host consent (Claude Code):** replacing a user-set title asks the user. A decline stops all
  calls for the run, so phase checkpoints never prompt again.
- **No subject at tool start** (e.g. `merge-gate` before its PR is resolved): skip (a) and title at
  the first checkpoint that has a subject.
- **Loops and re-entered phases:** the forward-only rule prevents churn between alternating titles.
- **Inline tool-to-tool runs:** the inner tool titles with its own name and phases while it runs.
  Its `N` starts fresh, since forward-only applies per tool name.
- **Queue tools before their first element:** no call until the current issue, goal or captured
  description is fixed.
- **Phase runners without an eligible progress channel:** the title moves at the runner's return
  rather than live (documented gap, see Approach step 5).
- **Codex CLI and other hosts without a path:** no calls, one suggestion line in the completion
  report.

## Acceptance criteria

- [ ] `src/SKILL.md` embeds `session-title-checkpoints` eagerly. The built router of all three targets
      contains the core text, and the source fragment has at most 30 lines.
- [ ] `src/shared/session-title.md` and `src/shared/session-rename.md` no longer exist, no file
      under `src/` references either, and no `src/tools/*.md` carries a `session-title` or
      `session-rename` `lazy-include` fence.
- [ ] The core names exactly `version`, `setup`, `cleanup`, `open-plans`, `retro` and `focus` as
      silent. A test reconciles every built tool, internal ones included: each silent name is an
      exposed tool, and no other tool is exempt except the `pr-review` alias.
- [ ] The core states the three checkpoints, the forward-only rule, the format with phase-label
      normalisation, the 60-character cap and its cut order, one call shape per host, the stop
      rule, and the single completion-report fallback line. A test pins each.
- [ ] `build-delegated-run.md` and `merge-gate-delegated-run.md` each carry the runner line,
      conditioned on a spawned runner, with an explicit statement that inline runs follow the
      ordinary phase rule. A test pins both parts.
- [ ] `triage`, `backlog-audit`, `capture` and `issue-buddy` each name their title subject, and
      a test pins the four lines.
- [ ] P-TTL points to the core and still forbids titles under an unattended envelope.
- [ ] Every touched `contextBudget` equals its measured size plus at most 10 lines, and
      `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass in CI
      order.

## Validation plan

- Rewrite `test/session-contracts.test.mjs` to check:
  - the router embeds the core eagerly, and no tool carries the lazy pair;
  - the core's line cap is at most 30 lines;
  - the silent list partitions the exposed tools, including the inverted former-silent
    assertions;
  - pinned sentences for each rule listed in the acceptance criteria;
  - both retired fragments are absent.
- Adjust `test/retro-contracts.test.mjs`, `test/unattended-planning-contract.test.mjs` and
  `test/model-tiers-contract.test.mjs`.
- Use the `node build.mjs` budget report for the 17 tools, and `pnpm test:distribution` for the
  router rendering in the portable archive and the delivery layout.
- No eval scenario and no post-merge acceptance run, per the user's decision; the user watches
  the behaviour in live use.
- Accepted evidence debt: all five behavioural eval suites load `src/SKILL.md`, and the iterate
  and merge-gate stamps hash the retired fragments. `pnpm eval <tool> verify` will report them as
  stale. Under `docs/adr/pragmatic-test-release-policy.md` that is reported debt, not a failure.

## Assumptions and open points

- Assumption and residual risk: the router stays in context for the whole tool run. Context
  compaction on Codex or T3 Code can summarise the `SKILL.md` body away mid-run. A missed
  checkpoint then fails silently again. The user's live observation is the agreed detection.
- Assumption: with forward-only and skip-identical, a run makes about one rename call per phase,
  which is cheap enough.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    3 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        2 |         1 |    0 |
| Testability     |        0 |         1 |    2 |
| Scope           |        0 |         3 |    1 |
| Maintainability |        0 |         2 |    2 |

### Findings

- Error cases, Critical: the planned prose pointer from the router to `session-rename.md` would
  dangle, because a fragment ships only when it is lazy-included. Incorporated: both fragments are
  retired into the core, and no runtime pointer remains.
- Scope, Important: `setup` does not read `session-rename.md`; its probe lives in
  `setup-rename-probe.md`. Incorporated, and the false claim in `architecture.md` is scheduled
  for correction.
- Architecture, Important: `build` and `merge-gate` own most phases in delegated-run fragments,
  and labels such as `5.5`, `4.1` and Phase 0 do not fit `N`. Incorporated: phase-owning
  fragments count, and labels are normalised.
- Maintainability, Important: 16 lines could not hold the contract. Incorporated: the cap is 30,
  and the plan names the deliberately dropped rules.
- Scope, Important: the user guides describe "once" titles. Incorporated into Affected files.
- Error cases, Important: loops would alternate titles. Incorporated as the forward-only rule.
- Testability, Important: the only check was one manual run. Decided by the user: no eval and no
  post-merge run, live observation instead.
- Architecture, Important (re-check): the phase-runner report the user chose cannot use
  `PROGRESS/1`. That channel allows one checkpoint per handoff and blocks nested workflow shapes
  (`subagent-progress.md:19-21`, `:66-72`). Decided in the deep review: the runner line is kept
  but conditioned on a spawned runner, with a fallback on return.
- Architecture, Note: the reversal of the #395 router decision is now stated with its cost, and
  the ADR update is mandatory.
- Architecture, Note: `autopilot` titles itself, and its unattended sub-runs stay silent.
- Security, Note: issue and PR titles are untrusted argument values, and the no-secrets and no-id
  rules stay in the core.
- Scope, Note: `host-pr-watch.md:40` names `session-rename`. Incorporated.
- Testability, Note: the P-TTL consent anchor in the unattended test needs a substitute in the
  core. Incorporated.
- Maintainability, Note: the per-host ownership notes are explicitly dropped.
- Error cases, Critical (deep review): an unconditioned "runner never renames" line would also
  silence today's inline `build` and `merge-gate` runs. Incorporated: the line applies only in a
  spawned runner.
- Architecture, Important (deep review): the runner decision contradicted itself across the
  Requirement, Approach, the acceptance criterion and an open point. Decided by the user: keep it
  conditioned; the open point was removed.
- Architecture, Important (deep review): forward-only was defined both per run and per tool, and
  the internal tools' status was undefined. Incorporated: per tool name, plus a re-apply on an
  inner tool's return, and the internal tools named with replaced exemption reasons.
- Scope, Important (deep review): after an inline inner run, the outer title could be lost.
  Incorporated as the re-apply rule.
- Scope, Important (deep review): "subject" was undefined and queue tools have no argument
  subject. Decided by the user: the current element (issue, goal or epic, captured description)
  is the subject.
- Maintainability, Important (deep review): a line cap without a width bound, and unnamed rules
  at risk. Incorporated: a 100-character width, plus the host-proof, catch-all and "unconfirmed"
  rules and the re-pointed setup-probe agreement test.
- Testability, Note (deep review): eval evidence goes stale. Accepted as reported debt.
- Maintainability, Note (deep review): the name `session-title-core` collided with the retired
  script. Renamed to `session-title-checkpoints`.
- Architecture, Note (deep review): context compaction can drop the router mid-run. Recorded as a
  residual risk.

## Open points

- No open points.

## Build completion

**Requirement:** Every tool with a subject retitles the session at its start and at every phase
start, in the format `<Reference> · <Subject> · <tool> <N>/<M>`; six tools stay silent.

**Architecture decisions:**

- The title contract is one eager 29-line fragment, `src/shared/session-title-checkpoints.md`,
  embedded in the router, so no tool depends on reaching a lazy pointer.
- `session-title.md` and `session-rename.md` are retired; their surviving rules are merged into the
  core, and setup's probe stays owned by `setup-rename-probe.md`.
- Phase runners report phase starts through `PROGRESS/1` only when spawned; inline runs follow the
  ordinary phase rule.
- Queue tools name their subject: `triage` the selected issues by reference (first plus `+N`),
  `issue-buddy` the issue currently being checked by reference, `backlog-audit` the goal or goal
  epic, `capture` the captured description.

**Affected files:** `src/SKILL.md`, the new core, the two deleted fragments, 21 tools (34 lazy
fences removed from 17, subject lines in 4), `build-delegated-run.md`,
`merge-gate-delegated-run.md`, `unattended-planning.md` (P-TTL), `host-pr-watch.md`; tests
`session-contracts`, `retro-contracts`, `unattended-planning-contract`, `model-tiers-contract`;
docs `architecture.md`, `build-system.md`, `session-retrospectives.md`, `getting-started.md`, and
the ADR `session-rename-butler.md` (amendment).

**Implementation details:** each of the 17 tools lost four always-loaded lines and its
`contextBudget` was lowered by four; `issue-buddy` and `backlog-audit` gained one budget line for
their subject line. The core defines the unattended envelope as `Run state: non-interactive`, so
tools described as unattended still title.

**Test results:** `pnpm agent:check`, `pnpm test` (7932 tests, 0 failures), `node build.mjs` and
`pnpm test:distribution` all exited 0 through `t3-project` on the final tree.

**Pending post-merge criteria:** none; the user observes titles in live use.

## Review findings

**Date:** 2026-12-08
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     7 |
| Open / Not implemented |     1 |

The open finding is a nit kept on purpose: the dated evidence log
`docs/developer-guide/codex-exec-unattended-evidence.md` still names the retired fragments as
loaded in that past run.
