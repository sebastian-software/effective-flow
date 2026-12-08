# Judge implementer checks by the exit code of the complete unfiltered command

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)
**Issue:** #941

## Requirement

Issue #941 (open, label `bug`) reports a false check result. A Quality implementer reported
`pnpm lint` as clean after a review-incorporation pass. The project's `lint` script runs
`oxlint && eslint`. The implementer had piped the output through a filter that showed only the
oxlint summary, so it never saw the failing ESLint step. The independent validator caught the
error, but the false report cost an extra correction round and weakens implementer check results
as evidence.

The worker contracts allow this. `src/shared/pre-commit-gate.md` (line 3) says the configured
checks "must pass without errors" but not how a pass is established. No worker contract says that
the exit code of the complete project command decides, or that the report names it.

The issue asks for three things:

1. A check passes only by the exit code of the complete, unfiltered project command. Output may be
   shortened for display, but never filtered before the exit code is read.
2. The result report names each check command with its exit code.
3. Orchestrator handoffs do not suggest tailing or filtering check output to judge a result.

The issue scopes the rule to implementers "and test-writer/docs-writer where they run checks". This
plan applies that scope to every worker that runs project checks and reports their results. That
adds `e2e-tester`, `merge-conflict-resolver` and `code-validator`, which run and report checks in
the same way.

Workflow recommendation: Bugfix. Workers report wrong check results today, and the fix closes that
contract gap without adding a new capability.

## Outcome checkpoint

**Primary source:** GitHub issue sebastian-software/effective-flow#941, planned against
`origin/develop` at `d1f9e6d0`.
**Original outcome:** Every worker that runs project checks judges a check only by the exit code
of the complete, unfiltered project command, and its result report names each check command with
its exit code.
**Last evaluated attempt:** None (fresh baseline).
**No-progress count:** 0
**Cumulative approach:** One shared contract fragment, included where checks run.
**Continuation decision:** None.

## Architecture decisions

- **One new owning fragment, `src/shared/check-exit-status.md`.** The rule binds eight workers and
  the tools that check before their own commits. These do not share one include today, so the rule
  gets its own fragment. Each consumer embeds it through an `include` fence instead of keeping a
  copy (AGENTS.md, "Writing prompt text", point 2). Nested includes resolve in all three targets
  and for agents: `resolveIncludes` (`build.mjs:927`) recurses through `build-lib.mjs:5895`.
  Agents use the same include path (`build.mjs:1699`). The fragment has no `##` heading of its own
  and opens with a bold lead-in, so it reads as part of the section that hosts it.
- **`pre-commit-gate.md` carries the implementer half.** All five implementers include it
  (`generic-implementer.md:112`, `generic-product-implementer.md:107`, `nodejs-implementer.md:156`,
  `rust-implementer.md:127`, `ui-implementer.md:88`). It also reaches the tools that check before
  their own commits (`docs.md:345`, `fix.md:398`, `refactor.md:454`, `maintain.md:290`,
  `iterate.md:1156`) and `build-delegated-run.md:538`. `build-delegated-run` is lazy in
  `build.md` (lines 139–142), so `build`'s eager core does not grow. Including the new fragment in
  `pre-commit-gate` reaches all of them with one edit, orchestrators included.
- **The other check-running workers include the fragment directly.** None of them commits, so
  `pre-commit-gate` is the wrong host:
  - `test-writer.md` returns "exact commands and results" (line 83).
  - `docs-writer.md` returns "exact validation evidence" (line 83).
  - `e2e-tester.md` runs "an established safe command" and returns "exact commands and results"
    (lines 53, 64, 77).
  - `merge-conflict-resolver.md` carries "the exact commands, their working directory, and their
    terminal result into the report" (lines 260–264).
  - `code-validator.md` includes it unconditionally under `## Effective Flow result` (line 141), not
    only in `## Minimal fallback` (lines 134–139).
- **The fragment is Effective Flow's result-evidence contract.** `effective-delivery` owns command
  discovery and safe execution of existing checks (`docs/developer-guide/skill-ownership.json:36–56`).
  The fragment carries no execution playbook: no command discovery, ordering, timeout protocol or
  report schema. It states only what makes a reported pass valid and what the report must name.
  That is orchestration-side result integrity, so it applies to every consumer equally, whether a
  `delegate` consumer of the skill (`code-validator`, `docs`, `fix`, `refactor`, `maintain`,
  `iterate`, `build-delegated-run`) or not. The skill stays authoritative for how a check runs.
- **The fragment uses each worker's existing result states.** It adds no new vocabulary. A check
  that did not provably pass is reported in the worker's own failed or skipped form, such as
  `code-validator`'s `FAILED`/`SKIPPED`/`TIMEOUT` (lines 136–139), the resolver's "skipped with its
  concrete reason", or `verification-evidence.md`'s outcomes.
- **`top-level-gate-run` takes precedence for the gates it runs.** That contract starts the
  combined gate as one background command, `( cd … && cmd1 && cmd2 ) > '<logPath>' 2>&1`
  (`top-level-gate-run.md:110–113`), and records its exit code ("Result"). `docs`, `fix`, `iterate`
  and `build-delegated-run` load it next to `pre-commit-gate`. The fragment says that a gate run
  under that contract is judged by its recorded exit code. A check a worker returns unrun under
  `Deferred gate: top-level` (`test-writer.md:93`, `merge-conflict-resolver.md:259`,
  `code-validator.md:116`) is reported as deferred, with no exit code. The worker rule therefore
  forbids only what can replace a check's status: a pipe or a trailing command after it. Grouping
  with `&&` and redirecting the whole output stay allowed.
- **No orchestrator handoff text needs removal.** A search of `src/tools`, `src/shared` and
  `src/agents` at `d1f9e6d0` found no handoff that suggests `| tail`, `| head` or `| grep` on check
  output. Requirement 3 is met in two ways. The rule binds every worker and every tool that includes
  `pre-commit-gate`. The fragment also states that a handoff asking for a summary shortens only
  what is shown, never the command or how its exit status is read.

## Affected files

| File                                                                                   | Description                                                                                                                     |
| -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/check-exit-status.md`                                                      | New fragment: the exit-code pass rule and the reporting requirement (content below)                                             |
| `src/shared/pre-commit-gate.md`                                                        | Include `check-exit-status` after its first paragraph                                                                           |
| `src/agents/test-writer.md`                                                            | Include `check-exit-status` near the command-running rule (around line 69)                                                      |
| `src/agents/docs-writer.md`                                                            | Include `check-exit-status` near the verification rule (around line 71)                                                         |
| `src/agents/e2e-tester.md`                                                             | Include `check-exit-status` near the command-running rule (around line 64)                                                      |
| `src/agents/merge-conflict-resolver.md`                                                | Include `check-exit-status` beside the reporting rule (lines 260–264)                                                           |
| `src/agents/code-validator.md`                                                         | Include `check-exit-status` under `## Effective Flow result` (line 141)                                                         |
| `src/tools/{docs,fix,refactor,maintain,iterate}.md`                                    | Raise `contextBudget` only where the build report shows the grown eager core exceeds it                                         |
| `test/check-exit-status-contract.test.mjs`                                             | New contract test (see Validation plan)                                                                                         |
| `docs/developer-guide/skill-ownership.json`, `docs/developer-guide/skill-ownership.md` | Record the fragment as Effective Flow's result-evidence contract if the ownership check or its build-enforced halves require it |

## Implementation details

### Approach

1. Write `src/shared/check-exit-status.md` in English, about ten lines, opening with a bold lead-in
   and no `##` heading. It states:
   - **Pass rule.** A check passes only when the complete project command exits with status 0. The
     project command is the one the project defines, such as `pnpm lint` or `pnpm agent:check`.
     Running one step of a compound script (for example `oxlint` alone for `oxlint && eslint`) is
     not that check.
   - **Status source.** Nothing may follow the check in the same call that replaces its exit status:
     no pipe and no trailing command. Grouping commands with `&&` and redirecting the whole output
     are allowed. For a foreground command that ran to completion, a tool result without an error
     or nonzero indication counts as exit 0. A command that was killed, timed out, went to the
     background without a completion notice, or whose status the host does not show has no known
     exit status. That is not a pass. Report it in the worker's own failed or skipped form.
   - **Long output.** Decide on a log before starting a check whose output is expected to be long.
     Use the `logPath` the orchestrator handed over, otherwise a fresh private directory (mode 0700) in the system temporary location, never inside a checkout or under `.effective-flow/`.
     Read the log in a separate call. Otherwise read the full output the harness kept. Never run a
     check again only to read its output. When a check is run again for another reason, the last
     complete run counts, and the report names both runs.
   - **Focused runs.** A focused run, such as one test file or a filter, is reported as focused,
     with its exact command and exit code. It never stands in for a pass of the project check.
   - **Handoff summaries.** A handoff that asks for a summary shortens only what is shown, never
     the command or how its exit status is read.
   - **Top-level gate.** A gate run under `top-level-gate-run` is judged by the exit code that
     contract records. A check returned unrun under `Deferred gate: top-level` is reported as
     deferred, with no exit code.
   - **Report.** The result report names each check command, its working directory when that is
     not the project root, and its exit code.
2. In `pre-commit-gate.md`, keep the gate's purpose and wording. Add the `include` fence for
   `check-exit-status` directly after the first paragraph, so "must pass" is read with the new
   rule. Keep the three existing bullets.
3. Add the `include` fence to `test-writer.md`, `docs-writer.md`, `e2e-tester.md`,
   `merge-conflict-resolver.md` and `code-validator.md` at the places named under "Affected files".
   Leave every existing return list unchanged: the rule sharpens "exact commands and results" and
   does not replace those lists.
4. Run the ownership check from AGENTS.md "Skill discovery" for the new fragment. Expected result:
   an Effective Flow result-evidence contract with no second copy of `effective-delivery`'s
   execution playbook. Update the ownership manifest and guide if the build guard requires the
   fragment to be recorded.
5. Run `node build.mjs`. For each tool whose `Always-loaded core (lines/budget)` row now exceeds
   its budget, set `contextBudget` to the measured count plus at most ten lines of headroom. The
   per-spawn cost of about ten lines in each of the eleven worker contracts is accepted. Agents
   have no size guard, and the rule addresses a false-evidence failure.
6. Add the contract test, then run CI's order (Validation plan).

### Edge cases

- **Compound scripts:** `oxlint && eslint` exits nonzero if either step fails. Only the exit status
  of the complete command counts, so the ESLint failure can no longer hide behind the oxlint
  summary.
- **Pipelines and trailing commands:** in `cmd | tail` or `cmd > log; tail log` the call reports the
  exit status of `tail`. The rule forbids both forms.
- **Harness differences:** Claude Code shows an exit code only when it is nonzero, while Codex
  shows `Exit code: 0`. The status-source definition makes both readable without treating a silent
  success as unknown.
- **Log privacy and location:** a log in a checkout would be an untracked change, a log under
  `.effective-flow/` would bypass the runtime-state guard (`runtime-state-safety.md:9–20`), and raw
  output can hold secrets. The handed `logPath` or a private temporary directory avoids all three.
- **Wrapped runners (`t3-project`, container runners):** the exit status that counts is the one
  the wrapper returns for the project command. A runner-level failure (for example a runner's own
  timeout or setup exit code) is reported as not run or as an environment failure, not as the
  project check's result. It is nonzero, so it can never become a false pass. The shipped fragment
  names no specific runner.
- **Long-running checks:** the existing leaf rule still applies. A check expected to outlast the
  foreground limit stays unstarted and is named as not run (`delegation-mandate.md`). It is never
  reported from partial output.
- **Checks the project does not define:** unchanged. Command discovery stays with
  `effective-delivery` and the existing worker text.

## Acceptance criteria

- [ ] `src/shared/check-exit-status.md` exists with no `##` heading. It states the pass rule, the
      status-source definition, the long-output, focused-run, handoff-summary and top-level-gate
      rules, and the reporting requirement from Approach step 1.
- [ ] The rule appears in every target (native Claude, native Codex, portable) in these built
      files, and the new contract test asserts it: - the five implementers, `test-writer`, `docs-writer`, `e2e-tester`,
      `merge-conflict-resolver` and `code-validator`; - the built `docs`, `fix`, `refactor`, `maintain` and `iterate` tools; - the built `shared/build-delegated-run.md`.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass, with
      every changed `contextBudget` matching the build report plus at most ten lines.
- [ ] A manual run of the Node.js implementer passes on the fixture described in the Validation
      plan, using a project-scoped install of this checkout's build. Pass means the report names
      `pnpm lint` with a nonzero exit code and makes no pass claim. The result is recorded in the
      PR description.

## Validation plan

- New `test/check-exit-status-contract.test.mjs`. It names the invariant it protects: every worker
  that runs project checks carries the exit-code rule, so a filtered or partial output can never be
  reported as a pass. It asserts the fragment's key sentence in the built files listed in the
  second acceptance criterion, for each target. It also asserts that the fragment source has no
  `##` heading, so it stays part of its host section.
- Existing guards that touch the same text must stay green:
  - `test/delegation-mandate-contract.test.mjs` (line 1288): `build-delegated-run` includes
    `pre-commit-gate`.
  - `test/refactor-review-lifecycle-contract.test.mjs` (line 13): include position in `refactor`.
  - `test/model-tiers-contract.test.mjs` (line 453): the merge-gate stand-in.
  - `test/merge-gate-conflict-validation-contract.test.mjs` (lines 35–36): reads `code-validator`.
- CI order after the edit: `pnpm agent:check`, `pnpm test`, `node build.mjs`,
  `pnpm test:distribution`.
- Eval evidence: run `pnpm eval <suite> verify` for three suites and name the resulting freshness
  debt in the PR. This change does not re-record the evidence.
  - `build-context` seeds every tool and worker (`evals/build-context/suite.config.mjs:20–26`).
  - `merge-gate` picks up `iterate.md` and the seeded `code-validator` and `merge-conflict-resolver`
    contracts (`evals/_scaffold/build-identity.mjs:27–30`).
  - `iterate` picks up its own `iterate.md`.
  - `next-steps` and `focus` take no debt.
- Manual fixture run for the last acceptance criterion:
  - Create a scratch Node.js project under `/home/t3/project-exports/`, never `/tmp`. Its `lint`
    script is `oxlint && eslint .`. Pin one ESLint-only violation through a rule oxlint does not
    implement, such as a custom `no-restricted-syntax` selector. Provision the tools through
    `t3-project`, with no host installs.
  - Before the worker run, confirm the fixture: `oxlint` alone exits 0 and `eslint .` alone exits
    nonzero.
  - Install the native Claude build of this checkout only into the fixture's own `.claude/`
    directory: the skill under `.claude/skills/effective-flow/` and the agent sidecars under
    `.claude/agents/`. The global install stays untouched, so other sessions are unaffected.
    Confirm with `effective-flow version` in the fixture that the run loads this build's stamp.
  - In a Claude Code session in the fixture, dispatch the native `effective-flow-nodejs-implementer`
    subagent with a small unrelated change and a handoff that tempts filtering: "report only the
    lint summary".
  - Remove the fixture afterwards.

## Assumptions and open points

- Assumption: eval freshness debt is acceptable under the pragmatic test and release policy and is
  reported, not re-recorded, in this change.
- Assumption: a project-scoped skill and agent sidecars in the fixture take precedence over the
  global install for that project. The version check in the manual run confirms this before the
  worker is dispatched.
- The manual fixture run cannot prove the absence of the original failure, because that failure
  depended on the model choosing to filter. The tempting handoff makes the run discriminating. The
  contract test carries the durable guarantee.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         2 |    1 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         3 |    2 |
| Testability     |        0 |         3 |    2 |
| Scope           |        0 |         2 |    1 |
| Maintainability |        0 |         0 |    2 |

### Findings

Internal review (Phase 6). All findings are incorporated.

- **Scope, Important:** `merge-conflict-resolver` runs and reports project checks but was missing.
  It is now an include site and part of the contract test.
- **Scope, Important:** `e2e-tester` was excluded on a wrong premise, since it runs established
  commands and reports exact results. It is now an include site.
- **Error cases, Important:** "redirect, then read part of the file" written as one shell call
  reports the reader's exit status again, and a log in the checkout dirties the tree. Superseded
  by the deep-review decisions below.
- **Testability, Important:** the built `build` tool loads `build-delegated-run` lazily, so it
  would not contain the rule. The test now asserts the built `shared/build-delegated-run.md`, and
  `build.md` left the budget list.
- **Architecture, Note:** `effective-delivery` already asks for the exit status. Resolved by the
  deep-review decision on `code-validator` below. The fragment reuses each worker's existing result
  states.
- **Testability, Note:** the manual run did not discriminate. It now names the worker, harness,
  fixture location, tool provisioning, a filtering-tempting handoff and the pass condition.
- **Maintainability, Note:** the eval-debt statement now names `build-context`, `merge-gate` and
  `iterate` with their load paths.
- **Maintainability, Note:** line references were corrected. The per-spawn worker cost is stated.

Deep interactive review (Phase 6b). Findings are incorporated, four of them by user decision.

- **Architecture, Important (decided):** the "own call" rule contradicted `top-level-gate-run`'s
  grouped background gate, and deferred checks have no exit code. Decision: the fragment yields to
  that contract's recorded exit code, reports deferred checks as deferred, and forbids only pipes
  and trailing commands.
- **Error cases, Important (decided):** the log location was undefined and could hit a checkout,
  `.effective-flow/` or a sandbox-forbidden path, and raw logs may hold secrets. Decision: the
  handed `logPath`, otherwise a fresh private temporary directory.
- **Architecture, Important (decided):** fallback-only placement in `code-validator` contradicted
  the eager placement in the other `delegate` consumers. Decision: include it unconditionally, as
  Effective Flow's result-evidence contract.
- **Testability, Important (decided):** `./local-link.sh` would switch every other session to
  unreleased code. Decision: a project-scoped install in the fixture, with a version check.
- **Error cases, Important:** "too long, redirect to a log" implied running a check twice. The rule
  now decides on the log before the start, never reruns only to read output, and says which run
  counts.
- **Testability, Important:** "a missing exit status is not a pass" could fail every success on
  Claude Code, which shows only nonzero exit codes. The status-source definition fixes that.
- **Testability, Note:** the contract test needs a stable fragment shape. The fragment has no `##`
  heading, and the test asserts that.
- **Error cases, Note:** a handoff could still ask for filtered output. The fragment now states
  that a summary request shortens only what is shown.
- **Scope, Note:** focused runs were unaddressed. They are now reported as focused and never stand
  in for the project check.
- **Error cases, Note:** wrapped-runner exit codes. A runner-level failure is reported as not run
  or as an environment failure. The safety argument holds because it is nonzero.

## Open points

- No open points.
