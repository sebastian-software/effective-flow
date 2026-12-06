# Run baseline validation before introducing stale-artifact fixtures

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)
**Issue:** #931

## Requirement

Issue #931 was open at planning time, with no comments and no labels. It reports a false
validation failure from sebastian-software/dalo#1051 ("fix: honor CARGO_TARGET_DIR in validation
scripts").

- That PR verified a matrix of ad-hoc cases, including "stale binaries at the default path".
- That case placed a fixture at Cargo's default binary path (`target/…`).
- A later "default path" case, the baseline, then executed that fixture instead of a real build.
- Only a manual clean of the build artifacts let the baseline pass.

Effective Flow workers that validate a change get guidance for every ad-hoc case that **stages** a
file on purpose (a planted stale binary, a corrupt cache, a planted config) inside the checkout or
its configured build output:

1. **Order:** baseline and default-path cases run before any case that stages such a fixture.
2. **No in-place reversal:** when that order cannot hold, the fixture cases must run in a separate
   disposable checkout. A worker never creates one itself; it returns the need to its
   orchestrator.
3. **Repeatability:** running the affected cases twice in a row needs no manual cleanup between
   cases or runs.

The workflow is Feature (`effective-flow build`), not Bugfix. In this repository `src/**/*.md` is
the shipped product (AGENTS.md), and the change adds guidance that did not exist before. No
existing rule is being corrected.

## Outcome checkpoint

**Primary source:** sebastian-software/effective-flow, issue #931, planned against `origin/develop`
at `5d92fa8a`.
**Original outcome:** Effective Flow workers order and isolate staged-fixture validation cases so a
planted file in the checkout or its build output can never feed a later baseline or default-path
case, and the affected cases can be repeated without manual cleanup.
**Last evaluated attempt:** None.
**No-progress count:** 0
**Cumulative approach:** One owning shared fragment, loaded lazily by the validating workers, plus:

- the declared native-sidecar deltas;
- a contract test;
- a build-system guide line.

No workflow tool or configuration changes.
**Continuation decision:** None.

## Architecture decisions

- **One owning fragment, `src/shared/validation-case-order.md`.**
  - Several workers run ad-hoc verification cases: the validator, the test writer and the five
    implementers.
  - AGENTS.md "Writing prompt text" point 2 says to state a contract once, in its owning
    fragment, so each worker only points to it.
- **Scope: ad-hoc case sequences, staged fixtures, inside the checkout.** A staged fixture is a
  file that an ad-hoc case itself creates, replaces or deletes on purpose to set up a state. The
  rule covers it only inside the handed checkout or its configured build output directory, such
  as `target/`, `dist/`, `build/` or a configured `CARGO_TARGET_DIR`.
  - **Excluded: normal build output.** Output a build or test tool writes in its normal run does
    not count. Without this, nearly every run would fall under the rule, and the repeat would
    double ordinary suites.
  - **Excluded: paths outside the checkout.** Staging into `~/.cargo`, XDG config or a global
    cache would change state that other runs and sessions share. The worker does not stage there
    and returns the need to its orchestrator instead.
  - **Excluded: durable test suites.** A test runner may run cases in parallel or in any order, so
    a durable test can never rely on run order. Durable tests isolate their staged writes, which
    is the test owner's rule (see Ownership).
- **Lazy, with a trigger that names an action.**
  - The pointer fires when "you are about to stage a fixture file in the checkout or its build
    output". The worker recognizes it at the moment it plants the file and does not have to
    foresee which later case reads the path.
  - Because the action is concrete and rare, a `lazy-include` fits "Progressive disclosure beyond
    the router" in `docs/developer-guide/build-system.md`.
  - An eager include would cost lines on every run of seven workers.
- **Hosts are the workers that execute cases:**
  - `code-validator`, `test-writer`
  - `rust-implementer`, `nodejs-implementer`, `ui-implementer`
  - `generic-implementer`, `generic-product-implementer`

  Reviewers run no validation matrix. `e2e-tester` and `merge-conflict-resolver` stay out (see
  Assumptions).

- **No self-made isolation copies.** A worker never creates a copy, clone or worktree to reverse
  the order.
  - No handoff grants a write outside the handed checkout.
  - `code-validator` and `test-writer` run under Codex `workspace-write`.
  - A clone would drop the uncommitted work under test.
  - A file copy could carry ignored secrets.
  - When the order cannot hold, the worker keeps baseline-first if possible. Otherwise it returns
    the need for a disposable checkout to its orchestrator, as missing context or a scope
    expansion, with the cases involved.
- **Result handling per host type:**
  - **Implementers.** The matrix is their own work. A staging case that needs cleanup, or a failed
    second run, is a defect they fix before `DONE`, like a failing check under `pre-commit-gate`.
    If they cannot fix it, they return `ABORT` naming the case and the leftover path. They remove
    every fixture they staged before any commit.
  - **`code-validator` and `test-writer`.** They report it as an evidence gap with the leftover
    path, through their existing result contracts: the validator's "evidence gaps that remain" and
    the test writer's "remaining evidence gaps". It is never reported as passed.
- **Repeat versus the validator's run-once rule.**
  - The bounded repeat is the only rerun the fragment permits. It is an explicit exception to
    `code-validator`'s "Run each selected safe command once".
  - An environment signature still wins: no rerun.
- **No workflow tool changes.**
  - `refactor` and `maintain` run their Phase 2 "Baseline" before any implementation write.
  - Build's base attribution run uses its own `base-validation` worktree.
  - No `contextBudget` changes.
- **Ownership check covered both owners. It found no new relationship and no second copy.**
  - Order and repeat are not covered centrally. `effective-delivery`'s references contain no
    case-ordering or repeat rule, and "baseline comparison" and "worktrees" are Effective Flow
    orchestration in `docs/developer-guide/skill-ownership.md`.
  - Per-case isolation inside durable tests is owned by `effective-engineering`: its
    `references/cli-contracts.md` asks for "a unique temporary workspace per case" and warns
    against "leftover files", and it is the `delegate` owner of `test-writer`, `rust-implementer`
    and `nodejs-implementer`. The fragment refers to it and does not restate it.
  - The no-blind-clean rule is owned by `effective-delivery`: its `references/route-validation.md`
    says "Never delete generated output merely to make the post-validation diff clean". The
    fragment refers to it and keeps only "remove only fixtures you staged".
  - No skill recommendation and no `skill-ownership.json` entry.

## Affected files

| File                                                                                                                                                                                   | Description                                                                                                                                                                                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/validation-case-order.md`                                                                                                                                                  | New owning fragment: scope, order, no in-place reversal, bounded repeat, result handling per host type.                                                                                                                                                                                                                                                                                     |
| `src/agents/code-validator.md`                                                                                                                                                         | One `lazy-include` of `validation-case-order`, placed after its `validation-environment-unsupported` pointer, before "Minimal fallback".                                                                                                                                                                                                                                                    |
| `src/agents/test-writer.md`                                                                                                                                                            | The same pointer, placed after its `deferred-gate-return` pointer at the end of "Effective Flow constraints".                                                                                                                                                                                                                                                                               |
| `src/agents/rust-implementer.md`, `src/agents/nodejs-implementer.md`, `src/agents/ui-implementer.md`, `src/agents/generic-implementer.md`, `src/agents/generic-product-implementer.md` | The same pointer, placed directly after their `pre-commit-gate` include.                                                                                                                                                                                                                                                                                                                    |
| `scripts/compare-native-agent-baseline.mjs`                                                                                                                                            | At least three new body-delta entries in `EXPECTED_NATIVE_DELTAS`: one for the implementers' anchor, one for `code-validator` and one for `test-writer`. Each edit must match exactly one occurrence (`applyEdits`). Order them so they compose after the existing deltas they anchor on, following `code-validator-classify-only` and `test-writer-deferred-gate-return` (7cef2b67, #887). |
| `test/execution-profile-rendering.test.mjs`                                                                                                                                            | Pin one stdout line per new delta in the native-baseline proof output (around lines 540–591), and update the explanatory comment above it.                                                                                                                                                                                                                                                  |
| `test/validation-case-order-contract.test.mjs`                                                                                                                                         | New contract test (see Validation plan).                                                                                                                                                                                                                                                                                                                                                    |
| `docs/developer-guide/build-system.md`                                                                                                                                                 | Add `validation-case-order` to the "Mode-gated blocks are lazy" list under "Progressive disclosure beyond the router".                                                                                                                                                                                                                                                                      |

## Implementation details

### Approach

1. **Write `src/shared/validation-case-order.md`** as one `##` section of about 25–30 lines. It
   covers:
   - **Scope.**
     - A staged fixture is a file an ad-hoc case creates, replaces or deletes on purpose to set up
       a state, inside the handed checkout or its configured build output directory.
     - Normal build or test output is not a staged fixture.
     - Never stage outside the checkout (home directory, XDG config, global caches). Return that
       need to the orchestrator.
     - Durable tests isolate their staged writes per case under the test owner
       (`effective-engineering`) and never rely on run order.
   - **Order.** The marker sentence, verbatim: "Run every baseline and default-path case before
     any case that stages a fixture."
   - **No in-place reversal.**
     - If a staging case must run first, do not reverse the order in the handed checkout, and do
       not create a copy, clone or worktree yourself.
     - Return the need for a disposable checkout to the orchestrator, naming the cases.
   - **Bounded repeat.**
     - After the cases pass, run the staging cases plus the baseline and default-path cases they
       can affect once more, unchanged. Never a repository-wide suite.
     - The second run must pass with no cleanup between cases or runs. Each staging case removes
       what it staged.
     - This is the only rerun the fragment permits. An environment signature still means no
       rerun.
   - **Result handling.**
     - Implementers fix a leaky case or a failed second run before `DONE`. Otherwise they return
       `ABORT` naming the case and the leftover path. They remove staged fixtures before any
       commit.
     - `code-validator` and `test-writer` report it as an evidence gap with the leftover path,
       never as passed.
     - Remove only fixtures you staged. Broad cleaning follows `effective-delivery`.
2. **Add one pointer to each of the seven worker sources.** Use exactly this trigger:
   `when: you are about to stage a fixture file in the checkout or its build output`.
3. **Declare the native deltas.** Add the body-delta entries in
   `scripts/compare-native-agent-baseline.mjs` (see Affected files). Their expected pointer line
   must match what the build renders, in the same form as the existing pointer constants near
   lines 99–101. Pin the proof output in `test/execution-profile-rendering.test.mjs`.
4. **Add the fragment name** to the lazy list in `docs/developer-guide/build-system.md`.
5. **Add the contract test.**
6. **Run CI's order:** `pnpm agent:check`, `pnpm test`, `node build.mjs`,
   `pnpm test:distribution`. Then run `pnpm eval <suite> verify` for all five suites.

### Edge cases

- **Tool-owned baselines.** The Phase 2 runs of `refactor` and `maintain` already run before any
  change. The fragment applies only if one of their checks stages a fixture itself.
- **Durable test suites.** They are not bound by order, because a runner may run cases in parallel
  or in any order. They must isolate per case under the test owner.
- **Targeted validation scope** (`Validation: targeted`). The rule never widens a targeted run.
  The repeat covers only the targeted staging cases and the cases they affect.
- **A default path outside the checkout.** For example, a binary lookup in `~/.cargo/bin`. Do not
  stage there. Return the need to the orchestrator.
- **The repeat run exceeds the foreground limit.** The delegation mandate applies. The repeat run
  is not started and the result names it as not run. For implementers, the result is `ABORT`; for
  the validator and the test writer, an evidence gap.
- **The build tool already rewrites the staged path.** The case still counts as staging. The order
  still applies, because the baseline may not rebuild.
- **`code-validator` stages rarely.** Its Claude tool set has no Write or Edit, so staging happens
  only through Bash. It stays a host because the dalo-style matrix can come from a validation
  handoff as well.

## Acceptance criteria

- [ ] `src/shared/validation-case-order.md` exists and contains the marker sentence "Run every
      baseline and default-path case before any case that stages a fixture." (matched with whitespace
      normalized).
  - It contains the phrases "Never stage outside the checkout", "do not create a copy, clone or
    worktree yourself", "only rerun" and "never as passed".
- [ ] Each of the seven named worker sources has exactly one `lazy-include` of
      `validation-case-order` with the exact trigger
      `you are about to stage a fixture file in the checkout or its build output`. No other file under
      `src/agents/` or `src/tools/` references the fragment.
- [ ] The marker sentence, matched with whitespace normalized, appears in no `src/` file other
      than the fragment.
- [ ] After `node build.mjs`, every variant of the seven workers carries the pointer exactly once:
  - each base worker in native Claude, native Codex and portable output;
  - the five `-fast` implementer sidecars in both native targets;
  - every Codex tier variant: mechanical and deep for `code-validator` and `test-writer`, deep for
    the five implementers.

  The test derives the variant set from the native inventories, not from a hand-written list.

- [ ] `pnpm agent:check`, `pnpm test` (including the contract test and the native-baseline proof
      with every new delta declared and no undeclared difference) and `pnpm test:distribution` pass.
      The output of `pnpm eval <suite> verify` for all five suites is recorded in the PR.

## Validation plan

- **New contract test `test/validation-case-order-contract.test.mjs`.** Named invariant: the
  staged-fixture order and repeat rule has exactly one owning fragment, and every validating
  worker variant can reach it.
  - It checks:
    - the marker sentence and the four pinned phrases in the fragment;
    - the exact pointer and trigger in the seven sources;
    - the marker's absence elsewhere under `src/`, with whitespace normalized;
    - the pointer exactly once in every built variant, derived from the native inventories (the
      `variantsOf` pattern in `test/execution-profile-rendering.test.mjs`) plus the portable
      workers.
  - Its invariant comment states the limit: it catches a verbatim copy, not a paraphrase.
- **Native-baseline proof.** `scripts/compare-native-agent-baseline.mjs`, run by
  `test/execution-profile-rendering.test.mjs`, shows each new delta as declared.
- **CI order:** `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- **Behavioural eval evidence.** `build-context` seeds every agent as a portable worker
  (`evals/build-context/suite.config.mjs`), so expect freshness debt there. Run
  `pnpm eval <suite> verify` for all five suites and record the output in the PR. Do not
  re-record evidence in this change.

## Assumptions and open points

- Assumption: `e2e-tester` and `merge-conflict-resolver` do not build staged-fixture matrices.
  - `e2e-tester` runs browser tests and has no build-output fixtures in scope.
  - `merge-conflict-resolver` runs only established checks.
  - Adding the pointer to either later is a one-line change plus a native delta.
- Assumption: `base-validation` worktrees share no build output by default. A configured shared
  `CARGO_TARGET_DIR` counts as the checkout's configured build output.
- Assumption: if `effective-delivery` or `effective-engineering` later adopts the ordering or
  repeat rule, the next ownership check shrinks this fragment to a fallback and adds a `delegate`
  entry.
- Decision (batch): the repeat is a standing worker duty, limited to the staging cases plus the
  baseline and default-path cases they affect. The cheaper leftover-path check was rejected because
  it shows only that files are gone, not that a second run passes.
- Decision (batch): only the seven workers carry the rule.
  - Known gap: a matrix that an orchestrator runs inline, for example in an inline fallback, does
    not reach the pointer. The dalo#1051 PR body cannot show which case occurred.
  - If such a run recurs, add pointers at the inline validation sites of `build`, `fix`,
    `refactor` and `maintain`.
- Decision (batch): behavioural evidence is a stated gap under the pragmatic test and release
  policy. No eval scenario proves that a worker follows the rule; the checks are structural only.
  The implementing PR repeats this gap.
- Decision (deep review): implementers fix a leaky staging case or a failed second run before
  `DONE`, or return `ABORT` naming the case and the leftover path. They get no new report channel.
- Decision (deep review): workers never create their own isolation copy.
  - Known gap: no orchestrator yet creates the disposable checkout that a returned reversal needs.
    The issue's isolation requirement is met only as "never reverse in place, return the need".
  - If returned reversals occur in practice, plan the orchestrator-side recorded worktree for
    them.
- Decision (deep review): the scope covers only paths inside the checkout or its configured build
  output. Staging outside it is returned to the orchestrator.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         1 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    1 |
| Testability     |        0 |         2 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    1 |

### Findings

- Error cases, Important, incorporated after a decision:
  - Problem: implementers have no result section, only bare `DONE`/`ABORT`, so the planned
    "verification part of their DONE report" did not exist.
  - Adjustment: implementers fix a leaky case before `DONE` or return `ABORT` with the leftover
    path. The validator and the test writer keep their evidence-gap channel.
- Security, Important, incorporated after a decision:
  - Problem: the self-made isolation copy had no granted write authority and could drop
    uncommitted work or carry ignored secrets.
  - Adjustment: workers never create a copy and return the need to the orchestrator. The missing
    orchestrator-side checkout is a stated gap.
- Scope, Important, incorporated after a decision:
  - Problem: default config and cache paths outside the checkout cannot be isolated by a checkout
    copy, and staging there affects other sessions.
  - Adjustment: the scope is limited to the checkout and its configured build output.
- Error cases, Important, incorporated:
  - Problem: ordering cases inside a durable test suite is infeasible, because runners run cases
    in parallel or in any order.
  - Adjustment: the order rule now covers only ad-hoc case sequences, and durable tests isolate
    per case under `effective-engineering`.
- Error cases, Important, incorporated:
  - Problem: the repeat contradicted `code-validator`'s run-once and environment-signature
    no-rerun rules.
  - Adjustment: the repeat is the only permitted rerun, and an environment signature still wins.
- Testability, Important, incorporated:
  - Problem: the variant list missed the five implementers' Codex deep tier variants.
  - Adjustment: the acceptance criterion names all variants, and the test derives them from the
    inventories.
- Testability, Important, incorporated:
  - Problem: one delta entry cannot cover seven workers whose pointers sit at three different
    anchors.
  - Adjustment: at least three body-delta entries, with one pinned proof line each.
- Error cases, Note, incorporated: staged fixtures are removed before any commit.
- Testability, Note, incorporated:
  - Problem: the marker sentence differed from the approach text, and the marker check was
    fragile.
  - Adjustment: one wording in both places, whitespace-normalized matching, pinned phrases, and a
    stated paraphrase limit.
- Testability, Note, incorporated: the acceptance criteria now give one completion condition,
  including the recorded five-suite verify output and "exactly once" in built output.
- Scope, Note, incorporated: the fragment's size estimate was raised to about 25–30 lines.
- Maintainability, Note: claims about ownership, baselines, `base-validation` and the eval seeds
  were verified. No action needed.

### Review history (2026-12-06, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         3 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         1 |    1 |
| Testability     |        1 |         1 |    2 |
| Scope           |        0 |         2 |    0 |
| Maintainability |        0 |         0 |    1 |

#### Findings

- Testability, Critical, incorporated:
  - Problem: the undeclared native-sidecar delta would have failed the native-baseline proof.
  - Adjustment: the delta is declared in `scripts/compare-native-agent-baseline.mjs` and the proof
    output is pinned.
- Scope, Important, incorporated: scope and trigger cover only staged fixtures, not normal build
  output.
- Scope, Important, incorporated after a batch decision: the repeat is bounded to the staging
  cases and the cases they affect.
- Architecture, Important, incorporated: the ownership check covers `effective-engineering` and
  `effective-delivery`, and the fragment refers to both instead of restating them.
- Architecture, Important, incorporated: the trigger names the staging action alone.
- Architecture, Important, incorporated: no linked worktree of the handed checkout is used for
  isolation.
- Error cases, Important, incorporated: the reporting rule names a result channel per host type.
- Testability, Important, incorporated: the `build-context` eval debt is expected, and all five
  suites are verified.
- Error cases, Note, incorporated after a batch decision: inline orchestrator matrices are a
  stated gap.
- Testability, Note, incorporated: the acceptance criteria pin the trigger and a marker sentence
  and count pointers across variants.
- Testability, Note, incorporated after a batch decision: behavioural evidence is a stated gap.
- Maintainability, Note, incorporated: the build-system lazy list gains `validation-case-order`.

## Open points

- No open points.

## Build completion

**Requirement:** Workers that validate a change run every baseline and default-path case before any ad-hoc case that stages a fixture in the checkout or its build output. Each staging case restores what it changed, a bounded repeat run proves this, and a leak returns `ABORT` (implementers) or an evidence gap (`code-validator`, `test-writer`), never a pass. Implemented as planned, continuing on plan pull request #932.

**Architecture decisions:** As planned. One owning fragment, `src/shared/validation-case-order.md`, is reached through one `lazy-include` pointer with the trigger `you are about to stage a fixture file in the checkout or its build output` in the seven workers. No tool, no other agent and no shared fragment references it. Ownership stays layered: durable-test isolation points to the owning test skill (`effective-engineering`, or `effective-web` for browser tests), broad cleaning to `effective-delivery`.

**Affected files:** `src/shared/validation-case-order.md` (new), `src/agents/{code-validator,test-writer,rust-implementer,nodejs-implementer,ui-implementer,generic-implementer,generic-product-implementer}.md`, `scripts/compare-native-agent-baseline.mjs`, `test/validation-case-order-contract.test.mjs` (new), `test/execution-profile-rendering.test.mjs`, `test/compare-native-agent-baseline.test.mjs`, `docs/developer-guide/build-system.md`.

**Implementation details:**

- The native-baseline proof declares three body deltas: `code-validator-validation-case-order`, `test-writer-validation-case-order` and `implementer-validation-case-order` (the five implementers and their five `-fast` sidecars).
- Review hardening of the fragment:
  - Cleanup means restoring the state a case found, not only removing files.
  - Fixtures are restored before any result, `ABORT` included.
  - "Staging" is defined as planting a file, never git staging.
  - A repeat that cannot run in the foreground counts as not run.
- Deviation from the affected-files list: `test/compare-native-agent-baseline.test.mjs` pins the list of declared delta IDs and gained the three new ones.
- No `contextBudget` changed: only agents gained a pointer.

**Test results:**

- Full `pnpm test` before the review incorporation: 7883 tests, 7786 passed, 96 skipped, 1 failed. The failure was the pinned delta-ID list in `test/compare-native-agent-baseline.test.mjs:104`, fixed afterwards.
- After the incorporation and the fix:
  - Passed: `pnpm agent:check`.
  - Passed: `test/compare-native-agent-baseline.test.mjs`, `test/validation-case-order-contract.test.mjs` and `test/execution-profile-rendering.test.mjs`, 44 tests, 0 failures.
  - Passed: `node build.mjs` and `pnpm test:distribution`.
- Not executed: a second full `pnpm test` after the incorporation (about 65 minutes under load). CI runs the full suite on the pull request.
- `pnpm eval <suite> verify` for all five suites: exit 0 and no integrity blockers each. The evidence debt (stale or absent scenarios) predates this change.

**Pending post-merge criteria:** None declared.

## Review findings

**Date:** 2026-12-06
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     8 |
| Open / Not implemented |     0 |
