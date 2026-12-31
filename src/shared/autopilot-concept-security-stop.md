## Security stop of a concept run

A private security finding ends the run. Until the final message do nothing but these steps, in this
order. The finding, its existence, the stop and its package appear in no commit, pull request, report,
comment, thread message or title.

1. **Record.** `package-collect` with `security` has recorded it, and `run-next` shows it. For a finding of the
   observer's own worker call run `security-stop` with `{package}` at once, before anything else; leave out
   `package` when none is behind it. Then write the local report with `unresolved-review-report` and call
   `security-stop` again with `localOnly: {reportPath, findingId}` added. From the first call on `push`, dispatch
   and every pull-request step are refused. A push that already runs may complete. A further finding, of a
   thread or of a worker, is recorded in the same way and kept beside the first.
2. **Threads.** "Ending all threads" of `concept-run-thread-wait` for the `openDispatches` of `run-next`; in a local
   run "End a stage" of `autopilot-concept-local` for the own one, whose worktree stays. Then call
   `run-next` once more: its `localOnly` and `furtherFindings` are the reports of steps 4 and 6.
3. **Branch.** Stop an `active` gate of the observer (`top-level-gate-run` "Release") and a worker of it that still runs, then
   integration `rollback` and `release`, as far as they succeed. Both work after the stop. Leave the pull request untouched.
4. **Question.** Fetch the remote integration branch now, after any push that was running. Hand a fresh read-only
   leaf the path and finding ID of every local report, the repository and that remote head: does the branch behind
   the draft already contain the affected code? For each report it returns exactly `yes`, `no` or `unclear`. A
   declined or failed leaf is `unclear` for all.
   <!-- spawn-site:autopilot-concept-security-stop/exposure -->
5. **Close.** run `close`, also with a dispatch still open; the next start settles it. In a local run "Restart" of
   `autopilot-concept-local` says what its refusals mean.
6. **Final message.** Only this: the run stopped, the path of every local report with its finding ID
   and its answer of step 4, and each thread that may still work. No finding text, no package, no other result.
   `{{SKILL:autopilot}} <concept-file>` by the user is the only way on.

```lazy-include
unresolved-review-report
when: a worker of the observer reported the finding and no local report holds it yet
```

```lazy-include
concept-run-thread-wait
when: `openDispatches` names a package thread of T3 Code that has to be ended
```
