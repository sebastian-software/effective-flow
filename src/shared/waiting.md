## Prescribed wait mechanisms

Select one form by wait kind, caller position and host. Never improvise a sleep or status-read
loop, poll an output file or a log, or replace a missing supported wait with a background command.

| Wait kind                    | Caller position                     | Host                                                      | Mechanism                                                                                                                                                                                            |
| ---------------------------- | ----------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Pull-request checks or bot   | Top level or delegated orchestrator | T3 Code                                                   | Follow `host-pr-watch`. Only the owning thread starts or awaits a watch or wake. Apply its no-wake stop when no approved transport can wake the run.                                                 |
| Checks helper                | Any position admitted by the site   | Non-T3 hosts                                              | Foreground `pr-checks-wait`, in bounded slices under "Foreground waits".                                                                                                                             |
| Bot wait                     | Any position admitted by the site   | Non-T3 hosts                                              | One foreground sleep under "Foreground waits", followed by the site's re-read.                                                                                                                       |
| Capacity backoff             | Any position admitted by the site   | Any                                                       | One foreground wait under "Foreground waits", only within the existing retry budget.                                                                                                                 |
| Post-merge issue observation | Any position admitted by the site   | Any                                                       | Use the bounded foreground grace period in `issue-post-merge-observation`.                                                                                                                           |
| Long command                 | Top level                           | T3 Code, Claude driver                                    | Start a host background command and await its task with `t3_background_wait`.                                                                                                                        |
| Long command                 | Top level                           | T3 Code, Codex driver                                     | Start a background command, make its exit check and end the turn, as "Codex under T3 Code" says. T3 resumes the run when it exits.                                                                   |
| Long command                 | Top level                           | Native Claude Code                                        | Start a background Bash command and end the turn. Its completion notification wakes the run.                                                                                                         |
| Long command                 | Top level                           | Native Codex or a host without a verified completion wait | Leave it unstarted and hand back to the user as not run.                                                                                                                                             |
| Long command                 | Delegated orchestrator              | Any                                                       | Leave it unstarted. Hand it up only at a site admitted by `deferred-gate-continuation`; otherwise report it as not run.                                                                              |
| Long command                 | Leaf                                | Any                                                       | Leave it unstarted and report it as not run, or return the entries to your caller under `deferred-gate-return`. "Long command to its end" is the one exception.                                      |
| Child result                 | Top level                           | Claude native sub-agent transport                         | Use foreground `Agent` or `Task`, or await the host's completion notification for an admitted background child.                                                                                      |
| Child result                 | Top level                           | Codex native sub-agent transport                          | Use `wait_agent` on the existing child until terminal.                                                                                                                                               |
| Child result                 | Top level                           | T3 Code with admitted leaf transport                      | Follow the admitted transport's task continuation.                                                                                                                                                   |
| Child result                 | Delegated orchestrator              | Native sub-agent transport                                | Claude `Agent` or `Task` in the foreground. Codex native `wait_agent` on the child until terminal. Honour host prohibitions on native agents. T3 delegate transport is unavailable at this position. |
| Publication thread           | Top level at a publication site     | T3 Code                                                   | Use the bounded thread wait in `pr-publication-thread`.                                                                                                                                              |
| Launched package thread      | Top-level observer of a concept run | T3 Code                                                   | Start the thread waiter of `concept-run-thread-wait` in the long-command form of this host.                                                                                                          |
| Capacity hold                | Top-level thread of a concept run   | T3 Code or native Claude Code                             | One background wait per hold of `concept-run-rules` "Long checks", in the long-command form of this host.                                                                                            |
| Qualified self-report reply  | Observer at a qualified send site   | Native Claude Code                                        | Use the short foreground receive window in `focus-session-contract`.                                                                                                                                 |

**Codex under T3 Code.** This covers only the top-level "Long command" row and the waits that use its
form. In a foreground wait, and in every leaf or delegated orchestrator, continuing the same session
after its yield is the same foreground call. The background command is an ordinary `exec_command` call with a short
`yield_time_ms`: when it returns a session ID while the command still runs, that session is the
background command. There is no separate tool and no `t3_background_wait`. The host sets no time limit
on that session and the call takes none, so every rule that asks for a background timeout is met without
one and never leaves the command unstarted; the command's own limit, such as a runner's `--timeout`,
still applies.

**Exit check on Codex.** T3 wakes the thread only for a command that ends after the turn that started it.
One that ends earlier wakes nobody, so every wait in this form (a gate, a thread waiter, a capacity hold,
a pull-request wake) needs this check:

1. Finish everything else of the turn first: the record calls of the command, further launches and any
   longer text. Until the check is made, never report the command as running.
2. As the last tool calls of the turn make one `write_stdin` call with empty `chars` for each session
   started in this turn, a gate last: `yield_time_ms: 30000` for one session, `5000` each for several. It
   returns early when the command ends.
3. An exit code, here or already from `exec_command`, means finished: go on in this turn with that code and
   the output, as after a wake. Before the turn then ends, check what still runs again.
4. A session that still runs is the background command: end the turn at once with one short sentence,
   without a further check.
5. An unknown session proves no result: a thread waiter gets a new one, a gate is an unconfirmed
   termination, a pull-request wake is a lost one, and a capacity hold waits out its rest in the same form.

A command that ends between its check and the end of the turn still wakes nobody. The check cannot close
that gap: a few seconds, and up to 5 more for each session checked after it. So when a later turn starts for
any reason, first check each session whose result was never read once with `5000`; steps 3 and 5 apply.

State a background timeout above the command's own duration with every background command: Claude
Code otherwise ends it after 30 minutes.

```lazy-include
concept-run-thread-wait
when: the observer of a concept run launched a package thread, or a thread waiter ended
```

### Foreground waits

Claude Code Bash defaults to 120000 ms and allows at most 600000 ms. Pass
`timeout: 600000` for the prescribed foreground waits. On another host use its verified foreground
limit and leave time for startup and cleanup. A bounded equivalent may run only when the host can
return its result within that bound. Native Codex has no verified long-command completion wake.
An exec session ID does not establish foreground completion; under "Long command to its end" the exit
status its continued session returns does.

- **Checks.** Pass `payload.sliceMinutes: 8` when the verified foreground limit fits. For the native
  Codex shell tool with a 30-second `yield_time_ms` limit, use `payload.sliceSeconds: 20` and
  `yield_time_ms: 30000` so there is time to return the helper result. Use exactly one slice field.
  Continue only on `result.resume: true`, passing `result.cursor` as
  `payload.cursor` with the original pull-request identity and slice. Use the same overall deadline
  and wait budget. A tool timeout, session handle, failure, missing cursor or unsupported blocking
  form ends the wait without a passing result.
- **Bot.** Use one `sleep` of `min(mergeGate.botWaitMinutes, 9) * 60` seconds, at most
  `sleep 540`. Report a configured value above nine minutes and the cap once per top-level
  `merge-gate` or `iterate` invocation, including waits made by its delegated rounds. Keep the
  disclosure marker in the invocation's wisdom file across re-dispatch and include the clamp in
  its report once. Use a shorter single wait if the verified host limit requires it. If no bounded form is available,
  leave the wait unstarted and apply the site's pending-reviewer report. Never chain bot waits.
- **Capacity.** Pass the safe foreground bound as `hostMaxWaitSeconds` to the scheduler in
  `capacity-refusal-retry` and use its returned backoff. An unsupported wait takes its punt path.

### Long command to its end

**Owned lines:** `Long command: to its end`.

Only a stage or the observer of a local concept run on native Codex sends this line, and only in the handoff
of its validating worker or of the conflict resolver of its delivery-base attempt. It precedes every rule
that has a leaf leave a long command unstarted: the worker starts the command and continues the same shell
session until the command ends. That is one foreground call, under the timeout bound of `full-suite-limits`. A turn that ended or a shell session that was lost
before the exit status is `not executed (time)`; never replay the command.
