# Wait on a pull request the T3 watch rejects through a background wake wait

**Plan status:** Not implemented
**Source:** effective-flow plan
**Recommended workflow:** Bugfix (`effective-flow fix`)

## Requirement

On T3 Code, `merge-gate` may not sleep or poll. It waits only through T3's `watch_pull_request`.
That tool rejects pull requests on a Forgejo host such as `git.dal12.de` ("Change requests cannot be
browsed for this project's host yet"). The gate then takes "Report-and-stop, caller side" in
`src/shared/host-pr-watch.md`, and the user must re-invoke it by hand at every wait. A top-level
`iterate` run has the same problem. On Forgejo it is worse: no check states requiredness, so its
wake gate always hands back, even before any watch is tried.

The fix adds a host-owned fallback wake for that case. A new bounded helper operation waits until
the pull request observably changes or a timeout elapses. The owning top-level thread starts it as a
host background command and resumes when it ends. The model itself still never sleeps or polls.
Both `merge-gate` and top-level `iterate` use the fallback. It is a Bugfix because the existing wait
contract fails on a supported forge.

## Outcome checkpoint

**Primary source:** user report in this session: a `merge-gate` run on T3 Code stopped because the T3 watch does not support PRs on `git.dal12.de` (Forgejo).
**Original outcome:** On T3 Code, a `merge-gate` or top-level `iterate` wait on a PR whose host the T3 watch rejects suspends and resumes in the same thread without manual re-invocation. Existing bounds, merge eligibility and the watch path for supported hosts stay unchanged.
**Last evaluated attempt:** none
**No-progress count:** 0
**Cumulative approach:** one helper operation plus a transport probe and a caller-side fallback in `host-pr-watch`; no change to merge decisions.
**Continuation decision:** none

## Architecture decisions

- **Probe the watch once, before the first wait decision, and fix the run's wait transport.**
  The probe is one `watch_pull_request` call. Its outcome sets the transport for the run:
  - accepted: `host-watch`;
  - rejected, or the tool cannot be loaded: `background-wake`.

  Who probes, and when:
  - The owning top-level `merge-gate` caller probes in Phase 0, right after step 1 has resolved
    the open pull request and the link call has run. It passes the result to every dispatch as
    `Wait transport: <host-watch|background-wake>`.
  - A top-level inline gate run probes at the same point.
  - A top-level `iterate` run probes in Phase 1.5 before its wake gate decides, as soon as a
    reviewer counts as running.

  The transport is recorded in the wisdom file and never re-probed in that run. Under `host-watch`,
  the accepted probe is the run's one watch: later suspensions and `iterate`'s `Wait` call nothing,
  because the watch stays on. Under `host-watch`, wakes that arrive while no suspension awaits them
  are already handled: they re-dispatch nothing. An absent `Wait transport:` line means
  `host-watch`, which keeps delegated callers, transport orchestrators and older dispatches on
  today's path. The transport is keyed to the probe result, not to "Forgejo", so a GitHub host
  that T3 rejects benefits as well.

- **The wake gates belong to `host-watch` only.** Under `background-wake`, the helper wakes on every
  check completion, so the following do not apply:
  - in `merge-gate`, the "No-wake stop" cases (a) and (b), the `pr-required-policy-read`
    exception, and the unstated-requiredness warnings under "Watch.";
  - in `iterate`, the wake gate (the "wake-capable" reviewer) and the resulting hand-back.

  The `iterate` T3 question (`Wait` / `Proceed` / stop) is asked as usual.

- **A new forge-read operation, `pr-wake-wait`, in the remote-tracker helper.** It is generic for
  both providers and lives in `src/scripts/remote-tracker-core.mjs`, with provider reads in the
  GitHub and Forgejo cores. It does not extend `pr-checks-wait`: that operation's contract is
  "checks complete", while a gate wait also has to wake on reviews, comments, a head change, a
  conflict or a closed or merged PR. The bounded poll runs inside the helper, like
  `executeForgejoChecksWait`, so the prompt rule "never poll" keeps holding.
- **A fingerprint limited to what the wake rules classify.** The operation computes a deterministic
  digest over:
  - PR state (open, closed, merged), head SHA and base ref;
  - the resolved conflict state, only once the provider has computed it (an unknown or lazily
    computed mergeable value is left out);
  - the set of reported checks not yet completed, by identity, and the conclusion of every
    completed check;
  - review ids and states;
  - issue-comment and review-comment ids.

  Non-terminal check transitions (queued to in progress), draft toggles and comment edits are left
  out, because no wake rule acts on them. Including them would produce wakes classified as
  unchanged, which would exhaust "Bounds" within minutes. `payload.snapshotOnly: true` returns the
  current fingerprint at once. Otherwise the operation takes `payload.baseline`, a fingerprint it
  returned earlier, and returns as soon as a fresh fingerprint differs from it.

- **The suspending run supplies the baseline.** Under `background-wake`, the run takes the snapshot
  right after its fresh pending read, the delegated run included (one foreground helper call). It
  stores the snapshot in the wait record and returns it as `Wake baseline: <fingerprint>` in
  `SUSPENDED host-pr-watch`. "Accept" requires a well-formed `Wake baseline:` line exactly when the
  dispatch carried `Wait transport: background-wake`. A missing or malformed line is an invalid
  return and is handled as one. Because the snapshot is taken at the run's own read, a change
  before the background command starts wakes at once.
- **Timeouts per wait kind, under a fixed ceiling.**
  - Kind `checks` passes `mergeGate.checkWaitMinutes` (default 20).
  - Kind `bot` and `iterate`'s Phase 1.5 wait pass `mergeGate.botWaitMinutes` (default 10), which
    keeps that wait's existing meaning.

  The helper clamps the value to its own constant `WAKE_WAIT_MAX_MINUTES = 90`. That constant stays
  below the 2-hour host background maximum that `docs/developer-guide/architecture.md` documents,
  and it is the single owner of that bound, because the helper cannot know the host. The default
  poll interval for this operation is 45 seconds, since each poll makes several paginated reads.
  The minimum interval is the one `checksWaitSettings` enforces.

  A timeout is a normal result (`changed: false`, `timedOut: true`). The woken run classifies it
  from fresh reads like any other wake, usually as unchanged. The existing "Bounds" therefore end
  the wait after about three timeouts without progress.

- **Untracked check completions are neutral; progress keeps precedence.** Under `background-wake`,
  a wake that differs from the recorded state only by completions of checks outside the tracked set
  neither adds to nor resets the unchanged count. The tracked set is:
  - in `merge-gate`, the recorded pending set;
  - in `iterate`, the checks configured for the running reviewers.

  A tracked check that completes on an unchanged head stays a **progress** wake and resets the
  count, as today. The rule mirrors the existing `iterate` neutral-wake rule and is bounded the
  same way: checks complete a finite number of times per head.

- **The helper writes its own result file.** The background command is the bare helper call, per
  the router's helper rule (no `cd`, `&&`, redirect or pipe). Its JSON input carries
  `payload.resultPath` below `<RUNTIME_STATE_ROOT>/.effective-flow/pr-wake/<wait-id>.json`. The
  helper writes the final envelope there through the `runtime-state-guard` write primitives:
  symlink-safe, no-clobber, size-capped. Stdout and stderr are not parsed. The wait record stores
  the wait id and the path. The resumed run reads and validates the file before its fresh reads,
  then deletes it.
- **Only the current wait's completion counts.** A task completion, or a result file, is accepted
  only when its wait id, path, PR number and baseline match the current, unconsumed wait record.
  Any other completion is ignored, as the deferred-gate "Wake disambiguation" ignores foreign
  wakes. Before a fresh read on a continue or stop request, the run stops its running wake task:
  - Claude driver: the host's task stop, then `t3_background_wait` with `waiting: false`;
  - Codex driver: the host's background-process stop.

  An unconfirmed stop is reported in one line and is harmless. That task's later completion no
  longer matches, and it ends at the helper's ceiling anyway. This stop is the `background-wake`
  analogue of "Unwatch" and runs on every ending other than a suspension.

- **Fail closed.** These all return `ok: false`:
  - a truncated page;
  - a failed read;
  - an unsupported provider;
  - a head that cannot be confirmed.

  A missing, empty or unparseable result file means the same, which covers a host-killed task. The
  caller then takes "Report-and-stop, caller side" with the error code named. It never falls back
  to a shorter loop or to a prompt-level poll.

- **Digests only.** The envelope and the result file carry only the fingerprint, ids, head SHA,
  flags and the error code. They never carry comment, review or check-output text, because the
  file outlives the conversation.
- **Only the owning top-level thread starts and awaits the command.** This follows
  `src/shared/top-level-gate-run.md` "Start and await" and `docs/developer-guide/t3-acceptance-runs.md`,
  "Waits for work started during a run". The await follows the existing host rows:
  - T3 Code with a Claude driver: `t3_background_wait` on the task.
  - T3 Code with a Codex driver: end the turn; T3's notification run resumes it.

  A delegated gate run and a T3 transport orchestrator keep returning `SUSPENDED host-pr-watch`.
  A caller that is itself a delegated sub-agent probes nothing and keeps report-and-stop.

## Affected files

| File                                                    | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/scripts/remote-tracker-core.mjs`                   | Register `pr-wake-wait`: operation list, capability map, forge-read allow rule, rejects `--apply`. Implement the fingerprint, snapshot mode, the baseline wait on one monotonic deadline (reusing the `boundedWaitRunner` pattern), head confirmation, fail-closed truncation, and the guarded result-file write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/scripts/remote-tracker-github-core.mjs`            | Provide the GitHub reads the fingerprint needs (status, reviews, comments, review comments) through the existing normalizers.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `src/scripts/remote-tracker-forgejo-core.mjs`           | Provide the same reads through the `tea api` transport. Return `UNSUPPORTED_CAPABILITY` where `tea api --include` is unavailable, as `pr-checks-wait` does.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/scripts/remote-tracker-shared-core.mjs`            | Validate the settings: timeout clamped to `WAKE_WAIT_MAX_MINUTES`, 45-second default interval, `resultPath` containment.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/scripts/runtime-state-guard.mjs`                   | Use the existing write primitives for `pr-wake/`. Extend them only if a missing primitive forces it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/shared/remote-tracker-operations.md`               | Catalogue row for `pr-wake-wait`. Inputs: `number`, `payload.baseline`, `payload.snapshotOnly`, `payload.timeoutMinutes`, `payload.intervalSeconds`, `payload.resultPath`. Results: `fingerprint`, `changed`, `timedOut`, `headSha`, `waitId`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `docs/user-guide/remote-tracker.md`                     | Document the operation beside `pr-checks-wait`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/shared/host-pr-watch.md`                           | <ul><li>Core wait rule: the probe, the two transports, `background-wake` as the one host-owned alternative.</li><li>"merge-gate: the T3 path": scope the No-wake stop and the policy exception to `host-watch`; the snapshot plus `Wake baseline:` under "Suspend"; the narrowed neutral rule under "Resume" and "Bounds".</li><li>"merge-gate: the caller": the Phase 0 probe and `Wait transport:` line, the extended "Accept", "Watch." per transport, the fallback in place of the rejected-watch stop, the stale-completion rule, release.</li><li>"Inline run": the same steps.</li><li>"iterate: top-level wait": the probe before the wake gate, the gate scoped to `host-watch`, `Wait` under both transports, the neutral rule.</li><li>Use no literal harness parameter names.</li></ul> |
| `src/shared/merge-gate-delegated-run.md`                | Document the `Wait transport:` input line. Align the T3-path explanation in Phase 2 step 2.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `src/tools/merge-gate.md`, `src/tools/iterate.md`       | Adjust only pointer or summary sentences that state "watch rejected ⇒ stop", the iterate Phase 1.5 sentence on the wait timeout, and the `contextBudget` lines if line counts change.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/tools/cleanup.md`, `src/shared/setup-allowlist.md` | Add `.effective-flow/pr-wake/` as a cleanup class (finished or orphaned result files) and as a described runtime write.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/adr/t3-background-pr-wake.md` (new)               | Record the probe, the two transports, the helper-owned bounded wake, the fingerprint scope and the owning thread as the only waiter. Add a cross-link from `docs/adr/merge-gate-coordination.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `docs/developer-guide/t3-acceptance-runs.md`            | Align "Monitor and background waits are not PR waits" and "Only work that ends on its own is registered, never … a watcher". A `background-wake` PR wait is the one sanctioned bounded PR wake.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `test/remote-tracker.test.mjs`                          | Fixture tests for both providers; see the acceptance criteria.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `test/remote-tracker-operations-reference.test.mjs`     | Input fixture and catalogue agreement for `pr-wake-wait`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `test/workflow-contracts.test.mjs`                      | Guard the probe placement, the `Wait transport:` and `Wake baseline:` lines, gate scoping, the neutral rule with progress precedence, stale-completion rejection, the release, and report-and-stop for delegated callers. Keep the T3 negation test green: `sleep`, `--watch`, `pr-checks-wait`, Monitor and ScheduleWakeup stay negated wherever they occur.                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `test/model-tiers-contract.test.mjs`                    | Keep the anchors `**The host owns every pull-request wait.**`, `**Report-and-stop, caller side.**` and `**Inline run.**`. Reword the sentence after the first anchor without moving it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `test/cleanup*.test.mjs` / setup-allowlist tests        | Cover the new runtime directory wherever existing tests enumerate the classes.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

## Implementation details

### Approach

1. Implement `pr-wake-wait` in the helper:
   - provider reads and the fingerprint (a stable digest over sorted, normalized entries);
   - snapshot mode;
   - the baseline wait on a monotonic deadline, with the per-operation default interval;
   - head confirmation before a `changed: true` result;
   - `ok: false` on truncation, failed reads or an unsupported transport;
   - the guarded result-file write.

   Register the operation as a forge read with its own allow rule.

2. Extend the wait records in the `merge-gate` and `iterate` wisdom files with:
   - `waitTransport`;
   - for `background-wake`: the `baseline` fingerprint, the wait id, the result-file path and the
     task id.
3. `merge-gate`:
   - The owning caller or inline run probes in Phase 0 and passes `Wait transport:`.
   - The run, under `background-wake`, skips the No-wake stop, snapshots after its pending read,
     and returns `Wake baseline:`.
   - The caller validates the return. It starts `pr-wake-wait` with that baseline, the kind's
     timeout and a fresh wait id as one bare host background command, and awaits it per the host
     row.
   - The caller prints the visible line: the named wait, its bound of about three timeouts without
     progress, and that the user can continue or stop. Then it ends the turn.
4. On a matching completion, read and validate the result file:
   - `ok: true` is a wake: re-dispatch `Resumed wait: host-pr-watch; …` unchanged, still carrying
     `Wait transport:`. The resumed run decides only from fresh reads under the existing
     classification and Bounds, plus the narrowed neutral rule.
   - `ok: false`, or a missing or unparseable file, takes "Report-and-stop, caller side" with the
     error code.

   Later suspensions repeat step 3's start with the new baseline.

5. Top-level `iterate`:
   - Probe before the wake gate. Under `host-watch`, today's path applies unchanged, except that
     the probe is the one watch call.
   - Under `background-wake`, skip the wake gate, ask the T3 question, and on `Wait` snapshot and
     start the wake command with `botWaitMinutes`.
   - Woken, re-read per Phase 1.5 step 5 under the unchanged cap and neutral-wake rule, extended by
     the untracked-check rule.
6. Every ending other than a suspension stops a running wake task and clears its registration,
   next to the existing unwatch. A suspension leaves the result file for the resume. `cleanup`
   removes orphans.
7. Update the catalogue, user guide, ADR, acceptance guide, cleanup and allowlist. Run CI's order.

### Edge cases

- The PR is merged or closed during the wait: the fingerprint changes, and the woken run takes
  Phase 0 step 1's observer-only or closed-PR path, as today.
- A user message arrives during the wait: answer it and leave the wait registered. A request to
  continue stops the task, then is classified like a wake from fresh reads.
- A completion of a stopped or superseded task, or a result file of another wait id: ignored.
- The host kills the task before its own deadline: the result file is missing or truncated, and
  the run fails closed to report-and-stop.
- Pagination is truncated, or `tea api` is unavailable: `ok: false`, then report-and-stop. The run
  never silently gets a wait that cannot wake.
- The probe succeeds, but T3 later rejects the same host mid-run: out of scope. The recorded
  transport stays `host-watch`.
- A non-T3 host: unchanged. The fragment's host dispatch still reads no further.

## Acceptance criteria

- [ ] `pr-wake-wait` is registered as a forge read with an operation-specific allow rule, rejects `--apply`, and matches its catalogue row in the reference test.
- [ ] Provider fixtures on GitHub and Forgejo show:
  - a stable fingerprint for an unchanged state, for a queued-to-in-progress transition and for an unresolved mergeable value;
  - a changed fingerprint for each of a head change, a check completion, a review, a comment, a resolved conflict and a PR-state change;
  - an immediate return on a baseline mismatch;
  - `timedOut: true` at the deadline;
  - a timeout clamped to `WAKE_WAIT_MAX_MINUTES`;
  - a 45-second default interval;
  - `ok: false` on truncation and on a failed read;
  - `UNSUPPORTED_CAPABILITY` without `tea api`;
  - a result file written no-clobber below `pr-wake/`, without comment, review or check-output text;
  - rejection of a `resultPath` outside that directory.
- [ ] Workflow contracts assert the probe placement:
  - the owning top-level `merge-gate` caller and the inline gate run probe in Phase 0;
  - top-level `iterate` probes before its wake gate;
  - a rejected or unloadable probe yields `background-wake`;
  - an absent `Wait transport:` line means `host-watch`;
  - a delegated caller and a transport orchestrator probe nothing and keep report-and-stop.
- [ ] Workflow contracts assert the gate scoping: the No-wake stop, the `pr-required-policy-read` exception, the requiredness warnings and the `iterate` wake gate apply only under `host-watch`. "Bounds" and the round rules apply under both transports.
- [ ] Workflow contracts assert the `background-wake` rules:
  - `Wake baseline:` is required in Accept;
  - the timeout follows the kind (`checkWaitMinutes` for kind `checks`; `botWaitMinutes` for kind `bot` and `iterate`);
  - an untracked-check-only wake is neutral, while tracked progress still resets the count;
  - a non-matching completion is ignored;
  - a missing or unparseable result file takes report-and-stop;
  - every non-suspension ending stops the task.
- [ ] The T3 negation test, the model-tiers anchor test and the build guard against literal harness parameter names stay green.
- [ ] `pnpm agent:check`, `pnpm test`, `node build.mjs` and `pnpm test:distribution` pass.
- [ ] Post-merge (maintainer on T3 Code, Claude driver, Forgejo PR on `git.dal12.de`): one `merge-gate` run records the rejected probe, suspends with `background-wake`, and continues automatically in the same thread after a check finishes, with a fresh status read. A manual re-invocation does not satisfy this criterion.
- [ ] Post-merge (maintainer on T3 Code, Codex driver, same setup): the same automatic continuation through T3's notification run.

## Validation plan

- Unit: the `pr-wake-wait` fixture suites in `test/remote-tracker.test.mjs` and the reference test.
- Contracts: the new and adjusted assertions in `test/workflow-contracts.test.mjs`, and the cleanup and allowlist tests. `test/model-tiers-contract.test.mjs`, `test/build-lib.test.mjs` and `test/delegation-mandate-contract.test.mjs` stay green.
- CI order: `pnpm agent:check`, `pnpm test`, `node build.mjs`, `pnpm test:distribution`.
- Evals: `pnpm eval merge-gate verify` and `pnpm eval iterate verify` report the expected freshness debt. No new scenario is part of this plan; see "Assumptions and open points".
- Manual: two T3 acceptance runs per `docs/developer-guide/t3-acceptance-runs.md` against a Forgejo PR, one per driver, covering the two post-merge criteria.

## Assumptions and open points

- Assumption: the T3 Claude driver's `t3_background_wait` and the Codex driver's notification run
  resume the owning thread reliably after a background command ends. This is already relied on for
  deferred gates in `top-level-gate-run.md`.
- Assumption: Forgejo's `tea api` exposes review and comment ids for the fingerprint.
- Assumption: about three timeouts without progress is an acceptable upper bound. Longer CI raises
  `checkWaitMinutes` or `botWaitMinutes`, up to the 90-minute ceiling, and no new configuration key
  is introduced.
- Deliberately deferred: a behavioural eval scenario for the rejected probe. No existing scenario
  exercises `watch_pull_request`, and the instrument has no stub for it. The new paths are covered
  by contract tests and the two manual acceptance runs. The suites only carry freshness debt.
- Deliberately not incorporated: returning `UNSUPPORTED_CAPABILITY` on GitHub in a first cut. The
  user chose a generic operation, and a GitHub host that T3 rejects would otherwise keep the stop.

## Plan review

**Result:** Approved

### Summary

| Area            | Critical | Important | Note |
| --------------- | -------: | --------: | ---: |
| Architecture    |        1 |         1 |    0 |
| Security        |        0 |         0 |    0 |
| Data protection |        0 |         0 |    1 |
| Error cases     |        0 |         4 |    1 |
| Testability     |        0 |         0 |    2 |
| Scope           |        0 |         1 |    1 |
| Maintainability |        0 |         1 |    2 |

### Findings

Internal review (Phase 6):

- Error cases, Important: the fingerprint was more sensitive than the wake classification. Incorporated: the fingerprint is limited to classified state.
- Error cases, Important: no defined channel for the background command's result. Incorporated: a guarded runtime-state result file.
- Architecture, Important: the helper cannot enforce a host-specific background maximum. Incorporated: a fixed helper-owned ceiling of 90 minutes.
- Error cases, Note: a forced kill leaves no result. Incorporated: it fails closed.
- Maintainability, Note: the choice of ADR was left open. Incorporated: a new ADR with a cross-link.
- Scope, Note: GitHub reads could be deferred. Deliberately not incorporated; see "Assumptions and open points".
- Data protection, Note: the persisted result must not hold body text. Incorporated: "Digests only".
- Testability, Note: the anchor sentence and the negation test constrain the new prose. Incorporated in "Affected files".

Deep review (Phase 6b):

- Architecture, Critical: the No-wake stop and the `iterate` wake gate ran before any watch call, so the fallback was unreachable on Forgejo. Decided: probe once before the first gate decision and pass `Wait transport:`.
- Error cases, Important: the caller-side snapshot contradicted the race-free claim. Decided: the suspending run snapshots and returns `Wake baseline:`; Accept validates it.
- Error cases, Important: the neutral rule overrode `merge-gate`'s progress reset. Incorporated: neutrality is limited to untracked checks, and progress keeps precedence.
- Scope, Important: one timeout knob for all waits. Decided: `checkWaitMinutes` for kind `checks`, `botWaitMinutes` for kind `bot` and `iterate`.
- Maintainability, Important: the redirected command broke the bare-helper rule and bypassed the runtime-state guard. Incorporated: the helper writes through `runtime-state-guard`, with a cleanup class and an allowlist entry.
- Error cases, Important: stale or second wake tasks were not handled. Incorporated: completions must match the current wait record, with a stop mechanism per driver.
- Maintainability, Note: the acceptance-runs guide's "never … a watcher" sentence conflicts with the new wait. Incorporated in "Affected files".
- Error cases, Note: no poll interval and no bound on API load. Incorporated: a 45-second default interval.
- Testability, Note: the eval item had no measurable outcome, and only one driver was covered. Incorporated: a post-merge criterion per driver; the eval scenario is explicitly deferred.

## Open points

- No open points.
