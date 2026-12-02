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

**The host owns every pull-request wait.** Never `sleep`, never run `gh … --watch`, never call `pr-checks-wait`, never poll, and never use Monitor or ScheduleWakeup to wait for a pull request. A wait is one `watch_pull_request` call followed by the end of the turn: the host wakes the session on failed checks, passed required checks, new comments or reviews, and conflicts, and the watch stays on after each wake. A wake is no merge decision; the woken run decides from its own fresh reads. A delegated sub-agent never watches.

**Checks that are not required.** A non-required check that passes never wakes the session. One
that fails may wake it as a failed check, and a check of unstated requiredness may behave like a
non-required one; neither wake is guaranteed. Where no tool rule below governs the wait, a run
that must wait for such a check hands back to the user, naming the check and any completion time
only as an estimate with its basis from host data, never invented; "Unwatch" applies and polling
stays forbidden. A wake that reports only part of the required checks as passed is an ordinary
wake, classified by the `merge-gate` and `iterate` wake rules below like any other. A comment that
a job posts when it finishes may wake the session like any new comment, but no rule relies on it.

**The tools.** `watch_pull_request`, `link_pull_request` and `unwatch_pull_request` are named
unqualified on purpose, as `session-rename` names its operation: find each through the
host's deferred-tool search by that unqualified name, whatever prefix the host adds to it, and call
it with the full pull-request URL as `url` and without `threadId` or `environmentId`, so it acts for
the calling thread. An unloadable tool or a
rejected call is that call's failure; never substitute another transport.

**Unwatch.** Whenever this session called `watch_pull_request` on a pull request, call
`unwatch_pull_request` on it before the final report of the run that watched it, on every ending
other than a suspension.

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
  work item delivered, right after that delivery and before the item's PR-link comment: a `pr`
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

**No-wake stop.** Before any suspension, first or resumed, and for kind `checks` after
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

**Suspend.** After finishing any push of the round, append a **wait record** to the wisdom file:
kind `checks` or `bot`; the pending check names or bot logins; the observed head SHA; the round; the
consecutive-unchanged count; for a stale-verdict re-trigger, its `createdAt`; for an unconfirmed re-trigger, in place of
`createdAt`, the review-id baseline of its pre-post `pr-reviews-read`; and `unconsumed`. A
reserved pilot observation also writes its handle per "Suspended observation" of
`pilot-measurement`. Then return `SUSPENDED host-pr-watch` followed by `Kind: <checks|bot>`, `Round: <n>`, the pending
check names or bot logins quoted as data, and what this dispatch did. On the missing-required
exception, include `Wait reason: missing-required-context` on its own line so the caller can
apply the corresponding Watch warning.

**Resume.** A `Resumed wait:` dispatch marks its wait record consumed and decides only from its
fresh reads; the caller passes no wake content. Its fresh entry read comes first: a pull request
merged or closed during the suspension takes Phase 0 step 1's observer-only or closed-PR path instead
of any rule below.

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
bounds changed resumes as it bounds every round.

**Report-and-stop, run side.** The run returns `DONE` with a report naming the pending checks or
bots and the re-entry `effective-flow merge-gate <PR>`, and merges nothing.

### merge-gate: the caller

**Accept** `SUSPENDED host-pr-watch` only with valid `Kind:` and `Round:` lines, from a dispatch
that carried `Host: t3-code`, also from one carrying `Relayed answer: none`, and re-dispatch each
such return at most once. An invalid one is reported and ends the gate: dispatch nothing more,
delete the wisdom file, and unwatch the pull request if this session watched it. A gate run may
suspend any number of times; only "Bounds" limits the sequence of suspensions; the "No-wake
stop" ends the run before one.

**Watch.** On the first suspension of a gate run, call `watch_pull_request` once; later suspensions
of that gate run call nothing, because the watch stays on. Before ending the turn, print one visible
line naming the pending wait, stating that the suspension has no time bound on T3 Code and that the
user can continue or stop. It also warns, where no pending check is required but at least one is
of unstated requiredness, or for kind `bot` where a pending bot's configured `.check` has not
reported yet or reports no requiredness, that such a pass may not wake the gate. On an accepted
checks suspension with `Wait reason: missing-required-context`, also warn that optional shard passes do not
wake the gate: continuation depends on the absent required check later reporting a qualifying
conclusion. Then end the turn.

**Wakes and requests.** Route each wake to the suspended gate run of the pull request it names. A
wake for a pull request with no suspended gate run, or while no suspension awaits re-dispatch, such
as while a relayed question is open, re-dispatches nothing; restate any open question. While a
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
`Issue references digest:` from that read and `Caller limits:` as the union of earlier limits, and keep the other input lines, minus
`Completion answer:` in observer-only mode. Only this re-dispatch carries `Resumed wait:`; every other
re-dispatch of the gate run drops it. A non-interactive run takes the same path and stays
`non-interactive`.

**Report-and-stop, caller side.** Where `watch_pull_request` cannot be loaded or is rejected,
Forgejo included, or where the caller is itself a delegated sub-agent and so never watches, report
the suspension's payload as data with the re-entry `effective-flow merge-gate <PR>`, dispatch nothing
more, delete the wisdom file, and unwatch if this session watched. It merges nothing.

**Inline run.** A top-level inline gate run records the wait as above and follows this caller
section itself: watch once, the visible line, end the turn, stop on request, unwatch, report-and-stop.
On each wake it continues in this session from its wisdom file with fresh reads, under the same
round and unchanged-wake rules and the "No-wake stop". An inline run that is itself a delegated
sub-agent never watches and takes the caller's report-and-stop path.

### iterate: top-level wait

A **top-level** `effective-flow iterate` run carries neither a body delimiter nor a `Run state:` line.
On T3 Code this wait replaces Phase 1.5 step 5's single blocking wait and the Rules' "wait at most
once"; the cap of three unchanged wakes bounds it instead.

**Wake gate.** A running reviewer is **wake-capable** only when a pending check entry matching its
configured `mergeGate.bots.<login>.check` reports `required: true` in the run's current read:
Phase 1's read for the first decision, step 5's re-read after a wake. It is not wake-capable when no
entry matches its check, the matching entry reports `required: false` or states no requiredness
(Forgejo, or a missing field), or it counts as running only through a trigger comment (step 3).
Unlike the `merge-gate` caller's warning under "Watch.", unstated requiredness counts as not
wake-capable here. When at least one reviewer counts as running and none is wake-capable, the run
hands back instead of asking: the hand-back replaces step 4's T3 question and the Rules' "ask once
per Phase 1.5".

**Wait.** When the T3 question is answered `Wait`, call `watch_pull_request`. Where it cannot be
loaded or is rejected, end the run with step 5's report naming the running reviewers before any
wait line: no sleep, no other transport. Otherwise print one visible line naming the running
reviewers, stating that the wait has no time bound and that the user can continue or stop, and end
the turn. A watch starts with exactly one `watch_pull_request` call, on `Wait` or on leaving a
hand-back; re-suspends while it stays on call nothing.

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
  wake-capable, leaving a hand-back as above, otherwise hand back. A wake whose re-read changed no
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
counts.

A wake while this run is not suspended in its Phase 1.5 wait or hand-back, such as while the Phase
2.5 approval question is open, continues nothing; restate any open question.

Unwatch before the final report while this run's watch is on, and link after the
Phase 5 push per "Linking".
