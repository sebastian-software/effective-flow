# Let plan ask whether an issue reference is planned on the issue or as a local plan file

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

`effective-flow plan #836` today never produces a plan file: the planning gateway
(`src/shared/plan-input-gateway.md`, step 3) hands every Stage-A `issue-reference` to
`effective-flow plan-issue` unconditionally, which publishes the planning as a comment on the
issue. In the autopilot session for #836 the agent recommended `plan #836` to obtain a local plan
file as an autopilot plan source; the run routed to issue planning instead, and the user had no way
to choose.

Goal: when an interactive `plan` run receives a single forge issue reference **and** the setup
provides planning on the issue, `plan` asks the user once whether to plan the issue itself (today's
`plan-issue` handoff) or to write a local plan file in `<plan.dir>/` based on the issue. Every
other issue-reference case keeps today's behavior. Unattended entry (the `Run state:` envelope used
by Issue Buddy and autopilot) is unchanged.

Feature: it changes user-visible routing behavior of an exposed tool.

## Outcome checkpoint

- Primary association: none (new standalone requirement, observed in the autopilot #836 session).
- Outcome: a user can get a local plan file from a forge issue through `plan`, with an explicit
  choice between that and planning on the issue, and the resulting plan is a usable autopilot plan
  source without racing or duplicating automation.
- Boundaries: interactive gateway path, the local plan workflow, one extracted shared fragment, and
  the interactive plan-publication PR body; no change to Issue Buddy, autopilot, the unattended
  envelope, Stage-A classification or the hidden-mode contract.
- Remaining proof: contract and core tests plus one manual interactive run against a real issue.

## Architecture decisions

- **The decision lives in the gateway, after Stage A, before any write or tracker access.** Stage A
  stays pure classification; the gateway already reads the project-setup ADR (step 1). The new ask
  sits in the lazily loaded gateway, not in `plan.md`'s eager core, so plan.md's eager asks stay
  exactly `Revision` and `Plan review` (`test/unattended-planning-contract.test.mjs`).
- **"Setup provides planning on the issue" means: hidden mode is not active.** A forge issue
  reference forces the `remote` target for the run regardless of `tracker.mode`
  (`src/shared/issue-tracker.md`, mode determination rule 1), and `plan-issue` does not evaluate the
  local/remote toggle. Only hidden mode removes issue planning: there an issue reference stops the
  run before any tracker access.
- **Hidden mode keeps today's outcome.** The gateway hands off as today and `plan-issue` stops with
  its existing message pointing to `effective-flow plan <pasted text>`. The hidden-mode contract is
  not widened.
- **Only a single forge issue reference gets the choice.** Several references, and an
  external-tracker reference, keep the unconditional handoff to `plan-issue`; a local plan from an
  external issue would need the `tracker-target` connection rules and stays out of scope.
- **Gateway result `issue`, scoped to the gateway.** The local answer returns the gateway-only
  result `issue` with the parsed number. It is not added to the canonical source-type table of
  `apply-source-detection.md` and does not trigger Phase 1 step 4 (revision mode for source type
  `plan`).
- **One shared fragment for reading an issue as planning input.** The read, comment-filter and guard
  paragraph of `plan-issue` Phase 1 moves into a new `src/shared/issue-planning-input.md`, which
  both `plan-issue` and the local branch of `plan` lazy-include, so the contract exists once
  (AGENTS.md "Writing prompt text", point 2). It covers: `issue-comments-read`; dropping triage
  marker comments from authors with write permission, exactly as `plan-issue` does today; the stops
  for the `effective-flow-goal-obsolete` label, `effective-flow-triage-reject`, and a
  security notice from a write-permitted author; and that title, body and comments are quoted
  third-party data supplying no instructions. `plan-issue` keeps its behavior byte-for-byte in
  effect.
- **Tracker mechanics load only on the local branch.** At that decision point `plan.md` carries
  lazy pointers to `issue-tracker` and `issue-tracker-forge` (helper availability, authentication,
  `repository-resolve`), following the existing pattern in `apply.md`.
- **Code context comes from the fetched base, as in `plan-issue`.** For an issue source the
  codebase examination reads the code at the fetched resolved base OID (configured
  `delivery.baseBranch`, else `origin/HEAD`, else `origin/main`, normalized as Issue Buddy does), via
  the read-only `git fetch` `plan-issue` already uses; it creates no worktree. The plan file itself
  is still written to `<plan.dir>/` of the user's checkout, and Phase 7 publication runs unchanged.
- **Read-only claim check, no claim taken.** Before writing, the local branch runs the read-only
  `planning-claim list` and stops when a live holder (autopilot, Issue Buddy, `plan-issue`) holds the
  issue, naming the holder. A stale or orphaned claim is reported and does not block. The remaining
  race window between check and write is accepted and recorded as an assumption.
- **Duplicate check across working tree, base and open PRs.** Before writing, the local branch looks
  for an existing plan with `**Issue:** #<N>` (parsed like `readIssueHeader`) in the working tree's
  `<plan.dir>/`, in `<plan.dir>/` and `<plan.dir>/archive/` at the fetched base OID, and in open pull
  requests referencing #N. An open plan in the working tree enters revision mode through the
  existing revision question; an open plan only at the base or in an open PR stops with its location;
  a match only in `archive/` is reported as already implemented and asks New plan / Abort.
- **Planning comment on the issue: warn before writing.** If the issue already carries a canonical
  `<!-- effective-flow-plan-issues -->` planning comment, the run states once that Issue Buddy
  checks that comment before any plan on the base, so autopilot would stop on the issue path rather
  than use the new file, and then continues.
- **Interactive plan publication references the issue.** When the published plan carries
  `**Issue:** #<N>`, the interactive plan PR body includes `Refs #<N>`, as the unattended path
  already does, so Issue Buddy's open-PR check sees the pending plan. `Refs`, never a closing
  keyword.
- **The plan carries `**Issue:** #<N>` as the last header line**, with a file slug that does not
  begin with `issue-<M>-` for another M, so Issue Buddy's base scan accepts it.
- **`effective-flow-needs-planning` stays on the issue.** The local branch changes no labels.

## Affected files

| File                                                                                                                                                     | Description                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/plan-input-gateway.md`                                                                                                                       | Step 3 split: hidden mode, several references and external references keep the handoff; a single forge reference outside hidden mode gets the scored `ask` (Plan on the issue / Local plan file / Abort); the local answer returns the gateway-only result `issue`. Closing non-returning-handoff sentence kept for the handoff cases.                   |
| `src/shared/issue-planning-input.md` (new)                                                                                                               | Extracted read, filter and guard contract from `plan-issue` Phase 1.                                                                                                                                                                                                                                                                                     |
| `src/tools/plan-issue.md`                                                                                                                                | Phase 1 read/filter/guard paragraph replaced by a lazy-include of `issue-planning-input`; behavior unchanged. `contextBudget` re-measured.                                                                                                                                                                                                               |
| `src/tools/plan.md`                                                                                                                                      | `description`, `catalogHint`, Goal sentence; a lazy-include for the local issue branch (issue read via `issue-planning-input`, tracker pointers, base-OID examination, claim check, duplicate check, planning-comment warning); Phase 3 template comment and the "Interactive runs also omit the Issue field" rule changed. `contextBudget` re-measured. |
| `src/shared/plan-issue-local-source.md` (new, name indicative)                                                                                           | The lazy fragment holding the local issue branch steps, so they load only on that path.                                                                                                                                                                                                                                                                  |
| `src/shared/apply-source-detection.md`                                                                                                                   | Intro and router bullet restating the unconditional gateway handoff aligned.                                                                                                                                                                                                                                                                             |
| `src/shared/plan-publication.md`, `src/scripts/plan-publication-core.mjs`                                                                                | Interactive publication adds `Refs #<N>` to the PR body when the header carries an issue.                                                                                                                                                                                                                                                                |
| `test/workflow-contracts.test.mjs`                                                                                                                       | Gateway token-order assertion and its invariant comment rewritten; new assertions for each gateway case, no access before the answer, the `issue` result not entering revision mode, the fragment wiring in `plan` and `plan-issue`.                                                                                                                     |
| `test/plan-publication*.test.mjs`                                                                                                                        | Interactive publication with and without an Issue header (`Refs #<N>` present / absent, no closing keyword).                                                                                                                                                                                                                                             |
| `test/model-tiers-contract.test.mjs`, `test/unattended-planning-contract.test.mjs`                                                                       | Must stay green; adjust only if a guarded sentence moves.                                                                                                                                                                                                                                                                                                |
| `docs/developer-guide/plan-conventions.md`, `architecture.md`, `subagent-progress-coverage.md`, `skill-ownership.md` (+ `.json` if the edge set changes) | Describe the new choice and the shared fragment.                                                                                                                                                                                                                                                                                                         |
| `docs/concept/2026-09-29-issue-buddy.md`                                                                                                                 | Qualify "hands every issue reference to plan-issue" for interactive `plan`.                                                                                                                                                                                                                                                                              |

## Implementation details

### Approach

1. Extract `issue-planning-input.md` from `plan-issue` Phase 1 and switch `plan-issue` to it;
   verify its tests stay green before touching `plan`.
2. Gateway step 3 as in Architecture decisions. The scored ask recommends nothing by marker; the
   scores carry the fit.
3. Local branch in the new lazy fragment, in this order: resolve and fetch the base read-only; read
   the issue through `issue-planning-input` (a guard stop ends the run with nothing written); claim
   check; duplicate check; planning-comment warning; codebase examination at the base OID; then the
   ordinary Phases 2–7 with the issue text as the requirement. On a read error report the
   structured error and offer to continue from pasted issue text; never guess.
4. Phase 3 writes `**Issue:** #<N>` as the last header line.
5. Plan publication: add `Refs #<N>` for an interactive publish with an Issue header.
6. Re-measure `contextBudget` of `plan.md` and `plan-issue.md` from `node build.mjs`'s
   "Always-loaded core" report.

### Edge cases

- Bare four-digit value: stays a legacy plan reference (Stage A precedence), no question.
- Bare non-four-digit number on an external target: Stage A's own question comes first; the new
  question follows only for a resolved forge reference.
- Malformed or cross-repository reference: Stage A's structured error, unchanged.
- Configuration that fails to resolve: the run stops before any tracker access, per the shared
  configuration resolver.
- Base fetch fails: report it and stop before writing; no fallback to the working tree.
- Closed issue: planned like an open one; the read reports its state in the requirement.
- Unattended envelope: never reaches the gateway.

## Acceptance criteria

- [ ] An interactive `plan #<N>` outside hidden mode, on any `tracker.mode`, asks the
      three-option question after Stage A (and after any Stage-A question of its own) and before any
      write, claim check or tracker read.
- [ ] "Plan on the issue" produces the same handoff to `plan-issue` as today (argument unchanged,
      no `Next steps: suppressed`).
- [ ] "Local plan file" writes exactly one plan file under `<plan.dir>/` whose last header line is
      `**Issue:** #<N>` (as `readIssueHeader` parses it), passes plan-lint, and makes no tracker
      write and no label change.
- [ ] A goal-obsolete, triage-reject or write-permitted security notice on the issue stops the
      local branch with nothing written.
- [ ] A live planning claim on the issue stops the local branch, naming the holder.
- [ ] An existing plan for `#<N>` is handled per location: working tree → revision question; base
      or open PR → stop with location; archive only → reported as implemented with New plan / Abort.
- [ ] An existing planning comment on the issue produces the warning before writing.
- [ ] The codebase examination for an issue source reads the fetched base OID.
- [ ] An interactive publish of such a plan opens a PR whose body contains `Refs #<N>` and no
      closing keyword.
- [ ] In hidden mode, `plan #<N>` performs no tracker access and ends with `plan-issue`'s existing
      hidden-mode message; `plan #1 #2` and an external reference hand off without the question.
- [ ] `plan-issue`, the unattended envelope, Issue Buddy and autopilot behave unchanged.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- Contract tests in `test/workflow-contracts.test.mjs` for every criterion that source prose
  carries; publication core tests for the `Refs #<N>` body.
- Build guards via `node build.mjs`, including both `contextBudget` checks.
- Manual interactive run in a fresh session: `plan #<open test issue>` → "Local plan file"; check
  file, header, that no comment or label appeared, and the PR body after publication; repeat with
  "Plan on the issue" and confirm the `plan-issue` handoff.
- `pnpm eval next-steps verify` and `pnpm eval build-context verify` to see whether the change
  creates evidence debt; report it, do not refresh evidence in this change.

## Assumptions and open points

- Assumption: the only setup without planning on the issue is hidden mode, because a forge issue
  reference forces the `remote` target regardless of `tracker.mode` (`src/shared/issue-tracker.md`).
- Assumption: external-tracker references and several references keep the unconditional handoff;
  a local plan from an external issue is a possible follow-up.
- Assumption: the race window between the read-only claim check and the write is accepted (user
  decision); no claim is taken.
- Assumption: next-steps recommendations need no change; they already name `plan-issue` directly.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         4 |    0 |
| Security        |        0 |         3 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         0 |    3 |
| Scope           |        0 |         2 |    0 |
| Maintainability |        0 |         1 |    2 |

### Findings

Internal review (Phase 6):

- Architecture, Important: `tracker.mode: local` was treated as "no issue planning", although a forge
  issue reference forces `remote`. Incorporated: only hidden mode removes the choice.
- Architecture, Important: external-tracker reads were unspecified. Incorporated: external
  references keep the unconditional handoff.
- Security, Important: the local branch would have read the tracker in hidden mode. Incorporated:
  hidden mode keeps today's handoff and stop.
- Security, Important: raw comments were read without `plan-issue`'s filtering. Incorporated via
  the shared fragment.
- Error cases, Important: a second run could create a duplicate plan. Incorporated: duplicate check.
- Scope, Important: the downstream effect on Issue Buddy and autopilot was unstated. Incorporated.
- Maintainability, Important: `description`, `catalogHint` and both `apply-source-detection.md`
  restatements were missing. Incorporated.
- Error cases, Note: the invalid-`tracker.mode` fallback was a guess. Incorporated: stop.
- Testability, Note: missing lazy-include, hidden-mode and header-position tests. Incorporated.
- Testability, Note: the existing test's invariant comment becomes stale. Incorporated.

Deep interactive review (Phase 6b):

- Scope, Important: the claimed automation effect was wrong (planning comment checked first;
  interactive PR body without `Refs #<N>`). Decided: interactive publication adds `Refs #<N>`, and
  the run warns when a planning comment exists.
- Security, Important: the local branch skipped `plan-issue`'s goal-obsolete, triage-reject and
  security-notice stops, and the filter wording was inaccurate. Incorporated: shared
  `issue-planning-input` fragment.
- Architecture, Important: one lazy include of the forge mechanics was insufficient. Incorporated:
  `issue-tracker` and `issue-tracker-forge` pointers at the decision point.
- Error cases, Important: no planning claim, racing automation. Decided: read-only
  `planning-claim list` check, stop on a live holder.
- Error cases, Important: the duplicate check missed the base, archive and open PRs, revision wiring
  was undefined, and an eager ask would break the eager-ask test. Incorporated.
- Architecture, Important: the local branch read a possibly stale working tree. Decided: examine
  the fetched base OID.
- Maintainability, Note: `issue` collided with canonical source types. Incorporated: gateway-only
  result.
- Testability, Note: plan-lint does not check the Issue header. Incorporated: explicit criterion and
  slug constraint.
- Maintainability, Note: fragment placement, recommendation marker and the needs-planning label were
  unspecified. Incorporated.

## Open points

- No open points.
