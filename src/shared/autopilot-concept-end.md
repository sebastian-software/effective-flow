## End of a concept run

### Final check

The action's `conflictAttempt` tells whether the delivery base conflicts with the pushed branch.

1. integration `base-check`.
   - `current`: no merge. With `conflictAttempt: true` record integration `base-record` with `{result: "resolved"}`: an
     earlier attempt landed before its record. `BASE_NOT_MERGED`: that merge never reached the remote, so
     `rollback` and start step 1 again.
   - `clean`, and the run records no `base.attempt`: integration `base-merge`, then "Validate" and "Push" of
     `autopilot-concept-integration`. `base-merge` answers `conflict`: the base moved, start step 1 again. A red
     validation, or a push refused for its content ("Check: every other code"): `rollback`, `base-record` with
     `unresolved`, then step 2 without that merge. Missing capacity: `rollback`, `base-record` with `capacity`;
     the run then pauses. After the push record `resolved` with `conflictAttempt: true`. An unreachable target
     stays "Stop the pass".
   - `clean` after a used attempt: no further merge.
   - `conflict` with `conflictAttempt: false`: `run-next`. The helper recorded it, and the attempt comes next, unless
     the one attempt is used; then continue with step 2.
   - `conflict` with `conflictAttempt: true`: the one attempt, `autopilot-delivery-conflict` "Observer of a concept
     run". It ends with its `base-record`; then `run-next`.
     With `conflictAttempt: true` every outcome here ends with `run-next`: packages the conflict held back come first.
2. **"Done when".** With the pushed head equal to the checkout's head, hand a fresh read-only leaf the integration
   checkout, the absolute path of the fixed concept copy (`concept-run-approval.mjs concept-read`) and the
   packages `run-read` shows as `done`. It checks every "Done when" statement of these packages and of the concept
   against the branch, names file evidence, runs no suite, changes nothing, and returns each unmet or
   unprovable statement as one sentence of at most 500 characters. A statement that needs a person is a gap.
   <!-- spawn-site:autopilot-concept-end/done-when -->
3. run `final-check-record` with `{headOid: <pushed head>, gaps}`, at most 50. Gaps go into the report and change nothing:
   no package runs again for them. A declined or failed leaf is one gap that says so. `HEAD_MISMATCH`: start
   this check again.

`run-next` then returns the last update of the pull request and `end`.

```lazy-include
autopilot-delivery-conflict
when: `base-check` returned `conflict` for an action with `conflictAttempt: true`; read "Observer of a concept run" first
```

### End

In a local run first `autopilot-concept-local` "Release the worktrees"; step 3 does not apply.

1. integration `release`. `UNPUSHED_COMMITS`: `rollback` first. `kept` names the worktree and its reason.
2. run `close`. Afterwards only a new start continues.
3. Tidy each package thread of the run as `concept-run-thread-wait` "Stopping and tidying" allows. A thread whose end is
   not proven stays; settling it could end its work.
4. Delete the wisdom file and give the final message.

**Final message,** in the chat language: the pull request, or why there is none; the points marked "needs your
decision" with their IDs, and that `{{SKILL:iterate}} <PR> "<ID>: use <option>"` changes a decision of a finished
package; every package that is blocked with its reason, skipped with the package it depends on, or not
started; the gaps of the final check; a delivery base that was not merged, with its cause (a conflict, failed
checks or a refused push); a report somebody
edited and that was left alone, found no room or left out details; the kept worktrees and branches with their paths; and the next step.
`{{SKILL:merge-gate}} <PR>` asks for the final confirmation of the plans and requirement changes. On Gitea a pull
request with requirement changes is merged by hand. Blocked and skipped packages run at the next
`{{SKILL:autopilot}} <concept-file>`. When everything was blocked before a plan was approved, there is no pull
request, only the reasons. Phase 6 of `{{SKILL:autopilot}}` stays replaced, but its `next-steps` ending applies.

### Pause

`paused` names packages without test capacity, or the final check that lacks it. Take "Stop the pass" and report
"paused" with these packages and their kept worktrees and branches.

### Stop the pass

The run stays open, and only a new `{{SKILL:autopilot}} <concept-file>` by the user goes on:

1. Leave every package thread that still works alone, but stop its waiter, so that no wake continues the stopped
   run. The next start collects the thread. In a local run stop what this session still runs for its stage; the
   stage stays open, and its worktree and notes stay.
2. integration `rollback`, then `release`, as far as they succeed, so that the branch can be checked out elsewhere.
3. Say that the run is open and stopped, the exact cause, a follow-up plan by its path and decision ID with the
   `repair` when its approval stopped the push, the last recorded step, the pull request and
   pushed branch, every thread that still works, and that command. A forge or remote that was unreachable
   blocked no package.
