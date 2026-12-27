## Host PR watch

Loaded by `effective-flow merge-gate`, `effective-flow iterate`, `effective-flow pr`, `effective-flow capture`,
`apply-issues` and `apply-review` in tracker mode (`apply-review-remote`) when the running host may
be T3 Code. This fragment owns how those tools wait for, link and unwatch a pull request on that
host; their sources only point here. `effective-flow deliver` publishes through `effective-flow pr` and needs
no pointer of its own.

**Dispatch on the running host first, and read only its own section.**

| Host                                                                                                                                          | Section to read                                                   |
| --------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| T3 Code, or a delegated `merge-gate` run or an orchestrator started through the T3 delegation transport, each having received `Host: t3-code` | "T3 Code: wait, link and unwatch" and every section after it      |
| Any other host                                                                                                                                | none — keep the tool's own path unchanged and **read no further** |

Host identity comes only from explicit running-environment context, T3 Code's runtime information,
never from tool visibility alone or a shell check. The exceptions are a delegated `merge-gate` run
or an orchestrator started through the T3 delegation transport, each having received
`Host: t3-code`; that input line alone is their host identity. For the transport orchestrator the
exception grants exactly the T3 wait path: the wait prohibitions of "T3 Code: wait, link and
unwatch" and a delegated run's endings, the `SUSPENDED host-pr-watch` return or report-and-stop.
Whatever its running environment reports, such an orchestrator counts as a delegated sub-agent
here: it never calls `watch_pull_request`, `unwatch_pull_request`, `link_pull_request` or
`link_issue`, so it links nothing, and its caller links.

## T3 Code: wait, link and unwatch

**The host owns every pull-request wait.** Use the PR form in `shared/waiting.md`. Never `sleep`, never run `gh … --watch`, never call `pr-checks-wait`, never poll, and never use Monitor or ScheduleWakeup to wait for a pull request. A wait suspends over the run's wait transport, a switched wait over a background wake, and ends the turn. A wake is no merge decision; the woken run decides from its own fresh reads. A delegated sub-agent never watches and starts no wake.

**Wait transport.** The owning top-level thread probes the watch with one `watch_pull_request`
call, once per run, before the first wait decision, at the point each tool section below names. An
accepted call sets the run's transport to `host-watch`; a rejected call or an unloadable tool sets
`background-wake`. Record the transport in the wisdom file and never probe again in that run. A run
that probed nothing and received no `Wait transport:` line uses `host-watch`. Under an accepted
watch, one wait can still take a background wake through the `merge-gate` "No-wake switch": the record of
that **switched wait** names `background-wake`, while the run's transport stays `host-watch`.

- `host-watch`: the accepted probe is the run's watch. The host wakes the session on failed checks,
  passed required checks, new comments or reviews, and conflicts; other check completions may wake
  it too, without guarantee. The watch stays on after each wake, so later suspensions call nothing.
- `background-wake`: the one host-owned bounded pull-request wake, per "Background wake". The
  helper operation `pr-wake-wait` waits inside the helper, never in the model, until the pull
  request's state differs from a baseline or its timeout elapses.

**Checks that are not required.** Under `host-watch`, a non-required check that passes is not guaranteed to wake the session. One
that fails may wake it as a failed check, and a check of unstated requiredness may behave like a
non-required one; neither wake is guaranteed, and no rule below treats one as guaranteed: where a
suspension can still hinge on such a wake, the "Watch" warning says so. The `merge-gate` "Qualified
wake" relies on such a wake only for a host build and driver the qualification record admits, on
observed evidence and without a guarantee. Where no tool rule below governs the wait, a run
that must wait for such a check hands back to the user, naming the check and any completion time
only as an estimate with its basis from host data, never invented; "Unwatch" applies and polling
stays forbidden. A wake that reports only part of the required checks as passed is an ordinary
wake, classified by the `merge-gate` and `iterate` wake rules below like any other. A comment that
a job posts when it finishes may wake the session like any new comment, but no rule relies on it.
Under `background-wake` this paragraph does not apply: every check completion wakes the session.

**The tools.** `watch_pull_request`, `link_pull_request` and `unwatch_pull_request` are named
unqualified on purpose, as the router's session-title checkpoints name theirs: find each through
the host's deferred-tool search by that unqualified name, whatever prefix the host adds to it, and call
it with the full pull-request URL as `url` and without `threadId` or `environmentId`, so it acts for
the calling thread. `t3_background_wait` and `t3_environment_read` are found the same way. An unloadable tool or a
rejected call is that call's failure; never substitute another transport, except that a failed probe
selects `background-wake`.

**Background wake.** Under `background-wake`, and for a switched wait, the suspending run, delegated or inline, takes a
snapshot immediately before the fresh read that decides its suspension: one foreground `pr-wake-wait`
call with `payload.snapshotOnly: true`, whose `fingerprint` is the wait's **baseline**. A snapshot
taken after the deciding read is void, since a change in between would become the baseline and never
wake the run; where that read already ran, take the snapshot and repeat the read before suspending.
A change after the snapshot shows in the decision read or wakes the first poll. Under the
`background-wake` transport, a failed snapshot call suspends nothing: it takes the tool's
report-and-stop path, for `merge-gate` "Report-and-stop, run side", naming the error code; under
`host-watch` it only rules out the switch. The owning thread then picks a fresh wait id with its result path
`<RUNTIME_STATE_ROOT>/.effective-flow/pr-wake/<wait-id>.json`, adds both to the wait
record, and only then starts `pr-wake-wait` as a host background command, the bare helper call of
the router's helper rule, with `number`, `payload.baseline`, `payload.timeoutMinutes` as its tool
section names it and that path as `payload.resultPath`, using the host's maximum background timeout,
which must exceed the helper's clamped timeout; it adds the task id after the start. The helper
clamps the timeout to its own ceiling and writes its result to that file; never parse the command's
output. Only the owning thread starts or awaits the command, using its T3 long-command form in
`waiting`.

**Load on demand:** Read `shared/waiting.md`, when the owning thread is about to start a background PR wake and needs its driver-specific await form.

- A task completion or result file counts only when its wait id, path, PR number and baseline match
  the current, unconsumed wait record; ignore every other one, like a foreign wake.
- On a matching completion, before any fresh read, consume the file with the helper operation
  `pr-wake-result` (`number`, `payload.resultPath`, `payload.baseline` from the wait record), which
  validates the file and removes only a matching one; never read or delete it otherwise.
  `status: "consumed"` with `ok: true` is a wake, `timedOut: true` included, classified like any
  other. `mismatch` is ignored like a foreign wake. `ok: false`, or a `missing` or `unparseable`
  file or a failed call, takes the tool's report-and-stop path naming the error code or status;
  never fall back to a shorter wait or a poll.

**Unwatch.** Whenever this session called `watch_pull_request` on a pull request, call
`unwatch_pull_request` on it before the final report of the run that watched it, on every ending
other than a suspension. Under `background-wake`, the same endings, and a request to continue or
stop before its fresh read, stop the running wake task: Claude driver, the host's task stop, then
`t3_background_wait` with `waiting: false`; Codex driver, the host's background-process stop.
Report an unconfirmed stop in one line; that task's later completion no longer matches. A switched
wait's wake task stops the same way, while the watch stays on until the run's own unwatch. A
suspension leaves the result file for the resume.

### Linking

Link with one `link_pull_request` call per occasion. A link failure is never retried and never
blocks the run.

- `effective-flow pr`: right after step 10's created result, a `mutationMayHaveSucceeded` match
  included, or step 8's reuse match, before step 11 and before any plan-draft finish mutation. Step
  12 reports a link failure in one line. A `pr` run inside a sub-agent without T3 running-environment
  context links nothing; its delegating caller links it per the `apply-issues` bullet below.
- `effective-flow merge-gate`: the caller, once per gate run, when Phase 0 step 1 has first resolved an
  open pull request of this repository, before step 2. A re-dispatch's re-run of step 1 and the
  delegated run's Entry re-read link nothing.
- Top-level `effective-flow iterate`: as the next call after the Phase 5 step 1 push, before step 2.
- `apply-issues` and `apply-review` in tracker mode: the orchestrator links each pull request a
  work item delivered, right after that delivery and before the item's issue bookkeeping: a `pr`
  result of `created`, a `mutationMayHaveSucceeded` match included, a `pr` result of `reused`, or
  a target PR the item pushed to. Link the URL `pr` returned; for a target PR, the `url` of a
  fresh `pr-read` after the push, never URL text from the issue, and only when that read returns
  `state` open and `sameRepository === true`; otherwise make no call and report one summary line.
  Make one call per distinct pull request per run. No call follows a `pr` run that executed in
  this session, decided from how the orchestrator started it, because that run links under its own
  bullet. An orchestrator without T3 running-environment context links nothing. A link failure is
  one line in the run's summary and never blocks.

### Issue linking

`effective-flow capture` calls `link_issue` once per created issue, a recovered create included, with its
full URL as `url` and no thread or environment override. Discover it by the unqualified name as
above. Report a failed or unloadable link once, never retry it, and continue the run. Other hosts
skip this step without a message; comments on existing issues create no link occasion.

### merge-gate: the T3 path

The **T3 path** is a delegated run that received `Host: t3-code`, and an inline gate run whose
running environment identifies T3 Code.

For checks and bots, the delegated run ends a PR wait with "Suspend" or "Report-and-stop, run
side". Its sole `pr-wake-wait` call is the nonblocking `snapshotOnly: true` read, under
`background-wake` and, where the "No-wake switch" can apply, wherever a no-wake case is possible:
for kind `checks` under `mergeGate.requireAllChecks: true`, immediately before the pending read;
for kind `bot` once case (b) holds on the deciding observation, then repeating that read per
"Background wake", whose result decides. Like every snapshot it never follows the deciding read; an
unused one is discarded, as is the snapshot of a "Qualified wake" suspension. The run never starts the
blocking helper or calls `t3_background_wait`.

**Pending read** (in place of Phase 2 step 2). Read `pr-status-read` once. The pending set is every
reported check not yet completed, restricted to checks that are required or of unstated requiredness
when `mergeGate.requireAllChecks` is `false`. An empty set continues to steps 3 and 4 in the same
round. A non-empty set suspends, after `## Early entry` of `merge-gate-configured-reviewer` where
that route is loaded, subject to the "No-wake stop". An unreported check list
(`checksReported: false`) never suspends: it continues like an empty set, and Phase 2's loop-exit
rule for an unreported list decides it – step 2's once-per-run `checks-pending` handling or the
declared no-CI policy's skip.

**Bot order** (configured-reviewer Phase 3). Run steps 1 to 3 for every configured bot first, then
post any stale-verdict re-trigger of step 5, before any delegation. A bot that is not **has run**,
or whose re-trigger awaits its answer under step 5, is pending. With any bot pending, the run
suspends once, before any step-5 delegation, so nothing is pushed before the suspend. Step-5
delegations start only once no bot is pending. Each bot's has-run decision stays its own.

**No-wake stop.** It applies under `host-watch` only. Before any suspension, first or resumed, and for kind `checks` after
`## Early entry` of `merge-gate-configured-reviewer` where that route is loaded, the run takes
"Report-and-stop, run side" instead of suspending in two cases: (a) under
`mergeGate.requireAllChecks: true`, every check of a kind `checks` pending set reports
`required: false`; (b) for kind `bot`, every pending bot is **running** by its configured
`.check`, at least one matching entry being `PENDING`, every matching `PENDING` entry reports
`required: false`, and no re-trigger answer is outstanding for it. Its report also names, quoted
as data, what the same read already makes actionable: for kind `checks` each check failing as
Phase 2 step 4 defines it, for kind `bot` each **has run** bot with items step 5 would hand over
after its three exclusion rules, without its stop check or repair evaluation, by login with
their count (unresolved threads plus one per pending changes-requested review), never their
text; re-entry helps once the no-wake checks or bots have completed.

For case (a) only, read `pr-required-policy-read` with the current PR `number`, `headSha`
and `baseRef` from the fresh `pr-status-read`. Require `ok: true` and inspect `data.result`.
Only `availability: verified` with a nonempty
`missing` list bound to that same repository, PR, head and base overrides the stop: continue to
**Suspend**, returning `SUSPENDED host-pr-watch` with `Kind: checks`. For example, an authoritative
policy can prove a missing required aggregate behind two optional pending shards. Otherwise keep
the conservative Report-and-stop fallback: unavailable or incomplete evidence, verified empty
policy, or every required context already reported all stop. Do not read this operation for bot
waits, unknown requiredness, `checksReported: false`, an empty pending set or
`mergeGate.requireAllChecks: false`. This exception changes suspension only, never merge
eligibility, early-review order or bot order. On every resumed evaluation of case (a), read the
policy again with fresh status; discard prior evidence on a head or base change.

**Qualified wake.** Where case (a) still holds after that policy read, a dispatch with
`Wait transport: host-watch` and a `Host build:` line, or a top-level inline run with its own build
read per "Host build", suspends under `host-watch` instead of taking the switch or the stop when all
of the following hold, checked in this order:

1. That policy result implies a candidate: `N1` for `availability: verified` with an empty
   `required` list, `N2` for `verified` with a nonempty `required` and an empty `missing` list. Any
   other result implies none.
2. Before any further forge read, the helper operation `pr-watch qualification` with `cwd`,
   `host: "t3-code"`, `build` and `driver` from the line or read, and that `candidate` answers
   `qualified: true`. A failed call (`ok: false`, a nonzero exit, a missing script or a denied
   permission) counts as not qualified and is named with its error code.
3. One `pr-status-read` with `includeCheckIdentity: true`, requested only here, replaces the pending
   read as the deciding read; the switch's snapshot still precedes the pending read. The run derives
   the pending set and case (a) from it again, binds a fresh `pr-required-policy-read` to its
   `headSha` and `baseRef`, and records it as the read that decided the suspension. Where it no
   longer shows case (a), it replaces the pending read for the ordinary rules: an empty set
   continues to Phase 2 steps 3 and 4, a pending required check takes "Suspend", and the wait
   record takes its head from it.
4. That fresh policy result is `verified` and classifies the wait as N1 (empty `required`) or N2
   (nonempty `required`, empty `missing`, and every check of the deciding read with
   `required: true` `COMPLETED` with conclusion `SUCCESS`; a required `NEUTRAL` or `SKIPPED`
   check is not N2). Where it implies the other candidate, ask the helper again for that one: the
   returned candidate is always one it answered `qualified` for. A fresh `verified` result with a
   nonempty `missing` list instead takes the policy exception's "Suspend" with
   `Wait reason: missing-required-context`.
5. Every completed check of the deciding read, required or not, concluded `SUCCESS`.
6. Every pending check is a GitHub Actions check run (`typename: CheckRun`, `workflowRunId`
   present, `appSlug: github-actions`) with `providerStatus` `QUEUED` or `IN_PROGRESS`. A `WAITING` or
   `REQUESTED` run, such as a job awaiting an environment approval, finishes only on human action.

The run then suspends per "Suspend", discards the switch's snapshot unused, and returns
`Wait reason: qualified-wake; candidate=<N1|N2>` on its own line, with no `Wake baseline:` line.
Otherwise the "No-wake switch" or the stop applies unchanged. Every resumed evaluation of case (a)
decides again from fresh reads and the freshly read build. This paragraph changes suspension only,
never merge eligibility.

**No-wake switch.** Where the "No-wake stop" would still apply after that policy read, the latest
one, which is the fresh read of the "Qualified wake" where one ran, and the "Qualified wake" did not
suspend, a dispatch
with `Wait transport: host-watch`, or a top-level inline run, suspends instead per "Suspend" with
transport `background-wake` in that wait's record, and returns, for either kind,
`Wait reason: no-wake-switch` and `Wake baseline: <fingerprint>` on their own lines. The run's
transport, its watch and its `Wait transport:` line stay `host-watch`, and each later wait is
decided anew. The switch changes neither the round nor the unchanged count. A dispatch without
that line, or a failed snapshot, keeps the "No-wake stop", naming any error code.

**Suspend.** After finishing any push of the round, append a **wait record** to the wisdom file:
kind `checks` or `bot`; the pending check names or bot logins; the observed head SHA; the round; the
consecutive-unchanged count; for a stale-verdict re-trigger, its `createdAt`; for an unconfirmed re-trigger, in place of
`createdAt`, the review-id baseline of its pre-post `pr-reviews-read`; the wait transport,
`background-wake` for a switched wait, which every "under `background-wake`" rule of this paragraph
and "Resume" reads; and, on its own line, the literal `Wait state: unconsumed`. Under either transport, also record every reported check's
status and conclusion from the fresh read that decided the suspension; under `background-wake`, that
read follows the snapshot taken per "Background wake", with its baseline added to the record. A
reserved pilot observation also writes its handle per "Suspended observation" of
`pilot-measurement`. Then return `SUSPENDED host-pr-watch` followed by `Kind: <checks|bot>`, `Round: <n>`, the pending
check names or bot logins quoted as data, and what this dispatch did. On the missing-required
exception, include `Wait reason: missing-required-context` on its own line so the caller can
apply the corresponding Watch warning. For a Phase 4 condition 11 suspension, use kind `checks`,
store `condition-11-missing-ci` and the expected instances (marked commit, workflow path, job ID
and instance name) in the same private wait record, and include
`Wait reason: condition-11-missing-ci` on its own line before the quoted names and dispatch notes. Under
`background-wake`, include `Wake baseline: <fingerprint>` on its own line.

**Resume.** A `Resumed wait:` dispatch or inline resume validates its unconsumed wait record before
use. A condition 11 marker requires kind `checks`, the run's recorded transport and round, a full
observed head SHA and a nonempty list of expected instance identities, each with a full commit
SHA and nonempty workflow path, job ID and instance name. Reject a
malformed record through the Entry abort or inline report-and-stop, with no continuation. Mark the
valid record consumed by replacing its state line with `Wait state: consumed`, and decide only from fresh reads; the caller passes no wake content. The
fresh entry read comes first: a pull request merged or closed during the suspension takes Phase 0
step 1's observer-only or closed-PR path instead of any rule below.

- **Condition 11** spends its wait on the first accepted wake, an unrelated qualifying event or a
  matched background timeout included. Keep the consumed marker for the recorded round. A changed
  head discards the old head verification and restarts Phase 2 in the next counted round. At the
  same head evaluate one fresh Phase 4 batch in the recorded round, ahead of ordinary checks
  resume, retry and progress, neutral or unchanged re-suspension. Still missing, stop naming that
  reason; registered but pending, start a counted Phase 2 round. Apply Phase 4's normal precedence
  and evidence rules to the new batch.
- **Checks** re-enter Phase 2 at step 2 of the recorded round, after the fresh pending read; at an
  unchanged head, `## Early entry` of `merge-gate-configured-reviewer` decides first. An empty
  set continues to steps 3 and 4 in that round. A set that only shrank on an unchanged head is a
  **progress** wake: re-suspend in the same round, consume no round, reset the count to zero; the set
  only shrinks, so this repeats a bounded number of times. A changed head, or a pending check not in
  the recorded set, is **changed**: it ends the round and the next round starts, as today.
- **Bots** re-enter step 4, or step 5's re-trigger wait, at its post-wait re-read, re-observing every
  configured bot; step 3's idempotency check posts no second trigger. A changed head discards
  `VERIFIED_HEAD_SHA` and restarts Phase 2 as step 6 does, consuming one round. A changed state of a
  recorded bot, or a new review, at an unchanged head with a bot still pending re-suspends in Phase
  3 and consumes one round. Step-5 delegations start only once no bot is pending. These rules replace the "still not
  has run" report endings of steps 4 and 5; step 5's "did not answer within the wait" continuation
  is reached only at the cap under "Bounds".
- **Neutral**, under either transport, is a wake whose fresh reads differ from the recorded
  state, its check statuses and conclusions included, only by completions of checks that are
  neither in the recorded pending set nor a pending bot's configured `.check`: re-suspend in the
  same round, consume no round, leave the count unchanged. A recorded check that completes on an
  unchanged head stays a progress wake. A wake whose consumed result reports `timedOut: true` and
  `changed: false` is never neutral.
- **Unchanged** is every other wake, for either kind: re-suspend in the same round, consume no round,
  add one to the count. The gate's own pushes, `effective-flow iterate` replies, trigger comments and
  unrelated comments are unchanged unless they change the head, the pending set, a recorded bot's
  state or a review.

**Bounds.** The third consecutive unchanged resume takes the run's report-and-stop path instead of
suspending again. The one exception is a bot pending only for its stale-verdict re-trigger's
answer, still **has run** with no review newer than the recorded re-trigger `createdAt`: where every
pending bot is such a bot, that resume instead takes step 5's "did not answer within the wait"
continuation, recording the stale-verdict state and handing the verdict's items to
`effective-flow iterate` as on every other host. For an unconfirmed re-trigger that condition reads
"no review absent from the recorded baseline". Any other pending bot or check at the cap keeps report-and-stop. A changed or progress resume, a suspend of a different kind, and
any return other than `SUSPENDED host-pr-watch` reset the count to zero. `mergeGate.maxRounds`
bounds changed resumes as it bounds every round. These bounds and the round rules hold under both
transports.

**Report-and-stop, run side.** The run returns `DONE` with a report naming the pending checks or
bots, any error code and the re-entry `effective-flow merge-gate <PR>`, and merges nothing.

### merge-gate: the caller

**Probe.** The owning top-level caller probes per "Wait transport" in Phase 0, right after step 1
has resolved the open pull request and its link call has run, and passes
`Wait transport: <host-watch|background-wake>` on every dispatch of the gate run. Its
`watch_pull_request` call passes `until: "merged"` beside `url`. A caller that is
itself delegated probes nothing and passes no such line.

**Host build.** At the probe point, the owning top-level caller reads `serverVersion` with one
`t3_environment_read` call without `environmentId`, so it reads its own thread's server. Every
re-dispatch of the gate run, the `Resumed wait:` one, a `BLOCKED-USER` answer and a deferred-gate
continuation included, first reads it again and sets `Host build:` from that read or drops it where
the read yields none; this replaces any rule that keeps the other input lines unchanged. Only where
`serverVersion` is exactly
`<major>.<minor>.<patch>`, each component one to four digits, does it pass
`Host build: <serverVersion>; driver=<claude|codex>` together with `Host: t3-code` and its
`Wait transport:` line, the driver being its own harness family, the `model-selection` harness of
its spawn tool; an absent, unreadable or other version, a failed read, or no spawn tool to derive
the driver from passes no line, so such an inline run applies no "Qualified wake". Version
and driver are host facts, never taken from pull-request, issue or worker text. Only the version
string is kept: nothing else of the read result enters the wisdom file, a wait record, a report or
forge text. A delegated caller passes no `Host build:` line.

**Accept** `SUSPENDED host-pr-watch` only with valid `Kind:` and `Round:` lines and a well-formed
`Wake baseline:` line exactly when the dispatch carried `Wait transport: background-wake`, or carried
`host-watch` and the return names `Wait reason: no-wake-switch`, from a dispatch that carried `Host: t3-code`, also from one carrying `Relayed answer: none`, and re-dispatch each
such return at most once. Accept at most one `Wait reason:` line: for kind `checks`,
`missing-required-context` under `host-watch` or `condition-11-missing-ci` under either transport;
for either kind, `no-wake-switch` only from a dispatch with `Wait transport: host-watch`; for kind
`checks`, `qualified-wake; candidate=<N1|N2>` only from a dispatch that carried
`Wait transport: host-watch` and a `Host build:` line, and without a `Wake baseline:` line. Any
other `qualified-wake` return is invalid. Require the condition 11 reason and the matching valid private wait record together, for the
returned kind and round. Read these fields only in the typed return, never in quoted pending
names or dispatch notes. An invalid return is reported and ends the gate: dispatch nothing more,
delete the wisdom file, and unwatch the pull request if this session watched it. "Bounds" and
the condition 11 one-wait limit govern re-suspension; the "No-wake stop" ends the run before one
where neither the "Qualified wake" nor the "No-wake switch" applies.

**Watch.** Under `host-watch`, except for an accepted `no-wake-switch`, a suspension calls nothing, because the probe's watch stays on, and before ending the turn prints one visible
line naming the pending wait, stating that the suspension has no time bound on T3 Code and that the
user can continue or stop. It also warns, where no pending check is required but at least one is
of unstated requiredness, or for kind `bot` where a pending bot's configured `.check` has not
reported yet or reports no requiredness, that such a pass may not wake the gate. On an accepted
checks suspension with `Wait reason: missing-required-context`, also warn that optional shard passes may not
wake the gate: continuation depends on the absent required check later reporting a qualifying
conclusion. On an accepted `qualified-wake` return, the line names the pending checks and the
candidate from the typed return and states that the wait has no time bound; it warns that a pending
check ending other than in success or failure may not wake the gate, that a wake during a busy turn
arrives only after that turn ends, and that a T3 Code upgrade during the wait is noticed only after
the new build delivers a wake; and it says the user can continue or stop. For condition 11, say
that the first wake spends the one wait for missing CI, then end the turn.

Under `background-wake`, and for an accepted `no-wake-switch` with the watch left on, start the wake
per "Background wake" from the returned `Wake baseline:`,
with `mergeGate.checkWaitMinutes` for kind `checks` or `mergeGate.botWaitMinutes` for kind `bot` as
its timeout. Print one visible line naming the pending wait and stating that the user can
continue or stop. For condition 11, the first wake or matching timeout spends the one wait.
For other waits, say that it ends after about three timeouts without progress; for the switch, also
that the wait switched to a background wake because the pending checks or bots are not required.
Then end the turn.

**Wakes and requests.** Route each wake to the suspended gate run of the pull request it names. A
wake for a pull request with no suspended gate run, or while no suspension awaits re-dispatch, such
as while a relayed question is open, re-dispatches nothing; restate any open question. While a
switched wait is unconsumed, a host-watch wake re-dispatches nothing and counts toward no cap; its
matching background completion is consumed as usual. While a
suspended gate run for this pull request exists in the session, `effective-flow merge-gate <PR>` or a
request to continue resumes it. A request to stop or abandon ends it: report the recorded wait,
dispatch nothing more, delete the wisdom file, unwatch. While a suspended gate run for a pull request
exists in this session, no fresh gate run starts for it. A fresh gate run on T3 Code names in its
report every other wisdom file that still holds an unconsumed wait record for its pull request, as an
orphan for `effective-flow cleanup` or the user, and changes none.

**Re-dispatch** with `Resumed wait: host-pr-watch; kind=<checks|bot>; round=<n>` from the return,
keeping the suspended dispatch's `Relayed answer:` line unchanged, `none` included, as for a
`BLOCKED-USER` re-dispatch: re-run Phase 0 step 1 for the observer-only flag, ending where that read
ends (report, delete the wisdom file, unwatch). Otherwise pass `Observer-only re-entry:` and
`Issue references digest:` from that read and `Caller limits:` as the union of earlier limits, and keep the other input lines, `Wait transport:` included, minus
`Completion answer:` in observer-only mode, with `Host build:` per "Host build", as a fresh handoff
built per "Dispatching the delegated run". Only this re-dispatch carries `Resumed wait:`; every other
re-dispatch of the gate run drops it. A non-interactive run takes the same path and stays
`non-interactive`.

**Report-and-stop, caller side.** Where the caller is itself a delegated sub-agent and so probes
and watches nothing, or where a background wake cannot start or fails per "Background wake", prepare
the `wait` slot with the Phase-6 renderer and `returnKind: "SUSPENDED host-pr-watch"`, before the
caller's wisdom deletion. Relay it as data with any new error code, and relay what the dispatch
did and every ignored handoff request from the current suspension payload. If the wait append failed or
the slot is missing or empty, report the failure and relay the current suspension's payload with
`effective-flow merge-gate <PR>`. Then dispatch nothing more, delete the wisdom file per the
merge-gate "Caller cleanup", which every caller ending in this section uses, and unwatch per "Unwatch". It merges nothing.

**Inline run.** A top-level inline gate run probes at the caller's Phase 0 point, reads its build
per "Host build" in place of the line and again on every wake, records the wait as above, takes its own snapshot before the deciding read under `background-wake` and where the
"No-wake switch" can apply, and follows this caller section itself:
the visible line and any wake start, end the turn, stop on request, unwatch, report-and-stop. On
each wake it continues in this session from its wisdom file with fresh reads, under the same round,
unchanged-wake and neutral-wake rules and, under `host-watch`, the "No-wake stop", the
"Qualified wake" and the "No-wake switch". An inline run that
is itself a delegated sub-agent probes nothing and takes the caller's report-and-stop path.

### iterate: top-level wait

A **top-level** `effective-flow iterate` run carries neither a body delimiter nor a `Run state:` line.
On T3 Code this wait replaces Phase 1.5 step 5's single blocking wait and the Rules' "wait at most
once"; the cap of three unchanged wakes bounds it instead.

**Probe.** A top-level run probes per "Wait transport" in Phase 1.5, as soon as a reviewer counts
as running and before the wake gate decides.

**Wake gate.** It applies under `host-watch` only; under `background-wake`, step 4's T3 question is
asked as usual and no hand-back follows. A running reviewer is **wake-capable** only when a pending check entry matching its
configured `mergeGate.bots.<login>.check` reports `required: true` in the run's current read:
Phase 1's read for the first decision, step 5's re-read after a wake. It is not wake-capable when no
entry matches its check, the matching entry reports `required: false` or states no requiredness
(Forgejo, or a missing field), or it counts as running only through a trigger comment (step 3).
Unlike the `merge-gate` caller's warning under "Watch.", unstated requiredness counts as not
wake-capable here. When at least one reviewer counts as running and none is wake-capable, the run
hands back instead of asking: the hand-back replaces step 4's T3 question and the Rules' "ask once
per Phase 1.5".

**Wait.** Under `host-watch`, when the T3 question is answered `Wait`, call `watch_pull_request`
unless this run's watch is already on, as after the accepted probe. Where it cannot be
loaded or is rejected, end the run with step 5's report naming the running reviewers before any
wait line: no sleep, no other transport. Otherwise print one visible line naming the running
reviewers, stating that the wait has no time bound and that the user can continue or stop, and end
the turn. A watch starts with exactly one `watch_pull_request` call, on `Wait` or on leaving a
hand-back; re-suspends while it stays on call nothing. The accepted probe starts one as well.

Under `background-wake`, `Wait` takes the snapshot before the review-in-flight read that decides it and starts the wake per "Background wake" with
`mergeGate.botWaitMinutes` as its timeout; every re-suspend does so again from a fresh snapshot.
Print one visible line naming the running reviewers, stating that the wait ends after about three
timeouts without progress and that the user can continue or stop, and end the turn.

**Hand-back.** A hand-back is a suspension without a watch. Unwatch first while this run's watch is
on, then print one visible line naming each running reviewer with its evidence (the check name and
its stated requiredness, or the trigger comment), stating that no event is guaranteed to wake the
session and offering continue, proceed or stop, and end the turn. A request to continue is
classified like a wake. Proceed continues as Phase 1.5's `Proceed` does, and step 7 records the
branch as proceeded; stop ends the run with step 5's report. When a re-read finds a wake-capable
running reviewer, the hand-back ends: ask the T3 question if this run has never asked it, otherwise
call `watch_pull_request` once more and suspend as on `Wait`. Estimates and polling follow "Checks
that are not required.".

**Wakes.** While this run is suspended in its Phase 1.5 wait or hand-back, on each wake for this
pull request, or a request to continue, re-read once as Phase 1.5 step 5 does and observe again:

- every reviewer finished: continue into Phase 2 with what they produced;
- a reviewer still running: the gate decides each re-suspend. Re-suspend when one still running is
  wake-capable, leaving a hand-back as above, otherwise hand back. Under `background-wake`, always
  re-suspend. A wake whose re-read changed no
  reviewer's state or evidence is unchanged; after three consecutive counted unchanged wakes, end
  the run with step 5's report. A wake that changed a reviewer's state or evidence resets the count;
- a stop request ends the run with that report.

**Neutral wakes.** An unchanged wake is **neutral** when its re-read also shows an unchanged head,
no new comment, review or thread, no newly failed required check and no new conflict, and at least
one required check newly passed: passed now, and not passed or absent in the previous read.
Non-required checks, failures included, and other merge-state changes do not affect this. A neutral
wake neither adds to nor resets the count; every other unchanged wake counts. Record each read's
check states, starting with Phase 1's read, and the unchanged-wake count in the wisdom file with
what Phase 1.5 step 7 records, before every suspension, the check states as the next comparison's
baseline. Neutral wakes are bounded: a required check newly passes a bounded number of times per
head, and a re-run read only after it passes again reads as passed in both reads, so its wake
counts. A wake whose re-read differs from the previous read only by completions of checks no
running reviewer has configured is neutral as well; a timeout wake, whose consumed result reports
`timedOut: true` and `changed: false`, is never neutral. A configured check's completion that
changes a reviewer's state or evidence still resets the count. Each neutral wake needs a new
completion, so neutral wakes cannot loop without external events such as re-runs.

A wake while this run is not suspended in its Phase 1.5 wait or hand-back, such as while the Phase
2.5 approval question is open, continues nothing; restate any open question.

Unwatch per "Unwatch" before the final report, and link after the
Phase 5 push per "Linking".
