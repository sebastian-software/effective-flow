## Integration of a concept run

The observer's steps from a finished package to the remote integration branch. Run and integration
operations take the inputs `autopilot-concept-run` "Calls" defines. The branch only gains commits: never
rebase, reset, amend or force push it. Never commit on it by hand either, except the resolved merge of the
one conflict attempt (`autopilot-delivery-conflict` "Observer of a concept run").

### Integrate a package

The action `integrate` names `package`, `branch`, `headOid` and `archivePath`. In this order:

1. integration `sync` takes over commits a person or `{{SKILL:iterate}}` pushed. `conflict` or an earlier leftover: `rollback`, then `sync`
   once more.
2. integration `integrate` with `{package}`.
   - `delivered`: the remote branch already holds the package. `mark-done` with `{package}` and `run-next`; no
     check, no push.
   - `conflict`: "Failed integration".
   - `contained`, `fast-forward`, `merged`: continue.
3. **Archived plan.** `plan-publication.mjs scan` with
   `{cwd: <integration checkout>, runState: "unattended", planFile: <archivePath>}`; it now holds the completion
   report too. An entry in `data.blocking`: `rollback`, then run `package-reject` with kind `plan-content` and the
   IDs as reason.
4. With `validationRequired: true`: "Validate".
5. **Order.** `concept-delivery` "Delivery order": `order-append` with the integration checkout and its current head
   as `commit`, then integration `commit-order` with `{artifactDir: <plan.dir>}`. `PLAN_NOT_ELIGIBLE` with
   `plan-without-deltas` skips both.
6. "Push".
7. integration `mark-done` with `{package}`. It proves that the remote branch holds the package. Only now is it
   `done`; `run-next` brings it into the pull request.

```lazy-include
concept-delivery
when: step 5 calls `order-append`, or a publication check returned a blocker; read only "Delivery order" and "Publication evidence"
```

### Validate

A merge commit is pushed only after the complete validation of exactly that head.

1. With `setup: "pending"` in the run's `integration` field, run `worktree.setup` in the integration checkout as
   `worktree-integration` defines it, then integration `setup-record` with `{result: "complete"}`, or `"skipped"`
   without a setup. A setup refused for capacity records nothing, stays `pending` and is `not executed (capacity)`
   in step 3, also when `MERGE_REFUSED` of `integrate` asked for it. Every other failed setup, and one refused for
   another operation outside a validation, is "Stop the pass".
2. Hand `{{AGENT:code-validator}}` the integration checkout, its head, the complete validation the project
   prescribes and the `Capacity wait:` line. It reads and runs, and changes nothing. The observer binding
   of `top-level-gate-run` decides whether it gets a `Deferred gate:` or a `Long command:` line. The observer
   owns the capacity budget: before the first check of this session it builds the line as
   `capacity-refusal-retry` "One budget per run" says, keeps it in the wisdom file, and hands on the line the
   last worker returned.
   <!-- spawn-site:autopilot-concept-integration/validation -->
3. By result:
   - **Passed**, with a clean checkout at the same head: integration `validation-record` with `{headOid}`. Without
     that record `push` refuses with `UNVALIDATED_MERGE`.
   - **`not executed (capacity)`**, also when only a preparing step of the validation, such as the runner's version
     check, was refused: `rollback`, then run `package-wait` with `{package}`. The implementation stays and other
     packages go on. `run-next` offers the integration again once a thread of the run that worked during this
     attempt has a result; without one the next start by the user repeats it. No merge is kept waiting,
     whatever `capacity-refusal-retry` "Waiting for capacity" says.
   - **Red**, or a required check without an accepted result: "Failed integration". A lost validator is neither: "A
     lost worker" of `autopilot-concept-run`.
   - Red or without capacity after a `sync` that belongs to no package: `rollback`, then "Stop the pass". It
     names the checks; the commits a person pushed stay as they are.

The merge of the delivery base is validated the same way; `autopilot-concept-end` says what its failure means.

```lazy-include
capacity-refusal-retry
when: the `Capacity wait:` line of this session has to be built, or a check of the observer is `not executed (capacity)`
```

```lazy-include
top-level-gate-run
when: this site is about to start a gate-running worker in any validation mode, or to dispatch a delegated `merge-gate` run or an `iterate` round, or a worker result carries a `Deferred commands:` line
```

```lazy-include
full-suite-limits
when: the complete validation is about to start or be deferred, or a check reads `not executed (time)`
```

```lazy-include
worktree-integration
when: `setup` of the integration checkout is still `pending`; read only its setup rule
```

### Failed integration

integration `rollback` first, always: it drops the commits that were never pushed, and the package branch keeps
them. Then run `package-rework` with `{package, reason}`. `reason` names the conflicted paths or the failed checks in at
most 300 characters, without raw output. The package is implemented once more from the current branch;
a second failure blocks it. A non-empty `missedOverlap` names the packages delivered since this
implementation started: the helper then has the plan checked against them and lets the package run
alone. Decide nothing yourself; `run-next`.

### Push

Every push of the integration branch, with or without a package. With a recorded pull request read its state
first with `remote-tracker.mjs pr-read`: merged or closed takes the exit of `pull-request-not-open` below, a
failed read that of `forge-read-failed`.

1. **Without a `done` package** call integration `push` without `evidence` first; it admits only the approved
   concept and approved open plans. `EVIDENCE_MISSING`: continue with step 2.
2. **Base.** integration `base-check` fetches the delivery base and changes no branch. For `conflict`:
   - `blocksRun: true`: the base conflicts with the pushed branch itself, and every further package would
     fail the same way. The helper recorded that for the run: `rollback`, then `run-next`, which starts no further
     package, waits for the running threads and then returns the steps of the end. The package stays `implemented`.
   - `blocksRun: false`: only this package conflicts. `rollback`, then `package-reject` with kind
     `delivery-base-conflict`. Without a package: `rollback` and "Stop the pass", naming the `paths`.
3. **Evidence.** The "Publication recheck" of `requirement-deltas` on that pair:
   `node <skill-root>/scripts/requirement-deltas.mjs merge-check <<< '{"cwd":"<RUNTIME_STATE_ROOT>","runtimeRoot":"<RUNTIME_STATE_ROOT>","tool":"autopilot","base":"<baseOid>","candidate":"<candidate>","route":"forge","artifactDir":"<plan.dir>","publication":<{"pullRequest":<number>}|{}>}'`
   with `baseOid` and `candidate` of step 2. `{}` only while the run records no pull request.
4. **Push.** integration `push` with `{evidence: <the check's data, unchanged>}`.

| Refusal                                                                                                                                                                                      | What follows                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Check: `target-moved`; push: `EVIDENCE_STALE` with `other-base`                                                                                                                              | Step 2 again: fetch and check.                                                                                                                                                                                                                                                                                                                                                   |
| Check: `target-unreadable`, `delta-target-unreadable`, `forge-read-failed`, `pull-request-identity-unproven`; push: `REMOTE_UNREACHABLE`                                                     | `rollback`, then "Stop the pass". The package stays `implemented`; an unreachable forge blocks nothing.                                                                                                                                                                                                                                                                          |
| Check: `pull-request-not-open`                                                                                                                                                               | "Ending all threads" of `concept-run-thread-wait`, `rollback`, `release`, run `close`. `BRANCH_IN_USE`: leave that checkout alone, go on with `release`, as far as it succeeds, and `close`, and name its path. The message says that the pull request was merged or closed and names a thread that may still work, with `{{SKILL:cleanup}}` as the next step once it has ended. |
| Check: `follow-up-approval-withdrawn`, `follow-up-approval-required`, `pushed-entry-changed`, `not-a-follow-up-plan`, `follow-up-plan-without-decision`, or any failure that names `revises` | `rollback`, then "Stop the pass" with the `plan`, `revises` and `repair` of the failure, whatever stands beside it. The package stays `implemented`: it did not cause this, so never `package-reject` it.                                                                                                                                                                        |
| Check: every other code                                                                                                                                                                      | `rollback`, then `package-reject` with that code as kind. After `rework` for `delta-base-stale`, `delta-id-used`, `delta-id-retired` or `delta-unknown-id`, "Failed integration" says what `missedOverlap` means.                                                                                                                                                                |
| Check: `pull-request-head-not-contained`; push: `REMOTE_MOVED`, or `PUSH_REJECTED` by `remote`                                                                                               | integration `sync`, validation when it requires one, then step 2: one new attempt. `sync` answers `conflict`: `rollback`, then `run-next`, which starts the step again on the moved branch. A second refusal is `rollback` and "Stop the pass".                                                                                                                                  |
| Push: `PUSH_UNCONFIRMED`                                                                                                                                                                     | `push` again with the same evidence; the remote decides.                                                                                                                                                                                                                                                                                                                         |
| Push: `REMOTE_BRANCH_DELETED`, `REMOTE_REWRITTEN`                                                                                                                                            | Overwrite nothing and repeat no package. "Stop the pass", naming the finished packages the remote no longer holds.                                                                                                                                                                                                                                                               |
| Push: `SECURITY_STOP`, `FINDING_UNCOLLECTED`, `THREAD_STATE_UNREADABLE`                                                                                                                      | `rollback`, then "Refused for a thread" of `autopilot-concept-run`.                                                                                                                                                                                                                                                                                                              |
| Push: every other code                                                                                                                                                                       | `rollback`, then "Stop the pass" with the code.                                                                                                                                                                                                                                                                                                                                  |

In a local run the exit of `pull-request-not-open` ends the own stage and releases its worktrees before `close`, as
`autopilot-concept-local` "End a stage" and "Release the worktrees" say.

A failure with a `blocker` (`delta-publication-refused`, `delta-order-invalid`) has that as its code in
this table. Without a package, "every
other code" of the check is `rollback` and "Stop the pass", except for the final merge of the delivery base,
where `autopilot-concept-end` goes on without that merge. Never compute or edit evidence by hand, and never use
it for another head.

```lazy-include
requirement-deltas
when: the publication check of a push failed and its repair has to be named; read only "Publication recheck"
```
