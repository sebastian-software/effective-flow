## Concept runs in cleanup

A concept run is its directory `.effective-flow/concept-runs/<conceptRunId>/`, its claim, the autopilot
ledgers of its package threads and the worktrees those threads worked in. List them together, as one
entry per run. Age never decides.

A run is a candidate only when it has no pull request or its pull request is merged or closed, and:

- **Closed** (`status: "closed"`): the thread of every dispatch it still lists as open has provably ended.
- **Abandoned** (`status: "open"`, or an opening that broke off, `state: "unfinished"`): the observer
  thread and the thread of every open dispatch have provably ended, and the user confirms this one run.

**Inventory (Phase 1 step 4).** Call
`node <skill-root>/scripts/concept-run.mjs run-list <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<RUNTIME_STATE_ROOT>"}'`.

- **Pull request:** take the run's `pullRequest`, else that of the first run on its `continuedBy` chain
  that has one. Read it with the remote helper's `pr-read` (`{cwd: <RUNTIME_STATE_ROOT>, number}`), the
  same call on GitHub and Gitea, and keep `data.result.state`. A missing CLI, failed authentication, an
  unreachable forge or any failed read is `unavailable` and keeps the run.
- **Proof of an end:** judge the thread of each `openDispatches[]` entry, of a closed run too, and the
  `observer` thread of an abandoned run by "Reading the thread" of the fragment below. A thread the
  host reports as not existing has ended. A dispatch with `threadId: null` goes through "Finding a thread without
  an ID" there, with the run's `concept` and the entry's `package` and `stage`; without a match only the helper
  can tell whether it was used, so the run stays a candidate until `run-prune` decides. A failed read or
  search and another host than T3 Code prove nothing and keep the run. A continued run that stays open, and an
  unfinished opening with a `previousRunId`, keep the runs before them.
- **Local run** (`host` is `claude-code` or `codex`): it has no threads, and this replaces the proof above on every
  host. `liveness: "dead"` proves the end of the observer and of its stages. With any other value the open run is
  a candidate only through the "End run" question, asked with the addition that its session `<observer>` may still
  run and that "End and remove" states that it has ended. A stage of a closed one ended with its run.
- **Worktrees:** for each path in `worktrees` that Git still registers, read the run with `run-read`
  (`runtimeRoot`, `cwd`, `conceptRunId`), the changes with
  `git -C <worktree> status --porcelain=v1 -z --untracked-files=all` and the local commits with
  `git -C <worktree> rev-list --count HEAD --not --remotes`. It holds work of its own when it has a change
  or a local commit, or a read fails. Two things do not count: an untracked file at the package's
  `plan.path` whose SHA-256 equals `plan.sha256`, and a `HEAD` equal to the `implementation.headOid` of a
  package that is `done`, which was pushed.
- A run with `state: "invalid"` is kept with its reason.

```lazy-include
concept-run-thread-wait
when: an open concept run, an opening that broke off or a closed run with an entry in `openDispatches` is judged for its removal; read only "Reading the thread" and "Finding a thread without an ID"
```

**Dry run (Phase 4 step 7).** Per candidate: run ID, concept, status, pull request with its state, each
package with its state, the ledgers by run ID, and each worktree with "no work of its own" or its changed
files and local commits. State that removal ends the run for good: its packages cannot be continued, and
a later start refuses an integration branch that still exists until the user deletes or renames it.
Name only that a run with `securityStop: true` stopped at a private security finding, whose local report
stays. List every other run with the condition that keeps it.

**Confirmation (Phase 5).**

```ask
when: there is at least one closed concept run among the removal candidates
header: Concept runs
question: Remove the closed concept runs listed in the dry run together with the ledgers of their package threads? No worktree is removed.
options:
  - label: Remove all listed
    description: Remove every listed run that still qualifies when it is checked again
  - label: Keep all
    description: Remove no run; each stays for a later cleanup run
```

```ask
when: an abandoned concept run is a removal candidate; ask once per run
header: End run
question: End and remove the open concept run <conceptRunId> of <concept>, whose observer and package threads have ended? It cannot be continued afterwards.
options:
  - label: End and remove
    description: Close this run, then remove it and the ledgers of its package threads; no worktree is removed
  - label: Keep
    description: Keep the run, so that a new start of autopilot can continue it
```

**Execution (Phase 5), before the autopilot ledgers.** One call per confirmed run, an unfinished
opening before everything else, then the earlier runs of a `continuedBy` chain first:

`node <skill-root>/scripts/concept-run.mjs run-prune <<< '{"runtimeRoot":"<RUNTIME_STATE_ROOT>","cwd":"<RUNTIME_STATE_ROOT>","conceptRunId":"<conceptRunId>","pullRequest":<number>,"pullRequestState":"<state>"}'`

Omit both pull-request keys without a pull request. Read the threads that need a proof again right before the
call and add `"endedDispatches":["<dispatchId>"]`, for a thread found by title or stated as gone by
the user an object of "Finding a thread without an ID", and, for an abandoned run,
`"oldObserver":{"threadId":"<observer>","runningTurn":false,"unsettledWork":false}`, only with what these reads
proved. For a local run the entries are the plain dispatch IDs, and an abandoned one takes
`"oldObserver":{"threadId":"<observer>"}`, plus `"sessionGone":true` only after the user's answer to that addition.

- `removed` or `missing`: prune exactly the run's `ledgers` with `ledger-prune` as
  `cleanup-autopilot-ledgers` defines, without pull-request keys. This confirmation covers them.
- `retained`: the run stays with its `reason` (`run-open`, `observer-changed`, `continued-run-open`,
  `continuation-unfinished`, `other-run-unreadable`, `pull-request-open`, `pull-request-mismatch`, `forge-unavailable`,
  `run-record-invalid`, `unexpected-entry`, `observer-unproven` for a local run whose session has not provably
  ended) and so do its ledgers. `closed: true` beside it: the run was
  ended all the same; say so.
- `retained` with `security-stop`: settling a thread brought a private security finding to light. Name only
  the report path and finding ID of `localOnly`, here and never in public text, and do not repeat the call:
  only a later cleanup run, confirmed anew, removes this run.
- `OBSERVER_ACTIVE` or `DISPATCH_OPEN`: a thread still works or lacks its proof; nothing was removed. For the
  reason `thread-unknown` ask the user as "Finding a thread without an ID" says and, after the answer in this
  chat, repeat the call for this run with its entry; without an answer the run stays.

**Worktrees stay.** Cleanup removes no package worktree: T3 Code created and manages it
(`harness-managed`), so it goes with its thread there. Name each one in the report with its package and,
when it holds work of its own, that this work exists nowhere else. A local run created its stage worktrees itself:
name each one it kept with `git worktree remove <path>`, which the user runs after checking it; its `aborted`
lifecycle record is expected. The run's own integration worktree has
a lifecycle record with the run ID as session and follows the ordinary worktree rules; one that an
abandoned run left `active` is kept, and the user removes it with `git worktree remove <path>` after
checking it.
