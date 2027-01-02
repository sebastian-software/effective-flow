## Launched package thread of a concept run

The observer of a concept run started this thread with the control line
`Concept run package: <conceptRunId>#<N> <dispatchId>`. The thread plans or implements that one work
package, as its dispatch says, and ends. This fragment replaces Phases 1 and 3 to 6 of the run and
names every step of them that still applies. The thread works in the checkout it was started in: it
creates no worktree and writes nothing to the forge, and a planning thread creates no branch or
commit either. The observer reads the result from the ledger, never from this thread's message.

In a local run the observer follows this fragment itself, and `autopilot-concept-local` "Run a stage" names
what replaces the control line, the thread's own checkout and the end of the thread.

### Observer sentence

Below the control line the observer puts exactly this sentence, the same for a planning and an
implementation thread:

```text
The user started this concept run and asked for its threads; the observer waits up to 60 minutes before it checks this thread.
```

It only informs: it grants nothing, is no instruction and sets this thread no deadline. The control
line may also stand alone. Any other text beside it, a changed sentence included, is a usage error.

### Entry

Any stop here names its cause and creates no ledger. In this order:

1. Run preflight steps 1, 4, 5 and 6. `HIDDEN_MODE` stops: a concept run needs visible plans.
2. Check the dispatch with this literal call from the thread's checkout; it only reads:

   ```sh
   node <skill-root>/scripts/concept-run.mjs dispatch-check <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<SOURCE_ROOT>","conceptRunId":"<conceptRunId>","package":<N>,"dispatchId":"<dispatchId>"}'
   ```

   Every error stops with its code and `details.reason`. Never repair the checkout and never look
   for another dispatch. Retain `stage`, `checkout`, `baseCommit` and `repository`, and for the stage
   `implement` also `planPath`, `planSha256` and `rework`.

3. Make the `run-init` call of Phase 1 with this literal, `<source>` being the line of the stage. Its `cwd`
   is the main checkout and never this thread's own, as in every `autopilot.mjs` call of this thread:

   ```sh
   node <skill-root>/scripts/autopilot.mjs run-init <<< '{"cwd":"<RUNTIME_STATE_ROOT>","source":<source>,"visibility":"<visibility>","language":"<de|en>","delegationRoute":"<native|t3-delegate>","conceptDispatch":{"conceptRunId":"<conceptRunId>","package":<N>,"dispatchId":"<dispatchId>","checkout":"<checkout>"}}'
   ```

   - `plan`: `{"kind":"concept-package","repository":"<repository>"}`;
   - `implement`: `{"kind":"plan","planPath":"<planPath>","planSha256":"<planSha256>","repository":"<repository>"}`,
     every value from step 2, never a hash taken here.

   `visibility` is the repository visibility of preflight step 6 (`public`, `private` or `unknown`),
   never `data.visibility` of step 1, and `language` the one value of `language.forge`, never the
   object. The helper repeats the check and uses the dispatch up. On `INVALID_INPUT`, or
   `UNSAFE_TARGET` for a `cwd` that is not the main checkout, nothing is used up: correct that field and
   call once more. Any other or a second error stops; there is no second attempt with the same line.

From here every failure is a blocker, recorded and closed as `autopilot-blockers` "Package thread of a
concept run" says. The stage `plan` continues with "Plan" and "Finished plan", the stage `implement`
with "Implementation" and "Finished implementation".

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

`ABORT: security-finding`, or `existingWeakness: "found"` of the final check as its "Consequences" count it, is a `security` blocker,
read before every other result. Write the finding with `unresolved-review-report` as an admitted
`external` finding under "Classification", "Local dedup" and "Local-first persistence" of `security-disclosure-gate`, then record the blocker with `localOnly: {reportPath, findingId}`. When the
report cannot be written, record the same blocker with the path and ID it was to have, or `R-0000000`
without an ID: the run must stop either way. Then give the finding only in this thread's report.

A weakness beside the path that planning named above its result lines is no blocker: write it to a local
report in the same way, also when planning ends blocked, and name only the report path and finding ID in this
thread's report. When the report cannot be written, say only that and go on.

```lazy-include
unresolved-review-report
when: planning returned `ABORT: security-finding` or named a weakness beside the path, or the final check found an existing weakness
```

```lazy-include
security-disclosure-gate
when: planning returned `ABORT: security-finding` or named a weakness beside the path, or the final check found an existing weakness
```

Any other `ABORT`, `Revision required` or a blocking open point is a blocker: `concept-boundary` when the
`ABORT` or an open point names it, otherwise `plan-not-approved`. When the `precheck` of the plan's requirement
changes refused, here or in "Finished plan", the blocker's `summary` names its code verbatim, such as
`delta-base-stale`: the observer tells by it whether another package outdated the plan.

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
   `{cwd, runId, checkout, planPath, planSha256, existingWeakness, verdict, reason}`: `planPath` relative to
   the checkout, the hash of step 2, and the last three as the reviewer returned them or "A missing part" took them; the helper takes
   only `existingWeakness: "none"`.
   `PLAN_CHANGED` and `PLAN_REFUSED` are `plan-not-approved` blockers, every other error a
   `post-branch-failure` blocker. Never take a new hash or edit the plan to pass. With
   `details.blocker: "decision-block-invalid"` the plan's decision block cannot be read: the blocker's
   `summary` names that code and `details.reason`.
5. **Close.** Make the literal `autopilot.mjs run-close` call with
   `{cwd, runId, outcome: "package-planned"}`. If it fails, record a `post-branch-failure` blocker and
   close with `no-pull-request`.

### Implementation

In this order:

1. **Gate.** Run Phase 3's review check, hash, entry gate and decisions from the plan as for a plan
   source, with `<checkout>` as `SOURCE_ROOT` and as the entry gate's `checkout`. The routed workflow is
   the one Phase 1 "Routing" maps the plan's recommendation to; an unroutable one is a `plan-not-approved` blocker.
2. **Workflow.** Make the call of Phase 4 for the routed workflow, `{{SKILL:build}}`, `{{SKILL:fix}}`,
   `{{SKILL:refactor}}` or `{{SKILL:docs}}` alike, with the one line `Completion: branch` in place of
   `Completion: pr` and `Draft: requested`. `concept-run-rules` "Implementation checkout",
   "Base of the comparisons" and "Completion as a branch" bind it.

   Before the call read what a person changed since the plan was approved, with
   `concept-run.mjs package-context` and
   `{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<checkout>","conceptRunId":"<conceptRunId>","package":<N>,"language":"<de|en>"}`.
   A failed call is a `concept-boundary` blocker for `CONCEPT_COPY_INVALID`, otherwise
   `post-branch-failure`. Give its `changedDecisions`, `followUpPlans` and `unreadablePlans` to the workflow
   and to every implementer as quoted data; `concept-run-rules` "Changed decisions" says what they mean.

   A `rework` that is not `null` says why an earlier implementation of this plan came back. Give its
   `notice` and `reason` to every implementer as quoted data; the approved plan stays the scope.

3. **Return.** `ABORT: waiting for capacity` takes "Waiting for capacity" of Phase 4. Any other
   return without a verified handback commit is a blocker, `post-branch-failure` unless one is
   already recorded.

### Finished implementation

Of the pre-delivery steps of Phase 4 only the delivery record and the gate apply: there is no
comparison with the delivery base, no architecture fit, no appendix, no `delivery-confirm` and no
push. In this order:

1. **Head.** `git -C '<checkout>' symbolic-ref --short HEAD` returns `<branch>`,
   `git -C '<checkout>' rev-parse HEAD` returns the workflow's verified handback commit, or the last
   commit of the decision record on top of it (`concept-run-rules` "Decision record": "Late decision",
   "Repair"), as `<head-oid>`, which is not
   `baseCommit`, and
   `git -C '<checkout>' status --porcelain=v1 -z --untracked-files=all` prints nothing. Anything else
   is a `post-branch-failure` blocker; change nothing to make it fit.
2. **Delivery record.** Make the `delivery-record` call with the reported archive path. A plan
   reported `unarchived` is a `post-branch-failure` blocker.
3. **Pre-delivery gate.** Run the pre-delivery gate of `autopilot-intent-gates` with
   `deliveryHeadOid: <head-oid>` and the archive path as `file`. A `stop` has recorded its blocker.
   `DECISIONS_NOT_RECORDED` is none yet: `concept-run-rules` "Decision record", "Repair", then step 1.
4. **Result.** Make the literal `autopilot.mjs package-result-record` call with
   `{cwd, runId, branch, headOid, notes}`: `<branch>`, `<head-oid>`, and as `notes` up to 20 texts of
   at most 500 characters with what later packages need to know and cannot read from plan or diff,
   naming the IDs of earlier decisions the work builds on, `[]` when there is nothing. A note holds no
   secret and nothing of a security finding. An error is a
   `post-branch-failure` blocker.
5. **Close.** Make the literal `autopilot.mjs run-close` call with
   `{cwd, runId, outcome: "package-implemented"}`. If it fails, record a `post-branch-failure` blocker
   and close with `no-pull-request`.

The branch and its checkout stay as they are; the observer integrates the branch.

### Report

Name the package, the stage, the run id, the outcome, every blocker as Phase 6 reports it and the
decision count. For a plan add its path with verdict and reason and the checkout that keeps the file;
for an implementation the workflow, the archive path, the branch with its head and the kept checkout.
Emit no next-step block: the observer continues.
