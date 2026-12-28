## Security stop of a concept run

A private security finding ends the run. Until the final message do nothing but these steps, in this
order. The finding, its existence, the stop and its package appear in no commit, pull request, report,
comment, thread message or title.

1. **Record.** `package-collect` with `security` has recorded it, and `run-next` shows it. For a finding of the
   observer's own worker call run `security-stop` with `{package}` at once, before anything else; leave out
   `package` when none is behind it. Then write the local report with `unresolved-review-report` and call
   `security-stop` again with `localOnly: {reportPath, findingId}` added. From the first call on `push`, dispatch
   and every pull-request step are refused. A push that already runs may complete.
2. **Threads.** For each entry of `openDispatches`, one without a `threadId` first through "Finding a thread without
   an ID" of `concept-run-thread-wait`: `t3_thread_interrupt` with `stop: true` and the neutral reason
   `The run ended.`, stop its waiter, prove the end by "Reading the thread" and call `package-collect` with
   `threadEnded: true`. That frees its ledger and claim. A thread whose end cannot be proven or that is not
   found stays open in the record; name it and ask nothing, the next start does. Keep every worktree.
3. **Branch.** Stop an `active` gate of the observer (`top-level-gate-run` "Release"), then integration `rollback` and
   `release`. Both work after the stop. Leave the pull request untouched.
4. **Question.** Fetch the remote integration branch now, after any push that was running. Hand a fresh read-only
   leaf the local report's path and finding ID, the repository and that remote head: does the branch behind the draft
   already contain the affected code? It returns exactly `yes`, `no` or `unclear`. A declined or failed leaf is
   `unclear`.
   <!-- spawn-site:autopilot-concept-security-stop/exposure -->
5. **Close.** run `close`, also with a dispatch still open; the next start settles it.
6. **Final message.** Only this: the run stopped, the path of the local report with its finding ID, the
   answer of step 4, and a thread that may still work. No finding text, no package, no other result.
   `{{SKILL:autopilot}} <concept-file>` by the user is the only way on.

```lazy-include
unresolved-review-report
when: a worker of the observer reported the finding and no local report holds it yet
```

```lazy-include
concept-run-thread-wait
when: a package thread has to be found or the end of an interrupted one proven
```
