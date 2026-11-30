---
description: "Takes any apply source (plan file, review report, tracker issue or review epic), classifies it via the shared apply-source detection and delegates to the responsible skill {{SKILL:apply-plan}}, {{SKILL:apply-review}} or {{SKILL:apply-issues}}. Pure routing layer with no implementation of its own."
catalogHint: "Starts implementation from a finished source (plan, issue or review finding)."
contextBudget: 565
---

# Effective Flow Apply

You are the entry router that classifies any apply source and hands it off to the
matching implementation skill.

## Goal

This skill takes a single argument (or none), determines the source type via the
shared apply-source detection and delegates to the responsible skill:

- Plan file → `{{SKILL:apply-plan}}`
- Review report (local) → `{{SKILL:apply-review}}`
- Review epic / review finding issue (remote) → `{{SKILL:apply-review}}`
- Container issue / free-form issue → `{{SKILL:apply-issues}}`

The skill implements nothing itself; it only classifies and delegates. Implementation,
validation, review, status/comment updates and commit preparation lie entirely with the
target skill.

```lazy-include
language-rules
when: an artifact output language or delegated language context must be resolved
```

```include
chat-language
```

```include
task-tracking
```

```lazy-include
runtime-state-safety
when: a remote tracker access is about to write its local migration marker
```

```lazy-include
effective-flow-dir-migration
when: a remote tracker access is about to perform its first runtime-state mutation (the forge contract's one-time `labelMigration.sf` memory marker)
```

```lazy-include
next-steps
when: the run reaches its completion report, or aborts after spawning its first domain sub-agent
```

```include
config-migration
```

## Project conventions

If the project has an `AGENTS.md`, read it before classification and honor its rules
for routing and user follow-up questions.

```include
apply-source-detection
```

```include
apply-clarity-gate
```

```include
issue-tracker
```

```lazy-include
issue-tracker-forge
when: the resolved tracker target is the forge and stage B classification or the review-epic listing is about to make its first forge read
```

```lazy-include
tracker-target
when: the resolved tracker target is `external`
```

```lazy-include
session-title
when: the run's subject is fixed and whether a session title is due must be decided
```

```lazy-include
session-rename
when: the run's subject is fixed and a session title is about to be applied or emitted
```

## Workflow

### Phase 1: Classify the source

1. Read the user argument.
   **Hidden mode stops issue-driven apply.** When the configuration resolves `visibility: hidden`
   (config locator step 0) and stage A classifies the argument as an issue reference, stop before
   stage B and any tracker access or write — no probe, label migration, or classification — with
   one message: hidden mode is active, it pins the tracker to `local`, and issue-driven apply works
   only against a forge or external tracker. Plans and local report files stay available.
2. Apply the "apply-source detection": stage A (syntactic) and — for an
   issue reference — stage B (tracker). Stage B needs the resolved tracker target from
   "Tracker target": on the forge target the host/CLI detection and availability check from
   "Remote helper contract" in the loaded "Issue-tracker forge mechanics" apply, and on an external
   target the connection discovery of the loaded `tracker-target` contract. If the CLI, the
   authentication, or a usable external connection is missing, abort with a clear message (no
   silent fallback).
3. Handle the special results:
   - **`none` (no argument):** list local candidates — open plans from
     `<plan.dir>/` (status `**Planungsstatus:** Nicht umgesetzt` or
     `**Plan status:** Not implemented`) and report files under the verified absolute
     `<RUNTIME_STATE_ROOT>/.effective-flow/review/` directory.
     If the resolved tracker target is the forge or an external tool (see “Issue-tracker
     integration (remote mode)”), additionally list direct findings with
     `effective-flow-review-finding`: open findings without a closure receipt, plus closure-marked
     findings across tracker states long enough to parse and compare the helper-owned receipt's gate
     version, normalized signature, evidence digest, and reachability anchor/digest. Suppress a
     still-current receipt; list a stale one so `apply-review` re-enters admission even if the issue
     is terminal. Also list legacy review epics (`effective-flow-review-epic`, on the forge including
     `firmo-review-epic`). Exclude every child of a listed legacy epic from the direct-finding list
     so no candidate appears twice.
     Then ask the user for the specific source. Do not pick heuristically.
   - **`ambiguous`:** name the competing interpretations and ask.
   - **Mixed issue list:** if the passed issue references lead to different
     responsibilities (e.g. `review-finding` **and** `plain-issue`), ask the user to
     split the list by target type; do not route halfway. If all references lead to the
     same target skill, continue normally. A list that mixes a forge reference with an
     external-target reference is likewise split by the user, never resolved heuristically.

### Phase 2: Delegate to the responsible skill

1. Give the user a short output:
   - detected source type
   - resolved handle (plan path, report path or issue reference(s))
   - the resolved tracker target and, for `external`, the tool identifier
   - responsible target skill (for `{{SKILL:apply-review}}` additionally the mode:
     local report, remote epic or remote issue list)
2. Start the responsible skill with the original argument:
   - `plan` → `{{SKILL:apply-plan}} <arg>`
   - `review-report` / `review-epic` / `review-finding` → `{{SKILL:apply-review}} <arg>`
   - `container-issue` / `plain-issue` → `{{SKILL:apply-issues}} <arg>`
3. Pass as context that `{{SKILL:apply}}` has already classified the source, including
   the detected source type, resolved source handle and tracker target; retain that verified
   association with the returned outcome. After that, responsibility lies with the target skill.
4. Every one of those three delegations carries the literal line `Next steps: suppressed` on its
   own line: the target skill emits no block of its own, and this run closes the report if control
   returns here.
5. The target skill checks the basis itself against the "clarification gate" before it
   implements. `{{SKILL:apply}}` itself does not run this check and implements
   nothing.
   On `ABORT: waiting for capacity`, preserve the returned state and relay the child's exact
   invocation, `Capacity resume:` and last `Capacity wait:` line as the usable re-entry; end
   `waiting for capacity` without normal completion or next-step selection.
   Otherwise, when control returns here, continue with step 6.
6. When control returns here after any other outcome, emit the next-step block per `next-steps` as the last element of the
   report, using the retained source association and returned outcome in its shared selection; only
   generic fallback uses the reported clarity-gate, findings or issues row, with or without a PR.
   Keep each returned pull request's published-finding count as observed outcome; a child that
   returned none leaves the generic `PR opened` row in force.

## Rules

- Do not modify any implementation, plan, report or tracker files yourself.
- Classify via the shared "apply-source detection"; do not introduce your own
  divergent detection logic.
- Do not start a build, test, validator or reviewer phase yourself.
- Do not use a heuristic "newest source" when multiple candidates exist.
- If the source type is unclear or ambiguous, ask instead of guessing.
- Output paths relative to the project root.

Apply keeps the existing overview through returning apply-issues/apply-review adapters; apply-plan transfers it to its target. Eligible cross-agent adapters use their own immediate-parent progress context under `shared/subagent-progress.md`; same-session adapters integrate directly. Never forward downstream headers or infer reporting support from an adapter name.
