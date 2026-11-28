# Accept the T3 transport in Autopilot preflight and every chain delegation site (portable build)

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

Issue #836 (child slot `child-03` of #832) asks that the portable build let Autopilot, Issue Buddy
and every workflow an Autopilot run reaches select the T3 delegation transport from
`src/shared/t3-delegation-transport.md` wherever they today require a built-in sub-agent mechanism.
A scored run on T3 Code with native spawn tools unavailable then continues instead of stopping at
preflight, while scored steps still never run inline. Route selection lives once, in the delegation
rule plus `model-selection`; site text changes only where it hard-codes a native mechanism.

The prerequisite contract (#835) is merged on `origin/develop` as `64a2ed7e` (#865): the transport
fragment, the `transport: "t3-delegate"` request of `model-selection.mjs select`, the T3 model pins
and the ADR `docs/adr/t3-delegate-task-transport.md`. This plan consumes that contract and does not
restate it.

Workflow recommendation: **Feature**, because it adds a new capability (a second delegation route
in the portable target), new recorded state (`delegationRoute`) and a new build placeholder.

## Outcome checkpoint

**Primary source:** GitHub issue #836 in `sebastian-software/effective-flow`, parent #832.
**Original outcome:** On a portable install running under T3 Code without native spawn tools, an
Autopilot run with a plan source passes preflight and every chain worker spawn has one recorded
route; an issue source stops early and names #837 until `child-04` lands; native Claude and native
Codex Markdown output stays byte-identical and carries no new transport text.
**Last evaluated attempt:** none.
**No-progress count:** 0
**Cumulative approach:** fresh baseline.
**Continuation decision:** none.

## Architecture decisions

- **One portable-only placeholder family carries all site wording.** The build has no
  target-conditional text mechanism, and every affected site lives in a source shared by all three
  targets. A new inline placeholder `{{PORTABLE_ROUTE:<key>}}` renders to the empty string in
  `dist/claude` and `dist/codex` and to a keyed sentence in `dist/portable`. The source keeps the
  existing native wording literally and appends the placeholder directly after the sentence it
  widens, with no separating space in the source; each portable sentence starts with its own space.
  Native Markdown output is therefore byte-identical by construction. Decided with the maintainer in
  this planning run; it realizes the issue's "site text names the shared rule instead" as "site text
  is extended, in the portable target only, by a sentence naming the shared rule". The issue's "no
  new build directive" applies to the `PORTABLE_WORKER_DELEGATION` injection, which stays a plain
  injection. `{{BUILD_TARGET}}` was considered and rejected: it renders text in native output.
- **The keyed sentences live in one table in `build-lib.mjs`** (beside `PORTABLE_WORKER_DELEGATION`),
  e.g. `PORTABLE_ROUTE_TEXT`, each entry with its owning source and a length cap. Keys:
  `autopilot-preflight` (`src/tools/autopilot.md`), `issue-buddy-preflight` and
  `issue-buddy-plan-run` (`src/tools/issue-buddy.md`), `issue-buddy-autopilot-route`
  (`src/shared/issue-buddy-autopilot.md`), `scored-decisions-route`
  (`src/shared/scored-decisions.md`), `pr-body-draft` (`src/tools/pr.md`), `investigation-explore`
  (`src/shared/investigation-method.md`), `delegation-mandate` (`src/shared/delegation-mandate.md`).
  The placeholder resolves in `transformRefs` beside `{{BUILD_TARGET}}` (`build-lib.mjs`). The guards
  (unknown key, unused key, key outside its owning source, sentence over its cap) scan the raw
  `src/**` files, because eager includes inline a fragment's placeholder into every consumer before
  rendering. Every sentence names `shared/t3-delegation-transport.md` as a plain path pointer.
- **Worker leaves only.** The transport fragment covers worker leaves and analysis fan-out, never a
  whole-workflow hand-off, and requires a top-level orchestrator. The injection and the
  `delegation-mandate` sentence say so explicitly: a workflow hand-off (`merge-gate` → `iterate`,
  `merge-gate-delegated-run`, `build/delegated-run`, `issue-buddy/plan-run`) keeps its own mechanism.
  The `delegation-mandate` sentence renders empty when the including source is a worker contract
  (`src/agents/*.md` → portable `workers/`), because a worker never starts anything through the
  transport.
- **The route is selected once per run, recorded and bound.** Autopilot selects it at preflight
  step 4 (`native`, else an eligible T3 transport as `t3-delegate`, else the existing stop) and
  passes it to `run-init`; `run-check` and `run-close` return it. In the portable target, the
  `scored-decisions` "Recognition" sentence binds every spawn of a workflow that received a verified
  `run-check` to that `delegationRoute`; Issue Buddy invoked by Autopilot takes it from its own
  `run-check` and passes it unchanged to `pass-open`. A standalone portable Issue Buddy pass selects
  it itself before `pass-open`; the portable step-10 sentence names this as the one deliberate
  exception to "Perform these checks in this exact order". Later availability changes never switch
  the route. A T3 completion wake resumes the same run, phase and task, with the retained selected
  target and decision budget. Before dispatching another worker, use the same recorded route. The
  route does not qualify an individual model or relax the shared transport's eligibility,
  completion or evidence rules. Apply its mismatch and unavailable outcomes at the original site.
- **An issue source stops early under `t3-delegate`.** Issue Buddy Phase 4 is a delegated workflow
  orchestrator, which the transport cannot carry. The portable autopilot step-4 sentence therefore
  stops an issue source under `t3-delegate` before `run-init` (no claim, no ledger), naming #837
  (`child-04`); a plan source continues. The portable `issue-buddy-plan-run` sentence states that
  under `t3-delegate` this site has no route: a pass-level environment stop per Phase 0 step 10,
  before the Phase 4 snapshot and any dispatch, never the child-returned `NESTED_SPAWN_UNAVAILABLE`.
  Both sentences are removed by #837.
- **Helpers default to `native`.** `delegationRoute` is optional input to `run-init` and `pass-open`
  and defaults to `native`, so native prose, which never names it, records a correct value.
  `pass-report` returns the pass record's route so the stored value has a reader. Only an absent
  field means legacy `native`. Reject a present invalid value, including `null`, at both the
  creation and route-consuming read boundaries; do not treat corrupt state as permission to spawn
  natively. Keep the separate lenient recovery path available for cleanup.
- **Guard phrases are kept.** The portable injection and the portable `{{WORKER_RESOLUTION}}`
  rendering keep the literal phrase `built-in general-purpose subagent mechanism` checked by
  `build.mjs` (portable guard), `scripts/distribution-smoke.mjs` and `test/build-lib.test.mjs`; the
  route rule is appended, not substituted.
- **Runtime proof belongs to #832.** End-to-end evidence that a portable Autopilot run on T3 Code
  completes a worker through `delegate_task` is part of the parent's end-to-end acceptance, as
  recorded with #834/#835; this slice proves the static contract only.

## Affected files

| File                                                             | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `build-lib.mjs`                                                  | Add `PORTABLE_ROUTE_TEXT` (key → owner, sentence, length cap) and resolve `{{PORTABLE_ROUTE:<key>}}` in `transformRefs` (empty for native targets and for worker-contract contexts); replace the built-in-only stop sentence of `PORTABLE_WORKER_DELEGATION` with the route rule (worker leaves only) and a pointer to `shared/t3-delegation-transport.md`; export what the new tests need (e.g. `includeClosure`, or a closure helper over `collectIncludeNames`). |
| `build.mjs`                                                      | Extend the portable `{{WORKER_RESOLUTION}}` value with the route rule; add the raw-source key guards; keep the existing guard phrase.                                                                                                                                                                                                                                                                                                                               |
| `src/tools/autopilot.md`                                         | Append `{{PORTABLE_ROUTE:autopilot-preflight}}` to preflight step 4 (portable: accept "a native sub-agent mechanism or an eligible T3 transport", name both checks in the stop, stop an issue source under `t3-delegate` naming #837, pass the route to `run-init` as `delegationRoute`, print it in the Phase 6 report).                                                                                                                                           |
| `src/tools/issue-buddy.md`                                       | Append `{{PORTABLE_ROUTE:issue-buddy-preflight}}` to Phase 0 step 10 (portable: accept either route, run before step 7 as the named exception to the exact order, pass `delegationRoute` to `pass-open`) and `{{PORTABLE_ROUTE:issue-buddy-plan-run}}` to the `issue-buddy/plan-run` paragraph; the `issue-buddy/nested-spawn-probe` site stays untouched.                                                                                                          |
| `src/shared/issue-buddy-autopilot.md`                            | Append `{{PORTABLE_ROUTE:issue-buddy-autopilot-route}}`: under an Autopilot caller the pass takes `run-check`'s `delegationRoute` and does not re-select.                                                                                                                                                                                                                                                                                                           |
| `src/shared/scored-decisions.md`                                 | Append `{{PORTABLE_ROUTE:scored-decisions-route}}` to "Recognition": a verified `run-check`'s `delegationRoute` binds every spawn of the receiving workflow.                                                                                                                                                                                                                                                                                                        |
| `src/tools/pr.md`                                                | Append `{{PORTABLE_ROUTE:pr-body-draft}}` to the `pr/body-draft` delegation sentence.                                                                                                                                                                                                                                                                                                                                                                               |
| `src/shared/investigation-method.md`                             | Append `{{PORTABLE_ROUTE:investigation-explore}}` to the `investigation-method/explore` sentence.                                                                                                                                                                                                                                                                                                                                                                   |
| `src/shared/delegation-mandate.md`                               | Append `{{PORTABLE_ROUTE:delegation-mandate}}` to the inline-fallback line: an eligible T3 transport counts as an available mechanism for worker leaves and analysis fan-out; the inline fallback applies only when neither route exists, and where a site already forbids inline work its stop wording applies.                                                                                                                                                    |
| `src/SKILL.md`                                                   | No source edit expected; its `{{WORKER_RESOLUTION}}` rendering changes in the portable target only.                                                                                                                                                                                                                                                                                                                                                                 |
| `src/shared/t3-delegation-transport.md`                          | Widen the Scope sentence to "where a spawn site, preflight or the delegation rule names" the transport. Shipped in every target, so this is the one intended native Markdown change.                                                                                                                                                                                                                                                                                |
| `docs/adr/t3-delegate-task-transport.md`                         | Update in place: active in the portable target (no longer dormant), decision 8 (whole-workflow hand-off) now names `child-04`/#837, the child-03 review trigger, and the live forge-write residual risk under Autopilot.                                                                                                                                                                                                                                            |
| `src/scripts/autopilot-core.mjs`, `src/scripts/autopilot.mjs`    | `run-init`: accept optional `delegationRoute` (`native` / `t3-delegate`, default `native`), store it in the ledger; `run-check` and `run-close` return it; an older ledger without the field reads as `native`.                                                                                                                                                                                                                                                     |
| `src/scripts/issue-buddy-core.mjs`                               | `pass-open`: allow optional `delegationRoute` in `validateInput`, default `native`, store it in the pass record; `pass-report` returns it; `readPass` stays lenient.                                                                                                                                                                                                                                                                                                |
| `docs/developer-guide/build-system.md`                           | Document the placeholder row in "Placeholder and directive syntax" and the changed portable injection.                                                                                                                                                                                                                                                                                                                                                              |
| `AGENTS.md`                                                      | Add `{{PORTABLE_ROUTE:<key>}}` to the placeholder list in "Placeholder / directive syntax in sources".                                                                                                                                                                                                                                                                                                                                                              |
| `test/build-lib.test.mjs`                                        | Update the injection prose test (route rule, kept guard phrase, single heading, worker-leaf scope); add resolver tests (native empty, portable keyed text, worker context empty, unknown/unused/wrong-owner/over-cap rejected).                                                                                                                                                                                                                                     |
| `test/model-tiers-contract.test.mjs`                             | Update the `SPAWN_MENTION_ALLOWLIST` entries for autopilot step 4 and Issue Buddy step 10 only if their matched source substrings change, naming the protected invariant; keep the rendered-line provider guard green.                                                                                                                                                                                                                                              |
| `test/issue-buddy-contract.test.mjs`                             | Keep the step-heading order; pin the portable step-10 exception and the `plan-run` pass stop wording.                                                                                                                                                                                                                                                                                                                                                               |
| `test/workflow-contracts.test.mjs`                               | Keep the `pr/body-draft` pin; host the chain-closure and workflow-hand-off tests (below) here or in a new test file.                                                                                                                                                                                                                                                                                                                                                |
| `test/delegation-mandate-contract.test.mjs`                      | Keep the inline-fallback pin green; pin the portable-only worker-leaf scope.                                                                                                                                                                                                                                                                                                                                                                                        |
| `test/autopilot-core.test.mjs`, `test/issue-buddy-pass.test.mjs` | Cover `delegationRoute` for both values, the default, an invalid value, an older ledger or pass record, and the `run-check`/`run-close`/`pass-report` outputs.                                                                                                                                                                                                                                                                                                      |
| `scripts/distribution-smoke.mjs`                                 | Assert the native transport-text set (see Acceptance criteria) and that portable output carries each `PORTABLE_ROUTE` sentence where its source places it.                                                                                                                                                                                                                                                                                                          |

## Implementation details

### Approach

1. Add the placeholder resolver, the keyed table and the raw-source guards; write the resolver unit
   tests first.
2. Change `PORTABLE_WORKER_DELEGATION`: keep its delegation clause; replace "If the host offers no
   built-in subagent delegation, stop with a clear explanation; …" with the route rule (native
   mechanism, else an eligible T3 transport per `shared/t3-delegation-transport.md` for a worker
   leaf, else the existing stop). Keep its declined-spawn clause and "Never claim that an
   undiscoverable worker ran." Extend the portable `{{WORKER_RESOLUTION}}` value the same way.
3. Append the placeholders at the eight sites and write their portable sentences. Each sentence
   names the shared rule by path, states only the site-specific consequence, and adds no second
   copy of the transport contract.
4. Extend `run-init`, `run-check`, `run-close`, `pass-open` and `pass-report` with
   `delegationRoute`, with tests.
5. Add the chain-closure test, the workflow-hand-off test and the distribution assertions.
6. Update the transport fragment's Scope sentence, the ADR, `build-system.md` and `AGENTS.md`.
7. Check the `Always-loaded core (lines/budget)` report of `node build.mjs`; appended inline
   sentences add no lines, so no `contextBudget` change is expected, but any reported excess is
   fixed there.
8. Run `pnpm eval <tool> verify` for all five suites; re-record stale suites per their README or
   list them as debt in the PR.

### Component structure

Not relevant: no runtime components beyond the helper records.

### State management

`delegationRoute` is run-scoped: one value per Autopilot ledger and one per Issue Buddy pass record,
written once at creation and never changed.

### API integration

No new forge or T3 calls; the transport mechanics stay with `t3-delegation-transport.md` and
`model-selection.mjs`.

### Styling approach

Not relevant.

### Accessibility

Not relevant.

### Edge cases

- A spawn the transport rejects at runtime (`TRANSPORT_UNAVAILABLE`, task failure, a child
  question) follows the site's existing declined-spawn handling (a blocker, a pass stop, or for
  `autopilot/architecture-fit` the `unavailable` record); under scored mode never inline work.
- Mixed availability within one run does not switch routes; the route fixed at preflight binds
  every chain workflow through `run-check`.
- An issue source under `t3-delegate` stops at Autopilot preflight before `run-init`, naming #837.
- A ledger or pass record written before this change has no field and reads as `native`.
- Values other than `native` and `t3-delegate` are rejected by both helpers before any write.
- A native build never renders a `PORTABLE_ROUTE` sentence and always records `native` through the
  helper default.
- Under `t3-delegate`, write-capable implementer leaves run as T3 children inside an unattended
  run; the ADR's accepted residual risk (a child's forge writes are guarded by its brief only) is
  then live. Publication stays parent-side, and the ADR's review trigger applies.

## Acceptance criteria

- [ ] In `dist/portable`, autopilot preflight step 4 and Issue Buddy Phase 0 step 10 accept "a
      native sub-agent mechanism or an eligible T3 transport"; with neither, the existing stop and its
      reason remain and name both checks; an Autopilot issue source under `t3-delegate` stops before
      `run-init` and names #837.
- [ ] `PORTABLE_WORKER_DELEGATION` carries the route rule limited to worker leaves and a plain
      pointer to `shared/t3-delegation-transport.md` instead of the built-in-only stop sentence, still
      contains `built-in general-purpose subagent mechanism`, and adds no build directive; the portable
      `{{WORKER_RESOLUTION}}` rendering carries the same rule. `build-system.md` and `AGENTS.md`
      document the new placeholder and the changed injection.
- [ ] Native byte identity: `node build.mjs` on the implementation base and on the branch, compared
      with `diff -r`, shows no difference in `dist/claude` and `dist/codex` Markdown and generated
      metadata (skill, tools, shared, agents, inventories, contract JSON) except the version stamp and
      `shared/t3-delegation-transport.md`'s Scope sentence; changed `scripts/*.mjs` files are expected
      and identical across all three targets. The result is recorded in the PR.
- [ ] In `dist/portable`, the sites `pr/body-draft`, `issue-buddy/plan-run`,
      `investigation-method/explore`, autopilot step 4, Issue Buddy step 10, `scored-decisions`
      "Recognition", the Issue Buddy caller contract and the `{{WORKER_RESOLUTION}}` rendering name the
      shared rule; rendered tier lines are unchanged; `build/delegated-run`,
      `build-delegated-run/nested-spawn-probe` and `issue-buddy/nested-spawn-probe` are untouched.
- [ ] A test derives the Autopilot chain from `WORKFLOW_EDGES` (`build.mjs`), computes the
      include and lazy-include closure of `autopilot.md` and those tools, excludes the dormant sites,
      and fails when a portable delegation sentence in that closure (tier lines excluded) names a
      native-only mechanism (`built-in … sub-agent`, `general-purpose` leaf or orchestrator,
      case-insensitive `explore sub-agent`, `default agent (Codex)`, `Agent tool`) without the shared
      rule in the same paragraph or a site-local `PORTABLE_ROUTE` sentence.
- [ ] Complement the phrase check with the `spawn-site` inventory in that closure. Classify each
      reachable site as a worker leaf governed by the run route, an unchanged whole-workflow hand-off,
      or unreachable in the relevant run mode with a named gate. Cover the plan-source deep review
      (`central-reasoning-delegation/judgment`), scoring/rescoring and Autopilot architecture fit
      explicitly: their unnamed leaves must use the route even without an `AGENT` token, which is
      required for the portable worker injection. A newly reachable unclassified site fails the test.
- [ ] The portable chain names the resume boundary: after a T3 worker completion wake it resumes the
      same phase before entering the next one, and preserves the route, expected target and budget.
      Static checks pin that contract; the actual wake and continuation remain part of #832.
- [ ] A test asserts that no portable rendering of a whole-workflow hand-off site (`merge-gate` →
      `iterate`, `merge-gate-delegated-run`, `build/delegated-run`, `issue-buddy/plan-run`) names the
      transport as its route.
- [ ] `run-init` stores `delegationRoute: native|t3-delegate` (default `native`); `run-check` and
      `run-close` return it; the portable Phase 6 report prints it; `pass-open` stores it and
      `pass-report` returns it. Tests cover both values, the default, an older record with no field,
      invalid and null input before writes, and invalid and null stored values on route lookup.
- [ ] `pnpm test:distribution` asserts that native Claude and Codex Markdown output contains
      `delegate_task`, `t3-delegate` and `t3-delegation-transport` exactly in the base's set of places
      (the transport fragment, the `model-selection.md` pointer paragraph, the `focus.md` ban
      sentence), each pinned by occurrence count.
- [ ] Every edited pinned prose test names its protected invariant.
- [ ] Every eval suite that `pnpm eval <tool> verify` reports stale after the change is re-recorded
      per its README or listed as debt in the PR.
- [ ] CI order passes: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Validation plan

- Resolver and guard unit tests (`test/build-lib.test.mjs`).
- Helper tests for `delegationRoute` (`test/autopilot-core.test.mjs`,
  `test/issue-buddy-pass.test.mjs`).
- The chain-closure test, the workflow-hand-off test and the updated pinned prose tests.
- Native byte identity: build base and branch into separate output directories, `diff -r` their
  `dist/claude` and `dist/codex`, record the result in the PR.
- `pnpm eval merge-gate|iterate|next-steps|build-context|focus verify`.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.

## Assumptions and open points

- Verified context comes from `origin/develop` at `873ab7d8` (after #828); anchors are re-verified
  on the implementation base.
- The existing step order in `issue-buddy.md` stays in source to keep native output unchanged; the
  portable sentence moves the route check ahead of `pass-open` for the portable target only.
- Native keeps the "never inline under scored mode" rule at site level (autopilot step 4, Issue
  Buddy step 10); the portable mandate sentence adds no general behaviour rule beyond the route.
- `test/delegation-mandate-contract.test.mjs` is not on the issue's list but pins the inline
  fallback line and is therefore in scope.
- Runtime proof on T3 Code is deferred to #832's end-to-end acceptance (maintainer decision).

## Plan review

**Result:** Approved

Record (plan review): judged inline in the authoring context, without a fresh-context reviewer.

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         5 |    1 |
| Security        |        0 |         0 |    1 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         2 |    1 |
| Testability     |        0 |         4 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         1 |    2 |

### Findings

- Testability, Important (deep review): phrase matching alone misses unnamed scoring and review leaves. Incorporated: classify the spawn-site inventory and explicitly cover unnamed leaves where the worker injection cannot apply.
- Architecture, Important (deep review): the fixed route alone leaves Autopilot's continuation across T3 completion wakes unspecified. Incorporated: resume the same phase and task with the selected target and current budget, before making another dispatch or advancing the chain.
- Error cases, Important (deep review): legacy fallback could silently grant the native route to an invalid stored record. Incorporated: default only an absent field; test rejection of explicit invalid state at route lookup and preserve lenient cleanup.
- Testability, Important: native byte identity contradicted the helper changes, which ship to every target. Incorporated: identity covers Markdown and generated metadata; changed scripts are expected and identical across targets.
- Testability, Important: the native transport-text exemptions were incomplete (`focus.md` ban, `model-selection.md` prose, shipped helper). Incorporated: Markdown-only assertion against the base's set, pinned by counts.
- Architecture, Important: the Issue Buddy caller-contract row allowed a target-neutral sentence that breaks identity. Incorporated: own key `issue-buddy-autopilot-route`.
- Architecture, Important: only Issue Buddy reused the recorded route, so other chain workflows could switch mid-run. Decided by the maintainer: a portable `scored-decisions` "Recognition" sentence binds every spawn to `run-check`'s `delegationRoute`.
- Error cases, Important: `NESTED_SPAWN_UNAVAILABLE` is a child-returned code that cannot occur when no child can start. Incorporated: the `plan-run` sentence makes it a Phase 0 step 10 pass stop before any dispatch.
- Scope, Important: an issue source under `t3-delegate` would pass preflight and fail late. Decided by the maintainer: autopilot step 4 stops it before `run-init`, naming #837.
- Architecture, Important: the injection and mandate sentences were not limited to worker leaves. Incorporated: worker-leaf scope plus a workflow-hand-off test.
- Maintainability, Important: the ADR and the transport fragment's Scope sentence would go stale. Incorporated: both added to Affected files.
- Testability, Important: no runtime proof of the primary outcome. Decided by the maintainer: deferred to #832's end-to-end acceptance.
- Architecture, Important: the portable step-order override contradicted "exact order", and the pass-record route had no reader. Decided by the maintainer: the sentence names the exception, and `pass-report` returns the route.
- Architecture, Note: the mandate sentence would land in worker contracts. Incorporated: rendered empty in worker contexts.
- Maintainability, Note: an owner guard on rendered bodies would always fire, and the resolver location was misnamed. Incorporated: raw-source guards, resolution in `transformRefs`, `{{BUILD_TARGET}}` named as rejected.
- Maintainability, Note: inline sentences add no lines, so `contextBudget` will not move. Incorporated: step 7 keeps it as a check only, with a length cap per key.
- Error cases, Note: "a blocker under scored mode" overstated site handling. Incorporated: the site's existing declined-spawn handling.
- Testability, Note: the closure test missed `general-purpose`, lower-case explore wording and a derived tool list. Incorporated.
- Scope, Note: the base moved to `873ab7d8`, and the scored clause was asymmetric. Incorporated: base updated, the clause kept at site level.
- Security, Note: the ADR's forge-write residual risk becomes live under Autopilot. Incorporated as an edge case and an ADR update.

## Open points

- No open points.
