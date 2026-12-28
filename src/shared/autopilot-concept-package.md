## Launched package thread of a concept run

The observer of a concept run started this thread with one line,
`Concept run package: <conceptRunId>#<N> <dispatchId>`. The thread plans that one work package and
ends. This fragment replaces Phases 1 and 3 to 6 of the run. The thread works in the
checkout it was started in: it creates no worktree, branch or commit and writes nothing to the
forge. The observer reads the result from the ledger, never from this thread's message.

### Entry

Any stop here names its cause and creates no ledger. In this order:

1. Run preflight steps 1, 4, 5 and 6. `HIDDEN_MODE` stops: a concept run needs visible plans.
2. Check the dispatch with this literal call from the thread's checkout; it only reads:

   ```sh
   node <skill-root>/scripts/concept-run.mjs dispatch-check <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<SOURCE_ROOT>","conceptRunId":"<conceptRunId>","package":<N>,"dispatchId":"<dispatchId>"}'
   ```

   Every error stops with its code and `details.reason`. Never repair the checkout and never look
   for another dispatch. Retain `checkout`, `baseCommit` and `repository`.

3. `data.stage` `implement` stops: this version has no route for implementing a dispatched package;
   work package 6 of the concept autopilot adds it. Only `plan` continues.
4. Make the `run-init` call of Phase 1 with
   `source: {kind: "concept-package", repository: <repository>}` and additionally
   `conceptDispatch: {conceptRunId, package, dispatchId, checkout}`. `visibility` is the repository
   visibility of preflight step 6 (`public`, `private` or `unknown`), never `data.visibility` of
   step 1. The helper repeats the check and uses the dispatch up. An error stops; there is no second attempt with the same line.

From here every failure is a blocker, recorded and closed as `autopilot-blockers` "Planning run of a
concept package" says.

### Plan

Run `{{SKILL:plan}}` inline as Phase 2 defines, with exactly this envelope:

```text
Run state: non-interactive
Next steps: suppressed
Language context: source=<de|en>; documentation.user=<de|en>; documentation.technical=<de|en>; workflow=<de|en>; forge=<de|en>; git=<de|en>
Concept package: <conceptRunId>#<N>
Execution root: <checkout>
Decision mode: scored
Autopilot run: <run-id>
Decision budget: <remaining>
--- end of control lines ---
```

The plan keeps its decisions in its own machine block. Never extract them into this ledger: they
count against the package's later implementation ledger.

An `ABORT`, `Revision required` or a blocking open point is a blocker: `concept-boundary` when the
`ABORT` or an open point names it, otherwise `plan-not-approved`.

### Finished plan

```lazy-include
concept-plan-check
when: the finished plan of a concept package was hashed and its final check is next
```

In this order:

1. **One new plan, nothing else.** `git -C '<checkout>' rev-parse HEAD` still returns `baseCommit`,
   and `git -C '<checkout>' status --porcelain=v1 -z --untracked-files=all` lists exactly one entry,
   the untracked plan file the result named, below `<plan.dir>/`. Anything else is a
   `post-branch-failure` blocker; change nothing to make it fit.
2. **Hash.** Take the SHA-256 of the plan file before the reviewer starts.
3. **Final check.** Make the `package-context` call of `unattended-planning-package` "Planning input"
   again for `conceptPath`, then run `concept-plan-check` as the call site "on the finished plan". A
   failed call is a `concept-boundary` blocker for `CONCEPT_COPY_INVALID`, otherwise
   `post-branch-failure`.

4. **Record.** Make the literal `autopilot.mjs package-plan-record` call with
   `{cwd, runId, checkout, planPath, planSha256, verdict, reason}`: `planPath` relative to the
   checkout, the hash of step 2, and `verdict` and `reason` as the reviewer returned them.
   `PLAN_CHANGED` and `PLAN_REFUSED` are `plan-not-approved` blockers, every other error a
   `post-branch-failure` blocker. Never take a new hash or edit the plan to pass.
5. **Close.** Make the literal `autopilot.mjs run-close` call with
   `{cwd, runId, outcome: "package-planned"}`. If it fails, record a `post-branch-failure` blocker and
   close with `no-pull-request`.

### Report

Name the package, the run id, the outcome, the plan path with its verdict and reason, every blocker,
the decision count of the plan and the checkout that keeps the plan file. Emit no next-step block:
the observer continues.
