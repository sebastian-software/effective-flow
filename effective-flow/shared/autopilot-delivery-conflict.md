## Portable worker delegation

Names matching `effective-flow-<worker>` in this instruction identify bundled worker contracts, not installed custom-agent roles. Only the workflow/tool orchestrator starts workers or analysis fan-out. When a worker is selected, read only its matching `workers/effective-flow-<worker>.md` file, then delegate through the host harness's built-in general-purpose subagent mechanism when permitted and available or the eligible T3 transport in shared/t3-delegation-transport.md, subject to the delegation mandate and any route already fixed by the caller. Use zero inherited turns when supported, otherwise the smallest supported history. Use that contract as the worker instructions and add a compact, self-contained handoff containing the objective, relevant artifact paths, anchors, scoped paths and ownership, execution and runtime-state roots when writes are allowed, resolved language, authority and write limits, and completion protocol. The worker is a leaf executor: it starts no child and returns missing essential context to the orchestrator. Do not request a custom role by the contract name. If neither route is available, stop with a clear explanation; a single spawn the host refuses at run time is a declined delegation and follows the site's existing handling. Never claim that an undiscoverable worker ran.

## Autopilot delivery base

The first pre-delivery step, on an issue and a plan source alike: it checks whether the base moved
past the delivery branch's merge base and makes **exactly one** automatic attempt to resolve a
textual conflict with it. Its only outcomes are no merge commit or one merge commit on the
unrebased head. An unresolved conflict is **no blocker**: the run continues to the remaining
pre-delivery steps, `pr-appendix` and `effective-flow pr`, and publishes the draft with the appendix's
"Delivery base" flag; resolving it is left to a later session such as `effective-flow merge-gate`.
Never rebase, reset, force-push or retry here.

This attempt is not eligible for top-level gate runs: autopilot keeps no wisdom file, so its run has
no session id with a liveness marker. Until it has one, it sends no `Deferred gate:` line, and its
resolver and validator run their gates in their own turn as before.

`<head-oid>` is the verified handback commit, `<branch>` the workflow's delivery branch and `<base>`
the resolved local base branch of that delivery. Each reaches a command only as one single-quoted
argument with every `'` written as `'\''`; every Git call names its root with `git -C`.

**Load on demand:** Read `shared/merge-gate-conflict-resolution.md`, when step 2 returned `proof: "conflict"` and step 3 makes the attempt.

**Load on demand:** Read `shared/config-merge-gate-keys.md`, when step 3 resolves `mergeGate.conflictResolution`.

**Load on demand:** Read `shared/worktree-integration.md`, when step 4 has created the attempt worktree and is about to run its setup.

**Load on demand:** Read `shared/worktree-conflict-stop.md`, when step 4's `worktree path-resolve` for the attempt worktree returned a `source` other than `environment` and a `worktreePath` that a loaded system, `CLAUDE.md`, `AGENTS.md` or host instruction forbids, and its `worktree path-prepare` has not run.

1. **Fetch.** `git -C <RUNTIME_STATE_ROOT> fetch origin 'refs/heads/<base>:refs/remotes/origin/<base>'`.
   A failed fetch, like any error envelope below, is a `post-branch-failure` blocker.
2. **Check.** Make the literal `autopilot.mjs delivery-base-check` call with
   `{cwd, runId, headOid: <head-oid>, baseRef: <base>}`. It reads only and returns
   `{moved, mergeBaseOid, baseOid, commitCount, proof, reason, conflictCount, conflictedPaths}`.
   - `moved: false`: nothing is recorded; the step ends.
   - `proof: "clean"`: no merge commit; step 11 records `result: "none"`.
   - `proof: "unavailable"`: step 11 records `result: "unchecked"` with the proof's `reason`.
   - `proof: "conflict"`: continue with step 3.
3. **Mode.** Resolve `mergeGate.conflictResolution` as `config-merge-gate-keys` defines it.
   `off` makes no attempt: step 11 records `unresolved` with `conflict-resolution-off`.
   `ask` cannot be posed in this unattended run and counts as the one
   automatic attempt, unlike merge-gate's non-interactive `off`; the record keeps
   `conflictResolution: "ask"`. `auto` attempts.
4. **Checkout.** When the run holds `DELIVERY_ROOT` (an issue source's plan pull request), the
   attempt runs there. Otherwise (a plan source or the plan-on-base path) create a run-owned
   **attempt worktree** on `<branch>` with the mechanics `autopilot-issue-source` "Restore the
   plan" uses for the delivery worktree: `worktree add` without `-b` at the path `worktree
path-resolve` and `worktree path-prepare` give for purpose `delivery` and `sessionId`
   `<run-id>-delivery-base`, with `worktree-conflict-stop` between them, a receipt with workflow
   `autopilot` and purpose `delivery`, `worktree record-init` with that `sessionId` (purpose
   `delivery` requires the path to end in the session id) and `creationOid` `<head-oid>`, then
   `worktree.setup`. A location conflict there creates nothing and records `unresolved` with
   `worktree-location-conflict`, no blocker. When `record-init` fails after `worktree add`, run
   `git -C <RUNTIME_STATE_ROOT> worktree remove '<path>'` without `--force`; if that fails, keep the
   worktree and report its path. The checkout must be on `<branch>` at `<head-oid>`, and
   `git -C <checkout> status --porcelain` must print nothing. A dirty checkout, a held branch or a
   failed creation, `record-init` or setup records `unresolved` with `checkout-unavailable`.
5. **Merge.** `git -C <checkout> merge --no-ff --no-commit '<baseOid>'`, with the full `baseOid`
   of step 2. Only a merge that stops with conflicts continues; any other outcome is
   `merge-failed`.
6. **Contract.** The attempt applies the "Conflict-resolution delegation contract" and "Conflict
   validation mode" sections of `merge-gate-conflict-resolution` unchanged, with these
   substitutions: bind `<validationBaseBranch>` to the resolved local base branch `<base>` unchanged;
   run state non-interactive; the attempt's checkout as the provisioned checkout;
   no wisdom file in the ordinary path, the record of step 11 replaces it; no push, `effective-flow pr` pushes, so every
   "push nothing" there means "commit nothing" here; no rounds, one attempt; no `Deferred gate:`
   line. The ceiling call keeps `tool: "merge-gate"`; where no pull request exists yet, the
   `pr-status-read` alternative is unknown. In hidden mode (`HIDDEN_MODE`) the ceiling is `full`
   whatever that call returns, so step 10 keeps Git's default message: detection still runs, the
   eligibility diagnostics record `full` with the reason `hidden mode`, and no proposal line for
   `mergeGate.conflictValidation: quick` is emitted.
7. **Resolve.** Capture the conflict state, determine the candidate mode and hand the conflict to
   `effective-flow-merge-conflict-resolver` per that contract. A capacity wait return takes the wait
   exit below, before independent verification;
   any other `ABORT` or a declined spawn is `resolver-abort`.
   Tier `deep`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`).
   Model selection site: `autopilot-delivery-conflict/resolver` (`shared/model-selection.md`).
8. **Reconcile, then verify independently**, in that order, through `effective-flow-code-validator` in
   the effective mode. Both handoffs use the run's `Capacity wait:` line. A `not executed (capacity)`
   check is read first and is neither a signature nor a failing verdict. If it still cannot start,
   take the wait exit below. A check `not executed (time)` keeps its cause's handling per
   `full-suite-limits`. A reconciliation mismatch, a failing or unverified verification and
   an environment signature remain `verification-failed`.
   Tier `standard`: Claude Code Agent tool `model: sonnet`, `effort: medium`; Codex spawn `model: gpt-6.1-terra`, `reasoning_effort: medium` (rules: `model-tiers`, no downward move).
   Model selection site: `autopilot-delivery-conflict/verification` (`shared/model-selection.md`).
9. **Review** the staged merge with the routed reviewers that contract's review bullet selects
   through `pre-commit-review`. A review that does not pass is `review-failed`.
   Tier `deep`: Claude Code Agent tool `model: opus`, `effort: high`; Codex spawn `model: gpt-6.2-sol`, `reasoning_effort: high` (rules: `model-tiers`).
   Model selection site: `autopilot-delivery-conflict/review` (`shared/model-selection.md`).
10. **Complete or abort.** On success complete exactly one merge commit in the checkout. Under
    effective `full` keep Git's default message: `git -C <checkout> commit --no-edit`. Under
    effective `quick` run
    `git -C <checkout> commit --no-edit --cleanup=strip --trailer 'Effective-Flow-Conflict-Validation: quick'`,
    which drops the `# Conflicts:` comment lines and ends the message with the quick marker; the
    `quick-marker-scan` call with `{cwd: <checkout>, baseRef: <validationBaseBranch>, headSha: <merge commit>}`
    must list the commit before the record. No `Co-Authored-By` trailer and no AI attribution. On
    any failure from step 5 on, while `git -C <checkout> rev-parse -q --verify MERGE_HEAD` finds a
    merge in progress, run `git -C <checkout> merge --abort`, leaving the branch at `<head-oid>`.
11. **Record.** Make the literal `autopilot.mjs delivery-base-record` call with `cwd`, `runId`
    and all thirteen record fields: `mergeBaseOid`, `baseOid`, `commitCount`, `conflictCount` and
    `conflictedPaths` copied from the check, `result`, `reason`, `conflictResolution`,
    `validationMode`, `headOid` (`<head-oid>`), `mergeOid`, `checkout` and `branch` (`<branch>`
    exactly when `checkout` is set), with `null` for every field the result does not use:
    - `none`: `reason`, `conflictResolution`, `validationMode`, `mergeOid`, `checkout`, `branch`
      null;
    - `unchecked`: `reason` the proof's, every other field but the first three and `headOid` null;
    - `resolved`: `reason` null, `conflictResolution` `ask` or `auto`, the effective
      `validationMode`, `mergeOid` the merge commit, `checkout` its absolute root;
    - `unresolved`: `reason` names the failed step, `mergeOid` is null, `conflictResolution` as resolved, the
      `validationMode` determined so far or null, `checkout` the attempt's root, null for
      `conflict-resolution-off`, `checkout-unavailable` and `worktree-location-conflict`.

    The helper verifies a named checkout with Git: on `refs/heads/<branch>`, a `resolved` tip with
    exactly the parents `[headOid, baseOid]`, an `unresolved` branch still at `headOid` with no
    merge in progress, and in both a clean checkout after the commit or abort. Its error envelope,
    a failed `merge --abort` or an unverified quick marker after the commit is a
    `post-branch-failure` blocker.

**Wait exit and re-entry.** Bind `autopilot` to the actual attempt checkout and its owning
session with gate `delivery-base-resolution` or `delivery-base-verification`. Retain the verifier
handoff and resolver record locally, with the base and head OIDs; skip steps 9–11 and withdrawal,
including `git merge --abort`. After explicit resume, apply the shared identity checks before
any action, require the original merge parents and authority, and re-enter only the recorded
stage using the existing step 7 or 8 dispatch. After verified success, continue through review
and commit in steps 9–10, then hand the result back locally for gated delivery: never write to
the closed Autopilot ledger or automatically publish on this recovery path. If identity cannot
be established, keep the checkout and stop for reconciliation.

**Withdrawal.** Withdraw an attempt worktree that has a record after step 11 with one `worktree remove` call
(`sessionId` `<run-id>-delivery-base`, its record id), whatever the attempt's result. Only when the
step ends in a `post-branch-failure` blocker, transition its record `active` → `aborted` instead,
keep it and report its path. `DELIVERY_ROOT` stays with "Restore the plan".

From here the remaining pre-delivery steps and the workflow's final head OID use the branch tip:
the merge commit after `resolved`, otherwise `<head-oid>`. After `resolved`, `delivery-confirm`
refuses a pushed head that does not contain the merge commit (`MERGE_NOT_DELIVERED`), a
`post-branch-failure` blocker.
