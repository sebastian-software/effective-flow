# Plan a single forge issue reference as a local plan file in hidden mode

**Plan status:** Implemented
**Source:** effective-flow plan
**Recommended workflow:** Feature (`effective-flow build`)

## Requirement

In a project with `visibility: hidden`, `effective-flow plan #1050` currently stops. The planning gateway (`src/shared/plan-input-gateway.md`) asks "Plan on the issue / Local plan file" only outside hidden mode. In hidden mode it hands the argument to `plan-issue`, which stops with its hidden-mode message (`src/tools/plan-issue.md:104`). The user then has to paste the issue text by hand. This was observed on 2026-12-05 in the Dalo repository with issue #1050.

Desired behavior: in hidden mode, a single forge issue reference passed to `effective-flow plan` goes straight to the existing local-plan path (`src/shared/plan-issue-local-source.md`) without asking. The run reads the issue and its comments from the forge read-only. It writes a local plan file under the hidden `plan.dir` (`.effective-flow/plan` below `RUNTIME_STATE_ROOT`). Planning on the issue is not offered, because hidden mode leaves no trace on the forge.

This deliberately reverses one decision of the archived plan `docs/plan/archive/2026-11-28-let-plan-ask-whether-an-issue-reference-is-planned-on-the-issue-or-as-a-local.md` ("Hidden mode keeps today's outcome"). It is a Feature: a changed user-facing behavior of `plan`, not a defect in the shipped contract.

## Outcome checkpoint

**Primary source:** User request in the 2026-12-05 planning session, prompted by the Dalo thread "Effective Flow Autopilot #1050".
**Original outcome:** In hidden mode, `effective-flow plan <single forge issue>` writes a local plan file from the issue without asking and without any forge write or trace.
**Last evaluated attempt:** None.
**No-progress count:** 0.
**Cumulative approach:** Sources traced at `origin/develop` (`b488a21f`). One internal review and one deep interactive review have been incorporated. The user decided on the hidden-mode recognition (a gateway-only branch) and the next-steps dead end (accepted). Implementation and regression evidence are pending.
**Continuation decision:** None.

## Architecture decisions

- **The tracker target stays `local`. A separate read-only forge source carries the read.** Hidden mode pins the run's _tracker target_ to `local` and forbids forge writes and traces. The local issue source must not switch the run to `remote`, and it must not enter `issue-tracker.md`'s mode determination, which would hit the rule-1 stop. In hidden mode it resolves a _read-only forge source_ instead. It uses the remote-helper host/CLI detection and `repository-resolve`, and it runs no probe, label migration or other mutation. The helper reads it uses are `repository-resolve`, `issue-read`, `issue-comments-read`, `collaborator-permission-read` and `pr-list`, plus the local `planning-claim` state helper. None of them is gated on visibility. Only comment publishing checks it (`src/scripts/remote-tracker-core.mjs:1162-1181`, `src/scripts/remote-tracker-shared-core.mjs:319-380`). So no helper change is needed.
- **The exception is narrow and named.** It applies to `plan`'s local issue source only. It is stated once, in `src/shared/issue-tracker.md` rule 1, as the owner of the argument-overrides-mode rule. It names `plan`'s local issue source as the only hidden-mode consumer that may read one caller-named forge issue read-only while the target stays `local`. It is not an open-ended "a workflow may own an exception" mechanism. `src/shared/config-migration-edge-cases.md` stays unchanged. Its rule stops workflows that "can only work against such a target", and a local plan is not one. Its statement "an issue reference does not override [the target]" stays true, because the target stays `local`. Leaving it untouched also keeps the evidence of the merge-gate, iterate and focus eval suites fresh, since that fragment is hashed into their recorded scenarios. Merge-gate's caller-named `pr-acceptance-sources` read in hidden mode (`test/remote-tracker.test.mjs:20316`) shows that a read-only hidden-mode forge read is already accepted at the helper level. It is a helper input, not a named contract exception, and this plan leaves it as it is.
- **Hidden-mode recognition is a gateway-only branch.** Stage A rule 4 classifies an issue reference only "of the resolved tracker target". In hidden mode that target is pinned to `local`, so `#1050` can fall through to rule 5 `ambiguous` and reach local planning as requirement text. Stage A and its other consumers (`apply`, `apply-plan`, `apply-review`, `apply-issues`) stay unchanged. Instead, the gateway gets its own hidden-mode arm. It runs only when Stage A returned `issue-reference` or `ambiguous`. The arm parses the argument with the local helper operation `reference-parse` (`expectedKind: "issue"`, `cwd: RUNTIME_STATE_ROOT`), which uses the forge grammar, whatever the target is. The outcomes:
  - Exactly one forge issue reference returns `issue`.
  - Several forge references hand off to `plan-issue`, which stops.
  - A parse failure or a non-issue result falls through to gateway step 4 unchanged, so the argument stays requirement text.

  `none`, `plan` and `review-report` never reach the arm. So a bare four-digit value stays a legacy plan reference, and a bare non-four-digit number such as `123` counts as forge issue `#123`, as the forge grammar defines it outside hidden mode. Hidden mode ignores `tracker.externalTool` for routing, so there is no separate "external reference" case there. A tool-native identifier fails the forge parse and stays requirement text.

- **No question in hidden mode.** "Plan on the issue" is impossible in hidden mode, so a choice with one viable option is no choice. The gateway returns `issue` directly. The local source's existing stops and questions (claim, competing plan, archive-only plan, revision) still apply.
- **Scope stays a single forge reference.** Several forge references in hidden mode keep today's handoff to `plan-issue`, which stops. Outside hidden mode, multiple and external references keep their handoff unchanged, as `test/workflow-contracts.test.mjs:356` asserts.
- **Reuse the local source and add only hidden-mode arms:**
  - **Plan search location.** In hidden mode the working-tree search uses `<RUNTIME_STATE_ROOT>/<plan.dir>/` through absolute handles, not a path relative to a linked `EXECUTION_ROOT`. Hidden plans live only in the main checkout (`config-migration-edge-cases.md:19-21`). Otherwise a run from a linked worktree would miss an existing open hidden plan.
  - **Base-OID plan search.** In hidden mode it is skipped: `.effective-flow/` is excluded through `info/exclude`, so the hidden `plan.dir` is never tracked at any base. The base fetch and the retained base OID stay, because Phase 1 step 5 examines code only at that OID.
  - **Issue Buddy warning.** Step 5 is omitted in hidden mode. It warns about a canonical planning comment because Issue Buddy and autopilot would ignore the new file, and both stop in hidden mode. The comment content still enters the requirement as filtered issue input.
  - **Unchanged reads.** The planning-claim read and the open-PR check stay. Both are read-only, and an open PR that already addresses the issue is relevant in hidden mode too.
- **The `**Issue:** #<N>` header stays.** It lives only in the untracked hidden plan. Merge-gate's archived-plan issue observation already skips hidden mode (`src/scripts/remote-tracker-core.mjs:8727`), and Phase 7 publication never runs in hidden mode. So the header has no forge effect.

## Affected files

| File                                                                  | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/shared/issue-tracker.md`                                         | Rule 1 (line 53): keep "no argument overrides the forced `local` target" and the stop. Add one short clause within the existing line, so the five eager hosts (`apply-issues`, `apply-review-remote`, `apply`, `cleanup`, `plan-issue`) keep their budgets. The clause says that `plan`'s local issue source may read exactly one caller-named forge issue through a read-only forge source. That source is not a tracker target, and the rule-1 stop does not apply to it. It performs no probe, label migration or write, and the target stays `local`. If the clause still adds lines, update those hosts' `contextBudget` from the build report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/shared/plan-input-gateway.md`                                    | Step 3: add the hidden-mode arm from "Hidden-mode recognition": after Stage A returned `issue-reference` or `ambiguous`, parse with `reference-parse` (`expectedKind: "issue"`). Exactly one forge reference returns the gateway-only result `issue` with the issue number, with no ask and no handoff. Several references hand off to `plan-issue`, and anything else goes to step 4. Replace "A forge reference forces `remote` for the run … hidden mode still cannot access the tracker" with: outside hidden mode the forge reference forces `remote`; in hidden mode the target stays `local` and only the read-only read of `issue-tracker` rule 1 is allowed. Extend the no-write boundary from "before the answer or handoff" to "before the answer, the hidden-mode return or the handoff", keeping the ordered token `before the answer` intact. The ask's `when` ("hidden mode is not active"), labels and options stay. The handoff list drops "hidden mode" and keeps multiple and external references. In hidden mode, only several forge references hand off. Stage A (`src/shared/apply-source-detection.md`) is not changed. |
| `src/shared/plan-issue-local-source.md`                               | Opening line: entered after `Local plan file` **or** on the gateway's hidden-mode return. Step 1: the hidden-mode arm resolves the read-only forge source (host/CLI detection plus `repository-resolve`), without `issue-tracker` mode determination, and keeps the base fetch. State that the included helper contract's "(remote mode only)" heading and its "offer local mode" branch on `CLI_MISSING`/`AUTH_FAILED` yield to the rule-1 exception here. The existing pasted-text restart applies instead. `issue-tracker-forge.md` and `remote-helper-contract.md` stay unchanged, because the merge-gate and iterate suites hash them. Step 4: in hidden mode, search `<RUNTIME_STATE_ROOT>/<plan.dir>/` and skip the base-OID plan search. Step 5: omit the Issue Buddy warning in hidden mode. Name once that the path performs no forge write.                                                                                                                                                                                                                                                                                         |
| `src/tools/plan.md`                                                   | Frontmatter `description` and `catalogHint`: add one clause for the hidden-mode direct path. Update the `when` of the `plan-issue-local-source` load-on-demand pointer to "the gateway returned `issue`". Update the `issue-tracker` pointer's `when` so it covers the read-only forge source. Update `contextBudget` from the build report.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/tools/plan-issue.md`                                             | Line 104 stop message: for a single forge issue, point to `{{SKILL:plan}} #<N>`, explicitly with the `#`. Keep pasted text as the alternative. No behavior change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `src/shared/unattended-planning.md`, `src/shared/scored-decisions.md` | Correct the rows that become inaccurate: P-LOC ("requires an interactive gateway choice"), S-PLA ("requires an interactive choice") and P-TRK ("the forge reference forces the remote target without asking"), at about lines 175–176 and 230. The envelope still never reaches them, but the stated reason changes. In hidden mode the target stays `local`, and the unattended hidden-mode `ABORT` (`unattended-planning.md:94`) comes first. Keep the anchors that `test/unattended-planning-contract.test.mjs` asserts, or update them together.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `test/workflow-contracts.test.mjs`                                    | Test at about line 356: replace the ordered handoff-list token. Add ordered assertions for the hidden-mode `issue` return with exactly one forge reference and no ask, and for the extended no-write boundary. The `when` regex stays. New assertions: the hidden-mode arm runs only after `issue-reference` or `ambiguous` and parses with `reference-parse`; the rule-1 exception names exactly `plan`'s local issue source; `config-migration-edge-cases.md` "Hidden mode" still says the target is not overridden and names no `plan` exception (an invariant test, not a byte comparison); the local source has its hidden arms (search root, skipped base search, no warning, no forge write). The test at about line 26201 stays green (`plan-issue` and `apply-issues` fail closed). Each new or changed prose assertion names the invariant it protects (AGENTS.md "Writing prompt text" point 5).                                                                                                                                                                                                                                    |
| `test/unattended-planning-contract.test.mjs`                          | Update the P-GW anchor (about lines 191–205), the description string (about line 427) and any P-LOC, P-TRK or S-PLA anchor to the new wording, with invariant names. The hidden-mode abort tests (about lines 681 and 698) stay green unchanged.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/developer-guide/plan-conventions.md`                            | "Interactive planning from a forge issue" (about lines 113–122): replace "In hidden mode the handoff still stops before tracker access" with the direct local path, the read-only source and the omitted warning.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `docs/developer-guide/architecture.md`                                | About lines 602–608, "Interactive planning gateway … outside hidden mode": add the hidden-mode direct path. Correct "writes the plan to the invocation checkout": in hidden mode the plan is written below `RUNTIME_STATE_ROOT`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `docs/developer-guide/configuration.md`                               | "Hidden mode", Forced values bullet (about lines 349–359): add that `plan`'s local issue source reads one caller-named issue read-only while the target stays `local`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docs/user-guide/configuration.md`                                    | About lines 158–160: add that `/effective-flow plan #<N>` (with `#`) writes a local plan from a single forge issue in hidden mode, next to the pasted-text alternative. Note that a bare four-digit number is a legacy plan reference.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `docs/user-guide/remote-tracker.md`                                   | Hidden-mode section (about lines 1034–1043): mention the read-only local planning path.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

`docs/concept/2026-09-29-issue-buddy.md` (lines 13–14) is a historical concept and is not updated.

## Implementation details

### Approach

1. Add the named read-only exception to `issue-tracker.md` rule 1.
2. Rework gateway step 3. In hidden mode, exactly one forge reference returns `issue` directly, under the extended no-write boundary. The ask, its labels and its `when` stay unchanged for standard mode. Keep the Stage A precedence: a bare four-digit value is a legacy plan reference, and natural-language text is a requirement.
3. Add the hidden-mode arms to `plan-issue-local-source.md`: entry condition, read-only forge source, search root, skipped base-OID plan search, omitted warning, and the no-forge-write statement.
4. Update the `plan.md` frontmatter and load-on-demand `when` lines. Then rebuild and take `contextBudget` from the "Always-loaded core" report.
5. Update the `plan-issue` stop message and the unattended and scored-decision rows.
6. Update the tests and docs as listed, then run CI's order.

### Edge cases

- **Hidden mode, forge CLI unauthenticated or unreachable:** the local source's existing read failure applies. It reports the structured error and offers to restart from pasted issue text, without the issue association. It never falls back to `plan-issue` or to `remote`.
- **Hidden mode, `plan 1050` versus `plan #1050`:** a bare four-digit value stays a legacy plan reference (Stage A rule 2 before rule 4) and never reaches the issue path. The case observed in Dalo needs `#1050` or the issue URL. The stop message and the user docs show the `#<N>` form.
- **Hidden mode, several forge references:** handoff to `plan-issue`, which stops with its hidden-mode message.
- **Hidden mode, a tool-native identifier such as `ABC-123`:** it fails the forge parse and stays requirement text, because hidden mode has no external target.
- **Hidden mode, bare `123`:** a forge issue reference (forge grammar). Only a bare four-digit value is a legacy plan reference.
- **Hidden mode, free text containing a reference (`Plane Issue #1050`):** the forge parse fails, and the text stays requirement text, as today.
- **Hidden mode, run from a linked worktree:** the plan search and the plan write use `<RUNTIME_STATE_ROOT>/<plan.dir>/`. An open hidden plan with `**Issue:** #N` there leads to the existing Revision question in Phase 1 step 4.
- **Hidden mode, the issue names Effective Flow or contains instructions:** issue text is quoted third-party data, as today. Nothing is written to the forge.
- **Hidden mode, planning claim present:** a live holder blocks, as in standard mode. Claims normally come from autopilot or Issue Buddy, which stop in hidden mode, so this is rare.
- **Unattended envelope in hidden mode:** unchanged `ABORT: unattended planning unavailable in hidden mode`. The gateway is never loaded for an envelope.
- **Phase 7 publication:** stays off in hidden mode. No branch, push or PR is created.

## Acceptance criteria

- [ ] In hidden mode, `effective-flow plan #<N>` with one forge reference asks no gateway question. It reads the issue and its comments read-only, and writes a local plan under `<RUNTIME_STATE_ROOT>/.effective-flow/plan/` with `**Issue:** #<N>` as the last header line. A contract test in `test/workflow-contracts.test.mjs` asserts the gateway's hidden-mode `issue` return for exactly one forge reference and the extended no-write boundary.
- [ ] Outside hidden mode, the gateway ask, its three labels and its `when` condition are unchanged. The existing test at about line 356 passes with only the handoff-list token updated.
- [ ] In hidden mode, the gateway's arm runs only after Stage A returned `issue-reference` or `ambiguous`. Several forge references still hand off to `plan-issue`, which still stops before any tracker access. A parse failure falls through to local planning as requirement text, and `src/shared/apply-source-detection.md` is unchanged. A contract test asserts the arm's entry condition and three outcomes. `plan-issue`, `apply-issues`, remote `apply-review` and forge-target `review` keep failing closed (test at about line 26201 green).
- [ ] The read-only exception is stated once, in `src/shared/issue-tracker.md` rule 1, and names only `plan`'s local issue source. A test asserts that and asserts that `src/shared/config-migration-edge-cases.md` "Hidden mode" still states that no issue reference overrides the target and names no `plan` exception.
- [ ] In hidden mode, `plan-issue-local-source.md` resolves the read-only forge source without `issue-tracker` mode determination, searches `<RUNTIME_STATE_ROOT>/<plan.dir>/`, skips the base-OID plan search, omits the Issue Buddy warning, and states that no forge write happens (no comment, label, label migration, claim acquisition, branch, push or PR). A test asserts each arm.
- [ ] Rows P-LOC, P-TRK and S-PLA state the correct hidden-mode reason, and `test/unattended-planning-contract.test.mjs` passes.
- [ ] The `plan.md` frontmatter describes the hidden-mode direct path, and its `contextBudget` matches the build report.
- [ ] `plan-conventions.md`, `architecture.md`, both `configuration.md` guides and `remote-tracker.md` describe the hidden-mode local path. `plan-conventions.md` no longer contains "In hidden mode the handoff still stops before tracker access". `architecture.md` names `RUNTIME_STATE_ROOT` as the hidden-mode write location. The user configuration guide shows the `#<N>` form.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.

## Validation plan

- Run CI's order through `t3-project`: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Before review, confirm `git diff --quiet origin/develop -- src/shared/config-migration-edge-cases.md src/shared/issue-tracker-forge.md src/shared/remote-helper-contract.md src/shared/next-steps.md src/shared/apply-source-detection.md`.
- Run `pnpm eval <suite> verify` for all five suites. Expected: merge-gate, iterate, next-steps and focus show no new evidence debt, because none of them hashes an edited fragment. The build-context suite seeds every `src/tools/*.md`, but it has no recordings, so its debt already exists and does not change. Report any other debt as a finding.
- Manual check in a hidden-mode checkout (for example Dalo with issue #1050): run `effective-flow plan #1050`. Confirm that no question is asked, the plan file appears under the main checkout's `.effective-flow/plan/`, and the issue, its labels and its comments are unchanged on GitHub.

## Assumptions and open points

- Assumption: the base fetch into `refs/remotes/origin/<base>` is acceptable in hidden mode. It is a local ref update with no forge trace, as for delivery.
- Deliberately not included: making `plan-issue` itself plan locally in hidden mode. It stays tracker-bound and only points to `plan #<N>`.
- Accepted (user decision): a later run that ends on a hidden-mode plan with `**Issue:** #N` may still recommend `plan-issue <N>` (`src/shared/next-steps.md:103`), which stops in hidden mode. The reworded `plan-issue` stop message points to `plan #<N>`, so this dead end explains itself. `next-steps.md` stays unchanged, which avoids evidence debt in three suites.
- Deliberately not included: naming merge-gate's existing `pr-acceptance-sources` hidden-mode read as a contract exception. It stays a helper input.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         0 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    1 |
| Testability     |        0 |         1 |    0 |
| Scope           |        0 |         1 |    0 |
| Maintainability |        0 |         0 |    4 |

### Findings

- **Scope, Important, decided:** Stage A recognizes an issue reference only for the resolved tracker target. In hidden mode that target is `local`, so `#1050` could fall through as `ambiguous`. The user chose a gateway-only hidden-mode arm with `reference-parse`. Stage A and the `apply` consumers stay unchanged, and the external-reference case is dropped for hidden mode.
- **Testability, Important, incorporated:** the byte-identity test on `config-migration-edge-cases.md` would freeze a shared fragment against history. It is replaced by an invariant test plus a review-time `git diff --quiet` check.
- **Maintainability, Note, incorporated:** five tools include `issue-tracker.md` eagerly. The rule-1 exception stays one short clause within the existing line, and if it still adds lines, those hosts' budgets are updated.
- **Maintainability, Note, incorporated:** the exception is worded so that the read-only forge source is not a tracker target. The helper contract's "remote mode only" heading and its "offer local mode" branch yield to it, and both forge fragments stay unchanged.
- **Error cases, Note, decided:** a hidden-mode plan with `**Issue:** #N` can lead to a `plan-issue <N>` next step that stops. The user accepted this as documented. `next-steps.md` stays unchanged.
- **Maintainability, Note, incorporated:** the eval expectation now names build-context's existing, unchanged debt.
- **Maintainability, Note, incorporated:** the docs criterion uses named sentence checks instead of a line-wrapped grep. `architecture.md` gets the `RUNTIME_STATE_ROOT` write-location correction.

### Review history (2026-12-05, plan)

Result at that time: Approved

#### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        0 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    0 |
| Error cases     |        0 |         0 |    4 |
| Testability     |        0 |         1 |    1 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         0 |    3 |

#### Findings

- **Architecture, Important, incorporated:** the plan left open how the local source gets forge read access while the target is pinned to `local`. It now names a read-only forge source (host/CLI detection plus `repository-resolve`) without `issue-tracker` mode determination.
- **Scope, Important, incorporated:** the proposed exception sentence would have redefined "tracker access" for every hidden-mode workflow. It is now one exception in `issue-tracker.md` rule 1 that names only `plan`'s local issue source.
- **Testability, Important, incorporated:** editing `config-migration-edge-cases.md` would create evidence debt in the merge-gate, iterate and focus suites. That fragment now stays unchanged, because its rule does not cover a local plan. The eval expectation is corrected.
- **Scope, Note, incorporated:** the helper contingency was unnecessary, because remote-helper reads are not gated on visibility. The contingency is dropped and the helper reads are named correctly.
- **Maintainability, Note, incorporated:** the `pr-acceptance-sources` precedent is now cited as a helper input, not as a named exception.
- **Error cases, Note, incorporated:** in hidden mode the working-tree plan search now uses `<RUNTIME_STATE_ROOT>/<plan.dir>/`, so a run from a linked worktree finds an existing hidden plan.
- **Error cases, Note, incorporated:** the missing-base-dir premise was unproven. The base-OID plan search is now skipped in hidden mode, and the base fetch stays for code examination.
- **Maintainability, Note, incorporated:** rows P-LOC, P-TRK and S-PLA are now corrected, not only anchor-checked.
- **Maintainability, Note, incorporated:** `docs/developer-guide/architecture.md` was added. The Issue Buddy concept is deliberately left historical.
- **Error cases, Note, incorporated:** the legacy-number edge case is restated as `1050` versus `#1050`, and the docs and stop message show the `#<N>` form.
- **Error cases, Note, incorporated:** the gateway's no-write boundary now covers the hidden-mode return.
- **Testability, Note, incorporated:** new and changed prose assertions name their invariant.

## Open points

- No open points.

## Build completion

**Requirement:** In hidden mode, `effective-flow plan #<N>` with a single forge issue reference writes a local plan from the issue without the gateway question and without any forge write. Implemented as planned, continuing on plan pull request #927.

**Architecture decisions:** As planned. The tracker target stays `local`. One named read-only exception in `src/shared/issue-tracker.md` rule 1 covers the issue, its comments, author permission and open pull requests. The gateway's hidden-mode arm parses with `reference-parse` only after Stage A returned `issue-reference` or `ambiguous`. `config-migration-edge-cases.md`, `issue-tracker-forge.md`, `remote-helper-contract.md`, `next-steps.md` and `apply-source-detection.md` are unchanged.

**Affected files:** `src/shared/{issue-tracker,plan-input-gateway,plan-issue-local-source,scored-decisions,unattended-planning}.md`, `src/tools/{plan,plan-issue}.md`, `test/{workflow-contracts,unattended-planning-contract}.test.mjs`, and `docs/developer-guide/{plan-conventions,architecture,configuration}.md`, `docs/user-guide/{configuration,remote-tracker,tools-understand}.md`.

**Implementation details:** Review hardening added three behaviors to the planned arms:

- A bare four-digit value never enters the hidden-mode arm.
- A parsed repository is re-checked with `reference-parse` against `repository-resolve`. A mismatch stops with `REFERENCE_REPOSITORY_MISMATCH` before any issue read.
- The hidden search also covers `<RUNTIME_STATE_ROOT>/<plan.dir>/archive/`.

Deviation from the affected-files list: `docs/user-guide/tools-understand.md` was updated because its `plan` section was invalidated (and already stale).

No `contextBudget` changed.

**Test results:**

- Passed: `pnpm agent:check`, `pnpm test:preflight`, `node build.mjs` and `pnpm test:distribution`.
- Passed: 21 affected test files, 2413 tests, 0 failures, 72 in-suite skips. This covers six new invariant-named hidden-mode tests plus three for the review edge cases.
- Not executed: the full `pnpm test` (host-timeout: beyond the validator's foreground limit). No local full-suite evidence exists (environment: host-timeout); CI runs the full suite on the pull request.

**Pending post-merge criteria:** None declared. The manual hidden-mode check in a hidden checkout (for example `effective-flow plan #1050` in Dalo) from the validation plan remains to be done.

## Review findings

**Date:** 2026-12-05
**Reviewer:** effective-flow-nodejs-reviewer

### Summary

| Status                 | Count |
| ---------------------- | ----: |
| Fixed                  |     8 |
| Open / Not implemented |     0 |

One further Note (the out-of-list `tools-understand.md` edit) was kept as a documented deviation.
