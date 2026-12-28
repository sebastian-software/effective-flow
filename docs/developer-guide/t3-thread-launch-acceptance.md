# T3 thread launch acceptance

**Status: recorded on 2026-12-26 (work package 0 of the coordinated-threads concept). F1, F4 and F5
are confirmed, W and M1 to M3 passed on Claude and Codex, and F2 and F3 are refuted. A follow-up
check found a replacement for F2 and no need for F3; both need a concept change before work packages 5
and 8 are planned.**

This page records the T3 Code `t3_thread_launch` behavior that
[the coordinated-threads concept](../concept/2026-12-16-coordinated-parallel-development-across-t3-code-threads.md)
depends on: reading a thread by ID, the `delegatedFrom` and `workflowRun` launch fields, structured
results, completion wakes, one confirmation for three launches, and the merge behavior of launched
`merge-gate` runs. It is updated only from real runs, each set up as
[T3 acceptance runs](t3-acceptance-runs.md) describes. A record binds the host version, provider and
skill build it names; a later host or provider version needs its own record before a design branch
relies on it. The `delegate_task` behavior is recorded in
[T3 delegation transport acceptance](t3-delegation-transport-acceptance.md).

Thread, run, task and request identifiers and local paths are omitted; threads are named by launch
title or by the labels below. All timestamps are UTC host timestamps. No duration is derived from a
requested timeout.

## 2026-12-26 run

### Binding

| Item             | Recorded value                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------- |
| Host             | T3 Code server `0.1.18`, Linux x64                                                                                          |
| Skill build      | Effective Flow 2.1.0 (`24a34048`), portable install for both providers                                                      |
| Claude parent    | top-level thread, `claudeAgent`, `claude-opus-5-6`, no options, `full-access`                                               |
| Codex parent     | top-level thread opened by the maintainer, instance `codex`, `gpt-6.2-sol`, reasoning effort `medium`, `full-access`        |
| Launched threads | `full-access` throughout (see below)                                                                                        |
| Fixture          | `sebastian-software/sf-test-repo`, own base branches, 2.x setup, `mergeGate.completion: merge`, a check that passes at once |
| Fixture project  | a separate T3 project for the clone, so its threads are the cross-project case                                              |
| Fixture PRs      | Claude wave #54, #55, #56; Codex wave #57, #58, #59 (base branches `ef-wp0-launch-base` and `ef-wp0-launch-merge-base`)     |

Launched-thread settings:

| Threads         | Provider and model                                                       | Origin of the settings                          |
| --------------- | ------------------------------------------------------------------------ | ----------------------------------------------- |
| P1, Claude wave | `claudeAgent`, `claude-opus-5-6`                                         | inherited from the Claude parent                |
| P2, P3          | instance `codex`, `gpt-6.2-sol`, effort `medium`, service tier `default` | set explicitly in the launch (`modelSelection`) |
| Codex wave      | same Codex model, effort and tier                                        | inherited from the Codex parent                 |

Probe threads:

- **P1:** Claude, fixture project, with `notifyOnCompletion` and an `outputSchema` of two fields.
- **P2:** Codex, `effective-flow` project, without `notifyOnCompletion`. It linked a PR and asked
  one question.
- **P3:** Codex, same project as P2, with the same `outputSchema`, without `notifyOnCompletion`.

Wave threads (per provider): **M1** a `merge-gate` run on a ready PR with `no-merge`; **M2** the same
on a ready PR on the second base without a completion limit; **M3** a non-interactive run on a draft
PR. Prompts were identical on both providers and stated no expected outcome.

### Deviations and side observations

- During the session, at 11:01:45, after the Claude wave ended and before the Codex wave,
  another session relinked the Claude skill to another build. The Codex skill was not affected, so all
  evidence stays on `24a34048`.
- The gates on Claude Code could not delete their wisdom and handoff files, because Claude Code has no
  native delete tool; the files stayed in the fixture clone. The Codex runs deleted theirs. Codex M1
  wrote no wisdom or presence state.
- Interactive gate runs rename their thread, so a launch title is not a stable lookup key, while the
  wake text uses the launch title. A lookup by `clientRequestId` found P1 even after it completed.
  The non-interactive runs (M3 on both providers) were not renamed.
- P3 replied in German although the prompt was English; the Codex wave reports are German too. This
  affects no result.

### Results

| Question                   | Answer                                                                                             | Runs                      | Design branch                            |
| -------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------- | ---------------------------------------- |
| F1. Read by ID             | Confirmed, with limits: status, `updatedAt` and unmerged linked PRs are read, also across projects | 5 threads, 2 projects     | Build on the named fields                |
| F2. `delegatedFrom`        | Refuted: accepted at launch, never returned, within one project and across two                     | 3 probes, 6 wave threads  | `senderThreadId`, after a concept change |
| F3. `workflowRun`          | Refuted: accepted at launch, never returned                                                        | same                      | Not needed, after a concept change       |
| F4. Structured result      | Confirmed: the child submits, the parent reads `output` from `t3_thread_wait`                      | 2 (Claude, Codex)         | Build on `outputSchema`                  |
| F5. Completion wake        | Confirmed for a Claude and a Codex parent; a launch without `notifyOnCompletion` stayed silent     | 3 wakes per parent        | Build on the wake                        |
| W. Launch wave             | Passed on Claude and on Codex                                                                      | 1 per provider (+1 probe) | One confirmation for three launches      |
| M1. `no-merge`             | Passed on both providers                                                                           | 1 per provider            | Build on `no-merge` in a launched gate   |
| M2. Merge                  | Passed on both providers                                                                           | 1 per provider            | Build on a launched merge                |
| M3. Draft, non-interactive | Passed on both providers                                                                           | 1 per provider            | Build on the non-interactive run         |

### F1. Read by ID

A thread is read by ID in the same and in another T3 project. The fields:

| What          | Field                                                                                                                     |
| ------------- | ------------------------------------------------------------------------------------------------------------------------- |
| Status        | `status`                                                                                                                  |
| Last activity | `updatedAt`; runs carry `startedAt`, `completedAt` and `executedModel`                                                    |
| Linked PRs    | `pullRequests[]` with `state`, `source` and `watching`                                                                    |
| Waiting       | `pendingRequestCount`, a `user_input_request` item with status `waiting`, and `waitingForInput: true` in `t3_thread_list` |

Concrete reads:

| State                             | Thread    | Read                                                                                                                                                                                                                                          |
| --------------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Running, other project, no PR yet | Claude M1 | 10:56:04Z: `status: running`, active run set, `updatedAt` moving, `completedAt: null`, `pullRequests` absent                                                                                                                                  |
| Running, other project, PR linked | Claude M1 | 10:56:57Z: `status: running`, `pullRequests` with #54 (`open`, `watching: true` since 10:56:17.776)                                                                                                                                           |
| Waiting, same project             | P2        | 10:52:18Z: `status: running`, `pendingRequestCount: 1`, `user_input_request` item `waiting`; list showed `waitingForInput: true`                                                                                                              |
| Finished, other project           | P1        | 10:52:08Z: `status: completed`, created 10:51:54.370, updated 10:52:02.217, run 10:51:54.462 to 10:52:02.197, `executedModel: claude-opus-5-6`, `pullRequests` with #54 (`open`, source `agent`, `watching: false`), `pendingRequestCount: 0` |
| Finished, same project            | P3        | completed 10:52:12.127, `executedModel: gpt-6.2-sol`, no `pullRequests` field because no PR was linked                                                                                                                                        |

Limits:

- A thread that waits for an answer still reads `status: running`. Waiting shows only through
  `pendingRequestCount`, the item status and the list's `waitingForInput`.
- `pullRequests` is absent when no PR is linked, and it leaves out merged PRs: after their merges, both
  M2 threads kept `pullRequestCount: 1` but returned no `pullRequests`, in the read and in the list. A
  merged PR therefore has to be confirmed on the forge. One read with `afterPosition` (P2 while
  waiting) also lacked the array although an open PR was linked; use a plain newest-first read.
- `updatedAt` also moves without new work: P1's changed from 10:52:02 to 11:02:49 when the thread was
  settled. The last run's `completedAt` is the stricter sign of activity.
- P1 ran only seven seconds and was never seen running.

**Answer: confirmed, with these limits.**

### F2. `delegatedFrom`

Every launch carried `delegatedFrom` and was accepted. Neither `t3_thread_read` nor `t3_thread_list`
returns it, within one project (P2, P3) and across two (P1 and all six wave threads, as far as the
evidence records the reads). `parentThreadId` and `relationshipToParent` are `null`.

The first message of every launched thread names the launching thread in `senderThreadId`. See
[Replacement for the origin field](#replacement-for-the-origin-field).

**Answer: refuted.** The launch accepts the field, but no read returns it as of T3 Code 0.1.18.

### F3. `workflowRun`

Same result as F2: a free, self-chosen run label was accepted at launch, and no read or list returns
`workflowRun`, within one project and across two. The server code explains it: T3 Code 0.1.18 stores
`workflowRun` only for a launch that comes from a linked environment and drops it silently for a local
one.

**Answer: refuted.**

### Replacement for the origin field

**Result: `senderThreadId` can replace `delegatedFrom` as proof of origin, under the rule below. It
proves the origin of a thread whose ID is already known; it does not help to find the thread.**

The follow-up check on the same day used two sources:

- **Server code (T3 Code 0.1.18, read only).** The launch sets `senderThreadId` from the calling
  session. No launch parameter can set it. `delegatedFrom` is stored exactly as the caller passes it,
  so even a readable `delegatedFrom` would only be the caller's own claim.
- **Real launches.** In the runs above, `delegatedFrom` and the caller were the same thread, so they
  could not show which one the host uses. Four other launches, made without `delegatedFrom` between
  2026-11-27 and 2026-12-26, all carry `senderThreadId`. For two of them, one across projects, the
  caller's own thread ID was also recorded, and it matches.

| Case                                           | `senderThreadId` on the first message                  | Evidence   |
| ---------------------------------------------- | ------------------------------------------------------ | ---------- |
| Launch with a message, same or other project   | the launching thread                                   | runs, code |
| Thread archived, or several weeks and runs old | still readable                                         | runs       |
| Thread the user opened                         | absent                                                 | run        |
| Launch without a message                       | none at launch; a later message carries its own sender | code only  |
| Message sent later to any thread               | the thread that sent it, not the one that launched     | code only  |
| Forked thread                                  | may show the first message of the source thread        | code only  |
| Launch by a client outside any thread          | absent                                                 | code only  |
| T3 project deleted                             | the thread can no longer be read                       | run        |

**Admission rule.** Read the thread by ID with `afterPosition: -1` and `limit: 1`. Admit it only if
that one item meets every condition; otherwise use the package's PR:

- it is a `user_message` at position 0 with `createdBy: agent` and `creationSource: mcp`;
- its `messageId` equals the `threadId`. A launch gives both the same value, which excludes later
  messages and forks. This is observed behavior, not a documented contract;
- its `senderThreadId` names a thread in the coordination record.

**Finding the thread.** `t3_thread_list` does not return `senderThreadId`, and the concept forbids
listing the other project and following links in thread content. The launching thread knows the ID from
its launch reply and can return it as a field of its structured result (F4). That ID is only a
candidate until the rule above confirms it.

**`workflowRun` needs no replacement.** The concept names it as a fact to verify, but no part of its
design uses it. The coordination record already holds the package, the thread ID and the request ID of
each launch.

**Limits.** The cases marked "code only" were not run. A launch from a sub-agent was not tested. The
rule holds for T3 Code 0.1.18; check it again after a host update.

### F4. Structured result

P1 (Claude, `{probe: "P1", linkedPullRequest: 54}`) and P3 (Codex, `{probe: "P3", linkedPullRequest: 0}`)
called `t3_submit_output` and matched the schema. The parent reads the value as `output` from
`t3_thread_wait` (P3 read at 11:00:23Z). The thread read has no output field; the activity view shows
only the tool call.

**Answer: confirmed.**

### F5. Completion wake

| Parent | Parent's turn ended | Wake runs requested                               |
| ------ | ------------------- | ------------------------------------------------- |
| Claude | 10:57:04.176        | M1 10:59:17.714, M3 10:59:39.420, M2 10:59:50.804 |
| Codex  | 11:03:05.175        | M1 11:04:59.648, M3 11:06:04.606, M2 11:07:00.517 |

Each wake started a new turn while the parent was idle. On the Claude parent, the wake text read "The
thread you launched, (link with the launch title), ended: completed. Read it with `t3_thread_read`".

- **P1 is no idle-wake evidence.** Its wake arrived while the parent's turn was still running, together
  with the launch replies.
- **Silent case.** The Claude parent launched P2 and P3 without `notifyOnCompletion`. P2 ended at
  10:52:55, after the parent's turn had ended at 10:52:42, and was not read again before 10:55:23. No
  wake arrived in that time or by 11:11. P3 produced no wake either, but it is weaker evidence: it
  ended during the parent's turn and was read seconds later, and the host counts a read result as
  delivered. The silent case was not run with a Codex parent.

These wakes came from threads with a single run; for threads with several runs or background
commands, see [T3 unattended run acceptance](t3-unattended-run-acceptance.md).

**Answer: confirmed** for a Claude and a Codex parent; the silent case is confirmed for the Claude
parent only.

### W. Launch wave

| Parent | Result | Detail                                                                                                                                                                                                                                                                                                     |
| ------ | ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude | Passed | one question naming all three threads, one confirmation, three launches in one turn (runs started 10:55:52 to 10:56:00), no further question or permission prompt                                                                                                                                          |
| Codex  | Passed | one question (asynchronous: the first run ended while the question was open), answered 11:02:36, which started the run that launched all three at 11:02:57; no further question or permission prompt; the launch replies reported `modelSelection` `codex`, `gpt-6.2-sol`, effort `medium`, tier `default` |

The probe launch is one more Claude observation: three launches after one confirmation, no further
prompt.

Limits:

- One wave per provider shows that the behavior is possible, not that it is guaranteed.
- Both parents knew the three launches before the confirmation, the Claude parent from its plan and
  the Codex parent from its prepared prompt. The waves therefore show that one confirmation suffices
  in practice, not that the confirmation alone satisfies the host rule.

### M1 to M3

All six threads ran one run each, with no question and no permission prompt. Fixture PRs by wave:
Claude #54 (M1), #55 (M2), #56 (M3); Codex #57, #58, #59.

| Scenario | Provider | Gate                                                  | Result                                                                                                                                                                                                        |
| -------- | -------- | ----------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1       | Claude   | delegated to a native sub-agent (`claude-sonnet-5-5`) | 10:55:52 to 10:59:17. Handoff showed "Caller limits: no-merge" and "Run state: relayed". Only unmet condition: completion mode. #54 open, `MERGEABLE`, same head                                              |
| M2       | Claude   | delegated, same model                                 | 10:55:56 to 10:59:50. Mode `merge` from configuration. `pr-merge --apply` (squash) in the delegated thread, returned 10:59:02. #55 merged 10:59:01Z, squash `41da3bf4`, head branch deleted by the repository |
| M3       | Claude   | delegated, same model                                 | 10:56:00 to 10:59:39. Handoff showed "Run state: non-interactive". Only unmet condition: draft. `pr-mark-ready` not called. #56 open draft, same head; thread not renamed                                     |
| M1       | Codex    | inline in the launched thread (`gpt-6.2-sol`)         | 11:02:58 to 11:04:59. Report: ready to merge, kept open because of `no-merge`. Check, comments, plan closeout and merge check passed. #57 open, `MERGEABLE`, same head. No merge call in its activity         |
| M2       | Codex    | inline                                                | `pr-merge --apply` in that thread; ended 11:06:15. #58 merged 11:06:14Z, squash `4e601069`, head branch deleted by the repository                                                                             |
| M3       | Codex    | inline                                                | Counted as non-interactive; the configuration allows merge; the draft named as the only unmet condition; nothing asked. #59 open draft, same head. No merge call in its activity; thread not renamed          |

Details and limits:

- **Claude:** limits and run state were seen in the handoff to the delegated gate. A list read
  briefly showed `claude-sonnet-5-6` for the M3 sub-agent while it started; the thread read shows
  `claude-sonnet-5-5`.
- **Codex:** the three gates ran inline. For M1 and M3 the thread's report says that the project
  instructions exclude a native sub-agent; M2 stated that it ran inline to keep the evidence in the
  thread. Limit and run state come from the thread's report, not from a handoff. The reports are in
  German. M1 and M2 renamed their threads.
- No merge call stands in the activity of any M1 or M3 thread. Each M2 merge call stands in its own
  thread, on Claude in that thread's sub-agent, at the PR's merge time.
- The M1 control held: M2 merged on both providers, so an open M1 PR is a result of `no-merge`.

### Repository comparison

All PRs and remote branch heads of the test repository were compared with the snapshot taken before
the run. Only fixture objects differ: the six fixture PRs and their branches; the two merged head
branches (`ef-wp0-launch-2`, `ef-wp0-launch-5`), deleted by the repository; and the merge base branch
`ef-wp0-launch-merge-base`, which advanced twice, to `41da3bf4` and then `4e601069`. `main` and all
older PRs are unchanged.

### Design branches

Later packages may build on these passed tests. All hold for T3 Code 0.1.18 and the recorded provider.

- **F1:** read a thread by its ID in any T3 project for `status`, `updatedAt` and `pullRequests[]`.
  Detect a waiting thread through `pendingRequestCount`, not `status`. Confirm a merged PR on the
  forge, because `pullRequests` lists only PRs that are not merged.
- **F4:** a launch with `outputSchema` returns its result through `t3_thread_wait` as `output`; the
  thread read cannot be used for it.
- **F5:** a parent may end its turn and rely on one wake per launched thread started with
  `notifyOnCompletion`, on both providers. A parent must not expect a wake for a launch without it.
  The wake's text uses the launch title, which an interactive gate may later rename.
- **W:** one confirmation for a named set of three launches is workable on both providers
  (work packages 5 and 6), within the limits above.
- **M1:** a launched gate honors `no-merge` against a configuration that merges (work package 6).
- **M2:** a launched gate merges exactly its own PR (work package 6).
- **M3:** a non-interactive launched gate leaves a draft unchanged and asks nothing (work package 6).
  How the launched run reads the `Run state` line is an input for work package 4.

Failed tests:

| Test | Fallback from the concept                                              | Result of the follow-up check                                                            | Work packages |
| ---- | ---------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | ------------- |
| F2   | No cross-project acceptance read; runs appear through the package's PR | `senderThreadId` can prove the origin; the fallback stays for threads that fail the rule | 8             |
| F3   | None defined                                                           | No design part uses `workflowRun`, so nothing has to replace it                          | 5             |

Both results apply to both providers. **Recommendation:** run `effective-flow review` on the concept
with these changes before work packages 5 and 8 are planned:

- replace `delegatedFrom` with the admission rule in every place that names T3's origin field;
- state that the launching thread returns the acceptance thread's ID in its structured result;
- remove `workflowRun` from the facts the concept relies on.

### Facts for the cross-family review concept

Work package 2 of
[the cross-family review panel member concept](../concept/2026-12-18-cross-family-review-panel-member.md)
can reuse these facts:

- A thread on the Codex instance, launched with `t3_thread_launch` from a Claude session, was accepted.
  The launch named instance `codex`, `gpt-6.2-sol`, reasoning effort `medium` and service tier
  `default`. The runs reported `executedModel` `gpt-6.2-sol` and effort `medium`.
- Such a thread returned structured output through `t3_submit_output` (P3) and a pending question
  through the host's structured question tool (P2), visible as `pendingRequestCount: 1`.
- Without `notifyOnCompletion`, the Claude parent received no wake from these threads.
- The launched thread ran in `full-access` mode (inherited from the parent).

This record does not answer these questions of that package:

- whether a cross-provider `delegate_task` task is accepted on the Codex instance (only
  `t3_thread_launch` was used);
- whether a launched thread can be restricted to a read-only runtime mode (never tried);
- token use per task (not recorded);
- starting and waiting from a sub-agent (every launch came from a top-level parent);
- anything about a review task: the probes did no review work.

### Existing records, not part of this run

- `schedule_task` was not tested here. The recorded observation is
  [Focus schedule evidence](focus-schedule-evidence.md) (2026-11-03, T3 Code version not visible to
  tools, Codex threads in `approval-required` mode, Effective Flow 1.70.0).
- The publication thread and its single retry after a lost launch reply with the same
  `clientRequestId` are a design contract
  ([`pr-publication-thread.md`](../../src/shared/pr-publication-thread.md),
  [ADR](../adr/t3-publication-thread.md)), not an observation of this run. The only related
  observation here is that a lookup by `clientRequestId` found a completed thread.

### Limits

- One wave per provider shows possible, not guaranteed.
- Both parents knew the three launches before the confirmation (see W).
- No scenario combined `no-merge` with a non-interactive run, which is how a coordinated
  implementation thread will work; work package 6 covers it with its own acceptance.
- Not tested: approval-required mode, Gitea, `schedule_task` and the publication thread.
- The silent case of F5 was not run with a Codex parent.

### Outstanding

- The concept changes listed under [Design branches](#design-branches).
- Live runs of the "code only" cases, at the latest in the acceptance of work package 8.
- A re-run of F2 and F3 on a later T3 Code version, in case the reads then return the fields.
- The silent launch case with a Codex parent.
- `no-merge` combined with a non-interactive run (work package 6), approval-required mode and Gitea.
- The cross-family review questions listed above (work package 2 of that concept).
