# T3 background pull-request wake

**Status:** Active

## Context

On T3 Code every pull-request wait belongs to the host: `merge-gate` and `iterate` call
`watch_pull_request`, end the turn and are woken by pull-request events. Some T3 installations
reject that call, so the run had no sanctioned wait at all and ended with a report that named the
re-entry command. Polling loops, `sleep`, `gh --watch` and Monitor were never a substitute: a model
turn is the wrong place to wait, and a sub-agent is not reliably woken by background work it
started (see [top-level gate runs](top-level-gate-runs.md)).

The host does offer one bounded wait for work that ends on its own, `t3_background_wait` on the
owning thread, and the remote-tracker helper can wait inside its own process. What was missing was a
pull-request wait built from them that stays inside the existing round, unchanged-wake and
`mergeGate.maxRounds` bounds.

## Decision

The owning top-level thread probes the host watch once per run and picks the run's wait transport.
The delegated `merge-gate` run and any sub-agent never probe, watch or start a wake.

- **Probe once.** One `watch_pull_request` call, at the point each tool section names (Phase 0 of
  `merge-gate` after its link call, Phase 1.5 of `iterate` once a reviewer counts as running). An
  accepted call sets the transport `host-watch` and is the run's watch. A rejected call or an
  unloadable tool sets `background-wake`. The transport is recorded in the wisdom file and passed
  to delegated runs as `Wait transport:`; a run without the line uses `host-watch`. The run's
  transport never changes, but under an accepted watch a background wake can also serve one wait
  through the no-wake switch below.
- **Host watch moves to the probe.** Under `host-watch` the no-time-bound suspension, the wake
  gate and, for a run without an owning caller, the no-wake stop keep their rules, but the watch now starts at the probe (Phase 0 of
  `merge-gate`, Phase 1.5 of `iterate`), also in runs that never suspend, so every such run
  unwatches before its final report. A wake that arrives before any suspension re-dispatches
  nothing. An `iterate` run that answers the wait question with `Proceed`, or hands back, may watch
  and then unwatch without ever suspending.
- **Helper-owned bounded wake.** Under `background-wake` the helper operation `pr-wake-wait` waits
  inside the helper, never in the model. A foreground `snapshotOnly` call immediately before the
  fresh read that decides the suspension yields the baseline fingerprint; a snapshot taken after
  that read is void, because a change in between would become the baseline and never wake the run; the owning thread then starts
  the wait as a host background command under the host's maximum background timeout, after
  recording its wait id and result path in the wait record, and awaits it (`t3_background_wait` for a Claude driver,
  T3's notification run for Codex). The helper returns when the fingerprint differs from the
  baseline or its timeout elapses, and writes the result to
  `<RUNTIME_STATE_ROOT>/.effective-flow/pr-wake/<wait-id>.json`, no-clobber and capped at 64 KiB,
  through the runtime-state guard. The command's output is never parsed.
- **No-wake switch for one wait.** Under `host-watch`, a passing non-required check is not
  guaranteed to wake the session, so a `merge-gate` wait on only non-required checks or bots, whose
  only completion signal is such a wake, used to end in the no-wake stop, and the
  user had to start a second, equally expensive gate run. That stop had no other rationale; it
  rests on the missing guarantee, not on such wakes never coming (#1009). Where it would apply and the run has an owning top-level caller (a dispatch with
  `Wait transport: host-watch`, or a top-level inline run), that one wait switches to a background
  wake: the run snapshots before its deciding read, returns `SUSPENDED host-pr-watch` with
  `Wait reason: no-wake-switch` and `Wake baseline:`, and its wait record names `background-wake`.
  The run's transport, `Wait transport:` and the watch stay `host-watch`, so later waits keep the
  unbounded host suspension and nothing is unwatched at the switch. While the switched wait is
  unconsumed, a host-watch wake re-dispatches nothing and counts toward no cap: the background
  fingerprint covers the same changes, so no change is lost and no wake re-dispatches twice. Only
  the switched wait has a time bound, the per-kind timeout with the cap of three unchanged wakes.
  A caller that is itself delegated passes no `Wait transport:` line and can start no wake, so its
  run keeps the no-wake stop; a failed snapshot also keeps it.
- **Qualified wake (amendment, #1032, #1033).** The no-wake stop rests on the missing guarantee,
  except where an acceptance record qualifies a host build line and driver for a named case on
  observed evidence. Two cases are named: N1, a wait whose pending checks are non-required GitHub
  Actions check runs and where no check is required, and N2, the same where every required check
  has already passed with conclusion `SUCCESS` and none is missing. The record
  `src/scripts/t3-pr-watch-qualification.json` holds one row, T3 Code major.minor `0.1` with floor
  `0.1.15` and the Claude driver, listing N1 and N2 and pointing at the
  [observed watch events](../developer-guide/t3-acceptance-runs.md#observed-watch-events). The
  owning caller probes with `watch_pull_request` and `until: "merged"`, reads `serverVersion` and
  passes `Host build:`; the helper operation `pr-watch qualification` answers per candidate. The
  wait then suspends under `host-watch` instead of taking the switch, only while every completed
  check concluded `SUCCESS` and every pending check is a GitHub Actions check run whose
  `providerStatus` is `QUEUED` or `IN_PROGRESS`. The restriction to success and failure is part of
  the qualification: a check ending in any other conclusion is not known to wake the session. N1
  also assumes that failure and busy-turn wake delivery do not depend on whether required checks
  exist, because those passes ran with one required check. The verified policy read behind both
  cases reaches little: it answers `verified` only for active required-check rulesets with explicitly
  empty bypass actors, or classic branch protection with admin enforcement (`enforce_admins`) and
  explicit check identities, and proving that no protection exists needs admin rights. A
  repository with bypass actors, classic protection without `enforce_admins`, or a gate account
  without admin rights on an unprotected repository answers
  `unavailable` and keeps the switch. The accepted risk is an unbounded wait: there is still no
  guarantee, no time bound, and a T3 Code upgrade during the wait is noticed only after the new
  build delivers a wake. Any other build, driver or case keeps the switch or the stop unchanged.
- **The owning top-level thread is the only waiter.** Only it starts, awaits and stops the
  command. A completion counts only when its wait id, path, pull-request number and baseline match
  the current unconsumed wait record; every other one is ignored like a foreign wake.
- **Fingerprint scope.** Pull-request state, head, base, the resolved conflict state (only
  `MERGEABLE` or `CONFLICTING`), pending check names, completed check conclusions, review ids and
  states, and comment and review-comment ids. A mergeable value the provider computes only after
  the baseline, unresolved to `MERGEABLE`, wakes nobody; a `CONFLICTING` value stays strict. A head
  that never settles across three confirmation reads fails the call with `HEAD_MOVED`. Any other
  change wakes the run; a wake whose only change, compared against the per-check statuses and
  conclusions the wait record keeps under both transports, is the completion of a check outside the
  recorded pending set and no pending bot's configured check is neutral and re-suspends in the same
  round without consuming one. A timeout wake is never neutral.
- **Per-kind timeouts under a 90-minute ceiling.** A `checks` wait uses
  `mergeGate.checkWaitMinutes`, a `bot` wait and `iterate`'s reviewer wait use
  `mergeGate.botWaitMinutes`; the default interval is 45 seconds. The helper clamps any timeout to
  90 minutes. A timed-out wake is an ordinary wake classified from fresh reads, and the existing
  cap of three consecutive unchanged wakes ends the run, so a wait that never progresses ends after
  about three timeouts.
- **Fail closed.** A result with `ok: false`, or a missing, empty or unparseable result file, ends
  the run with a report naming the error code. There is no fallback to a shorter wait or a poll.
  Every ending other than a suspension stops the running task and clears its wait (`unwatch`
  semantics for the wake); a suspension leaves the result file for the resume.
- **Digests only.** The fingerprint and the result file carry digests, ids and states, never
  comment bodies, check output or paths from the pull request. The resumed run consumes its file
  only through the local helper operation `pr-wake-result`, which validates the record against the
  wait id, pull-request number and baseline and removes the file only on a match; it never deletes
  one in prose. `cleanup` lists `pr-wake/` result files through `pr-wake list` and, after
  confirmation, removes those no wisdom file names through `pr-wake prune`.

## Consequences

- A T3 installation that rejects `watch_pull_request` gets a bounded, resumable wait instead of an
  immediate report-and-stop. The prompt cost is one transport paragraph in `host-pr-watch` plus a
  line each in the `merge-gate` delegated run and `cleanup`; `pr-wake-wait`, `pr-wake-result` and
  `pr-wake list` join the helpers' allowlisted operations, while `pr-wake prune` stays a confirmed
  cleanup step.
- **Forgejo conflict limitation.** Forgejo reports `mergeable=false` for a conflict and for other
  non-mergeable causes alike, so the fingerprint does not resolve a conflict there and a conflict
  that arises or resolves during the wait does not wake the run by itself. The wait still ends on its timeout, and the
  fresh read after that timeout sees the conflict. GitHub resolves the state and wakes.
- Under `background-wake` every check completion wakes the run, required or not; under
  `host-watch` such completions may wake it too (#1009). On real T3 installations the watch was
  observed not to wake for a non-required pass while a required check was pending, to wake once
  the required checks had passed, to wake again when the whole rollup turned green in every
  dedicated pass and the earlier fixture run (three on idle threads; on a busy thread that wake was
  queued and delivered after the turn ended), to wake when a non-required check failed, and, with
  no required checks, to wake when the last check passed. One earlier busy-thread episode (#1011
  at head `41cd41cc`) received only a comments event and no checks event and stays unexplained
  ([observed watch events](../developer-guide/t3-acceptance-runs.md#observed-watch-events)). The
  neutral-wake rule applies under both transports and keeps those wakes from consuming rounds or
  the unchanged-wake budget. Each neutral wake needs a new completion, so neutral wakes cannot loop
  without external events such as re-runs.
- **Accepted comment-baseline gap.** Under `host-watch` the wait record keeps no comment, review
  or thread baseline, so a comment wake that also sees an earlier completion outside the recorded
  wait can be classified neutral instead of unchanged. Neutral only re-suspends in the same round
  and changes no merge decision; `background-wake` has the same gap, because its fingerprint is an
  opaque digest.
- **Re-dispatch cost per neutral wake.** Each neutral wake of a delegated gate costs one
  re-dispatch, a fresh read plus a new sub-agent. With wakes on every completion and many
  non-required shards, the gate re-dispatches once per shard instead of wrongly stopping after
  three unchanged wakes.
- **Qualified wake consequences.** On the one qualified build line a `merge-gate` wait of the two
  named cases no longer needs a bounded background wake and no second gate run; the cost is the
  unbounded suspension and the narrow reach described above. Qualifying another build line or
  driver takes an acceptance pass with the production probe (`until: "merged"`) and a new row;
  removing the row restores the switch. The helper's `pr-watch qualification` operation joins the
  allowlisted read-only operations. `pr-status-read` with `includeCheckIdentity: true` also
  returns `providerStatus` for the wait's pending-check condition.
- A wake result file whose run ended before consuming it stays on disk until a confirmed `cleanup`
  run removes it: it is orphaned once no wisdom file names its wait id, the proof the pilot gate
  observations use, and age never decides.
- Acceptance of the active path on a real T3 installation that rejects the watch is recorded in a
  post-release run, as for other host-specific paths; this change is proven by unit and contract
  tests. Coordination between runs is unchanged
  ([merge gate coordination](merge-gate-coordination.md)), and the owning-thread-only wait follows
  [top-level gate runs](top-level-gate-runs.md).
